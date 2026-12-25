import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { procesar } from '../suite-en-github.mjs';

const DENY_SUITE = 'GitHub Actions ya corre la suite completa en este PR. En el PC corre solo las pruebas de lo que cambió. Si es el mensaje de un commit, pásalo con git commit -F <archivo>.';

function correr(t, script, flujo, command) {
  const carpeta = mkdtempSync(join(tmpdir(), 'verif-comilla-'));
  t.after(() => rmSync(carpeta, { recursive: true, force: true }));
  mkdirSync(join(carpeta, '.git'));
  mkdirSync(join(carpeta, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(carpeta, 'package.json'), JSON.stringify({ scripts: { test: script } }));
  writeFileSync(join(carpeta, '.github', 'workflows', 'ci.yml'), `on:\n  pull_request:\njobs:\n  a:\n    steps:\n      - run: ${flujo}\n`);
  const ejecutarGh = (args) => ({
    status: 0,
    stderr: '',
    stdout: JSON.stringify(args[1] === 'view' ? { number: 22, state: 'OPEN' } : [{ name: 'pruebas', bucket: 'pass', workflow: 'CI' }]),
  });
  return procesar({ tool_name: 'Bash', tool_input: { command }, cwd: carpeta }, { ejecutarGh, env: {} });
}

// 3997c1e los rechaza: el script de package.json acaba en un argumento vacío.
for (const [script, flujo, comando] of [
  ['jest --testPathIgnorePatterns ""', 'npm test', 'jest --testPathIgnorePatterns ""'],
  ["jest --testPathIgnorePatterns ''", 'npm test', "npx jest --testPathIgnorePatterns ''"],
  ['jest --testPathIgnorePatterns ""', 'jest --testPathIgnorePatterns ""', 'npm test'],
]) {
  test(`C2: con el script ${script} y el flujo ${flujo} se reconoce ${comando}`, (t) => {
    const salida = correr(t, script, flujo, comando);
    assert.notEqual(salida, '', `sin revisión: ${comando}`);
    const h = JSON.parse(salida).hookSpecificOutput;
    assert.equal(h.permissionDecision, 'deny');
    assert.equal(h.permissionDecisionReason, DENY_SUITE);
  });
}

test('C4: una prueba suelta en un envoltorio con comillas simples no produce salida', (t) => {
  for (const comando of [
    "bash -c 'npm test -- tests/a.spec.ts'",
    'echo " -c \'"\nbash -c \'npm test -- tests/a.spec.ts\'',
  ]) assert.equal(correr(t, 'vitest', 'npm test', comando), '', comando);
});
