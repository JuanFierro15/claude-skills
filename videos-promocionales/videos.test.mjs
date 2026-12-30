import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { after, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crear } from './scripts/nuevo.mjs';
import { fallas, leer, rachas } from './scripts/revisar.mjs';
import { crearVideo } from './plantilla/motor.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
// Con espacios y tildes, como las carpetas reales.
const TALLER = fs.mkdtempSync(path.join(os.tmpdir(), 'taller de vídeo '));
after(() => fs.rmSync(TALLER, { recursive: true, force: true }));
const MAT = path.join(TALLER, 'materiales');
const pon = (ruta, texto = 'x') => { fs.mkdirSync(path.dirname(ruta), { recursive: true }); fs.writeFileSync(ruta, texto); };

const SONIDOS = { 'carta-1': { golpe: 0, dura: 0.4 }, 'carta-2': { golpe: 0.1, dura: 0.4 }, largo: { golpe: 0.5, dura: 3 } };
for (const n of Object.keys(SONIDOS)) pon(path.join(MAT, 'sonidos', `${n}.wav`));
for (const n of ['libre', 'by', 'nc', 'sa', 'suelto']) pon(path.join(MAT, 'musica', `${n}.mp3`));
for (const n of ['eyes', 'ajeno']) pon(path.join(MAT, 'emoji', `${n}.png`));
pon(path.join(MAT, 'sonidos.json'), JSON.stringify(SONIDOS));
pon(path.join(MAT, 'creditos.json'), JSON.stringify([
  ['sonidos/', 'Sonidos', 'CC0'], ['emoji/', 'Emojis', 'MIT'], ['emoji/ajeno.png', 'Emoji de Ana', 'CC BY 4.0'],
  ['musica/libre.mp3', 'Libre', 'CC0'], ['musica/by.mp3', 'Tema de Ana', 'CC BY 4.0'], ['musica/nc.mp3', 'NC', 'CC BY-NC 4.0'], ['musica/sa.mp3', 'SA', 'CC BY-SA 4.0'],
  ['musica/suel', 'Prefijo que no es carpeta', 'CC0'],
].map(([ruta, texto, licencia]) => ({ ruta, texto, licencia, enlace: 'https://ejemplo.invalid' }))));

let cuenta = 0;
function nuevo(dura = 10) {
  const carpeta = path.join(TALLER, `video ${++cuenta}`);
  pon(path.join(carpeta, 'assets', 'gsap.min.js'));
  return { carpeta, v: crearVideo({ titulo: 'Prueba', dura, carpeta, materiales: MAT }), pagina: () => fs.readFileSync(path.join(carpeta, 'index.html'), 'utf8') };
}
const etiqueta = (pagina, id) => new RegExp(`<[^>]*\\bid="${id}"[^>]*>`).exec(pagina)[0];
const dato = (pagina, id, nombre) => +new RegExp(`data-${nombre}="([^"]+)"`).exec(etiqueta(pagina, id))[1];
const dos = (v) => { v.mundo('a', { de: 0, fondo: 'red' }); v.mundo('b', { de: 5, fondo: 'blue', entra: 'barrido' }); };

describe('videos: mundos', () => {
  test('cada mundo dura hasta que termina la entrada del siguiente y el último hasta el final', () => {
    const { v, pagina } = nuevo(); dos(v); v.escribir();
    assert.equal(dato(pagina(), 'a', 'duration'), 5.36);
    assert.equal(dato(pagina(), 'b', 'start'), 5);
    assert.equal(dato(pagina(), 'b', 'duration'), 5);
  });
  test('la entrada del último no alarga el anterior más allá del final', () => {
    const { v, pagina } = nuevo(5.2); dos(v); v.escribir();
    assert.equal(dato(pagina(), 'a', 'duration'), 5.2);
  });
  test('6 s con el mismo fondo pasan y un poco más no', () => {
    const justo = nuevo(6); justo.v.mundo('a', { de: 0, fondo: 'red' });
    assert.equal(justo.v.escribir().mundos, 1);
    const largo = nuevo(6.1); largo.v.mundo('a', { de: 0, fondo: 'red' });
    assert.throws(() => largo.v.escribir(), /mundo «a»: 6.1 s con el mismo fondo/);
  });
  test('rechaza opciones, orden y tiempos que no existen', () => {
    const { v } = nuevo();
    assert.throws(() => v.escribir(), /no tiene mundos/);
    assert.throws(() => v.mundo('a', { de: 1, fondo: 'red' }), /primer mundo empieza en 0/);
    v.mundo('a', { de: 0, fondo: 'red' });
    assert.throws(() => v.mundo('a', { de: 2, fondo: 'red' }), /está repetido/);
    assert.throws(() => v.mundo('b', { de: 0, fondo: 'red' }), /no empieza después/);
    assert.throws(() => v.mundo('b', { de: 10, fondo: 'red' }), /segundo 10 no está dentro/);
    assert.throws(() => v.mundo('b', { de: NaN, fondo: 'red' }), /segundo NaN no está dentro/);
    assert.throws(() => v.mundo('b', { de: 2, fondo: 'red', entra: 'giro' }), /«giro» no está entre corte/);
    assert.throws(() => v.mundo('b', { de: 2, fondo: 'red', textura: 'Rayos' }), /«Rayos» no está entre rayos/);
    assert.throws(() => v.mundo('b', { de: 2, fondo: 'red', desde: 'arriba' }), /«arriba» no está entre derecha/);
  });
  test('las comillas del fondo no rompen el atributo', () => {
    const { v, carpeta, pagina } = nuevo(5); pon(path.join(carpeta, 'assets', 'foto.jpg'));
    v.mundo('a', { de: 0, fondo: 'url("assets/foto.jpg")' }); v.escribir();
    assert.ok(pagina().includes('style="background:url(&quot;assets/foto.jpg&quot;)"'));
  });
});

