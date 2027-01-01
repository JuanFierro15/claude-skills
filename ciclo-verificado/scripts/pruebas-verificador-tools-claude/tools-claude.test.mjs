// Verificacion independiente del bloque B2-tools-y-docs.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { HERRAMIENTAS_TURNO_CLAUDE, eventosDesdeSesionClaude } from '../ciclo.mjs';

const DIR_SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUTA_CICLO = path.join(DIR_SCRIPTS, 'ciclo.mjs');
const RUTA_AGY_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'agy-falso.mjs');
const RUTA_CLAUDE_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'claude-falso.mjs');
const LISTA = 'Bash,Read,Write,Edit,Glob,Grep,NotebookEdit,WebSearch';

const git = (repo, args) =>
  execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

function entorno(t, ciclo = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-b2-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'T']);
  git(repo, ['config', 'user.email', 't@example.com']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'src', 'pasa.flag'), 'ok\n');
  fs.writeFileSync(path.join(repo, 'verificar.mjs'), "console.log('PRUEBA_OK');\n");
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

const veredicto = (v, criterios, hallazgos = []) => ({
  veredicto: v,
  criterios: Object.entries(criterios).map(([id, cumple]) => ({ id, cumple, evidencia: `e ${id}` })),
  hallazgos,
  resumen: 'r',
});
const APROBADO = veredicto('APROBADO', { C1: true, C2: true });
const CAMBIOS = veredicto('CAMBIOS', { C1: true, C2: false }, [
  { archivo: 'src/a.js', criterio: 'C2', bloqueante: true, descripcion: 'x' },
]);
const salida = (session, structured) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: 'ok',
  session_id: session,
  total_cost_usd: 0.1,
  usage: { input_tokens: 1, output_tokens: 1 },
  ...(structured ? { structured_output: structured } : {}),
});
const bash = (id, cwd) => [
  { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'echo' } }] } },
  { type: 'user', cwd, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } },
];

function correr(env, { claude = [], agy = [] }) {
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
    },
  });
  const leer = (ruta) =>
    fs.existsSync(ruta)
      ? fs.readFileSync(ruta, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
      : [];
  const rutaRes = path.join(env.bloque, 'resultado.json');
  return {
    ...r,
    llamadasClaude: leer(`${escClaude}.llamadas.jsonl`),
    llamadasAgy: leer(`${escAgy}.llamadas.jsonl`),
    resultado: fs.existsSync(rutaRes) ? JSON.parse(fs.readFileSync(rutaRes, 'utf8')) : null,
    log: r.stderr.split(/\r?\n/).map((l) => l.replace(/^\[ciclo [^\]]*\] /, '')),
  };
}

const valor = (argv, flag) => argv[argv.indexOf(flag) + 1];

