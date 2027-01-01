// Pruebas de la supervision de tiempo al 80 % (B6.3a): vigia en procesos,
// msAvisoTiempo, foto tiempo, lectores de llamadas, acciones, avisos.md, fallas y documentacion.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  agregarAvisoMd,
  armarFotoTiempo,
  buscarConversacionAgyNueva,
  buscarSesionClaudeNueva,
  carpetaRepoClaude,
  leerLlamadasTurno,
  leerLlamadasTurnoAgy,
  leerLlamadasTurnoClaude,
  llamadasDesdeConversacionAgy,
  llamadasDesdeEventos,
  llamadasDesdeSesionClaude,
  msAvisoTiempo,
  resolverAvisoTiempoMs,
  validarFoto,
} from './ciclo.mjs';
import { ejecutarProcesoConLimite } from './lib/procesos.mjs';
import {
  agregarPasosAgy,
  crearBaseSinTablaSteps,
  ESTADO_NEGADA,
  ESTADO_SIN_TERMINAR,
  ESTADO_TERMINO,
} from './pruebas/agy-sqlite.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const RAIZ_SKILL = path.resolve(DIR, '..');
const RUTA_CICLO = path.join(DIR, 'ciclo.mjs');
const AGY_FALSO = path.join(DIR, 'pruebas', 'agy-falso.mjs');
const CLAUDE_FALSO = path.join(DIR, 'pruebas', 'claude-falso.mjs');
const OPENCODE_FALSO = path.join(DIR, 'pruebas', 'opencode-falso.mjs');

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

function crearEntorno(t, ciclo = {}, opciones = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'sup-tiempo-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'T']);
  git(repo, ['config', 'user.email', 't@example.com']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'src', 'base.js'), 'export const x = 1;\n', 'utf8');
  fs.writeFileSync(path.join(repo, 'src', 'pasa.flag'), 'ok\n', 'utf8');
  fs.writeFileSync(
    path.join(repo, 'verificar.mjs'),
    "import fs from 'node:fs'; process.exitCode = fs.existsSync('src/pasa.flag') ? 0 : 1;\n",
    'utf8',
  );
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'inicial']);

  const bloqueNombre = opciones.bloqueNombre ?? 'b-tiempo';
  const bloque = path.join(raiz, 'bloques', bloqueNombre);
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
    ...ciclo,
  };
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz la tarea.\n', 'utf8');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: uno.\n- C2: dos.\n', 'utf8');
  return {
    raiz,
    repo,
    bloque,
    bloqueNombre,
    raizAgy: path.join(raiz, 'agy-conversaciones'),
    raizClaude: path.join(raiz, 'claude-config'),
  };
}

function jsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs
    .readFileSync(ruta, 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((linea) => JSON.parse(linea));
}

function correr(env, { agy = [], claude = [], opencode = [], extraEnv = {} } = {}) {
  const escAgy = path.join(env.raiz, 'agy.json');
  const escClaude = path.join(env.raiz, 'claude.json');
  const escOpencode = path.join(env.raiz, 'opencode.json');
  fs.writeFileSync(escAgy, JSON.stringify(agy));
  fs.writeFileSync(escClaude, JSON.stringify(claude));
  fs.writeFileSync(escOpencode, JSON.stringify(opencode));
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
      CICLO_OPENCODE: OPENCODE_FALSO,
      OPENCODE_FALSO_ESCENARIO: escOpencode,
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
    stdout: r.stdout,
    stderr: r.stderr,
    resultado: fs.existsSync(rp) ? JSON.parse(fs.readFileSync(rp, 'utf8')) : null,
    agy: jsonl(`${escAgy}.llamadas.jsonl`),
    claude: jsonl(`${escClaude}.llamadas.jsonl`),
    opencode: jsonl(`${escOpencode}.llamadas.jsonl`),
  };
}

const veredictoBloque = (tipo = 'APROBADO') => ({
  veredicto: tipo,
  criterios: [
    { id: 'C1', cumple: true, evidencia: 'ok 1' },
    { id: 'C2', cumple: true, evidencia: 'ok 2' },
  ],
  hallazgos: [],
  resumen: 'ok',
});

const implAgy = (extra = {}) => ({
  escribir: { 'src/a.js': 'export const a = 1;\n' },
  salida: { conversation_id: 'conv-impl', status: 'SUCCESS' },
  ...extra,
});

const verifAgy = (extra = {}) => ({
  salida: { conversation_id: 'conv-verif', status: 'SUCCESS', structured_output: veredictoBloque() },
  ...extra,
});

const implClaude = (extra = {}) => ({
  escribir: { 'src/a.js': 'export const a = 1;\n' },
  salida: {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    session_id: 'ses-impl',
    total_cost_usd: 0.05,
    usage: { input_tokens: 10, output_tokens: 5 },
  },
  ...extra,
});

const verifClaude = (extra = {}) => ({
  salida: {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    session_id: 'ses-verif',
    total_cost_usd: 0.1,
    usage: { input_tokens: 20, output_tokens: 10 },
    structured_output: veredictoBloque(),
  },
  ...extra,
});

const implOpencode = (extra = {}) => ({
  escribir: { 'src/a.js': 'export const a = 1;\n' },
  salida: [
    { type: 'step_start', sessionID: 'oc-impl' },
    { type: 'text', part: { text: 'ok' } },
    { type: 'step_finish', part: { tokens: { input: 5, output: 2, reasoning: 0, cache: { read: 0 } } } },
  ],
  ...extra,
});

const verifOpencode = (extra = {}) => ({
  salida: [
    { type: 'step_start', sessionID: 'oc-verif' },
    { type: 'text', part: { text: JSON.stringify(veredictoBloque()) } },
    { type: 'step_finish', part: { tokens: { input: 5, output: 2, reasoning: 0, cache: { read: 0 } } } },
  ],
  ...extra,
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
      usage: { input_tokens: 80, cache_creation_input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 12 },
      total_cost_usd: 0.01,
    },
    ...extra,
  };
}

const supContinuar = () =>
  pasoSup({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'todo bien', evidencia: ['ciclo.json'] });

function valorDe(argv, opcion) {
  const idx = argv.indexOf(opcion);
  assert.notEqual(idx, -1, `falta ${opcion} en ${JSON.stringify(argv)}`);
  return argv[idx + 1];
}

function conEnv(t, variables) {
  const prev = {};
  for (const [k, v] of Object.entries(variables)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

// ------------------------------------------------------------------------- C3

describe('C3. msAvisoTiempo y CICLO_AVISO_TIEMPO_MS', () => {
  test('msAvisoTiempo calcula Math.floor(timeoutMinutos * 60000 * 0.8)', () => {
    assert.equal(msAvisoTiempo(1), 48000);
    assert.equal(msAvisoTiempo(90), 4320000);
    assert.equal(msAvisoTiempo(3), 144000);
  });

  test('CICLO_AVISO_TIEMPO_MS reemplaza solo con numero finito > 0 y respeta el tope 2147483647', (t) => {
    assert.equal(resolverAvisoTiempoMs(3, '250'), 250);
    assert.equal(resolverAvisoTiempoMs(3, '250.9'), 250);
    assert.equal(resolverAvisoTiempoMs(3, '0.5'), 1);
    assert.equal(resolverAvisoTiempoMs(3, '99999999999'), 2147483647);
    assert.equal(resolverAvisoTiempoMs(100000, undefined), 2147483647);
    for (const invalido of ['0', '-5', 'abc', '', '   ', 'Infinity', undefined]) {
      assert.equal(resolverAvisoTiempoMs(3, invalido), 144000, `valor=${String(invalido)}`);
    }
    conEnv(t, { CICLO_AVISO_TIEMPO_MS: '321' });
    assert.equal(resolverAvisoTiempoMs(3), 321);
  });
});

// ------------------------------------------------------------------------- C2

describe('C2. vigia en ejecutarProcesoConLimite', () => {
  test('sin vigia devuelve el resultado de siempre sin cortado', async () => {
    const ok = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', 'process.stdout.write("hola")'],
      limiteMs: 5000,
    });
    assert.equal(Object.hasOwn(ok, 'cortado'), false);
    assert.equal(ok.timedOut, false);
    assert.equal(ok.exitCode, 0);
    assert.equal(ok.stdout, 'hola');

    const timeout = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', 'setTimeout(() => {}, 5000)'],
      limiteMs: 120,
    });
    assert.equal(Object.hasOwn(timeout, 'cortado'), false);
    assert.equal(timeout.timedOut, true);
    assert.equal(timeout.exitCode, null);
  });

  test('con vigia: avisoMs enorme se topea a 2147483647 y error de arranque trae cortado: false', async (t) => {
    let llamado = false;
    const rapido = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', 'setTimeout(() => {}, 60)'],
      limiteMs: 2000,
      vigia: {
        avisoMs: 99999999999,
        alAviso: async () => {
          llamado = true;
          return 'cortar';
        },
      },
    });
    assert.equal(llamado, false);
    assert.equal(rapido.cortado, false);

    // Error de arranque por evento error (comando inexistente).
    const noExiste = await ejecutarProcesoConLimite({
      cmd: path.join(os.tmpdir(), 'binario-inexistente-vigia-12345.exe'),
      args: [],
      limiteMs: 2000,
      vigia: { avisoMs: 50, alAviso: async () => 'cortar' },
    });
    assert.ok(noExiste.spawnError);
    assert.equal(noExiste.cortado, false);

    // Error de arranque sincrono (cwd inexistente o null bytes en cmd segun plataforma -> atrapado en catch de spawn).
    const dirInexistente = path.join(os.tmpdir(), `no-existe-cwd-${Date.now()}`);
    t.after(() => {});
    const errSync = await ejecutarProcesoConLimite({
      cmd: 'node\0bad',
      args: [],
      cwd: dirInexistente,
      limiteMs: 2000,
      vigia: { avisoMs: 50, alAviso: async () => 'cortar' },
    });
    assert.ok(errSync.spawnError);
    assert.equal(errSync.cortado, false);
  });

  test('alAviso recibe salida parcial y transcurridoMs, y extender reinicia el limite duro', async (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-extender-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const bandera = path.join(raiz, 'segundo-aviso.flag');
    const avisos = [];
    const res = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: [
        '-e',
        `process.stdout.write("out1\\n"); process.stderr.write("err1\\n"); const espera = setInterval(() => { if (require("node:fs").existsSync(${JSON.stringify(bandera)})) { clearInterval(espera); process.stdout.write("fin"); } }, 20);`,
      ],
      // El segundo aviso (2 * avisoMs) llega despues del primer limite duro.
      limiteMs: 4600,
      vigia: {
        avisoMs: 2500,
        alAviso: async (datos) => {
          avisos.push(datos);
          if (avisos.length === 2) fs.writeFileSync(bandera, 'listo', 'utf8');
          return 'extender';
        },
      },
    });
    assert.equal(res.timedOut, false);
    assert.equal(res.cortado, false);
    assert.equal(res.exitCode, 0);
    assert.ok(res.stdout.includes('fin'));
    assert.ok(avisos.length >= 2);
    assert.ok(avisos[0].stdout.includes('out1'));
    assert.ok(avisos[0].stderr.includes('err1'));
    assert.ok(avisos[0].combinada.includes('out1') && avisos[0].combinada.includes('err1'));
    assert.ok(avisos[0].transcurridoMs >= 80);
  });

  test('cortar mata el proceso y devuelve cortado: true y timedOut: false', async () => {
    const res = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', 'process.stdout.write("parcial"); setTimeout(() => {}, 10000);'],
      limiteMs: 5000,
      vigia: {
        avisoMs: 120,
        alAviso: async () => 'cortar',
      },
    });
    assert.equal(res.cortado, true);
    assert.equal(res.timedOut, false);
    assert.equal(res.exitCode, null);
    assert.ok(res.stdout.includes('parcial'));
  });

  test('cierre forzado tras 500ms con nieto desprendido: cortar da cortado:true y limite duro da timedOut:true, cortado:false', async (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-nieto-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));

    // El archivo del PID aparece cuando el intermediario ya salio: desde ahi
    // taskkill /T no alcanza al nieto. Con `banderaSalida` el padre sale solo.
    const lanzarConNieto = (archivoPid, banderaSalida, nietoMs = 8000) => {
      const temporal = `${archivoPid}.tmp`;
      const codigoNieto = `setTimeout(() => {}, ${nietoMs});`;
      const codigoIntermedio = [
        "const { spawn } = require('node:child_process');",
        "const fs = require('node:fs');",
        `const nieto = spawn(process.execPath, ['-e', ${JSON.stringify(codigoNieto)}], { detached: true, stdio: ['ignore', 1, 2], windowsHide: true });`,
        'nieto.unref();',
        `fs.writeFileSync(${JSON.stringify(temporal)}, String(nieto.pid));`,
      ].join(' ');
      return [
        "const { spawn } = require('node:child_process');",
        "const fs = require('node:fs');",
        `const intermedio = spawn(process.execPath, ['-e', ${JSON.stringify(codigoIntermedio)}], { stdio: ['ignore', 1, 2], windowsHide: true });`,
        `intermedio.on('exit', () => fs.renameSync(${JSON.stringify(temporal)}, ${JSON.stringify(archivoPid)}));`,
        banderaSalida === null
          ? 'setTimeout(() => {}, 20000);'
          : `setInterval(() => { if (fs.existsSync(${JSON.stringify(archivoPid)}) && fs.existsSync(${JSON.stringify(banderaSalida)})) process.exit(0); }, 20);`,
      ].join(' ');
    };

    const esperarHecho = async (hecho) => {
      const tope = Date.now() + 12000;
      while (!hecho() && Date.now() < tope) {
        await new Promise((r) => setTimeout(r, 20));
      }
    };

    const matarPid = (archivoPid) => {
      if (!fs.existsSync(archivoPid)) return;
      const pid = Number(fs.readFileSync(archivoPid, 'utf8'));
      if (Number.isInteger(pid) && pid > 0) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // Ya termino
        }
      }
    };

    // 1) cortar con nieto via intermediario -> taskkill no lo alcanza, close se retrasa >500ms y entra forceTimer de terminarPorCorte.
    const pid1 = path.join(raiz, 'p1.pid');
    t.after(() => matarPid(pid1));
    let inicioCorte = null;
    const resCorte = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', lanzarConNieto(pid1, null)],
      limiteMs: 15000,
      vigia: {
        avisoMs: 220,
        alAviso: async () => {
          await esperarHecho(() => fs.existsSync(pid1));
          inicioCorte = Date.now();
          return 'cortar';
        },
      },
    });
    assert.ok(Date.now() - inicioCorte >= 490, `debe esperar los 500ms del forceTimer: ${Date.now() - inicioCorte}`);
    assert.equal(resCorte.cortado, true);
    assert.equal(resCorte.timedOut, false);
    assert.equal(resCorte.exitCode, null);

    // 2) limite duro con nieto manteniendo stdout abierto -> entra a forceTimer de programarLimiteDuro.
    const pid2 = path.join(raiz, 'p2.pid');
    t.after(() => matarPid(pid2));
    const resTimeout = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', lanzarConNieto(pid2, null)],
      limiteMs: 3000,
      vigia: { avisoMs: 100, alAviso: async () => 'seguir' },
    });
    assert.equal(resTimeout.timedOut, true);
    assert.equal(resTimeout.cortado, false);

    // 3) cortar llega despues del limite duro pero ANTES de close (mientras nieto retiene stdout) -> ignora cortar.
    const pid3 = path.join(raiz, 'p3.pid');
    t.after(() => matarPid(pid3));
    const resTardioLimite = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', lanzarConNieto(pid3, null)],
      limiteMs: 3000,
      vigia: {
        avisoMs: 80,
        alAviso: async ({ sigueActivo }) => {
          await esperarHecho(() => fs.existsSync(pid3) && !sigueActivo());
          return 'cortar';
        },
      },
    });
    assert.equal(resTardioLimite.timedOut, true);
    assert.equal(resTardioLimite.cortado, false);

    // 4) padre sale normalmente (finMs !== null) mientras alAviso esta pendiente, pero nieto retiene stdout (settled sigue false).
    const pid4 = path.join(raiz, 'p4.pid');
    t.after(() => matarPid(pid4));
    const salir4 = path.join(raiz, 'p4.salir');
    const resTardioExit = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', lanzarConNieto(pid4, salir4, 4000)],
      limiteMs: 15000,
      vigia: {
        avisoMs: 80,
        alAviso: async ({ sigueActivo }) => {
          fs.writeFileSync(salir4, 'listo', 'utf8');
          await esperarHecho(() => !sigueActivo());
          return 'cortar';
        },
      },
    });
    assert.equal(resTardioExit.cortado, false);
    assert.equal(resTardioExit.timedOut, false);
    assert.equal(resTardioExit.exitCode, 0);
  });

  test('seguir deja seguir sin otro aviso hasta el limite duro (timedOut: true)', async () => {
    let llamadas = 0;
    const res = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', 'setTimeout(() => {}, 5000);'],
      limiteMs: 350,
      vigia: {
        avisoMs: 100,
        alAviso: async () => {
          llamadas += 1;
          return 'seguir';
        },
      },
    });
    assert.equal(llamadas, 1);
    assert.equal(res.timedOut, true);
    assert.equal(res.cortado, false);
  });

  test('si alAviso lanza o rechaza cuenta como seguir', async () => {
    for (const fn of [
      () => {
        throw new Error('boom sync');
      },
      async () => {
        throw new Error('boom async');
      },
    ]) {
      let llamadas = 0;
      const res = await ejecutarProcesoConLimite({
        cmd: process.execPath,
        args: ['-e', 'setTimeout(() => {}, 5000);'],
        limiteMs: 320,
        vigia: {
          avisoMs: 90,
          alAviso: () => {
            llamadas += 1;
            return fn();
          },
        },
      });
      assert.equal(llamadas, 1);
      assert.equal(res.timedOut, true);
      assert.equal(res.cortado, false);
    }
  });

  test('no llama alAviso si termina antes de avisoMs, ni dos veces a la vez, ni aplica decision tras close', async () => {
    let llamadasRapido = 0;
    const rapido = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', 'process.stdout.write("ya")'],
      limiteMs: 60000,
      vigia: {
        avisoMs: 30000,
        alAviso: async () => {
          llamadasRapido += 1;
          return 'cortar';
        },
      },
    });
    assert.equal(llamadasRapido, 0);
    assert.equal(rapido.cortado, false);
    assert.equal(rapido.exitCode, 0);

    // La decision llega cuando el proceso ya cerro, tarde lo que tarde en arrancar. Si se
    // aplicara, `extender` programaria otro aviso a los 80 ms.
    let llamadasPendiente = 0;
    let avisarCierre;
    const cierre = new Promise((resolve) => (avisarCierre = resolve));
    const resTerminoAntes = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', 'setTimeout(() => { process.stdout.write("listo"); }, 220);'],
      limiteMs: 30000,
      vigia: {
        avisoMs: 80,
        alAviso: async () => {
          llamadasPendiente += 1;
          await cierre;
          return llamadasPendiente === 1 ? 'extender' : 'seguir';
        },
      },
    });
    avisarCierre();
    await new Promise((r) => setTimeout(r, 1000));
    assert.equal(llamadasPendiente, 1);
    assert.equal(resTerminoAntes.cortado, false);
    assert.equal(resTerminoAntes.exitCode, 0);
  });
});

