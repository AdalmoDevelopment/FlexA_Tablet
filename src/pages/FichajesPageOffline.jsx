// src/pages/FichajesPageOffline.jsx
import { useEffect, useState } from "react";
import BotonFichaje from '../components/BotonFichaje';
import { showCustomToast } from "../components/CustomToast";
import soundalert from '../assets/audio/soundalert.wav';
import Icon from '@mdi/react';
import { mdiTruckCheck, mdiTruckFast } from '@mdi/js';
import { useOfflineStore } from "../context/OfflineStoreContext";
import config from "../context/ConfigEnv";
import { useHandlePressButton } from "../funcs/useHandlePressButton";

const FichajesPageOffline = ({ onValidCard, userData }) => {

  const { addUserIfNotExists, updateUser, offlineUsers } = useOfflineStore();

  const handlePressButton  = useHandlePressButton();

//   const playSound = () => new Audio(soundalert).play();

  const isStartOfWorkday = userData.data.in_time !== '00:00:00';
  const breakState =
    userData.data.intensivo === 'si' || ["sábado", "domingo"].includes(userData.data.dia_fichaje)
      ? 'disabled'
      : userData.data.pause_time === '00:00:00' && userData.data.restart_time === '00:00:00'
        ? 'available'
        : userData.data.pause_time !== '00:00:00' && userData.data.restart_time === '00:00:00'
          ? 'processing'
          : 'disabled';
  const pauseState =
    userData.data.pause !== '00:00:00' && userData.data.restart === '00:00:00'
      ? 'processing'
      : 'available';
  // Con una comida o una pausa en curso solo se puede terminar esa
  const enCurso = breakState === 'processing' || pauseState === 'processing';

// const handlePressButton  = (action) => {
//   const curTime = new Date().toLocaleTimeString("es-ES", {
//     hour: "2-digit",
//     minute: "2-digit",
//     second: "2-digit",
//   });

//   // Aseguramos que este user exista en el store
//   addUserIfNotExists(userData.data.nfc_id);
 
//   if (action === "in") {
//     updateUser(userData.data.nfc_id, { in_time: curTime });
//     showCustomToast({ type: "success", message: "Jornada iniciada" });
//   } else if (action === "out") {
//     updateUser(userData.data.nfc_id, { out_time: curTime });
//     showCustomToast({ type: "success", message: "Jornada finalizada" });
//   } else if (action === "pause") {
//     updateUser(userData.data.nfc_id, { pause_time: curTime });
//     showCustomToast({ type: "success", message: "Comida iniciada" });
//   } else if (action === "restart") {
//     updateUser(userData.data.nfc_id, { restart_time: curTime });
//     showCustomToast({ type: "success", message: "Comida finalizada" });
//   } else if (action === "pause_restart") {
//     if (pauseState === "available") {
//       updateUser(userData.data.nfc_id, { pause: curTime });
//       showCustomToast({ type: "success", message: "Pausa iniciada" });
//     } else {
//       updateUser(userData.data.nfc_id, { restart: curTime });
//       showCustomToast({ type: "success", message: "Pausa terminada" });
//     }
//   }
//     if (action !== "pause_restart") {
//         window.sqlite.logsDB?.saveOfflineLog({
//         data: userData.data,
//         field: `${action}_time`,
//         value: curTime
//         });
//     }


//   onValidCard(false);
// };


    const useRealTimePause = (horaInicio) => {
        const [pausa, setPausa] = useState("00:00:00");
        

        useEffect(() => {
            const toSec = h => h.split(":").reduce((a, b) => a * 60 + +b);

            const update = () => {
            const ahora = new Date();
            const horaActual = ahora.toTimeString().split(" ")[0];

            const diff = toSec(horaActual) - toSec(horaInicio);
            const h = String(Math.floor(diff / 3600)).padStart(2, "0");
            const m = String(Math.floor((diff % 3600) / 60)).padStart(2, "0");
            const s = String(diff % 60).padStart(2, "0");

            setPausa(`${h}:${m}:${s}`);
            };

            update(); // llama al inicio
            const interval = setInterval(update, 1000);
            return () => clearInterval(interval);
        }, [horaInicio]);

        return pausa;
    }; 

  return (
        <div style={{
            background: `linear-gradient(rgba(255,255,255,0.0), rgba(0,0,0,0.1)), ${config.backgroundColorOptions}`,
            minHeight: '100vh',
            width: '100vw',
            height: '100vh',
            fontFamily: 'sans-serif',
            padding: 30,
            overflow: 'hidden',
            position: 'relative',
            margin: 0,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',

        }}>
            {/* BIENVENIDA */}
            <h2 style={{
                fontWeight: 700,
                fontSize: 22,
                textAlign: 'center',
                paddingBottom: 20,
                color: config.textColor,
                opacity: 0.8
            }}> 
                Bienvenido, selecciona la opción:
            </h2>

            {/* BOTONES GRANDES CENTRO */}
            <div style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 30,
                height: '80%'
            }}>
                {/* Primera fila */}
                <div style={{ display: 'flex', gap: 60 }}>
                    <BotonFichaje
                        tipo="entrada"
                        onClick={() => handlePressButton('in', userData, onValidCard)}
                        bloqueado={enCurso}
                        apagado={isStartOfWorkday}
                        hora={userData.data.in_time}
                    />
                    <BotonFichaje
                        tipo="salida"
                        onClick={() => handlePressButton('out', userData, onValidCard)}
                        bloqueado={enCurso}
                        hora={userData.data.out_time}
                    />
                </div>
                {/* Segunda fila */}
                <div style={{ display: 'flex', gap: 60 }}>
                    <BotonFichaje
                        tipo="inicioComida"
                        onClick={() => handlePressButton('pause', userData, onValidCard)}
                        bloqueado={enCurso}
                        apagado={breakState === 'disabled'}
                        desactivado={breakState === 'disabled'}
                        hora={userData.data.pause_time}
                    />
                    <BotonFichaje
                        tipo="finalComida"
                        onClick={() => handlePressButton('restart', userData, onValidCard)}
                        bloqueado={pauseState === 'processing'}
                        apagado={breakState === 'disabled'}
                        desactivado={breakState === 'disabled'}
                        hora={userData.data.restart_time}
                    />
                </div>
            </div>
            
            {/* <div>Offlineusers {JSON.stringify(offlineUsers)}</div>
            <div>Userdata {JSON.stringify(userData)}</div>             */}
            
            {/* BOTONES PEQUEÑOS ABAJO */}
            
            <div style={{
                display: 'flex',
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'flex-end',
                width: '100%',
                marginTop: 20,
            }}>
                {/* <div>
                    <h2 style={{
                        fontWeight: 700,
                        fontSize: 35,
                        textAlign: 'center',
                        paddingBottom: 20,
                        color: config.textColor,
                        opacity: 0.7,
                    }}> 
                        {config.versionPrefix}{' '}v{version.version}{config.versionSuffix}
                        
                    </h2>
                </div> */}

                <BotonFichaje tipo="salir" onClick={() => onValidCard(false)} />
            </div>

        </div>
  );
};

export default FichajesPageOffline;
