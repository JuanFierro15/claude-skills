import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PRUEBAS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'pruebas');

const AGENTES = [
  { nombre: 'agy-falso', variable: 'AGY_FALSO_ESCENARIO', salidaTexto: '{"ok":1}\n' },
  { nombre: 'claude-falso', variable: 'CLAUDE_FALSO_ESCENARIO', salidaTexto: '{"ok":1}\n' },
  { nombre: 'opencode-falso', variable: 'OPENCODE_FALSO_ESCENARIO', salidaTexto: '{"ok":1}\n' },
];

// Anota cada setTimeout del agente y lo que habia en la carpeta en ese momento:
// asi "no espera nada" no depende de lo que tarda node en arrancar.
const ESPIA = `
import fs from 'node:fs';
const original = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...resto) => {
  fs.appendFileSync(process.env.ESPIA_LOG, JSON.stringify({ ms, archivos: fs.readdirSync(process.env.ESPIA_DIR).sort() }) + '\\n');
  return original(fn, ms, ...resto);
};
`;

function correr(t, agente, { valor, args = ['-p', 'x'], paso = {} } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'arranque-lento-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const dir = path.join(raiz, 'trabajo');
  fs.mkdirSync(dir);
  const espia = path.join(raiz, 'espia.mjs');
  const log = path.join(raiz, 'espia.jsonl');
  fs.writeFileSync(espia, ESPIA, 'utf8');
  fs.writeFileSync(log, '', 'utf8');
  const escenario = path.join(dir, 'esc.json');
  fs.writeFileSync(escenario, JSON.stringify([{ escribir: { 'hecho.txt': 'si' }, salida: { ok: 1 }, ...paso }]), 'utf8');
  const env = { ...process.env, [agente.variable]: escenario, ESPIA_LOG: log, ESPIA_DIR: dir };
  delete env.FALSO_ARRANQUE_MS;
  delete env.AGY_FALSO_RETRASO_MS;
  delete env.AGY_FALSO_USAGE;
  if (valor !== undefined) env.FALSO_ARRANQUE_MS = valor;
  const inicio = Date.now();
  const r = spawnSync(
    process.execPath,
    ['--import', pathToFileURL(espia).href, path.join(PRUEBAS, `${agente.nombre}.mjs`), ...args],
    { cwd: dir, env, encoding: 'utf8', windowsHide: true, timeout: 30000 },
  );
  return {
    ...r,
    ms: Date.now() - inicio,
    esperas: fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    archivos: fs.readdirSync(dir).sort(),
  };
}

for (const agente of AGENTES) {
  test(`${agente.nombre}: con FALSO_ARRANQUE_MS=700 espera 700 ms antes de tocar nada y luego hace lo mismo`, (t) => {
    const r = correr(t, agente, { valor: '700' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.esperas, [{ ms: 700, archivos: ['esc.json'] }]);
    assert.ok(r.ms >= 690, `tardo ${r.ms}`);
    assert.equal(r.stdout, agente.salidaTexto);
    assert.deepEqual(r.archivos, ['esc.json', 'esc.json.llamadas.jsonl', 'esc.json.n', 'hecho.txt']);
  });

  test(`${agente.nombre}: el valor limite 1 ya espera`, (t) => {
    const r = correr(t, agente, { valor: '1' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.esperas.map((e) => e.ms), [1]);
  });

  test(`${agente.nombre}: sin la variable, vacia, con texto, negativa, en 0 o infinita no espera nada`, (t) => {
    for (const valor of [undefined, '', '   ', 'abc', '700ms', 'NaN', '-1', '-1500', '0', '-0', 'Infinity', '1e309']) {
      const r = correr(t, agente, { valor });
      assert.equal(r.status, 0, `${valor}: ${r.stderr}`);
      assert.deepEqual(r.esperas, [], `valor ${JSON.stringify(valor)}`);
      assert.equal(r.stdout, agente.salidaTexto);
      assert.equal(r.stderr, '');
    }
  });

  test(`${agente.nombre}: la espera del arranque se suma a esperarMs, no la reemplaza`, (t) => {
    const r = correr(t, agente, { valor: '300', paso: { esperarMs: 200 } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.esperas.map((e) => e.ms), [300, 200]);
    assert.ok(r.ms >= 490, `tardo ${r.ms}`);
  });
}

test('agy-falso usage tambien espera antes de anotar su llamada', (t) => {
  const r = correr(t, AGENTES[0], { valor: '400', args: ['usage'] });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.esperas, [{ ms: 400, archivos: ['esc.json'] }]);
  assert.deepEqual(r.archivos, ['esc.json', 'esc.json.usage.jsonl']);
  assert.equal(JSON.parse(r.stdout).status, 'SUCCESS');
});

test('opencode-falso auth export tambien espera antes de anotar su llamada', (t) => {
  const r = correr(t, AGENTES[2], { valor: '400', args: ['auth', 'export', '--standalone'] });
  assert.deepEqual(r.esperas, [{ ms: 400, archivos: ['esc.json'] }]);
  assert.deepEqual(r.archivos, ['esc.json', 'esc.json.auth.jsonl']);
});
