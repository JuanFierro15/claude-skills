import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { REPARTIDO, archivosSinPruebas, filtrosDeParte, gruposDe, listarArchivos, planificar } from './suite.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUITE = path.join(RAIZ, '.github', 'suite.mjs');
const IMPORTAR = "import { describe, test } from 'node:test';";

// Grupos hechos para engañar al reparto: nombres con caracteres de expresión
// regular, uno que empieza igual que otro, una subprueba y un subgrupo que se
// llaman como otro grupo (también con t.test, que node no ve hasta correr a su
// padre), y grupos que gruposDe no reparte.
const GRUPOS = [
  "describe('Uno: a.b (c)', () => { test('x', () => {}); test('Dos', () => {}); });",
  "describe('Uno: aXb (c)', () => { test('parecido', () => {}); });",
  "describe('Dos', () => { test('y', () => {}); describe('Tres', () => { test('z', () => {}); }); });",
  "describe('Dos y medio', () => { test('w', () => {}); });",
  "describe('Tres', () => { test('v', () => {}); });",
  "describe('con \\'comillas\\'', () => { test('u', () => {}); });",
  "describe(`con ${1 + 1}`, () => { test('t', () => {}); });",
  "describe(\n  'en otra línea', () => { test('s', () => {}); });",
  "test('suelta', () => {});",
  "describe('Cuatro', () => { test('q', () => {}); });",
  "test('con t.test', async (t) => { await t.test('Cuatro', () => {}); });",
];

function crearRepo(t, archivos) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-prueba-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', raiz], { windowsHide: true });
  for (const [nombre, lineas] of Object.entries(archivos)) {
    const ruta = path.join(raiz, nombre);
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    fs.writeFileSync(ruta, `${lineas.join('\n')}\n`, 'utf8');
  }
  return raiz;
}

function entorno(parte, tap) {
  const env = { ...process.env, SUITE_PARTE: parte ?? '', SUITE_TAP: tap };
  // Sin esto, node cree que la suite de adentro es parte de esta y no la corre.
  delete env.NODE_TEST_CONTEXT;
  return env;
}

function correr(raiz, parte) {
  const tap = path.join(raiz, 'salida.tap');
  const env = entorno(parte, tap);
  const res = spawnSync(process.execPath, [SUITE], { cwd: raiz, env, encoding: 'utf8', windowsHide: true });
  const nombres = fs.existsSync(tap) ? nombresCompletos(fs.readFileSync(tap, 'utf8')) : [];
  fs.rmSync(tap, { force: true });
  return { codigo: res.status, salida: res.stdout + res.stderr, nombres };
}

// El nombre de cada prueba con el de sus grupos por delante.
function nombresCompletos(tap) {
  const pila = [];
  const nombres = [];
  for (const linea of tap.split(/\r?\n/)) {
    const m = /^( *)# Subtest: (.*)$/.exec(linea);
    if (!m) continue;
    const nivel = m[1].length / 4;
    pila.length = nivel;
    pila[nivel] = m[2];
    nombres.push(pila.join(' > '));
  }
  return nombres;
}

function unirPartes(raiz, total) {
  const union = new Set();
  for (let parte = 1; parte <= total; parte += 1) {
    const res = correr(raiz, `ciclo ${parte}/${total}`);
    assert.equal(res.codigo, 0, res.salida);
    assert.ok(res.nombres.length > 0, `la parte ${parte}/${total} no corrió nada`);
    for (const nombre of res.nombres) union.add(nombre);
  }
  return [...union].sort();
}

