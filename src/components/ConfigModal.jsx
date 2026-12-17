import { useEffect, useState } from 'react';
import Modal from 'react-modal';
import axios from 'axios';
import { showCustomToast } from './CustomToast';
import NumericPad from './NumericPad';
import config, { CAMPOS_CONFIGURABLES } from '../context/ConfigEnv';

Modal.setAppElement('#root');

const INACTIVIDAD_MS = 2 * 60 * 1000;
const EMPRESAS = ['ADALMO', 'FERRIMET', 'DRA']; // si FlexA no responde
const COLORES = [
  ['backgroundColor', 'Fondo de inicio'],
  ['backgroundColorOptions', 'Fondo de fichaje'],
  ['textColor', 'Textos y logo'],
];

// El .env admite nombres ("white") y el selector de color solo #rrggbb
const aHex = (color) => {
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.fillStyle = color;
  return /^#[0-9a-f]{6}$/i.test(ctx.fillStyle) ? ctx.fillStyle : '#000000';
};

// "flexa.adalmo.com:3002" -> "https://flexa.adalmo.com:3002". null si no es una dirección válida
const normalizarUrl = (texto) => {
  const t = texto.trim();
  try {
    return new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).origin;
  } catch {
    return null;
  }
};

const valoresActuales = () => ({
  delegacion: config.delegacion,
  empresa: config.empresa,
  anticiposEnabled: config.anticiposEnabled,
  ...Object.fromEntries(COLORES.map(([campo]) => [campo, aHex(config[campo])])),
});

const caja = { width: '100%', padding: 12, fontSize: '1.4rem', border: '3px solid #856594', borderRadius: 10, color: '#4b3a55', background: 'white' };
const boton = { padding: '14px 24px', fontSize: '1.4rem', borderRadius: 10, color: 'white' };