describe('videos: subtítulos', () => {
  test('resalta, une solo dentro de la marca y escapa el texto', () => {
    const { v, pagina } = nuevo(); dos(v);
    v.subtitulo('*SIN_LEER? @mi_cuenta A<B', { de: 0, a: 2 }); v.escribir();
    assert.ok(pagina().includes('<b>SIN&nbsp;LEER?</b> <span>@mi_cuenta</span> <span>A&lt;B</span>'));
  });
  test('no deja dos en el mismo sitio a la vez, pero sí seguidos o en otro sitio', () => {
    const { v } = nuevo();
    v.subtitulo('UNO', { de: 0, a: 2 });
    assert.throws(() => v.subtitulo('DOS', { de: 1.9, a: 3 }), /«DOS» se monta/);
    v.subtitulo('DOS', { de: 2, a: 3 });
    v.subtitulo('TRES', { de: 1, a: 3, sitio: 'abajo' });
  });
  test('exige tiempo para leer, un tiempo por palabra y opciones que existan', () => {
    const { v } = nuevo();
    assert.throws(() => v.subtitulo('UNO DOS TRES CUATRO CINCO', { de: 0, a: 0.9 }), /0.9 s no alcanzan para leerlo \(mínimo 1\)/);
    v.subtitulo('UNO DOS TRES CUATRO CINCO', { de: 0, a: 1 });
    assert.throws(() => v.subtitulo('UNO DOS', { de: 2, a: 3, tiempos: [2] }), /2 palabras y 1 tiempos/);
    assert.throws(() => v.subtitulo('UNO DOS', { de: 2, a: 3, tiempos: [2, 12] }), /segundo 12 no está dentro/);
    assert.throws(() => v.subtitulo('UNO', { de: 9, a: 10.1 }), /no puede ir de 9 a 10.1/);
    assert.throws(() => v.subtitulo('UNO', { de: 2, a: 3, sitio: 'Arriba' }), /«Arriba» no está entre arriba/);
    assert.throws(() => v.subtitulo('UNO', { de: 2, a: 3, tono: 'rojo' }), /«rojo» no está entre claro/);
  });
  test('una palabra larga achica el renglón y una de 11 letras no', () => {
    const { v, pagina } = nuevo(); dos(v);
    v.subtitulo('AUTOMÁTICAMENTE', { de: 0, a: 2 }); v.subtitulo('*RESPONDEMOS', { de: 2, a: 4 }); v.escribir();
    assert.ok(pagina().includes('<div class="renglon" style="font-size:57px"><span>AUTOMÁTICAMENTE'));
    assert.ok(pagina().includes('<div class="renglon"><b>RESPONDEMOS'));
  });
});

