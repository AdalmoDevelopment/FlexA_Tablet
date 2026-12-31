# Instala la tablet o la actualiza (tarea diaria). La versión nueva se prepara entera en una carpeta
# aparte con la app abierta: si algo falla ahí, la tablet sigue como estaba. Solo entonces se cierra
# la app, se cambia y se comprueba que arranca; si no arranca, se vuelve a la versión anterior.
param(
    # Ruta del proyecto. Las tablets instaladas antes del cambio de nombre siguen en su carpeta
    [string]$projectDir = $(if (Test-Path "C:\FichaFlex_Tablet_React") { "C:\FichaFlex_Tablet_React" } else { "C:\FlexA_Tablet" }),
    # URL del repo
    [string]$gitRepoUrl = "https://github.com/AdalmoDevelopment/FlexA_Tablet.git",
    # Instalación con los datos ya puestos: el .json que deja el asistente descargado de FlexA
    # (Config > Tablets). No pregunta nada. Sirve también para pasar a FlexA una tablet ya instalada
    [string]$Config,
    # Repite el despliegue aunque no haya cambios y reintenta un commit que ya falló
    [switch]$Force,
    # Interno: ya se ha relanzado con el setup.ps1 de la versión nueva
    [switch]$Relanzado,
    # Para probar el script: no toca accesos directos, firewall ni tarea programada
    [switch]$SoloDespliegue,
    # Para probar el script: puerto de la API local
    [int]$puerto = 3000,
    # Fichero en el que se apunta el paso en curso, para la ventana del asistente (una línea "PASO x", "ERROR x" o "FIN").
    # A su lado, en "<fichero>.log", todo lo que sale por pantalla
    [string]$Progreso
)

$ErrorActionPreference = "Stop"

# Sin la edición rápida de la consola: con ella, un clic en la ventana deja el setup parado hasta pulsar Enter
try {
    Add-Type -Namespace FlexA -Name Consola -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GetStdHandle(int h);
[DllImport("kernel32.dll")] public static extern bool GetConsoleMode(IntPtr h, out uint m);
[DllImport("kernel32.dll")] public static extern bool SetConsoleMode(IntPtr h, uint m);
'@
    $entrada = [FlexA.Consola]::GetStdHandle(-10)
    [uint32]$modo = 0
    # 0x40: edición rápida; 0x80: necesario para que Windows aplique el cambio
    if ([FlexA.Consola]::GetConsoleMode($entrada, [ref]$modo)) { [void][FlexA.Consola]::SetConsoleMode($entrada, ($modo -band -bnot 0x40) -bor 0x80) }
} catch { }

# Hermanas de la del proyecto (mismo disco): mover node_modules entre ellas es un renombrado
$stagingDir = "${projectDir}_staging"
$prevDir = "${projectDir}_prev"
$failedFile = Join-Path $projectDir "commit-fallido.txt"
$healthUrl = "http://127.0.0.1:${puerto}/api/health"

# Ruta del escritorio del usuario actual
$desktopPath = [Environment]::GetFolderPath("Desktop")

# Ruta del archivo .env
$envFilePath = Join-Path $projectDir ".env"

# Nombre de los accesos directos, la tarea y la regla del firewall. Las tablets de antes del cambio de nombre
# conservan los suyos: con otros quedarían duplicados y la app se abriría y actualizaría dos veces
$nombre = if ((Split-Path $projectDir -Leaf) -like "FichaFlex*") { "FichaFlex" } else { "FlexA" }

# Rutas de accesos directos
$shortcutStartPath = Join-Path $desktopPath "Start_$nombre.lnk"
$shortcutEnvPath = Join-Path $desktopPath "Ver_Config_ENV.lnk"
$startupShortcutPath = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup\${nombre}_Autostart.lnk"

# api_key de la app registrada en FlexA (POST /api/config/notification-apps). No se
# commitea: se rellena solo en la copia del instalador, no en la del repo
$notificationsApiKey = ''

# Variables que todo .env debe tener. Si a un .env ya existente le falta alguna (tablets
# instaladas antes de que existiera), se añade con este valor por defecto
$envDefaults = [ordered]@{
    FLEXA_BACK_URL        = "'https://flexa.adalmo.com:3002'"
    NOTIFICATIONS_API_KEY = "'$notificationsApiKey'"
    PRE_PROD              = ""
    # Se calcula en Add-MissingEnvVars: las tablets antiguas lo mostraban según las credenciales
    VITE_ANTICIPOS_ENABLED = "'false'"
}

