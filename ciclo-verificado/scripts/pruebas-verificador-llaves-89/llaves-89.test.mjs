// Pruebas del verificador del bloque B9.1 (issue #89): llaves armadas como bash
// y tope de carpetas. Los esperados van escritos a mano.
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

describe('verificador B9.1: llaves armadas', () => {
  for (const command of [
    "bash -c '{cp,--target-directory=C:/otra,a.txt}'",
    'bash {-c,cd}',
    '{cp,--target-directory=C:/otra,a.txt}',
    '{bash,-c,cd}',
    '{cd,}',
    'bash -c "{cd,}"',
    '{git,-C..,status}',
    'bash {-c,{cd,}}',
    '{cp,{--target-directory=C:/otra,a.txt}}',
    '{c"p",--target-directory=C:/otra,a.txt}',
    '{echo,#}; {bash,-c,cd}',
    'cmd //c "bash {-c,cd}"',
  ]) {
    test(`C1: un unico fuera: ${command}`, () => assert.deepEqual(clases(command), ['fuera']));
  }

  for (const command of [
    'bash {-c,ls}',
    'bash {a,b}.sh',
    'sh -n test/{a,b}.sh',
    'mkdir -p src/{a,b}/{c,d}',
    'cp a.{js,ts} dest/',
    'echo {1..100}',
    'echo {a,b}{c,d}{e,f}{g,h}{i,j}{k,l}',
    "echo '{cd,}'",
    'echo "{cd,}"',
    "{echo,'{cd,}'}",
    '{echo,"a}b",cd}',
    'echo $\\{cd,}',
    'cd sub && bash -c "cd a && ls"',
    'echo a{b}c',
    '{ ls; }',
    'if true; then { ls; }; fi',
    'git show HEAD@{1}',
    'bash -c {}',
    'bash -c {fd[0]} "ls"',
  ]) {
    test(`C2: no se informa: ${command}`, () => assert.deepEqual(clases(command), []));
  }

  test('la expansion en segundo y ultimo lugar, y repetida', () => {
    for (const command of [
      'ls && {cd,}',
      'ls; ls; {cp,--target-directory=C:/otra,a.txt}',
      '{echo,a}; {echo,b}; {cd,}',
      '{echo,a} && {cp,--target-directory=C:/otra,a.txt} && ls',
      '{cd,}; {cd,}',
    ]) {
      assert.deepEqual(clases(command), ['fuera'], command);
    }
  });

  test('una comilla doble escapada dentro de comillas dobles no cierra la comilla', () => {
    assert.deepEqual(clases('{bash,-c,cd,"\\""}'), ['fuera']);
    assert.deepEqual(clases('{cp,"\\"",--target-directory=C:/otra}'), ['fuera']);
    assert.deepEqual(clases('{cp,"\\"}",a}'), []);
  });

  test('un cd armado cuenta como carpeta para lo que sigue', () => {
    assert.deepEqual(clases('{cd,sub}; ls'), []);
    assert.deepEqual(clases('{cd,sub}; bash -c "cat ../../x"'), ['fuera']);
  });

  test('un destino de redireccion no se arma', () => {
    assert.deepEqual(clases('ls; >c{x,d}'), []);
    assert.deepEqual(clases('echo a >x{y,z}'), []);
  });

  test('el tope de 64 palabras con el valor exacto en un solo grupo', () => {
    // 64 alternativas de una letra y numero: a01..a64.
    const lista = (n) => Array.from({ length: n }, (_, k) => `a${k + 1}`).join(',');
    assert.deepEqual(clases(`echo {${lista(64)}}`), []);
    assert.deepEqual(clases(`echo {${lista(65)}}`), ['fuera']);
  });

  test('C5: 16 carpetas no informan y 17 si, tambien con cd distintos', () => {
    assert.deepEqual(clases('{cd a}'.repeat(15)), []);
    assert.deepEqual(clases('{cd a}'.repeat(16)), ['fuera']);
  });

  test('C5: la carpeta base se conserva en el tope', () => {
    // `../b1` solo sale desde la base; las 15 agregadas son mas profundas.
    assert.deepEqual(clases(`${'{cd a}'.repeat(15)}{bash -c "cat ../x"}`), ['fuera']);
    assert.deepEqual(clases(`${'{cd a}'.repeat(15)}{bash -c "ls"}`), []);
  });

  test('C7: la cadena de cmd o PowerShell da lo de su lectura POSIX', () => {
    assert.deepEqual(clases('powershell -c "{cd,}"'), ['fuera']);
    assert.deepEqual(clases('cmd //c "{cd,}"'), ['fuera']);
    assert.deepEqual(clases('powershell -c "{ls,}"'), []);
    assert.deepEqual(clases('cmd //c "{ls,}"'), []);
    for (const dialecto of ['cmd', 'powershell']) {
      const palabras = leerSegmentos('{cd,}', dialecto).segmentos.flatMap((segmento) => segmento.palabras);
      assert.ok(palabras.every((palabra) => !palabra.llaves), dialecto);
    }
  });
});
