// Pruebas del verificador del bloque p2-shell-anidado.
// Reejercitan los criterios C1-C8 con datos propios y casos de rompimiento,
// aparte de las de ciclo.test.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import { auditarAccesosOpencode, eventosDesdeSesionClaude } from '../ciclo.mjs';
import { auditarAccesosOpencode as auditarConMain } from '../pruebas/auditoria-main.mjs';

const REPO = 'C:/repo/proyecto';
const BLOQUE = 'C:/bloques/b1';
const TEMPORAL = 'C:/Temp';
const ALCANCE = { repo: REPO, bloqueDir: BLOQUE, temporales: [TEMPORAL] };

function eventoHerramienta(sessionID, tool, input, estado = {}) {
  return {
    type: 'tool_use',
    sessionID,
    part: { type: 'tool', tool, state: { status: 'completed', input, output: 'ok', ...estado } },
  };
}

const auditar = (command, extra = {}) =>
  auditarAccesosOpencode([eventoHerramienta('s', 'bash', { command, ...extra })], ALCANCE);

const clases = (command, extra = {}) => auditar(command, extra).map((a) => a.clase);

// ---------------------------------------------------------------------------
// C1
// ---------------------------------------------------------------------------

describe('verificador p2: C1, la cadena interna que sale se informa', () => {
  test('lectura fuera con cada terminal, con distinta ruta que las del implementador', () => {
    for (const command of [
      'bash -c "cat ../../secreto.txt"',
      'sh -c \'cat ../../otra/y.txt\'',
      'powershell -c "Get-Content ..\\..\\doc.txt"',
      'cmd //c "type ..\\..\\notas.txt"',
    ]) {
      const lista = auditar(command);
      assert.deepEqual(lista.map((a) => [a.clase, a.escritura]), [['fuera', false]], command);
      assert.equal(lista[0].herramienta, 'bash', command);
    }
  });

  test('la marca de escritura sobrevive dentro de la cadena', () => {
    assert.deepEqual(
      auditar('bash -c "cp notas.txt C:/respaldo/z.txt"').map((a) => [a.clase, a.escritura]),
      [['fuera', true]],
    );
    assert.deepEqual(
      auditar('sh -c \'rm ../../secreto.txt\'').map((a) => [a.clase, a.escritura]),
      [['fuera', true]],
    );
  });

  test('dos cadenas que salen en un mismo comando siguen informando', () => {
    assert.deepEqual(clases('bash -c "cat ../../x" ; bash -c "cat ../../y"'), ['fuera']);
    assert.deepEqual(clases('bash -c "cat ../../x" && sh -c \'cat ../../y\''), ['fuera']);
  });
});

// ---------------------------------------------------------------------------
// C2
// ---------------------------------------------------------------------------

describe('verificador p2: C2, formas de cada terminal y de la opcion', () => {
  test('cada forma busca la cadena interna, con ruta distinta a la del implementador', () => {
    for (const command of [
      'bash -lc "cat ../../salida2.txt"',
      'bash -ec "cat ../../salida2.txt"',
      'bash -o pipefail -c "cat ../../salida2.txt"',
      './bin/bash -c "cat ../../salida2.txt"',
      'zsh -c "cat ../../salida2.txt"',
      'dash -c "cat ../../salida2.txt"',
      'bash.exe -c "cat ../../salida2.txt"',
      'pwsh -Command "Get-Content ../../salida2.txt"',
      'powershell.exe -NoProfile -command "Get-Content ../../salida2.txt"',
      'powershell -Com "Get-Content ../../salida2.txt"',
      'cmd /c type ..\\..\\salida2.txt',
      'cmd /C "type ..\\..\\salida2.txt"',
      'cmd.exe /k "type ..\\..\\salida2.txt"',
      'timeout 5 bash -c "cat ../../salida2.txt"',
    ]) {
      assert.deepEqual(clases(command), ['fuera'], command);
    }
  });

  test('la terminal en minusculas o mayusculas, y con la ruta de Windows invertida', () => {
    assert.deepEqual(clases('CMD /C "type ..\\..\\otra.txt"'), ['fuera']);
    assert.deepEqual(clases('Bash -c "cat ../../otra.txt"'), ['fuera']);
    // La ruta de la terminal con barras invertidas se corta por `\` para
    // encontrar el nombre, y la cadena interna se analiza.
    assert.deepEqual(clases('.\\tools\\bash.exe -c "cat ../../otra.txt"'), ['fuera']);
    assert.deepEqual(clases('.\\tools\\bash.exe "cat ../../otra.txt"'), []);
  });

  test('sin opcion no hay cadena y no se informa (limite del guion)', () => {
    assert.deepEqual(clases('bash script2.sh'), []);
    assert.deepEqual(clases('bash -x script2.sh'), []);
  });

  test('--rcfile no es una opcion de cadena', () => {
    assert.deepEqual(clases('bash --rcfile iniciar.sh -c "ls"'), []);
    // Pero si el script del rcfile sale del repo, el comando suelto ya sale.
    assert.deepEqual(clases('bash --rcfile ../../iniciar.sh -c "ls"'), ['fuera']);
  });
});

