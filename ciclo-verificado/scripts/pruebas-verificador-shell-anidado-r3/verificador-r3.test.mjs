// Pruebas del verificador del bloque r3-shell-anidado-diseno.
// Comprueba con casos propios los resultados exactos de los criterios C2 a C7
// de la instruccion, e intenta romper el diseno con casos limite.
import assert from 'node:assert/strict';
import test from 'node:test';

import { auditarAccesosOpencode } from '../ciclo.mjs';
import { auditarAccesosOpencode as auditarConMain } from '../pruebas/auditoria-main.mjs';

const ALCANCE = { repo: 'C:/repo/proyecto', bloqueDir: 'C:/bloques/b1', temporales: ['C:/Temp'] };

function evento(command, extra = {}) {
  return {
    type: 'tool_use',
    sessionID: 's',
    part: {
      type: 'tool',
      tool: 'bash',
      state: { status: 'completed', input: { command, ...extra }, output: 'ok' },
    },
  };
}

const clases = (command, extra = {}, alcance = ALCANCE) =>
  auditarAccesosOpencode([evento(command, extra)], alcance).map((acceso) => acceso.clase);

const esFuera = (command, extra = {}, alcance = ALCANCE) =>
  assert.deepEqual(clases(command, extra, alcance), ['fuera'], command);
const esNada = (command, extra = {}, alcance = ALCANCE) =>
  assert.deepEqual(clases(command, extra, alcance), [], command);
const esTemporal = (command, extra = {}, alcance = ALCANCE) =>
  assert.deepEqual(clases(command, extra, alcance), ['temporal'], command);

// ---------------------------------------------------------------------------
// C1/C2: sin exencion del /c de cmd
// ---------------------------------------------------------------------------

test('C2: el /c y el /k de cmd de un solo guion dan fuera', () => {
  for (const command of [
    'cmd /c dir',
    'CMD /C dir',
    'cmd.exe /k dir',
    'FOO=bar cmd /c dir',
    'cmd /c',
  ]) {
    esFuera(command);
  }
  // La forma con doble barra sigue siendo una opcion de Windows, como en main.
  esNada('cmd //c dir');
});

test('C2: la ruta absoluta de cmd.exe fuera del repo se informa', () => {
  esFuera('C:/Windows/System32/cmd.exe /c dir');
  assert.notDeepEqual(auditarConMain([evento('C:/Windows/System32/cmd.exe dir')], ALCANCE), []);
  assert.notDeepEqual(auditarConMain([evento('C:/Windows/System32/cmd.exe /c dir')], ALCANCE), []);
});

test('C2: casos fuera exactos de la instruccion', () => {
  for (const command of [
    'cmd > /c',
    'cmd < /c',
    'cmd > /d /c dir',
    'cmd /d /c dir',
    'cmd /c /c',
    'cmd /c /d',
    'cp -r src/cmd /c',
    'ls src/cmd /c',
    'ls src/cmd /c README.md',
    'grep cmd /c',
    'cd > cmd /c',
    'echo cmd /c',
  ]) {
    esFuera(command);
  }
});

test('C2: intentos de romper la tanda de opciones', () => {
  // El `/c` de una tanda mas larga sigue siendo una ruta para main.
  esFuera('cmd //v //x /c dir');
  // Un `cmd.exe` con ruta absoluta dentro del repo y su `/c`.
  esFuera('C:/repo/proyecto/cmd.exe /c dir');
  // El `/c` entre comillas tambien es una ruta.
  esFuera('cmd "/c" dir');
  // Cada `cmd` del segmento informa su `/c`.
  esFuera('dir; cmd /c; cmd /c dir');
});

// ---------------------------------------------------------------------------
// C3: la cadena interna se construye como la recibe la terminal hija
// ---------------------------------------------------------------------------

test('C3: casos fuera exactos de la instruccion', () => {
  for (const command of [
    'bash -c \'"./leer.sh" "C:/secreto.txt"\'',
    'sh -c \'"./run.sh" && cat "/etc/passwd"\'',
    'powershell -c \'"./run.ps1" "C:/secreto.txt"\'',
    'cmd /c ""./leer.bat" "C:/secreto.txt""',
    'bash -c "grep \\"foo bar\\" C:/secreto.txt"',
    'bash -c "cp \\"a b.txt\\" C:/fuera/x.txt"',
    'powershell -c "C:/repo/proyecto/ok.ps1; Remove-Item C:/secreto.txt"',
    'powershell -c "C:/Temp/ok.ps1; Remove-Item C:/secreto.txt"',
    'cmd /c "C:/repo/proyecto/ok.bat && del C:/secreto.txt"',
    'cmd /c "C:/repo/proyecto/tool.exe C:/secreto.txt"',
    'bash -c "cat ../../x"',
    'pwsh -c "Get-Content \'C:/otra dir/x\'"',
  ]) {
    esFuera(command);
  }
  esTemporal('bash -c "cat C:/Temp/a.txt"');
});

