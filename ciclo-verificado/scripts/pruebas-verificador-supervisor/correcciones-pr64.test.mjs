// Pruebas del verificador del bloque B6.1b (correcciones del PR #64).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { ejecutarSupervisor, leerArgumentosSupervisar, validarFoto } from '../ciclo.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const RUTA_CICLO = path.join(DIR, '..', 'ciclo.mjs');
const RUTA_CLAUDE_FALSO = path.join(DIR, '..', 'pruebas', 'claude-falso.mjs');
const RUTA_DOC = path.join(DIR, '..', '..', 'referencia', 'script.md');

function raiz(t) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-b61b-'));
  t.after(() => fs.rmSync(r, { recursive: true, force: true }));
  return r;
}

function foto(extra = {}) {
  return {
    version: 1,
    evento: 'tiempo',
    bloque: 'B',
    turno: { rol: 'implementador', motor: 'agy', modelo: 'x', ronda: 0, minutosTranscurridos: 0, timeoutMinutos: 1, extensiones: 0 },
    detalleEvento: 'd',
    llamadas: [],
    ...extra,
  };
}

function escribir(dir, f) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'foto.json'), JSON.stringify(f), 'utf8');
  return dir;
}

const VEREDICTO = { accion: 'extender', tipoCausa: 'ninguna', causa: 'c', evidencia: ['llamadas'] };
function salida() {
  return {
    type: 'result', subtype: 'success', is_error: false, result: '', session_id: 's',
    structured_output: VEREDICTO, usage: { input_tokens: 1, output_tokens: 2 }, total_cost_usd: 0.5,
  };
}

function escenario(r) {
  const esc = path.join(r, 'esc.json');
  fs.writeFileSync(esc, JSON.stringify([{ salida: salida() }, { salida: salida() }]), 'utf8');
  return esc;
}

function conClaudeFalso(t, esc) {
  const previo = [process.env.CICLO_CLAUDE, process.env.CLAUDE_FALSO_ESCENARIO, process.env.CICLO_TIMEOUT_AGY_MS];
  process.env.CICLO_CLAUDE = RUTA_CLAUDE_FALSO;
  process.env.CLAUDE_FALSO_ESCENARIO = esc;
  delete process.env.CICLO_TIMEOUT_AGY_MS;
  t.after(() => {
    for (const [i, n] of ['CICLO_CLAUDE', 'CLAUDE_FALSO_ESCENARIO', 'CICLO_TIMEOUT_AGY_MS'].entries()) {
      if (previo[i] === undefined) delete process.env[n]; else process.env[n] = previo[i];
    }
  });
}

