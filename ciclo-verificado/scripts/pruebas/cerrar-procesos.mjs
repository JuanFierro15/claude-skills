// Cierra lo que una prueba lanza, pase o falle, y solo si su linea de comandos es la
// esperada: el PID pudo pasar a otro proceso.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

// Tope de cada corrida de ciclo.mjs en una prueba. Si se cuelga, la limpieza de la
// prueba no llegaria a correr.
export const TOPE_CICLO_MS = 300_000;

function lineaComandoProceso(pid) {
  if (process.platform === 'win32') {
    const res = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 15000 },
    );
    if (res.error || res.status !== 0) return null;
    const linea = (res.stdout ?? '').trim();
    return linea === '' ? null : linea;
  }
  const res = spawnSync('ps', ['-p', String(pid), '-o', 'args='], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000,
  });
  if (res.error || res.status !== 0) return null;
  const linea = (res.stdout ?? '').trim();
  return linea === '' ? null : linea;
}

export function matarProcesoDePrueba(pid, marca) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (typeof marca !== 'string' || !marca) return;
  const linea = lineaComandoProceso(pid);
  if (!linea || !linea.includes(marca)) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Ya termino
  }
}

export function pidDeArchivo(ruta) {
  return Number.parseInt(fs.readFileSync(ruta, 'utf8').trim(), 10);
}

// Para llamar antes que a `crearEntorno`: si un `after` falla, node no corre los que
// siguen, y borrar la carpeta falla mientras un proceso trabaje en ella.
export function cerrarAlTerminar(t) {
  const procesos = [];
  t.after(() => {
    for (const { pids, marca } of procesos) for (const pid of pids()) matarProcesoDePrueba(pid, marca);
  });
  return (pids, marca) => procesos.push({ pids, marca });
}

// Para `cerrarAlTerminar`: el PID que un proceso anota en `ruta`, si alcanzo a hacerlo.
export function pidsDeArchivo(ruta) {
  return () => (fs.existsSync(ruta) ? [pidDeArchivo(ruta)] : []);
}
