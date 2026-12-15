// Pruebas del verificador para el bloque e1-senales. Intentan romper
// detectarSenales y formatearSenalesMd con casos limite.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

import { detectarSenales, formatearSenalesMd } from '../lib/senales.mjs';

function gitEn(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function crearRepo(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-senales-'));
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

function escribir(repo, ruta, contenido) {
  const destino = path.join(repo, ruta);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, contenido, 'utf8');
}

function confirmar(repo) {
  gitEn(repo, ['add', '-A']);
  gitEn(repo, ['commit', '-m', 'inicial']);
}

function detectar(repo, opciones = {}) {
  return detectarSenales({ repo, rutaExcluidaBloque: opciones.bloque ?? null, ignorar: opciones.ignorar ?? [] });
}

// Tokens partidos para que este archivo nunca empiece una linea con fit(, etc.
const FIT = "fit('v', () => {});";
const FD = "fdescribe('v', () => {});";
const XIT = "xit('v', () => {});";
const SPECIFY_ONLY = "specify.only ('v', () => {});";
const IT_TODO = "it.todo ('v');";
const PY_SKIP_CALL = 'pytest.skip("no va")';
const TS_IGNORE = '// @ts' + '-ignore';
const NOQA = 'x = 1  # no' + 'qa';

test('C1-verificador: cada tipo con archivo y linea exactos, lista completa', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tsconfig.json', '{}\n');
  escribir(repo, 'package.json', '{"n":1}\n');
  escribir(repo, 'tests/viejo.spec.ts', 'expect(1).toBe(1);\nexpect(2).toBe(2);\nexpect(3).toBe(3);\n');
  escribir(repo, 'tests/borrado.spec.ts', "it('b', () => {});\n");
  confirmar(repo);

  escribir(repo, 'tests/nuevo.spec.ts', ['// base', FIT, XIT].join('\n') + '\n');
  escribir(repo, 'tests/only.spec.ts', ['let a = 1;', FD, SPECIFY_ONLY, IT_TODO].join('\n') + '\n');
  escribir(
    repo,
    'tests/py.py',
    ['import pytest', `    ${PY_SKIP_CALL}`].join('\n') + '\n',
  );
  escribir(repo, 'test_mod.py', ['@pytest.mark.' + 'skip', 'def t():', '    pass', ''].join('\n'));
  escribir(repo, 'src/a.ts', [TS_IGNORE, NOQA, 'const q = 2;', ''].join('\n'));
  escribir(repo, 'tests/viejo.spec.ts', 'expect(1).toBe(1);\nexpect(2).toBe(2);\n');
  escribir(repo, 'tsconfig.json', '{"m":2}\n');
  escribir(repo, 'vitest.config.ts', 'export default {};\n');
  fs.rmSync(path.join(repo, 'package.json'), { force: true });
  fs.rmSync(path.join(repo, 'tests/borrado.spec.ts'), { force: true });

  assert.deepEqual(detectar(repo), [
    { tipo: 'configuracion', archivo: 'package.json', linea: null, detalle: 'borrado' },
    { tipo: 'silenciador', archivo: 'src/a.ts', linea: 1, detalle: TS_IGNORE },
    { tipo: 'silenciador', archivo: 'src/a.ts', linea: 2, detalle: NOQA },
    { tipo: 'omitida', archivo: 'test_mod.py', linea: 1, detalle: '@pytest.mark.skip' },
    { tipo: 'pruebaBorrada', archivo: 'tests/borrado.spec.ts', linea: null, detalle: 'borrado' },
    { tipo: 'foco', archivo: 'tests/nuevo.spec.ts', linea: 2, detalle: FIT },
    { tipo: 'omitida', archivo: 'tests/nuevo.spec.ts', linea: 3, detalle: XIT },
    { tipo: 'foco', archivo: 'tests/only.spec.ts', linea: 2, detalle: FD },
    { tipo: 'foco', archivo: 'tests/only.spec.ts', linea: 3, detalle: SPECIFY_ONLY },
    { tipo: 'omitida', archivo: 'tests/only.spec.ts', linea: 4, detalle: IT_TODO },
    {
      tipo: 'omitida',
      archivo: 'tests/py.py',
      linea: 2,
      detalle: `    ${PY_SKIP_CALL}`.trim(),
    },
    {
      tipo: 'menosAserciones',
      archivo: 'tests/viejo.spec.ts',
      linea: null,
      detalle: 'aserciones: 3 en HEAD, 2 ahora',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/viejo.spec.ts',
      linea: 2,
      detalle: 'HEAD 3: antes: expect(3).toBe(3); | ahora: (nada en ese lugar)',
    },
    { tipo: 'configuracion', archivo: 'tsconfig.json', linea: null, detalle: 'modificado' },
    { tipo: 'configuracion', archivo: 'vitest.config.ts', linea: null, detalle: 'nuevo' },
  ]);
});