function llamadas(esc) {
  const r = `${esc}.llamadas.jsonl`;
  if (!fs.existsSync(r)) return [];
  return fs.readFileSync(r, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

// ------------------------------------------------------------------ C1

test('verif C1: los diez casos devuelven null', () => {
  const casos = [
    ['foto', '--modelo', '--effort'],
    ['--modelo', '--effort', 'foto'],
    ['foto', '--modelo', 's', '--effort', '--timeout'],
    ['foto', '--modelo', 'haiku', '--modelo', 'opus'],
    ['foto', '--modelo', 's', '--effort', 'low', '--effort', 'high'],
    ['foto', '--modelo', 's', '--timeout', '5', '--timeout', '6'],
    ['foto', '--modelo', '', '--modelo', 's'],
    ['foto', '--modelo', 's', '--effort', ''],
    ['', '--modelo', 's'],
    ['-foto', '--modelo', 's'],
  ];
  for (const c of casos) assert.equal(leerArgumentosSupervisar(c), null, JSON.stringify(c));
});

test('verif C1: intentos de romper los argumentos', () => {
  const nulos = [
    [],
    ['foto'],
    ['--modelo', 's'],
    ['foto', '--modelo'],
    ['foto', '--modelo', '-s'],
    ['foto', '--modelo', 's', '--effort'],
    ['foto', '--modelo', 's', '--effort', '-x'],
    ['foto', '--modelo', 's', '--timeout'],
    ['foto', '--modelo', 's', '--timeout', '0'],
    ['foto', '--modelo', 's', '--timeout', '-5'],
    ['foto', '--modelo', 's', '--timeout', '05'],
    ['foto', '--modelo', 's', '--timeout', '5x'],
    ['foto', '--modelo', 's', 'otra'],
    ['foto', '-x', '--modelo', 's'],
    ['foto', '--otra', 'v', '--modelo', 's'],
    ['foto', '--modelo', 's', '--modelo', 's'],
    ['foto', '--effort', 'a', '--modelo', 's', '--effort', 'a'],
    ['foto', '--modelo', 's', '--timeout', '5', '--effort', 'x', '--timeout', '5'],
  ];
  for (const c of nulos) assert.equal(leerArgumentosSupervisar(c), null, JSON.stringify(c));
});

test('verif C1: los aceptados siguen iguales, incluido el ultimo elemento y valores raros validos', () => {
  assert.deepEqual(leerArgumentosSupervisar(['foto', '--modelo', 's']), { fotoDir: 'foto', modelo: 's', effort: undefined, timeoutMinutos: undefined });
  assert.deepEqual(leerArgumentosSupervisar(['--modelo', 's', 'foto']), { fotoDir: 'foto', modelo: 's', effort: undefined, timeoutMinutos: undefined });
  assert.deepEqual(leerArgumentosSupervisar(['--effort', 'low', 'foto', '--timeout', '5', '--modelo', 's']), { fotoDir: 'foto', modelo: 's', effort: 'low', timeoutMinutos: 5 });
  assert.deepEqual(leerArgumentosSupervisar(['--modelo', 's', '--timeout', '1', '--effort', 'e', 'f']), { fotoDir: 'f', modelo: 's', effort: 'e', timeoutMinutos: 1 });
  assert.deepEqual(leerArgumentosSupervisar(['./-foto', '--modelo', 's']), { fotoDir: './-foto', modelo: 's', effort: undefined, timeoutMinutos: undefined });
  assert.deepEqual(leerArgumentosSupervisar(['foto', '--modelo', 'a-b']), { fotoDir: 'foto', modelo: 'a-b', effort: undefined, timeoutMinutos: undefined });
});

// ------------------------------------------------------------------ C2

function correr(args, env, cwd) {
  return spawnSync(process.execPath, [RUTA_CICLO, '--supervisar', ...args], { cwd, env: { ...process.env, ...env }, encoding: 'utf8' });
}

for (const args of [
  ['./foto', '--modelo', '--effort'],
  ['./foto', '--modelo', 'haiku', '--modelo', 'opus'],
  ['./foto', '--modelo', 's', '--timeout', '5', '--timeout', '6'],
  ['-foto', '--modelo', 's'],
]) {
  test(`verif C2: --supervisar ${args.join(' ')} da uso, stdout vacio y 2`, (t) => {
    const r = raiz(t);
    escribir(path.join(r, 'foto'), foto());
    const esc = escenario(r);
    const res = correr(args, { CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: esc }, r);
    assert.equal(res.status, 2);
    assert.equal(res.stdout, '');
    assert.match(res.stderr, /^uso: node ciclo-verificado\/scripts\/ciclo\.mjs --supervisar <fotoDir> --modelo <modelo>/);
    assert.equal(llamadas(esc).length, 0);
  });
}

test('verif C2: la forma valida sigue lanzando el motor y sale con 0', (t) => {
  const r = raiz(t);
  escribir(path.join(r, 'foto'), foto());
  const esc = escenario(r);
  const res = correr(['./foto', '--modelo', 'haiku'], { CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: esc }, r);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).ok, true);
  assert.equal(llamadas(esc).length, 1);
});

// ------------------------------------------------------------------ C3

test('verif C3: las tres plantillas anidadas y variantes se rechazan sin lanzar', async (t) => {
  const r = raiz(t);
  const esc = escenario(r);
  conClaudeFalso(t, esc);
  const fotoDir = escribir(path.join(r, 'f'), foto());
  const plantillas = [
    '{{FO{{EVENTO}}TO}}',
    '{{{{EVENTO}}FOTO}}',
    '{{{{FOTO}}}}',
    'a {{AC{{FOTO}}CIONES}} b',
    '{{EV{{ACCIONES}}ENTO}}',
    '{{FOTO}} {{',
    '{{FOTO}}{{X}}',
    '{{{{FOTO}}{{EVENTO}}}}',
  ];
  for (const [i, p] of plantillas.entries()) {
    const ruta = path.join(r, `p${i}.md`);
    fs.writeFileSync(ruta, p, 'utf8');
    const res = await ejecutarSupervisor({ fotoDir, modelo: 'm', rutaPlantilla: ruta });
    assert.equal(res.ok, false, p);
    assert.match(res.motivo, /^plantilla: marcador sin reemplazar/, p);
  }
  assert.equal(llamadas(esc).length, 0);
});

