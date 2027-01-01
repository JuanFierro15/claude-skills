// Pruebas del verificador de B6.2c (correcciones del PR #65): bordes de la
// foto que no se arma, el log de continuar, la validacion de supervisor y
// CICLO_* apuntando a una carpeta.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUTA_CICLO = path.join(DIR, 'ciclo.mjs');
const AGY_FALSO = path.join(DIR, 'pruebas', 'agy-falso.mjs');
const CLAUDE_FALSO = path.join(DIR, 'pruebas', 'claude-falso.mjs');
const OPENCODE_FALSO = path.join(DIR, 'pruebas', 'opencode-falso.mjs');

const MOTIVO_EFFORT = 'configuracion: supervisor.effort debe ser uno de low, medium, high, xhigh, max';
const MOTIVO_MODELO = 'configuracion: supervisor.modelo no puede empezar con -';

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

function entorno(t, ciclo = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr65-'));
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
  const bloque = path.join(raiz, 'bloques', 'b-pr65');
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
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz algo.\n', 'utf8');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: uno.\n- C2: dos.\n', 'utf8');
  return { raiz, repo, bloque };
}

function jsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs.readFileSync(ruta, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}

function correr(env, { agy = [], claude = [], opencode = [], extraEnv = {}, tag = '' } = {}) {
  const escAgy = path.join(env.raiz, `agy${tag}.json`);
  const escClaude = path.join(env.raiz, `claude${tag}.json`);
  const escOpencode = path.join(env.raiz, `opencode${tag}.json`);
  for (const f of [escAgy, escClaude, escOpencode]) fs.rmSync(`${f}.llamadas.jsonl`, { force: true });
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
      CLAUDE_CONFIG_DIR: path.join(env.raiz, 'claude-config'),
      CICLO_AGY_CONVERSACIONES: path.join(env.raiz, 'agy-conversaciones'),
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
    opencode: jsonl(`${escOpencode}.llamadas.jsonl`),
  };
}

const veredictoBloque = () => ({
  veredicto: 'APROBADO',
  criterios: [
    { id: 'C1', cumple: true, evidencia: 'e C1' },
    { id: 'C2', cumple: true, evidencia: 'e C2' },
  ],
  hallazgos: [],
  resumen: 'r',
});
const implAgy = () => ({ escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } });
const verifAgy = () => ({ salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: veredictoBloque() } });
const resultadoClaude = (extra = {}) => ({
  type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 's',
  total_cost_usd: 0.05, usage: { input_tokens: 10, output_tokens: 5 }, ...extra,
});
const implClaude = () => ({ escribir: { 'src/a.js': 'v0' }, salida: resultadoClaude() });
const verifClaude = () => ({ salida: resultadoClaude({ structured_output: veredictoBloque() }) });
const sup = (accion) => ({
  salida: resultadoClaude({
    result: '',
    session_id: 'sesion-sup',
    structured_output: { accion, tipoCausa: accion === 'continuar' ? 'ninguna' : 'contenido', causa: 'c', evidencia: ['criterios.md'] },
  }),
});

const lineas = (stderr) => stderr.split(/\r?\n/);