describe('reparto de la suite', () => {
  for (const total of [1, 2, 3, 4]) {
    test(`las ${total} partes juntas corren lo mismo que el archivo entero`, (t) => {
      const raiz = crearRepo(t, { [REPARTIDO]: [IMPORTAR, ...GRUPOS] });
      const entero = correr(raiz);
      assert.equal(entero.codigo, 0, entero.salida);
      assert.equal(entero.nombres.length, 24, entero.nombres.join('\n'));
      assert.deepEqual(unirPartes(raiz, total), [...new Set(entero.nombres)].sort());
    });
  }

  test('un grupo nuevo y uno renombrado siguen corriendo', (t) => {
    const cambiados = GRUPOS.map((g) => g.replace("'Dos y medio'", "'Renombrado'"));
    const raiz = crearRepo(t, {
      [REPARTIDO]: [IMPORTAR, ...cambiados, "describe('Nuevo', () => { test('n', () => {}); });"],
    });
    const nombres = unirPartes(raiz, 3);
    assert.ok(nombres.includes('Nuevo > n'));
    assert.ok(nombres.includes('Renombrado > w'));
  });

  test('cada parte corre solo sus grupos y la última corre los demás', () => {
    const grupos = ['A', 'B', 'C', 'D'];
    assert.deepEqual(filtrosDeParte(grupos, 1, 3), ['--test-name-pattern=^A$', '--test-name-pattern=^D$']);
    assert.deepEqual(filtrosDeParte(grupos, 2, 3), ['--test-name-pattern=^B$']);
    assert.deepEqual(filtrosDeParte(grupos, 3, 3), [
      '--test-skip-pattern=^A$',
      '--test-skip-pattern=^B$',
      '--test-skip-pattern=^D$',
    ]);
  });

  test('gruposDe deja fuera los nombres con escapes, con expresiones o repetidos', () => {
    assert.deepEqual(gruposDe(GRUPOS.join('\n')), ['Uno: a.b (c)', 'Uno: aXb (c)', 'Dos y medio']);
  });

  test('una prueba rota deja en rojo su parte', (t) => {
    const raiz = crearRepo(t, {
      [REPARTIDO]: [IMPORTAR, ...GRUPOS, "describe('Rota', () => { test('r', () => { throw new Error('rota'); }); });"],
    });
    const codigos = [1, 2, 3].map((parte) => correr(raiz, `ciclo ${parte}/3`).codigo);
    assert.deepEqual([...codigos].sort(), [0, 0, 1]);
  });
});

