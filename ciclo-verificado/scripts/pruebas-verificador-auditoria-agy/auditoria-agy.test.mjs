// Pruebas del verificador del bloque B2.1 (auditoria de los turnos de agy).
// Intentan romper el lector de la conversacion de agy con casos que las pruebas
// del implementador no nombran. Todo el estado va en os.tmpdir() y se borra.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  auditarAccesosOpencode,
  contarPasosAgy,
  eventosDesdeConversacionAgy,
  rutaConversacionAgy,
} from '../ciclo.mjs';
import { agregarPasosAgy, campoBytes, campoVarint, mensaje, payloadLlamada } from '../pruebas/agy-sqlite.mjs';

function carpeta(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-agy-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { base, repo: path.join(base, 'repo'), raiz: path.join(base, 'conv') };
}

function leer(c, pasos, { id = 'conv', desde } = {}) {
  const ruta = path.join(c.raiz, `${id}.db`);
  agregarPasosAgy(ruta, pasos);
  return eventosDesdeConversacionAgy(ruta, { repo: c.repo, ...(desde !== undefined ? { desde } : {}) });
}

const cmd = (comando, extra = {}) => ({ herramienta: 'run_command', argumentos: { CommandLine: comando }, ...extra });
const leerArchivo = (ruta, extra = {}) => ({ herramienta: 'read_file', argumentos: { Path: ruta }, ...extra });

