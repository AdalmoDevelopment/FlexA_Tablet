// Imagen de la pantalla de inicio de la empresa de la tablet, subida en FlexA (Config → Empresas). Se
// guarda una copia en disco para seguir enseñándola sin red o al arrancar. Sin imagen en FlexA, la
// pantalla usa la que lleva la app. No necesita la clave de la tablet.
import fs from 'fs';
import path from 'path';
import { leerConfig, urlFlexa } from './tabletConfig.js';

const ESPERA_MS = 4000;
const CADA_MS = 5 * 60 * 1000;
const ruta = () => process.env.TABLET_PANTALLA_FILE || path.resolve('tablet-pantalla.json');

const normaliza = (nombre) => String(nombre || '').trim().toUpperCase();
// En el .env la empresa puede ir abreviada: "dra" es "DRA BALEAR"
const mismaEmpresa = (nombre, buscada) => {
  const [a, b] = [normaliza(nombre), normaliza(buscada)];
  return a === b || (b !== '' && a.startsWith(`${b} `));
};

const pedir = async (camino) => {
  const r = await fetch(`${urlFlexa()}${camino}`, { signal: AbortSignal.timeout(ESPERA_MS) });
  if (!r.ok) throw new Error(`FlexA ha respondido ${r.status}`);
  return r;
};

// Empresas del grupo: [{ id, nombre, version | null }]
export const empresasFlexa = async () => {
  const lista = await (await pedir('/api/empresas-tablet')).json();
  if (!Array.isArray(lista)) throw new Error('Respuesta no válida');
  return lista;
};

// De qué es la copia: si cambia la empresa o el servidor, la anterior no vale
const origen = () => `${urlFlexa()}|${normaliza(leerConfig().empresa || process.env.VITE_EMPRESA_GLOBAL)}`;

let copia; // { origen, version: null | string, mime, datos (base64) }
const leerCopia = () => {
  if (!copia) {
    try {
      copia = JSON.parse(fs.readFileSync(ruta(), 'utf8'));
    } catch {
      copia = {};
    }
  }
  return copia.origen === origen() ? copia : null;
};

const guardarCopia = (nueva) => {
  copia = nueva;
  const tmp = `${ruta()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(nueva));
  fs.renameSync(tmp, ruta());
};

async function descargar() {
  const de = origen();
  const buscada = de.split('|')[1];
  const lista = await empresasFlexa();
  const empresa = lista.find((e) => normaliza(e.nombre) === buscada) || lista.find((e) => mismaEmpresa(e.nombre, buscada));
  const version = empresa?.version ? `${empresa.id}-${empresa.version}` : null;
  const actual = leerCopia();
  if (actual && actual.version === version) return;
  if (!version) return guardarCopia({ origen: de, version: null });

  const r = await pedir(`/api/empresas-tablet/${empresa.id}?v=${empresa.version}`);
  const mime = r.headers.get('content-type') || '';
  if (!/^image\/(png|jpeg|webp)$/.test(mime)) throw new Error(`No es una imagen (${mime})`);
  guardarCopia({ origen: de, version, mime, datos: Buffer.from(await r.arrayBuffer()).toString('base64') });
}

let enCurso = null;
let ultimo = { origen: null, hora: 0 };
function actualizar() {
  if (ultimo.origen === origen() && Date.now() - ultimo.hora < CADA_MS) return enCurso;
  ultimo = { origen: origen(), hora: Date.now() };
  enCurso = descargar()
    .catch((error) => console.error('No se pudo actualizar la imagen de inicio:', error.cause?.code || error.message))
    .finally(() => { enCurso = null; });
  return enCurso;
}

// Versión de la imagen que toca enseñar, o null si es la de la app. Con copia contesta al momento y la
// actualiza por detrás; sin ella espera a la descarga.
export async function versionPantalla() {
  const pendiente = actualizar();
  if (!leerCopia()) await pendiente;
  return leerCopia()?.version || null;
}

export const imagenPantalla = () => {
  const actual = leerCopia();
  return actual?.version ? { mime: actual.mime, datos: Buffer.from(actual.datos, 'base64') } : null;
};