# Descarga de un instalador oficial. Solo se ejecuta si coincide el SHA-256 publicado y la firma es válida
function Get-Installer([string]$url, [string]$sha256) {
    $file = Join-Path $env:TEMP ([IO.Path]::GetFileName($url))
    Write-Host "Descargando $url"
    Invoke-WebRequest -Uri $url -OutFile $file -UseBasicParsing
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $sha256) { throw "La descarga está dañada: $url" }
    if ((Get-AuthenticodeSignature -LiteralPath $file).Status -ne 'Valid') { throw "La firma no es válida: $url" }
    return $file
}

function Install-Silent([string]$exe, [string]$arguments) {
    $p = Start-Process -FilePath $exe -ArgumentList $arguments -Wait -PassThru
    # 3010: instalado, pide reiniciar Windows
    if ($p.ExitCode -notin 0, 3010) { throw "La instalación ha fallado ($($p.ExitCode)): $exe $arguments" }
    # Este proceso aún tiene el PATH de antes de instalar
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

function Install-Git {
    Write-Host "Instalando Git..."
    $release = Invoke-RestMethod -Uri "https://api.github.com/repos/git-for-windows/git/releases/latest" -Headers @{ 'User-Agent' = 'setup' }
    $asset = $release.assets | Where-Object { $_.name -match '^Git-[\d.]+-64-bit\.exe$' } | Select-Object -First 1
    if (-not $asset -or $asset.digest -notmatch '^sha256:') { throw "No se encuentra el instalador de Git" }
    Install-Silent (Get-Installer $asset.browser_download_url ($asset.digest -replace '^sha256:')) "/VERYSILENT /NORESTART /NOCANCEL /SP-"
}

function Install-Node {
    Write-Host "Instalando Node.js 22..."
    $base = "https://nodejs.org/dist/latest-v22.x"
    $sums = (Invoke-WebRequest -Uri "$base/SHASUMS256.txt" -UseBasicParsing).Content
    if ($sums -isnot [string]) { $sums = [Text.Encoding]::UTF8.GetString($sums) }
    if ($sums -notmatch '(?m)^([0-9a-f]{64})\s+(node-v[\d.]+-x64\.msi)\s*$') { throw "No se encuentra el instalador de Node.js" }
    $sha256, $name = $Matches[1], $Matches[2]
    $msi = Get-Installer "$base/$name" $sha256
    Install-Silent "msiexec.exe" "/i `"$msi`" /qn /norestart"
}

# Pone $key = $value en el .env, sustituyendo la línea que hubiera
function Set-EnvVar([string]$key, [string]$value) {
    $content = [IO.File]::ReadAllText($envFilePath)
    $line = "$key = $value"
    $pattern = "(?m)^[ \t]*$key[ \t]*=[^\r\n]*"
    if ($content -match $pattern) { $content = [regex]::Replace($content, $pattern, $line.Replace('$', '$$')) }
    else { $content = $content.TrimEnd() + "`r`n$line`r`n" }
    [IO.File]::WriteAllText($envFilePath, $content, (New-Object Text.UTF8Encoding $true))
}

# Canjea el código de un solo uso por la clave de la tablet y la guarda en tablet-config.json, que es lo
# que lee la app. Se guarda en cuanto llega: si lo demás falla, se puede repetir sin otro asistente
function Register-Tablet($datos) {
    $configPath = Join-Path $projectDir "tablet-config.json"
    $actual = $null
    if (Test-Path $configPath) {
        try { $actual = Get-Content $configPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch { Write-Host "AVISO: tablet-config.json ilegible, se crea de nuevo" }
    }
    if (-not $actual) { $actual = New-Object PSObject }
    $nuevos = [ordered]@{ flexaUrl = $datos.flexaUrl }
    foreach ($p in $datos.config.PSObject.Properties) { $nuevos[$p.Name] = $p.Value }

    Write-Host "Registrando la tablet en $($datos.flexaUrl)..."
    try {
        $r = Invoke-RestMethod -Method Post -Uri "$($datos.flexaUrl)/api/tablet-instalacion" -ContentType "application/json" `
            -Body (@{ codigo = $datos.codigo } | ConvertTo-Json) -TimeoutSec 30
        $nuevos.flexaClave = $r.clave
    } catch {
        $usado = $_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 410
        if (-not $usado) { throw "No se puede registrar la tablet en $($datos.flexaUrl): $_" }
        # Segundo intento con el mismo asistente: vale la clave que se guardó en el primero
        if (-not $actual.flexaClave) { throw "El código del asistente ya se ha usado o ha caducado. Descarga otro en FlexA, Config > Tablets" }
        Write-Host "El código ya se había usado: se mantiene la clave que tiene la tablet"
    }
    foreach ($k in $nuevos.Keys) { $actual | Add-Member -NotePropertyName $k -NotePropertyValue $nuevos[$k] -Force }
    # Sin BOM: la app lo lee con JSON.parse
    $tmp = "$configPath.tmp"
    [IO.File]::WriteAllText($tmp, ($actual | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
    Move-Item -LiteralPath $tmp -Destination $configPath -Force
}

# Funciones para chequear git y node
function Check-Git {
    if (-not (Get-Command git -ErrorAction SilentlyContinue) -and $Config) { Install-Git }
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        throw "Git no está instalado. Instálalo desde https://git-scm.com/download/win"
    }
}

function Check-Node {
    if (-not (Get-Command node -ErrorAction SilentlyContinue) -and $Config) { Install-Node }
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        throw "Node.js no está instalado. Instálalo desde https://nodejs.org/en/download/"
    }
}

