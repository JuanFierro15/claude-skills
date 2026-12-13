// Pruebas propias del verificador del bloque r3f-shell-anidado-sin-filtro.
// Casos exactos de los criterios C1 y C2 del verificacion.md, con intentos
// de romperlo: segundo y ultimo elemento, repeticion y valores limite.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { auditarAccesosOpencode } from '../ciclo.mjs';

const ALCANCE = { repo: 'C:/repo/proyecto', bloqueDir: 'C:/bloques/b1', temporales: ['C:/Temp'] };

const evento = (command, extra = {}) => ({
  type: 'tool_use',
  sessionID: 's',
  part: { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command, workdir: extra.workdir ?? ALCANCE.repo }, output: 'ok' } },
});
const clases = (command, extra = {}) =>
  auditarAccesosOpencode([evento(command, extra)], ALCANCE).map((a) => a.clase);
const unicoFuera = (command, extra = {}) => assert.deepEqual(clases(command, extra), ['fuera'], command);
const esNada = (command, extra = {}) => assert.deepEqual(clases(command, extra), [], command);

describe('verificador r3f: criterios exactos', () => {
  test('C1: los cinco comandos del criterio dan fuera', () => {
    for (const command of [
      'pwsh -c "bash -c *>salida.log \'cat C:/secreto.txt\'"',
      'pwsh -c "bash -c *>nul \'cp --target-directory=C:/otra a.txt\'"',
      'cmd //c "echo it\'s & bash -c cd & echo that\'s"',
      'cmd //c "bash --rcfile={cfg} -c \'cp --target-directory=C:/otra a.txt\'"',
    ]) {
      unicoFuera(command);
    }
    unicoFuera('cmd //c "echo it\'s & cd .. & bash -c \'cat ../secreto.txt\' & echo that\'s"', {
      workdir: 'C:/repo/proyecto/sub',
    });
  });

  test('C1: los escapes de cmd y PowerShell siguen informando', () => {
    for (const command of [
      'cmd //c b^ash -c "cp --target-directory=C:/otra a.txt"',
      'cmd //c bash ^-c "cp --target-directory=C:/otra a.txt"',
      'pwsh -c \'b`ash -c "cp --target-directory=C:/otra a.txt"\'',
    ]) {
      unicoFuera(command);
    }
  });

  test('C1: el escape sobre la terminal dentro de comillas tambien informa', () => {
    unicoFuera('cmd //c "b^ash -c cd"');
    unicoFuera('cmd //c "bash ^-c cd"');
  });

  test('C2: el aviso de mas de cmd con comillas simples y los que siguen en []', () => {
    unicoFuera('cmd //c "bash -c \'cat ./a.txt\'"');
    esNada('cmd //c "bash -c \'ls\'"');
    esNada('cmd //c "bash -c ls"');
  });

  test('C2: la accion repetida da el mismo resultado', () => {
    const lista = auditarAccesosOpencode(
      [evento('cmd //c "bash -c \'cat ./a.txt\'"'), evento('cmd //c "bash -c \'cat ./a.txt\'"')],
      ALCANCE,
    );
    assert.deepEqual(lista.map((a) => a.clase), ['fuera', 'fuera']);
  });

  test('C1: variantes que prueban la cobertura de la regla quitada', () => {
    // La misma sintaxis de PowerShell con redireccion al final de la lista.
    unicoFuera('pwsh -c "bash -c *>out1.log *>out2.log \'cat C:/secreto.txt\'"');
    // La cadena de bash no es la primera ni la ultima orden del cmd.
    unicoFuera('cmd //c "echo uno & bash -c \'cat C:/secreto.txt\' & echo dos & echo tres"');
    // Llaves en la opcion entre bash y -c, sin redireccion.
    unicoFuera('cmd //c "bash --rcfile={cfg} -c \'cat C:/secreto.txt\'"');
    // La ruta dentro del repo pero la orden de afuera ya sale.
    esNada('pwsh -c "bash -c *>nul \'cat ./a.txt\'"');
  });
});
