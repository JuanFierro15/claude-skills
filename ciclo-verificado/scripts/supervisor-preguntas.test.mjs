// Pruebas de las preguntas del implementador dentro del ciclo (B6.4a2): el
// encargo que ofrece preguntar, el bucle, las tres formas de contestar, la
// recarga del encargo y las fallas al escribir.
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
} from './ciclo.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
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

describe('sin supervisor', () => {
  test('con agy, la marca de pregunta no cambia prompts, llamadas ni archivos', (t) => {
    const env = crearEntorno(t);
    const r = correr(env, {
      agy: [
        implPregunta('P1'),
        verifAgy(veredicto([['C1', true], ['C2', false]])),
        implPregunta('P2'),
        verifAgy(veredicto([['C2', true]])),
      ],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.agy.length, 4);
    assert.equal(r.claude.length, 0);
    assert.equal(promptDe(r.agy[0]), encargo(env));
    assert.equal(promptDe(r.agy[1]), promptVerificador(env));
    assert.equal(promptDe(r.agy[2]), correccion(env));
    assert.equal(Object.hasOwn(r.resultado, 'supervisor'), false);
    assert.equal(existeEnBloque(env, 'aclaraciones.md'), false);
    for (const nombre of ['verificacion.md', 'reverificacion-r1.md']) {
      assert.equal(leerBloque(env, nombre).includes('## Aclaraciones del bloque'), false, nombre);
    }
  });

  test('con claude y con opencode tampoco', (t) => {
    const envClaude = crearEntorno(t, { implementador: { motor: 'claude', modelo: 'sonnet' } });
    const rc = correr(envClaude, {
      claude: [salidaClaude({ session_id: 'ses-impl', result: conMarca('P1') })],
      agy: [verifAgy()],
    });
    assert.equal(rc.status, 0, rc.stderr);
    assert.equal(rc.claude.length, 1);
    assert.equal(promptDe(rc.claude[0]), encargo(envClaude));

    const envOc = crearEntorno(t, { implementador: { motor: 'opencode', modelo: 'nan/modelo-a' } });
    const ro = correr(envOc, {
      opencode: [{ salida: [{ type: 'text', sessionID: 'oci', part: { text: conMarca('P1') } }] }],
      agy: [verifAgy()],
    });
    assert.equal(ro.status, 0, ro.stderr);
    assert.equal(ro.opencode.length, 1);
    assert.equal(ro.opencode[0].argv.at(-1), `${encargo(envOc)}\n\n${TEXTO_TERMINAL_OPENCODE}`);
  });
});

describe('el supervisor responde', () => {
  test('tres preguntas por ronda en la misma conversacion, la cuarta sin llamar y la cuenta vuelve a cero', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [supContinuar(), supResponder('R1'), supResponder('R2'), supResponder('R3'), supResponder('R6')],
      agy: [
        implPregunta('P1'),
        implPregunta('P2'),
        implPregunta('P3'),
        implPregunta('P4'),
        implPregunta('P5', { escribir: { 'src/a.js': 'a' } }),
        verifAgy(veredicto([['C1', true], ['C2', false]])),
        implPregunta('P6', { escribir: { 'src/antes.js': 'x' } }),
        implAgy({ escribir: { 'src/despues.js': 'y' } }),
        verifAgy(veredicto([['C2', true]])),
      ],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.claude.length, 5);
    assert.equal(r.agy.length, 9);

    assert.equal(promptDe(r.agy[0]), `${encargo(env)}\n\n${TEXTO_PREGUNTAR}`);
    assert.equal(promptDe(r.agy[1]), promptSupervisor('R1'));
    assert.equal(promptDe(r.agy[2]), promptSupervisor('R2'));
    assert.equal(promptDe(r.agy[3]), promptSupervisor('R3'));
    assert.equal(promptDe(r.agy[4]), PROMPT_SIN_MAS);
    assert.equal(promptDe(r.agy[5]), promptVerificador(env));
    assert.equal(promptDe(r.agy[6]), `${correccion(env)}\n\n${TEXTO_PREGUNTAR}`);
    assert.equal(promptDe(r.agy[7]), promptSupervisor('R6'));
    for (const i of [1, 2, 3, 4, 6, 7]) {
      assert.equal(valorDe(r.agy[i].argv, '--conversation'), 'conv-impl', `llamada ${i}`);
    }
    for (const n of [1, 2, 3, 4]) {
      assert.ok(existeEnBloque(env, path.join('logs', `r0-implementador-respuesta-${n}.json`)), `respuesta ${n}`);
    }
    assert.ok(existeEnBloque(env, path.join('logs', 'r1-implementador-respuesta-1.json')));

    const entrada = (ronda, pregunta) => ({
      turno: `r${ronda}-implementador`,
      respondio: 'supervisor',
      pregunta,
      esperaSegundos: 0,
      cambios: [],
    });
    assert.deepEqual(r.resultado.supervisor.preguntas, [
      entrada(0, 'P1'),
      entrada(0, 'P2'),
      entrada(0, 'P3'),
      entrada(1, 'P6'),
    ]);
    const llamadas = r.resultado.supervisor.llamadas.filter((l) => l.evento === 'pregunta');
    assert.deepEqual(llamadas.map((l) => l.accion), ['responder', 'responder', 'responder', 'responder']);
    assert.deepEqual(r.resultado.supervisor.fallas, []);
    assert.ok(r.stderr.includes('supervisor: pregunta r0 implementador -> responder (esta en la instruccion)'));
    // La sesion de cada pregunta se audita como la de los otros eventos (la falsa no deja historial).
    assert.ok(r.resultado.supervisor.sinAuditar.some((s) => s.foto === 'pregunta-r0-implementador-1'));

    for (const nombre of [
      'pregunta-r0-implementador-1',
      'pregunta-r0-implementador-3',
      'pregunta-r1-implementador-1',
    ]) {
      assert.equal(validarFoto(path.join(env.bloque, 'supervisor', nombre)).ok, true, nombre);
    }
    assert.equal(existeEnBloque(env, path.join('supervisor', 'pregunta-r0-implementador-4')), false);
    const foto = validarFoto(path.join(env.bloque, 'supervisor', 'pregunta-r0-implementador-1')).foto;
    assert.ok(foto.detalleEvento.includes('P1'));
    assert.ok(foto.detalleEvento.includes(promptDe(r.agy[0])));
    const previa = validarFoto(path.join(env.bloque, 'supervisor', 'revision-previa')).foto;
    assert.ok(previa.detalleEvento.includes(promptDe(r.agy[0])));

    const aclaraciones = leerBloque(env, 'aclaraciones.md');
    assert.match(aclaraciones, /^## .+ · r0-implementador · supervisor$/m);
    assert.match(aclaraciones, /^> R3$/m);
    assert.match(aclaraciones, /^- Evidencia: instruccion\.md$/m);
    assert.equal(aclaraciones.includes('P4'), false);
    assertSeccionAclaraciones(env, 'verificacion.md');
    assertSeccionAclaraciones(env, 'reverificacion-r1.md');

    const reverificacion = leerBloque(env, 'reverificacion-r1.md');
    assert.ok(reverificacion.includes('- `src/antes.js`'));
    assert.ok(reverificacion.includes('- `src/despues.js`'));
    assert.ok(reverificacion.includes('- C2: dos.'));
    assert.equal(reverificacion.includes('- C1: uno.'), false);
  });

  test('retoma la sesion de claude y la de opencode con el mismo prompt', (t) => {
    const envClaude = crearEntorno(t, { implementador: { motor: 'claude', modelo: 'sonnet' }, supervisor: {} });
    const rc = correr(envClaude, {
      claude: [
        supContinuar(),
        salidaClaude({ session_id: 'ses-impl', result: conMarca('P1') }),
        supResponder('RC'),
        salidaClaude({ session_id: 'ses-impl' }),
      ],
      agy: [verifAgy()],
    });
    assert.equal(rc.status, 0, rc.stderr);
    assert.equal(rc.claude.length, 4);
    assert.equal(promptDe(rc.claude[3]), promptSupervisor('RC'));
    assert.equal(valorDe(rc.claude[3].argv, '--resume'), 'ses-impl');
    assert.equal(rc.resultado.supervisor.preguntas[0].respondio, 'supervisor');

    const envOc = crearEntorno(t, {
      implementador: { motor: 'opencode', modelo: 'nan/modelo-a' },
      supervisor: {},
    });
    const ro = correr(envOc, {
      claude: [supContinuar(), supResponder('RO')],
      opencode: [
        { salida: [{ type: 'text', sessionID: 'oci', part: { text: conMarca('P1') } }] },
        { salida: [{ type: 'text', sessionID: 'oci', part: { text: 'ok' } }] },
      ],
      agy: [verifAgy()],
    });
    assert.equal(ro.status, 0, ro.stderr);
    assert.equal(ro.opencode.length, 2);
    const primero = `${encargo(envOc)}\n\n${TEXTO_PREGUNTAR}\n\n${TEXTO_TERMINAL_OPENCODE}`;
    assert.equal(ro.opencode[0].argv.at(-1), primero);
    assert.equal(ro.opencode[1].argv.at(-1), `${promptSupervisor('RO')}\n\n${TEXTO_TERMINAL_OPENCODE}`);
    assert.equal(valorDe(ro.opencode[1].argv, '--session'), 'oci');
    const previa = validarFoto(path.join(envOc.bloque, 'supervisor', 'revision-previa')).foto;
    assert.ok(previa.detalleEvento.includes(primero));
  });

  test('un turno que pregunta y ademas falla un control escala sin llamar; con status ERROR no se lee', (t) => {
    const envFuera = crearEntorno(t, { supervisor: {} });
    const r1 = correr(envFuera, {
      claude: [supContinuar()],
      agy: [implPregunta('P1', { escribir: { 'fuera/x.js': 'x' } })],
    });
    assert.equal(r1.resultado.codigo, 'FUERA_DE_PERMITIDOS', r1.stderr);
    assert.equal(r1.claude.length, 1);

    const envSigue = crearEntorno(t, { supervisor: {} });
    const r2 = correr(envSigue, {
      claude: [supContinuar(), supResponder('R1')],
      agy: [implPregunta('P1'), implPregunta('P2', { escribir: { 'fuera/x.js': 'x' } })],
    });
    assert.equal(r2.resultado.codigo, 'FUERA_DE_PERMITIDOS', r2.stderr);
    assert.equal(r2.claude.length, 2);
    assert.equal(r2.agy.length, 2);

    const envError = crearEntorno(t, { supervisor: {} });
    const fallido = implPregunta('P1');
    fallido.salida.status = 'ERROR';
    const r3 = correr(envError, { claude: [supContinuar()], agy: [fallido, verifAgy()] });
    assert.equal(r3.status, 0, r3.stderr);
    assert.equal(r3.claude.length, 1);
    assert.equal(r3.agy.length, 2);
    assert.equal(Object.hasOwn(r3.resultado.supervisor, 'preguntas'), false);
  });
});