test('verif C3: los tres marcadores repetidos en otro orden se aceptan y se reemplazan', async (t) => {
  const r = raiz(t);
  const esc = escenario(r);
  conClaudeFalso(t, esc);
  const fotoDir = escribir(path.join(r, 'f'), foto());
  const ruta = path.join(r, 'p.md');
  fs.writeFileSync(ruta, '{{FOTO}}#{{ACCIONES}}#{{EVENTO}}#{{EVENTO}}#{{FOTO}}#{{ACCIONES}}', 'utf8');
  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm', rutaPlantilla: ruta });
  assert.equal(res.ok, true, res.motivo);
  const prompt = llamadas(esc)[0].argv[1];
  const abs = path.resolve(fotoDir);
  const acc = 'extender, cancelar, relanzar, avisar';
  assert.equal(prompt, `${abs}#${acc}#tiempo#tiempo#${abs}#${acc}`);
  assert.ok(!prompt.includes('\0'));
});

// ------------------------------------------------------------------ C4

test('verif C4: --permission-mode dontAsk y ningun elemento auto', async (t) => {
  const r = raiz(t);
  const esc = escenario(r);
  conClaudeFalso(t, esc);
  const fotoDir = escribir(path.join(r, 'f'), foto());
  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm', effort: 'high' });
  assert.equal(res.ok, true, res.motivo);
  const { argv } = llamadas(esc)[0];
  const i = argv.indexOf('--permission-mode');
  assert.ok(i >= 0);
  assert.equal(argv[i + 1], 'dontAsk');
  assert.equal(argv.filter((a) => a === '--permission-mode').length, 1);
  assert.ok(!argv.includes('auto'));
  assert.ok(!argv.some((a) => /permission-mode[ =]auto/.test(a)));
});

// ------------------------------------------------------------------ C5

test('verif C5: entradas rechazadas con configuracion, sin lanzar y sin excepcion', async (t) => {
  const r = raiz(t);
  const esc = escenario(r);
  conClaudeFalso(t, esc);
  const fotoDir = escribir(path.join(r, 'f'), foto());
  for (const e of [undefined, null, 'x', 0, true, [], () => {}]) {
    const res = await ejecutarSupervisor(e);
    assert.equal(res.ok, false);
    assert.match(res.motivo, /^configuracion: /);
  }
  const res0 = await ejecutarSupervisor();
  assert.match(res0.motivo, /^configuracion: /);
  const casos = [
    [{ modelo: '   ' }, 'modelo'],
    [{ modelo: 5 }, 'modelo'],
    [{ modelo: undefined }, 'modelo'],
    [{ modelo: '\t\n' }, 'modelo'],
    [{ modelo: 'm', effort: '' }, 'effort'],
    [{ modelo: 'm', effort: 3 }, 'effort'],
    [{ modelo: 'm', effort: false }, 'effort'],
    [{ modelo: 'm', timeoutMinutos: '10' }, 'timeoutMinutos'],
    [{ modelo: 'm', timeoutMinutos: 0 }, 'timeoutMinutos'],
    [{ modelo: 'm', timeoutMinutos: -0 }, 'timeoutMinutos'],
    [{ modelo: 'm', timeoutMinutos: -1 }, 'timeoutMinutos'],
    [{ modelo: 'm', timeoutMinutos: 1.5 }, 'timeoutMinutos'],
    [{ modelo: 'm', timeoutMinutos: 0.5 }, 'timeoutMinutos'],
    [{ modelo: 'm', timeoutMinutos: 1n }, 'timeoutMinutos'],
    [{ modelo: 'm', timeoutMinutos: NaN }, 'timeoutMinutos'],
    [{ modelo: 'm', timeoutMinutos: Infinity }, 'timeoutMinutos'],
    [{ modelo: 'm', timeoutMinutos: null }, 'timeoutMinutos'],
  ];
  for (const [extra, campo] of casos) {
    const res = await ejecutarSupervisor({ fotoDir, ...extra });
    assert.equal(res.ok, false, campo);
    assert.ok(res.motivo.startsWith(`configuracion: ${campo} `), res.motivo);
  }
  assert.equal(llamadas(esc).length, 0);
});

test('verif C5: timeoutMinutos 1 y effort low lanzan; ausente lanza tambien', async (t) => {
  const r = raiz(t);
  const esc = escenario(r);
  conClaudeFalso(t, esc);
  const fotoDir = escribir(path.join(r, 'f'), foto());
  const a = await ejecutarSupervisor({ fotoDir, modelo: 'm', timeoutMinutos: 1 });
  assert.equal(a.ok, true, a.motivo);
  const b = await ejecutarSupervisor({ fotoDir, modelo: 'm', effort: 'low' });
  assert.equal(b.ok, true, b.motivo);
  const ls = llamadas(esc);
  assert.equal(ls.length, 2);
  assert.ok(!ls[0].argv.includes('--effort'));
  assert.equal(ls[1].argv[ls[1].argv.indexOf('--effort') + 1], 'low');
});