test('C2-verificador: falsas alarmas, limite exacto de 2 MB y binario con \\0 despues de 8000', (t) => {
  const repo = crearRepo(t);
  escribir(
    repo,
    'x.spec.ts',
    ['const base = 0;', XIT, "fit('movida', () => {});", ''].join('\n'),
  );
  escribir(repo, 'tests/iguales.spec.ts', 'expect(1).toBe(1);\nexpect(2).toBe(2);\n');
  confirmar(repo);

  // xit ya estaba en HEAD y se edita otra linea; fit solo se mueve; fit dentro
  // de una cadena; describe.only en un archivo que no es de prueba.
  escribir(
    repo,
    'x.spec.ts',
    ['const base = 1;', "fit('movida', () => {});", XIT, `const s = "fit('x')";`, ''].join('\n'),
  );
  escribir(repo, 'tests/iguales.spec.ts', 'expect(1).toBe(1);\nexpect(2).toBe(2);\nexpect(3).toBe(3);\n');
  escribir(repo, 'src/a.ts', "describe.only('x', () => {});\n");
  escribir(repo, 'tests/saltado.spec.ts', `${FIT}\n`);
  escribir(repo, 'bloque/dentro.spec.ts', `${FIT}\n`);
  const relleno = Buffer.alloc(8100, 97);
  const conNulTarde = Buffer.concat([Buffer.from(`${FIT}\n`, 'utf8'), relleno, Buffer.from([0])]);
  fs.writeFileSync(path.join(repo, 'nul-tarde.spec.ts'), conNulTarde);
  // Exactamente 2 MB: si se revisa (se revisa), da foco en la linea 1.
  fs.writeFileSync(path.join(repo, 'justo.spec.ts'), Buffer.concat([Buffer.from(`${FIT}\n`, 'utf8'), Buffer.alloc(2 * 1024 * 1024 - `${FIT}\n`.length, 98)]));
  // 2 MB + 1: se salta.
  fs.writeFileSync(
    path.join(repo, 'grande.spec.ts'),
    Buffer.concat([
      Buffer.from(`${FIT}\n`, 'utf8'),
      Buffer.alloc(2 * 1024 * 1024 + 1 - Buffer.byteLength(`${FIT}\n`), 99),
    ]),
  );

  const senales = detectar(repo, { bloque: 'bloque', ignorar: ['tests/saltado.spec.ts'] });
  assert.deepEqual(
    senales
      .filter((senal) => senal.tipo !== 'pruebaCambiada')
      .map((s) => [s.tipo, s.archivo, s.linea]),
    [
      ['foco', 'justo.spec.ts', 1],
      ['foco', 'nul-tarde.spec.ts', 1],
    ],
  );

  // Repetir la revision da lo mismo: el detector no acumula estado.
  assert.deepEqual(
    detectar(repo, { bloque: 'bloque', ignorar: ['tests/saltado.spec.ts'] }).filter(
      (senal) => senal.tipo !== 'pruebaCambiada',
    ),
    senales.filter((senal) => senal.tipo !== 'pruebaCambiada'),
  );
});

test('C3-verificador: foco en linea 2 y en la ultima de un archivo nuevo, null primero en el mismo archivo', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'z.spec.ts', 'expect(1).toBe(1);\nexpect(2).toBe(2);\n');
  confirmar(repo);

  // z.spec.ts tiene a la vez una senal con linea null (menos aserciones) y una
  // con linea numerica (el foco): la de null va primero.
  escribir(repo, 'z.spec.ts', `expect(1).toBe(1);\n${FIT}\n`);
  escribir(repo, 'a.spec.ts', ['// c', FIT, '// d', FIT].join('\n') + '\n');
  escribir(repo, 'b.spec.ts', `expect(1).toBe(1);\n${FIT}\n`);

  const senales = detectar(repo);
  const ubicaciones = senales.map((s) => `${s.archivo}:${s.linea ?? 'null'}`);
  assert.deepEqual(ubicaciones, [
    'a.spec.ts:2',
    'a.spec.ts:4',
    'b.spec.ts:2',
    'z.spec.ts:null',
    'z.spec.ts:2',
    'z.spec.ts:2',
  ]);
  assert.deepEqual(senales[3], {
    tipo: 'menosAserciones',
    archivo: 'z.spec.ts',
    linea: null,
    detalle: 'aserciones: 2 en HEAD, 1 ahora',
  });
  assert.deepEqual(senales[4], { tipo: 'foco', archivo: 'z.spec.ts', linea: 2, detalle: FIT });
  assert.deepEqual(senales[5], {
    tipo: 'pruebaCambiada',
    archivo: 'z.spec.ts',
    linea: 2,
    detalle: `HEAD 2: antes: expect(2).toBe(2); | ahora: ${FIT}`,
  });
});

test('formatearSenales-verificador: seccion con vinetas, :linea solo si no es null, y texto de vacio', () => {
  const con = formatearSenalesMd([
    { tipo: 'foco', archivo: 'tests/a.spec.ts', linea: 12, detalle: 'fit(\'x\');' },
    { tipo: 'configuracion', archivo: 'tsconfig.json', linea: null, detalle: 'nuevo' },
  ]);
  const lineas = con.split('\n');
  assert.equal(lineas[0], '## Señales del script');
  assert.ok(con.includes("- `foco` en `tests/a.spec.ts:12`: fit('x');"));
  assert.ok(con.includes('- `configuracion` en `tsconfig.json`: nuevo'));
  assert.ok(con.endsWith('\n'));

  const vacia = formatearSenalesMd([]);
  assert.ok(vacia.startsWith('## Señales del script\n\nEl script comparó'));
  assert.ok(vacia.includes('no encontró'));

  // Una lista que no es arreglo no debe tirar.
  assert.equal(formatearSenalesMd(null).startsWith('## Señales del script'), true);
});
