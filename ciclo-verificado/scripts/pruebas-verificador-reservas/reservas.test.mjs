// Pruebas del verificador: reservas del presupuesto de Gemini para bloques en paralelo (C1 a C9).
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { conCandadoEstado, evaluarPresupuestoGemini } from '../ciclo.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DIR_SCRIPTS = path.resolve(DIR, '..');
const RUTA_CICLO = path.join(DIR_SCRIPTS, 'ciclo.mjs');
const RUTA_AGY_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'agy-falso.mjs');
const RUTA_AGY_ESPIA = path.join(DIR, 'agy-espia.mjs');
const RUTA_CLAUDE_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'claude-falso.mjs');

const DIA = 86400000;
const AHORA = new Date(2026, 11, 3, 12, 0, 0).getTime();
const HOY = '2026-12-03';
const RESET4 = new Date(AHORA + 4 * DIA).toISOString();
const RESET6 = new Date(AHORA + 6 * DIA).toISOString();
const MOTIVO_COSTO = 'configuracion: costoEstimadoBloque debe ser un numero > 0 y < 1';
const AVISO_CANDADO = 'presupuesto de Gemini: no se pudo tomar el candado del estado; evaluo sin reservas';
const AVISO_SIN_RESPALDO = 'sin respaldo: este bloque no cuenta en el presupuesto diario de Gemini';
const RESPALDO = {
  implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
  verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
};

function estadoDe(extras = {}) {
  return { fecha: HOY, reset: RESET4, inicioDia: 0.55, diasRestantes: 4, ...extras };
}

function gitEn(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, stdio: 'pipe' }).trim();
}

function veredicto(v = 'APROBADO') {
  return {
    veredicto: v,
    criterios: [
      { id: 'C1', cumple: true, evidencia: 'e' },
      { id: 'C2', cumple: v === 'APROBADO', evidencia: 'e' },
    ],
    hallazgos: v === 'APROBADO' ? [] : [{ archivo: 'src/a.js', criterio: 'C2', bloqueante: true, descripcion: 'mal' }],
    resumen: 'r',
  };
}

function salidaClaude(session, structured) {
  return {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    session_id: session,
    total_cost_usd: 0.1,
    usage: { input_tokens: 1, cache_creation_input_tokens: 1, cache_read_input_tokens: 1, output_tokens: 1 },
    ...(structured ? { structured_output: structured } : {}),
  };
}

const pasosAgyOk = () => [
  { escribir: { 'src/a.js': '1' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
  { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: veredicto() } },
];
const pasosClaudeOk = () => [
  { escribir: { 'src/a.js': '1' }, salida: salidaClaude('si') },
  { salida: salidaClaude('sv', veredicto()) },
];

function usage({ semanal = 0.55, cinco = 1, reset = RESET4 } = {}) {
  return {
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { id: 'gemini-weekly', window: 'weekly', remaining_fraction: semanal, reset_time: reset },
              { id: 'gemini-5h', window: '5h', remaining_fraction: cinco, reset_time: '2099-01-01T00:00:00Z' },
            ],
          },
        ],
      },
    },
  };
}

function crearEntorno(t, { ciclo = {}, pasos = pasosAgyOk(), nombre = '1-bloque', estado = null } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-reservas-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  gitEn(raiz, ['init', '-q', repo]);
  gitEn(repo, ['config', 'user.email', 'v@v']);
  gitEn(repo, ['config', 'user.name', 'v']);
  gitEn(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'src', 'base.js'), 'x\n');
  fs.writeFileSync(path.join(repo, 'verificar.mjs'), 'process.exitCode = 0;\n');
  gitEn(repo, ['add', '-A']);
  gitEn(repo, ['commit', '-qm', 'inicial']);
  const bloque = path.join(raiz, 'bloques', nombre);
  fs.mkdirSync(bloque, { recursive: true });
  fs.writeFileSync(
    path.join(bloque, 'ciclo.json'),
    JSON.stringify({
      repo,
      implementador: 'gemini-4-hydrogen-high',
      verificador: 'gemini-4-argon-high',
      permitidos: ['src/**'],
      comandoPrueba: 'node verificar.mjs',
      maxCorrecciones: 2,
      timeoutMinutos: 60,
      ...ciclo,
    }),
  );
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz algo.\n');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: Uno.\n- C2: Dos.\n');
  const escenario = path.join(raiz, 'escenario.json');
  fs.writeFileSync(escenario, JSON.stringify(pasos));
  return {
    raiz,
    repo,
    bloque,
    escenario,
    estado: estado ?? path.join(raiz, 'estado', 'cuota.json'),
    espia: path.join(raiz, 'espia'),
  };
}

function sembrar(ruta, estado) {
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  const texto = JSON.stringify(estado);
  fs.writeFileSync(ruta, texto, 'utf8');
  return texto;
}

