// Pruebas del verificador del bloque o7-hora-renovacion. Cubren C1 a C9 de la
// verificacion (C10 es correr la suite completa y mirar el codigo de salida).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  auditarAccesosOpencode,
  inicioPeriodoNan,
  leerConfiguracionCupoNan,
  proximaRenovacionNan,
} from '../ciclo.mjs';

const DIR_PRUEBAS = path.dirname(fileURLToPath(import.meta.url));
const DIR_SCRIPTS = path.resolve(DIR_PRUEBAS, '..');
const RUTA_CICLO = path.join(DIR_SCRIPTS, 'ciclo.mjs');
const RUTA_AGY_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'agy-falso.mjs');
const RUTA_OPENCODE_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'opencode-falso.mjs');
const RUTA_CLAUDE_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'claude-falso.mjs');

const CUPO_NAN = {
  diaRenovacion: 6,
  margen: 0.05,
  modelos: { 'deepseek-v4-flash': 1000000000, 'glm5.3-flash': 500000000 },
};
const KEY_NAN_PRUEBA = 'sk-prueba-verificador-o7-123';
const AHORA_NAN = Date.UTC(2026, 11, 7, 12, 0, 0);
const DIA_MS = 24 * 60 * 60 * 1000;
const RESET = new Date(AHORA_NAN + 4 * DIA_MS).toISOString();

const ROL_OPENCODE_IMPL = { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' };
const ROL_OPENCODE_VERIF = { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' };
const RESPALDO = {
  implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
  verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
};

const CRITERIOS_BASE = [
  '- C1: Crea la funcion principal.',
  '- C2: Valida entrada vacia.',
  '- C3: Pasa el comando de prueba.',
].join('\n');

function gitEn(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function crearEntorno(t, opciones = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-verificador-o7-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));

  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  gitEn(repo, ['init']);
  gitEn(repo, ['config', 'user.name', 'Test']);
  gitEn(repo, ['config', 'user.email', 'test@example.com']);
  gitEn(repo, ['config', 'core.autocrlf', 'false']);

  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'base.js'), 'export const v = 1;\n', 'utf8');
  fs.writeFileSync(
    path.join(repo, 'verificar.mjs'),
    [
      "import fs from 'node:fs';",
      "const ok = fs.existsSync('src/pasa.flag');",
      "console.log(ok ? 'PRUEBA_OK' : 'PRUEBA_FALLO');",
      'process.exitCode = ok ? 0 : 1;',
    ].join('\n'),
    'utf8',
  );
  fs.writeFileSync(path.join(repo, 'src', 'pasa.flag'), 'ok\n', 'utf8');
  gitEn(repo, ['add', '-A']);
  gitEn(repo, ['commit', '-m', 'inicial']);

  const bloque = path.join(raiz, 'bloques', '3-bloque-prueba');
  fs.mkdirSync(bloque, { recursive: true });

  const cicloConfig = {
    repo,
    implementador: 'gemini-4-hydrogen-high',
    verificador: 'gemini-4-argon-high',
    permitidos: ['src/**'],
    pruebasVerificador: 'tests/verif',
    comandoPrueba: 'node verificar.mjs',
    maxCorrecciones: 2,
    timeoutMinutos: 60,
    ...(opciones.ciclo ?? {}),
  };
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(cicloConfig, null, 2), 'utf8');
  fs.writeFileSync(
    path.join(bloque, 'instruccion.md'),
    '[MODO EJECUTOR]\n\nImplementa el bloque.\n',
    'utf8',
  );
  fs.writeFileSync(path.join(bloque, 'criterios.md'), CRITERIOS_BASE, 'utf8');

  const escenario = path.join(raiz, 'escenario.json');
  fs.writeFileSync(escenario, JSON.stringify(opciones.pasos ?? [], null, 2), 'utf8');

  return { raiz, repo, bloque, escenario };
}

function rutaEstadoPrueba(raiz) {
  return path.join(raiz, 'estado', 'cuota-gemini.json');
}

