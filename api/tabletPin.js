// PIN del panel de configuración. Se asigna en FlexA (Config → Tablets), que guarda su hash en
// tablets.config_pin_hash. Sin PIN asignado allí el panel no se puede abrir.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const ESPERA_MS = 4000;
const rutaCopia = () => process.env.TABLET_PIN_FILE || path.resolve('tablet-pin.json');

// Mismo formato que FlexA, server/utils/pinTablet.js: scrypt$<sal>$<hash>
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

// Se llama también en cada latido: el panel se tiene que poder abrir aunque la clave deje de valer
export function recordarPin(hash) {
  if (hash === leerCopia()) return;
  try {
    fs.writeFileSync(rutaCopia(), JSON.stringify({ hash }));
  } catch (error) {
    console.error('No se pudo guardar la copia del PIN:', error.message);
  }
}

// Hash asignado en FlexA. Si no contesta se usa el último conocido, para poder configurar la
// tablet justo cuando algo va mal; sin ninguno, lanza el error: no se sabe si tiene PIN.
// Si la columna aún no existe, como si no hubiera ninguno.
async function hashDeFlexa(consultarHash) {
  let temporizador;
  try {
    const hash = await Promise.race([
      consultarHash(),
      new Promise((_, reject) => {
        temporizador = setTimeout(() => reject(new Error('Sin respuesta')), ESPERA_MS);
      }),
    ]);
    recordarPin(hash);
    return hash;
  } catch (error) {
    if (error.code === 'ER_BAD_FIELD_ERROR') return null;
    console.error('No se pudo consultar el PIN en FlexA, se usa el último conocido:', error.message);
    const copia = leerCopia();
    if (!copia) throw error;
    return copia;
  } finally {
    clearTimeout(temporizador);
  }
}

// consultarHash: async () => hash o null. Devuelve 'ok' | 'incorrecto' | 'sin-pin'. Lanza un error si no
// se puede consultar y no hay copia
export async function comprobarPin(consultarHash, pin) {
  const hash = await hashDeFlexa(consultarHash);
  if (!hash) return 'sin-pin';
  return typeof pin === 'string' && coincideHash(pin, hash) ? 'ok' : 'incorrecto';
}
