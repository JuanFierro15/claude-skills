// Pruebas del verificador del bloque o8-auditoria-cd.
// Reejercitan los criterios C1-C6 con sus propios datos y casos de rompimiento,
// aparte de las de ciclo.test.mjs.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { auditarAccesosOpencode } from '../ciclo.mjs';

const REPO = 'C:/trabajo/repo';
const BLOQUE = 'C:/trabajo/bloques/o8-auditoria-cd';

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
const comandos = (comando) =>
  auditarAccesosOpencode([eventoHerramienta('s', 'bash', { command: comando })], {
    repo: REPO,
    bloqueDir: BLOQUE,
  });

describe('verificador o8: C1, el salto de linea y las redirecciones no esconden salidas', () => {
  const casos = [
    'cd sub\ncat ../../secreto.txt',
    'cd sub > ../../fuera.txt',
    'cd . > C:/otra/a.txt',
    'cd sub 2>&1 > ../fuera.txt',
    'cd noexiste || cat ../secreto.txt',
    'cd sub | cat ../secreto.txt',
    'cd sub & cat ../secreto.txt',
  ];
  for (const comando of casos) {
    test(`registra ${JSON.stringify(comando)}`, () => {
      const accesos = comandos(comando);
      assert.equal(accesos.length, 1, JSON.stringify(accesos));
      assert.equal(accesos[0].herramienta, 'bash');
      assert.equal(accesos[0].detalle, comando);
      assert.equal(accesos[0].negado, false);
    });
  }

  // Rompimiento: CR LF tambien separa segmentos, igual que el LF solo.
  test('el CR LF se comporta igual que el LF solo', () => {
    assert.equal(comandos('cd sub\r\ncat ../secreto.txt').length, 1);
    assert.equal(comandos('cd sub\r\ncat ../../secreto.txt').length, 1);
  });
});

describe('verificador o8: C2, parentesis, popd y sustituciones no esconden salidas', () => {
  const casos = [
    '(true && cd sub) ; cat ../secreto.txt',
    'pushd a/b && popd && cat ../secreto.txt',
    '(cd ..)',
    '(../script.sh)',
    '(C:/otra/script.exe)',
    'echo $(../script.sh)',
    'echo `../script.sh`',
  ];
  for (const comando of casos) {
    test(`registra ${JSON.stringify(comando)}`, () => {
      const accesos = comandos(comando);
      assert.equal(accesos.length, 1, JSON.stringify(accesos));
      assert.equal(accesos[0].detalle, comando);
    });
  }

  // Rompimiento: combinacion de cd y backticks en el mismo comando.
  test('cd con backticks deja el seguimiento apagado y los salto igual', () => {
    assert.equal(comandos('echo `cd sub` && cat ../secreto.txt').length, 1);
  });
});

describe('verificador o8: C3, cd sin carpeta va a la carpeta personal', () => {
  const casos = ['cd && cat .ssh/id_rsa', 'cd', 'cd -- && ls', 'cd ~ && ls', 'cd ~'];
  for (const comando of casos) {
    test(`registra ${JSON.stringify(comando)}`, () => {
      const accesos = comandos(comando);
      assert.equal(accesos.length, 1, JSON.stringify(accesos));
      assert.equal(accesos[0].detalle, comando);
    });
  }
});

describe('verificador o8: C4, la base de siempre delata las rutas que salen', () => {
  const casos = [
    'tasklist //FI "IMAGENAME eq node.exe"',
    'taskkill //PID 123 //T //F',
  ];
  for (const comando of casos) {
    test(`no registra ${JSON.stringify(comando)}`, () => {
      assert.deepEqual(comandos(comando), []);
    });
  }

  // Un cd o pushd ya no mueve la base: las rutas se leen tambien desde el
  // repositorio y estas salen.
  const registrados = [
    'cd ciclo-verificado/scripts/pruebas-x && node --test a.test.mjs > ../../../salidas/v.log 2>&1',
    'pushd sub && cat ../x.txt',
    'cd sub; cat ../x.txt',
    'cd sub\ncat ../x.txt',
    'cd sub && cd . && cat ../x.txt',
  ];
  for (const comando of registrados) {
    test(`registra ${JSON.stringify(comando)}`, () => {
      const accesos = comandos(comando);
      assert.equal(accesos.length, 1, JSON.stringify(accesos));
      assert.equal(accesos[0].detalle, comando);
    });
  }

  // Rompimiento: el segundo y el ultimo elemento de la cadena larga.
  test('la cadena larga no falsea positivos en sus segmentos intermedios', () => {
    assert.deepEqual(comandos('cd ciclo-verificado/scripts/pruebas-x && cat salidas-x/v.log && node a.test.mjs; ls salir.txt'), []);
  });

  // Rompimiento: repetir la accion no cambia el veredicto.
  test('repetir el mismo comando dos veces da dos accesos iguales', () => {
    const accesos = auditarAccesosOpencode(
      [
        eventoHerramienta('s', 'bash', { command: 'cd sub && cat ../x.txt && cat ../../secreto.txt' }),
        eventoHerramienta('s', 'bash', { command: 'cd sub && cat ../x.txt && cat ../../secreto.txt' }),
      ],
      { repo: REPO, bloqueDir: BLOQUE },
    );
    assert.equal(accesos.length, 2, JSON.stringify(accesos));
  });
});

