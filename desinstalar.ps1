# Quita la app de la tablet. Lo lanza el panel de configuración (api/desinstalar.js) desde una copia en %TEMP%,
# ya como administrador. Git y Node.js se quedan: pueden usarlos otros programas.
param(
    [Parameter(Mandatory)][string]$projectDir,
    # Las de quien usa la tablet: el administrador que da permiso puede ser otra cuenta
    [Parameter(Mandatory)][string]$escritorio,
    [Parameter(Mandatory)][string]$appData,
    # Para probar el script: no toca la tarea programada ni el firewall, ni espera una tecla
    [switch]$Prueba
)

$ErrorActionPreference = "Stop"
$projectDir = $projectDir.TrimEnd('\')
# Solo las carpetas que crea setup.ps1: con otra se podría borrar lo que no es
if ($projectDir -notmatch '^[a-z]:\\(FichaFlex_Tablet_React|FlexA_Tablet)$') { Write-Host "No es una carpeta de instalación: $projectDir"; exit 2 }
$nombre = if ((Split-Path $projectDir -Leaf) -like "FichaFlex*") { "FichaFlex" } else { "FlexA" }
$fallos = @()

function Invoke-Paso([string]$texto, [scriptblock]$accion) {
    Write-Host "$texto..."
    try { & $accion } catch { $script:fallos += "${texto}: $($_.Exception.Message)" }
}

# Además de la app, la consola que la abrió y una actualización a medias: tienen la carpeta en uso
function Get-Procesos {
    $patron = [regex]::Escape($projectDir) + '(_staging|_prev)?([\\"''\s;]|$)'
    Get-CimInstance Win32_Process -Filter "Name='electron.exe' OR Name='node.exe' OR Name='powershell.exe' OR Name='cmd.exe' OR Name='git.exe'" |
        Where-Object { $_.ProcessId -ne $PID -and "$($_.ExecutablePath) $($_.CommandLine)" -match $patron }
}

function Remove-Carpeta([string]$path) {
    for ($i = 0; $i -lt 5 -and (Test-Path -LiteralPath $path); $i++) {
        if ($i) { Start-Sleep -Seconds 2 }
        # rmdir aguanta las rutas largas de node_modules mejor que Remove-Item
        cmd /d /c "rmdir /s /q `"$path`" 2>nul"
    }
    if (Test-Path -LiteralPath $path) { throw "no se pudo borrar $path" }
}

Set-Location $env:SystemRoot
# Da tiempo a que la app conteste a la pantalla antes de cerrarla
Start-Sleep -Seconds 2
Write-Host "Desinstalando FlexA de $projectDir"

# Lo primero: que no se vuelva a instalar ni a abrir sola aunque lo demás falle
if (-not $Prueba) {
    Invoke-Paso "Quitando la actualización diaria" {
        $tarea = Get-ScheduledTask -TaskName "${nombre}_AutoStart_Diario" -ErrorAction SilentlyContinue
        if ($tarea) { $tarea | Unregister-ScheduledTask -Confirm:$false }
    }
}
Invoke-Paso "Quitando accesos directos" {
    foreach ($f in "$appData\Microsoft\Windows\Start Menu\Programs\Startup\${nombre}_Autostart.lnk", "$escritorio\Start_$nombre.lnk", "$escritorio\Ver_Config_ENV.lnk") {
        if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force }
    }
}
Invoke-Paso "Cerrando la app" {
    for ($i = 0; $i -lt 10; $i++) {
        $procs = @(Get-Procesos)
        if (-not $procs.Count) { return }
        $procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Seconds 1
    }
    throw "sigue abierta"
}
if (-not $Prueba) {
    Invoke-Paso "Quitando la regla del firewall" {
        $regla = Get-NetFirewallRule -DisplayName "$nombre - Ping desde FlexA" -ErrorAction SilentlyContinue
        if ($regla) { $regla | Remove-NetFirewallRule }
    }
}
# La del proyecto, con la clave de FlexA y el .env, la primera
foreach ($d in $projectDir, "${projectDir}_staging", "${projectDir}_prev", "$appData\flexa-tablets-react", "$appData\fichaflex-tablets-react") {
    if (Test-Path -LiteralPath $d) { Invoke-Paso "Borrando $d" { Remove-Carpeta $d } }
}
Invoke-Paso "Borrando temporales" {
    $temp = Split-Path $PSScriptRoot -Parent
    foreach ($f in "$temp\flexa-asistente", "$temp\flexa-setup.ps1") {
        if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Recurse -Force }
    }
}

Write-Host ""
if ($fallos) {
    Write-Host "Desinstalada con avisos. Queda por quitar a mano:" -ForegroundColor Yellow
    $fallos | ForEach-Object { Write-Host " - $_" }
} else { Write-Host "FlexA se ha desinstalado de esta tablet." -ForegroundColor Green }
Write-Host "En FlexA, Config > Tablets, quita su clave si no se va a volver a instalar."
if (-not $Prueba) { Read-Host "Pulsa Intro para cerrar" }
exit $(if ($fallos) { 1 } else { 0 })