function escribirCupoNan(raiz, contenido) {
  const ruta = path.join(raiz, 'cupo-nan.json');
  fs.writeFileSync(ruta, JSON.stringify(contenido), 'utf8');
  return ruta;
}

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

// ---------------------------------------------------------------
// Periodo de facturacion con hora de renovacion (C1 a C4).
// ---------------------------------------------------------------
describe('o7: periodo de facturacion con horaRenovacionUtc (C1 a C4)', () => {
  const ahora = (texto) => Date.parse(texto);

  test('C1: el inicio y la proxima renovacion cambian en el instante exacto 19:32:59 / 19:33:00', () => {
    assert.equal(inicioPeriodoNan(ahora('2027-01-06T19:32:59Z'), 6, '19:33'), '2026-12-06');
    assert.equal(proximaRenovacionNan(ahora('2027-01-06T19:32:59Z'), 6, '19:33'), '2027-01-06');
    assert.equal(inicioPeriodoNan(ahora('2027-01-06T19:33:00Z'), 6, '19:33'), '2027-01-06');
    assert.equal(proximaRenovacionNan(ahora('2027-01-06T19:33:00Z'), 6, '19:33'), '2027-02-06');
  });

  test('C1: otro limite (23:58:59 / 23:59) y una hora media siguen la misma regla', () => {
    assert.equal(inicioPeriodoNan(ahora('2027-01-06T23:58:59Z'), 6, '23:59'), '2026-12-06');
    assert.equal(inicioPeriodoNan(ahora('2027-01-06T23:59:00Z'), 6, '23:59'), '2027-01-06');
    assert.equal(inicioPeriodoNan(ahora('2027-01-06T00:00:01Z'), 6, '00:00'), '2027-01-06');
    assert.equal(inicioPeriodoNan(ahora('2027-01-06T05:00:00Z'), 6, '05:00'), '2027-01-06');
    assert.equal(inicioPeriodoNan(ahora('2027-01-06T04:59:59Z'), 6, '05:00'), '2026-12-06');
    assert.equal(proximaRenovacionNan(ahora('2027-01-06T23:58:59Z'), 6, '23:59'), '2027-01-06');
  });

  test('C2: sin horaRenovacionUtc el cambio sigue siendo a la medianoche UTC', () => {
    assert.equal(inicioPeriodoNan(ahora('2027-01-05T23:59:59Z'), 6), '2026-12-06');
    assert.equal(inicioPeriodoNan(ahora('2027-01-06T00:00:00Z'), 6), '2027-01-06');
    assert.equal(proximaRenovacionNan(ahora('2027-01-05T23:59:59Z'), 6), '2027-01-06');
    assert.equal(proximaRenovacionNan(ahora('2027-01-06T00:00:00Z'), 6), '2027-02-06');
  });

  test('C2: pasar "00:00" explicito no cambia nada', () => {
    assert.equal(inicioPeriodoNan(ahora('2027-01-05T23:59:59Z'), 6, '00:00'), '2026-12-06');
    assert.equal(inicioPeriodoNan(ahora('2027-01-06T00:00:00Z'), 6, '00:00'), '2027-01-06');
    assert.equal(proximaRenovacionNan(ahora('2027-01-05T23:59:59Z'), 6, '00:00'), '2027-01-06');
    assert.equal(proximaRenovacionNan(ahora('2027-01-06T00:00:00Z'), 6, '00:00'), '2027-02-06');
  });

  test('C3: con cambio de año y hora, la renovacion anterior es del año anterior', () => {
    assert.equal(inicioPeriodoNan(ahora('2027-01-06T10:00:00Z'), 6, '19:33'), '2026-12-06');
    assert.equal(proximaRenovacionNan(ahora('2027-01-06T10:00:00Z'), 6, '19:33'), '2027-01-06');
  });

  test('C4: el recorte al dia 31 respeta la hora (febrero, marzo, abril)', () => {
    assert.equal(inicioPeriodoNan(ahora('2027-02-28T09:59:59Z'), 31, '10:00'), '2027-01-31');
    assert.equal(inicioPeriodoNan(ahora('2027-02-28T10:00:00Z'), 31, '10:00'), '2027-02-28');
    assert.equal(proximaRenovacionNan(ahora('2027-01-31T10:00:00Z'), 31, '10:00'), '2027-02-28');
    assert.equal(proximaRenovacionNan(ahora('2027-03-31T10:00:00Z'), 31, '10:00'), '2027-04-30');
    assert.equal(inicioPeriodoNan(ahora('2027-04-30T09:59:59Z'), 31, '10:00'), '2027-03-31');
    assert.equal(inicioPeriodoNan(ahora('2027-04-30T10:00:00Z'), 31, '10:00'), '2027-04-30');
    assert.equal(inicioPeriodoNan(ahora('2028-03-01T10:00:00Z'), 31, '10:00'), '2028-02-29');
  });
});

