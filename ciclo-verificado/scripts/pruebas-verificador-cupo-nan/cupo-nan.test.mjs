import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, test } from 'node:test';

import { evaluarCupoNan, inicioPeriodoNan, leerConfiguracionCupoNan } from '../ciclo.mjs';

const DIR_SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const DIR_PRUEBAS = path.join(DIR_SCRIPTS, '..', 'pruebas');
const RUTA_CICLO = path.join(DIR_SCRIPTS, '..', 'ciclo.mjs');
const RUTA_AGY_FALSO = path.join(DIR_PRUEBAS, 'agy-falso.mjs');
const RUTA_OPENCODE_FALSO = path.join(DIR_PRUEBAS, 'opencode-falso.mjs');
const RUTA_CLAUDE_FALSO = path.join(DIR_PRUEBAS, 'claude-falso.mjs');

const KEY = 'sk-verificador-NO-DEBE-SALIR-45';

// ---------------------------------------------------------------------------
// C1: configuracion del cupo
// ---------------------------------------------------------------------------

describe('verificador cupo C1', () => {
  function conRuta(ruta, fn) {
    const previo = process.env.CICLO_CUPO_NAN;
    process.env.CICLO_CUPO_NAN = ruta;
    try {
      return fn();
    } finally {
      if (previo === undefined) delete process.env.CICLO_CUPO_NAN;
      else process.env.CICLO_CUPO_NAN = previo;
    }
  }

  function archivo(t, contenido) {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'v-cupo-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const ruta = path.join(raiz, 'cupo-nan.json');
    if (contenido !== undefined) fs.writeFileSync(ruta, contenido, 'utf8');
    return ruta;
  }

  const BASE = {
    diaRenovacion: 6,
    margen: 0.05,
    modelos: { 'deepseek-v4-flash': 1000000000, 'glm5.3-flash': 500000000 },
  };

  test('los limites de diaRenovacion 1 y 31 son validos', (t) => {
    for (const dia of [1, 31]) {
      const ruta = archivo(t, JSON.stringify({ ...BASE, diaRenovacion: dia }));
      const r = conRuta(ruta, () => leerConfiguracionCupoNan());
      assert.equal(r.ok, true, `dia ${dia}`);
      assert.equal(r.config.diaRenovacion, dia);
    }
  });

  test('margen de frontera 0.001 y 0.999 valida, NaN y null invalidan', (t) => {
    for (const margen of [0.001, 0.999]) {
      const ruta = archivo(t, JSON.stringify({ ...BASE, margen }));
      assert.equal(conRuta(ruta, () => leerConfiguracionCupoNan()).ok, true, `margen ${margen}`);
    }
    for (const [margen, campo] of [
      [Number.NaN, 'margen'],
      [null, 'margen'],
    ]) {
      const ruta = archivo(t, JSON.stringify({ ...BASE, margen }));
      const r = conRuta(ruta, () => leerConfiguracionCupoNan());
      assert.deepEqual(r, { ok: false, motivo: `cupo NaN: configuracion invalida (${campo})` });
    }
  });

  test('un archivo con BOM se parsea y campos desconocidos se ignoran', (t) => {
    const ruta = archivo(t, `\ufeff${JSON.stringify({ ...BASE, campoExtra: 'x' })}`);
    const r = conRuta(ruta, () => leerConfiguracionCupoNan());
    assert.equal(r.ok, true);
    assert.deepEqual(r.config, { diaRenovacion: 6, margen: 0.05, modelos: BASE.modelos });
  });

  test('una carpeta en lugar de archivo es "no existe"', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'v-cupo-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const r = conRuta(raiz, () => leerConfiguracionCupoNan());
    assert.deepEqual(r, { ok: false, motivo: `cupo NaN: no existe ${raiz}` });
  });
});

// ---------------------------------------------------------------------------
// C2: inicioPeriodoNan
// ---------------------------------------------------------------------------

