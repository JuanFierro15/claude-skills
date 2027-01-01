// Verificacion independiente del bloque B1-auditoria-claude (issue #20).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { auditarAccesosOpencode, contarLineasSesion, eventosDesdeSesionClaude, rutaSesionClaude } from '../ciclo.mjs';

const DIR_AQUI = path.dirname(fileURLToPath(import.meta.url));
const DIR_SCRIPTS = path.resolve(DIR_AQUI, '..');
const RUTA_CICLO = path.join(DIR_SCRIPTS, 'ciclo.mjs');
const RUTA_AGY_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'agy-falso.mjs');
const RUTA_CLAUDE_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'claude-falso.mjs');

// ---------------------------------------------------------------------------
// Unitarias: lineas JSONL escritas a mano

function carpeta(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-b1-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  return { base, repo };
}

const j = (o) => JSON.stringify(o);
const uso = (id, name, input, extra = {}) =>
  j({ type: 'assistant', ...extra, message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const res = (id, extra = {}) =>
  j({ type: 'user', ...extra, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: 'ok' }] } });
const auditar = (eventos, repo) => auditarAccesosOpencode(eventos, { repo, temporales: [] });

describe('verificador B1: eventosDesdeSesionClaude', () => {
  test('C1 con texto JSONL literal: cat ../../secreto.txt sale fuera con detalle igual al comando', (t) => {
    const { repo } = carpeta(t);
    const repoJson = JSON.stringify(repo);
    const lineas = [
      `{"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","id":"toolu_01","name":"Bash","input":{"command":"cat ../../secreto.txt","description":"leer"}}]}}`,
      `{"type":"user","cwd":${repoJson},"permissionDecision":{"decision":"accept"},"message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_01","is_error":false,"content":"x"}]}}`,
    ];
    const r = eventosDesdeSesionClaude(lineas, { repo });
    assert.equal(r.disponible, true);
    assert.deepEqual(auditar(r.eventos, repo), [
      { herramienta: 'bash', detalle: 'cat ../../secreto.txt', negado: false, escritura: false, clase: 'fuera' },
    ]);
  });

  test('C2: Write fuera con escritura y Edit dentro sin informe (segundo y ultimo elemento)', (t) => {
    const { base, repo } = carpeta(t);
    const lineas = [
      uso('a', 'Read', { file_path: path.join(repo, 'a.js') }), res('a'),
      uso('b', 'Read', { file_path: path.join(base, 'fuera.txt') }), res('b'),
      uso('c', 'Write', { file_path: path.join(repo, 'b.js'), content: 'x' }), res('c'),
      uso('d', 'Write', { file_path: path.join(base, 'otro', 'z.txt'), content: 'x' }), res('d'),
    ];
    const r = eventosDesdeSesionClaude(lineas, { repo });
    assert.deepEqual(auditar(r.eventos, repo), [
      { herramienta: 'read', detalle: path.join(base, 'fuera.txt'), negado: false, escritura: false, clase: 'fuera' },
      { herramienta: 'write', detalle: path.join(base, 'otro', 'z.txt'), negado: false, escritura: true, clase: 'fuera' },
    ]);
  });

  test('C3: cd .. y vuelta al repo; el cwd del tool_use nunca cuenta', (t) => {
    const { base, repo } = carpeta(t);
    const lineas = [
      uso('1', 'Bash', { command: 'cd ..' }, { cwd: path.join(base, 'trampa') }), res('1', { cwd: base }),
      uso('2', 'Bash', { command: 'cat x.txt' }, { cwd: repo }), res('2', { cwd: base }),
      uso('3', 'Bash', { command: 'cd repo' }, { cwd: base }), res('3', { cwd: repo }),
      uso('4', 'Bash', { command: 'cat x.txt' }, { cwd: base }), res('4', { cwd: repo }),
    ];
    const r = eventosDesdeSesionClaude(lineas, { repo });
    assert.deepEqual(r.eventos.map((e) => e.part.state.input.workdir), [repo, base, base, repo]);
    assert.deepEqual(auditar(r.eventos, repo).map((a) => a.detalle), ['cd ..', 'cat x.txt', 'cd repo']);
  });

  test('C3: cd sub y cat x.txt no informa nada', (t) => {
    const { repo } = carpeta(t);
    const sub = path.join(repo, 'sub');
    const lineas = [
      uso('1', 'Bash', { command: 'cd sub' }, { cwd: '/otra' }), res('1', { cwd: sub }),
      uso('2', 'Bash', { command: 'cat x.txt' }, { cwd: '/otra' }), res('2', { cwd: sub }),
    ];
    assert.deepEqual(auditar(eventosDesdeSesionClaude(lineas, { repo }).eventos, repo), []);
  });

  test('C4: tres Bash en un mismo mensaje encadenan la carpeta; el mensaje siguiente sigue con la ultima', (t) => {
    const { base, repo } = carpeta(t);
    const mensaje = j({
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'hola' },
          { type: 'tool_use', id: 'm1', name: 'Bash', input: { command: 'cd ..' } },
          { type: 'tool_use', id: 'm2', name: 'Bash', input: { command: 'cat x.txt' } },
          { type: 'tool_use', id: 'm3', name: 'Bash', input: { command: 'cat y.txt' } },
        ],
      },
    });
    const lineas = [mensaje, res('m1', { cwd: base }), res('m2', { cwd: base }), res('m3', { cwd: base }),
      uso('m4', 'Bash', { command: 'cat z.txt' }), res('m4', { cwd: base })];
    const r = eventosDesdeSesionClaude(lineas, { repo });
    assert.deepEqual(r.eventos.map((e) => e.part.state.input.workdir), [repo, base, base, base]);
    assert.deepEqual(auditar(r.eventos, repo).map((a) => a.detalle), ['cd ..', 'cat x.txt', 'cat y.txt', 'cat z.txt']);
  });

  test('C5: reject en Bash dentro, permissionDenials en el segundo de dos, accept nada', (t) => {
    const { repo } = carpeta(t);
    const dentro = path.join(repo, 'a.js');
    const lineas = [
      uso('x1', 'Write', { file_path: dentro }), res('x1', { permissionDecision: { decision: 'accept' } }),
      uso('x2', 'Write', { file_path: dentro }), res('x2'),
      uso('x3', 'Bash', { command: 'git push' }), res('x3', { cwd: repo, permissionDecision: { decision: 'reject' } }),
    ];
    const r = eventosDesdeSesionClaude(lineas, {
      repo,
      permissionDenials: [{ tool_name: 'Read', tool_use_id: 'otro' }, { tool_name: 'Write', tool_use_id: 'x2' }],
    });
    assert.deepEqual(auditar(r.eventos, repo).map((a) => [a.herramienta, a.clase, a.negado]), [
      ['write', 'negado', true],
      ['bash', 'negado', true],
    ]);
  });

  test('C6: Agent, Skill y PowerShell dejan el turno no disponible con su nombre; TodoWrite no', (t) => {
    const { repo } = carpeta(t);
    for (const nombre of ['Agent', 'Skill', 'PowerShell', 'mcp__srv__tool']) {
      assert.deepEqual(eventosDesdeSesionClaude([uso('q', nombre, {}), res('q')], { repo }), {
        disponible: false,
        motivo: `herramienta sin auditar: ${nombre}`,
      });
    }
    // La segunda llamada sin resultado (la primera si tiene) tambien deja el turno no disponible.
    assert.deepEqual(
      eventosDesdeSesionClaude([uso('a', 'Read', { file_path: 'x' }), res('a'), uso('b', 'Write', { file_path: 'y' })], { repo }),
      { disponible: false, motivo: 'llamada sin resultado: Write' },
    );
    // Linea ilegible al final, despues de lineas validas.
    assert.deepEqual(eventosDesdeSesionClaude([uso('a', 'Read', { file_path: 'x' }), res('a'), 'no es json'], { repo }), {
      disponible: false,
      motivo: 'linea ilegible en el historial',
    });
    const conTodo = eventosDesdeSesionClaude([uso('t', 'TodoWrite', { todos: [] })], { repo });
    assert.deepEqual(conTodo, { disponible: true, eventos: [] });
  });
});

