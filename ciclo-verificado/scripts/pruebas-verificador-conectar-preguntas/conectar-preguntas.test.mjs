// Pruebas del verificador de B6.4a2: casos que las pruebas del implementador no
// cubren (HEAD y pruebas del verificador con pregunta, dos consultas en una
// ronda mayor que 0, criterios quitados, esperas, respuestas danadas).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { TEXTO_PREGUNTAR, TEXTO_TERMINAL_OPENCODE } from '../ciclo.mjs';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIMITE_CICLO_MS = 120000;

function crearEntorno(t, ciclo = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-preguntas-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'verificar.mjs'), 'process.exitCode = 0;\n', 'utf8');
  for (const args of [
    ['init'],
    ['config', 'user.name', 'T'],
    ['config', 'user.email', 't@example.com'],
    ['add', '-A'],
    ['commit', '-m', 'inicial'],
  ]) {
    execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
  }
  const bloque = path.join(raiz, 'bloques', 'b');
  fs.mkdirSync(bloque, { recursive: true });
  const env = {
    raiz,
    repo,
    bloque,
    cfg: {
      repo,
      implementador: 'gemini-4-hydrogen-high',
      verificador: 'gemini-4-neon-high',
      permitidos: ['src/**'],
      pruebasVerificador: 'tests/verif',
      comandoPrueba: 'node verificar.mjs tests/verif',
      supervisor: {},
      ...ciclo,
    },
  };
  escribir(env, 'ciclo.json', JSON.stringify(env.cfg));
  escribir(env, 'instruccion.md', '[MODO EJECUTOR]\n\nHaz la tarea.\n');
  escribir(env, 'criterios.md', '- C1: uno.\n- C2: dos.\n');
  return env;
}

const escribir = (env, nombre, contenido) => fs.writeFileSync(path.join(env.bloque, nombre), contenido, 'utf8');
const leer = (env, nombre) => fs.readFileSync(path.join(env.bloque, nombre), 'utf8');
const existe = (env, nombre) => fs.existsSync(path.join(env.bloque, nombre));

