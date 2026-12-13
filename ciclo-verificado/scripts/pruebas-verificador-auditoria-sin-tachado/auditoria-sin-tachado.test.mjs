// Pruebas del verificador del bloque a4-auditoria-sin-tachado.
// Comprueba con casos propios la propiedad "main manda", la marca de escritura
// de los criterios C4 a C6 y que el diferencial de ciclo.test.mjs se rompe si
// la auditoria vuelve a esconder un evento que `main` informa.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { after, describe, test } from 'node:test';

import { auditarAccesosOpencode } from '../ciclo.mjs';
import { auditarAccesosOpencode as auditarConMain } from '../pruebas/auditoria-main.mjs';
import { neutralizarOpcionesDeCmd } from '../lib/auditoria.mjs';

const DIR_AQUI = path.dirname(fileURLToPath(import.meta.url));
const DIR_SCRIPTS = path.resolve(DIR_AQUI, '..');

function evento(tool, input, estado = {}) {
  return {
    type: 'tool_use',
    sessionID: 's',
    part: { type: 'tool', tool, state: { status: 'completed', input, output: 'ok', ...estado } },
  };
}
const comando = (command, alcance, input = {}, estado = {}) =>
  auditarAccesosOpencode([evento('bash', { command, workdir: alcance.repo, ...input }, estado)], alcance);
const clases = (accesos) => accesos.map((a) => a.clase);

const REPO = 'C:/Users/ana/Mis Proyectos/app';
const TEMP1 = 'C:/Users/ana/AppData/Local/Temp';
const TEMP2 = 'C:/Users/ana/.local/share/opencode';
const ALCANCES = [
  { repo: 'C:/trabajo/repo', bloqueDir: 'C:/trabajo/bloques/b', temporales: [] },
  { repo: REPO, bloqueDir: 'C:/Users/ana/plan/Mis Bloques/b1', temporales: [] },
  { repo: REPO, bloqueDir: 'C:/Users/ana/plan/Mis Bloques/b1', temporales: [TEMP1] },
];
const ALCANCE_REVISION = {
  repo: REPO,
  bloqueDir: 'C:/Users/ana/plan/bloques/b1',
  temporales: [TEMP1, TEMP2],
};

// true si el texto tiene una variable en lugar de ruta: el diseno agrega
// avisos solo en ese caso o cuando el comando nombra una terminal.