# Añade al .env las variables de $envDefaults que le falten, sin tocar las que ya tiene. No
# pregunta nada: la tarea nocturna no es interactiva y un Read-Host la dejaría bloqueada
function Add-MissingEnvVars {
    $content = Get-Content -Path $envFilePath -Raw -Encoding UTF8
    if ($content -match '(?m)^\s*VITE_TENANT_ID\s*=\s*[''"]?[^\s''"#]' -and
        $content -match '(?m)^\s*VITE_CLIENT_ID\s*=\s*[''"]?[^\s''"#]' -and
        $content -match '(?m)^\s*VITE_CLIENT_SECRET\s*=\s*[''"]?[^\s''"#]') {
        $envDefaults.VITE_ANTICIPOS_ENABLED = "'true'"
    }
    $missing = @()
    foreach ($key in $envDefaults.Keys) {
        if ($content -notmatch "(?m)^\s*$key\s*=") { $missing += "$key = $($envDefaults[$key])" }
    }
    if ($missing.Count -gt 0) {
        Write-Host "Añadiendo variables nuevas al .env: $($missing -join ', ')"
        $block = "`r`n# Añadido por setup $(Get-Date -Format 'yyyy-MM-dd')`r`n" + ($missing -join "`r`n") + "`r`n"
        Add-Content -Path $envFilePath -Value $block -Encoding UTF8 -NoNewline
    }
}

# Quita del .env lo que la app ya no usa, credenciales de Microsoft incluidas. Solo con la versión nueva ya
# en marcha: si hubiera que volver atrás, la anterior las necesita para mostrar el botón de anticipos.
# VITE_HOST_GLOBAL tampoco se usa, pero se deja: las versiones anteriores a la 3.1 no fichan sin ella
function Remove-UnusedEnvVars {
    $content = [IO.File]::ReadAllText($envFilePath)
    if ($content -notmatch '(?m)^\s*VITE_ANTICIPOS_ENABLED\s*=') { return }
    $clean = [regex]::Replace($content, '(?m)^[ \t]*((VITE_)?(TENANT_ID|CLIENT_ID|CLIENT_SECRET)|VITE_TAG_VERSION_(PREFIX|SUFFIX)|VITE_TEXT_COLOR_(TIME|VERSION|DATETIME)|FLEXA_TABLET_KEY|CONFIG_PIN)[ \t]*=.*(\r?\n|\z)', '')
    if ($clean -eq $content) { return }
    # Se escribe aparte y se sustituye: un corte de luz a medias no deja la tablet sin .env
    $tmp = "$envFilePath.tmp"
    [IO.File]::WriteAllText($tmp, $clean, (New-Object Text.UTF8Encoding $true))
    Move-Item -LiteralPath $tmp -Destination $envFilePath -Force
    Write-Host "Variables que ya no se usan eliminadas del .env"
}

# Ejecuta un comando y lanza un error si falla. Va por cmd para que los errores (stderr) también
# queden en el log sin que PowerShell 5.1 los convierta en excepciones
function Invoke-Checked([string]$command) {
    Write-Host "> $command"
    cmd /d /c "$command 2>&1" | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "Ha fallado ($LASTEXITCODE): $command" }
}

