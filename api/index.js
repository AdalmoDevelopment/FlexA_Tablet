// api/index.js
import express from 'express';
import mysql from 'mysql2/promise';
import cors from 'cors';
import dotenv from 'dotenv';
import os from 'os';
dotenv.config();
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { version } = require('../package.json');
import { aplicarCambios, claveFlexa, guardarConfig, leerConfig, sinClave, urlFlexa } from './tabletConfig.js';
import { conFlexa, pedirFlexa, porFlexa, probarFlexa } from './flexa.js';
import { empresasFlexa, imagenPantalla, versionPantalla } from './pantallaInicio.js';
import { comprobarPin, recordarPin } from './tabletPin.js';
import { desinstalar, esInstalacion } from './desinstalar.js';
import { AVISOS_SQL, avisosVigentes, ponerAvisos } from './avisos.js';

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());

const db = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  connectTimeout: 10000,
  // Sin keepAliveInitialDelay, Windows tarda ~2h en detectar una conexión TCP muerta (corte de
  // red/wifi): las queries sobre ella se quedan colgadas y, al agotarse el pool, la API entera
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000,
});

let keepAliveRunning = false;

const delegacionActual = () => leerConfig().delegacion || process.env.VITE_DELEGACION_GLOBAL;

// IP local del equipo, para que FlexA pueda hacerle ping cuando deja de llegar el latido y
// distinguir "app cerrada" (el equipo responde) de "sin red / apagada" (no responde). Se
// prefieren las IPs privadas (LAN/VPN) a cualquier otra interfaz.
const ipLocal = () => {
  const candidatas = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .map((i) => i.address);
  const privada = candidatas.find((ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip));
  return privada || candidatas[0] || null;
};
// Si la BD aún no tiene la columna tablets.ip (migración de FlexA sin aplicar), se sigue con el
// latido de siempre en vez de dejar de reportar.
let reportarIp = true;

// En los tests (NODE_ENV=test, lo pone Jest) se importa la app sin latido ni puerto abierto
const isTest = process.env.NODE_ENV === 'test';

// Latido a través de FlexA. Devuelve { id, delegacion, config_pin_hash }
const latidoFlexa = async () => {
  const { status, body } = await pedirFlexa('POST', 'latido', { version, ip: ipLocal() });
  if (status !== 200) throw Object.assign(new Error(body?.error || `FlexA ha respondido ${status}`), { status });
  recordarPin(body.config_pin_hash || null);
  ponerAvisos(body.avisos);
  return body;
};

// Cada minuto y nada más arrancar, para que los avisos salgan sin esperar
const latir = async () => {
  if (keepAliveRunning) return;
  keepAliveRunning = true;

  if (conFlexa()) {
    try {
      await latidoFlexa();
    } catch (error) {
      console.error('Error en el latido a FlexA:', error.cause?.code || error.message);
    } finally {
      keepAliveRunning = false;
    }
    return;
  }

  try {
    const delegacion = delegacionActual();
    const conn = await db.getConnection();

    try {
      await conn.query('SET innodb_lock_wait_timeout = 5');

      // 1. Verificar si la delegación ya existe
      const [rows] = await conn.query(
        'SELECT id FROM tablets WHERE delegacion = ?',
        [delegacion]
      );

      let tabletId;
      if (rows.length > 0) {
        tabletId = rows[0].id;

        // 2. Si existe, actualizar last_conn (y la IP, si la BD ya tiene la columna)
        if (reportarIp) {
          try {
            await conn.query(
              'UPDATE tablets SET version = ?, last_conn = NOW(), ip = ? WHERE delegacion = ?',
              [version, ipLocal(), delegacion]
            );
          } catch (error) {
            if (error.code !== 'ER_BAD_FIELD_ERROR') throw error;
            reportarIp = false;
          }
        }
        if (!reportarIp) {
          await conn.query(
            'UPDATE tablets SET version = ?, last_conn = NOW() WHERE delegacion = ?',
            [version, delegacion]
          );
        }
      } else {
        // 3. Si no existe, insertar
        const [insertResult] = await conn.query(
          'INSERT INTO tablets (delegacion, version, last_conn) VALUES (?, ?, NOW())',
          [delegacion, version]
        );
        tabletId = insertResult.insertId;
      }

      // 4. Avisos para la pantalla. Sin la tabla (migración de FlexA sin aplicar), ninguno
      try {
        const [filas] = await conn.query(AVISOS_SQL, [tabletId]);
        ponerAvisos(filas);
      } catch (error) {
        if (error.code !== 'ER_NO_SUCH_TABLE') console.error('Error leyendo los avisos:', error.message);
      }

      // 5. Cerrar un log abierto si existiera
      await conn.query(
        `UPDATE tablets_logs
          SET time_fixed = NOW()
          WHERE id_tablet = ?
            AND time_fixed IS NULL
            AND id = (
              SELECT id FROM (
                SELECT MAX(id) AS id
                FROM tablets_logs
                WHERE id_tablet = ? AND time_fixed IS NULL
              ) AS sub
            )`,
        [tabletId, tabletId]
      );

    } catch (error) {
      if (error.code !== 'ER_LOCK_WAIT_TIMEOUT') {
        console.error('Error en operación con base de datos:', error);
      }
    } finally {
      // innodb_lock_wait_timeout es de sesión: si no se restaura, la conexión vuelve al pool con
      // 5s y los fichajes que la reutilicen fallan por lock antes de tiempo. Si ni eso responde,
      // la conexión está rota y se descarta en vez de devolverla al pool
      try {
        await conn.query('SET SESSION innodb_lock_wait_timeout = DEFAULT');
        conn.release();
      } catch {
        conn.destroy();
      }
    }

  } catch (err) {
    console.error('Error manteniendo conexión: ', err);
  } finally {
    keepAliveRunning = false;
  }
};
if (!isTest) {
  setInterval(latir, 60000);
  latir();
}

