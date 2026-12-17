// Pruebas del verificador del bloque B5.4-lector-por-construccion.
// Comprueba los criterios C1 a C8 con los comandos como texto literal entero,
// compara con la auditoria de HEAD (copiada en `head/`) e intenta romper el
// lector nuevo con casos que los criterios no nombran.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';

import { auditarAccesosOpencode, leerSegmentos } from '../ciclo.mjs';
import { auditarAccesosOpencode as auditarConHead } from './head/auditoria.mjs';

const DIR_AQUI = path.dirname(fileURLToPath(import.meta.url));
const AUDITORIA = path.resolve(DIR_AQUI, '..', 'lib', 'auditoria.mjs');

const REPO = 'C:/repo/proyecto';
const ALCANCE = { repo: REPO, bloqueDir: 'C:/bloques/b1', temporales: ['C:/Temp'] };
const evento = (command) => ({
  type: 'tool_use',
  sessionID: 's',
  part: { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command, workdir: REPO }, output: 'ok' } },
});
const clases = (command) => auditarAccesosOpencode([evento(command)], ALCANCE).map((a) => a.clase);
const clasesHead = (command) => auditarConHead([evento(command)], ALCANCE).map((a) => a.clase);
const unicoFuera = (command) => assert.deepEqual(clases(command), ['fuera'], command);
const esNada = (command) => assert.deepEqual(clases(command), [], command);
const informa = (command) => assert.ok(clases(command).length > 0, command);

