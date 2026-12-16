import axios from 'axios';
import { showCustomToast } from '../components/CustomToast';
import config from '../context/ConfigEnv';

export async function processVehicleTrip({userData, selectedVehicle, kmsSubmit, kmsProximaRevisionManual}) {
  
  console.log('processVehicleTrip called with:' + `http://${config.url}:3000/procesarRegistrosVehiculos`, { userData, selectedVehicle, kmsSubmit, kmsProximaRevisionManual });  
  console.log('Usuario:',  userData.data.nombre);

  try {
      const response = await axios.post(`http://${config.url}:3000/procesarRegistrosVehiculos`, { 
        id_user: userData.data.id_user,
        usuario: userData.data.nombre,
        inicio_viaje: userData.data.inicio_viaje,
        fin_viaje: userData.data.fin_viaje,
        selectedVehicle, 
        kmsSubmit, 
        kmsProximaRevisionManual
    });

      if (response.data.success) {
        showCustomToast({ type: "success", message: 'Viaje realizado' })
      } else {
        console.error('Error al procesar el registro vehiculo');
        showCustomToast({ type: "error", message: " Ha habido un error" + response.data.message });
      }
    } catch (error) {
      console.error('Error al procesar el registro vehiculo', error);
      showCustomToast({ type: "error", message: ` Ha habido un error: ${error}` })
    }
}
