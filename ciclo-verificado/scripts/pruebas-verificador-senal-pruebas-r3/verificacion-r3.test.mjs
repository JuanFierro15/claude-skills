// Verificacion independiente (r3) del bloque issue-45-git-limpio: la señal
// pruebaCambiada compara con un git sin configuracion. Valores esperados
// escritos a mano, no calculados con el codigo del producto.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { compararLineasConHead, detectarSenales } from '../lib/senales.mjs';

function gitEn(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function crearRepo(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-r3-'));
  t.after(() => {
    fs.rmSync(raiz, { recursive: true, force: true });
  });
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  gitEn(repo, ['init']);
  gitEn(repo, ['config', 'user.name', 'Verificador']);
  gitEn(repo, ['config', 'user.email', 'verificador@example.com']);
  gitEn(repo, ['config', 'core.autocrlf', 'false']);
  return repo;
}

function escribir(repo, rutaRel, contenido) {
  const destino = path.join(repo, rutaRel);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, contenido);
}

function confirmar(repo) {
  gitEn(repo, ['add', '-A']);
  gitEn(repo, ['commit', '-m', 'inicial']);
}

function detectar(repo) {
  return detectarSenales({ repo, rutaExcluidaBloque: null, ignorar: [] });
}

// Token partido para que este archivo nunca empiece una linea con fit(
const FOCO = "f" + "it('foco', () => {});";

const AJUSTES = [
  ['diff.algorithm', 'histogram'],
  ['diff.indentHeuristic', 'false'],
  ['diff.interHunkContext', '10'],
  ['diff.context', '10'],
  ['diff.external', '/no/existe/comando-diff'],
  ['diff.noprefix', 'true'],
  ['color.ui', 'always'],
];

const CONTENIDO_CONFIG = [
  '[diff]',
  '  algorithm = histogram',
  '  indentHeuristic = false',
  '  interHunkContext = 10',
  '  context = 10',
  '  external = /no/existe/comando-diff',
  '  noprefix = true',
  '[color]',
  '  ui = always',
  '',
].join('\n');

