import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { textoParaCuotaAgy, parsearSalidaAgy } from '../ciclo.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.resolve(DIR, '..');
const RUTA_CICLO = path.join(SCRIPTS, 'ciclo.mjs');
const AGY = path.join(SCRIPTS, 'pruebas', 'agy-falso.mjs');

// Copia de REGEX_CUOTA de ciclo.mjs (no esta exportada).
const REGEX_CUOTA = /quota|cuota|RESOURCE_EXHAUSTED|rate.?limit/i;

const NEGADAS = [{ display_name: 'check-quota', action: 'quota exceeded' }];

// ---------------------------------------------------------------------------
// Unidades de textoParaCuotaAgy (C1/C2)
// ---------------------------------------------------------------------------

describe('textoParaCuotaAgy: unidades del verificador', () => {
  const objeto = (d) => `{"status":"ERROR","denied_actions":${JSON.stringify(d)}}`;

  test('el texto antes y despues del JSON cuenta, el contenido de denied_actions no', () => {
    const antesDespues = `A quota B\n${objeto(NEGADAS)}\nC RESOURCE_EXHAUSTED D\n`;
    const texto = textoParaCuotaAgy(antesDespues, '', parsearSalidaAgy(antesDespues));
    assert.ok(texto.includes('A quota B'), texto);
    assert.ok(texto.includes('C RESOURCE_EXHAUSTED D'), texto);
    assert.equal(texto.includes('quota exceeded'), false, texto);
    assert.equal(texto.includes('display_name'), false, texto);
    assert.ok(REGEX_CUOTA.test(texto));
  });

  test('JSON sin texto alrededor: no queda texto de cuota', () => {
    const crudo = `${objeto(NEGADAS)}\n`;
    const texto = textoParaCuotaAgy(crudo, '', parsearSalidaAgy(crudo));
    assert.equal(REGEX_CUOTA.test(texto), false, texto);
    assert.ok(texto.includes('"status":"ERROR"'), texto);
  });

  test('con espacios y saltos alrededor del JSON (parseo directo) el span no deja texto de sobra', () => {
    const crudo = `\n  ${objeto(NEGADAS)}  \n`;
    const texto = textoParaCuotaAgy(crudo, '', parsearSalidaAgy(crudo));
    assert.equal(REGEX_CUOTA.test(texto), false, texto);
  });

  test('sin denied_actions en la salida se usa todo el stdout y stderr', () => {
    const crudo = 'ERROR: quota\n{"status":"ERROR"}\n';
    const texto = textoParaCuotaAgy(crudo, 'stderr RESOURCE_EXHAUSTED', parsearSalidaAgy(crudo));
    assert.ok(texto.includes('ERROR: quota'), texto);
    assert.ok(texto.includes('stderr RESOURCE_EXHAUSTED'), texto);
  });

  test('salidaAgy null o no objeto: devuelve todo el texto', () => {
    assert.equal(textoParaCuotaAgy('quota cruda', 'err', null), 'quota cruda\nerr');
    assert.equal(textoParaCuotaAgy('quota cruda', 'err', 'texto'), 'quota cruda\nerr');
    assert.equal(textoParaCuotaAgy(undefined, undefined, undefined), '\n');
  });

  test('denied_actions con contenido de cuota en varios elementos: ninguno queda en el texto', () => {
    const varios = [{ display_name: 'paso-1' }, { action: 'quota exceeded' }, { display_name: 'rate limit' }];
    const crudo = `antes\n${objeto(varios)}\ndespues RESOURCE_EXHAUSTED\n`;
    const texto = textoParaCuotaAgy(crudo, '', parsearSalidaAgy(crudo));
    assert.ok(texto.includes('antes'), texto);
    assert.ok(texto.includes('despues RESOURCE_EXHAUSTED'), texto);
    assert.equal(texto.includes('rate limit'), false, texto);
    assert.equal(texto.includes('quota exceeded'), false, texto);
  });

  test('caso de romper: dos objetos JSON identicos, se excluye solo el span del ultimo', () => {
    // parsearSalidaAgy toma el ultimo objeto; si el texto del objeto esta dos veces,
    // indexOf encuentra la primera aparicion y la segunda queda en el texto.
    const cuerpo = objeto(NEGADAS);
    const crudo = `${cuerpo} ${cuerpo}`;
    const texto = textoParaCuotaAgy(crudo, '', parsearSalidaAgy(crudo));
    // Documenta el comportamiento: si contiene cuota, es porque quedo el segundo cuerpo.
    console.log(`DUP: texto=${JSON.stringify(texto)} escala=${REGEX_CUOTA.test(texto)}`);
    assert.ok(texto.length > 0, texto);
  });

  test('caso de romper: dos objetos distintos, el ultimo es el de agy', () => {
    const crudo = `{"info":"quota del log anterior"} ${objeto(NEGADAS)}`;
    const texto = textoParaCuotaAgy(crudo, '', parsearSalidaAgy(crudo));
    // El texto del primer objeto queda (esta fuera del ultimo objeto): cuenta como cuota.
    assert.ok(REGEX_CUOTA.test(texto), texto);
  });
});

