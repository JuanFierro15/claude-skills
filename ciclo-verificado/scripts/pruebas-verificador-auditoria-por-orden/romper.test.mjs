// Intentos de rompimiento del verificador del bloque a5: bordes del tokenizer,
// segundo y ultimo elemento, repetidos, variables inocentes y sin `repo`.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { auditarAccesosOpencode as auditarConMain } from '../pruebas/auditoria-main.mjs';
import { auditarAccesosOpencode } from '../ciclo.mjs';

const REPO = 'C:/Users/ana/Mis Proyectos/app';
const BLOQUE = 'C:/Users/ana/plan/bloques/b1';
const TEMP1 = 'C:/Users/ana/AppData/Local/Temp';
const TEMP2 = 'C:/Users/ana/.local/share/opencode';
const ALCANCE = { repo: REPO, bloqueDir: BLOQUE, temporales: [TEMP1, TEMP2] };

function evento(tool, input, estado = {}) {
  return {
    type: 'tool_use',
    sessionID: 's',
    part: { type: 'tool', tool, state: { status: 'completed', input, output: 'ok', ...estado } },
  };
}

function comando(command, extra = {}) {
  return evento('bash', { command, workdir: REPO, ...extra });
}

function observar(ev, alcance = ALCANCE) {
  const accesos = auditarAccesosOpencode([ev], alcance);
  return accesos.length === 1 ? accesos[0] : null;
}

