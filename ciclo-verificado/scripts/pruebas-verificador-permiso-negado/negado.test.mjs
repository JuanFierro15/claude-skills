import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.resolve(DIR, '..');
const RUTA_CICLO = path.join(SCRIPTS, 'ciclo.mjs');
const AGY = path.join(SCRIPTS, 'pruebas', 'agy-falso.mjs');
const CLAUDE = path.join(SCRIPTS, 'pruebas', 'claude-falso.mjs');
const ALLOW = ['command(node --test)', 'command(git diff)'];

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

function entorno(t, ciclo = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'vperm-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'T']);
  git(repo, ['config', 'user.email', 't@example.com']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'src', 'pasa.flag'), 'ok\n');
  fs.writeFileSync(
    path.join(repo, 'verificar.mjs'),
    "import fs from 'node:fs'; process.exitCode = fs.existsSync('src/pasa.flag') ? 0 : 1;\n",
  );
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'inicial']);
  const bloque = path.join(raiz, 'bloques', 'b1');
  fs.mkdirSync(bloque, { recursive: true });
  const cfg = {
    repo,
    implementador: 'gemini-4-hydrogen-high',
    verificador: 'gemini-4-neon-high',
    permitidos: ['src/**'],
    pruebasVerificador: 'tests/verif',
    comandoPrueba: 'node verificar.mjs',
    maxCorrecciones: 2,
    timeoutMinutos: 60,
    ...ciclo,
  };
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(cfg));
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz algo.\n');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: uno.\n- C2: dos.\n');
  return { raiz, repo, bloque, ajustes: path.join(bloque, 'logs', 'agy-settings.json') };
}

function jsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs.readFileSync(ruta, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}

function correr(env, { agy = [], claude = [], cwd = env.raiz } = {}) {
  const esc = path.join(env.raiz, 'agy.json');
  const escC = path.join(env.raiz, 'claude.json');
  fs.writeFileSync(esc, JSON.stringify(agy));
  fs.writeFileSync(escC, JSON.stringify(claude));
  const r = spawnSync(process.execPath, [RUTA_CICLO, env.bloque], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_AGY: AGY,
      AGY_FALSO_ESCENARIO: esc,
      CICLO_CLAUDE: CLAUDE,
      CLAUDE_FALSO_ESCENARIO: escC,
      CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota.json'),
      CICLO_PROCESOS_CMD: 'ninguno',
    },
  });
  const rp = path.join(env.bloque, 'resultado.json');
  return {
    status: r.status,
    stderr: r.stderr,
    resultado: fs.existsSync(rp) ? JSON.parse(fs.readFileSync(rp, 'utf8')) : null,
    llamadas: jsonl(`${esc}.llamadas.jsonl`),
    usage: jsonl(`${esc}.usage.jsonl`),
    claude: jsonl(`${escC}.llamadas.jsonl`),
  };
}

const ver = (veredicto, criterios, hallazgos = []) => ({
  veredicto,
  criterios: Object.entries(criterios).map(([id, cumple]) => ({ id, cumple, evidencia: `e ${id}` })),
  hallazgos,
  resumen: 'r',
});
const FALLA = ver('CAMBIOS', { C1: true, C2: false }, [
  { archivo: 'src/a.js', criterio: 'C2', bloqueante: true, descripcion: 'falla' },
]);
const OK2 = ver('APROBADO', { C2: true });
const implAgy = (c, extra = {}) => ({ escribir: { 'src/a.js': c }, salida: { conversation_id: 'ci', status: 'SUCCESS', ...extra } });
const verifAgy = (v, extra = {}) => ({ salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: v, ...extra } });
const salC = (session, structured, extra = {}) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: 'ok',
  session_id: session,
  total_cost_usd: 0.1,
  usage: { input_tokens: 1, output_tokens: 1 },
  ...(structured ? { structured_output: structured } : {}),
  ...extra,
});

function permisos(env, contenido = { permissions: { allow: ALLOW } }, nombre = 'permisos.json') {
  const ruta = path.join(env.bloque, nombre);
  fs.writeFileSync(ruta, typeof contenido === 'string' ? contenido : JSON.stringify(contenido));
  return ruta;
}

function contarSettings(argv) {
  return argv.filter((a) => a === '--settings').length;
}

const N = [{ display_name: 'npm test', action: 'command' }];
const OK = ver('APROBADO', { C1: true, C2: true });
const motivo = (rol, r, resto = '1 (npm test)') => `acciones negadas por agy en el turno del ${rol} (r${r}): ${resto}`;
const logDe = (env, f) => fs.existsSync(path.join(env.bloque, 'logs', f));
function esEscalado(r, m) {
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.resultado.estado, 'ESCALADO');
  assert.equal(r.resultado.codigo, 'PERMISO_NEGADO', r.stderr);
  assert.equal(r.resultado.motivo, m);
}

