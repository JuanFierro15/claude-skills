// Pruebas del verificador del bloque a7-auditoria-sin-analizador.
// Comprueban C1 a C5 con expresiones y valores escritos aqui, sin usar las
// constantes del codigo probado.

import test from 'node:test';
import assert from 'node:assert/strict';

import { auditarAccesosOpencode } from '../lib/auditoria.mjs';
import { auditarAccesosOpencode as auditarConMain } from '../pruebas/auditoria-main.mjs';

function eventoHerramienta(sessionID, tool, input, estado = {}) {
  return {
    type: 'tool_use',
    sessionID,
    part: {
      type: 'tool',
      tool,
      state: { status: 'completed', input, output: 'ok', ...estado },
    },
  };
}

const REPO = 'C:/Users/ana/Mis Proyectos/app';
const BLOQUE = 'C:/Users/ana/plan/Mis Bloques/b1';
const TEMPORAL = 'C:/Users/ana/AppData/Local/Temp';

const ALCANCES = [
  { repo: 'C:/trabajo/repo', bloqueDir: 'C:/trabajo/bloques/b', temporales: [] },
  { repo: REPO, bloqueDir: BLOQUE, temporales: [] },
  { repo: REPO, bloqueDir: BLOQUE, temporales: [TEMPORAL] },
];