describe('B5.4 verificador: criterios', () => {
  test('C1: casos del revisor dan un unico fuera; en HEAD dan [] salvo c^md', () => {
    const casos = [
      "# \"\nbas'h' -c \\\n  'cp --target-directory=C:/otra a.txt' # \"",
      "$'\\x62ash' -c \\\n  \"cp --target-directory=C:/otra a.txt\"",
      "$'\\142ash' -c \\\n  \"cp --target-directory=C:/otra a.txt\"",
      "$'\\u0062ash' -c \\\n  \"cp --target-directory=C:/otra a.txt\"",
      "$'\\U00000062ash' -c \\\n  \"cp --target-directory=C:/otra a.txt\"",
      'C:ba"s"h.exe -c "cp --target-directory=C:/otra a.txt"',
      'bash -c {fd[a[0]]}>/dev/null "cp --target-directory=C:/otra a.txt"',
    ];
    for (const command of casos) {
      unicoFuera(command);
      assert.deepEqual(clasesHead(command), [], `HEAD ${command}`);
    }
    unicoFuera('c^md /c "copy a.txt C:\\otra"');
    assert.deepEqual(clasesHead('c^md /c "copy a.txt C:\\otra"'), ['fuera']);
  });

  test('C2: continuacion de linea', () => {
    for (const command of [
      'echo {\\\n#}; bash -c "cat C:/secreto.txt"',
      'echo }\\\n#; bash -c "cat C:/secreto.txt"',
      'bash -c 2> \\\n  /dev/null "cat C:/secreto.txt"',
      'bash -c 2\\\n>/dev/null "cat C:/secreto.txt"',
      'bash -c \\\n  "cat C:/secreto.txt"',
      'ba\\\nsh -c "cp --target-directory=C:/otra a.txt"',
      'echo a # c \\\nbash -c "cat C:/secreto.txt"',
      'bash -c \\\r\n  "cp --target-directory=C:/otra a.txt"',
      'bash -c "cat <<EOF\nx \\\nEOF"',
    ]) {
      unicoFuera(command);
    }
    for (const command of [
      'node --test \\\n  a.mjs',
      'echo abc \\\ndef',
      'bash -c \\\n  "ls"',
      'bash -c "ls \\\n  a.txt"',
      'echo abc\\',
    ]) {
      esNada(command);
    }
    // Dentro de comillas simples no se quita: el texto sigue con su `\` y salto.
    const simple = leerSegmentos("echo 'a \\\nb'", 'posix');
    assert.equal(simple.segmentos[0].palabras[1].valor, 'a \\\nb');
    // Dentro de un comentario no se quita: el salto separa comandos.
    const comentario = leerSegmentos('ls # x \\\necho b', 'posix');
    assert.deepEqual(
      comentario.segmentos.map((s) => s.palabras.map((p) => p.valor)).filter((p) => p.length > 0),
      [['ls'], ['echo', 'b']],
    );
  });

  test('C3: <( >( y destinos', () => {
    assert.deepEqual(clases('cat <(cp a.txt $DEST)'), ['variable']);
    assert.deepEqual(clases('echo hola > `echo $DEST`'), ['variable']);
    esNada('diff <(ls a) <(ls b)');
    unicoFuera('cat < <(bash -c "cp --target-directory=C:/otra a.txt")');
    unicoFuera('tee >(bash -c "cp --target-directory=C:/otra a.txt")');
    unicoFuera('bash -c "ls"2>(;');
    unicoFuera('bash -c &"ls"&<& >(');
  });

  test('C4: $\'...\' y D3c', () => {
    esNada("echo $'\\'' \\\n  c");
    unicoFuera("bas$''h -c \"cp --target-directory=C:/otra a.txt\"");
    unicoFuera("ba$'s'x -c \"cp --target-directory=C:/otra a.txt\"");
    unicoFuera("bas$'\\\\'h -c \"cp --target-directory=C:/otra a.txt\"");
    esNada("printf $'a\\n' > b.txt");
  });

  test('C5: D3b', () => {
    unicoFuera('bash -c {fd[0]}>/dev/null "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c {a_1[i+1]}>/dev/null "cp --target-directory=C:/otra a.txt"');
    esNada('bash -c {fd[0]}>/dev/null "ls"');
    esNada('bash -c {fd[0],fd[1]} "ls"');
  });

  test('C6: los nombres de la lectura tolerante ya no existen y lo ilegible informa', () => {
    const fuente = fs.readFileSync(AUDITORIA, 'utf8');
    for (const nombre of [
      'nombraUnaTerminal',
      'nombraTerminalPosix',
      'nombraTerminalWindows',
      'esNombreDeTerminal',
      'RE_NOMBRA_TERMINAL',
      'SEPARADORES_PALABRA_TOLERANTE',
      'leerSegmentoComillaDoble',
      'leerSegmentoComillaDolarSimple',
    ]) {
      assert.ok(!fuente.includes(nombre), nombre);
    }
    unicoFuera('echo "abc');
    unicoFuera("bash -c \"ls 'a.txt\"");
  });

  test('C7: negativos que siguen valiendo', () => {
    for (const nombre of ['bas"h"x', '.\\tools\\bashx', 'push', 'bash2', 'xbas"h"', 'ba"s".exeh']) {
      esNada(nombre + ' -c \\\n  "cp --target-directory=C:/otra a.txt"');
    }
    esNada('C:bashx -c "cp --target-directory=C:/otra a.txt"');
  });

  test('C8: bash -c repetido 2000 veces sigue dando []', () => {
    const inicio = Date.now();
    assert.deepEqual(clases('bash -c '.repeat(2000) + 'ls'), []);
    assert.ok(Date.now() - inicio < 1000, `${Date.now() - inicio} ms`);
  });
});

