import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { ejecutarSupervisor, validarFoto, validarVeredictoSupervisor } from '../ciclo.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const RUTA_CICLO = path.join(DIR, '..', 'ciclo.mjs');
const RUTA_CLAUDE_FALSO = path.join(DIR, '..', 'pruebas', 'claude-falso.mjs');
const RUTA_PLANTILLA = path.join(DIR, '..', '..', 'plantillas', 'supervisor.md');

function raiz(t) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-sup-'));
  t.after(() => fs.rmSync(r, { recursive: true, force: true }));
  return r;
}

function foto(evento = 'tiempo') {
  const f = {
    version: 1,
    evento,
    bloque: 'B',
    turno: { rol: 'implementador', motor: 'agy', modelo: 'x', ronda: 2, minutosTranscurridos: 0, timeoutMinutos: 1, extensiones: 3 },
    detalleEvento: 'd',
    llamadas: [
      { herramienta: 'a', detalle: 'b' },
      { herramienta: 'c', detalle: 'd', negado: false },
      { herramienta: 'e', detalle: 'f', negado: true },
    ],
  };
  if (evento === 'revision-previa') delete f.turno;
  return f;
}

function escribir(dir, f) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'foto.json'), JSON.stringify(f), 'utf8');
  return dir;
}

function salida(structured) {
  return {
    type: 'result', subtype: 'success', is_error: false, result: '', session_id: 's',
    structured_output: structured, usage: { input_tokens: 1, output_tokens: 2 }, total_cost_usd: 0.5,
  };
}

function conClaudeFalso(t, esc) {
  const previo = [process.env.CICLO_CLAUDE, process.env.CLAUDE_FALSO_ESCENARIO, process.env.CICLO_TIMEOUT_AGY_MS];
  process.env.CICLO_CLAUDE = RUTA_CLAUDE_FALSO;
  process.env.CLAUDE_FALSO_ESCENARIO = esc;
  delete process.env.CICLO_TIMEOUT_AGY_MS;
  t.after(() => {
    for (const [i, n] of ['CICLO_CLAUDE', 'CLAUDE_FALSO_ESCENARIO', 'CICLO_TIMEOUT_AGY_MS'].entries()) {
      if (previo[i] === undefined) delete process.env[n]; else process.env[n] = previo[i];
    }
  });
  return { ...process.env };
}

