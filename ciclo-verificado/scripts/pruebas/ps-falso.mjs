// `ps` falso del observador Unix. Lo corre el script con process.execPath cuando
// existe CICLO_OBSERVADOR_UNIX_PRUEBA (ruta al JSON de la prueba). Escribe la
// salida de `ps -ww -eo pid=,ppid=,etimes=,comm=,args=` leyendo, junto al JSON, el
// archivo `ps-salida-<n>.txt` de la invocacion n (1, 2, 3...). Si ese archivo no
// existe usa el de la invocacion anterior mas cercana, asi la ultima salida se
// repite hasta el final.

import fs from 'node:fs';
import path from 'node:path';

const rutaConfig = process.env.CICLO_OBSERVADOR_UNIX_PRUEBA;
if (!rutaConfig) {
  process.stderr.write('ps-falso: falta CICLO_OBSERVADOR_UNIX_PRUEBA\n');
  process.exit(2);
}

const carpeta = path.dirname(rutaConfig);
const rutaContador = path.join(carpeta, 'ps-contador.txt');
let invocacion = 1;
try {
  invocacion = Number(fs.readFileSync(rutaContador, 'utf8')) + 1;
} catch {
  // Primera invocacion
}
fs.writeFileSync(rutaContador, String(invocacion), 'utf8');

for (let n = invocacion; n >= 1; n -= 1) {
  const ruta = path.join(carpeta, `ps-salida-${n}.txt`);
  if (fs.existsSync(ruta)) {
    process.stdout.write(fs.readFileSync(ruta, 'utf8'));
    process.exit(0);
  }
}
process.stderr.write('ps-falso: no hay ninguna salida preparada\n');
process.exit(1);
