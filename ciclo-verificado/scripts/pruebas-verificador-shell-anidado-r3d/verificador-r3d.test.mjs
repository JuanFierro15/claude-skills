// Pruebas propias del verificador del bloque r3d-shell-anidado-ante-la-duda.
// Casos exactos de los criterios C1, C2, C3 y C4.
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

describe('verificador r3d: criterios exactos', () => {
  test('C1: continuacion de linea informa en cualquier posicion', () => {
    const barra = '\\';
    const salto = '\n';
    for (const command of [
      `echo {${barra}${salto}#}; bash -c "cat C:/secreto.txt"`,
      `echo }${barra}${salto}#; bash -c "cat C:/secreto.txt"`,
      `bash -c 2> ${barra}${salto}  /dev/null "cat C:/secreto.txt"`,
      `bash -c 2>${barra}${salto}&1 "cat C:/secreto.txt"`,
      `bash -c 2${barra}${salto}>/dev/null "cat C:/secreto.txt"`,
      `bash -c ${barra}${salto}  "cat C:/secreto.txt"`,
    ]) {
      unicoFuera(command);
    }
    // Bash une la continuacion de linea antes de leer, tambien dentro de
    // comillas dobles y al empezar la palabra del destino de una redireccion.
    for (const command of [
      `bash -c ${barra}${salto}  "ls"`,
      `echo "a ${barra}${salto} b" ; bash -c "ls"`,
      `bash -c 2> ${barra}${salto}/dev/null "ls"`,
    ]) {
      esNada(command);
    }
    esNada(`node --test ${barra}${salto}  a.mjs`);
  });

  test('C2: redirecciones', () => {
    for (const command of [
      'bash -c >|/dev/null "cat C:/secreto.txt"',
      'bash -c >| salida.log "cat C:/secreto.txt"',
      'bash -c <&- "cat C:/secreto.txt"',
      'bash -c <&0 "cat C:/secreto.txt"',
      'cmd //c 0<&1 "type C:/secreto.txt"',
      'bash -c > | "cat C:/secreto.txt"',
      'bash -c > & "cat C:/secreto.txt"',
      'bash -c > ; "cat C:/secreto.txt"',
      'bash -c > ( "cat C:/secreto.txt"',
      'bash -c > ) "cat C:/secreto.txt"',
      'bash -c <\n"cat C:/secreto.txt"',
      'bash -c >',
      'bash -c <',
      // &> y &>> no parten el segmento; la cadena queda en el segmento de bash.
      'bash -c &>salida.log "cat C:/secreto.txt"',
      'bash -c &>>salida.log "cat C:/secreto.txt"',
      'bash -c &>salida.log "bash -c \\"cat C:/secreto.txt\\""',
      // `-` de la duplicacion: no es una palabra de destino.
      'bash -c <&-../../x',
      'bash -c >&-../../x "ls"',
    ]) {
      unicoFuera(command);
    }
    for (const command of [
      'bash -c >|salida.log "ls"',
      'bash -c <&- "ls"',
      'bash -c >&- "ls"',
      'bash -c 2>&1 "ls"',
      'bash -c >&1 "ls"',
      'bash -c <&0 "ls"',
      'bash -c >&2 "ls"',
      // `&>>` consume los dos >: el `>` no vuelve a ser un operador.
      'bash -c &>>salida.log "ls"',
      'bash -c 2>/dev/null "ls"',
      'bash -c <>lectura "ls"',
      'bash -c <<<"palabra" "ls"',
    ]) {
      esNada(command, undefined);
    }
  });

  test('C3: cadena interna ilegible informa aunque no nombre una terminal', () => {
    esNada('bash -c "ls \\\\\n  a.txt"');
    unicoFuera("bash -c \"ls 'a.txt\"");
    esNada('bash -c "ls a.txt"');
  });

  test('C4: sintaxis que el tokenizador de main no modela informa', () => {
    for (const command of [
      "bash -c \"# don't\ncd && cat 'secreto.txt'\"",
      "bash -c 'echo \"\\\"\"; cd; cat \"secreto.txt\"'",
      "bash -c \"# don't\ncp --target-directory=C:/otra 'a.txt'\"",
      "bash -c 'echo \"\\\"\"; cp \"--target-directory=C:/otra\" \"a.txt\"'",
      "bash -c 'echo \"\\\"\"; git \"-CC:/otra\" status'",
      "bash -c 'echo \"\\\"\"; git -C \"D:otro\" status'",
      'bash -c "ls # nada"',
      // Un heredoc dentro de la cadena informa aunque su cuerpo no nombre rutas.
      'bash -c "cat <<EOF\nhola\nEOF"',
      'bash -c "cat <<-EOF\nhola\nEOF"',
      "bash -c \"echo \\'x\\'\"",
    ]) {
      unicoFuera(command);
    }
    unicoFuera("bash -c 'echo \"\\\"\"; cd ..; cat \"../secreto.txt\"'", { workdir: 'C:/repo/proyecto/sub' });
    unicoFuera("bash -c 'echo \"\\\"\"; cd ..; cd ..; ls \"a\"'", { workdir: 'C:/repo/proyecto/sub' });
    // Aviso de mas aceptado: la lectura de cmd parte las comillas simples y
    // abre la cadena de bash igual que la lectura POSIX.
    unicoFuera("cmd //c \"bash -c 'cat ./a.txt'\"");
    for (const command of [
      'bash -c "echo \\"hola\\""',
      'bash -c "ls"',
      'bash -c "cat a.txt"',
      'bash -c "echo \'hola\'"',
    ]) {
      esNada(command);
    }
  });
});
