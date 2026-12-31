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
for (const n of ['carro', 'ajeno']) pon(path.join(MAT, 'modelos', `${n}.glb`));
// Un esbuild de mentira: copia la escena, o falla si la escena lo pide.
pon(path.join(TALLER, 'node_modules', 'esbuild', 'index.js'), `const fs = require('node:fs');
exports.buildSync = (o) => { const t = fs.readFileSync(o.entryPoints[0], 'utf8'); if (t.includes('ROTA')) throw new Error('Build failed: escena rota'); if (!o.bundle || o.format !== 'iife') throw new Error('mal empaquetado'); fs.writeFileSync(o.outfile, 'EMPAQUETADA ' + t); };`);
pon(path.join(MAT, 'sonidos.json'), JSON.stringify(SONIDOS));
pon(path.join(MAT, 'creditos.json'), JSON.stringify([
  ['sonidos/', 'Sonidos', 'CC0'], ['modelos/', 'Modelos', 'MIT'], ['modelos/ajeno.glb', 'Modelo de Ana', 'CC BY 4.0'],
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
const CLARO = { fondo: 'white' }, VE = { fondo: 'transparent' };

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
  test('más de 6 s sin nada nuevo no pasan, y un mundo, un subtítulo o un hito cuentan como nuevo', () => {
    const con = (dura, llena = () => {}) => { const { v } = nuevo(dura); v.mundo('a', { de: 0, fondo: 'red' }); llena(v); return () => v.escribir(); };
    assert.equal(con(6)().mundos, 1);
    assert.throws(con(6.1), /del segundo 0 al 6.1 no entra nada nuevo \(máximo 6 s\)/);
    assert.throws(con(12, (v) => v.hito(5.5, 'el precio')), /del segundo 5.5 al 12 /);
    assert.deepEqual(con(12, (v) => { v.hito(6, 'el precio'); })().hitos, [[6, 'el precio']]);
    con(12, (v) => { v.hito(3.3, 'uno'); v.hito(9.3, 'dos'); })(); // 9.3 - 3.3 da 6.000000000000001
    con(12, (v) => v.subtitulo('UNO', { de: 6, a: 8 }))();
    con(12, (v) => v.mundo('b', { de: 6, fondo: 'blue' }))();
  });
  test('un hito dice qué entra y cae dentro del video', () => {
    const { v } = nuevo();
    assert.throws(() => v.hito(2), /hito del segundo 2: falta decir qué entra/);
    assert.throws(() => v.hito(2, ' '), /falta decir qué entra/);
    assert.throws(() => v.hito(10, 'tarde'), /segundo 10 no está dentro/);
  });
  test('rechaza opciones, orden y tiempos que no existen', () => {
    const { v } = nuevo();
    assert.throws(() => v.escribir(), /no tiene mundos/);
    assert.throws(() => v.mundo('a', { de: 1, fondo: 'red' }), /primer mundo empieza en 0/);
    assert.throws(() => v.mundo('a', { de: 0, fondo: 'red', entra: 'sube' }), /el primero no tiene de dónde entrar/);
    v.mundo('a', { de: 0, fondo: 'red' });
    assert.throws(() => v.mundo('a', { de: 2, fondo: 'red' }), /está repetido/);
    assert.throws(() => v.mundo('b', { de: 0, fondo: 'red' }), /no empieza después/);
    assert.throws(() => v.mundo('b', { de: 10, fondo: 'red' }), /segundo 10 no está dentro/);
    assert.throws(() => v.mundo('b', { de: NaN, fondo: 'red' }), /segundo NaN no está dentro/);
    assert.throws(() => v.mundo('b', { de: 2, fondo: 'red', entra: 'giro' }), /«giro» no está entre corte/);
    assert.throws(() => v.mundo('b', { de: 2 }), /falta el fondo/);
    assert.throws(() => v.mundo('b', { de: 2, fondo: ' ' }), /falta el fondo/);
    assert.throws(() => v.mundo('b', { de: 2, fondo: 'red', desde: 'arriba' }), /«arriba» no está entre derecha/);
  });
  test('las comillas del fondo no rompen el atributo', () => {
    const { v, carpeta, pagina } = nuevo(5); pon(path.join(carpeta, 'assets', 'foto.jpg'));
    v.mundo('a', { de: 0, fondo: 'url("assets/foto.jpg")' }); v.escribir();
    assert.ok(pagina().includes('style="background:url(&quot;assets/foto.jpg&quot;)"'));
    const otro = nuevo(5); otro.v.mundo('a', { de: 0, fondo: 'url("assets/no esta.jpg")' });
    assert.throws(() => otro.v.escribir(), /faltan archivos: assets\/no esta.jpg/);
  });
  test('lo de encima va después de los mundos y antes de los subtítulos', () => {
    const { v, pagina } = nuevo(); dos(v); v.subtitulo('UNO', { de: 0, a: 2 }); v.encima('<i>uno</i>'); v.encima('<i>dos</i>'); v.escribir();
    const p = pagina(), en = ['id="b"', '<div id="encima"><i>uno</i>\n<i>dos</i></div>', 'id="sub0"'].map((x) => p.indexOf(x));
    assert.ok(en[0] > 0 && en[0] < en[1] && en[1] < en[2], en.join());
  });
  test('un aparato trae su grosor, su pantalla y sus medidas', () => {
    const { v } = nuevo(), a = v.aparato('celu', '<b>hola</b>'), t = v.aparato('tab', '', { x: 1, y: 2, ancho: 700, alto: 900, radio: 50, capas: 3 });
    assert.equal(a.match(/class="canto"/g).length, 13);
    assert.ok(a.includes('id="celu"') && a.includes('border-radius:67px"><b>hola</b><div class="reflejo">'));
    assert.ok(t.includes('left:1px;top:2px;width:700px;height:900px;border-radius:50px'));
    assert.deepEqual([...t.matchAll(/translateZ\((-?\d+)px\)/g)].map((x) => +x[1]), [-4, -2, 0]);
  });
});

describe('videos: escena 3D', () => {
  const con = (escena = 'escena', dura) => { const x = nuevo(dura); if (escena) pon(path.join(x.carpeta, 'escena3d.mjs'), escena); return x; };
  // Corre el guion que dibuja la escena con un navegador de mentira.
  async function corre(pagina, escena3d) {
    const oye = {}, puestos = [], errores = [];
    const window = { escena3d, addEventListener: (n, f) => { oye[n] = f; } };
    const document = { querySelector: () => ({ append: (d) => puestos.push(d) }), createElement: () => ({ style: {} }) };
    new Function('window', 'document', 'console', /^\{let pinta[^]*?\}\);\}$/m.exec(pagina)[0])(window, document, { error: (e) => errores.push(e) });
    const pide = (time) => oye['hf-seek']({ detail: { time } });
    pide(0.5); await window.__hf.buildReady;
    return { pide, puestos, errores };
  }
  test('va empaquetada debajo de los mundos y dibuja solo donde se ve', async () => {
    const { v, carpeta, pagina } = con(); v.escena3d({ letrero: '</script>' });
    v.mundo('a', { de: 0, ...VE }); v.mundo('b', { de: 3, ...CLARO, entra: 'barrido' }); v.mundo('c', { de: 6, ...VE, entra: 'cierra' }); v.escribir();
    const p = pagina(), vistos = []; let datos;
    assert.equal(fs.readFileSync(path.join(carpeta, 'assets', 'escena3d.js'), 'utf8'), 'EMPAQUETADA escena');
    assert.ok(p.includes('<script src="assets/escena3d.js"></script>'));
    assert.ok(p.indexOf('<canvas id="escena"') > 0 && p.indexOf('<canvas id="escena"') < p.indexOf('id="a"'));
    assert.ok(!p.includes('"letrero":"</script>"'));
    const { pide, puestos } = await corre(p, async (_, d) => { datos = d; return (t) => vistos.push(t); });
    assert.deepEqual(datos, { letrero: '</script>' });
    // El 3.36 es el final del barrido que tapa el primer mundo.
    for (const t of [0, 3.36, 3.5, 5.8, 6, 9.9]) pide(t);
    assert.deepEqual(vistos, [0.5, 0, 3.36, 6, 9.9]); assert.deepEqual(puestos, []);
  });
  test('si falla al construir o al dibujar, tapa todo de negro una sola vez', async () => {
    const { v, pagina } = con('escena', 5); v.escena3d(); v.mundo('a', { de: 0, ...VE }); v.escribir();
    const alConstruir = await corre(pagina(), async () => { throw new Error('sin WebGL'); }); alConstruir.pide(1);
    const alDibujar = await corre(pagina(), async () => (t) => { if (t > 1) throw new Error('sin modelo'); });
    assert.equal(alDibujar.puestos.length, 0); alDibujar.pide(2); alDibujar.pide(3);
    for (const [x, texto] of [[alConstruir, 'sin WebGL'], [alDibujar, 'sin modelo']]) {
      assert.equal(x.puestos.length, 1); assert.equal(x.errores.length, 1);
      assert.equal(x.puestos[0].textContent, `Falló la escena 3D: ${texto}`); assert.match(x.puestos[0].style.cssText, /inset:0;z-index:999;background:#000/);
    }
  });
  test('exige que la escena exista, se vea y no cargue nada de internet', () => {
    const arma = (escena, pone, mundo) => { const { v } = con(escena, 5); if (pone) v.escena3d(); v.mundo('a', { de: 0, ...mundo }); return () => v.escribir(); };
    assert.throws(arma('escena', false, VE), /hay un mundo transparente y falta escena3d/);
    assert.throws(arma('escena', true, CLARO), /escena3d\(\) no se ve/);
    assert.throws(arma(null, true, VE), /falta escena3d.mjs/);
    for (const u of ["'https://x.invalid/a.glb'", '"http://x.invalid"', '`//x.invalid`']) assert.throws(arma(`carga(${u})`, true, VE), /carga algo de internet/, u);
    for (const r of ['Math.random()', 'requestAnimationFrame(f)', 'new Date()', 'new THREE.Clock()', 'new Timer()']) assert.throws(arma(`const a = ${r}`, true, VE), /usa .*: cada cuadro sale solo/, r);
    arma('// ver https://x.invalid\ncarga("assets/a.glb")', true, VE)();
    const { v } = con(); v.escena3d(); assert.throws(() => v.escena3d(), /ya está puesta/);
  });
  test('si no se puede empaquetar, lo dice y no queda ni la página ni el paquete anterior', () => {
    const { v, carpeta } = con('ROTA', 5); pon(path.join(carpeta, 'assets', 'escena3d.js'), 'vieja'); v.escena3d(); v.mundo('a', { de: 0, ...VE });
    assert.throws(() => v.escribir(), /escena rota/);
    assert.ok(!fs.existsSync(path.join(carpeta, 'index.html')) && !fs.existsSync(path.join(carpeta, 'assets', 'escena3d.js')));
  });
  test('cierra va de un mundo con fondo a uno transparente, e iris no entra a uno transparente', () => {
    const { v } = con(); v.mundo('a', { de: 0, ...CLARO });
    assert.throws(() => v.mundo('b', { de: 2, ...CLARO, entra: 'cierra' }), /«cierra» va de un mundo con fondo/);
    assert.throws(() => v.mundo('b', { de: 2, ...VE, entra: 'iris' }), /se entra con cierra, no con iris/);
    v.mundo('b', { de: 2, ...VE, entra: 'cierra' });
    assert.throws(() => v.mundo('c', { de: 4, ...VE, entra: 'cierra' }), /«cierra» va de un mundo con fondo/);
    v.mundo('c', { de: 4, ...CLARO, entra: 'iris' });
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
  test('una palabra larga achica el renglón y una de 17 letras no', () => {
    const { v, pagina } = nuevo(); dos(v);
    v.subtitulo('desproporcionadamente', { de: 0, a: 2 }); v.subtitulo('*responsabilidades', { de: 2, a: 4 }); v.subtitulo('*desafortunadamente', { de: 4, a: 6 });
    v.subtitulo('organizaciones', { de: 0, a: 2, sitio: 'abajo' }); v.subtitulo('automáticamente', { de: 2, a: 4, sitio: 'abajo' }); v.escribir();
    assert.ok(pagina().includes('<div class="renglon"><span>organizaciones'));
    assert.ok(pagina().includes('style="font-size:57px"><span>automáticamente'));
    assert.ok(pagina().includes('<div class="renglon" style="font-size:50px"><span>desproporcionadamente'));
    assert.ok(pagina().includes('style="font-size:58px"><b>desafortunadamente'));
    assert.ok(pagina().includes('<div class="renglon"><b>responsabilidades'));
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
    assert.throws(() => con(10).v.voz(FRASES, [0, -0.1]), /la pausa 2 es -0.1/);
    assert.throws(() => con(10).v.voz(FRASES, [undefined, 0]), /la pausa 1 es undefined/);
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
    const { v, carpeta } = nuevo(); dos(v); v.musica('by.mp3'); v.material('modelos/ajeno.glb');
    assert.equal(v.material('modelos/carro.glb'), 'assets/modelos/carro.glb'); assert.ok(fs.existsSync(path.join(carpeta, 'assets', 'modelos', 'carro.glb')));
    assert.deepEqual(v.escribir().obligatorios, ['Tema de Ana', 'Modelo de Ana']);
    const creditos = fs.readFileSync(path.join(carpeta, 'CREDITOS.md'), 'utf8');
    assert.ok(creditos.includes('- **Obligatorio al publicar:** Tema de Ana (CC BY 4.0) https://ejemplo.invalid'));
    assert.ok(creditos.includes('\n- Modelos (MIT)'));
  });
  test('no usa lo que no tiene licencia, no es comercial u obliga a compartir igual', () => {
    const { v } = nuevo();
    assert.throws(() => v.musica('suelto.mp3', {}), /«musica\/suelto.mp3» no tiene licencia/);
    assert.throws(() => v.musica('nc.mp3', {}), /«CC BY-NC 4.0» no sirve/);
    assert.throws(() => v.musica('sa.mp3', {}), /«CC BY-SA 4.0» no sirve/);
    for (const x of ['modelos/../musica/nc.mp3', 'modelos\\..\\musica\\nc.mp3', '../fuera.mp3']) assert.throws(() => v.material(x), /la ruta va sin «\.\.»/, x);
    assert.throws(() => v.material('modelos/no-esta.glb'), /no existe el material «modelos\/no-esta.glb»/);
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
    const modulo = (n) => path.join(TALLER, 'node_modules', n), quita = (n) => fs.renameSync(modulo(n), modulo(`sin-${n}`)), vuelve = (n) => fs.renameSync(modulo(`sin-${n}`), modulo(n));
    assert.throws(() => crear(destino, MAT), /falta gsap, three: el video va dentro del taller/);
    pon(path.join(modulo('gsap'), 'dist', 'gsap.min.js'), 'gsap'); pon(path.join(modulo('three'), 'package.json'), '{}');
    quita('esbuild'); assert.throws(() => crear(destino, MAT), /falta esbuild:/); vuelve('esbuild');
    crear(destino, MAT);
    assert.equal(fs.readFileSync(path.join(destino, 'assets', 'gsap.min.js'), 'utf8'), 'gsap');
    assert.equal(JSON.parse(fs.readFileSync(path.join(destino, 'materiales.json'), 'utf8')), '../materiales');
    assert.throws(() => crear(destino, MAT), /ya existe y tiene archivos/);

    pon(path.join(MAT, 'musica', 'holizna', 'come.mp3'));
    const suenan = ['interruptor-1', 'golpe-1', 'golpe-2', 'barrido-1', 'clic-1', 'ping', 'gota-1', 'brillo'];
    const antes = ['sonidos.json', 'creditos.json'].map((f) => [f, fs.readFileSync(path.join(MAT, f), 'utf8')]);
    for (const n of suenan) pon(path.join(MAT, 'sonidos', `${n}.wav`));
    pon(path.join(MAT, 'sonidos.json'), JSON.stringify({ ...SONIDOS, ...Object.fromEntries(suenan.map((n) => [n, { golpe: 0, dura: 0.3 }])) }));
    pon(path.join(MAT, 'creditos.json'), JSON.stringify([...JSON.parse(antes[1][1]), { ruta: 'musica/holizna/', texto: 'H', licencia: 'CC0', enlace: '' }]));
    const res = spawnSync(process.execPath, [path.join(destino, 'video.mjs')], { encoding: 'utf8', windowsHide: true });
    for (const [f, texto] of antes) pon(path.join(MAT, f), texto);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(path.join(destino, 'index.html')));
    // Toda función que llama el ejemplo existe en efectos.js.
    const efectos = fs.readFileSync(path.join(destino, 'efectos.js'), 'utf8'), codigo = /v\.anima\(`([^]*?)`\)/g;
    const llama = [...fs.readFileSync(path.join(destino, 'video.mjs'), 'utf8').matchAll(codigo)].flatMap((x) => [...x[1].replaceAll(/\$\{[^}]*\}/g, '0').matchAll(/(?:^|;|\n)(\w+)\(/g)].map((y) => y[1]));
    assert.ok(llama.length > 10);
    for (const n of new Set(llama)) assert.ok(efectos.includes(`const ${n}=`), n);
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
  test('mide aparte las rachas que empiezan en los últimos 6 s, y una no esconde la otra', () => {
    assert.deepEqual(rachas([1, ...q(15), 1, ...q(30), 1, ...Array(60).fill(1), ...q(45)]), { quieto: 2, donde: 17 / 15, final: 3 });
    assert.deepEqual(rachas([...q(24), ...Array(60).fill(1), ...q(36), 1, ...q(3)]), { quieto: 1.6, donde: 0, final: 2.4 });
    assert.deepEqual(rachas([1, 0.29, 0.3, ...Array(90).fill(1)]), { quieto: 1 / 15, donde: 1 / 15, final: 0 });
    // El cierre son 90 cuadros: la que empieza uno antes no es del cierre.
    assert.deepEqual(rachas([1, ...q(30), ...Array(60).fill(1)]), { quieto: 0, donde: 0, final: 2 });
    assert.deepEqual(rachas([1, ...q(30), ...Array(61).fill(1)]), { quieto: 2, donde: 1 / 15, final: 0 });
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
    assert.throws(lee({ ficha: FICHA.replace('06.00', '00.40'), cuadros: '' }), /no se pudo medir el movimiento: 0 cuadros en 0.4 s/);
    assert.throws(lee({ sonido: 'Summary:' }), /no se pudo medir el volumen/);
    assert.throws(lee({ sonido: 'Summary:\n I: -14 LUFS' }), /no se pudo medir el pico/);
  });
  test('los límites exactos pasan y lo que se pasa no', () => {
    const justo = { ancho: 1080, alto: 1920, dura: 5, quieto: 1.5, donde: 1, final: 2.5, negros: [], mudos: [], lufs: -16, pico: -1 };
    assert.deepEqual(fallas(justo), []);
    assert.deepEqual(fallas({ ...justo, lufs: -13 }), []);
    for (const [cambio, texto] of [
      [{ ancho: 720 }, /^mide 720×1920/], [{ alto: 1080 }, /^mide 1080×1080/], [{ dura: 4.9 }, /^dura 4.9 s/], [{ quieto: 1.6 }, /^se queda quieto 1.6 s desde el segundo 1.0/],
      [{ final: 2.6 }, /^el cierre se queda quieto 2.6 s/], [{ negros: [0, 3] }, /negros en el segundo 0.0, 3.0$/], [{ lufs: null }, /^no tiene sonido$/],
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