# rmdir aguanta las rutas largas de node_modules mejor que Remove-Item
function Remove-Dir([string]$path) {
    if (Test-Path -LiteralPath $path) { cmd /d /c "rmdir /s /q `"$path`"" | Out-Host }
    if (Test-Path -LiteralPath $path) { throw "No se pudo borrar $path" }
}

# Procesos de la app: el Electron instalado en el proyecto y los node lanzados desde él
function Get-AppProcesses {
    Get-CimInstance Win32_Process -Filter "Name = 'electron.exe' OR Name = 'node.exe'" | Where-Object {
        "$($_.ExecutablePath) $($_.CommandLine)".IndexOf("$projectDir\", [StringComparison]::OrdinalIgnoreCase) -ge 0
    }
}

function Stop-App {
    for ($i = 0; $i -lt 10; $i++) {
        $procs = @(Get-AppProcesses)
        if ($procs.Count -eq 0) { return }
        Write-Host "Cerrando la app ($($procs.Count) procesos)..."
        $procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Seconds 1
    }
    throw "No se pudo cerrar la app"
}

# Independiente de este script, para que la tarea programada termine
function Start-App {
    Start-Process -FilePath $powershellPath -WorkingDirectory $projectDir -WindowStyle Hidden `
        -ArgumentList "-ExecutionPolicy Bypass -Command `"$startCommand`""
}

# true si la API local responde. Con $version exige que sea esa
function Test-App([string]$version) {
    try {
        $r = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 5
        return (-not $version) -or ($r.version -eq $version)
    } catch {
        # Las versiones anteriores a /api/health contestan 404: están arrancadas
        return (-not $version) -and ($null -ne $_.Exception.Response)
    }
}

# Espera a que arranque y comprueba que 15 s después sigue en pie
function Wait-App([string]$version) {
    for ($i = 0; $i -lt 45; $i++) {
        if (Test-App $version) {
            Start-Sleep -Seconds 15
            return (Test-App $version)
        }
        Start-Sleep -Seconds 2
    }
    return $false
}

# El repo ha cambiado de nombre y las tablets ya instaladas apuntan al antiguo, que solo funciona mientras
# GitHub lo redirija. Se cambia cuando el nuevo responde; si no, se sigue con el que había
function Update-Origin {
    if ((git remote get-url origin) -eq $gitRepoUrl) { return }
    # Sin pedir usuario: la tarea nocturna se quedaría esperando
    $env:GIT_TERMINAL_PROMPT = "0"
    cmd /d /c "git -c credential.helper= ls-remote --exit-code `"$gitRepoUrl`" refs/heads/$branch >nul 2>&1"
    if ($LASTEXITCODE -ne 0) { Write-Host "AVISO: $gitRepoUrl no responde, se mantiene el origen actual"; return }
    Invoke-Checked "git remote set-url origin `"$gitRepoUrl`""
}

# Deja la versión $commit compilada en $stagingDir sin tocar la que está en marcha
# Lo mínimo para que la app arranque. Un node_modules a medias (instalación cortada) no cuenta: se vuelve a preparar
function Test-Completa([string]$dir) {
    (Test-Path "$dir\dist\index.html") -and (Test-Path "$dir\node_modules\electron\path.txt") -and (Test-Path "$dir\node_modules\electron\dist\electron.exe")
}

# Lo mismo que node_modules\electron\install.js, sin Node: zip de la versión de package.json (caché de Electron o
# GitHub), comprobado con su checksums.json, descomprimido en dist y path.txt apuntando al ejecutable
function Install-Electron([string]$electronDir) {
    $version = (Get-Content -LiteralPath "$electronDir\package.json" -Raw | ConvertFrom-Json).version
    $arch = switch ($env:PROCESSOR_ARCHITECTURE) { 'ARM64' { 'arm64' } 'x86' { 'ia32' } default { 'x64' } }
    $zipName = "electron-v$version-win32-$arch.zip"
    $sha = (Get-Content -LiteralPath "$electronDir\checksums.json" -Raw | ConvertFrom-Json).$zipName
    if (-not $sha) { throw "No hay checksum para $zipName" }

    $zip = Get-ChildItem -Path "$env:LOCALAPPDATA\electron\Cache" -Filter $zipName -Recurse -ErrorAction SilentlyContinue |
        Where-Object { (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash -eq $sha } |
        Select-Object -First 1 -ExpandProperty FullName
    if (-not $zip) {
        $zip = Join-Path $env:TEMP $zipName
        $url = "https://github.com/electron/electron/releases/download/v$version/$zipName"
        Write-Host "Descargando $url"
        $ProgressPreference = 'SilentlyContinue'   # con la barra de progreso Invoke-WebRequest va muchísimo más lento
        Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
        if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $sha) {
            Remove-Item -LiteralPath $zip -Force
            throw "El zip de Electron descargado no es el esperado (¿proxy o antivirus?)"
        }
    }

    Remove-Dir "$electronDir\dist"
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, "$electronDir\dist")
    if (Test-Path "$electronDir\dist\electron.d.ts") { Move-Item -LiteralPath "$electronDir\dist\electron.d.ts" -Destination $electronDir -Force }
    [IO.File]::WriteAllText("$electronDir\path.txt", "electron.exe")
}

function Build-Staging([string]$commit) {
    Remove-Dir $stagingDir
    Invoke-Checked "git worktree prune"
    Invoke-Checked "git worktree add --detach `"$stagingDir`" $commit"
    Copy-Item -LiteralPath $envFilePath -Destination (Join-Path $stagingDir ".env")
    Push-Location $stagingDir
    try {
        # Solo lo que hace falta para compilar y ejecutar (sin tests, lint ni empaquetado) y sin scripts de instalación:
        # better-sqlite3 se compilaría para el Node de la tablet, que no lo usa, y sin versión precompilada para ese
        # Node (p. ej. Node 26) pediría Python y Visual Studio
        Invoke-Checked "npm ci --omit=dev --ignore-scripts --no-audit --no-fund"
        # Los dos instaladores que sí hacen falta, sin pasar por npm: las versiones nuevas restringen estos scripts
        Invoke-Checked "node node_modules\electron\install.js"
        Invoke-Checked "node node_modules\esbuild\install.js"
        # Con Node 26 el instalador de Electron deja el zip a medio descomprimir y aun así sale sin error
        if (-not (Test-Path "node_modules\electron\path.txt") -or -not (Test-Path "node_modules\electron\dist\electron.exe")) {
            Write-Host "El instalador de Electron no ha terminado: lo descargo y descomprimo desde aquí"
            Install-Electron (Join-Path $stagingDir "node_modules\electron")
        }
        # Sin el ejecutable la app no arranca: mejor parar aquí, con la versión en marcha intacta
        if (-not (Test-Path "node_modules\electron\path.txt") -or -not (Test-Path "node_modules\electron\dist\electron.exe")) {
            throw "Electron no se ha descargado bien (¿red o antivirus?). Revisa que se llegue a github.com y que el antivirus no bloquee electron.exe"
        }
        # better-sqlite3 para Electron, ya compilado. Solo lo usa el modo offline, que está desactivado: si falla no impide fichar
        # Con el Node que lleva Electron, no con el de la tablet: el CLI de @electron/rebuild no arranca con Node 26
        try { Invoke-Checked "set ELECTRON_RUN_AS_NODE=1&& node_modules\electron\dist\electron.exe node_modules\@electron\rebuild\lib\cli.js -f -w better-sqlite3" } catch { Write-Host "AVISO: $_" }
        Invoke-Checked "npm run build"
        if (-not (Test-Path "dist\index.html")) { throw "El build no ha generado dist\index.html" }
    } finally { Pop-Location }
}

function Move-Build([string]$from, [string]$to) {
    foreach ($d in "node_modules", "dist") {
        $origin = Join-Path $from $d
        if (Test-Path -LiteralPath $origin) { Move-Item -LiteralPath $origin -Destination (Join-Path $to $d) }
    }
}

# Pone en marcha lo preparado en $stagingDir; si no arranca, vuelve a $previous
function Switch-Version([string]$commit, [string]$previous) {
    $version = (Get-Content (Join-Path $stagingDir "package.json") -Raw -Encoding UTF8 | ConvertFrom-Json).version
    Remove-Dir $prevDir
    New-Item -ItemType Directory -Path $prevDir | Out-Null
    $canRollback = $previous -and (Test-Completa $projectDir)
    try {
        Stop-App
        Move-Build $projectDir $prevDir
        Invoke-Checked "git reset --hard"
        # -B crea la rama local si no existe (tablet que pasa a pre-prod por primera vez)
        Invoke-Checked "git checkout -B $branch $commit"
        Move-Build $stagingDir $projectDir
        Start-App
        if (-not (Wait-App $version)) { throw "La versión $version no ha arrancado" }
    } catch {
        Write-Host "ERROR: $_"
        if (-not $canRollback) { throw }
        Write-Host "Volviendo a la versión anterior ($previous)..."
        Stop-App
        # Solo se descarta lo nuevo si lo anterior ya se había apartado
        foreach ($d in "node_modules", "dist") {
            if (Test-Path (Join-Path $prevDir $d)) { Remove-Dir (Join-Path $projectDir $d) }
        }
        Move-Build $prevDir $projectDir
        Invoke-Checked "git reset --hard"
        Invoke-Checked "git checkout -B $branch $previous"
        Set-Content -Path $failedFile -Value $commit
        Start-App
        if (Wait-App "") { throw "Commit $commit no desplegado: la tablet sigue con la versión anterior" }
        throw "Commit $commit no desplegado y la versión anterior tampoco responde"
    }
}

$instalacion = $null
if ($Config) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    # La barra de progreso hace lentísimas las descargas en PowerShell 5.1
    $ProgressPreference = "SilentlyContinue"
    $instalacion = Get-Content -LiteralPath $Config -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not $instalacion.flexaUrl -or -not $instalacion.codigo) { throw "El fichero de configuración no es válido: $Config" }
}