describe('verificador cupo C2', () => {
  test('casos limite de renovacion en meses cortos y bordes', () => {
    const dia = (anio, mes, d, hora = 12) => Date.UTC(anio, mes - 1, d, hora);
    // Febrero no bisiesto con dia 31.
    assert.equal(inicioPeriodoNan(dia(2026, 2, 28), 31), '2026-02-28');
    assert.equal(inicioPeriodoNan(dia(2026, 3, 1), 31), '2026-02-28');
    // Marzo tiene 31 dias: el 30 de marzo la renovacion de marzo (dia 31) no llego todavia.
    assert.equal(inicioPeriodoNan(dia(2026, 3, 30), 31), '2026-02-28');
    assert.equal(inicioPeriodoNan(dia(2026, 3, 31), 31), '2026-03-31');
    // Abril (30 dias): el dia 31 se recorta al 30, que es hoy.
    assert.equal(inicioPeriodoNan(dia(2026, 4, 15), 31), '2026-03-31');
    assert.equal(inicioPeriodoNan(dia(2026, 4, 30), 31), '2026-04-30');
    // Bisiesto.
    assert.equal(inicioPeriodoNan(dia(2028, 2, 29), 31), '2028-02-29');
    assert.equal(inicioPeriodoNan(dia(2028, 3, 1), 31), '2028-02-29');
    // Medianoche UTC del dia de renovacion sigue siendo hoy.
    assert.equal(inicioPeriodoNan(Date.UTC(2026, 11, 6, 0, 0, 0), 6), '2026-12-06');
    // Fin de mes con dia de renovacion de este mes.
    assert.equal(inicioPeriodoNan(dia(2026, 2, 6), 6), '2026-02-06');
  });
});

// ---------------------------------------------------------------------------
// C5: evaluarCupoNan
// ---------------------------------------------------------------------------

describe('verificador cupo C5', () => {
  const config = { margen: 0.05, modelos: { a: 1000, b: 500 } };

  test('sin margen en la configuracion usa 0.05', () => {
    const r = evaluarCupoNan({
      respuesta: { totals: { by_model: [{ model: 'a', total_tokens: 970 }] } },
      config: { modelos: { a: 1000, b: 500 } },
      modelos: ['a', 'b'],
    });
    assert.equal(r.margen, 0.05);
    assert.equal(r.usarRespaldo, true);
  });

  test('entradas repetidas del mismo modelo en by_model se suman', () => {
    const r = evaluarCupoNan({
      respuesta: {
        totals: {
          by_model: [
            { model: 'a', total_tokens: 400 },
            { model: 'a', total_tokens: 300 },
          ],
        },
      },
      config,
      modelos: ['a'],
    });
    assert.equal(r.modelos.a.usados, 700);
    assert.equal(r.usarRespaldo, false);
  });

  test('un modelo del par ausente por completo del reporte cuenta usados 0', () => {
    const r = evaluarCupoNan({
      respuesta: { totals: { by_model: [] }, data: [] },
      config,
      modelos: ['a', 'b'],
    });
    assert.deepEqual(r.modelos.b, {
      usados: 0,
      limite: 500,
      restante: 1,
      usadosHoy: 0,
      presupuestoDia: 475,
      costoEstimado: 4,
      diasQueFaltan: 1,
    });
  });

  test('restante justo bajo el margen por coma flotante tamien decide', () => {
    // 1 - 960/1000 = 0.040000000000000036 < 0.05
    const r = evaluarCupoNan({
      respuesta: { totals: { by_model: [{ model: 'a', total_tokens: 960 }] } },
      config,
      modelos: ['a', 'b'],
    });
    assert.equal(r.usarRespaldo, true);
  });

  test('documenta: con el objeto de roles crudo un modelo no-nan entra como sin limite', () => {
    const r = evaluarCupoNan({
      respuesta: { totals: { by_model: [{ model: 'a', total_tokens: 0 }] } },
      config,
      modelos: {
        implementador: { motor: 'opencode', modelo: 'nan/a#high' },
        verificador: { motor: 'claude', modelo: 'claude-sonnet-4' },
      },
    });
    // Hallazgo (no bloqueante): el flujo real nunca pasa el par crudo porque
    // modelosNanDelPar filtra por motor y prefijo nan/ antes de llamar.
    assert.equal(r.usarRespaldo, true);
    assert.equal(r.motivo, 'cupo NaN: sin limite para claude-sonnet-4');
    assert.deepEqual(Object.keys(r.modelos), ['a']);
  });
});

// ---------------------------------------------------------------------------
// Infra E2E (reducida del ciclo.test.mjs)
// ---------------------------------------------------------------------------

