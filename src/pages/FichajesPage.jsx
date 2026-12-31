import { useEffect, useState } from "react";
import axios from "axios";
import BotonFichaje from '../components/BotonFichaje';
import { showCustomToast } from "../components/CustomToast";
import version from '../../package.json';
import soundalert from '../assets/audio/soundalert.wav'
import { processVehicleTrip } from "../funcs/DriverFuncs";
import VehicleModal from "../components/VehicleModal";
import AdvanceModal from "../components/AdvanceModal";
import Icon from '@mdi/react';
import { mdiTruckCheck, mdiTruckFast, mdiCurrencyEur  } from '@mdi/js';
import { useOfflineStore } from "../context/OfflineStoreContext";
import config from "../context/ConfigEnv";
import { useHandlePressButton } from "../funcs/useHandlePressButton";

const FichajesPage = ({ onValidCard, userData}) => {

    const { addUserIfNotExists, updateUser, offlineUsers } = useOfflineStore();

    const handlePressButton  = useHandlePressButton();

    {`
        Hay 4 condiciones en los fichajes:
        isStartOfWorkday: true/false, si se ficha es true no se puede fichar entrada otra vez.
        breakState: "available"(se puede fichar comida) | "processing"(obliga a acabarla) | "disabled"(ya no deja hacerla pues ya está hecha), 
        pauseState: "available"(se puede empezar pausa) | "processing"(obliga a acabarla) ,
    `}

    const [vehicleModalOpen, setVehicleModalOpen] = useState(false);
    const [advanceModalOpen, setAdvanceModalOpen] = useState(false);
    const [vehicleList, setVehicleList] = useState([]);

    useEffect(() => {
        const fetchVehicleInfo = async () => {
            try {
            const response = await axios.post(`http://${config.url}:3000/vehiculos`);
            const vehicles = response.data
            .map(vehicle => ({
                label: vehicle.matricula,
                value: vehicle.matricula,
            }));
            setVehicleList(vehicles);
            // showCustomToast ({ type: "success", message: "Vehículos cargados correctamente" + JSON.stringify(vehicles) });
            } catch (error) {
                console.log(`http://${config.url}:3000/vehiculos`)
            console.error('Error fetching vehicle options:', error);
            }
        };
        fetchVehicleInfo();
    },[]);

    // Tiempo desde horaInicio, cada segundo. Sin horaInicio (no hay pausa en curso), nada
    const useRealTimePause = (horaInicio) => {
        const [pausa, setPausa] = useState("00:00:00");
        

        useEffect(() => {
            if (!horaInicio) return;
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
    
    // const playSound = () => {
    //     const audio = new Audio(soundalert); // Ruta relativa desde /public
    //     audio.play();
    // };

    const isStartOfWorkday = userData.data.in_time !== '00:00:00' 
    const breakState = 
        // userData.data.intensivo === 'si' || 
        userData.data.dia_fichaje === 'sábado' || userData.data.dia_fichaje === 'domingo' ? 
        'disabled' :
        userData.data.pause_time === '00:00:00' && userData.data.restart_time === '00:00:00' ?
        'available' :
        userData.data.pause_time !== '00:00:00' && userData.data.restart_time === '00:00:00' ?
        'processing' :
        'disabled';
    const pauseState =
        userData.data.pause !== '00:00:00' && userData.data.restart === '00:00:00' ?
        'processing' :
        'available';
    // Los hooks no pueden llamarse dentro de una condición: se llama siempre y solo cuenta con la pausa en curso
    const contadorPausa = useRealTimePause(pauseState === 'processing' ? userData.data.pause : null);
    // Con una comida o una pausa en curso solo se puede terminar esa
    const enCurso = breakState === 'processing' || pauseState === 'processing';
    const tripState =
        userData.data.chofer !== 'yes' ? '' :
        userData.data.inicio_viaje !== '00:00:00' && userData.data.fin_viaje === '00:00:00' ?
        'processing' :
        'available';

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
                Bienvenido {userData.data.nombre}, selecciona la opción:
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
            {/* <div>{JSON.stringify(offlineUsers)}</div>
            <div>{JSON.stringify(userData)}</div> */}
            
            {/* BOTONES PEQUEÑOS ABAJO */}
            <div style={{
                display: 'flex',
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'flex-end',
                width: '100%',
                marginTop: 20,
            }}>
                <BotonFichaje
                    tipo={pauseState === 'processing' ? 'finalizarPausa' : 'iniciarPausa'}
                    onClick={() => handlePressButton('pause_restart', userData, onValidCard)}
                    bloqueado={breakState === 'processing'}
                    contador={pauseState === 'processing' ? contadorPausa : ''}
                />
                {/* <div>
                    <h2 style={{
                        fontWeight: 700,
                        fontSize: 35,
                        textAlign: 'center',
                        paddingBottom: 20,
                        color: config.textColor,
                        opacity: 0.7,
                    }}> 
                        v{version.version}
                        
                    </h2>
                </div> */}
                <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'space-evenly' }}>
                {userData.data.chofer === 'yes' &&
                    <div
                        onClick={() => setVehicleModalOpen(true)}
                        className="pressed-effect hover:siz"
                        style={{
                            backgroundImage: `linear-gradient(rgba(255,255,255,0.0), rgba(0,0,0,0.2))`,
                            backgroundColor: tripState !== 'processing' ? '#0562F7' : '#0049BE',
                            backgroundRepeat: 'no-repeat',
                            backgroundSize: 'cover',
                            backgroundPosition: 'center center',
                            borderRadius: 100,
                            width: '17vh',
                            height: '17vh',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: '0 4px 16px #0002',
                            color: '#fff',
                            fontWeight: 700,
                            fontSize: 48,
                        }}
                    >
                        {tripState === 'processing' ? <Icon path={mdiTruckCheck} size={'85%'} /> : <Icon path={mdiTruckFast} size={'85%'} />}
                    </div>
                }
                {config.anticiposEnabled &&
                    <div
                        onClick={() => setAdvanceModalOpen(true)}
                        className="pressed-effect hover:siz"
                        style={{
                            backgroundImage: `linear-gradient(rgba(255,255,255,0.0), rgba(0,0,0,0.2))`,
                            backgroundColor: '#3ED89C',
                            backgroundRepeat: 'no-repeat',
                            backgroundSize: 'cover',
                            backgroundPosition: 'center center',
                            borderRadius: 100,
                            width: '17vh',
                            height: '17vh',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: '0 4px 16px #0002',
                            color: '#fff',
                            fontWeight: 700,
                            fontSize: 48,
                        }}
                    >
                        <Icon className="pr-5" path={mdiCurrencyEur} size={'95%'} />
                    </div>                
                }
                </div>
                <BotonFichaje tipo="salir" onClick={() => onValidCard(false)} />
            </div>
            <VehicleModal
                isOpen={vehicleModalOpen}
                onClose={() => setVehicleModalOpen(false)}
                vehicleList={vehicleList}
                userData={userData}
                onValidCard={onValidCard}
                tripState={tripState}
            />
            <AdvanceModal
                isOpen={advanceModalOpen}
                onClose={() => setAdvanceModalOpen(false)}
                userData={userData} 
            /> 
        </div>
    )
};

export default FichajesPage;