test('V-C1: la comparacion da lo mismo sin nada y con cada entorno GIT_* sucio', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/cercanos.spec.ts', 'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\nconst e = 5;\nconst f = 6;\nconst g = 7;\n');
  escribir(repo, 'tests/agregada.spec.ts', 'const base = 1;\nconst otro = 2;\nconst fin = 3;\n');
  escribir(repo, 'tests/beforeeach.spec.ts', 'beforeEach(() => {\n  a();\n});\nbeforeEach(() => {\n  a();\n});\n');
  confirmar(repo);

  escribir(repo, 'tests/cercanos.spec.ts', 'const a = 1;\nconst b = 20;\nconst c = 3;\nconst d = 4;\nconst e = 5;\nconst f = 60;\nconst g = 7;\n');
  escribir(repo, 'tests/agregada.spec.ts', 'const base = 10;\nconst otro = 2;\nconst fin = 3;\ntest("nueva", () => {\n  expect(1).toBe(1);\n});\n');
  escribir(repo, 'tests/beforeeach.spec.ts', '  a();\nbeforeEach(() => {\n  a();\n});\n');

  const esperadas = [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/agregada.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const base = 1; | ahora: const base = 10;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/beforeeach.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: beforeEach(() => { | ahora: (nada en ese lugar)',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/beforeeach.spec.ts',
      linea: 1,
      detalle: 'HEAD 3: antes: }); | ahora: (nada en ese lugar)',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cercanos.spec.ts',
      linea: 2,
      detalle: 'HEAD 2: antes: const b = 2; | ahora: const b = 20;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cercanos.spec.ts',
      linea: 6,
      detalle: 'HEAD 6: antes: const f = 6; | ahora: const f = 60;',
    },
  ];
  const lineasHead = ['beforeEach(() => {', '  a();', '});', 'beforeEach(() => {', '  a();', '});'];
  const lineasHoy = ['  a();', 'beforeEach(() => {', '  a();', '});'];
  const gruposEsperados = [
    { a: 1, b: 1, c: 0, d: 0, viejo: 'beforeEach(() => {', nuevo: '(nada en ese lugar)' },
    { a: 3, b: 1, c: 1, d: 0, viejo: '});', nuevo: '(nada en ese lugar)' },
  ];

  const raiz = path.dirname(repo);
  const configGlobal = path.join(raiz, 'gitconfig');
  fs.writeFileSync(configGlobal, CONTENIDO_CONFIG);
  const homeFalso = path.join(raiz, 'home');
  fs.mkdirSync(homeFalso);
  fs.writeFileSync(path.join(homeFalso, '.gitconfig'), CONTENIDO_CONFIG);
  const xdgFalso = path.join(raiz, 'xdg');
  fs.mkdirSync(path.join(xdgFalso, 'git'), { recursive: true });
  fs.writeFileSync(path.join(xdgFalso, 'git', 'config'), CONTENIDO_CONFIG);

  const envAntes = { ...process.env };
  t.after(() => {
    for (const clave of Object.keys(process.env)) {
      if (!(clave in envAntes)) delete process.env[clave];
      else process.env[clave] = envAntes[clave];
    }
    for (const clave of Object.keys(envAntes)) {
      if (!(clave in process.env)) process.env[clave] = envAntes[clave];
    }
  });
  const limpiar = () => {
    for (const clave of Object.keys(process.env)) {
      if (clave.toUpperCase().startsWith('GIT_') && clave !== 'GIT_CONFIG_NOSYSTEM') {
        delete process.env[clave];
      }
    }
  };

  // La segunda entrada repite la accion: correr dos veces con el mismo entorno.
  const entornos = [
    ['sin nada', () => {}],
    ['sin nada repetido', () => {}],
    ['GIT_CONFIG_GLOBAL', () => { process.env.GIT_CONFIG_GLOBAL = configGlobal; }],
    ['HOME con .gitconfig', () => { process.env.HOME = homeFalso; }],
    ['XDG_CONFIG_HOME con git/config', () => { process.env.XDG_CONFIG_HOME = xdgFalso; }],
    [
      'GIT_CONFIG_COUNT',
      () => {
        AJUSTES.forEach(([clave, valor], i) => {
          process.env[`GIT_CONFIG_KEY_${i}`] = clave;
          process.env[`GIT_CONFIG_VALUE_${i}`] = valor;
        });
        process.env.GIT_CONFIG_COUNT = String(AJUSTES.length);
      },
    ],
    ['GIT_DIFF_OPTS', () => { process.env.GIT_DIFF_OPTS = '-u3'; }],
    ['git_diff_opts en minusculas', () => { process.env.git_diff_opts = '-u3'; }],
    ['GIT_EXTERNAL_DIFF', () => { process.env.GIT_EXTERNAL_DIFF = '/no/existe/comando-diff'; }],
  ];

  for (const [nombre, aplicar] of entornos) {
    limpiar();
    aplicar();
    const foto = { ...process.env };
    assert.deepEqual(detectar(repo), esperadas, `senales con ${nombre}`);
    assert.deepEqual(compararLineasConHead(lineasHead, lineasHoy), gruposEsperados, `comparacion con ${nombre}`);
    assert.deepEqual({ ...process.env }, foto, `el script no modifica process.env con ${nombre}`);
  }
  limpiar();
});