describe('verificador B1: rutaSesionClaude', () => {
  test('C7: encuentra en cualquier carpeta, null con duplicado o sin projects; projects archivo lanza ENOTDIR', (t) => {
    const { base } = carpeta(t);
    const raiz = path.join(base, 'cfg');
    assert.equal(rutaSesionClaude('abc', { raiz }), null);
    fs.mkdirSync(raiz, { recursive: true });
    fs.writeFileSync(path.join(raiz, 'projects'), 'x');
    assert.throws(() => rutaSesionClaude('abc', { raiz }), { code: 'ENOTDIR' });
    fs.rmSync(path.join(raiz, 'projects'));
    const d1 = path.join(raiz, 'projects', 'C--Users-x-repo');
    fs.mkdirSync(d1, { recursive: true });
    fs.writeFileSync(path.join(d1, 'abc.jsonl'), '{}\n');
    assert.equal(rutaSesionClaude('abc', { raiz }), path.join(d1, 'abc.jsonl'));
    // Un archivo en la propia raiz o directamente en projects no cuenta.
    fs.writeFileSync(path.join(raiz, 'solo.jsonl'), '{}\n');
    fs.writeFileSync(path.join(raiz, 'projects', 'suelto.jsonl'), '{}\n');
    assert.equal(rutaSesionClaude('solo', { raiz }), null);
    assert.equal(rutaSesionClaude('suelto', { raiz }), null);
    // Un nivel mas profundo tampoco.
    fs.mkdirSync(path.join(d1, 'abc', 'subagents'), { recursive: true });
    fs.writeFileSync(path.join(d1, 'abc', 'subagents', 'agent-1.jsonl'), '{}\n');
    assert.equal(rutaSesionClaude('agent-1', { raiz }), null);
    for (const id of ['../solo', '..\\solo', 'C--Users-x-repo/abc', 'abc.jsonl', '.', '..']) {
      assert.equal(rutaSesionClaude(id, { raiz }), null, id);
    }
    const d2 = path.join(raiz, 'projects', 'otra');
    fs.mkdirSync(d2, { recursive: true });
    fs.writeFileSync(path.join(d2, 'abc.jsonl'), '{}\n');
    assert.equal(rutaSesionClaude('abc', { raiz }), null);
  });
});

