import axios from 'axios';

// Valores del .env, incrustados al compilar. cargarConfig() les pone encima lo cambiado desde el
// panel de la tablet: por eso se usa siempre este objeto y nunca import.meta.env directamente.
const config = {
        empresa: import.meta.env.VITE_EMPRESA_GLOBAL  || window.env?.VITE_EMPRESA_GLOBAL || 'DEFAULT',
        delegacion: import.meta.env.VITE_DELEGACION_GLOBAL  || window.env?.VITE_DELEGACION_GLOBAL || 'DEFAULT',
        backgroundColor: import.meta.env.VITE_BACKGROUND_COLOR  || window.env?.VITE_BACKGROUND_COLOR || 'DEFAULT',
        backgroundColorOptions: import.meta.env.VITE_BACKGROUND_COLOR_OPTIONS  || window.env?.VITE_BACKGROUND_COLOR_OPTIONS || 'DEFAULT',
        // Un solo color para todos los textos, el icono de red y el logotipo
        textColor: import.meta.env.VITE_TEXT_COLOR  || window.env?.VITE_TEXT_COLOR || 'DEFAULT',
        versionPrefix: import.meta.env.VITE_TAG_VERSION_PREFIX  || window.env?.VITE_TAG_VERSION_PREFIX || 'DEFAULT',
        versionSuffix: import.meta.env.VITE_TAG_VERSION_SUFFIX  || window.env?.VITE_TAG_VERSION_SUFFIX || 'DEFAULT',
        url: import.meta.env.VITE_HOST_GLOBAL  || window.env?.VITE_HOST_GLOBAL || 'DEFAULT',
        // Muestra el botón de anticipos (ver vite.config.js)
        anticiposEnabled: import.meta.env.VITE_ANTICIPOS_ENABLED === 'true',
    };

export const CAMPOS_CONFIGURABLES = [
        'flexaUrl', 'delegacion', 'empresa', 'anticiposEnabled', 'backgroundColor', 'backgroundColorOptions',
        'textColor',
];

const COPIA = 'tabletConfig';
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Se llama antes de pintar la app. La API arranca a la vez que la ventana y puede tardar un momento;
// si no contesta se usa la última configuración conocida, para no fichar con otra delegación.
export async function cargarConfig() {
        for (let intento = 0; intento < 10; intento++) {
                try {
                        const { data } = await axios.get(`http://${config.url}:3000/api/config`, { timeout: 2000 });
                        localStorage.setItem(COPIA, JSON.stringify(data));
                        Object.assign(config, data);
                        return;
                } catch {
                        await esperar(300);
                }
        }
        console.error('No se pudo leer la configuración de la tablet: se usa la última conocida');
        try {
                Object.assign(config, JSON.parse(localStorage.getItem(COPIA) || '{}'));
        } catch { /* copia ilegible: valen los valores del .env */ }
}

export default config;
