// Pruebas de la revision previa por codigo (B6.2a): lo que se revisa o arregla
// antes del primer turno, sin ningun modelo.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const RUTA_CICLO = path.join(DIR, 'ciclo.mjs');
const AGY_FALSO = path.join(DIR, 'pruebas', 'agy-falso.mjs');
const CLAUDE_FALSO = path.join(DIR, 'pruebas', 'claude-falso.mjs');

const COMANDO_SANO = 'node verificar.mjs tests/verif';
const ALLOW_SANO = ['command(regex:node verificar\\.mjs( [\\w ./:=,+*-]*)?)'];

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

function entorno(t, ciclo = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'revprev-'));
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
    comandoPrueba: COMANDO_SANO,
    maxCorrecciones: 2,
    timeoutMinutos: 60,
    ...ciclo,
  };
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(cfg));
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz algo.\n');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: uno.\n- C2: dos.\n');
  return { raiz, repo, bloque, ajustes: path.join(bloque, 'logs', 'agy-settings.json') };
}

function jsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs.readFileSync(ruta, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}

function correr(env, { agy = [], claude = [], extraEnv = {} } = {}) {
  const esc = path.join(env.raiz, 'agy.json');
  const escC = path.join(env.raiz, 'claude.json');
  fs.writeFileSync(esc, JSON.stringify(agy));
  fs.writeFileSync(escC, JSON.stringify(claude));
  const r = spawnSync(process.execPath, [RUTA_CICLO, env.bloque], {
    cwd: env.raiz,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_AGY: AGY_FALSO,
      AGY_FALSO_ESCENARIO: esc,
      CICLO_CLAUDE: CLAUDE_FALSO,
      CLAUDE_FALSO_ESCENARIO: escC,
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
    llamadas: jsonl(`${esc}.llamadas.jsonl`),
    claude: jsonl(`${escC}.llamadas.jsonl`),
  };
}

const veredicto = (tipo = 'APROBADO') => ({
  veredicto: tipo,
  criterios: [
    { id: 'C1', cumple: true, evidencia: 'e C1' },
    { id: 'C2', cumple: true, evidencia: 'e C2' },
  ],
  hallazgos: [],
  resumen: 'r',
});
const implAgy = () => ({ escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } });
const verifAgy = () => ({ salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: veredicto() } });
const verifClaude = () => ({
  salida: {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    session_id: 'sv',
    total_cost_usd: 0.1,
    usage: { input_tokens: 1, output_tokens: 1 },
    structured_output: veredicto(),
  },
});
const errorModelo = (modelo) => ({
  salida: {
    conversation_id: '',
    status: 'ERROR',
    response: '',
    error: `invalid model selection (--model "${modelo}" --effort ""): model ${modelo} is not recognized as a known model or custom model in settings`,
  },
});

function escribirPermisos(env, allow = ALLOW_SANO) {
  const ruta = path.join(env.bloque, 'permisos.json');
  fs.writeFileSync(ruta, JSON.stringify({ permissions: { allow } }));
  return ruta;
}

