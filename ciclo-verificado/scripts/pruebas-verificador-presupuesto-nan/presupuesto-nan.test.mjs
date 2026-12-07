import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, test } from 'node:test';

import {
  diasQueFaltanNan,
  evaluarCupoNan,
  inicioPeriodoNan,
  leerConfiguracionCupoNan,
} from '../ciclo.mjs';

const DIR_PRUEBA = path.dirname(fileURLToPath(import.meta.url));
const DIR_SCRIPTS = path.join(DIR_PRUEBA, '..');
const RUTA_CICLO = path.join(DIR_SCRIPTS, 'ciclo.mjs');
const DIR_PRUEBAS = path.join(DIR_SCRIPTS, 'pruebas');
const RUTA_AGY_FALSO = path.join(DIR_PRUEBAS, 'agy-falso.mjs');
const RUTA_OPENCODE_FALSO = path.join(DIR_PRUEBAS, 'opencode-falso.mjs');
const RUTA_CLAUDE_FALSO = path.join(DIR_PRUEBAS, 'claude-falso.mjs');

const KEY = 'sk-verificador-presupuesto-NO-DEBE-SALIR-9';
const AHORA = Date.UTC(2026, 11, 7, 12, 0, 0);
const HOY = '2026-12-07';
const PERIODO = '2026-12-06';

const SUJETO = 'deepseek-v4-flash';
// C1: limite 3.000.000, margen 0.05, costoEstimadoBloque 0.008, renovacion 6 (30 dias).
const CUPO_C1 = {
  diaRenovacion: 6,
  margen: 0.05,
  costoEstimadoBloque: 0.008,
  modelos: { [SUJETO]: 3000000, 'glm5.3-flash': 1000000000 },
};
const RESPALDO_CICLO = {
  respaldo: {
    implementador: { motor: 'claude', modelo: 'claude-x' },
    verificador: { motor: 'claude', modelo: 'claude-y' },
  },
};

function conRutaCupo(ruta, fn) {
  const previo = process.env.CICLO_CUPO_NAN;
  process.env.CICLO_CUPO_NAN = ruta;
  try {
    return fn();
  } finally {
    if (previo === undefined) delete process.env.CICLO_CUPO_NAN;
    else process.env.CICLO_CUPO_NAN = previo;
  }
}

function archivoCupoTemporal(t, contenido) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'v-presupuesto-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const ruta = path.join(raiz, 'cupo-nan.json');
  if (contenido !== undefined) fs.writeFileSync(ruta, JSON.stringify(contenido), 'utf8');
  return ruta;
}

