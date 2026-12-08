// Verificacion independiente del bloque f3-ruta-motor.
// Comprueba los criterios C1 a C8 con casos de ruptura extra (valores limite,
// segundo y ultimo elemento, repeticion, otros motores). C9 (mutaciones) se
// hace con copias del archivo en la carpeta del bloque; C11 es la suite completa.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';

import { resolverComando } from '../ciclo.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DIR_SCRIPTS = path.join(DIR, '..');
const RUTA_CICLO = path.join(DIR_SCRIPTS, 'ciclo.mjs');
const RUTA_AGY_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'agy-falso.mjs');
const RUTA_CLAUDE_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'claude-falso.mjs');
const RUTA_OPENCODE_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'opencode-falso.mjs');

const CRITERIOS_BASE = [
  '- C1: Crea la funcion principal.',
  '- C2: Valida entrada vacia.',
  '- C3: Pasa el comando de prueba.',
].join('\n');
const VERIF_CLAUDE = { motor: 'claude', modelo: 'sonnet', effort: 'high' };
const ROL_OPENCODE_IMPL = { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' };
const ROL_OPENCODE_VERIF = { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' };

// ---------------------------------------------------------------------------
// Ayudantes (copias fieles de los de ciclo.test.mjs)
// ---------------------------------------------------------------------------

function gitEn(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function crearEntorno(t, opciones = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-verif-f3-'));
  t.after(() => {
    fs.rmSync(raiz, { recursive: true, force: true });
  });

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
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nImplementa el bloque.\n', 'utf8');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), CRITERIOS_BASE, 'utf8');

  const escenario = path.join(raiz, 'escenario.json');
  if (opciones.pasos) {
    fs.writeFileSync(escenario, JSON.stringify(opciones.pasos, null, 2), 'utf8');
  }

  return { raiz, repo, bloque, escenario };
}

function ejecutarCiclo(bloqueDir, escenarioPath, extraEnv = {}, { cwd } = {}) {
  const res = spawnSync(process.execPath, [RUTA_CICLO, bloqueDir], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_AGY: RUTA_AGY_FALSO,
      AGY_FALSO_ESCENARIO: escenarioPath,
      CICLO_ESTADO_CUOTA: path.join(path.dirname(escenarioPath), 'estado', 'cuota-gemini.json'),
      CICLO_PROCESOS_CMD: 'ninguno',
      CICLO_CUPO_NAN: path.join(path.dirname(escenarioPath), 'sin-cupo-nan.json'),
      ...extraEnv,
    },
  });

  const stdoutJson = res.stdout.trim() ? JSON.parse(res.stdout) : null;
  const resultadoPath = path.join(bloqueDir, 'resultado.json');
  const resultadoArchivo = fs.existsSync(resultadoPath)
    ? JSON.parse(fs.readFileSync(resultadoPath, 'utf8'))
    : null;
  const llamadasPath = `${escenarioPath}.llamadas.jsonl`;
  const llamadas = fs.existsSync(llamadasPath)
    ? fs
        .readFileSync(llamadasPath, 'utf8')
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

  return {
    status: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
    stdoutJson,
    resultado: resultadoArchivo,
    llamadas,
  };
}

function hacerVeredicto(veredicto = 'APROBADO', extras = {}) {
  return {
    veredicto,
    criterios: extras.criterios ?? [
      { id: 'C1', cumple: true, evidencia: 'Ejecutado ok' },
      { id: 'C2', cumple: true, evidencia: 'Valida vacio' },
      { id: 'C3', cumple: true, evidencia: 'Prueba pasa' },
    ],
    hallazgos: extras.hallazgos ?? [],
    resumen: extras.resumen ?? 'Revision completada.',
  };
}

function salidaClaude({ session = 'sess-v', structured, result = 'ok', error = false } = {}) {
  return {
    type: 'result',
    subtype: error ? 'error_during_execution' : 'success',
    is_error: error,
    result,
    session_id: session,
    total_cost_usd: 0.2,
    usage: { input_tokens: 2, cache_creation_input_tokens: 4, cache_read_input_tokens: 7, output_tokens: 83 },
    ...(structured ? { structured_output: structured } : {}),
  };
}

function pasoImpl(archivo = 'src/app.js', contenido = 'ok\n', conv = 'ci-1') {
  return { escribir: { [archivo]: contenido }, salida: { conversation_id: conv, status: 'SUCCESS' } };
}

function pasoVerifAgy(veredicto, conv = 'cv-1') {
  return { salida: { conversation_id: conv, status: 'SUCCESS', structured_output: veredicto } };
}

const pasoClaudeImpl = (contenido = 'ok\n') => ({
  escribir: { 'src/app.js': contenido },
  salida: salidaClaude({ session: 'sess-i' }),
});
const pasoClaudeVerif = (veredicto = hacerVeredicto('APROBADO')) => ({
  salida: salidaClaude({ structured: veredicto }),
});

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
function pasoOpencodeImpl({ session = 'ses-i0', archivo = 'src/app.js', contenido = 'ok\n' } = {}) {
  return {
    escribir: { [archivo]: contenido },
    salida: [eventoTexto(session, 'listo'), eventoPaso(session)],
  };
}
function pasoOpencodeVerif(veredicto, { session = 'ses-v0' } = {}) {
  return { salida: [eventoTexto(session, JSON.stringify(veredicto)), eventoPaso(session)] };
}

const cicloOpencode = () => ({ implementador: ROL_OPENCODE_IMPL, verificador: ROL_OPENCODE_VERIF });

function correrMixto(env, { claude, extraEnv = {}, cwd } = {}) {
  const escenarioClaude = path.join(env.raiz, 'claude.json');
  if (claude) fs.writeFileSync(escenarioClaude, JSON.stringify(claude, null, 2), 'utf8');
  const res = ejecutarCiclo(
    env.bloque,
    env.escenario,
    { CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: escenarioClaude, ...extraEnv },
    { cwd },
  );
  return { ...res, llamadasClaude: leerJsonl(`${escenarioClaude}.llamadas.jsonl`) };
}

function correrOpencode(env, { opencode, extraEnv = {}, cwd } = {}) {
  const escenarioOpencode = path.join(env.raiz, 'opencode.json');
  if (opencode !== undefined) fs.writeFileSync(escenarioOpencode, JSON.stringify(opencode, null, 2), 'utf8');
  const res = ejecutarCiclo(
    env.bloque,
    env.escenario,
    { CICLO_OPENCODE: RUTA_OPENCODE_FALSO, OPENCODE_FALSO_ESCENARIO: escenarioOpencode, ...extraEnv },
    { cwd },
  );
  return { ...res, llamadasOpencode: leerJsonl(`${escenarioOpencode}.llamadas.jsonl`) };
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

// Deja el agente falso en <raiz>/lanzamiento-<nombre>/herramientas y devuelve
// la carpeta y la ruta relativa con la que se invoca desde ahi.
function prepararLanzamiento(env, nombre, rutaFalso, separador = path.sep) {
  const carpeta = path.join(env.raiz, `lanzamiento-${nombre}`);
  const relativa = ['herramientas', path.basename(rutaFalso)].join(separador);
  const destino = path.join(carpeta, 'herramientas', path.basename(rutaFalso));
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.copyFileSync(rutaFalso, destino);
  return { carpeta, relativa };
}

const rutaLogTurno = (env, logBase, extension = '.err') =>
  path.join(env.bloque, 'logs', `${logBase}${extension}`);

function motivoSinSalida({ motor, codigo = 1, rol, ronda, linea, rutaLog }) {
  return `${motor} termino con codigo ${codigo}, sin salida y sin cambios, en el turno del ${rol} (r${ronda}): ${linea}. Log: ${rutaLog}`;
}

function conVariableEntorno(nombre, valor, fn) {
  const previo = process.env[nombre];
  if (valor === undefined) delete process.env[nombre];
  else process.env[nombre] = valor;
  try {
    return fn();
  } finally {
    if (previo === undefined) delete process.env[nombre];
    else process.env[nombre] = previo;
  }
}

// ---------------------------------------------------------------------------
// C1: rutas relativas contra la carpeta de lanzamiento, punta a punta
// ---------------------------------------------------------------------------

describe('verif f3 C1: rutas relativas de los motores contra la carpeta de lanzamiento', () => {
  test('C1 agy: relativa con barras del sistema corre el falso desde el repo y aprueba', (t) => {
    const env = crearEntorno(t, { pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    const { carpeta, relativa } = prepararLanzamiento(env, 'agy', RUTA_AGY_FALSO);
    const res = ejecutarCiclo(env.bloque, env.escenario, { CICLO_AGY: relativa }, { cwd: carpeta });

    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadas.length, 2);
    assert.equal(res.llamadas[0].cwd, env.repo);
    assert.equal(res.llamadas[1].cwd, env.repo);
    assert.equal(fs.existsSync(path.join(env.repo, 'herramientas')), false);
  });

  test('C1 claude: relativa con barras invertidas corre el par de Claude Code y aprueba', (t) => {
    const env = crearEntorno(t, {
      ciclo: { implementador: { motor: 'claude', modelo: 'opus' }, verificador: VERIF_CLAUDE },
    });
    const { carpeta, relativa } = prepararLanzamiento(env, 'claude', RUTA_CLAUDE_FALSO, '\\');
    const res = correrMixto(
      env,
      { claude: [pasoClaudeImpl(), pasoClaudeVerif(hacerVeredicto('APROBADO'))], extraEnv: { CICLO_CLAUDE: relativa }, cwd: carpeta },
    );

    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadasClaude.length, 2);
    assert.equal(res.llamadasClaude[0].cwd, env.repo);
  });

  test('C1 opencode: relativa con barras invertidas corre el par de OpenCode y aprueba', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode() });
    const { carpeta, relativa } = prepararLanzamiento(env, 'opencode', RUTA_OPENCODE_FALSO, '\\');
    const res = correrOpencode(
      env,
      {
        opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
        extraEnv: { CICLO_OPENCODE: relativa },
        cwd: carpeta,
      },
    );

    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadasOpencode.length, 2);
    assert.equal(res.llamadasOpencode[0].cwd, env.repo);
  });

  test('C1 agy: la relativa sigue funcionando en la ronda de correccion (ultimo turno)', (t) => {
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: [
        { id: 'C1', cumple: true, evidencia: 'ok' },
        { id: 'C2', cumple: false, evidencia: 'no' },
        { id: 'C3', cumple: true, evidencia: 'ok' },
      ],
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falla C2' }],
    });
    const env = crearEntorno(t, {
      pasos: [pasoImpl('src/app.js', 'v0'), pasoVerifAgy(r0), pasoImpl('src/app.js', 'v1'), pasoVerifAgy(hacerVeredicto('APROBADO'))],
    });
    const { carpeta, relativa } = prepararLanzamiento(env, 'r1', RUTA_AGY_FALSO, '/');
    const res = ejecutarCiclo(env.bloque, env.escenario, { CICLO_AGY: relativa }, { cwd: carpeta });

    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.correcciones, 1);
    assert.equal(res.llamadas.length, 4);
    assert.equal(res.llamadas[3].cwd, env.repo);
  });
});