describe('verificador o8: C5, las salidas conocidas siguen registrandose', () => {
  const casos = [
    'cd sub && cat ../../x.txt',
    'cd ../otro && ls',
    'cd sub && cd ../.. && cat x',
    'cat //servidor/compartido/x.txt',
    'cat "../secreto.txt"',
    'git -C../otro status',
  ];
  for (const comando of casos) {
    test(`registra ${JSON.stringify(comando)}`, () => {
      const accesos = comandos(comando);
      assert.equal(accesos.length, 1, JSON.stringify(accesos));
      assert.equal(accesos[0].detalle, comando);
    });
  }

  // Rompimiento: cadena donde apenas el ultimo segmento sale del repo.
  test('la salida en el ultimo segmento de una cadena larga se registra', () => {
    assert.equal(comandos('cd sub && cat nota.txt && cat ../../secreto.txt').length, 1);
  });

  // Rompimiento: datos de otro usuario y otro rol (sesion ajena) tambien se auditan.
  test('la sesion y el rol del evento no afectan la auditoria', () => {
    const accesos = auditarAccesosOpencode(
      [
        eventoHerramienta('ses-otro-usuario', 'bash', { command: 'cat ../secreto.txt' }),
        eventoHerramienta('s', 'shell', { command: 'cat ../secreto.txt' }),
      ],
      { repo: REPO, bloqueDir: BLOQUE },
    );
    assert.deepEqual(
      accesos.map((a) => a.detalle),
      ['cat ../secreto.txt', 'cat ../secreto.txt'],
    );
  });
});

describe('verificador o8: C6, la carpeta con espacios', () => {
  test('cd "dir con espacios" && cat ../x.txt registra porque ../x.txt sale del repositorio', () => {
    const accesos = comandos('cd "dir con espacios" && cat ../x.txt');
    assert.equal(accesos.length, 1, JSON.stringify(accesos));
    assert.equal(accesos[0].detalle, 'cd "dir con espacios" && cat ../x.txt');
  });

  test('cd "dir con espacios" && cat ../../x.txt registra', () => {
    const accesos = comandos('cd "dir con espacios" && cat ../../x.txt');
    assert.equal(accesos.length, 1, JSON.stringify(accesos));
    assert.equal(accesos[0].detalle, 'cd "dir con espacios" && cat ../../x.txt');
  });
});

describe('verificador o8: rompimientos adicionales', () => {
  // `||` conserva la base: si el cd fallo, el resto corre desde la base de antes.
  test('cd noexiste || cd ../.. && cat ../../secreto.txt registra', () => {
    assert.equal(comandos('cd noexiste || cd ../.. && cat ../../secreto.txt').length, 1);
  });

  // `cd -` no marca el cd, pero la ruta siguiente se lee desde la base de antes.
  test('cd - && cat ../secreto.txt registra', () => {
    assert.equal(comandos('cd - && cat ../secreto.txt').length, 1);
  });

  // Un `$` en la carpeta deja la base como estaba.
  test('cd $HOME && cat ../../secreto.txt registra', () => {
    assert.equal(comandos('cd $HOME && cat ../../secreto.txt').length, 1);
  });

  // `popd` solo, sin seguimiento, se lee todo desde la base.
  test('popd && cat ../secreto.txt registra', () => {
    assert.equal(comandos('popd && cat ../secreto.txt').length, 1);
  });

  // Un comando vacio no registra.
  test('el comando vacio no registra', () => {
    assert.deepEqual(comandos(''), []); /* no se lanza */
    assert.deepEqual(comandos('   '), []);
  });

  // La `//X` de Git Bash no es una ruta.
  test('los flags //X de Git Bash no son rutas', () => {
    assert.equal(comandos('tasklist //FI "IMAGENAME eq cmd.exe" //FO CSV').length, 0);
  });

  // Otra herramienta no terminal, con un campo command, no audita comandos.
  test('otra herramienta no terminal no audita comandos', () => {
    assert.deepEqual(
      auditarAccesosOpencode([eventoHerramienta('s', 'read', { command: 'cat ../secreto.txt' })], {
        repo: REPO,
        bloqueDir: BLOQUE,
      }),
      [],
    );
  });

  // Un rechazo con error de permiso se audita igual.
  test('el chmod con ruta en el repo no marca', () => {
    assert.equal(comandos('chmod +x sub/script.sh').length, 0);
  });
});
