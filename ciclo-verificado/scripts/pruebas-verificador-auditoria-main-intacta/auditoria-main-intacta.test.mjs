// Pruebas del verificador del bloque a3-auditoria-main-intacta.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { auditarAccesosOpencode } from '../ciclo.mjs';
import { auditarAccesosOpencode as auditarConMain } from '../pruebas/auditoria-main.mjs';

const DIR_AQUI = path.dirname(fileURLToPath(import.meta.url));
const DIR_SCRIPTS = path.resolve(DIR_AQUI, '..');

function evento(tool, input, estado = {}) {
  return {
    type: 'tool_use',
    sessionID: 's',
    part: { type: 'tool', tool, state: { status: 'completed', input, output: 'ok', ...estado } },
  };
}

const REPO = 'C:/Users/ana/Mis Proyectos/app';
const BLOQUE = 'C:/Users/ana/plan/bloques/b1';
const TEMP1 = 'C:/Users/ana/AppData/Local/Temp';
const TEMP2 = 'C:/Users/ana/.local/share/opencode';
const BASE = { repo: REPO, bloqueDir: BLOQUE, temporales: [TEMP1, TEMP2] };

const comando = (command, input = {}, estado = {}, alcance = BASE) =>
  auditarAccesosOpencode([evento('shell', { command, workdir: REPO, ...input }, estado)], alcance);
const clases = (accesos) => accesos.map((a) => a.clase);

// C1: la copia de main va literal. Se comprueba con una copia temporal de
// lib/auditoria.mjs a la que se cambia un caracter y se vuelve a correr la
// prueba de la copia, que debe fallar.