describe('agy puede leer la carpeta del bloque', () => {
  test('C1. con permisosAgy cada turno recibe las reglas del archivo y al final read_file de la carpeta', (t) => {
    const env = entorno(t, { permisosAgy: 'permisos.json' });
    const allow = ['z', ...ALLOW_SANO, 'a', 'z'];
    const ruta = escribirPermisos(env, allow);
    const antes = fs.readFileSync(ruta);
    const r = correr(env, { agy: [implAgy(), verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.llamadas.length, 2);
    const carpeta = env.bloque.split(path.sep).join('/');
    assert.equal(carpeta.endsWith('/'), false);
    for (const l of r.llamadas) {
      assert.deepStrictEqual(JSON.parse(l.ajustes), {
        toolPermission: 'request-review',
        permissions: { allow: [...allow, `read_file(${carpeta})`] },
      });
    }
    assert.deepStrictEqual(fs.readFileSync(ruta), antes);
  });

  test('C1. sin permisosAgy no se pasa --settings', (t) => {
    const env = entorno(t);
    const r = correr(env, { agy: [implAgy(), verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.llamadas.length, 2);
    for (const l of r.llamadas) assert.equal(l.argv.includes('--settings'), false);
    assert.equal(fs.existsSync(env.ajustes), false);
  });
});

describe('modelo de agy que no existe', () => {
  test('C2. en el implementador escala AGY_NO_DISPONIBLE sin mas turnos', (t) => {
    const env = entorno(t);
    const r = correr(env, { agy: [errorModelo('gemini-4-hydrogen-high'), implAgy(), verifAgy()] });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(
      r.resultado.motivo,
      'agy no reconoce el modelo gemini-4-hydrogen-high en el turno del implementador (r0)',
    );
    assert.equal(r.llamadas.length, 1);
  });

  test('C2. en el verificador escala AGY_NO_DISPONIBLE y no VEREDICTO_INVALIDO', (t) => {
    const env = entorno(t);
    const r = correr(env, { agy: [implAgy(), errorModelo('gemini-4-neon-high'), verifAgy()] });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(
      r.resultado.motivo,
      'agy no reconoce el modelo gemini-4-neon-high en el turno del verificador (r0)',
    );
    assert.equal(r.llamadas.length, 2);
  });

  test('C2. un ERROR con otro texto en el implementador sigue como hoy', (t) => {
    const env = entorno(t);
    const impl = { escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'ci', status: 'ERROR', error: 'otra cosa' } };
    const r = correr(env, { agy: [impl, verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.llamadas.length, 2);
  });

  test('C2. un status distinto de ERROR con ese texto no escala por modelo', (t) => {
    const env = entorno(t);
    const impl = {
      escribir: { 'src/a.js': 'v0' },
      salida: { conversation_id: 'ci', status: 'SUCCESS', error: 'invalid model selection (x)' },
    };
    const r = correr(env, { agy: [impl, verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
  });

  test('C2. un error que menciona el texto sin empezar con el no escala por modelo', (t) => {
    const env = entorno(t);
    const impl = {
      escribir: { 'src/a.js': 'v0' },
      salida: { conversation_id: 'ci', status: 'ERROR', error: 'fallo: invalid model selection (x)' },
    };
    const r = correr(env, { agy: [impl, verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
  });
});

describe('rutas de los motores antes del primer turno', () => {
  test('C3. CICLO_AGY inexistente escala AGY_NO_DISPONIBLE sin lanzar turnos', (t) => {
    const env = entorno(t);
    const inexistente = path.join(env.raiz, 'no-existe-agy.mjs');
    const r = correr(env, { agy: [implAgy(), verifAgy()], extraEnv: { CICLO_AGY: inexistente } });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(
      r.resultado.motivo,
      `no se pudo ejecutar agy: CICLO_AGY apunta a un archivo inexistente: ${inexistente}`,
    );
    assert.equal(r.llamadas.length, 0);
    assert.equal(r.resultado.consumo.length, 0);
  });

  test('C3. CICLO_CLAUDE inexistente en el verificador escala antes del turno del implementador', (t) => {
    const env = entorno(t, { verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' } });
    const inexistente = path.join(env.raiz, 'no-existe-claude.mjs');
    const r = correr(env, { agy: [implAgy()], claude: [verifClaude()], extraEnv: { CICLO_CLAUDE: inexistente } });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'CLAUDE_NO_DISPONIBLE');
    assert.equal(
      r.resultado.motivo,
      `no se pudo ejecutar claude: CICLO_CLAUDE apunta a un archivo inexistente: ${inexistente}`,
    );
    assert.equal(r.llamadas.length, 0);
    assert.equal(r.claude.length, 0);
  });

  test('C3. CICLO_OPENCODE inexistente en el verificador escala OPENCODE_NO_DISPONIBLE sin turnos', (t) => {
    const env = entorno(t, { verificador: { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' } });
    const inexistente = path.join(env.raiz, 'no-existe-opencode.mjs');
    const r = correr(env, { agy: [implAgy()], extraEnv: { CICLO_OPENCODE: inexistente } });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'OPENCODE_NO_DISPONIBLE');
    assert.equal(
      r.resultado.motivo,
      `no se pudo ejecutar opencode: CICLO_OPENCODE apunta a un archivo inexistente: ${inexistente}`,
    );
    assert.equal(r.llamadas.length, 0);
  });

  test('C3. CICLO_AGY, CICLO_CLAUDE y CICLO_OPENCODE apuntando a una carpeta escalan sin lanzar turnos', (t) => {
    const casos = [
      { motor: 'agy', variable: 'CICLO_AGY', codigo: 'AGY_NO_DISPONIBLE', ciclo: {}, nombre: 'carpeta-agy' },
      {
        motor: 'claude',
        variable: 'CICLO_CLAUDE',
        codigo: 'CLAUDE_NO_DISPONIBLE',
        ciclo: { verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' } },
        nombre: 'carpeta-claude',
      },
      {
        motor: 'opencode',
        variable: 'CICLO_OPENCODE',
        codigo: 'OPENCODE_NO_DISPONIBLE',
        ciclo: { verificador: { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' } },
        nombre: 'carpeta-opencode',
      },
      { motor: 'agy', variable: 'CICLO_AGY', codigo: 'AGY_NO_DISPONIBLE', ciclo: {}, nombre: 'carpeta-script.mjs' },
    ];
    for (const caso of casos) {
      const env = entorno(t, caso.ciclo);
      const carpeta = path.join(env.raiz, caso.nombre);
      fs.mkdirSync(carpeta);
      const r = correr(env, {
        agy: [implAgy(), verifAgy()],
        claude: [verifClaude()],
        extraEnv: { [caso.variable]: carpeta },
      });
      assert.equal(r.status, 1, `${caso.nombre}: ${r.stderr}`);
      assert.equal(r.resultado.estado, 'ESCALADO', caso.nombre);
      assert.equal(r.resultado.codigo, caso.codigo, caso.nombre);
      assert.equal(
        r.resultado.motivo,
        `no se pudo ejecutar ${caso.motor}: ${caso.variable} apunta a una carpeta, no a un archivo: ${carpeta}`,
        caso.nombre,
      );
      assert.equal(r.llamadas.length, 0, caso.nombre);
      assert.equal(r.claude.length, 0, caso.nombre);
      assert.equal(r.resultado.consumo.length, 0, caso.nombre);
    }
  });

  test('C3. con las dos rutas malas escala primero la del implementador', (t) => {
    const env = entorno(t, { verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' } });
    const r = correr(env, {
      extraEnv: {
        CICLO_AGY: path.join(env.raiz, 'no-existe-agy.mjs'),
        CICLO_CLAUDE: path.join(env.raiz, 'no-existe-claude.mjs'),
      },
    });
    assert.equal(r.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(r.llamadas.length + r.claude.length, 0);
  });

  test('C3. la ruta mala de un motor que no esta en el par no molesta', (t) => {
    const env = entorno(t);
    const r = correr(env, {
      agy: [implAgy(), verifAgy()],
      extraEnv: {
        CICLO_CLAUDE: path.join(env.raiz, 'no-existe-claude.mjs'),
        CICLO_OPENCODE: path.join(env.raiz, 'no-existe-opencode.mjs'),
      },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.llamadas.length, 2);
  });
});

describe('comandoPrueba no se revisa antes del primer turno', () => {
  test('C4. con verificador agy, un comandoPrueba sin la carpeta de pruebasVerificador lanza sus turnos', (t) => {
    const env = entorno(t, { comandoPrueba: 'node verificar.mjs' });
    const r = correr(env, { agy: [implAgy(), verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(r.llamadas.length, 2);
  });

  test('C4. con verificador claude, un comandoPrueba sin la carpeta de pruebasVerificador lanza sus turnos', (t) => {
    const env = entorno(t, {
      comandoPrueba: 'node verificar.mjs',
      verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
    });
    const r = correr(env, { agy: [implAgy()], claude: [verifClaude()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(r.llamadas.length, 1);
    assert.equal(r.claude.length, 1);
  });

  test('C4. con verificador agy y permisosAgy, un comandoPrueba que no pasa el allow lanza sus turnos', (t) => {
    const env = entorno(t, { permisosAgy: 'permisos.json' });
    escribirPermisos(env, ['command(node --test)']);
    const r = correr(env, { agy: [implAgy(), verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(r.llamadas.length, 2);
  });
});

describe('un bloque sano', () => {
  test('C5. con permisosAgy y comandoPrueba permitido arranca y termina igual', (t) => {
    const env = entorno(t, { permisosAgy: 'permisos.json' });
    escribirPermisos(env);
    const r = correr(env, { agy: [implAgy(), verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(r.llamadas.length, 2);
    assert.equal(Object.hasOwn(r.resultado, 'revisionPrevia'), false);
  });

  test('C5. sin permisosAgy y con verificador claude arranca y termina igual', (t) => {
    const env = entorno(t, { verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' } });
    const r = correr(env, { agy: [implAgy()], claude: [verifClaude()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(r.llamadas.length, 1);
    assert.equal(r.claude.length, 1);
  });
});