// ------------------------------------------------------------------------- C1

describe('C1. sin supervisor no cambia nada', () => {
  test('sin supervisor con agy y claude, incluso con CICLO_AVISO_TIEMPO_MS menor que el turno', (t) => {
    for (const extra of [{}, { supervisor: null }]) {
      const env = crearEntorno(t, extra);
      const r = correr(env, {
        agy: [implAgy({ esperarMs: 200 }), verifAgy()],
        extraEnv: { CICLO_AVISO_TIEMPO_MS: '60' },
      });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.resultado.estado, 'APROBADO');
      assert.equal(r.resultado.codigo, 'OK');
      assert.equal(r.claude.length, 0);
      assert.equal(valorDe(r.agy[0].argv, '--print-timeout'), '60m');
      assert.equal(valorDe(r.agy[1].argv, '--print-timeout'), '60m');
      assert.equal(Object.hasOwn(r.resultado, 'supervisor'), false);
      assert.equal(fs.existsSync(path.join(env.bloque, 'avisos.md')), false);
      assert.equal(fs.existsSync(path.join(env.bloque, 'supervisor')), false);
    }

    const envCl = crearEntorno(t, {
      implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
      verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
    });
    const rCl = correr(envCl, {
      claude: [implClaude({ esperarMs: 200 }), verifClaude()],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '60' },
    });
    assert.equal(rCl.status, 0, rCl.stderr);
    assert.equal(rCl.resultado.estado, 'APROBADO');
    assert.equal(rCl.claude.length, 2);
    assert.equal(Object.hasOwn(rCl.resultado, 'supervisor'), false);
    assert.equal(fs.existsSync(path.join(envCl.bloque, 'avisos.md')), false);
    assert.equal(fs.existsSync(path.join(envCl.bloque, 'supervisor')), false);
  });
});

// ------------------------------------------------------------------------- C4

describe('C4. --print-timeout 0s y supervisor sin vigia', () => {
  test('con supervisor, agy recibe --print-timeout 0s y el supervisor nunca corre con vigia', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      // El supervisor dura mas que el aviso: con vigia, lo recibiria.
      claude: [{ ...supContinuar(), esperarMs: 2900 }],
      agy: [implAgy({ esperarMs: 20 }), verifAgy({ esperarMs: 20 })],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '20000' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.claude.length, 1);
    assert.equal(valorDe(r.agy[0].argv, '--print-timeout'), '0s');
    assert.equal(valorDe(r.agy[1].argv, '--print-timeout'), '0s');
  });
});

// --------------------------------------------------------------------- C5 & C6

