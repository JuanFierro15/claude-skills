// Pruebas del verificador de B6.4d: casos que las del implementador no cubren.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { armarFotoPermiso, clasificarPeticion, correrPuenteAcp } from '../ciclo.mjs';
import { TEXTO_PREGUNTAR } from '../lib/preguntas.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.resolve(DIR, '..');
const AGY_FALSO = path.join(SCRIPTS, 'pruebas', 'agy-falso.mjs');
const CLAUDE_FALSO = path.join(SCRIPTS, 'pruebas', 'claude-falso.mjs');
const ESPERA_MS = 30000;

const git = (repo, ...args) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
const junction = (destino, enlace) => fs.symlinkSync(destino, enlace, process.platform === 'win32' ? 'junction' : 'dir');
const pausa = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function jsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs.readFileSync(ruta, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}

function crearEntorno(t) {
  const raiz = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'verif-correcciones-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const repo = path.join(raiz, 'repo');
  const bloque = path.join(raiz, 'bloque');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(bloque);
  git(repo, 'init', '-q');
  git(repo, 'config', 'user.name', 'T');
  git(repo, 'config', 'user.email', 't@example.com');
  git(repo, 'config', 'core.autocrlf', 'false');
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), '1\n');
  fs.writeFileSync(path.join(repo, 'src', 'b.js'), '2\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'uno');
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz la tarea.\n');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: uno.\n');
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), '{}');
  return { raiz, repo, bloque };
}

const comando = (id, CommandLine, args = {}) => ({
  toolCall: { toolCallId: id, name: 'run_command', args: { CommandLine, ...args } },
  cortarAlNegar: false,
});

const suelta = (id, CommandLine) => ({
  jsonrpc: '2.0',
  id,
  method: 'session/request_permission',
  params: {
    toolCall: comando(id, CommandLine).toolCall,
    options: [
      { optionId: 'si', kind: 'allow_once' },
      { optionId: 'no', kind: 'reject_once' },
    ],
  },
});

const permitir = () => ({
  ok: true,
  veredicto: { accion: 'permitir', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['foto.json'] },
});

async function correr(t, paso, supervisor = permitir, cambios = {}) {
  const env = crearEntorno(t);
  const esc = path.join(env.raiz, 'esc.json');
  fs.writeFileSync(esc, JSON.stringify([].concat(paso)));
  Object.assign(process.env, { CICLO_AGY: AGY_FALSO, AGY_FALSO_ESCENARIO: esc, ACP_FALSO_ESCENARIO: esc, CICLO_ACP_CIERRE_MS: '3000' });
  const registro = path.join(env.raiz, 'r.jsonl');
  let activas = 0;
  let consultas = 0;
  const res = await correrPuenteAcp(
    {
      prompt: 'p',
      modelo: 'm',
      conversacion: null,
      repo: env.repo,
      allow: ['command(npm test)'],
      foto: { bloqueDir: env.bloque, bloque: 'b', rol: 'implementador', motor: 'agy', modelo: 'm', ronda: 0, turno: 'r0', timeoutMinutos: 60, extensiones: 0, inicioLogicoMs: Date.now() },
      supervisor: {},
      admitePreguntas: true,
      registro,
      argsRespaldo: ['-p', 'x'],
      ...cambios,
    },
    {
      armarFotoPermiso,
      ejecutarSupervisor: async () => {
        consultas += 1;
        activas += 1;
        try {
          return await supervisor(consultas, env);
        } finally {
          activas -= 1;
        }
      },
    },
  );
  const alVolver = { activas, consultas, registro: jsonl(registro).length };
  await pausa(300);
  const eventos = jsonl(`${esc}.acp.jsonl`);
  assert.deepEqual({ activas, consultas, registro: jsonl(registro).length }, alVolver, 'quedo trabajo tras devolver');
  return {
    env,
    res,
    consultas,
    registro: jsonl(registro),
    prompts: eventos.filter((e) => e.tipo === 'session/prompt').map((e) => e.prompt),
    sueltas: Object.fromEntries(eventos.filter((e) => e.tipo === 'respuesta_suelta').map((e) => [e.resp.id, e.resp.result.outcome])),
    permisos: eventos.filter((e) => e.tipo === 'permiso').map((e) => e.respuesta.result.outcome),
  };
}