// ---------------------------------------------------------------
// Validacion de horaRenovacionUtc (C5).
// ---------------------------------------------------------------
describe('o7: validacion de horaRenovacionUtc (C5)', () => {
  const CASOS_INVALIDOS = ['24:00', '7:05', '19:60', '19:3', 1933, '', null];

  test('C5: cada valor invalido falla por separado con el motivo exacto', () => {
    for (const valor of CASOS_INVALIDOS) {
      const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cupo-o7-'));
      try {
        const ruta = escribirCupoNan(temp, { ...CUPO_NAN, horaRenovacionUtc: valor });
        const leido = conRutaCupo(ruta, () => leerConfiguracionCupoNan());
        assert.deepEqual(
          leido,
          { ok: false, motivo: 'cupo NaN: configuracion invalida (horaRenovacionUtc)' },
          `valor ${JSON.stringify(valor)}`,
        );
      } finally {
        fs.rmSync(temp, { recursive: true, force: true });
      }
    }
  });

  test('C5: intentos de ruptura con variantes extra tambien fallan', () => {
    for (const valor of ['19:33 ', ' 19:33', '19/33', '19-33', '1:1', '25:01', true, '23:59\n']) {
      const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cupo-o7-'));
      try {
        const ruta = escribirCupoNan(temp, { ...CUPO_NAN, horaRenovacionUtc: valor });
        const leido = conRutaCupo(ruta, () => leerConfiguracionCupoNan());
        assert.equal(leido.ok, false, `valor ${JSON.stringify(valor)}`);
        assert.equal(leido.motivo, 'cupo NaN: configuracion invalida (horaRenovacionUtc)');
      } finally {
        fs.rmSync(temp, { recursive: true, force: true });
      }
    }
  });

  test('C5: los limites validos se aceptan y la ausencia del campo deja "00:00"', () => {
    for (const valor of ['00:00', '23:59', '09:05', '19:33']) {
      const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cupo-o7-'));
      try {
        const ruta = escribirCupoNan(temp, { ...CUPO_NAN, horaRenovacionUtc: valor });
        const leido = conRutaCupo(ruta, () => leerConfiguracionCupoNan());
        assert.equal(leido.ok, true, `valor ${valor}`);
        assert.equal(leido.horaRenovacionUtc, valor);
      } finally {
        fs.rmSync(temp, { recursive: true, force: true });
      }
    }

    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cupo-o7-'));
    try {
      const ruta = escribirCupoNan(temp, CUPO_NAN);
      const leido = conRutaCupo(ruta, () => leerConfiguracionCupoNan());
      assert.equal(leido.ok, true);
      assert.equal(leido.horaRenovacionUtc, '00:00');
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  test('C5: se valida despues de margen y antes de modelos', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cupo-o7-'));
    try {
      const conMargenMalo = escribirCupoNan(temp, { ...CUPO_NAN, margen: 2, horaRenovacionUtc: '24:00' });
      const leidoMargen = conRutaCupo(conMargenMalo, () => leerConfiguracionCupoNan());
      assert.equal(leidoMargen.motivo, 'cupo NaN: configuracion invalida (margen)');

      const antesDeModelos = escribirCupoNan(temp, { ...CUPO_NAN, modelos: {}, horaRenovacionUtc: '24:00' });
      const leidoModelos = conRutaCupo(antesDeModelos, () => leerConfiguracionCupoNan());
      assert.equal(leidoModelos.motivo, 'cupo NaN: configuracion invalida (horaRenovacionUtc)');
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------
// De punta a punta con el servidor falso de uso (C5 y C6).
// ---------------------------------------------------------------
const veredictoOk = {
  veredicto: 'APROBADO',
  criterios: [
    { id: 'C1', cumple: true, evidencia: 'ok' },
    { id: 'C2', cumple: true, evidencia: 'ok' },
    { id: 'C3', cumple: true, evidencia: 'ok' },
  ],
  hallazgos: [],
  resumen: 'ok',
};

function eventoTexto(sessionID, texto) {
  return { type: 'text', sessionID, part: { type: 'text', text: texto } };
}

function eventoPaso(sessionID) {
  return {
    type: 'step_finish',
    sessionID,
    part: { tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } } },
  };
}

function salidaClaude({ session = 'sess-v', structured } = {}) {
  return {
    type: 'result',
    subtype: 'success',
    is_error: false,
    api_error_status: null,
    result: 'ok',
    session_id: session,
    total_cost_usd: 0.2,
    usage: {
      input_tokens: 2,
      cache_creation_input_tokens: 49944,
      cache_read_input_tokens: 7,
      output_tokens: 83,
    },
    ...(structured ? { structured_output: structured } : {}),
  };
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
      resolve({ url: `http://127.0.0.1:${servidor.address().port}`, peticiones, servidor });
    });
    t.after(() => {
      servidor.close();
      servidor.closeAllConnections?.();
    });
  });
}

const servirUsoNan = (porModelo) => (req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(
    JSON.stringify({
      object: 'usage.report',
      start_date: '2026-12-06',
      end_date: '2027-01-06',
      data: [],
      totals: {
        total_tokens: porModelo.reduce((acc, item) => acc + item.total_tokens, 0),
        by_model: porModelo,
      },
      has_more: false,
      next_cursor: null,
    }),
  );
};

function correrCiclo(bloqueDir, escenarioPath, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [RUTA_CICLO, bloqueDir], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        CICLO_AGY: RUTA_AGY_FALSO,
        AGY_FALSO_ESCENARIO: escenarioPath,
        CICLO_ESTADO_CUOTA: rutaEstadoPrueba(path.dirname(escenarioPath)),
        CICLO_PROCESOS_CMD: 'ninguno',
        CICLO_CUPO_NAN: path.join(path.dirname(escenarioPath), 'sin-cupo-nan.json'),
        ...extraEnv,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (trozo) => (stdout += trozo));
    child.stderr.on('data', (trozo) => (stderr += trozo));
    child.on('error', reject);
    child.on('close', (status) => {
      const resultadoPath = path.join(bloqueDir, 'resultado.json');
      const resultado = fs.existsSync(resultadoPath)
        ? JSON.parse(fs.readFileSync(resultadoPath, 'utf8'))
        : null;
      resolve({ status, stdout, stderr, resultado });
    });
  });
}

