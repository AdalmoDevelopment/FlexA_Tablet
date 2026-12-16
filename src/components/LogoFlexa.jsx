// ?inline: con la app cargada desde file:// el navegador no admite máscaras de un fichero aparte
import logo from '../assets/isotipo_flexa_compressed.svg?inline';
import config from '../context/ConfigEnv';

// El SVG hace de máscara: el logotipo toma el color de los textos, sea cual sea el suyo
const LogoFlexa = () => (
  <div
    role="img"
    aria-label="FlexA"
    style={{
      height: '8vh',
      aspectRatio: '960 / 395',
      backgroundColor: config.textColor,
      mask: `url("${logo}") center / contain no-repeat`,
    }}
  />
);

export default LogoFlexa;