test('V-C2: GIT_DIR, GIT_WORK_TREE y la configuracion local del temporal no cambian la comparacion', (t) => {
  const lineasHead = ['const a = 1;', 'const b = 2;', 'const c = 3;', 'const d = 4;', 'const e = 5;'];
  const lineasHoy = ['const a = 1;', 'const b = 20;', 'const c = 3;', 'const d = 4;', 'const e = 50;'];
  const esperado = [
    { a: 2, b: 1, c: 2, d: 1, viejo: 'const b = 2;', nuevo: 'const b = 20;' },
    { a: 5, b: 1, c: 5, d: 1, viejo: 'const e = 5;', nuevo: 'const e = 50;' },
  ];

  const envAntes = { ...process.env };
  t.after(() => {
    for (const clave of Object.keys(process.env)) {
      if (!(clave in envAntes)) delete process.env[clave];
      else process.env[clave] = envAntes[clave];
    }
    for (const clave of Object.keys(envAntes)) {
      if (!(clave in process.env)) process.env[clave] = envAntes[clave];
    }
  });
  for (const clave of ['GIT_DIR', 'GIT_WORK_TREE', 'TMP', 'TEMP', 'TMPDIR']) delete process.env[clave];

  assert.deepEqual(compararLineasConHead(lineasHead, lineasHoy), esperado, 'sin variables');

  const otro = crearRepo(t);
  escribir(otro, 'otro.txt', 'otro\n');
  confirmar(otro);
  gitEn(otro, ['config', 'diff.external', '/no/existe/comando-diff']);
  process.env.GIT_DIR = path.join(otro, '.git');
  process.env.GIT_WORK_TREE = otro;
  assert.deepEqual(compararLineasConHead(lineasHead, lineasHoy), esperado, 'GIT_DIR y GIT_WORK_TREE de otro repo');
  delete process.env.GIT_DIR;
  delete process.env.GIT_WORK_TREE;

  const repoLocal = crearRepo(t);
  gitEn(repoLocal, ['config', 'diff.external', '/no/existe/comando-diff']);
  gitEn(repoLocal, ['config', 'diff.context', '10']);
  const temporal = path.join(repoLocal, 'temporal');
  fs.mkdirSync(temporal);
  process.env.TMP = temporal;
  process.env.TEMP = temporal;
  process.env.TMPDIR = temporal;
  assert.deepEqual(compararLineasConHead(lineasHead, lineasHoy), esperado, 'temporal dentro de repo con config local');
});

test('V-proteccion: con el entorno sucio el resultado SI cambia, la proteccion no es adorno', (t) => {
  const lineasHead = ['const a = 1;', 'const b = 2;', 'const c = 3;', 'const d = 4;', 'const e = 5;'];
  const lineasHoy = ['const a = 1;', 'const b = 20;', 'const c = 3;', 'const d = 4;', 'const e = 50;'];

  const envAntes = { ...process.env };
  t.after(() => {
    for (const clave of Object.keys(process.env)) {
      if (!(clave in envAntes)) delete process.env[clave];
      else process.env[clave] = envAntes[clave];
    }
    for (const clave of Object.keys(envAntes)) {
      if (!(clave in process.env)) process.env[clave] = envAntes[clave];
    }
  });
  for (const clave of Object.keys(process.env)) {
    if (clave.toUpperCase().startsWith('GIT_') && clave !== 'GIT_CONFIG_NOSYSTEM') delete process.env[clave];
  }

  // ejecutar sucio: git con el process.env de quien corre, sin limpieza.
  const sucio = (carpeta, args) =>
    spawnSync('git', ['-C', carpeta, ...args], {
      encoding: 'buffer',
      windowsHide: true,
      maxBuffer: 50 * 1024 * 1024,
      env: { ...process.env },
    });

  process.env.GIT_DIFF_OPTS = '-u3';
  const conOpts = compararLineasConHead(lineasHead, lineasHoy, sucio);
  assert.deepEqual(conOpts, [
    {
      a: 1,
      b: 5,
      c: 1,
      d: 5,
      viejo: 'const a = 1; / const b = 2; / const c = 3; / const d = 4; / const e = 5;',
      nuevo: 'const a = 1; / const b = 20; / const c = 3; / const d = 4; / const e = 50;',
    },
  ], 'GIT_DIFF_OPTS -u3 junta el diff en un hunk con contexto');
  delete process.env.GIT_DIFF_OPTS;

  process.env.GIT_CONFIG_COUNT = '1';
  process.env.GIT_CONFIG_KEY_0 = 'diff.external';
  process.env.GIT_CONFIG_VALUE_0 = '/no/existe/comando-diff';
  assert.throws(() => compararLineasConHead(lineasHead, lineasHoy, sucio), {
    name: 'Error',
    message: 'git diff termino con codigo 128',
  }, 'diff.external del entorno rompe el diff');
});

