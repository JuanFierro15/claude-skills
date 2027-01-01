import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { evaluarPresupuestoGemini } from '../ciclo.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DIR_SCRIPTS = path.resolve(DIR, '..');
const RAIZ_SKILL = path.resolve(DIR_SCRIPTS, '..');
const RUTA_CICLO = path.join(DIR_SCRIPTS, 'ciclo.mjs');
const RUTA_AGY_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'agy-falso.mjs');
const RUTA_CLAUDE_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'claude-falso.mjs');

const DIA = 86400000;
const AHORA = new Date(2026, 11, 3, 12, 0, 0).getTime();
const RESET = new Date(AHORA + 4 * DIA).toISOString();
const RESPALDO = {
  implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
  verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
};

function lectura({ semanal = 0.55, cinco = 1, reset = RESET } = {}) {
  return {
    ok: true,
    grupo: 'Gemini Models',
    semanal: semanal === null ? null : { fraccion: semanal, reset },
    cincoHoras: cinco === null ? null : { fraccion: cinco, reset: null },
  };
}

function evaluar({ ahoraMs = AHORA, reserva = 0.15, minima = 0.1, estadoDia = null, ...l } = {}) {
  return evaluarPresupuestoGemini({ lectura: lectura(l), ahoraMs, reserva, minima, estadoDia });
}

function gitEn(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, stdio: 'pipe' }).trim();
}

function crearEntorno(t, ciclo = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-presupuesto-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  gitEn(raiz, ['init', '-q', repo]);
  gitEn(repo, ['config', 'user.email', 'v@v']);
  gitEn(repo, ['config', 'user.name', 'v']);
  fs.writeFileSync(path.join(repo, 'src', 'base.js'), 'x\n');
  fs.writeFileSync(path.join(repo, 'verificar.mjs'), 'process.exitCode = 0;\n');
  gitEn(repo, ['add', '-A']);
  gitEn(repo, ['commit', '-qm', 'inicial']);
  const bloque = path.join(raiz, 'bloques', '1-b');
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
  return { raiz, repo, bloque, estado: path.join(raiz, 'est', 'sub', 'cuota.json') };
}

function veredicto(v, ids) {
  return {
    veredicto: v,
    criterios: Object.entries(ids).map(([id, cumple]) => ({ id, cumple, evidencia: 'e' })),
    hallazgos: v === 'APROBADO' ? [] : [{ archivo: 'src/a.js', criterio: 'C2', bloqueante: true, descripcion: 'mal' }],
    resumen: 'r',
  };
}

function salidaClaude(structured, session = 's') {
  return {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    session_id: session,
    total_cost_usd: 0.1,
    usage: { input_tokens: 1, output_tokens: 1 },
    ...(structured ? { structured_output: structured } : {}),
  };
}

function usage({ semanal = 1, cinco = 1, reset = RESET } = {}) {
  return {
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { id: 'w', window: 'weekly', remaining_fraction: semanal, reset_time: reset },
              { id: 'h', window: '5h', remaining_fraction: cinco, reset_time: '2099-01-01T00:00:00Z' },
            ],
          },
        ],
      },
    },
  };
}

function leerJsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs.readFileSync(ruta, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}

function correr(env, { agy = [], claude = [], usos, extraEnv = {} }) {
  const esc = path.join(env.raiz, 'agy.json');
  const escC = path.join(env.raiz, 'claude.json');
  const usoPath = path.join(env.raiz, 'usage.json');
  fs.writeFileSync(esc, JSON.stringify(agy));
  fs.writeFileSync(escC, JSON.stringify(claude));
  if (usos) fs.writeFileSync(usoPath, JSON.stringify(usos));
  const res = spawnSync(process.execPath, [RUTA_CICLO, env.bloque], {
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_AGY: RUTA_AGY_FALSO,
      CICLO_CLAUDE: RUTA_CLAUDE_FALSO,
      AGY_FALSO_ESCENARIO: esc,
      CLAUDE_FALSO_ESCENARIO: escC,
      CICLO_ESTADO_CUOTA: env.estado,
      CICLO_AHORA_MS: String(AHORA),
      CICLO_POLL_CUOTA_MS: '50',
      CICLO_PROCESOS_CMD: 'ninguno',
      ...(usos ? { AGY_FALSO_USAGE: usoPath } : {}),
      ...extraEnv,
    },
  });
  const rutaRes = path.join(env.bloque, 'resultado.json');
  return {
    status: res.status,
    stderr: res.stderr,
    resultado: fs.existsSync(rutaRes) ? JSON.parse(fs.readFileSync(rutaRes, 'utf8')) : null,
    agy: leerJsonl(`${esc}.llamadas.jsonl`),
    claude: leerJsonl(`${escC}.llamadas.jsonl`),
    usos: leerJsonl(`${esc}.usage.jsonl`),
  };
}