describe('videos: sonido', () => {
  test('el golpe cae en su segundo y al comienzo se recorta, no se corre', () => {
    const { v, pagina } = nuevo(); dos(v);
    v.sonar('largo', 4); v.sonar('largo', 0.2); v.escribir();
    assert.deepEqual(['start', 'media-start', 'duration'].map((d) => dato(pagina(), 'son0', d)), [0, 0.3, 2.7]);
    assert.deepEqual(['start', 'media-start', 'duration'].map((d) => dato(pagina(), 'son1', d)), [3.5, 0, 3]);
  });
  test('una familia turna sus tomas y el sonido no pasa del final', () => {
    const { v, pagina } = nuevo(); dos(v);
    v.sonar('carta', 1); v.sonar('carta', 2); v.sonar('carta', 3); v.sonar('largo', 9); v.escribir();
    assert.deepEqual([...pagina().matchAll(/src="assets\/sonidos\/([^"]+)"/g)].map((x) => x[1]), ['carta-1.wav', 'carta-2.wav', 'carta-1.wav', 'largo.wav']);
    assert.equal(dato(pagina(), 'son3', 'duration'), 1.5);
  });
  test('dos sonidos a la vez van en pistas distintas', () => {
    const { v, pagina } = nuevo(); dos(v); v.sonar('largo', 3); v.sonar('carta-1', 3); v.escribir();
    assert.notEqual(dato(pagina(), 'son0', 'track-index'), dato(pagina(), 'son1', 'track-index'));
  });
  test('rechaza un sonido que no existe o que caería después del final', () => {
    const { v } = nuevo();
    assert.throws(() => v.sonar('cart', 1), /no existe el sonido «cart»/);
    assert.throws(() => v.sonar('carta', 10), /segundo 10 no está dentro/);
    assert.throws(() => v.sonar('carta', -0.1), /segundo -0.1 no está dentro/);
  });
  test('los niveles de la música se cuentan desde donde empieza', () => {
    const { v, pagina } = nuevo(); dos(v);
    assert.throws(() => v.musica('libre.mp3', { de: 5, a: 5 }), /no puede ir de 5 a 5/);
    assert.throws(() => v.musica('libre.mp3', { de: 2, a: 8, niveles: [[1, 0.2]] }), /el nivel del segundo 1 queda por fuera/);
    v.musica('libre.mp3', { de: 2, a: 8, desde: 3.5, niveles: [[2, 0.2], [6, 0.5]] }); v.escribir();
    assert.ok(pagina().includes('"points":[{"t":0,"v":0.2},{"t":4,"v":0.5}]'));
    assert.ok(pagina().includes('data-start="2" data-duration="6" data-media-start="3.5"'));
  });
});

describe('videos: voz', () => {
  const FRASES = [{ nombre: '01', dura: 1, palabras: [['Siempre', 0], ['sí', 0.6]] }, { nombre: '02', dura: 2, palabras: [['Escríbenos.', 0.3]] }];
  const con = (dura) => { const x = nuevo(dura); for (const n of ['01', '02']) pon(path.join(x.carpeta, 'assets', 'voz', `${n}.wav`)); return x; };
  test('da el inicio, el fin y el segundo de cada palabra', () => {
    const { v } = con(10), { I, X, W } = v.voz(FRASES, [0.5, 0.25]);
    assert.deepEqual([I(1), X(1), I(2), X(2)], [0.5, 1.5, 1.75, 3.75]);
    assert.equal(W(1, 'si'), 1.1); // la palabra exacta, no «siempre»
    assert.equal(W(2, 'escrib'), 2.05);
    assert.equal(W(1, 0), 0.5);
    assert.throws(() => W(1, 'nunca'), /frase 1: no está «nunca»/);
    assert.throws(() => I(3), /no hay frase 3/);
  });
  test('rechaza pausas que no cuadran, una voz más larga y una frase sin duración', () => {
    assert.throws(() => con(10).v.voz(FRASES, [0]), /2 frases y 1 pausas/);
    assert.throws(() => con(3).v.voz(FRASES, [0, 0.1]), /frase 02: no puede ir de 1.1 a 3.1/);
    assert.throws(() => con(10).v.voz([{ nombre: '01', palabras: [] }], [0]), /frase 01: no puede ir de 0 a NaN/);
  });
  test('avisa si falta el archivo de una frase', () => {
    const { v } = nuevo(); dos(v); v.voz(FRASES, [0, 0]);
    assert.throws(() => v.escribir(), /faltan archivos: assets\/voz\/01.wav, assets\/voz\/02.wav/);
  });
});

describe('videos: licencias', () => {
  test('un CC BY sale como obligatorio, también dentro de una carpeta libre', () => {
    const { v, carpeta } = nuevo(); dos(v); v.musica('by.mp3', {}); v.emoji('ajeno'); v.emoji('eyes');
    assert.deepEqual(v.escribir().obligatorios, ['Tema de Ana', 'Emoji de Ana']);
    const creditos = fs.readFileSync(path.join(carpeta, 'CREDITOS.md'), 'utf8');
    assert.ok(creditos.includes('- **Obligatorio al publicar:** Tema de Ana (CC BY 4.0) https://ejemplo.invalid'));
    assert.ok(creditos.includes('\n- Emojis (MIT)'));
  });
  test('no usa lo que no tiene licencia, no es comercial u obliga a compartir igual', () => {
    const { v } = nuevo();
    assert.throws(() => v.musica('suelto.mp3', {}), /«musica\/suelto.mp3» no tiene licencia/);
    assert.throws(() => v.musica('nc.mp3', {}), /«CC BY-NC 4.0» no sirve/);
    assert.throws(() => v.musica('sa.mp3', {}), /«CC BY-SA 4.0» no sirve/);
    assert.throws(() => v.emoji('no-esta'), /no existe el material «emoji\/no-esta.png»/);
  });
});

describe('videos: volver a armar', () => {
  test('si falla a la mitad no queda el video anterior', () => {
    const { v, carpeta } = nuevo(); dos(v); v.escribir();
    const otro = crearVideo({ titulo: 'Prueba', dura: 10, carpeta, materiales: MAT });
    assert.throws(() => otro.escribir(), /no tiene mundos/);
    assert.deepEqual(fs.readdirSync(carpeta), ['assets']);
  });
  test('rechaza un video sin duración', () => {
    assert.throws(() => nuevo(NaN), /falta la duración/);
    assert.throws(() => nuevo(0), /falta la duración/);
  });
  test('nuevo.mjs crea el video, y el ejemplo se arma con los materiales que nombra', () => {
    const destino = path.join(TALLER, 'mi vídeo');
    assert.throws(() => crear(destino, MAT), /el video va dentro del taller/);
    pon(path.join(TALLER, 'node_modules', 'gsap', 'dist', 'gsap.min.js'), 'gsap');
    crear(destino, MAT);
    assert.equal(fs.readFileSync(path.join(destino, 'assets', 'gsap.min.js'), 'utf8'), 'gsap');
    assert.equal(JSON.parse(fs.readFileSync(path.join(destino, 'materiales.json'), 'utf8')), '../materiales');
    assert.throws(() => crear(destino, MAT), /ya existe y tiene archivos/);

    const ejemplo = fs.readFileSync(path.join(destino, 'video.mjs'), 'utf8');
    for (const n of ['exploding_head', 'weary_face', 'scissors', 'hot_beverage', 'alarm_clock', 'soap', 'rocket', 'calendar', 'money_bag', 'sleeping_face', 'smiling_face_with_sunglasses', 'bell']) {
      assert.ok(ejemplo.includes(`'${n}'`), n); pon(path.join(MAT, 'emoji', `${n}.png`));
    }
    pon(path.join(MAT, 'musica', 'holizna', 'come.mp3'));
    const suenan = ['gota-1', 'fallo-1', 'pop', 'barrido-1', 'cuerda-1', 'aviso', 'rasguno-2', 'logro-1', 'logro-2', 'golpe-1', 'golpe-2', 'sube-2', 'monedas-1', 'baja-1', 'brillo', 'campana'];
    const antes = ['sonidos.json', 'creditos.json'].map((f) => [f, fs.readFileSync(path.join(MAT, f), 'utf8')]);
    for (const n of suenan) pon(path.join(MAT, 'sonidos', `${n}.wav`));
    pon(path.join(MAT, 'sonidos.json'), JSON.stringify({ ...SONIDOS, ...Object.fromEntries(suenan.map((n) => [n, { golpe: 0, dura: 0.3 }])) }));
    pon(path.join(MAT, 'creditos.json'), JSON.stringify([...JSON.parse(antes[1][1]), { ruta: 'musica/holizna/', texto: 'H', licencia: 'CC0', enlace: '' }]));
    const res = spawnSync(process.execPath, [path.join(destino, 'video.mjs')], { encoding: 'utf8', windowsHide: true });
    for (const [f, texto] of antes) pon(path.join(MAT, f), texto);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(path.join(destino, 'index.html')));
  });
  test('nuevo.mjs avisa si a los materiales les falta su lista', () => {
    assert.throws(() => crear(path.join(TALLER, 'otro'), TALLER), /no está sonidos.json/);
    assert.throws(() => crear(path.join(TALLER, 'otro')), /uso: node nuevo.mjs/);
  });
});