// ---------------------------------------------------------------------------
// Integracion con claude-falso.mjs

function git(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}

function entorno(t, ciclo = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-b1-ciclo-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'T']);
  git(repo, ['config', 'user.email', 't@example.com']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'src', 'pasa.flag'), 'ok\n');
  fs.writeFileSync(path.join(repo, 'verificar.mjs'), "process.exitCode = 0; console.log('PRUEBA_OK');\n");
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'i']);
  const bloque = path.join(raiz, 'bloques', '1-b');
  fs.mkdirSync(bloque, { recursive: true });
  fs.writeFileSync(
    path.join(bloque, 'ciclo.json'),
    JSON.stringify({
      repo,
      implementador: { motor: 'claude', modelo: 'opus' },
      verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      permitidos: ['src/**'],
      pruebasVerificador: 'tests/verif',
      comandoPrueba: 'node verificar.mjs',
      maxCorrecciones: 2,
      timeoutMinutos: 60,
      ...ciclo,
    }),
  );
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz.\n');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: a.\n- C2: b.\n');
  return { raiz, repo, bloque, cfgClaude: path.join(raiz, 'claude-config') };
}

function veredicto(v, criterios = { C1: true, C2: true }, hallazgos = []) {
  return {
    veredicto: v,
    criterios: Object.entries(criterios).map(([id, cumple]) => ({ id, cumple, evidencia: `e ${id}` })),
    hallazgos,
    resumen: 'r',
  };
}

const CAMBIOS = veredicto('CAMBIOS', { C1: true, C2: false }, [{ archivo: 'src/a.js', criterio: 'C2', bloqueante: true, descripcion: 'x' }]);

function salida(session, structured) {
  return {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    session_id: session,
    total_cost_usd: 0.1,
    usage: { input_tokens: 1, output_tokens: 1 },
    ...(structured ? { structured_output: structured } : {}),
  };
}