describe('Verificador PERMISO_NEGADO', () => {
  test('nombres: segundo y ultimo elemento, nulos y tipos raros', (t) => {
    const env = entorno(t);
    const raras = [{ display_name: 5, action: 'a1' }, null, 'texto', { display_name: '', action: '' }, { action: 'ultimo' }];
    const r = correr(env, { agy: [implAgy('v', { denied_actions: raras })] });
    esEscalado(r, motivo('implementador', 0, '5 (a1, ?, ?, ?, ultimo)'));
    assert.equal(r.llamadas.length, 1);
    assert.equal(logDe(env, 'r0-prueba.log'), false);
  });

  test('status ERROR, sin status, codigo de salida distinto de 0: tambien escala', (t) => {
    for (const [salida, codigoSalida] of [[{ status: 'ERROR' }, 1], [{}, 0], [{ status: 'SUCCESS' }, 3]]) {
      const env = entorno(t);
      const r = correr(env, { agy: [{ salida: { ...salida, denied_actions: N }, codigoSalida }] });
      esEscalado(r, motivo('implementador', 0));
    }
  });

  test('comando negado con texto de cuota no se lee como SIN_CUOTA', (t) => {
    const env = entorno(t);
    const r = correr(env, { agy: [{ salida: { status: 'ERROR', denied_actions: [{ display_name: 'echo quota exceeded' }] } }] });
    esEscalado(r, motivo('implementador', 0, '1 (echo quota exceeded)'));
  });

  test('verificador agy en r1 (segunda ronda) y en la ultima r2', (t) => {
    for (const ronda of [1, 2]) {
      const env = entorno(t);
      const agy = [implAgy('v0'), verifAgy(FALLA)];
      if (ronda === 2) agy.push(implAgy('v1'), verifAgy(ver('CAMBIOS', { C2: false }, FALLA.hallazgos)));
      agy.push(implAgy('vf'), verifAgy(OK2, { denied_actions: N }));
      const r = correr(env, { agy });
      esEscalado(r, motivo('verificador', ronda));
      assert.equal(r.llamadas.length, agy.length);
      assert.equal(r.resultado.correcciones, ronda);
      assert.equal(logDe(env, `r${ronda}-prueba.log`), false);
      assert.deepStrictEqual(r.resultado.consumo.at(-1).accionesNegadas, N);
    }
  });

  test('turno de reintento del verificador con acciones negadas', (t) => {
    const env = entorno(t);
    const r = correr(env, { agy: [implAgy('v'), { salida: { conversation_id: 'cv', status: 'SUCCESS' } }, verifAgy(OK, { denied_actions: N })] });
    esEscalado(r, motivo('verificador', 0));
    assert.equal(r.llamadas.length, 3);
    assert.equal(logDe(env, 'r0-prueba.log'), false);
  });

  test('correccion tras fallar la prueba final y sin conversation_id', (t) => {
    const env = entorno(t, { comandoPrueba: 'node -e "process.exit(1)"' });
    const r = correr(env, { agy: [implAgy('v0'), verifAgy(OK), implAgy('v1', { denied_actions: N })] });
    esEscalado(r, motivo('implementador', 1));
    const env2 = entorno(t);
    const r2 = correr(env2, { agy: [{ salida: { status: 'SUCCESS', denied_actions: N } }] });
    esEscalado(r2, motivo('implementador', 0));
    assert.equal(r2.resultado.conversaciones.implementador, null);
  });

  test('repetir el ciclo en el mismo bloque: el segundo corre limpio', (t) => {
    const env = entorno(t);
    esEscalado(correr(env, { agy: [implAgy('v', { denied_actions: N })] }), motivo('implementador', 0));
    fs.rmSync(path.join(env.raiz, 'agy.json.n'));
    const r = correr(env, { agy: [implAgy('w'), verifAgy(OK)] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.codigo, 'OK');
  });

  test('TIEMPO_AGOTADO tiene prioridad', (t) => {
    const env = entorno(t);
    process.env.CICLO_TIMEOUT_AGY_MS = '1500';
    t.after(() => delete process.env.CICLO_TIMEOUT_AGY_MS);
    // el JSON completo (sin el salto final) sale antes de colgarse
    const json = { status: 'SUCCESS', denied_actions: N };
    const corteByte = Buffer.byteLength(JSON.stringify(json));
    const r = correr(env, { agy: [{ salidaPartida: { json, corteByte, pausaMs: 8000 } }] });
    assert.equal(r.resultado.codigo, 'TIEMPO_AGOTADO', r.stderr);
    assert.deepStrictEqual(r.resultado.consumo[0].accionesNegadas, N);
    assert.ok(r.stderr.includes('acciones negadas por agy: 1 (npm test)'), r.stderr);
  });

  test('verificador: HEAD_CAMBIO y SIN_CUOTA tienen prioridad', (t) => {
    const env = entorno(t);
    const a = correr(env, { agy: [implAgy('v'), { escribir: { 'tests/verif/x.txt': 'x' }, commit: true, salida: { status: 'SUCCESS', denied_actions: N } }] });
    assert.equal(a.resultado.codigo, 'HEAD_CAMBIO', a.stderr);
    const env2 = entorno(t);
    const b = correr(env2, { agy: [implAgy('v'), { salida: { status: 'ERROR', error: 'RESOURCE_EXHAUSTED quota', denied_actions: N } }] });
    assert.equal(b.resultado.codigo, 'SIN_CUOTA', b.stderr);
  });

  test('Claude implementador con permission_denials y denied_actions no escala', (t) => {
    const env = entorno(t, { implementador: { motor: 'claude', modelo: 'sonnet' } });
    const r = correr(env, {
      claude: [{ escribir: { 'src/a.js': 'v' }, salida: salC('si', null, { permission_denials: [{ tool_name: 'Bash' }], denied_actions: N }) }],
      agy: [verifAgy(OK)],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.deepStrictEqual(r.resultado.consumo.map((c) => c.accionesNegadas), [null, []]);
  });

  test('respaldo activo (Claude + Claude) nunca escala por permisos', (t) => {
    const env = entorno(t, {
      respaldo: { implementador: { motor: 'claude', modelo: 'sonnet' }, verificador: { motor: 'claude', modelo: 'opus' } },
      costoEstimadoBloque: 0.99,
    });
    const r = correr(env, {
      claude: [
        { escribir: { 'src/a.js': 'v' }, salida: salC('a', null, { permission_denials: [{}] }) },
        { salida: salC('b', OK, { permission_denials: [{}] }) },
      ],
    });
    assert.equal(r.resultado.parUsado, 'respaldo', r.stderr);
    assert.equal(r.status, 0, r.stderr);
  });
});
