// Pruebas del material de la revision previa y de la decision que sale de el,
// sin lanzar ningun modelo.
import assert from 'node:assert/strict';
import childProcess, { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import {
  TOPE_ARCHIVO,
  TOPE_TOTAL,
  armarMaterial,
  borrarCopia,
  decidirRevisionPrevia,
  describirChoques,
  describirMaterial,
  leerRuta,
  pruebasDelComando,
  rutasNombradas,
} from './lib/material-previa.mjs';
import { separarListas } from './lib/supervisor.mjs';

const ES_WINDOWS = process.platform === 'win32';

function git(repo, args, opciones = {}) {
  return execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true, ...opciones });
}

function crearRepo(t, archivos = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'material-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  const destino = path.join(raiz, 'foto');
  fs.mkdirSync(repo);
  fs.mkdirSync(destino);
  git(repo, ['init', '-q']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  const escribir = (ruta, contenido) => {
    fs.mkdirSync(path.dirname(path.join(repo, ruta)), { recursive: true });
    fs.writeFileSync(path.join(repo, ruta), contenido);
  };
  for (const [ruta, contenido] of Object.entries(archivos)) escribir(ruta, contenido);
  const armar = (opciones = {}) =>
    armarMaterial({
      repo,
      instruccion: '',
      criterios: '',
      permitidos: ['src/**'],
      pruebasVerificador: null,
      ignorar: [],
      comandoPrueba: 'node --test tests',
      destino,
      ...opciones,
    });
  return { raiz, repo, destino, escribir, armar };
}

function enlazarCarpeta(destino, enlace) {
  fs.symlinkSync(destino, enlace, 'junction');
}

// Windows sin modo de desarrollador no deja crear enlaces a archivos: ahi el
// enlace se simula con la ruta real que daria el sistema.
function enlazarArchivos(t, enlaces) {
  try {
    for (const [enlace, destino] of enlaces) fs.symlinkSync(destino, enlace, 'file');
  } catch (err) {
    if (err.code !== 'EPERM') throw err;
    const simulados = new Map(enlaces);
    for (const enlace of simulados.keys()) fs.writeFileSync(enlace, 'DATO-PRIVADO\n');
    const real = fs.realpathSync.native;
    t.mock.method(fs.realpathSync, 'native', (ruta) => real(simulados.get(path.join(real(path.dirname(ruta)), path.basename(ruta))) ?? ruta));
  }
}

function conPlataforma(t, plataforma) {
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...original, value: plataforma });
  t.after(() => Object.defineProperty(process, 'platform', original));
}

// Cambia `spawnSync` tambien para los modulos que lo importan por nombre.
function conSpawnSync(t, falso) {
  const mock = t.mock.method(childProcess, 'spawnSync', falso);
  syncBuiltinESMExports();
  t.after(() => {
    mock.mock.restore();
    syncBuiltinESMExports();
  });
  return mock.mock;
}

function fallaCon(codigo) {
  return Object.assign(new Error('x'), { code: codigo });
}

const motivos = (datos) => Object.fromEntries(datos.omitidos.map(({ ruta, motivo }) => [ruta, motivo]));

describe('pruebasDelComando', () => {
  const ARCHIVOS = [
    'a.test.mjs',
    'lib/util.mjs',
    'otra/c.test.mjs',
    'tests/a.test.mjs',
    'tests/ayuda.mjs',
    'tests/b.spec.ts',
    'tests/sub/d.test.mjs',
    'tests2/e.test.mjs',
  ];
  const TODAS = ARCHIVOS.filter((ruta) => !ruta.endsWith('/util.mjs') && !ruta.endsWith('/ayuda.mjs'));

  test('por ruta, por carpeta y por glob, con comillas, con \\ y con ./', () => {
    const casos = [
      ['node --test tests/a.test.mjs', ['tests/a.test.mjs']],
      ['node --test ./tests/a.test.mjs', ['tests/a.test.mjs']],
      ['node --test tests\\a.test.mjs', ['tests/a.test.mjs']],
      ['node --test .\\tests\\a.test.mjs', ['tests/a.test.mjs']],
      ['node --test "tests/a.test.mjs" \'tests/b.spec.ts\'', ['tests/a.test.mjs', 'tests/b.spec.ts']],
      ['node --test tests/sub', ['tests/sub/d.test.mjs']],
      ['node --test "tests/sub/"', ['tests/sub/d.test.mjs']],
      ['node --test tests', ['tests/a.test.mjs', 'tests/b.spec.ts', 'tests/sub/d.test.mjs']],
      ['node --test tests/*.test.mjs', ['tests/a.test.mjs']],
      ['node --test "tests/**/*.test.mjs"', ['tests/a.test.mjs', 'tests/sub/d.test.mjs']],
      ["node --test '.\\tests\\**\\*.test.mjs'", ['tests/a.test.mjs', 'tests/sub/d.test.mjs']],
      ['node --test tests/?.test.mjs', ['tests/a.test.mjs']],
      ['node --test otra&&node --test tests/sub;echo x|cat', ['otra/c.test.mjs', 'tests/sub/d.test.mjs']],
      ['node --test tests/ayuda.mjs otra', ['otra/c.test.mjs']],
      ['node --test tests/../otra tests//sub', ['otra/c.test.mjs', 'tests/sub/d.test.mjs']],
    ];
    for (const [comando, esperadas] of casos) {
      assert.deepEqual(pruebasDelComando(comando, ARCHIVOS), { pruebas: esperadas, suiteEntera: false }, comando);
    }
  });

  test('la suite entera si nada da con una prueba o con npm test sin argumentos', () => {
    for (const comando of [
      'npm test',
      'npm run test',
      'npm  test && echo listo',
      'npm test 2>&1',
      'npm test -- --watch=false',
      'make verificar',
      'node --test tests/ayuda.mjs',
      'node --test no-existe/',
      'node --test ""',
      'node --test otra && npm test',
      'node --test otra; npm test | cat',
      'node --test otra && npm test 2>&1',
      'node --test otra && npm run test',
    ]) {
      assert.deepEqual(pruebasDelComando(comando, ARCHIVOS), { pruebas: TODAS, suiteEntera: true }, comando);
    }
  });

  test('comillas con espacios, y un separador o unas comillas pegados al argumento', () => {
    const archivos = [...ARCHIVOS, 'con espacio/f.test.mjs'];
    for (const [comando, esperada] of [
      ['node --test "con espacio/f.test.mjs"', 'con espacio/f.test.mjs'],
      ["node --test 'con espacio'", 'con espacio/f.test.mjs'],
      ['node --test tests/sub|cat', 'tests/sub/d.test.mjs'],
      ['node --test tests/sub&&echo x', 'tests/sub/d.test.mjs'],
      ['node --test tests/sub;echo x', 'tests/sub/d.test.mjs'],
      ['correr --ruta="tests/sub"', 'tests/sub/d.test.mjs'],
      ["correr --ruta='tests/sub'", 'tests/sub/d.test.mjs'],
    ]) {
      assert.deepEqual(pruebasDelComando(comando, archivos), { pruebas: [esperada], suiteEntera: false }, comando);
    }
  });

  test('npm test con un separador pegado es la suite entera; otro comando que termina igual, no', () => {
    for (const final of ['&& echo x', '; echo x', '| cat']) {
      const comando = `node --test otra && npm test${final}`;
      assert.deepEqual(pruebasDelComando(comando, ARCHIVOS), { pruebas: TODAS, suiteEntera: true }, comando);
    }
    for (const comando of ['node --test otra && pnpm test', 'xnpm test && node --test otra']) {
      assert.deepEqual(pruebasDelComando(comando, ARCHIVOS), { pruebas: ['otra/c.test.mjs'], suiteEntera: false }, comando);
    }
  });

  test('npm test con una prueba nombrada, y npm run test:algo, no son la suite entera', () => {
    for (const comando of ['npm test -- otra', 'npm test otra', 'npm run test:unidad -- otra', 'npm run test-e2e otra']) {
      assert.deepEqual(pruebasDelComando(comando, ARCHIVOS), { pruebas: ['otra/c.test.mjs'], suiteEntera: false }, comando);
    }
  });

  test('un punto es el repositorio entero, tambien al lado de otro argumento', () => {
    for (const comando of ['python -m unittest discover -s .', 'node --test ./ otra', 'node --test tests/..']) {
      assert.deepEqual(pruebasDelComando(comando, ARCHIVOS).pruebas.toSorted(), TODAS, comando);
    }
  });

  test('una ruta absoluta dentro del repositorio vale como la relativa; una vecina, no', () => {
    const bases = ['C:\\casos\\repo\\', 'D:/real'];
    const una = { pruebas: ['tests/a.test.mjs'], suiteEntera: false };
    assert.deepEqual(pruebasDelComando('node --test "C:/casos/repo/tests/a.test.mjs"', ARCHIVOS, bases), una);
    assert.deepEqual(pruebasDelComando('node --test C:\\casos\\repo\\tests\\?.test.mjs', ARCHIVOS, bases), una);
    assert.deepEqual(pruebasDelComando('node --test D:/real/tests/a.test.mjs', ARCHIVOS, bases), una);
    assert.deepEqual(pruebasDelComando('node --test //equipo/repo/tests/a.test.mjs', ARCHIVOS, ['\\\\equipo\\repo']), una);
    assert.deepEqual(pruebasDelComando('node --test C:/casos/repo otra', ARCHIVOS, bases).pruebas.toSorted(), TODAS);
    assert.deepEqual(pruebasDelComando('node --test C:/casos/repo-tests/a.test.mjs otra', ARCHIVOS, bases).pruebas, [
      'otra/c.test.mjs',
    ]);
  });

  test('las mayusculas de la ruta absoluta no cuentan en Windows y si en los demas', (t) => {
    const correr = () => pruebasDelComando('node --test c:/CASOS/Repo/tests/a.test.mjs otra', ARCHIVOS, ['C:/casos/repo']).pruebas;
    conPlataforma(t, 'win32');
    assert.deepEqual(correr(), ['tests/a.test.mjs', 'otra/c.test.mjs']);
    conPlataforma(t, 'linux');
    assert.deepEqual(correr(), ['otra/c.test.mjs']);
  });

  test('reconoce una prueba por su nombre', () => {
    const si = [
      'a.test.js', 'a.spec.ts', 'a.e2e.ts', 'a.test.cjs', 'a.test.mts', 'a.spec.jsx', 'a.spec.tsx', 'A.Test.JS',
      'test_a.py', 'x/test_a.py', 'a_test.py', 'a_test.go', 'PagoTest.php',
    ];
    const no = [
      'a.js', 'test.js', 'atest.js', 'a.test.js.snap', 'a.test.txt', 'a.testo.js', 'mitest_a.py', 'test_.py', 'test_a.pyc',
      'test_x/a.py', 'a_test.rb', 'latest.php', 'PagoTest.phpx',
    ];
    assert.deepEqual(pruebasDelComando('npm test', [...si, ...no]).pruebas, si);
  });
});