function envCiclo(env, { usos = [usage()], claude = pasosClaudeOk(), extraEnv = {}, espia = false } = {}) {
  const usagePath = path.join(env.raiz, 'usage.json');
  fs.writeFileSync(usagePath, JSON.stringify(usos));
  const claudePath = path.join(env.raiz, 'claude.json');
  fs.writeFileSync(claudePath, JSON.stringify(claude));
  const base = { ...process.env };
  for (const k of Object.keys(base)) {
    if (k.startsWith('CICLO_') || k.startsWith('AGY_FALSO') || k.startsWith('CLAUDE_FALSO')) delete base[k];
  }
  return {
    ...base,
    CICLO_AGY: espia ? RUTA_AGY_ESPIA : RUTA_AGY_FALSO,
    CICLO_CLAUDE: RUTA_CLAUDE_FALSO,
    AGY_FALSO_ESCENARIO: env.escenario,
    AGY_FALSO_USAGE: usagePath,
    CLAUDE_FALSO_ESCENARIO: claudePath,
    CICLO_ESTADO_CUOTA: env.estado,
    CICLO_AHORA_MS: String(AHORA),
    ESPIA_DIR: env.espia,
    CICLO_PROCESOS_CMD: 'ninguno',
    ...extraEnv,
  };
}

function leerResultado(bloque) {
  const ruta = path.join(bloque, 'resultado.json');
  return fs.existsSync(ruta) ? JSON.parse(fs.readFileSync(ruta, 'utf8')) : null;
}

function correr(env, opciones = {}) {
  const arg = opciones.argBloque ?? env.bloque;
  const res = spawnSync(process.execPath, [RUTA_CICLO, arg], {
    cwd: env.raiz,
    encoding: 'utf8',
    windowsHide: true,
    env: envCiclo(env, opciones),
  });
  return { status: res.status, pid: res.pid, stderr: res.stderr, resultado: leerResultado(env.bloque) };
}

function correrAsync(env, opciones = {}) {
  const child = spawn(process.execPath, [RUTA_CICLO, env.bloque], {
    cwd: env.raiz,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: envCiclo(env, opciones),
  });
  let stderr = '';
  child.stdout.resume();
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (c) => {
    stderr += c;
  });
  const fin = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, pid: child.pid, stderr, resultado: leerResultado(env.bloque) }));
  });
  return { child, fin };
}

function snapshots(env) {
  if (!fs.existsSync(env.espia)) return [];
  return fs
    .readdirSync(env.espia)
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))
    .map((f) => {
      const { contenido } = JSON.parse(fs.readFileSync(path.join(env.espia, f), 'utf8'));
      return contenido === null ? null : JSON.parse(contenido);
    });
}

function leerEstado(ruta) {
  return JSON.parse(fs.readFileSync(ruta, 'utf8'));
}

function pidMuerto() {
  const p = spawnSync(process.execPath, ['-e', ''], { windowsHide: true });
  assert.throws(() => process.kill(p.pid, 0), { code: 'ESRCH' });
  return p.pid;
}

async function esperarCondicion(fn, maxMs, paso = 50) {
  const limite = Date.now() + maxMs;
  while (Date.now() < limite) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, paso));
  }
  return fn();
}

// ---------------------------------------------------------------------------
describe('V-C1 costoEstimadoBloque en ciclo.json', () => {
  for (const valor of [0, 1, -0.1, '0.02', null, 1.5]) {
    test(`valor invalido ${JSON.stringify(valor)} sale con 2, CONFIGURACION y sin lanzar agentes`, (t) => {
      const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO, costoEstimadoBloque: valor } });
      const r = correr(env);
      assert.equal(r.status, 2);
      assert.equal(r.resultado.estado, 'ERROR');
      assert.equal(r.resultado.codigo, 'CONFIGURACION');
      assert.equal(r.resultado.motivo, MOTIVO_COSTO);
      assert.equal(fs.existsSync(`${env.escenario}.llamadas.jsonl`), false);
      assert.equal(fs.existsSync(`${env.escenario}.usage.jsonl`), false);
      assert.equal(fs.existsSync(path.join(env.raiz, 'claude.json.llamadas.jsonl')), false);
      assert.equal(fs.existsSync(env.estado), false);
    });
  }

  test('invalido tambien sin respaldo', (t) => {
    const env = crearEntorno(t, { ciclo: { costoEstimadoBloque: 0 } });
    const r = correr(env);
    assert.equal(r.status, 2);
    assert.equal(r.resultado.motivo, MOTIVO_COSTO);
  });

  test('0.001 se acepta (principal) y 0.999 se acepta (respaldo); por defecto vale 0.02', (t) => {
    const a = crearEntorno(t, { ciclo: { respaldo: RESPALDO, costoEstimadoBloque: 0.001 } });
    const ra = correr(a);
    assert.equal(ra.status, 0, ra.stderr);
    assert.equal(ra.resultado.parUsado, 'principal');
    assert.equal(ra.resultado.presupuestoGemini.costoEstimado, 0.001);

    const b = crearEntorno(t, { ciclo: { respaldo: RESPALDO, costoEstimadoBloque: 0.999 } });
    const rb = correr(b);
    assert.equal(rb.status, 0, rb.stderr);
    assert.equal(rb.resultado.parUsado, 'respaldo');
    assert.equal(rb.resultado.presupuestoGemini.costoEstimado, 0.999);

    const c = crearEntorno(t, { ciclo: { respaldo: RESPALDO } });
    const rc = correr(c);
    assert.equal(rc.status, 0, rc.stderr);
    assert.equal(rc.resultado.presupuestoGemini.costoEstimado, 0.02);
  });
});

