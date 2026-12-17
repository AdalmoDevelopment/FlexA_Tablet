// Avisos que FlexA manda poner en la pantalla de inicio (Config → Tablets → Avisos). Llegan con cada latido y se
// sustituyen enteros: el que se quita en FlexA desaparece al siguiente. Sin conexión se siguen enseñando los últimos
// hasta su hora de fin, contada con el reloj de la tablet (FlexA manda los segundos que quedan, no la hora).
let avisos = [];

export function ponerAvisos(lista) {
  if (!Array.isArray(lista)) return;
  const ahora = Date.now();
  avisos = lista
    .filter((a) => a && typeof a.texto === 'string' && a.texto.trim())
    .map((a) => ({
      id: a.id,
      texto: a.texto.slice(0, 500),
      caduca: a.quedan_seg == null ? null : ahora + Number(a.quedan_seg) * 1000,
    }));
}

export const avisosVigentes = () =>
  avisos.filter((a) => a.caduca === null || a.caduca > Date.now()).map(({ id, texto }) => ({ id, texto }));

// Los mismos que devuelve FlexA en el latido, para las tablets que aún van directas a MySQL
export const AVISOS_SQL = `SELECT id, texto, TIMESTAMPDIFF(SECOND, NOW(), hasta) AS quedan_seg FROM tablets_avisos
  WHERE (id_tablet = ? OR id_tablet IS NULL) AND (hasta IS NULL OR hasta > NOW()) ORDER BY id`;
