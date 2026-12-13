// Prueba del verificador del bloque q3-diferencial-honesto: C4.
// Las dos reglas del diferencial tienen que rechazar una version nueva falsa:
//   - una que deja de informar `cp -r src/cmd /c` (`cmd` no es la primera
//     palabra de su segmento);
//   - una que informa `cat a.txt` sin terminal ni variable.
// La version falsa es una mutacion de `lib/auditoria.mjs` dentro de un
// sandbox: contra ella corre la prueba diferencial real y tiene que fallar
// con el comando en el mensaje. Sin mutar, tiene que pasar.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

const DIR_AQUI = path.dirname(fileURLToPath(import.meta.url));
const DIR_SCRIPTS = path.resolve(DIR_AQUI, '..');
const raizSandbox = path.join(os.tmpdir(), 'verificador-q3-c4-');
let sandbox = null;

after(() => {
  if (sandbox) fs.rmSync(sandbox, { recursive: true, force: true });
});

const MARCA = 'if (!informaMain && !variable) continue;';

function prepararSandbox() {
  if (sandbox) fs.rmSync(sandbox, { recursive: true, force: true });
  sandbox = fs.mkdtempSync(raizSandbox);
  // `cpSync` copia el contenido de `scripts` en la raiz del sandbox.
  fs.cpSync(DIR_SCRIPTS, sandbox, {
    recursive: true,
    filter: (origen) => !origen.includes('pruebas-verificador-diferencial-honesto'),
  });
  const pruebaDestino = path.join(sandbox, 'pruebas-verificador-auditoria-sin-tachado', 'auditoria-sin-tachado.test.mjs');
  assert.ok(fs.existsSync(pruebaDestino), `la prueba diferencial no se copio al sandbox: ${pruebaDestino}`);
  return path.join(sandbox, 'lib', 'auditoria.mjs');
}

const limpiarEntorno = () => {
  const { NODE_TEST_CONTEXT: _omitida, ...limpio } = process.env;
  return limpio;
};

function correrDiferencial(patron) {
  return spawnSync(
    process.execPath,
    ['--test', '--test-name-pattern', patron, path.join(sandbox, 'pruebas-verificador-auditoria-sin-tachado', 'auditoria-sin-tachado.test.mjs')],
    { encoding: 'utf8', timeout: 300000, env: limpiarEntorno(), windowsHide: true },
  );
}

test('C4a: sin mutar, la prueba diferencial del sandbox pasa', () => {
  prepararSandbox();
  const sana = correrDiferencial('diferencial propio');
  assert.equal(sana.status, 0, `salida: ${sana.stdout}\n${sana.stderr}`);
});

test('C4a: si la nueva deja de informar `cp -r src/cmd /c`, el diferencial falla con el comando', () => {
  const libRuta = prepararSandbox();
  const original = fs.readFileSync(libRuta, 'utf8');
  assert.ok(original.includes(MARCA), 'falta la guarda del diferencial en lib/auditoria.mjs');
  const mutada = original.replace(
    MARCA,
    `${MARCA}\r\n    if (esTerminal && !esWeb && input.command === 'cp -r src/cmd /c') continue;`,
  );
  assert.notEqual(mutada, original, 'la mutacion no se aplico');
  try {
    fs.writeFileSync(libRuta, mutada, 'utf8');
    const rota = correrDiferencial('diferencial propio');
    assert.equal(rota.status, 1, `con la mutacion el diferencial debe fallar; salida: ${rota.stdout}\n${rota.stderr}`);
    const salida = `${rota.stdout}\n${rota.stderr}`;
    assert.ok(salida.includes('cp -r src/cmd /c'), `el mensaje no nombra el comando; salida: ${salida}`);
  } finally {
    fs.writeFileSync(libRuta, original, 'utf8');
  }
});

test('C4c: otra diferencia (un informe quitado sin opciones de cmd que quitar) tambien hace fallar', () => {
  const libRuta = prepararSandbox();
  const original = fs.readFileSync(libRuta, 'utf8');
  const mutada = original.replace(
    MARCA,
    `${MARCA}\r\n    if (esTerminal && !esWeb && input.command === 'cat ../../x') continue;`,
  );
  assert.notEqual(mutada, original, 'la mutacion no se aplico');
  try {
    fs.writeFileSync(libRuta, mutada, 'utf8');
    const rota = correrDiferencial('diferencial propio');
    assert.equal(rota.status, 1, `con la mutacion el diferencial debe fallar; salida: ${rota.stdout}\n${rota.stderr}`);
    const salida = `${rota.stdout}\n${rota.stderr}`;
    assert.ok(salida.includes('cat ../../x'), `el mensaje no nombra el comando; salida: ${salida}`);
  } finally {
    fs.writeFileSync(libRuta, original, 'utf8');
  }
});

test('C4b: si la nueva informa `cat a.txt` sin terminal ni variable, el diferencial falla con el comando', () => {
  const libRuta = prepararSandbox();
  const original = fs.readFileSync(libRuta, 'utf8');
  const mutada = original.replace(
    MARCA,
    "if (!informaMain && !variable && input.command !== 'cat a.txt') continue;",
  );
  assert.notEqual(mutada, original, 'la mutacion no se aplico');
  try {
    fs.writeFileSync(libRuta, mutada, 'utf8');
    const rota = correrDiferencial('diferencial propio');
    assert.equal(rota.status, 1, `con la mutacion el diferencial debe fallar; salida: ${rota.stdout}\n${rota.stderr}`);
    const salida = `${rota.stdout}\n${rota.stderr}`;
    assert.ok(salida.includes('cat a.txt'), `el mensaje no nombra el comando; salida: ${salida}`);
  } finally {
    fs.writeFileSync(libRuta, original, 'utf8');
  }
});