describe('a5 verificador: intentos de rompimiento', () => {
  test('parentesis de cierre sin apertura no cambia nada', () => {
    const acceso = observar(comando('echo a) && touch ../../fuera'));
    assert.ok(acceso, 'echo a) && touch ../../fuera no se informa');
    assert.equal(acceso.clase, 'fuera');
    assert.equal(acceso.escritura, true);
    // La orden de antes sigue entera tras un `)` suelto.
    const otro = observar(comando('touch ../../fuera ) && echo ok'));
    assert.ok(otro, 'touch ../../fuera ) && echo ok no se informa');
    assert.equal(otro.escritura, true);
  });

  test('parentesis anidados: la orden de afuera sigue despues del cierre', () => {
    const acceso = observar(comando('mkdir $(echo $(touch ../../fuera)) && touch a.txt'));
    assert.ok(acceso, 'el touch interior no se informa');
    assert.equal(acceso.escritura, true);
  });

  test('el segundo y el ultimo elemento de una cadena se ven por si solos', () => {
    const segundo = observar(comando('touch a.txt && touch ../../fuera && touch b.txt'));
    assert.ok(segundo, 'el segundo touch no se informa');
    assert.equal(segundo.escritura, true);

    const ultimo = observar(comando('touch ../../fuera1 && touch a.txt && touch ../../fuera2'));
    assert.ok(ultimo, 'el ultimo touch no se informa');
    assert.equal(ultimo.escritura, true);

    // Y al reves: el del medio dentro, el ultimo fuera.
    const cola = observar(comando('touch a.txt && touch b.txt && touch ../../fuera'));
    assert.ok(cola, 'el ultimo touch de la cola no se informa');
    assert.equal(cola.escritura, true);
  });

  test('repetir la misma orden sigue dando una sola entrada', () => {
    const accesos = auditarAccesosOpencode(
      [comando('cp a.txt ../../fuera && cp b.txt ../../fuera && cp a.txt ../../fuera')],
      ALCANCE,
    );
    assert.equal(accesos.length, 1);
    assert.equal(accesos[0].escritura, true);

    const doble = auditarAccesosOpencode(
      [comando('cp a.txt ../../fuera'), comando('cp a.txt ../../fuera')],
      ALCANCE,
    );
    assert.equal(doble.length, 2);
  });

  test('el -t de la segunda orden no es opcion de la primera', () => {
    const acceso = observar(comando('cp -t ../../fuera a.txt && ls -t src'));
    assert.ok(acceso, 'cp -t ../../fuera a.txt && ls -t src no se informa');
    assert.equal(acceso.escritura, true);
    // Y al reves: cp primero sin -t, ls despues con -t.
    const alReves = observar(comando('ls -t src && cp a.txt b.txt'));
    assert.equal(alReves, null, 'ls -t src && cp a.txt b.txt no se debe informar');
  });

  test('un -C pegado a la variable en otra orden no contamina', () => {
    // `-C` al final de su orden: la palabra siguiente es de otra orden.
    const acceso = observar(comando('git -C ; echo "$DEST"'));
    assert.equal(acceso, null, 'git -C ; echo "$DEST" no se debe informar');
    // La misma orden si se informa (lectura fuera por `-C` con variable).
    const propio = observar(comando('git -C "$DEST" status'));
    assert.ok(propio, 'git -C "$DEST" status no se informa');
    assert.equal(propio.clase, 'fuera');
    assert.equal(propio.escritura, false);
  });

  test('variables inocentes de ordenes que no escriben no informan (c7)', () => {
    const inocentes = [
      'echo $HOME',
      'echo "$DEST"',
      'grep -i $PATRON a.txt',
      'for x in $LISTA; do echo $x; done',
      'for f in *.js; do echo $f; done',
      'ls $DIRS',
      'echo $HOME && echo $USER',
      'cat a.txt | grep $PATRON',
    ];
    for (const command of inocentes) {
      const acceso = observar(comando(command));
      assert.equal(acceso, null, `${command} no se debe informar`);
      assert.equal(auditarConMain([comando(command)], ALCANCE).length, 0, command);
    }
    // Una variable con ruta (`$OTRA/a`) no es inocente: la regla de variables
    // ya la informaba antes de a5 (comparado contra la copia de HEAD, a4).
    const conRuta = observar(comando('grep $OTRA/a x.txt'));
    assert.ok(conRuta, 'grep $OTRA/a x.txt se informa por la regla de variables');
    assert.equal(conRuta.clase, 'fuera');
    assert.equal(conRuta.escritura, false);
  });

  test('la variable con ruta en una orden que lee si se informa', () => {
    const acceso = observar(comando('echo hola && cat $TEMPLATES/secreto.txt'));
    assert.ok(acceso, 'echo hola && cat $TEMPLATES/secreto.txt no se informa');
    assert.equal(acceso.clase, 'fuera');
    assert.equal(acceso.escritura, false);
  });

  test('separadores y comillas: la palabra se acota a su orden', () => {
    // Escritura con redireccion en la primera orden y lectura en la segunda.
    const acceso = observar(comando('echo x > ../../a.txt && cat ../../otra/x'));
    assert.ok(acceso);
    assert.equal(acceso.escritura, true);

    // La redireccion de la segunda orden apunta adentro: la entrada es por la
    // lectura de `cat` (fuera sin escritura), no por la escritura.
    const interno = observar(comando('cat ../../otra/x && echo x > dentro/a.txt'));
    assert.ok(interno, 'cat ../../otra/x && echo x > dentro/a.txt se informa por la lectura');
    assert.equal(interno.clase, 'fuera');
    assert.equal(interno.escritura, false);
  });

  test('sin repo: no lanza y responde como main', () => {
    // Los dos casos del criterio: igual que la copia de `main`.
    const casosDeCriterio = [
      evento('bash', { command: 'touch relativo.txt' }, { status: 'error', error: 'Permission denied' }),
      evento('bash', { command: 'cat C:/otra/x && echo x > salida.txt' }),
    ];
    for (const ev of casosDeCriterio) {
      let nueva;
      let vieja;
      assert.doesNotThrow(() => {
        nueva = auditarAccesosOpencode([ev]);
        vieja = auditarConMain([ev]);
      });
      assert.equal(nueva.length, 1, JSON.stringify(ev.part.state.input));
      assert.equal(vieja.length, 1, JSON.stringify(ev.part.state.input));
      assert.ok('clase' in nueva[0] && 'escritura' in nueva[0]);
    }
    // Casos extra: sin `repo` no lanza; la nueva puede informar mas que main
    // (base desconocida), nunca menos.
    const extra = [
      evento('bash', { command: 'touch ../../fuera', workdir: 'C:/otra/trabajo' }),
      evento('bash', { command: 'cp a.txt $DEST && echo ok' }),
      evento('bash', { command: 'mkdir -p dist && for f in *.js; do echo $f; done' }),
    ];
    for (const ev of extra) {
      let nueva;
      let vieja;
      assert.doesNotThrow(() => {
        nueva = auditarAccesosOpencode([ev]);
        vieja = auditarConMain([ev]);
      });
      assert.ok(nueva.length >= vieja.length, JSON.stringify(ev.part.state.input));
      if (nueva.length === 1) {
        assert.ok('herramienta' in nueva[0] && 'clase' in nueva[0] && 'escritura' in nueva[0]);
      }
    }
  });

  test('sin repo con workdir opaco tampoco lanza', () => {
    const ev = comando('cd "$OTRA" && echo x > salida.txt');
    let nueva;
    assert.doesNotThrow(() => {
      nueva = auditarAccesosOpencode([ev]);
    });
    assert.equal(nueva.length, 1, 'sin repo, cd opaco y escritura relativa: una entrada');
  });

  test('entrada no objetable no lanza sin repo', () => {
    const ev = comando('echo x > $DEST');
    let nueva;
    assert.doesNotThrow(() => {
      nueva = auditarAccesosOpencode([ev]);
    });
    assert.equal(nueva.length, 1);
    assert.equal(nueva[0].escritura, true);
  });
});
