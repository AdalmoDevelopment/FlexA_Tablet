import { useEffect } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import config from '../context/ConfigEnv';
import { showCustomToast } from './CustomToast';

const CADA_MS = 15 * 1000;
const idToast = (aviso) => `aviso-${aviso.id}`;

// Avisos puestos en FlexA (Config → Tablets → Avisos), como las notificaciones de siempre pero fijos, abajo. No cogen
// el foco: la tarjeta se sigue leyendo. Se van cuando los quitan en FlexA, llega su hora de fin o se pasa a fichar
export default function AvisosTablet() {
  useEffect(() => {
    let visibles = new Set();
    const mostrar = (avisos) => {
      const nuevos = new Set(avisos.map(idToast));
      visibles.forEach((id) => { if (!nuevos.has(id)) toast.dismiss(id); });
      avisos.forEach((a) => showCustomToast({
        id: idToast(a), type: 'warning', message: a.texto, duration: Infinity, position: 'top-center', height: 'auto', width: '600px',
      }));
      visibles = nuevos;
    };
    const consultar = () => axios.get(`http://${config.url}:3000/api/avisos`)
      .then(({ data }) => mostrar(Array.isArray(data.avisos) ? data.avisos : []))
      .catch(() => { /* si la API no contesta se quedan los que había */ });
    consultar();
    const intervalo = setInterval(consultar, CADA_MS);
    return () => {
      clearInterval(intervalo);
      visibles.forEach((id) => toast.dismiss(id));
    };
  }, []);

  return null;
}
