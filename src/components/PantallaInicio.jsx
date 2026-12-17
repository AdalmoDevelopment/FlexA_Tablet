import { useEffect, useState } from 'react';
import axios from 'axios';
import screenAdalmo from '../assets/screen_adalmo.png';
import screenFerrimet from '../assets/screen_ferrimet.png';
import screenDRA from '../assets/screen_dra.png';
import config from '../context/ConfigEnv';

const CADA_MS = 5 * 60 * 1000;

// Las que lleva la app, mientras la empresa no tenga una subida en FlexA (Config → Empresas).
// La empresa puede venir del .env ("dra") o de FlexA ("DRA BALEAR").
const DE_LA_APP = { ADALMO: screenAdalmo, FERRIMET: screenFerrimet, DRA: screenDRA };
const deLaApp = () => DE_LA_APP[String(config.empresa || '').trim().toUpperCase().split(' ')[0]];

// Fuera del componente: se desmonta en cada fichaje y al volver no debe parpadear.
// undefined = aún no se sabe; null = la de la app
let ultima;

export default function PantallaInicio() {
  const [version, setVersion] = useState(ultima);

  useEffect(() => {
    let montado = true;
    const cambiar = (v) => {
      ultima = v;
      if (montado) setVersion(v);
    };
    const consultar = () => axios.get(`http://${config.url}:3000/api/pantalla-inicio`)
      .then(({ data }) => cambiar(data.version || null))
      .catch(() => { if (ultima === undefined) cambiar(null); });
    consultar();
    const intervalo = setInterval(consultar, CADA_MS);
    return () => {
      montado = false;
      clearInterval(intervalo);
    };
  }, []);

  if (version === undefined) return null;
  const src = version ? `http://${config.url}:3000/api/pantalla-inicio/imagen?v=${version}` : deLaApp();
  if (!src) {
    return <p style={{ color: config.textColor, fontSize: '5vw', fontWeight: 700, textAlign: 'center' }}>Pase la tarjeta por el sensor</p>;
  }
  return (
    <img
      src={src}
      alt="Pase la tarjeta por el sensor"
      onError={() => version && setVersion(null)}
      style={{ maxWidth: '70%', maxHeight: '72vh', width: '70%', objectFit: 'contain' }}
    />
  );
}