// ---------------------------------------------------------------------------
function lectura({ semanal = 0.55, cinco = 1, reset = RESET4 } = {}) {
  return {
    ok: true,
    grupo: 'Gemini Models',
    semanal: { fraccion: semanal, reset },
    cincoHoras: { fraccion: cinco, reset: null },
  };
}

function ev(opciones = {}) {
  const { estadoDia = estadoDe(), ahoraMs = AHORA, reserva = 0.15, minima = 0.1, extra = {}, ...l } = opciones;
  return evaluarPresupuestoGemini({ lectura: lectura(l), ahoraMs, reserva, minima, estadoDia, ...extra });
}

describe('V-C2 evaluarPresupuestoGemini con reservado y costoEstimado', () => {
  test('por defecto 0 y 0; claves en orden', () => {
    const r = ev({ semanal: 0.5 });
    assert.deepEqual(Object.keys(r), [
      'usarRespaldo',
      'motivo',
      'presupuestoDia',
      'gastadoHoy',
      'reservado',
      'costoEstimado',
      'disponible',
      'estadoDia',
    ]);
    assert.equal(r.reservado, 0);
    assert.equal(r.costoEstimado, 0);
    assert.equal(r.motivo, 'presupuesto diario de Gemini: gastado hoy 5 %, reservado 0 % y este bloque 0 % de 10 %');
  });

  test('limite exacto solo con reservado', () => {
    const igual = ev({ extra: { reservado: 0.1 } });
    assert.equal(igual.usarRespaldo, true);
    assert.equal(igual.motivo, 'presupuesto diario de Gemini agotado: gastado hoy 0 %, reservado 10 % y este bloque 0 % de 10 %');
    const debajo = ev({ extra: { reservado: 0.099 } });
    assert.equal(debajo.usarRespaldo, false);
    assert.equal(debajo.motivo, 'presupuesto diario de Gemini: gastado hoy 0 %, reservado 9.9 % y este bloque 0 % de 10 %');
  });

  test('limite exacto solo con costoEstimado', () => {
    assert.equal(ev({ extra: { costoEstimado: 0.1 } }).usarRespaldo, true);
    assert.equal(ev({ extra: { costoEstimado: 0.099 } }).usarRespaldo, false);
  });

  test('limite exacto con los tres sumandos (segundo y ultimo termino)', () => {
    const igual = ev({ semanal: 0.52, extra: { reservado: 0.05, costoEstimado: 0.02 } });
    assert.equal(igual.usarRespaldo, true);
    assert.equal(igual.motivo, 'presupuesto diario de Gemini agotado: gastado hoy 3 %, reservado 5 % y este bloque 2 % de 10 %');
    const debajo = ev({ semanal: 0.52, extra: { reservado: 0.05, costoEstimado: 0.019 } });
    assert.equal(debajo.usarRespaldo, false);
    assert.equal(debajo.motivo, 'presupuesto diario de Gemini: gastado hoy 3 %, reservado 5 % y este bloque 1.9 % de 10 %');
  });

  test('con 0 y 0 los limites de hoy dan lo mismo', () => {
    assert.equal(ev({ semanal: 0.45 }).usarRespaldo, true);
    assert.equal(ev({ semanal: 0.451 }).usarRespaldo, false);
    assert.equal(ev({ semanal: 0.45, extra: { reservado: 0, costoEstimado: 0 } }).usarRespaldo, true);
    assert.equal(ev({ semanal: 0.451, extra: { reservado: 0, costoEstimado: 0 } }).usarRespaldo, false);
  });

  test('reglas 2 y 3 no cambian y devuelven los valores recibidos', () => {
    const cinco = ev({ cinco: 0.05, extra: { reservado: 0.01, costoEstimado: 0.02 } });
    assert.equal(cinco.usarRespaldo, true);
    assert.equal(cinco.motivo, 'cuota de 5 h de Gemini en 5 % (minimo 10 %)');
    assert.equal(cinco.reservado, 0.01);
    assert.equal(cinco.costoEstimado, 0.02);
    const reserva = ev({ semanal: 0.15, extra: { reservado: 0.01, costoEstimado: 0.02 } });
    assert.equal(reserva.usarRespaldo, true);
    assert.equal(reserva.motivo, 'cuota semanal de Gemini en 15 %, dentro de la reserva de 15 % para revisar PR');
  });

  test('estado nuevo por fecha y por reset conserva las reservas sin mutar la entrada', () => {
    const reservas = Object.freeze([
      Object.freeze({ bloque: '/a', pid: 1, inicioMs: AHORA, fraccion: 0.01 }),
      Object.freeze({ bloque: '/b', pid: 2, inicioMs: AHORA, fraccion: 0.02 }),
    ]);
    const previo = Object.freeze(estadoDe({ reservas }));
    const manana = ev({ estadoDia: previo, ahoraMs: AHORA + DIA, semanal: 0.5 });
    assert.equal(manana.estadoDia.fecha, '2026-12-04');
    assert.deepEqual(manana.estadoDia.reservas, reservas);
    const otroReset = new Date(AHORA + 7 * DIA).toISOString();
    const renov = ev({ estadoDia: previo, reset: otroReset, semanal: 0.9 });
    assert.equal(renov.estadoDia.inicioDia, 0.9);
    assert.deepEqual(renov.estadoDia.reservas, reservas);
    const mismo = ev({ estadoDia: previo });
    assert.equal(mismo.estadoDia, previo);
  });
});

