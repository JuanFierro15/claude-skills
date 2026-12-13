// Pruebas del verificador del bloque B2.3 (revision de Juan sobre la auditoria de agy).
// Intentan romper la lista blanca de tipos de paso, las acciones de manage_task, el
// campo repetido y el estado 7 en sinSandbox con casos que las pruebas del
// implementador no nombran. Todo el estado va en os.tmpdir() y se borra.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { eventosDesdeConversacionAgy } from '../ciclo.mjs';
import { agregarPasosAgy, campoBytes, campoVarint, mensaje } from '../pruebas/agy-sqlite.mjs';

function carpeta(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-juan-agy-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { base, repo: path.join(base, 'repo'), raiz: path.join(base, 'conv') };
}

let contador = 0;
function leer(c, pasos, { desde } = {}) {
  contador += 1;
  const ruta = path.join(c.raiz, `conv-${contador}.db`);
  agregarPasosAgy(ruta, pasos);
  return eventosDesdeConversacionAgy(ruta, { repo: c.repo, ...(desde !== undefined ? { desde } : {}) });
}

const sinAuditar = (motivo) => ({ disponible: false, motivo });
const cmd = (comando, extra = {}) => ({ herramienta: 'run_command', argumentos: { CommandLine: comando }, ...extra });
const tarea = (argumentos, extra = {}) => ({ herramienta: 'manage_task', argumentos, ...extra });
const llamadaCruda = (nombre = 'run_command', args = '{"CommandLine":"echo a"}') =>
  mensaje(campoBytes(1, 'call_v'), campoBytes(2, nombre), campoBytes(3, args));

describe('verificador B2.3: tipos de paso', () => {
  test('cada tipo sin llamada por separado, entre dos llamadas validas, no cambia el resultado', (t) => {
    const c = carpeta(t);
    for (const tipo of [14, 15, 17, 101]) {
      const res = leer(c, [cmd('uno'), { tipo, sinLlamada: true }, cmd('dos')]);
      assert.equal(res.disponible, true, `tipo ${tipo}`);
      assert.equal(res.eventos.length, 2, `tipo ${tipo}`);
    }
  });

  test('un 101 con llamada como ultimo paso, despues de varios validos, nombra su idx', (t) => {
    const c = carpeta(t);
    const res = leer(c, [cmd('a'), { tipo: 14, sinLlamada: true }, cmd('b'), { tipo: 101, ...cmd('c') }]);
    assert.deepEqual(res, sinAuditar('paso 3: llamada en un paso de tipo 101'));
  });

  test('un tipo sin llamada con 5 -> 4 de largo cero cuenta como llamada', (t) => {
    const c = carpeta(t);
    const res = leer(c, [{ tipo: 17, payloadCrudo: campoBytes(5, campoBytes(4, Buffer.alloc(0))) }]);
    assert.deepEqual(res, sinAuditar('paso 0: llamada en un paso de tipo 17'));
  });

  test('un tipo sin llamada con payload vacio se omite', (t) => {
    const c = carpeta(t);
    const res = leer(c, [{ tipo: 15, payloadCrudo: Buffer.alloc(0) }, cmd('a')]);
    assert.equal(res.disponible, true);
    assert.equal(res.eventos.length, 1);
  });

  test('tipos vecinos de la lista blanca dan tipo de paso desconocido', (t) => {
    const c = carpeta(t);
    for (const tipo of [1, 13, 16, 18, 100, 102, 131, 134, 2147483647]) {
      const res = leer(c, [cmd('a'), { tipo, sinLlamada: true }]);
      assert.deepEqual(res, sinAuditar(`paso 1: tipo de paso desconocido ${tipo}`), `tipo ${tipo}`);
    }
  });

  test('el tipo desconocido gana aunque despues venga un paso valido (el primero manda)', (t) => {
    const c = carpeta(t);
    const res = leer(c, [{ tipo: 133, sinLlamada: true }, tarea({ Action: 'send_input' })]);
    assert.deepEqual(res, sinAuditar('paso 0: tipo de paso desconocido 133'));
  });

  test('un tipo desconocido anterior a desde no se lee', (t) => {
    const c = carpeta(t);
    const res = leer(c, [{ tipo: 133, sinLlamada: true }, cmd('a')], { desde: 1 });
    assert.equal(res.disponible, true);
    assert.equal(res.eventos.length, 1);
  });

  test('un tipo sin llamada con dos campos 4 dentro del 5 da campo repetido', (t) => {
    const c = carpeta(t);
    const cuatro = campoBytes(4, llamadaCruda());
    const res = leer(c, [{ tipo: 14, payloadCrudo: campoBytes(5, mensaje(cuatro, cuatro)) }]);
    assert.deepEqual(res, sinAuditar('paso 0: campo repetido en el protobuf'));
  });

  test('un tipo sin llamada con el campo 5 repetido como varint y como mensaje da campo repetido', (t) => {
    const c = carpeta(t);
    const res = leer(c, [{ tipo: 15, payloadCrudo: mensaje(campoVarint(5, 1), campoBytes(5, campoBytes(1, 'x'))) }]);
    assert.deepEqual(res, sinAuditar('paso 0: campo repetido en el protobuf'));
  });
});

