// Pruebas del verificador para el issue 69: valores limite y ramas de la eleccion del par.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const falso = (n) => path.join(SCRIPTS, 'pruebas', n);
const IMPL = { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' };
const VERIF = { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' };
const RV = { motor: 'claude', modelo: 'sonnet', effort: 'high' };
const RESPALDO = { implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' }, verificador: RV };
const APROBADO = {
  veredicto: 'APROBADO',
  criterios: [{ id: 'C1', cumple: true, evidencia: 'ok' }],
  hallazgos: [],
  resumen: 'ok',
};
const ocImpl = {
  escribir: { 'src/app.js': 'ok\n' },
  salida: [
    { type: 'text', sessionID: 'i', part: { type: 'text', text: 'listo' } },
    { type: 'step_finish', sessionID: 'i', part: { tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } } } },
  ],
};
const ocVerif = {
  salida: [
    { type: 'text', sessionID: 'v', part: { type: 'text', text: JSON.stringify(APROBADO) } },
    { type: 'step_finish', sessionID: 'v', part: { tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } } } },
  ],
};
const salidaClaude = (extra) => ({
  type: 'result', subtype: 'success', is_error: false, session_id: 's', result: 'ok',
  usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 0, ...extra,
});
const clImpl = { escribir: { 'src/app.js': 'ok\n' }, salida: salidaClaude({}) };
const clVerif = { salida: salidaClaude({ structured_output: APROBADO }) };

async function correr(t, { ciclo, usados, opencode, claude, margen = 0.5, limites }) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-rv-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  const bloque = path.join(raiz, 'bloques', 'b');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(bloque, { recursive: true });
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore', windowsHide: true });
  git('init');
  fs.writeFileSync(path.join(repo, 'src', 'base.js'), 'export const v = 1;\n');
  git('add', '-A');
  git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-m', 'i');
  const json = (ruta, datos) => fs.writeFileSync(ruta, JSON.stringify(datos));
  json(path.join(bloque, 'ciclo.json'), {
    repo, permitidos: ['src/**'], pruebasVerificador: 'tests/verif', comandoPrueba: 'node -e 0',
    maxCorrecciones: 1, timeoutMinutos: 10, ...ciclo,
  });
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nImplementa.\n');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: algo.');
  const escOc = path.join(raiz, 'oc.json');
  const escCl = path.join(raiz, 'cl.json');
  json(escOc, opencode ?? []);
  json(escCl, claude ?? []);
  const cupo = path.join(raiz, 'cupo.json');
  json(cupo, { diaRenovacion: 6, margen, modelos: limites ?? { 'deepseek-v4-flash': 1000, 'glm5.3-flash': 1000 } });
  const servidor = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ totals: { by_model: Object.entries(usados).map(([model, total_tokens]) => ({ model, total_tokens })) } }));
  });
  await new Promise((listo) => servidor.listen(0, '127.0.0.1', listo));
  t.after(() => { servidor.closeAllConnections(); servidor.close(); });
  let stderr = '';
  const status = await new Promise((listo) => {
    const hijo = spawn(process.execPath, [path.join(SCRIPTS, 'ciclo.mjs'), bloque], {
      windowsHide: true,
      env: {
        ...process.env,
        CICLO_AGY: falso('agy-falso.mjs'),
        AGY_FALSO_ESCENARIO: path.join(raiz, 'agy.json'),
        CICLO_OPENCODE: falso('opencode-falso.mjs'),
        OPENCODE_FALSO_ESCENARIO: escOc,
        CICLO_CLAUDE: falso('claude-falso.mjs'),
        CLAUDE_FALSO_ESCENARIO: escCl,
        CICLO_ESTADO_CUOTA: path.join(raiz, 'estado', 'cuota.json'),
        CICLO_PROCESOS_CMD: 'ninguno',
        CICLO_AGY_CONVERSACIONES: path.join(raiz, 'conv'),
        CLAUDE_CONFIG_DIR: path.join(raiz, 'claude-config'),
        CICLO_CUPO_NAN: cupo,
        CICLO_NAN_URL: `http://127.0.0.1:${servidor.address().port}`,
        NAN_API_KEY: 'sk-prueba',
      },
    });
    hijo.stderr.on('data', (d) => (stderr += d));
    hijo.stdout.resume();
    hijo.on('close', listo);
  });
  const resultado = JSON.parse(fs.readFileSync(path.join(bloque, 'resultado.json'), 'utf8'));
  return { status, stderr, resultado };
}

describe('verificador issue 69', () => {
  const ciclo = { implementador: IMPL, verificador: VERIF, respaldo: RESPALDO, respaldoVerificador: RV };

  test('verificador con restante igual al margen: par principal', async (t) => {
    const r = await correr(t, { ciclo, usados: { 'deepseek-v4-flash': 0, 'glm5.3-flash': 500 }, opencode: [ocImpl, ocVerif] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.parUsado, 'principal');
    assert.equal(r.resultado.cupoNan.modelos['glm5.3-flash'].restante, 0.5);
  });

  test('implementador con restante igual al margen y verificador bajo: solo cambia el verificador', async (t) => {
    const r = await correr(t, {
      ciclo,
      usados: { 'deepseek-v4-flash': 500, 'glm5.3-flash': 501 },
      opencode: [ocImpl],
      claude: [clVerif],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.parUsado, 'respaldoVerificador');
    assert.equal(r.resultado.cupoNan.modelos['deepseek-v4-flash'].restante, 0.5);
  });

  test('cupo agotado del todo (restante negativo) en el verificador', async (t) => {
    const r = await correr(t, {
      ciclo,
      usados: { 'deepseek-v4-flash': 0, 'glm5.3-flash': 5000 },
      opencode: [ocImpl],
      claude: [clVerif],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.parUsado, 'respaldoVerificador');
  });

  test('falta el limite del implementador: respaldo entero', async (t) => {
    const r = await correr(t, {
      ciclo,
      usados: { 'glm5.3-flash': 999 },
      limites: { 'glm5.3-flash': 1000 },
      claude: [clImpl, clVerif],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.parUsado, 'respaldo');
  });

  test("implementador opencode de otro proveedor con el mismo id no cuenta como NaN", async (t) => {
    const r = await correr(t, {
      ciclo: { ...ciclo, implementador: { motor: "opencode", modelo: "abc/glm5.3-flash" } },
      usados: { "glm5.3-flash": 999 },
      opencode: [ocImpl],
      claude: [clVerif],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.parUsado, "respaldoVerificador");
  });

  test("implementador claude con modelo que empieza por nan/ no cuenta como NaN", async (t) => {
    const r = await correr(t, {
      ciclo: { ...ciclo, implementador: { motor: "claude", modelo: "nan/glm5.3-flash" } },
      usados: { "glm5.3-flash": 999 },
      claude: [clImpl, clVerif],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.parUsado, "respaldoVerificador");
  });
});