function crearServidorCupo(t, responder) {
  const peticiones = [];
  const servidor = http.createServer((req, res) => {
    peticiones.push({ metodo: req.method, url: req.url, authorization: req.headers.authorization });
    responder(req, res);
  });
  return new Promise((resolve, reject) => {
    servidor.once('error', reject);
    servidor.listen(0, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${servidor.address().port}`;
      let cerrado = false;
      const cerrar = () =>
        new Promise((listo) => {
          if (cerrado) {
            listo();
            return;
          }
          cerrado = true;
          servidor.close(() => listo());
          servidor.closeAllConnections?.();
        });
      t.after(cerrar);
      resolve({ url, peticiones, cerrar });
    });
  });
}

function responderJsonNan(res, datos, codigo = 200) {
  res.writeHead(codigo, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(datos));
}

function crearEntorno(t, { ciclo = {} } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'v-presupuesto-ciclo-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['-C', repo, 'init'], { windowsHide: true, stdio: 'ignore' });
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'Test'], { windowsHide: true, stdio: 'ignore' });
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'test@example.com'], { windowsHide: true, stdio: 'ignore' });
  execFileSync('git', ['-C', repo, 'config', 'core.autocrlf', 'false'], { windowsHide: true, stdio: 'ignore' });
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'base.js'), 'export const v = 1;\n', 'utf8');
  fs.writeFileSync(
    path.join(repo, 'verificar.mjs'),
    "import fs from 'node:fs';\nconst ok = fs.existsSync('src/pasa.flag');\nconsole.log(ok ? 'PRUEBA_OK' : 'PRUEBA_FALLO');\nprocess.exitCode = ok ? 0 : 1;\n",
    'utf8',
  );
  fs.writeFileSync(path.join(repo, 'src', 'pasa.flag'), 'ok\n', 'utf8');
  execFileSync('git', ['-C', repo, 'add', '-A'], { windowsHide: true, stdio: 'ignore' });
  execFileSync('git', ['-C', repo, 'commit', '-m', 'inicial'], { windowsHide: true, stdio: 'ignore' });

  const bloque = path.join(raiz, 'bloques', '3-bloque-prueba');
  fs.mkdirSync(bloque, { recursive: true });
  const cicloConfig = {
    repo,
    implementador: { motor: 'opencode', modelo: `nan/${SUJETO}` },
    verificador: { motor: 'opencode', modelo: 'nan/glm5.3-flash' },
    permitidos: ['src/**'],
    pruebasVerificador: 'tests/verif',
    comandoPrueba: 'node verificar.mjs',
    maxCorrecciones: 2,
    timeoutMinutos: 60,
    ...ciclo,
  };
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(cicloConfig, null, 2), 'utf8');
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nImplementa el bloque.\n', 'utf8');
  fs.writeFileSync(
    path.join(bloque, 'criterios.md'),
    '- C1: Crea la funcion principal.\n- C2: Valida entrada vacia.\n- C3: Pasa el comando de prueba.\n',
    'utf8',
  );

  const escenario = path.join(raiz, 'escenario.json');
  fs.writeFileSync(escenario, JSON.stringify([], null, 2), 'utf8');
  return { raiz, bloque, escenario };
}

const EVENTO_PASO = (sessionID) => ({
  type: 'step_finish',
  sessionID,
  part: { tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } } },
});
const VEREDICTO_OK = {
  veredicto: 'APROBADO',
  criterios: [
    { id: 'C1', cumple: true, evidencia: 'ok' },
    { id: 'C2', cumple: true, evidencia: 'ok' },
    { id: 'C3', cumple: true, evidencia: 'ok' },
  ],
  hallazgos: [],
  resumen: 'ok.',
};

const salidaClaude = ({ session = 'sess-v', structured = null } = {}) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  api_error_status: null,
  result: 'ok',
  session_id: session,
  total_cost_usd: 0.2,
  usage: { input_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 },
  ...(structured ? { structured_output: structured } : {}),
});

function correrCiclo(env, { respaldo = false, extraEnv = {} } = {}) {
  const cicloConfigRuta = path.join(env.bloque, 'ciclo.json');
  const cicloConfig = JSON.parse(fs.readFileSync(cicloConfigRuta, 'utf8'));
  fs.writeFileSync(cicloConfigRuta, JSON.stringify({ ...cicloConfig, ...(respaldo ? RESPALDO_CICLO : {}) }, null, 2), 'utf8');

  const escenarioOpencode = path.join(env.raiz, 'opencode.json');
  const pasos = [
    { escribir: { 'src/app.js': 'ok\n' }, salida: [{ type: 'text', sessionID: 's-i', part: { type: 'text', text: 'listo' } }, EVENTO_PASO('s-i')] },
    { salida: [{ type: 'text', sessionID: 's-v', part: { type: 'text', text: JSON.stringify(VEREDICTO_OK) } }, EVENTO_PASO('s-v')] },
  ];
  fs.writeFileSync(escenarioOpencode, JSON.stringify(pasos, null, 2), 'utf8');
  const escenarioClaude = path.join(env.raiz, 'claude-opencode.json');
  const pasosClaude = [
    { escribir: { 'src/app.js': 'ok\n' }, salida: salidaClaude({ session: 'sess-i' }) },
    { salida: salidaClaude({ structured: VEREDICTO_OK }) },
  ];
  fs.writeFileSync(escenarioClaude, JSON.stringify(pasosClaude, null, 2), 'utf8');

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [RUTA_CICLO, env.bloque], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        CICLO_PROCESOS_CMD: 'ninguno',
        CICLO_AGY: RUTA_AGY_FALSO,
        AGY_FALSO_ESCENARIO: env.escenario,
        CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota-gemini.json'),
        CICLO_OPENCODE: RUTA_OPENCODE_FALSO,
        OPENCODE_FALSO_ESCENARIO: escenarioOpencode,
        CICLO_CLAUDE: RUTA_CLAUDE_FALSO,
        CLAUDE_FALSO_ESCENARIO: escenarioClaude,
        CICLO_AHORA_MS: String(AHORA),
        NAN_API_KEY: KEY,
        ...extraEnv,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    child.on('error', reject);
    child.on('close', (status) => {
      const resultadoPath = path.join(env.bloque, 'resultado.json');
      const resultado = fs.existsSync(resultadoPath) ? JSON.parse(fs.readFileSync(resultadoPath, 'utf8')) : null;
      resolve({ status, stdout, stderr, resultado });
    });
  });
}

// ---------------------------------------------------------------------------
// C1: presupuesto diario de NaN, funcion pura
// ---------------------------------------------------------------------------

const CONFIG_C1 = { diaRenovacion: 6, margen: 0.05, modelos: { [SUJETO]: 3000000 } };

describe('presupuesto C1 (pura)', () => {
  test('con 56000 el par sigue y con 56001 el respaldo con el motivo exacto', () => {
    const base = { config: CONFIG_C1, modelos: [SUJETO], ahoraMs: AHORA, costoEstimadoBloque: 0.008 };
    const dentro = evaluarCupoNan({
      ...base,
      respuesta: { totals: { by_model: [{ model: SUJETO, total_tokens: 506000 }] } },
      respuestaHoy: { totals: { by_model: [{ model: SUJETO, total_tokens: 56000 }] } },
    });
    assert.equal(dentro.usarRespaldo, false);
    assert.equal(dentro.motivo, '');
    assert.equal(dentro.modelos[SUJETO].usadosHoy, 56000);
    assert.equal(dentro.modelos[SUJETO].presupuestoDia, 80000);
    assert.equal(dentro.modelos[SUJETO].costoEstimado, 24000);
    assert.equal(dentro.modelos[SUJETO].diasQueFaltan, 30);

    const fuera = evaluarCupoNan({
      ...base,
      respuesta: { totals: { by_model: [{ model: SUJETO, total_tokens: 506001 }] } },
      respuestaHoy: { totals: { by_model: [{ model: SUJETO, total_tokens: 56001 }] } },
    });
    assert.equal(fuera.usarRespaldo, true);
    assert.equal(
      fuera.motivo,
      'presupuesto diario de NaN agotado: deepseek-v4-flash gasto hoy 56001 de 80000 (estimado del bloque 24000)',
    );
  });

  test('el borde del presupuesto es inclusivo: igual no dispara, un marginal si', () => {
    const base = { config: CONFIG_C1, modelos: [SUJETO], ahoraMs: AHORA, costoEstimadoBloque: 0.008 };
    // 450000 antes de hoy, 56000 hoy, costo 24000: 56000+24000 = 80000 = presupuestoDia.
    const justo = evaluarCupoNan({
      ...base,
      respuesta: { totals: { by_model: [{ model: SUJETO, total_tokens: 506000 }] } },
      respuestaHoy: { totals: { by_model: [{ model: SUJETO, total_tokens: 56000 }] } },
    });
    assert.equal(justo.usarRespaldo, false);

    // Un marginal del lado de arriba: 450000.001 antes de hoy deja el presupuesto
    // en 79999.99997, y 56000 + 24000 = 80000 ya lo excede.
    const masMarginal = evaluarCupoNan({
      ...base,
      respuesta: { totals: { by_model: [{ model: SUJETO, total_tokens: 506000.001 }] } },
      respuestaHoy: { totals: { by_model: [{ model: SUJETO, total_tokens: 56000 }] } },
    });
    assert.equal(masMarginal.usarRespaldo, true);
    assert.match(masMarginal.motivo, /gasto hoy 56000 de 80000/);
  });

  test('el gasto de hoy se imprime tal cual y el presupuesto con decimales se redondea en el motivo', () => {
    // Renovacion el dia 14: quedan 7 dias; presupuesto = (2850000-450000)/7 = 342857.1428...
    const r = evaluarCupoNan({
      config: { diaRenovacion: 14, margen: 0.05, modelos: { [SUJETO]: 3000000 } },
      modelos: [SUJETO],
      ahoraMs: AHORA,
      costoEstimadoBloque: 0.008,
      respuesta: { totals: { by_model: [{ model: SUJETO, total_tokens: 768858 }] } },
      respuestaHoy: { totals: { by_model: [{ model: SUJETO, total_tokens: 318858 }] } },
    });
    assert.equal(r.modelos[SUJETO].diasQueFaltan, 7);
    assert.ok(Math.abs(r.modelos[SUJETO].presupuestoDia - 2400000 / 7) < 1e-9);
    assert.equal(r.usarRespaldo, true);
    assert.equal(
      r.motivo,
      'presupuesto diario de NaN agotado: deepseek-v4-flash gasto hoy 318858 de 342857 (estimado del bloque 24000)',
    );
  });

  test('presupuesto agotado (negativo) se recorta a 0; al coexistir con el margen, el motivo es el del margen', () => {
    const r = evaluarCupoNan({
      config: CONFIG_C1,
      modelos: [SUJETO],
      ahoraMs: AHORA,
      costoEstimadoBloque: 0.008,
      respuesta: { totals: { by_model: [{ model: SUJETO, total_tokens: 2850501 }] } },
      respuestaHoy: { totals: { by_model: [{ model: SUJETO, total_tokens: 500 }] } },
    });
    // ya gasto el suelo del margen: el presupuesto del dia queda negativo y se recorta a 0.
    assert.equal(r.modelos[SUJETO].presupuestoDia, 0);
    assert.equal(r.usarRespaldo, true);
    assert.equal(r.motivo, 'cupo NaN: deepseek-v4-flash con 5 % restante (margen 5 %)');
  });
});

// ---------------------------------------------------------------------------
// C2: par de dos modelos de NaN
// ---------------------------------------------------------------------------

describe('presupuesto C2 (pura)', () => {
  const config = { diaRenovacion: 6, margen: 0.05, modelos: { primero: 1000000, segundo: 3000000 } };
  const respuesta = {
    totals: {
      by_model: [
        { model: 'primero', total_tokens: 150000 },
        { model: 'segundo', total_tokens: 506000 },
      ],
    },
  };

  test('solo el segundo modelo pasado dispara el respaldo y el motivo lo nombra', () => {
    const exceso = evaluarCupoNan({
      respuesta,
      respuestaHoy: {
        totals: {
          by_model: [
            { model: 'primero', total_tokens: 10 },
            { model: 'segundo', total_tokens: 56002 },
          ],
        },
      },
      config,
      modelos: ['primero', 'segundo'],
      ahoraMs: AHORA,
      costoEstimadoBloque: 0.008,
    });
    assert.equal(exceso.usarRespaldo, true);
    assert.match(exceso.motivo, /^presupuesto diario de NaN agotado: segundo /);
    assert.equal(exceso.modelos['primero'].usadosHoy, 10);
  });

  test('si ninguno lo pasa el par principal', () => {
    const sinExceso = evaluarCupoNan({
      respuesta,
      respuestaHoy: {
        totals: {
          by_model: [
            { model: 'primero', total_tokens: 10000 },
            { model: 'segundo', total_tokens: 10000 },
          ],
        },
      },
      config,
      modelos: ['primero', 'segundo'],
      ahoraMs: AHORA,
      costoEstimadoBloque: 0.008,
    });
    assert.equal(sinExceso.usarRespaldo, false);
    assert.equal(sinExceso.motivo, '');
  });
});

// ---------------------------------------------------------------------------
// C3: diasQueFaltan
// ---------------------------------------------------------------------------

describe('presupuesto C3 (diasQueFaltan)', () => {
  test('1 el 2027-01-05 y 31 el 2027-01-06 con diaRenovacion 6; el periodo vuelve a empezar', () => {
    assert.equal(diasQueFaltanNan(Date.UTC(2027, 0, 5, 12), 6), 1);
    assert.equal(diasQueFaltanNan(Date.UTC(2027, 0, 6, 12), 6), 31);
    assert.equal(inicioPeriodoNan(Date.UTC(2027, 0, 6, 12), 6), '2027-01-06');
  });

  test('diaRenovacion 31 en un mes de 30 dias se recorta al ultimo dia', () => {
    assert.equal(diasQueFaltanNan(Date.UTC(2026, 3, 29, 12), 31), 1);
    assert.equal(diasQueFaltanNan(Date.UTC(2026, 3, 30, 12), 31), 31);
    assert.equal(inicioPeriodoNan(Date.UTC(2026, 3, 30, 12), 31), '2026-04-30');
  });

  test('bordes del dia: a las 00:00 UTC de la renovacion ya es 31 y un segundo antes de medianoche sigue 1', () => {
    assert.equal(diasQueFaltanNan(Date.UTC(2027, 0, 6, 0, 0, 0), 6), 31);
    assert.equal(diasQueFaltanNan(Date.UTC(2027, 0, 5, 23, 59, 59, 999), 6), 1);
  });

  test('febrero no bisiesto con dia 31: el ultimo dia es el 28 y luego 31 dias a marzo', () => {
    assert.equal(diasQueFaltanNan(Date.UTC(2026, 1, 27, 12), 31), 1);
    assert.equal(diasQueFaltanNan(Date.UTC(2026, 1, 28, 12), 31), 31);
  });

  test('en la vispera el presupuesto del dia es todo lo que queda sobre el margen', () => {
    const r = evaluarCupoNan({
      config: { diaRenovacion: 6, margen: 0.05, modelos: { [SUJETO]: 3000000 } },
      modelos: [SUJETO],
      ahoraMs: Date.UTC(2027, 0, 5, 12),
      costoEstimadoBloque: 0.008,
      respuesta: { totals: { by_model: [{ model: SUJETO, total_tokens: 500000 }] } },
      respuestaHoy: { totals: { by_model: [{ model: SUJETO, total_tokens: 100000 }] } },
    });
    assert.equal(r.modelos[SUJETO].diasQueFaltan, 1);
    assert.equal(r.modelos[SUJETO].presupuestoDia, (3000000 * 0.95 - 400000) / 1);
  });
});

// ---------------------------------------------------------------------------
// C5: costoEstimadoBloque
// ---------------------------------------------------------------------------

describe('presupuesto C5 (configuracion)', () => {
  test('ausente vale 0.008 y los invalidos dan el motivo exacto', (t) => {
    for (const [valor, esperado] of [
      [0, 'cupo NaN: configuracion invalida (costoEstimadoBloque)'],
      [1, 'cupo NaN: configuracion invalida (costoEstimadoBloque)'],
      [-0.1, 'cupo NaN: configuracion invalida (costoEstimadoBloque)'],
      ['0.01', 'cupo NaN: configuracion invalida (costoEstimadoBloque)'],
      [null, 'cupo NaN: configuracion invalida (costoEstimadoBloque)'],
    ]) {
      const ruta = archivoCupoTemporal(t, { diaRenovacion: 6, margen: 0.05, costoEstimadoBloque: valor, modelos: { x: 1000 } });
      assert.deepEqual(conRutaCupo(ruta, () => leerConfiguracionCupoNan()), { ok: false, motivo: esperado }, JSON.stringify(valor));
    }
    const defecto = archivoCupoTemporal(t, { diaRenovacion: 6, margen: 0.05, modelos: { x: 1000 } });
    const r = conRutaCupo(defecto, () => leerConfiguracionCupoNan());
    assert.equal(r.ok, true);
    assert.equal(r.costoEstimadoBloque, 0.008);
    // El borde abierto: 0.0001 y 0.9999 son validos.
    for (const okValor of [0.0001, 0.9999]) {
      const rutaOk = archivoCupoTemporal(t, { diaRenovacion: 6, costoEstimadoBloque: okValor, modelos: { x: 1000 } });
      const rOk = conRutaCupo(rutaOk, () => leerConfiguracionCupoNan());
      assert.equal(rOk.ok, true, String(okValor));
      assert.equal(rOk.costoEstimadoBloque, okValor);
    }
  });
});

// ---------------------------------------------------------------------------
// C6: la regla del margen manda sobre la del presupuesto
// ---------------------------------------------------------------------------

describe('presupuesto C6 (pura)', () => {
  test('con dos reglas cumplidas el motivo es el del margen', () => {
    const r = evaluarCupoNan({
      config: { diaRenovacion: 6, margen: 0.5, modelos: { [SUJETO]: 1000 } },
      modelos: [SUJETO],
      ahoraMs: AHORA,
      costoEstimadoBloque: 0.008,
      respuesta: { totals: { by_model: [{ model: SUJETO, total_tokens: 510 }] } },
      respuestaHoy: { totals: { by_model: [{ model: SUJETO, total_tokens: 500 }] } },
    });
    assert.equal(r.usarRespaldo, true);
    assert.equal(r.motivo, 'cupo NaN: deepseek-v4-flash con 49 % restante (margen 50 %)');
    assert.equal(r.modelos[SUJETO].presupuestoDia, (1000 * 0.5 - 10) / 30);
  });

  test('bajo el margen el respaldo sigue y el motivo es el de hoy, no el del presupuesto', () => {
    // restante 4.9 %: usados 2853000 de 3000000, con 500 de hoy (2852500 antes de hoy).
    // El presupuesto del dia queda (2850000-2852500)/30 < 0, tambien se excede: manda el margen.
    const r = evaluarCupoNan({
      config: CONFIG_C1,
      modelos: [SUJETO],
      ahoraMs: AHORA,
      costoEstimadoBloque: 0.008,
      respuesta: { totals: { by_model: [{ model: SUJETO, total_tokens: 2853000 }] } },
      respuestaHoy: { totals: { by_model: [{ model: SUJETO, total_tokens: 500 }] } },
    });
    assert.equal(r.usarRespaldo, true);
    assert.equal(r.motivo, 'cupo NaN: deepseek-v4-flash con 4.9 % restante (margen 5 %)');
    assert.ok(r.modelos[SUJETO].usadosHoy + r.modelos[SUJETO].costoEstimado > r.modelos[SUJETO].presupuestoDia);
  });
});

// ---------------------------------------------------------------------------
// C4: dos consultas y fallo de la segunda (E2E)
// ---------------------------------------------------------------------------

describe('presupuesto C4 (E2E)', () => {
  function servidorDos(t, { periodoModelo, usadosPeriodo, hoyModelo, usadosHoy, codigoHoy = 200, crudoHoy = false, hoyInvisible = false } = {}) {
    return crearServidorCupo(t, (req, res) => {
      if (!String(req.url).includes(`start_date=${HOY}`)) {
        responderJsonNan(res, { totals: { by_model: [{ model: periodoModelo, total_tokens: usadosPeriodo }] } });
        return;
      }
      if (hoyInvisible) return;
      if (codigoHoy !== 200) {
        res.writeHead(codigoHoy, { 'Content-Type': 'text/plain' });
        res.end('fallo');
        return;
      }
      if (crudoHoy) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(hoyModelo);
        return;
      }
      responderJsonNan(res, { totals: { by_model: [{ model: hoyModelo, total_tokens: usadosHoy }] } });
    });
  }

  async function preparar(t, { respaldo = true } = {}) {
    const env = crearEntorno(t, { ciclo: respaldo ? RESPALDO_CICLO : {} });
    const cupoRuta = path.join(env.raiz, 'cupo-nan.json');
    fs.writeFileSync(cupoRuta, JSON.stringify(CUPO_C1), 'utf8');
    return { env, cupoRuta };
  }

  test('el ciclo consulta el periodo y hoy con la misma key', async (t) => {    const { env, cupoRuta } = await preparar(t);
    const servidor = await servidorDos(t, { periodoModelo: SUJETO, usadosPeriodo: 506000, hoyModelo: SUJETO, usadosHoy: 100 });
    const res = await correrCiclo(env, { respaldo: true, extraEnv: { CICLO_CUPO_NAN: cupoRuta, CICLO_NAN_URL: servidor.url } });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.equal(servidor.peticiones.length, 2, JSON.stringify(servidor.peticiones));
    assert.equal(servidor.peticiones[0].url, `/v1/usage?start_date=${PERIODO}`);
    assert.equal(servidor.peticiones[1].url, `/v1/usage?start_date=${HOY}`);
    assert.equal(servidor.peticiones[0].authorization, `Bearer ${KEY}`);
    assert.equal(servidor.peticiones[1].authorization, `Bearer ${KEY}`);
    assert.equal(res.resultado.cupoNan.modelos[SUJETO].usadosHoy, 100);
  });

  const casosFallo = [
    ['HTTP 500', { codigoHoy: 500 }, 'cupo NaN: la consulta respondio HTTP 500'],
    ['JSON invalido', { crudoHoy: true, hoyModelo: 'no soy json' }, 'cupo NaN: la respuesta no es JSON valido'],
  ];

  for (const [nombre, opciones, motivo] of casosFallo) {
    test(`la segunda consulta con ${nombre} falla con el motivo y elige el par como hoy`, async (t) => {
      for (const respaldo of [true, false]) {
        const { env, cupoRuta } = await preparar(t, { respaldo });
        const servidor = await servidorDos(t, { periodoModelo: SUJETO, usadosPeriodo: 506000, ...opciones });
        const res = await correrCiclo(env, { respaldo, extraEnv: { CICLO_CUPO_NAN: cupoRuta, CICLO_NAN_URL: servidor.url } });
        assert.equal(res.status, 0, res.stderr);
        assert.equal(res.resultado.parUsado, respaldo ? 'respaldo' : 'principal');
        assert.deepEqual(res.resultado.cupoNan, { error: motivo, usarRespaldo: respaldo });
        if (!respaldo) assert.ok(res.stderr.includes('sin respaldo: no se pudo leer el cupo NaN'));
      }
    });
  }

  test('la segunda consulta sin respuesta cae con el timeout CICLO_TIMEOUT_CUPO_NAN_MS', async (t) => {
    const { env, cupoRuta } = await preparar(t);
    const servidor = await servidorDos(t, { periodoModelo: SUJETO, usadosPeriodo: 506000, hoyInvisible: true });
    const res = await correrCiclo(env, {
      respaldo: true,
      extraEnv: { CICLO_CUPO_NAN: cupoRuta, CICLO_NAN_URL: servidor.url, CICLO_TIMEOUT_CUPO_NAN_MS: '50' },
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'respaldo');
    assert.deepEqual(res.resultado.cupoNan, { error: 'cupo NaN: la consulta supero 0.05 s', usarRespaldo: true });
  });
});

// ---------------------------------------------------------------------------
// C1 y C7: resultado del ciclo E2E
// ---------------------------------------------------------------------------

describe('presupuesto C1/C7 (E2E)', () => {
  async function escenarioC1(t, usadosPeriodo, usadosHoy) {
    const env = crearEntorno(t, { ciclo: RESPALDO_CICLO });
    const servidor = await crearServidorCupo(t, (req, res) => {
      const hoy = String(req.url).includes(`start_date=${HOY}`);
      responderJsonNan(res, {
        totals: {
          by_model: [{ model: SUJETO, total_tokens: hoy ? usadosHoy : usadosPeriodo }, { model: 'glm5.3-flash', total_tokens: 0 }],
        },
      });
    });
    const cupoRuta = path.join(env.raiz, 'cupo-nan.json');
    fs.writeFileSync(cupoRuta, JSON.stringify(CUPO_C1), 'utf8');
    const res = await correrCiclo(env, { respaldo: true, extraEnv: { CICLO_CUPO_NAN: cupoRuta, CICLO_NAN_URL: servidor.url } });
    return { res, servidor };
  }

  test('con 56000 usados hoy el resultado trae los valores de C1 y el par principal', async (t) => {
    // usados en el periodo incluye los de hoy: 450000 antes de hoy + 56000 = 506000.
    const { res } = await escenarioC1(t, 506000, 56000);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'principal');
    const modelo = res.resultado.cupoNan.modelos[SUJETO];
    assert.equal(modelo.usadosHoy, 56000);
    assert.equal(modelo.presupuestoDia, 80000);
    assert.equal(modelo.costoEstimado, 24000);
    assert.equal(modelo.diasQueFaltan, 30);
  });

  test('con 56001 usados hoy usa el respaldo con el motivo exacto', async (t) => {
    const { res } = await escenarioC1(t, 506001, 56001);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'respaldo');
    assert.equal(
      res.resultado.cupoNan.motivo,
      'presupuesto diario de NaN agotado: deepseek-v4-flash gasto hoy 56001 de 80000 (estimado del bloque 24000)',
    );
    assert.equal(res.resultado.cupoNan.modelos[SUJETO].presupuestoDia, 80000);
  });
});

// ---------------------------------------------------------------------------
// C7: ciclo.mjs --presupuesto
// ---------------------------------------------------------------------------

describe('presupuesto C7 (--presupuesto)', () => {
  const USAGE_OK = JSON.stringify([
    {
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [
                { id: 'w', window: 'weekly', remaining_fraction: 0.5, reset_time: new Date(Date.UTC(2026, 11, 10)).toISOString() },
                { id: '5h', window: '5h', remaining_fraction: 1 },
              ],
            },
            {
              name: 'Claude and GPT models',
              buckets: [
                { id: 'cw', window: 'weekly', remaining_fraction: 0.01 },
                { id: 'c5', window: '5h', remaining_fraction: 0.01 },
              ],
            },
          ],
        },
      },
    },
  ]);

  function correrPresupuesto(t, extraEnv = {}, servidorUrl) {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'v-presupuesto-pres-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const usagePath = path.join(raiz, 'usage.json');
    fs.writeFileSync(usagePath, USAGE_OK, 'utf8');
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [RUTA_CICLO, '--presupuesto'], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          CICLO_PROCESOS_CMD: 'ninguno',
          CICLO_AGY: RUTA_AGY_FALSO,
          AGY_FALSO_USAGE: usagePath,
          CICLO_ESTADO_CUOTA: path.join(raiz, 'estado', 'cuota-gemini.json'),
          CICLO_AHORA_MS: String(AHORA),
          NAN_API_KEY: KEY,
          ...(servidorUrl ? { CICLO_NAN_URL: servidorUrl } : {}),
          ...extraEnv,
        },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (c) => (stdout += c));
      child.stderr.on('data', (c) => (stderr += c));
      child.on('error', reject);
      child.on('close', (status) => resolve({ status, stdout, stderr }));
    });
  }

  test('cupoNan trae costoEstimadoBloque y los valores de los modelos de C1', async (t) => {
    const servidor = await crearServidorCupo(t, (req, res) => {
      const hoy = String(req.url).includes(`start_date=${HOY}`);
      responderJsonNan(res, {
        totals: { by_model: [{ model: SUJETO, total_tokens: hoy ? 56000 : 506000 }, { model: 'glm5.3-flash', total_tokens: 0 }] },
      });
    });
    const cupoRuta = archivoCupoTemporal(t, CUPO_C1);
    const res = await correrPresupuesto(t, { CICLO_CUPO_NAN: cupoRuta }, servidor.url);
    assert.equal(res.status, 0, res.stderr);
    const salida = JSON.parse(res.stdout);
    assert.equal(salida.cupoNan.costoEstimadoBloque, 0.008);
    const modelo = salida.cupoNan.modelos[SUJETO];
    assert.equal(modelo.usadosHoy, 56000);
    assert.equal(modelo.presupuestoDia, 80000);
    assert.equal(modelo.costoEstimado, 24000);
    assert.equal(modelo.diasQueFaltan, 30);
    // El 0.008 por defecto tambien sale cuando el campo no esta en el archivo.
    const cupoDefecto = archivoCupoTemporal(t, { diaRenovacion: 6, margen: 0.05, modelos: CUPO_C1.modelos });
    const resDefecto = await correrPresupuesto(t, { CICLO_CUPO_NAN: cupoDefecto }, servidor.url);
    assert.equal(JSON.parse(resDefecto.stdout).cupoNan.costoEstimadoBloque, 0.008);
  });

  test('la configuracion invalida deja el error de cupoNan sin consultas al servidor', async (t) => {
    const servidor = await crearServidorCupo(t, () => assert.fail('no debe consultarse'));
    const cupoRuta = archivoCupoTemporal(t, { diaRenovacion: 6, margen: 0.05, costoEstimadoBloque: 0, modelos: { [SUJETO]: 3000000 } });
    const res = await correrPresupuesto(t, { CICLO_CUPO_NAN: cupoRuta }, servidor.url);
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(JSON.parse(res.stdout).cupoNan, { error: 'cupo NaN: configuracion invalida (costoEstimadoBloque)' });
    assert.equal(servidor.peticiones.length, 0);
  });
});
