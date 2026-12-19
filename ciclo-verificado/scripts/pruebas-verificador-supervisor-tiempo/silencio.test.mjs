// Pruebas del verificador B6.3a: un fallo al dejar el aviso no debe perderse en silencio.
// Los dos casos marcados `todo` documentan hallazgos; no hacen fallar la suite.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUTA_CICLO = path.join(DIR, 'ciclo.mjs');
const AGY_FALSO = path.join(DIR, 'pruebas', 'agy-falso.mjs');
const CLAUDE_FALSO = path.join(DIR, 'pruebas', 'claude-falso.mjs');

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

function armar(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ver-silencio-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'T']);
  git(repo, ['config', 'user.email', 't@example.com']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'src', 'base.js'), 'export const x = 1;\n');
  fs.writeFileSync(path.join(repo, 'src', 'pasa.flag'), 'ok\n');
  fs.writeFileSync(path.join(repo, 'verificar.mjs'), "import fs from 'node:fs'; process.exitCode = fs.existsSync('src/pasa.flag') ? 0 : 1;\n");
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'inicial']);
  const bloque = path.join(raiz, 'bloques', 'b-silencio');
  fs.mkdirSync(bloque, { recursive: true });
  fs.writeFileSync(
    path.join(bloque, 'ciclo.json'),
    JSON.stringify({
      repo,
      implementador: 'gemini-4-hydrogen-high',
      verificador: 'gemini-4-neon-high',
      permitidos: ['src/**'],
      pruebasVerificador: 'tests/verif',
      comandoPrueba: 'node verificar.mjs tests/verif',
      maxCorrecciones: 2,
      timeoutMinutos: 60,
      supervisor: {},
    }),
  );
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz la tarea.\n');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: uno.\n- C2: dos.\n');
  return { raiz, bloque };
}

const sup = (structured) => ({
  salida: {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: '',
    session_id: 'ses-sup',
    structured_output: structured,
    usage: { input_tokens: 8, output_tokens: 2 },
    total_cost_usd: 0.01,
  },
});

function correr(env, claude, agy, extraEnv) {
  const escAgy = path.join(env.raiz, 'agy.json');
  const escClaude = path.join(env.raiz, 'claude.json');
  fs.writeFileSync(escAgy, JSON.stringify(agy));
  fs.writeFileSync(escClaude, JSON.stringify(claude));
  const r = spawnSync(process.execPath, [RUTA_CICLO, env.bloque], {
    cwd: env.raiz,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_AGY: AGY_FALSO,
      AGY_FALSO_ESCENARIO: escAgy,
      CICLO_CLAUDE: CLAUDE_FALSO,
      CLAUDE_FALSO_ESCENARIO: escClaude,
      CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota.json'),
      CICLO_PROCESOS_CMD: 'ninguno',
      CICLO_CUPO_NAN: path.join(env.raiz, 'sin-cupo-nan.json'),
      CLAUDE_CONFIG_DIR: path.join(env.raiz, 'claude-config'),
      CICLO_AGY_CONVERSACIONES: path.join(env.raiz, 'agy-conversaciones'),
      ...extraEnv,
    },
  });
  const rp = path.join(env.bloque, 'resultado.json');
  return { status: r.status, stderr: r.stderr, resultado: fs.existsSync(rp) ? JSON.parse(fs.readFileSync(rp, 'utf8')) : null };
}

const impl = (extra = {}) => ({
  escribir: { 'src/a.js': 'export const a = 1;\n' },
  salida: { conversation_id: 'conv-impl', status: 'SUCCESS' },
  ...extra,
});

const previa = sup({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'bien', evidencia: ['ciclo.json'] });

test('control: con avisos.md normal, cancelar escala SUPERVISOR', (t) => {
  const env = armar(t);
  const r = correr(
    env,
    [previa, sup({ accion: 'cancelar', tipoCausa: 'contenido', causa: 'imposible', evidencia: ['criterios.md'] })],
    [impl({ esperarMs: 6000 })],
    { CICLO_AVISO_TIEMPO_MS: '500', CICLO_TIMEOUT_AGY_MS: '4500' },
  );
  assert.equal(r.resultado.codigo, 'SUPERVISOR', r.stderr);
});

test(
  'si no se puede escribir avisos.md, el cancelar no se pierde en silencio',
  (t) => {
    const env = armar(t);
    fs.mkdirSync(path.join(env.bloque, 'avisos.md'));
    const r = correr(
      env,
      [previa, sup({ accion: 'cancelar', tipoCausa: 'contenido', causa: 'imposible', evidencia: ['criterios.md'] })],
      [impl({ esperarMs: 6000 })],
      { CICLO_AVISO_TIEMPO_MS: '500', CICLO_TIMEOUT_AGY_MS: '2500' },
    );
    const fallas = r.resultado?.supervisor?.fallas ?? [];
    const registrado = fallas.some((f) => f.evento === 'tiempo') || /supervisor: fallo en tiempo/.test(r.stderr);
    assert.ok(r.resultado?.codigo === 'SUPERVISOR' || registrado, `codigo=${r.resultado?.codigo} fallas=${JSON.stringify(fallas)}`);
  },
);