# Para la ventana del asistente. Que falle no puede parar la instalación
function Write-Progreso([string]$linea) {
    if (-not $Progreso) { return }
    try { Add-Content -LiteralPath $Progreso -Value $linea -Encoding UTF8 } catch { }
}
function Paso([string]$clave) { Write-Progreso "PASO $clave" }
if ($Progreso) { try { Start-Transcript -Path "$Progreso.log" -Append | Out-Null } catch { } }
# Un error que no recoge nadie termina el script: antes, que la ventana lo sepa
trap { Write-Progreso "ERROR $($_.Exception.Message)"; break }

# Chequeos
Paso "requisitos"
Check-Git
Check-Node

# Instalación nueva (sin .env): el formulario se pregunta aquí, antes de clonar, porque de la
# respuesta "tablet de test" depende la rama a clonar. El .env se escribe más abajo, cuando la
# carpeta del proyecto ya existe (git clone no admite una carpeta destino con ficheros)
$isNewInstall = -not (Test-Path $envFilePath)
if ($isNewInstall -and -not $instalacion) {
    Write-Host "Vamos a configurar los valores de entorno (.env)..."

    $dbHost = Read-Host "DB_HOST (servidor base de datos)"
    $dbPort = Read-Host "DB_PORT (puerto base de datos, default 3306)"
    if (-not $dbPort) { $dbPort = 3306 }

    $dbUser = Read-Host "DB_USER"
    $dbPass = Read-Host "DB_PASSWORD"
    $dbName = Read-Host "DB_DATABASE"
    $conAnticipos = Read-Host "¿Mostrar el botón de anticipos? (si/no)"
    $anticipos = if ($conAnticipos -match '^\s*(s|si|sí|y|yes)\s*$') { 'true' } else { 'false' }
    $esTest = Read-Host "¿Es tablet de test? (si/no)"
    $preProd = if ($esTest -match '^\s*(s|si|sí|y|yes)\s*$') { 'true' } else { '' }
}