/** Corre el ciclo; `pasos` son `[archivo que espera, funcion]` del orquestador. */
async function correr(t, env, motores, pasos = [], extraEnv = {}) {
  const variables = {};
  for (const motor of ['agy', 'claude', 'opencode']) {
    const ruta = path.join(env.raiz, `${motor}.json`);
    fs.writeFileSync(ruta, JSON.stringify(motores[motor] ?? []));
    variables[`CICLO_${motor.toUpperCase()}`] = path.join(DIR, 'pruebas', `${motor}-falso.mjs`);
    variables[`${motor.toUpperCase()}_FALSO_ESCENARIO`] = ruta;
  }
  const hijo = spawn(process.execPath, [path.join(DIR, 'ciclo.mjs'), env.bloque], {
    cwd: env.raiz,
    windowsHide: true,
    env: {
      ...process.env,
      ...variables,
      CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota.json'),
      CICLO_PROCESOS_CMD: 'ninguno',
      CICLO_CUPO_NAN: path.join(env.raiz, 'sin-cupo.json'),
      CLAUDE_CONFIG_DIR: path.join(env.raiz, 'claude-config'),
      CICLO_AGY_CONVERSACIONES: path.join(env.raiz, 'agy-conversaciones'),
      CICLO_POLL_CONSULTA_MS: '50',
      ...extraEnv,
    },
  });
  let stderr = '';
  let salio = false;
  hijo.stdout.resume();
  hijo.stderr.setEncoding('utf8');
  hijo.stderr.on('data', (trozo) => {
    stderr += trozo;
  });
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
  for (const [senal, accion] of pasos) {
    while (!salio && !stderr.includes(senal)) await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(salio, false, `el ciclo termino sin "${senal}":\n${stderr}`);
    accion();
  }
  const status = await fin;
  clearTimeout(guarda);
  const llamadas = (motor) => {
    const ruta = path.join(env.raiz, `${motor}.json.llamadas.jsonl`);
    if (!fs.existsSync(ruta)) return [];
    return fs.readFileSync(ruta, 'utf8').trim().split('\n').map((linea) => JSON.parse(linea));
  };
  return {
    status,
    stderr,
    resultado: JSON.parse(leer(env, 'resultado.json')),
    agy: llamadas('agy'),
    claude: llamadas('claude'),
    opencode: llamadas('opencode'),
  };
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
const verif = (...criterios) => ({
  salida: { conversation_id: 'conv-verif', status: 'SUCCESS', structured_output: veredicto(criterios) },
});
const conMarca = (texto) => `Avance.\nPREGUNTA AL SUPERVISOR\n${texto}`;
const impl = (response = 'listo', extra = {}) => ({
  salida: { conversation_id: 'conv-impl', status: 'SUCCESS', response },
  ...extra,
});
const claude = (extra) => ({
  salida: {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    total_cost_usd: 0.01,
    usage: { input_tokens: 1, output_tokens: 1 },
    ...extra,
  },
});
const sup = (structured) =>
  claude({ session_id: 'ses-sup', structured_output: { tipoCausa: 'ninguna', evidencia: ['ciclo.json'], ...structured } });
const continuar = () => sup({ accion: 'continuar', causa: 'bien' });
const responder = (respuesta) => sup({ accion: 'responder', causa: 'claro', respuesta });
const consultar = (causa = 'duda') => sup({ accion: 'consultar', tipoCausa: 'orquestador', causa });

const contesta = (env, n, respuesta, antes = () => {}) => [
  `Responde en ${path.join(env.bloque, `respuesta-${n}.json`)}`,
  () => {
    antes();
    escribir(env, `respuesta-${n}.json`, JSON.stringify({ tipo: 'respuesta', respuesta }));
  },
];

const promptDe = (llamada) => llamada.argv[llamada.argv.indexOf('-p') + 1];
const idsDe = (env, nombre) => [...leer(env, nombre).matchAll(/^- (C\d+): /gm)].map((m) => m[1]);

describe('preguntas conectadas al ciclo', { concurrency: 4 }, () => {
  test('una pregunta con HEAD movido o con las pruebas del verificador tocadas escala sin supervisor', async (t) => {
    for (const [codigo, extra] of [
      ['HEAD_CAMBIO', { escribir: { 'src/a.js': 'a' }, commit: true }],
      ['TOCO_PRUEBAS_VERIFICADOR', { escribir: { 'tests/verif/a.test.mjs': 'x' } }],
    ]) {
      const env = crearEntorno(t);
      const r = await correr(t, env, { claude: [continuar()], agy: [impl(conMarca('P'), extra)] });
      assert.equal(r.resultado.estado, 'ESCALADO', r.stderr);
      assert.equal(r.resultado.codigo, codigo);
      assert.equal(r.claude.length, 1, 'solo la revision previa');
      assert.equal(r.agy.length, 1);
      assert.equal(existe(env, 'aclaraciones.md'), false);
    }
  });

  test('dos consultas en la ronda 1, cada una con su cambio, y un criterio quitado', async (t) => {
    const env = crearEntorno(t);
    escribir(env, 'criterios.md', '- C1: uno.\n- C2: dos.\n- C3: tres.\n');
    const r = await correr(
      t,
      env,
      {
        claude: [continuar(), consultar(), consultar()],
        agy: [
          impl(),
          verif(['C1', true], ['C2', false], ['C3', true]),
          impl(conMarca('P1'), { escribir: { 'src/uno.js': '1' } }),
          impl(conMarca('P2'), { escribir: { 'docs/dos.md': '2' } }),
          impl('listo', { escribir: { 'src/tres.js': '3' } }),
          verif(['C1', true], ['C2', true], ['C4', true]),
        ],
      },
      [
        contesta(env, 1, 'A', () => {
          escribir(env, 'criterios.md', '- C1: uno nuevo.\n- C2: dos.\n- C3: tres.\n');
          escribir(env, 'ciclo.json', JSON.stringify({ ...env.cfg, permitidos: ['src/**', 'docs/**'] }));
        }),
        contesta(env, 2, 'B', () => escribir(env, 'criterios.md', '- C1: uno nuevo.\n- C2: dos.\n- C4: cuatro.\n')),
      ],
    );
    assert.equal(r.resultado.estado, 'APROBADO', r.stderr);
    assert.deepEqual(idsDe(env, 'reverificacion-r1.md'), ['C1', 'C2', 'C4']);
    assert.ok(leer(env, 'reverificacion-r1.md').includes('- C1: uno nuevo.'));
    for (const ruta of ['src/uno.js', 'docs/dos.md', 'src/tres.js']) {
      assert.ok(leer(env, 'reverificacion-r1.md').includes(`- \`${ruta}\``), ruta);
    }
    assert.ok(leer(env, 'verificacion.md').includes('- C4: cuatro.'));
    assert.equal(leer(env, 'verificacion.md').includes('- C3: tres.'), false);
    assert.deepEqual(r.resultado.criterios.map((c) => [c.id, c.cumple]), [['C1', true], ['C2', true], ['C4', true]]);
    assert.deepEqual(r.resultado.supervisor.preguntas.map((p) => p.cambios), [
      ['criterios.md', 'permitidos'],
      ['criterios.md'],
    ]);
  });

  test('espera, respuesta danada y respuesta buena en el mismo archivo; la causa con CRLF va en una linea', async (t) => {
    const env = crearEntorno(t);
    const r = await correr(
      t,
      env,
      { claude: [continuar(), consultar('uno\r\ndos\rtres')], agy: [impl(conMarca('P')), impl(), verif(['C1', true], ['C2', true])] },
      [
        [
          `(consultar): uno dos tres. Responde en ${path.join(env.bloque, 'respuesta-1.json')}\n`,
          () => escribir(env, 'respuesta-1.json', '{ mal'),
        ],
        ['consulta 1: invalida (no es JSON)', () => escribir(env, 'respuesta-1.json', '{"tipo":"espera","motivo":"voy"}')],
        ['consulta 1: espera (voy)', () => escribir(env, 'respuesta-1.json', '{"tipo":"respuesta","respuesta":"ya"}')],
      ],
    );
    assert.equal(r.resultado.estado, 'APROBADO', r.stderr);
    assert.match(r.stderr, /consulta 1: respuesta\r?\n/);
    assert.equal(
      promptDe(r.agy[1]),
      `[MODO EJECUTOR] El orquestador contesta tu pregunta:\n\nya\n\nSigue donde ibas y termina la tarea.\n\n${TEXTO_PREGUNTAR}`,
    );
    assert.deepEqual(r.resultado.supervisor.fallas, []);
    assert.equal(existe(env, 'avisos.md'), false);
  });

  test('opencode: la correccion ofrece preguntar antes del texto de terminal y la pregunta de la ronda 1 sigue la sesion', async (t) => {
    const env = crearEntorno(t, { implementador: { motor: 'opencode', modelo: 'nan/modelo-a' } });
    const turno = (text) => ({ salida: [{ type: 'text', sessionID: 'oci', part: { text } }] });
    const r = await correr(t, env, {
      claude: [continuar(), responder('RO')],
      opencode: [turno('ok'), turno(conMarca('P')), turno('ok')],
      agy: [verif(['C1', true], ['C2', false]), verif(['C2', true])],
    });
    assert.equal(r.resultado.estado, 'APROBADO', r.stderr);
    const fin = `\n\n${TEXTO_PREGUNTAR}\n\n${TEXTO_TERMINAL_OPENCODE}`;
    assert.ok(r.opencode[1].argv.at(-1).endsWith(`Termina con tu reporte corto.${fin}`));
    assert.ok(r.opencode[2].argv.at(-1).endsWith(`RO\n\nSigue donde ibas y termina la tarea.${fin}`));
    assert.equal(r.opencode[2].argv[r.opencode[2].argv.indexOf('--session') + 1], 'oci');
    for (const llamada of r.agy) assert.equal(promptDe(llamada).includes('PREGUNTA AL SUPERVISOR'), false);
  });

  test('una pregunta en el turno relanzado tras una negacion se contesta en la misma conversacion', async (t) => {
    const env = crearEntorno(t);
    const negado = impl(conMarca('del turno negado'));
    negado.salida.denied_actions = [{ display_name: 'npm test', action: 'command' }];
    const r = await correr(t, env, {
      claude: [
        continuar(),
        sup({ accion: 'relanzar', tipoCausa: 'agente', causa: 'usa node', mensajeAgente: 'corre node --test' }),
        responder('R'),
      ],
      agy: [negado, impl(conMarca('P')), impl(), verif(['C1', true], ['C2', true])],
    });
    assert.equal(r.resultado.estado, 'APROBADO', r.stderr);
    assert.ok(promptDe(r.agy[1]).startsWith('[MODO EJECUTOR] agy nego una accion de tu turno anterior'));
    assert.ok(promptDe(r.agy[2]).startsWith('[MODO EJECUTOR] El supervisor contesta tu pregunta:\n\nR\n\n'));
    assert.equal(r.agy[2].argv[r.agy[2].argv.indexOf('--conversation') + 1], 'conv-impl');
    assert.deepEqual(r.resultado.supervisor.preguntas.map((p) => p.pregunta), ['P']);
  });

  test('aclaraciones.md como carpeta: la respuesta del orquestador se entrega y su cambio se aplica', async (t) => {
    const env = crearEntorno(t);
    fs.mkdirSync(path.join(env.bloque, 'aclaraciones.md'));
    // La foto de la pregunta tampoco se arma: `supervisor` pasa a ser un archivo tras la revision previa.
    const supervisor = path.join(env.bloque, 'supervisor');
    const pregunta = impl(conMarca('P'), { borrar: [supervisor], escribirDespues: { [supervisor]: 'x' } });
    const r = await correr(
      t,
      env,
      { claude: [continuar()], agy: [pregunta, impl(), verif(['C1', true], ['C2', true], ['C3', true])] },
      [contesta(env, 1, 'va', () => escribir(env, 'criterios.md', '- C1: uno.\n- C2: dos.\n- C3: tres.\n'))],
    );
    assert.equal(r.resultado.estado, 'APROBADO', r.stderr);
    assert.ok(promptDe(r.agy[1]).includes('\n\nva\n\nCambio el encargo (criterios.md). '));
    assert.equal(r.resultado.supervisor.fallas.length, 2);
    assert.match(r.resultado.supervisor.fallas[1].motivo, /^no se pudo escribir aclaraciones\.md: /);
    assert.deepEqual(r.resultado.criterios.map((c) => c.id), ['C1', 'C2', 'C3']);
  });
});
