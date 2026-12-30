// Crea la carpeta de un video desde la plantilla. No escribe sobre una carpeta que ya tenga algo.
// Uso: node nuevo.mjs <taller>/<video> --materiales <carpeta de materiales>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PLANTILLA = fileURLToPath(new URL('../plantilla/', import.meta.url));

export function crear(destino, materiales) {
  if (!destino || !materiales) throw new Error('uso: node nuevo.mjs <taller>/<video> --materiales <carpeta>');
  for (const f of ['sonidos.json', 'creditos.json']) {
    if (!fs.existsSync(path.join(materiales, f))) throw new Error(`en ${materiales} no está ${f} (ver referencia/materiales.md)`);
  }
  if (fs.existsSync(destino) && fs.readdirSync(destino).length) throw new Error(`${destino} ya existe y tiene archivos`);
  const modulos = path.join(path.dirname(destino), 'node_modules'), gsap = path.join(modulos, 'gsap', 'dist', 'gsap.min.js');
  const faltan = [['gsap', gsap], ['three', path.join(modulos, 'three')], ['esbuild', path.join(modulos, 'esbuild')]].filter(([, ruta]) => !fs.existsSync(ruta)).map(([n]) => n);
  if (faltan.length) throw new Error(`en ${modulos} falta ${faltan.join(', ')}: el video va dentro del taller, donde se instalaron`);
  fs.mkdirSync(path.join(destino, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(destino, 'salida'));
  fs.cpSync(PLANTILLA, destino, { recursive: true });
  fs.copyFileSync(gsap, path.join(destino, 'assets', 'gsap.min.js'));
  fs.writeFileSync(path.join(destino, 'hyperframes.json'), '{}\n');
  fs.writeFileSync(path.join(destino, 'materiales.json'), `${JSON.stringify(path.relative(destino, materiales).replaceAll('\\', '/'))}\n`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2), i = args.indexOf('--materiales');
  const materiales = i < 0 ? undefined : args.splice(i, 2)[1];
  try {
    if (args.length !== 1) throw new Error('uso: node nuevo.mjs <taller>/<video> --materiales <carpeta>');
    crear(path.resolve(args[0]), materiales && path.resolve(materiales));
    console.log(`Listo: ${args[0]}. Sigue: node video.mjs`);
  } catch (e) { console.error(`nuevo: ${e.message}`); process.exitCode = 1; }
}