describe('verificador B2: --tools en las llamadas', () => {
  test('C1: tres rondas Claude (con --resume en r1 y r2): las 6 llamadas llevan un solo --tools con la lista', (t) => {
    const env = entorno(t);
    const res = correr(env, {
      claude: [
        { escribir: { 'src/a.js': 'v0' }, salida: salida('sess-i'), sesion: { lineas: bash('a', env.repo) } },
        { salida: salida('sess-v', CAMBIOS), sesion: { lineas: bash('b', env.repo) } },
        { escribir: { 'src/a.js': 'v1' }, salida: salida('sess-i'), sesion: { lineas: bash('c', env.repo) } },
        { salida: salida('sess-v', CAMBIOS), sesion: { lineas: bash('d', env.repo) } },
        { escribir: { 'src/a.js': 'v2' }, salida: salida('sess-i'), sesion: { lineas: bash('e', env.repo) } },
        { salida: salida('sess-v', APROBADO), sesion: { lineas: bash('f', env.repo) } },
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.llamadasClaude.length, 6);
    res.llamadasClaude.forEach((llamada, i) => {
      assert.equal(llamada.argv.filter((a) => a === '--tools').length, 1);
      assert.equal(valor(llamada.argv, '--tools'), LISTA);
      assert.equal(llamada.argv.includes('--resume'), i >= 2, `llamada ${i}`);
    });
    // El ultimo turno (verificador r2, con --resume) tambien la lleva.
    assert.equal(valor(res.llamadasClaude[5].argv, '--resume'), 'sess-v');
    assert.deepEqual(res.resultado.turnosSinAuditar, []);
  });

  test('C1: agy implementa y Claude verifica: agy no lleva --tools, Claude si', (t) => {
    const env = entorno(t, { implementador: 'gemini-4-hydrogen-high' });
    const res = correr(env, {
      agy: [{ escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } }],
      claude: [{ salida: salida('sess-v', APROBADO) }],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.llamadasAgy.length, 1);
    assert.equal(res.llamadasAgy[0].argv.includes('--tools'), false);
    assert.equal(res.llamadasClaude.length, 1);
    assert.equal(valor(res.llamadasClaude[0].argv, '--tools'), LISTA);
  });
});

describe('verificador B2: la lista coincide con lo que la auditoria traduce', () => {
  test('C2: la constante exportada es la lista literal', () => {
    assert.equal(HERRAMIENTAS_TURNO_CLAUDE, LISTA);
  });

  test('C2: cada herramienta de la lista se traduce (primera, segunda y ultima incluidas)', () => {
    for (const nombre of HERRAMIENTAS_TURNO_CLAUDE.split(',')) {
      const lineas = [
        JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'x', name: nombre, input: { command: 'echo', file_path: 'a', notebook_path: 'a', pattern: '*', query: 'q' } }] } }),
        JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] } }),
      ];
      const r = eventosDesdeSesionClaude(lineas, { repo: os.tmpdir() });
      assert.equal(r.disponible, true, `${nombre}: ${r.motivo}`);
      assert.equal(r.eventos.length, 1, nombre);
    }
  });

  test('C2: Task y Skill (fuera de la lista) dejan el turno sin auditar', () => {
    for (const nombre of ['Task', 'Skill']) {
      const lineas = [
        JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'x', name: nombre, input: {} }] } }),
      ];
      assert.deepEqual(eventosDesdeSesionClaude(lineas, { repo: os.tmpdir() }), {
        disponible: false,
        motivo: `herramienta sin auditar: ${nombre}`,
      });
    }
  });
});

describe('verificador B2: lo que SKILL.md dice del log', () => {
  test('C4: agy implementa y Claude verifica sin historial: dos turnos sin auditar y que lineas salen', (t) => {
    const env = entorno(t, { implementador: 'gemini-4-hydrogen-high' });
    const res = correr(env, {
      agy: [{ escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } }],
      claude: [{ salida: salida('sess-v', APROBADO) }],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.turnosSinAuditar.length, 2);
    // Observado: cada turno sin auditar deja su linea, tambien el de agy (issue #21).
    assert.equal(res.log.includes('r0 verificador: auditoria no disponible (no se encontro el historial de la sesion)'), true);
    assert.equal(res.log.includes('r0 implementador: auditoria no disponible (no se encontro la conversacion de agy)'), true);
    // Observado: con turnos sin auditar pero ninguno auditado, no sale ninguna linea `auditoria:` al final.
    assert.deepEqual(res.log.filter((l) => l.startsWith('auditoria:')), []);
  });

  test('C4: un turno auditado y otro sin historial: salen las lineas finales de turnos sin auditar', (t) => {
    const env = entorno(t);
    const res = correr(env, {
      claude: [
        { escribir: { 'src/a.js': 'v0' }, salida: salida('sess-i'), sesion: { lineas: bash('a', env.repo) } },
        { salida: salida('sess-v', APROBADO) },
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.log.filter((l) => l.startsWith('auditoria:')), [
      'auditoria: accesos fuera 0 (0 escrituras), temporal 0, negados dentro 0, con variable 0',
      'auditoria: 1 turnos sin auditar',
      'auditoria: sin auditar r0-verificador (claude): no se encontro el historial de la sesion',
    ]);
  });
});
