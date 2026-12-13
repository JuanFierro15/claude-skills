// Pruebas del verificador del bloque q2-shell-anidado-r2.
// Comprueba C1, C2, C3 y C5 con casos propios (los datos de los criterios y
// variantes para intentar romper), comparando contra `main` donde aplica.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { auditarAccesosOpencode } from '../ciclo.mjs';
import { auditarAccesosOpencode as auditarConMain } from '../pruebas/auditoria-main.mjs';

const ALCANCE = { repo: 'C:/repo/proyecto', bloqueDir: 'C:/bloques/b1', temporales: ['C:/Temp'] };
const ALCANCE_ESPACIOS = {
  repo: 'C:/Users/ana/Mis Proyectos/app',
  bloqueDir: 'C:/bloques/b1',
  temporales: ['C:/Users/ana/Mi Temp'],
};

function evento(command) {
  return {
    type: 'tool_use',
    sessionID: 's',
    part: { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command }, output: 'ok' } },
  };
}

const auditar = (command, alcance = ALCANCE) =>
  auditarAccesosOpencode([evento(command)], alcance).map((a) => a.clase);
// `main` no expone `clase`: se compara la cantidad de accesos.
const main = (command, alcance = ALCANCE) =>
  auditarConMain([evento(command)], alcance).length;

// ---------------------------------------------------------------------------
// C1
// ---------------------------------------------------------------------------

describe('verificador r2: C1, el /c se quita solo cuando cmd es el comando del segmento', () => {
  test('los comandos que main informaba siguen igual (comparacion con main)', () => {
    for (const command of [
      'cp -r src/cmd /c',
      'ls src/cmd /c',
      'ls src/cmd /c README.md',
      'grep cmd /c',
      'echo cmd /c',
      'FOO=bar ls src/cmd /c',
      'src/cmd /c dir',
      'tools/cmd.exe /c dir',
      'tools/cmd /c dir',
      'ls tools/cmd.exe /c',
      'ls "src/mi cmd" /c',
      'dir /c',
      'cmd /rc dir',
      'C:/tools/cmd /c dir',
      'C:/Windows/System32/cmd.exe /c dir',
    ]) {
      assert.equal(auditar(command).length, main(command), `${command}: misma cantidad que main`);
      assert.deepEqual(auditar(command), ['fuera'], `${command}: esperado a mano`);
    }
  });

  test('con cmd como comando del segmento no hay falsa alarma', () => {
    for (const command of [
      'cmd /c dir',
      'cmd /c "type src\\a.txt"',
      'cmd //c dir',
      'CMD.EXE /C dir',
      'cmd /k dir',
      'cmd //k dir',
      'cmd.exe /c dir',
      'FOO=bar cmd /c dir',
      'cmd /c "cmd /c dir"',
      'cmd /k "type src\\a.txt"',
    ]) {
      assert.deepEqual(auditar(command), [], command);
    }
    // Las opciones de una letra que van antes de la cadena (`/d`, `/q`, `/s`)
    // no se neutralizan: `main` las sigue leyendo como la raiz de una unidad.
    for (const command of [
      'cmd /d /c dir',
      'cmd /q /c dir',
      'cmd /s /c dir',
      'FOO=bar cmd /d /c "type src\\a.txt"',
    ]) {
      assert.deepEqual(auditar(command), ['fuera'], command);
    }
    // Lo que va tras la opcion se sigue analizando: la cadena interna que sale se informa.
    assert.deepEqual(auditar('cmd /c "type ..\\..\\x.txt"'), ['fuera']);
    assert.deepEqual(auditar('FOO=bar cmd /c "type ..\\..\\x.txt"'), ['fuera']);
    assert.deepEqual(auditar('cmd /d /k type ..\\..\\x.txt'), ['fuera']);
  });
});

// ---------------------------------------------------------------------------
// C2
// ---------------------------------------------------------------------------

describe('verificador r2: C2, el recorrido de cadenas es lineal', () => {
  const casos = [
    ['cmd /c '.repeat(200) + 'dir', ['fuera']],
    ['pwsh -c '.repeat(200) + 'ls', ['fuera']],
    ['bash -c '.repeat(50) + 'ls', []],
    ['bash -c '.repeat(300) + 'ls', []],
    ['cmd /c '.repeat(500) + 'dir', ['fuera']],
  ];
  for (const [command, esperado] of casos) {
    test(`termina rapido: ${command.slice(0, 30)}...`, () => {
      const inicio = performance.now();
      const resultado = auditar(command);
      const duracion = performance.now() - inicio;
      assert.ok(duracion < 1000, `tardo ${duracion.toFixed(0)} ms`);
      assert.deepEqual(resultado, esperado, command);
    });
  }

  test('una terminal al final y una cadena que sale se siguen informando', () => {
    assert.deepEqual(auditar('echo hola; bash -c "cat ../../x.txt"'), ['fuera']);
    assert.deepEqual(auditar('bash -c "cat a.txt"; cmd /c type ..\\..\\y.txt'), ['fuera']);
    assert.deepEqual(auditar('ls src; bash -c "ls"'), []);
  });
});