// Se monta al abrirlo y se desmonta al cerrarlo: cada vez vuelve a pedir el PIN
export default function ConfigModal({ onClose }) {
  const [pin, setPin] = useState('');
  const [delegaciones, setDelegaciones] = useState(null); // null = PIN sin validar
  const [inicial, setInicial] = useState(valoresActuales);
  const [valores, setValores] = useState(inicial);
  const [guardando, setGuardando] = useState(false);
  const [desinstalacion, setDesinstalacion] = useState(null); // null | 'confirmar' | 'en-marcha'
  const [flexa, setFlexa] = useState({ conFlexa: false }); // lo que dice la API al entrar

  // Si alguien lo deja abierto, la tablet tiene que volver a admitir fichajes
  useEffect(() => {
    let temporizador;
    const reiniciar = () => {
      clearTimeout(temporizador);
      temporizador = setTimeout(onClose, INACTIVIDAD_MS);
    };
    reiniciar();
    window.addEventListener('pointerdown', reiniciar);
    return () => {
      clearTimeout(temporizador);
      window.removeEventListener('pointerdown', reiniciar);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pulsarTecla = (tecla) => setPin((p) => (tecla === '⌫' ? p.slice(0, -1) : (p + tecla).slice(0, 12)));

  const validarPin = async () => {
    setGuardando(true);
    try {
      const { data } = await axios.post(`http://${config.url}:3000/api/config/acceso`, { pin });
      const actuales = { ...inicial, flexaUrl: data.flexaUrl, flexaClave: '' };
      setInicial(actuales);
      setValores(actuales);
      setFlexa(data);
      setDelegaciones(data.delegaciones);
    } catch (err) {
      setPin('');
      showCustomToast({ type: 'error', message: err.response?.data?.error || 'No se pudo comprobar el PIN' });
    }
    setGuardando(false);
  };

  const cambiar = (campo, valor) => setValores((v) => ({ ...v, [campo]: valor }));
  // Solo lo que se ha tocado: el resto sigue dependiendo del .env
  const cambios = Object.fromEntries(Object.entries(valores).filter(([k, v]) => v !== inicial[k]));
  const hayCambios = Object.keys(cambios).length > 0;
  // La actual puede venir abreviada del .env ("dra" es "DRA BALEAR"): se enseña la de FlexA
  const empresas = flexa.empresas?.length ? flexa.empresas : EMPRESAS;
  const empresaActual = valores.empresa.trim().toUpperCase();
  const empresaElegida = empresas.find((e) => e.toUpperCase() === empresaActual)
    || empresas.find((e) => e.toUpperCase().startsWith(`${empresaActual} `));
  const opcionesDelegacion = [...new Set([config.delegacion, ...(delegaciones || [])])];

  const guardar = () => {
    if (cambios.flexaClave && !/^ft_[\w-]{32}$/.test(cambios.flexaClave)) {
      return showCustomToast({ type: 'error', message: 'La clave de FlexA no está completa' });
    }
    if (!cambios.flexaUrl && cambios.flexaUrl !== '') return enviar(cambios);
    const flexaUrl = normalizarUrl(cambios.flexaUrl);
    if (!flexaUrl) return showCustomToast({ type: 'error', message: 'La dirección de FlexA no es válida' });
    enviar({ ...cambios, flexaUrl });
  };

  const enviar = async (datos) => {
    setGuardando(true);
    try {
      await axios.put(`http://${config.url}:3000/api/config`, { pin, cambios: datos });
      window.location.reload(); // vuelve a la pantalla de inicio con la configuración nueva
    } catch (err) {
      console.error('Error guardando la configuración:', err);
      showCustomToast({ type: 'error', message: err.response?.data?.error || 'No se pudo guardar la configuración' });
      setGuardando(false);
    }
  };

  const desinstalar = async () => {
    setDesinstalacion('en-marcha');
    try {
      await axios.post(`http://${config.url}:3000/api/desinstalar`, { pin });
      // Si todo va bien la app se cierra sola en unos segundos
    } catch (err) {
      showCustomToast({ type: 'error', message: err.response?.data?.error || 'No se pudo desinstalar' });
      setDesinstalacion(null);
    }
  };

  return (
    <Modal
      isOpen
      onRequestClose={onClose}
      contentLabel="Configuración de la tablet"
      style={{
        content: { maxWidth: 1100, maxHeight: '90vh', margin: 'auto', border: '12px solid #856594', borderRadius: 10, padding: 24 },
        overlay: { backgroundColor: 'rgba(0, 0, 0, 0.5)' },
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 20 }}>
        <h2 style={{ color: '#856594', fontSize: '1.8rem', fontWeight: 700 }}>Configuración de la tablet</h2>
        <button type="button" onClick={onClose} aria-label="Cerrar" style={{ fontSize: '1.5rem' }}>❌</button>
      </div>

      {delegaciones === null ? (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20, maxWidth: 420, margin: '0 auto' }}>
          <p style={{ color: '#4b3a55', fontSize: '1.4rem' }}>Introduce el PIN</p>
          <div style={{ ...caja, height: 64, textAlign: 'center', letterSpacing: 12, fontSize: '2rem', lineHeight: '36px' }}>{'•'.repeat(pin.length)}</div>
          <NumericPad onKeyPress={pulsarTecla} />
          <button
            type="button"
            disabled={guardando || pin.length < 4}
            onClick={validarPin}
            style={{ ...boton, width: '90%', backgroundColor: guardando || pin.length < 4 ? 'gray' : '#856594' }}
          >
            Entrar
          </button>
        </div>
      ) : desinstalacion ? (
        <div style={{ color: '#4b3a55', fontSize: '1.3rem', maxWidth: 760, margin: '0 auto' }}>
          <p style={{ fontSize: '1.6rem', fontWeight: 700, marginBottom: 16 }}>¿Desinstalar FlexA de esta tablet?</p>
          <p style={{ marginBottom: 12 }}>
            Se borran la app, su configuración, los accesos directos y la actualización diaria. <strong>Aquí no se podrá fichar</strong> hasta
            volver a instalarla con un asistente nuevo de FlexA. Los fichajes ya hechos no se pierden.
          </p>
          <p>Windows pedirá permiso de administrador.</p>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 28 }}>
            <button type="button" disabled={desinstalacion === 'en-marcha'} onClick={() => setDesinstalacion(null)} style={{ ...boton, backgroundColor: '#8a8a8a' }}>
              Cancelar
            </button>
            <button
              type="button"
              disabled={desinstalacion === 'en-marcha'}
              onClick={desinstalar}
              style={{ ...boton, backgroundColor: desinstalacion === 'en-marcha' ? 'gray' : '#b3261e' }}
            >
              {desinstalacion === 'en-marcha' ? 'Desinstalando…' : 'Desinstalar'}
            </button>
          </div>
        </div>
      ) : (
      <>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, color: '#4b3a55', fontSize: '1.2rem' }}>
        <label>
          Delegación
          {flexa.conFlexa ? (
            <input type="text" disabled style={{ ...caja, background: '#eee' }} value={flexa.delegacionFlexa || 'Sin conexión con FlexA'} />
          ) : (
            <select style={caja} value={valores.delegacion} onChange={(e) => cambiar('delegacion', e.target.value)}>
              {opcionesDelegacion.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          )}
        </label>
        <label>
          Empresa (pantalla de inicio)
          <select style={caja} value={empresaElegida || valores.empresa} onChange={(e) => cambiar('empresa', e.target.value)}>
            {(empresaElegida ? empresas : [valores.empresa, ...empresas]).map((e) => <option key={e} value={e}>{e}</option>)}
          </select>
        </label>
        {COLORES.map(([campo, nombre]) => (
          <label key={campo}>
            {nombre}
            <input type="color" style={{ ...caja, height: 60, padding: 6 }} value={valores[campo]} onChange={(e) => cambiar(campo, e.target.value)} />
          </label>
        ))}
        <label>
          Servidor de FlexA
          <input type="text" inputMode="url" autoComplete="off" spellCheck={false} style={caja} value={valores.flexaUrl} onChange={(e) => cambiar('flexaUrl', e.target.value)} />
        </label>
        <div>
          <label>
            Clave de FlexA
            <input
              type="text"
              autoComplete="off"
              spellCheck={false}
              style={caja}
              disabled={valores.flexaClave === null}
              placeholder={flexa.conFlexa ? 'Puesta: ficha por FlexA' : 'Sin clave: ficha en la base de datos'}
              value={valores.flexaClave || ''}
              onChange={(e) => cambiar('flexaClave', e.target.value.trim())}
            />
          </label>
          {flexa.conFlexa && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8, fontSize: '1rem' }}>
              <input type="checkbox" style={{ width: 24, height: 24 }} checked={valores.flexaClave === null} onChange={(e) => cambiar('flexaClave', e.target.checked ? null : '')} />
              Quitar la clave y fichar en la base de datos
            </label>
          )}
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 14, gridColumn: '1 / -1' }}>
          <input type="checkbox" style={{ width: 34, height: 34 }} checked={valores.anticiposEnabled} onChange={(e) => cambiar('anticiposEnabled', e.target.checked)} />
          Mostrar el botón de anticipos
        </label>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 28 }}>
        <button
          type="button"
          disabled={guardando}
          onClick={() => enviar(Object.fromEntries(CAMPOS_CONFIGURABLES.map((c) => [c, null])))}
          style={{ ...boton, backgroundColor: '#8a8a8a' }}
        >
          Restaurar valores originales
        </button>
        <button
          type="button"
          disabled={guardando || !hayCambios}
          onClick={guardar}
          style={{ ...boton, backgroundColor: guardando || !hayCambios ? 'gray' : '#856594' }}
        >
          {guardando ? 'Guardando…' : 'Guardar'}
        </button>
      </div>
      <button
        type="button"
        disabled={guardando}
        onClick={() => setDesinstalacion('confirmar')}
        style={{ marginTop: 20, color: '#b3261e', fontSize: '1.1rem', textDecoration: 'underline' }}
      >
        Desinstalar FlexA de esta tablet
      </button>
      </>
      )}
    </Modal>
  );
}