describe('o7: ciclo con hora de renovacion de punta a punta (C5 y C6)', () => {
  async function correrCicloCupoNan(
    t,
    { ciclo, cupo, opencode, claude, url, ahoraMs, key = KEY_NAN_PRUEBA, extraEnv = {} },
  ) {
    const env = crearEntorno(t, { ciclo, pasos: [] });
    const escenarioOpencode = path.join(env.raiz, 'opencode.json');
    const escenarioClaude = path.join(env.raiz, 'claude-opencode.json');
    if (opencode !== undefined) {
      fs.writeFileSync(escenarioOpencode, JSON.stringify(opencode, null, 2), 'utf8');
    }
    if (claude !== undefined) {
      fs.writeFileSync(escenarioClaude, JSON.stringify(claude, null, 2), 'utf8');
    }
    const rutaCupo = escribirCupoNan(env.raiz, cupo);
    return correrCiclo(env.bloque, env.escenario, {
      CICLO_OPENCODE: RUTA_OPENCODE_FALSO,
      OPENCODE_FALSO_ESCENARIO: escenarioOpencode,
      ...(claude !== undefined
        ? { CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: escenarioClaude }
        : {}),
      CICLO_CUPO_NAN: rutaCupo,
      CICLO_AHORA_MS: String(ahoraMs),
      NAN_API_KEY: key,
      ...(url ? { CICLO_NAN_URL: url } : {}),
      ...extraEnv,
    });
  }

  const pasosOpencode = [
    {
      escribir: { 'src/app.js': 'ok\n' },
      salida: [eventoTexto('ses-i0', 'listo'), eventoPaso('ses-i0')],
    },
    {
      salida: [eventoTexto('ses-v0', JSON.stringify(veredictoOk)), eventoPaso('ses-v0')],
    },
  ];

  test('C6: la consulta a /v1/usage lleva start_date segun el instante de renovacion', async (t) => {
    const casos = [
      [Date.parse('2027-01-06T19:32:59Z'), '/v1/usage?start_date=2026-12-06'],
      [Date.parse('2027-01-06T19:33:00Z'), '/v1/usage?start_date=2027-01-06'],
    ];
    for (const [instante, esperado] of casos) {
      const servidor = await crearServidorCupo(
        t,
        servirUsoNan([
          { model: 'deepseek-v4-flash', total_tokens: 0 },
          { model: 'glm5.3-flash', total_tokens: 0 },
        ]),
      );
      const res = await correrCicloCupoNan(t, {
        ciclo: { implementador: ROL_OPENCODE_IMPL, verificador: ROL_OPENCODE_VERIF },
        cupo: { ...CUPO_NAN, horaRenovacionUtc: '19:33' },
        opencode: pasosOpencode,
        url: servidor.url,
        ahoraMs: instante,
      });
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.resultado.estado, 'APROBADO', res.stderr);
      const consultas = servidor.peticiones.filter((peticion) => peticion.metodo === 'GET');
      assert.ok(consultas.length >= 1, 'no hubo consultas al servidor de uso');
      assert.deepEqual(consultas[0].url, esperado);
      assert.equal(res.resultado.cupoNan.periodoDesde, esperado.replace('/v1/usage?start_date=', ''));
    }
  });

  test('C5: la hora invalida dispara el respaldo con el motivo exacto', async (t) => {
    const res = await correrCicloCupoNan(t, {
      ciclo: { implementador: ROL_OPENCODE_IMPL, verificador: ROL_OPENCODE_VERIF, respaldo: RESPALDO },
      cupo: { ...CUPO_NAN, horaRenovacionUtc: '24:00' },
      claude: [
        { escribir: { 'src/app.js': 'ok\n' }, salida: [salidaClaude({ session: 'sess-i' })] },
        { salida: [salidaClaude({ session: 'sess-v', structured: veredictoOk })] },
      ],
      url: null,
      ahoraMs: AHORA_NAN,
      key: '',
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'respaldo');
    assert.deepEqual(res.resultado.cupoNan, {
      error: 'cupo NaN: configuracion invalida (horaRenovacionUtc)',
      usarRespaldo: true,
    });
    assert.ok(res.stderr.includes('cupo NaN: configuracion invalida (horaRenovacionUtc)'), res.stderr);
  });
});

