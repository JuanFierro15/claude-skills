// Pruebas del verificador del bloque B2.2 (argumentos incompletos de agy).
// Intentan romper la exigencia del argumento requerido con casos que las pruebas
// del implementador no nombran. Todo el estado va en os.tmpdir() y se borra.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { auditarAccesosOpencode, eventosDesdeConversacionAgy } from '../ciclo.mjs';
import { agregarPasosAgy } from '../pruebas/agy-sqlite.mjs';

function carpeta(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-args-agy-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { base, repo: path.join(base, 'repo'), raiz: path.join(base, 'conv') };
}

function leer(c, pasos, { id = 'conv', desde } = {}) {
  const ruta = path.join(c.raiz, `${id}.db`);
  agregarPasosAgy(ruta, pasos);
  return eventosDesdeConversacionAgy(ruta, { repo: c.repo, ...(desde !== undefined ? { desde } : {}) });
}

const cmd = (comando, extra = {}) => ({ herramienta: 'run_command', argumentos: { CommandLine: comando }, ...extra });

describe('verificador B2.2: argumento requerido', () => {
  test('el motivo nombra el idx real del paso incompleto al leer desde un paso intermedio', (t) => {
    const c = carpeta(t);
    const ruta = path.join(c.raiz, 'conv.db');
    agregarPasosAgy(ruta, [cmd('echo a'), cmd('echo b'), cmd('echo c')]);
    agregarPasosAgy(ruta, [cmd('echo d'), { herramienta: 'edit_file', argumentos: { path: 'a.txt' } }]);
    const res = eventosDesdeConversacionAgy(ruta, { repo: c.repo, desde: 3 });
    assert.deepEqual(res, { disponible: false, motivo: 'paso 4: edit_file sin Path' });
  });

  test('pasos de otro tipo intercalados no cambian el idx del motivo', (t) => {
    const c = carpeta(t);
    const res = leer(c, [{ tipo: 15, sinLlamada: true }, cmd('echo a'), { tipo: 101, sinLlamada: true }, { herramienta: 'search_web', argumentos: { query: '\n\t' } }]);
    assert.deepEqual(res, { disponible: false, motivo: 'paso 3: search_web sin query' });
  });

  test('dos pasos incompletos: gana el primero', (t) => {
    const c = carpeta(t);
    const res = leer(c, [cmd('echo a'), { herramienta: 'read_file', argumentos: {} }, { herramienta: 'run_command', argumentos: {} }]);
    assert.deepEqual(res, { disponible: false, motivo: 'paso 1: read_file sin Path' });
  });

  test('el nombre del argumento distingue mayusculas: path, commandLine y Query no valen', (t) => {
    const c = carpeta(t);
    const casos = [
      [{ herramienta: 'write_file', argumentos: { path: 'a.txt' } }, 'paso 0: write_file sin Path'],
      [{ herramienta: 'run_command', argumentos: { commandLine: 'ls' } }, 'paso 0: run_command sin CommandLine'],
      [{ herramienta: 'search_web', argumentos: { Query: 'x' } }, 'paso 0: search_web sin query'],
    ];
    casos.forEach(([paso, motivo], i) => {
      assert.deepEqual(leer(c, [paso], { id: `c${i}` }), { disponible: false, motivo });
    });
  });

  test('valores no texto: objeto, booleano, null y arreglo dejan el turno sin auditar', (t) => {
    const c = carpeta(t);
    const valores = [{}, true, false, null, [], ['ls'], 0];
    valores.forEach((valor, i) => {
      assert.deepEqual(
        leer(c, [{ herramienta: 'run_command', argumentos: { CommandLine: valor } }], { id: `v${i}` }),
        { disponible: false, motivo: 'paso 0: run_command sin CommandLine' },
        JSON.stringify(valor),
      );
    });
  });

  test('un Path heredado por __proto__ en el JSON no cuenta como argumento', (t) => {
    const c = carpeta(t);
    const res = leer(c, [{ herramienta: 'read_file', argumentosCrudo: '{"__proto__":{"Path":"a.txt"}}' }]);
    assert.deepEqual(res, { disponible: false, motivo: 'paso 0: read_file sin Path' });
  });

  test('valor limite: un solo caracter no blanco vale y "0" tambien', (t) => {
    const c = carpeta(t);
    const res = leer(c, [cmd('0'), { herramienta: 'read_file', argumentos: { Path: ' x ' } }, { herramienta: 'search_web', argumentos: { query: 'q' } }]);
    assert.equal(res.disponible, true);
    assert.deepEqual(res.eventos.map((e) => e.part.state.input.command ?? e.part.state.input.filePath ?? e.part.state.input.query), ['0', ' x ', 'q']);
  });

  test('negada con argumento valido sigue dando el evento con error y la auditoria la marca negada', (t) => {
    const c = carpeta(t);
    const res = leer(c, [{ herramienta: 'write_file', argumentos: { Path: '../../fuera.txt' }, estado: 7 }]);
    assert.equal(res.disponible, true);
    assert.deepEqual(res.eventos, [
      { type: 'tool_use', part: { type: 'tool', tool: 'write', state: { input: { filePath: '../../fuera.txt' }, error: 'permission denied' } } },
    ]);
    assert.deepEqual(auditarAccesosOpencode(res.eventos, { repo: c.repo, temporales: [] }), [
      { herramienta: 'write', detalle: '../../fuera.txt', negado: true, escritura: true, clase: 'fuera' },
    ]);
  });

  test('los demas motivos no cambian: herramienta desconocida, MCP ajeno y argumentos no objeto', (t) => {
    const c = carpeta(t);
    assert.deepEqual(leer(c, [{ herramienta: 'list_dir', argumentos: {} }], { id: 'a' }), {
      disponible: false,
      motivo: 'herramienta sin auditar: list_dir',
    });
    assert.deepEqual(leer(c, [{ herramienta: 'call_mcp_tool', argumentos: { ServerName: 'otro', ToolName: 'x' } }], { id: 'b' }), {
      disponible: false,
      motivo: 'herramienta sin auditar: call_mcp_tool otro/x',
    });
    assert.deepEqual(leer(c, [{ herramienta: 'write_file', argumentosCrudo: '["Path"]' }], { id: 'd' }), {
      disponible: false,
      motivo: 'paso 0: los argumentos de write_file no son un objeto JSON',
    });
  });

  test('internas con argumentos raros y engram sin mas campos se omiten', (t) => {
    const c = carpeta(t);
    const res = leer(c, [
      { herramienta: 'manage_task', argumentos: { Action: 'status', Path: 3 } },
      { herramienta: 'finish', argumentos: {} },
      { herramienta: 'call_mcp_tool', argumentos: { ServerName: 'engram' } },
    ]);
    assert.deepEqual(res, { disponible: true, eventos: [], comandosSinSandbox: 0 });
  });

  test('BypassSandbox se sigue contando y un run_command incompleto con BypassSandbox no se cuenta', (t) => {
    const c = carpeta(t);
    const ok = leer(c, [{ herramienta: 'run_command', argumentos: { CommandLine: 'ls', BypassSandbox: true } }], { id: 'ok' });
    assert.equal(ok.disponible, true);
    assert.equal(ok.comandosSinSandbox, 1);
    const roto = leer(c, [{ herramienta: 'run_command', argumentos: { CommandLine: ' ', BypassSandbox: true } }], { id: 'roto' });
    assert.deepEqual(roto, { disponible: false, motivo: 'paso 0: run_command sin CommandLine' });
  });

  test('repetir la lectura de un turno incompleto da el mismo resultado', (t) => {
    const c = carpeta(t);
    const ruta = path.join(c.raiz, 'conv.db');
    agregarPasosAgy(ruta, [cmd('echo a'), { herramienta: 'write_file', argumentos: { TargetFile: '../../fuera.txt', Content: 'x' } }]);
    const a = eventosDesdeConversacionAgy(ruta, { repo: c.repo });
    const b = eventosDesdeConversacionAgy(ruta, { repo: c.repo });
    assert.deepEqual(a, { disponible: false, motivo: 'paso 1: write_file sin Path' });
    assert.deepEqual(b, a);
  });
});