# Rama a desplegar: PRE_PROD = true en el .env de la tablet → pre-prod; vacío o cualquier otro
# valor → main. El .env está en .gitignore, así que sobrevive al reset --hard de abajo
$branch = "main"
if ($instalacion) {
    if ($instalacion.rama -eq "pre-prod") { $branch = "pre-prod" }
} elseif ($isNewInstall) {
    if ($preProd -eq 'true') { $branch = "pre-prod" }
} else {
    $preProdLine = Select-String -Path $envFilePath -Pattern '^\s*PRE_PROD\s*=\s*[''"]?true[''"]?\s*(#.*)?$' -CaseSensitive:$false
    if ($preProdLine) { $branch = "pre-prod" }
}
Write-Host "Rama a desplegar: $branch"

# Clonar o traer los cambios (aún sin aplicarlos)
Paso "descarga"
if (-not (Test-Path $projectDir)) {
    Write-Host "Carpeta no existe. Clonando repo..."
    Invoke-Checked "git clone -b $branch `"$gitRepoUrl`" `"$projectDir`""
}
Set-Location $projectDir

try { Start-Transcript -Path (Join-Path $projectDir "deploy.log") | Out-Null } catch { Write-Host "Sin log: $_" }

if ($instalacion) { Paso "registro"; Register-Tablet $instalacion }