describe('C5 y C6. armarFotoTiempo, agregarAvisoMd y lectores de llamadas', () => {
  test('armarFotoTiempo: limpia carpeta, log-cola con salto final, sin cambios, diff > 200k, diff-desde-revision, minutos y git invalido', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const vieja = path.join(env.bloque, 'supervisor', 'tiempo-r0-implementador-1');
    fs.mkdirSync(vieja, { recursive: true });
    fs.writeFileSync(path.join(vieja, 'basura.txt'), 'viejo', 'utf8');

    // Repo sin cambios: verifica (sin cambios), diff corto sin [diff cortado], statAnterior ignorado en rev 1 y minutos redondeado.
    const salida250ConSalto = `${Array.from({ length: 250 }, (_, i) => `linea ${i + 1}`).join('\n')}\n`;
    const rev1 = armarFotoTiempo({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      repo: env.repo,
      rol: 'implementador',
      motor: 'opencode',
      modelo: 'nan/deepseek-v4-flash#high',
      ronda: 0,
      revision: 1,
      minutosTranscurridos: 5.9,
      timeoutMinutos: 60,
      extensiones: 0,
      prompt: 'Prompt 1',
      salidaParcial: salida250ConSalto,
      statAnterior: 'no debe usarse en r1',
      revisionAnterior: undefined,
      lecturaLlamadas: { disponible: true, llamadas: [] },
    });
    assert.equal(fs.existsSync(path.join(rev1.fotoDir, 'basura.txt')), false);
    assert.equal(fs.existsSync(path.join(rev1.fotoDir, 'diff-desde-revision.txt')), false);
    const val1 = validarFoto(rev1.fotoDir);
    assert.equal(val1.ok, true, val1.motivo);
    assert.equal(val1.foto.turno.minutosTranscurridos, 5);
    assert.equal(val1.foto.revisionAnterior, null);
    assert.equal(val1.foto.detalleEvento, 'Prompt 1');
    const diffLimpio = fs.readFileSync(path.join(rev1.fotoDir, 'diff.txt'), 'utf8');
    assert.ok(diffLimpio.includes('## git status --short\n(sin cambios)'));
    assert.ok(diffLimpio.includes('## git diff HEAD\n(sin cambios)'));
    assert.equal(diffLimpio.includes('[diff cortado]'), false);
    const colaLineas = fs.readFileSync(path.join(rev1.fotoDir, 'log-cola.txt'), 'utf8').split('\n');
    assert.equal(colaLineas.length, 200);
    assert.equal(colaLineas[0], 'linea 51');
    assert.equal(colaLineas.at(-1), 'linea 250');

    // Revision 2 con statAnterior null no crea diff-desde-revision.txt; con disponible: false arma detalleEvento exacto.
    const rev2SinStat = armarFotoTiempo({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      repo: env.repo,
      rol: 'implementador',
      motor: 'opencode',
      modelo: 'm',
      ronda: 0,
      revision: 2,
      minutosTranscurridos: -3,
      timeoutMinutos: 60,
      extensiones: 0,
      prompt: 'Prompt Sin',
      salidaParcial: null,
      statAnterior: null,
      lecturaLlamadas: { disponible: false, motivo: 'dos sesiones nuevas', llamadas: [] },
    });
    assert.equal(fs.existsSync(path.join(rev2SinStat.fotoDir, 'diff-desde-revision.txt')), false);
    assert.equal(rev2SinStat.foto.turno.minutosTranscurridos, 0);
    assert.equal(rev2SinStat.foto.detalleEvento, 'Prompt Sin\n\nLlamadas no disponibles: dos sesiones nuevas');
    assert.equal(fs.readFileSync(path.join(rev2SinStat.fotoDir, 'log-cola.txt'), 'utf8'), '');

    // Tope de 30 llamadas en armarFotoTiempo y diff-desde-revision con Ahora (sin cambios).
    const rev2Tope = armarFotoTiempo({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      repo: env.repo,
      rol: 'implementador',
      motor: 'opencode',
      modelo: 'm',
      ronda: 0,
      revision: 2,
      minutosTranscurridos: 1,
      timeoutMinutos: 60,
      extensiones: 0,
      prompt: 'Prompt Tope',
      statAnterior: ' src/base.js | 1 +',
      lecturaLlamadas: {
        disponible: true,
        llamadas: Array.from({ length: 35 }, (_, i) => ({ herramienta: 'read', detalle: `f${i}` })),
      },
    });
    assert.equal(rev2Tope.foto.llamadas.length, 30);
    assert.equal(rev2Tope.foto.llamadas[0].detalle, 'f5');
    const diffRevAhoraVacio = fs.readFileSync(path.join(rev2Tope.fotoDir, 'diff-desde-revision.txt'), 'utf8');
    assert.ok(diffRevAhoraVacio.includes('## Revision anterior\n src/base.js | 1 +'));
    assert.ok(diffRevAhoraVacio.includes('## Ahora\n(sin cambios)'));

    // Cambio grande > 200k + revision 2 con statAnterior vacio -> (sin cambios) y [diff cortado].
    fs.writeFileSync(path.join(env.repo, 'src', 'base.js'), `// ${'z'.repeat(210000)}\n`, 'utf8');
    const revAnterior = { hora: '2026-12-18T10:00:00.000Z', accion: 'extender', causa: 'avanza bien' };
    const rev2 = armarFotoTiempo({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      repo: env.repo,
      rol: 'implementador',
      motor: 'opencode',
      modelo: 'm',
      ronda: 0,
      revision: 2,
      minutosTranscurridos: 10,
      timeoutMinutos: 60,
      extensiones: 1,
      prompt: 'Prompt 2',
      salidaParcial: '',
      revisionAnterior: revAnterior,
      statAnterior: rev1.statActual,
      lecturaLlamadas: { disponible: true, llamadas: [] },
    });
    assert.deepEqual(rev2.foto.revisionAnterior, revAnterior);
    const diffCortado = fs.readFileSync(path.join(rev2.fotoDir, 'diff.txt'), 'utf8');
    assert.ok(diffCortado.length <= 200000);
    assert.ok(diffCortado.trimEnd().endsWith('[diff cortado]'));
    const diffRev = fs.readFileSync(path.join(rev2.fotoDir, 'diff-desde-revision.txt'), 'utf8');
    assert.ok(diffRev.includes('## Revision anterior\n(sin cambios)'));
    assert.ok(diffRev.includes('## Ahora\n'));
    assert.ok(diffRev.includes('src/base.js'));

    // Repo que no es git -> falla en git status; repo git sin commits -> falla en git diff HEAD.
    const noRepo = path.join(env.raiz, 'no-es-repo');
    fs.mkdirSync(noRepo, { recursive: true });
    assert.throws(
      () =>
        armarFotoTiempo({
          bloqueDir: env.bloque,
          bloque: env.bloqueNombre,
          repo: noRepo,
          rol: 'implementador',
          motor: 'agy',
          modelo: 'm',
          ronda: 0,
          revision: 1,
          minutosTranscurridos: 0,
          timeoutMinutos: 60,
          extensiones: 0,
          prompt: 'P',
          lecturaLlamadas: { disponible: true, llamadas: [] },
        }),
      { name: 'Error', message: 'no se pudo ejecutar git status --short' },
    );

    const sinCommits = path.join(env.raiz, 'sin-commits');
    fs.mkdirSync(sinCommits, { recursive: true });
    git(sinCommits, ['init']);
    assert.throws(
      () =>
        armarFotoTiempo({
          bloqueDir: env.bloque,
          bloque: env.bloqueNombre,
          repo: sinCommits,
          rol: 'implementador',
          motor: 'agy',
          modelo: 'm',
          ronda: 0,
          revision: 1,
          minutosTranscurridos: 0,
          timeoutMinutos: 60,
          extensiones: 0,
          prompt: 'P',
          lecturaLlamadas: { disponible: true, llamadas: [] },
        }),
      { name: 'Error', message: 'no se pudo ejecutar git diff HEAD' },
    );
  });

  test('agregarAvisoMd genera el texto exacto de una y dos entradas (con y sin nota)', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const ruta = agregarAvisoMd({
      bloqueDir: env.bloque,
      hora: '2026-12-18T10:00:00.000Z',
      accionAplicada: 'extender',
      ronda: 0,
      rol: 'implementador',
      motor: 'agy',
      modelo: 'gemini',
      minutosTranscurridos: 12,
      extensiones: 2,
      tipoCausa: 'ninguna',
      causa: 'avanza',
      evidencia: ['diff.txt', 'llamadas[0]'],
    });
    const esperado1 = [
      '## 2026-12-18T10:00:00.000Z · tiempo · extender',
      '',
      '- Turno: r0 implementador (agy gemini), 12 min, extensiones 2',
      '- Causa (ninguna): avanza',
      '- Evidencia: diff.txt | llamadas[0]',
      '',
    ].join('\n');
    assert.equal(fs.readFileSync(ruta, 'utf8'), esperado1);

    agregarAvisoMd({
      bloqueDir: env.bloque,
      hora: '2026-12-18T10:05:00.000Z',
      evento: 'tiempo',
      accionAplicada: 'avisar',
      ronda: 0,
      rol: 'implementador',
      motor: 'agy',
      modelo: 'gemini',
      minutosTranscurridos: 17,
      extensiones: 2,
      tipoCausa: 'agente',
      causa: 'bucle',
      evidencia: ['log-cola.txt'],
      nota: 'relanzar convertido en avisar: ya se relanzo una vez',
    });
    const esperado2 = `${esperado1}\n${[
      '## 2026-12-18T10:05:00.000Z · tiempo · avisar',
      '',
      '- Turno: r0 implementador (agy gemini), 17 min, extensiones 2',
      '- Causa (agente): bucle',
      '- Evidencia: log-cola.txt',
      '- Nota: relanzar convertido en avisar: ya se relanzo una vez',
      '',
    ].join('\n')}`;
    assert.equal(fs.readFileSync(ruta, 'utf8'), esperado2);
  });

  test('C6 llamadasDesdeEventos (OpenCode): todas las claves, tipos, negado, no-tool y tope 30', () => {
    assert.deepEqual(llamadasDesdeEventos(null), []);
    const eventos = [
      null,
      123,
      { type: 'step_start', sessionID: 's' },
      { type: 'text', part: { type: 'text', text: 'hola' } },
      // Por ev.type === 'tool_use' sin part.type
      { type: 'tool_use', part: { tool: 'bash', state: { input: { command: 'ls' } } } },
      // Por part.type === 'tool' sin ev.type === 'tool_use'
      { type: 'step_use', part: { type: 'tool', tool: 'bash2', state: { input: { CommandLine: 'dir' } } } },
      { type: 'tool_use', part: { tool: 'read', state: { input: { filePath: 'a.js' } } } },
      { type: 'tool_use', part: { tool: 'edit', state: { input: { file_path: 'b.js' } } } },
      { type: 'tool_use', part: { tool: 'glob', state: { input: { path: 'src' } } } },
      { type: 'tool_use', part: { tool: 'grep', state: { input: { pattern: 'foo' } } } },
      { type: 'tool_use', part: { tool: 'webfetch', state: { input: { url: 'https://x' } } } },
      { type: 'tool_use', part: { tool: 'websearch', state: { input: { query: 'q' } } } },
      { type: 'tool_use', part: { state: { input: { extra: 'k'.repeat(500) }, status: 'denied' } } },
      { type: 'tool_use', part: { tool: 'cnull', state: { input: { command: null, extra: 'ok' } } } },
      { type: 'tool_use', part: { tool: 'largo', state: { input: { command: 'c'.repeat(650) } } } },
      {
        type: 'tool_use',
        part: {
          tool: 'bash',
          state: { input: { command: 'rm' }, error: 'Policy: Permission Denied here' },
        },
      },
      {
        type: 'tool_use',
        part: {
          tool: 'bash',
          state: { input: { command: 'cat x' }, error: 'exit 1' },
        },
      },
    ];
    const res = llamadasDesdeEventos(eventos);
    assert.equal(res.length, 13);
    assert.deepEqual(res[0], { herramienta: 'bash', detalle: 'ls' });
    assert.deepEqual(res[1], { herramienta: 'bash2', detalle: 'dir' });
    assert.equal(res[2].detalle, 'a.js');
    assert.equal(res[3].detalle, 'b.js');
    assert.equal(res[4].detalle, 'src');
    assert.equal(res[5].detalle, 'foo');
    assert.equal(res[6].detalle, 'https://x');
    assert.equal(res[7].detalle, 'q');
    assert.equal(res[8].herramienta, 'desconocida');
    assert.equal(res[8].detalle.length, 400);
    assert.equal(res[8].negado, true);
    assert.equal(res[9].detalle, '{"command":null,"extra":"ok"}');
    assert.equal(res[10].detalle.length, 600);
    assert.equal(res[11].negado, true);
    assert.equal(Object.hasOwn(res[12], 'negado'), false);

    // Fallback de conversacionId en leerLlamadasTurno para opencode sin sessionID en stdoutParcial.
    assert.equal(
      leerLlamadasTurno({ motor: 'opencode', repo: 'r', conversacionId: 'oc-previa', stdoutParcial: '' }).conversacionId,
      'oc-previa',
    );

    // Tope de 30 en llamadasDesdeEventos.
    const muchos = Array.from({ length: 35 }, (_, i) => ({
      type: 'tool_use',
      part: { tool: 'read', state: { input: { path: `p${i}` } } },
    }));
    const tope = llamadasDesdeEventos(muchos);
    assert.equal(tope.length, 30);
    assert.equal(tope[0].detalle, 'p5');
    assert.equal(tope[29].detalle, 'p34');
  });

  test('C6 agy: todas las ramas de busqueda, lectura, traduccion, errores y tolerancia', async (t) => {
    const env = crearEntorno(t, { supervisor: {} });

    // Carpeta inexistente (ENOENT) y archivo en lugar de carpeta (ENOTDIR).
    const noExisteAgy = buscarConversacionAgyNueva(0, { raiz: path.join(env.raiz, 'no-existe') });
    assert.equal(noExisteAgy.ok, false);
    assert.match(noExisteAgy.motivo, /no se encontro la carpeta/);
    const archivoRaiz = path.join(env.raiz, 'no-carpeta');
    fs.writeFileSync(archivoRaiz, 'x', 'utf8');
    assert.match(buscarConversacionAgyNueva(0, { raiz: archivoRaiz }).motivo, /no se pudo leer/);

    const vieja = path.join(env.raizAgy, 'vieja.db');
    agregarPasosAgy(vieja, [{ herramienta: 'run_command', argumentos: { CommandLine: 'echo v' } }]);
    await new Promise((r) => setTimeout(r, 40));
    const inicioTurnoMs = Date.now();
    await new Promise((r) => setTimeout(r, 40));
    const sinNuevas = buscarConversacionAgyNueva(inicioTurnoMs, { raiz: env.raizAgy });
    assert.equal(sinNuevas.ok, false);
    assert.match(sinNuevas.motivo, /ninguna conversacion nueva/);

    // Subcarpeta .db y archivo .txt creados DESPUES de inicioTurnoMs: el filtro isFile/.db debe ignorarlos.
    fs.mkdirSync(path.join(env.raizAgy, 'dir.db'), { recursive: true });
    fs.writeFileSync(path.join(env.raizAgy, 'nota.txt'), 'x', 'utf8');

    // Nueva conversacion con todas las variantes de pasos y claves exactas de detallePasoAgy.
    const pasos = [
      { tipo: 14, payloadCrudo: Buffer.from([]) }, // paso sin llamada valido (se omite)
      { herramienta: 'update_steps', argumentos: {} },
      { herramienta: 'finish', argumentos: {} },
      { herramienta: 'manage_task', argumentos: { Action: 'list' } },
      { herramienta: 'manage_task', argumentos: { Action: 'send_input', TaskId: 't1', Input: 'x' } },
      { herramienta: 'custom', argumentos: { Action: 'list' } }, // no es manage_task: NO se omite
      { herramienta: 'call_mcp_tool', argumentos: { ServerName: 'engram', ToolName: 'mem_search' } },
      { herramienta: 'call_mcp_tool', argumentos: { ServerName: 'otro', ToolName: 't' } },
      { herramienta: 'custom', argumentos: { ServerName: 'engram' } }, // no es call_mcp_tool: NO se omite
      { herramienta: 'read_file', argumentos: { Path: 'r.js' } },
      { herramienta: 'write_file', argumentos: { Path: 'w.js' } },
      { herramienta: 'edit_file', argumentos: { Path: 'e.js' } },
      { herramienta: 'search_web', argumentos: { query: 'busq' } },
      { herramienta: 'custom', argumentos: { command: 'c1' } },
      { herramienta: 'custom', argumentos: { CommandLine: 'c2' } },
      { herramienta: 'custom', argumentos: { filePath: 'c3' } },
      { herramienta: 'custom', argumentos: { file_path: 'c4' } },
      { herramienta: 'custom', argumentos: { path: 'c5' } },
      { herramienta: 'custom', argumentos: { pattern: 'c6' } },
      { herramienta: 'custom', argumentos: { url: 'c7' } },
      { herramienta: 'custom', argumentos: { command: null, extra: 'a' } },
      { herramienta: 'custom', argumentos: { otro: 'x'.repeat(500) } },
      { herramienta: 'run_command', argumentos: { CommandLine: 'd'.repeat(700) }, estado: ESTADO_NEGADA },
      { herramienta: 'run_command', argumentos: { CommandLine: 'ultima' }, estado: ESTADO_SIN_TERMINAR },
    ];
    const rutaNueva = path.join(env.raizAgy, 'nueva-1.db');
    agregarPasosAgy(rutaNueva, pasos);

    const leida = leerLlamadasTurnoAgy({ inicioTurnoMs, raiz: env.raizAgy });
    assert.equal(leida.disponible, true);
    assert.equal(leida.conversacionId, 'nueva-1');
    assert.deepEqual(
      leida.llamadas.map((l) => [l.herramienta, l.negado ?? false]),
      [
        ['manage_task', false],
        ['custom', false],
        ['call_mcp_tool', false],
        ['custom', false],
        ['read', false],
        ['write', false],
        ['edit', false],
        ['websearch', false],
        ['custom', false],
        ['custom', false],
        ['custom', false],
        ['custom', false],
        ['custom', false],
        ['custom', false],
        ['custom', false],
        ['custom', false],
        ['custom', false],
        ['bash', true],
        ['bash', false],
      ],
    );
    assert.deepEqual(
      leida.llamadas.slice(4, 16).map((l) => l.detalle),
      ['r.js', 'w.js', 'e.js', 'busq', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', '{"command":null,"extra":"a"}'],
    );
    assert.equal(leida.llamadas[16].detalle.length, 400);
    assert.equal(leida.llamadas[17].detalle.length, 600);
    assert.equal(leida.llamadas[18].detalle, 'ultima');

    // desde negativo/0 vs desde = 1 con paso 0 real.
    const dbDesde = path.join(env.raiz, 'desde.db');
    agregarPasosAgy(dbDesde, [
      { herramienta: 'read_file', argumentos: { Path: 'p0.js' } },
      { herramienta: 'write_file', argumentos: { Path: 'p1.js' } },
    ]);
    assert.equal(llamadasDesdeConversacionAgy(dbDesde, { desde: -5 }).llamadas.length, 2);
    assert.equal(llamadasDesdeConversacionAgy(dbDesde, { desde: 0 }).llamadas.length, 2);
    const desde1 = llamadasDesdeConversacionAgy(dbDesde, { desde: 1 });
    assert.deepEqual(desde1.llamadas, [{ herramienta: 'write', detalle: 'p1.js' }]);

    // Errores en llamadasDesdeConversacionAgy y leerLlamadasTurnoAgy.
    assert.equal(llamadasDesdeConversacionAgy(123).disponible, false);
    assert.equal(llamadasDesdeConversacionAgy(path.join(env.raiz, 'inexistente.db')).disponible, false);
    assert.equal(llamadasDesdeConversacionAgy(rutaNueva, { cargarSqlite: () => ({}) }).motivo, 'node:sqlite no disponible');
    assert.match(llamadasDesdeConversacionAgy(env.bloque).motivo, /no se pudo leer la conversacion/);
    const noSqlite = path.join(env.raiz, 'roto.db');
    fs.writeFileSync(noSqlite, 'no sqlite', 'utf8');
    assert.match(llamadasDesdeConversacionAgy(noSqlite).motivo, /no se pudo leer la tabla steps/);
    const sinSteps = path.join(env.raiz, 'sin-steps.db');
    crearBaseSinTablaSteps(sinSteps);
    assert.match(llamadasDesdeConversacionAgy(sinSteps).motivo, /tabla steps/);

    const errCases = [
      [{ payloadCrudo: Buffer.from([0xff, 0xff]) }, /protobuf/],
      [{ sinLlamada: true }, /no esta completa/],
      [{ herramienta: 'a', argumentosCrudo: '{roto' }, /no son JSON/],
      [{ herramienta: 'a', argumentosCrudo: '[1,2]' }, /no son un objeto/],
      [{ tipo: 14, herramienta: 'a', argumentos: {} }, /paso de tipo 14/],
      [{ tipo: 999, herramienta: 'a', argumentos: {} }, /tipo de paso desconocido 999/],
    ];
    for (let i = 0; i < errCases.length; i += 1) {
      const [pasoMalo, regex] = errCases[i];
      const dbErr = path.join(env.raiz, `err-${i}.db`);
      agregarPasosAgy(dbErr, [pasoMalo]);
      const resErr = llamadasDesdeConversacionAgy(dbErr);
      assert.equal(resErr.disponible, false);
      assert.match(resErr.motivo, regex);
    }

    const noExisteTurno = leerLlamadasTurnoAgy({ conversacionId: 'no-existe', raiz: env.raizAgy });
    assert.equal(noExisteTurno.disponible, false);
    assert.equal(noExisteTurno.motivo, 'no se encontro la conversacion de agy');

    // 2 .db nuevos -> buscarConversacionAgyNueva y leerLlamadasTurnoAgy fallan con !busqueda.ok.
    agregarPasosAgy(path.join(env.raizAgy, 'nueva-2.db'), [
      { herramienta: 'read_file', argumentos: { Path: 'src/x.js' } },
    ]);
    const dosDb = buscarConversacionAgyNueva(inicioTurnoMs, { raiz: env.raizAgy });
    assert.equal(dosDb.ok, false);
    assert.match(dosDb.motivo, /hay 2 conversaciones nuevas/);
    const dosDbTurno = leerLlamadasTurnoAgy({ inicioTurnoMs, raiz: env.raizAgy });
    assert.equal(dosDbTurno.disponible, false);
    assert.match(dosDbTurno.motivo, /hay 2 conversaciones nuevas/);

    // .db nuevo unico pero corrupto -> leerLlamadasTurnoAgy propaga !res.disponible.
    fs.rmSync(rutaNueva);
    fs.rmSync(path.join(env.raizAgy, 'nueva-2.db'));
    const dbNuevaMala = path.join(env.raizAgy, 'nueva-mala.db');
    crearBaseSinTablaSteps(dbNuevaMala);
    const resMala = leerLlamadasTurnoAgy({ inicioTurnoMs, raiz: env.raizAgy });
    assert.equal(resMala.disponible, false);
    assert.match(resMala.motivo, /tabla steps/);

    // leerLlamadasTurno con conversacionId inexistente.
    const porId = leerLlamadasTurno({ motor: 'agy', repo: env.repo, conversacionId: 'inexistente', raizAgy: env.raizAgy });
    assert.equal(porId.disponible, false);
  });

  test('C6 claude: carpetaRepoClaude a mano, busqueda, lectura, errores y todas las ramas', async (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    // Esperado escrito a mano (sin usar carpetaRepoClaude para armarlo).
    if (process.platform === 'win32') {
      assert.equal(carpetaRepoClaude('C:/Users/Ana_1/Proyecto.test'), 'C--Users-Ana-1-Proyecto-test');
    } else {
      assert.equal(carpetaRepoClaude('/home/ana_1/Proyecto.test'), '-home-ana-1-Proyecto-test');
    }

    assert.equal(buscarSesionClaudeNueva(0, '').ok, false);
    assert.equal(buscarSesionClaudeNueva(0, '   ').ok, false);
    assert.equal(buscarSesionClaudeNueva(0, null).ok, false);
    const noCarpetaCl = buscarSesionClaudeNueva(0, env.repo, { raiz: path.join(env.raiz, 'no-existe') });
    assert.equal(noCarpetaCl.ok, false);
    assert.equal(noCarpetaCl.motivo, 'no se encontro la carpeta de sesiones de claude');

    // projects/<repo> como archivo -> error distinto de ENOENT.
    const baseArchivo = path.join(env.raiz, 'cl-archivo');
    const rutaComoArchivo = path.join(baseArchivo, 'projects', carpetaRepoClaude(env.repo));
    fs.mkdirSync(path.dirname(rutaComoArchivo), { recursive: true });
    fs.writeFileSync(rutaComoArchivo, 'x', 'utf8');
    assert.match(buscarSesionClaudeNueva(0, env.repo, { raiz: baseArchivo }).motivo, /no se pudo leer/);

    const carpeta = path.join(env.raizClaude, 'projects', carpetaRepoClaude(env.repo));
    fs.mkdirSync(carpeta, { recursive: true });
    fs.writeFileSync(path.join(carpeta, 'vieja.jsonl'), '{}\n', 'utf8');
    await new Promise((r) => setTimeout(r, 40));
    const inicioTurnoMs = Date.now();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(buscarSesionClaudeNueva(inicioTurnoMs, env.repo, { raiz: env.raizClaude }).ok, false);
    // Carpeta .jsonl y archivo .txt creados DESPUES de inicioTurnoMs -> ignorados por el filtro.
    fs.mkdirSync(path.join(carpeta, 'sub.jsonl'), { recursive: true });
    fs.writeFileSync(path.join(carpeta, 'otro.txt'), 'x', 'utf8');

    // 1 sesion nueva con multiples casos borde de llamadasDesdeSesionClaude.
    const lineas = [
      '',
      123,
      'no-json',
      '[]',
      'null',
      JSON.stringify({ isSidechain: true, message: { content: [{ type: 'tool_use', id: 'side', name: 'Read', input: {} }] } }),
      JSON.stringify({ message: { content: [null, 'no-objeto', { type: 'text', text: 'x' }, { type: 'tool_use', id: 'n1', input: 'no-obj' }] } }),
      JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'k1', name: 'Bash', input: { command: 'a' } }] } }),
      JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'k2', name: 'Bash', input: { CommandLine: 'b' } }] } }),
      JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'k3', name: 'Read', input: { filePath: 'c' } }] } }),
      JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'k4', name: 'Write', input: { file_path: 'd' } }] } }),
      JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'k5', name: 'Glob', input: { path: 'e' } }] } }),
      JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'k6', name: 'Grep', input: { pattern: 'f' } }] } }),
      JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'k7', name: 'WebFetch', input: { url: 'g' } }] } }),
      JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'k8', name: 'WebSearch', input: { query: 'h' } }] } }),
      JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'knull', name: 'Bash', input: { command: null, ok: 1 } }] } }),
      JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'k9', name: 'Custom', input: { x: 'p'.repeat(500) } }] } }),
      // is_error false aunque content diga denied -> NO se marca negada (cubre p.is_error).
      JSON.stringify({ permissionDecision: null, message: { content: [{ type: 'tool_result', tool_use_id: 'k1', is_error: false, content: 'denied' }] } }),
      JSON.stringify({ permissionDecision: { decision: 'allow' }, message: { content: [{ type: 'tool_result', tool_use_id: 'k2', is_error: true, content: 'fallo normal' }] } }),
      JSON.stringify({ message: { content: [{ type: 'tool_result', tool_use_id: 'k3', is_error: true, content: 'denied by user' }] } }),
      JSON.stringify({ message: { content: [{ type: 'tool_result', tool_use_id: 'k4', is_error: true, content: 'Permission required' }] } }),
      JSON.stringify({ type: 'user', permissionDecision: { decision: 'reject' }, message: { content: [{ type: 'tool_result', tool_use_id: 'k5', content: 'no' }] } }),
      JSON.stringify({ message: { content: [{ type: 'tool_result', is_error: true, content: 'denied sin id' }] } }),
    ];
    fs.writeFileSync(path.join(carpeta, 'ses-1.jsonl'), `${lineas.filter((l) => typeof l === 'string').join('\n')}\n`, 'utf8');

    const leida = leerLlamadasTurnoClaude({ repo: env.repo, inicioTurnoMs, raiz: env.raizClaude });
    assert.equal(leida.disponible, true);
    assert.equal(leida.conversacionId, 'ses-1');
    assert.equal(leida.llamadas.length, 11);
    assert.equal(leida.llamadas[0].herramienta, 'desconocida');
    assert.equal(leida.llamadas[0].detalle, '');
    assert.deepEqual(
      leida.llamadas.slice(1, 10).map((l) => l.detalle),
      ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', '{"command":null,"ok":1}'],
    );
    assert.equal(Object.hasOwn(leida.llamadas[1], 'negado'), false);
    assert.equal(Object.hasOwn(leida.llamadas[2], 'negado'), false);
    assert.equal(leida.llamadas[3].negado, true);
    assert.equal(leida.llamadas[4].negado, true);
    assert.equal(leida.llamadas[5].negado, true);
    assert.equal(leida.llamadas[10].detalle.length, 400);

    // 2 .jsonl nuevos -> buscarSesionClaudeNueva y leerLlamadasTurnoClaude fallan con !busqueda.ok.
    fs.writeFileSync(path.join(carpeta, 'ses-2.jsonl'), '{}\n', 'utf8');
    assert.equal(buscarSesionClaudeNueva(inicioTurnoMs, env.repo, { raiz: env.raizClaude }).ok, false);
    const dosCl = leerLlamadasTurnoClaude({ repo: env.repo, inicioTurnoMs, raiz: env.raizClaude });
    assert.equal(dosCl.disponible, false);
    assert.match(dosCl.motivo, /hay 2 sesiones nuevas/);

    // <id>.jsonl que es carpeta -> dispara el catch final de leerLlamadasTurnoClaude.
    fs.mkdirSync(path.join(carpeta, 'dir-malo.jsonl'), { recursive: true });
    const dirCl = leerLlamadasTurnoClaude({ repo: env.repo, conversacionId: 'dir-malo', raiz: env.raizClaude });
    assert.equal(dirCl.disponible, false);

    assert.deepEqual(llamadasDesdeSesionClaude(null).llamadas, []);
    assert.deepEqual(llamadasDesdeSesionClaude([123, '', JSON.stringify({ message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'x' } }] } })]).llamadas, [{ herramienta: 'read', detalle: 'x' }]);
    assert.equal(leerLlamadasTurnoClaude({ repo: env.repo, conversacionId: 'no-existe', raiz: env.raizClaude }).disponible, false);
    assert.equal(leerLlamadasTurno({ motor: 'claude', repo: env.repo, conversacionId: 'no-existe', raizClaude: env.raizClaude }).disponible, false);
  });
});

