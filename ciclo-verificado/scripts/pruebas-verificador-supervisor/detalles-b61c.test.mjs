// Pruebas del verificador del bloque B6.1c (detalles del PR #64).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { leerArgumentosSupervisar } from '../ciclo.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const RUTA_CICLO = path.join(DIR, '..', 'ciclo.mjs');
const RUTA_CLAUDE_FALSO = path.join(DIR, '..', 'pruebas', 'claude-falso.mjs');
const RUTA_DOC = path.join(DIR, '..', '..', 'referencia', 'script.md');

function raiz(t) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-b61c-'));
  t.after(() => fs.rmSync(r, { recursive: true, force: true }));
  return r;
}

function preparar(r) {
  const dir = path.join(r, 'foto');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'foto.json'), JSON.stringify({
    version: 1, evento: 'tiempo', bloque: 'B',
    turno: { rol: 'implementador', motor: 'agy', modelo: 'x', ronda: 0, minutosTranscurridos: 0, timeoutMinutos: 1, extensiones: 0 },
    detalleEvento: 'd', llamadas: [],
  }), 'utf8');
  const esc = path.join(r, 'esc.json');
  const salida = {
    type: 'result', subtype: 'success', is_error: false, result: '', session_id: 's',
    structured_output: { accion: 'extender', tipoCausa: 'ninguna', causa: 'c', evidencia: ['llamadas'] },
    usage: { input_tokens: 1, output_tokens: 2 }, total_cost_usd: 0.5,
  };
  fs.writeFileSync(esc, JSON.stringify([{ salida }, { salida }]), 'utf8');
  return esc;
}

function llamadas(esc) {
  const r = `${esc}.llamadas.jsonl`;
  if (!fs.existsSync(r)) return [];
  return fs.readFileSync(r, 'utf8').split('\n').filter(Boolean);
}

function correr(args, esc, cwd) {
  return spawnSync(process.execPath, [RUTA_CICLO, '--supervisar', ...args], {
    cwd, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: esc },
  });
}

const sinTimeout = (fotoDir, modelo, effort) => ({ fotoDir, modelo, effort, timeoutMinutos: undefined });

test('verif C1: espacios de todo tipo se rechazan en --modelo y --effort, en cualquier posicion', () => {
  const nulos = [
    ['foto', '--modelo', '   '],
    ['foto', '--modelo', '\t'],
    ['foto', '--modelo', ' '],
    ['foto', '--modelo', '\n'],
    ['foto', '--modelo', ' \t\r\n '],
    ['foto', '--modelo', '\u00a0'],
    ['foto', '--modelo', '\u3000'],
    ['foto', '--modelo', 's', '--effort', '   '],
    ['foto', '--modelo', 's', '--effort', '\t'],
    ['foto', '--effort', ' ', '--modelo', 's'],
    ['--modelo', ' ', 'foto'],
    ['foto', '--modelo', 's', '--timeout', '5', '--effort', '\n'],
  ];
  for (const c of nulos) assert.equal(leerArgumentosSupervisar(c), null, JSON.stringify(c));
});

test('verif C1: valores con texto se aceptan sin recortar', () => {
  assert.deepEqual(leerArgumentosSupervisar(['foto', '--modelo', ' s ']), sinTimeout('foto', ' s ', undefined));
  assert.deepEqual(leerArgumentosSupervisar(['foto', '--modelo', 's', '--effort', 'low']), sinTimeout('foto', 's', 'low'));
  assert.deepEqual(leerArgumentosSupervisar(['foto', '--modelo', '\ts', '--effort', ' low\n']), sinTimeout('foto', '\ts', ' low\n'));
  assert.deepEqual(leerArgumentosSupervisar(['foto', '--modelo', 'x']), sinTimeout('foto', 'x', undefined));
});

test('verif C2: limite exacto de Number en --timeout', () => {
  const nulos = [
    '9'.repeat(309),
    '1' + '0'.repeat(309),
    '2' + '0'.repeat(308),
    '9'.repeat(400),
    '18' + '0'.repeat(307),
  ];
  for (const v of nulos) assert.equal(leerArgumentosSupervisar(['foto', '--modelo', 's', '--timeout', v]), null, `${v.length} digitos`);
  for (const v of ['9'.repeat(308), '1' + '0'.repeat(308), '17' + '0'.repeat(307), '1', '10', '9007199254740993']) {
    const o = leerArgumentosSupervisar(['foto', '--modelo', 's', '--timeout', v]);
    assert.notEqual(o, null, `${v.length} digitos`);
    assert.ok(Number.isInteger(o.timeoutMinutos) && Number.isFinite(o.timeoutMinutos));
  }
  assert.equal(leerArgumentosSupervisar(['foto', '--modelo', 's', '--timeout', '9'.repeat(308)]).timeoutMinutos, Number('9'.repeat(308)));
  assert.equal(leerArgumentosSupervisar(['foto', '--modelo', 's', '--timeout', '7']).timeoutMinutos, 7);
});

for (const [nombre, args] of [
  ['--modelo de 3 espacios', ['./foto', '--modelo', '   ']],
  ['--modelo tab', ['./foto', '--modelo', '\t']],
  ['--effort de espacios', ['./foto', '--modelo', 's', '--effort', '   ']],
  ['--timeout de 309 nueves', ['./foto', '--modelo', 's', '--timeout', '9'.repeat(309)]],
  ['--timeout de 309 nueves y repetido', ['./foto', '--timeout', '9'.repeat(309), '--modelo', 's']],
]) {
  test(`verif C3: ${nombre} sale con 2, uso en stderr, stdout vacio y sin motor`, (t) => {
    const r = raiz(t);
    const esc = preparar(r);
    const res = correr(args, esc, r);
    assert.equal(res.status, 2, `${res.stdout}\n${res.stderr}`);
    assert.equal(res.stdout, '');
    assert.match(res.stderr, /^uso: node ciclo-verificado\/scripts\/ciclo\.mjs --supervisar /);
    assert.equal(llamadas(esc).length, 0);
  });
}

test('verif C3: control positivo, con valores validos el motor si se lanza', (t) => {
  const r = raiz(t);
  const esc = preparar(r);
  const res = correr(['./foto', '--modelo', ' s ', '--timeout', '9'.repeat(308)], esc, r);
  assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
  assert.equal(JSON.parse(res.stdout).ok, true);
  assert.equal(llamadas(esc).length, 1);
});

test('verif C4: la seccion Supervisor documenta las tres reglas', () => {
  const texto = fs.readFileSync(RUTA_DOC, 'utf8');
  const ini = texto.indexOf('## Supervisor (`--supervisar`)');
  assert.ok(ini >= 0);
  const fin = texto.indexOf('\n## ', ini + 5);
  const seccion = texto.slice(ini, fin === -1 ? undefined : fin).replace(/\s+/g, ' ');
  assert.match(seccion, /`effort` presente que no es texto, está vacío o solo tiene espacios/);
  assert.match(seccion, /`--modelo` y de `--effort` es texto no vacío ni solo espacios/);
  assert.match(seccion, /`--timeout <minutos>`[^;]*;[^;]*debe dar un entero/);
});