// ---------------------------------------------------------------
// --presupuesto (C7).
// ---------------------------------------------------------------
const USO_PRESPUESTO = {
  object: 'usage.report',
  start_date: '2026-12-06',
  end_date: '2026-12-07',
  data: [],
  totals: {
    total_tokens: 600000000,
    by_model: [
      { model: 'deepseek-v4-flash', total_tokens: 100000000 },
      { model: 'glm5.3-flash', total_tokens: 500000000 },
    ],
  },
  has_more: false,
  next_cursor: null,
};

describe('o7: --presupuesto con horaRenovacionUtc (C7)', () => {
  async function correrPresupuesto(t, { cupo, servidor }) {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'cupo-presupuesto-o7-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const usagePath = path.join(raiz, 'usage.json');
    fs.writeFileSync(
      usagePath,
      JSON.stringify([
        {
          status: 'SUCCESS',
          command: {
          name: 'usage',
          data: {
            groups: [
              {
                name: 'Gemini Models',
                buckets: [
                  { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.55, reset_time: RESET },
                  { id: 'gemini-5h', window: '5h', remaining_fraction: 1 },
                ],
              },
              {
                name: 'Claude and GPT models',
                buckets: [
                  { id: 'claude-weekly', window: 'weekly', remaining_fraction: 0.01 },
                  { id: 'claude-5h', window: '5h', remaining_fraction: 0.01 },
                ],
              },
            ],
          },
        },
        },
      ]),
      'utf8',
    );
    const rutaCupo = escribirCupoNan(raiz, cupo);
    return {
      rutaCupo,
      ...(await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [RUTA_CICLO, '--presupuesto'], {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            CICLO_AGY: RUTA_AGY_FALSO,
            AGY_FALSO_ESCENARIO: path.join(raiz, 'escenario.json'),
            AGY_FALSO_USAGE: usagePath,
            CICLO_ESTADO_CUOTA: rutaEstadoPrueba(raiz),
            CICLO_CUPO_NAN: rutaCupo,
            CICLO_AHORA_MS: String(AHORA_NAN),
            NAN_API_KEY: KEY_NAN_PRUEBA,
            ...(servidor ? { CICLO_NAN_URL: servidor.url } : {}),
          },
        });
        let stdout = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (trozo) => (stdout += trozo));
        child.on('error', reject);
        child.on('close', (status) => {
          resolve({ status, salida: stdout.trim() ? JSON.parse(stdout) : null });
        });
      })),
    };
  }

  test('C7: --presupuesto muestra la hora configurada y conserva las claves', async (t) => {
    const servidorReal = await crearServidorCupo(t, (req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(USO_PRESPUESTO));
    });
    const res = await correrPresupuesto(t, {
      cupo: { ...CUPO_NAN, horaRenovacionUtc: '19:33' },
      servidor: servidorReal,
    });
    assert.equal(res.status, 0, JSON.stringify(res.salida));
    assert.deepEqual(Object.keys(res.salida), [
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
    assert.deepEqual(Object.keys(res.salida.cupoNan), [
      'periodoDesde',
      'renueva',
      'horaRenovacionUtc',
      'margen',
      'modelos',
    ]);
    assert.equal(res.salida.cupoNan.horaRenovacionUtc, '19:33');
    assert.equal(res.salida.cupoNan.periodoDesde, '2026-12-06');
    assert.equal(res.salida.cupoNan.renueva, '2027-01-06');
  });

  test('C7: sin el campo en el archivo, --presupuesto muestra "00:00"', async (t) => {
    const servidorReal = await crearServidorCupo(t, (req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(USO_PRESPUESTO));
    });
    const res = await correrPresupuesto(t, { cupo: CUPO_NAN, servidor: servidorReal });
    assert.equal(res.status, 0, JSON.stringify(res.salida));
    assert.equal(res.salida.cupoNan.horaRenovacionUtc, '00:00');
    assert.deepEqual(Object.keys(res.salida.cupoNan), [
      'periodoDesde',
      'renueva',
      'horaRenovacionUtc',
      'margen',
      'modelos',
    ]);
  });

  test('C7: las claves de raiz de la salida de presupuesto no cambian', async (t) => {
    const servidorReal = await crearServidorCupo(t, (req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(USO_PRESPUESTO));
    });
    const res = await correrPresupuesto(t, { cupo: CUPO_NAN, servidor: servidorReal });
    assert.equal(res.salida.error, undefined, 'sin error de agy la salida no trae error');
    assert.equal(typeof res.salida.motivo, 'string');
    assert.equal(res.salida.usarRespaldo, false);
  });
});