// ------------------------------------------------------------------------- C7

describe('C7. tres extender seguidos', () => {
  test('tres extender permiten terminar un turno mas largo que limiteMs, dejan 2 avisos y minutosTranscurridos es 0 (no /1000)', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const bandera1 = path.join(env.raiz, 'rev1.flag');
    const bandera3 = path.join(env.raiz, 'rev3.flag');
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup(
          { accion: 'extender', tipoCausa: 'ninguna', causa: 'ext 1', evidencia: ['log-cola.txt'] },
          { avisarArchivo: bandera1 },
        ),
        pasoSup({ accion: 'extender', tipoCausa: 'ninguna', causa: 'ext 2', evidencia: ['diff.txt'] }),
        pasoSup(
          { accion: 'extender', tipoCausa: 'ninguna', causa: 'ext 3', evidencia: ['diff-desde-revision.txt'] },
          { avisarArchivo: bandera3 },
        ),
      ],
      agy: [
        implAgy({
          stdoutParcial: 'trabajando...\n',
          esperarArchivo: bandera1,
          escribirDespues: { 'src/a.js': 'export const a = 2;\n' },
          esperarArchivo2: bandera3,
          // El aviso de ext 3 se escribe al aplicar la tercera decision: salir
          // antes la dejaria ignorada.
          esperarTexto: { archivo: path.join(env.bloque, 'avisos.md'), texto: 'ext 3' },
        }),
        verifAgy(),
      ],
      // El agente escribe antes del primer aviso aun con arranque lento; los tres
      // avisos suman mas que el limite.
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '6900' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(fs.existsSync(bandera3), true);

    const llamadasTiempo = r.resultado.supervisor.llamadas.filter((l) => l.evento === 'tiempo');
    assert.equal(llamadasTiempo.length, 3);
    assert.deepEqual(
      llamadasTiempo.map((l) => [l.turno, l.accion, Object.hasOwn(l, 'accionAplicada')]),
      [
        ['r0-implementador', 'extender', false],
        ['r0-implementador', 'extender', false],
        ['r0-implementador', 'extender', false],
      ],
    );

    const avisosPath = path.join(env.bloque, 'avisos.md');
    assert.equal(fs.existsSync(avisosPath), true);
    const avisos = fs.readFileSync(avisosPath, 'utf8');
    const cabeceras = avisos.match(/^## .+ · tiempo · extender$/gm) ?? [];
    assert.equal(cabeceras.length, 2);
    assert.ok(avisos.includes('ext 2'));
    assert.ok(avisos.includes('ext 3'));
    assert.equal(avisos.includes('ext 1'), false);

    const f1 = path.join(env.bloque, 'supervisor', 'tiempo-r0-implementador-1');
    const f2 = path.join(env.bloque, 'supervisor', 'tiempo-r0-implementador-2');
    const f3 = path.join(env.bloque, 'supervisor', 'tiempo-r0-implementador-3');
    const j1 = validarFoto(f1).foto;
    assert.equal(j1.turno.minutosTranscurridos, 0);
    assert.ok(j1.detalleEvento.includes(valorDe(r.agy[0].argv, '-p')));
    assert.equal(fs.existsSync(path.join(f1, 'diff-desde-revision.txt')), false);
    assert.equal(fs.existsSync(path.join(f2, 'diff-desde-revision.txt')), true);
    assert.equal(fs.existsSync(path.join(f3, 'diff-desde-revision.txt')), true);
    const j2 = validarFoto(f2).foto;
    assert.equal(j2.turno.extensiones, 1);
    assert.equal(j2.revisionAnterior.accion, 'extender');
    assert.equal(j2.revisionAnterior.causa, 'ext 1');
    assert.ok(fs.readFileSync(path.join(f1, 'log-cola.txt'), 'utf8').includes('trabajando...'));
  });
});

