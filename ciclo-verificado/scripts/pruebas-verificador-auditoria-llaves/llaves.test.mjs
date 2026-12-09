// Pruebas del verificador para el bloque a6 (llave suelta abre una orden).
import test from 'node:test';
import assert from 'node:assert/strict';

import { auditarAccesosOpencode } from '../lib/auditoria.mjs';
import { auditarAccesosOpencode as auditarMain } from '../pruebas/auditoria-main.mjs';

const repo = 'C:/Users/ana/Mis Proyectos/app';
const bloqueDir = 'C:/Users/ana/plan/bloques/b1';
const temporales = ['C:/Users/ana/AppData/Local/Temp', 'C:/Users/ana/.local/share/opencode'];

function evento(command, workdir = repo) {
  return { type: 'tool_use', part: { type: 'tool', tool: 'bash', state: { input: { command, workdir } } } };
}

function auditar(command) {
  return auditarAccesosOpencode([evento(command)], { repo, bloqueDir, temporales });
}

function auditarMainUno(command) {
  return auditarMain([evento(command)], { repo, bloqueDir });
}

test('sondeo: comandos del bloque a6', () => {
  const comandos = [
    'f() { cp a.txt $DEST; }; f',
    'function f { cp a.txt ../../x.txt; }',
    '{ cp a.txt $DEST; } > salida.log',
    'f(){ mkdir ../../fuera; }',
    'f() { echo $HOME; }; f',
    'find . -name x -exec rm {} \\;',
    'echo {a,b} $HOME',
    "echo '{' $HOME",
    '{ ls; } 2>&1 | tee salida.log',
    'echo "{" ; cp a.txt $DEST',
    // casos de rompimiento del verificador
    'f(){ mkdir "../../fuera"; }; f',
    'f(){ mkdir ../../fuera; }; f; f',
    'f(){ mkdir ../../fuera; }',
    'f(){ cd ../..; }; f',
    'f(){ mkdir ../../fuera; }; g(){ mkdir ../../otra; }; f; g',
    'if true; then { mkdir ../../fuera; }; fi',
    'x={ mkdir ../../fuera; }',
    '{ mkdir ../../fuera; } &',
    'time { mkdir ../../fuera; }',
    'f() { cp a.txt $DEST; }; f # cp dentro',
    'f() {\n  cp a.txt $DEST\n}; f',
    'f(){ mkdir ../../fuera; }; f & wait',
    'f(){ mkdir ../../fuera; }; f || echo fallo',
  ];
  for (const comando of comandos) {
    const nueva = auditar(comando);
    const vieja = auditarMainUno(comando);
    console.log(JSON.stringify({ comando, nueva, vieja }));
  }
});
