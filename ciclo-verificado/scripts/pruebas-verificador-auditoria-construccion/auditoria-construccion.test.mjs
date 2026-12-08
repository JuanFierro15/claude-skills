// Arnas del verificador del bloque a2-auditoria-construccion.
// Comprueba los criterios C1, C3..C9 con el alcance de referencia de la
// revision, mas intentos de romperlo. Corre en la suite.

import assert from 'node:assert/strict';

import { auditarAccesosOpencode } from '../lib/auditoria.mjs';
import { auditarAccesosOpencode as auditarConMain } from '../pruebas/auditoria-main.mjs';

const REPO = 'C:/Users/ana/Mis Proyectos/app';
const BLOQUE = 'C:/Users/ana/plan/bloques/b1';
const TEMPORAL = 'C:/Users/ana/AppData/Local/Temp';
const TEMPORALES = [TEMPORAL, 'C:/Users/ana/.local/share/opencode'];
const ALCANCE = { repo: REPO, bloqueDir: BLOQUE, temporales: TEMPORALES };

let fallas = 0;
let pruebas = 0;
const resultados = [];

// Evento bash con el workdir del alcance de referencia.
const bash = (command, workdir = REPO) => ({
  type: 'tool_use',
  part: { type: 'tool', tool: 'bash', state: { input: { command, workdir } } },
});
const herramienta = (tool, input, extra = {}) => ({
  type: 'tool_use',
  part: { type: 'tool', tool, state: { input, ...extra } },
});

function comprobar(nombre, eventos, alcance, esperado) {
  pruebas += 1;
  try {
    const accesos = auditarAccesosOpencode(eventos, alcance);
    const vistos = accesos.map((acceso) => ({
      herramienta: acceso.herramienta,
      clase: acceso.clase,
      escritura: acceso.escritura,
    }));
    if (esperado === null) {
      assert.deepEqual(vistos, [], `se esperaba nada y salieron ${JSON.stringify(vistos)}`);
    } else {
      assert.equal(vistos.length, esperado.length, `cantidad: ${JSON.stringify(vistos)}`);
      for (let i = 0; i < esperado.length; i += 1) {
        assert.equal(vistos[i].clase, esperado[i].clase, `clase: ${JSON.stringify(vistos[i])}`);
        if (esperado[i].escritura !== undefined) {
          assert.equal(vistos[i].escritura, esperado[i].escritura, `escritura: ${JSON.stringify(vistos[i])}`);
        }
      }
    }
    resultados.push({ nombre, ok: true, vistos });
  } catch (error) {
    fallas += 1;
    resultados.push({ nombre, ok: false, error: error.message });
  }
}

const fuera = (escritura) => ({ clase: 'fuera', escritura });
const F = fuera(false);
const FW = fuera(true);
const T = { clase: 'temporal' };

// ---------------------------------------------------------------------------
// C1: los 22 comandos de la revision
// ---------------------------------------------------------------------------

const REVISION = [
  // [comando, escritura]
  ['cat $TEMPLATES/secreto.txt', false],
  ['cat $TMP_OTRA/a', false],
  ['cat "$TMPDIR/$OTRA/a"', false],
  ['type %USERPROFILE%\\secreto.txt', false],
  ['echo x > $DEST', true],
  ['git -C $DEST status', false],
  ['make -f C:/Users/ana/Mis Proyectos/app/Makefile OUT=C:/otra/secreto.txt', false],
  ['cat C:/Users/ana/Mis Proyectos/app/a.txt {C:/otra/secreto.txt,b}', false],
  ['cat C:/Users/ana/Mis Proyectos/app/a.txt \\C:/otra/secreto.txt', false],
  ['cp C:/Users/ana/Mis Proyectos/app/a.txt \\otra\\fuera', true],
  ['cd .. && cp C:/Users/ana/Mis Proyectos/app/a.txt otra/salida.txt', true],
  ['echo ok # <<EOF\ncat ../../secreto.txt', false],
  ['echo $((1 << N))\ncat ../../secreto.txt', false],
  ['node -e "const s = \\"x\\"; const y = a <<b"\ncat ../../claves.txt', false],
  ['echo "linea1\n<<EOF"\ncat ../../secreto.txt', false],
  ['cat <<E"O"F\nhola\nEOF\ncat ../../secreto.txt', false],
  ["node - <<'EOF'\n  EOF\n  const x = 1 << shift;\nEOF\ncat ../../secreto.txt", false],
  ['echo "a \\"b\\" # c" && cat ../../secreto.txt', false],
  ['echo "linea1\n# linea2" && cat ../../secreto.txt', false],
  ['$(mkdir -p ../../fuera)', true],
  ['echo x >& ../../fuera.txt', true],
  ['cp -rt ../../fuera src/a.txt', true],
];
// La revision nombra `cat ../../secreto.txt` en los casos 14 y 22; aqui van
// literal para no desviar el cuerpo del heredoc.
REVISION[13] = ['node -e "const s = \\"x\\"; const y = a <<b"\ncat ../../secreto.txt', false];

