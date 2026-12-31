# FlexA Tablets

App de fichaje para las tablets de las delegaciones. Los empleados pasan su tarjeta NFC y fichan
entrada, salida, comida, pausas, viajes con vehículo y peticiones de anticipo. Funciona en modo
kiosko (pantalla completa, sin marco, se reabre sola si se cierra).

## Cómo está montada

```
Tablet (Windows)
└─ Electron (electron/main.cjs) ── ventana kiosko con el build de React (dist/)
   ├─ API local Express :3000 (api/index.js) ─┬─ con clave: FlexA /api/tablet/* (fichajes, latido, avisos)
   │                                         ├─ sin clave: MySQL de FlexA directamente (registros_new, pausas, ...)
   │                                         └─ FlexA /api/notifications/emit (notificaciones a RRHH)
   └─ SQLite local (electron/local.db) ── modo offline, DESACTIVADO (ver abajo)
```

- **Frontend**: React + Vite + Tailwind (`src/`). Pantalla principal en `src/pages/MainPage.jsx`,
  fichaje en `src/pages/FichajesPage.jsx`.
- **Modo offline: desactivado** desde el commit `96aadce` por conflictos al fusionar los datos
  locales con los del servidor. Sin conexión, la tablet muestra "Dispositivo sin conexión" y no
  deja fichar. El código (`FichajesPageOffline.jsx`, `electron/db.cjs`, la sincronización en
  `NetworkContext.jsx`) sigue en el repo, comentado o sin usar.
- **API local** (`api/index.js`): la arranca Electron al iniciar. Con la clave de FlexA (`tablet-config.json`)
  reenvía cada petición a FlexA; sin ella va a MySQL con las credenciales del `.env` (tablets antiguas).
  Al arrancar y cada minuto manda un latido (versión, IP, `last_conn`) que FlexA muestra en *Config > Tablets*,
  y recibe con él el PIN del panel y los avisos para la pantalla.
- **Notificaciones**: los anticipos y los fichajes en día no laboral se envían a FlexA, que decide
  destinatarios y plantilla según la regla del `event_type` en *Config → Notificaciones*.
- **Logs**: `logs.json` en la raíz del proyecto (arranques, caídas del renderer, errores globales) y
  `deploy.log` (última instalación o actualización).

## Instalar una tablet nueva

### Con el asistente de FlexA (recomendado)

Requisitos: Windows 10/11 de 64 bits, sesión iniciada con una cuenta administradora y red hasta
FlexA e internet. Git y Node.js se instalan solos si faltan.

1. En FlexA, **Config > Tablets**, da de alta la tablet (*Nueva tablet*) o elige una existente y
   descarga su asistente (un `.zip`).
2. En la tablet, abre `Instalar FlexA Tablets.cmd` y acepta el permiso de administrador.

El asistente descarga `setup.ps1` de la rama elegida y lo ejecuta con `-Config <json>`, sin
preguntar nada. Lleva un código de un solo uso que caduca a las 24 h: la tablet lo canjea por su
clave y la guarda en `tablet-config.json`. Si la instalación falla después de ese paso, se puede
volver a abrir el mismo asistente. Si el código ya está gastado o caducado, descarga otro.

En una tablet ya instalada sirve para pasarla a FlexA o para darle una clave nueva: conserva el `.env` y cambia la
clave, la empresa, los colores y la rama.

> No pulses *Generar clave* en FlexA después de usar el asistente: la clave nueva anula al momento la que puso el
> asistente y la tablet deja de poder fichar. Ese botón es solo para configurar una tablet a mano (campo *Clave de
> FlexA* del panel).

### A mano, con `setup.ps1`

Requisitos en la tablet: **Git** y **Node.js** instalados, y acceso de red al servidor MySQL y a FlexA.

1. Copia `setup.ps1` a la tablet y rellena `$notificationsApiKey` con la api key de la app
   registrada en FlexA (`POST /api/config/notification-apps`). **No la commitees** en el repo.