function gitEn(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function crearEntorno(t, { ciclo = {}, pasos = [] } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'v-ciclo-'));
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
    "import fs from 'node:fs';\nconst ok = fs.existsSync('src/pasa.flag');\nconsole.log(ok ? 'PRUEBA_OK' : 'PRUEBA_FALLO');\nprocess.exitCode = ok ? 0 : 1;\n",
    'utf8',
  );
  fs.writeFileSync(path.join(repo, 'src', 'pasa.flag'), 'ok\n', 'utf8');
  gitEn(repo, ['add', '-A']);
  gitEn(repo, ['commit', '-m', 'inicial']);

  const bloque = path.join(raiz, 'bloques', '3-bloque-prueba');
  fs.mkdirSync(bloque, { recursive: true });
  const cicloConfig = {
    repo,
    implementador: { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' },
    verificador: { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' },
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
  fs.writeFileSync(escenario, JSON.stringify(pasos, null, 2), 'utf8');
  return { raiz, bloque, escenario };
}

function leerJsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs
    .readFileSync(ruta, 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function eventoTexto(sessionID, texto) {
  return { type: 'text', sessionID, part: { type: 'text', text: texto } };
}

function eventoPaso(sessionID, { input = 0, output = 0 } = {}) {
  return {
    type: 'step_finish',
    sessionID,
    part: { tokens: { input, output, reasoning: 0, cache: { read: 0, write: 0 } } },
  };
}

function hacerVeredicto(veredicto = 'APROBADO', extras = {}) {
  return {
    veredicto,
    criterios:
      extras.criterios ??
      [
        { id: 'C1', cumple: true, evidencia: 'ok C1' },
        { id: 'C2', cumple: true, evidencia: 'ok C2' },
        { id: 'C3', cumple: true, evidencia: 'ok C3' },
      ],
    hallazgos: extras.hallazgos ?? [],
    resumen: extras.resumen ?? 'Revision completada.',
  };
}

function pasoOpencodeImpl() {
  return {
    escribir: { 'src/app.js': 'ok\n' },
    salida: [eventoTexto('ses-i0', 'listo'), eventoPaso('ses-i0')],
  };
}

function pasoOpencodeVerif(veredicto) {
  return { salida: [eventoTexto('ses-v0', JSON.stringify(veredicto)), eventoPaso('ses-v0')] };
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

function correrCicloCupo(bloqueDir, env, pasos, extraEnv = {}) {
  const escenarioOpencode = path.join(env.raiz, 'opencode.json');
  fs.writeFileSync(escenarioOpencode, JSON.stringify(pasos, null, 2), 'utf8');
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [RUTA_CICLO, bloqueDir], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        CICLO_PROCESOS_CMD: 'ninguno',
        CICLO_AGY: RUTA_AGY_FALSO,
        AGY_FALSO_ESCENARIO: env.escenario,
        CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota-gemini.json'),
        CICLO_CUPO_NAN: path.join(env.raiz, 'sin-cupo-nan.json'),
        CICLO_OPENCODE: RUTA_OPENCODE_FALSO,
        OPENCODE_FALSO_ESCENARIO: escenarioOpencode,
        ...extraEnv,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c) => {
      stdout += c;
    });
    child.stderr.on('data', (c) => {
      stderr += c;
    });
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

function leerTextoArchivos(directorio) {
  if (!fs.existsSync(directorio)) return [];
  const textos = [];
  const recorrer = (dir) => {
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
      const completo = path.join(dir, entrada.name);
      if (entrada.isDirectory()) recorrer(completo);
      else if (entrada.isFile()) textos.push(fs.readFileSync(completo, 'utf8'));
    }
  };
  recorrer(directorio);
  return textos;
}

function escribirArchivoCupo(raiz, contenido) {
  const ruta = path.join(raiz, 'cupo-nan.json');
  fs.writeFileSync(ruta, JSON.stringify(contenido), 'utf8');
  return ruta;
}

// ---------------------------------------------------------------------------
// C6/C7/C8 E2E: una sola lectura, corrige, y la key no sale
// ---------------------------------------------------------------------------

describe('verificador cupo E2E C6/C7/C8', () => {
  const RESPALDO = {
    implementador: { motor: 'claude', modelo: 'opus@medium' },
    verificador: { motor: 'claude', modelo: 'sonnet@high' },
  };

  test('correccion no vuelve a leer el cupo; par principal en ambas rondas; key invisible', async (t) => {
    const pasos = [
      pasoOpencodeImpl(),
      pasoOpencodeVerif(
        hacerVeredicto('CAMBIOS', {
          criterios: [
            { id: 'C1', cumple: false, evidencia: 'falta C1' },
            { id: 'C2', cumple: true, evidencia: 'ok' },
            { id: 'C3', cumple: true, evidencia: 'ok' },
          ],
          hallazgos: [{ archivo: 'src/app.js', bloqueante: true, descripcion: 'falta la funcion' }],
        }),
      ),
      pasoOpencodeImpl(),
      pasoOpencodeVerif(hacerVeredicto('APROBADO')),
    ];
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO }, pasos });
    const servidor = await crearServidorCupo(t, (req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ totals: { by_model: [{ model: 'deepseek-v4-flash', total_tokens: 1 }, { model: 'glm5.3-flash', total_tokens: 1 }] }, data: [] }));
    });
    const rutaCupo = escribirArchivoCupo(env.raiz, {
      diaRenovacion: 6,
      margen: 0.05,
      modelos: { 'deepseek-v4-flash': 1000000000, 'glm5.3-flash': 500000000 },
    });
    const res = await correrCicloCupo(env.bloque, env, pasos, {
      CICLO_CUPO_NAN: rutaCupo,
      CICLO_NAN_URL: servidor.url,
      CICLO_AHORA_MS: String(Date.UTC(2026, 11, 7, 12, 0, 0)),
      NAN_API_KEY: KEY,
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.parUsado, 'principal');
    assert.equal(servidor.peticiones.length, 2, 'el cupo se lee una vez por periodo y una por hoy');
    assert.deepEqual(servidor.peticiones[0], {
      metodo: 'GET',
      url: '/v1/usage?start_date=2026-12-06',
      authorization: `Bearer ${KEY}`,
    });
    assert.deepEqual(servidor.peticiones[1], {
      metodo: 'GET',
      url: '/v1/usage?start_date=2026-12-07',
      authorization: `Bearer ${KEY}`,
    });
    assert.deepEqual(res.resultado.cupoNan, {
      periodoDesde: '2026-12-06',
      margen: 0.05,
      modelos: {
        'deepseek-v4-flash': {
          usados: 1,
          limite: 1000000000,
          restante: 1 - 1 / 1000000000,
          usadosHoy: 1,
          presupuestoDia: (1000000000 * 0.95) / 30,
          costoEstimado: 8000000,
          diasQueFaltan: 30,
        },
        'glm5.3-flash': {
          usados: 1,
          limite: 500000000,
          restante: 1 - 1 / 500000000,
          usadosHoy: 1,
          presupuestoDia: (500000000 * 0.95) / 30,
          costoEstimado: 4000000,
          diasQueFaltan: 30,
        },
      },
      usarRespaldo: false,
      motivo: '',
    });
    assert.ok(res.stderr.includes('uso el par principal: cupo NaN disponible'));
    // La key no sale por ningun lado.
    const fuentes = [
      res.stdout,
      res.stderr,
      JSON.stringify(res.resultado),
      ...leerTextoArchivos(path.join(env.bloque, 'logs')),
    ];
    for (const fuente of fuentes) assert.equal(fuente.includes(KEY), false);
  });
});