describe('rutasNombradas', () => {
  const ARCHIVOS = ['README.md', 'conf.d/base.ini', 'docs/guia.md', 'src/index.js', 'src/pago/index.js', 'src/pago/tarifa.js', 'src/pago/ñandú.js', 'src/pagar', 'v1.2/notas.md'];
  const nombrar = (texto) => rutasNombradas(texto, ARCHIVOS);
  const NADA = { nombrados: [], carpetas: [], nuevas: [], ambiguos: [] };

  test('archivos por su ruta entera o por el final, con ./, con \\ y con puntuacion alrededor', () => {
    for (const [texto, esperado] of [
      ['Cambia `src/pago/tarifa.js`.', 'src/pago/tarifa.js'],
      ['mira ./src/pago/tarifa.js...', 'src/pago/tarifa.js'],
      ['mira ././src/pago/tarifa.js', 'src/pago/tarifa.js'],
      ['mira src\\pago\\tarifa.js:12', 'src/pago/tarifa.js'],
      ['mira src\\pago\\index.js', 'src/pago/index.js'],
      ['mira (pago/tarifa.js)', 'src/pago/tarifa.js'],
      ['mira tarifa.js, por favor', 'src/pago/tarifa.js'],
      ['mira README.md', 'README.md'],
      ['mira ñandú.js', 'src/pago/ñandú.js'],
    ]) {
      assert.deepEqual(nombrar(texto), { ...NADA, nombrados: [esperado] }, texto);
    }
  });

  test('un nombre que da con varios archivos es ambiguo, salvo que sea la ruta entera de uno', () => {
    assert.deepEqual(nombrar('cambia index.js'), {
      ...NADA,
      ambiguos: [{ texto: 'index.js', candidatas: ['src/index.js', 'src/pago/index.js'] }],
    });
    assert.deepEqual(nombrar('cambia src/index.js y pago/index.js').nombrados, ['src/index.js', 'src/pago/index.js']);
  });

  test('carpetas que existen, y archivos o carpetas nuevos dentro de una que existe', () => {
    assert.deepEqual(nombrar('mira src/pago/ y src/pago').carpetas, ['src/pago/']);
    assert.deepEqual(nombrar('crea src/pago/recibo.js y src/cobro/').nuevas, ['src/pago/recibo.js', 'src/cobro/']);
    assert.deepEqual(nombrar('crea src/pago/LEEME.MD').nuevas, ['src/pago/LEEME.MD']);
  });

  test('no toma por ruta lo que no lo es', () => {
    for (const texto of ['src', 'hay que pagar', 'la version v1.2', 'entrada/salida', 'src/pago/nada', 'otra/cosa.js', 'v1.2/algo', 'conf.d/algo', 'nuevo.js', '1/2', '...', '/', 'src/pago/1.5']) {
      assert.deepEqual(nombrar(texto), NADA, texto);
    }
  });

  test('un nombre de 4096 caracteres todavia es una ruta y uno mas largo no', () => {
    const deLargo = (n) => `src/${'a'.repeat(n - 7)}.js`;
    assert.deepEqual(nombrar(deLargo(4096)).nuevas, [deLargo(4096)]);
    assert.deepEqual(nombrar(deLargo(4097)), NADA);
  });
});

