// Verificacion independiente de B6.4c.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  TEXTO_PREGUNTAR,
  TEXTO_TERMINAL_OPENCODE,
  notaSinRespuesta,
  recargarEncargo,
  validarFoto,
  validarYLeerConfiguracion,
} from '../ciclo.mjs';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUTA_CICLO = path.join(DIR, 'ciclo.mjs');
const AGY_FALSO = path.join(DIR, 'pruebas', 'agy-falso.mjs');
const CLAUDE_FALSO = path.join(DIR, 'pruebas', 'claude-falso.mjs');
const OPENCODE_FALSO = path.join(DIR, 'pruebas', 'opencode-falso.mjs');

// Solo corta un ciclo colgado: ninguna prueba depende de este limite.
const LIMITE_CICLO_MS = 120000;

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

function crearEntorno(t, ciclo = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'sup-preguntas-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'T']);
  git(repo, ['config', 'user.email', 't@example.com']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'src', 'pasa.flag'), 'ok\n', 'utf8');
  fs.writeFileSync(
    path.join(repo, 'verificar.mjs'),
    "import fs from 'node:fs'; process.exitCode = fs.existsSync('src/pasa.flag') ? 0 : 1;\n",
    'utf8',
  );
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'inicial']);

  const bloque = path.join(raiz, 'bloques', 'b-preguntas');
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
  const env = { raiz, repo, bloque, cfg };
  escribirCiclo(env);
  escribirBloque(env, 'instruccion.md', '[MODO EJECUTOR]\n\nHaz la tarea.\n');
  escribirBloque(env, 'criterios.md', '- C1: uno.\n- C2: dos.\n');
  return env;
}

function escribirBloque(env, nombre, contenido) {
  fs.writeFileSync(path.join(env.bloque, nombre), contenido, 'utf8');
}

function escribirCiclo(env, cambios = {}) {
  escribirBloque(env, 'ciclo.json', `${JSON.stringify({ ...env.cfg, ...cambios }, null, 2)}\n`);
}

function leerBloque(env, nombre) {
  return fs.readFileSync(path.join(env.bloque, nombre), 'utf8');
}

function existeEnBloque(env, nombre) {
  return fs.existsSync(path.join(env.bloque, nombre));
}

function jsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs
    .readFileSync(ruta, 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((linea) => JSON.parse(linea));
}