describe('videos: revisar', () => {
  const q = (n) => Array(n).fill(0), FICHA = 'Duration: 00:00:06.00, start\n Stream #0:0: Video: h264 (High), yuv420p, 1080x1920 [SAR 1:1]\n Stream #0:1: Audio: aac';
  const CUADROS = Array(89).fill('lavfi.signalstats.YAVG=4.5').join('\n');
  const SONIDO = '[silencedetect @ 0] silence_start: 3.2\nI: -70.0 LUFS\nSummary:\n I:         -14.6 LUFS\n Peak:       -1.2 dBFS';
  test('mide la racha quieta más larga y aparte la del final', () => {
    assert.deepEqual(rachas([1, ...q(15), 1, ...q(30), 1, ...q(45)]), { quieto: 2, donde: 17 / 15, final: 3 });
    assert.deepEqual(rachas([1, 0.29, 0.3, 1]), { quieto: 1 / 15, donde: 1 / 15, final: 0 });
    assert.deepEqual(rachas(q(30)), { quieto: 0, donde: 0, final: 2 });
  });
  test('lee la salida de ffmpeg', () => {
    const m = leer({ ficha: FICHA, cuadros: CUADROS, negros: 'black_start:1.5 black_end:2', sonido: SONIDO });
    assert.deepEqual(m, { ancho: 1080, alto: 1920, dura: 6, quieto: 0, donde: 0, final: 0, negros: [1.5], mudos: [3.2], lufs: -14.6, pico: -1.2 });
    assert.equal(leer({ ficha: FICHA, cuadros: CUADROS, negros: '', sonido: null }).lufs, null);
  });
  test('lo que no entiende es un error, no un cumple', () => {
    const lee = (x) => () => leer({ ficha: FICHA, cuadros: CUADROS, negros: '', sonido: SONIDO, ...x });
    assert.throws(lee({ ficha: 'nada' }), /no se pudo medir el tamaño/);
    assert.throws(lee({ ficha: 'Video: h264, 1080x1920' }), /no se pudo medir la duración/);
    assert.throws(lee({ cuadros: 'YAVG=1' }), /no se pudo medir el movimiento: 1 cuadros en 6 s/);
    assert.throws(lee({ sonido: 'Summary:' }), /no se pudo medir el volumen/);
    assert.throws(lee({ sonido: 'Summary:\n I: -14 LUFS' }), /no se pudo medir el pico/);
  });
  test('los límites exactos pasan y lo que se pasa no', () => {
    const justo = { ancho: 1080, alto: 1920, dura: 5, quieto: 1.5, donde: 1, final: 2.5, negros: [], mudos: [], lufs: -16, pico: -1 };
    assert.deepEqual(fallas(justo), []);
    assert.deepEqual(fallas({ ...justo, lufs: -13 }), []);
    for (const [cambio, texto] of [
      [{ ancho: 720 }, /^mide 720×1920/], [{ alto: 1080 }, /^mide 1080×1080/], [{ dura: 4.9 }, /^dura 4.9 s/], [{ quieto: 1.6 }, /^se queda quieto 1.6 s desde el segundo 1.0/],
      [{ final: 2.6 }, /^el final se queda quieto 2.6 s/], [{ negros: [0, 3] }, /negros en el segundo 0.0, 3.0$/], [{ lufs: null }, /^no tiene sonido$/],
      [{ lufs: -16.1 }, /^suena a -16.1/], [{ lufs: -12.9 }, /^suena a -12.9/], [{ lufs: -Infinity }, /^suena a -Infinity/], [{ pico: -0.9 }, /^el pico llega a -0.9/], [{ mudos: [4] }, /^queda mudo más de 1.5 s desde el segundo 4.0$/],
    ]) {
      const f = fallas({ ...justo, ...cambio });
      assert.equal(f.length, 1, JSON.stringify(cambio)); assert.match(f[0], texto);
    }
  });
  test('sale con 2 si no pudo medir', () => {
    const res = spawnSync(process.execPath, [path.join(AQUI, 'scripts', 'revisar.mjs'), path.join(TALLER, 'no-esta.mp4')], { encoding: 'utf8', windowsHide: true });
    assert.equal(res.status, 2); assert.match(res.stderr, /^revisar: no existe /);
  });
});

test('videos: en la skill no quedan rutas del PC, correos ni teléfonos', () => {
  const archivos = fs.readdirSync(AQUI, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => path.join(d.parentPath, d.name));
  assert.ok(archivos.length >= 11);
  for (const f of archivos) {
    const texto = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(texto, /[A-Z]:[\\/]Users|\/c\/Users|[\w.]+@[\w-]+\.(com|co|edu)|\b3\d{2}[ .-]?\d{3}[ .-]?\d{4}\b/i, f);
  }
});