// Expresion propia de la prueba, escrita desde la seccion 1 de la instruccion:
// `$` seguido de letra, `_`, `{` o `(`; `%NOMBRE%`; o un acento grave.
const variableDePrueba = (command) =>
  typeof command === 'string' && /\$[A-Za-z_{(_]|%[A-Za-z_][A-Za-z0-9_]*%|\u0060/.test(command);

const nueva = (comando, alcance = ALCANCES[2], input = {}) =>
  auditarAccesosOpencode(
    [eventoHerramienta('s', 'bash', { command: comando, workdir: alcance.repo, ...input })],
    alcance,
  );

test('C1: diferencial propia contra main con el corpus de la instruccion, la revision r5 y bordes', () => {
  // Comandos de la instruccion (secciones 1 y 5).
  const deInstruccion = [
    'echo $HOME',
    'cp a.txt $DEST',
    'echo ${X}',
    'echo $(pwd)',
    'echo `pwd`',
    'echo %USERPROFILE%',
    "echo '$HOME'",
    'echo ok # $HOME/x',
    'case x in a) cp a.txt $DEST ;; esac',
    'cat <(cp a.txt $DEST)',
    'echo $?',
    'echo $1',
    'echo $@',
    'echo 50%',
    'echo %%',
    'echo %1%',
    'echo $_',
    'echo $__',
    'ls',
    'cat a.txt',
    'cp a.txt ../../fuera.txt $DEST',
    'ls && echo $HOME',
    'echo $HOME && ls',
    'cat C:/otra/x',
    'cat C:/Users/ana/AppData/Local/Temp/a.log',
  ];
  // Comandos de revision-carbon-r5.md.
  const deR5 = [
    'case x in a) cp a.txt $DEST ;; esac',
    'case x in (a) cp a.txt $DEST ;; esac',
    'case x in a) cp a.txt ../../fuera.txt ;; esac',
    'cp $(case x in a) echo a.txt ;; esac) $DEST',
    'cp `case x in a) echo a.txt ;; esac` $DEST',
    'sed "s/a/b/" $(case x in a) grep -i $PATRON a.txt ;; esac)',
    'cp a.txt `echo $DEST`',
    'mkdir `echo sub`',
    'cp a.txt $(echo $DEST).bak',
    'echo hola > `echo $DEST`',
    'cat <(cp a.txt $DEST)',
    'tee dentro.txt >(cp a.txt $DEST)',
    'echo $(ls -C) $HOME',
    'echo `ls -C` $HOME',
    'echo "a\\"b" "hola -C $HOME"',
    'echo ok # $HOME/x',
  ];
  const corpus = [...new Set([...deInstruccion, ...deR5])];
  for (const [indice, alcance] of ALCANCES.entries()) {
    let conMain = 0;
    let conVariable = 0;
    for (const command of corpus) {
      const evento = eventoHerramienta('s', 'bash', { command, workdir: alcance.repo });
      const deNueva = auditarAccesosOpencode([evento], alcance);
      const deMain = auditarConMain([evento], alcance);
      const etiqueta = `alcance ${indice}: ${command}`;
      const esperado = deMain.length > 0 || variableDePrueba(command) ? 1 : 0;
      assert.equal(deNueva.length, esperado, `${etiqueta}: informa`);
      if (deMain.length > 0) {
        conMain += 1;
        assert.notEqual(deNueva[0].clase, 'variable', `${etiqueta}: clase`);
      } else if (variableDePrueba(command)) {
        conVariable += 1;
        assert.equal(deNueva[0].clase, 'variable', `${etiqueta}: clase`);
      }
    }
    assert.ok(conMain > 0, `el corpus tiene eventos que main informa (alcance ${indice})`);
    assert.ok(conVariable > 0, `el corpus tiene eventos que solo la variable informa (alcance ${indice})`);
  }
});

test('C1: no informa sin main ni variable, y repite la llamada igual', () => {
  for (const command of ['ls', 'echo 50%', 'echo $?', 'cat a.txt', 'echo %%']) {
    assert.deepEqual(nueva(command), [], command);
  }
  const comando = 'echo $HOME';
  const primera = nueva(comando);
  assert.deepEqual(nueva(comando), primera, 'repetir la accion da lo mismo');
  assert.equal(primera.length, 1);
  assert.equal(primera[0].clase, 'variable');
});

test('C2: fuera, temporal y negado coinciden con main cuando main informa y no hay variable', () => {
  const casos = [
    ['cat C:/otra/x.txt', 'fuera'],
    ['webfetch', null],
  ];
  // fuera: sale aun con los temporales.
  assert.deepEqual(nueva('cat C:/otra/x.txt').map((a) => a.clase), ['fuera']);
  // temporal: sale solo sin los temporales.
  const eventoTemporal = eventoHerramienta('s', 'read', { filePath: `${TEMPORAL}/log.txt` });
  const deNueva = auditarAccesosOpencode([eventoTemporal], ALCANCES[2]);
  // main es la copia congelada: no conoce `extra`, asi que el temporal se le
  // pasa como `bloqueDir` para ver si lo deja pasar.
  const deMainSin = auditarConMain([eventoTemporal], { repo: REPO, bloqueDir: BLOQUE });
  const deMainCon = auditarConMain([eventoTemporal], { repo: REPO, bloqueDir: TEMPORAL });
  assert.equal(deMainSin.length, 1);
  assert.equal(deMainCon.length, 0);
  assert.deepEqual(deNueva.map((a) => a.clase), ['temporal']);
  // negado: main lo informa solo por el permiso negado.
  const eventoNegado = eventoHerramienta(
    's',
    'read',
    { filePath: `${REPO}/src/a.js` },
    { status: 'error', error: 'Permission denied' },
  );
  assert.equal(auditarConMain([eventoNegado], { repo: REPO, bloqueDir: BLOQUE }).length, 1);
  const deNegado = auditarAccesosOpencode([eventoNegado], ALCANCES[2]);
  assert.deepEqual(deNegado.map((a) => [a.clase, a.negado]), [['negado', true]]);
  // web sale fuera en los tres alcances.
  const eventoWeb = eventoHerramienta('s', 'webfetch', { url: 'https://ejemplo.test/a' });
  for (const alcance of ALCANCES) {
    const salida = auditarAccesosOpencode([eventoWeb], alcance);
    assert.deepEqual(salida.map((a) => a.clase), ['fuera']);
  }
});

test('C3: las variables de la instruccion van a su clase, con su objeto exacto', () => {
  const variables = [
    'echo $HOME',
    'cp a.txt $DEST',
    'echo ${X}',
    'echo $(pwd)',
    'echo `pwd`',
    'echo %USERPROFILE%',
    "echo '$HOME'",
    'echo ok # $HOME/x',
    'case x in a) cp a.txt $DEST ;; esac',
    'cat <(cp a.txt $DEST)',
  ];
  const escrituras = new Map([
    ['cp a.txt $DEST', true],
    ['case x in a) cp a.txt $DEST ;; esac', true],
    ['cat <(cp a.txt $DEST)', true],
  ]);
  for (const command of variables) {
    const accesos = nueva(command);
    assert.deepEqual(
      accesos,
      [
        {
          herramienta: 'bash',
          detalle: command,
          negado: false,
          escritura: escrituras.get(command) ?? false,
          clase: 'variable',
        },
      ],
      command,
    );
  }
  for (const command of ['echo $?', 'echo $1', 'echo 50%', 'ls']) {
    assert.deepEqual(nueva(command), [], command);
  }
  const informada = nueva('cp a.txt ../../fuera.txt $DEST');
  assert.deepEqual(informada.map((a) => [a.clase, a.escritura]), [['fuera', true]]);
});

test('C4: la marca de escritura con la tabla completa del criterio, en los tres alcances', () => {
  const casos = [
    ['cp a.txt b.txt', true],
    ['mkdir -p dist && echo ok', true],
    ['echo x > salida.txt', true],
    ['echo x >| a', true],
    ['npm test &> log.txt', true],
    ['sed -i s/a/b/ a.txt', true],
    ['sed -ri s/a/b/ a.txt', true],
    ['case x in a) cp a b ;; esac', true],
    ['echo `rm a`', true],
    ['cat <(cp a b)', true],
    ['f() { rm a; }', true],
    ['Remove-Item a.txt', true],
    ['powershell -Command "New-Item x"', true],
    ['echo "rm"', true],
    ['grep -rn cp src', true],
    ['ls -la', false],
    ['cat a.txt', false],
    ['node -e "a.map(x=>x)"', false],
    ['npm test 2>&1', false],
    ['npm test > /dev/null', false],
    ['dir > nul', false],
    ['sed s/a/b/ a.txt', false],
    ['grep -rn copia src', false],
    ['echo perform', false],
    ['git commit -m x', false],
  ];
  for (const [command, escritura] of casos) {
    for (const alcance of ALCANCES) {
      const accesos = auditarAccesosOpencode(
        [
          eventoHerramienta(
            's',
            'bash',
            { command, workdir: alcance.repo },
            { status: 'error', error: 'Permission denied' },
          ),
        ],
        alcance,
      );
      assert.equal(accesos.length, 1, `${command} (${JSON.stringify(alcance)})`);
      assert.equal(accesos[0].escritura, escritura, `${command} (${JSON.stringify(alcance)})`);
    }
  }
});

test('C4: write, edit, patch y multiedit siempre escriben, y read no', () => {
  const casos = [
    ['write', { filePath: 'C:/otra/x.txt' }, true],
    ['edit', { path: 'C:/otra/x.txt' }, true],
    ['patch', { filePath: 'C:/otra/x.txt' }, true],
    ['multiedit', { path: 'C:/otra/x.txt' }, true],
    ['read', { filePath: 'C:/otra/x.txt' }, false],
  ];
  for (const [herramienta, entrada, esperado] of casos) {
    for (const alcance of ALCANCES) {
      const accesos = auditarAccesosOpencode([eventoHerramienta('s', herramienta, entrada)], alcance);
      assert.equal(accesos.length, 1, `${herramienta}`);
      assert.equal(accesos[0].escritura, esperado, `${herramienta}`);
    }
  }
});

test('C4: bordes de la marca: ultima orden, primera orden, repetida y sin alcance de rutas', () => {
  // El negado solo fuerza a informar el evento: la marca sale del texto.
  const marca = (command, alcance = ALCANCES[2]) =>
    auditarAccesosOpencode(
      [
        eventoHerramienta(
          's',
          'bash',
          { command, workdir: alcance.repo },
          { status: 'error', error: 'Permission denied' },
        ),
      ],
      alcance,
    ).map((a) => a.escritura);
  assert.deepEqual(marca('ls && cat a.txt && cp a.txt b.txt'), [true]);
  assert.deepEqual(marca('cp a.txt b.txt && ls && cat a.txt'), [true]);
  assert.deepEqual(marca('echo ok # cp a.txt'), [true]);
  // El mismo comando dos veces seguidas da la misma marca.
  const primera = marca('cp a.txt b.txt');
  assert.deepEqual(marca('cp a.txt b.txt'), primera);
  assert.equal(primera.length, 1);
  // Sin repo la marca no cambia.
  const sinRepo = auditarAccesosOpencode(
    [
      eventoHerramienta(
        's',
        'bash',
        { command: 'cp a.txt b.txt' },
        { status: 'error', error: 'Permission denied' },
      ),
    ],
    { temporales: ['C:/Temp'] },
  );
  assert.deepEqual(sinRepo.map((a) => a.escritura), [true]);
});

test('C5: sin repo no lanza y da una entrada fuera', () => {
  for (const command of ['cat C:/Temp/a.txt && cat ../x', 'cd C:/Temp && cat ../x']) {
    const accesos = auditarAccesosOpencode(
      [eventoHerramienta('s', 'bash', { command })],
      { temporales: ['C:/Temp'] },
    );
    assert.equal(accesos.length, 1, command);
    assert.equal(accesos[0].clase, 'fuera', command);
  }
  const negado = eventoHerramienta(
    's',
    'bash',
    { command: 'touch relativo.txt' },
    { status: 'error', error: 'permission denied' },
  );
  const accesos = auditarAccesosOpencode([negado]);
  assert.equal(accesos.length, 1);
});

test('C5: datos de otro rol y otro alcance no cambian la clase del evento sin variable', () => {
  // Un evento con sessionID de otro rol se clasifica igual.
  const evento = eventoHerramienta('ses-otro-rol', 'bash', {
    command: 'cat C:/otra/x.txt',
    workdir: REPO,
  });
  const deNueva = auditarAccesosOpencode([evento], ALCANCES[2]);
  const deMain = auditarConMain([evento], ALCANCES[2]);
  assert.equal(deMain.length, 1);
  assert.deepEqual(deNueva.map((a) => a.clase), ['fuera']);
});