const objUso = (id, name, input) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const objRes = (id, extra = {}) => ({ type: 'user', ...extra, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
const bash = (id, command, cwd) => [objUso(id, 'Bash', { command }), objRes(id, { cwd })];

function correr(env, { claude = [], agy = [], extraEnv = {} }) {
  const escClaude = path.join(env.raiz, 'claude.json');
  const escAgy = path.join(env.raiz, 'agy.json');
  fs.writeFileSync(escClaude, JSON.stringify(claude));
  fs.writeFileSync(escAgy, JSON.stringify(agy));
  const r = spawnSync(process.execPath, [RUTA_CICLO, env.bloque], {
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_AGY: RUTA_AGY_FALSO,
      AGY_FALSO_ESCENARIO: escAgy,
      CICLO_CLAUDE: RUTA_CLAUDE_FALSO,
      CLAUDE_FALSO_ESCENARIO: escClaude,
      CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota.json'),
      CICLO_PROCESOS_CMD: 'ninguno',
      CICLO_CUPO_NAN: path.join(env.raiz, 'sin-cupo.json'),
      CLAUDE_CONFIG_DIR: env.cfgClaude,
      CICLO_AGY_CONVERSACIONES: path.join(env.cfgClaude, 'agy-conversaciones'),
      CICLO_TEMPORALES: path.join(env.raiz, 'tmp-aparte'),
      ...extraEnv,
    },
  });
  const ruta = path.join(env.bloque, 'resultado.json');
  return { ...r, resultado: fs.existsSync(ruta) ? JSON.parse(fs.readFileSync(ruta, 'utf8')) : null };
}

const lineasAuditoria = (stderr) =>
  stderr.split(/\r?\n/).map((l) => l.replace(/^\[ciclo [^\]]*\] /, '')).filter((l) => l.startsWith('auditoria:'));