// ---------------------------------------------------------------------------
// C3
// ---------------------------------------------------------------------------

describe('verificador r2: C3, una palabra con espacios vuelve entre comillas', () => {
  test('rutas con espacios dentro del repo dan [] y en temporal dan temporal', () => {
    for (const command of [
      'cmd //c type "C:/Users/ana/Mis Proyectos/app/a.txt"',
      'cmd /k type "C:/Users/ana/Mis Proyectos/app/a.txt"',
      'powershell -c "Get-Content \'C:/Users/ana/Mis Proyectos/app/a.txt\'"',
    ]) {
      assert.deepEqual(auditar(command, ALCANCE_ESPACIOS), [], command);
    }
    // PowerShell recibe la ruta con espacios partida en dos palabras: la
    // primera (`C:/Users/ana/Mis`) sale del repositorio.
    for (const command of [
      'powershell -c Get-Content "C:/Users/ana/Mis Proyectos/app/a.txt"',
      'powershell -command Get-Content "C:/Users/ana/Mis Proyectos/app/a.txt"',
      'pwsh -c Get-Content "C:/Users/ana/Mis Proyectos/app/a.txt"',
    ]) {
      assert.deepEqual(auditar(command, ALCANCE_ESPACIOS), ['fuera'], command);
    }
    for (const command of [
      'cmd //c type "C:/Users/ana/Mi Temp/a.log"',
      'cmd /k type "C:/Users/ana/Mi Temp/a.log"',
    ]) {
      assert.deepEqual(auditar(command, ALCANCE_ESPACIOS), ['temporal'], command);
    }
    for (const command of [
      'powershell -c Get-Content "C:/Users/ana/Mi Temp/a.log"',
      'pwsh -Command Get-Content "C:/Users/ana/Mi Temp/a.log"',
    ]) {
      assert.deepEqual(auditar(command, ALCANCE_ESPACIOS), ['fuera'], command);
    }
  });

  test('varias palabras: la segunda y la ultima con espacios tambien se ven', () => {
    assert.deepEqual(
      auditar('cmd /c type a.txt "C:/Users/ana/Mi Temp/b.log"', ALCANCE_ESPACIOS),
      ['temporal'],
    );
    assert.deepEqual(
      auditar('powershell -c Get-Content a.txt "C:/Users/ana/Mis Proyectos/app/b.txt"', ALCANCE_ESPACIOS),
      ['fuera'],
    );
  });

  test('cadena de una sola palabra: una ruta absoluta conserva sus comillas', () => {
    // `cmd` vuelve a leer la linea sin las comillas extremas, asi que la ruta
    // se parte; PowerShell recibe la linea de Windows y tambien la partida.
    assert.deepEqual(auditar('cmd /c "C:/Users/ana/Mis Proyectos/app/a.txt"', ALCANCE_ESPACIOS), ['fuera']);
    assert.deepEqual(auditar('cmd /c "C:/Users/ana/Mi Temp/a.log"', ALCANCE_ESPACIOS), ['fuera']);
    assert.deepEqual(auditar('pwsh -c "C:/Users/ana/Mi Temp/a.log"', ALCANCE_ESPACIOS), ['fuera']);
  });

  test('rearmar el segmento sin las opciones de cmd conserva la ruta con espacios', () => {
    // La ruta de cmd con espacios queda entre comillas: se ve como una sola
    // ruta dentro del repo y no se parte en pedazos.
    assert.deepEqual(auditar('"C:/Users/ana/Mis Proyectos/app/cmd.exe" /c dir', ALCANCE_ESPACIOS), []);
    // Sin rearmar bien, `Files/cmd.exe` o pedazos se verian como rutas distintas.
    assert.deepEqual(
      auditar('"C:/Users/ana/Mis Proyectos/app/cmd.exe" /c "type ..\\..\\x.txt"', ALCANCE_ESPACIOS),
      ['fuera'],
    );
  });

  test('cmd /c "cmd /c dir" da []', () => {
    assert.deepEqual(auditar('cmd /c "cmd /c dir"'), []);
    assert.deepEqual(auditar('cmd //c "cmd /c dir"'), []);
    assert.deepEqual(auditar('cmd /c "cmd /k type ..\\..\\x.txt"'), ['fuera']);
  });
});

// ---------------------------------------------------------------------------
// C5
// ---------------------------------------------------------------------------

describe('verificador r2: C5, terminal con la opcion y nada detras', () => {
  test('da [] sin error', () => {
    for (const command of ['bash -c', 'powershell -c', 'cmd /c', 'cmd /k', 'pwsh -Command', 'sh -c', 'zsh -c']) {
      assert.deepEqual(auditar(command), [], command);
    }
    assert.deepEqual(auditar('cmd /d /c'), ['fuera']);
    assert.deepEqual(auditar('cmd /d dir'), ['fuera']);
    assert.deepEqual(auditar('cmd /d dir').length, main('cmd /d dir'));
    assert.deepEqual(auditar('echo hola && bash -c'), []);
  });
});
