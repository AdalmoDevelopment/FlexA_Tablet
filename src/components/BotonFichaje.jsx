import Icon from '@mdi/react';
import { mdiFood, mdiFoodOff, mdiLogin, mdiLogout, mdiPauseCircleOutline, mdiPlayCircleOutline } from '@mdi/js';

// Los botones son los mismos para todas las empresas
const BOTONES = {
  entrada: { color: '#00D764', icono: mdiLogin, texto: ['ENTRADA', 'JORNADA'] },
  salida: { color: '#FF4747', icono: mdiLogout, texto: ['SALIDA', 'JORNADA'], iconoDerecha: true },
  inicioComida: { color: '#00ABF7', icono: mdiFood, texto: ['INICIO', 'COMIDA'], iconoDerecha: true },
  finalComida: { color: '#00ABF7', icono: mdiFoodOff, texto: ['FINAL', 'COMIDA'], iconoDerecha: true },
  iniciarPausa: { color: '#FF9418', icono: mdiPlayCircleOutline, texto: ['INICIAR', 'PAUSA'], pequeno: true },
  finalizarPausa: { color: '#FFCE54', icono: mdiPauseCircleOutline, texto: ['FINALIZAR', 'PAUSA'], pequeno: true, tamanoTexto: '5vh' },
  salir: { color: '#E8232A', texto: ['SALIR'], pequeno: true, tamanoTexto: '12vh' },
};
const BLOQUEADO = { color: '#BABBC3', texto: ['POR FAVOR', 'FINALIZA LA PAUSA'] };

// bloqueado: hay una comida o pausa en curso y antes hay que terminarla (no se puede pulsar)
// apagado: ya fichado, se ve oscurecido. desactivado: no se puede pulsar
// hora: la ya fichada, abajo. contador: tiempo de pausa, bajo el texto
export default function BotonFichaje({ tipo, onClick, bloqueado, apagado, desactivado, hora, contador }) {
  const { pequeno, tamanoTexto } = BOTONES[tipo];
  const { color, icono, texto, iconoDerecha } = bloqueado ? BLOQUEADO : BOTONES[tipo];
  const sombra = apagado && !bloqueado ? 'rgba(0,0,0,0.4), rgba(0,0,0,0.3)' : 'rgba(255,255,255,0), rgba(0,0,0,0.2)';
  const tamanoNormal = pequeno ? (bloqueado ? '4vh' : '6vh') : '7.5vh';

  return (
    <div
      onClick={onClick}
      className="pressed-effect"
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: iconoDerecha ? 'row-reverse' : 'row',
        alignItems: 'center',
        justifyContent: 'space-evenly',
        width: pequeno ? '45vh' : '70vh',
        height: pequeno ? '17vh' : '30vh',
        borderRadius: 18,
        background: `linear-gradient(${sombra}), ${color}`,
        boxShadow: '0 4px 16px #0002',
        color: apagado && !bloqueado ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.9)',
        fontFamily: 'Aller, sans-serif',
        fontWeight: 'bold',
        textAlign: 'center',
        whiteSpace: 'nowrap',
        userSelect: 'none',
        pointerEvents: bloqueado || desactivado ? 'none' : 'auto',
      }}
    >
      {icono && <Icon path={icono} size={pequeno ? '15vh' : '24vh'} style={{ flexShrink: 0 }} />}
      <div style={{ fontSize: (!bloqueado && tamanoTexto) || tamanoNormal, lineHeight: pequeno ? 1.1 : 1.45 }}>
        {texto.map((linea) => <div key={linea}>{linea}</div>)}
        {contador && <div style={{ fontSize: '3.5vh', lineHeight: 1 }}>{contador}</div>}
      </div>
      {!bloqueado && hora && hora !== '00:00:00' &&
        <span style={{ position: 'absolute', bottom: 4, left: 0, right: 0, fontFamily: 'sans-serif', fontSize: 30, color: 'rgba(255,255,255,0.2)' }}>{hora}</span>
      }
    </div>
  );
}