// ---------------------------------------------------------------
// Auditoria con cd (C8) y con // (C9).
// ---------------------------------------------------------------
const REPO_AUDITORIA = 'C:/trabajo/repo';
const BLOQUE_AUDITORIA = 'C:/trabajo/bloques/3-bloque';

function eventoHerramienta(sessionID, tool, input, estado = {}) {
  return {
    type: 'tool_use',
    sessionID,
    part: {
      type: 'tool',
      tool,
      state: { status: 'completed', input, output: 'ok', ...estado },
    },
  };
}

function detallesAuditoria(input) {
  return auditarAccesosOpencode([eventoHerramienta('s', 'bash', input)], {
    repo: REPO_AUDITORIA,
    bloqueDir: BLOQUE_AUDITORIA,
  }).map((acceso) => acceso.detalle);
}

describe('o7: auditoria con cd (C8)', () => {
  test('C8: los comandos con cd se marcan cuando una ruta sale de la base de siempre', () => {
    const registrados = [
      'cd ciclo-verificado/scripts/pruebas-x && node --test a.test.mjs > ../../../salidas/v.log 2>&1',
      'pushd sub && cat ../x.txt',
      'cd ./sub && cat ../x.txt',
      'cd sub && cat ../sub/../x.txt',
      "cd 'sub' && cat ../x.txt",
      'cd pruebas-x && cat ../x.txt',
    ];
    for (const command of registrados) {
      assert.deepEqual(detallesAuditoria({ command }), [command], command);
    }
  });

  test('C8: los comandos con cd que salen del repositorio se siguen marcando', () => {
    const registrados = [
      'cd sub && cat ../../x.txt',
      'cd ../otro && ls',
      'cd && cat ../x.txt',
      'cd sub; cat ../../x.txt',
      'cd sub && pushd ../../otro && ls',
      'cd -C && cat ../x.txt',
      'cd $OPENCODE/carpeta && cat ../x.txt',
      'cd sub; cat ../x.txt',
      'cd sub && cd . && cat ../x.txt',
    ];
    for (const command of registrados) {
      assert.deepEqual(detallesAuditoria({ command }), [command], command);
    }
  });

  test('C8: con workdir la base es el workdir y el cd del comando sigue moviendo la base', () => {
    assert.deepEqual(detallesAuditoria({ command: 'cat ../x.txt', workdir: `${REPO_AUDITORIA}/a` }), []);
    assert.deepEqual(
      detallesAuditoria({ command: 'cd a && cat ../../../x.txt', workdir: `${REPO_AUDITORIA}/a` }),
      ['cd a && cat ../../../x.txt'],
    );
    assert.deepEqual(
      detallesAuditoria({ command: 'cd sub && cat ../x.txt', workdir: `${REPO_AUDITORIA}/a` }),
      [],
    );
  });

  test('C8: cd con "-" no cambia la base; el resto del comando decide', () => {
    assert.deepEqual(detallesAuditoria({ command: 'cd - && cat ../x.txt' }), ['cd - && cat ../x.txt']);
  });
});

describe('o7: auditoria con // (C9)', () => {
  test('C9: las opciones de windows con // no se registran', () => {
    assert.deepEqual(detallesAuditoria({ command: 'tasklist //FI "IMAGENAME eq node.exe"' }), []);
    assert.deepEqual(detallesAuditoria({ command: 'taskkill //PID 123 //T //F' }), []);
    assert.deepEqual(detallesAuditoria({ command: 'netstat //ANO' }), []);
    assert.deepEqual(detallesAuditoria({ command: 'tasklist //NH //FO CSV | head -n 5' }), []);
  });

  test('C9: la ruta de red con // se sigue registrando', () => {
    assert.deepEqual(detallesAuditoria({ command: 'cat //servidor/compartido/x.txt' }), [
      'cat //servidor/compartido/x.txt',
    ]);
    assert.deepEqual(detallesAuditoria({ command: 'ls //servidor/compartido && cat //servidor/otro/x.txt' }), [
      'ls //servidor/compartido && cat //servidor/otro/x.txt',
    ]);
  });
});