describe('verificador B2.3: manage_task', () => {
  test('acciones parecidas a las conocidas no se omiten', (t) => {
    const c = carpeta(t);
    const casos = [
      ['LIST', '"LIST"'],
      [' list', '" list"'],
      ['kill ', '"kill "'],
      ['send_input', '"send_input"'],
      [true, 'true'],
      [{}, '{}'],
      [['list'], '["list"]'],
    ];
    for (const [valor, json] of casos) {
      const res = leer(c, [cmd('a'), cmd('b'), tarea({ Action: valor })]);
      assert.deepEqual(res, sinAuditar(`paso 2: manage_task con Action ${json}`), json);
    }
  });

  test('una accion conocida se omite con cualquier estado, tambien negada o sin terminar', (t) => {
    const c = carpeta(t);
    for (const estado of [2, 3, 6, 7]) {
      const res = leer(c, [tarea({ Action: 'kill', TaskId: 'x' }, { estado })]);
      assert.deepEqual(res, { disponible: true, eventos: [], comandosSinSandbox: 0 }, `estado ${estado}`);
    }
  });

  test('send_input despues de varias acciones omitidas deja el turno sin auditar con su idx', (t) => {
    const c = carpeta(t);
    const res = leer(c, [tarea({ Action: 'list' }), tarea({ Action: 'status' }), tarea({ Action: 'kill' }), tarea({ Action: 'send_input', Input: 'x' })]);
    assert.deepEqual(res, sinAuditar('paso 3: manage_task con Action "send_input"'));
  });

  test('con la clave Action repetida en el JSON vale la ultima, como en JSON.parse', (t) => {
    const c = carpeta(t);
    const res = leer(c, [{ herramienta: 'manage_task', argumentosCrudo: '{"Action":"list","Action":"send_input"}' }]);
    assert.deepEqual(res, sinAuditar('paso 0: manage_task con Action "send_input"'));
  });

  test('Action escondida en __proto__ cuenta como sin Action', (t) => {
    const c = carpeta(t);
    const res = leer(c, [{ herramienta: 'manage_task', argumentosCrudo: '{"__proto__":{"Action":"list"}}' }]);
    assert.deepEqual(res, sinAuditar('paso 0: manage_task sin Action'));
  });

  test('manage_task sin Action con argumentos vacios da su motivo', (t) => {
    const c = carpeta(t);
    const res = leer(c, [tarea({})]);
    assert.deepEqual(res, sinAuditar('paso 0: manage_task sin Action'));
  });

  test('update_steps y finish con argumentos raros se siguen omitiendo', (t) => {
    const c = carpeta(t);
    const res = leer(c, [
      { herramienta: 'update_steps', argumentos: { Action: 'send_input' } },
      { herramienta: 'finish', argumentos: { Path: '../../fuera.txt' } },
    ]);
    assert.deepEqual(res, { disponible: true, eventos: [], comandosSinSandbox: 0 });
  });
});

