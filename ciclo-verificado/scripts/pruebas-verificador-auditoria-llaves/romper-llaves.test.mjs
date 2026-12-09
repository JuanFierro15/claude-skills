// Rompimiento extra: llaves anidadas, pegadas y otros bordes.
import test from 'node:test';
import { auditarAccesosOpencode } from '../lib/auditoria.mjs';
import { auditarAccesosOpencode as auditarMain } from '../pruebas/auditoria-main.mjs';

const repo = 'C:/Users/ana/Mis Proyectos/app';
const bloqueDir = 'C:/Users/ana/plan/bloques/b1';
const temporales = ['C:/Users/ana/AppData/Local/Temp', 'C:/Users/ana/.local/share/opencode'];

function evento(command, workdir = repo) {
  return { type: 'tool_use', part: { type: 'tool', tool: 'bash', state: { input: { command, workdir } } } };
}

test('rompimiento: bordes de la llave suelta', () => {
  const comandos = [
    // Deberia informarse (fuera+w o fuera):
    'f() { { cp a.txt $DEST; }; }; f',
    '{ { cp a.txt $DEST; }; }',
    'f(){ mkdir ../../fuera; } 2>&1',
    'f(){ mkdir ../../fuera; } >/dev/null; f',
    'f(){ cp a.txt "../../fuera x"; }; f',
    'f(){ cp a.txt ../../fuera; }; f; cd /tmp; pwd',
    'pushd ../..; f(){ mkdir ../../fuera; }; f',
    'f(){ mkdir ../fuera2/../fuera; }; f',
    'f(){ mkdir ../../fuera; }; f # ',
    'f() { cp a.txt $DEST; }; f && echo listo',
    'case x in a) { cp a.txt $DEST; } ;; esac',
    // No deberia informarse:
    'f() { echo "a { b" $HOME; }; f',
    'echo `{` $HOME',
    'echo "${X}" {a,b}',
    'F(){ echo x; }; F',
    'f(){ cp a.txt dentro.txt; }; f',
    'f(){ cp a.txt C:/Users/ana/AppData/Local/Temp/x; }; f',
    'grep "{" *.mjs $HOME 2>/dev/null',
    'sed "s/{/X/" a.txt; cat a.txt',
    'f(){ mkdir ../../fuera; }; f || true',
  ];
  for (const comando of comandos) {
    const nueva = auditarAccesosOpencode([evento(comando)], { repo, bloqueDir, temporales });
    const vieja = auditarMain([evento(comando)], { repo, bloqueDir });
    console.log(JSON.stringify({ comando, nueva: nueva.map((a) => [a.clase, a.escritura]), vieja: vieja.length }));
  }
});
