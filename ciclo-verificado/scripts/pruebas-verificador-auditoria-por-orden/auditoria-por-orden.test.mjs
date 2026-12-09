// Verificacion independiente del bloque a5: cada orden de un comando compuesto
// lee solo sus palabras. Comprueba la cuarta revision y las propiedades del
// diseno contra la copia de `main` (`pruebas/auditoria-main.mjs`).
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

// Devuelve el unico acceso del evento, o `null` si no se informa.
function observar(ev, alcance = ALCANCE) {
  const accesos = auditarAccesosOpencode([ev], alcance);
  assert.ok(accesos.length <= 1, `mas de un acceso: ${JSON.stringify(accesos)}`);
  return accesos.length === 1 ? accesos[0] : null;
}

describe('a5 verificador: comandos de la cuarta revision', () => {
  // C1: cada comando con su resultado exacto.
  const casos = [
    // fuera con escritura
    ['cp a.txt $DEST && echo ok', 'fuera', true],
    ['if true; then cp a.txt $DEST; fi', 'fuera', true],
    ['for x in 1; do cp a.txt $DEST; done', 'fuera', true],
    ['echo $(cp a.txt $DEST) ok', 'fuera', true],
    ['cp a.txt ../../fuera.txt && echo ok', 'fuera', true],
    ['if true; then cp a.txt ../../fuera.txt; fi', 'fuera', true],
    ['cp $(echo a.txt) $DEST', 'fuera', true],
    ['mkdir $(echo sub) ../../fuera', 'fuera', true],
    // fuera sin escritura
    ['echo "a\\"b" ; git -C "$DEST" status', 'fuera', false],
    ['cp a.txt b.txt && ls -t ../../otra', 'fuera', false],
    ['mkdir sub && cat ../../otra/x', 'fuera', false],
    // nada
    ['rm -f dentro.txt && echo $HOME', null, null],
    ['mkdir -p dist && for f in *.js; do echo $f; done', null, null],
    ["sed 's/a/b/' a.txt | grep -i $PATRON", null, null],
    ['touch a.txt; echo $USER', null, null],
  ];

  test('cada comando de la cuarta revision con su resultado exacto', () => {
    for (const [command, clase, escritura] of casos) {
      const acceso = observar(comando(command));
      if (clase === null) {
        assert.equal(acceso, null, command);
        assert.equal(auditarConMain([comando(command)], ALCANCE).length, 0, command);
        continue;
      }
      assert.ok(acceso, `no se informa: ${command}`);
      assert.equal(acceso.clase, clase, command);
      assert.equal(acceso.escritura, escritura, command);
      assert.deepEqual(
        Object.keys(acceso).sort(),
        ['clase', 'detalle', 'escritura', 'herramienta', 'negado'],
        command,
      );
    }
  });

  test('los que main informa siguen informados (c6 sobre este corpus)', () => {
    for (const [command] of casos) {
      const vieja = auditarConMain([comando(command)], ALCANCE);
      if (vieja.length === 0) continue;
      const nueva = auditarAccesosOpencode([comando(command)], ALCANCE);
      assert.equal(nueva.length, 1, command);
    }
  });

  // C3: sustituciones.
  test('el destino de cp sobrevive a la sustitucion del origen', () => {
    // Si `$DEST` no fuera el destino de `cp`, el destino seria `a.txt`
    // (dentro del repo) y no se informaria.
    const acceso = observar(comando('cp $(echo a.txt) $DEST'));
    assert.ok(acceso, 'cp $(echo a.txt) $DEST no se informa');
    assert.equal(acceso.clase, 'fuera');
    assert.equal(acceso.escritura, true);
  });

  test('el argumento de la orden de afuera no entra en la orden de adentro', () => {
    const acceso = observar(comando('echo $(cp a.txt $DEST) ok'));
    assert.ok(acceso, 'echo $(cp a.txt $DEST) ok no se informa');
    assert.equal(acceso.escritura, true);
  });

  test('el acento grave abre y cierra una orden interior', () => {
    const acceso = observar(comando('echo `cp a.txt $DEST` ok'));
    assert.ok(acceso, 'echo `cp a.txt $DEST` ok no se informa');
    assert.equal(acceso.clase, 'fuera');
    assert.equal(acceso.escritura, true);
    // `main` no lo informa (el analisis de rutas de main no lo alcanza); la
    // regla de variables de la nueva si, y eso es el comportamiento esperado.
  });
});
