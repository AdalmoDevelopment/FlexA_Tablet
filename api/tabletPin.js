// PIN del panel de configuración. Se asigna en FlexA (Config → Tablets), que guarda su hash en
// tablets.config_pin_hash. Sin PIN asignado allí vale el CONFIG_PIN del .env.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const ESPERA_MS = 4000;
const rutaCopia = () => process.env.TABLET_PIN_FILE || path.resolve('tablet-pin.json');

// Mismo formato que FichaFlex_Web, server/utils/pinTablet.js: scrypt$<sal>$<hash>
const coincideHash = (pin, guardado) => {
  const [tipo, sal, hash] = String(guardado).split('$');
  if (tipo !== 'scrypt' || !sal || !hash) return false;
  const esperado = Buffer.from(hash, 'hex');
  const calculado = crypto.scryptSync(pin, sal, 32);
  return esperado.length === calculado.length && crypto.timingSafeEqual(esperado, calculado);
};

const leerCopia = () => {
  try {
    return JSON.parse(fs.readFileSync(rutaCopia(), 'utf8')).hash || null;
  } catch {
    return null;
  }
};

// Hash asignado en FlexA. Si no contesta se usa el último conocido, para poder configurar la
// tablet justo cuando algo va mal. Si la columna aún no existe, como si no hubiera ninguno.
async function hashDeFlexa(consultarHash) {
  let temporizador;
  try {
    const hash = await Promise.race([
      consultarHash(),
      new Promise((_, reject) => {
        temporizador = setTimeout(() => reject(new Error('Sin respuesta')), ESPERA_MS);
      }),
    ]);
    if (hash !== leerCopia()) fs.writeFileSync(rutaCopia(), JSON.stringify({ hash }));
    return hash;
  } catch (error) {
    if (error.code === 'ER_BAD_FIELD_ERROR') return null;
    console.error('No se pudo consultar el PIN en FlexA, se usa el último conocido:', error.message);
    return leerCopia();
  } finally {
    clearTimeout(temporizador);
  }
}

// consultarHash: async () => hash o null. Devuelve 'ok' | 'incorrecto' | 'sin-pin'
export async function comprobarPin(consultarHash, pin) {
  const hash = await hashDeFlexa(consultarHash);
  const pinEnv = (process.env.CONFIG_PIN || '').trim();
  if (!hash && !/^\d{4,}$/.test(pinEnv)) return 'sin-pin';
  if (typeof pin !== 'string') return 'incorrecto';
  return (hash ? coincideHash(pin, hash) : pin === pinEnv) ? 'ok' : 'incorrecto';
}
