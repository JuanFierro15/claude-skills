// Envuelve el agy falso: antes de cada turno (no en `agy usage`) copia el archivo de estado de la cuota
// a ESPIA_DIR, para ver las reservas mientras el ciclo corre.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));

if (process.argv[2] !== 'usage' && process.env.ESPIA_DIR) {
  let contenido = null;
  try {
    contenido = fs.readFileSync(process.env.CICLO_ESTADO_CUOTA, 'utf8');
  } catch {
    contenido = null;
  }
  fs.mkdirSync(process.env.ESPIA_DIR, { recursive: true });
  const n = fs.readdirSync(process.env.ESPIA_DIR).length;
  fs.writeFileSync(path.join(process.env.ESPIA_DIR, `snap-${n}.json`), JSON.stringify({ contenido }), 'utf8');
}

await import(pathToFileURL(path.join(DIR, '..', 'pruebas', 'agy-falso.mjs')).href);
