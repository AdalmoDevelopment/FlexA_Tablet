// Cliente de la API de tablets de FlexA (FichaFlex_Web, server/routes/tablet.js). Con clave puesta, la
// tablet ficha a través de FlexA; sin ella, la API local sigue yendo directa a MySQL.
import { claveFlexa, urlFlexa } from './tabletConfig.js';

const ESPERA_MS = 10000;

export const conFlexa = () => Boolean(claveFlexa());

// { status, body }. Lanza un error si FlexA no contesta o no contesta en JSON
export async function pedirFlexa(method, ruta, datos, { url = urlFlexa(), clave = claveFlexa() } = {}) {
  const r = await fetch(`${url}/api/tablet/${ruta}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-tablet-key': clave },
    body: method === 'GET' ? undefined : JSON.stringify(datos ?? {}),
    signal: AbortSignal.timeout(ESPERA_MS),
  });
  return { status: r.status, body: await r.json() };
}

// Middleware: con clave responde FlexA; sin ella sigue el handler de siempre
export const porFlexa = (method, ruta) => async (req, res, next) => {
  if (!conFlexa()) return next();
  try {
    const { status, body } = await pedirFlexa(method, ruta, req.body);
    if (status >= 400) console.error(`FlexA ha respondido ${status} en ${ruta}:`, body?.error || body?.message);
    res.status(status).json(body);
  } catch (error) {
    console.error(`FlexA no responde (${ruta}):`, error.cause?.code || error.message);
    res.status(502).json({ success: false, error: 'FlexA no responde', message: 'FlexA no responde' });
  }
};

// Antes de guardar otra URL o clave: con una errónea la tablet se quedaría sin poder fichar.
// Devuelve el error para el usuario, o null si conecta.
export async function probarFlexa(url, clave) {
  try {
    const { status, body } = await pedirFlexa('GET', 'vehiculos', null, { url, clave });
    if (status === 200) return null;
    if (status === 401) return 'FlexA no reconoce la clave de la tablet';
    return `FlexA ha respondido con un error: ${body?.error || status}`;
  } catch {
    return `No se puede conectar con FlexA en ${url}`;
  }
}