describe('responde el orquestador', () => {
  test('la respuesta llega a la misma conversacion y el encargo corregido vale para el agente y el verificador', async (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    escribirBloque(
      env,
      'permisos.json',
      JSON.stringify({ permissions: { allow: ['command(node verificar.mjs tests/verif)'] } }),
    );
    const r = await correrConOrquestador(
      t,
      env,
      {
        claude: [
          supContinuar(),
          supConsultar('falta permiso\r\nsegunda linea\rtercera\ncuarta'),
          supConsultar('falta criterio'),
          supConsultar('criterio ambiguo'),
        ],
        agy: [
          implPregunta('P1'),
          implPregunta('P2', { escribir: { 'extra/x.txt': 'x' } }),
          implAgy({ escribir: { 'src/a.js': 'a' } }),
          verifAgy(veredicto([['C1', true], ['C2', false], ['C3', true], ['C4', true]])),
          implPregunta('P3'),
          implAgy(),
          verifAgy(veredicto([['C1', true], ['C2', false], ['C5', true]])),
          implAgy(),
          verifAgy(veredicto([['C2', true]])),
        ],
        extraEnv: { CICLO_POLL_CONSULTA_MS: '50' },
      },
      [
        [
          1,
          () => {
            escribirCiclo(env, {
              permitidos: ['src/**', 'extra/**'],
              permisosAgy: 'permisos.json',
              implementador: 'gemini-4-otro',
              comandoPrueba: 'node otro.mjs',
              pruebasVerificador: 'tests/otra',
              maxCorrecciones: 0,
            });
            escribirBloque(env, 'criterios.md', '- C1: uno.\n- C2: dos cambiado.\n- C3: tres.\n');
            return respuestaDe('Usa extra/');
          },
        ],
        [
          2,
          () => {
            escribirBloque(env, 'instruccion.md', '[MODO EJECUTOR]\n\nHaz la tarea corregida.\n');
            escribirBloque(env, 'criterios.md', '- C1: uno.\n- C2: dos cambiado.\n- C3: tres.\n- C4: cuatro.\n');
            return respuestaDe('Ya esta en la instruccion');
          },
        ],
        [
          3,
          () => {
            escribirBloque(
              env,
              'criterios.md',
              '- C1: uno cambiado.\n- C2: dos cambiado.\n- C3: tres.\n- C4: cuatro.\n- C5: cinco.\n',
            );
            return respuestaDe('Mira C5');
          },
        ],
      ],
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.agy.length, 9);

    const cambios1 = ['criterios.md', 'permitidos', 'permisos de agy'];
    const cambios2 = ['instruccion.md', 'criterios.md'];
    assert.equal(promptDe(r.agy[1]), promptOrquestador(env, 'Usa extra/', cambios1));
    assert.equal(promptDe(r.agy[2]), promptOrquestador(env, 'Ya esta en la instruccion', cambios2));
    assert.equal(promptDe(r.agy[5]), promptOrquestador(env, 'Mira C5', ['criterios.md']));
    for (const i of [1, 2, 5]) {
      assert.equal(valorDe(r.agy[i].argv, '--conversation'), 'conv-impl', `llamada ${i}`);
      assert.equal(valorDe(r.agy[i].argv, '--model'), 'gemini-4-hydrogen-high', `llamada ${i}`);
    }
    assert.equal(r.agy[0].argv.includes('--settings'), false);
    assert.ok(r.agy[1].ajustes.includes('command(node verificar.mjs tests/verif)'));
    assert.ok(r.resultado.archivosImplementador.includes('extra/x.txt'));

    assert.ok(
      r.lineas.includes(
        `AVISO supervisor: pregunta r0 implementador (consultar): falta permiso segunda linea tercera cuarta. Responde en ${path.join(env.bloque, 'respuesta-1.json')}`,
      ),
      r.stderr,
    );
    assert.match(leerBloque(env, 'consulta-1.md'), /^- Turno: r0-implementador$/m);
    assert.ok(r.lineas.includes('[ciclo b-preguntas] supervisor: consulta 1: respuesta'), r.stderr);
    assert.ok(
      r.lineas.includes(
        `[ciclo b-preguntas] supervisor: pregunta r0 implementador -> respuesta del orquestador (${cambios1.join(', ')})`,
      ),
      r.stderr,
    );
    // Los turnos sin la marca no dejan aviso de pregunta ignorada.
    assert.equal(r.stderr.includes('pregunta ignorada'), false);

    const verificacion = leerBloque(env, 'verificacion.md');
    assert.ok(verificacion.includes('- C2: dos cambiado.'));
    assert.ok(verificacion.includes('- C4: cuatro.'));
    // C5 se agrego en la ronda 1: verificacion.md se volvio a escribir.
    assert.ok(verificacion.includes('- C5: cinco.'));
    assert.ok(existeEnBloque(env, path.join('supervisor', 'pregunta-r1-implementador-1', 'agy-settings.json')));
    assert.ok(verificacion.includes('node verificar.mjs tests/verif'));
    assert.equal(verificacion.includes('node otro.mjs'), false);
    assert.equal(verificacion.includes('tests/otra'), false);
    assert.equal(r.resultado.pruebaFinal.comando, 'node verificar.mjs tests/verif');

    const criteriosDe = (nombre) => [...leerBloque(env, nombre).matchAll(/^- (C\d): /gm)].map((m) => m[1]);
    assert.deepEqual(criteriosDe('reverificacion-r1.md'), ['C1', 'C2', 'C5']);
    assert.deepEqual(criteriosDe('reverificacion-r2.md'), ['C2']);
    assert.deepEqual(r.resultado.criterios.map((c) => [c.id, c.cumple]), [
      ['C1', true],
      ['C2', true],
      ['C3', true],
      ['C4', true],
      ['C5', true],
    ]);
    assert.deepEqual(
      r.resultado.supervisor.preguntas.map((p) => [p.turno, p.respondio, p.pregunta, p.cambios]),
      [
        ['r0-implementador', 'orquestador', 'P1', cambios1],
        ['r0-implementador', 'orquestador', 'P2', cambios2],
        ['r1-implementador', 'orquestador', 'P3', ['criterios.md']],
      ],
    );
    const aclaraciones = leerBloque(env, 'aclaraciones.md');
    assert.match(aclaraciones, /^## .+ · r0-implementador · orquestador$/m);
    assert.ok(aclaraciones.includes('- Cambio: criterios.md | permitidos | permisos de agy'));
    assertSeccionAclaraciones(env, 'verificacion.md');
  });

  test('en una ronda mayor, una respuesta sin cambios no vuelve a escribir verificacion.md', async (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    let verificacionAntes = null;
    const r = await correrConOrquestador(
      t,
      env,
      {
        claude: [supContinuar(), supConsultar('duda')],
        agy: [
          implAgy({ escribir: { 'src/a.js': 'a' } }),
          verifAgy(veredicto([['C1', true], ['C2', false]])),
          implPregunta('P1'),
          implAgy(),
          verifAgy(veredicto([['C2', true]])),
        ],
        extraEnv: { CICLO_POLL_CONSULTA_MS: '50' },
      },
      [
        [
          1,
          () => {
            verificacionAntes = leerBloque(env, 'verificacion.md');
            return respuestaDe('sigue');
          },
        ],
      ],
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(leerBloque(env, 'verificacion.md'), verificacionAntes);
    assertSeccionAclaraciones(env, 'reverificacion-r1.md');
    assert.ok(
      r.lineas.includes(
        '[ciclo b-preguntas] supervisor: pregunta r1 implementador -> respuesta del orquestador (sin cambios en el encargo)',
      ),
      r.stderr,
    );
  });

  test('con el supervisor caido la pregunta llega igual; una configuracion invalida no se aplica', async (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const caido = supConsultar('x');
    caido.salida.is_error = true;
    const r = await correrConOrquestador(
      t,
      env,
      {
        claude: [supContinuar(), caido, supConsultar('duda dos')],
        agy: [implPregunta('P1'), implPregunta('P2'), implAgy(), verifAgy()],
        extraEnv: { CICLO_POLL_CONSULTA_MS: '50' },
      },
      [
        [1, () => respuestaDe('sigue')],
        [
          2,
          () => {
            escribirBloque(env, 'criterios.md', 'sin criterios\n');
            return respuestaDe('sigue igual');
          },
        ],
      ],
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(promptDe(r.agy[1]), promptOrquestador(env, 'sigue'));
    assert.equal(promptDe(r.agy[2]), promptOrquestador(env, 'sigue igual'));

    const causa = 'el supervisor fallo: la salida del supervisor trae is_error';
    assert.ok(r.stderr.includes(`(consultar): ${causa}. Responde en `), r.stderr);
    const consulta = leerBloque(env, 'consulta-1.md');
    assert.ok(consulta.includes(`Causa: ${causa}`));
    assert.match(consulta, /^Evidencia: sin veredicto$/m);
    const [falla] = r.resultado.supervisor.fallas;
    assert.equal(falla.evento, 'pregunta');
    assert.equal(falla.turno, 'r0-implementador');
    assert.equal(falla.consumo.turno, 'supervisor');

    const sinAplicar = 'sin aplicar: configuracion: criterios.md no tiene criterios con id (- C1: ...)';
    assert.deepEqual(r.resultado.supervisor.preguntas.map((p) => p.cambios), [[], [sinAplicar]]);
    assert.ok(leerBloque(env, 'aclaraciones.md').includes(`- Cambio: ${sinAplicar}`));
    const avisos = leerBloque(env, 'avisos.md');
    assert.match(avisos, /^## .+ · pregunta · consultar$/m);
    assert.ok(avisos.includes(`- Nota: ${sinAplicar}`));
    assert.ok(leerBloque(env, 'verificacion.md').includes('- C2: dos.'));
  });

  test('una espera amplia el plazo a CICLO_ESPERA_CONSULTA_MAX_MS y al vencer el ciclo sigue', async (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = await correrConOrquestador(
      t,
      env,
      {
        claude: [supContinuar(), supConsultar('duda')],
        agy: [implPregunta('P1'), implAgy(), verifAgy()],
        extraEnv: {
          CICLO_ESPERA_CONSULTA_MS: '10000',
          CICLO_ESPERA_CONSULTA_MAX_MS: '11000',
          CICLO_POLL_CONSULTA_MS: '50',
        },
      },
      [[1, () => ({ tipo: 'espera', motivo: 'estoy preguntando' })]],
    );
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stderr.includes('supervisor: consulta 1: espera (estoy preguntando)'), r.stderr);
    assert.equal(promptDe(r.agy[1]), PROMPT_NADIE);
    const [pregunta] = r.resultado.supervisor.preguntas;
    assert.equal(pregunta.respondio, 'nadie');
    assert.ok(pregunta.esperaSegundos >= 11, `espero ${pregunta.esperaSegundos} s`);
  });
});

describe('nadie contesta y fallas al escribir', () => {
  test('al vencer sigue con el prompt de nadie; una respuesta vieja no sirve y una marca repetida se ignora', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    escribirBloque(env, 'respuesta-1.json', JSON.stringify(respuestaDe('vieja')));
    const sinConversacion = { salida: { status: 'SUCCESS', response: conMarca('P1') } };
    const r = correr(env, {
      claude: [supContinuar(), supConsultar('duda')],
      agy: [sinConversacion, implPregunta('PREGUNTA AL SUPERVISOR'), verifAgy()],
      extraEnv: { CICLO_ESPERA_CONSULTA_MS: '300' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.claude.length, 2);
    // Sin conversacion que retomar, el turno nuevo lleva el encargo detras.
    assert.equal(promptDe(r.agy[1]), `${PROMPT_NADIE}\n\n${encargo(env)}\n\n${TEXTO_PREGUNTAR}`);
    assert.equal(r.agy[1].argv.includes('--conversation'), false);
    assert.ok(existeEnBloque(env, 'consulta-2.md'));
    assert.equal(r.lineas.filter((l) => l.startsWith('AVISO supervisor:')).length, 1);
    assert.ok(
      r.stderr.includes('r0 implementador: pregunta ignorada (la marca de la pregunta esta repetida)'),
      r.stderr,
    );
    const avisos = leerBloque(env, 'avisos.md');
    assert.match(avisos, /^## .+ · pregunta · consultar$/m);
    assert.match(avisos, /^- Nota: sin respuesta en 0 min$/m);
    const aclaraciones = leerBloque(env, 'aclaraciones.md');
    assert.match(aclaraciones, /^## .+ · r0-implementador · nadie$/m);
    assert.match(aclaraciones, /^Sin respuesta\.$/m);
    assert.deepEqual(r.resultado.supervisor.preguntas.map((p) => [p.respondio, p.cambios]), [['nadie', []]]);
  });

  test('si no se puede armar la foto ni escribir la consulta, avisos.md o aclaraciones.md, sigue sin esperar', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    for (const nombre of ['consulta-1.md.tmp', 'avisos.md', 'aclaraciones.md']) {
      fs.mkdirSync(path.join(env.bloque, nombre));
    }
    // La foto no se arma porque `supervisor` pasa a ser un archivo tras la revision previa.
    const supervisor = path.join(env.bloque, 'supervisor');
    const pregunta = implPregunta('P1', { borrar: [supervisor], escribirDespues: { [supervisor]: 'x' } });
    // Sin plazo corto: si esperara la respuesta, el ciclo se cortaria por colgado.
    const r = correr(env, { claude: [supContinuar()], agy: [pregunta, implAgy(), verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(promptDe(r.agy[1]), PROMPT_NADIE);
    const motivos = motivosDeFallas(r);
    assert.equal(motivos.length, 4, motivos.join('\n'));
    assert.match(motivos[0], /^no se pudo armar la foto: /);
    assert.match(motivos[1], /^no se pudo escribir la consulta: /);
    assert.match(motivos[2], /^no se pudo escribir avisos\.md: /);
    assert.match(motivos[3], /^no se pudo escribir aclaraciones\.md: /);
    assert.equal(r.resultado.supervisor.preguntas[0].respondio, 'nadie');
  });

  test('una respuesta ya obtenida se entrega aunque falle escribir; CICLO_POLL_CONSULTA_MS fija el sondeo', async (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    fs.mkdirSync(path.join(env.bloque, 'avisos.md'));
    const aclaraciones = path.join(env.bloque, 'aclaraciones.md');
    fs.writeFileSync(aclaraciones, '# Aclaraciones del bloque\n', 'utf8');
    fs.chmodSync(aclaraciones, 0o444);
    let r;
    try {
      r = await correrConOrquestador(
        t,
        env,
        {
          claude: [supContinuar(), supResponder('RS'), supConsultar('duda')],
          agy: [implPregunta('P1'), implPregunta('P2'), implAgy(), verifAgy()],
          // Con un sondeo mas largo que el plazo, la respuesta se lee al vencer.
          extraEnv: { CICLO_ESPERA_CONSULTA_MS: '10000', CICLO_POLL_CONSULTA_MS: '600000' },
        },
        [
          [
            1,
            () => {
              escribirBloque(env, 'criterios.md', 'sin criterios\n');
              return respuestaDe('RO');
            },
          ],
        ],
        { demoraMs: 500 },
      );
    } finally {
      fs.chmodSync(aclaraciones, 0o644);
    }
    assert.equal(r.status, 0, r.stderr);
    assert.equal(promptDe(r.agy[1]), promptSupervisor('RS'));
    assert.equal(promptDe(r.agy[2]), promptOrquestador(env, 'RO'));
    const motivos = motivosDeFallas(r);
    assert.equal(motivos.length, 3, motivos.join('\n'));
    assert.match(motivos[0], /^no se pudo escribir aclaraciones\.md: /);
    assert.match(motivos[1], /^no se pudo escribir avisos\.md: /);
    assert.match(motivos[2], /^no se pudo escribir aclaraciones\.md: /);
    assert.ok(r.resultado.supervisor.preguntas[1].esperaSegundos >= 9);
  });
});

describe('detalles de las preguntas', () => {
  test('sin id, la cuarta no ofrece preguntar; resultado.json sigue a permisosAgy; una carpeta no es aclaraciones.md', async (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    fs.mkdirSync(path.join(env.bloque, 'aclaraciones.md'));
    const permisos = JSON.stringify({ permissions: { allow: ['command(git status)'] } });
    escribirBloque(env, 'permisos-1.json', permisos);
    escribirBloque(env, 'permisos-2.json', permisos);
    const sinConversacion = (texto) => ({ salida: { status: 'SUCCESS', response: conMarca(texto) } });
    const r = await correrConOrquestador(
      t,
      env,
      {
        claude: [supContinuar(), supConsultar('uno'), supConsultar('dos'), supConsultar('tres')],
        agy: [
          sinConversacion('P1'),
          sinConversacion('P2'),
          sinConversacion('P3'),
          sinConversacion('P4'),
          implAgy({ escribir: { 'src/a.js': 'a' } }),
          verifAgy(veredicto([['C1', true], ['C2', false]])),
          implAgy(),
          verifAgy(veredicto([['C2', true]])),
        ],
        extraEnv: { CICLO_POLL_CONSULTA_MS: '50' },
      },
      [
        [
          1,
          () => {
            escribirCiclo(env, { permisosAgy: 'permisos-1.json' });
            return respuestaDe('R1');
          },
        ],
        [
          2,
          () => {
            escribirCiclo(env, { permisosAgy: 'permisos-2.json' });
            return respuestaDe('R2');
          },
        ],
        [
          3,
          () => {
            // Recarga que no se aplica: quita permisosAgy, pero los criterios no valen.
            escribirCiclo(env);
            escribirBloque(env, 'criterios.md', 'sin criterios\n');
            return respuestaDe('R3');
          },
        ],
      ],
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.agy.length, 8);
    // La revision previa y las tres consultas, todas con su foto armada.
    assert.equal(r.claude.length, 4);
    assert.deepEqual(motivosDeFallas(r).filter((motivo) => motivo.startsWith('no se pudo armar la foto')), []);

    const detras = `${encargo(env)}\n\n${TEXTO_PREGUNTAR}`;
    assert.equal(promptDe(r.agy[1]), `${promptOrquestador(env, 'R1', ['permisos de agy'])}\n\n${detras}`);
    assert.equal(promptDe(r.agy[2]), `${promptOrquestador(env, 'R2')}\n\n${detras}`);
    assert.equal(promptDe(r.agy[3]), `${promptOrquestador(env, 'R3')}\n\n${detras}`);
    assert.equal(promptDe(r.agy[4]), `${PROMPT_SIN_MAS}\n\n${encargo(env)}`);

    assert.equal(r.resultado.permisosAgy, path.join(env.bloque, 'permisos-2.json'));

    for (const nombre of ['verificacion.md', 'reverificacion-r1.md']) {
      assert.equal(leerBloque(env, nombre).includes('## Aclaraciones del bloque'), false, nombre);
    }
  });
});

describe('recargarEncargo', () => {
  test('aplica solo el encargo, dice que cambio y con una configuracion invalida no toca nada', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const otro = crearEntorno(t);
    const cargada = validarYLeerConfiguracion(env.bloque, 'b-preguntas');
    assert.equal(cargada.ok, true, cargada.motivo);
    const cfg = cargada.config;
    const inicial = structuredClone(cfg);
    const recargar = () => recargarEncargo(cfg, env.bloque, 'b-preguntas');

    escribirCiclo(env, {
      repo: otro.repo,
      implementador: 'gemini-4-otro',
      verificador: 'gemini-4-otro-mas',
      comandoPrueba: 'node otro.mjs',
      pruebasVerificador: 'tests/otra',
      maxCorrecciones: 0,
      timeoutMinutos: 1,
      cuotaMinima: 0.5,
      ignorar: ['x/**'],
      supervisor: { modelo: 'opus' },
    });
    assert.deepEqual(recargar(), { ok: true, cambios: [], criteriosCambiados: [] });
    assert.deepEqual(cfg, inicial);

    escribirBloque(
      env,
      'permisos.json',
      JSON.stringify({ permissions: { allow: ['command(git status)'] } }),
    );
    escribirCiclo(env, { permitidos: ['src/**', 'docs/**'], permisosAgy: 'permisos.json' });
    escribirBloque(env, 'instruccion.md', '[MODO EJECUTOR]\n\nOtra tarea.\n');
    escribirBloque(env, 'criterios.md', '- C1: uno.\n- C2: otro.\n- C3: tres.\n');
    assert.deepEqual(recargar(), {
      ok: true,
      cambios: ['instruccion.md', 'criterios.md', 'permitidos', 'permisos de agy'],
      criteriosCambiados: ['C2', 'C3'],
    });
    assert.deepEqual(cfg.permitidos, ['src/**', 'docs/**']);
    assert.deepEqual(cfg.criteriosIds, ['C1', 'C2', 'C3']);
    assert.equal(cfg.criteriosTextos.get('C2'), '- C2: otro.');
    assert.ok(cfg.verificacionMd.includes('- C3: tres.'));
    assert.ok(cfg.ajustesAgy.permissions.allow.includes('command(git status)'));
    assert.equal(cfg.permisosAgy, null);
    assert.equal(cfg.comandoPrueba, inicial.comandoPrueba);
    // Una segunda recarga sin cambios no vuelve a nombrar los anteriores.
    assert.deepEqual(recargar(), { ok: true, cambios: [], criteriosCambiados: [] });

    const antes = structuredClone(cfg);
    escribirCiclo(env, { permitidos: ['otra/**'] });
    escribirBloque(env, 'criterios.md', 'sin criterios\n');
    const invalida = recargar();
    assert.equal(invalida.ok, false);
    assert.match(invalida.motivo, /^configuracion: criterios\.md/);
    assert.deepEqual(cfg, antes);
  });

  test('un archivo del encargo que no se puede leer da ok:false y no toca nada', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const { config: cfg } = validarYLeerConfiguracion(env.bloque, 'b-preguntas');
    const antes = structuredClone(cfg);
    const leerReal = fs.readFileSync;
    // Como cuando otro programa lo tiene abierto en exclusiva: existe, pero leerlo lanza.
    for (const bloqueado of ['instruccion.md', 'criterios.md']) {
      const simulado = t.mock.method(fs, 'readFileSync', (ruta, ...resto) => {
        if (ruta === path.join(env.bloque, bloqueado)) throw new Error(`EBUSY: ${bloqueado}`);
        return leerReal(ruta, ...resto);
      });
      const recarga = recargarEncargo(cfg, env.bloque, 'b-preguntas');
      simulado.mock.restore();
      assert.deepEqual(recarga, {
        ok: false,
        motivo: `configuracion: no se pudo leer el encargo: EBUSY: ${bloqueado}`,
      });
      assert.deepEqual(cfg, antes);
    }
  });

  test('la nota de espera cuenta minutos enteros hacia abajo', () => {
    assert.equal(notaSinRespuesta(119999), 'sin respuesta en 1 min');
    assert.equal(notaSinRespuesta(1800000), 'sin respuesta en 30 min');
  });
});