// ---------------------------------------------------------------------------
describe('V-C3/C7 reserva durante el ciclo', () => {
  test('reserva propia visible durante los turnos, forma exacta, ruta absoluta y se quita al final', (t) => {
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO } });
    sembrar(env.estado, estadoDe());
    const rel = path.relative(env.raiz, env.bloque);
    assert.equal(path.isAbsolute(rel), false);
    const r = correr(env, { espia: true, argBloque: rel });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.parUsado, 'principal');
    const snaps = snapshots(env);
    assert.equal(snaps.length, 2);
    for (const s of snaps) {
      assert.deepEqual(s.reservas, [{ bloque: env.bloque, pid: r.pid, inicioMs: AHORA, fraccion: 0.02 }]);
      assert.deepEqual(Object.keys(s.reservas[0]), ['bloque', 'pid', 'inicioMs', 'fraccion']);
    }
    assert.deepEqual(leerEstado(env.estado), estadoDe());
    assert.equal(fs.existsSync(`${env.estado}.lock`), false);

    // C7: forma de presupuestoGemini y orden del resto del resultado
    assert.deepEqual(Object.keys(r.resultado), [
      'bloque',
      'estado',
      'codigo',
      'motivo',
      'correcciones',
      'criterios',
      'detalles',
      'hallazgosPendientes',
      'resumenVerificador',
      'archivosImplementador',
      'archivosVerificador',
      'pruebaFinal',
      'conversaciones',
      'duracionSegundos',
      'horaInicio',
      'consumo',
      'cuotaGemini',
      'modelos',
      'parUsado',
      'presupuestoGemini',
      'permisosAgy',
      'accesosFuera',
      'accesosTemporal',
      'accesosNegados',
      'accesosVariable',
      'turnosSinAuditar',
      'procesosCerrados',
      'cupoNan',
      'salidasMovidas',
      'senalesDebilitamiento',
    ]);
    assert.deepEqual(Object.keys(r.resultado.presupuestoGemini), [
      'presupuestoDia',
      'gastadoHoy',
      'reservado',
      'costoEstimado',
      'disponible',
      'motivo',
    ]);
  });

  test('sin archivo de estado: crea el del dia con la reserva y al final queda sin reservas', (t) => {
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO } });
    const r = correr(env, { espia: true });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(snapshots(env)[0].reservas.length, 1);
    assert.deepEqual(leerEstado(env.estado), estadoDe());
  });

  test('con respaldo no reserva y no reescribe el estado', (t) => {
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO } });
    const ajena = { bloque: '/otro', pid: process.pid, inicioMs: AHORA, fraccion: 0.08 };
    const texto = sembrar(env.estado, estadoDe({ reservas: [ajena] }));
    const r = correr(env, { espia: true });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.parUsado, 'respaldo');
    assert.equal(r.resultado.presupuestoGemini.reservado, 0.08);
    assert.equal(fs.readFileSync(env.estado, 'utf8'), texto);
  });

  for (const basura of ['basura', { a: 1 }, 7, [null, {}, { bloque: 'x', pid: -1, inicioMs: AHORA, fraccion: 0.5 }, 'y']]) {
    test(`reservas mal formadas ${JSON.stringify(basura)} se ignoran sin fallar`, (t) => {
      const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO } });
      sembrar(env.estado, estadoDe({ reservas: basura }));
      const r = correr(env);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.resultado.parUsado, 'principal');
      assert.equal(r.resultado.presupuestoGemini.reservado, 0);
      assert.deepEqual(leerEstado(env.estado), estadoDe());
    });
  }

  test('24 h exactas se conserva; 24 h + 1 ms y proceso muerto se descartan', (t) => {
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO } });
    const exacta = { bloque: '/x/exacta', pid: process.pid, inicioMs: AHORA - DIA, fraccion: 0.03 };
    const vieja = { bloque: '/x/vieja', pid: process.pid, inicioMs: AHORA - DIA - 1, fraccion: 0.05 };
    const muerta = { bloque: '/x/muerta', pid: pidMuerto(), inicioMs: AHORA, fraccion: 0.05 };
    sembrar(env.estado, estadoDe({ reservas: [vieja, exacta, muerta] }));
    const r = correr(env, { espia: true });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.parUsado, 'principal');
    assert.equal(r.resultado.presupuestoGemini.reservado, 0.03);
    assert.equal(
      r.resultado.presupuestoGemini.motivo,
      'presupuesto diario de Gemini: gastado hoy 0 %, reservado 3 % y este bloque 2 % de 10 %',
    );
    assert.deepEqual(snapshots(env)[0].reservas.map((x) => x.bloque), ['/x/exacta', env.bloque]);
    assert.deepEqual(leerEstado(env.estado), estadoDe({ reservas: [exacta] }));
  });
});