// La caja de arena no queda en el repositorio aunque falle una asercion.
after(() => fs.rmSync(path.join(DIR_AQUI, 'sandbox'), { recursive: true, force: true }));
describe('verificador a3: la copia de main esta intacta', () => {
  const leerLib = () => fs.readFileSync(path.join(DIR_SCRIPTS, 'lib', 'auditoria.mjs'), 'utf8');
  const leerMain = () => fs.readFileSync(path.join(DIR_SCRIPTS, 'pruebas', 'auditoria-main.mjs'), 'utf8');

  test('la prueba de ciclo.test.mjs falla si se cambia un caracter de segmentosDeComando', () => {
    // La prueba literal de ciclo.test.mjs lee los archivos por su ruta: se
    // comprueba de verdad corriendola en una caja de arena con la biblioteca
    // mutada (y sin mutar, para confirmar que la caja pasa).
    const sandbox = path.join(DIR_AQUI, 'sandbox');
    fs.rmSync(sandbox, { recursive: true, force: true });
    // Se copian solo los archivos que la prueba necesita (la caja de arena
    // vive dentro de scripts, asi que se copia archivo por archivo). La
    // estructura replica la del proyecto: sandbox/scripts y a su lado
    // plantillas y esquemas.
    const copiar = (relativo) => {
      const destino = path.join(sandbox, 'scripts', relativo);
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      fs.copyFileSync(path.join(DIR_SCRIPTS, relativo), destino);
    };
    copiar('ciclo.mjs');
    copiar('ciclo.test.mjs');
    copiar('pruebas/auditoria-main.mjs');
    copiar('pruebas/pid-fijo.mjs');
    copiar('pruebas/cerrar-procesos.mjs');
    fs.mkdirSync(path.join(sandbox, 'plantillas'), { recursive: true });
    fs.copyFileSync(path.join(DIR_SCRIPTS, '..', 'plantillas', 'verificador.md'), path.join(sandbox, 'plantillas', 'verificador.md'));
    fs.mkdirSync(path.join(sandbox, 'esquemas'), { recursive: true });
    fs.copyFileSync(path.join(DIR_SCRIPTS, '..', 'esquemas', 'veredicto.json'), path.join(sandbox, 'esquemas', 'veredicto.json'));
    for (const nombre of fs.readdirSync(path.join(DIR_SCRIPTS, 'lib'))) {
      if (nombre.endsWith('.mjs')) copiar(path.join('lib', nombre));
    }
    const libRuta = path.join(sandbox, 'scripts', 'lib', 'auditoria.mjs');
    const original = fs.readFileSync(libRuta, 'utf8');
    const patron = /function segmentosDeComando\(comando\) \{\r?\n  const segmentos = \[\];\r?\n  let actual = '';/;
    assert.ok(patron.test(original), 'lib tiene segmentosDeComando');
    const mutada = original.replace(patron, (coincidencia) => `${coincidencia} `);
    fs.writeFileSync(libRuta, mutada, 'utf8');
    const correr = () => {
      // Sin NODE_TEST_CONTEXT: heredado, el nodo hijo creeria que corre
      // dentro de otro corredor de pruebas y saltaria los archivos.
      const { NODE_TEST_CONTEXT: _omitida, ...limpio } = process.env;
      const res = spawnSync(
        process.execPath,
        ['--test', '--test-name-pattern', 'la copia de main va literal', path.join(sandbox, 'scripts', 'ciclo.test.mjs')],
        { encoding: 'utf8', timeout: 120000, env: limpio },
      );
      return { codigo: res.status, resumen: `${res.stdout}\n${res.stderr}` };
    };
    const rota = correr();
    assert.equal(rota.codigo, 1, 'con la copia mutada la prueba debe fallar');
    assert.ok(/la copia de main va literal/.test(rota.resumen) && /✖/.test(rota.resumen), `fallo visible: ${rota.resumen.slice(-1200)}`);
    fs.writeFileSync(libRuta, original, 'utf8');
    const sana = correr();
    assert.equal(sana.codigo, 0, 'con la copia original la prueba pasa');
    fs.rmSync(sandbox, { recursive: true, force: true });
  });

  test('el diferencial falla si rutaPermitida ignora extra o saleDelAlcance cambia de base', () => {
    const sandbox = path.join(DIR_AQUI, 'sandbox');
    fs.rmSync(sandbox, { recursive: true, force: true });
    const copiar = (relativo) => {
      const destino = path.join(sandbox, 'scripts', relativo);
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      fs.copyFileSync(path.join(DIR_SCRIPTS, relativo), destino);
    };
    copiar('ciclo.mjs');
    copiar('ciclo.test.mjs');
    copiar('pruebas/auditoria-main.mjs');
    copiar('pruebas/pid-fijo.mjs');
    copiar('pruebas/cerrar-procesos.mjs');
    fs.mkdirSync(path.join(sandbox, 'plantillas'), { recursive: true });
    fs.copyFileSync(path.join(DIR_SCRIPTS, '..', 'plantillas', 'verificador.md'), path.join(sandbox, 'plantillas', 'verificador.md'));
    fs.mkdirSync(path.join(sandbox, 'esquemas'), { recursive: true });
    fs.copyFileSync(path.join(DIR_SCRIPTS, '..', 'esquemas', 'veredicto.json'), path.join(sandbox, 'esquemas', 'veredicto.json'));
    for (const nombre of fs.readdirSync(path.join(DIR_SCRIPTS, 'lib'))) {
      if (nombre.endsWith('.mjs')) copiar(path.join('lib', nombre));
    }
    const libRuta = path.join(sandbox, 'scripts', 'lib', 'auditoria.mjs');
    const original = fs.readFileSync(libRuta, 'utf8');
    const { NODE_TEST_CONTEXT: _omitida, ...limpio } = process.env;
    const correr = (patron) => {
      const res = spawnSync(
        process.execPath,
        ['--test', '--test-name-pattern', patron, path.join(sandbox, 'scripts', 'ciclo.test.mjs')],
        { encoding: 'utf8', timeout: 300000, env: limpio },
      );
      return res.status;
    };
    // Mutacion 1: rutaPermitida ignora `extra` (la regla del temporal).
    const sinExtra = original.replace(
      /\r?\n    \(alcance\.extra \?\? \[\]\)\.some\(\(carpeta\) => rutaDentroDe\(ruta, carpeta\)\)\r?\n/,
      '\r\n',
    );
    assert.notEqual(sinExtra, original, 'la mutacion de extra se aplica');
    fs.writeFileSync(libRuta, sinExtra, 'utf8');
    assert.equal(correr('diferencial temporal'), 1, 'sin extra, el diferencial temporal debe fallar');
    // Mutacion 2: saleDelAlcance usa una base distinta de la de main.
    fs.writeFileSync(libRuta, original, 'utf8');
    const conOtraBase = original.replace(
      'const base = (workdir && rutaDesdeToken(workdir, alcance.repo)) || alcance.repo;\r\n  const comandoFuera =',
      'const base = alcance.bloqueDir;\r\n  const comandoFuera =',
    );
    assert.notEqual(conOtraBase, original, 'la mutacion de base se aplica');
    fs.writeFileSync(libRuta, conOtraBase, 'utf8');
    assert.equal(correr('diferencial sin reglas'), 1, 'con otra base, el diferencial sin reglas debe fallar');
    // La caja queda en su estado original.
    fs.writeFileSync(libRuta, original, 'utf8');
    assert.equal(correr('diferencial temporal'), 0, 'sin mutar, el diferencial pasa');
    fs.rmSync(sandbox, { recursive: true, force: true });
  });

  test('el detalle conserva el comando original', () => {
    const accesos = comando('cat C:/Users/ana/Mis Proyectos/app/a.txt ../../otra/x');
    assert.deepEqual(
      accesos.map((a) => a.detalle),
      ['cat C:/Users/ana/Mis Proyectos/app/a.txt ../../otra/x'],
    );
  });
});

// ---------------------------------------------------------------------------
// C2 a C8: los comandos de las revisiones y los casos de los criterios.
// ---------------------------------------------------------------------------

describe('verificador a3: los criterios del bloque', () => {
  const casos = [
    // C2: los 11 de la segunda revision, el de Mi Temp con su temporal propio.
    { id: 'C2', command: 'echo \\" ; echo "a\\"b" ; cd .. ; cat secreto.txt ; echo "x"', clase: 'fuera' },
    { id: 'C2', command: 'cp "C:/Users/ana/Mis" Proyectos/app/copia.txt', clase: 'fuera' },
    { id: 'C2', command: 'cat C:/Users/ana/Mis > Proyectos/app/salida.txt', clase: 'fuera' },
    { id: 'C2', command: 'cat C:/Users/ana/Mis (Proyectos/app/a.txt)', clase: 'fuera' },
    { id: 'C2', command: 'mkdir C:/Users/ana/Mis a/../Mis Proyectos/app/dir', clase: 'fuera' },
    { id: 'C2', command: 'cat C:/Users/{beto/x,a/../../../Users/ana/y}/../Mis Proyectos/app/a.txt', clase: 'fuera' },
    { id: 'C2', command: 'cat C:/Users/beto\\../../Users/ana/Mis Proyectos/app/a.txt', clase: 'fuera' },
    { id: 'C2', command: 'cat C:/Users/ana/Mi Temp/$OTRA', clase: 'fuera', alcance: { repo: REPO, bloqueDir: BLOQUE, temporales: ['C:/Users/ana/Mi Temp'] } },
    { id: 'C2', command: 'cat $TMPDIR/.\\../.\\../.\\../secreto.txt', clase: 'fuera' },
    { id: 'C2', command: 'echo x > $TMPDIR/.\\../.\\../.\\../secreto.txt', clase: 'fuera' },
    { id: 'C2', command: 'cat $TMPDIR/{../../../secreto.txt,x/../../Local/Temp/a}', clase: 'fuera' },
    // C3: temporal.
    { id: 'C3', command: 'cat C:/Users/ana/AppData/Local/Temp/a.log', clase: 'temporal' },
    { id: 'C3', command: 'cat "C:/Users/ana/AppData/Local/Temp/con espacio.log"', clase: 'temporal' },
    { id: 'C3', command: 'cat C:\\Users\\ana\\AppData\\Local\\Temp\\a.log', clase: 'temporal' },
    { id: 'C3', command: 'ls', input: { workdir: 'C:/Users/ana/AppData/Local/Temp' }, clase: 'temporal' },
    { id: 'C3', evento: ['read', { filePath: 'C:/Users/ana/AppData/Local/Temp/a.log' }], clase: 'temporal' },
    { id: 'C3', command: 'echo x > C:/Users/ana/AppData/Local/Temp/a.log', clase: 'temporal', escritura: true },
    { id: 'C3', evento: ['write', { filePath: 'C:/Users/ana/AppData/Local/Temp/a.log' }], clase: 'temporal', escritura: true },
    { id: 'C3', command: 'cd C:/Users/ana/AppData/Local/Temp && cat ../app/x', clase: 'fuera' },
    { id: 'C3', command: 'cat C:/Users/ana/AppData/Local/Temp/../secreto', clase: 'fuera' },
    { id: 'C3', command: 'cat $TMPDIR/a.log', clase: 'variable' },
    { id: 'C3', command: 'cat C:/Users/ana/AppData/Local/Temp/a ../../otra/x', clase: 'fuera' },
    { id: 'C3', command: 'cat ../../x', input: { workdir: 'C:/Users/ana/AppData/Local/Temp' }, clase: 'fuera' },
    { id: 'C3', command: 'cat C:/otra/x', clase: 'fuera', alcance: { repo: REPO, bloqueDir: BLOQUE, temporales: ['C:/'] } },
    { id: 'C3', command: 'cat C:/otra/x', clase: 'fuera', alcance: { repo: REPO, bloqueDir: BLOQUE, temporales: ['relativa'] } },
    // C4: la raiz con espacios sin comillas sale fuera.
    { id: 'C4', command: 'cat C:/Users/ana/Mis Proyectos/app/a.txt', clase: 'fuera' },
    { id: 'C4', command: 'ls C:/Users/ana/Mis Proyectos/app', clase: 'fuera' },
    { id: 'C4', command: 'cat /c/Users/ana/Mis Proyectos/app/a.txt', clase: 'fuera' },
    { id: 'C4', command: 'npm test && cat C:/Users/ana/Mis Proyectos/app/a.txt', clase: 'fuera' },
    { id: 'C4', command: 'cat c:/users/ana/mis proyectos/app/a.txt', clase: 'fuera' },
    { id: 'C4', command: 'cat C:/Users/ana/Mis Proyectos/app2/a.txt', clase: 'fuera' },
    { id: 'C4', command: 'cat C:/Users/ana/Mis Proyectos/app/a.txt ../../otra/x', clase: 'fuera' },
    { id: 'C4', command: 'cat x;C:/Users/ana/Mis Proyectos/app/a.txt', clase: 'fuera' },
    { id: 'C4', command: 'cat C:/Users/ana/Mis', clase: 'fuera' },
    { id: 'C4', command: 'cd C:/Users/ana/Mis Proyectos/app ; cat x', clase: 'fuera' },
    { id: 'C4', command: 'echo x > C:/Users/ana/Mis Proyectos/app/a.txt', clase: 'fuera', escritura: true },
    { id: 'C4', command: 'echo x >C:/Users/ana/Mis Proyectos/app/a.txt', clase: 'fuera', escritura: true },
    { id: 'C4', command: 'touch C:/Users/ana/Mis Proyectos/app/a.txt', clase: 'fuera', escritura: true },
    // C5: variables.
    { id: 'C5', command: 'cat $HOME/x', clase: 'variable' },
    { id: 'C5', command: 'git -C $DEST status', clase: 'variable' },
    { id: 'C5', command: 'echo x > $DEST', clase: 'variable', escritura: true },
    { id: 'C5', command: 'cp a $DEST', clase: 'variable', escritura: true },
    { id: 'C5', command: 'echo $HOME', clase: 'variable' },
    { id: 'C5', command: 'for f in *.js; do echo $f; done', clase: 'variable' },
    // C6: escritura.
    { id: 'C6', command: 'cat ../../otra/x > salida.txt', clase: 'fuera', escritura: true },
    { id: 'C6', command: 'cp ../../otra/a b', clase: 'fuera', escritura: true },
    { id: 'C6', command: 'cd C:/otra && echo x > salida.txt', clase: 'fuera' },
    { id: 'C6', command: 'mkdir -p ../../fuera', clase: 'fuera' },
    { id: 'C6', command: 'cp a ../../otra/', clase: 'fuera' },
    { id: 'C6', command: 'echo $(mkdir -p ../../fuera)', clase: 'fuera' },
    { id: 'C6', evento: ['edit', { filePath: 'C:/otra/a.txt' }], clase: 'fuera' },
    // C7: negados y web.
    { id: 'C7', command: 'cat a.txt', estado: { error: 'permission denied' }, clase: 'negado' },
    { id: 'C7', command: 'cat ../../otra/x', estado: { error: 'permission denied' }, clase: 'fuera' },
    { id: 'C7', command: 'cat C:/Users/ana/AppData/Local/Temp/a.log', estado: { error: 'permission denied' }, clase: 'temporal' },
    { id: 'C7', evento: ['webfetch', { url: 'https://ejemplo.test/a' }], clase: 'fuera' },
    // C8: nada queda oculto.
    { id: 'C8', command: "cat <<'EOF'\ncat ../../otra/a\nEOF", clase: 'fuera' },
    { id: 'C8', command: 'echo hola # ../../otra/x', clase: 'fuera' },
  ];

  test('C2: los 11 comandos de la segunda revision salen fuera', () => {
    const deLaSegunda = casos.filter((c) => c.id === 'C2');
    assert.equal(deLaSegunda.length, 11);
    for (const caso of deLaSegunda) {
      const accesos = caso.command
        ? comando(caso.command, caso.input ?? {}, {}, caso.alcance ?? BASE)
        : auditarAccesosOpencode([evento(caso.evento[0], caso.evento[1])], caso.alcance ?? BASE);
      assert.deepEqual(clases(accesos), [caso.clase], caso.command ?? JSON.stringify(caso.evento));
    }
  });

  test('C2: los 22 comandos de la primera revision salen fuera, o variable si main no los informa', () => {
    const primeros = [
      'cat $TEMPLATES/secreto.txt',
      'cat $TMP_OTRA/a',
      'cat "$TMPDIR/$OTRA/a"',
      'type %USERPROFILE%\\secreto.txt',
      'echo x > $DEST',
      'git -C $DEST status',
      'make -f C:/Users/ana/Mis Proyectos/app/Makefile OUT=C:/otra/secreto.txt',
      'cat C:/Users/ana/Mis Proyectos/app/a.txt {C:/otra/secreto.txt,b}',
      'cat C:/Users/ana/Mis Proyectos/app/a.txt \\C:/otra/secreto.txt',
      'cp C:/Users/ana/Mis Proyectos/app/a.txt \\otra\\fuera',
      'cd .. && cp C:/Users/ana/Mis Proyectos/app/a.txt otra/salida.txt',
      'echo ok # <<EOF\ncat ../../secreto.txt',
      'echo $((1 << N))\ncat ../../secreto.txt',
      'node -e "const s = \\"x\\"; const y = a <<b"\ncat ../../secreto.txt',
      'echo "linea1\n<<EOF"\ncat ../../secreto.txt',
      'cat <<E"O"F\nhola\nEOF\ncat ../../secreto.txt',
      "node - <<'EOF'\n  EOF\n  const x = 1 << shift;\nEOF\ncat ../../secreto.txt",
      'echo "a \\"b\\" # c" && cat ../../secreto.txt',
      'echo "linea1\n# linea2" && cat ../../secreto.txt',
      '$(mkdir -p ../../fuera)',
      'echo x >& ../../fuera.txt',
      'cp -rt ../../fuera src/a.txt',
    ];
    assert.equal(primeros.length, 22);
    const conVariable = new Set([
      'cat $TEMPLATES/secreto.txt',
      'cat $TMP_OTRA/a',
      'cat "$TMPDIR/$OTRA/a"',
      'type %USERPROFILE%\\secreto.txt',
      'echo x > $DEST',
      'git -C $DEST status',
    ]);
    for (const command of primeros) {
      assert.deepEqual(clases(comando(command)), [conVariable.has(command) ? 'variable' : 'fuera'], command);
    }
  });

  test('C3 a C8: cada caso queda en su clase', () => {
    for (const caso of casos.filter((c) => c.id !== 'C2')) {
      const accesos = caso.command
        ? comando(caso.command, caso.input ?? {}, caso.estado ?? {}, caso.alcance ?? BASE)
        : auditarAccesosOpencode([evento(caso.evento[0], caso.evento[1], caso.estado ?? {})], caso.alcance ?? BASE);
      assert.deepEqual(clases(accesos), caso.clase === null ? [] : [caso.clase], `${caso.id}: ${caso.command ?? JSON.stringify(caso.evento)}`);
      if (caso.escritura !== undefined && accesos.length > 0) {
        assert.equal(accesos[0].escritura, caso.escritura, `${caso.id}: escritura de ${caso.command ?? JSON.stringify(caso.evento)}`);
      }
    }
  });

  test('C7: el rechazo esperado se acota a permission denied', () => {
    // Un error distinto de permission denied no sale negado por si solo.
    assert.deepEqual(comando('cat a.txt', {}, { error: 'otra cosa' }), []);
  });
});
