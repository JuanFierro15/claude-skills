// Pruebas de lib/salidas.mjs: la forma de las rutas que se pueden mover y las
// comprobaciones del traslado que no se pueden armar con archivos reales en
// todos los sistemas (en Windows `\` no puede ir en un nombre).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { elegirLogsMovibles, entradasEstadoCrudas, esRutaDeLogValida, moverLogsRaiz } from './lib/salidas.mjs';

function carpetaTemporal(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'salidas-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  return raiz;
}

function escribir(base, ruta, contenido = 'x\n') {
  const abs = path.join(base, ...ruta.split('/'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, contenido, 'utf8');
  return abs;
}

const estado = (texto) => ({ status: 0, stdout: Buffer.from(texto) });

function crearJunction(t, objetivo, enlace) {
  try {
    fs.symlinkSync(objetivo, enlace, 'junction');
    return true;
  } catch (err) {
    t.skip(`este sistema no deja crear junctions ni enlaces de carpeta (${err.code})`);
    return false;
  }
}

describe('esRutaDeLogValida', () => {
  for (const ruta of ['salidas/a.log', 'salidas/Sub_1/b-2.LOG', 'salidas/_x', 'salidas/9', 'salidas/a/b/c.txt', 'salidas/x-', 'salidas/a.b/c_']) {
    test(`acepta ${ruta}`, () => {
      assert.equal(esRutaDeLogValida(ruta), true);
    });
  }
  for (const ruta of [
    'salidas/',
    'salidas',
    'Salidas/a.log',
    'xsalidas/a.log',
    'src/salidas/a.log',
    'salidas//a.log',
    'salidas/sub/',
    'salidas/./a.log',
    'salidas/../src/base.js',
    'salidas/..\\src\\base.js',
    'salidas/a\\b.log',
    'salidas/a b.log',
    'salidas/.oculto',
    'salidas/sub/.oculto',
    'salidas/-a.log',
    'salidas/año.log',
    'salidas/a.log\n',
    'salidas/a:b.log',
    'salidas/a.',
    'salidas/sub./a.log',
    'salidas/a..',
    null,
  ]) {
    test(`rechaza ${JSON.stringify(ruta)}`, () => {
      assert.equal(esRutaDeLogValida(ruta), false);
    });
  }
});

describe('entradasEstadoCrudas', () => {
  test('deja las rutas como las escribe git, con `\\`, y separa las dos rutas de un renombre', () => {
    const salida = Buffer.from('?? salidas/a\\b.log\0R  salidas/nuevo.log\0salidas/viejo.log\0 M salidas/c.log\0');
    assert.deepEqual(entradasEstadoCrudas(salida), [
      { xy: '??', ruta: 'salidas/a\\b.log' },
      { xy: 'R ', ruta: 'salidas/nuevo.log' },
      { xy: 'R ', ruta: 'salidas/viejo.log' },
      { xy: ' M', ruta: 'salidas/c.log' },
    ]);
  });

  test('una copia tambien lleva su ruta de origen y la entrada siguiente queda aparte', () => {
    assert.deepEqual(entradasEstadoCrudas('C  salidas/b.log\0salidas/a.log\0?? salidas/d.log\0'), [
      { xy: 'C ', ruta: 'salidas/b.log' },
      { xy: 'C ', ruta: 'salidas/a.log' },
      { xy: '??', ruta: 'salidas/d.log' },
    ]);
  });
});

describe('elegirLogsMovibles', () => {
  test('mueve un log nuevo sin seguimiento con nombre valido', (t) => {
    const repo = carpetaTemporal(t);
    escribir(repo, 'salidas/a.log');
    escribir(repo, 'salidas/sub/b.log');
    const r = elegirLogsMovibles({
      repo,
      fuera: ['salidas/a.log', 'salidas/sub/b.log'],
      snapAntes: new Map(),
      estadoSalidas: estado('?? salidas/a.log\0?? salidas/sub/b.log\0'),
    });
    assert.deepEqual(r, { mover: true });
  });

  test('no mueve nada si fuera esta vacia', (t) => {
    const repo = carpetaTemporal(t);
    const r = elegirLogsMovibles({ repo, fuera: [], snapAntes: new Map(), estadoSalidas: estado('') });
    assert.deepEqual(r, { mover: false, razon: null });
  });

  test('con un archivo fuera de salidas/ no mueve ni los de salidas/', (t) => {
    const repo = carpetaTemporal(t);
    escribir(repo, 'salidas/a.log');
    const r = elegirLogsMovibles({
      repo,
      fuera: ['salidas/a.log', 'src/x.js'],
      snapAntes: new Map(),
      estadoSalidas: estado('?? salidas/a.log\0'),
    });
    assert.deepEqual(r, { mover: false, razon: null });
  });

  test('con un archivo fuera de salidas/ el motivo es el de siempre aunque git status falle', (t) => {
    const repo = carpetaTemporal(t);
    escribir(repo, 'salidas/a.log');
    const r = elegirLogsMovibles({
      repo,
      fuera: ['salidas/a.log', 'src/x.js'],
      snapAntes: new Map(),
      estadoSalidas: { status: 128, stdout: Buffer.from('?? salidas/a.log\0') },
    });
    assert.deepEqual(r, { mover: false, razon: null });
  });

  test('si git status falla no mueve nada aunque su salida liste el log, y lo dice', (t) => {
    const repo = carpetaTemporal(t);
    escribir(repo, 'salidas/a.log');
    const r = elegirLogsMovibles({
      repo,
      fuera: ['salidas/a.log'],
      snapAntes: new Map(),
      estadoSalidas: { status: 128, stdout: Buffer.from('?? salidas/a.log\0') },
    });
    assert.deepEqual(r, { mover: false, razon: 'no se pudo consultar git status (codigo 128), asi que no se movio nada' });
  });

  test('si git no arranco (error sin codigo) no mueve nada y lo dice', (t) => {
    const repo = carpetaTemporal(t);
    escribir(repo, 'salidas/a.log');
    const r = elegirLogsMovibles({
      repo,
      fuera: ['salidas/a.log'],
      snapAntes: new Map(),
      estadoSalidas: { error: new Error('spawn git ENOENT'), status: null, stdout: Buffer.from('?? salidas/a.log\0') },
    });
    assert.deepEqual(r, { mover: false, razon: 'no se pudo consultar git status (codigo sin codigo), asi que no se movio nada' });
  });

  test('`..\\src\\base.js` de Linux, que se normaliza a salidas/../src/base.js, no se mueve y se nombra', (t) => {
    const repo = carpetaTemporal(t);
    escribir(repo, 'src/base.js', 'real\n');
    const r = elegirLogsMovibles({
      repo,
      fuera: ['salidas/../src/base.js'],
      snapAntes: new Map(),
      estadoSalidas: estado('?? salidas/..\\src\\base.js\0'),
    });
    assert.equal(r.mover, false);
    assert.equal(
      r.razon,
      'solo se mueven nombres con letras sin tilde, numeros, punto, guion y guion bajo, y no cumplen: "salidas/..\\\\src\\\\base.js"',
    );
    assert.equal(fs.readFileSync(path.join(repo, 'src', 'base.js'), 'utf8'), 'real\n');
  });

  test('un nombre con `\\` que choca con un archivo con seguimiento cambiado no esconde el cambio', (t) => {
    const repo = carpetaTemporal(t);
    escribir(repo, 'salidas/a/b.log');
    const r = elegirLogsMovibles({
      repo,
      fuera: ['salidas/a/b.log'],
      snapAntes: new Map(),
      estadoSalidas: estado(' M salidas/a/b.log\0?? salidas/a\\b.log\0'),
    });
    assert.deepEqual(r, { mover: false, razon: null });
  });

  test('un nombre con `\\` nuevo junto a un log valido tambien detiene el traslado', (t) => {
    const repo = carpetaTemporal(t);
    escribir(repo, 'salidas/a/b.log');
    const r = elegirLogsMovibles({
      repo,
      fuera: ['salidas/a/b.log'],
      snapAntes: new Map(),
      estadoSalidas: estado('?? salidas/a/b.log\0?? salidas/a\\b.log\0'),
    });
    assert.equal(r.mover, false);
    assert.match(r.razon, /no cumplen: "salidas\/a\\\\b\.log"$/);
  });

  for (const xy of [' M', ' D', 'A ', 'D ', 'M ', 'AM', 'UU', '!!']) {
    test(`una entrada ${JSON.stringify(xy)} en salidas/ detiene el traslado`, (t) => {
      const repo = carpetaTemporal(t);
      escribir(repo, 'salidas/a.log');
      const r = elegirLogsMovibles({
        repo,
        fuera: ['salidas/a.log'],
        snapAntes: new Map(),
        estadoSalidas: estado(`?? salidas/a.log\0${xy} salidas/otro.log\0`),
      });
      assert.deepEqual(r, { mover: false, razon: null });
    });
  }

  test('un renombre dentro de salidas/ detiene el traslado', (t) => {
    const repo = carpetaTemporal(t);
    escribir(repo, 'salidas/a.log');
    const r = elegirLogsMovibles({
      repo,
      fuera: ['salidas/a.log'],
      snapAntes: new Map(),
      estadoSalidas: estado('R  salidas/a.log\0salidas/viejo.log\0'),
    });
    assert.deepEqual(r, { mover: false, razon: null });
  });

  test('un archivo de fuera que git no lista tal cual no se mueve', (t) => {
    const repo = carpetaTemporal(t);
    escribir(repo, 'salidas/b.log');
    const r = elegirLogsMovibles({
      repo,
      fuera: ['salidas/b.log'],
      snapAntes: new Map(),
      estadoSalidas: estado('?? salidas/a.log\0'),
    });
    assert.deepEqual(r, { mover: false, razon: null });
  });

  test('un archivo que ya estaba antes del turno no se mueve', (t) => {
    const repo = carpetaTemporal(t);
    escribir(repo, 'salidas/a.log');
    const r = elegirLogsMovibles({
      repo,
      fuera: ['salidas/a.log'],
      snapAntes: new Map([['salidas/a.log', 'hash']]),
      estadoSalidas: estado('?? salidas/a.log\0'),
    });
    assert.deepEqual(r, { mover: false, razon: null });
  });

  test('una carpeta no se mueve', (t) => {
    const repo = carpetaTemporal(t);
    fs.mkdirSync(path.join(repo, 'salidas', 'd'), { recursive: true });
    const r = elegirLogsMovibles({
      repo,
      fuera: ['salidas/d'],
      snapAntes: new Map(),
      estadoSalidas: estado('?? salidas/d\0'),
    });
    assert.deepEqual(r, { mover: false, razon: null });
  });

  test('un archivo que ya no existe no se mueve', (t) => {
    const repo = carpetaTemporal(t);
    fs.mkdirSync(path.join(repo, 'salidas'), { recursive: true });
    const r = elegirLogsMovibles({
      repo,
      fuera: ['salidas/a.log'],
      snapAntes: new Map(),
      estadoSalidas: estado('?? salidas/a.log\0'),
    });
    assert.deepEqual(r, { mover: false, razon: null });
  });

  test('un archivo dentro de una carpeta de salidas/ que es un junction hacia fuera no se mueve', (t) => {
    const repo = carpetaTemporal(t);
    const afuera = carpetaTemporal(t);
    escribir(afuera, 'secreto.log', 'secreto\n');
    fs.mkdirSync(path.join(repo, 'salidas'), { recursive: true });
    if (!crearJunction(t, afuera, path.join(repo, 'salidas', 'enlace'))) return;
    const r = elegirLogsMovibles({
      repo,
      fuera: ['salidas/enlace/secreto.log'],
      snapAntes: new Map(),
      estadoSalidas: estado('?? salidas/enlace/secreto.log\0'),
    });
    assert.deepEqual(r, { mover: false, razon: null });
  });

  test('si salidas/ misma es un junction hacia fuera no se mueve nada', (t) => {
    const repo = carpetaTemporal(t);
    const afuera = carpetaTemporal(t);
    escribir(afuera, 'secreto.log', 'secreto\n');
    if (!crearJunction(t, afuera, path.join(repo, 'salidas'))) return;
    const r = elegirLogsMovibles({
      repo,
      fuera: ['salidas/secreto.log'],
      snapAntes: new Map(),
      estadoSalidas: estado('?? salidas/secreto.log\0'),
    });
    assert.deepEqual(r, { mover: false, razon: null });
  });
});

describe('moverLogsRaiz', () => {
  function entorno(t) {
    const raiz = carpetaTemporal(t);
    const repo = path.join(raiz, 'repo');
    const bloque = path.join(raiz, 'bloque');
    fs.mkdirSync(repo, { recursive: true });
    fs.mkdirSync(bloque, { recursive: true });
    return { raiz, repo, bloque };
  }

  test('mueve el archivo y borra salidas/ si queda vacia', (t) => {
    const { repo, bloque } = entorno(t);
    escribir(repo, 'salidas/a.log', 'a\n');
    const r = moverLogsRaiz({ repo, bloqueDir: bloque, logBase: 'r0-verificador', rutas: ['salidas/a.log'] });
    assert.equal(r.ok, true);
    assert.equal(fs.readFileSync(path.join(bloque, 'salidas', 'raiz-r0-verificador', 'a.log'), 'utf8'), 'a\n');
    assert.equal(fs.existsSync(path.join(repo, 'salidas')), false);
  });

  test('una ruta con `..` que sale de salidas/ no se copia ni se borra', (t) => {
    const { repo, bloque } = entorno(t);
    escribir(repo, 'src/base.js', 'real\n');
    fs.mkdirSync(path.join(repo, 'salidas'), { recursive: true });
    const r = moverLogsRaiz({ repo, bloqueDir: bloque, logBase: 'r0-verificador', rutas: ['salidas/../src/base.js'] });
    assert.deepEqual(r, { ok: false, movidas: [], causa: 'la ruta sale de su carpeta: salidas/../src/base.js' });
    assert.equal(fs.readFileSync(path.join(repo, 'src', 'base.js'), 'utf8'), 'real\n');
    assert.equal(fs.existsSync(path.join(bloque, 'salidas')), false);
  });

  test('una ruta con `..` que vuelve a salidas/ pero cuyo destino sale de la carpeta del turno no se mueve', (t) => {
    const { repo, bloque } = entorno(t);
    escribir(repo, 'salidas/a.log', 'a\n');
    fs.mkdirSync(path.join(repo, 'salidas', 'sub'), { recursive: true });
    const r = moverLogsRaiz({
      repo,
      bloqueDir: bloque,
      logBase: 'r0-verificador',
      rutas: ['salidas/sub/../../salidas/a.log'],
    });
    assert.deepEqual(r, { ok: false, movidas: [], causa: 'la ruta sale de su carpeta: salidas/sub/../../salidas/a.log' });
    assert.equal(fs.readFileSync(path.join(repo, 'salidas', 'a.log'), 'utf8'), 'a\n');
    assert.equal(fs.existsSync(path.join(bloque, 'salidas')), false);
  });

  test('si una subcarpeta del destino es un junction hacia fuera no se copia a traves de el', (t) => {
    const { raiz, repo, bloque } = entorno(t);
    escribir(repo, 'salidas/sub/a.log', 'a\n');
    const otra = path.join(raiz, 'otra');
    fs.mkdirSync(otra, { recursive: true });
    const carpeta = path.join(bloque, 'salidas', 'raiz-r0-verificador');
    fs.mkdirSync(carpeta, { recursive: true });
    const sub = path.join(carpeta, 'sub');
    if (!crearJunction(t, otra, sub)) return;
    const r = moverLogsRaiz({ repo, bloqueDir: bloque, logBase: 'r0-verificador', rutas: ['salidas/sub/a.log'] });
    assert.equal(r.ok, false);
    assert.equal(r.causa, `no es una carpeta: ${sub.replace(/\\/g, '/')}`);
    assert.deepEqual(fs.readdirSync(otra), []);
    assert.equal(fs.readFileSync(path.join(repo, 'salidas', 'sub', 'a.log'), 'utf8'), 'a\n');
  });

  test('un junction en el destino de la segunda ruta detiene tambien la primera', (t) => {
    const { raiz, repo, bloque } = entorno(t);
    escribir(repo, 'salidas/a.log', 'a\n');
    escribir(repo, 'salidas/sub/b.log', 'b\n');
    const otra = path.join(raiz, 'otra');
    fs.mkdirSync(otra, { recursive: true });
    const carpeta = path.join(bloque, 'salidas', 'raiz-r0-verificador');
    fs.mkdirSync(carpeta, { recursive: true });
    if (!crearJunction(t, otra, path.join(carpeta, 'sub'))) return;
    const r = moverLogsRaiz({
      repo,
      bloqueDir: bloque,
      logBase: 'r0-verificador',
      rutas: ['salidas/a.log', 'salidas/sub/b.log'],
    });
    assert.equal(r.ok, false);
    assert.deepEqual(r.movidas, []);
    assert.equal(fs.readFileSync(path.join(repo, 'salidas', 'a.log'), 'utf8'), 'a\n');
    assert.equal(fs.existsSync(path.join(carpeta, 'a.log')), false);
    assert.deepEqual(fs.readdirSync(otra), []);
  });

  test('un origen fuera de salidas/ cuyo destino cae dentro de la carpeta del turno no se mueve', (t) => {
    const { repo, bloque } = entorno(t);
    escribir(repo, 'raiz-r0-verificador/a.log', 'real\n');
    fs.mkdirSync(path.join(repo, 'salidas'), { recursive: true });
    const r = moverLogsRaiz({
      repo,
      bloqueDir: bloque,
      logBase: 'r0-verificador',
      rutas: ['salidas/../raiz-r0-verificador/a.log'],
    });
    assert.deepEqual(r, { ok: false, movidas: [], causa: 'la ruta sale de su carpeta: salidas/../raiz-r0-verificador/a.log' });
    assert.equal(fs.readFileSync(path.join(repo, 'raiz-r0-verificador', 'a.log'), 'utf8'), 'real\n');
    assert.equal(fs.existsSync(path.join(bloque, 'salidas')), false);
  });

  test('una ruta que es salidas/ misma no se mueve', (t) => {
    const { repo, bloque } = entorno(t);
    escribir(repo, 'salidas/a.log', 'a\n');
    const r = moverLogsRaiz({ repo, bloqueDir: bloque, logBase: 'r0-verificador', rutas: ['salidas/.'] });
    assert.equal(r.ok, false);
    assert.equal(r.causa, 'la ruta sale de su carpeta: salidas/.');
    assert.equal(fs.readFileSync(path.join(repo, 'salidas', 'a.log'), 'utf8'), 'a\n');
  });

  test('si la segunda ruta sale de su carpeta no se mueve ni la primera', (t) => {
    const { repo, bloque } = entorno(t);
    escribir(repo, 'salidas/a.log', 'a\n');
    escribir(repo, 'src/base.js', 'real\n');
    const r = moverLogsRaiz({
      repo,
      bloqueDir: bloque,
      logBase: 'r0-verificador',
      rutas: ['salidas/a.log', 'salidas/../src/base.js'],
    });
    assert.deepEqual(r, { ok: false, movidas: [], causa: 'la ruta sale de su carpeta: salidas/../src/base.js' });
    assert.equal(fs.readFileSync(path.join(repo, 'salidas', 'a.log'), 'utf8'), 'a\n');
    assert.equal(fs.readFileSync(path.join(repo, 'src', 'base.js'), 'utf8'), 'real\n');
  });

  test('un destino que es un junction roto cuenta como existente y no se escribe a traves de el', (t) => {
    const { raiz, repo, bloque } = entorno(t);
    escribir(repo, 'salidas/a.log', 'a\n');
    const carpeta = path.join(bloque, 'salidas', 'raiz-r0-verificador');
    fs.mkdirSync(carpeta, { recursive: true });
    const inexistente = path.join(raiz, 'no-existe');
    if (!crearJunction(t, inexistente, path.join(carpeta, 'a.log'))) return;
    assert.equal(fs.existsSync(path.join(carpeta, 'a.log')), false, 'existsSync no ve el enlace roto');
    const r = moverLogsRaiz({ repo, bloqueDir: bloque, logBase: 'r0-verificador', rutas: ['salidas/a.log'] });
    assert.equal(r.ok, false);
    assert.equal(r.causa, `el destino ya existe: ${path.join(carpeta, 'a.log').replace(/\\/g, '/')}`);
    assert.equal(fs.readFileSync(path.join(repo, 'salidas', 'a.log'), 'utf8'), 'a\n');
    assert.equal(fs.existsSync(inexistente), false);
  });

  test('si la carpeta de destino es un junction no se mueve nada', (t) => {
    const { raiz, repo, bloque } = entorno(t);
    escribir(repo, 'salidas/a.log', 'a\n');
    const otra = path.join(raiz, 'otra');
    fs.mkdirSync(otra, { recursive: true });
    fs.mkdirSync(path.join(bloque, 'salidas'), { recursive: true });
    const carpeta = path.join(bloque, 'salidas', 'raiz-r0-verificador');
    if (!crearJunction(t, otra, carpeta)) return;
    const r = moverLogsRaiz({ repo, bloqueDir: bloque, logBase: 'r0-verificador', rutas: ['salidas/a.log'] });
    assert.equal(r.ok, false);
    assert.equal(r.causa, `no es una carpeta: ${carpeta.replace(/\\/g, '/')}`);
    assert.deepEqual(fs.readdirSync(otra), []);
    assert.equal(fs.readFileSync(path.join(repo, 'salidas', 'a.log'), 'utf8'), 'a\n');
  });

  test('si salidas/ del bloque es un junction no se mueve nada', (t) => {
    const { raiz, repo, bloque } = entorno(t);
    escribir(repo, 'salidas/a.log', 'a\n');
    const otra = path.join(raiz, 'otra');
    fs.mkdirSync(otra, { recursive: true });
    const salidasBloque = path.join(bloque, 'salidas');
    if (!crearJunction(t, otra, salidasBloque)) return;
    const r = moverLogsRaiz({ repo, bloqueDir: bloque, logBase: 'r0-verificador', rutas: ['salidas/a.log'] });
    assert.equal(r.ok, false);
    assert.equal(r.causa, `no es una carpeta: ${salidasBloque.replace(/\\/g, '/')}`);
    assert.deepEqual(fs.readdirSync(otra), []);
  });

  test('si salidas/ del bloque es un archivo no se mueve nada', (t) => {
    const { repo, bloque } = entorno(t);
    escribir(repo, 'salidas/a.log', 'a\n');
    const salidasBloque = path.join(bloque, 'salidas');
    fs.writeFileSync(salidasBloque, 'x\n', 'utf8');
    const r = moverLogsRaiz({ repo, bloqueDir: bloque, logBase: 'r0-verificador', rutas: ['salidas/a.log'] });
    assert.equal(r.ok, false);
    assert.equal(r.causa, `no es una carpeta: ${salidasBloque.replace(/\\/g, '/')}`);
    assert.equal(fs.readFileSync(path.join(repo, 'salidas', 'a.log'), 'utf8'), 'a\n');
  });
});
