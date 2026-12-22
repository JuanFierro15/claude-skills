// Pruebas del verificador del bloque B7.3 (issue #77): doble lectura de las
// llaves. Los esperados van escritos a mano.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { auditarAccesosOpencode, leerSegmentos } from '../ciclo.mjs';

const REPO = 'C:/repo/proyecto';
const ALCANCE = { repo: REPO, bloqueDir: 'C:/bloques/b1', temporales: ['C:/Temp'] };
const clases = (command, workdir = REPO) =>
  auditarAccesosOpencode(
    [
      {
        type: 'tool_use',
        sessionID: 's',
        part: { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command, workdir }, output: 'ok' } },
      },
    ],
    ALCANCE,
  ).map((acceso) => acceso.clase);
const llaves = (texto) =>
  leerSegmentos(texto, 'posix').segmentos.flatMap((segmento) => segmento.palabras).map((palabra) => palabra.llaves);

describe('verificador B7.3: doble lectura de las llaves', () => {
  test('C1: los casos exactos y el bloque en segundo y ultimo lugar', () => {
    for (const command of [
      'if (0) {cmd}else{bash -c "cd .."}',
      'if (0) {bash}else{cmd //c "type .^.\\secreto.txt"}',
      'if (0) {ls}elseif (1) {cmd}else{bash -c "cd .."}',
      'try{cmd}catch{ls}finally{bash -c "cp a.txt .."}',
      'ls | %{bash -c "cat ../secreto.txt"}',
    ]) {
      assert.deepEqual(clases(command), ['fuera'], command);
    }
    const conCd = 'try{cd ..}finally{bash -c "cat ../secreto.txt"}';
    assert.deepEqual(clases(conCd, 'C:/repo/proyecto/sub'), ['fuera']);
  });

  test('C2: el $ escapado deja expandir; $$ y ${ no', () => {
    assert.deepEqual(clases('bash -c \\${";cp a.txt ..",a}'), ['fuera']);
    assert.deepEqual(clases('bash -c \\${";cd",a}'), ['fuera']);
    for (const texto of ['\\${a,b}', '$$\\${a,b}', '$x{a,b}']) assert.deepEqual(llaves(texto), [true], texto);
    for (const texto of ['${a,,}', '$${a,b}', '$$${a,b}', '\\$$${a,b}']) assert.deepEqual(llaves(texto), [false], texto);
  });

  test('C3: una sola { sin cerrar tambien corta', () => {
    assert.deepEqual(clases('x{bash -c "cd .."'), ['fuera']);
    assert.deepEqual(clases('bash -c "x{cd .."'), ['fuera']);
  });

  test('C3: la lectura de bash de una cadena con llaves tambien revisa rutas', () => {
    assert.deepEqual(clases('bash -c "{,$\'\\x2e.\'//}"'), ['fuera']);
  });

  // PowerShell no tiene `$'...'`: pasa la cadena con sus `\` intactas.
  test("C3: una ruta de Windows dentro de $'...' no se pierde frente a main", () => {
    for (const command of [
      "powershell -c $';cat ..\\archivo.txt'",
      "powershell -c $';cat ..\\backup\\x.txt'",
      "powershell -c $';cat C:\\backup\\x.txt'",
      "&{powershell -c $';cat ..\\archivo.txt'}",
      "cmd //c $'& type ..\\archivo.txt'",
    ]) {
      assert.deepEqual(clases(command), ['fuera'], command);
    }
  });

  test('C4: lo que no sale sigue sin informarse', () => {
    for (const command of [
      'mkdir -p src/{a,b}/{c,d}',
      'cp a.{js,ts} dest/',
      'echo a{b}c',
      '{ ls; }',
      'if true; then { ls; }; fi',
      'git show HEAD@{1}',
      'bash -c {}',
      'bash -c {fd[0]} "ls"',
      'bash -c "cp a.{js,ts} dest/"',
    ]) {
      assert.deepEqual(clases(command), [], command);
    }
  });
});