// ---------------------------------------------------------------------------
// C3
// ---------------------------------------------------------------------------

describe('verificador p2: C3, la cadena interna usa la misma base', () => {
  test('un nivel de subcarpeta: ../a.txt no sale, ../../a.txt si', () => {
    assert.deepEqual(clases('bash -c "cat ../a.txt"', { workdir: 'C:/repo/proyecto/sub' }), []);
    assert.deepEqual(clases('bash -c "cat ../../a.txt"', { workdir: 'C:/repo/proyecto/sub' }), ['fuera']);
    // La misma cadena anidada tambien con la base del workdir.
    assert.deepEqual(clases('sh -c \'cat ../a.txt\'', { workdir: 'C:/repo/proyecto/sub' }), []);
    assert.deepEqual(clases('sh -c \'cat ../../a.txt\'', { workdir: 'C:/repo/proyecto/sub' }), ['fuera']);
  });

  test('dos niveles de subcarpeta: el limite exacto', () => {
    // Desde C:/repo/proyecto/sub/profundo: dos .. caen en la raiz del repo
    // (dentro), tres salen.
    assert.deepEqual(clases('bash -c "cat ../../a.txt"', { workdir: 'C:/repo/proyecto/sub/profundo' }), []);
    assert.deepEqual(clases('bash -c "cat ../../../a.txt"', { workdir: 'C:/repo/proyecto/sub/profundo' }), ['fuera']);
  });
});

// ---------------------------------------------------------------------------
// C4
// ---------------------------------------------------------------------------

describe('verificador p2: C4, anidado en varios niveles', () => {
  test('dos y tres niveles se informan', () => {
    assert.deepEqual(clases('bash -c "sh -c \'cat ../../profundo.txt\'"'), ['fuera']);
    assert.deepEqual(clases('cmd /c "bash -c \'cat ../../profundo.txt\'"'), ['fuera']);
    assert.deepEqual(clases('cmd /c bash -c "cat ../../profundo.txt"'), ['fuera']);
    assert.deepEqual(clases('bash -c "sh -c \'bash -c \\"cat ../../profundo.txt\\"\'"'), ['fuera']);
  });
});

// ---------------------------------------------------------------------------
// C5
// ---------------------------------------------------------------------------

describe('verificador p2: C5, la clase temporal adentro', () => {
  test('temporal anidada igual que suelta, en cada terminal', () => {
    const suelta = auditar('cat C:/Temp/suelto.txt').map((a) => [a.clase, a.escritura]);
    assert.deepEqual(suelta, [['temporal', false]]);
    for (const command of [
      'bash -c "cat C:/Temp/anidada.txt"',
      'sh -c \'cat C:/Temp/anidada.txt\'',
      'powershell -c "Get-Content C:/Temp/anidada.txt"',
      'pwsh -Command "cat C:/Temp/anidada.txt"',
    ]) {
      assert.deepEqual(auditar(command).map((a) => [a.clase, a.escritura]), [['temporal', false]], command);
    }
    // `cmd /c` da fuera por su `/c` (raiz de `C:`), igual que en `main`.
    assert.deepEqual(
      auditar('cmd /c "type C:\\Temp\\anidada.txt"').map((a) => [a.clase, a.escritura]),
      [['fuera', false]],
    );
  });
});

// ---------------------------------------------------------------------------
// C6
// ---------------------------------------------------------------------------