const llevaVariable = (command) =>
  typeof command === 'string' &&
  (/\$[A-Za-z_{(]/.test(command) || /%[A-Za-z_][A-Za-z0-9_]*%/.test(command) || command.includes('\u0060'));

// Nombra una terminal con nombre propio o dentro de una ruta (`./bin/bash`,
// `.\\tools\\bash.exe`, `cmd.exe`).
const nombraTerminal = (command) =>
  typeof command === 'string' &&
  /(?:^|[\s;&|"'()\\/])(?:bash|sh|zsh|dash|pwsh|powershell|cmd)(?:\.exe)?(?=$|[\s;&|)"'\\/])/i.test(command);

// ---------------------------------------------------------------------------
// Comandos extraidos de los archivos de prueba, auditados contra `main` con
// los tres alcances de la instruccion.
// ---------------------------------------------------------------------------

const ARCHIVOS_DE_PRUEBA = [
  'ciclo.test.mjs',
  'pruebas-verificador-auditoria-clasificada/auditoria-clasificada.test.mjs',
  'pruebas-verificador-auditoria-clasificada/romper.test.mjs',
  'pruebas-verificador-auditoria-main-intacta/auditoria-main-intacta.test.mjs',
];

const decodificarLiteral = (comillas, crudo) => {
  try {
    if (comillas === '"') return JSON.parse(`"${crudo}"`);
    return JSON.parse(`"${crudo.replace(/\\'/g, "'").replace(/"/g, '\\"')}"`);
  } catch {
    return crudo;
  }
};

function literalesDe(texto) {
  const literales = [];
  let i = 0;
  while (i < texto.length) {
    const caracter = texto[i];
    if (caracter === '\\') {
      i += 2;
      continue;
    }
    if (caracter === '"' || caracter === "'") {
      let j = i + 1;
      let crudo = '';
      while (j < texto.length) {
        if (texto[j] === '\\') {
          crudo += texto[j] + (texto[j + 1] ?? '');
          j += 2;
          continue;
        }
        if (texto[j] === caracter) break;
        crudo += texto[j];
        j += 1;
      }
      literales.push(decodificarLiteral(caracter, crudo));
      i = j + 1;
      continue;
    }
    i += 1;
  }
  return literales;
}

// Cualquier entrada vale para la propiedad de `main`: los literales que no son
// comandos salen vacios en las dos auditorias. Se descartan los que son parte
// del codigo de las pruebas para no inflar el tiempo.
const pareceEntrada = (texto) =>
  typeof texto === 'string' &&
  texto.length > 0 &&
  texto.length <= 300 &&
  !/=>|function |assert\.|describe\(|test\(|console\.|require\(|import |node:/.test(texto);

function comandosDePruebas() {
  const vistos = new Set();
  const comandos = [];
  for (const relativo of ARCHIVOS_DE_PRUEBA) {
    const texto = fs.readFileSync(path.join(DIR_SCRIPTS, relativo), 'utf8');
    for (const literal of literalesDe(texto)) {
      if (!pareceEntrada(literal)) continue;
      if (vistos.has(literal)) continue;
      vistos.add(literal);
      comandos.push(literal);
      if (comandos.length >= 2500) return comandos;
    }
  }
  return comandos;
}

test('diferencial propio: la union conserva los informes de main y solo agrega cadenas o variables', () => {
  const extra = [
    'echo x >| C:/Users/ana/Mis Proyectos/app/a.txt',
    'echo "a\\"b" ; mkdir C:/Users/ana/Mis Proyectos/app/dir',
    'echo \\" ; echo "x" ; mkdir C:/Users/ana/Mis Proyectos/app/dir',
    'echo $(true)# $(mkdir C:/Users/ana/Mis Proyectos/app/dir )',
    'mkdir >#log C:/Users/ana/Mis Proyectos/app/dir',
    'if true; then mkdir C:/Users/ana/Mis Proyectos/app/dir; fi',
    'for x in 1; do touch C:/Users/ana/Mis Proyectos/app/a.txt; done',
    'echo x >| $DEST',
    'echo x &> $DEST',
    'mkdir $DEST',
    'cp a $DEST',
    'echo x >| ../../a.txt',
    'if true; then mkdir ../../fuera; fi',
    'for x in 1; do touch ../../a.txt; done',
    'cd .. && cd .. && echo x > salida.txt',
    'cd && echo x > salida.txt',
    'cd $HOME && echo x > salida.txt',
    'curl -o C:/Users/ana/Mis Proyectos/app/a.txt https://x',
    'cat "C:/Users/ana/Mis Proyectos/app/a.txt"',
    "cat 'C:/Users/ana/Mis Proyectos/app/a.txt'",
    'cat C:/Users/ana/Mis\\ Proyectos/app/a.txt',
    'cat C:/Users/ana/Mis Proyectos/app/a.txt',
    'ls C:/Users/ana/Mis Proyectos/app',
    'cat /c/Users/ana/Mis Proyectos/app/a.txt',
    'cat C:/Users/ana/Mis Proyectos/app2/a.txt',
    'echo hola # ; mkdir ../../fuera',
    'echo $HOME',
    'for f in *.js; do echo $f; done',
    // Casos de (b) y (c) que tienen que estar en el corpus.
    'cmd /c dir',
    'bash -c "cat C:/secreto.txt"',
  ];
  const comandos = [...extra, ...comandosDePruebas()];
  assert.ok(comandos.length > 1500, `extrajo ${comandos.length} literales`);
  let casosDeB = 0;
  let casosDeC = 0;
  for (const [indice, alcance] of ALCANCES.entries()) {
    let informadas = 0;
    let agregadasPorVariable = 0;
    let nuevasPorCadena = 0;
    for (const command of comandos) {
      const etiqueta = `${indice}: ${JSON.stringify(command)}`;
      const entrada = { command, workdir: alcance.repo };
      const nueva = auditarAccesosOpencode([evento('bash', entrada)], alcance);
      const principal = auditarConMain([evento('bash', entrada)], alcance);
      const neutralizado = neutralizarOpcionesDeCmd(command);
      const viejaN = auditarConMain([evento('bash', { ...entrada, command: neutralizado })], alcance);
      // (a) lo que `main` informa sobre el comando neutralizado sigue
      // informandose, con el mismo `negado` y nunca como temporal cuando el
      // alcance no tiene temporales.
      if (viejaN.length > 0) {
        informadas += 1;
        assert.ok(nueva.length > 0, `${etiqueta}: la nueva informa lo que informaba main`);
        assert.equal(nueva[0].negado, viejaN[0].negado, `${etiqueta}: mismo negado`);
        if (alcance.temporales.length === 0) {
          assert.ok(
            nueva[0].clase === 'fuera' || nueva[0].clase === 'negado' || nueva[0].clase === 'variable',
            `${etiqueta}: ${nueva[0].clase}`,
          );
        }
      }
      // (b) `main` solo pierde un informe si la neutralizacion cambio el texto.
      if (principal.length > 0 && viejaN.length === 0) {
        casosDeB += 1;
        assert.notEqual(neutralizado, command, `${etiqueta}: main informa y la nueva no, sin neutralizar nada`);
      }
      // (c) la nueva solo agrega si el comando lleva una variable o nombra una
      // terminal. No hay un analizador paralelo: es la union del diseno.
      if (nueva.length > 0 && principal.length === 0) {
        const variable = llevaVariable(command);
        assert.ok(variable || nombraTerminal(command), `${etiqueta}: la nueva informa y main no`);
        if (variable) agregadasPorVariable += 1;
        else {
          casosDeC += 1;
          nuevasPorCadena += 1;
        }
      }
    }
    assert.ok(informadas > 0, `alcance ${indice}: main informa eventos`);
    assert.ok(agregadasPorVariable > 0, `alcance ${indice}: la regla de variables agrega avisos`);
    assert.ok(nuevasPorCadena > 0, `alcance ${indice}: las cadenas internas agregan avisos`);
  }
  assert.ok(casosDeB > 0, 'el corpus tiene un caso de (b): main informa y el neutralizado no');
  assert.ok(casosDeC > 0, 'el corpus tiene un caso de (c): una cadena agrega un aviso');
});

// ---------------------------------------------------------------------------
// La marca de escritura de los criterios que las pruebas del implementador no
// asertan por su cuenta.
// ---------------------------------------------------------------------------

test('escritura: los destinos fuera del criterio llevan la marca', () => {
  const casos = [
    ['echo x &> $DEST', 'variable', true],
    ['mkdir $DEST', 'variable', true],
    ['cp a $DEST', 'variable', true],
    ['cat $HOME/x', 'variable', false],
    ['git -C $DEST status', 'variable', false],
    ['cd C:/otra && echo x > salida.txt', 'fuera', true],
    ['mkdir -p ../../fuera', 'fuera', true],
    ['cp a ../../otra/', 'fuera', true],
    ['echo $(mkdir -p ../../fuera)', 'fuera', true],
    ['echo hola # ; mkdir ../../fuera', 'fuera', true],
    ['cat ../../otra/x > salida.txt', 'fuera', true],
    ['cp ../../otra/a b', 'fuera', true],
  ];
  for (const [command, clase, escritura] of casos) {
    const accesos = comando(command, ALCANCE_REVISION);
    assert.deepEqual(clases(accesos), [clase], command);
    assert.equal(accesos[0].escritura, escritura, command);
  }
  assert.deepEqual(clases(comando('echo $HOME', ALCANCE_REVISION)), ['variable']);
  assert.deepEqual(clases(comando('for f in *.js; do echo $f; done', ALCANCE_REVISION)), ['variable']);
});

test('temporal y negado y web: la clase no cambia y nada queda oculto', () => {
  assert.deepEqual(clases(comando('cat C:/Users/ana/AppData/Local/Temp/a.log', ALCANCE_REVISION)), ['temporal']);
  const temporalLeido = auditarAccesosOpencode(
    [evento('read', { filePath: `${TEMP1}/a.log` })],
    ALCANCE_REVISION,
  );
  assert.deepEqual(clases(temporalLeido), ['temporal']);
  assert.deepEqual(clases(comando('cat C:/Users/ana/AppData/Local/Temp/../secreto', ALCANCE_REVISION)), ['fuera']);
  assert.deepEqual(clases(comando('cat $TMPDIR/a.log', ALCANCE_REVISION)), ['variable']);
  const negado = comando('cat a.txt', ALCANCE_REVISION, {}, { status: 'error', error: 'permission denied' });
  assert.deepEqual(clases(negado), ['negado']);
  const negadoTemporal = comando(
    'cat C:/Users/ana/AppData/Local/Temp/a.log',
    ALCANCE_REVISION,
    {},
    { status: 'error', error: 'permission denied' },
  );
  assert.deepEqual(clases(negadoTemporal), ['temporal']);
  const web = auditarAccesosOpencode([evento('webfetch', { url: 'https://ejemplo.test/a' })], ALCANCE_REVISION);
  assert.deepEqual(clases(web), ['fuera']);
});

// ---------------------------------------------------------------------------
// Mutacion: el diferencial de ciclo.test.mjs debe fallar si la auditoria
// vuelve a esconder un evento que `main` informa.
// ---------------------------------------------------------------------------

const sandbox = path.join(DIR_AQUI, 'sandbox');
after(() => fs.rmSync(sandbox, { recursive: true, force: true }));

test('el diferencial falla si se vuelve a esconder un evento que main informa', () => {
  fs.rmSync(sandbox, { recursive: true, force: true });
  const copiar = (relativo) => {
    const destino = path.join(sandbox, 'scripts', relativo);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.copyFileSync(path.join(DIR_SCRIPTS, relativo), destino);
  };
  copiar('ciclo.mjs');
  copiar('ciclo.test.mjs');
  copiar('pruebas/auditoria-main.mjs');
  fs.mkdirSync(path.join(sandbox, 'plantillas'), { recursive: true });
  fs.copyFileSync(
    path.join(DIR_SCRIPTS, '..', 'plantillas', 'verificador.md'),
    path.join(sandbox, 'plantillas', 'verificador.md'),
  );
  fs.mkdirSync(path.join(sandbox, 'esquemas'), { recursive: true });
  fs.copyFileSync(
    path.join(DIR_SCRIPTS, '..', 'esquemas', 'veredicto.json'),
    path.join(sandbox, 'esquemas', 'veredicto.json'),
  );
  for (const nombre of fs.readdirSync(path.join(DIR_SCRIPTS, 'lib'))) {
    if (nombre.endsWith('.mjs')) copiar(path.join('lib', nombre));
  }
  const libRuta = path.join(sandbox, 'scripts', 'lib', 'auditoria.mjs');
  const original = fs.readFileSync(libRuta, 'utf8');
  const MARCA = 'if (!informaMain && !variable) continue;';
  assert.ok(original.includes(MARCA), 'el tachado no debe volver: falta la guarda de variables');
  const escondida = original.replace(
    MARCA,
    `${MARCA}\r\n    if (!esWeb && /mis proyectos\\/app/i.test(typeof input.command === 'string' ? input.command : '')) continue;`,
  );
  assert.notEqual(escondida, original, 'la mutacion de esconder se aplica');
  const { NODE_TEST_CONTEXT: _omitida, ...limpio } = process.env;
  const correr = (patron) =>
    spawnSync(
      process.execPath,
      ['--test', '--test-name-pattern', patron, path.join(sandbox, 'scripts', 'ciclo.test.mjs')],
      { encoding: 'utf8', timeout: 300000, env: limpio, windowsHide: true },
    );
  try {
    fs.writeFileSync(libRuta, escondida, 'utf8');
    const rota = correr('diferencial sin reglas');
    assert.equal(rota.status, 1, 'con la mutacion el diferencial debe fallar');
    assert.ok(/diferencial sin reglas/.test(`${rota.stdout}\n${rota.stderr}`), 'la falla es del diferencial');
    fs.writeFileSync(libRuta, original, 'utf8');
    const sana = correr('diferencial sin reglas');
    assert.equal(sana.status, 0, 'sin mutar, el diferencial pasa');
  } finally {
    fs.writeFileSync(libRuta, original, 'utf8');
  }
});