test('verif C5/C6: la foto invalida gana a la configuracion y un fallo interno no lanza', async (t) => {
  const r = raiz(t);
  const esc = escenario(r);
  conClaudeFalso(t, esc);
  const res = await ejecutarSupervisor({ fotoDir: path.join(r, 'nada'), modelo: 5, timeoutMinutos: 'x' });
  assert.match(res.motivo, /^foto invalida: /);
  const fotoDir = escribir(path.join(r, 'f'), foto());
  const proxy = new Proxy({ fotoDir, modelo: 'm' }, { get() { throw new Error('boom'); } });
  const rota = await ejecutarSupervisor(proxy);
  assert.deepEqual(rota, { ok: false, motivo: 'error interno: boom' });
  assert.equal(llamadas(esc).length, 0);
});

// ------------------------------------------------------------------ C7

test('verif C7: revisionAnterior vacia, faltante, no texto y valida', (t) => {
  const r = raiz(t);
  const ok = { hora: 'h', accion: 'a', causa: 'c' };
  for (const campo of ['hora', 'accion', 'causa']) {
    const vacio = validarFoto(escribir(path.join(r, `v-${campo}`), foto({ revisionAnterior: { ...ok, [campo]: '' } })));
    assert.deepEqual(vacio, { ok: false, motivo: `foto invalida: revisionAnterior.${campo} no puede ser vacio` });
    const falta = { ...ok };
    delete falta[campo];
    const f = validarFoto(escribir(path.join(r, `f-${campo}`), foto({ revisionAnterior: falta })));
    assert.deepEqual(f, { ok: false, motivo: `foto invalida: revisionAnterior.${campo} debe ser texto` });
    const n = validarFoto(escribir(path.join(r, `n-${campo}`), foto({ revisionAnterior: { ...ok, [campo]: 7 } })));
    assert.deepEqual(n, { ok: false, motivo: `foto invalida: revisionAnterior.${campo} debe ser texto` });
  }
  // orden: hora vacia antes que accion faltante; hora faltante antes que accion vacia
  const o1 = validarFoto(escribir(path.join(r, 'o1'), foto({ revisionAnterior: { hora: '', causa: 'c' } })));
  assert.equal(o1.motivo, 'foto invalida: revisionAnterior.hora no puede ser vacio');
  const o2 = validarFoto(escribir(path.join(r, 'o2'), foto({ revisionAnterior: { accion: '', causa: '' } })));
  assert.equal(o2.motivo, 'foto invalida: revisionAnterior.hora debe ser texto');
  const o3 = validarFoto(escribir(path.join(r, 'o3'), foto({ revisionAnterior: { hora: 'h', accion: 'a', causa: '' } })));
  assert.equal(o3.motivo, 'foto invalida: revisionAnterior.causa no puede ser vacio');
  assert.equal(validarFoto(escribir(path.join(r, 'ok'), foto({ revisionAnterior: ok }))).ok, true);
  assert.equal(validarFoto(escribir(path.join(r, 'nulo'), foto({ revisionAnterior: null }))).ok, true);
  assert.equal(validarFoto(escribir(path.join(r, 'esp'), foto({ revisionAnterior: { hora: ' ', accion: 'a', causa: 'c' } }))).ok, true);
});

// ------------------------------------------------------------------ C8

test('verif C8: la seccion Supervisor de script.md documenta lo pedido', () => {
  const texto = fs.readFileSync(RUTA_DOC, 'utf8').replace(/\r\n/g, '\n');
  const inicio = texto.indexOf('## Supervisor (`--supervisar`)');
  assert.ok(inicio >= 0);
  const fin = texto.indexOf('\n## ', inicio + 5);
  const s = texto.slice(inicio, fin === -1 ? undefined : fin).replace(/\s+/g, ' ');
  assert.ok(s.includes('--permission-mode dontAsk'));
  assert.ok(!s.includes('--permission-mode auto'));
  assert.ok(s.includes('solo lee la carpeta de la foto'));
  assert.ok(s.includes('`--modelo <valor>`, obligatorio, una sola vez'));
  assert.ok(s.includes('`--effort <valor>`, opcional, una sola vez'));
  assert.ok(s.includes('`--timeout <minutos>`, opcional, una sola vez'));
  assert.ok(s.includes('no empieza con `-`'));
  assert.ok(s.includes('`configuracion: `'));
  for (const v of ["`'10'`", '`0`', '`-1`', '`1.5`', '`1n`', '`NaN`']) assert.ok(s.includes(v), v);
  assert.ok(s.includes('revisionAnterior.<campo> no puede ser vacio'));
});