# Crear el .env con las respuestas del formulario (instalación nueva) o completar el existente
if ($isNewInstall -and $instalacion) {
    # Sin credenciales de MySQL: ficha a través de FlexA con la clave de tablet-config.json
    $c = $instalacion.config
    $envContent = @"
# Creado por el asistente de FlexA. Lo que se cambia en el panel de la tablet (tablet-config.json) tiene prioridad
VITE_DELEGACION_GLOBAL = '$($instalacion.tablet)'
VITE_EMPRESA_GLOBAL = '$($c.empresa)'
VITE_BACKGROUND_COLOR = '$($c.backgroundColor)'
VITE_BACKGROUND_COLOR_OPTIONS = '$($c.backgroundColorOptions)'
VITE_TEXT_COLOR = '$($c.textColor)'
VITE_ANTICIPOS_ENABLED = '$("$($c.anticiposEnabled)".ToLower())'
FLEXA_BACK_URL = '$($instalacion.flexaUrl)'

#Tablet de test: true → el setup despliega la rama pre-prod; vacío → main
PRE_PROD = $(if ($branch -eq 'pre-prod') { 'true' })
"@
    Set-Content -Path $envFilePath -Value $envContent -Encoding UTF8
    Add-MissingEnvVars
} elseif ($isNewInstall) {
    $envContent = @"
# Datos únicos que envía esta tablet junto a los datos de fichaje
VITE_DELEGACION_GLOBAL = 'Ses Veles Central'
VITE_EMPRESA_GLOBAL = 'adalmo'
VITE_BACKGROUND_COLOR = '#7372a8'
VITE_BACKGROUND_COLOR_OPTIONS = '#7372a8'
VITE_TEXT_COLOR = 'white'
DB_HOST = "$dbHost"
DB_PORT = $dbPort
DB_USER = "$dbUser"
DB_PASSWORD = "$dbPass"
DB_DATABASE = "$dbName"

#Notificaciones (anticipos, fichajes en día no laboral) vía FlexA
FLEXA_BACK_URL = $($envDefaults.FLEXA_BACK_URL)
NOTIFICATIONS_API_KEY = $($envDefaults.NOTIFICATIONS_API_KEY)

#Tablet de test: true → el setup despliega la rama pre-prod; vacío → main
PRE_PROD = $preProd

#Botón de anticipos
VITE_ANTICIPOS_ENABLED = '$anticipos'
"@

    Set-Content -Path $envFilePath -Value $envContent -Encoding UTF8
} else {
    Add-MissingEnvVars
    if ($instalacion) { Set-EnvVar "PRE_PROD" $(if ($branch -eq 'pre-prod') { 'true' }) }
}

# Arranque de la app: el build ya lo hace este script tras actualizar el repo, así que al
# arrancar solo se compila si falta dist (p.ej. carpeta recién clonada sin pasar por aquí)
$startCommand = "cd '$projectDir'; if (-not (Test-Path 'dist\index.html')) { npm.cmd run build }; npm.cmd run start"
$powershellPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"