// ---------------------------------------------------------------------------
describe('V-C4 candado', () => {
  test('candado abandonado (> 10 s) se borra y se evalua con reservas', (t) => {
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO } });
    const ajena = { bloque: '/otro', pid: process.pid, inicioMs: AHORA, fraccion: 0.03 };
    sembrar(env.estado, estadoDe({ reservas: [ajena] }));
    fs.writeFileSync(`${env.estado}.lock`, 'viejo');
    const hace = new Date(Date.now() - 11000);
    fs.utimesSync(`${env.estado}.lock`, hace, hace);
    const r = correr(env);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.presupuestoGemini.reservado, 0.03);
    assert.equal(r.stderr.includes(AVISO_CANDADO), false);
    assert.equal(fs.existsSync(`${env.estado}.lock`), false);
    assert.deepEqual(leerEstado(env.estado), estadoDe({ reservas: [ajena] }));
  });

  test('candado ocupado: log exacto, evalua sin reservas, no toca el estado ni el candado ajeno', (t) => {
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO } });
    const ajena = { bloque: '/otro', pid: process.pid, inicioMs: AHORA, fraccion: 0.09 };
    const texto = sembrar(env.estado, estadoDe({ reservas: [ajena] }));
    fs.writeFileSync(`${env.estado}.lock`, 'ocupado');
    const r = correr(env, { extraEnv: { CICLO_CANDADO_ESPERA_MS: '300' } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.parUsado, 'principal');
    assert.equal(r.resultado.presupuestoGemini.reservado, 0);
    assert.match(r.stderr, /\] presupuesto de Gemini: no se pudo tomar el candado del estado; evaluo sin reservas\n/);
    assert.equal(fs.readFileSync(env.estado, 'utf8'), texto);
    assert.equal(fs.readFileSync(`${env.estado}.lock`, 'utf8'), 'ocupado');
  });

  test('candado de 9 s no se considera abandonado', async (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-lock-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const est = path.join(tmp, 'e.json');
    fs.writeFileSync(`${est}.lock`, 'x');
    const hace = new Date(Date.now() - 9000);
    fs.utimesSync(`${est}.lock`, hace, hace);
    const r = await conCandadoEstado(est, () => 'no', { esperaMaxMs: 300 });
    assert.deepEqual(r, { tomado: false, valor: undefined });
    assert.equal(fs.readFileSync(`${est}.lock`, 'utf8'), 'x');
  });

  test('espera por defecto: 30 s con un candado que se mantiene fresco', async (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-lock-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const est = path.join(tmp, 'e.json');
    fs.writeFileSync(`${est}.lock`, 'vivo');
    const tic = setInterval(() => {
      const ahora = new Date();
      fs.utimesSync(`${est}.lock`, ahora, ahora);
    }, 1000);
    const inicio = Date.now();
    let r;
    try {
      r = await conCandadoEstado(est, () => 'no');
    } finally {
      clearInterval(tic);
    }
    const ms = Date.now() - inicio;
    assert.deepEqual(r, { tomado: false, valor: undefined });
    assert.ok(ms >= 29900 && ms < 33000, `espero ${ms} ms`);
  });

  test('exclusion mutua y suelta en finally con rechazo asincrono', async (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-lock-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const est = path.join(tmp, 'sub', 'e.json');
    const eventos = [];
    const trabajo = (id) => async () => {
      eventos.push(`in-${id}`);
      await new Promise((r) => setTimeout(r, 150));
      eventos.push(`out-${id}`);
      return id;
    };
    const res = await Promise.all([conCandadoEstado(est, trabajo('a')), conCandadoEstado(est, trabajo('b'))]);
    assert.deepEqual(res.map((x) => x.tomado), [true, true]);
    for (let i = 0; i < eventos.length; i += 2) {
      assert.equal(eventos[i].slice(3), eventos[i + 1].slice(4));
    }
    await assert.rejects(
      conCandadoEstado(est, async () => {
        await new Promise((r) => setTimeout(r, 10));
        throw new Error('boom-async');
      }),
      { message: 'boom-async' },
    );
    assert.equal(fs.existsSync(`${est}.lock`), false);
  });
});