2. Abre PowerShell **como administrador** y ejecuta:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\setup.ps1
   ```
3. El script te pedirá los datos del `.env` (backend, BD, si muestra el botón de anticipos y si es
   tablet de test) y después:
   - clona el repo en `C:\FlexA_Tablet` (rama `main`, o `pre-prod` si es de test),
   - instala las dependencias, compila y arranca la app,
   - crea en el escritorio los accesos directos **Start_FlexA** y **Ver_Config_ENV**,
   - crea el autoarranque al iniciar sesión (carpeta Startup),
   - programa la tarea **FlexA_AutoStart_Diario** (00:00) que vuelve a ejecutar el setup,
   - abre el ping (ICMP) en el firewall para que FlexA pueda comprobar si la tablet está encendida.
4. **Revisa el `.env`** (acceso directo *Ver_Config_ENV*). El setup escribe valores por defecto de
   Ses Veles Central que hay que adaptar a la delegación (ver [Variables de entorno](#variables-de-entorno)).
5. Tras cambiar el `.env`, recompila y reinicia (ver [Cambiar la configuración](#cambiar-la-configuración-de-una-tablet)).

## Variables de entorno

Viven en `C:\FlexA_Tablet\.env` (no se versiona: sobrevive a las actualizaciones).
Las tablets instaladas antes de la 3.1 siguen en `C:\FichaFlex_Tablet_React` y conservan el nombre `FichaFlex` en
la tarea, los accesos directos y la regla del firewall.

| Variable | Para qué sirve |
| --- | --- |
| `VITE_DELEGACION_GLOBAL` | Delegación de la tablet (`Can Valero`, `Manacor`, `Muro`, `Ses Veles Central`, `Son Castello`...). Se guarda en cada fichaje y identifica la tablet en la tabla `tablets`. |
| `VITE_EMPRESA_GLOBAL` | Empresa (`adalmo`). |
| `VITE_BACKGROUND_COLOR`, `VITE_BACKGROUND_COLOR_OPTIONS`, `VITE_TEXT_COLOR` | Colores de la interfaz (Adalmo: `#7372a8`). `VITE_TEXT_COLOR` vale para todos los textos, el icono de red y el logotipo. |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_DATABASE` | Conexión MySQL de la API local. Solo las tablets que aún no tienen clave de FlexA (*Config > Tablets > Clave*). |
| `FLEXA_BACK_URL` | URL del backend de FlexA (hoy, para las notificaciones). Por defecto `https://flexa.adalmo.com:3002`. |
| `NOTIFICATIONS_API_KEY` | Api key de la tablet en FlexA. |
| `VITE_ANTICIPOS_ENABLED` | `true` → muestra el botón de anticipos. En las tablets antiguas el setup la deduce de las credenciales de Microsoft (`VITE_TENANT_ID`...) y después las borra del `.env`. |
| `PRE_PROD` | `true` → la tablet se actualiza desde la rama `pre-prod`; vacío → `main`. |
| `VITE_ENV` | Solo en desarrollo: `development` carga Vite (`localhost:5173`) en vez de `dist/`. |

> Las variables `VITE_*` se **incrustan en el build** al compilar: cambiarlas no tiene efecto
> hasta ejecutar `npm run build`. Las demás las lee la API al arrancar.

Lo que use la app en la tablet (también para compilar: vite, plugins) va en `dependencies`; lo que solo sirve para
desarrollar (tests, lint, empaquetado), en `devDependencies`. La CI instala como las tablets y avisa si falta algo.

Si se añade una variable nueva, añádela también a `$envDefaults` en `setup.ps1` para que las
tablets ya instaladas la reciban en la siguiente actualización nocturna.

## Cambiar la configuración de una tablet

### Desde la propia tablet

En la pantalla de inicio, pulsa **5 veces seguidas la etiqueta de versión** (abajo a la derecha) e
introduce el PIN. Se asigna en FlexA (*Config > Tablets > PIN*); sin él el panel no se puede abrir. La tablet
guarda el último que conoce (`tablet-pin.json`), así que el panel se abre también sin red o con la clave rechazada.
Permite cambiar delegación, empresa, colores, el botón de anticipos, el servidor y la clave de FlexA. Se aplica al
guardar, sin recompilar. Tras 5 PIN fallidos se bloquea 5 minutos.

