// Desinstalación desde el panel de la tablet. El trabajo lo hace desinstalar.ps1 desde una copia fuera de la
// carpeta, porque la borra, y como administrador, que es quien puede quitar la tarea programada.
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Solo donde instala setup.ps1: en desarrollo borraría el repo
export const esInstalacion = (carpeta = process.cwd()) => /^[a-z]:\\(FichaFlex_Tablet_React|FlexA_Tablet)$/i.test(carpeta);

// Las rutas van por variables de entorno: así no hay comillas que escapar
const LANZAR = `try {
  $a = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -projectDir "{1}" -escritorio "{2}" -appData "{3}"' -f $env:FF_SCRIPT, $env:FF_CARPETA, [Environment]::GetFolderPath('Desktop'), $env:APPDATA
  Start-Process powershell.exe -Verb RunAs -ArgumentList $a -ErrorAction Stop
  exit 0
} catch { exit 1 }`;

// true si Windows ha dado permiso y ya está en marcha; false si se ha denegado
export function desinstalar(carpeta = process.cwd()) {
  const destino = path.join(os.tmpdir(), 'flexa-desinstalar');
  fs.mkdirSync(destino, { recursive: true });
  const script = path.join(destino, 'desinstalar.ps1');
  fs.copyFileSync(path.join(carpeta, 'desinstalar.ps1'), script);
  return new Promise((resolve, reject) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', LANZAR], {
      cwd: destino, stdio: 'ignore', windowsHide: true, env: { ...process.env, FF_SCRIPT: script, FF_CARPETA: carpeta },
    });
    p.on('error', reject);
    p.on('exit', (codigo) => resolve(codigo === 0));
  });
}
