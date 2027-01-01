// Pruebas del verificador de B6.2a: casos limite de la revision previa.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.resolve(DIR, '..');
const RUTA_CICLO = path.join(SCRIPTS, 'ciclo.mjs');
const AGY_FALSO = path.join(SCRIPTS, 'pruebas', 'agy-falso.mjs');
const CLAUDE_FALSO = path.join(SCRIPTS, 'pruebas', 'claude-falso.mjs');
const RAIZ_GIT = path.resolve(SCRIPTS, '..', '..');

const COMANDO = 'node verificar.mjs tests/verif';
const ALLOW = ['command(regex:node verificar\\.mjs( [\\w ./:=,+*-]*)?)'];

function git(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

function temporal(t, prefijo) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  return raiz;
}

function entorno(t, ciclo = {}) {
  const raiz = temporal(t, 'vrp-');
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
    comandoPrueba: COMANDO,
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

function correr(env, { agy = [], claude = [], extraEnv = {}, ciclo = RUTA_CICLO } = {}) {
  const esc = path.join(env.raiz, 'agy.json');
  const escC = path.join(env.raiz, 'claude.json');
  for (const r of [`${esc}.llamadas.jsonl`, `${escC}.llamadas.jsonl`, path.join(env.bloque, 'resultado.json')]) {
    fs.rmSync(r, { force: true });
  }
  fs.writeFileSync(esc, JSON.stringify(agy));
  fs.writeFileSync(escC, JSON.stringify(claude));
  const r = spawnSync(process.execPath, [ciclo, env.bloque], {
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

const veredicto = (tipo = 'APROBADO', cumple = true) => ({
  veredicto: tipo,
  criterios: [
    { id: 'C1', cumple, evidencia: 'e C1' },
    { id: 'C2', cumple: true, evidencia: 'e C2' },
  ],
  hallazgos: cumple ? [] : [{ archivo: 'src/a.js', bloqueante: true, descripcion: 'falta' }],
  resumen: 'r',
});
const implAgy = (v = 'v0') => ({ escribir: { 'src/a.js': v }, salida: { conversation_id: 'ci', status: 'SUCCESS' } });
const verifAgy = (tipo, cumple) => ({
  salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: veredicto(tipo, cumple) },
});
const claudeOk = (salidaExtra = {}) => ({
  escribir: { 'src/a.js': 'c0' },
  salida: {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    session_id: 'sc',
    total_cost_usd: 0.1,
    usage: { input_tokens: 1, output_tokens: 1 },
    ...salidaExtra,
  },
});
const verifClaude = () => {
  const p = claudeOk({ structured_output: veredicto() });
  delete p.escribir;
  return p;
};
const errorModelo = (modelo) => ({
  salida: {
    conversation_id: '',
    status: 'ERROR',
    response: '',
    error: `invalid model selection (--model "${modelo}" --effort ""): model ${modelo} is not recognized as a known model or custom model in settings`,
  },
});

function permisos(env, allow = ALLOW) {
  const ruta = path.join(env.bloque, 'permisos.json');
  fs.writeFileSync(ruta, JSON.stringify({ permissions: { allow } }));
  return ruta;
}


describe('V-C4 el script no revisa que comandoPrueba incluya pruebasVerificador', () => {
  test('no queda codigo de los chequeos de comandoPrueba en lib/ ni en ciclo.mjs', () => {
    const prohibido = /comandoIncluyeCarpeta|carpetaNormalizada|comandoPermitidoAgy|reglaCubreComando|problemasRevisionPrevia|escaladoRevisionPrevia/;
    const archivos = [path.join(SCRIPTS, 'ciclo.mjs')];
    for (const n of fs.readdirSync(path.join(SCRIPTS, 'lib'))) archivos.push(path.join(SCRIPTS, 'lib', n));
    for (const a of archivos) assert.equal(prohibido.test(fs.readFileSync(a, 'utf8')), false, a);
    const lib = fs.readFileSync(path.join(SCRIPTS, 'lib', 'revision-previa.mjs'), 'utf8');
    assert.equal(/pruebasVerificador|comandoPrueba|permisosAgy/.test(lib), false);
  });

  test('ningun documento de la skill menciona los chequeos', () => {
    const raizSkill = path.resolve(SCRIPTS, '..');
    const docs = [path.join(raizSkill, 'SKILL.md')];
    for (const n of fs.readdirSync(path.join(raizSkill, 'referencia'))) docs.push(path.join(raizSkill, 'referencia', n));
    for (const d of docs) {
      assert.equal(/comandoPermitidoAgy|problemasRevisionPrevia|escaladoRevisionPrevia|comandoIncluyeCarpeta/.test(fs.readFileSync(d, 'utf8')), false, d);
    }
  });

  test('con permisosAgy y verificador agy, un comandoPrueba permitido sin la carpeta corre sus turnos', (t) => {
    const env = entorno(t, { permisosAgy: 'permisos.json', comandoPrueba: 'node verificar.mjs' });
    permisos(env);
    const r = correr(env, { agy: [implAgy(), verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(r.llamadas.length, 2);
  });

  test('pruebasVerificador con ruta absoluta y comandoPrueba sin ella corre igual', (t) => {
    const env = entorno(t, { comandoPrueba: 'node verificar.mjs otra/cosa' });
    const ciclo = JSON.parse(fs.readFileSync(path.join(env.bloque, 'ciclo.json'), 'utf8'));
    ciclo.pruebasVerificador = path.join(env.repo, 'tests', 'verif');
    fs.writeFileSync(path.join(env.bloque, 'ciclo.json'), JSON.stringify(ciclo));
    const r = correr(env, { agy: [implAgy(), verifAgy()] });
    assert.equal(r.resultado.codigo, 'OK', r.stderr);
    assert.equal(r.llamadas.length, 2);
  });
});

describe('V-C2 modelo invalido en rondas posteriores', () => {
  test('el verificador en r1 escala con (r1) y sin mas turnos', (t) => {
    const env = entorno(t);
    const r = correr(env, {
      agy: [implAgy(), verifAgy('CAMBIOS', false), implAgy('v1'), errorModelo('gemini-4-neon-high'), verifAgy()],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(r.resultado.motivo, 'agy no reconoce el modelo gemini-4-neon-high en el turno del verificador (r1)');
    assert.equal(r.llamadas.length, 4);
  });

  test('el implementador en r1 escala con (r1)', (t) => {
    const env = entorno(t);
    const r = correr(env, {
      agy: [implAgy(), verifAgy('CAMBIOS', false), errorModelo('gemini-4-hydrogen-high'), verifAgy()],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(r.resultado.motivo, 'agy no reconoce el modelo gemini-4-hydrogen-high en el turno del implementador (r1)');
    assert.equal(r.llamadas.length, 3);
  });

  test('claude con un result que empieza con invalid model selection no escala AGY_NO_DISPONIBLE', (t) => {
    const env = entorno(t, { implementador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' } });
    const impl = claudeOk({ is_error: true, subtype: 'error', result: 'invalid model selection (x)' });
    const r = correr(env, { agy: [verifAgy()], claude: [impl] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(r.claude.length, 1);
    assert.equal(r.llamadas.length, 1);
  });
});

describe('V-C3 rutas segun el par elegido', () => {
  test('implementador claude y verificador agy con CICLO_AGY malo: claude no registra llamadas', (t) => {
    const env = entorno(t, { implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' } });
    const malo = path.join(env.raiz, 'no-agy.mjs');
    const r = correr(env, { agy: [verifAgy()], claude: [claudeOk()], extraEnv: { CICLO_AGY: malo } });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(r.resultado.motivo, `no se pudo ejecutar agy: CICLO_AGY apunta a un archivo inexistente: ${malo}`);
    assert.equal(r.claude.length, 0);
    assert.equal(r.llamadas.length, 0);
  });

  test('con el par de respaldo elegido (cupo NaN ilegible), un CICLO_AGY malo no molesta', (t) => {
    const env = entorno(t, {
      verificador: { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' },
      respaldo: {
        implementador: { motor: 'claude', modelo: 'opus@medium' },
        verificador: { motor: 'claude', modelo: 'sonnet@high' },
      },
    });
    const r = correr(env, {
      claude: [claudeOk(), verifClaude()],
      extraEnv: { CICLO_AGY: path.join(env.raiz, 'no-agy.mjs'), CICLO_OPENCODE: path.join(env.raiz, 'no-oc.mjs') },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.parUsado, 'respaldo');
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.claude.length, 2);
  });

  test('repetir el bloque con la ruta mala da el mismo escalado', (t) => {
    const env = entorno(t);
    const malo = path.join(env.raiz, 'no-agy.mjs');
    const a = correr(env, { agy: [implAgy(), verifAgy()], extraEnv: { CICLO_AGY: malo } });
    const b = correr(env, { agy: [implAgy(), verifAgy()], extraEnv: { CICLO_AGY: malo } });
    assert.equal(a.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(b.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(a.resultado.motivo, b.resultado.motivo);
  });
});

describe('V-C4 el script no revisa que comandoPrueba pase el allow del verificador agy', () => {
  test('una regla con texto antes de command( no impide lanzar los turnos', (t) => {
    const env = entorno(t, { permisosAgy: 'permisos.json' });
    permisos(env, [`x${ALLOW[0]}`]);
    const r = correr(env, { agy: [implAgy(), verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(r.llamadas.length, 2);
  });

  test('implementador claude y verificador agy con allow que no cubre: lanza los dos turnos', (t) => {
    const env = entorno(t, {
      permisosAgy: 'permisos.json',
      implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
    });
    permisos(env, ['command(node --test)']);
    const r = correr(env, { agy: [verifAgy()], claude: [claudeOk()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(r.claude.length, 1);
    assert.equal(r.llamadas.length, 1);
  });

  test('con allow que no cubre y ruta mala, escala por la ruta', (t) => {
    const env = entorno(t, { permisosAgy: 'permisos.json' });
    permisos(env, ['command(node --test)']);
    const malo = path.join(env.raiz, 'no.mjs');
    const r = correr(env, { agy: [implAgy(), verifAgy()], extraEnv: { CICLO_AGY: malo } });
    assert.equal(r.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(r.resultado.motivo, `no se pudo ejecutar agy: CICLO_AGY apunta a un archivo inexistente: ${malo}`);
  });

  test('ruta mala del implementador claude con allow que no cubre: CLAUDE_NO_DISPONIBLE sin turnos', (t) => {
    const env = entorno(t, {
      permisosAgy: 'permisos.json',
      implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
    });
    permisos(env, ['command(node --test)']);
    const malo = path.join(env.raiz, 'no-claude.mjs');
    const r = correr(env, { agy: [verifAgy()], extraEnv: { CICLO_CLAUDE: malo } });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'CLAUDE_NO_DISPONIBLE');
    assert.equal(r.resultado.motivo, `no se pudo ejecutar claude: CICLO_CLAUDE apunta a un archivo inexistente: ${malo}`);
    assert.equal(r.llamadas.length, 0);
  });

  test('un comandoPrueba con comillas que no pasa el allow lanza sus turnos', (t) => {
    const cmd = 'node verificar.mjs "tests/verif"';
    const env = entorno(t, { permisosAgy: 'permisos.json', comandoPrueba: cmd });
    permisos(env);
    const r = correr(env, { agy: [implAgy(), verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(r.llamadas.length, 2);
  });
});

describe('V-C8 un bloque sano termina igual que en HEAD', () => {
  function cicloDeHead(t) {
    const destino = temporal(t, 'vrp-head-');
    const lista = git(RAIZ_GIT, ['ls-tree', '-r', '--name-only', 'HEAD', 'ciclo-verificado/scripts']).toString('utf8');
    for (const rel of lista.split(/\r?\n/).filter(Boolean)) {
      if (!/^ciclo-verificado\/scripts\/(ciclo\.mjs|lib\/[^/]+)$/.test(rel)) continue;
      const destinoArchivo = path.join(destino, ...rel.split('/'));
      fs.mkdirSync(path.dirname(destinoArchivo), { recursive: true });
      fs.writeFileSync(destinoArchivo, git(RAIZ_GIT, ['show', `HEAD:${rel}`]));
    }
    for (const otra of ['plantillas', 'esquemas']) {
      const lista2 = git(RAIZ_GIT, ['ls-tree', '-r', '--name-only', 'HEAD', `ciclo-verificado/${otra}`]).toString('utf8');
      for (const rel of lista2.split(/\r?\n/).filter(Boolean)) {
        const destinoArchivo = path.join(destino, ...rel.split('/'));
        fs.mkdirSync(path.dirname(destinoArchivo), { recursive: true });
        fs.writeFileSync(destinoArchivo, git(RAIZ_GIT, ['show', `HEAD:${rel}`]));
      }
    }
    return path.join(destino, 'ciclo-verificado', 'scripts', 'ciclo.mjs');
  }

  function forma(valor) {
    if (Array.isArray(valor)) return valor.map(forma);
    if (valor && typeof valor === 'object') {
      return Object.fromEntries(Object.keys(valor).sort().map((k) => [k, forma(valor[k])]));
    }
    return typeof valor;
  }

  const casos = [
    { nombre: 'agy sin permisosAgy', ciclo: {}, permisos: false, esperado: { agy: 2, claude: 0 }, pasos: () => ({ agy: [implAgy(), verifAgy()] }) },
    { nombre: 'agy con permisosAgy', ciclo: { permisosAgy: 'permisos.json' }, permisos: true, esperado: { agy: 2, claude: 0 }, pasos: () => ({ agy: [implAgy(), verifAgy()] }) },
    {
      nombre: 'verificador claude',
      ciclo: { verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' } },
      permisos: false,
      esperado: { agy: 1, claude: 1 },
      pasos: () => ({ agy: [implAgy()], claude: [verifClaude()] }),
    },
    {
      nombre: 'agy con una correccion',
      ciclo: {},
      permisos: false,
      esperado: { agy: 4, claude: 0 },
      pasos: () => ({ agy: [implAgy(), verifAgy('CAMBIOS', false), implAgy('v1'), verifAgy()] }),
    },
  ];

  for (const caso of casos) {
    test(`mismos turnos, estado, codigo y forma de resultado.json: ${caso.nombre}`, (t) => {
      const head = cicloDeHead(t);
      const salidas = [];
      for (const ciclo of [head, RUTA_CICLO]) {
        const env = entorno(t, caso.ciclo);
        if (caso.permisos) permisos(env);
        salidas.push(correr(env, { ...caso.pasos(), ciclo }));
      }
      const [antes, ahora] = salidas;
      assert.equal(ahora.status, 0, ahora.stderr);
      assert.equal(ahora.resultado.estado, 'APROBADO');
      assert.equal(ahora.resultado.codigo, 'OK');
      assert.equal(ahora.llamadas.length, caso.esperado.agy);
      assert.equal(ahora.claude.length, caso.esperado.claude);
      assert.equal(ahora.status, antes.status, ahora.stderr);
      assert.equal(ahora.resultado.estado, antes.resultado.estado);
      assert.equal(ahora.resultado.codigo, antes.resultado.codigo);
      assert.equal(ahora.llamadas.length, antes.llamadas.length);
      assert.equal(ahora.claude.length, antes.claude.length);
      const sinHora = ({ horaInicio, ...resto }) => resto;
      assert.deepStrictEqual(forma(sinHora(ahora.resultado)), forma(sinHora(antes.resultado)));
      assert.equal(typeof ahora.resultado.horaInicio, 'string');
    });
  }
});

describe('V-C1 read_file de la carpeta del bloque', () => {
  test('el bloque pasado relativo y con / final da la carpeta absoluta sin / final, en todas las rondas', (t) => {
    const env = entorno(t, { permisosAgy: 'permisos.json' });
    permisos(env);
    const esc = path.join(env.raiz, 'agy.json');
    fs.writeFileSync(esc, JSON.stringify([implAgy(), verifAgy('CAMBIOS', false), implAgy('v1'), verifAgy()]));
    const r = spawnSync(process.execPath, [RUTA_CICLO, 'bloques/b1/'], {
      cwd: env.raiz,
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        CICLO_AGY: AGY_FALSO,
        AGY_FALSO_ESCENARIO: esc,
        CICLO_CLAUDE: CLAUDE_FALSO,
        CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota.json'),
        CICLO_PROCESOS_CMD: 'ninguno',
        CICLO_CUPO_NAN: path.join(env.raiz, 'sin-cupo-nan.json'),
        CLAUDE_CONFIG_DIR: path.join(env.raiz, 'claude-config'),
        CICLO_AGY_CONVERSACIONES: path.join(env.raiz, 'agy-conversaciones'),
      },
    });
    assert.equal(r.status, 0, r.stderr);
    const llamadas = jsonl(`${esc}.llamadas.jsonl`);
    assert.equal(llamadas.length, 4);
    const carpeta = env.bloque.split(path.sep).join('/');
    for (const l of llamadas) {
      const allow = JSON.parse(l.ajustes).permissions.allow;
      assert.deepStrictEqual(allow, [...ALLOW, `read_file(${carpeta})`]);
      assert.equal(allow.at(-1).endsWith('/)'), false);
      assert.equal(allow.at(-1).includes('\\'), false);
    }
  });
});

describe('V-C3 respaldo elegido con ruta mala de un motor del respaldo', () => {
  test('el respaldo claude con CICLO_CLAUDE malo escala CLAUDE_NO_DISPONIBLE sin turnos', (t) => {
    const env = entorno(t, {
      verificador: { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' },
      respaldo: {
        implementador: { motor: 'claude', modelo: 'opus@medium' },
        verificador: { motor: 'claude', modelo: 'sonnet@high' },
      },
    });
    const malo = path.join(env.raiz, 'no-claude.mjs');
    const r = correr(env, { claude: [claudeOk(), verifClaude()], extraEnv: { CICLO_CLAUDE: malo } });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.parUsado, 'respaldo');
    assert.equal(r.resultado.codigo, 'CLAUDE_NO_DISPONIBLE');
    assert.equal(r.resultado.motivo, `no se pudo ejecutar claude: CICLO_CLAUDE apunta a un archivo inexistente: ${malo}`);
    assert.equal(r.llamadas.length + r.claude.length, 0);
  });
});

describe('V-C2 otros bordes del modelo invalido', () => {
  test('con codigo de salida distinto de 0 tambien escala por modelo', (t) => {
    const env = entorno(t);
    const err = errorModelo('gemini-4-hydrogen-high');
    err.codigoSalida = 1;
    const r = correr(env, { agy: [err, implAgy(), verifAgy()] });
    assert.equal(r.resultado.codigo, 'AGY_NO_DISPONIBLE', r.stderr);
    assert.equal(r.resultado.motivo, 'agy no reconoce el modelo gemini-4-hydrogen-high en el turno del implementador (r0)');
    assert.equal(r.llamadas.length, 1);
  });

  test('un ERROR con otro texto en el verificador sigue como hoy (no AGY_NO_DISPONIBLE)', (t) => {
    const env = entorno(t);
    const r = correr(env, {
      agy: [implAgy(), { salida: { conversation_id: 'cv', status: 'ERROR', error: 'otra cosa' } }, verifAgy()],
    });
    assert.equal(r.resultado.codigo, 'OK', r.stderr);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.llamadas.length, 3);
  });

  test('el texto distingue mayusculas', (t) => {
    const env = entorno(t);
    const impl = { escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'ci', status: 'ERROR', error: 'Invalid model selection' } };
    const r = correr(env, { agy: [impl, verifAgy()] });
    assert.equal(r.resultado.codigo, 'OK', r.stderr);
  });
});
