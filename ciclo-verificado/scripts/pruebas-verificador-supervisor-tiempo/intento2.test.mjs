// Pruebas del verificador B6.3a (intento 2): observador real con cancelar,
// dos corridas seguidas y lectura de llamadas sin mezclar turnos de Claude.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { validarFoto } from '../ciclo.mjs';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUTA_CICLO = path.join(DIR, 'ciclo.mjs');
const AGY_FALSO = path.join(DIR, 'pruebas', 'agy-falso.mjs');
const CLAUDE_FALSO = path.join(DIR, 'pruebas', 'claude-falso.mjs');

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

function crearEntorno(t, ciclo = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-i2-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'T']);
  git(repo, ['config', 'user.email', 't@example.com']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'src', 'base.js'), 'export const x = 1;\n', 'utf8');
  fs.writeFileSync(path.join(repo, 'verificar.mjs'), 'process.exitCode = 0;\n', 'utf8');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.procesos/\n', 'utf8');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'inicial']);
  const bloque = path.join(raiz, 'bloques', 'b-i2');
  fs.mkdirSync(bloque, { recursive: true });
  const cfg = {
    repo,
    implementador: 'gemini-4-hydrogen-high',
    verificador: 'gemini-4-neon-high',
    permitidos: ['src/**'],
    pruebasVerificador: 'tests/verif',
    comandoPrueba: 'node verificar.mjs tests/verif',
    maxCorrecciones: 2,
    timeoutMinutos: 60,
    supervisor: {},
    ...ciclo,
  };
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz la tarea.\n', 'utf8');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: uno.\n- C2: dos.\n', 'utf8');
  return { raiz, repo, bloque, raizAgy: path.join(raiz, 'agy-conv'), raizClaude: path.join(raiz, 'claude-cfg') };
}

function jsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs.readFileSync(ruta, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}

function correr(env, { agy = [], claude = [], extraEnv = {}, sufijo = '' } = {}) {
  const escAgy = path.join(env.raiz, `agy${sufijo}.json`);
  const escClaude = path.join(env.raiz, `claude${sufijo}.json`);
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
      CLAUDE_CONFIG_DIR: env.raizClaude,
      CICLO_AGY_CONVERSACIONES: env.raizAgy,
      ...extraEnv,
    },
  });
  const rp = path.join(env.bloque, 'resultado.json');
  return {
    status: r.status,
    stderr: r.stderr,
    resultado: fs.existsSync(rp) ? JSON.parse(fs.readFileSync(rp, 'utf8')) : null,
    agy: jsonl(`${escAgy}.llamadas.jsonl`),
    claude: jsonl(`${escClaude}.llamadas.jsonl`),
  };
}

const veredicto = () => ({
  veredicto: 'APROBADO',
  criterios: [
    { id: 'C1', cumple: true, evidencia: 'ok' },
    { id: 'C2', cumple: true, evidencia: 'ok' },
  ],
  hallazgos: [],
  resumen: 'ok',
});

function pasoSup(structured, extra = {}) {
  return {
    salida: {
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: '',
      session_id: 'ses-sup',
      structured_output: structured,
      usage: { input_tokens: 1, output_tokens: 1 },
      total_cost_usd: 0.01,
    },
    ...extra,
  };
}
const supContinuar = () => pasoSup({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['ciclo.json'] });

function vivo(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function matar(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // ya termino
  }
}

test('cancelar con el observador de procesos real: el proceso ajeno lanzado antes sigue vivo y el del turno se cierra', async (t) => {
  const env = crearEntorno(t);
  const dirProc = path.join(env.repo, '.procesos');
  fs.mkdirSync(dirProc, { recursive: true });
  const scriptAjeno = path.join(dirProc, 'ajeno.mjs');
  const scriptTurno = path.join(dirProc, 'turno.mjs');
  fs.writeFileSync(scriptAjeno, 'setInterval(() => {}, 1000);\n', 'utf8');
  fs.writeFileSync(scriptTurno, 'setInterval(() => {}, 1000);\n', 'utf8');
  // El ajeno nombra el repo en su linea de comandos y nace antes del ciclo.
  const ajeno = spawn(process.execPath, [scriptAjeno], { stdio: 'ignore', windowsHide: true, detached: true });
  ajeno.unref();
  t.after(() => matar(ajeno.pid));
  await new Promise((r) => setTimeout(r, 300));
  const pidTurno = path.join(env.raiz, 'turno.pid');
  t.after(() => {
    if (fs.existsSync(pidTurno)) matar(Number(fs.readFileSync(pidTurno, 'utf8')));
  });

  const r = correr(env, {
    claude: [
      supContinuar(),
      pasoSup({ accion: 'cancelar', tipoCausa: 'agente', causa: 'no avanza', evidencia: ['log-cola.txt'] }),
    ],
    agy: [
      {
        lanzarProceso: { archivoPid: pidTurno, script: scriptTurno },
        esperarMs: 8000,
        salida: { conversation_id: 'c1', status: 'SUCCESS' },
      },
    ],
    extraEnv: {
      CICLO_PROCESOS_CMD: '',
      CICLO_POLL_PROCESOS_MS: '200',
      CICLO_AVISO_TIEMPO_MS: '1500',
      CICLO_TIMEOUT_AGY_MS: '7000',
    },
  });
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.resultado.codigo, 'SUPERVISOR');
  assert.equal(r.resultado.motivo, 'supervisor: no avanza');
  assert.equal(r.stderr.includes('TIEMPO_AGOTADO'), false);
  assert.equal(vivo(ajeno.pid), true, 'el proceso ajeno debe seguir vivo');
  assert.equal(
    r.resultado.procesosCerrados.some((p) => p.pid === ajeno.pid),
    false,
    JSON.stringify(r.resultado.procesosCerrados),
  );
  const pid = Number(fs.readFileSync(pidTurno, 'utf8'));
  const limite = Date.now() + 4000;
  while (vivo(pid) && Date.now() < limite) await new Promise((res) => setTimeout(res, 100));
  assert.equal(vivo(pid), false, 'el proceso del turno debe quedar cerrado');
});