La imagen de la pantalla de inicio es la de la empresa en FlexA (*Config > Empresas > Tablets*). La tablet la
revisa cada 5 minutos y guarda una copia (`tablet-pantalla.json`) para cuando no haya red. Si la empresa no tiene,
usa la que lleva la app.

Los cambios se guardan en `tablet-config.json` (no se versiona) y **tienen prioridad sobre el `.env`**:
si cambias una de esas variables en el `.env` y no se nota, usa *Restaurar valores originales*.

### Avisos en la pantalla

En FlexA, *Config > Tablets > Avisos*: un texto ("Corte de luz hoy a las 15:00") para una tablet o para todas, con
hora de fin opcional. La tablet lo recoge con el latido y lo enseña abajo, como las demás notificaciones, hasta que
se quita en FlexA o llega la hora de fin (tarda hasta un minuto en salir y en irse). No coge el foco: se puede fichar
con el aviso puesto. Necesita la migración `2026-12-17_tablets_avisos.sql` de FlexA.

### Desinstalar

En el mismo panel, abajo: **Desinstalar FlexA de esta tablet**. Tras confirmar, Windows pide permiso de administrador
(si se deniega, no se quita nada) y `desinstalar.ps1` borra la app, su configuración, los accesos directos, la tarea
diaria y la regla del firewall. Git y Node.js se quedan. Solo actúa en `C:\FlexA_Tablet` o `C:\FichaFlex_Tablet_React`.
La tablet sigue en FlexA: quita allí su clave si no se va a volver a instalar.

### Editando el `.env`

1. Edita el `.env` (acceso directo *Ver_Config_ENV*).
2. En PowerShell, desde `C:\FlexA_Tablet`:
   ```powershell
   npm run build   # necesario si has cambiado alguna VITE_*
   ```
3. Reinicia la app: cierra el proceso (Administrador de tareas → `electron.exe`) y abre
   *Start_FlexA*, o reinicia la tablet.

## Cómo se actualizan las tablets

Cada noche a las 00:00, la tarea programada ejecuta `setup.ps1`, que:

1. mira si hay commits nuevos en `origin/main` u `origin/pre-prod` según `PRE_PROD`. Si el propio
   `setup.ps1` ha cambiado, continúa con el nuevo,
2. añade al `.env` las variables nuevas que falten,
3. prepara la versión nueva en `C:\FlexA_Tablet_staging`, con la app abierta: instala solo las `dependencies`
   (`npm ci --omit=dev --ignore-scripts` y los instaladores de electron y esbuild). Si falta `electron.exe` (con Node 26 el
   instalador de Electron lo deja a medias sin dar error), descarga el zip de Electron desde PowerShell y lo comprueba con su
   checksum. Luego descarga `better-sqlite3` ya compilado para Electron (`@electron/rebuild`, ejecutado con el Node de
   Electron) y compila. No compila nada en la tablet, así que no depende de la
   versión de Node.js ni necesita Python o Visual Studio. **Si algo falla aquí, la tablet sigue como estaba** y lo reintenta la noche siguiente,
4. cierra la app, cambia de versión, la abre y espera a que `GET localhost:3000/api/health` devuelva la
   versión nueva. **Si no arranca, vuelve a la anterior** y apunta el commit en `commit-fallido.txt`
   para no reintentarlo.

Si no hay nada nuevo no reinicia la app. El detalle queda en `deploy.log`. Para repetir el despliegue o
reintentar un commit fallido: `.\setup.ps1 -Force`.

Es decir: **lo que se mergea en `main` llega a todas las tablets de producción esa noche.**

### Publicar una versión

Cada push y PR a `pre-prod` o `main` pasa por el CI (`.github/workflows/ci.yml`): tests, build y sintaxis
de `setup.ps1` y `desinstalar.ps1`. El lint es solo informativo.

1. Desarrolla en una rama y mergea en `pre-prod`. Las tablets de test (`PRE_PROD = true`) la
   reciben esa noche, o al momento si ejecutas `setup.ps1` en ellas.