function llamadas(esc) {
  const r = `${esc}.llamadas.jsonl`;
  if (!fs.existsSync(r)) return [];
  return fs.readFileSync(r, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

// Oraculo escrito a mano a partir de la tabla y las reglas de la tarea.
const PERMITIDAS = {
  'revision-previa': ['continuar', 'avisar'],
  tiempo: ['extender', 'cancelar', 'relanzar', 'avisar'],
  negacion: ['relanzar', 'cancelar', 'avisar'],
  'veredicto-invalido': ['relanzar', 'avisar'],
};
function esperado(evento, accion, tipo, conMensaje) {
  if (!PERMITIDAS[evento].includes(accion)) return false;
  if ((accion === 'continuar' || accion === 'extender') && tipo !== 'ninguna') return false;
  if ((accion === 'avisar' || accion === 'cancelar') && tipo === 'ninguna') return false;
  if (accion === 'relanzar' && !['infraestructura', 'agente'].includes(tipo)) return false;
  const exige = accion === 'relanzar' && tipo === 'agente';
  return exige === conMensaje;
}

test('verif C3: las 4 x 5 x 5 x 2 combinaciones coinciden con el oraculo', () => {
  let validos = 0;
  for (const evento of Object.keys(PERMITIDAS)) {
    for (const accion of ['continuar', 'extender', 'cancelar', 'relanzar', 'avisar']) {
      for (const tipoCausa of ['infraestructura', 'agente', 'orquestador', 'contenido', 'ninguna']) {
        for (const conMensaje of [false, true]) {
          const v = { accion, tipoCausa, causa: 'c', evidencia: ['e'] };
          if (conMensaje) v.mensajeAgente = 'm';
          const res = validarVeredictoSupervisor(v, evento);
          assert.equal(res.valido, esperado(evento, accion, tipoCausa, conMensaje), `${evento} ${accion} ${tipoCausa} ${conMensaje} ${res.motivo}`);
          if (res.valido) validos += 1;
        }
      }
    }
  }
  // revision-previa: continuar(1)+avisar(4)=5; tiempo: extender 1 + cancelar 4 + relanzar 2 + avisar 4 = 11;
  // negacion: 2+4+4 = 10; veredicto-invalido: 2+4 = 6.
  assert.equal(validos, 32);
});

test('verif C2: herramienta y detalle faltantes en la ultima de tres llamadas; negado texto en la segunda', (t) => {
  const r = raiz(t);
  const a = foto(); delete a.llamadas[2].detalle;
  assert.equal(validarFoto(escribir(path.join(r, 'a'), a)).motivo, 'foto invalida: llamadas[2].detalle debe ser texto');
  const b = foto(); delete b.llamadas[2].herramienta;
  assert.equal(validarFoto(escribir(path.join(r, 'b'), b)).motivo, 'foto invalida: llamadas[2].herramienta debe ser texto');
  const c = foto(); c.llamadas[1].negado = 'false';
  assert.equal(validarFoto(escribir(path.join(r, 'c'), c)).motivo, 'foto invalida: llamadas[1].negado debe ser booleano');
});

test('verif C2: revisionAnterior con cada campo faltante y version 1.0 vs "1"', (t) => {
  const r = raiz(t);
  for (const campo of ['hora', 'accion', 'causa']) {
    const f = foto();
    f.revisionAnterior = { hora: 'h', accion: 'a', causa: 'c' };
    delete f.revisionAnterior[campo];
    assert.equal(validarFoto(escribir(path.join(r, campo), f)).motivo, `foto invalida: revisionAnterior.${campo} debe ser texto`);
  }
  const s = foto(); s.version = '1';
  assert.equal(validarFoto(escribir(path.join(r, 's'), s)).motivo, 'foto invalida: version debe ser 1');
  const n = foto(); n.version = 0;
  assert.equal(validarFoto(escribir(path.join(r, 'n'), n)).ok, false);
});

test('verif C1: revision-previa con turno null, llamadas vacias y revisionAnterior completa', (t) => {
  const r = raiz(t);
  const f = { ...foto('revision-previa'), turno: null, llamadas: [], revisionAnterior: { hora: 'h', accion: 'a', causa: 'c' } };
  const res = validarFoto(escribir(path.join(r, 'x'), f));
  assert.equal(res.ok, true, res.motivo);
});

test('verif C5: ruta relativa: cwd y prompt usan la ruta absoluta; la foto queda igual', async (t) => {
  const r = raiz(t);
  const dir = escribir(path.join(r, 'foto'), foto('negacion'));
  fs.writeFileSync(path.join(dir, 'log-cola.txt'), 'linea\n');
  const esc = path.join(r, 'esc.json');
  fs.writeFileSync(esc, JSON.stringify([{ salida: salida({ accion: 'relanzar', tipoCausa: 'agente', causa: 'c', evidencia: ['llamadas[2]'], mensajeAgente: 'm' }) }]));
  const antes = fs.readdirSync(dir).map((n) => [n, fs.readFileSync(path.join(dir, n), 'utf8')]);
  const relativa = path.relative(process.cwd(), dir);
  const res = await ejecutarSupervisor({
    fotoDir: relativa,
    modelo: 'haiku',
    timeoutMinutos: 1,
    env: conClaudeFalso(t, esc),
  });
  assert.equal(res.ok, true, res.motivo);
  assert.equal(res.veredicto.mensajeAgente, 'm');
  const [ll] = llamadas(esc);
  assert.equal(fs.realpathSync.native(ll.cwd).toLowerCase(), fs.realpathSync.native(dir).toLowerCase());
  const p = ll.argv[ll.argv.indexOf('-p') + 1];
  assert.ok(p.includes(path.resolve(dir)));
  assert.ok(p.includes('relanzar, cancelar, avisar'));
  assert.equal(ll.argv[ll.argv.indexOf('--tools') + 1], 'Read,Glob,Grep');
  assert.equal(ll.argv.filter((a) => a === '--tools').length, 1);
  assert.ok(!ll.argv.some((a) => /^--(allowed|disallowed)Tools/.test(a)));
  const despues = fs.readdirSync(dir).map((n) => [n, fs.readFileSync(path.join(dir, n), 'utf8')]);
  assert.deepEqual(despues, antes);
});

test('verif C6: la plantilla real cubre lo que pide la tarea y solo tiene los tres marcadores', () => {
  const p = fs.readFileSync(RUTA_PLANTILLA, 'utf8');
  const marcadores = [...new Set(p.match(/\{\{[^}]*\}\}/g))].sort();
  assert.deepEqual(marcadores, ['{{ACCIONES}}', '{{EVENTO}}', '{{FOTO}}']);
  for (const frase of ['supervisor del ciclo verificado', 'foto.json', 'No modificas nada', 'no corres comandos', 'preguntas',
    'revision-previa', 'tiempo', 'negacion', 'veredicto-invalido', 'peor error', 'mensajeAgente', 'evidencia', 'JSON del esquema']) {
    assert.ok(p.includes(frase), frase);
  }
});

test('verif C7: escenario con dos pasos: el segundo intento con salida valida da ok tras uno fallido (sin error pegado)', async (t) => {
  const r = raiz(t);
  const dir = escribir(path.join(r, 'foto'), foto('tiempo'));
  const esc = path.join(r, 'esc.json');
  fs.writeFileSync(esc, JSON.stringify([
    { salidaCruda: 'basura' },
    { salida: salida({ accion: 'avisar', tipoCausa: 'contenido', causa: 'c', evidencia: ['x'] }) },
  ]));
  const env = conClaudeFalso(t, esc);
  const uno = await ejecutarSupervisor({ fotoDir: dir, modelo: 'm', env });
  assert.equal(uno.ok, false);
  assert.equal(uno.motivo, 'la salida del supervisor no es JSON');
  const dos = await ejecutarSupervisor({ fotoDir: dir, modelo: 'm', env });
  assert.equal(dos.ok, true, dos.motivo);
  assert.equal(dos.consumo.costoUsd, 0.5);
});

test('verif C8: --supervisar no corre git ni crea archivos en el cwd, y el JSON es uno solo', (t) => {
  const r = raiz(t);
  const dir = escribir(path.join(r, 'foto'), foto('revision-previa'));
  const esc = path.join(r, 'esc.json');
  fs.writeFileSync(esc, JSON.stringify([{ salida: salida({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'c', evidencia: ['x'] }) }]));
  const bin = path.join(r, 'bin');
  fs.mkdirSync(bin);
  const registroGit = path.join(r, 'git.log');
  // git falso que deja rastro si alguien lo llama.
  fs.writeFileSync(path.join(bin, 'git.cmd'), `@echo off\r\necho %* >> "${registroGit}"\r\n`);
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\necho "$@" >> "${registroGit}"\n`, { mode: 0o755 });
  const cwd = path.join(r, 'cwd');
  fs.mkdirSync(cwd);
  const res = spawnSync(process.execPath, [RUTA_CICLO, '--supervisar', dir, '--modelo', 'm'], {
    encoding: 'utf8', cwd, windowsHide: true,
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, Path: `${bin}${path.delimiter}${process.env.PATH}`, CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: esc },
  });
  assert.equal(res.status, 0, res.stderr);
  const obj = JSON.parse(res.stdout);
  assert.equal(obj.ok, true);
  assert.equal(fs.existsSync(registroGit), false);
  assert.deepEqual(fs.readdirSync(cwd), []);
  assert.deepEqual(fs.readdirSync(dir), ['foto.json']);
  assert.equal(res.stderr, '');
});

test('verif C8: --timeout 0, -1, 1.5, abc salen con 2 sin llamar al motor', (t) => {
  const r = raiz(t);
  const dir = escribir(path.join(r, 'foto'), foto('tiempo'));
  const esc = path.join(r, 'esc.json');
  fs.writeFileSync(esc, JSON.stringify([{ salida: salida({ accion: 'extender', tipoCausa: 'ninguna', causa: 'c', evidencia: ['x'] }) }]));
  for (const v of ['0', '-1', '1.5', 'abc', '00']) {
    const res = spawnSync(process.execPath, [RUTA_CICLO, '--supervisar', dir, '--modelo', 'm', '--timeout', v], {
      encoding: 'utf8', windowsHide: true, env: { ...process.env, CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: esc },
    });
    assert.equal(res.status, 2, v);
    assert.match(res.stderr, /^uso: /);
    assert.equal(res.stdout, '');
  }
  const ok = spawnSync(process.execPath, [RUTA_CICLO, '--supervisar', dir, '--modelo', 'm', '--timeout', '1'], {
    encoding: 'utf8', windowsHide: true, env: { ...process.env, CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: esc },
  });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(llamadas(esc).length, 1);
});

// Detalle reportado (no bloqueante): armarPrompt reemplaza {{FOTO}} antes que {{ACCIONES}},
// asi que un marcador dentro del nombre de la carpeta se reemplaza. Queda como todo.
test('verif detalle: una carpeta cuyo nombre trae {{ACCIONES}} llega intacta al prompt', { todo: 'detalle reportado al implementador' }, async (t) => {
  const r = raiz(t);
  const dir = escribir(path.join(r, 'x{{ACCIONES}}y'), foto('tiempo'));
  const esc = path.join(r, 'esc.json');
  fs.writeFileSync(esc, JSON.stringify([{ salida: salida({ accion: 'extender', tipoCausa: 'ninguna', causa: 'c', evidencia: ['x'] }) }]));
  const res = await ejecutarSupervisor({ fotoDir: dir, modelo: 'm', env: conClaudeFalso(t, esc) });
  assert.equal(res.ok, true, res.motivo);
  const [ll] = llamadas(esc);
  const p = ll.argv[ll.argv.indexOf('-p') + 1];
  assert.ok(p.includes(path.resolve(dir)), 'la ruta de la foto quedo alterada en el prompt');
});