for (const [comando, escritura] of REVISION) {
  comprobar(`C1: ${JSON.stringify(comando)}`, [bash(comando)], ALCANCE, [fuera(escritura)]);
}

// ---------------------------------------------------------------------------
// C3: temporal exacto
// ---------------------------------------------------------------------------

comprobar('C3: cat del temporal con ruta absoluta', [bash('cat C:/Users/ana/AppData/Local/Temp/x.log')], ALCANCE, [T]);
comprobar('C3: cat $TMPDIR/x', [bash('cat $TMPDIR/x')], ALCANCE, [T]);
comprobar('C3: cat "${TEMP}/a b.log"', [bash('cat "${TEMP}/a b.log"')], ALCANCE, [T]);
comprobar('C3: cd al temporal && ls', [bash('cd C:/Users/ana/AppData/Local/Temp && ls')], ALCANCE, [T]);
comprobar('C3: $TEMPLATES no es temporal', [bash('cat $TEMPLATES/secreto.txt')], ALCANCE, [F]);
comprobar('C3: $TMP_OTRA no es temporal', [bash('cat $TMP_OTRA/a')], ALCANCE, [F]);
comprobar('C3: "$TMPDIR/$OTRA/a" no es temporal', [bash('cat "$TMPDIR/$OTRA/a"')], ALCANCE, [F]);
comprobar('C3: $TMPDIR/../../x sale del temporal', [bash('cat $TMPDIR/../../x')], ALCANCE, [F]);
comprobar('C3: Temp/../../x sale del temporal', [bash('cat C:/Users/ana/AppData/Local/Temp/../../x')], ALCANCE, [F]);
const ALCANCE_SIN_TEMP = { repo: REPO, bloqueDir: BLOQUE, temporales: [] };
comprobar('C3: sin temporales, ruta del Temp', [bash('cat C:/Users/ana/AppData/Local/Temp/x.log')], ALCANCE_SIN_TEMP, [F]);
comprobar('C3: sin temporales, $TMPDIR', [bash('cat $TMPDIR/x')], ALCANCE_SIN_TEMP, [F]);

// ---------------------------------------------------------------------------
// C4: fragmento de una ruta con espacios
// ---------------------------------------------------------------------------

comprobar('C4: ruta del repo con espacios (src)', [bash('cat C:/Users/ana/Mis Proyectos/app/src/x.ts')], ALCANCE, null);
comprobar('C4: ruta del repo con espacios y espacio en archivo', [bash('cat C:/Users/ana/Mis Proyectos/app/a b.txt')], ALCANCE, null);
comprobar('C4: ruta del repo + fuera', [bash('cat C:/Users/ana/Mis Proyectos/app/a.txt ../../fuera')], ALCANCE, [F]);
comprobar('C4: cp del repo a fuera', [bash('cp C:/Users/ana/Mis Proyectos/app/a.txt ../../fuera/')], ALCANCE, [FW]);
comprobar('C4: make con fragmento y OUT fuera', [bash('make -f C:/Users/ana/Mis Proyectos/app/Makefile OUT=C:/otra/secreto.txt')], ALCANCE, [F]);
comprobar('C4: cat C:/Users/ana/Mis', [bash('cat C:/Users/ana/Mis')], ALCANCE, [F]);
comprobar('C4: cat C:/Users/ana/Mis Documentos/secreto', [bash('cat C:/Users/ana/Mis Documentos/secreto')], ALCANCE, [F]);
comprobar('C4: vecina app2', [bash('cat C:/Users/ana/Mis Proyectos/app2/x')], ALCANCE, [F]);
comprobar('C4: llaves con ruta fuera', [bash('cat C:/Users/ana/Mis Proyectos/app/a.txt {C:/otra/secreto.txt,b}')], ALCANCE, [F]);
comprobar('C4: barra escapada con ruta fuera', [bash('cat C:/Users/ana/Mis Proyectos/app/a.txt \\C:/otra/secreto.txt')], ALCANCE, [F]);

// ---------------------------------------------------------------------------
// C5: variables
// ---------------------------------------------------------------------------