// ---------------------------------------------------------------------------
// C2: relativa que solo existe en el repo escala sin llamar al agente
// ---------------------------------------------------------------------------

describe('verif f3 C2: relativa solo dentro del repo escala NO_DISPONIBLE sin llamadas', () => {
  for (const [motor, variable, claveLlamadas] of [
    ['agy', 'CICLO_AGY', 'llamadas'],
    ['claude', 'CICLO_CLAUDE', 'llamadasClaude'],
    ['opencode', 'CICLO_OPENCODE', 'llamadasOpencode'],
  ]) {
    test(`C2 ${motor}: motivo exacto con la ruta absoluta de la carpeta de lanzamiento`, (t) => {
      const ciclo =
        motor === 'claude'
          ? { implementador: { motor: 'claude', modelo: 'opus' }, verificador: VERIF_CLAUDE }
          : motor === 'opencode'
            ? cicloOpencode()
            : {};
      const env = crearEntorno(t, { ciclo });
      const relativa = path.join('herramientas', `${motor}-falso.mjs`);
      const dentroDelRepo = path.join(env.repo, relativa);
      fs.mkdirSync(path.dirname(dentroDelRepo), { recursive: true });
      fs.copyFileSync(
        motor === 'agy' ? RUTA_AGY_FALSO : motor === 'claude' ? RUTA_CLAUDE_FALSO : RUTA_OPENCODE_FALSO,
        dentroDelRepo,
      );
      const carpeta = path.join(env.raiz, `lanzamiento-sin-${motor}`);
      fs.mkdirSync(carpeta, { recursive: true });

      const res =
        motor === 'agy'
          ? ejecutarCiclo(env.bloque, env.escenario, { [variable]: relativa }, { cwd: carpeta })
          : motor === 'claude'
            ? correrMixto(env, { extraEnv: { [variable]: relativa }, cwd: carpeta })
            : correrOpencode(env, { extraEnv: { [variable]: relativa }, cwd: carpeta });

      assert.equal(res.status, 1);
      assert.equal(res.resultado.estado, 'ESCALADO');
      assert.equal(res.resultado.codigo, `${motor.toUpperCase()}_NO_DISPONIBLE`);
      assert.equal(
        res.resultado.motivo,
        `no se pudo ejecutar ${motor}: ${variable} apunta a un archivo inexistente: ${path.resolve(carpeta, relativa)}`,
      );
      assert.equal(res[claveLlamadas].length, 0);
    });
  }

  test('C2 agy: la ruta absoluta del motivo resuelve segmentos punto (./x/../x)', (t) => {
    const env = crearEntorno(t, {});
    const relativa = './herramientas/../otra/agy-falso.mjs';
    const carpeta = path.join(env.raiz, 'lanzamiento-punto');
    fs.mkdirSync(carpeta, { recursive: true });

    const res = ejecutarCiclo(env.bloque, env.escenario, { CICLO_AGY: relativa }, { cwd: carpeta });

    assert.equal(res.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      `no se pudo ejecutar agy: CICLO_AGY apunta a un archivo inexistente: ${path.resolve(carpeta, relativa)}`,
    );
    assert.equal(res.llamadas.length, 0);
  });
});