// Dispara un evento en el notificationService de FlexA. Destinatarios, plantilla y
// remitente los decide la regla de ese event_type en Config → Notificaciones.
// Fire-and-forget: un fallo solo se registra, nunca afecta a la respuesta de la tablet.
function emitNotification(eventType, payload, { priority = 'normal', dedupeKey = null } = {}) {
  fetch(`${urlFlexa()}/api/notifications/emit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': process.env.NOTIFICATIONS_API_KEY,
    },
    body: JSON.stringify({ event_type: eventType, payload, priority, dedupeKey }),
  })
    .then(async (r) => {
      if (!r.ok) console.error(`Error emitiendo ${eventType}:`, r.status, await r.text());
    })
    .catch((err) => console.error(`Error emitiendo ${eventType}:`, err));
}

// Lo consulta setup.ps1 tras actualizar para saber si ha arrancado la versión nueva. No toca la BD
// a propósito: una caída de MySQL no debe provocar una vuelta atrás.
app.get('/api/health', (req, res) => {
  res.json({ ok: true, version });
});

// ─── Configuración de la tablet desde la propia app (ver tabletConfig.js) ───

// La API escucha en toda la red: estas rutas solo se atienden desde la propia tablet
const soloLocal = (req, res, next) => {
  const { remoteAddress, localAddress } = req.socket;
  if (/^(::1|(::ffff:)?127\.)/.test(remoteAddress || '') || remoteAddress === localAddress) return next();
  res.status(403).json({ error: 'Solo disponible desde la tablet' });
};

// PIN del panel: el asignado en FlexA (ver tabletPin.js).
// Tras varios fallos seguidos se bloquea un rato: un PIN de 4 cifras se adivinaría probando.
const PIN_MAX_FALLOS = 5;
const PIN_BLOQUEO_MS = 5 * 60 * 1000;
let pinFallos = 0;
let pinBloqueadoHasta = 0;

const hashPin = async () => {
  if (conFlexa()) return (await latidoFlexa()).config_pin_hash || null;
  const [rows] = await db.query(
    'SELECT config_pin_hash FROM tablets WHERE delegacion = ? AND config_pin_hash IS NOT NULL ORDER BY id DESC LIMIT 1',
    [delegacionActual()]
  );
  return rows[0]?.config_pin_hash || null;
};

const requierePin = async (req, res, next) => {
  if (Date.now() < pinBloqueadoHasta) {
    return res.status(429).json({ error: `Demasiados intentos. Espera ${Math.ceil((pinBloqueadoHasta - Date.now()) / 60000)} min` });
  }
  let resultado;
  try {
    resultado = await comprobarPin(hashPin, req.body?.pin);
  } catch (error) {
    return res.status(502).json({
      error: error.status === 401
        ? 'FlexA no reconoce la clave de esta tablet: descarga otro asistente en Config > Tablets y ejecútalo aquí'
        : 'No se puede comprobar el PIN: sin conexión con FlexA',
    });
  }
  if (resultado === 'sin-pin') {
    return res.status(503).json({ error: 'Esta tablet no tiene PIN: asígnalo en FlexA, Config > Tablets' });
  }
  if (resultado !== 'ok') {
    pinFallos += 1;
    if (pinFallos >= PIN_MAX_FALLOS) {
      pinFallos = 0;
      pinBloqueadoHasta = Date.now() + PIN_BLOQUEO_MS;
    }
    return res.status(403).json({ error: 'PIN incorrecto' });
  }
  pinFallos = 0;
  next();
};

app.get('/api/config', soloLocal, (req, res) => {
  res.json(sinClave(leerConfig()));
});

// Avisos puestos en FlexA para la pantalla de inicio (ver avisos.js)
app.get('/api/avisos', (req, res) => {
  res.json({ avisos: avisosVigentes() });
});

// Imagen de la pantalla de inicio subida en FlexA. version null = la que lleva la app
app.get('/api/pantalla-inicio', async (req, res) => {
  res.json({ version: await versionPantalla() });
});

app.get('/api/pantalla-inicio/imagen', (req, res) => {
  const imagen = imagenPantalla();
  if (!imagen) return res.status(404).end();
  res.set({ 'Content-Type': imagen.mime, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
  res.send(imagen.datos);
});

// Comprueba el PIN y devuelve lo que el panel no sabe: las delegaciones para elegir y la URL de FlexA. Sin BD se puede configurar igualmente
app.post('/api/config/acceso', soloLocal, requierePin, async (req, res) => {
  const empresas = async () => (await empresasFlexa().catch(() => [])).map((e) => e.nombre);
  if (conFlexa()) {
    // La delegación es la de la clave: no se elige aquí
    const { delegacion } = await latidoFlexa().catch(() => ({ delegacion: null }));
    return res.json({ delegaciones: [], flexaUrl: urlFlexa(), conFlexa: true, delegacionFlexa: delegacion, empresas: await empresas() });
  }
  try {
    const [rows] = await db.query(
      'SELECT delegacion FROM tablets WHERE delegacion IS NOT NULL UNION SELECT nombre FROM delegaciones ORDER BY 1'
    );
    res.json({ delegaciones: rows.map((r) => r.delegacion), flexaUrl: urlFlexa(), empresas: await empresas() });
  } catch (error) {
    console.error('Error obteniendo las delegaciones:', error);
    res.json({ delegaciones: [], flexaUrl: urlFlexa(), empresas: await empresas() });
  }
});

app.put('/api/config', soloLocal, requierePin, async (req, res) => {
  try {
    const { error: errorCambios, config: nueva } = aplicarCambios(req.body.cambios);
    if (errorCambios) return res.status(400).json({ error: errorCambios });
    const clave = claveFlexa(nueva);
    if (clave && (clave !== claveFlexa() || urlFlexa(nueva) !== urlFlexa())) {
      const errorFlexa = await probarFlexa(urlFlexa(nueva), clave);
      if (errorFlexa) return res.status(400).json({ error: errorFlexa });
    }
    const { error, config } = guardarConfig(req.body.cambios);
    if (error) return res.status(400).json({ error });
    console.log('Configuración de la tablet cambiada:', Object.keys(req.body.cambios).join(', '));
    res.json(sinClave(config));
  } catch (error) {
    console.error('Error guardando la configuración:', error);
    res.status(500).json({ error: 'No se pudo guardar la configuración' });
  }
});

// Contesta cuando Windows da o deniega el permiso; después la propia desinstalación cierra la app
app.post('/api/desinstalar', soloLocal, requierePin, async (req, res) => {
  if (!esInstalacion()) return res.status(409).json({ error: 'Esta copia no está instalada con el asistente: bórrala a mano' });
  try {
    if (!(await desinstalar())) return res.status(403).json({ error: 'Windows no ha dado permiso de administrador: no se ha desinstalado nada' });
    res.json({ success: true });
  } catch (error) {
    console.error('Error lanzando la desinstalación:', error);
    res.status(500).json({ error: 'No se pudo iniciar la desinstalación' });
  }
});

app.post('/api/validate', porFlexa('POST', 'validar'), async (req, res) => {
  const { cardNumber } = req.body;
  
  if (!cardNumber) {
    return res.status(400).json({ error: 'Falta cardNumber' });
  }
  try {
    const [rows] = await db.query(`
      SELECT
        u.id as id_user,
        u.nombre,
        u.chofer,
        rn.in_time,
        rn.pause_time,
        rn.restart_time,
        rn.out_time,
        p.pause,
        p.restart,
        timediff(rn.restart_time, rn.pause_time) as total_break,
        ifnull(rv.inicio, '00:00:00') as inicio_viaje,
        ifnull(rv.fin, '00:00:00') as fin_viaje,
        rv.vehiculos_matricula as last_vehicle,
        rn.intensivo,
        rn.dia_fichaje,
        ra.id as advance_id,
        ra.accepted as advance_accepted,
        ra.user_notified,
        ra.amount as advance_amount

      FROM users u
      LEFT JOIN registros_new rn 
          ON u.nombre = rn.usuario
      LEFT JOIN (
          SELECT p1.*
          FROM pausas p1
          INNER JOIN (
              SELECT registro_id, MAX(id) AS last_id
              FROM pausas
              GROUP BY registro_id
          ) p2 ON p1.id = p2.last_id
      ) p ON rn.id = p.registro_id
      LEFT JOIN (
          SELECT rv1.*
          FROM registros_vehiculos rv1
          INNER JOIN (
              SELECT registro_id, MAX(id) AS last_id
              FROM registros_vehiculos
              GROUP BY registro_id
          ) rv2 ON rv1.id = rv2.last_id
      ) rv ON rn.id = rv.registro_id
      LEFT JOIN (
          SELECT ra1.*
          FROM registros_anticipos ra1
          INNER JOIN (
              SELECT id_user, MAX(id) AS last_id
              FROM registros_anticipos
              GROUP BY id_user
          ) ra2 ON ra1.id = ra2.last_id
      ) ra ON u.id = ra.id_user
      WHERE u.nfc_id = ?
        AND rn.fecha = CURDATE()
      ORDER BY rn.id DESC
      LIMIT 1;
    `, [cardNumber]);

    if (rows.length === 0) {
      console.log('nop')
      return res.status(404).json({ valid: false, message: 'Tarjeta no válida' });
    }
    console.log("Esto sera userData: ", rows[0])
    await db.query('UPDATE registros_anticipos SET user_notified = 1 where id = ?',
    [ rows[0].advance_id ]);

    return res.json({ valid: true, data: rows[0] });
  } catch (error) {
    console.log('nop')
    console.error(error);
    return res.status(500).json({ error: 'Error en la base de datos' });
  }
});

app.put('/api/update-fichaje', porFlexa('PUT', 'fichaje'), async (req, res) => {
  const { nfc_id, nombre, in_time, out_time, pause_time, restart_time, pause, restart, pauseState, action, delegacion } = req.body;
  let { fechaTarget } = req.body;
  console.log('Datos:', req.body)

  let fechaTargetSQL;

  if (action === 'out' && in_time && out_time < '08:00:00') {
    console.log("🕒 Fichaje nocturno detectado, aplicando fecha del día anterior");
    fechaTargetSQL = 'DATE_SUB(CURDATE(), INTERVAL 1 DAY)';
  } else if (fechaTarget && /^\d{4}-\d{2}-\d{2}$/.test(fechaTarget)) {
    fechaTargetSQL = `'${fechaTarget}'`;
  } else {
    fechaTargetSQL = 'CURDATE()';
  }

  const query = `
    UPDATE registros_new 
    JOIN users ON registros_new.id_user = users.id
    SET 
      in_time = CASE WHEN ? <> '00:00:00' THEN ? ELSE in_time END,
      out_time = CASE WHEN ? <> '00:00:00' THEN ? ELSE out_time END,
      pause_time = CASE WHEN ? <> '00:00:00' THEN ? ELSE pause_time END,
      restart_time = CASE WHEN ? <> '00:00:00' THEN ? ELSE restart_time END,
      delegacion_fichaje = CASE WHEN ? IS NOT NULL THEN ? ELSE delegacion_fichaje END
    WHERE users.nfc_id = ? AND fecha = ${fechaTargetSQL}
  `;
  console.log('la query es: ' + query)
  // getConnection/beginTransaction dentro del try: si fallan (conexión rota), la conexión se
  // libera igualmente en el finally en vez de quedarse fuera del pool para siempre
  let conn;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();

    await conn.query(query, [
      in_time, in_time,             // para el primer CASE
      out_time, out_time,           // segundo CASE
      pause_time, pause_time,       // tercero
      restart_time, restart_time,   // cuarto
      delegacion, delegacion,       // quinto
      nfc_id                        // WHERE usuario = ?
    ]);

    if (action === 'pause_restart' ) {
      if (pauseState === 'available') {
        await conn.query(`
          INSERT INTO pausas (registro_id, pause)
          VALUES (
            (SELECT id FROM registros_new WHERE usuario = ? AND fecha = CURDATE() LIMIT 1),
            ?
          )
        `, [nombre, pause]);
      } else if (pauseState === 'processing') {
        const [rows] = await conn.query(`
          SELECT p.id FROM pausas p
          JOIN registros_new rn ON p.registro_id = rn.id
          WHERE rn.usuario = ? AND rn.fecha = CURDATE()
          ORDER BY p.id DESC LIMIT 1
        `, [nombre]);
        if (rows.length > 0) {
          await conn.query(`
            UPDATE pausas SET restart = ? WHERE id = ?
          `, [restart, rows[0].id]);
        }
      }
    }

    await conn.commit();
    res.json({ success: true });

    // Aviso de fichaje en día no laboral (festivo, vacaciones...). El dedupeKey por registro
    // hace que solo se notifique el primer fichaje del día aunque se emita en cada acción.
    try {
      const [registroRows] = await conn.query(`
        SELECT rn.id, rn.id_user, rn.usuario, rn.tipo_fichaje, rn.tipo_inicial,
          DATE_FORMAT(rn.fecha, '%d/%m/%Y') AS fecha
        FROM registros_new rn
        JOIN users u ON rn.id_user = u.id
        WHERE u.nfc_id = ? AND rn.fecha = ${fechaTargetSQL}
        LIMIT 1
      `, [nfc_id]);
      const registro = registroRows[0];

      if (registro && registro.tipo_fichaje && registro.tipo_fichaje !== 'Laboral' && registro.tipo_fichaje !== 'No Laboral' && registro.tipo_inicial !== 'I') {
        const hora = new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
        emitNotification('fichaje.aviso_no_laboral', {
          user_id: registro.id_user,
          idRegistro: registro.id,
          nombre: registro.usuario,
          fecha: registro.fecha,
          tipo_fichaje: registro.tipo_fichaje,
          accion: action,
          hora,
          delegacion,
          subject: 'Fichaje en día no laboral FlexA',
          title: 'Fichaje en día no laboral',
          body: `${registro.usuario} ha fichado el ${registro.fecha} a las ${hora} (día ${registro.tipo_fichaje}) mediante la tablet de ${delegacion}.`,
          link: '/fichajes',
          type: 'info',
        }, { dedupeKey: `fichaje-no-laboral-${registro.id}` });
      }
    } catch (notifErr) {
      console.error('Error comprobando tipo_fichaje para aviso de día no laboral:', notifErr);
    }

  } catch (err) {
    await conn?.rollback().catch(() => {});

    console.error("❌ ERROR actualizando fichaje:");
    console.error("Mensaje:", err.message);
    console.error("Código:", err.code);
    console.error("Stack:", err.stack);
    console.error("Datos recibidos:", JSON.stringify(req.body, null, 2));

    res.status(500).json({ 
      error: "Error en la base de datos", 
      details: err.message 
    });
  } finally {
    conn?.release();
  }
});

app.post('/procesarRegistrosVehiculos', porFlexa('POST', 'viaje'), async (req, res) => {
  console.log('Procesando registro de vehículo:', req.body);
  let {
    usuario,
    inicio_viaje,
    fin_viaje,
    selectedVehicle,
    kmsSubmit,
    kmsProximaRevisionManual
  } = req.body;
  
  const esViajeEnCurso = inicio_viaje !== '00:00:00' && fin_viaje === '00:00:00';

  if (kmsProximaRevisionManual === '') {
    kmsProximaRevisionManual = null;
  }
  const conn = await db.getConnection();
  try {

    await conn.beginTransaction();

    // 1. Obtener registro_id
    const [registroRows] = await conn.query(
      'SELECT id FROM registros_new WHERE usuario = ? AND fecha = CURDATE()',
      [usuario]
    );
    if (registroRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Registro no encontrado' });
    }

    const registroId = registroRows[0].id;
    console.log('Registro ID:', registroId);

    // 2. Actualizar tabla vehiculos
    await conn.query(
      `UPDATE vehiculos
        SET 
          kms = ?, 
          kms_proxima_revision = CASE 
            WHEN ? IS NOT NULL THEN ?
            ELSE kms_proxima_revision
          END
        WHERE matricula = ?;
      `,
      [kmsSubmit, kmsProximaRevisionManual, kmsProximaRevisionManual, selectedVehicle]
    );

    // 3. Actualizar registros_new
    // await conn.query(
    //   'UPDATE registros_new SET matricula = ?, kms_prox_revision = ? WHERE usuario = ? AND fecha = CURDATE()',
    //   [selectedVehicle, kmsProximaRevisionManual, usuario]
    // );

    // 4. Insertar o actualizar viaje
    if (esViajeEnCurso) {
      // Finalizar viaje
      await conn.query(
        `
        UPDATE registros_vehiculos 
        SET fin = CURTIME(), vehiculos_matricula = ?, kms_out = ?, kms_proxima_revision = ?
        WHERE registro_id = ?
        ORDER BY id DESC LIMIT 1
      `,
        [selectedVehicle, kmsSubmit, kmsProximaRevisionManual, registroId]
      );
    } else {
      // Nuevo viaje
      await conn.query(
        `
        INSERT INTO registros_vehiculos (vehiculos_matricula, kms_in, inicio, kms_proxima_revision, registro_id)
        VALUES (?, ?, CURTIME(), ?, ?)
      `,
        [selectedVehicle, kmsSubmit, kmsProximaRevisionManual, registroId]
      );
    }

    await conn.commit();
    res.status(200).json({ success: true });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('❌ Error en /procesarRegistrosVehiculos:', err);
    res.status(500).json({ success: false, message: 'Error procesando registro de vehículo' });
  } finally {
    conn.release();
  }
});

app.post('/vehiculos', porFlexa('GET', 'vehiculos'), async (req, res) => {
  console.log('Recibiendo solicitud de vehículos');

  try {
    const [rows] = await db.query('SELECT * FROM vehiculos');

    res.json(rows);
  } catch (error) {
    console.error('Error en la base de datos:', error);
    res.status(500).json({ error: 'Error interno' });
  }
});

app.post('/procesarAnticipos', porFlexa('POST', 'anticipo'), async (req, res) => {
  const { id_user, nombre, amount, delegacion } = req.body;

  try {
    const [result] = await db.query(
      'INSERT INTO registros_anticipos (id_user, amount) VALUES (?, ?)',
      [id_user, amount]
    );

    res.status(200).json({ success: true, message: 'Éxito al insertar registro anticipos ' });

    const idRegistro = result.insertId;

    emitNotification('anticipo.aviso_peticion', {
      user_id: id_user,
      idRegistro,
      nombre,
      amount,
      delegacion,
      subject: 'Petición anticipo FlexA',
      title: 'Petición de anticipo',
      body: `${nombre} ha pedido un anticipo de ${amount} € mediante la tablet de ${delegacion}.`,
      link: '/anticipos',
      type: 'info',
    }, { priority: 'high', dedupeKey: `anticipo-${idRegistro}` });
  } catch (err) {
    console.error('Error al insertar registro anticipos ', err)
    res.status(500).json({ success: false, message: 'Error al insertar registro anticipos ' });
  }
});

if (!isTest) {
  app.listen(PORT, () => {
    console.log(`API backend escuchando en http://localhost:${PORT}`);
  });
}

export default app;