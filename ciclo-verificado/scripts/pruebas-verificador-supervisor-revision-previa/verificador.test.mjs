// Pruebas del verificador de B6.2b: lo que las pruebas del implementador no ven.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CICLO = path.join(SCRIPTS, 'ciclo.mjs');
const AGY = path.join(SCRIPTS, 'pruebas', 'agy-falso.mjs');
const CLAUDE = path.join(SCRIPTS, 'pruebas', 'claude-falso.mjs');
const OPENCODE = path.join(SCRIPTS, 'pruebas', 'opencode-falso.mjs');
const ALLOW = ['command(regex:node verificar\\.mjs( [\\w ./:=,+*-]*)?)'];

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

function entorno(t, ciclo = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'vsup-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'T']);
  git(repo, ['config', 'user.email', 't@example.com']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'src', 'pasa.flag'), 'ok\n');
  fs.writeFileSync(path.join(repo, 'verificar.mjs'), "import fs from 'node:fs'; process.exitCode = fs.existsSync('src/pasa.flag') ? 0 : 1;\n");
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'inicial']);
  const bloque = path.join(raiz, 'bloques', 'b-v');
  fs.mkdirSync(bloque, { recursive: true });
  const cfg = {
    repo,
    implementador: 'gemini-4-hydrogen-high',
    verificador: 'gemini-4-neon-high',
    permitidos: ['src/**'],
    pruebasVerificador: 'tests/verif',
    comandoPrueba: 'node verificar.mjs tests/verif',
    ...ciclo,
  };
  // ciclo.json con CRLF y un caracter no ASCII para comprobar la copia exacta.
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), `${JSON.stringify(cfg, null, 2).replace(/\n/g, '\r\n')}\r\n`);
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\r\n\r\nHaz algo con acentos: ñ é.\r\n');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: uno.\n- C2: dos.\n');
  return { raiz, repo, bloque, fotoDir: path.join(bloque, 'supervisor', 'revision-previa') };
}

function jsonl(ruta) {
  return fs.existsSync(ruta) ? fs.readFileSync(ruta, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) : [];
}

function correr(env, { agy = [], claude = [], opencode = [], extraEnv = {} } = {}) {
  const e = { agy: path.join(env.raiz, 'a.json'), claude: path.join(env.raiz, 'c.json'), opencode: path.join(env.raiz, 'o.json') };
  fs.writeFileSync(e.agy, JSON.stringify(agy));
  fs.writeFileSync(e.claude, JSON.stringify(claude));
  fs.writeFileSync(e.opencode, JSON.stringify(opencode));
  const r = spawnSync(process.execPath, [CICLO, env.bloque], {
    cwd: env.raiz,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_AGY: AGY, AGY_FALSO_ESCENARIO: e.agy,
      CICLO_CLAUDE: CLAUDE, CLAUDE_FALSO_ESCENARIO: e.claude,
      CICLO_OPENCODE: OPENCODE, OPENCODE_FALSO_ESCENARIO: e.opencode,
      CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota.json'),
      CICLO_PROCESOS_CMD: 'ninguno',
      CICLO_CUPO_NAN: path.join(env.raiz, 'sin-cupo.json'),
      CLAUDE_CONFIG_DIR: path.join(env.raiz, 'claude-config'),
      CICLO_AGY_CONVERSACIONES: path.join(env.raiz, 'agy-conv'),
      ...extraEnv,
    },
  });
  const rp = path.join(env.bloque, 'resultado.json');
  return {
    status: r.status, stderr: r.stderr,
    resultado: fs.existsSync(rp) ? JSON.parse(fs.readFileSync(rp, 'utf8')) : null,
    agy: jsonl(`${e.agy}.llamadas.jsonl`), claude: jsonl(`${e.claude}.llamadas.jsonl`), opencode: jsonl(`${e.opencode}.llamadas.jsonl`),
  };
}

const vb = { veredicto: 'APROBADO', criterios: [{ id: 'C1', cumple: true, evidencia: 'e' }, { id: 'C2', cumple: true, evidencia: 'e' }], hallazgos: [], resumen: 'r' };
const sup = (extra = {}) => ({ salida: { type: 'result', subtype: 'success', is_error: false, result: '', session_id: 's', structured_output: { accion: 'continuar', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['ciclo.json'], ...extra }, usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 0.01 } });
const agyImpl = { escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } };
const agyVerif = { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: vb } };
const ocImpl = { escribir: { 'src/a.js': 'v0' }, salida: [{ type: 'step_start', sessionID: 'a' }, { type: 'text', part: { text: 'ok' } }, { type: 'step_finish', part: { tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0 } } } }] };
const ocVerif = { salida: [{ type: 'step_start', sessionID: 'b' }, { type: 'text', part: { text: JSON.stringify(vb) } }, { type: 'step_finish', part: { tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0 } } } }] };
const clImpl = { escribir: { 'src/a.js': 'v0' }, salida: { type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 'x', usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 0.01 } };
const clVerif = { salida: { type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 'y', usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 0.01, structured_output: vb } };

const primerPrompt = (llamada) => llamada.argv.find((a) => typeof a === 'string' && a.startsWith('[MODO EJECUTOR] Lee el archivo'));

