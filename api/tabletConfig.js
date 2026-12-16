// Configuración de esta tablet editable desde la propia app (acceso oculto con PIN).
// Se guarda en tablet-config.json y tiene prioridad sobre el .env, sin recompilar. Solo contiene lo
// que se ha cambiado: lo demás sigue saliendo del .env. El fichero no se versiona, así que sobrevive
// a las actualizaciones. Cuando la configuración venga de FlexA, será su copia local.
import fs from 'fs';
import path from 'path';

const ruta = () => process.env.TABLET_CONFIG_FILE || path.resolve('tablet-config.json');

const esColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

// Solo protocolo, host y puerto: "https://flexa.adalmo.com:3002"
const esUrlBase = (v) => {
  try {
    return typeof v === 'string' && /^https?:/.test(v) && new URL(v).origin === v;
  } catch {
    return false;
  }
};

const CAMPOS = {
  flexaUrl: esUrlBase,
  // Se genera en FlexA (Config → Tablets); mismo formato que server/utils/claveTablet.js
  flexaClave: (v) => typeof v === 'string' && /^ft_[\w-]{32}$/.test(v),
  delegacion: (v) => typeof v === 'string' && v.trim() !== '' && v.length <= 45,
  empresa: (v) => typeof v === 'string' && v.trim() !== '' && v.length <= 60,
  anticiposEnabled: (v) => typeof v === 'boolean',
  backgroundColor: esColor,
  backgroundColorOptions: esColor,
  textColor: esColor,
};

export function leerConfig() {
  let datos;
  try {
    datos = JSON.parse(fs.readFileSync(ruta(), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('tablet-config.json ilegible, se usa el .env:', error.message);
    return {};
  }
  // Un valor no válido (fichero editado a mano) se ignora en vez de romper la pantalla
  return Object.fromEntries(Object.entries(datos || {}).filter(([k, v]) => Object.hasOwn(CAMPOS, k) && CAMPOS[k](v)));
}

// Backend de FlexA: lo puesto en el panel, el .env o el de producción
export const urlFlexa = (config = leerConfig()) =>
  (config.flexaUrl || process.env.FLEXA_BACK_URL || 'https://flexa.adalmo.com:3002').replace(/\/+$/, '');

// Clave para fichar a través de FlexA; sin ella la tablet va directa a MySQL
export const claveFlexa = (config = leerConfig()) => config.flexaClave || (process.env.FLEXA_TABLET_KEY || '').trim();

// Para la pantalla: sin la clave, que solo necesita esta API
export const sinClave = (config) => Object.fromEntries(Object.entries(config).filter(([k]) => k !== 'flexaClave'));

// null quita el cambio y vuelve al valor del .env. Devuelve { error } o { config }, sin guardar
export function aplicarCambios(cambios) {
  if (!cambios || typeof cambios !== 'object' || Array.isArray(cambios)) return { error: 'Faltan los cambios' };
  const config = leerConfig();
  for (const [campo, valor] of Object.entries(cambios)) {
    if (!Object.hasOwn(CAMPOS, campo)) return { error: `Campo no configurable: ${campo}` };
    if (valor === null) delete config[campo];
    else if (!CAMPOS[campo](valor)) return { error: `Valor no válido en ${campo}` };
    else config[campo] = valor;
  }
  return { config };
}

export function guardarConfig(cambios) {
  const { error, config } = aplicarCambios(cambios);
  if (error) return { error };
  // Se escribe aparte y se renombra: un corte a medias no deja el fichero roto
  const tmp = `${ruta()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2));
  fs.renameSync(tmp, ruta());
  return { config };
}
