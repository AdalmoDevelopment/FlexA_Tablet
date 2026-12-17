import { useEffect, useRef, useState } from "react";
import axios from "axios";
import LogoFlexa from "../components/LogoFlexa";
import PantallaInicio from "../components/PantallaInicio";
import version from '../../package.json';
import NetworkStatus from "../components/NetworkStatus";
import { showCustomToast } from "../components/CustomToast";
import ClipLoader from "react-spinners/ClipLoader";
import { useNetwork } from "../context/NetworkContext";  
import { useOfflineStore } from "../context/OfflineStoreContext";
import config from "../context/ConfigEnv";
import ConfigModal from "../components/ConfigModal";
import AvisosTablet from "../components/AvisosTablet";

// Acceso oculto al panel de configuración: pulsar varias veces seguidas la etiqueta de versión
const TOQUES_CONFIG = 5;
const MAX_ENTRE_TOQUES_MS = 1000;

const MainPage = ({ onValidCard, setUserData }) => {

  const { addUserIfNotExists, updateUser, offlineUsers } = useOfflineStore();

  const { isOnline } = useNetwork();

  const inputRef = useRef(null);
  const [cardBuffer, setCardBuffer] = useState("");
  const [loading, setLoading] = useState(false);
  const [tries, setTries] = useState(0);
  const [configAbierta, setConfigAbierta] = useState(false);
  const toques = useRef({ n: 0, ultimo: 0 });

  const contarToque = () => {
	const ahora = Date.now();
	const n = ahora - toques.current.ultimo <= MAX_ENTRE_TOQUES_MS ? toques.current.n + 1 : 1;
	toques.current = { n: n >= TOQUES_CONFIG ? 0 : n, ultimo: ahora };
	if (n >= TOQUES_CONFIG) setConfigAbierta(true);
  };

  
  useEffect(() => {
	// Con el panel abierto no se roba el foco: cerraría sus desplegables
	if (configAbierta) return;
	// Siempre enfocar el input al montar
	inputRef.current?.focus();

	const focusInterval = setInterval(() => {
	  if (document.activeElement !== inputRef.current) {
		inputRef.current?.focus();
	  }
	}, 1000); // mantiene el foco cada 1s

	return () => clearInterval(focusInterval);
  }, [configAbierta]);

const handleKeyDown = async (e) => {
  setLoading(true);

  if (e.key === "Enter") {
    if (cardBuffer.length >= 7) {
      if (isOnline) {
        // 🔹 flujo online normal
        try {
          const response = await axios.post(`http://${config.url}:3000/api/validate`, {
            cardNumber: cardBuffer
          });

          if (response.data.valid) {

			if (response.data.data.user_notified === 0 && response.data.data.advance_accepted !== null) {
				showCustomToast({
					type: response.data.data.advance_accepted === 1 ? 'success'
						: 'warning',
					message: `El anticipo de ${response.data.data.advance_amount}€ 
						socilitado ha sido ${response.data.data.advance_accepted === 1 ? 'aceptado': 'denegado'
					}`,
					duration : 6000 
				});
			}

			onValidCard(true);

			// 🔹 Mezclar datos de DB con offline
			const offlineData = offlineUsers[cardBuffer] || {};

			const allowMergeFields = ["in_time", "out_time", "pause_time", "restart_time"];

			const filteredOffline = Object.fromEntries(
				Object.entries(offlineUsers[cardBuffer] || {}).filter(([key, value]) =>
					allowMergeFields.includes(key) && value && value !== "00:00:00"
				)
			);

			const merged = {
				...response.data.data,
				// Comentado porque causa conflictos
				// ...filteredOffline, // offline tiene prioridad
				nfc_id: cardBuffer 
			};

			setUserData({ data: merged });

			// opcional: actualizar también el store para mantenerlo fresco
			updateUser(cardBuffer, merged);

			console.log(`${time.getDate()} ${meses[time.getMonth()]} ${time.getFullYear()} ✅ Tarjeta válida ${cardBuffer}:`, merged);

			setTries(0);
          } else {
            console.log("❌ Tarjeta no encontrada en el servidor:", cardBuffer);
            showCustomToast({ type: "error", message: "Tarjeta no encontrada en el servidor" });
          }
        } catch (err) {
          console.error(`Error al validar tarjeta ${cardBuffer}:`, err);

		  setTries(tries + 1);

		  if (tries >= 3) {
			showCustomToast({ type: "warning", message: `Error conectando. Inténtalo de nuevo.` });
			setTries(0);
		  }
        }
      } else {
		showCustomToast({ type: "error", message: "Dispositivo sin conexión." });
        console.error(`Intento de acción sin conexión, tarjeta: ${cardBuffer}`);
	  }	  
	
	// Lógica offline comentada temporalmente:
	//   else {
    //     // 🔹 flujo offline → placeholder
    //     console.log("📴 Validación offline con tarjeta:", cardBuffer);

	// 	// 📴 Validación offline
	// 	onValidCard(true);

	// 	// 🔹 ¿Ya existe este usuario en el store?
	// 	if (offlineUsers[cardBuffer]) {
	// 	// Ya lo tenías → usa esos datos
	// 	setUserData({
	// 		data: {
	// 		...offlineUsers[cardBuffer],
	// 		nfc_id: cardBuffer
	// 		}
	// 	});
	// 	} else {
	// 	// No existe → créalo en el store y en userData
	// 	addUserIfNotExists(cardBuffer);

	// 	setUserData({
	// 		data: {
	// 		nfc_id: cardBuffer,
	// 		in_time: "00:00:00",
	// 		out_time: "00:00:00",
	// 		pause_time: "00:00:00",
	// 		restart_time: "00:00:00",
	// 		pause: "00:00:00",
	// 		restart: "00:00:00",
	// 		intensivo: "no",
	// 		dia_fichaje: "lunes",
	// 		}
	// 	});
	// 	}

    //     showCustomToast({ type: "success", message: "Tarjeta validada (modo offline)" });

    //   }
	  
	  setCardBuffer(""); // Limpia después de cada intento 
    }
  } else {
    // Solo acumula si es un carácter imprimible
    if (e.key.length === 1) {
      setCardBuffer((prev) => prev + e.key);
    }
  }

  setLoading(false);
}; 


useEffect(() => {
  inputRef.current?.focus();
}, []);


 const [time, setTime] = useState(new Date());

  useEffect(() => {
	const intervalo = setInterval(() => setTime(new Date()), 1000);
	return () => clearInterval(intervalo);
  }, []);

  const meses = [
	'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
	'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
  ];

  const fecha = `${time.getDate()} ${meses[time.getMonth()]} ${time.getFullYear()}`;
  const hora = time.toLocaleTimeString('es-ES', { hour12: false });

  return (
	<div style={{
	background: config.backgroundColor || '#000',
	width: '100vw',
	height: '100vh',
	overflow: 'hidden',           // 👈 fuerza a evitar scroll
	position: 'relative',
	fontFamily: 'Montserrat, Arial, sans-serif',
	margin: 0,
	padding: 0,
	}}>
	  {/* Logotipo abajo en medio; mientras se valida la tarjeta, el indicador de carga */}
	  <div style={{
		position: 'absolute',
		bottom: 24,
		left: 0,
		right: 0,
		display: 'flex',
		justifyContent: 'center',
		pointerEvents: 'none',
		opacity: 0.8
	  }}>
		{loading ? <ClipLoader color="gray" size={60} opacity={0.8} /> : <LogoFlexa />}
	  </div>

	  {/* Fecha top-left */}
	  <div style={{
		position: 'absolute',
		top: 30,
		left: 30,
		fontSize: 60,
		fontWeight: 'bold',
		color: config.textColor,
		opacity: 0.8
	  }}>
		{fecha} {/* <p style={{fontSize: 10}}>{JSON.stringify(window.sqlite.logsDB?.getPendingLogs())}</p> */}
	  </div>
	  {/* Hora top-right */}
	  <div style={{
		position: 'absolute',
		top: 30,
		right: 30,
		fontSize: 60,
		fontWeight: 'bold',
		color: config.textColor,
		opacity: 0.8
	  }}>
		{hora}
	  </div>
	  <div style={{
		margin: 'auto',
		height: '100%',
		display: 'flex',
		alignItems: 'center',
		justifyContent: 'center',
	  }}>
		<PantallaInicio />
	  </div>
	  {/* <div>{JSON.stringify(offlineUsers)}</div> */}
	  {/* Esquina inferior derecha */}
	  <div onClick={contarToque} style={{
		position: 'absolute',
		right: 4,
		bottom: -2,
		padding: 20, // zona de toque más amplia, sin mover el texto
		fontSize: 26,
		color: config.textColor,
		opacity: 0.8
	  }}>
		v{version.version}
	  </div>

	  	<div style={{
		position: 'absolute',
		bottom: 30,
		left: 30,
		fontSize: 60,
		fontWeight: 'bold',
		color: config.textColor,
		opacity: 0.5,
		display: 'flex',
		alignItems: 'center',
		justifyContent: 'space-between',
	  }}>
	  <NetworkStatus />

	  </div>
	    <input
			ref={inputRef}
			value={cardBuffer}
			type="text"
			defaultValue={''}
			onKeyDown={handleKeyDown}
			style={{
			position: "absolute",
			pointerEvents: "none",
			opacity: 0
			}}
			autoFocus
		/>
		<AvisosTablet />
		{configAbierta && <ConfigModal onClose={() => setConfigAbierta(false)} />}
	  
	</div>
	
  )
};

export default MainPage;
