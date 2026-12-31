// Mide un video terminado: tamaño, duración, rachas quietas, cuadros negros, volumen y silencios. Arma una hoja de cuadros.
// No mide si los textos se leen ni si el video es bueno: para eso es la hoja.
// Uso: node revisar.mjs <video.mp4> [hoja.jpg]. Sale con 0 si cumple, 1 si no y 2 si no pudo medir.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LIMITES = { ancho: 1080, alto: 1920, minimo: 5, quieto: 1.5, final: 2.5, mudo: 1.5, lufs: [-16, -13], pico: -1 };
const FPS = 15, UMBRAL = 0.3, CIERRE = 6;

// Las rachas que empiezan en el cierre (los últimos segundos) se miden aparte: ahí se lee el contacto y pueden ser más largas.
export function rachas(movimiento) {
  const cierre = movimiento.length - CIERRE * FPS;
  let ahora = 0, mayor = 0, donde = 0, final = 0;
  movimiento.forEach((m, i) => {
    ahora = m < UMBRAL ? ahora + 1 : 0;
    const empieza = i - ahora + 1;
    if (empieza >= cierre) final = Math.max(final, ahora);
    else if (ahora > mayor) { mayor = ahora; donde = empieza; }
  });
  return { quieto: mayor / FPS, donde: donde / FPS, final: final / FPS };
}

// Lee lo que escribió ffmpeg. Lo que no entiende es un error, nunca un «cumple».
export function leer({ ficha, cuadros, negros, sonido }) {
  const saca = (que, texto, re) => re.exec(texto) ?? (() => { throw new Error(`no se pudo medir ${que}`); })();
  const [, ancho, alto] = saca('el tamaño', ficha, /Video:.*?\b(\d{2,5})x(\d{2,5})\b/);
  const [, h, min, s] = saca('la duración', ficha, /Duration: (\d+):(\d+):([\d.]+)/);
  const dura = +h * 3600 + +min * 60 + +s;
  const movimiento = [...cuadros.matchAll(/YAVG=([\d.]+)/g)].map((x) => +x[1]);
  if (!movimiento.length || movimiento.length < (dura - 0.5) * FPS) throw new Error(`no se pudo medir el movimiento: ${movimiento.length} cuadros en ${dura} s`);
  const m = { ancho: +ancho, alto: +alto, dura, ...rachas(movimiento), negros: [...negros.matchAll(/black_start:([\d.]+)/g)].map((x) => +x[1]), mudos: [], lufs: null, pico: null };
  if (sonido === null) return m;
  const resumen = sonido.slice(sonido.lastIndexOf('Summary:'));
  const nivel = (que, re) => { const x = saca(que, resumen, re)[1]; return x === '-inf' ? -Infinity : +x; };
  m.lufs = nivel('el volumen', /I:\s+(-?[\d.]+|-inf) LUFS/);
  m.pico = nivel('el pico', /Peak:\s+(-?[\d.]+|-inf) dBFS/);
  m.mudos = [...sonido.matchAll(/silence_start: (-?[\d.]+)/g)].map((x) => Math.max(0, +x[1]));
  return m;
}

export function fallas(m) {
  const f = [], n = (x) => x.toFixed(1), L = LIMITES;
  if (m.ancho !== L.ancho || m.alto !== L.alto) f.push(`mide ${m.ancho}×${m.alto} y debe medir ${L.ancho}×${L.alto}`);
  if (m.dura < L.minimo) f.push(`dura ${n(m.dura)} s (mínimo ${L.minimo}): ¿se cortó al exportar?`);
  if (m.quieto > L.quieto) f.push(`se queda quieto ${n(m.quieto)} s desde el segundo ${n(m.donde)} (máximo ${L.quieto})`);
  if (m.final > L.final) f.push(`el cierre se queda quieto ${n(m.final)} s (máximo ${L.final})`);
  if (m.negros.length) f.push(`tiene cuadros negros en el segundo ${m.negros.map(n).join(', ')}`);
  if (m.lufs === null) return [...f, 'no tiene sonido'];
  if (m.lufs < L.lufs[0] || m.lufs > L.lufs[1]) f.push(`suena a ${n(m.lufs)} LUFS (entre ${L.lufs.join(' y ')})`);
  if (m.pico > L.pico) f.push(`el pico llega a ${n(m.pico)} dB (máximo ${L.pico})`);
  if (m.mudos.length) f.push(`queda mudo más de ${L.mudo} s desde el segundo ${m.mudos.map(n).join(', ')}`);
  return f;
}

function ffmpeg(...args) {
  return new Promise((bien, mal) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-nostdin', ...args], { windowsHide: true });
    let salida = '', avisos = '';
    p.stdout.on('data', (d) => { salida += d; });
    p.stderr.on('data', (d) => { avisos += d; });
    p.on('error', (e) => mal(new Error(e.code === 'ENOENT' ? 'no se encontró ffmpeg en el PATH' : e.message)));
    p.on('close', (c) => (c === 0 ? bien({ salida, avisos }) : mal(new Error(`ffmpeg falló (${c}): ${avisos.trim().split('\n').at(-1)}`))));
  });
}

export async function medir(video, hoja) {
  if (!fs.existsSync(video)) throw new Error(`no existe ${video}`);
  const nada = ['-f', 'null', '-'];
  const ficha = (await ffmpeg('-i', video, '-frames:v', '1', ...nada)).avisos;
  const seg = /Duration: (\d+):(\d+):([\d.]+)/.exec(ficha);
  const cada = Math.max(0.5, seg ? (+seg[1] * 3600 + +seg[2] * 60 + +seg[3]) / 40 : 1);
  const [imagen, sonido] = await Promise.all([
    ffmpeg('-i', video, '-an', '-vf', `blackdetect=d=0.06:pix_th=0.02,scale=90:160,format=gray,fps=${FPS},tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-`, ...nada),
    /Stream .*Audio:/.test(ficha) ? ffmpeg('-i', video, '-vn', '-af', `silencedetect=noise=-50dB:d=${LIMITES.mudo},ebur128=peak=true`, ...nada) : null,
    hoja && ffmpeg('-y', '-i', video, '-vf', `fps=${1 / cada},scale=216:-2,tile=10x4`, '-frames:v', '1', hoja),
  ]);
  return leer({ ficha, cuadros: imagen.salida, negros: imagen.avisos, sonido: sonido && sonido.avisos });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const [video, hoja] = process.argv.slice(2);
  try {
    if (!video) throw new Error('uso: node revisar.mjs <video.mp4> [hoja.jpg]');
    const m = await medir(path.resolve(video), hoja && path.resolve(hoja)), f = fallas(m);
    console.log(JSON.stringify(m));
    console.log(f.length ? f.map((x) => `✗ ${x}`).join('\n') : '✓ cumple lo que se mide; falta mirar la hoja de cuadros');
    process.exitCode = f.length ? 1 : 0;
  } catch (e) { console.error(`revisar: ${e.message}`); process.exitCode = 2; }
}