// ------------------------------------------------------------------------- C8

describe('C8. cancelar', () => {
  test('cancelar corta el turno (incluso sin cambios ni salida), escala SUPERVISOR con exitCode 1, escribe avisos.md y no cierra procesos ajenos', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const ajeno = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    t.after(() => {
      try {
        process.kill(ajeno.pid, 'SIGKILL');
      } catch {
        // Ya termino
      }
    });

    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({
          accion: 'cancelar',
          tipoCausa: 'contenido',
          causa: 'criterio imposible',
          evidencia: ['criterios.md', 'llamadas[0]'],
        }),
      ],
      // Sin escribir archivos y cortado sin salida -> prueba que no escala AGY_NO_DISPONIBLE.
      agy: [{ esperarMs: 6000, salida: { status: 'SUCCESS' } }, verifAgy()],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '500', CICLO_TIMEOUT_AGY_MS: '4500' },
    });

    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'SUPERVISOR');
    assert.equal(r.resultado.motivo, 'supervisor: criterio imposible');
    assert.equal(r.resultado.pruebaFinal, null);
    assert.equal(r.agy.length, 1);
    const llamadaSup = r.resultado.supervisor.llamadas.find((l) => l.evento === 'tiempo');
    assert.equal(Object.hasOwn(llamadaSup, 'accionAplicada'), false);
    const avisos = fs.readFileSync(path.join(env.bloque, 'avisos.md'), 'utf8');
    assert.match(avisos, /^## .+ · tiempo · cancelar/m);
    assert.ok(avisos.includes('- Causa (contenido): criterio imposible'));
    assert.ok(avisos.includes('- Evidencia: criterios.md | llamadas[0]'));
    assert.ok(r.stderr.split(/\r?\n/).some((l) => l.startsWith('AVISO supervisor:')));
    assert.doesNotThrow(() => process.kill(ajeno.pid, 0));
  });

  test('si el turno cortado por cancelar toco fuera de permitidos, gana FUERA_DE_PERMITIDOS', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({
          accion: 'cancelar',
          tipoCausa: 'agente',
          causa: 'toco fuera',
          evidencia: ['diff.txt'],
        }),
      ],
      agy: [implAgy({ escribir: { 'otro/malo.js': 'x' }, esperarMs: 6000 })],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '500', CICLO_TIMEOUT_AGY_MS: '4500' },
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'FUERA_DE_PERMITIDOS');
  });
});

// ------------------------------------------------------------------------- C9

describe('C9. relanzar, tope de un relanzar y motores claude/opencode/agy', () => {
  test('relanzar corta el turno, continua la conversacion descubierta (ignorando vieja.db), pasa el prompt y termina APROBADO', async (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    // Conversacion vieja creada antes de arrancar el ciclo: comprueba inicioTurnoMs: inicioTurno.
    agregarPasosAgy(path.join(env.raizAgy, 'vieja.db'), [
      { herramienta: 'run_command', argumentos: { CommandLine: 'echo viejo' } },
    ]);
    await new Promise((r) => setTimeout(r, 40));

    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'agente',
          causa: 'repitio la misma lectura',
          evidencia: ['llamadas[0]'],
          mensajeAgente: 'No leas otra vez el mismo archivo.',
        }),
      ],
      agy: [
        implAgy({
          esperarMs: 6000,
          conversacionAgy: {
            id: 'conv-descubierta',
            pasos: [{ herramienta: 'read_file', argumentos: { Path: 'src/base.js' } }],
          },
        }),
        implAgy({ esperarMs: 20 }),
        verifAgy({ esperarMs: 20 }),
      ],
      // El aviso va despues de un turno corto con arranque lento.
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '20000' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.agy.length, 3);
    assert.equal(valorDe(r.agy[1].argv, '--conversation'), 'conv-descubierta');
    assert.equal(valorDe(r.agy[1].argv, '--print-timeout'), '0s');
    const promptRelanzado = valorDe(r.agy[1].argv, '-p');
    assert.ok(
      promptRelanzado.startsWith(
        '[MODO EJECUTOR] El supervisor corto tu turno anterior y lo relanza: repitio la misma lectura.',
      ),
    );
    assert.ok(promptRelanzado.includes('No leas otra vez el mismo archivo.'));
    assert.ok(promptRelanzado.includes('instruccion.md'));
    assert.equal(fs.existsSync(path.join(env.bloque, 'logs', 'r0-implementador-relanzado.json')), true);
    assert.equal(fs.existsSync(path.join(env.bloque, 'avisos.md')), false);

    // La foto 1 leyo solo la conversacion nueva (1 llamada), no la vieja.
    const f1 = validarFoto(path.join(env.bloque, 'supervisor', 'tiempo-r0-implementador-1')).foto;
    assert.equal(f1.llamadas.length, 1);
    assert.equal(f1.llamadas[0].detalle, 'src/base.js');
  });

  test('relanzar por infraestructura (sin mensajeAgente) arma prompt exacto sin hueco y continua por salida o empieza nueva', (t) => {
    // 1) Sin conversacion en disco ni en salida -> convRelanzar null, empieza nueva, prompt exacto sin mensajeAgente.
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'infraestructura',
          causa: 'colgado',
          evidencia: ['log-cola.txt'],
        }),
      ],
      agy: [
        // conversation_id vacio en salida parcial: comprueba .length > 0.
        implAgy({ stdoutParcial: '{"conversation_id":"","status":"SUCCESS"}\n', esperarMs: 6000 }),
        { escribir: { 'src/a.js': 'v1' }, salida: { status: 'SUCCESS' }, esperarMs: 20 },
        verifAgy({ esperarMs: 20 }),
      ],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '600', CICLO_TIMEOUT_AGY_MS: '5000' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.agy[1].argv.includes('--conversation'), false);
    assert.equal(r.resultado.conversaciones.implementador, null);
    const promptOriginal = valorDe(r.agy[0].argv, '-p');
    const promptRelanzado = valorDe(r.agy[1].argv, '-p');
    assert.equal(
      promptRelanzado,
      `[MODO EJECUTOR] El supervisor corto tu turno anterior y lo relanza: colgado.\n\n${promptOriginal}`,
    );

    // 2) Sin .db en disco pero con conversation_id en la salida parcial del turno cortado -> continua esa conversacion.
    const envSalida = crearEntorno(t, { supervisor: {} });
    const rSalida = correr(envSalida, {
      claude: [
        supContinuar(),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'infraestructura',
          causa: 'reinicio',
          evidencia: ['log-cola.txt'],
        }),
      ],
      agy: [
        implAgy({ stdoutParcial: '{"conversation_id":"conv-por-salida","status":"SUCCESS"}\n', esperarMs: 6000 }),
        { escribir: { 'src/a.js': 'v1' }, salida: { status: 'SUCCESS' }, esperarMs: 20 },
        verifAgy({ esperarMs: 20 }),
      ],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '600', CICLO_TIMEOUT_AGY_MS: '5000' },
    });
    assert.equal(rSalida.status, 0, rSalida.stderr);
    assert.equal(rSalida.resultado.estado, 'APROBADO');
    assert.equal(valorDe(rSalida.agy[1].argv, '--conversation'), 'conv-por-salida');
    assert.equal(rSalida.resultado.conversaciones.implementador, 'conv-por-salida');
  });

  test('en el turno relanzado, extender sigue funcionando como extender (no se convierte en avisar)', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const banderaExt = path.join(env.raiz, 'ext-relanzado.flag');
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'infraestructura',
          causa: 'primer corte',
          evidencia: ['log-cola.txt'],
        }),
        pasoSup(
          { accion: 'extender', tipoCausa: 'ninguna', causa: 'avanza tras relanzar', evidencia: ['diff.txt'] },
          { avisarArchivo: banderaExt },
        ),
      ],
      agy: [
        implAgy({ esperarMs: 6000 }),
        implAgy({ esperarArchivo: banderaExt, esperarMs: 20 }),
        verifAgy({ esperarMs: 20 }),
      ],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '600', CICLO_TIMEOUT_AGY_MS: '5000' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(fs.existsSync(path.join(env.bloque, 'avisos.md')), false);
    const llamadasTiempo = r.resultado.supervisor.llamadas.filter((l) => l.evento === 'tiempo');
    assert.deepEqual(
      llamadasTiempo.map((l) => [l.accion, Object.hasOwn(l, 'accionAplicada')]),
      [
        ['relanzar', false],
        ['extender', false],
      ],
    );
  });

  test('segundo relanzar se aplica como avisar: dos revisiones, accionAplicada avisar, nota en avisos.md, sin tercer turno', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'agente',
          causa: 'primer bucle',
          evidencia: ['llamadas[0]'],
          mensajeAgente: 'Cambia de enfoque.',
        }),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'agente',
          causa: 'segundo bucle',
          evidencia: ['llamadas[0]'],
          mensajeAgente: 'Otro intento.',
        }),
      ],
      agy: [
        implAgy({ esperarMs: 12000 }),
        // Sale cuando la segunda decision ya quedo escrita.
        implAgy({ esperarTexto: { archivo: path.join(env.bloque, 'avisos.md'), texto: 'segundo bucle' } }),
        verifAgy({ esperarMs: 20 }),
      ],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '600', CICLO_TIMEOUT_AGY_MS: '10000' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.agy.length, 3);
    const llamadasTiempo = r.resultado.supervisor.llamadas.filter((l) => l.evento === 'tiempo');
    assert.equal(llamadasTiempo.length, 2);
    assert.equal(llamadasTiempo[1].accion, 'relanzar');
    assert.equal(llamadasTiempo[1].accionAplicada, 'avisar');
    const avisos = fs.readFileSync(path.join(env.bloque, 'avisos.md'), 'utf8');
    assert.match(avisos, /^## .+ · tiempo · avisar/m);
    assert.ok(avisos.includes('- Nota: relanzar convertido en avisar: ya se relanzo una vez'));

    // La revision 2 (en el turno relanzado) vio como revisionAnterior la accion 'relanzar' de la 1.
    const f2 = validarFoto(path.join(env.bloque, 'supervisor', 'tiempo-r0-implementador-2')).foto;
    assert.equal(f2.revisionAnterior.accion, 'relanzar');
  });

  test('si el turno relanzado toca un archivo fuera de permitidos, el ciclo escala FUERA_DE_PERMITIDOS y no continua', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'infraestructura',
          causa: 'reinicio',
          evidencia: ['log-cola.txt'],
        }),
      ],
      agy: [
        implAgy({ esperarMs: 6000 }),
        implAgy({ escribir: { 'prohibido/x.js': 'x' }, esperarMs: 20 }),
      ],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '600', CICLO_TIMEOUT_AGY_MS: '5000' },
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'FUERA_DE_PERMITIDOS');
  });

  test('e2e con opencode y supervisor: lee llamadas parciales, extiende, relanza con --session y une cambios en r1', (t) => {
    const env = crearEntorno(t, {
      implementador: { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' },
      verificador: { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' },
      supervisor: {},
    });
    const evTool = (cmd) =>
      `${JSON.stringify({
        type: 'tool_use',
        sessionID: 'oc-ses-1',
        part: { type: 'tool', tool: 'bash', state: { input: { command: cmd } } },
      })}\n`;

    const r = correr(env, {
      claude: [
        supContinuar(),
        // r1 implementador llega al aviso, extiende, luego relanza.
        pasoSup({ accion: 'extender', tipoCausa: 'ninguna', causa: 'avanza', evidencia: ['llamadas[0]'] }),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'agente',
          causa: 'se trabo en r1',
          evidencia: ['llamadas[0]'],
          mensajeAgente: 'Termina r1.',
        }),
      ],
      opencode: [
        // r0 impl (sin aviso)
        implOpencode({ escribir: { 'src/a.js': 'v0' }, esperarMs: 20 }),
        // r0 verif -> CAMBIOS
        {
          salida: [
            { type: 'step_start', sessionID: 'oc-verif' },
            {
              type: 'text',
              part: {
                text: JSON.stringify({
                  veredicto: 'CAMBIOS',
                  criterios: [
                    { id: 'C1', cumple: false, evidencia: 'falta' },
                    { id: 'C2', cumple: true, evidencia: 'ok' },
                  ],
                  hallazgos: [{ archivo: 'src/a.js', criterio: 'C1', bloqueante: true, descripcion: 'falta' }],
                  resumen: 'cambios',
                }),
              },
            },
            { type: 'step_finish', part: { tokens: { input: 5, output: 2, reasoning: 0, cache: { read: 0 } } } },
          ],
        },
        // r1 impl (tocado src/a.js, llega a 2 avisos -> cortado por relanzar)
        implOpencode({
          escribir: { 'src/a.js': 'v1-cortado' },
          stdoutParcial: evTool('echo paso-oc'),
          // Sigue trabajando cuando salta el segundo aviso.
          esperarMs: 12000,
        }),
        // r1 impl relanzado (toca src/b.js)
        implOpencode({ escribir: { 'src/b.js': 'v1-relanzado' }, esperarMs: 20 }),
        // r1 verif -> APROBADO
        verifOpencode({ esperarMs: 20 }),
      ],
      // El aviso va despues de un turno corto con arranque lento.
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '20000' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.opencode.length, 5);
    assert.equal(valorDe(r.opencode[3].argv, '--session'), 'oc-ses-1');
    const f1 = validarFoto(path.join(env.bloque, 'supervisor', 'tiempo-r1-implementador-1')).foto;
    assert.equal(f1.llamadas.length, 1);
    assert.equal(f1.llamadas[0].detalle, 'echo paso-oc');
    // reverificacion-r1.md une los cambios del turno cortado (src/a.js) y del relanzado (src/b.js).
    const reverif = fs.readFileSync(path.join(env.bloque, 'reverificacion-r1.md'), 'utf8');
    assert.ok(reverif.includes('`src/a.js`'));
    assert.ok(reverif.includes('`src/b.js`'));
  });

  test('e2e con claude y agy en r1: verifica carpetaRepoClaude, lineasAntes y pasosAntes', (t) => {
    // 1) Claude en r0 (nueva sesion via carpetaRepo) + r1 (continuada via lineasAntes).
    const envCl = crearEntorno(t, {
      implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
      verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      supervisor: {},
    });
    const lineaTool = (id, cmd) => ({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: cmd } }] },
    });
    const lineaRes = (id) => ({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
    });
    // Cada turno revisado espera a que el supervisor haya empezado a revisarlo.
    const revisadoR0 = path.join(envCl.raiz, 'revisado-r0.flag');
    const revisadoR1 = path.join(envCl.raiz, 'revisado-r1.flag');
    const rCl = correr(envCl, {
      claude: [
        supContinuar(),
        // r0 impl (nueva sesion en carpetaRepo real)
        implClaude({
          esperarArchivo: revisadoR0,
          sesion: {
            id: 'ses-impl',
            carpetaRepo: true,
            lineas: [lineaTool('u0', 'echo r0-cmd'), lineaRes('u0')],
          },
        }),
        // aviso r0 impl -> extender
        pasoSup(
          { accion: 'extender', tipoCausa: 'ninguna', causa: 'ok r0', evidencia: ['llamadas[0]'] },
          { avisarArchivo: revisadoR0 },
        ),
        // r0 verif -> CAMBIOS
        verifClaude({
          salida: {
            type: 'result',
            subtype: 'success',
            is_error: false,
            result: 'ok',
            session_id: 'ses-verif',
            total_cost_usd: 0.1,
            usage: { input_tokens: 20, output_tokens: 10 },
            structured_output: {
              veredicto: 'CAMBIOS',
              criterios: [
                { id: 'C1', cumple: false, evidencia: 'no' },
                { id: 'C2', cumple: true, evidencia: 'si' },
              ],
              hallazgos: [{ archivo: 'src/a.js', criterio: 'C1', bloqueante: true, descripcion: 'no' }],
              resumen: 'cambios',
            },
          },
        }),
        // r1 impl (continua ses-impl, agrega solo u1)
        implClaude({
          esperarArchivo: revisadoR1,
          sesion: {
            id: 'ses-impl',
            carpetaRepo: true,
            lineas: [lineaTool('u1', 'echo r1-cmd'), lineaRes('u1')],
          },
        }),
        // aviso r1 impl -> extender
        pasoSup(
          { accion: 'extender', tipoCausa: 'ninguna', causa: 'ok r1', evidencia: ['llamadas[0]'] },
          { avisarArchivo: revisadoR1 },
        ),
        // r1 verif -> APROBADO
        verifClaude(),
      ],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '6000', CICLO_TIMEOUT_AGY_MS: '30000' },
    });
    assert.equal(rCl.status, 0, rCl.stderr);
    assert.equal(rCl.resultado.estado, 'APROBADO');
    const fCl0 = validarFoto(path.join(envCl.bloque, 'supervisor', 'tiempo-r0-implementador-1')).foto;
    assert.deepEqual(fCl0.llamadas, [{ herramienta: 'bash', detalle: 'echo r0-cmd' }]);
    const fCl1 = validarFoto(path.join(envCl.bloque, 'supervisor', 'tiempo-r1-implementador-1')).foto;
    assert.deepEqual(fCl1.llamadas, [{ herramienta: 'bash', detalle: 'echo r1-cmd' }]);

    // 2) Agy en r1 continuado: pasosAntes evita releer pasos de r0.
    const envAgy = crearEntorno(t, { supervisor: {} });
    const revisadoAgy = path.join(envAgy.raiz, 'revisado-agy.flag');
    const rAgy = correr(envAgy, {
      claude: [
        supContinuar(),
        pasoSup(
          { accion: 'extender', tipoCausa: 'ninguna', causa: 'ok r1', evidencia: ['llamadas[0]'] },
          { avisarArchivo: revisadoAgy },
        ),
      ],
      agy: [
        implAgy({
          esperarMs: 20,
          conversacionAgy: {
            id: 'conv-impl',
            pasos: [{ herramienta: 'run_command', argumentos: { CommandLine: 'echo agy-r0' } }],
          },
        }),
        verifAgy({
          salida: {
            conversation_id: 'conv-verif',
            status: 'SUCCESS',
            structured_output: {
              veredicto: 'CAMBIOS',
              criterios: [
                { id: 'C1', cumple: false, evidencia: 'no' },
                { id: 'C2', cumple: true, evidencia: 'si' },
              ],
              hallazgos: [{ archivo: 'src/a.js', criterio: 'C1', bloqueante: true, descripcion: 'no' }],
              resumen: 'cambios',
            },
          },
        }),
        implAgy({
          esperarArchivo: revisadoAgy,
          conversacionAgy: {
            id: 'conv-impl',
            pasos: [{ herramienta: 'run_command', argumentos: { CommandLine: 'echo agy-r1' } }],
          },
        }),
        verifAgy(),
      ],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '6000', CICLO_TIMEOUT_AGY_MS: '30000' },
    });
    assert.equal(rAgy.status, 0, rAgy.stderr);
    assert.equal(rAgy.resultado.estado, 'APROBADO');
    const fAgy1 = validarFoto(path.join(envAgy.bloque, 'supervisor', 'tiempo-r1-implementador-1')).foto;
    assert.deepEqual(fAgy1.llamadas, [{ herramienta: 'bash', detalle: 'echo agy-r1' }]);
  });
});