describe('V-C3 evaluarPresupuestoGemini limites', () => {
  test('reset a 24 h exactas da 1 dia y a 24 h + 1 ms da 2', () => {
    assert.equal(evaluar({ reset: new Date(AHORA + DIA).toISOString() }).estadoDia.diasRestantes, 1);
    assert.equal(evaluar({ reset: new Date(AHORA + DIA + 1).toISOString() }).estadoDia.diasRestantes, 2);
    assert.equal(evaluar({ reset: new Date(AHORA + 2 * DIA).toISOString() }).estadoDia.diasRestantes, 2);
  });

  test('gastado igual al presupuesto: respaldo; una milesima menos: principal', () => {
    // inicio 0.75, reserva 0.15, 3 dias => presupuesto 0.2
    const estadoDia = { fecha: '2026-12-03', reset: RESET, inicioDia: 0.75, diasRestantes: 3 };
    const igual = evaluar({ estadoDia, semanal: 0.55 });
    assert.equal(igual.estadoDia, estadoDia);
    assert.equal(igual.usarRespaldo, true);
    assert.equal(igual.motivo, 'presupuesto diario de Gemini agotado: gastado hoy 20 %, reservado 0 % y este bloque 0 % de 20 %');
    const menos = evaluar({ estadoDia, semanal: 0.551 });
    assert.equal(menos.usarRespaldo, false);
    assert.equal(menos.motivo, 'presupuesto diario de Gemini: gastado hoy 19.9 %, reservado 0 % y este bloque 0 % de 20 %');
  });

  test('disponible exactamente 0 con otra reserva usa respaldo', () => {
    const r = evaluar({ semanal: 0.25, reserva: 0.25 });
    assert.equal(r.disponible, 0);
    assert.equal(r.usarRespaldo, true);
    assert.equal(r.motivo, 'cuota semanal de Gemini en 25 %, dentro de la reserva de 25 % para revisar PR');
  });

  test('cincoHoras igual a minima no usa respaldo por esa regla; una milesima menos si', () => {
    assert.equal(evaluar({ cinco: 0.2, minima: 0.2 }).usarRespaldo, false);
    const r = evaluar({ cinco: 0.199, minima: 0.2 });
    assert.equal(r.usarRespaldo, true);
    assert.equal(r.motivo, 'cuota de 5 h de Gemini en 19.9 % (minimo 20 %)');
  });

  test('cambio de reset con la misma fecha crea estado nuevo; mismo dia y reset conserva inicioDia', () => {
    const previo = { fecha: '2026-12-03', reset: RESET, inicioDia: 0.9, diasRestantes: 4 };
    const mismo = evaluar({ estadoDia: previo, semanal: 0.8, ahoraMs: AHORA + 3600000 });
    assert.equal(mismo.estadoDia, previo);
    assert.equal(mismo.estadoDia.inicioDia, 0.9);
    const otroReset = new Date(AHORA + 2 * DIA).toISOString();
    const nuevo = evaluar({ estadoDia: previo, semanal: 0.8, reset: otroReset });
    assert.deepEqual(nuevo.estadoDia, { fecha: '2026-12-03', reset: otroReset, inicioDia: 0.8, diasRestantes: 2 });
    // ayer -> estado nuevo
    const ayer = { ...previo, fecha: '2026-12-02' };
    assert.equal(evaluar({ estadoDia: ayer, semanal: 0.8 }).estadoDia.inicioDia, 0.8);
  });

  test('no muta el estado recibido y no escribe nada en CICLO_ESTADO_CUOTA', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pura-'));
    const ruta = path.join(tmp, 'x.json');
    const prev = process.env.CICLO_ESTADO_CUOTA;
    process.env.CICLO_ESTADO_CUOTA = ruta;
    try {
      const previo = Object.freeze({ fecha: '2026-12-02', reset: RESET, inicioDia: 0.9, diasRestantes: 5 });
      const r = evaluar({ estadoDia: previo });
      assert.notEqual(r.estadoDia, previo);
      assert.equal(fs.existsSync(ruta), false);
      assert.deepEqual(Object.keys(r).sort(), [
        'costoEstimado',
        'disponible',
        'estadoDia',
        'gastadoHoy',
        'motivo',
        'presupuestoDia',
        'reservado',
        'usarRespaldo',
      ]);
    } finally {
      if (prev === undefined) delete process.env.CICLO_ESTADO_CUOTA;
      else process.env.CICLO_ESTADO_CUOTA = prev;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('V-C1/C2 configuracion', () => {
  const casos = [
    [{ respaldo: 5 }, 'configuracion: respaldo debe ser un objeto con implementador y verificador'],
    [{ respaldo: {} }, 'configuracion: falta el campo respaldo.implementador'],
    [{ respaldo: { implementador: RESPALDO.implementador } }, 'configuracion: falta el campo respaldo.verificador'],
    [
      { respaldo: { implementador: RESPALDO.implementador, verificador: 'sonnet' } },
      'configuracion: respaldo.verificador debe usar motor claude',
    ],
    [
      { respaldo: { implementador: { modelo: 'opus' }, verificador: RESPALDO.verificador } },
      'configuracion: respaldo.implementador debe usar motor claude',
    ],
    [
      { respaldo: { implementador: RESPALDO.implementador, verificador: { motor: 'claude', modelo: 'sonnet', effort: 'turbo' } } },
      'configuracion: effort de respaldo.verificador debe ser uno de low, medium, high, xhigh, max',
    ],
    [
      { respaldo: { implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' }, verificador: { motor: 'claude', modelo: 'OPUS', effort: 'medium' } } },
      'configuracion: el verificador de respaldo no puede ser el mismo modelo que el implementador de respaldo',
    ],
    [{ reservaRevision: 0 }, 'configuracion: reservaRevision debe ser un numero > 0 y < 1'],
    [{ reservaRevision: 1 }, 'configuracion: reservaRevision debe ser un numero > 0 y < 1'],
    [{ reservaRevision: true }, 'configuracion: reservaRevision debe ser un numero > 0 y < 1'],
  ];
  for (const [ciclo, motivo] of casos) {
    test(`motivo exacto: ${motivo}`, (t) => {
      const env = crearEntorno(t, ciclo);
      const r = correr(env, { usos: [usage()] });
      assert.equal(r.status, 2);
      assert.equal(r.resultado.codigo, 'CONFIGURACION');
      assert.equal(r.resultado.motivo, motivo);
      assert.equal(r.resultado.parUsado, null);
      assert.equal(r.agy.length + r.claude.length + r.usos.length, 0);
    });
  }

  test('reservaRevision 0.999 y 0.001 son validas', (t) => {
    for (const reservaRevision of [0.001, 0.999]) {
      const env = crearEntorno(t, { reservaRevision });
      const r = correr(env, {
        agy: [
          { escribir: { 'src/a.js': '1' }, salida: { conversation_id: 'c', status: 'SUCCESS' } },
          { salida: { conversation_id: 'v', status: 'SUCCESS', structured_output: veredicto('APROBADO', { C1: true, C2: true }) } },
        ],
      });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.resultado.parUsado, 'principal');
      assert.equal(r.resultado.presupuestoGemini, null);
    }
  });
});

describe('V-C5/C7 flujo con respaldo', () => {
  test('respaldo en r0, r1 y r2 (ultima correccion) sin turnos de agy aunque la cuota se recupere', (t) => {
    const env = crearEntorno(t, { respaldo: RESPALDO });
    const r = correr(env, {
      claude: [
        { escribir: { 'src/a.js': '0' }, salida: salidaClaude(null, 'si') },
        { salida: salidaClaude(veredicto('CAMBIOS', { C1: true, C2: false }), 'sv') },
        { escribir: { 'src/a.js': '1' }, salida: salidaClaude(null, 'si') },
        { salida: salidaClaude(veredicto('CAMBIOS', { C2: false })) },
        { escribir: { 'src/a.js': '2' }, salida: salidaClaude(null, 'si') },
        { salida: salidaClaude(veredicto('APROBADO', { C2: true })) },
      ],
      usos: [usage({ semanal: 0.1 }), usage({ semanal: 1 })],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.agy.length, 0);
    assert.equal(r.claude.length, 6);
    assert.deepEqual(
      r.claude.map((l) => l.argv[l.argv.indexOf('--model') + 1]),
      ['opus', 'sonnet', 'opus', 'sonnet', 'opus', 'sonnet'],
    );
    assert.equal(r.resultado.correcciones, 2);
    assert.equal(r.resultado.parUsado, 'respaldo');
    assert.deepEqual(r.resultado.modelos, { implementador: 'claude:opus@medium', verificador: 'claude:sonnet@medium' });
    assert.ok(r.stderr.includes('uso el par de respaldo: cuota semanal de Gemini en 10 %, dentro de la reserva de 15 % para revisar PR'));
    const claves = Object.keys(r.resultado);
    assert.deepEqual(claves.slice(-10), [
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
    assert.equal(r.resultado.presupuestoGemini.disponible < 0, true);
    // estado guardado en carpeta anidada creada por el script
    assert.ok(fs.existsSync(env.estado));
  });

  test('principal mixto (claude + agy) tambien evalua y pasa a respaldo', (t) => {
    const env = crearEntorno(t, {
      implementador: { motor: 'claude', modelo: 'haiku' },
      verificador: 'gemini-4-argon-high',
      respaldo: RESPALDO,
    });
    const r = correr(env, {
      claude: [
        { escribir: { 'src/a.js': '0' }, salida: salidaClaude(null, 'si') },
        { salida: salidaClaude(veredicto('APROBADO', { C1: true, C2: true })) },
      ],
      usos: [usage({ cinco: 0.05 })],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.agy.length, 0);
    assert.equal(r.resultado.parUsado, 'respaldo');
    assert.equal(r.stderr.includes('espero hasta'), false);
  });

  test('estado del dia ya existente con presupuesto agotado: respaldo y archivo intacto (mtime)', (t) => {
    const env = crearEntorno(t, { respaldo: RESPALDO });
    fs.mkdirSync(path.dirname(env.estado), { recursive: true });
    const texto = JSON.stringify({ fecha: '2026-12-03', reset: RESET, inicioDia: 0.95, diasRestantes: 4 });
    fs.writeFileSync(env.estado, texto);
    const antes = fs.statSync(env.estado).mtimeMs;
    const r = correr(env, {
      claude: [
        { escribir: { 'src/a.js': '0' }, salida: salidaClaude(null, 'si') },
        { salida: salidaClaude(veredicto('APROBADO', { C1: true, C2: true })) },
      ],
      usos: [usage({ semanal: 0.75 })],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.parUsado, 'respaldo');
    assert.equal(
      r.resultado.presupuestoGemini.motivo,
      'presupuesto diario de Gemini agotado: gastado hoy 20 %, reservado 0 % y este bloque 2 % de 20 %',
    );
    assert.equal(fs.readFileSync(env.estado, 'utf8'), texto);
    assert.equal(fs.statSync(env.estado).mtimeMs, antes);
  });

  test('CICLO_AHORA_MS invalido no rompe: usa la hora real', (t) => {
    const env = crearEntorno(t, { respaldo: RESPALDO });
    const r = correr(env, {
      agy: [
        { escribir: { 'src/a.js': '1' }, salida: { conversation_id: 'c', status: 'SUCCESS' } },
        { salida: { conversation_id: 'v', status: 'SUCCESS', structured_output: veredicto('APROBADO', { C1: true, C2: true }) } },
      ],
      usos: [usage({ semanal: 1, reset: new Date(Date.now() + 4 * DIA).toISOString() })],
      extraEnv: { CICLO_AHORA_MS: 'abc' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.parUsado, 'principal');
    const estado = JSON.parse(fs.readFileSync(env.estado, 'utf8'));
    const hoy = new Date();
    const f = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
    assert.equal(estado.fecha, f);
  });
});

describe('V-C4/C8 modo --presupuesto', () => {
  test('sin CICLO_ESTADO_CUOTA usa <raiz de la skill>/estado/cuota-gemini.json (en una copia)', (t) => {
    const copia = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-copia-'));
    t.after(() => fs.rmSync(copia, { recursive: true, force: true }));
    fs.mkdirSync(path.join(copia, 'scripts'));
    fs.copyFileSync(RUTA_CICLO, path.join(copia, 'scripts', 'ciclo.mjs'));
    fs.cpSync(path.join(DIR_SCRIPTS, 'lib'), path.join(copia, 'scripts', 'lib'), { recursive: true });
    fs.cpSync(path.join(RAIZ_SKILL, 'esquemas'), path.join(copia, 'esquemas'), { recursive: true });
    fs.cpSync(path.join(RAIZ_SKILL, 'plantillas'), path.join(copia, 'plantillas'), { recursive: true });
    const usoPath = path.join(copia, 'usage.json');
    fs.writeFileSync(usoPath, JSON.stringify([usage({ semanal: 0.55 })]));
    const envProc = { ...process.env, CICLO_AGY: RUTA_AGY_FALSO, AGY_FALSO_USAGE: usoPath, CICLO_AHORA_MS: String(AHORA), CICLO_CUPO_NAN: path.join(copia, 'estado', 'cupo-nan.json') };
    delete envProc.CICLO_ESTADO_CUOTA;
    const leerEstadoReal = () => { const r = path.join(RAIZ_SKILL, 'estado', 'cuota-gemini.json'); return fs.existsSync(r) ? fs.readFileSync(r, 'utf8') : null; };
    const estadoRealAntes = leerEstadoReal();
    const res = spawnSync(process.execPath, [path.join(copia, 'scripts', 'ciclo.mjs'), '--presupuesto', '--reserva', '0.35'], {
      encoding: 'utf8',
      windowsHide: true,
      env: envProc,
    });
    assert.equal(res.status, 0, res.stderr);
    const salida = JSON.parse(res.stdout);
    assert.equal(salida.reserva, 0.35);
    assert.equal(salida.usarRespaldo, false);
    // (0.55 - 0.35) / 4 = 0.05
    assert.ok(Math.abs(salida.presupuestoDia - 0.05) < 1e-12);
    assert.ok(Math.abs(salida.disponible - 0.2) < 1e-12);
    assert.equal(salida.gastadoHoy, 0);
    const estado = JSON.parse(fs.readFileSync(path.join(copia, 'estado', 'cuota-gemini.json'), 'utf8'));
    assert.deepEqual(estado, { fecha: '2026-12-03', reset: RESET, inicioDia: 0.55, diasRestantes: 4 });
    assert.equal(leerEstadoReal(), estadoRealAntes);
  });

  test('--presupuesto con JSON invalido en el estado lo reemplaza y sale con 0', (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pres-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const ruta = path.join(tmp, 'e.json');
    fs.writeFileSync(ruta, '\u0000no json');
    const usoPath = path.join(tmp, 'usage.json');
    fs.writeFileSync(usoPath, JSON.stringify([usage({ semanal: 0.55, cinco: 0.5 })]));
    const res = spawnSync(process.execPath, [RUTA_CICLO, '--presupuesto'], {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, CICLO_AGY: RUTA_AGY_FALSO, AGY_FALSO_USAGE: usoPath, CICLO_ESTADO_CUOTA: ruta, CICLO_AHORA_MS: String(AHORA), CICLO_CUPO_NAN: path.join(tmp, 'sin-cupo-nan.json') },
    });
    assert.equal(res.status, 0, res.stderr);
    const salida = JSON.parse(res.stdout);
    assert.deepEqual(Object.keys(salida), [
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
    assert.equal(salida.cincoHoras, 0.5);
    assert.equal(salida.motivo, 'presupuesto diario de Gemini: gastado hoy 0 %, reservado 0 % y este bloque 2 % de 10 %');
    assert.equal(JSON.parse(fs.readFileSync(ruta, 'utf8')).inicioDia, 0.55);
  });

  test('--presupuesto con agy inexistente imprime error y sale con 1', (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pres-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const res = spawnSync(process.execPath, [RUTA_CICLO, '--presupuesto'], {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, CICLO_AGY: path.join(tmp, 'no-existe.mjs'), CICLO_ESTADO_CUOTA: path.join(tmp, 'e.json'), CICLO_CUPO_NAN: path.join(tmp, 'sin-cupo-nan.json') },
    });
    assert.equal(res.status, 1, res.stdout + res.stderr);
    const salida = JSON.parse(res.stdout);
    assert.deepEqual(Object.keys(salida), ['error', 'cupoNan']);
    assert.equal(typeof salida.error, 'string');
    assert.deepEqual(Object.keys(salida.cupoNan), ['error']);
    assert.equal(fs.existsSync(path.join(tmp, 'e.json')), false);
  });
});
