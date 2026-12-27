// Pruebas del verificador B6.3a (intento 3): muestran que las ramas que sobreviven a las
// mutaciones cambian un resultado observable, y comprueban la foto tiempo de punta a punta.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  buscarConversacionAgyNueva,
  buscarSesionClaudeNueva,
  carpetaRepoClaude,
  llamadasDesdeConversacionAgy,
  llamadasDesdeEventos,
  llamadasDesdeSesionClaude,
  validarFoto,
} from '../ciclo.mjs';
import { ejecutarProcesoConLimite } from '../lib/procesos.mjs';
import { agregarPasosAgy } from '../pruebas/agy-sqlite.mjs';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUTA_CICLO = path.join(DIR, 'ciclo.mjs');
const AGY_FALSO = path.join(DIR, 'pruebas', 'agy-falso.mjs');
const CLAUDE_FALSO = path.join(DIR, 'pruebas', 'claude-falso.mjs');
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

function tmp(t, prefijo) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

test('query null: detalle es el JSON de la entrada en OpenCode, agy y claude (no "null")', (t) => {
  const ev = llamadasDesdeEventos([{ type: 'tool_use', part: { tool: 'websearch', state: { input: { query: null } } } }]);
  assert.equal(ev[0].detalle, '{"query":null}');

  const db = path.join(tmp(t, 'v3-agy-'), 'q.db');
  agregarPasosAgy(db, [{ herramienta: 'custom', argumentos: { query: null } }]);
  assert.equal(llamadasDesdeConversacionAgy(db).llamadas[0].detalle, '{"query":null}');

  const cl = llamadasDesdeSesionClaude([
    JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'q', name: 'WebSearch', input: { query: null } }] } }),
  ]);
  assert.equal(cl.llamadas[0].detalle, '{"query":null}');
});

test('una conversacion vieja que cambia durante el turno no cuenta como nueva (agy y claude)', async (t) => {
  const raizAgy = tmp(t, 'v3-raizagy-');
  agregarPasosAgy(path.join(raizAgy, 'vieja.db'), [{ herramienta: 'read_file', argumentos: { Path: 'a' } }]);
  const raizCl = tmp(t, 'v3-raizcl-');
  const repo = tmp(t, 'v3-repo-');
  const carpeta = path.join(raizCl, 'projects', carpetaRepoClaude(repo));
  fs.mkdirSync(carpeta, { recursive: true });
  fs.writeFileSync(path.join(carpeta, 'vieja.jsonl'), '{}\n', 'utf8');
  await dormir(80);
  const inicio = Date.now();
  await dormir(80);
  agregarPasosAgy(path.join(raizAgy, 'vieja.db'), [{ herramienta: 'write_file', argumentos: { Path: 'b' } }]);
  fs.appendFileSync(path.join(carpeta, 'vieja.jsonl'), '{}\n', 'utf8');
  agregarPasosAgy(path.join(raizAgy, 'nueva.db'), [{ herramienta: 'read_file', argumentos: { Path: 'c' } }]);
  fs.writeFileSync(path.join(carpeta, 'nueva.jsonl'), '{}\n', 'utf8');

  const a = buscarConversacionAgyNueva(inicio, { raiz: raizAgy });
  assert.deepEqual([a.ok, a.conversationId], [true, 'nueva']);
  const c = buscarSesionClaudeNueva(inicio, repo, { raiz: raizCl });
  assert.deepEqual([c.ok, c.sessionId], [true, 'nueva']);
});

test('repo de solo espacios: motivo de falta de repositorio', () => {
  assert.equal(buscarSesionClaudeNueva(0, '   ').motivo, 'falta el repositorio para ubicar la sesion de claude');
});

test('vigia sin alAviso o con avisoMs 0 se ignora: sin cortado', async () => {
  for (const vigia of [{ avisoMs: 50 }, { avisoMs: 0, alAviso: async () => 'cortar' }, { avisoMs: Infinity, alAviso: async () => 'cortar' }]) {
    const r = await ejecutarProcesoConLimite({ cmd: process.execPath, args: ['-e', 'setTimeout(() => {}, 300)'], limiteMs: 3000, vigia });
    assert.equal(Object.hasOwn(r, 'cortado'), false, JSON.stringify(vigia));
    assert.equal(r.exitCode, 0);
  }
});

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

