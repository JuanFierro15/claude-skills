// Pruebas del verificador de B6.4b: casos que las del implementador no cubren.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { armarFotoPermiso, clasificarPeticion, correrPuenteAcp } from '../ciclo.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const AGY_FALSO = path.resolve(DIR, '..', 'pruebas', 'agy-falso.mjs');

function crearRaiz(t) {
  const raiz = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'verif-permisos-vivo-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true, maxRetries: 5 }));
  const repo = path.join(raiz, 'repo');
  const fuera = path.join(raiz, 'fuera');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(fuera);
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), '1', 'utf8');
  fs.symlinkSync(fuera, path.join(repo, 'sal'), process.platform === 'win32' ? 'junction' : 'dir');
  return { raiz, repo };
}

const decidir = (repo, CommandLine, allow = []) =>
  clasificarPeticion({ toolCall: { name: 'run_command', args: { CommandLine } }, allow, repo }).decision;

const leer = (repo, Path, allow) => clasificarPeticion({ toolCall: { name: 'read_file', args: { Path } }, allow, repo }).decision;

test('C5: 100 000 caracteres de nombres distintos y un enlace que sale al final responden en menos de 1 s', (t) => {
  const { repo } = crearRaiz(t);
  const nombres = [];
  for (let largo = 0, i = 0; largo < 99900; i += 1) {
    nombres.push(`a${i}`);
    largo += nombres.at(-1).length + 1;
  }
  const comando = `cat ${nombres.join(' ')} sal/f.txt`;
  assert.ok(comando.length > 99000);
  const inicio = performance.now();
  assert.equal(decidir(repo, comando), 'negar');
  const ms = Math.round(performance.now() - inicio);
  assert.ok(ms < 1000, `tardo ${ms} ms`);
});

test('C5: rutas profundas que no existen y un enlace que sale al final responden en menos de 1 s', (t) => {
  const { repo } = crearRaiz(t);
  const rutas = Array.from({ length: 24 }, (_, i) => `b${i}/${'a/'.repeat(2000)}c`);
  const comando = `cat ${rutas.join(' ')} sal/f.txt`;
  const inicio = performance.now();
  assert.equal(decidir(repo, comando), 'negar');
  const ms = Math.round(performance.now() - inicio);
  assert.ok(ms < 1000, `tardo ${ms} ms`);
});

test('C3 y C4: el segundo argumento, la regla con `..` y las anclas cuentan', (t) => {
  const { repo } = crearRaiz(t);
  for (const cmd of [
    'cat src/a.js sal/f.txt',
    'git log -n ../x',
    'git log -n -5',
    'git show HEAD:sal/f.txt',
    'git show HEAD:.env:x',
    'git show C:x',
    '"cat" src/a.js',
    'git "status"',
    'cat "-n" src/a.js',
    'cat ...',
    'git diff -U3x',
    'git diff --x-U3',
  ]) {
    assert.equal(decidir(repo, cmd), 'negar', cmd);
  }
  assert.equal(decidir(repo, 'xgit x', ['command(regex:git x|z)']), 'negar');
  assert.equal(decidir(repo, 'git xx', ['command(regex:git x|z)']), 'negar');
  const archivo = path.join(repo, 'src', 'a.js');
  assert.equal(leer(repo, archivo, [`read_file(${path.join(repo, 'src')})`]), 'permitir');
  assert.equal(leer(repo, archivo, [`read_file(${repo}/src/..)`]), 'negar');
  assert.equal(leer(repo, archivo, ['read_file()']), 'negar');
});

async function correrPaso(t, paso, decision = 'permitir') {
  const { raiz, repo } = crearRaiz(t);
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
  git('init');
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@example.com');
  git('add', 'src');
  git('commit', '-m', 'inicial');
  const bloque = path.join(raiz, 'b');
  fs.mkdirSync(bloque);
  for (const f of ['ciclo.json', 'instruccion.md', 'criterios.md']) fs.writeFileSync(path.join(bloque, f), '{}', 'utf8');
  const escenario = path.join(raiz, 'esc.json');
  fs.writeFileSync(escenario, JSON.stringify([paso]));
  const previas = {};
  for (const [k, v] of Object.entries({ CICLO_AGY: AGY_FALSO, ACP_FALSO_ESCENARIO: escenario, CICLO_ACP_CIERRE_MS: '2000' })) {
    previas[k] = process.env[k];
    process.env[k] = v;
  }
  t.after(() => {
    for (const [k, v] of Object.entries(previas)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  const res = await correrPuenteAcp(
    {
      prompt: 'H',
      modelo: 'm',
      conversacion: null,
      repo,
      allow: [],
      foto: { bloqueDir: bloque, bloque: 'b', ronda: 0, timeoutMinutos: 60 },
      supervisor: {},
      admitePreguntas: true,
      registro: path.join(raiz, 'r.jsonl'),
      argsRespaldo: [],
    },
    {
      armarFotoPermiso,
      ejecutarSupervisor: async () => ({ ok: true, veredicto: { accion: decision, tipoCausa: 'ninguna', causa: 'c' } }),
    },
  );
  const eventos = fs
    .readFileSync(`${escenario}.acp.jsonl`, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  return { res, eventos };
}

const pedir = (CommandLine, extra = {}) => ({ toolCall: { toolCallId: CommandLine, name: 'run_command', args: { CommandLine } }, ...extra });

test('C7 y C10: con dos negaciones manda una linea por cada una y suma el usage de los dos prompts', async (t) => {
  const usage = { inputTokens: 100, outputTokens: 10, cachedReadTokens: 5, thoughtTokens: 3, totalTokens: 118 };
  const { res, eventos } = await correrPaso(t, {
    turnos: [{ permisos: [pedir('x;1', { cortarAlNegar: false }), pedir('x;2')], usage }, { texto: 'fin', usage }],
  });
  assert.equal(res.salida.status, 'SUCCESS');
  assert.equal(res.salida.response, 'fin');
  assert.deepEqual(res.salida.usage, {
    input_tokens: 200,
    output_tokens: 20,
    thinking_tokens: 6,
    cache_read_tokens: 10,
    total_tokens: 236,
  });
  const lineas = eventos.filter((e) => e.tipo === 'session/prompt')[1].prompt.split('\n');
  const linea = (n) =>
    `[MODO EJECUTOR] El supervisor nego esta accion: run_command x;${n}. No la intentes de otra forma. Sigue con lo demas y termina la tarea.`;
  assert.deepEqual(lineas.slice(0, 3), [linea(1), linea(2), '']);
});

test('C10: un stopReason que no es end_turn da ERROR y no continua aunque haya una negacion', async (t) => {
  const { res, eventos } = await correrPaso(t, { turnos: [{ permisos: [pedir('x;1')], stopReason: 'max_tokens' }, { texto: 'no' }] });
  assert.equal(res.salida.status, 'ERROR');
  assert.equal(res.salida.error, 'stopReason: max_tokens');
  assert.equal(eventos.filter((e) => e.tipo === 'session/prompt').length, 1);
});

test('C6: permitir sin opcion allow_once contesta cancelled, no allow_always', async (t) => {
  const { eventos } = await correrPaso(t, {
    turnos: [
      {
        permisos: [
          pedir('git status', {
            options: [
              { optionId: 's', kind: 'allow_always' },
              { optionId: 'n', kind: 'reject_once' },
            ],
            cortarAlNegar: false,
          }),
        ],
        texto: 'fin',
      },
    ],
  });
  assert.deepEqual(eventos.find((e) => e.tipo === 'permiso').respuesta.result.outcome, { outcome: 'cancelled' });
});