// ---------------------------------------------------------------------------
describe('V-C5 quitar la reserva al cerrar', () => {
  test('APROBADO quita solo la suya (mismo bloque y pid); conserva la de mismo bloque con otro pid', (t) => {
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO } });
    const mismoBloque = { bloque: env.bloque, pid: process.pid, inicioMs: AHORA, fraccion: 0.01 };
    const otro = { bloque: '/otro', pid: process.pid, inicioMs: AHORA, fraccion: 0.01 };
    sembrar(env.estado, estadoDe({ reservas: [mismoBloque, otro] }));
    const r = correr(env, { espia: true });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.presupuestoGemini.reservado, 0.02);
    assert.equal(snapshots(env)[0].reservas.length, 3);
    assert.deepEqual(leerEstado(env.estado), estadoDe({ reservas: [mismoBloque, otro] }));
  });

  const escalados = [
    {
      nombre: 'FUERA_DE_PERMITIDOS',
      pasos: [{ escribir: { 'otro/x.js': '1' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } }],
      ciclo: {},
    },
    {
      nombre: 'NO_CONVERGE',
      pasos: [
        { escribir: { 'src/a.js': '1' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
        { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: veredicto('CAMBIOS') } },
      ],
      ciclo: { maxCorrecciones: 0 },
    },
    {
      nombre: 'agy con error',
      pasos: [{ salida: { conversation_id: 'ci', status: 'ERROR' }, codigoSalida: 1 }],
      ciclo: {},
    },
    {
      nombre: 'ERROR_INTERNO',
      pasos: [{ escribir: { 'src/a.js': '1' }, borrarRecursivo: ['.git'], salida: { conversation_id: 'ci', status: 'SUCCESS' } }],
      ciclo: {},
    },
  ];
  for (const caso of escalados) {
    test(`ESCALADO ${caso.nombre} quita la reserva`, (t) => {
      const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO, ...caso.ciclo }, pasos: caso.pasos });
      sembrar(env.estado, estadoDe());
      const r = correr(env, { espia: true });
      assert.equal(r.status, 1, r.stderr);
      assert.equal(r.resultado.estado, 'ESCALADO');
      if (caso.nombre !== 'agy con error') assert.equal(r.resultado.codigo, caso.nombre);
      assert.equal(snapshots(env)[0].reservas.length, 1);
      assert.deepEqual(leerEstado(env.estado), estadoDe());
    });
  }

  test('si no puede quitarla lo anota y el resultado no cambia', (t) => {
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO } });
    sembrar(env.estado, estadoDe());
    fs.writeFileSync(
      env.escenario,
      JSON.stringify([
        { escribir: { 'src/a.js': '1', [`${env.estado}.lock`]: 'trabado' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
        { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: veredicto() } },
      ]),
    );
    const r = correr(env, { extraEnv: { CICLO_CANDADO_ESPERA_MS: '200' } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.codigo, 'OK');
    assert.match(r.stderr, /no se pudo quitar la reserva/);
    assert.equal(leerEstado(env.estado).reservas.length, 1);
  });

  test('proceso que muere sin quitarla: el siguiente bloque la descarta', async (t) => {
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO } });
    sembrar(env.estado, estadoDe());
    const { child, fin } = correrAsync(env, { espia: true, extraEnv: { AGY_FALSO_RETRASO_MS: '20000' } });
    const vista = await esperarCondicion(() => snapshots(env).length >= 1, 15000);
    assert.equal(vista, true);
    const conReserva = leerEstado(env.estado);
    assert.equal(conReserva.reservas.length, 1);
    assert.equal(conReserva.reservas[0].pid, child.pid);
    spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true });
    await fin;
    assert.equal(leerEstado(env.estado).reservas[0].pid, child.pid);

    const env2 = crearEntorno(t, { ciclo: { respaldo: RESPALDO, costoEstimadoBloque: 0.09 }, estado: env.estado });
    const r2 = correr(env2);
    assert.equal(r2.status, 0, r2.stderr);
    assert.equal(r2.resultado.parUsado, 'principal');
    assert.equal(r2.resultado.presupuestoGemini.reservado, 0);
    assert.deepEqual(leerEstado(env.estado), estadoDe());
  });
});