// ---------------------------------------------------------------------------
// C3: resolverComando unitaria
// ---------------------------------------------------------------------------

describe('verif f3 C3: resolverComando', () => {
  test('C3 scripts .mjs/.js/.cjs relativos existentes: cmd = process.execPath y args[0] = ruta absoluta', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-verif-resolver-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));

    for (const extension of ['mjs', 'js', 'cjs', 'MJS']) {
      const script = path.join(raiz, `motor-${extension}.${extension.toLowerCase()}`);
      fs.writeFileSync(script, 'console.log("ok");\n', 'utf8');
      const relativa = path.relative(process.cwd(), script);
      const r = conVariableEntorno('CICLO_AGY', relativa, () => resolverComando('CICLO_AGY', 'agy', ['-p', 'hola']));
      assert.equal(r.ok, true, extension);
      assert.equal(r.cmd, process.execPath, extension);
      assert.equal(r.args[0], script, extension);
      assert.deepEqual(r.args.slice(1), ['-p', 'hola'], extension);
    }
  });

  test('C3 script relativo con segmentos punto y barras invertidas se resuelve a la absoluta', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-verif-resolver-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const script = path.join(raiz, 'sub', 'motor.mjs');
    fs.mkdirSync(path.dirname(script), { recursive: true });
    fs.writeFileSync(script, 'ok\n', 'utf8');
    const relativa = `.${path.sep}${path.relative(process.cwd(), script)}`;

    const r = conVariableEntorno('CICLO_AGY', relativa, () => resolverComando('CICLO_AGY', 'agy', []));
    assert.equal(r.ok, true);
    assert.equal(r.args[0], script);
  });

  test('C3 ejecutable relativo con barras: cmd = ruta absoluta, sin prefijo de node', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-verif-resolver-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const ejecutable = path.join(raiz, 'sub', 'dir', 'motor.exe');
    fs.mkdirSync(path.dirname(ejecutable), { recursive: true });
    fs.writeFileSync(ejecutable, 'binario\n', 'utf8');
    const relativa = path.relative(process.cwd(), ejecutable);

    const r = conVariableEntorno('CICLO_AGY', relativa, () => resolverComando('CICLO_AGY', 'agy', ['-p']));
    assert.deepEqual(r, { ok: true, cmd: ejecutable, args: ['-p'] });

    // Sin extension y con barras tambien cuenta como ejecutable.
    const bin = path.join(raiz, 'bin-sin-ext');
    fs.writeFileSync(bin, 'x\n', 'utf8');
    const relativaBin = path.relative(process.cwd(), bin);
    const rBin = conVariableEntorno('CICLO_AGY', relativaBin, () => resolverComando('CICLO_AGY', 'agy', []));
    assert.equal(rBin.cmd, bin);
  });

  test('C3 nombre suelto queda intacto aunque exista un archivo con ese nombre en el cwd', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-verif-resolver-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    // Un archivo suelto en la carpeta de lanzamiento: el nombre sigue sin tocar
    // (lo busca el PATH), y un .js suelto no se confunde con script.
    fs.writeFileSync(path.join(raiz, 'agente.exe'), 'x\n', 'utf8');
    fs.writeFileSync(path.join(raiz, 'suelto.js'), 'x\n', 'utf8');
    const cwdPrevio = process.cwd();
    process.chdir(raiz);
    try {
      assert.deepEqual(conVariableEntorno('CICLO_AGY', 'agy', () => resolverComando('CICLO_AGY', 'agy', ['-p'])), {
        ok: true,
        cmd: 'agy',
        args: ['-p'],
      });
      assert.deepEqual(conVariableEntorno('CICLO_AGY', 'agente.exe', () => resolverComando('CICLO_AGY', 'agy', [])), {
        ok: true,
        cmd: 'agente.exe',
        args: [],
      });
      // Un .js suelto termina en .js, asi que se resuelve a la absoluta y corre
      // con node (igual que un .js relativo con barras).
      assert.deepEqual(conVariableEntorno('CICLO_AGY', 'suelto.js', () => resolverComando('CICLO_AGY', 'agy', [])), {
        ok: true,
        cmd: process.execPath,
        args: [path.join(raiz, 'suelto.js')],
      });
    } finally {
      process.chdir(cwdPrevio);
    }
  });

  test('C3 sin la variable: comando por defecto con los mismos args', () => {
    assert.deepEqual(conVariableEntorno('CICLO_CLAUDE', undefined, () => resolverComando('CICLO_CLAUDE', 'claude', ['-p', 'x'])), {
      ok: true,
      cmd: 'claude',
      args: ['-p', 'x'],
    });
    assert.deepEqual(conVariableEntorno('CICLO_AGY', '', () => resolverComando('CICLO_AGY', 'agy', [])), {
      ok: true,
      cmd: 'agy',
      args: [],
    });
  });

  test('C3 ruta relativa inexistente (script y ejecutable): ok false con la ruta absoluta', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-verif-resolver-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const inexistenteScript = path.join(raiz, 'no-existe.mjs');
    const relativaScript = path.relative(process.cwd(), inexistenteScript);
    assert.deepEqual(
      conVariableEntorno('CICLO_AGY', relativaScript, () => resolverComando('CICLO_AGY', 'agy', [])),
      { ok: false, motivo: `CICLO_AGY apunta a un archivo inexistente: ${inexistenteScript}` },
    );

    const inexistenteExe = path.join(raiz, 'sub', 'no-existe.exe');
    const relativaExe = path.relative(process.cwd(), inexistenteExe);
    assert.deepEqual(
      conVariableEntorno('CICLO_AGY', relativaExe, () => resolverComando('CICLO_AGY', 'agy', [])),
      { ok: false, motivo: `CICLO_AGY apunta a un archivo inexistente: ${inexistenteExe}` },
    );
  });

  test('C3 script absoluto existente usa la absoluta tal cual', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-verif-resolver-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const script = path.join(raiz, 'absoluto.mjs');
    fs.writeFileSync(script, 'ok\n', 'utf8');

    const r = conVariableEntorno('CICLO_AGY', script, () => resolverComando('CICLO_AGY', 'agy', ['-p']));
    assert.deepEqual(r, { ok: true, cmd: process.execPath, args: [script, '-p'] });
  });
});