test('C5 de punta a punta: la foto trae el archivo cambiado en diff.txt y el turno correcto', (t) => {
  const raiz = tmp(t, 'v3-e2e-');
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'T']);
  git(repo, ['config', 'user.email', 't@example.com']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'src', 'base.js'), 'x\n', 'utf8');
  fs.writeFileSync(path.join(repo, 'verificar.mjs'), 'process.exitCode = 0;\n', 'utf8');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'i']);
  const bloque = path.join(raiz, 'bloques', 'b-v3');
  fs.mkdirSync(bloque, { recursive: true });
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify({
    repo, implementador: 'gemini-4-hydrogen-high', verificador: 'gemini-4-neon-high', permitidos: ['src/**'],
    pruebasVerificador: 'tests/verif', comandoPrueba: 'node verificar.mjs', maxCorrecciones: 1, timeoutMinutos: 7, supervisor: {},
  }));
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz la tarea v3.\n', 'utf8');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: uno.\n', 'utf8');
  // Restos de un intento anterior en la carpeta de la foto.
  fs.mkdirSync(path.join(bloque, 'supervisor', 'tiempo-r0-implementador-1'), { recursive: true });
  fs.writeFileSync(path.join(bloque, 'supervisor', 'tiempo-r0-implementador-1', 'resto.txt'), 'x');
  const sup = (accion) => ({ salida: { type: 'result', subtype: 'success', is_error: false, result: '', session_id: 's', structured_output: { accion, tipoCausa: 'ninguna', causa: `c-${accion}`, evidencia: ['diff.txt'] }, usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 0 } });
  const veredicto = { veredicto: 'APROBADO', criterios: [{ id: 'C1', cumple: true, evidencia: 'ok' }], hallazgos: [], resumen: 'ok' };
  const escAgy = path.join(raiz, 'agy.json');
  const escCl = path.join(raiz, 'cl.json');
  const revisando = path.join(raiz, 'revisando.flag');
  fs.writeFileSync(escAgy, JSON.stringify([
    { escribir: { 'src/nuevo.js': 'export const n = 1;\n' }, stdoutParcial: 'linea parcial v3\n', esperarArchivo: revisando, esperarMs: 500, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
    { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: veredicto } },
  ]));
  fs.writeFileSync(escCl, JSON.stringify([sup('continuar'), { ...sup('extender'), avisarArchivo: revisando }]));
  const r = spawnSync(process.execPath, [RUTA_CICLO, bloque], {
    cwd: raiz, encoding: 'utf8', windowsHide: true,
    env: {
      ...process.env, CICLO_AGY: AGY_FALSO, AGY_FALSO_ESCENARIO: escAgy, CICLO_CLAUDE: CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: escCl,
      CICLO_ESTADO_CUOTA: path.join(raiz, 'estado', 'cuota.json'), CICLO_PROCESOS_CMD: 'ninguno', CICLO_CUPO_NAN: path.join(raiz, 'sin-cupo.json'),
      CLAUDE_CONFIG_DIR: path.join(raiz, 'cl-cfg'), CICLO_AGY_CONVERSACIONES: path.join(raiz, 'agy-conv'),
      // El aviso va despues de un turno corto con arranque lento.
      CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '20000',
    },
  });
  assert.equal(r.status, 0, r.stderr);
  const fotoDir = path.join(bloque, 'supervisor', 'tiempo-r0-implementador-1');
  assert.deepEqual(fs.readdirSync(fotoDir).sort(), ['diff.txt', 'foto.json', 'log-cola.txt']);
  const v = validarFoto(fotoDir);
  assert.equal(v.ok, true, v.motivo);
  assert.deepEqual(v.foto.turno, { rol: 'implementador', motor: 'agy', modelo: 'gemini-4-hydrogen-high', ronda: 0, minutosTranscurridos: 0, timeoutMinutos: 7, extensiones: 0 });
  assert.equal(v.foto.evento, 'tiempo');
  assert.equal(v.foto.revisionAnterior, null);
  assert.match(v.foto.detalleEvento, /Llamadas no disponibles: no se encontro/);
  assert.match(fs.readFileSync(path.join(fotoDir, 'diff.txt'), 'utf8'), /\?\? src\/nuevo\.js/);
  assert.equal(fs.readFileSync(path.join(fotoDir, 'log-cola.txt'), 'utf8'), 'linea parcial v3');
  const res = JSON.parse(fs.readFileSync(path.join(bloque, 'resultado.json'), 'utf8'));
  assert.equal(res.estado, 'APROBADO');
  const ll = res.supervisor.llamadas.filter((l) => l.evento === 'tiempo');
  assert.equal(ll.length, 1);
  assert.equal(ll[0].turno, 'r0-implementador');
  assert.equal(fs.existsSync(path.join(bloque, 'avisos.md')), false);
});