test('C3: el cmd /c de la cadena interna se lee como en main', () => {
  for (const command of [
    'cmd /c "cmd /c dir"',
    'cmd //c "cmd /c dir"',
    'bash -c "cmd /c dir"',
  ]) {
    esFuera(command);
  }
  for (const command of ['bash -c ls', 'bash -c', 'powershell -c', 'bash -c ""']) {
    esNada(command);
  }
});

test('C3: alcance con espacios en repo y temporal', () => {
  const alcance = {
    repo: 'C:/Users/ana/Mis Proyectos/app',
    bloqueDir: 'C:/bloques/b1',
    temporales: ['C:/Users/ana/Mi Temp'],
  };
  esNada('cmd //c type "C:/Users/ana/Mis Proyectos/app/a.txt"', {}, alcance);
  esNada('powershell -c "Get-Content \'C:/Users/ana/Mis Proyectos/app/a.txt\'"', {}, alcance);
  esTemporal('cmd //c type "C:/Users/ana/Mi Temp/a.log"', {}, alcance);
  // PowerShell recibe la ruta partida en dos.
  esFuera('powershell -c Get-Content "C:/Users/ana/Mis Proyectos/app/a.txt"', {}, alcance);
});

test('C3: el destino de una redireccion no es la cadena de la terminal', () => {
  for (const command of [
    'bash -c 2>/dev/null "cat C:/secreto.txt"',
    'pwsh -c cd > salida.log',
    'cmd //c 2>/dev/null "type C:/secreto.txt"',
    'cmd //c > salida.log "del C:/secreto.txt"',
  ]) {
    esFuera(command);
  }
  esNada('bash -c 2>/dev/null "ls"');
  esNada('cmd //c 2>/dev/null "dir"');
});

test('C3: la continuacion de linea y el # pegado a las llaves', () => {
  const barra = '\\';
  const salto = '\n';
  esFuera(`bash -c ${barra}${salto}  "cat C:/secreto.txt"`);
  // Ronda 4: la continuacion de linea ya no se salta; ante la duda, informa.
  esFuera(`bash -c ${barra}${salto}  "ls"`);
  esFuera('echo {#}; bash -c "cat C:/secreto.txt"');
  esNada('echo {#}; bash -c "ls"');
});

test('C3: una opcion -c:... que tambien parece terminal se evalua como opcion', () => {
  esFuera('pwsh -c:"Copy-Item C:/secreto.txt tools/bash"');
});

test('C3: intentos de romper el lector de cada dialecto', () => {
  // La segunda cadena de powershell (la linea de Windows) sale del repo.
  esFuera('pwsh -c "ls" -Command "C:/fuera/x.txt"');
  // `/c` con mayusculas y `//k` de cmd.
  esFuera('cmd //K type C:/fuera/x.txt');
  // La variante sin la primera y la ultima comilla de cmd.
  esFuera('cmd /c "type C:\\\\fuera\\\\x.txt"');
  // sh con la opcion pegada a letras: -lc y -ec.
  esFuera('bash -lc "cat C:/fuera/x"');
  esFuera('bash -ec "cat C:/fuera/x"');
});

// ---------------------------------------------------------------------------
// C4: todas las posiciones, sin saltar palabras
// ---------------------------------------------------------------------------

test('C4: casos exactos de la instruccion', () => {
  for (const command of [
    'bash -c "cat C:/secreto.txt"',
    'SHELL=./sh pwsh -c sh -c "cat C:/secreto.txt"',
    'FOO=tools/bash powershell -c builtin cd',
    'timeout 5 bash -c "cat C:/secreto.txt"',
    './bin/bash -c "cat C:/secreto.txt"',
    '.\\tools\\bash.exe -c "cat C:/secreto.txt"',
  ]) {
    esFuera(command);
  }
  esNada('./bin/bash -c "ls"');
  for (const command of [
    'bash -c "cat C:/secreto.txt"',
    'SHELL=./sh pwsh -c sh -c "cat C:/secreto.txt"',
    'FOO=tools/bash powershell -c builtin cd',
    'timeout 5 bash -c "cat C:/secreto.txt"',
    '.\\tools\\bash.exe -c "cat C:/secreto.txt"',
  ]) {
    assert.deepEqual(auditarConMain([evento(command)], ALCANCE), [], command);
  }
});