// ---------------------------------------------------------------------------
// C4: turno del implementador muerto sin salida y sin cambios
// ---------------------------------------------------------------------------

describe('verif f3 C4: implementador muerto sin salida y sin cambios escala NO_DISPONIBLE', () => {
  test('C4 agy: codigo 1, motivo exacto, 1 sola llamada y el log trae el stderr', (t) => {
    const stderr = "Error: Cannot find module 'X'\n";
    const env = crearEntorno(t, { pasos: [{ codigoSalida: 1, stderr }] });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'agy',
        rol: 'implementador',
        ronda: 0,
        linea: "Error: Cannot find module 'X'",
        rutaLog: rutaLogTurno(env, 'r0-implementador'),
      }),
    );
    assert.equal(res.llamadas.length, 1);
    assert.equal(fs.readFileSync(rutaLogTurno(env, 'r0-implementador'), 'utf8'), stderr);
  });

  test('C4 agy: codigo 2 (no solo 1) tambien escala con el codigo en el motivo', (t) => {
    const env = crearEntorno(t, { pasos: [{ codigoSalida: 2, stderr: "Error: Cannot find module 'Y'\n" }] });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'agy',
        codigo: 2,
        rol: 'implementador',
        ronda: 0,
        linea: "Error: Cannot find module 'Y'",
        rutaLog: rutaLogTurno(env, 'r0-implementador'),
      }),
    );
    assert.equal(res.llamadas.length, 1);
  });

  test('C4 agy: con dos lineas que dicen error elige la primera, no la ultima', (t) => {
    const env = crearEntorno(t, {
      pasos: [{ codigoSalida: 1, stderr: 'Error: primera causa\nerror: segunda causa\n' }],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.ok(res.resultado.motivo.includes(': Error: primera causa. Log:'), res.resultado.motivo);
  });

  test('C4 claude: codigo 1 sin JSON escala CLAUDE_NO_DISPONIBLE sin verificador', (t) => {
    const env = crearEntorno(t, {
      ciclo: { implementador: { motor: 'claude', modelo: 'opus' }, verificador: VERIF_CLAUDE },
    });
    const res = correrMixto(env, { claude: [{ codigoSalida: 1, stderr: "Error: Cannot find module 'X'\n" }] });

    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'CLAUDE_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'claude',
        rol: 'implementador',
        ronda: 0,
        linea: "Error: Cannot find module 'X'",
        rutaLog: rutaLogTurno(env, 'r0-implementador'),
      }),
    );
    assert.equal(res.llamadasClaude.length, 1);
  });

  test('C4 opencode: texto plano sin eventos JSON tambien cuenta como sin salida', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode() });
    const res = correrOpencode(env, {
      opencode: [{ salidaCruda: 'salida de texto sin eventos', codigoSalida: 1, stderr: "Error: Cannot find module 'X'\n" }],
    });

    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'OPENCODE_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'opencode',
        rol: 'implementador',
        ronda: 0,
        linea: "Error: Cannot find module 'X'",
        rutaLog: rutaLogTurno(env, 'r0-implementador'),
      }),
    );
    assert.equal(res.llamadasOpencode.length, 1);
  });
});