function prepararMotores(env, { agy = [], claude = [], opencode = [], extraEnv = {} }) {
  const escAgy = path.join(env.raiz, 'agy.json');
  const escClaude = path.join(env.raiz, 'claude.json');
  const escOpencode = path.join(env.raiz, 'opencode.json');
  fs.writeFileSync(escAgy, JSON.stringify(agy));
  fs.writeFileSync(escClaude, JSON.stringify(claude));
  fs.writeFileSync(escOpencode, JSON.stringify(opencode));
  return {
    entorno: {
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
    leer: (status, stderr) => ({
      status,
      stderr,
      lineas: stderr.split(/\r?\n/),
      resultado: existeEnBloque(env, 'resultado.json') ? JSON.parse(leerBloque(env, 'resultado.json')) : null,
      agy: jsonl(`${escAgy}.llamadas.jsonl`),
      claude: jsonl(`${escClaude}.llamadas.jsonl`),
      opencode: jsonl(`${escOpencode}.llamadas.jsonl`),
    }),
  };
}

function correr(env, escenario) {
  const { entorno, leer } = prepararMotores(env, escenario);
  const r = spawnSync(process.execPath, [RUTA_CICLO, env.bloque], {
    cwd: env.raiz,
    encoding: 'utf8',
    windowsHide: true,
    timeout: LIMITE_CICLO_MS,
    env: entorno,
  });
  return leer(r.status, r.stderr);
}

/**
 * Corre el ciclo y hace de orquestador: por cada elemento de `respuestas` espera
 * a que aparezca la consulta, llama la funcion y escribe lo que devuelve.
 */
async function correrConOrquestador(t, env, escenario, respuestas, { demoraMs = 0 } = {}) {
  const { entorno, leer } = prepararMotores(env, escenario);
  const hijo = spawn(process.execPath, [RUTA_CICLO, env.bloque], {
    cwd: env.raiz,
    windowsHide: true,
    env: entorno,
  });
  let stderr = '';
  let salio = false;
  hijo.stderr.setEncoding('utf8');
  hijo.stderr.on('data', (trozo) => {
    stderr += trozo;
  });
  hijo.stdout.resume();
  const fin = new Promise((resolve) => {
    hijo.on('close', (codigo) => {
      salio = true;
      resolve(codigo);
    });
  });
  const guarda = setTimeout(() => hijo.kill(), LIMITE_CICLO_MS);
  t.after(() => {
    clearTimeout(guarda);
    if (!salio) hijo.kill();
  });

  for (const [n, responder] of respuestas) {
    const ruta = path.join(env.bloque, `respuesta-${n}.json`);
    while (!salio && !(existeEnBloque(env, `consulta-${n}.md`) && stderr.includes(`Responde en ${ruta}`))) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(salio, false, `el ciclo termino sin la consulta ${n}:\n${stderr}`);
    if (demoraMs > 0) await new Promise((resolve) => setTimeout(resolve, demoraMs));
    const contenido = responder();
    fs.writeFileSync(`${ruta}.tmp`, JSON.stringify(contenido), 'utf8');
    fs.renameSync(`${ruta}.tmp`, ruta);
  }

  const status = await fin;
  clearTimeout(guarda);
  return leer(status, stderr);
}

const veredicto = (criterios) => {
  const fallan = criterios.filter(([, cumple]) => !cumple);
  return {
    veredicto: fallan.length === 0 ? 'APROBADO' : 'CAMBIOS',
    criterios: criterios.map(([id, cumple]) => ({ id, cumple, evidencia: `evidencia ${id}` })),
    hallazgos: fallan.map(([id]) => ({ archivo: 'src/a.js', criterio: id, bloqueante: true, descripcion: `falta ${id}` })),
    resumen: 'r',
  };
};

const APRUEBA = () => veredicto([['C1', true], ['C2', true]]);

const verifAgy = (structured = APRUEBA()) => ({
  salida: { conversation_id: 'conv-verif', status: 'SUCCESS', structured_output: structured },
});

const implAgy = (extra = {}) => ({ salida: { conversation_id: 'conv-impl', status: 'SUCCESS' }, ...extra });

const conMarca = (texto) => `Avance.\nPREGUNTA AL SUPERVISOR\n${texto}`;

const implPregunta = (texto, extra = {}) => ({
  salida: { conversation_id: 'conv-impl', status: 'SUCCESS', response: conMarca(texto) },
  ...extra,
});

const salidaClaude = (extra) => ({
  salida: {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    total_cost_usd: 0.01,
    usage: { input_tokens: 10, output_tokens: 5 },
    ...extra,
  },
});

const pasoSup = (structured) => salidaClaude({ session_id: 'ses-sup', structured_output: structured });

const supContinuar = () =>
  pasoSup({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'todo bien', evidencia: ['ciclo.json'] });

const supResponder = (respuesta) =>
  pasoSup({
    accion: 'responder',
    tipoCausa: 'ninguna',
    causa: 'esta en la instruccion',
    evidencia: ['instruccion.md'],
    respuesta,
  });

const supConsultar = (causa) =>
  pasoSup({ accion: 'consultar', tipoCausa: 'orquestador', causa, evidencia: ['criterios.md'] });

const respuestaDe = (respuesta) => ({ tipo: 'respuesta', respuesta });

function valorDe(argv, opcion) {
  const idx = argv.indexOf(opcion);
  assert.notEqual(idx, -1, `falta ${opcion} en ${JSON.stringify(argv)}`);
  return argv[idx + 1];
}

const promptDe = (llamada) => valorDe(llamada.argv, '-p');

const encargo = (env) =>
  `[MODO EJECUTOR] Lee el archivo ${path.join(env.bloque, 'instruccion.md')} (UTF-8) y ejecuta al pie de la letra la instruccion completa que contiene. Ese archivo es tu unica tarea.`;

const correccion = (env) =>
  `[MODO EJECUTOR] El verificador encontro fallas en tu entrega. Lee el archivo ${path.join(env.bloque, 'hallazgos-r1.md')} (UTF-8) y corrige solo lo que dice. Termina con tu reporte corto.`;

const promptVerificador = (env) =>
  `[MODO EJECUTOR] Lee el archivo ${path.join(env.bloque, 'verificacion.md')} (UTF-8) y ejecuta al pie de la letra la verificacion que contiene. Ese archivo es tu unica tarea.`;

const promptSupervisor = (respuesta) =>
  `[MODO EJECUTOR] El supervisor contesta tu pregunta:\n\n${respuesta}\n\nSigue donde ibas y termina la tarea.\n\n${TEXTO_PREGUNTAR}`;

function promptOrquestador(env, respuesta, cambios = []) {
  const aviso =
    cambios.length > 0
      ? `Cambio el encargo (${cambios.join(', ')}). Lee de nuevo ${path.join(env.bloque, 'instruccion.md')} antes de seguir.\n\n`
      : '';
  return `[MODO EJECUTOR] El orquestador contesta tu pregunta:\n\n${respuesta}\n\n${aviso}Sigue donde ibas y termina la tarea.\n\n${TEXTO_PREGUNTAR}`;
}

const SIGUE =
  'Sigue con todo lo que no dependa de esa duda, no toques ese punto y nombralo en tu reporte como pendiente.';
const PROMPT_NADIE = `[MODO EJECUTOR] Nadie pudo contestar tu pregunta. ${SIGUE}\n\n${TEXTO_PREGUNTAR}`;
const PROMPT_SIN_MAS = `[MODO EJECUTOR] Ya hiciste 3 preguntas en este turno y no quedan mas. ${SIGUE}`;

function assertSeccionAclaraciones(env, nombre) {
  const texto = leerBloque(env, nombre);
  const seccion = texto.indexOf('## Aclaraciones del bloque');
  assert.ok(seccion !== -1, `${nombre} sin la seccion de aclaraciones`);
  assert.ok(seccion < texto.indexOf('## Señales del script'), `${nombre}: la seccion va antes de las senales`);
  const parte = texto.slice(seccion, texto.indexOf('## Señales del script'));
  assert.ok(parte.includes(path.join(env.bloque, 'aclaraciones.md')));
  assert.match(parte, /orquestador vale como parte de la instruccion/);
  assert.match(parte, /no puede cambiar un criterio ni permitir que se debilite una prueba/);
  assert.match(parte, /hallazgo bloqueante/);
}

const motivosDeFallas = (r) => r.resultado.supervisor.fallas.map((f) => f.motivo);

const PERMISOS = JSON.stringify({ permissions: { allow: ['command(git status)'] } });
const sinId = (texto) => ({ salida: { status: 'SUCCESS', response: conMarca(texto) } });
const lanzadas = (r) => r.agy.map(promptDe);

describe('verificador B6.4c', () => {
  test('C1: seccion con archivo (tambien vacio), sin ella con carpeta o ausente', async (t) => {
    const { seccionAclaracionesMd } = await import('../lib/preguntas.mjs');
    const env = crearEntorno(t);
    const ruta = path.join(env.bloque, 'aclaraciones.md');
    assert.equal(seccionAclaracionesMd(env.bloque), '');
    fs.writeFileSync(ruta, '');
    assert.match(seccionAclaracionesMd(env.bloque), /^## Aclaraciones del bloque\n/);
    fs.rmSync(ruta);
    fs.mkdirSync(ruta);
    assert.equal(seccionAclaracionesMd(env.bloque), '');
  });

  test('C1: ciclo con archivo: la seccion esta en verificacion y reverificacion', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    escribirBloque(env, 'aclaraciones.md', '# Aclaraciones del bloque\n');
    const r = correr(env, {
      claude: [supContinuar()],
      agy: [implAgy(), verifAgy(veredicto([['C1', true], ['C2', false]])), implAgy(), verifAgy(veredicto([['C2', true]]))],
    });
    assert.equal(r.status, 0, r.stderr);
    assertSeccionAclaraciones(env, 'verificacion.md');
    assertSeccionAclaraciones(env, 'reverificacion-r1.md');
  });

  test('C2: opencode sin id, cuatro preguntas: la ultima no ofrece preguntar', (t) => {
    const env = crearEntorno(t, { implementador: { motor: 'opencode', modelo: 'nan/modelo-a' }, supervisor: {} });
    const paso = (texto) => ({ salida: [{ type: 'text', part: { text: conMarca(texto) } }] });
    const r = correr(env, {
      claude: [supContinuar(), supResponder('R1'), supResponder('R2'), supResponder('R3')],
      opencode: [paso('P1'), paso('P2'), paso('P3'), paso('P4'), paso('P5')],
      agy: [verifAgy()],
    });
    const p = r.opencode.map((l) => l.argv.at(-1));
    assert.equal(p.length, 5, r.stderr);
    for (const [i, x] of [[1, 'R1'], [2, 'R2'], [3, 'R3']]) {
      assert.equal(p[i], `${promptSupervisor(x)}\n\n${encargo(env)}\n\n${TEXTO_PREGUNTAR}\n\n${TEXTO_TERMINAL_OPENCODE}`);
    }
    assert.equal(p[4], `${PROMPT_SIN_MAS}\n\n${encargo(env)}\n\n${TEXTO_TERMINAL_OPENCODE}`);
  });

  for (const [nombre, inicial, pasos, esperado] of [
    ['agrega', undefined, ['a.json'], 'a.json'],
    ['cambia', 'a.json', ['b.json'], 'b.json'],
    ['quita', 'a.json', [undefined], null],
    ['quita y vuelve a poner', 'a.json', [undefined, 'b.json'], 'b.json'],
    ['no aplicada: archivo de permisos inexistente', 'a.json', ['falta.json'], 'a.json'],
    ['no aplicada tras una aplicada', undefined, ['a.json', 'falta.json'], 'a.json'],
    ['no aplicada: ciclo.json roto', 'a.json', ['ROTO'], 'a.json'],
  ]) {
    test(`C3: ${nombre}`, async (t) => {
      const env = crearEntorno(t, { supervisor: {} });
      escribirBloque(env, 'a.json', PERMISOS);
      escribirBloque(env, 'b.json', PERMISOS.replace('status', 'diff'));
      if (inicial) escribirCiclo(env, { permisosAgy: inicial });
      const r = await correrConOrquestador(
        t,
        env,
        {
          claude: [supContinuar(), ...pasos.map(() => supConsultar('d'))],
          agy: [...pasos.map((_, i) => implPregunta(`P${i}`)), implAgy(), verifAgy()],
          extraEnv: { CICLO_POLL_CONSULTA_MS: '50' },
        },
        pasos.map((v, i) => [
          i + 1,
          () => {
            if (v === 'ROTO') escribirBloque(env, 'ciclo.json', '{ roto');
            else escribirCiclo(env, v ? { permisosAgy: v } : {});
            return respuestaDe('ok');
          },
        ]),
      );
      assert.equal(r.status, 0, r.stderr);
      assert.ok(Object.hasOwn(r.resultado, 'permisosAgy'));
      assert.equal(r.resultado.permisosAgy, esperado && path.join(env.bloque, esperado));
      assert.equal(lanzadas(r).length, pasos.length + 2);
    });
  }

  test('C4: fallas trae turno en pregunta y no en revision-previa, y guarda los fallos de foto', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    escribirBloque(env, 'supervisor', 'no es carpeta');
    const r = correr(env, {
      claude: [],
      agy: [implPregunta('P1'), implAgy(), verifAgy()],
      extraEnv: { CICLO_ESPERA_CONSULTA_MS: '200' },
    });
    assert.equal(r.status, 0, r.stderr);
    const f = r.resultado.supervisor.fallas;
    assert.deepEqual(f.map((x) => [x.evento, x.turno]), [['revision-previa', undefined], ['pregunta', 'r0-implementador']]);
    for (const x of f) assert.match(x.motivo, /^no se pudo armar la foto: /);
  });
});