test('C4: la terminal del final y la del medio del segmento tambien se ven', () => {
  esFuera('ls; bash -c "cat C:/secreto.txt"');
  esFuera('ls && pwsh -c "Get-Content C:/secreto.txt" && ls');
  esFuera('bash -c ls; bash -c "cat C:/secreto.txt"');
});

// ---------------------------------------------------------------------------
// C5: bases de los cd anteriores
// ---------------------------------------------------------------------------

test('C5: casos exactos de la instruccion', () => {
  esFuera('cd .. && bash -c "cat ../secreto.txt"', { workdir: 'C:/repo/proyecto/sub' });
  esNada('cd .. && bash -c "cat ./secreto.txt"', { workdir: 'C:/repo/proyecto/sub' });
  esFuera('cd C:/bloques/b1 && cmd //c type ../proyecto/secreto.txt');
  esFuera('cd .. && cmd //c type ../secreto.txt', { workdir: 'C:/repo/proyecto/sub' });
});

test('C5: dos cd seguidos acumulan las dos bases', () => {
  esFuera('cd sub && cd .. && bash -c "cat ./secreto.txt"', { workdir: 'C:/repo/proyecto' });
  // El ultimo cd manda para la cadena que va despues.
  esNada('cd C:/repo/proyecto && bash -c "cat ./secreto.txt"', {
    workdir: 'C:/repo/proyecto/sub',
  });
});

// ---------------------------------------------------------------------------
// C6: siempre termina; ante la duda, informa
// ---------------------------------------------------------------------------

test('C6: casos exactos de la instruccion', () => {
  for (const command of ['cmd /c '.repeat(30) + 'dir', 'pwsh -c '.repeat(30) + 'ls']) {
    const inicio = Date.now();
    esFuera(command);
    assert.ok(Date.now() - inicio < 1000, `${command.slice(0, 20)} tardo mucho`);
  }
  const cien = Array.from({ length: 100 }, (_, i) => `bash -c "ls d${i}"`).join('; ');
  let inicio = Date.now();
  esFuera(cien);
  assert.ok(Date.now() - inicio < 1000, '100 cadenas tardaron mucho');
  inicio = Date.now();
  esNada('bash -c ls; '.repeat(200));
  assert.ok(Date.now() - inicio < 1000, '200 cadenas iguales tardaron mucho');
  esFuera('bash -c "cat C:/x');
  esFuera('echo "hola');
  for (const command of ["cat > a.txt <<'EOF'\nit's bash -c fine\nEOF", "ls # don't"]) {
    assert.deepEqual(clases(command), auditarConMain([evento(command)], ALCANCE).map((a) => a.clase), command);
  }
});

test('C6: heredoc con el delimitador en la ultima linea y comentarios al final', () => {
  esNada("cat > a.txt <<'EOF'\nnot a terminal\nEOF");
  esNada('ls # bash -c "cat C:/secreto.txt"');
  // Un heredoc sin delimitador que nombra terminal informa.
  esFuera("cat > a.txt <<'EOF'\nbash -c anything");
});

test('C6: el limite exacto de 6 niveles y 64 cadenas', () => {
  // `pwsh -c ` repetido anida de verdad: cada nivel es la cadena del anterior.
  // Seis niveles que no salen dan `[]`; el septimo da fuera.
  for (const [nivel, esperado] of [
    [1, []],
    [5, []],
    [6, []],
    [7, ['fuera']],
    [12, ['fuera']],
  ]) {
    const command = 'pwsh -c '.repeat(nivel) + 'ls';
    const inicio = Date.now();
    assert.deepEqual(clases(command), esperado, `nivel ${nivel}`);
    assert.ok(Date.now() - inicio < 1000, `nivel ${nivel} tardo mucho`);
  }
  // 64 cadenas distintas que quedan dentro dan `[]`; la 65 da fuera.
  for (const [cantidad, esperado] of [
    [63, []],
    [64, []],
    [65, ['fuera']],
  ]) {
    const command = Array.from({ length: cantidad }, (_, i) => `bash -c "ls d${i}"`).join('; ');
    const inicio = Date.now();
    assert.deepEqual(clases(command), esperado, `${cantidad} cadenas`);
    assert.ok(Date.now() - inicio < 1000, `${cantidad} cadenas tardaron mucho`);
  }
});