# Que falle algo de esto (permisos, antivirus) no impide actualizar la app
Paso "arranque"
if (-not $SoloDespliegue) { try {

# Crear acceso directo para iniciar app. Se recrea siempre para que los cambios en
# $startCommand lleguen también a las tablets ya instaladas
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutStartPath)
$shortcut.TargetPath = $powershellPath
$shortcut.Arguments = "-NoExit -Command `"$startCommand`""
$shortcut.WorkingDirectory = $projectDir
$shortcut.WindowStyle = 1
$shortcut.Description = "Iniciar FlexA"
$shortcut.IconLocation = "$projectDir\src\assets\favicon.ico"
$shortcut.Save()

# Crear acceso directo al archivo .env
if (-not (Test-Path $shortcutEnvPath)) {
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($shortcutEnvPath)
    $shortcut.TargetPath = $envFilePath
    $shortcut.WindowStyle = 1
    $shortcut.Description = "Ver archivo .env del proyecto"
    $shortcut.Save()
}

# Crear acceso directo en carpeta Startup para que arranque al reiniciar (se recrea siempre,
# igual que el del escritorio)
$shortcut = $shell.CreateShortcut($startupShortcutPath)
$shortcut.TargetPath = $powershellPath
$shortcut.Arguments = "-WindowStyle Hidden -ExecutionPolicy Bypass -Command `"$startCommand`""
$shortcut.WorkingDirectory = $projectDir
$shortcut.Description = "Inicio automático FlexA"
$shortcut.IconLocation = "$projectDir\src\assets\favicon.ico"
$shortcut.WindowStyle = 7
$shortcut.Save()

# Permitir que la tablet responda al ping (ICMPv4 echo) desde FlexA: el panel Config > Tablets
# hace ping a la IP que reporta la app cuando deja de llegar su latido, para distinguir "app
# cerrada" (el equipo responde) de "sin red / apagada". Windows lo bloquea por defecto.
# Idempotente: solo se crea si no existe. Necesita permisos de administrador (la tarea diaria
# corre con /RL HIGHEST); si falla, la app sigue funcionando igual.
$pingRuleName = "$nombre - Ping desde FlexA"
netsh advfirewall firewall show rule name="$pingRuleName" > $null 2>&1
if ($LASTEXITCODE -ne 0) {
    netsh advfirewall firewall add rule name="$pingRuleName" protocol=icmpv4:8,any dir=in action=allow > $null
    if ($LASTEXITCODE -eq 0) { Write-Host "Regla de firewall '$pingRuleName' creada." }
    else { Write-Host "No se pudo crear la regla de firewall para el ping (¿sin permisos de administrador?)." }
}

# Programar tarea diaria para ejecutar este script y mantener la tablet actualizada

$taskName = "${nombre}_AutoStart_Diario"
$scriptPath = "$projectDir\setup.ps1"  # Asegúrate que es la ruta correcta del script en C:
$hora = "00:00"

# Comando para crear tarea diaria que ejecuta el script con permisos elevados
schtasks /Create /F /SC DAILY /TN $taskName /TR "powershell -ExecutionPolicy Bypass -File `"$scriptPath`"" /ST $hora /RL HIGHEST

if ($LASTEXITCODE -eq 0) { Write-Host "Tarea diaria '$taskName' programada para ejecutarse a las $hora cada día." }
else { Write-Host "AVISO: no se pudo programar la tarea diaria (¿sin permisos de administrador?)." }

} catch { Write-Host "AVISO: accesos directos o tarea diaria sin terminar: $_" } }

# Actualizar la app. Va lo último: los accesos directos y la tarea quedan listos aunque esto falle
$exitCode = 0
Paso "app"
try {
    # Sin red no hay nada que actualizar, pero la app tiene que quedar abierta igualmente
    Update-Origin
    Invoke-Checked "git fetch origin $branch"
    $target = git rev-parse "origin/$branch"
    if ($LASTEXITCODE -ne 0) { throw "No existe origin/$branch" }
    $current = git rev-parse HEAD

    # PowerShell ya tiene cargado este script: si el de la versión nueva es distinto, sigue él. Si no,
    # sus cambios no se aplicarían hasta la noche siguiente. No se hace con una copia manual (lleva la
    # api key) ni si el otro es anterior a -Relanzado
    if (-not $Relanzado -and -not $notificationsApiKey -and
        (git rev-parse "${target}:setup.ps1") -ne (git hash-object --path setup.ps1 $PSCommandPath)) {
        $newSetup = Join-Path $env:TEMP "flexa-setup.ps1"
        Invoke-Checked "git show ${target}:setup.ps1 > `"$newSetup`""
        if (Select-String -Path $newSetup -Pattern '[switch]$Relanzado' -SimpleMatch -Quiet) {
            Write-Host "Hay un setup.ps1 nuevo: continúo con él"
            # Los dos registros (deploy.log y el del asistente): el nuevo los vuelve a abrir
            foreach ($i in 1..2) { try { Stop-Transcript | Out-Null } catch { } }
            $setupArgs = @("-projectDir", $projectDir, "-gitRepoUrl", $gitRepoUrl, "-puerto", $puerto, "-Relanzado")
            if ($Progreso) { $setupArgs += @("-Progreso", $Progreso) }
            if ($Force) { $setupArgs += "-Force" }
            if ($SoloDespliegue) { $setupArgs += "-SoloDespliegue" }
            & $powershellPath -NoProfile -ExecutionPolicy Bypass -File $newSetup @setupArgs
            exit $LASTEXITCODE
        }
    }

    $complete = Test-Completa $projectDir
    $failed = if (Test-Path $failedFile) { (Get-Content $failedFile -TotalCount 1).Trim() }

    if ($target -eq $failed -and -not $Force) {
        Write-Host "El commit $target ya falló en esta tablet. No se reintenta (usa -Force)"
    } elseif ($target -eq $current -and $complete -and -not $Force) {
        Write-Host "Ya está en la última versión ($current)"
        Remove-UnusedEnvVars
        # La configuración nueva se aplica al arrancar (la app se abre más abajo)
        if ($instalacion) { Stop-App }
    } else {
        Write-Host "Actualizando de $current a $target..."
        Build-Staging $target
        Paso "inicio"
        Switch-Version $target $current
        if (Test-Path $failedFile) { Remove-Item $failedFile }
        Remove-UnusedEnvVars
        Write-Host "Actualizada correctamente"
    }
} catch {
    Write-Host "ERROR: $_"
    Write-Progreso "ERROR $_"
    $exitCode = 1
}

# Pase lo que pase, la app tiene que quedar abierta
if (-not (Test-App "")) {
    Write-Host "La app no responde: la arranco"
    try { Stop-App; Start-App } catch { Write-Host "ERROR: $_"; Write-Progreso "ERROR La app no arranca: $_"; $exitCode = 1 }
}

try { Remove-Dir $stagingDir; git worktree prune } catch { Write-Host "AVISO: $_" }
try { Stop-Transcript | Out-Null } catch { }
if ($exitCode -ne 0) { exit $exitCode }
Write-Progreso "FIN"

if ($instalacion) { Write-Host "Tablet '$($instalacion.tablet)' instalada. En un minuto saldrá conectada en FlexA, Config > Tablets." }
Write-Host "Listo. Se crearon accesos directos en el escritorio y el arranque automático tras reinicio."