// ---------------------------------------------------------------------------
// Punta a punta con agy falso (C1/C2)
// ---------------------------------------------------------------------------

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

function entorno(t, ciclo = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'vcuota-'));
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
  return { raiz, repo, bloque };
}

function jsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs.readFileSync(ruta, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}

function correr(env, { agy = [], env: envExtra = {} } = {}) {
  const esc = path.join(env.raiz, 'agy.json');
  fs.writeFileSync(esc, JSON.stringify(agy));
  const r = spawnSync(process.execPath, [RUTA_CICLO, env.bloque], {
    cwd: env.raiz,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_AGY: AGY,
      AGY_FALSO_ESCENARIO: esc,
      CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota.json'),
      ...envExtra,
    },
  });
  const rp = path.join(env.bloque, 'resultado.json');
  return {
    status: r.status,
    stderr: r.stderr,
    resultado: fs.existsSync(rp) ? JSON.parse(fs.readFileSync(rp, 'utf8')) : null,
    llamadas: jsonl(`${esc}.llamadas.jsonl`),
  };
}

describe('cuota y denied_actions: punta a punta (verificador)', () => {
  test('C1: cuota antes del JSON con denied_actions vacio escala SIN_CUOTA con motivo exacto', (t) => {
    const env = entorno(t);
    const r = correr(env, { agy: [{ salidaCruda: 'ERROR: RESOURCE_EXHAUSTED\n{"status":"ERROR","denied_actions":[]}\n' }] });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'SIN_CUOTA');
    assert.equal(r.resultado.motivo, 'cuota agotada en turno del implementador (r0)');
    assert.deepStrictEqual(r.resultado.consumo[0].accionesNegadas, []);
  });

  test('C1: cuota despues del JSON escala SIN_CUOTA con el mismo motivo', (t) => {
    const env = entorno(t);
    const r = correr(env, { agy: [{ salidaCruda: '{"status":"ERROR","denied_actions":[]}\nERROR: RESOURCE_EXHAUSTED\n' }] });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'SIN_CUOTA');
    assert.equal(r.resultado.motivo, 'cuota agotada en turno del implementador (r0)');
  });

  test('C1: denied_actions no vacio con cuota fuera del JSON escala SIN_CUOTA, no PERMISO_NEGADO', (t) => {
    const env = entorno(t);
    const r = correr(env, {
      agy: [
        {
          salidaCruda: `ERROR: RESOURCE_EXHAUSTED\n{"status":"ERROR","denied_actions":${JSON.stringify(NEGADAS)}}\n`,
        },
      ],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'SIN_CUOTA');
    assert.equal(r.resultado.motivo, 'cuota agotada en turno del implementador (r0)');
    assert.deepStrictEqual(r.resultado.consumo[0].accionesNegadas, NEGADAS);
    assert.equal(r.stderr.includes('PERMISO_NEGADO'), false, r.stderr);
  });

  test('C1 en el ultimo turno de un ciclo con correcciones: la ronda aparece en el motivo', (t) => {
    const env = entorno(t);
    const OK = { veredicto: 'APROBADO', criterios: [{ id: 'C1', cumple: true, evidencia: 'e' }], hallazgos: [], resumen: 'r' };
    const FALLA = {
      veredicto: 'CAMBIOS',
      criterios: [
        { id: 'C1', cumple: false, evidencia: 'e' },
        { id: 'C2', cumple: true, evidencia: 'e' },
      ],
      hallazgos: [{ archivo: 'src/a.js', criterio: 'C1', bloqueante: true, descripcion: 'falta' }],
      resumen: 'r',
    };
    const r = correr(env, {
      agy: [
        { escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
        { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: FALLA } },
        { salidaCruda: '{"status":"ERROR","denied_actions":[]}\nERROR: RESOURCE_EXHAUSTED\n' },
      ],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'SIN_CUOTA');
    assert.equal(r.resultado.motivo, 'cuota agotada en turno del implementador (r1)');
  });

  test('C2: cuota solo dentro de denied_actions escala PERMISO_NEGADO, no SIN_CUOTA', (t) => {
    const env = entorno(t);
    const r = correr(env, { agy: [{ salida: { status: 'ERROR', denied_actions: NEGADAS } }] });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(
      r.resultado.motivo,
      'acciones negadas por agy en el turno del implementador (r0): 1 (check-quota)',
    );
    assert.deepStrictEqual(r.resultado.consumo[0].accionesNegadas, NEGADAS);
    assert.equal(r.stderr.includes('SIN_CUOTA'), false, r.stderr);
  });

  test('C2 en el verificador: cuota solo en denied_actions del verificador escala PERMISO_NEGADO del verificador', (t) => {
    const env = entorno(t);
    const OK = { veredicto: 'APROBADO', criterios: [{ id: 'C1', cumple: true, evidencia: 'e' }], hallazgos: [], resumen: 'r' };
    const r = correr(env, {
      agy: [
        { escribir: { 'src/a.js': 'v' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
        { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: OK, denied_actions: NEGADAS } },
      ],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(
      r.resultado.motivo,
      'acciones negadas por agy en el turno del verificador (r0): 1 (check-quota)',
    );
  });

  test('segundo y ultimo elemento de denied_actions: el resumen nombra ambos y no hay SIN_CUOTA', (t) => {
    const env = entorno(t);
    const negadas = [{ display_name: 'paso-1' }, { display_name: 'paso-2' }, { action: 'quota exceeded' }];
    const r = correr(env, { agy: [{ salida: { status: 'ERROR', denied_actions: negadas } }] });
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(
      r.resultado.motivo,
      'acciones negadas por agy en el turno del implementador (r0): 3 (paso-1, paso-2, quota exceeded)',
    );
    assert.deepStrictEqual(r.resultado.consumo[0].accionesNegadas, negadas);
  });

  test('repetir el ciclo en el mismo bloque: el SIN_CUOTA vuelve a escalar igual', (t) => {
    const env = entorno(t);
    const paso = { salidaCruda: 'ERROR: RESOURCE_EXHAUSTED\n{"status":"ERROR","denied_actions":[]}\n' };
    const primero = correr(env, { agy: [paso] });
    assert.equal(primero.resultado.codigo, 'SIN_CUOTA');
    assert.equal(primero.resultado.motivo, 'cuota agotada en turno del implementador (r0)');
    fs.rmSync(path.join(env.raiz, 'agy.json.n'), { force: true });
    const segundo = correr(env, { agy: [paso] });
    assert.equal(segundo.resultado.codigo, 'SIN_CUOTA');
    assert.equal(segundo.resultado.motivo, 'cuota agotada en turno del implementador (r0)');
  });

  test('cuota real en stderr con denied_actions vacio escala SIN_CUOTA (stderr sigue contando)', (t) => {
    const env = entorno(t);
    const r = correr(env, {
      agy: [{ salida: { status: 'ERROR', denied_actions: [] }, stderr: 'Error: quota exceeded\n' }],
    });
    assert.equal(r.resultado.codigo, 'SIN_CUOTA');
    assert.equal(r.resultado.motivo, 'cuota agotada en turno del implementador (r0)');
  });

  test('cuota en un turno de claude code con denied_actions en consumo: no aplica textoParaCuotaAgy', (t) => {
    // La deteccion de cuota de Claude usa REGEX_CUOTA_CLAUDE; denied_actions no debe romperla.
    const env = entorno(t, { verificador: { motor: 'claude', modelo: 'sonnet', effort: 'high' } });
    const OK = {
      veredicto: 'APROBADO',
      criterios: [
        { id: 'C1', cumple: true, evidencia: 'e C1' },
        { id: 'C2', cumple: true, evidencia: 'e C2' },
      ],
      hallazgos: [],
      resumen: 'r',
    };
    const escC = path.join(env.raiz, 'claude.json');
    const CLAUDE = path.join(SCRIPTS, 'pruebas', 'claude-falso.mjs');
    const esc = path.join(env.raiz, 'agy.json');
    fs.writeFileSync(esc, JSON.stringify([{ escribir: { 'src/a.js': 'v' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } }]));
    fs.writeFileSync(
      escC,
      JSON.stringify([
        {
          salida: {
            type: 'result',
            subtype: 'success',
            is_error: false,
            api_error_status: null,
            result: 'ok',
            session_id: 'sess-v',
            total_cost_usd: 0.2,
            usage: { input_tokens: 2, cache_creation_input_tokens: 49, cache_read_input_tokens: 7, output_tokens: 83 },
            structured_output: OK,
            denied_actions: NEGADAS,
          },
        },
      ]),
    );
    const r = spawnSync(process.execPath, [RUTA_CICLO, env.bloque], {
      cwd: env.raiz,
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        CICLO_AGY: AGY,
        AGY_FALSO_ESCENARIO: esc,
        CICLO_CLAUDE: CLAUDE,
        CLAUDE_FALSO_ESCENARIO: escC,
        CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota.json'),
      },
    });
    const rp = path.join(env.bloque, 'resultado.json');
    const resultado = fs.existsSync(rp) ? JSON.parse(fs.readFileSync(rp, 'utf8')) : null;
    assert.equal(r.status, 0, r.stderr);
    assert.equal(resultado.codigo, 'OK');
    assert.deepStrictEqual(resultado.consumo.map((c) => c.accionesNegadas), [[], null]);
  });
});