// ---------------------------------------------------------------------------
// C5: turno del verificador muerto escala en ese turno, sin reintento
// ---------------------------------------------------------------------------

describe('verif f3 C5: verificador muerto escala en ese turno sin reintento', () => {
  test('C5 agy: 2 llamadas en total, motivo del verificador y log r0-verificador.err', (t) => {
    const env = crearEntorno(t, {
      pasos: [pasoImpl('src/app.js', 'ok\n'), { codigoSalida: 1, stderr: 'Error: murio el verificador\n' }],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'agy',
        rol: 'verificador',
        ronda: 0,
        linea: 'Error: murio el verificador',
        rutaLog: rutaLogTurno(env, 'r0-verificador'),
      }),
    );
    assert.equal(res.llamadas.length, 2);
    assert.equal(res.llamadas[0].cwd, env.repo);
    assert.ok(fs.existsSync(rutaLogTurno(env, 'r0-verificador')));
    assert.equal(fs.existsSync(rutaLogTurno(env, 'r0-verificador-reintento', '.err')), false);
    assert.equal(fs.existsSync(rutaLogTurno(env, 'r0-verificador-reintento', '.json')), false);
  });

  test('C5 opencode: verificador muerto escala OPENCODE_NO_DISPONIBLE con 2 llamadas', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [pasoImpl()] });
    const res = correrOpencode(env, {
      opencode: [pasoOpencodeImpl(), { codigoSalida: 1, stderr: 'Error: murio el verificador opencode\n' }],
    });

    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'OPENCODE_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'opencode',
        rol: 'verificador',
        ronda: 0,
        linea: 'Error: murio el verificador opencode',
        rutaLog: rutaLogTurno(env, 'r0-verificador'),
      }),
    );
    assert.equal(res.llamadasOpencode.length, 2);
  });
});