// ---------------------------------------------------------------------------
describe('V-C6 concurrencia', () => {
  const lanzarVarios = async (t, n, costo) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-conc-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const estado = path.join(raiz, 'cuota.json');
    const envs = Array.from({ length: n }, (_, i) =>
      crearEntorno(t, { nombre: `b-${i}`, estado, ciclo: { respaldo: RESPALDO, costoEstimadoBloque: costo } }),
    );
    const res = await Promise.all(
      envs.map(
        (e) =>
          correrAsync(e, { usos: [usage({ semanal: 0.45, reset: RESET6 })], extraEnv: { AGY_FALSO_RETRASO_MS: '1500' } })
            .fin,
      ),
    );
    for (const r of res) assert.equal(r.status, 0, r.stderr);
    const final = leerEstado(estado);
    assert.equal(final.reservas, undefined);
    assert.equal(final.inicioDia, 0.45);
    assert.equal(fs.existsSync(`${estado}.lock`), false);
    return res.map((r) => r.resultado);
  };

  for (let i = 1; i <= 3; i += 1) {
    test(`dos a la vez, presupuesto para uno (repeticion ${i})`, async (t) => {
      const rs = await lanzarVarios(t, 2, 0.03);
      const pr = rs.filter((r) => r.parUsado === 'principal');
      const re = rs.filter((r) => r.parUsado === 'respaldo');
      assert.equal(pr.length, 1);
      assert.equal(re.length, 1);
      assert.equal(pr[0].presupuestoGemini.reservado, 0);
      assert.equal(re[0].presupuestoGemini.reservado, 0.03);
      assert.equal(re[0].presupuestoGemini.motivo, 'presupuesto diario de Gemini agotado: gastado hoy 0 %, reservado 3 % y este bloque 3 % de 5 %');
    });
  }

  test('tres a la vez, presupuesto para uno: 1 principal y 2 respaldo', async (t) => {
    const rs = await lanzarVarios(t, 3, 0.03);
    assert.equal(rs.filter((r) => r.parUsado === 'principal').length, 1);
    assert.equal(rs.filter((r) => r.parUsado === 'respaldo').length, 2);
  });

  test('tres a la vez, presupuesto para dos: 2 principal y 1 respaldo con reservado 4 %', async (t) => {
    const rs = await lanzarVarios(t, 3, 0.02);
    const re = rs.filter((r) => r.parUsado === 'respaldo');
    assert.equal(rs.filter((r) => r.parUsado === 'principal').length, 2);
    assert.equal(re.length, 1);
    assert.equal(re[0].presupuestoGemini.reservado, 0.04);
  });

  test('tres en serie: reservado 0 cada uno y sin reservas al final', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-serie-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const estado = path.join(raiz, 'cuota.json');
    for (let i = 0; i < 3; i += 1) {
      const e = crearEntorno(t, { nombre: `s-${i}`, estado, ciclo: { respaldo: RESPALDO, costoEstimadoBloque: 0.03 } });
      const r = correr(e, { usos: [usage({ semanal: 0.45, reset: RESET6 })] });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.resultado.parUsado, 'principal');
      assert.equal(r.resultado.presupuestoGemini.reservado, 0);
      assert.equal(leerEstado(estado).reservas, undefined);
    }
  });
});