describe('armarMaterial', () => {
  test('copia las pruebas y lo que nombra el encargo, con su huella, y cuenta las pruebas que no corren', (t) => {
    const { repo, destino, escribir, armar } = crearRepo(t, {
      '.gitignore': 'generado/\n',
      'src/a.js': '\uFEFFexport const a = 1;\r\n',
      'src/b.js': 'export const b = 2;\n',
      'tests/a.test.mjs': 'comprobar(a, 1);\n',
      'tests/verif/v.test.mjs': 'del verificador\n',
      'tests/cobertura/x.test.mjs': 'ignorada\n',
      'otras/c.test.mjs': 'no corre\n',
      'generado/g.test.mjs': 'fuera de git\n',
    });
    git(repo, ['add', 'src/a.js']);
    const opciones = {
      instruccion: 'Cambia src/a.js. No toques docs/. Genera generado/g.test.mjs',
      criterios: '- C1: x.test.mjs y v.test.mjs pasan; crea otras/nueva.js, tests/cobertura/y.js, tests/verif/ y tests/cobertura.js',
      pruebasVerificador: 'tests/verif',
      ignorar: ['tests/cobertura/**', './tests/cober*.js'],
    };
    const { datos, textos, copia } = armar(opciones);
    const huella = (ruta) => {
      const bytes = fs.readFileSync(path.join(repo, ruta));
      return { ruta, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    };
    assert.deepEqual(datos, {
      suiteEntera: false,
      pruebas: ['tests/a.test.mjs'],
      otros: ['src/a.js'],
      archivos: [huella('src/a.js'), huella('tests/a.test.mjs')],
      fueraDePermitidos: ['otras/nueva.js'],
      ambiguos: [],
      pruebasSinMirar: 1,
      omitidos: [],
    });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(destino, 'material.json'), 'utf8')), datos);
    assert.deepEqual([...textos.keys()], ['src/a.js', 'tests/a.test.mjs']);
    assert.equal(textos.get('tests/a.test.mjs'), 'comprobar(a, 1);\n');
    assert.deepEqual(copia.archivos.map((ruta) => path.relative(destino, ruta).replace(/\\/g, '/')), [
      'material/src/a.js.txt',
      'material/tests/a.test.mjs.txt',
    ]);
    assert.ok(fs.readFileSync(copia.archivos[0]).equals(fs.readFileSync(path.join(repo, 'src/a.js'))));

    // Con el repositorio cambiado, otra corrida no usa nada de la primera.
    borrarCopia(copia);
    escribir('tests/a.test.mjs', 'comprobar(a, 2);\n');
    escribir('tests/z.test.mjs', 'nueva prueba\n');
    fs.rmSync(path.join(repo, 'src/a.js'));
    const segunda = armar(opciones);
    assert.deepEqual(segunda.datos.pruebas, ['tests/z.test.mjs', 'tests/a.test.mjs']);
    assert.equal(segunda.textos.get('tests/a.test.mjs'), 'comprobar(a, 2);\n');
    assert.deepEqual(motivos(segunda.datos), { 'src/a.js': 'no esta en el disco o no se puede leer' });
  });

  test('una prueba nombrada que comandoPrueba no corre entra como prueba y no se cuenta aparte', (t) => {
    const { armar } = crearRepo(t, { 'tests/a.test.mjs': 'a\n', 'otras/c.test.mjs': 'c\n', 'otras/d.test.mjs': 'd\n' });
    const { datos } = armar({ instruccion: 'ajusta otras/c.test.mjs' });
    assert.deepEqual(datos.pruebas, ['otras/c.test.mjs', 'tests/a.test.mjs']);
    assert.equal(datos.pruebasSinMirar, 1);
  });

  test('comandoPrueba con la ruta absoluta del repositorio, como se configuro o la real', (t) => {
    const { raiz, repo, armar } = crearRepo(t, { 'tests/a.test.mjs': 'a\n', 'otras/c.test.mjs': 'c\n' });
    const alias = path.join(raiz, 'alias');
    enlazarCarpeta(repo, alias);
    for (const base of [alias, fs.realpathSync.native(repo)]) {
      const { datos } = armar({ repo: alias, comandoPrueba: `node --test "${path.join(base, 'otras')}"` });
      assert.deepEqual(datos.pruebas, ['otras/c.test.mjs'], base);
    }
  });

  test('fueraDePermitidos trae archivos, carpetas y nuevas sin cubrir, y no lo que cubre un permitido', (t) => {
    const { armar } = crearRepo(t, { 'src/a.js': 'a\n', 'docs/g.md': 'g\n', 'lib/x/l.js': 'l\n' });
    const { datos } = armar({
      instruccion: 'src/a.js, src/, src/nueva.js, docs/g.md, lib/x/, docs/nuevo.md, tests/',
      permitidos: ['./src/**', 'docs/n*.md'],
    });
    assert.deepEqual(datos.fueraDePermitidos, ['docs/g.md', 'lib/x/']);
  });

  test('decidir usa el material armado: sus textos, los permitidos y la ruta del repositorio', (t) => {
    const { repo, armar } = crearRepo(t, { 'tests/a.test.mjs': 'igual(botones, 4);\n' });
    const { decidir } = armar();
    const juzgar = (ruta) => {
      const cita = 'igual(botones, 4);';
      const listas = { revisadas: [{ archivo: 'tests/a.test.mjs', cita, exige: 'x' }], choques: [], rutas: [{ ruta, seCambia: true, cita }] };
      return decidir({ accion: 'continuar', listas, textosFoto: new Map() }).accion;
    };
    assert.equal(juzgar(path.join(repo, 'src', 'a.js')), 'continuar');
    assert.equal(juzgar(path.join(repo, 'docs', 'a.md')), 'avisar');
  });

  test('una ruta que git ignora no frena; una que sigue, una nueva o una que git no puede mirar, si', (t) => {
    const { repo, armar } = crearRepo(t, {
      '.gitignore': 'dist/\n*.log\n', 'src/a.js': 'a\n', 'docs/g.md': 'g\n', 'docs/fijo.log': 'x\n', 'dist/viejo.js': 'x\n',
    });
    git(repo, ['add', '-f', 'docs/fijo.log']);
    const real = childProcess.spawnSync;
    const mock = conSpawnSync(t, (...args) => real(...args));
    const cita = 'Cambia lo que haga falta';
    const { decidir } = armar({ instruccion: cita, ignorar: ['informes/**'], pruebasVerificador: 'tests/verif' });
    mock.resetCalls();
    const juzgar = (ruta, extra = {}) => {
      const listas = { revisadas: [], choques: [], rutas: [{ ruta, seCambia: true, cita, ...extra }] };
      const res = decidir({ accion: 'continuar', listas, textosFoto: new Map([['instruccion.md', cita]]) });
      const consultas = mock.calls.map(({ arguments: [programa, args, opciones] }) => [programa, args, opciones.shell ?? false]);
      mock.resetCalls();
      return { frena: res.accion === 'avisar', porque: res.sinComprobar[0]?.porque, consultas };
    };
    const consulta = (ruta) => [['git', ['-C', repo, 'check-ignore', '-q', '--', ruta], false]];
    for (const ruta of ['dist/app.js', 'dist/', 'x/salida.log', '-v.log']) {
      assert.deepEqual(juzgar(ruta), { frena: false, porque: 'permitidos no la controla: git la ignora', consultas: consulta(ruta) }, ruta);
    }
    // `docs/fijo.log` coincide con .gitignore pero git la sigue.
    assert.deepEqual(juzgar('docs/nulo\0.log'), { frena: true, porque: undefined, consultas: [] });
    for (const ruta of ['docs/g.md', 'docs/nuevo.md', 'docs/fijo.log', 'x; exit 0', '--help']) {
      assert.deepEqual(juzgar(ruta), { frena: true, porque: undefined, consultas: consulta(ruta) }, ruta);
    }
    // A git no se le pregunta por la que no frenaria de todos modos.
    for (const [ruta, extra] of [
      ['src/a.js', {}], ['dist/app.js', { cita: 'esto no lo dice nadie' }], ['dist/app.js', { seCambia: false }],
      ['../fuera.md', {}], ['informes/x.md', {}], ['tests/verif/x.mjs', {}],
    ]) {
      const { frena, consultas } = juzgar(ruta, extra);
      assert.deepEqual([frena, consultas], [false, []], ruta);
    }
    fs.renameSync(path.join(repo, '.git'), path.join(repo, 'git-quitado'));
    fs.writeFileSync(path.join(repo, '.git'), 'roto\n');
    assert.equal(juzgar('dist/app.js').frena, true);
  });

  test('una ruta del veredicto se toma tal cual: ni material/ ni .txt se quitan', (t) => {
    const { armar } = crearRepo(t, { 'src/a.js': 'a\n', 'docs/guia/uno.md': 'g\n', 'docs/lic': 'l\n' });
    const juzgar = (permitidos, instruccion, rutas) => {
      const { copia, datos, decidir } = armar({ instruccion, permitidos });
      borrarCopia(copia);
      const listas = { revisadas: [], choques: [], rutas: rutas.map((r) => ({ cita: instruccion, ...r })) };
      const res = decidir({ accion: 'continuar', listas, textosFoto: new Map([['instruccion.md', instruccion]]) });
      return { fuera: datos.fueraDePermitidos, accion: res.accion, motivo: res.motivo, frena: res.choques.map(({ archivo }) => archivo) };
    };
    const crea = (ruta) => ({ ruta, seCambia: true });
    // Un archivo nuevo en una carpeta material/ del repositorio, permitido y sin permitir.
    for (const ruta of ['material/guia.md', 'material/notas.txt']) {
      assert.deepEqual(juzgar(['material/**'], `Crea el archivo ${ruta}`, [crea(ruta)]).frena, [], ruta);
      const sinCarpeta = ruta.slice('material/'.length);
      assert.deepEqual(juzgar([sinCarpeta, 'notas'], `Crea el archivo ${ruta}`, [crea(ruta)]).frena, [ruta], ruta);
    }
    // Un .txt nuevo junto a una carpeta o a un archivo que se llaman igual sin el .txt.
    const instruccion = 'Lee docs/guia/ y docs/lic, y crea docs/guia.txt y docs/lic.txt';
    const nuevos = ['docs/guia.txt', 'docs/lic.txt'];
    const leidos = ['docs/guia/', 'docs/lic'].map((ruta) => ({ ruta, seCambia: false }));
    const bien = juzgar(nuevos, instruccion, [...leidos, ...nuevos.map(crea)]);
    assert.deepEqual([bien.fuera.toSorted(), bien.accion, bien.frena], [['docs/guia/', 'docs/lic'], 'continuar', []]);
    const faltan = juzgar(nuevos, instruccion, nuevos.map((ruta) => ({ ruta, seCambia: false })));
    assert.equal(faltan.motivo, 'falta revisar docs/lic, docs/guia/');
    // Escrita como la copia no es el archivo que entro.
    assert.equal(juzgar(['src/**'], 'Mira docs/lic', [{ ruta: 'material/docs/lic.txt', seCambia: false }]).motivo, 'falta revisar docs/lic');
  });

  test('si una ruta del veredicto existe, el disco dice si es una carpeta', (t) => {
    const cita = 'Cambia lo que haga falta';
    const { repo, armar } = crearRepo(t, { 'apps/web/a.js': 'a\n', 'apps/b.js': 'b\n' });
    const juzgar = (permitidos, ruta, ignorar = []) => {
      const { copia, decidir } = armar({ permitidos, ignorar });
      borrarCopia(copia);
      const listas = { revisadas: [], choques: [], rutas: [{ ruta, seCambia: true, cita }] };
      return decidir({ accion: 'continuar', listas, textosFoto: new Map([['instruccion.md', cita]]) }).choques.map(({ archivo }) => archivo);
    };
    // `apps/*/**` cubre las carpetas de apps/, no un archivo suelto en ella.
    for (const base of ['', './', `${repo}/`]) {
      for (const fin of ['', '/']) {
        assert.deepEqual(juzgar(['apps/*/**'], `${base}apps/web${fin}`), [], base + fin);
        assert.deepEqual(juzgar(['apps/*/**'], `${base}apps/b.js${fin}`), ['apps/b.js'], base + fin);
        assert.deepEqual(juzgar(['apps/b.js'], `${base}apps/b.js${fin}`), [], base + fin);
      }
    }
    assert.deepEqual(juzgar(['apps/*/**'], 'apps/\0'), ['apps/\0']);
    // De un enlace no se sabe a que apunta: decide la barra.
    fs.symlinkSync(path.join(repo, 'apps', 'web'), path.join(repo, 'apps', 'enlace'), 'junction');
    assert.deepEqual([juzgar(['apps/*/**'], 'apps/enlace/'), juzgar(['apps/*/**'], 'apps/enlace')], [[], ['apps/enlace']]);
    // Una carpeta que no existe, nombrada en `ignorar`.
    assert.deepEqual([juzgar(['src/**'], 'informes', ['informes/**']), juzgar(['src/**'], 'informes')], [[], ['informes']]);
  });

  // Cada forma en que el encargo puede escribir una ruta, y la que se pide revisar.
  test('una ruta que se pide revisar siempre se da por vista, copiada o escrita de otra forma', (t) => {
    const { repo, armar } = crearRepo(t, { 'docs/guia.md': 'g\n', 'apps/web/a.js': 'a\n' });
    fs.mkdirSync(path.join(repo, 'docs', 'vacia.d'));
    const responder = (decidir, ruta) =>
      decidir({ accion: 'continuar', listas: { revisadas: [], choques: [], rutas: [{ ruta, seCambia: false }] }, textosFoto: new Map() });
    for (const [texto, pedida, copiada = texto] of [
      ['docs/guia.md', 'docs/guia.md'], ['docs//guia.md', 'docs/guia.md'], ['./docs/./guia.md', 'docs/guia.md'], ['docs/../docs/guia.md', 'docs/guia.md'],
      ['docs\\guia.md', 'docs/guia.md'], ['docs/guia.md/', 'docs/guia.md'], ['guia.md', 'docs/guia.md', 'docs/guia.md'], ['docs/guia.md.', 'docs/guia.md', 'docs/guia.md'],
      ['docs//x.md', 'docs/x.md'], ['docs/x.md.', 'docs/x.md', 'docs/x.md'], ['docs\\x.md', 'docs/x.md'], ['docs/web/../x.md', 'docs/x.md'],
      ['docs/', 'docs/'], ['docs//', 'docs/'], ['docs/.', 'docs/'], ['docs/./', 'docs/'], ['.\\docs\\', 'docs/'], ['docs/web/..', 'docs/'],
      ['apps/api.v2', 'apps/api.v2'], ['apps/api.v2/', 'apps/api.v2/'], ['apps//api.v2/.', 'apps/api.v2/'], ['docs/vacia.d', 'docs/vacia.d/'],
    ]) {
      const { copia, datos, decidir } = armar({ instruccion: `Mira ${texto} y sigue` });
      borrarCopia(copia);
      assert.deepEqual(datos.fueraDePermitidos, [pedida], texto);
      const limpia = pedida.replace(/\/$/, '');
      for (const ruta of [copiada, pedida, limpia, `${limpia}/`, `./${pedida}`, limpia.replaceAll('/', '\\'), limpia.replace('/', '//'), `${repo}/${pedida}`]) {
        assert.deepEqual([responder(decidir, ruta).motivo, texto, ruta], [undefined, texto, ruta]);
      }
      assert.equal(responder(decidir, 'otra/x.md').motivo, `falta revisar ${pedida}`, texto);
    }
    // Estas no piden nada: la raiz, lo de fuera y lo que no parece una ruta.
    for (const texto of ['docs/..', 'docs/../', './', '.', '..', '../', '../docs/guia.md', '~', '~/', 'D:', 'D:notas.txt', 'C:temp/x.txt', 'D:docs/../x.md', '~/../x.md', 'C:/', '/', '//', '...']) {
      const { copia, datos } = armar({ instruccion: `Mira ${texto} y sigue` });
      borrarCopia(copia);
      assert.deepEqual([datos.fueraDePermitidos, datos.otros], [[], []], texto);
    }
  });

  test('una carpeta nueva nombrada con barra y sin ella se pide una vez, y la barra del veredicto cuenta', (t) => {
    const { armar } = crearRepo(t, { 'apps/web/a.js': 'a\n' });
    const con = (instruccion, permitidos, ruta) => {
      const { copia, datos, decidir } = armar({ instruccion, permitidos });
      borrarCopia(copia);
      const listas = { revisadas: [], choques: [], rutas: [{ ruta, seCambia: true, cita: instruccion }] };
      const { choques } = decidir({ accion: 'continuar', listas, textosFoto: new Map([['instruccion.md', instruccion]]) });
      return [datos.fueraDePermitidos, choques.map(({ archivo }) => archivo)];
    };
    for (const instruccion of ['Crea apps/api.v2/ y deja todo en apps/api.v2.', 'Deja todo en apps/api.v2. Crea apps/api.v2/']) {
      for (const ruta of ['apps/api.v2', 'apps/api.v2/']) {
        assert.deepEqual(con(instruccion, ['docs/**'], ruta), [['apps/api.v2/'], ['apps/api.v2/']], instruccion + ruta);
      }
      for (const ruta of ['apps/api.v2', 'apps/api.v2/']) assert.deepEqual(con(instruccion, ['apps/*/**'], ruta), [[], []], instruccion + ruta);
    }
    // Sin barra en el encargo: la del veredicto, o un glob que la nombra.
    const instruccion = 'Deja todo en apps/api.v2 y sigue';
    assert.deepEqual(con(instruccion, ['apps/*/**'], 'apps/api.v2/'), [['apps/api.v2'], []]);
    assert.deepEqual(con(instruccion, ['apps/*/**'], 'apps/api.v2'), [['apps/api.v2'], ['apps/api.v2']]);
    assert.deepEqual(con(instruccion, ['apps/api.v2/**'], 'apps/api.v2'), [[], []]);
  });

  test('una prueba con un blanco al principio del nombre se puede dar por revisada', (t) => {
    const { armar } = crearRepo(t, { ' uno.test.mjs': 'igual(botones, 4);\n' });
    const { datos, decidir } = armar({ comandoPrueba: 'npm test' });
    assert.deepEqual(datos.pruebas, [' uno.test.mjs']);
    const listas = { revisadas: [{ archivo: datos.pruebas[0], cita: 'igual(botones, 4)', exige: 'x' }], choques: [], rutas: [] };
    assert.equal(decidir({ accion: 'continuar', listas, textosFoto: new Map() }).motivo, undefined);
  });

  test('la carpeta del bloque no entra: ni hace ambiguo un nombre, ni pide rutas, ni trae sus pruebas', (t) => {
    const archivos = { 'src/ciclo.json': '{}\n', 'plan/b10/nota.md': 'n\n' };
    for (const nombre of ['ciclo.json', 'supervisor/revision-previa/ciclo.json', 'reporte.md', 'salidas/x.test.mjs']) archivos[`plan/b1/${nombre}`] = 'del bloque\n';
    const { armar } = crearRepo(t, archivos);
    const instruccion = 'Mira ciclo.json, plan/b10/nota.md y plan/b1/reporte.md. Crea plan/b1/otro.md';
    const con = (carpetaBloque) => {
      const { copia, datos } = armar({ instruccion, comandoPrueba: 'npm test', carpetaBloque });
      borrarCopia(copia);
      return [datos.pruebas, datos.otros.toSorted(), datos.fueraDePermitidos.toSorted(), datos.ambiguos.map(({ texto }) => texto), datos.pruebasSinMirar];
    };
    assert.deepEqual(con('plan/b1'), [[], ['plan/b10/nota.md', 'src/ciclo.json'], ['plan/b10/nota.md'], [], 0]);
    // Sin ella dentro del repositorio, todo cuenta.
    assert.deepEqual(con(null), [
      ['plan/b1/salidas/x.test.mjs'], ['plan/b1/reporte.md', 'plan/b10/nota.md'],
      ['plan/b1/otro.md', 'plan/b1/reporte.md', 'plan/b10/nota.md'], ['ciclo.json'], 0,
    ]);
    conPlataforma(t, 'win32');
    assert.deepEqual(con('Plan/B1')[3], []);
    conPlataforma(t, 'linux');
    assert.deepEqual(con('Plan/B1')[3], ['ciclo.json']);
  });

  test('lo sensible no entra aunque se nombre, y queda en omitidos con su ruta', (t) => {
    const sensibles = [
      '.env', '.env.local', '.envrc', 'prod.env', 'llave.pem', 'x/a.KEY', 'x/a.pfx', 'x/a.p12', 'x/a.p8', 'x/a.jks',
      'x/a.keystore', '.npmrc', '.netrc', '.pypirc', 'x/credentials', 'x/credentials.json', '.credentials.json',
      'x/id_rsa', 'x/id_ed25519.pub', 'x/id_dsa', 'x/id_ecdsa', 'x/secrets/y.txt', 'X2/Secrets/y.txt', '.ssh/config.txt',
      '.aws/config.txt', '.gnupg/a.txt', '.credentials/a.txt', 'y/.ENV', 'tests/secrets/s.test.mjs',
    ];
    const normales = [
      'x/env.js', 'x/a.pem.js', 'x/credentials.js', 'x/mis-secrets/y.md', 'x/secrets.md', 'x/npmrc.md', 'x/mid_rsa.md',
      'src/monkey', 'src/micredentials', 'src/config.env.js', 'x/id_rsa_docs/a.md', 'tests/monkey.test.mjs',
    ];
    const { repo, destino, armar } = crearRepo(t, Object.fromEntries([...sensibles, ...normales].map((ruta) => [ruta, 'DATO-PRIVADO\n'])));
    git(repo, ['add', '-A']);
    fs.rmSync(path.join(repo, '.env.local'));
    const { datos, textos } = armar({ instruccion: [...sensibles, ...normales].join(' , ') });
    assert.deepEqual(datos.omitidos.map(({ ruta }) => ruta).sort(), [...sensibles].sort());
    for (const { ruta, motivo } of datos.omitidos) assert.equal(motivo, 'nombre sensible', ruta);
    assert.deepEqual([...textos.keys()].sort(), [...normales].sort());
    assert.equal(fs.readFileSync(path.join(destino, 'material.json'), 'utf8').includes('DATO-PRIVADO'), false);
    assert.deepEqual(datos.omitidos.find(({ ruta }) => ruta === 'tests/secrets/s.test.mjs').prueba, true);
    assert.deepEqual(datos.omitidos.find(({ ruta }) => ruta === '.env').prueba, false);
  });

  test('una carpeta enlazada no entra, apunte adentro, afuera o a una sensible', (t) => {
    const archivos = { 'dentro/y.js': 'normal\n', 'fuera/y.js': 'normal\n', 'privada/y.js': 'normal\n', 'real/y.js': 'REAL\n', 'secrets/y.js': 'DATO-PRIVADO\n' };
    const { raiz, repo, destino, armar } = crearRepo(t, archivos);
    git(repo, ['add', '-A']);
    fs.mkdirSync(path.join(raiz, 'ajena'));
    fs.writeFileSync(path.join(raiz, 'ajena', 'y.js'), 'AJENO\n');
    for (const [enlace, meta] of [['dentro', path.join(repo, 'real')], ['fuera', path.join(raiz, 'ajena')], ['privada', path.join(repo, 'secrets')]]) {
      fs.rmSync(path.join(repo, enlace), { recursive: true });
      enlazarCarpeta(meta, path.join(repo, enlace));
    }
    const { datos } = armar({ instruccion: 'dentro/y.js fuera/y.js privada/y.js real/y.js' });
    assert.deepEqual(datos.otros, ['real/y.js']);
    assert.deepEqual(motivos(datos), {
      'dentro/y.js': 'es un enlace o esta en una carpeta enlazada',
      'fuera/y.js': 'es un enlace o esta en una carpeta enlazada',
      'privada/y.js': 'nombre sensible',
    });
    assert.deepEqual(fs.readdirSync(path.join(destino, 'material')), ['real']);
  });

  test('uno que pasa del tope no se lee, y en una carpeta enlazada dice que es un enlace o sensible', (t) => {
    const grande = 'x'.repeat(TOPE_ARCHIVO + 1);
    const { repo, armar } = crearRepo(t, { 'secrets/y.md': grande, 'real/y.md': grande });
    git(repo, ['add', '-A']);
    enlazarCarpeta(path.join(repo, 'secrets'), path.join(repo, 'privada'));
    enlazarCarpeta(path.join(repo, 'real'), path.join(repo, 'dentro'));
    const sha = git(repo, ['hash-object', '-w', '--stdin'], { input: 'x\n' }).toString().trim();
    const indice = ['privada/y.md', 'dentro/y.md'].map((ruta) => `100644 ${sha} 0\t${ruta}\n`).join('');
    git(repo, ['update-index', '--add', '--index-info'], { input: indice });
    const leer = t.mock.method(fs, 'readFileSync');
    const { datos } = armar({ instruccion: 'privada/y.md dentro/y.md real/y.md' });
    assert.deepEqual(leer.mock.calls.filter(({ arguments: [ruta] }) => String(ruta).endsWith('y.md')), []);
    const porRuta = Object.fromEntries(datos.omitidos.map(({ ruta, motivo, bytes }) => [ruta, [motivo, bytes]]));
    assert.deepEqual(porRuta, {
      'privada/y.md': ['nombre sensible', undefined],
      'dentro/y.md': ['es un enlace o esta en una carpeta enlazada', undefined],
      'real/y.md': ['pasa de 153600 bytes', 153601],
    });
  });

  test('un archivo que es enlace no entra', (t) => {
    const { repo, armar } = crearRepo(t, { 'src/real.js': 'real\n', '.env': 'DATO-PRIVADO\n' });
    const real = fs.realpathSync.native(repo);
    enlazarArchivos(t, [
      [path.join(real, 'src', 'datos.txt'), path.join(real, '.env')],
      [path.join(real, 'src', 'copia.js'), path.join(real, 'src', 'real.js')],
    ]);
    const { datos } = armar({ instruccion: 'src/datos.txt src/copia.js' });
    assert.deepEqual(datos.otros, []);
    assert.deepEqual(motivos(datos), {
      'src/datos.txt': 'nombre sensible',
      'src/copia.js': 'es un enlace o esta en una carpeta enlazada',
    });
  });

  test('un enlace roto se cuenta como enlace', (t) => {
    const { repo, armar } = crearRepo(t, { 'src/roto.js': 'x\n' });
    git(repo, ['add', '-A']);
    const enlace = path.join(repo, 'src', 'roto.js');
    fs.rmSync(enlace);
    // Un junction no pide permisos en Windows; en los demas es un enlace normal.
    fs.symlinkSync(path.join(repo, 'no-existe'), enlace, 'junction');
    assert.deepEqual(motivos(armar({ instruccion: 'src/roto.js' }).datos), { 'src/roto.js': 'es un enlace o esta en una carpeta enlazada' });
  });

  test('si el disco tiene otras mayusculas que git, en Windows entra y en los demas es un enlace', { skip: !ES_WINDOWS }, (t) => {
    const { repo, armar } = crearRepo(t, { 'Docs/g.md': 'guia\n' });
    git(repo, ['add', '-A']);
    fs.renameSync(path.join(repo, 'Docs'), path.join(repo, 'temporal'));
    fs.renameSync(path.join(repo, 'temporal'), path.join(repo, 'docs'));
    assert.deepEqual(armar({ instruccion: 'Docs/g.md' }).datos.otros, ['Docs/g.md']);
    conPlataforma(t, 'linux');
    assert.deepEqual(motivos(armar({ instruccion: 'Docs/g.md' }).datos), {
      'Docs/g.md': 'es un enlace o esta en una carpeta enlazada',
    });
  });

  test('un repositorio anidado, un binario, uno que no es UTF-8 y uno que no se deja leer quedan en omitidos', (t) => {
    const { repo, armar } = crearRepo(t, {
      'src/bin.dat': Buffer.from([65, 0, 66]),
      'src/latino.txt': Buffer.from([0x61, 0xf1, 0x6f]),
      'src/negado.js': 'x\n',
      'src/bien.js': 'x\n',
    });
    fs.mkdirSync(path.join(repo, 'src', 'anidado.git'));
    git(path.join(repo, 'src', 'anidado.git'), ['init', '-q']);
    fs.writeFileSync(path.join(repo, 'src', 'anidado.git', 'a.js'), 'x');
    git(path.join(repo, 'src', 'anidado.git'), ['add', '-A']);
    git(path.join(repo, 'src', 'anidado.git'), ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x']);
    const leer = fs.readFileSync;
    t.mock.method(fs, 'readFileSync', (ruta, ...resto) => {
      if (String(ruta).endsWith('negado.js')) throw Object.assign(new Error('x'), { code: 'EACCES' });
      return leer(ruta, ...resto);
    });
    const { datos } = armar({ instruccion: 'src/bin.dat src/latino.txt src/negado.js src/anidado.git src/bien.js' });
    assert.deepEqual(datos.otros, ['src/bien.js']);
    assert.deepEqual(datos.omitidos, [
      { ruta: 'src/bin.dat', motivo: 'binario', prueba: false, bytes: 3 },
      { ruta: 'src/latino.txt', motivo: 'no es UTF-8', prueba: false, bytes: 3 },
      { ruta: 'src/negado.js', motivo: 'no se pudo leer (EACCES)', prueba: false },
      { ruta: 'src/anidado.git', motivo: 'no es un archivo normal', prueba: false },
    ]);
  });

  test('el tope por archivo es exacto', (t) => {
    assert.equal(TOPE_ARCHIVO, 153600);
    const { armar } = crearRepo(t, { 'src/justo.js': 'a'.repeat(153600), 'src/pasado.js': 'a'.repeat(153601) });
    const { datos } = armar({ instruccion: 'src/justo.js src/pasado.js' });
    assert.deepEqual(datos.archivos.map(({ ruta, bytes }) => [ruta, bytes]), [['src/justo.js', 153600]]);
    assert.deepEqual(datos.omitidos, [{ ruta: 'src/pasado.js', motivo: 'pasa de 153600 bytes', prueba: false, bytes: 153601 }]);
  });

  test('el tope total es exacto y uno que no cabe no impide que entre otro mas chico', (t) => {
    assert.equal(TOPE_TOTAL, 409600);
    const { escribir, armar } = crearRepo(t, {
      'src/1.js': 'a'.repeat(150000),
      'src/2.js': 'a'.repeat(150000),
      'src/3.js': 'a'.repeat(109600),
      'src/4.js': '',
    });
    const instruccion = 'src/1.js src/2.js src/3.js src/4.js';
    const justo = armar({ instruccion });
    assert.deepEqual(justo.datos.otros, ['src/1.js', 'src/2.js', 'src/3.js', 'src/4.js']);
    borrarCopia(justo.copia);
    escribir('src/3.js', 'a'.repeat(109601));
    escribir('src/4.js', 'a'.repeat(109600));
    const { datos } = armar({ instruccion });
    assert.deepEqual(datos.otros, ['src/1.js', 'src/2.js', 'src/4.js']);
    assert.deepEqual(datos.omitidos, [{ ruta: 'src/3.js', motivo: 'no cabe en la foto', prueba: false, bytes: 109601 }]);
  });

  test('uno que no cabe no se llega a leer, y uno que crecio despues de medirlo tampoco entra', (t) => {
    const { armar } = crearRepo(t, { 'src/grande.js': 'a'.repeat(153601), 'src/crece.js': 'a' });
    const leidos = [];
    const leer = fs.readFileSync;
    t.mock.method(fs, 'readFileSync', (ruta, ...resto) => {
      leidos.push(path.basename(String(ruta)));
      return String(ruta).endsWith('crece.js') ? Buffer.alloc(153601, 97) : leer(ruta, ...resto);
    });
    const { datos } = armar({ instruccion: 'src/grande.js src/crece.js' });
    assert.deepEqual(leidos, ['crece.js']);
    assert.deepEqual(datos.otros, []);
    assert.deepEqual(datos.omitidos[1], { ruta: 'src/crece.js', motivo: 'pasa de 153600 bytes', prueba: false, bytes: 153601 });
  });

  test('primero lo que nombra el encargo y despues las pruebas de menor a mayor', (t) => {
    const { armar } = crearRepo(t, {
      'src/a.js': 'a\n',
      'tests/a.test.mjs': 'a'.repeat(30),
      'tests/b.test.mjs': 'a'.repeat(10),
      'tests/c.test.mjs': 'a'.repeat(20),
      'tests/d.test.mjs': 'a'.repeat(40),
    });
    const { datos } = armar({ instruccion: 'src/a.js y tests/d.test.mjs' });
    assert.deepEqual(datos.archivos.map(({ ruta }) => ruta), [
      'tests/d.test.mjs', 'src/a.js', 'tests/b.test.mjs', 'tests/c.test.mjs', 'tests/a.test.mjs',
    ]);
  });

  test('una prueba borrada del disco no cambia el orden de las demas', (t) => {
    const tamanos = { a: 30, b: 0, c: 10, d: 40, e: 20 };
    const { repo, armar } = crearRepo(t, Object.fromEntries(Object.entries(tamanos).map(([n, bytes]) => [`tests/${n}.test.mjs`, 'a'.repeat(bytes)])));
    git(repo, ['add', '-A']);
    fs.rmSync(path.join(repo, 'tests', 'b.test.mjs'));
    const { datos } = armar();
    assert.deepEqual(datos.pruebas, ['c', 'e', 'a', 'd'].map((n) => `tests/${n}.test.mjs`));
    assert.deepEqual(motivos(datos), { 'tests/b.test.mjs': 'no esta en el disco o no se puede leer' });
  });

  test('un archivo cuyo estado no se puede leer queda en omitidos y los demas entran', (t) => {
    const { armar } = crearRepo(t, { 'src/a.js': 'a\n', 'src/negado.js': 'x\n' });
    const real = fs.lstatSync;
    t.mock.method(fs, 'lstatSync', (ruta, ...resto) => {
      if (String(ruta).endsWith('negado.js')) throw fallaCon('EPERM');
      return real(ruta, ...resto);
    });
    const { datos } = armar({ instruccion: 'src/negado.js src/a.js' });
    assert.deepEqual(datos.otros, ['src/a.js']);
    assert.deepEqual(motivos(datos), { 'src/negado.js': 'no esta en el disco o no se puede leer' });
  });

  test('un archivo en conflicto, que git lista varias veces, cuenta una vez', (t) => {
    const { repo, armar } = crearRepo(t, { 'src/a.js': 'a\n', 'tests/a.test.mjs': 'a\n', 'tests/b.test.mjs': 'b\n' });
    const sha = git(repo, ['hash-object', '-w', 'src/a.js']).toString().trim();
    const etapas = ['src/a.js', 'tests/b.test.mjs'].flatMap((ruta) => [1, 2, 3].map((n) => `100644 ${sha} ${n}\t${ruta}\n`));
    git(repo, ['update-index', '--index-info'], { input: etapas.join('') });
    git(repo, ['add', 'tests/a.test.mjs']);
    // Una barra suelta no nombra nada.
    const { datos } = armar({ instruccion: 'cambia a.js / otra cosa', comandoPrueba: 'npm test' });
    assert.deepEqual(datos.otros, ['src/a.js']);
    assert.deepEqual(datos.pruebas, ['tests/a.test.mjs', 'tests/b.test.mjs']);
    assert.deepEqual([datos.ambiguos, datos.omitidos], [[], []]);
    assert.equal(armar({ comandoPrueba: 'node --test tests/a.test.mjs' }).datos.pruebasSinMirar, 1);
  });

  test('git lista primero lo que no sigue: el orden es por nombre', (t) => {
    const { repo, armar } = crearRepo(t, { 'tests/a.test.mjs': 'a\n', 'tests/b.test.mjs': 'b\n' });
    git(repo, ['add', 'tests/a.test.mjs']);
    assert.deepEqual(armar().datos.pruebas, ['tests/a.test.mjs', 'tests/b.test.mjs']);
  });

  test('si git falla, no se puede lanzar o no cabe su lista, lanza sin dejar nada', (t) => {
    const { repo, destino, armar } = crearRepo(t, { 'tests/a.test.mjs': 'a\n' });
    const falla = () => {
      assert.throws(() => armar(), { message: 'no se pudo ejecutar git ls-files' });
      assert.deepEqual(fs.readdirSync(destino), []);
    };
    for (const respuesta of [
      { error: fallaCon('ENOENT'), status: null, stdout: null },
      { error: fallaCon('ENOBUFS'), status: 0, stdout: Buffer.from('tests/a.test.mjs\0') },
    ]) {
      const mock = conSpawnSync(t, () => respuesta);
      falla();
      mock.restore();
      syncBuiltinESMExports();
    }
    fs.rmSync(path.join(repo, '.git'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.git'), 'roto\n');
    falla();
  });

  test('si falla a la mitad, lanza el error y borra lo que ya copio; si no puede, lo dice', (t) => {
    const { destino, armar } = crearRepo(t, { 'src/a.js': 'a\n', 'tests/a.test.mjs': 'a\n' });
    const escribir = fs.writeFileSync;
    t.mock.method(fs, 'writeFileSync', (ruta, ...resto) => {
      if (String(ruta).endsWith('material.json')) throw Object.assign(new Error('disco lleno'), { code: 'ENOSPC' });
      return escribir(ruta, ...resto);
    });
    assert.throws(() => armar({ instruccion: 'src/a.js' }), { message: 'disco lleno' });
    assert.deepEqual(fs.readdirSync(destino), []);
    t.mock.method(fs, 'unlinkSync', () => {
      throw Object.assign(new Error('x'), { code: 'EBUSY' });
    });
    assert.throws(() => armar({ instruccion: 'src/a.js' }), /^Error: disco lleno; quedaron copias: .*a\.js\.txt: EBUSY/);
  });
});

describe('tiempo', () => {
  // Los archivos estan solo en el indice: escribir 20.000 mediria el disco.
  test('20.000 archivos y 200 KB de instruccion, tambien hecha para trabar, tardan menos de 2 segundos', (t) => {
    const { raiz, repo, armar } = crearRepo(t);
    const sha = git(repo, ['hash-object', '-w', '--stdin'], { input: 'x\n' }).toString().trim();
    const indice = Array.from({ length: 20000 }, (_, i) => `100644 ${sha} 0\tcarpeta${i % 200}/m${i}${i % 2 ? '.test.mjs' : '.mjs'}\n`);
    git(repo, ['update-index', '--add', '--index-info'], { input: indice.join('') });
    let inicioGit = process.hrtime.bigint();
    git(repo, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { maxBuffer: 1e8 });
    const msGit = Number(process.hrtime.bigint() - inicioGit) / 1e6;
    const llenar = (parte) => parte.repeat(Math.ceil((200 * 1024) / parte.length));
    const casos = {
      normal: llenar('usa carpeta3/m3.test.mjs y m4.mjs, crea carpeta1/nuevo.js; '),
      puntos: `${llenar('.')}x`,
      barras: `${llenar('/')}x`,
      invertidas: `${llenar('\\')}x`,
      puntoBarra: `${llenar('./')}x`,
      rutaRepetida: `${llenar('carpeta1/m1.test.mjs/')}!`,
      nombreLargo: `carpeta1/${llenar('a')}.js`,
    };
    for (const [nombre, instruccion] of Object.entries(casos)) {
      const destino = path.join(raiz, nombre);
      fs.mkdirSync(destino);
      inicioGit = process.hrtime.bigint();
      const { datos } = armar({
        instruccion,
        destino,
        permitidos: ['src/**', 'carpeta1/*a*a*a*a*b.js'],
        ignorar: ['coverage/**', '**/__pycache__/**'],
        comandoPrueba: 'node --test carpeta1 "carpeta*/**/*.test.mjs"',
      });
      const ms = Number(process.hrtime.bigint() - inicioGit) / 1e6 - msGit;
      assert.equal(datos.omitidos.length >= 10000, true, nombre);
      assert.ok(ms < 2000, `${nombre}: ${ms} ms`);
    }
  });
});

describe('borrarCopia', () => {
  const armarDos = (t) => {
    const entorno = crearRepo(t, { 'src/x/a.js': 'a\n', 'tests/a.test.mjs': 'a\n' });
    return { ...entorno, copia: entorno.armar({ instruccion: 'src/x/a.js' }).copia };
  };

  test('borra lo que creo y deja material.json; repetir no falla', (t) => {
    const { destino, copia } = armarDos(t);
    assert.deepEqual(borrarCopia(copia), { errores: [], ajenas: [] });
    assert.deepEqual(fs.readdirSync(destino), ['material.json']);
    assert.deepEqual(borrarCopia(copia), { errores: [], ajenas: [] });
  });

  test('un archivo ajeno se queda, con su carpeta', (t) => {
    const { destino, copia } = armarDos(t);
    const ajeno = path.join(destino, 'material', 'src', 'ajeno.txt');
    fs.writeFileSync(ajeno, 'ajeno');
    assert.deepEqual(borrarCopia(copia), {
      errores: [],
      ajenas: [path.join(destino, 'material', 'src'), path.join(destino, 'material')],
    });
    assert.equal(fs.readFileSync(ajeno, 'utf8'), 'ajeno');
    assert.deepEqual(fs.readdirSync(path.join(destino, 'material')), ['src']);
    assert.deepEqual(fs.readdirSync(path.join(destino, 'material', 'src')), ['ajeno.txt']);
  });

  test('no sigue una carpeta cambiada por un enlace, y borra lo demas', (t) => {
    const { raiz, destino, copia } = armarDos(t);
    const meta = path.join(raiz, 'meta');
    fs.mkdirSync(path.join(meta, 'x'), { recursive: true });
    fs.writeFileSync(path.join(meta, 'x', 'a.js.txt'), 'de otro');
    const enlace = path.join(destino, 'material', 'src');
    fs.rmSync(enlace, { recursive: true });
    enlazarCarpeta(meta, enlace);
    assert.deepEqual(borrarCopia(copia), {
      errores: [`${enlace}: ya no es una carpeta normal`],
      ajenas: [path.join(destino, 'material')],
    });
    assert.equal(fs.readFileSync(path.join(meta, 'x', 'a.js.txt'), 'utf8'), 'de otro');
    assert.deepEqual(fs.readdirSync(path.join(destino, 'material')), ['src']);
  });

  test('una carpeta vecina que empieza igual que la cambiada por un enlace si se borra', (t) => {
    const { raiz, destino, armar } = crearRepo(t, { 'src/a.js': 'a\n', 'src-x/b.js': 'b\n' });
    const { copia } = armar({ instruccion: 'src/a.js src-x/b.js' });
    const enlace = path.join(destino, 'material', 'src');
    fs.mkdirSync(path.join(raiz, 'meta'));
    fs.rmSync(enlace, { recursive: true });
    enlazarCarpeta(path.join(raiz, 'meta'), enlace);
    borrarCopia(copia);
    assert.deepEqual(fs.readdirSync(path.join(destino, 'material')), ['src']);
  });

  test('si material/ entera es un enlace, no toca nada', (t) => {
    const { raiz, destino, copia } = armarDos(t);
    const meta = path.join(raiz, 'meta');
    fs.renameSync(path.join(destino, 'material'), meta);
    enlazarCarpeta(meta, path.join(destino, 'material'));
    const { errores } = borrarCopia(copia);
    assert.deepEqual(errores, [`${path.join(destino, 'material')}: ya no es una carpeta normal`]);
    assert.equal(fs.existsSync(path.join(meta, 'src', 'x', 'a.js.txt')), true);
    assert.equal(fs.existsSync(path.join(meta, 'tests', 'a.test.mjs.txt')), true);
  });

  test('un archivo cambiado por una carpeta, y uno o una carpeta que no se dejan borrar, van en errores', (t) => {
    const { destino, copia } = armarDos(t);
    const [primero, segundo] = [path.join(destino, 'material', 'src', 'x', 'a.js.txt'), path.join(destino, 'material', 'tests', 'a.test.mjs.txt')];
    fs.rmSync(primero);
    fs.mkdirSync(primero);
    const negar = (codigo) => () => {
      throw Object.assign(new Error('x'), { code: codigo });
    };
    t.mock.method(fs, 'unlinkSync', negar('EPERM'));
    t.mock.method(fs, 'rmdirSync', negar('EBUSY'));
    const { errores, ajenas } = borrarCopia(copia);
    assert.deepEqual(errores.slice(0, 2), [`${primero}: ya no es un archivo normal`, `${segundo}: EPERM`]);
    assert.deepEqual(errores.slice(2), copia.carpetas.toReversed().map((carpeta) => `${carpeta}: EBUSY`));
    assert.deepEqual(ajenas, []);
  });
});

describe('borrarCopia con algo que no se deja leer o borrar', () => {
  // `src/x` y `tests` con un archivo cada una. `fallas` va por el nombre: { metodo: [final, codigo] }.
  const preparar = (t, fallas) => {
    const { destino, armar } = crearRepo(t, { 'src/x/a.js': 'a\n', 'tests/a.test.mjs': 'a\n' });
    const { copia } = armar({ instruccion: 'src/x/a.js' });
    for (const [metodo, [final, codigo]] of Object.entries(fallas)) {
      const real = fs[metodo];
      t.mock.method(fs, metodo, (ruta, ...resto) => {
        if (String(ruta).endsWith(final)) throw fallaCon(codigo);
        return real(ruta, ...resto);
      });
    }
    const en = (...partes) => path.join(destino, 'material', ...partes);
    return { copia, en };
  };

  test('un archivo cuyo estado no se puede leer va en errores, y su carpeta no es ajena', (t) => {
    const { copia, en } = preparar(t, { lstatSync: ['a.js.txt', 'EPERM'] });
    assert.deepEqual(borrarCopia(copia), { errores: [`${en('src', 'x', 'a.js.txt')}: EPERM`], ajenas: [] });
    assert.equal(fs.existsSync(en('src', 'x', 'a.js.txt')), true);
    assert.deepEqual(fs.readdirSync(en()), ['src']);
  });

  test('una carpeta cuyo estado no se puede leer no se toca, y va en errores', (t) => {
    const { copia, en } = preparar(t, { lstatSync: [`${path.sep}x`, 'EPERM'] });
    assert.deepEqual(borrarCopia(copia), { errores: [`${en('src', 'x')}: EPERM`], ajenas: [] });
    assert.equal(fs.existsSync(en('src', 'x', 'a.js.txt')), true);
    assert.deepEqual(fs.readdirSync(en()), ['src']);
  });

  test('un archivo que no se deja borrar no hace ajena a su carpeta; algo ajeno a su lado, si', (t) => {
    const { copia, en } = preparar(t, { unlinkSync: ['a.js.txt', 'EBUSY'] });
    const errores = [`${en('src', 'x', 'a.js.txt')}: EBUSY`];
    assert.deepEqual(borrarCopia(copia), { errores, ajenas: [] });
    fs.writeFileSync(en('src', 'x', 'ajeno.txt'), 'ajeno');
    assert.deepEqual(borrarCopia(copia), { errores, ajenas: [en('src', 'x'), en('src'), en()] });
  });

  test('una carpeta que no se deja listar va en errores', (t) => {
    const { copia, en } = preparar(t, { unlinkSync: ['a.js.txt', 'EBUSY'], readdirSync: [`${path.sep}x`, 'EACCES'] });
    assert.deepEqual(borrarCopia(copia), {
      errores: [`${en('src', 'x', 'a.js.txt')}: EBUSY`, `${en('src', 'x')}: EACCES`],
      ajenas: [],
    });
  });
});

describe('separarListas', () => {
  const base = { accion: 'continuar', causa: 'x' };

  test('una lista que falta cuenta como vacia y el resto queda en base', () => {
    assert.deepEqual(separarListas(base), { ok: true, base, listas: { revisadas: [], choques: [], rutas: [] } });
    const rutas = [{ ruta: 'a.js', seCambia: false }, { ruta: 'b.js', seCambia: true, cita: '' }];
    const choques = [{ archivo: 'a', cita: '', pide: '', porque: 'p' }];
    assert.deepEqual(separarListas({ ...base, rutas, choques }), { ok: true, base, listas: { revisadas: [], choques, rutas } });
  });

  test('una lista o una entrada mal formada no vale, tambien si es la segunda', () => {
    const revisada = { archivo: 'a', cita: 'c', exige: 'e' };
    const choque = { archivo: 'a', cita: 'c', pide: 'p', porque: 'q' };
    for (const [veredicto, motivo] of [
      [null, 'debe ser un objeto'],
      [{ revisadas: null }, 'revisadas debe ser un arreglo'],
      [{ choques: {} }, 'choques debe ser un arreglo'],
      [{ rutas: 'a' }, 'rutas debe ser un arreglo'],
      [{ revisadas: [revisada, 'a'] }, 'revisadas[1] debe ser un objeto'],
      [{ revisadas: [revisada, { ...revisada, otro: 1 }] }, 'revisadas[1]: campo no permitido: otro'],
      [{ revisadas: [{ ...revisada, archivo: ' ' }] }, 'revisadas[0].archivo falta o no vale'],
      [{ revisadas: [{ archivo: 'a', exige: 'e' }] }, 'revisadas[0].cita falta o no vale'],
      [{ revisadas: [{ ...revisada, exige: '' }] }, 'revisadas[0].exige falta o no vale'],
      [{ choques: [{ ...choque, archivo: 5 }] }, 'choques[0].archivo falta o no vale'],
      [{ choques: [{ ...choque, cita: null }] }, 'choques[0].cita falta o no vale'],
      [{ choques: [{ ...choque, pide: undefined }] }, 'choques[0].pide falta o no vale'],
      [{ choques: [{ ...choque, porque: '' }] }, 'choques[0].porque falta o no vale'],
      [{ rutas: [{ ruta: '', seCambia: true }] }, 'rutas[0].ruta falta o no vale'],
      [{ rutas: [{ ruta: 'a', seCambia: 'si' }] }, 'rutas[0].seCambia falta o no vale'],
      [{ rutas: [{ ruta: 'a', seCambia: true, cita: 3 }] }, 'rutas[0].cita falta o no vale'],
    ]) {
      assert.deepEqual(separarListas(veredicto), { ok: false, motivo }, motivo);
    }
  });
});

describe('decidirRevisionPrevia', () => {
  const PRUEBA_A = 'test("a", () => {\r\n  igual(botones.length,\r\n    4);\r\n});\r\n';
  const TEXTOS = {
    'tests/a.test.mjs': PRUEBA_A,
    'tests/b.test.mjs': 'igual(titulo, "Pagos del mes");\n',
    'tests/c.test.mjs': 'igual(ancho, 320, "ancho fijo");\n',
    'docs/reglas.txt': 'Todo titulo lleva mayuscula inicial.\n',
  };
  const CITA = { a: 'igual(botones.length, 4)', b: 'igual(titulo, "Pagos del mes")', c: 'igual(ancho, 320, "ancho fijo")' };
  const revisada = (letra, extra = {}) => ({ archivo: `tests/${letra}.test.mjs`, cita: CITA[letra], exige: 'x', ...extra });
  const TRES = [revisada('a'), revisada('b'), revisada('c')];
  const choque = (extra = {}) => ({
    archivo: 'tests/a.test.mjs', cita: CITA.a, pide: 'Agrega un quinto boton', porque: 'espera 4 y habra 5', ...extra,
  });

  function decidir({ accion = 'continuar', revisadas = TRES, choques = [], rutas = [], fuera = [], textos = TEXTOS, foto = {}, enDisco, extra = {} } = {}) {
    const { permitidos, ignorar } = { permitidos: ['src/**'], ignorar: ['informes/**'], ...extra };
    return decidirRevisionPrevia({
      accion,
      listas: { revisadas, choques, rutas },
      material: {
        datos: { pruebas: Object.keys(textos).filter((ruta) => ruta.includes('.test.')), fueraDePermitidos: fuera },
        textos: new Map(Object.entries(textos)),
        permitidos,
        pruebasVerificador: 'tests/verif',
        ignorar,
        carpetaBloque: 'plan/b1',
        bases: ['C:/casos/repo'],
        leer: (texto) => leerRuta(texto, { bases: ['C:/casos/repo'], globs: [...permitidos, ...ignorar], enDisco }),
        ignoradaPorGit: () => false,
        ...extra,
      },
      textosFoto: new Map(Object.entries({
        'instruccion.md': 'Agrega un quinto\nboton a la barra. Cambia config/menu.json.\n',
        'criterios.md': '- C1: La barra muestra cinco botones.\n',
        'ciclo.json': '{ "permitidos": ["src/**"] }',
        ...foto,
      })),
    });
  }
  const SIGUE = { valido: true, accion: 'continuar', choques: [], sinComprobar: [] };

  test('todo revisado y citado: continuar', () => {
    assert.deepEqual(decidir(), SIGUE);
  });

  test('faltan pruebas: no vale y dice cuales', () => {
    const casos = [
      ['la segunda', [revisada('a'), revisada('c')], 'falta revisar tests/b.test.mjs'],
      ['la ultima', [revisada('a'), revisada('b')], 'falta revisar tests/c.test.mjs'],
      ['una repetida', [revisada('a'), revisada('a'), revisada('b')], 'falta revisar tests/c.test.mjs'],
      ['ninguna', [], 'falta revisar tests/a.test.mjs, tests/b.test.mjs, tests/c.test.mjs'],
      [
        'una inventada',
        [revisada('a'), revisada('b'), { archivo: 'tests/z.test.mjs', cita: CITA.a, exige: 'x' }],
        'falta revisar tests/c.test.mjs; la cita no aparece en tests/z.test.mjs',
      ],
      ['citada de otra', [revisada('a'), revisada('b'), revisada('c', { cita: CITA.b })], 'la cita no aparece en tests/c.test.mjs'],
      ['repetida con una cita mala', [...TRES, revisada('a', { cita: 'igual(botones, 9)' })], 'la cita no aparece en tests/a.test.mjs'],
    ];
    for (const [nombre, revisadas, motivo] of casos) {
      assert.deepEqual(decidir({ revisadas }), { valido: false, motivo, choques: [], sinComprobar: [] }, nombre);
    }
  });

  test('el motivo nombra las primeras cinco y cuantas mas', () => {
    const muchas = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`t/${i + 1}.test.mjs`, PRUEBA_A]));
    const cinco = 't/1.test.mjs, t/2.test.mjs, t/3.test.mjs, t/4.test.mjs, t/5.test.mjs';
    assert.equal(decidir({ textos: muchas(5), revisadas: [] }).motivo, `falta revisar ${cinco}`);
    assert.equal(decidir({ textos: muchas(7), revisadas: [] }).motivo, `falta revisar ${cinco} y 2 mas`);
  });

  test('falta una ruta de fueraDePermitidos: no vale; con todas, tambien escritas de otra forma, si', () => {
    const fuera = ['config/menu.json', 'docs/', 'docs/notas.txt'];
    const ruta = (nombre) => ({ ruta: nombre, seCambia: false });
    assert.equal(decidir({ fuera, rutas: [ruta('config/menu.json')] }).motivo, 'falta revisar docs/, docs/notas.txt');
    for (const formas of [
      ['config/menu.json', 'docs/', 'docs/notas.txt'],
      ['config\\menu.json', 'docs', 'docs/notas.txt'],
      ['./config/menu.json', 'docs//', './docs/notas.txt'],
      ['C:/casos/repo/config/menu.json', 'C:\\casos\\repo\\docs\\', 'docs/notas.txt'],
    ]) {
      assert.deepEqual(decidir({ fuera, rutas: formas.map(ruta) }), SIGUE, formas.join(' '));
    }
  });

  test('una prueba escrita como la copia no cuenta como revisada, ni se confunde con una de material/', () => {
    const textos = { 'x.test.mjs': PRUEBA_A, 'material/x.test.mjs': TEXTOS['tests/b.test.mjs'] };
    const con = (propia, deMaterial) =>
      decidir({ textos, revisadas: [{ archivo: propia, cita: CITA.a, exige: 'x' }, { archivo: deMaterial, cita: CITA.b, exige: 'x' }] });
    assert.deepEqual(con('x.test.mjs', 'material/x.test.mjs'), SIGUE);
    assert.equal(con('x.test.mjs', 'material/material/x.test.mjs.txt').motivo, 'falta revisar material/x.test.mjs; la cita no aparece en material/material/x.test.mjs.txt');
    assert.equal(con('material/x.test.mjs', 'material/x.test.mjs').motivo, 'falta revisar x.test.mjs; la cita no aparece en material/x.test.mjs');
  });

  test('una prueba con menos de 12 caracteres se da por revisada con su entrada; con 12 exige la cita', () => {
    const con = (texto, revisadas) => decidir({ textos: { 't/a.test.mjs': texto }, revisadas });
    const entrada = [{ archivo: 't/a.test.mjs', cita: 'nada que citar', exige: 'x' }];
    // Con los blancos juntos: 11 y 12.
    assert.deepEqual(con('igual(1,  12\n', entrada), SIGUE);
    assert.equal(con('igual(1, 12)\n', entrada).motivo, 'la cita no aparece en t/a.test.mjs');
    assert.equal(con('', []).motivo, 'falta revisar t/a.test.mjs');
  });

  test('un choque comprobado frena aunque el modelo diga continuar y falten entradas', () => {
    for (const [nombre, c] of [
      ['tal cual', choque()],
      ['cita con otros saltos', choque({ cita: 'igual(botones.length,\n4);' })],
      ['pide de los criterios', choque({ pide: 'La barra muestra cinco botones' })],
      ['cita de 12', choque({ cita: 'botones.leng' })],
      ['pide de 12', choque({ pide: 'Agrega un qu' })],
      ['archivo con su ruta absoluta', choque({ archivo: 'C:\\casos\\repo\\tests\\a.test.mjs' })],
    ]) {
      assert.deepEqual(
        decidir({ choques: [c], revisadas: [] }),
        { valido: true, accion: 'avisar', choques: [{ ...c, archivo: 'tests/a.test.mjs' }], sinComprobar: [] },
        nombre,
      );
    }
    const conCiclo = choque({ archivo: 'ciclo.json', cita: '"permitidos": ["src/**"]' });
    assert.deepEqual(decidir({ choques: [conCiclo] }).choques, [conCiclo]);
  });

  test('un choque sin comprobar no frena, pero queda anotado, tambien si el veredicto no vale', () => {
    for (const [nombre, c] of [
      ['cita de 11', choque({ cita: 'botones.len' })],
      ['cita de 12 con un blanco repetido', choque({ cita: 'igual(  boto' })],
      ['pide de 11', choque({ pide: 'Agrega un q' })],
      ['cita de otro archivo', choque({ cita: CITA.b })],
      ['pide que no esta en el encargo', choque({ pide: CITA.a })],
      ['archivo que no esta en la foto', choque({ archivo: 'tests/z.test.mjs' })],
      ['archivo escrito como la copia', choque({ archivo: 'material/tests/a.test.mjs.txt' })],
    ]) {
      assert.deepEqual(decidir({ choques: [c] }), { ...SIGUE, sinComprobar: [c] }, nombre);
      assert.deepEqual(decidir({ choques: [c], revisadas: TRES.slice(1) }).sinComprobar, [c], nombre);
    }
    const bueno = choque();
    const malo = choque({ cita: CITA.c });
    assert.deepEqual(decidir({ choques: [malo, bueno] }), { valido: true, accion: 'avisar', choques: [bueno], sinComprobar: [malo] });
  });

  test('una ruta que se cambia, sin permitir y con su cita, frena', () => {
    const porque = 'la tarea obliga a cambiarlo y permitidos no lo cubre';
    const ruta = (extra = {}) => ({ ruta: 'config/menu.json', seCambia: true, cita: 'Cambia config/menu.json', ...extra });
    const fuera = ['config/menu.json'];
    const frena = (archivo, cita) => ({ valido: true, accion: 'avisar', choques: [{ archivo, cita, porque }], sinComprobar: [] });
    assert.deepEqual(decidir({ fuera, rutas: [ruta()] }), frena('config/menu.json', 'Cambia config/menu.json'));
    // La cita puede venir de los criterios, de otro archivo de la foto o de una prueba.
    for (const cita of ['La barra muestra cinco', '"permitidos": [', CITA.b]) {
      assert.deepEqual(decidir({ fuera, rutas: [ruta({ cita })] }), frena('config/menu.json', cita), cita);
    }
    // Una que no estaba en la lista, y una carpeta sin su barra.
    assert.deepEqual(decidir({ rutas: [ruta({ ruta: 'ayuda/x.txt' })] }).choques[0].archivo, 'ayuda/x.txt');
    assert.deepEqual(decidir({ fuera: ['config/'], rutas: [ruta({ ruta: 'config' })], enDisco: () => true }).choques[0].archivo, 'config/');
    // Repetida: basta con que una diga que se cambia.
    assert.equal(decidir({ fuera, rutas: [ruta(), ruta({ seCambia: false })] }).accion, 'avisar');
  });

  test('una ruta sin cita comprobada, permitida o que no se cambia no frena', () => {
    const porque = 'la tarea obliga a cambiarlo y permitidos no lo cubre';
    const fuera = ['config/menu.json'];
    const con = (extra) => decidir({ fuera, rutas: [{ ruta: 'config/menu.json', seCambia: true, ...extra }] });
    assert.deepEqual(con({}), { ...SIGUE, sinComprobar: [{ archivo: 'config/menu.json', porque }] });
    const inventada = 'esto no lo dice nadie';
    assert.deepEqual(con({ cita: inventada }), { ...SIGUE, sinComprobar: [{ archivo: 'config/menu.json', cita: inventada, porque }] });
    assert.deepEqual(con({ seCambia: false, cita: 'Cambia config/menu.json' }), SIGUE);
    for (const ruta of ['src/a.js', 'src/', 'src/nuevo/', 'src/notas.txt', 'C:/casos/repo/src/a.js']) {
      assert.deepEqual(decidir({ rutas: [{ ruta, seCambia: true, cita: 'Cambia config/menu.json' }] }), SIGUE, ruta);
    }
  });

  test('la raiz y una carpeta deciden igual, se escriban como se escriban', () => {
    const cita = 'Cambia config/menu.json';
    const con = (ruta, permitidos, enDisco) => {
      const { choques } = decidir({ rutas: [{ ruta, seCambia: true, cita }], enDisco, extra: { permitidos } });
      return choques.map(({ archivo }) => archivo);
    };
    const absolutas = (final) => ['C:/casos/repo', 'c:/casos/repo', 'C:\\casos\\repo', 'C:/casos//repo'].flatMap((base) =>
      ['', '/', '\\', '//', '/.'].map((fin) => `${base}${final}${fin}`));
    for (const ruta of ['.', './', '.\\', './/', 'src/..', 'src/../', ...absolutas('')]) {
      assert.deepEqual([con(ruta, ['**']), con(ruta, ['src/**'])], [[], ['.']], ruta);
    }
    for (const ruta of ['src', 'src/', 'src\\', 'src//', './src', './src/', '.\\src\\', 'src/.', 'src/x/..', ...absolutas('/src'), ...absolutas('\\src')]) {
      assert.deepEqual([con(ruta, ['**']), con(ruta, ['src/**']), con(ruta, ['./src/**'])], [[], [], []], ruta);
    }
    // Sin permitir, y una carpeta que aun no existe ni nombra un glob: solo la barra dice que lo es.
    for (const ruta of ['docs', 'docs/', 'docs\\', 'C:/casos/repo/docs//']) {
      const existe = con(ruta, ['src/**'], () => true);
      assert.deepEqual([con(ruta, ['**']), existe], [[], ['docs/']], ruta);
    }
    assert.deepEqual([con('docs', ['src/**']), con('docs/', ['src/**'])], [['docs'], ['docs/']]);
    assert.deepEqual([con('docs/.', ['src/**']), con('docs/x/..', ['src/**'])], [['docs/'], ['docs/']]);
    // Dentro del repositorio, aunque empiecen como las de fuera; y una vacia no deja pasar nada.
    for (const ruta of ['~temp/x.md', '..docs/x', '$HOME/x', '%TEMP%/x.md', 'docs/D:x']) assert.deepEqual(con(ruta, ['src/**']), [ruta]);
    assert.deepEqual([con('./~/x', ['src/**']), con('src/../D:x', ['src/**'])], [['~/x'], ['D:x']]);
    assert.deepEqual([con('', ['src/**']), con(' ', ['src/**'])], [['.'], [' ']]);
    assert.equal(decidir({ fuera: ['docs/g.md'], rutas: ['', ' '].map((ruta) => ({ ruta, seCambia: false })) }).motivo, 'falta revisar docs/g.md');
    assert.deepEqual([con('informes', []), con('informes/', [])], [[], []]);
    // La raiz del disco no es la del repositorio.
    for (const ruta of ['/', '//', 'C:/', 'C:\\', 'C:', 'd:', '~/', '~', '../', '..']) assert.deepEqual(con(ruta, ['src/**']), [], ruta);
  });

  test('de una ruta fuera del repositorio no se mira el disco', () => {
    const cita = 'Cambia config/menu.json';
    const miradas = [];
    const enDisco = (ruta) => { miradas.push(ruta); return true; };
    const fuera = ['/', '/tmp', '/tmp/', 'C:/', 'D:\\otra', '~/', '~/x', '..', '../', '../hermano', 'src/../../hermano/', 'C:/casos/otro',
      'D:notas.txt', 'C:temp/x.txt', '\\\\servidor\\recurso', '//servidor/x', '/c/casos/x', 'D:temp/../x.txt', 'D:temp/..', 'C:/../x', '~/../x', '~/..'];
    const con = (rutas) => decidir({ rutas: rutas.map((ruta) => ({ ruta, seCambia: true, cita })), enDisco, revisadas: [] });
    const { choques, sinComprobar } = con(fuera);
    assert.deepEqual([choques, sinComprobar.length, miradas], [[], fuera.length, []]);
    // Ni da por vista la del repositorio que queda al quitar el `..`.
    for (const [ruta, pedida] of [['D:temp/../x.txt', 'x.txt'], ['~/../x.txt', 'x.txt'], ['~/../~x/a.md', '~x/a.md']]) {
      assert.equal(decidir({ fuera: [pedida], rutas: [{ ruta, seCambia: false }] }).motivo, `falta revisar ${pedida}`, ruta);
    }
    con(['..docs/x', 'C:/casos/repo/docs']);
    assert.deepEqual(miradas, ['..docs/x', 'docs']);
  });

  test('una ruta que permitidos no controla no frena y queda en sinComprobar con su motivo', () => {
    const cita = 'Cambia config/menu.json';
    const con = (ruta, ignorada = false) =>
      decidir({ rutas: [{ ruta, seCambia: true, cita }], extra: { ignoradaPorGit: () => ignorada } });
    for (const [ruta, archivo, motivo] of [
      ['C:/otra/informe.md', 'C:/otra/informe.md', 'queda fuera del repositorio'],
      ['d:\\otra\\informe.md', 'd:/otra/informe.md', 'queda fuera del repositorio'],
      ['/tmp/informe.md', '/tmp/informe.md', 'queda fuera del repositorio'],
      ['~/informe.md', '~/informe.md', 'queda fuera del repositorio'],
      ['../fuera.md', '../fuera.md', 'queda fuera del repositorio'],
      ['D:notas.txt', 'D:notas.txt', 'queda fuera del repositorio'],
      ['c:temp\\x.txt', 'c:temp/x.txt', 'queda fuera del repositorio'],
      ['D:temp\\..\\x.txt', 'D:temp/../x.txt', 'queda fuera del repositorio'],
      ['~/../x.md', '~/../x.md', 'queda fuera del repositorio'],
      ['..', '..', 'queda fuera del repositorio'],
      ['src/../../fuera.md', '../fuera.md', 'queda fuera del repositorio'],
      ['C:/casos/repo/../fuera.md', 'C:/casos/fuera.md', 'queda fuera del repositorio'],
      ['informes/x.md', 'informes/x.md', 'la cubre ignorar'],
      ['plan/b1/reporte.md', 'plan/b1/reporte.md', 'es de la carpeta del bloque'],
      ['C:/casos/repo/plan/b1/', 'plan/b1/', 'es de la carpeta del bloque'],
      ['tests/verif', 'tests/verif', 'es de pruebasVerificador'],
      ['./tests/verif/a.test.mjs', 'tests/verif/a.test.mjs', 'es de pruebasVerificador'],
    ]) {
      assert.deepEqual(con(ruta), { ...SIGUE, sinComprobar: [{ archivo, cita, porque: `permitidos no la controla: ${motivo}` }] }, ruta);
    }
    assert.deepEqual(con('dist/app.js', true), {
      ...SIGUE,
      sinComprobar: [{ archivo: 'dist/app.js', cita, porque: 'permitidos no la controla: git la ignora' }],
    });
    // Las que si controla, tambien nuevas, y las que solo se parecen a las de arriba.
    for (const [ruta, archivo] of [
      ['config/nuevo.json', 'config/nuevo.json'],
      ['C:/casos/repo/config/nuevo.json', 'config/nuevo.json'],
      ['C:/casos/repo//config/nuevo.json', 'config/nuevo.json'],
      ['src/../docs/x.md', 'docs/x.md'],
      ['..config/x.md', '..config/x.md'],
      ['~x/a.md', '~x/a.md'],
      ['ab:/x.md', 'ab:/x.md'],
      ['plan/b10/x.md', 'plan/b10/x.md'],
      ['plan/otro.md', 'plan/otro.md'],
      ['tests/verificar.mjs', 'tests/verificar.mjs'],
      ['informes2/x.md', 'informes2/x.md'],
    ]) {
      const { accion, choques } = con(ruta);
      assert.deepEqual([accion, choques.map((c) => c.archivo)], ['avisar', [archivo]], ruta);
    }
  });

  test('las mayusculas de la carpeta del bloque no cuentan en Windows y si en los demas; sin carpeta, frena', (t) => {
    const con = (carpetaBloque) => {
      const rutas = [{ ruta: 'Plan/B1/x.md', seCambia: true, cita: 'Cambia config/menu.json' }];
      return decidir({ rutas, extra: { carpetaBloque } }).accion;
    };
    conPlataforma(t, 'win32');
    assert.deepEqual(['plan/b1', 'PLAN/b1', null].map(con), ['continuar', 'continuar', 'avisar']);
    conPlataforma(t, 'linux');
    assert.deepEqual(['plan/b1', 'Plan/B1'].map(con), ['avisar', 'continuar']);
  });

  test('un archivo nuevo terminado en .txt no se confunde con otro sin .txt que tambien se nombra', () => {
    const rutas = ['docs/x', 'docs/x.txt'].map((ruta) => ({ ruta, seCambia: false }));
    assert.deepEqual(decidir({ fuera: ['docs/x', 'docs/x.txt'], rutas }), SIGUE);
  });

  test('la que no controla no tapa a otra que si frena, y con avisar del modelo se avisa igual', () => {
    const cita = 'Cambia config/menu.json';
    const rutas = ['../fuera.md', 'config/menu.json'].map((ruta) => ({ ruta, seCambia: true, cita }));
    const res = decidir({ rutas });
    assert.equal(res.accion, 'avisar');
    assert.deepEqual([res.choques, res.sinComprobar].map((lista) => lista.map(({ archivo }) => archivo)), [['config/menu.json'], ['../fuera.md']]);
    assert.equal(decidir({ accion: 'avisar', rutas: rutas.slice(0, 1) }).accion, 'avisar');
  });

  test('avisar se aplica aunque las listas esten vacias', () => {
    assert.deepEqual(decidir({ accion: 'avisar', revisadas: [], fuera: ['docs/'] }), {
      valido: true, accion: 'avisar', choques: [], sinComprobar: [],
    });
  });

  test('si el material trae un archivo que se llama como uno de la foto, vale la cita de cualquiera', () => {
    const textos = { 'criterios.md': 'Reglas propias del repositorio.\n' };
    for (const cita of ['Reglas propias del repositorio', 'La barra muestra cinco botones']) {
      assert.equal(decidir({ textos, revisadas: [], choques: [choque({ archivo: 'criterios.md', cita })] }).accion, 'avisar', cita);
    }
  });
});

describe('lineas del log', () => {
  test('describirChoques deja cada choque en una linea', () => {
    assert.equal(describirChoques([{ archivo: 'a.js', porque: 'uno\n  dos' }, { archivo: 'b.js', porque: 'tres' }]), 'a.js: uno dos; b.js: tres');
  });

  test('describirMaterial cuenta lo que entro y nombra lo que no', () => {
    const datos = { pruebas: ['a', 'b'], otros: ['c'], pruebasSinMirar: 3, omitidos: [], ambiguos: [] };
    assert.equal(describirMaterial(datos), 'material: 2 pruebas y 1 archivos; comandoPrueba no corre otras 3 pruebas; sin revisar 0');
    assert.equal(
      describirMaterial({ ...datos, omitidos: [{ ruta: 'x.pem', motivo: 'nombre sensible' }], ambiguos: [{ texto: 'i.js', candidatas: ['a/i.js', 'b/i.js'] }] }),
      'material: 2 pruebas y 1 archivos; comandoPrueba no corre otras 3 pruebas; sin revisar 2: x.pem (nombre sensible), i.js (nombra 2 archivos)',
    );
  });
});