describe('V: el prompt de la foto es el que recibe de verdad el implementador', () => {
  for (const [nombre, impl, verif, escenario] of [
    ['agy', 'gemini-4-hydrogen-high', 'gemini-4-neon-high', { agy: [agyImpl, agyVerif] }],
    ['opencode', { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' }, { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' }, { opencode: [ocImpl, ocVerif] }],
    ['claude', { motor: 'claude', modelo: 'sonnet', effort: 'high' }, { motor: 'claude', modelo: 'opus', effort: 'high' }, { claude: [sup(), clImpl, clVerif] }],
  ]) {
    test(`par ${nombre}: detalleEvento contiene el prompt del primer turno tal como lo recibio el motor`, (t) => {
      const env = entorno(t, { implementador: impl, verificador: verif, supervisor: {} });
      const esc = nombre === 'claude' ? escenario : { ...escenario, claude: [sup()] };
      const r = correr(env, esc);
      assert.equal(r.status, 0, r.stderr);
      const llamadas = r[nombre === 'claude' ? 'claude' : nombre];
      const real = nombre === 'claude' ? llamadas[1] : llamadas[0];
      const prompt = nombre === 'opencode' ? real.argv.find((a) => typeof a === 'string' && a.includes('Lee el archivo')) : primerPrompt(real);
      assert.ok(prompt, JSON.stringify(real.argv));
      const foto = JSON.parse(fs.readFileSync(path.join(env.fotoDir, 'foto.json'), 'utf8'));
      assert.ok(foto.detalleEvento.includes(prompt), `\nfoto: ${foto.detalleEvento}\nreal: ${prompt}`);
    });
  }
});

describe('V: copias exactas y agy-settings', () => {
  test('instruccion.md (CRLF y acentos), criterios.md y ciclo.json son copias byte a byte', (t) => {
    const env = entorno(t, { supervisor: {} });
    const r = correr(env, { agy: [agyImpl, agyVerif], claude: [sup()] });
    assert.equal(r.status, 0, r.stderr);
    for (const n of ['instruccion.md', 'criterios.md', 'ciclo.json']) {
      assert.ok(fs.readFileSync(path.join(env.fotoDir, n)).equals(fs.readFileSync(path.join(env.bloque, n))), n);
    }
  });

  test('agy-settings.json de la foto coincide con los ajustes que recibe agy en el turno', (t) => {
    const env = entorno(t, { supervisor: {}, permisosAgy: 'permisos.json' });
    fs.writeFileSync(path.join(env.bloque, 'permisos.json'), JSON.stringify({ toolPermission: 'request-review', permissions: { allow: ALLOW } }));
    const r = correr(env, { agy: [agyImpl, agyVerif], claude: [sup()] });
    assert.equal(r.status, 0, r.stderr);
    const foto = JSON.parse(fs.readFileSync(path.join(env.fotoDir, 'agy-settings.json'), 'utf8'));
    const visto = r.agy[0].ajustes ?? r.agy[0].settings;
    assert.ok(visto, JSON.stringify(Object.keys(r.agy[0])));
    assert.deepEqual(foto, typeof visto === 'string' ? JSON.parse(visto) : visto);
  });
});

describe('V: ruta mala escala antes del supervisor', () => {
  test('solo el verificador (opencode) con CICLO_OPENCODE inexistente escala y no llama al supervisor', (t) => {
    const env = entorno(t, { supervisor: {}, implementador: 'gemini-4-hydrogen-high', verificador: { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' } });
    const r = correr(env, { claude: [sup()], extraEnv: { CICLO_OPENCODE: path.join(env.raiz, 'no.mjs') } });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'OPENCODE_NO_DISPONIBLE');
    assert.equal(r.claude.length, 0);
    assert.equal(fs.existsSync(env.fotoDir), false);
  });

  test('par claude con CICLO_CLAUDE inexistente escala CLAUDE_NO_DISPONIBLE y no hay foto', (t) => {
    const env = entorno(t, { supervisor: {}, implementador: { motor: 'claude', modelo: 'sonnet' }, verificador: { motor: 'claude', modelo: 'opus' } });
    const r = correr(env, { extraEnv: { CICLO_CLAUDE: path.join(env.raiz, 'no.mjs') } });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'CLAUDE_NO_DISPONIBLE');
    assert.equal(fs.existsSync(env.fotoDir), false);
  });
});

describe('V: log y resultado', () => {
  test('continuar anota el log y avisar con causa de varias lineas queda exacta en el motivo', (t) => {
    const env = entorno(t, { supervisor: {} });
    const r = correr(env, { claude: [sup({ accion: 'avisar', tipoCausa: 'orquestador', causa: 'linea uno\nlinea dos: "x"' })], agy: [agyImpl, agyVerif] });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.motivo, 'revision previa: linea uno\nlinea dos: "x"');
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.agy.length, 0);
  });

  test('supervisor con ok pero tras avisar no deja turnos en el log de la carpeta logs', (t) => {
    const env = entorno(t, { supervisor: {} });
    const r = correr(env, { claude: [sup({ accion: 'avisar', tipoCausa: 'orquestador', causa: 'x' })], agy: [agyImpl, agyVerif] });
    assert.equal(r.status, 1, r.stderr);
    const logs = path.join(env.bloque, 'logs');
    const archivos = fs.existsSync(logs) ? fs.readdirSync(logs).filter((n) => /^r\d/.test(n)) : [];
    assert.deepEqual(archivos, []);
  });
});

describe('V: agy solo en el implementador', () => {
  test('implementador agy y verificador claude con permisosAgy: la foto trae agy-settings.json', (t) => {
    const env = entorno(t, { supervisor: {}, permisosAgy: 'permisos.json', verificador: { motor: 'claude', modelo: 'opus', effort: 'high' } });
    fs.writeFileSync(path.join(env.bloque, 'permisos.json'), JSON.stringify({ toolPermission: 'request-review', permissions: { allow: ALLOW } }));
    const r = correr(env, { agy: [agyImpl], claude: [sup(), clVerif] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(path.join(env.fotoDir, 'agy-settings.json')), true);
  });
});