const CANCELADA = { outcome: 'cancelled' };

test('peticiones en cada paso previo, con pasos que salen bien: ninguna se atiende ni hace continuar', async (t) => {
  const pasos = ['initialize', 'session/new', 'session/set_mode', 'session/set_model'];
  const r = await correr(t, {
    alPedir: Object.fromEntries(pasos.map((m) => [m, [suelta(`${m}1`, 'git status'), suelta(`${m}2`, 'rm x'), suelta(`${m}3`, 'npm test')]])),
    turnos: [{ esperarMs: 200 }],
  });
  assert.equal(r.res.salida.status, 'SUCCESS');
  assert.equal(r.consultas, 0);
  assert.deepEqual(r.registro, []);
  assert.deepEqual(r.prompts, ['p']);
  assert.equal(Object.keys(r.sueltas).length, 12);
  for (const outcome of Object.values(r.sueltas)) assert.deepEqual(outcome, CANCELADA);
});

test('la respuesta del prompt llega mientras decide el supervisor: ni esa ni las de la cola cuentan', async (t) => {
  const r = await correr(
    t,
    { turnos: [{ lineasSueltas: [suelta('q1', 'git status'), suelta('q2', 'pwd'), suelta('q3', 'rm x'), suelta('q4', 'npm test')], esperarMs: 700, texto: 'listo' }] },
    async () => {
      await pausa(3000);
      return permitir();
    },
  );
  assert.equal(r.consultas, 1);
  assert.deepEqual(r.registro, []);
  assert.deepEqual(r.prompts, ['p']);
  assert.equal(r.res.salida.response, 'listo');
  assert.deepEqual(r.sueltas, { q1: CANCELADA, q2: CANCELADA, q3: CANCELADA, q4: CANCELADA });
});

test('tras la respuesta del primer prompt nada se arrastra a la continuacion, y la continuacion si atiende', async (t) => {
  const r = await correr(t, {
    turnos: [
      { permisos: [comando('p1', 'rm x')], trasRespuesta: [suelta('t1', 'rm y'), suelta('t2', 'git status')] },
      { permisos: [comando('p2', 'git status')], texto: 'fin' },
    ],
  });
  assert.equal(r.prompts.length, 2);
  assert.equal(r.prompts[1].includes('rm x'), true);
  assert.equal(r.prompts[1].includes('rm y'), false);
  assert.deepEqual(r.sueltas, { t1: CANCELADA, t2: CANCELADA });
  assert.deepEqual(r.registro.map((l) => [l.detalle, l.decision]), [['rm x', 'negar'], ['git status', 'permitir']]);
});

test('una respuesta de error del prompt tambien cierra el turno', async (t) => {
  const r = await correr(
    t,
    { turnos: [{ lineasSueltas: [suelta('e1', 'git status'), suelta('e2', 'pwd')], esperarMs: 700, errorRpc: { code: 1, message: 'mal' } }] },
    async () => {
      await pausa(3000);
      return permitir();
    },
  );
  assert.equal(r.res.salida.status, 'ERROR');
  assert.equal(r.res.salida.error, 'mal');
  assert.equal(Object.hasOwn(r.res.salida, 'usage'), false);
  assert.equal(r.consultas, 1);
  assert.deepEqual(r.registro, []);
});

test('el supervisor falla tras cerrarse el turno: no queda como falla ni negacion', async (t) => {
  const r = await correr(t, { turnos: [{ lineasSueltas: [suelta('f1', 'git status')], esperarMs: 700, texto: 'ya' }] }, async () => {
    await pausa(3000);
    throw new Error('caido');
  });
  assert.deepEqual(r.registro, []);
  assert.deepEqual(r.prompts, ['p']);
});