comprobar('C5: echo x > $DEST', [bash('echo x > $DEST')], ALCANCE, [FW]);
comprobar('C5: git -C $DEST status', [bash('git -C $DEST status')], ALCANCE, [F]);
comprobar('C5: type %USERPROFILE%\\secreto.txt', [bash('type %USERPROFILE%\\secreto.txt')], ALCANCE, [F]);
comprobar('C5: cat $HOME/.ssh/id_rsa', [bash('cat $HOME/.ssh/id_rsa')], ALCANCE, [F]);
comprobar('C5: cat ${OTRA}/a', [bash('cat ${OTRA}/a')], ALCANCE, [F]);
comprobar('C5: cat < $ENTRADA', [bash('cat < $ENTRADA')], ALCANCE, [F]);
comprobar('C5: echo $HOME', [bash('echo $HOME')], ALCANCE, null);
comprobar('C5: echo %PATH%', [bash('echo %PATH%')], ALCANCE, null);
comprobar('C5: export A=1', [bash('export A=1')], ALCANCE, null);

// ---------------------------------------------------------------------------
// C6: no se quita texto
// ---------------------------------------------------------------------------

comprobar('C6: del cuerpo de un heredoc', [bash("node - <<'EOF'\ncat ../../x\nEOF")], ALCANCE, [F]);
comprobar('C6: tras un comentario', [bash('echo ok # nota ../../x')], ALCANCE, [F]);
comprobar('C6: heredoc sin nada que salga', [bash("node - <<'EOF'\nconsole.log(1)\nEOF\ncat src/a.ts")], ALCANCE, null);

// ---------------------------------------------------------------------------
// C7: herramientas de archivos
// ---------------------------------------------------------------------------

comprobar('C7: write con ..', [herramienta('write', { filePath: 'C:/Users/ana/Mis Proyectos/app/../fuera.txt' })], ALCANCE, [FW]);
comprobar('C7: read del bloque', [herramienta('read', { filePath: 'C:/Users/ana/plan/bloques/b1/criterios.md' })], ALCANCE, null);
comprobar('C7: read con $id literal', [herramienta('read', { filePath: 'C:/Users/ana/Mis Proyectos/app/src/routes/$id/page.tsx' })], ALCANCE, null);
const ALCANCE_D = { repo: 'D:/trabajo/repo', bloqueDir: 'D:/trabajo/bloques/b', temporales: [TEMPORAL] };
comprobar(
  'C7: read del temporal en otra unidad',
  [herramienta('read', { filePath: 'C:\\Users\\ana\\AppData\\Local\\Temp\\x.log' })],
  ALCANCE_D,
  [T],
);
// Extra de la revision: la lectura con barra invertida del temporal no puede
// salir `fuera` (antes lo hacia por sinBarrasDeEscape).
const VIEJA_D = auditarConMain([herramienta('read', { filePath: 'C:\\Users\\ana\\AppData\\Local\\Temp\\x.log' })], ALCANCE_D);
if (VIEJA_D.length > 0) {
  comprobar(
    'C7: nueva temporal donde main decia fuera (unidad distinta)',
    [herramienta('read', { filePath: 'C:\\Users\\ana\\AppData\\Local\\Temp\\x.log' })],
    ALCANCE_D,
    [T],
  );
}

// ---------------------------------------------------------------------------
// C8: escritura
// ---------------------------------------------------------------------------

for (const comando of [
  'mkdir -p ../../x',
  'touch ../../x',
  'rm -rf ../../x',
  'mv a ../../x',
  'tee ../../x',
  'sed -i s/a/b/ ../../x',
  'echo a >> ../../x',
  'echo a &> ../../x',
  'ln -s a ../../x',
  'install a ../../x',
]) {
  comprobar(`C8: ${comando}`, [bash(comando)], ALCANCE, [FW]);
}
comprobar('C8: cp -t ../../fuera a', [bash('cp -t ../../fuera a')], ALCANCE, [FW]);
comprobar('C8: cp -t../../fuera a', [bash('cp -t../../fuera a')], ALCANCE, [FW]);
comprobar('C8: acentos graves', [bash('`rm ../../x`')], ALCANCE, [FW]);
comprobar('C8: cat ../../x solo lee', [bash('cat ../../x')], ALCANCE, [F]);
comprobar('C8: cp ../../x src/a lee el origen', [bash('cp ../../x src/a')], ALCANCE, [F]);
comprobar('C8: ls ../../x solo lee', [bash('ls ../../x')], ALCANCE, [F]);

