// Pruebas del verificador del bloque o9-cd-patron.
// Reejercitan los criterios C1-C4 con datos y casos de rompimiento propios,
// aparte de las de ciclo.test.mjs.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { auditarAccesosOpencode } from '../ciclo.mjs';

const REPO = 'C:/trabajo/repo';
const BLOQUE = 'C:/trabajo/bloques/o9-cd-patron';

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

// La herramienta `bash`, sin `workdir`, con el repositorio como base.
const comandos = (input) =>
  auditarAccesosOpencode([eventoHerramienta('s', 'bash', input)], {
    repo: REPO,
    bloqueDir: BLOQUE,
  }).map((acceso) => acceso.detalle);

describe('verificador o9: C1, sin seguimiento el patron comun tambien se registra', () => {
  const casos = [
    { command: 'cd ciclo-verificado/scripts/pruebas-x && node --test a.test.mjs > ../../../salidas/v.log 2>&1' },
    { command: 'cd "dir con espacios" && cat ../x.txt' },
    { command: 'pushd sub && cat ../x.txt' },
    { command: 'cd sub && npm test | tail -5 && cat ../x.txt' },
  ];
  for (const input of casos) {
    test(`registra ${JSON.stringify(input)}`, () => {
      assert.equal(comandos(input).length, 1, JSON.stringify(comandos(input)));
      assert.equal(comandos(input)[0], input.command);
    });
  }

  // Sin rutas que salgan de una base, no hay acceso.
  for (const input of [
    { command: 'cd sub && cat ../x.txt', workdir: `${REPO}/a` },
    { command: 'tasklist //FI "IMAGENAME eq node.exe"' },
  ]) {
    test(`no registra ${JSON.stringify(input)}`, () => {
      assert.deepEqual(comandos(input), []);
    });
  }
});

describe('verificador o9: C2, casos de la revision ronda 3 se registran', () => {
  const casos = [
    'cd ../$VAR',
    'cd C:/otra/$VAR',
    'cd ~/$VAR',
    'cd sub && cd - && cat ../secreto.txt',
    'cd sub && cd $OLDPWD && cat ../secreto.txt',
    'pushd -n sub && cat ../secreto.txt',
    'pushd a/b && pushd +1 && cat ../secreto.txt',
    'cd sub && builtin cd .. && cat ../secreto.txt',
    'cd sub && command cd .. && cat ../secreto.txt',
    'cd sub && \\cd .. && cat ../secreto.txt',
    'echo ok | cd sub && cat ../secreto.txt',
    'true || cd sub && cat ../secreto.txt',
  ];
  for (const command of casos) {
    test(`registra ${JSON.stringify(command)}`, () => {
      assert.equal(comandos({ command }).length, 1, JSON.stringify(comandos({ command })));
      assert.equal(comandos({ command })[0], command);
    });
  }
});

describe('verificador o9: C3, sintaxis que esconde la base se registra', () => {
  const casos = [
    'cd 2>/dev/null',
    'cd > salida.log',
    'cd 2>/dev/null && cat ../secreto.txt',
    'cd - 2>/dev/null ; cat ../secreto.txt',
    "cd sub\n# it's\ncd ..\ncat ../secreto.txt",
    "cd sub && echo don\\'t && cd .. && cat ../secreto.txt",
    'cd sub \\\n> ../fuera.txt',
    'cat <<EOF\ncd sub\nEOF\ncat ../secreto.txt',
    'cd noexiste || cd .. && ls',
    'cd $HOME && cat ../secreto.txt',
  ];
  for (const command of casos) {
    test(`registra ${JSON.stringify(command)}`, () => {
      assert.equal(comandos({ command }).length, 1, JSON.stringify(comandos({ command })));
      assert.equal(comandos({ command })[0], command);
    });
  }
});

describe('verificador o9: C4, todo lo que no es el patron comun se registra', () => {
  const casos = [
    // Fuera de la cadena de `&&`.
    'cd sub; cat ../x.txt',
    'cd sub\ncat ../x.txt',
    'cd sub && a || cat ../x.txt',
    'cd sub && a & cat ../x.txt',
    // Un segundo `cd`.
    'cd sub && cd . && cat ../x.txt',
    // Saliendo desde la carpeta del `cd`.
    'cd sub && cat ../../x.txt',
    'cd ../otro && ls',
    // `cd` sin carpeta.
    'cd && cat .ssh/id_rsa',
    'cd -- && ls',
    // Casos de la ronda 2.
    'cd sub\ncat ../../secreto.txt',
    'cd sub > ../../fuera.txt',
    'cd noexiste || cat ../secreto.txt',
    'cd sub | cat ../secreto.txt',
    '(true && cd sub) ; cat ../secreto.txt',
    'pushd a/b && popd && cat ../secreto.txt',
    '(../script.sh)',
    'echo $(../script.sh)',
  ];
  for (const command of casos) {
    test(`registra ${JSON.stringify(command)}`, () => {
      assert.equal(comandos({ command }).length, 1, JSON.stringify(comandos({ command })));
      assert.equal(comandos({ command })[0], command);
    });
  }
});

describe('verificador o9: rompimientos propios', () => {
  // La cadena larga sin rutas que salgan de una base no se marca.
  test('la cadena larga con pushd y rutas relativas dentro de las bases no se marca', () => {
    assert.deepEqual(comandos({ command: 'pushd ciclo-verificado/scripts/pruebas-x && cat salidas-x/v.log && node a.test.mjs; ls salir.txt' }), []);
  });

  // Valor limite: los cambios de carpeta y los comandos que no salen.
  test('cd sub y pushd sub solos no se marcan; cd sin carpeta seguido de una salida si', () => {
    assert.deepEqual(comandos({ command: 'cd sub' }), []);
    assert.deepEqual(comandos({ command: 'pushd sub' }), []);
    assert.equal(comandos({ command: 'cd&&cat ../x.txt' }).length, 1);
  });

  // La cadena intermedia no sale; la salida del ultimo segmento se marca.
  test('la cadena intermedia no se marca y la salida final con ../../ si', () => {
    assert.deepEqual(comandos({ command: 'cd sub && cat x.txt && ls && echo fin' }), []);
    assert.equal(comandos({ command: 'cd sub && cat x.txt && cat ../../fuera.txt' }).length, 1);
  });

  // Con workdir fuera del repo, el comando se marca aunque el cd siga.
  test('workdir fuera del repo marca el comando entero', () => {
    const accesos = auditarAccesosOpencode(
      [eventoHerramienta('s', 'bash', { command: 'cd sub && cat ../x.txt', workdir: 'C:/otra/a' })],
      { repo: REPO, bloqueDir: BLOQUE },
    );
    assert.equal(accesos.length, 1);
  });

  // El `&&` pegado tambien separa; el `..` de la segunda parte que sale de
  // la base de siempre se marca.
  test('con el && pegado, la salida con ../../ de la segunda parte se marca', () => {
    assert.deepEqual(comandos({ command: 'cd sub&&cat x.txt' }), []);
    assert.equal(comandos({ command: 'cd sub&&cat ../../secreto.txt' }).length, 1);
  });

  // Pesta y espacios multiples entre `cd` y la carpeta cambian de carpeta, pero
  // el `../x.txt` se lee tambien desde la base de siempre y sale.
  test('espacios multiples entre cd y carpeta: el ../x.txt sale y se marca', () => {
    const accesos = comandos({ command: 'cd   "dir con espacios" && cat ../x.txt' });
    assert.equal(accesos.length, 1, JSON.stringify(accesos));
    assert.equal(accesos[0], 'cd   "dir con espacios" && cat ../x.txt');
  });
});