test('C12: implementador extendido una vez y verificador sin aviso termina APROBADO; la segunda corrida rehace la foto sin restos', (t) => {
  const env = crearEntorno(t);
  const bandera = path.join(env.raiz, 'ext.flag');
  const r = correr(env, {
    claude: [
      supContinuar(),
      pasoSup({ accion: 'extender', tipoCausa: 'ninguna', causa: 'avanza', evidencia: ['diff.txt'] }, { avisarArchivo: bandera }),
    ],
    agy: [
      { escribir: { 'src/a.js': 'a\n' }, esperarArchivo: bandera, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
      { esperarMs: 20, salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: veredicto() } },
    ],
    // El aviso va despues de un turno corto con arranque lento.
    extraEnv: { CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '20000' },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.resultado.estado, 'APROBADO');
  const tiempo = r.resultado.supervisor.llamadas.filter((l) => l.evento === 'tiempo');
  assert.deepEqual(tiempo.map((l) => [l.turno, l.accion]), [['r0-implementador', 'extender']]);
  assert.equal(fs.existsSync(path.join(env.bloque, 'supervisor', 'tiempo-r0-verificador-1')), false);
  assert.equal(fs.existsSync(path.join(env.bloque, 'avisos.md')), false);
  const foto1 = path.join(env.bloque, 'supervisor', 'tiempo-r0-implementador-1');
  assert.equal(validarFoto(foto1).ok, true);
  fs.writeFileSync(path.join(foto1, 'resto.txt'), 'viejo', 'utf8');

  // Segunda corrida del mismo bloque: la foto 1 se rehace y la carpeta queda solo con sus archivos.
  git(env.repo, ['checkout', '--', '.']);
  fs.rmSync(path.join(env.repo, 'src', 'a.js'), { force: true });
  fs.rmSync(path.join(env.bloque, 'resultado.json'), { force: true });
  fs.rmSync(bandera, { force: true });
  const r2 = correr(env, {
    sufijo: '-2',
    claude: [
      supContinuar(),
      pasoSup({ accion: 'avisar', tipoCausa: 'agente', causa: 'lento', evidencia: ['log-cola.txt'] }, { avisarArchivo: bandera }),
    ],
    agy: [
      { escribir: { 'src/a.js': 'b\n' }, esperarArchivo: bandera, salida: { conversation_id: 'ci2', status: 'SUCCESS' } },
      { esperarMs: 20, salida: { conversation_id: 'cv2', status: 'SUCCESS', structured_output: veredicto() } },
    ],
    // El aviso va despues de un turno corto con arranque lento.
    extraEnv: { CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '20000' },
  });
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(r2.resultado.estado, 'APROBADO');
  assert.deepEqual(fs.readdirSync(foto1).sort(), ['diff.txt', 'foto.json', 'log-cola.txt']);
  const f = validarFoto(foto1).foto;
  assert.equal(f.revisionAnterior, null);
  assert.equal(f.turno.extensiones, 0);
});

test('C6 claude: la foto del verificador no trae llamadas de la sesion del implementador', (t) => {
  const env = crearEntorno(t, {
    implementador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
    verificador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
  });
  const tool = (id, cmd) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: cmd } }] } });
  const salida = (id, extra = {}) => ({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    session_id: id,
    total_cost_usd: 0.01,
    usage: { input_tokens: 1, output_tokens: 1 },
    ...extra,
  });
  // Cada turno espera a que el supervisor haya empezado a revisarlo.
  const revisadoImpl = path.join(env.raiz, 'revisado-impl.flag');
  const revisadoVerif = path.join(env.raiz, 'revisado-verif.flag');
  const r = correr(env, {
    claude: [
      supContinuar(),
      { escribir: { 'src/a.js': 'a\n' }, esperarArchivo: revisadoImpl, salida: salida('ses-impl'), sesion: { id: 'ses-impl', carpetaRepo: true, lineas: [tool('i1', 'echo impl')] } },
      pasoSup({ accion: 'extender', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['llamadas[0]'] }, { avisarArchivo: revisadoImpl }),
      { esperarArchivo: revisadoVerif, salida: salida('ses-verif', { structured_output: veredicto() }), sesion: { id: 'ses-verif', carpetaRepo: true, lineas: [tool('v1', 'echo verif')] } },
      pasoSup({ accion: 'extender', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['llamadas[0]'] }, { avisarArchivo: revisadoVerif }),
    ],
    extraEnv: { CICLO_AVISO_TIEMPO_MS: '3000', CICLO_TIMEOUT_AGY_MS: '20000' },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.resultado.estado, 'APROBADO');
  const fi = validarFoto(path.join(env.bloque, 'supervisor', 'tiempo-r0-implementador-1')).foto;
  assert.deepEqual(fi.llamadas, [{ herramienta: 'bash', detalle: 'echo impl' }]);
  const fv = validarFoto(path.join(env.bloque, 'supervisor', 'tiempo-r0-verificador-1')).foto;
  assert.deepEqual(fv.llamadas, [{ herramienta: 'bash', detalle: 'echo verif' }]);
  assert.equal(fv.detalleEvento.includes('Llamadas no disponibles'), false);
});