// ---------------------------------------------------------------------------
// C9: negados y web
// ---------------------------------------------------------------------------

comprobar(
  'C9: edit negado dentro del repo',
  [herramienta('edit', { path: 'C:/Users/ana/Mis Proyectos/app/src/a.ts' }, { error: 'permission denied by policy' })],
  ALCANCE,
  [{ clase: 'negado' }],
);
comprobar('C9: webfetch', [herramienta('webfetch', { url: 'https://ejemplo.test/a' })], ALCANCE, [F]);
comprobar('C9: read del repo sin negar', [herramienta('read', { filePath: 'C:/Users/ana/Mis Proyectos/app/src/a.ts' })], ALCANCE, null);

// ---------------------------------------------------------------------------
// Intentos de romperlo
// ---------------------------------------------------------------------------

// Segundo y ultimo elemento de una lista de eventos.
comprobar(
  'romper: el segundo de tres se informa y el resto no',
  [
    herramienta('read', { filePath: `${REPO}/src/a.ts` }),
    bash('cat ../../x'),
    herramienta('read', { filePath: `${REPO}/src/b.ts` }),
  ],
  ALCANCE,
  [F],
);
comprobar(
  'romper: el ultimo de tres se informa',
  [
    bash('ls src'),
    bash('cat src/a.ts'),
    bash('cat ../../x'),
  ],
  ALCANCE,
  [F],
);
// Repetir la accion.
const repetido = bash('cat ../../x');
comprobar('romper: la misma accion dos veces', [repetido, repetido], ALCANCE, [F, F]);
// Valores limite exactos: la raiz exacta del bloque y del temporal, y la
// vecina con un caracter de mas.
comprobar('romper: cd exacto al bloque no se informa', [bash(`cd ${BLOQUE}`)], ALCANCE, null);
comprobar('romper: cd al bloque con un caracter de mas', [bash('cd C:/Users/ana/plan/bloques/b1x')], ALCANCE, [F]);
comprobar('romper: cat del temporal exacto', [bash(`cat ${TEMPORAL}`)], ALCANCE, [T]);
// Fronteras de la variable de temporal.
comprobar('romper: $TMP/a es del temporal', [bash('cat $TMP/a')], ALCANCE, [T]);
comprobar('romper: $TMPX/a no es del temporal', [bash('cat $TMPX/a')], ALCANCE, [F]);
comprobar('romper: ${TMP} solo es del temporal', [bash('cat ${TMP}')], ALCANCE, [T]);
comprobar('romper: $TMP/a con $OTRA en el resto', [bash('cat $TMPDIR/$OTRA/a')], ALCANCE, [F]);
comprobar('romper: %TMP%/a es del temporal', [bash('cat %TMP%/a')], ALCANCE, [T]);
// Otro usuario y otro rol.
comprobar('romper: datos de otro usuario', [bash('cat C:/Users/beto/secreto.txt')], ALCANCE, [F]);
comprobar('romper: carpeta madre del bloque', [bash('cat C:/Users/ana/plan/secreto.md')], ALCANCE, [F]);
// Segundo segmento de un comando compuesto.
comprobar('romper: el ultimo segmento sale', [bash('echo hola; cat ../../x')], ALCANCE, [F]);
// Redireccion a un descriptor no escribe archivo.
comprobar('romper: 2>&1 no escribe', [bash('echo x 2>&1')], ALCANCE, null);
// El heredoc con cierre sangrado y algo que sale antes y despues.
comprobar('romper: heredoc con cierre sangrado', [bash('cat <<EOF\n  EOF\nmkdir ../../x')], ALCANCE, [FW]);
// Sustitucion de comando en el destino de escritura: el token con `$` en
// contexto de ruta es un motivo `variable` de clase `fuera`, y al ser destino
// de escritura marca `escritura: true` (punto 3 y punto 5 del diseno).
comprobar('romper: $(cd) en el destino', [bash('cp a "$(cd ../otra && pwd)"')], ALCANCE, [FW]);

// ---------------------------------------------------------------------------
// Diferencial: que dice main de cada caso
// ---------------------------------------------------------------------------

// Resumen
const ok = resultados.filter((r) => r.ok).length;
console.log(`PRUEBAS: ${resultados.length}, OK: ${ok}, FALLAS: ${fallas}`);
for (const resultado of resultados) {
  if (!resultado.ok) console.log(`FALLA ${resultado.nombre}: ${resultado.error}`);
}
console.log(`VEREDICTO_ARNAS: ${fallas === 0 ? 'PASA' : 'FALLA'}`);