test('revalidar: archivo borrado, vuelto carpeta o Cwd vuelto enlace mientras decide', async (t) => {
  const cambios = [
    ['cat src/a.js', undefined, (repo) => fs.rmSync(path.join(repo, 'src', 'a.js')), 'comando fuera de la lista fija'],
    [
      'cat src/a.js',
      undefined,
      (repo) => {
        fs.rmSync(path.join(repo, 'src', 'a.js'));
        fs.mkdirSync(path.join(repo, 'src', 'a.js'));
      },
      'comando fuera de la lista fija',
    ],
    [
      'git status',
      'src',
      (repo, raiz) => {
        fs.rmSync(path.join(repo, 'src'), { recursive: true });
        fs.mkdirSync(path.join(raiz, 'fuera'));
        junction(path.join(raiz, 'fuera'), path.join(repo, 'src'));
      },
      'carpeta fuera del repositorio',
    ],
  ];
  for (const [linea, Cwd, romper, motivo] of cambios) {
    const r = await correr(t, { turnos: [{ permisos: [comando('p1', linea, Cwd ? { Cwd } : {})], texto: 'fin' }] }, (n, env) => {
      romper(env.repo, env.raiz);
      return permitir();
    });
    assert.deepEqual(r.permisos, [{ outcome: 'selected', optionId: 'deny' }]);
    assert.deepEqual(r.registro.map((l) => [l.decision, l.quien, l.causa]), [['negar', 'regla', motivo]]);
  }
});

test('cache por carpeta: src repetida no se consulta de nuevo; la raiz es otra', async (t) => {
  const r = await correr(t, {
    turnos: [
      {
        permisos: [comando('1', 'git status', { Cwd: 'src' }), comando('2', 'git status', { Cwd: 'src' }), comando('3', 'git status'), comando('4', 'git status', { Cwd: '' })],
        texto: 'fin',
      },
    ],
  });
  assert.equal(r.consultas, 2);
  assert.equal(r.registro.length, 4);
});

test('con una regla del bloque: Cwd hermano con el mismo prefijo, enlace a la unidad y mayusculas', (t) => {
  const { raiz, repo } = crearEntorno(t);
  const decidir = (args) =>
    clasificarPeticion({ toolCall: { name: 'run_command', args: { CommandLine: 'npm test', ...args } }, allow: ['command(regex:.*)'], repo });
  fs.mkdirSync(`${repo}2`);
  junction(path.parse(repo).root, path.join(repo, 'unidad'));
  for (const Cwd of [`${repo}2`, raiz, 'unidad', path.join('unidad', 'Windows'), '/', '\\', '\\\\srv\\x', '../repo', 'src/../..', NaN, [], [repo], new Date(0)]) {
    const res = decidir({ Cwd });
    assert.deepEqual([res.decision, res.motivo], ['negar', 'carpeta fuera del repositorio'], String(Cwd));
  }
  assert.equal(decidir({ Cwd: `${repo}${path.sep}` }).decision, 'permitir');
  if (process.platform === 'win32') assert.equal(decidir({ Cwd: repo.toUpperCase() }).decision, 'permitir');
  assert.equal(decidir({}).decision, 'permitir');
  assert.equal(decidir({ BypassSandbox: true, Cwd: repo }).motivo, 'pide correr fuera del sandbox');
});