// ------------------------------------------------------------------------ C10

describe('C10. avisar', () => {
  test('avisar escribe avisos.md y AVISO supervisor:, y si pasa limite duro escala TIEMPO_AGOTADO', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({
          accion: 'avisar',
          tipoCausa: 'agente',
          causa: 'avanza lento',
          evidencia: ['log-cola.txt', 'diff.txt'],
        }),
      ],
      agy: [implAgy({ esperarMs: 9000 })],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '500', CICLO_TIMEOUT_AGY_MS: '6000' },
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'TIEMPO_AGOTADO');
    assert.equal(r.claude.length, 2);
    const avisos = fs.readFileSync(path.join(env.bloque, 'avisos.md'), 'utf8');
    assert.match(avisos, /^## \d{4}-\d{2}-\d{2}T.+Z · tiempo · avisar$/m);
    assert.ok(avisos.includes('- Turno: r0 implementador (agy gemini-4-hydrogen-high), 0 min, extensiones 0'));
    assert.ok(avisos.includes('- Causa (agente): avanza lento'));
    assert.ok(avisos.includes('- Evidencia: log-cola.txt | diff.txt'));
    assert.ok(r.stderr.split(/\r?\n/).some((l) => l.startsWith('AVISO supervisor:')));
  });
});

// ------------------------------------------------------------------------ C11

describe('C11. fallas del supervisor en tiempo', () => {
  test('codigo de salida != 0 (con consumo), JSON invalido (sin consumo) y accion invalida siguen el turno y anotan falla', (t) => {
    const casos = [
      ['salida != 0', pasoSup({ accion: 'avisar', tipoCausa: 'agente', causa: 'x', evidencia: ['a'] }, { codigoSalida: 2 }), true],
      ['JSON invalido', { salidaCruda: 'no json\n' }, false],
      ['accion continuar no permitida en tiempo', pasoSup({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'x', evidencia: ['a'] }), true],
    ];
    for (const [nombre, pasoTiempo, esperaConsumo] of casos) {
      const env = crearEntorno(t, { supervisor: {} });
      const revisando = path.join(env.raiz, 'revisando.flag');
      const r = correr(env, {
        claude: [supContinuar(), { ...pasoTiempo, avisarArchivo: revisando }],
        // El turno sigue hasta despues de que el supervisor responde.
        agy: [implAgy({ esperarArchivo: revisando, esperarMs: 500 }), verifAgy({ esperarMs: 20 })],
        // El aviso va despues de un turno corto con arranque lento.
        extraEnv: { CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '20000' },
      });
      assert.equal(r.status, 0, `${nombre}: ${r.stderr}`);
      assert.equal(r.resultado.estado, 'APROBADO', nombre);
      assert.equal(r.resultado.supervisor.fallas.length, 1, nombre);
      const falla = r.resultado.supervisor.fallas[0];
      assert.equal(falla.evento, 'tiempo', nombre);
      assert.equal(falla.turno, 'r0-implementador', nombre);
      assert.equal(typeof falla.motivo, 'string', nombre);
      assert.equal(typeof falla.segundos, 'number', nombre);
      assert.ok(falla.segundos >= 0, nombre);
      assert.equal(Object.hasOwn(falla, 'consumo'), esperaConsumo, nombre);
      assert.match(r.stderr, /supervisor: fallo en tiempo r0 implementador:/, nombre);
    }
  });

  test('si no se puede armar la foto en tiempo o avisos.md es una carpeta, anota falla y el turno sigue sin escalar ni perderse en silencio', (t) => {
    // 1) <bloque>/supervisor como archivo: falla armarFotoTiempo en revision-previa y en tiempo.
    const env1 = crearEntorno(t, { supervisor: {} });
    fs.writeFileSync(path.join(env1.bloque, 'supervisor'), 'no carpeta\n', 'utf8');
    const r1 = correr(env1, {
      claude: [],
      // Sigue trabajando cuando salta el aviso.
      agy: [implAgy({ esperarMs: 3200 }), verifAgy({ esperarMs: 20 })],
      // El aviso va despues de un turno corto con arranque lento.
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '20000' },
    });
    assert.equal(r1.status, 0, r1.stderr);
    assert.equal(r1.resultado.estado, 'APROBADO');
    assert.equal(r1.resultado.supervisor.fallas.length, 2);
    const fallaTiempo = r1.resultado.supervisor.fallas[1];
    assert.equal(fallaTiempo.evento, 'tiempo');
    assert.equal(fallaTiempo.turno, 'r0-implementador');
    assert.equal(fallaTiempo.segundos, 0);
    assert.match(fallaTiempo.motivo, /^no se pudo armar la foto:/);
    assert.match(r1.stderr, /supervisor: fallo en tiempo r0 implementador: no se pudo armar la foto:/);

    // 2) avisos.md como carpeta con cancelar -> registra la falla en supervisor.fallas y el cancelar igual corta: SUPERVISOR.
    const env2 = crearEntorno(t, { supervisor: {} });
    fs.mkdirSync(path.join(env2.bloque, 'avisos.md'));
    const r2 = correr(env2, {
      claude: [
        supContinuar(),
        pasoSup({
          accion: 'cancelar',
          tipoCausa: 'contenido',
          causa: 'error',
          evidencia: ['criterios.md'],
        }),
      ],
      agy: [implAgy({ esperarMs: 12000 }), verifAgy({ esperarMs: 20 })],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '10000' },
    });
    assert.equal(r2.status, 1, r2.stderr);
    assert.equal(r2.resultado.estado, 'ESCALADO');
    assert.equal(r2.resultado.codigo, 'SUPERVISOR');
    assert.equal(r2.resultado.motivo, 'supervisor: error');
    assert.equal(r2.agy.length, 1);
    assert.equal(r2.resultado.supervisor.fallas.length, 1);
    const fallaAviso = r2.resultado.supervisor.fallas[0];
    assert.equal(fallaAviso.evento, 'tiempo');
    assert.equal(fallaAviso.turno, 'r0-implementador');
    assert.match(fallaAviso.motivo, /^no se pudo escribir avisos\.md:/);
    assert.equal(typeof fallaAviso.segundos, 'number');
    assert.equal(fallaAviso.consumo.turno, 'supervisor');
    assert.match(r2.stderr, /supervisor: fallo en tiempo r0 implementador: no se pudo escribir avisos\.md:/);
  });

  test('si el turno termina mientras ejecutarSupervisor esta corriendo, su decision tardia se ignora', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [
        supContinuar(),
        {
          esperarMs: 1500,
          ...pasoSup({
            accion: 'cancelar',
            tipoCausa: 'contenido',
            causa: 'tardia',
            evidencia: ['diff.txt'],
          }),
        },
      ],
      agy: [implAgy({ esperarMs: 800 }), verifAgy({ esperarMs: 20 })],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '500', CICLO_TIMEOUT_AGY_MS: '5000' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    const tardias = r.resultado.supervisor.llamadas.filter((l) => l.evento === 'tiempo');
    assert.equal(tardias.length, 1);
    assert.equal(tardias[0].accion, 'cancelar');
    assert.equal(tardias[0].accionAplicada, 'ignorada');
    assert.equal(fs.existsSync(path.join(env.bloque, 'avisos.md')), false);
  });
});

// ------------------------------------------------------------------------ C12

describe('C12. dos turnos seguidos sin arrastrar estado', () => {
  test('implementador extendido y relanzado no arrastra revisionAnterior, extensiones ni relanzar al verificador', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'extender', tipoCausa: 'ninguna', causa: 'va bien', evidencia: ['diff.txt'] }),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'agente',
          causa: 'se trabo',
          evidencia: ['llamadas[0]'],
          mensajeAgente: 'Sigue directo.',
        }),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'infraestructura',
          causa: 'reinicio verif',
          evidencia: ['log-cola.txt'],
        }),
      ],
      agy: [
        // Sigue trabajando cuando salta el segundo aviso.
        implAgy({ esperarMs: 12000 }),
        implAgy({ esperarMs: 20 }),
        verifAgy({ esperarMs: 6000 }),
        verifAgy({ esperarMs: 20 }),
      ],
      // El aviso va despues de un turno corto con arranque lento.
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '20000' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');

    const fotoVerif1 = path.join(env.bloque, 'supervisor', 'tiempo-r0-verificador-1');
    const fv = validarFoto(fotoVerif1).foto;
    assert.equal(fv.turno.rol, 'verificador');
    assert.equal(fv.turno.extensiones, 0);
    assert.equal(fv.revisionAnterior, null);
    assert.equal(fs.existsSync(path.join(fotoVerif1, 'diff-desde-revision.txt')), false);

    const llamadas = r.resultado.supervisor.llamadas.filter((l) => l.evento === 'tiempo');
    assert.deepEqual(
      llamadas.map((l) => [l.turno, l.accion, l.accionAplicada ?? l.accion]),
      [
        ['r0-implementador', 'extender', 'extender'],
        ['r0-implementador', 'relanzar', 'relanzar'],
        ['r0-verificador', 'relanzar', 'relanzar'],
      ],
    );
  });
});