2. Sube la versión en `package.json` (`npm version patch|minor`). Se ve en pantalla y en FlexA.
3. Ejecuta los tests (`npm test`) y comprueba la tablet de test.
4. Fusiona la PR de `pre-prod` a `main`. La abre y la actualiza el CI tras cada push a `pre-prod` en
   verde; nunca se fusiona sola. Al fusionarla, las tablets de producción se actualizan esa noche.

## Desarrollo local

```bash
npm install
npm run rebuild   # compila better-sqlite3 (modo offline) para la versión de Electron
npm run dev       # API (nodemon) + Vite + Electron
```

Para el modo desarrollo, en el `.env` pon `VITE_ENV = 'development'`. La API apunta a la BD que
indique el `.env`: **usa una BD de pruebas**, porque los fichajes son reales.

| Script | Qué hace |
| --- | --- |
| `npm run dev` | Entorno de desarrollo completo con recarga en caliente. |
| `npm run build` | Build de producción en `dist/`. |
| `npm start` | Arranca Electron con el build de `dist/`. |
| `npm test` | Tests (Jest). |
| `npm run lint` | ESLint. |

## Tests

```bash
npm test
```

- `tests/api.test.js`: importa la **API real** (`api/index.js`) con MySQL, `dotenv` y `fetch`
  mockeados. Cubre validación de tarjeta, fichajes (transacción, rollback, fecha de turno
  nocturno, pausas), avisos de día no laboral a FlexA, viajes con vehículo, anticipos, el reenvío a FlexA
  con clave, el panel de configuración (PIN, cambios, desinstalar), la imagen de inicio y los avisos.
  No necesita BD ni red.
- `tests/saveOfflineLog.test.js`: guardado de fichajes del modo offline (desactivado).
- `tests/fichajeLogic.test.js`: reglas de qué acciones se permiten en cada estado (`src/funcs/fichajeLogic.js`).

Cuando cambies un endpoint, añade el caso a `tests/api.test.js` y **ejecuta los tests antes de
hacer push**: lo que llega a `main` se despliega esa misma noche.

Si al cambiar `babel.config.js` los tests siguen fallando igual, limpia la caché de Jest:
`npx jest --clearCache`.

## Resolución de problemas

| Síntoma | Qué mirar |
| --- | --- |
| No lee tarjetas / nada funciona, pero hay red | Si tiene clave y FlexA ya no la reconoce (se generó otra), todo falla. Panel de la tablet: dirá "FlexA no reconoce la clave". Ejecuta en ella un asistente nuevo. |
| "Esta tablet no tiene PIN" | Asígnalo en FlexA, *Config > Tablets > PIN*. Si no puede consultarlo, el panel dice el motivo (clave rechazada o sin conexión). |
| No sale un aviso | Tarda hasta un minuto. La tablet tiene que estar latiendo (conectada en FlexA) y la migración de avisos, aplicada. |
| La tablet sale como desconectada en FlexA | ¿Está la app abierta? FlexA hace ping a la IP: si responde, la app está cerrada; si no, no hay red o está apagada. Revisa `logs.json`. |
| Pantalla en blanco al arrancar | Falta `dist/index.html` o el build falló. Ejecuta `npm run build` a mano y revisa el error. |
| Error de `better-sqlite3` / `NODE_MODULE_VERSION` | Módulo nativo compilado para otra versión: `npm run rebuild`. |
| No sale el botón de anticipos | Falta `VITE_ANTICIPOS_ENABLED = 'true'` en el `.env` o no se recompiló. |
| No llegan avisos a RRHH | `FLEXA_BACK_URL` y `NOTIFICATIONS_API_KEY` en el `.env`, y la regla del evento en FlexA. Los errores aparecen en la consola de la API. |
| "Electron failed to install correctly" | No se descargó `electron.exe` (red o antivirus). En `C:\FlexA_Tablet`: `node node_modules\electron\install.js` y mira el error. |
| La tablet no se actualiza | Tarea programada *FlexA_AutoStart_Diario* en el Programador de tareas. Mira `deploy.log` y si existe `commit-fallido.txt`. Tras corregirlo: `.\setup.ps1 -Force`. |