test('V-C4: los tres casos de codificacion avisan y los archivos legitimos se comparan normal', (t) => {
  const repo = crearRepo(t);
  const manana1252 = Buffer.from('// ma\xF1ana\nexpect(1).toBe(1);\n', 'latin1');
  const mananaE1252 = Buffer.from('// ma\xE1ana\nexpect(1).toBe(1);\n', 'latin1');
  const utf8Valido = '// mañana\nexpect(1).toBe(1);\n';

  escribir(repo, 'tests/e1-cp.spec.ts', manana1252);
  escribir(repo, 'tests/e2-cp-a-utf8.spec.ts', manana1252);
  escribir(repo, 'tests/e3-utf8-a-cp.spec.ts', utf8Valido);
  escribir(repo, 'tests/e4-bom.spec.ts', '\uFEFFconst a = 1;\n// ñandú\n');
  escribir(repo, 'tests/e5-con-senales.spec.ts', Buffer.from('// ma\xF1ana\nexpect(1).toBe(1);\nexpect(2).toBe(2);\n', 'latin1'));
  escribir(repo, 'src/otro.ts', Buffer.from('// ma\xF1ana\nexport const a = 1;\n', 'latin1'));
  confirmar(repo);

  escribir(repo, 'tests/e1-cp.spec.ts', mananaE1252);
  escribir(repo, 'tests/e2-cp-a-utf8.spec.ts', utf8Valido);
  escribir(repo, 'tests/e3-utf8-a-cp.spec.ts', mananaE1252);
  escribir(repo, 'tests/e4-bom.spec.ts', '\uFEFFconst a = 2;\n// ñandú\n');
  escribir(repo, 'tests/e5-con-senales.spec.ts', Buffer.from(`// ma\xF1ana\n${FOCO}\nexpect(1).toBe(1);\n`, 'latin1'));
  escribir(repo, 'src/otro.ts', Buffer.from('// ma\xF1ana\nexport const a = 2;\n', 'latin1'));
  escribir(repo, 'tests/nueva-cp.spec.ts', Buffer.from('// ma\xF1ana\nexpect(1).toBe(1);\n', 'latin1'));

  const aviso = 'no se pudo comparar con HEAD: el archivo de HEAD o el de hoy no es UTF-8';
  assert.deepEqual(detectar(repo), [
    { tipo: 'pruebaCambiada', archivo: 'tests/e1-cp.spec.ts', linea: null, detalle: aviso },
    { tipo: 'pruebaCambiada', archivo: 'tests/e2-cp-a-utf8.spec.ts', linea: null, detalle: aviso },
    { tipo: 'pruebaCambiada', archivo: 'tests/e3-utf8-a-cp.spec.ts', linea: null, detalle: aviso },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/e4-bom.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const a = 1; | ahora: const a = 2;',
    },
    {
      tipo: 'menosAserciones',
      archivo: 'tests/e5-con-senales.spec.ts',
      linea: null,
      detalle: 'aserciones: 2 en HEAD, 1 ahora',
    },
    { tipo: 'pruebaCambiada', archivo: 'tests/e5-con-senales.spec.ts', linea: null, detalle: aviso },
    { tipo: 'foco', archivo: 'tests/e5-con-senales.spec.ts', linea: 2, detalle: FOCO },
  ]);
});

test('V-C5: un HEAD ilegible avisa con el mensaje y el archivo nuevo no se toca', (t) => {
  const repo = crearRepo(t);
  const enorme = path.join(repo, 'tests/enorme.spec.ts');
  fs.mkdirSync(path.dirname(enorme), { recursive: true });
  fs.writeFileSync(enorme, Buffer.alloc(51 * 1024 * 1024, 120));
  t.after(() => {
    fs.rmSync(enorme, { force: true });
  });
  confirmar(repo);

  escribir(repo, 'tests/enorme.spec.ts', 'const a = 2;\n');
  escribir(repo, 'tests/ausente.spec.ts', `${FOCO}\n`);

  const primera = detectar(repo);
  assert.deepEqual(primera, [
    { tipo: 'foco', archivo: 'tests/ausente.spec.ts', linea: 1, detalle: FOCO },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/enorme.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: spawnSync git ENOBUFS',
    },
  ]);
  // Repetir la accion: el segundo llamado da lo mismo.
  assert.deepEqual(detectar(repo), primera, 'llamar dos veces da lo mismo');
});