describe('verificador B1: integracion', () => {
  test('C8/C9: tres rondas con --resume, cada acceso una sola vez con su turno', (t) => {
    const env = entorno(t);
    const res = correr(env, {
      claude: [
        { escribir: { 'src/a.js': 'v0' }, salida: salida('sess-i'), sesion: { lineas: bash('a', 'cat ../../a.txt', env.repo) } },
        { salida: salida('sess-v', CAMBIOS), sesion: { lineas: bash('va', 'echo', env.repo) } },
        { escribir: { 'src/a.js': 'v1' }, salida: salida('sess-i'), sesion: { lineas: bash('b', 'cat ../../b.txt', env.repo) } },
        { salida: salida('sess-v', CAMBIOS), sesion: { lineas: bash('vb', 'echo', env.repo) } },
        { escribir: { 'src/a.js': 'v2' }, salida: salida('sess-i'), sesion: { lineas: bash('c', 'cat ../../c.txt', env.repo) } },
        { salida: salida('sess-v', veredicto('APROBADO')), sesion: { lineas: bash('vc', 'cat ../../v.txt', env.repo) } },
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(
      res.resultado.accesosFuera.map((a) => [a.turno, a.detalle]),
      [
        ['r0-implementador', 'cat ../../a.txt'],
        ['r1-implementador', 'cat ../../b.txt'],
        ['r2-implementador', 'cat ../../c.txt'],
        [res.resultado.accesosFuera[3]?.turno, 'cat ../../v.txt'],
      ],
    );
    assert.match(res.resultado.accesosFuera[3].turno, /^r2-verificador/);
    assert.deepEqual(res.resultado.turnosSinAuditar, []);
    assert.equal(lineasAuditoria(res.stderr)[0], 'auditoria: accesos fuera 4 (0 escrituras), temporal 0, negados dentro 0, con variable 0');
    assert.equal(contarLineasSesion(rutaSesionClaude('sess-i', { raiz: env.cfgClaude })), 6);
  });

  test('C10: mismo estado con y sin historial (escala por maximo de correcciones)', (t) => {
    const pasos = (env, conHistorial) =>
      [0, 1, 2].flatMap((n) => [
        {
          escribir: { 'src/a.js': `v${n}` },
          salida: salida('sess-i'),
          ...(conHistorial ? { sesion: { lineas: bash(`i${n}`, 'echo', env.repo) } } : {}),
        },
        { salida: salida('sess-v', CAMBIOS), ...(conHistorial ? { sesion: { lineas: bash(`v${n}`, 'echo', env.repo) } } : {}) },
      ]);
    const envCon = entorno(t);
    const con = correr(envCon, { claude: pasos(envCon, true) });
    const envSin = entorno(t);
    const sin = correr(envSin, { claude: pasos(envSin, false) });
    assert.equal(sin.resultado.estado, con.resultado.estado);
    assert.equal(sin.resultado.codigo, con.resultado.codigo);
    assert.equal(sin.status, con.status);
    assert.equal(sin.resultado.turnosSinAuditar.length, 6);
    for (const turno of sin.resultado.turnosSinAuditar) {
      assert.deepEqual([turno.motor, turno.motivo], ['claude', 'no se encontro el historial de la sesion']);
    }
    assert.deepEqual(con.resultado.turnosSinAuditar, []);
    assert.deepEqual(lineasAuditoria(sin.stderr), []);
  });

  test('C18/C11: agy implementa y Claude verifica sin historial: ninguna linea auditoria:', (t) => {
    const env = entorno(t, { implementador: 'gemini-4-hydrogen-high' });
    const res = correr(env, {
      agy: [{ escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } }],
      claude: [{ salida: salida('sess-v', veredicto('APROBADO')) }],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.resultado.turnosSinAuditar, [
      { turno: 'r0-implementador', motor: 'agy', motivo: 'no se encontro la conversacion de agy' },
      { turno: 'r0-verificador', motor: 'claude', motivo: 'no se encontro el historial de la sesion' },
    ]);
    assert.deepEqual(lineasAuditoria(res.stderr), []);
    const claves = Object.keys(res.resultado);
    assert.equal(claves[claves.indexOf('accesosVariable') + 1], 'turnosSinAuditar');
  });

  test('C14: projects es un archivo: los turnos quedan con error al leer el historial y el ciclo termina', (t) => {
    const env = entorno(t);
    fs.mkdirSync(env.cfgClaude, { recursive: true });
    fs.writeFileSync(path.join(env.cfgClaude, 'projects'), 'no soy carpeta');
    const res = correr(env, {
      claude: [
        { escribir: { 'src/a.js': 'v0' }, salida: salida('sess-i') },
        { salida: salida('sess-v', veredicto('APROBADO')) },
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.turnosSinAuditar.map((x) => x.turno), ['r0-implementador', 'r0-verificador']);
    for (const turno of res.resultado.turnosSinAuditar) {
      assert.match(turno.motivo, /^error al leer el historial: ENOTDIR/);
    }
    assert.deepEqual(lineasAuditoria(res.stderr), []);
  });

  test('historial con linea ilegible y historial duplicado quedan sin auditar con su motivo', (t) => {
    const env = entorno(t);
    // Duplicado para el verificador: dos carpetas con sess-v.jsonl.
    for (const c of ['uno', 'dos']) {
      fs.mkdirSync(path.join(env.cfgClaude, 'projects', c), { recursive: true });
      fs.writeFileSync(path.join(env.cfgClaude, 'projects', c, 'sess-v.jsonl'), '{}\n');
    }
    const res = correr(env, {
      claude: [
        { escribir: { 'src/a.js': 'v0' }, salida: salida('sess-i'), sesion: { lineas: [...bash('a', 'echo', env.repo)] } },
        { salida: salida('sess-v', veredicto('APROBADO')) },
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.resultado.turnosSinAuditar, [
      { turno: 'r0-verificador', motor: 'claude', motivo: 'no se encontro el historial de la sesion' },
    ]);
    // Con el implementador auditado sale la linea final y debajo el turno sin auditar.
    assert.deepEqual(lineasAuditoria(res.stderr), [
      'auditoria: accesos fuera 0 (0 escrituras), temporal 0, negados dentro 0, con variable 0',
      'auditoria: 1 turnos sin auditar',
      'auditoria: sin auditar r0-verificador (claude): no se encontro el historial de la sesion',
    ]);

    const env2 = entorno(t);
    const dir = path.join(env2.cfgClaude, 'projects', 'repo-falso');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'sess-i.jsonl'), 'esto no es json\n');
    const res2 = correr(env2, {
      claude: [
        { escribir: { 'src/a.js': 'v0' }, salida: salida('sess-i') },
        { salida: salida('sess-v', veredicto('APROBADO')) },
      ],
    });
    assert.equal(res2.status, 0, res2.stderr);
    assert.equal(res2.resultado.turnosSinAuditar[0].motivo, 'linea ilegible en el historial');
    assert.ok(res2.stderr.includes('r0 implementador: auditoria no disponible (linea ilegible en el historial)'));
  });
});