test('lista fija: nombres de dispositivo, guiones, puntos finales y formas raras no pasan', (t) => {
  const { repo } = crearEntorno(t);
  fs.writeFileSync(path.join(repo, '.env'), 'CLAVE=1');
  fs.mkdirSync(path.join(repo, '.aws'));
  fs.writeFileSync(path.join(repo, '.aws', 'x'), 'CLAVE=1');
  const decidir = (CommandLine, extra = {}) =>
    clasificarPeticion({ toolCall: { name: 'run_command', args: { CommandLine, ...extra } }, allow: [], repo }).decision;
  for (const cmd of [
    'cat con', 'cat nul', 'cat NUL', 'cat src/con', 'cat -', 'cat -- -', 'head -n 5', 'cat .env', 'cat .ENV', 'cat ".env "', 'cat .env.', 'cat .aws/x',
    'cat .AWS/x', 'cat ./.env', 'cat src/../.env', 'cat src\\..\\.env', 'cat .git/config', 'git log -- .git/config', 'git log .env', 'git log --',
    'git', 'git -C src log', 'git -c a log', 'git --no-pager log', 'GIT status', 'git Status', 'git.exe status', 'Cat src/a.js', 'cat --help', 'cat -n src/a.js',
    'git log --no-walk', 'git log -n 5 -n', 'git log --max-count=05x', 'git log --output=x', 'git log --output x', 'git status --short=1', 'git ls-files --others=1',
    'git rev-parse --git-dir', 'git rev-parse --git-path x', 'cat src/a.js ', ' cat src/a.js', 'cat\tsrc/a.js', 'cat src/a.js\n', 'cat src/a.js;x', "cat 'src/a.js'",
    'cat $x', 'cat src/*', 'cat src/[a].js', 'cat ñ', 'tail +5 src/a.js', 'head -05x src/a.js',
  ]) {
    // `git log --` no lleva argumentos: es un `git log` a secas y sigue en la tabla.
    assert.equal(decidir(cmd), cmd === 'git log --' ? 'supervisor' : 'negar', cmd);
  }
  assert.equal(decidir('cat a.js', { Cwd: 'src' }), 'supervisor');
  assert.equal(decidir('cat src/a.js', { Cwd: 'src' }), 'negar');
});

test('limite de 4096 exacto con archivos que existen', (t) => {
  const { repo } = crearEntorno(t);
  const nombre = 'n'.repeat(100);
  fs.writeFileSync(path.join(repo, nombre), '');
  for (let i = 1; i <= 101; i += 1) fs.writeFileSync(path.join(repo, 'm'.repeat(i)), '');
  const armar = (largo) => {
    let cmd = 'cat';
    while (cmd.length + 101 + 2 <= largo) cmd += ` ${nombre}`;
    return `${cmd} ${'m'.repeat(largo - cmd.length - 1)}`;
  };
  const decidir = (CommandLine) => clasificarPeticion({ toolCall: { name: 'run_command', args: { CommandLine } }, allow: [], repo }).decision;
  assert.deepEqual([armar(4096).length, armar(4097).length], [4096, 4097]);
  assert.equal(decidir(armar(4096)), 'supervisor');
  assert.equal(decidir(armar(4097)), 'negar');
});

// ---------------------------------------------------------------- Ciclo entero

const sup = (accion, extra = {}) => ({
  salida: {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: '',
    session_id: 'ses',
    structured_output: { accion, tipoCausa: accion === 'relanzar' ? 'agente' : 'ninguna', causa: 'c', evidencia: ['foto.json'], ...extra },
    usage: { input_tokens: 1, output_tokens: 1 },
    total_cost_usd: 0.01,
  },
});