describe('VC1 foto que no se puede armar', () => {
  test('supervisor como archivo: mismos turnos que sin supervisor, falla exacta y la linea del log nombra el mensaje del error', (t) => {
    const sin = entorno(t, {});
    const rSin = correr(sin, { agy: [implAgy(), verifAgy()] });
    assert.equal(rSin.status, 0, rSin.stderr);

    const env = entorno(t, { supervisor: { modelo: 'sonnet', effort: 'high' } });
    fs.writeFileSync(path.join(env.bloque, 'supervisor'), 'archivo\n');
    const r = correr(env, { agy: [implAgy(), verifAgy()], claude: [sup('avisar')] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(r.agy.length, rSin.agy.length);
    assert.equal(r.agy.length, 2);
    assert.equal(r.claude.length, 0);
    assert.deepEqual(r.resultado.supervisor.llamadas, []);
    assert.equal(r.resultado.supervisor.fallas.length, 1);
    const falla = r.resultado.supervisor.fallas[0];
    assert.deepEqual(Object.keys(falla).sort(), ['evento', 'motivo', 'segundos']);
    assert.equal(falla.evento, 'revision-previa');
    assert.equal(falla.segundos, 0);
    // <mensaje del error> es err.message (codigo de node), no String(err) con "Error: ".
    assert.match(falla.motivo, /^no se pudo armar la foto: E[A-Z]+: /);
    assert.ok(falla.motivo.includes('supervisor'), falla.motivo);
    assert.ok(
      lineas(r.stderr).some((l) => l.endsWith(`supervisor: fallo en revision-previa: ${falla.motivo}`)),
      r.stderr,
    );
    assert.doesNotMatch(r.stderr, /ERROR_INTERNO/);
  });

  test('con par claude/claude el supervisor como archivo no gasta llamada de claude', (t) => {
    const env = entorno(t, {
      implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
      verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      supervisor: {},
    });
    fs.writeFileSync(path.join(env.bloque, 'supervisor'), 'archivo\n');
    const r = correr(env, { claude: [implClaude(), verifClaude()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.claude.length, 2);
    assert.equal(r.resultado.supervisor.fallas.length, 1);
    assert.equal(r.resultado.supervisor.fallas[0].segundos, 0);
  });

  test('repetir el bloque con el archivo todavia ahi vuelve a anotar una sola falla', (t) => {
    const env = entorno(t, { supervisor: {} });
    fs.writeFileSync(path.join(env.bloque, 'supervisor'), 'archivo\n');
    for (let i = 0; i < 2; i++) {
      const r = correr(env, { agy: [implAgy(), verifAgy()], tag: String(i) });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.resultado.estado, 'APROBADO');
      assert.equal(r.resultado.supervisor.fallas.length, 1);
      assert.equal(r.claude.length, 0);
    }
  });
});

describe('VC3 log de continuar', () => {
  test('la linea es exacta, sale una vez y no hay linea de fallo', (t) => {
    const env = entorno(t, { supervisor: {} });
    const r = correr(env, { agy: [implAgy(), verifAgy()], claude: [sup('continuar')] });
    assert.equal(r.status, 0, r.stderr);
    const hits = lineas(r.stderr).filter((l) => l.endsWith('supervisor: revision-previa -> continuar'));
    assert.equal(hits.length, 1, r.stderr);
    assert.doesNotMatch(r.stderr, /supervisor: fallo en revision-previa/);
    assert.equal(r.resultado.supervisor.fallas.length, 0);
    assert.equal(r.resultado.supervisor.llamadas.length, 1);
  });
});

describe('VC5 validacion de supervisor', () => {
  const casos = [
    ['medio', { effort: 'medio' }, MOTIVO_EFFORT],
    ['HIGH', { effort: 'HIGH' }, MOTIVO_EFFORT],
    ['alto', { effort: 'alto' }, MOTIVO_EFFORT],
    ['espacio antes', { effort: ' high' }, MOTIVO_EFFORT],
    ['espacio despues', { effort: 'max ' }, MOTIVO_EFFORT],
    ['-x', { modelo: '-x' }, MOTIVO_MODELO],
    ['--opcion', { modelo: '--opcion' }, MOTIVO_MODELO],
    ['- solo', { modelo: '-' }, MOTIVO_MODELO],
    ['modelo malo y effort malo: manda el modelo', { modelo: '-x', effort: 'medio' }, MOTIVO_MODELO],
    ['effort vacio sigue igual', { effort: '' }, 'configuracion: supervisor.effort debe ser texto no vacio'],
    ['effort numero sigue igual', { effort: 3 }, 'configuracion: supervisor.effort debe ser texto no vacio'],
    ['modelo vacio sigue igual', { modelo: '  ' }, 'configuracion: supervisor.modelo debe ser texto no vacio'],
    ['modelo no texto sigue igual', { modelo: ['-x'] }, 'configuracion: supervisor.modelo debe ser texto no vacio'],
    ['clave extra sigue igual', { modelo: '-x', otra: 1 }, 'configuracion: supervisor no acepta la clave otra'],
  ];
  for (const [nombre, valor, motivo] of casos) {
    test(`ERROR 2 sin lanzar nada: ${nombre}`, (t) => {
      const env = entorno(t, { supervisor: valor });
      const r = correr(env, { agy: [implAgy(), verifAgy()], claude: [sup('continuar')] });
      assert.equal(r.status, 2, r.stderr);
      assert.equal(r.resultado.estado, 'ERROR');
      assert.equal(r.resultado.motivo, motivo);
      assert.equal(r.agy.length, 0);
      assert.equal(r.claude.length, 0);
    });
  }

  test('modelo con - en el medio y los cinco effort se aceptan', (t) => {
    for (const effort of ['low', 'medium', 'high', 'xhigh', 'max']) {
      const env = entorno(t, { supervisor: { modelo: 'claude-sonnet-5-5', effort } });
      const r = correr(env, { agy: [implAgy(), verifAgy()], claude: [sup('continuar')] });
      assert.equal(r.status, 0, `${effort}: ${r.stderr}`);
      assert.equal(r.resultado.estado, 'APROBADO', effort);
      assert.equal(r.claude.length, 1, effort);
      assert.equal(r.resultado.supervisor.effort, effort);
      assert.equal(r.resultado.supervisor.modelo, 'claude-sonnet-5-5');
    }
  });
});

describe('VC6 CICLO_* apuntando a una carpeta', () => {
  test('CICLO_CLAUDE carpeta con implementador claude y supervisor: escala sin turnos ni supervisor', (t) => {
    const env = entorno(t, { implementador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' }, supervisor: {} });
    const carpeta = path.join(env.raiz, 'una carpeta');
    fs.mkdirSync(carpeta);
    const r = correr(env, { agy: [verifAgy()], claude: [sup('continuar'), implClaude()], extraEnv: { CICLO_CLAUDE: carpeta } });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'CLAUDE_NO_DISPONIBLE');
    assert.equal(r.resultado.motivo, `no se pudo ejecutar claude: CICLO_CLAUDE apunta a una carpeta, no a un archivo: ${carpeta}`);
    assert.equal(r.agy.length, 0);
    assert.equal(r.claude.length, 0);
    assert.equal(fs.existsSync(path.join(env.bloque, 'supervisor')), false);
  });

  test('ruta relativa a una carpeta con / final sale absoluta en el motivo (CICLO_OPENCODE del verificador)', (t) => {
    const env = entorno(t, { verificador: { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' } });
    fs.mkdirSync(path.join(env.raiz, 'oc'));
    const r = correr(env, { agy: [implAgy()], opencode: [], extraEnv: { CICLO_OPENCODE: 'oc/' } });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'OPENCODE_NO_DISPONIBLE');
    assert.equal(r.resultado.motivo, `no se pudo ejecutar opencode: CICLO_OPENCODE apunta a una carpeta, no a un archivo: ${path.join(env.raiz, 'oc')}`);
    assert.equal(r.agy.length, 0);
    assert.equal(r.opencode.length, 0);
  });

  test('una carpeta de un motor fuera del par no se revisa y el bloque termina APROBADO', (t) => {
    const env = entorno(t, {});
    fs.mkdirSync(path.join(env.raiz, 'oc'));
    const r = correr(env, { agy: [implAgy(), verifAgy()], extraEnv: { CICLO_OPENCODE: path.join(env.raiz, 'oc') } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.agy.length, 2);
  });

  test('CICLO_CLAUDE carpeta con par agy y supervisor: falla del supervisor, el ciclo sigue', (t) => {
    const env = entorno(t, { supervisor: {} });
    const carpeta = path.join(env.raiz, 'cl');
    fs.mkdirSync(carpeta);
    const r = correr(env, { agy: [implAgy(), verifAgy()], extraEnv: { CICLO_CLAUDE: carpeta } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.supervisor.fallas.length, 1);
    assert.match(r.resultado.supervisor.fallas[0].motivo, /CICLO_CLAUDE apunta a una carpeta, no a un archivo/);
    assert.equal(typeof r.resultado.supervisor.fallas[0].segundos, 'number');
  });

  test('archivo inexistente conserva el motivo de siempre y un archivo que existe funciona', (t) => {
    const env = entorno(t, {});
    const malo = path.join(env.raiz, 'no-existe.mjs');
    const r = correr(env, { agy: [implAgy(), verifAgy()], extraEnv: { CICLO_AGY: malo } });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(r.resultado.motivo, `no se pudo ejecutar agy: CICLO_AGY apunta a un archivo inexistente: ${malo}`);
    const env2 = entorno(t, {});
    const r2 = correr(env2, { agy: [implAgy(), verifAgy()] });
    assert.equal(r2.status, 0, r2.stderr);
    assert.equal(r2.resultado.estado, 'APROBADO');
  });
});