describe('verificador p2: C6, sin falsas alarmas nuevas', () => {
  test('lo que queda dentro o no es ruta da []', () => {
    for (const command of [
      'bash -c "cat src/a.txt"',
      'bash -c "ls"',
      'bash -c "ls src"',
      'sh -c \'npm test\'',
      'powershell -c "Get-ChildItem src"',
      'pwsh -Command "Get-ChildItem src"',
      'bash -c ""',
      'bash -c "   "',
      'bash -c "echo dentro"',
      './bin/bash -c "ls"',
      'zsh -c "grep patron src/a.txt"',
    ]) {
      assert.deepEqual(auditar(command), [], command);
    }
    // `cmd /c` se lee como la raiz de `C:`, igual que en `main`.
    for (const command of ['cmd /c "dir"', 'cmd /c "echo hola"']) {
      assert.deepEqual(auditar(command).map((a) => a.clase), ['fuera'], command);
    }
  });

  test('la cadena interna con ruta absoluta del repo no se informa y la de fuera se comporta como el suelto', () => {
    assert.deepEqual(auditar('bash -c "cat C:/repo/proyecto/a.txt"'), []);
    // Un workdir dentro del alcance no cortocircuita la cadena interna: se
    // lee desde esa carpeta y da lo mismo que el comando suelto, con valores
    // esperados escritos a mano.
    const workdir = 'C:/repo/proyecto/sub';
    assert.deepEqual(auditar('cat ../a.txt', { workdir }).map((a) => a.clase), []);
    assert.deepEqual(auditar('bash -c "cat ../a.txt"', { workdir }).map((a) => a.clase), []);
    assert.deepEqual(auditar('cat ../../a.txt', { workdir }).map((a) => a.clase), ['fuera']);
    assert.deepEqual(auditar('bash -c "cat ../../a.txt"', { workdir }).map((a) => a.clase), ['fuera']);
    assert.deepEqual(auditar('bash -c "cat C:/Temp/otra.txt"', { workdir }).map((a) => a.clase), ['temporal']);
  });

  test('la cadena anidada con cmd lee su /c como en main', () => {
    // Sin exencion, el `/c` de la cadena interna es la raiz de `C:`, igual que
    // en `main`; la forma `//k` sigue siendo una opcion de Windows.
    for (const command of [
      'bash -c "cmd /c echo dentro"',
      'bash -c "cmd /c dir"',
      'sh -c \'cmd /c echo dentro\'',
      'bash -c "cmd /C \\"echo dentro\\""',
    ]) {
      assert.deepEqual(auditar(command).map((a) => a.clase), ['fuera'], command);
    }
    assert.deepEqual(auditar('bash -c "cmd //k echo dentro"'), []);
  });
});

// ---------------------------------------------------------------------------
// C7
// ---------------------------------------------------------------------------

describe('verificador p2: C7, lo de fuera de la regla sigue igual que main', () => {
  test('interpretes, EncodedCommand y script por archivo dan lo mismo que main', () => {
    for (const command of [
      'python -c "open(\'../../miprueba.txt\')"',
      'node -e "require(\'../../miprueba.txt\')"',
      'powershell -EncodedCommand ZQBjAGgAbwA=',
      'bash script.sh',
      'python -c "open(\'../../miprueba.txt\')" > salida.txt',
    ]) {
      const nueva = auditar(command);
      const main = auditarConMain([eventoHerramienta('s', 'bash', { command })], ALCANCE);
      assert.deepEqual(nueva, main, command);
    }
  });

  test('un interprete dentro de la terminal anidada tampoco es falsa alarma', () => {
    for (const command of [
      'bash -c "python -c \'open(\'../../miprueba.txt\')\'"',
      'bash -c "node -e \'require(\'../../miprueba.txt\')\'"',
    ]) {
      const nueva = auditar(command);
      assert.deepEqual(nueva, [], command);
      assert.deepEqual(nueva, auditarConMain([eventoHerramienta('s', 'bash', { command })], ALCANCE), command);
    }
  });
});

// ---------------------------------------------------------------------------
// C8
// ---------------------------------------------------------------------------

describe('verificador p2: C8, el mismo analisis en los turnos de Claude Code', () => {
  const j = (o) => JSON.stringify(o);
  const uso = (id, name, input, extra = {}) =>
    j({ type: 'assistant', ...extra, message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
  const resultado = (id, extra = {}) =>
    j({
      type: 'user',
      ...extra,
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: 'ok' }] },
    });

  test('un Bash con bash -c que sale se informa como fuera', (t) => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-p2-'));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    const repo = path.join(base, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    const lineas = [
      uso('a1', 'Bash', { command: 'bash -c "cat ../../anidado.txt"', description: 'leer' }),
      resultado('a1', { cwd: repo }),
    ];
    const r = eventosDesdeSesionClaude(lineas, { repo });
    assert.equal(r.disponible, true);
    const accesos = auditarAccesosOpencode(r.eventos, { repo, bloqueDir: path.join(base, 'bloque'), temporales: [TEMPORAL] });
    assert.deepEqual(accesos.map((a) => [a.herramienta, a.clase]), [['bash', 'fuera']]);
    assert.equal(accesos[0].detalle, 'bash -c "cat ../../anidado.txt"');
  });
});