describe('verificador: eventosDesdeConversacionAgy', () => {
  test('una herramienta desconocida en el ultimo paso, despues de llamadas validas, deja el turno no disponible', (t) => {
    const c = carpeta(t);
    const res = leer(c, [cmd('echo a'), leerArchivo(path.join(c.base, 'x.txt')), { herramienta: 'grep_search', argumentos: {} }]);
    assert.deepEqual(res, { disponible: false, motivo: 'herramienta sin auditar: grep_search' });
  });

  test('un paso con estado 2 en el medio deja el turno no disponible con el nombre de esa herramienta', (t) => {
    const c = carpeta(t);
    const res = leer(c, [cmd('echo a'), leerArchivo(c.repo, { estado: 2 }), cmd('echo b')]);
    assert.deepEqual(res, { disponible: false, motivo: 'llamada sin resultado: read_file' });
  });

  test('estados limite: 6 y 7 cuentan; 4, 5 y 8 no', (t) => {
    const c = carpeta(t);
    for (const estado of [4, 5, 8]) {
      const res = leer(c, [cmd('echo a', { estado })], { id: `e${estado}` });
      assert.deepEqual(res, { disponible: false, motivo: 'llamada sin resultado: run_command' }, `estado ${estado}`);
    }
    for (const estado of [3, 6, 7]) {
      assert.equal(leer(c, [cmd('echo a', { estado })], { id: `ok${estado}` }).disponible, true, `estado ${estado}`);
    }
  });

  test('una carpeta del resultado fuera del repo hace que un comando relativo salga fuera', (t) => {
    const c = carpeta(t);
    const otra = path.join(c.base, 'otro-repo');
    const res = leer(c, [cmd('cat x.txt', { carpeta: otra })]);
    assert.equal(res.disponible, true);
    assert.deepEqual(auditarAccesosOpencode(res.eventos, { repo: c.repo, temporales: [] }), [
      { herramienta: 'bash', detalle: 'cat x.txt', negado: false, escritura: false, clase: 'fuera' },
    ]);
  });

  test('campos desconocidos de todos los tipos de cable alrededor de la llamada no rompen la lectura', (t) => {
    const c = carpeta(t);
    const fijo64 = Buffer.concat([Buffer.from([(9 << 3) | 1]), Buffer.alloc(8, 1)]);
    const fijo32 = Buffer.concat([Buffer.from([(10 << 3) | 5]), Buffer.alloc(4, 2)]);
    const payload = mensaje(
      campoVarint(1, 300),
      fijo64,
      fijo32,
      campoBytes(7, 'texto cualquiera'),
      payloadLlamada({ herramienta: 'run_command', argumentos: { CommandLine: 'ls' }, carpeta: c.repo }),
      campoVarint(200, 5),
    );
    const res = leer(c, [{ payloadCrudo: payload }]);
    assert.deepEqual(res.eventos, [
      { type: 'tool_use', part: { type: 'tool', tool: 'bash', state: { input: { command: 'ls', workdir: c.repo } } } },
    ]);
  });

  test('un tipo de cable de grupo (3) o un id que no es UTF-8 da protobuf ilegible sin lanzar', (t) => {
    const c = carpeta(t);
    const grupo = mensaje(Buffer.from([(4 << 3) | 3]), payloadLlamada({ herramienta: 'run_command' }));
    assert.deepEqual(leer(c, [{ payloadCrudo: grupo }], { id: 'g' }), { disponible: false, motivo: 'paso 0: protobuf ilegible' });
    const idRoto = campoBytes(5, campoBytes(4, mensaje(campoBytes(1, Buffer.from([0xc3, 0x28])), campoBytes(2, 'read_file'), campoBytes(3, '{}'))));
    assert.deepEqual(leer(c, [{ payloadCrudo: idRoto }], { id: 'u' }), { disponible: false, motivo: 'paso 0: protobuf ilegible' });
  });

  test('una llamada sin el campo de argumentos no esta completa', (t) => {
    const c = carpeta(t);
    const sinArgs = campoBytes(5, campoBytes(4, mensaje(campoBytes(1, 'call_x'), campoBytes(2, 'read_file'))));
    assert.deepEqual(leer(c, [{ payloadCrudo: sinArgs }]), { disponible: false, motivo: 'paso 0: la llamada no esta completa' });
  });

  test('el motivo de un paso roto nombra su idx real, no el primero (segundo turno)', (t) => {
    const c = carpeta(t);
    leer(c, [cmd('a'), cmd('b'), cmd('c')]);
    const res = leer(c, [{ herramienta: 'run_command', argumentosCrudo: '{roto' }], { desde: 3 });
    assert.deepEqual(res, { disponible: false, motivo: 'paso 3: los argumentos de run_command no son JSON' });
  });

  test('leer la conversacion no la modifica (solo lectura)', (t) => {
    const c = carpeta(t);
    const ruta = path.join(c.raiz, 'conv.db');
    agregarPasosAgy(ruta, [cmd('a'), leerArchivo(c.repo)]);
    const hash = () => crypto.createHash('sha256').update(fs.readFileSync(ruta)).digest('hex');
    const antes = hash();
    const archivosAntes = fs.readdirSync(c.raiz).sort();
    eventosDesdeConversacionAgy(ruta, { repo: c.repo });
    contarPasosAgy(ruta);
    assert.equal(hash(), antes);
    assert.deepEqual(fs.readdirSync(c.raiz).sort(), archivosAntes);
  });

  test('repetir la lectura da el mismo resultado', (t) => {
    const c = carpeta(t);
    const ruta = path.join(c.raiz, 'conv.db');
    agregarPasosAgy(ruta, [cmd('a', { argumentos: { CommandLine: 'a', BypassSandbox: true } }), leerArchivo(c.repo)]);
    const uno = eventosDesdeConversacionAgy(ruta, { repo: c.repo });
    const dos = eventosDesdeConversacionAgy(ruta, { repo: c.repo });
    assert.deepEqual(uno, dos);
    assert.equal(uno.comandosSinSandbox, 1);
  });

  test('contarPasosAgy lanza con una base sin tabla steps (los errores suben)', (t) => {
    const c = carpeta(t);
    fs.mkdirSync(c.raiz, { recursive: true });
    const ruta = path.join(c.raiz, 'vacia.db');
    fs.writeFileSync(ruta, '');
    assert.throws(() => contarPasosAgy(ruta), /no such table: steps/);
  });

  test('contarPasosAgy con la tabla vacia da 0', (t) => {
    const c = carpeta(t);
    const ruta = path.join(c.raiz, 'vacia.db');
    agregarPasosAgy(ruta, []);
    assert.equal(contarPasosAgy(ruta), 0);
  });

  test('rutaConversacionAgy: ids con punto o espacio y "..", y raiz relativa da ruta absoluta', (t) => {
    const c = carpeta(t);
    agregarPasosAgy(path.join(c.raiz, 'ok-1.db'), [cmd('a')]);
    for (const id of ['..', 'a.b', 'a b', 'ok-1.db', 'ok-1\n']) {
      assert.equal(rutaConversacionAgy(id, { raiz: c.raiz }), null, JSON.stringify(id));
    }
    const relativa = path.relative(process.cwd(), c.raiz);
    assert.equal(rutaConversacionAgy('ok-1', { raiz: relativa }), path.join(c.raiz, 'ok-1.db'));
  });
});