// ---------------------------------------------------------------------------
// C6: linea del error del stderr
// ---------------------------------------------------------------------------

describe('verif f3 C6: linea del error extraida del stderr', () => {
  test('C6 primera linea con "error" (mayusculas incluidas), aunque haya mas lineas', (t) => {
    const env = crearEntorno(t, {
      pasos: [{ codigoSalida: 1, stderr: '  arrancando  \r\n  ERROR: fallo de red  \r\nultima linea\n' }],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'agy',
        rol: 'implementador',
        ronda: 0,
        linea: 'ERROR: fallo de red',
        rutaLog: rutaLogTurno(env, 'r0-implementador'),
      }),
    );
  });

  test('C6 sin ninguna linea con "error" toma la ultima linea no vacia', (t) => {
    const env = crearEntorno(t, { pasos: [{ codigoSalida: 1, stderr: 'uno\ndos\n\n   \n' }] });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.ok(
      res.resultado.motivo.includes(': dos. Log:'),
      res.resultado.motivo,
    );
  });

  test('C6 stderr vacio: texto "sin stderr", log .json y sin .err', (t) => {
    const env = crearEntorno(t, { pasos: [{ codigoSalida: 1 }] });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'agy',
        rol: 'implementador',
        ronda: 0,
        linea: 'sin stderr',
        rutaLog: rutaLogTurno(env, 'r0-implementador', '.json'),
      }),
    );
    assert.ok(fs.existsSync(rutaLogTurno(env, 'r0-implementador', '.json')));
    assert.equal(fs.existsSync(rutaLogTurno(env, 'r0-implementador', '.err')), false);
  });

  test('C6 valor limite: 300 caracteres queda entera y 301 se corta a 300', (t) => {
    const linea300 = `error${'x'.repeat(295)}`;
    const linea301 = `ERROR: ${'y'.repeat(294)}`;
    assert.equal(linea300.length, 300);
    assert.equal(linea301.length, 301);

    const env300 = crearEntorno(t, { pasos: [{ codigoSalida: 1, stderr: `${linea300}\n` }] });
    const res300 = ejecutarCiclo(env300.bloque, env300.escenario);
    assert.ok(res300.resultado.motivo.includes(`: ${linea300}. Log:`), res300.resultado.motivo);

    const env301 = crearEntorno(t, { pasos: [{ codigoSalida: 1, stderr: `${linea301}\n` }] });
    const res301 = ejecutarCiclo(env301.bloque, env301.escenario);
    assert.ok(res301.resultado.motivo.includes(`: ${linea301.slice(0, 300)}. Log:`), res301.resultado.motivo);
    assert.equal(res301.resultado.motivo.includes(linea301), false);
  });

  test('C6 stderr con solo espacios y saltos: texto "sin stderr"', (t) => {
    const env = crearEntorno(t, { pasos: [{ codigoSalida: 1, stderr: '\n\n' }] });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.ok(res.resultado.motivo.includes(': sin stderr. Log:'), res.resultado.motivo);
  });
});