describe('B5.4 verificador: intentos de romperlo', () => {
  test('continuacion en el segundo y el ultimo tramo, y varias seguidas', () => {
    unicoFuera('b\\\na\\\ns\\\nh -c "cp --target-directory=C:/otra a.txt"');
    unicoFuera('ls; echo a \\\nb; bas\\\nh -c "cat C:/secreto.txt"');
    esNada('ls; echo a \\\nb; ls \\\n  -l');
    esNada('echo abc \\\n');
    esNada('echo abc\\\\');
  });

  test('continuacion dentro de $( y de acentos graves, y comentario en $(', () => {
    unicoFuera('echo $(ba\\\nsh -c "cat C:/secreto.txt")');
    unicoFuera('echo `ba\\\nsh -c "cat C:/secreto.txt"`');
    unicoFuera('echo $(#a \\\nbash -c "cat C:/secreto.txt")');
  });

  test('$"..." con continuacion se une como comillas dobles', () => {
    esNada('echo $"a \\\n b"');
    unicoFuera('echo $"a \\\n b"; bash -c "cat C:/secreto.txt"');
  });

  test('\\ con \\r no se une y el texto informa aunque no nombre terminal', () => {
    informa('echo a \\\r\nb');
  });

  test('<( con terminal en el primero, el segundo y el ultimo', () => {
    unicoFuera('diff <(bash -c "cat C:/secreto.txt") <(ls b)');
    unicoFuera('diff <(ls a) <(bash -c "cat C:/secreto.txt")');
    unicoFuera('diff <(ls a) <(ls b) <(ls c) <(bash -c "cat C:/secreto.txt")');
  });

  test('destinos con $( y acento grave que nombran una terminal', () => {
    informa('echo hola > $(bash -c "cat C:/secreto.txt")');
    assert.ok(clases('echo hola > $(bash -c "cat C:/secreto.txt")').includes('fuera'));
    assert.ok(clases('echo hola > `bash -c "cat C:/secreto.txt"`').includes('fuera'));
    informa('echo hola > $(echo C:)/otra/a.txt');
    informa('echo hola > `echo C:`/otra/a.txt');
  });

  test('D3b con >> y con < tras la llave', () => {
    unicoFuera('bash -c {fd[a[0]]}>>/dev/null "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c {fd[a[0]]}<>/dev/null "cp --target-directory=C:/otra a.txt"');
  });

  test('forma Windows con otra unidad y mayusculas', () => {
    unicoFuera('d:BA^SH -c "cp --target-directory=C:/otra a.txt"');
    unicoFuera('C:\\tools\\ba"s"h.exe -c "cp --target-directory=C:/otra a.txt"');
    unicoFuera("p^w's'h -c \"cp --target-directory=C:/otra a.txt\"");
  });

  test('repetir el mismo comando en dos eventos informa los dos', () => {
    const command = "$'\\x62ash' -c \\\n  \"cp --target-directory=C:/otra a.txt\"";
    const lista = auditarAccesosOpencode([evento(command), evento(command)], ALCANCE);
    assert.deepEqual(lista.map((a) => a.clase), ['fuera', 'fuera']);
  });

  test('cmd y PowerShell no unen continuaciones ni leen <(', () => {
    for (const dialecto of ['cmd', 'powershell']) {
      const leido = leerSegmentos('dir a \\\nb', dialecto);
      assert.ok(!leido.error, dialecto);
      const palabras = leido.segmentos.flatMap((s) => s.palabras.map((p) => p.valor));
      assert.ok(palabras.includes('\\'), `${dialecto}: ${JSON.stringify(palabras)}`);
    }
  });

  test('rendimiento con muchas continuaciones y muchos <(', () => {
    let inicio = Date.now();
    esNada('ls \\\n'.repeat(5000) + 'a');
    assert.ok(Date.now() - inicio < 2000, `continuaciones: ${Date.now() - inicio} ms`);
    inicio = Date.now();
    esNada('cat ' + '<(ls) '.repeat(3000));
    assert.ok(Date.now() - inicio < 2000, `<(: ${Date.now() - inicio} ms`);
  });
});

// Ronda 2 del verificador: casos que bash ejecuta (comprobado con Git Bash) y
// que la auditoria nueva no informa; en HEAD dan `fuera`.
describe('B5.4 verificador: comandos que bash ejecuta y no se informan', () => {
  test('un << partido por una continuacion no cuenta como heredoc', () => {
    // bash une `<\` + salto + `<` en `<<'EOF'`; el cuerpo con delimitador entre
    // comillas no une `x \` + salto, asi que el primer `EOF` cierra el heredoc
    // y `bash -c` corre.
    unicoFuera("cat <\\\n<'EOF'\nx \\\nEOF\nbash -c \"cat C:/secreto.txt\"\nEOF");
    unicoFuera("cat <\\\n<-'EOF'\nx \\\nEOF\nbash -c \"cat C:/secreto.txt\"\nEOF");
    assert.deepEqual(clasesHead("cat <\\\n<'EOF'\nx \\\nEOF\nbash -c \"cat C:/secreto.txt\"\nEOF"), ['fuera']);
  });

  test("$$ seguido de ' no abre una comilla $'...'", () => {
    // bash lee `$$` (el PID) y luego `'\'` como comilla simple: `bash -c` corre.
    unicoFuera("echo $$'\\' ; bash -c \"cat C:/secreto.txt\" #'");
    assert.deepEqual(clasesHead("echo $$'\\' ; bash -c \"cat C:/secreto.txt\" #'"), ['fuera']);
  });
});