// ---------------------------------------------------------------------------
// C4 y C9: --presupuesto
// ---------------------------------------------------------------------------

describe('verificador cupo C4/C9 (--presupuesto)', () => {
  function abrirServidor(t, responder) {
    return crearServidorCupo(t, responder);
  }

  function escribirUsage(raiz) {
    const ruta = path.join(raiz, 'usage.json');
    fs.writeFileSync(
      ruta,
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
                    {
                      id: 'gemini-weekly',
                      window: 'weekly',
                      remaining_fraction: 0.5,
                      reset_time: new Date(Date.UTC(2026, 11, 6) + 4 * 86400000).toISOString(),
                    },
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
    return ruta;
  }

  function correrPresupuesto(raiz, extraEnv = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [RUTA_CICLO, '--presupuesto'],
        {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            CICLO_PROCESOS_CMD: 'ninguno',
            CICLO_AGY: RUTA_AGY_FALSO,
            AGY_FALSO_USAGE: escribirUsage(raiz),
            CICLO_ESTADO_CUOTA: path.join(raiz, 'estado', 'cuota-gemini.json'),
            CICLO_AHORA_MS: String(Date.UTC(2026, 11, 7, 12, 0, 0)),
            NAN_API_KEY: KEY,
            ...extraEnv,
          },
        },
      );
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (c) => {
        stdout += c;
      });
      child.stderr.on('data', (c) => {
        stderr += c;
      });
      child.on('error', reject);
      child.on('close', (status) => resolve({ status, stdout, stderr }));
    });
  }

  test('HTTP 401 con la key en el cuerpo deja el error exacto y la key no sale', async (t) => {
    const servidor = await abrirServidor(t, (req, res) => {
      res.writeHead(401, { 'Content-Type': 'text/plain' });
      res.end(`denegado ${KEY}`);
    });
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'v-pres-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const rutaCupo = escribirArchivoCupo(raiz, {
      diaRenovacion: 6,
      margen: 0.05,
      modelos: { 'deepseek-v4-flash': 1000000000, 'glm5.3-flash': 500000000 },
    });
    const res = await correrPresupuesto(raiz, { CICLO_CUPO_NAN: rutaCupo, CICLO_NAN_URL: servidor.url });
    assert.equal(res.status, 0, res.stderr);
    const salidaUno = JSON.parse(res.stdout);
    assert.deepEqual(salidaUno.cupoNan, { error: 'cupo NaN: la consulta respondio HTTP 401' });
    assert.equal(res.stdout.includes(KEY), false);
    assert.equal(res.stderr.includes(KEY), false);
    assert.equal(servidor.peticiones.length, 1, 'el cupo se consulta una sola vez');
  });

  test('en el dia de renovacion renueva apunta al mes siguiente', async (t) => {
    const servidor = await abrirServidor(t, (req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ totals: { by_model: [] }, data: [] }));
    });
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'v-pres-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const rutaCupo = escribirArchivoCupo(raiz, {
      diaRenovacion: 6,
      margen: 0.05,
      modelos: { 'deepseek-v4-flash': 1000000000, 'glm5.3-flash': 500000000 },
    });
    const res = await correrPresupuesto(raiz, {
      CICLO_CUPO_NAN: rutaCupo,
      CICLO_NAN_URL: servidor.url,
      CICLO_AHORA_MS: String(Date.UTC(2026, 11, 6, 12, 0, 0)),
    });
    assert.equal(res.status, 0, res.stderr);
    const salida = JSON.parse(res.stdout);
    assert.equal(salida.cupoNan.periodoDesde, '2026-12-06');
    assert.equal(salida.cupoNan.renueva, '2027-01-06');
    assert.deepEqual(Object.keys(salida.cupoNan.modelos).sort(), ['deepseek-v4-flash', 'glm5.3-flash']);
  });
});

// ---------------------------------------------------------------------------
// C10: opencode-falso auth export
// ---------------------------------------------------------------------------

describe('verificador cupo C10 (opencode-falso)', () => {
  test('imprime contenido no-JSON tal cual y no toca el indice ni los pasos', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'v-auth-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const escenario = path.join(raiz, 'escenario.json');
    fs.writeFileSync(escenario, JSON.stringify([{ salida: { status: 'SUCCESS' } }]), 'utf8');
    const contenido = 'no-soy-jason sk-literal-999';
    const res = spawnSync(
      process.execPath,
      [RUTA_OPENCODE_FALSO, 'auth', 'export', '--standalone'],
      {
        encoding: 'utf8',
        windowsHide: true,
        env: {
          OPENCODE_FALSO_ESCENARIO: escenario,
          OPENCODE_FALSO_AUTH: contenido,
          PATH: process.env.PATH,
        },
      },
    );
    assert.equal(res.status, 0);
    assert.equal(res.stdout, contenido);
    assert.equal(fs.existsSync(`${escenario}.n`), false);
    assert.deepEqual(leerJsonl(`${escenario}.auth.jsonl`)[0].argv, ['auth', 'export', '--standalone']);
  });
});
