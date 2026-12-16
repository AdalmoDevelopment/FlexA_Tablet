import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// VITE_ANTICIPOS_ENABLED decide si sale el botón de anticipos. Las tablets instaladas antes de que
// existiera lo mostraban si tenían las credenciales de Microsoft en el .env: mientras setup.ps1 no
// les añada la variable se deduce de ahí, para que el botón no desaparezca. Al bundle solo llega
// 'true' o 'false', nunca las credenciales.
const anticiposEnabled = (env) => {
  if (env.VITE_ANTICIPOS_ENABLED !== undefined) return env.VITE_ANTICIPOS_ENABLED.trim().toLowerCase() === 'true'
  return Boolean(env.VITE_TENANT_ID && env.VITE_CLIENT_ID && env.VITE_CLIENT_SECRET)
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  base: './',
  define: {
    'import.meta.env.VITE_ANTICIPOS_ENABLED': JSON.stringify(String(anticiposEnabled(loadEnv(mode, process.cwd(), 'VITE_')))),
  },
  plugins: [
    react(),
    tailwindcss()
  ],
  server: {
    host: true // Esto permite conexiones externas
  }
}))