function correrCiclo(t, { agy, claude, extraEnv = {} }) {
  const env = crearEntorno(t);
  fs.writeFileSync(
    path.join(env.bloque, 'ciclo.json'),
    JSON.stringify({
      repo: env.repo,
      implementador: 'gemini-4-hydrogen-high',
      verificador: 'gemini-4-neon-high',
      permitidos: ['src/**'],
      pruebasVerificador: 'tests/verif',
      comandoPrueba: 'git status tests/verif',
      maxCorrecciones: 1,
      timeoutMinutos: 60,
      supervisor: { permisosEnVivo: true },
    }),
  );
  const escAgy = path.join(env.raiz, 'agy.json');
  const escClaude = path.join(env.raiz, 'claude.json');
  fs.writeFileSync(escAgy, JSON.stringify(agy));
  fs.writeFileSync(escClaude, JSON.stringify(claude));
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'ciclo.mjs'), env.bloque], {
    cwd: env.raiz,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 180000,
    env: {
      ...process.env,
      CICLO_AGY: AGY_FALSO,
      AGY_FALSO_ESCENARIO: escAgy,
      ACP_FALSO_ESCENARIO: escAgy,
      CICLO_CLAUDE: CLAUDE_FALSO,
      CLAUDE_FALSO_ESCENARIO: escClaude,
      CICLO_ESTADO_CUOTA: path.join(env.raiz, 'cuota.json'),
      CICLO_PROCESOS_CMD: 'ninguno',
      CICLO_CUPO_NAN: path.join(env.raiz, 'sin.json'),
      CLAUDE_CONFIG_DIR: path.join(env.raiz, 'claude-config'),
      CICLO_AGY_CONVERSACIONES: path.join(env.raiz, 'conv'),
      ...extraEnv,
    },
  });
  const rutaResultado = path.join(env.bloque, 'resultado.json');
  return {
    env,
    stderr: r.stderr,
    resultado: fs.existsSync(rutaResultado) ? JSON.parse(fs.readFileSync(rutaResultado, 'utf8')) : null,
    prompts: jsonl(`${escAgy}.acp.jsonl`).filter((e) => e.tipo === 'session/prompt').map((e) => e.prompt),
    foto: (nombre) => path.join(env.bloque, 'supervisor', nombre),
  };
}

const verificador = {
  salida: {
    conversation_id: 'v',
    status: 'SUCCESS',
    structured_output: { veredicto: 'APROBADO', criterios: [{ id: 'C1', cumple: true, evidencia: 'e' }], hallazgos: [], resumen: 'r' },
  },
};

test('relanzado por tiempo: las fotos de permiso del primer intento quedan y la continuacion sigue ofreciendo preguntar', (t) => {
  const r = correrCiclo(t, {
    claude: [
      sup('continuar'),
      sup('permitir', { causa: 'primero' }),
      sup('relanzar', { mensajeAgente: 'otra vez' }),
      sup('permitir', { causa: 'segundo' }),
    ],
    agy: [
      { sessionId: 'cx', turnos: [{ permisos: [comando('p1', 'git status')], esperarArchivo: 'nunca', esperarArchivoTimeoutMs: ESPERA_MS }] },
      {
        sessionId: 'cx',
        turnos: [{ permisos: [comando('p2', 'git log -n 1'), comando('p3', 'rm x')] }, { texto: 'fin', escribir: { 'src/n.js': 'n' } }],
      },
      verificador,
    ],
    extraEnv: { CICLO_AVISO_TIEMPO_MS: '7000', CICLO_ACP_CIERRE_MS: '200' },
  });
  assert.equal(r.resultado?.estado, 'APROBADO', r.stderr);
  const detalle = (nombre) => JSON.parse(fs.readFileSync(path.join(r.foto(nombre), 'foto.json'), 'utf8')).detalleEvento;
  assert.match(detalle('permiso-r0-implementador-1'), /git status/);
  assert.match(detalle('permiso-r0-implementador-relanzado-1'), /git log -n 1/);
  assert.equal(r.prompts.at(-1).startsWith('[MODO EJECUTOR] El supervisor nego esta accion: run_command rm x.'), true);
  assert.equal(r.prompts.at(-1).endsWith(TEXTO_PREGUNTAR), true);
});

test('sin usage el consumo del turno queda nulo, no en cero', (t) => {
  const r = correrCiclo(t, {
    claude: [sup('continuar')],
    agy: [{ sessionId: 'cu', turnos: [{ texto: 'fin', sinUsage: true, escribir: { 'src/n.js': 'n' } }] }, verificador],
  });
  assert.equal(r.resultado?.estado, 'APROBADO', r.stderr);
  const turno = r.resultado.consumo.find((c) => c.turno === 'r0-implementador');
  assert.deepEqual([turno.tokensEntrada, turno.tokensSalida], [null, null]);
});