// ---------------------------------------------------------------------------
// C7: dos llamadas seguidas no se contaminan
// ---------------------------------------------------------------------------

test('C7: casos de la instruccion, con la cadena relativa a una subcarpeta', () => {
  const conTemporal = { ...ALCANCE };
  const sinTemporal = { ...ALCANCE, temporales: [] };
  assert.deepEqual(clases('bash -c "cat C:/Temp/a.txt"', {}, conTemporal), ['temporal']);
  assert.deepEqual(clases('bash -c "cat C:/Temp/a.txt"', {}, sinTemporal), ['fuera']);
  // Con `workdir` dentro del repo, `../x` queda dentro: da `[]`. Con el repo
  // cambiado a la subcarpeta, el mismo `../x` sale: da `fuera`.
  const enSub = { workdir: 'C:/a/b/sub' };
  assert.deepEqual(clases('bash -c "cat ../x"', enSub, { ...ALCANCE, repo: 'C:/a/b' }), []);
  assert.deepEqual(clases('bash -c "cat ../x"', enSub, { ...ALCANCE, repo: 'C:/a/b/sub' }), ['fuera']);
});

test('C7: el mismo evento dos veces y en orden inverso da lo mismo', () => {
  const primera = clases('bash -c "cat C:/Temp/a.txt"', {}, { ...ALCANCE, temporales: [] });
  const segunda = clases('bash -c "cat C:/Temp/a.txt"');
  assert.deepEqual(segunda, ['temporal']);
  assert.deepEqual(primera, ['fuera']);
});

test('C6: no lanza excepcion con ningun texto raro', () => {
  const raros = [
    '',
    '   ',
    'bash -c "',
    'bash -c "cat \\"',
    "echo '",
    'cat <<EOF',
    "cat <<'EOF' x",
    'cmd /c "',
    'pwsh -Command `',
    'powershell -c "a `b',
    '$(bash -c "cat C:/x")',
    '`bash -c "cat C:/x"`',
    'bash -c "$(pwsh -c "cmd /c type C:/secreto.txt")"',
    'cmd /c (bash -c "cat C:/secreto.txt")',
    'cmd /c "&|()^',
    'bash -c "cat C:/x"',
    'cd',
    'cd /',
    'cd ~',
    'cd $HOME',
    'ls 2>&1 | bash -c "cat C:/secreto.txt"',
    'bash -c "bash -c "bash -c "cat C:/x"""',
    'echo a >> /c',
    'ls <<< bash -c "cat C:/secreto.txt"',
    "ls <<'EOF'\nbash -c \"cat C:/secreto.txt\"\nEOF",
    'FOO=$(pwd) bash -c "cat C:/secreto.txt"',
    'bash -c "cat C:\\\\secreto.txt"',
    '.\\powershell.exe -c ".\\cmd.exe /c type C:\\\\secreto.txt"',
    'echo \\',
    '\\',
    '"',
    "'",
    'bash -c ' .repeat(6) + '"cat C:/secreto.txt"',
    'cmd //c '.repeat(6) + 'type C:/secreto.txt',
    'bash -c "' .repeat(64) + 'cat C:/x',
  ];
  for (const command of raros) {
    const lista = clases(command);
    assert.ok(Array.isArray(lista), `devuelve lista: ${JSON.stringify(command)}`);
  }
  // El anidado real se ve incluso entre escapes.
  esFuera('bash -c "$(pwsh -c "cmd /c type C:/secreto.txt")"');
});

// ---------------------------------------------------------------------------
// C1: la union con main, sin exencion
// ---------------------------------------------------------------------------

test('C1: los casos de cmd dan el resultado de main', () => {
  esFuera('cmd /c "type a.txt"');
  esNada('cmd //k dir');
  esFuera('FOO=bar cmd /c dir');
  esFuera('cmd /d /c dir');
  esFuera('cp -r src/cmd /c');
  esFuera('cmd > /c');
  esFuera('cmd "/c" dir');
  for (const command of ['cmd /c "type a.txt"', 'cp -r src/cmd /c', 'cmd > /c']) {
    assert.equal(auditarConMain([evento(command)], ALCANCE).length, 1, command);
  }
});