// ---------------------------------------------------------------------------
// C7: casos que NO escalan por esta regla
// ---------------------------------------------------------------------------

describe('verif f3 C7: casos que siguen como hoy', () => {
  test('C7 agy: codigo 1, sin salida, con cambios sigue a los controles y aprueba', (t) => {
    const env = crearEntorno(t, {
      pasos: [{ escribir: { 'src/app.js': 'ok\n' }, codigoSalida: 1 }, pasoVerifAgy(hacerVeredicto('APROBADO'))],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadas.length, 2);
  });

  test('C7 agy: codigo 0, sin salida y sin cambios sigue a los controles y aprueba', (t) => {
    const env = crearEntorno(t, { pasos: [{ codigoSalida: 0 }, pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadas.length, 2);
  });

  test('C7 agy: codigo 1 con salida JSON y sin cambios sigue a los controles y aprueba', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        { salida: { conversation_id: 'ci-1', status: 'SUCCESS' }, codigoSalida: 1 },
        pasoVerifAgy(hacerVeredicto('APROBADO')),
      ],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadas.length, 2);
  });

  test('C7 agy: stderr de cuota "rate limit" sigue escalando SIN_CUOTA', (t) => {
    const env = crearEntorno(t, { pasos: [{ codigoSalida: 1, stderr: 'rate limit reached\n' }] });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(res.resultado.motivo, 'cuota agotada en turno del implementador (r0)');
    assert.equal(res.llamadas.length, 1);
  });

  test('C7 opencode: codigo 1 sin eventos pero con cambios sigue a los controles y aprueba', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode() });
    const res = correrOpencode(env, {
      opencode: [{ escribir: { 'src/app.js': 'ok\n' }, codigoSalida: 1 }, pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });

    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadasOpencode.length, 2);
  });
});