describe('verificador B2.3: campo repetido', () => {
  test('el campo 7 repetido como varint en el ultimo nivel de la carpeta da campo repetido', (t) => {
    const c = carpeta(t);
    const llamada = campoBytes(5, campoBytes(4, llamadaCruda()));
    const siete = mensaje(campoBytes(7, '/carpeta'), campoVarint(7, 1));
    const carpetaRuta = campoBytes(140, campoBytes(2, campoBytes(6, campoBytes(2, siete))));
    const res = leer(c, [{ payloadCrudo: mensaje(llamada, carpetaRuta) }]);
    assert.deepEqual(res, sinAuditar('paso 0: campo repetido en el protobuf'));
  });

  test('el campo repetido en el segundo paso nombra el idx de ese paso', (t) => {
    const c = carpeta(t);
    const llamada = campoBytes(5, campoBytes(4, llamadaCruda()));
    const res = leer(c, [cmd('a'), { payloadCrudo: mensaje(llamada, llamada) }]);
    assert.deepEqual(res, sinAuditar('paso 1: campo repetido en el protobuf'));
  });

  test('un campo 1 repetido sin campos 2 y 3 tambien da campo repetido y no llamada incompleta', (t) => {
    const c = carpeta(t);
    const llamada = mensaje(campoBytes(1, 'call_a'), campoBytes(1, 'call_b'));
    const res = leer(c, [{ payloadCrudo: campoBytes(5, campoBytes(4, llamada)) }]);
    assert.deepEqual(res, sinAuditar('paso 0: campo repetido en el protobuf'));
  });

  test('un campo 3 repetido cuando falta el 1 tambien da campo repetido', (t) => {
    const c = carpeta(t);
    const llamada = mensaje(campoBytes(2, 'write_file'), campoBytes(3, '{}'), campoBytes(3, '{"Path":"../../x"}'));
    const res = leer(c, [{ payloadCrudo: campoBytes(5, campoBytes(4, llamada)) }]);
    assert.deepEqual(res, sinAuditar('paso 0: campo repetido en el protobuf'));
  });

  test('el nivel de fuera se lee primero: dos campos 5 con el primero roto por dentro da campo repetido', (t) => {
    const c = carpeta(t);
    const roto = campoBytes(5, Buffer.from([0xff, 0xff]));
    const res = leer(c, [{ payloadCrudo: mensaje(roto, roto) }]);
    assert.deepEqual(res, sinAuditar('paso 0: campo repetido en el protobuf'));
  });

  test('campos que no estan en la ruta pueden repetirse sin problema', (t) => {
    const c = carpeta(t);
    const llamada = campoBytes(5, mensaje(campoBytes(1, 'a'), campoBytes(1, 'b'), campoBytes(4, llamadaCruda())));
    const res = leer(c, [{ payloadCrudo: mensaje(campoVarint(9, 1), campoVarint(9, 2), llamada) }]);
    assert.equal(res.disponible, true);
    assert.equal(res.eventos.length, 1);
  });
});

describe('verificador B2.3: sinSandbox', () => {
  test('un solo run_command negado con BypassSandbox no suma', (t) => {
    const c = carpeta(t);
    const res = leer(c, [cmd('a', { argumentos: { CommandLine: 'a', BypassSandbox: true }, estado: 7 })]);
    assert.equal(res.disponible, true);
    assert.equal(res.comandosSinSandbox, 0);
    assert.equal(res.eventos[0].part.state.error, 'permission denied');
  });

  test('el orden no importa: 3, 7, 6, 7 da 2', (t) => {
    const c = carpeta(t);
    const con = (estado) => cmd('x', { argumentos: { CommandLine: 'x', BypassSandbox: true }, estado });
    const res = leer(c, [con(3), con(7), con(6), con(7)]);
    assert.equal(res.comandosSinSandbox, 2);
  });
});