// ------------------------------------------------------------------------ C13

describe('C13. documentacion', () => {
  test('referencia/script.md y SKILL.md documentan las secciones completas pedidas por la tarea', () => {
    const scriptMd = fs.readFileSync(path.join(RAIZ_SKILL, 'referencia', 'script.md'), 'utf8');
    assert.match(scriptMd, /### Vigía del tiempo \(`tiempo` al 80 %\)/);
    assert.match(scriptMd, /msAvisoTiempo\(timeoutMinutos\).*CICLO_AVISO_TIEMPO_MS/s);
    assert.match(scriptMd, /--print-timeout 0s/);
    assert.match(scriptMd, /tiempo-r<ronda>-<rol>-<n>\/.*diff\.txt.*diff-desde-revision\.txt.*log-cola\.txt/s);
    assert.match(scriptMd, /relanzar convertido en avisar: ya se relanzo una vez/);
    assert.match(scriptMd, /ESCALADO.*SUPERVISOR/s);
    assert.match(scriptMd, /`supervisor`: presente solo si.*accionAplicada.*fallas/s);

    const skillMd = fs.readFileSync(path.join(RAIZ_SKILL, 'SKILL.md'), 'utf8');
    const sec4 = skillMd.slice(skillMd.indexOf('## 4. Qué hace el script'), skillMd.indexOf('## 5. Leer el resultado'));
    assert.match(sec4, /Con `supervisor`\s+configurado, cada turno del par se revisa al 80 % de `timeoutMinutos`/);
    const sec5 = skillMd.slice(skillMd.indexOf('## 5. Leer el resultado'), skillMd.indexOf('## 6. Antes del PR'));
    assert.match(sec5, /al lanzar un bloque con `supervisor`, vigilar `avisos\.md` y\s+las líneas `AVISO supervisor:` con `Monitor`/);
    assert.match(sec5, /- `SUPERVISOR`: el supervisor canceló el turno\. Leer la causa y la evidencia\s+en `avisos\.md` y en la foto/);
  });
});

// ------------------------------------------------------- ramas de la ronda 1

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

function conFsReemplazado(t, nombre, reemplazo) {
  const original = fs[nombre];
  fs[nombre] = reemplazo(original);
  t.after(() => {
    fs[nombre] = original;
  });
}

describe('ramas de vigia y de los lectores de llamadas', () => {
  test('un vigia sin alAviso, con avisoMs 0 o con avisoMs infinito se ignora: sin cortado y sin aviso', async () => {
    let avisos = 0;
    const alAviso = async () => {
      avisos += 1;
      return 'cortar';
    };
    for (const vigia of [{ avisoMs: 50 }, { avisoMs: 0, alAviso }, { avisoMs: Infinity, alAviso }]) {
      const r = await ejecutarProcesoConLimite({
        cmd: process.execPath,
        args: ['-e', 'setTimeout(() => {}, 300)'],
        limiteMs: 3000,
        vigia,
      });
      assert.equal(Object.hasOwn(r, 'cortado'), false, JSON.stringify(vigia));
      assert.equal(r.exitCode, 0);
    }
    assert.equal(avisos, 0);
  });

  test('query null: el detalle es el JSON de la entrada en OpenCode, agy y claude (no "null")', (t) => {
    const ev = llamadasDesdeEventos([
      { type: 'tool_use', part: { tool: 'websearch', state: { input: { query: null } } } },
    ]);
    assert.equal(ev[0].detalle, '{"query":null}');

    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'q-null-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const db = path.join(raiz, 'q.db');
    agregarPasosAgy(db, [{ herramienta: 'custom', argumentos: { query: null } }]);
    assert.equal(llamadasDesdeConversacionAgy(db).llamadas[0].detalle, '{"query":null}');

    const cl = llamadasDesdeSesionClaude([
      JSON.stringify({
        message: { content: [{ type: 'tool_use', id: 'q', name: 'WebSearch', input: { query: null } }] },
      }),
    ]);
    assert.equal(cl.llamadas[0].detalle, '{"query":null}');
  });

  test('una conversacion vieja que cambia durante el turno no cuenta como nueva (agy y claude)', async (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    agregarPasosAgy(path.join(env.raizAgy, 'vieja.db'), [{ herramienta: 'read_file', argumentos: { Path: 'a' } }]);
    const carpeta = path.join(env.raizClaude, 'projects', carpetaRepoClaude(env.repo));
    fs.mkdirSync(carpeta, { recursive: true });
    fs.writeFileSync(path.join(carpeta, 'vieja.jsonl'), '{}\n', 'utf8');
    await dormir(80);
    const inicio = Date.now();
    await dormir(80);
    agregarPasosAgy(path.join(env.raizAgy, 'vieja.db'), [{ herramienta: 'write_file', argumentos: { Path: 'b' } }]);
    fs.appendFileSync(path.join(carpeta, 'vieja.jsonl'), '{}\n', 'utf8');
    agregarPasosAgy(path.join(env.raizAgy, 'nueva.db'), [{ herramienta: 'read_file', argumentos: { Path: 'c' } }]);
    fs.writeFileSync(path.join(carpeta, 'nueva.jsonl'), '{}\n', 'utf8');

    const a = buscarConversacionAgyNueva(inicio, { raiz: env.raizAgy });
    assert.deepEqual([a.ok, a.conversationId], [true, 'nueva']);
    const c = buscarSesionClaudeNueva(inicio, env.repo, { raiz: env.raizClaude });
    assert.deepEqual([c.ok, c.sessionId], [true, 'nueva']);
  });

  test('sin hora de creacion se usa ctime: cuenta como nueva solo si es posterior al arranque (agy y claude)', async (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const carpeta = path.join(env.raizClaude, 'projects', carpetaRepoClaude(env.repo));
    fs.mkdirSync(carpeta, { recursive: true });
    agregarPasosAgy(path.join(env.raizAgy, 'sin-birth.db'), [{ herramienta: 'read_file', argumentos: { Path: 'a' } }]);
    fs.writeFileSync(path.join(carpeta, 'sin-birth.jsonl'), '{}\n', 'utf8');
    await dormir(40);
    const inicio = Date.now();

    let ctimeMs = inicio + 5000;
    conFsReemplazado(t, 'statSync', (original) => (ruta, ...resto) => {
      const st = original(ruta, ...resto);
      if (!String(ruta).includes('sin-birth')) return st;
      return { birthtimeMs: 0, ctimeMs, mtimeMs: 0, isFile: () => true };
    });

    assert.equal(buscarConversacionAgyNueva(inicio, { raiz: env.raizAgy }).conversationId, 'sin-birth');
    assert.equal(buscarSesionClaudeNueva(inicio, env.repo, { raiz: env.raizClaude }).sessionId, 'sin-birth');

    ctimeMs = inicio - 5000;
    assert.equal(buscarConversacionAgyNueva(inicio, { raiz: env.raizAgy }).ok, false);
    assert.equal(buscarSesionClaudeNueva(inicio, env.repo, { raiz: env.raizClaude }).ok, false);
  });

  test('si statSync falla con un archivo, se salta ese y se sigue con los demas (agy y claude)', async (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const carpeta = path.join(env.raizClaude, 'projects', carpetaRepoClaude(env.repo));
    fs.mkdirSync(carpeta, { recursive: true });
    await dormir(40);
    const inicio = Date.now();
    await dormir(40);
    agregarPasosAgy(path.join(env.raizAgy, 'rota.db'), [{ herramienta: 'read_file', argumentos: { Path: 'a' } }]);
    agregarPasosAgy(path.join(env.raizAgy, 'buena.db'), [{ herramienta: 'read_file', argumentos: { Path: 'b' } }]);
    fs.writeFileSync(path.join(carpeta, 'rota.jsonl'), '{}\n', 'utf8');
    fs.writeFileSync(path.join(carpeta, 'buena.jsonl'), '{}\n', 'utf8');

    conFsReemplazado(t, 'statSync', (original) => (ruta, ...resto) => {
      if (String(ruta).includes('rota.')) throw new Error('stat roto');
      return original(ruta, ...resto);
    });

    const a = buscarConversacionAgyNueva(inicio, { raiz: env.raizAgy });
    assert.deepEqual([a.ok, a.conversationId], [true, 'buena']);
    const c = buscarSesionClaudeNueva(inicio, env.repo, { raiz: env.raizClaude });
    assert.deepEqual([c.ok, c.sessionId], [true, 'buena']);
  });

  test('si una funcion de fs lanza al leer la conversacion de agy, queda como no disponible con el motivo y no lanza', async (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    await dormir(40);
    const inicio = Date.now();
    await dormir(40);
    agregarPasosAgy(path.join(env.raizAgy, 'x.db'), [{ herramienta: 'read_file', argumentos: { Path: 'a' } }]);

    conFsReemplazado(t, 'existsSync', (original) => (ruta, ...resto) => {
      if (String(ruta).endsWith('x.db')) throw new Error('boom');
      return original(ruta, ...resto);
    });

    const direct = llamadasDesdeConversacionAgy(path.join(env.raizAgy, 'x.db'));
    assert.equal(direct.disponible, false);
    assert.equal(direct.motivo, 'error al leer la conversacion de agy: boom');
    const turno = leerLlamadasTurnoAgy({ inicioTurnoMs: inicio, raiz: env.raizAgy });
    assert.equal(turno.disponible, false);
    assert.equal(turno.motivo, 'error al leer la conversacion de agy: boom');
    assert.deepEqual(turno.llamadas, []);
  });

  test('claude: repo de solo espacios, tool_result solo con ese tipo marca negada y un fallo de lectura conserva la conversacion', (t) => {
    assert.equal(buscarSesionClaudeNueva(0, '   ').motivo, 'falta el repositorio para ubicar la sesion de claude');

    const lineas = [
      JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'a' } }] } }),
      JSON.stringify({
        message: { content: [{ type: 'text', tool_use_id: 'u1', is_error: true, content: 'denied by user' }] },
      }),
    ];
    assert.deepEqual(llamadasDesdeSesionClaude(lineas).llamadas, [{ herramienta: 'bash', detalle: 'a' }]);

    const env = crearEntorno(t, { supervisor: {} });
    const carpeta = path.join(env.raizClaude, 'projects', carpetaRepoClaude(env.repo));
    fs.mkdirSync(path.join(carpeta, 'dir-malo.jsonl'), { recursive: true });
    const res = leerLlamadasTurnoClaude({ repo: env.repo, conversacionId: 'dir-malo', raiz: env.raizClaude });
    assert.equal(res.disponible, false);
    assert.equal(res.conversacionId, 'dir-malo');
  });
});

describe('C9 conversacion del turno relanzado', () => {
  test('relanzar registra la conversacion descubierta aunque el relanzado no traiga conversation_id, y un conversation_id vacio en la salida no la pisa', (t) => {
    for (const stdoutParcial of [null, '{"conversation_id":"","status":"SUCCESS"}\n']) {
      const env = crearEntorno(t, { supervisor: {} });
      const r = correr(env, {
        claude: [
          supContinuar(),
          pasoSup({ accion: 'relanzar', tipoCausa: 'infraestructura', causa: 'colgado', evidencia: ['log-cola.txt'] }),
        ],
        agy: [
          implAgy({
            esperarMs: 6000,
            ...(stdoutParcial === null ? {} : { stdoutParcial }),
            conversacionAgy: {
              id: 'conv-descubierta',
              pasos: [{ herramienta: 'read_file', argumentos: { Path: 'src/base.js' } }],
            },
          }),
          { escribir: { 'src/a.js': 'v1' }, salida: { status: 'SUCCESS' }, esperarMs: 20 },
          verifAgy({ esperarMs: 20 }),
        ],
        // El aviso va despues de un turno corto con arranque lento.
        extraEnv: { CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '20000' },
      });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.resultado.estado, 'APROBADO');
      assert.equal(valorDe(r.agy[1].argv, '--conversation'), 'conv-descubierta');
      assert.equal(r.resultado.conversaciones.implementador, 'conv-descubierta');
    }
  });
});

// ------------------------------------------------ correcciones del PR 74 (B6.3c)

const flagExiste = async (ruta) => {
  const tope = Date.now() + 15000;
  while (!fs.existsSync(ruta) && Date.now() < tope) {
    await new Promise((r) => setTimeout(r, 20));
  }
  return fs.existsSync(ruta);
};