describe('archivos de la suite', () => {
  test('un archivo nuevo entra solo, y uno ignorado o borrado no', (t) => {
    const raiz = crearRepo(t, {
      '.gitignore': ['ignorada/'],
      [REPARTIDO]: [IMPORTAR, ...GRUPOS],
      'otra/a.test.mjs': [IMPORTAR, "test('a', () => {});"],
      'otra/borrada.test.mjs': [IMPORTAR, "test('b', () => {});"],
      'ignorada/x.test.mjs': [IMPORTAR, "test('x', () => {});"],
    });
    execFileSync('git', ['-C', raiz, 'add', '-A'], { windowsHide: true, stdio: 'ignore' });
    fs.rmSync(path.join(raiz, 'otra', 'borrada.test.mjs'));
    fs.writeFileSync(path.join(raiz, 'nueva.test.mjs'), `${IMPORTAR}\ntest('nueva', () => {});\n`);

    assert.deepEqual(listarArchivos(raiz), [REPARTIDO, 'nueva.test.mjs', 'otra/a.test.mjs']);
    const res = correr(raiz, 'archivos 1/1');
    assert.equal(res.codigo, 0, res.salida);
    assert.deepEqual(res.nombres.sort(), ['a', 'nueva']);
  });

  test('en este repositorio, las partes cubren todos los archivos, sin repetir', () => {
    const todos = listarArchivos(RAIZ);
    assert.ok(todos.includes('.github/suite.test.mjs'));
    assert.ok(todos.some((a) => a.startsWith('hooks/')));
    for (const total of [1, 2, 3]) {
      const cubiertos = [...planificar(RAIZ, 'ciclo 1/2').archivos];
      for (let parte = 1; parte <= total; parte += 1) cubiertos.push(...planificar(RAIZ, `archivos ${parte}/${total}`).archivos);
      assert.deepEqual(cubiertos.sort(), todos);
    }
  });

  test('un archivo sin pruebas falla aunque los demás pasen', (t) => {
    const raiz = crearRepo(t, {
      'otra/a.test.mjs': [IMPORTAR, "test('a', () => {});"],
      'otra/vacia.test.mjs': ['// nada'],
    });
    const res = correr(raiz, 'archivos 1/1');
    assert.equal(res.codigo, 1);
    assert.match(res.salida, /No corrió ninguna prueba de: otra\/vacia\.test\.mjs/);
  });

  test('si todo se salta o el grupo está vacío, falla', (t) => {
    for (const linea of ["test('a', { skip: true }, () => {});", "describe('a', () => {});"]) {
      const res = correr(crearRepo(t, { 'a.test.mjs': [IMPORTAR, linea] }), 'archivos 1/1');
      assert.equal(res.codigo, 1, linea);
      assert.match(res.salida, /No pasó ninguna prueba/);
    }
  });

  test('si node termina sin escribir el .tap, falla y lo dice', (t) => {
    const raiz = crearRepo(t, { 'a.test.mjs': [IMPORTAR, "test('a', () => {});"] });
    const res = spawnSync(process.execPath, [SUITE], {
      cwd: raiz,
      env: entorno('', path.join(raiz, 'no-existe', 'x.tap')),
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /node --test no escribió el \.tap \(código [1-9]\d*\)/);
  });

  test('si node no arranca, falla y no deja un .tap viejo', (t) => {
    const raiz = crearRepo(t, { 'a.test.mjs': [IMPORTAR, "test('a', () => {});"] });
    const tap = path.join(raiz, 'viejo.tap');
    fs.writeFileSync(tap, 'ok 1 - a\n# pass 1\n');
    // Un node que no existe: la suite de adentro no arranca.
    const guion = `process.execPath = ${JSON.stringify(path.join(raiz, 'no-existe.exe'))}; process.argv[1] = ${JSON.stringify(SUITE)}; await import(${JSON.stringify(new URL('./suite.mjs', import.meta.url).href)});`;
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', guion], {
      cwd: raiz,
      env: entorno('', tap),
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /suite: .*ENOENT/);
    assert.equal(fs.existsSync(tap), false);
  });

  test('una prueba con el nombre de otro archivo no cuenta como archivo vacío', () => {
    assert.deepEqual(archivosSinPruebas('ok 1 - a\n    ok 1 - x.test.mjs\nok 2 - y', ['x.test.mjs']), []);
    assert.deepEqual(archivosSinPruebas('ok 1 - s\\\\x.test.mjs', ['s/x.test.mjs']), ['s/x.test.mjs']);
  });

  test('una parte sin grupos o sin pruebas falla', (t) => {
    const raiz = crearRepo(t, { [REPARTIDO]: [IMPORTAR, "describe('Solo', () => { test('s', () => {}); });"] });
    const sinGrupos = correr(raiz, 'ciclo 2/3');
    assert.equal(sinGrupos.codigo, 1);
    assert.match(sinGrupos.salida, /La parte "ciclo 2\/3" no tiene grupos/);
    const ultima = correr(raiz, 'ciclo 3/3');
    assert.equal(ultima.codigo, 1);
    assert.match(ultima.salida, /No corrió ninguna prueba/);
  });

  test('un SUITE_PARTE que no se entiende, o sin archivos, falla', (t) => {
    for (const pedido of ['ciclo 0/3', 'ciclo 4/3', 'archivos 4/3', 'ciclo 1/0', 'ciclo', '1/3', 'todo 1/3', 'ciclo 1/3x']) {
      assert.throws(() => planificar(RAIZ, pedido), /SUITE_PARTE no se entiende/, pedido);
    }
    const vacio = crearRepo(t, { 'x.txt': ['nada'] });
    assert.throws(() => planificar(vacio, 'ciclo 1/3'), /No está ciclo-verificado/);
    for (const parte of [undefined, 'archivos 1/2']) {
      const res = correr(vacio, parte);
      assert.equal(res.codigo, 1);
      assert.match(res.salida, /No hay archivos de prueba/);
    }
  });
});