// ---------------------------------------------------------------------------
// C8: correccion muerta en r1
// ---------------------------------------------------------------------------

describe('verif f3 C8: correccion del implementador muerta en r1', () => {
  test('C8: ronda 0 con CAMBIOS, r1 muere sin salida: escala con r1-implementador.err y sin reverificar', (t) => {
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: [
        { id: 'C1', cumple: true, evidencia: 'ok' },
        { id: 'C2', cumple: false, evidencia: 'no' },
        { id: 'C3', cumple: true, evidencia: 'ok' },
      ],
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falla C2' }],
    });
    const env = crearEntorno(t, {
      pasos: [
        pasoImpl('src/app.js', 'v0'),
        pasoVerifAgy(r0),
        { codigoSalida: 1, stderr: 'Error: se cayo la correccion\n' },
      ],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'agy',
        rol: 'implementador',
        ronda: 1,
        linea: 'Error: se cayo la correccion',
        rutaLog: rutaLogTurno(env, 'r1-implementador'),
      }),
    );
    assert.equal(res.llamadas.length, 3);
    assert.ok(fs.existsSync(rutaLogTurno(env, 'r1-implementador')));
    assert.equal(fs.existsSync(rutaLogTurno(env, 'r1-verificador', '.err')), false);
    assert.equal(fs.existsSync(rutaLogTurno(env, 'r1-verificador', '.json')), false);
  });
});