describe('B6.3c sigueActivo en ejecutarProcesoConLimite', () => {
  test('true con el proceso corriendo y false en cuanto el padre sale, aunque un nieto retenga stdout', async (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'activo-salida-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const salir = path.join(raiz, 'salir.flag');
    const soltar = path.join(raiz, 'soltar.flag');
    const codigoNieto = `const fs = require("node:fs"); setInterval(() => { if (fs.existsSync(${JSON.stringify(soltar)})) process.exit(0); }, 20); setTimeout(() => process.exit(0), 20000);`;
    const codigoPadre = [
      "const { spawn } = require('node:child_process');",
      "const fs = require('node:fs');",
      `spawn(process.execPath, ['-e', ${JSON.stringify(codigoNieto)}], { detached: true, stdio: ['ignore', 1, 2], windowsHide: true }).unref();`,
      `setInterval(() => { if (fs.existsSync(${JSON.stringify(salir)})) process.exit(0); }, 20);`,
    ].join(' ');

    let resuelto = false;
    let activo = null;
    const vistos = {};
    const res = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', codigoPadre],
      limiteMs: 30000,
      vigia: {
        avisoMs: 50,
        alAviso: async ({ sigueActivo }) => {
          activo = sigueActivo;
          vistos.antes = sigueActivo();
          fs.writeFileSync(salir, 'listo', 'utf8');
          const tope = Date.now() + 10000;
          while (sigueActivo() && Date.now() < tope) {
            await new Promise((r) => setTimeout(r, 20));
          }
          vistos.despues = sigueActivo();
          vistos.sinClose = !resuelto;
          fs.writeFileSync(soltar, 'listo', 'utf8');
          return 'seguir';
        },
      },
    }).then((r) => {
      resuelto = true;
      return r;
    });
    assert.deepEqual(vistos, { antes: true, despues: false, sinClose: true });
    assert.equal(res.exitCode, 0);
    assert.equal(res.timedOut, false);
    assert.equal(activo(), false);
  });

  test('false en cuanto vence el limite duro, antes de que llegue el exit', async () => {
    const limiteMs = 1500;
    let vistos = null;
    const res = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', 'setTimeout(() => {}, 20000)'],
      limiteMs,
      vigia: {
        avisoMs: 50,
        alAviso: ({ sigueActivo }) =>
          new Promise((resolve) => {
            const antes = sigueActivo();
            // Este temporizador vence despues que el del limite; con el bucle
            // bloqueado, los dos corren seguidos, sin que entre el exit.
            setTimeout(() => {
              vistos = { antes, despues: sigueActivo() };
              resolve('seguir');
            }, limiteMs);
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, limiteMs + 100);
          }),
      },
    });
    assert.deepEqual(vistos, { antes: true, despues: false });
    assert.equal(res.timedOut, true);
  });

  test('false despues de resolver, aunque el proceso no haya muerto ni llegado el exit', async (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'activo-resuelto-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const salir = path.join(raiz, 'salir.flag');
    const fuera = path.join(raiz, 'fuera.flag');
    const codigo = `const fs = require("node:fs"); setInterval(() => { if (fs.existsSync(${JSON.stringify(salir)})) { fs.writeFileSync(${JSON.stringify(fuera)}, "x"); process.exit(0); } }, 20); setTimeout(() => process.exit(0), 20000);`;

    // Con el kill anulado (PATH sin taskkill en Windows, process.kill en Unix)
    // el cierre forzado resuelve sin que el proceso haya salido.
    const pathAntes = process.env.PATH;
    const killAntes = process.kill;
    const restaurar = () => {
      process.env.PATH = pathAntes;
      process.kill = killAntes;
    };
    t.after(restaurar);

    let activo = null;
    const res = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', codigo],
      limiteMs: 30000,
      vigia: {
        avisoMs: 50,
        alAviso: async ({ sigueActivo }) => {
          activo = sigueActivo;
          process.env.PATH = '';
          process.kill = () => true;
          return 'cortar';
        },
      },
    });
    restaurar();
    const trasResolver = activo();
    fs.writeFileSync(salir, 'listo', 'utf8');
    assert.equal(await flagExiste(fuera), true, 'el proceso seguia vivo al resolver');
    assert.equal(res.finMs, null);
    assert.equal(res.cortado, true);
    assert.equal(trasResolver, false);
  });
});

describe('B6.3c revision de tiempo que llega con el proceso ya terminado', () => {
  for (const [accion, tipoCausa] of [
    ['relanzar', 'infraestructura'],
    ['cancelar', 'contenido'],
    ['extender', 'ninguna'],
  ]) {
    test(`${accion} tardio queda ignorado y no quita el relanzar de la negacion`, (t) => {
      const env = crearEntorno(t, { supervisor: {} });
      const revisando = path.join(env.raiz, 'revisando.flag');
      const salio = path.join(env.raiz, 'agy-salio.flag');
      const impl = implAgy({
        esperarArchivo: revisando,
        nietoRetieneSalida: { bandera: salio, ms: 3000 },
      });
      impl.salida.denied_actions = [{ display_name: 'rm x', action: 'command' }];

      const r = correr(env, {
        claude: [
          supContinuar(),
          pasoSup(
            { accion, tipoCausa, causa: 'llega tarde', evidencia: ['diff.txt'] },
            { avisarArchivo: revisando, esperarArchivo: salio },
          ),
          pasoSup({ accion: 'relanzar', tipoCausa: 'infraestructura', causa: 'nego', evidencia: ['foto.json'] }),
        ],
        agy: [impl, implAgy(), verifAgy()],
        extraEnv: { CICLO_AVISO_TIEMPO_MS: '6000', CICLO_TIMEOUT_AGY_MS: '30000' },
      });

      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.resultado.estado, 'APROBADO');
      assert.equal(fs.existsSync(salio), true, 'el nieto escribio su bandera: la carrera se ejercito');
      assert.equal(r.agy.length, 3);
      assert.ok(
        valorDe(r.agy[1].argv, '-p').startsWith(
          '[MODO EJECUTOR] agy nego una accion de tu turno anterior y el supervisor lo relanza: nego.',
        ),
      );
      assert.equal(fs.existsSync(path.join(env.bloque, 'avisos.md')), false);

      const llamadas = r.resultado.supervisor.llamadas.filter((l) => l.evento !== 'revision-previa');
      assert.deepEqual(
        llamadas.map((l) => [l.evento, l.accion, l.accionAplicada ?? null]),
        [
          ['tiempo', accion, 'ignorada'],
          ['negacion', 'relanzar', null],
        ],
      );
      assert.equal(typeof llamadas[0].segundos, 'number');
      assert.equal(llamadas[0].consumo.turno, 'supervisor');

      const negacion = validarFoto(path.join(env.bloque, 'supervisor', 'negacion-r0-implementador-1')).foto;
      assert.equal(negacion.turno.extensiones, 0);
      assert.equal(negacion.revisionAnterior, null);
    });
  }
});

describe('B6.3c limites exactos', () => {
  test('un archivo creado en el mismo milisegundo que inicio es nuevo y en inicio - 1 no (agy y claude)', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const carpeta = path.join(env.raizClaude, 'projects', carpetaRepoClaude(env.repo));
    fs.mkdirSync(carpeta, { recursive: true });
    fs.writeFileSync(path.join(carpeta, 'limite.jsonl'), '{}\n', 'utf8');
    fs.mkdirSync(env.raizAgy, { recursive: true });
    fs.writeFileSync(path.join(env.raizAgy, 'limite.db'), 'x', 'utf8');

    const inicio = 1700000000000;
    let creado = inicio;
    conFsReemplazado(t, 'statSync', (original) => (ruta, ...resto) => {
      if (!String(ruta).includes('limite.')) return original(ruta, ...resto);
      return { birthtimeMs: creado, ctimeMs: 0, mtimeMs: 0, isFile: () => true };
    });

    assert.equal(buscarConversacionAgyNueva(inicio, { raiz: env.raizAgy }).conversationId, 'limite');
    assert.equal(buscarSesionClaudeNueva(inicio, env.repo, { raiz: env.raizClaude }).sessionId, 'limite');
    creado = inicio - 1;
    assert.equal(buscarConversacionAgyNueva(inicio, { raiz: env.raizAgy }).ok, false);
    assert.equal(buscarSesionClaudeNueva(inicio, env.repo, { raiz: env.raizClaude }).ok, false);
  });

  test('diff.txt de 200000 caracteres queda entero y el de 200001 se corta a 200000 exactos', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const diffCon = (largo) => {
      fs.writeFileSync(path.join(env.repo, 'src', 'base.js'), `// ${'z'.repeat(largo)}\n`, 'utf8');
      const foto = armarFotoTiempo({
        bloqueDir: env.bloque,
        bloque: env.bloqueNombre,
        repo: env.repo,
        rol: 'implementador',
        motor: 'agy',
        modelo: 'm',
        ronda: 0,
        revision: 1,
        minutosTranscurridos: 0,
        timeoutMinutos: 60,
        extensiones: 0,
        prompt: 'P',
        lecturaLlamadas: { disponible: true, llamadas: [] },
      });
      return fs.readFileSync(path.join(foto.fotoDir, 'diff.txt'), 'utf8');
    };

    const relleno = 1000 + 200000 - diffCon(1000).length;
    const exacto = diffCon(relleno);
    assert.equal(exacto.length, 200000);
    assert.ok(exacto.endsWith('zzz\n'));
    assert.equal(exacto.includes('[diff cortado]'), false);

    const cortado = diffCon(relleno + 1);
    assert.equal(cortado.length, 200000);
    assert.ok(cortado.endsWith('\n[diff cortado]\n'));
  });
});

describe('B6.3c nombre por defecto de la foto tiempo', () => {
  test('armarFotoTiempo sin turno usa tiempo-r<ronda>-<rol>-<n>', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const res = armarFotoTiempo({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      repo: env.repo,
      rol: 'verificador',
      motor: 'agy',
      modelo: 'm',
      ronda: 2,
      revision: 3,
      minutosTranscurridos: 0,
      timeoutMinutos: 60,
      extensiones: 0,
      prompt: 'P',
      lecturaLlamadas: { disponible: true, llamadas: [] },
    });
    assert.equal(res.fotoDir, path.join(env.bloque, 'supervisor', 'tiempo-r2-verificador-3'));
    assert.deepEqual(fs.readdirSync(path.join(env.bloque, 'supervisor')), ['tiempo-r2-verificador-3']);
  });
});

describe('B6.3c esperarTexto de agy-falso', () => {
  const SALIDA = { status: 'SUCCESS' };

  function carpeta(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-texto-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  function opcionesAgy(dir, nombre, paso) {
    const escenario = path.join(dir, `${nombre}.escenario.json`);
    fs.writeFileSync(escenario, JSON.stringify([{ ...paso, salida: SALIDA }]), 'utf8');
    return {
      cwd: dir,
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
      env: { ...process.env, AGY_FALSO_ESCENARIO: escenario, AGY_FALSO_RETRASO_MS: '' },
    };
  }

  test('si el texto no llega, avisa por stderr, entrega la salida y sale con 0', (t) => {
    const dir = carpeta(t);
    const sinTexto = path.join(dir, 'sin-texto.md');
    fs.writeFileSync(sinTexto, 'otra cosa\n', 'utf8');

    for (const archivo of [path.join(dir, 'no-existe.md'), sinTexto]) {
      const r = spawnSync(process.execPath, [AGY_FALSO], opcionesAgy(dir, path.basename(archivo), {
        esperarTexto: { archivo, texto: 'ext 3' },
        esperarArchivoTimeoutMs: 300,
      }));
      assert.equal(r.status, 0);
      assert.equal(r.stdout, `${JSON.stringify(SALIDA)}\n`);
      assert.equal(r.stderr, `agy-falso: no llego el texto ext 3 en ${archivo}\n`);
    }
  });

  test('con un tope que no es un numero espera el texto, sin avisar', async (t) => {
    const dir = carpeta(t);
    const listo = path.join(dir, 'listo');
    const archivo = path.join(dir, 'avisos.md');
    const hijo = spawn(process.execPath, [AGY_FALSO], opcionesAgy(dir, 'tarde', {
      avisarArchivo: listo,
      esperarTexto: { archivo, texto: 'ext 3' },
      esperarArchivoTimeoutMs: null,
    }));
    t.after(() => hijo.kill());
    let stderr = '';
    hijo.stderr.on('data', (parte) => { stderr += parte; });
    hijo.stdout.resume();
    const cierre = new Promise((resolve) => hijo.on('close', resolve));

    // `listo` se escribe justo antes de la primera revision del texto.
    const limite = Date.now() + 10000;
    while (!fs.existsSync(listo) && Date.now() < limite) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    fs.writeFileSync(archivo, 'ext 3\n', 'utf8');

    assert.equal(await cierre, 0);
    assert.equal(stderr, '');
  });
});

describe('FALSO_ARRANQUE_MS en los agentes falsos', () => {
  // Cada espera que vence deja en stderr sus ms y si el falso ya habia anotado la llamada.
  const ESPIA = `import fs from 'node:fs';
    const original = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms) => original(() => {
      process.stderr.write('espera ' + ms + ' ' + fs.existsSync(process.env.LLAMADAS_FALSO) + '\\n');
      fn();
    }, ms);`;

  for (const [nombre, falso, variable] of [
    ['agy', AGY_FALSO, 'AGY_FALSO_ESCENARIO'],
    ['claude', CLAUDE_FALSO, 'CLAUDE_FALSO_ESCENARIO'],
    ['opencode', OPENCODE_FALSO, 'OPENCODE_FALSO_ESCENARIO'],
  ]) {
    test(`${nombre}: con un numero mayor que 0 espera antes de todo; si no, no espera`, (t) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'falso-arranque-'));
      t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
      const casos = [[undefined, ''], ['', ''], ['abc', ''], ['-5', ''], ['0', ''], ['300', 'espera 300 false\n']];

      for (const [i, [valor, stderr]] of casos.entries()) {
        const escenario = path.join(dir, `${i}.json`);
        fs.writeFileSync(escenario, JSON.stringify([{ salida: { status: 'SUCCESS' } }]), 'utf8');
        const env = {
          ...process.env,
          [variable]: escenario,
          LLAMADAS_FALSO: `${escenario}.llamadas.jsonl`,
          AGY_FALSO_RETRASO_MS: '',
          FALSO_ARRANQUE_MS: valor,
        };
        if (valor === undefined) delete env.FALSO_ARRANQUE_MS;
        const r = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(ESPIA)}`, falso], {
          cwd: dir,
          encoding: 'utf8',
          timeout: 10000,
          windowsHide: true,
          env,
        });
        assert.equal(r.status, 0, `valor=${valor}: ${r.stderr}`);
        assert.equal(r.stderr, stderr, `valor=${valor}`);
        assert.equal(fs.existsSync(env.LLAMADAS_FALSO), true, `valor=${valor}`);
      }
    });
  }
});