// ---------------------------------------------------------------------------
describe('V-C8 --presupuesto', () => {
  const preparar = (t, usos = [usage()]) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-pres-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const usagePath = path.join(raiz, 'usage.json');
    fs.writeFileSync(usagePath, JSON.stringify(usos));
    const estado = path.join(raiz, 'est', 'cuota.json');
    const escenario = path.join(raiz, 'escenario.json');
    const correrP = (args) => {
      const base = { ...process.env };
      for (const k of Object.keys(base)) if (k.startsWith('CICLO_') || k.startsWith('AGY_FALSO')) delete base[k];
      const r = spawnSync(process.execPath, [RUTA_CICLO, '--presupuesto', ...args], {
        cwd: raiz,
        encoding: 'utf8',
        windowsHide: true,
        env: {
          ...base,
          CICLO_AGY: RUTA_AGY_FALSO,
          AGY_FALSO_ESCENARIO: escenario,
          AGY_FALSO_USAGE: usagePath,
          CICLO_ESTADO_CUOTA: estado,
          CICLO_CUPO_NAN: path.join(raiz, 'sin-cupo-nan.json'),
          CICLO_AHORA_MS: String(AHORA),
        },
      });
      return { status: r.status, salida: JSON.parse(r.stdout), stderr: r.stderr };
    };
    return { raiz, estado, escenario, correrP };
  };

  test('por defecto: claves en orden, costo 0.02 y no reescribe el estado sin nada que limpiar', (t) => {
    const p = preparar(t);
    const ajena = { bloque: '/otro', pid: process.pid, inicioMs: AHORA, fraccion: 0.03 };
    const texto = sembrar(p.estado, estadoDe({ reservas: [ajena] }));
    const antes = fs.statSync(p.estado).mtimeMs;
    const r = p.correrP([]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(Object.keys(r.salida), [
      'semanal',
      'cincoHoras',
      'reset',
      'reserva',
      'costoEstimado',
      'presupuestoDia',
      'gastadoHoy',
      'reservado',
      'bloquesEnCurso',
      'disponible',
      'usarRespaldo',
      'motivo',
      'cupoNan',
    ]);
    assert.equal(r.salida.costoEstimado, 0.02);
    assert.equal(r.salida.reserva, 0.15);
    assert.equal(r.salida.reservado, 0.03);
    assert.equal(r.salida.bloquesEnCurso, 1);
    assert.equal(r.salida.usarRespaldo, false);
    assert.equal(r.salida.motivo, 'presupuesto diario de Gemini: gastado hoy 0 %, reservado 3 % y este bloque 2 % de 10 %');
    assert.equal(fs.readFileSync(p.estado, 'utf8'), texto);
    assert.equal(fs.statSync(p.estado).mtimeMs, antes);
    assert.equal(fs.existsSync(`${p.estado}.lock`), false);
  });

  test('descarta vencidas y muertas, conserva vivas (segunda y ultima) y no agrega ninguna', (t) => {
    const p = preparar(t);
    const v1 = { bloque: '/v1', pid: process.pid, inicioMs: AHORA, fraccion: 0.01 };
    const v2 = { bloque: '/v2', pid: process.pid, inicioMs: AHORA - DIA, fraccion: 0.02 };
    sembrar(p.estado, estadoDe({
      reservas: [
        { bloque: '/m', pid: pidMuerto(), inicioMs: AHORA, fraccion: 0.04 },
        v1,
        { bloque: '/viejo', pid: process.pid, inicioMs: AHORA - DIA - 1, fraccion: 0.04 },
        v2,
      ],
    }));
    const r = p.correrP(['--costo', '0.07']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.salida.bloquesEnCurso, 2);
    assert.equal(r.salida.costoEstimado, 0.07);
    assert.equal(r.salida.usarRespaldo, true);
    assert.equal(r.salida.motivo, 'presupuesto diario de Gemini agotado: gastado hoy 0 %, reservado 3 % y este bloque 7 % de 10 %');
    assert.deepEqual(leerEstado(p.estado), estadoDe({ reservas: [v1, v2] }));
    const debajo = p.correrP(['--costo', '0.069']);
    assert.equal(debajo.salida.usarRespaldo, false);
    assert.deepEqual(leerEstado(p.estado), estadoDe({ reservas: [v1, v2] }));
  });

  test('--costo y --reserva en cualquier orden', (t) => {
    const p = preparar(t);
    const r = p.correrP(['--costo', '0.03', '--reserva', '0.2']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.salida.reserva, 0.2);
    assert.equal(r.salida.costoEstimado, 0.03);
  });

  for (const args of [['--costo', '0'], ['--costo', '1'], ['--costo', '-0.1'], ['--costo', 'abc'], ['--costo', ''], ['--costo'], ['--costo', 'NaN'], ['--costo', 'Infinity'], ['--costo', '1e-400'], ['--reserva', '0.2', '--costo', '2']]) {
    test(`--costo invalido ${JSON.stringify(args)} sale con 2 sin llamar a agy`, (t) => {
      const p = preparar(t);
      const r = p.correrP(args);
      assert.equal(r.status, 2);
      assert.deepEqual(r.salida, { error: MOTIVO_COSTO });
      assert.equal(fs.existsSync(`${p.escenario}.usage.jsonl`), false);
    });
  }

  test('reserva invalida sale con 2 y agy usage que falla sale con 1', (t) => {
    const p = preparar(t, [{ fallar: true }]);
    const inv = p.correrP(['--reserva', '1']);
    assert.equal(inv.status, 2);
    assert.deepEqual(inv.salida, { error: 'configuracion: reservaRevision debe ser un numero > 0 y < 1' });
    const falla = p.correrP([]);
    assert.equal(falla.status, 1);
    assert.equal(typeof falla.salida.error, 'string');
  });
});

// ---------------------------------------------------------------------------
describe('V-C9 aviso sin respaldo', () => {
  test('agy sin respaldo: aviso exacto, sin estado y sigue como hoy', (t) => {
    const env = crearEntorno(t);
    const r = correr(env);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.presupuestoGemini, null);
    assert.match(r.stderr, /\[ciclo 1-bloque\] sin respaldo: este bloque no cuenta en el presupuesto diario de Gemini\n/);
    assert.equal(fs.existsSync(env.estado), false);
  });

  test('con respaldo no aparece el aviso', (t) => {
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO } });
    const r = correr(env);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr.includes(AVISO_SIN_RESPALDO), false);
  });

  test('solo claude no aparece el aviso', (t) => {
    const env = crearEntorno(t, {
      ciclo: {
        implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
        verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      },
    });
    const r = correr(env);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr.includes(AVISO_SIN_RESPALDO), false);
  });
});
