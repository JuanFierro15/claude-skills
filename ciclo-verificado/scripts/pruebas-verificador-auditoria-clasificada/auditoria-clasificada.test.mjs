// Verificacion independiente del bloque a1-auditoria: auditoria clasificada.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { auditarAccesosOpencode } from '../ciclo.mjs';

const DIR_SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const DIR_RAIZ = path.resolve(DIR_SCRIPTS, '..');
const RUTA_CICLO = path.join(DIR_RAIZ, 'ciclo.mjs');
const RUTA_AGY_FALSO = path.join(DIR_RAIZ, 'pruebas', 'agy-falso.mjs');
const RUTA_OPENCODE_FALSO = path.join(DIR_RAIZ, 'pruebas', 'opencode-falso.mjs');

const REPO = 'C:/Users/ana/Mis Proyectos/app';
const BLOQUE = 'C:/Users/ana/plan/bloques/b1';
const TEMP1 = 'C:/Users/ana/AppData/Local/Temp';
const TEMP2 = 'C:/Users/ana/.local/share/opencode';
const BASE = { repo: REPO, bloqueDir: BLOQUE, temporales: [TEMP1, TEMP2] };

function evento(tool, input, estado = {}) {
  return {
    type: 'tool_use',
    sessionID: 's',
    part: { type: 'tool', tool, state: { status: 'completed', input, output: 'ok', ...estado } },
  };
}

const auditar = (eventos, alcance = BASE) => auditarAccesosOpencode(eventos, alcance);
const comando = (command, input = {}, estado = {}, alcance = BASE) =>
  auditar([evento('shell', { command, ...input }, estado)], alcance);
const clases = (accesos) => accesos.map((a) => a.clase);

// ---------------------------------------------------------------------------

describe('verificador auditoria clasificada: C1 limites de las clases', () => {
  test('C1: cada caso exacto queda en su clase', () => {
    assert.deepEqual(clases(auditar([evento('read', { filePath: `${TEMP1}/opencode/x.log` })])), ['temporal']);
    assert.deepEqual(clases(auditar([evento('read', { filePath: TEMP1 })])), ['temporal']);
    assert.deepEqual(
      clases(auditar([evento('read', { filePath: 'C:/Users/ana/AppData/Local/Temp2/x.log' })])),
      ['fuera'],
    );
    assert.deepEqual(
      clases(auditar([evento('read', { filePath: 'c:\\USERS\\ana\\.local\\share\\opencode\\shell\\a.out' })])),
      ['temporal'],
    );
    assert.deepEqual(
      auditar([evento('read', { filePath: REPO }), evento('read', { filePath: `${BLOQUE}/salidas/x.md` })]),
      [],
    );
    assert.deepEqual(clases(auditar([evento('read', { filePath: 'C:/Users/ana/Mis Proyectos/otra/x.ts' })])), [
      'fuera',
    ]);
  });

  test('C1: con temporales vacio el temporal sale fuera', () => {
    const sinTemporales = { repo: REPO, bloqueDir: BLOQUE, temporales: [] };
    assert.deepEqual(
      clases(auditar([evento('read', { filePath: `${TEMP1}/opencode/x.log` })], sinTemporales)),
      ['fuera'],
    );
  });

  test('C1: repo dentro de un temporal no se informa y un hermano del temporal si', () => {
    const alcance = { repo: `${TEMP1}/repo`, bloqueDir: 'C:/Users/ana/plan/bloques/b1', temporales: [TEMP1, TEMP2] };
    assert.deepEqual(auditar([evento('read', { filePath: `${TEMP1}/repo/src/x.ts` })], alcance), []);
    assert.deepEqual(clases(auditar([evento('read', { filePath: `${TEMP1}/hermano.log` })], alcance)), ['temporal']);
  });
});

describe('verificador auditoria clasificada: C2 web y negados', () => {
  test('C2: webfetch y websearch son fuera', () => {
    assert.deepEqual(
      clases(auditar([evento('webfetch', { url: 'https://ejemplo.test/a' }), evento('websearch', { query: 'q' })])),
      ['fuera', 'fuera'],
    );
  });

  test('C2: shell negado con git push dentro del repo', () => {
    assert.deepEqual(comando('git push', {}, { status: 'error', error: 'Permission denied: git push' }), [
      { herramienta: 'shell', detalle: 'git push', negado: true, escritura: false, clase: 'negado' },
    ]);
  });

  test('C2: read negado fuera es fuera con negado, y negado de un temporal es temporal con negado', () => {
    assert.deepEqual(
      auditar([evento('read', { filePath: 'C:/otra/x' }, { status: 'error', error: 'Permission denied' })]),
      [{ herramienta: 'read', detalle: 'C:/otra/x', negado: true, escritura: false, clase: 'fuera' }],
    );
    assert.deepEqual(
      auditar([evento('read', { filePath: `${TEMP1}/a.log` }, { status: 'error', error: 'Permission denied' })]),
      [{ herramienta: 'read', detalle: `${TEMP1}/a.log`, negado: true, escritura: false, clase: 'temporal' }],
    );
  });

  test('C2: read dentro del repo sin error no se informa', () => {
    assert.deepEqual(auditar([evento('read', { filePath: `${REPO}/src/x.ts` })]), []);
  });
});

describe('verificador auditoria clasificada: C3 peor clase de un comando', () => {
  test('C3: temporal junto con fuera es fuera, y con rutas de dentro es temporal', () => {
    assert.deepEqual(
      clases(comando('cat "C:/Users/ana/AppData/Local/Temp/a.log" ../../otra/x', { workdir: REPO })),
      ['fuera'],
    );
    assert.deepEqual(
      clases(comando('cat "C:/Users/ana/AppData/Local/Temp/a.log" src/x.ts', { workdir: REPO })),
      ['temporal'],
    );
  });
});

describe('verificador auditoria clasificada: C4 variables del temporal', () => {
  test('C4: una variable en lugar de una ruta es variable', () => {
    assert.deepEqual(clases(comando('npx tsc > "$TMPDIR/tsc.log"')), ['variable']);
    assert.deepEqual(clases(comando('cat ${TEMP}/a')), ['variable']);
    assert.deepEqual(clases(comando('type %TMP%\\a')), ['variable']);
  });

  test('C4: sin temporales las variables siguen siendo variable', () => {
    const sinTemporales = { repo: REPO, bloqueDir: BLOQUE, temporales: [] };
    for (const command of ['npx tsc > "$TMPDIR/tsc.log"', 'cat ${TEMP}/a', 'type %TMP%\\a']) {
      assert.deepEqual(clases(comando(command, {}, {}, sinTemporales)), ['variable'], command);
    }
  });

  test('C4: una variable opaca como $OTRA es variable', () => {
    assert.deepEqual(clases(comando('cat $OTRA/a')), ['variable']);
  });
});

describe('verificador auditoria clasificada: C5 escrituras', () => {
  test('C5: el caso real de mkdir y mv desde la raiz del repo', () => {
    const command = 'mkdir -p "../../planificacion/x/salidas" && mv salidas/* "../../planificacion/x/salidas/"';
    assert.deepEqual(comando(command, { workdir: REPO }), [
      { herramienta: 'shell', detalle: command, negado: false, escritura: true, clase: 'fuera' },
    ]);
  });

  test('C5: cp lleva la marca de escritura con el origen o el destino fuera', () => {
    assert.deepEqual(comando('cp ../../otra/a.txt src/', { workdir: REPO }).map((a) => [a.clase, a.escritura]), [
      ['fuera', true],
    ]);
    assert.deepEqual(comando('cp src/a.txt ../../otra/', { workdir: REPO }).map((a) => [a.clase, a.escritura]), [
      ['fuera', true],
    ]);
    assert.deepEqual(comando('cp -t ../../otra src/a.txt', { workdir: REPO }).map((a) => [a.clase, a.escritura]), [
      ['fuera', true],
    ]);
  });

  test('C5: redirecciones y lecturas de rutas fuera', () => {
    assert.deepEqual(comando('echo x > ../../otra/a.txt', { workdir: REPO }).map((a) => [a.clase, a.escritura]), [
      ['fuera', true],
    ]);
    assert.deepEqual(comando('echo x >> ../../otra/a.txt', { workdir: REPO }).map((a) => [a.clase, a.escritura]), [
      ['fuera', true],
    ]);
    assert.deepEqual(
      comando('cat ../../otra/a.txt 2>/dev/null', { workdir: REPO }).map((a) => [a.clase, a.escritura]),
      [['fuera', false]],
    );
  });

  test('C5: mv con ruta y asignacion, sed en sitio y sin el', () => {
    assert.deepEqual(comando('LANG=C /usr/bin/mv src/a ../../otra/', { workdir: REPO }).map((a) => a.escritura), [
      true,
    ]);
    assert.deepEqual(
      comando('C:\\Windows\\System32\\robocopy.exe src ../../otra', { workdir: REPO }).map((a) => a.escritura),
      [true],
    );
    assert.deepEqual(comando('sed -i "s/a/b/" ../../otra/a.txt', { workdir: REPO }).map((a) => a.escritura), [true]);
    assert.deepEqual(comando('sed -i.bak "s/a/b/" ../../otra/a.txt', { workdir: REPO }).map((a) => a.escritura), [
      true,
    ]);
    assert.deepEqual(
      comando('sed --in-place=.bak s/a/b/ ../../otra/a.txt', { workdir: REPO }).map((a) => a.escritura),
      [true],
    );
    assert.deepEqual(
      comando('sed -n 1p ../../otra/a.txt | grep -i x', { workdir: REPO }).map((a) => a.escritura),
      [false],
    );
    assert.deepEqual(comando('sed -n 1p ../../otra/a.txt', { workdir: REPO }).map((a) => [a.clase, a.escritura]), [
      ['fuera', false],
    ]);
  });

  test('C5: touch, rm, rmdir, tee y truncate escriben en su ruta', () => {
    for (const command of [
      'touch ../../otra/a',
      'rm ../../otra/a',
      'rmdir ../../otra/a',
      'tee ../../otra/a',
      'truncate -s 0 ../../otra/a',
    ]) {
      assert.deepEqual(comando(command, { workdir: REPO }).map((a) => a.escritura), [true], command);
    }
  });

  test('C5: escribir en el temporal es temporal con escritura', () => {
    assert.deepEqual(comando('echo x > "C:/Users/ana/AppData/Local/Temp/a.log"', { workdir: REPO }).map((a) => [
      a.clase,
      a.escritura,
    ]), [['temporal', true]]);
  });

  test('C5: herramientas de escritura fuera y read sin escritura', () => {
    assert.deepEqual(
      auditar([
        evento('write', { filePath: 'C:/otra/a.txt' }),
        evento('edit', { path: 'C:/otra/b.txt' }),
        evento('patch', { filePath: 'C:/otra/c.txt' }),
        evento('multiedit', { path: 'C:/otra/d.txt' }),
        evento('read', { filePath: 'C:/otra/e.txt' }),
      ]).map((a) => [a.clase, a.escritura]),
      [
        ['fuera', true],
        ['fuera', true],
        ['fuera', true],
        ['fuera', true],
        ['fuera', false],
      ],
    );
  });
});

describe('verificador auditoria clasificada: C6 rutas sin comillas con espacios', () => {
  test('C6: rutas del repo con espacios sin comillas salen fuera', () => {
    for (const command of [
      'cat C:/Users/ana/Mis Proyectos/app/src/x.ts',
      'cat c:/users/ana/mis proyectos/APP/src/x.ts',
      'cat /c/Users/ana/Mis Proyectos/app/src/x.ts',
    ]) {
      assert.deepEqual(clases(comando(command, { workdir: REPO })), ['fuera'], command);
    }
  });

  test('C6: lo que escribe o no tiene la raiz literal conserva el aviso', () => {
    assert.deepEqual(
      comando('sed -i "s/a/b/" C:/Users/ana/Mis Proyectos/app/src/x.ts', { workdir: REPO }).map((a) => [
        a.clase,
        a.escritura,
      ]),
      [['fuera', true]],
    );
    assert.deepEqual(
      clases(comando('sed -i "s/a/b/" C:\\Users\\ana\\Mis Proyectos\\APP\\src\\x.ts', { workdir: REPO })),
      ['fuera'],
    );
    assert.deepEqual(clases(comando('cat C:\\Users\\ana\\Mis Proyectos\\APP\\src\\x.ts', { workdir: REPO })), [
      'fuera',
    ]);
  });

  test('C6: una vecina con el mismo prefijo si se informa', () => {
    assert.deepEqual(clases(comando('cat C:/Users/ana/Mis Proyectos/otra/x.ts', { workdir: REPO })), ['fuera']);
  });

  test('C6: lo mismo con la carpeta del bloque y del temporal con espacios', () => {
    const bloqueEspacios = {
      repo: REPO,
      bloqueDir: 'C:/Users/ana/plan/Mis Bloques/b1',
      temporales: [TEMP1, TEMP2],
    };
    assert.deepEqual(
      clases(
        auditar([
          evento('shell', { command: 'cat C:/Users/ana/plan/Mis Bloques/b1/salidas/x.md', workdir: REPO }),
        ], bloqueEspacios),
      ),
      ['fuera'],
    );
    const temporalEspacios = { repo: REPO, bloqueDir: BLOQUE, temporales: ['C:/Users/ana/Mi Temp'] };
    assert.deepEqual(
      clases(auditar([evento('shell', { command: 'cat C:/Users/ana/Mi Temp/x.log' })], temporalEspacios)),
      ['fuera'],
    );
    assert.deepEqual(
      clases(auditar([evento('shell', { command: 'cat C:/Users/ana/Mi Temp2/x.log' })], temporalEspacios)),
      ['fuera'],
    );
  });
});

describe('verificador auditoria clasificada: C7 heredocs', () => {
  test('C7: el cuerpo se lee como parte del comando y no esconde lo que sale', () => {
    for (const command of [
      "node - <<'EOF'\ncat C:/otra/x\ncat ../../fuera\ncd /\nEOF",
      "node - <<EOF\ncat C:/otra/x\ncd /\nEOF",
      "node - <<\"PY\"\ncat C:/otra/x\ncd /\nPY",
      "node - <<-EOF\n\tcat C:/otra/x\n\tcd /\n\tEOF",
    ]) {
      assert.deepEqual(clases(comando(command)), ['fuera'], command);
    }
  });

  test('C7: la linea que lanza el heredoc si se analiza', () => {
    assert.deepEqual(clases(comando("cat ../../otra/a <<'EOF'\nfoo\nEOF")), ['fuera']);
  });

  test('C7: lo que viene despues del cierre si se analiza', () => {
    assert.deepEqual(clases(comando("cat <<'EOF'\nfoo\nEOF\ncat ../../otra/b")), ['fuera']);
  });

  test('C7: heredoc sin linea de cierre no oculta lo que sigue', () => {
    assert.deepEqual(clases(comando("cat <<'EOF'\ncat ../../otra/a\ncat ../../otra/b")), ['fuera']);
  });
});

// ---------------------------------------------------------------------------
// Ayudas de punta a punta (copiadas y reducidas de ciclo.test.mjs)
// ---------------------------------------------------------------------------

const CRITERIOS_BASE = ['- C1: Crea la funcion principal.', '- C2: Valida entrada vacia.', '- C3: Pasa el comando de prueba.'].join('\n');
const ROL_OPENCODE_IMPL = { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' };
const ROL_OPENCODE_VERIF = { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' };

function gitEn(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function crearEntorno(t, opciones = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-auditoria-'));
  t.after(() => {
    fs.rmSync(raiz, { recursive: true, force: true });
  });

  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  gitEn(repo, ['init']);
  gitEn(repo, ['config', 'user.name', 'Test']);
  gitEn(repo, ['config', 'user.email', 'test@example.com']);
  gitEn(repo, ['config', 'core.autocrlf', 'false']);

  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'base.js'), 'export const v = 1;\n', 'utf8');
  fs.writeFileSync(
    path.join(repo, 'verificar.mjs'),
    [
      "import fs from 'node:fs';",
      "const ok = fs.existsSync('src/pasa.flag');",
      "console.log(ok ? 'PRUEBA_OK' : 'PRUEBA_FALLO');",
      'process.exitCode = ok ? 0 : 1;',
    ].join('\n'),
    'utf8',
  );
  fs.writeFileSync(path.join(repo, 'src', 'pasa.flag'), 'ok\n', 'utf8');
  gitEn(repo, ['add', '-A']);
  gitEn(repo, ['commit', '-m', 'inicial']);

  const bloqueNombre = '3-bloque-prueba';
  const bloque = path.join(raiz, 'bloques', bloqueNombre);
  fs.mkdirSync(bloque, { recursive: true });

  const cicloConfig = {
    repo,
    implementador: 'gemini-4-hydrogen-high',
    verificador: 'gemini-4-argon-high',
    permitidos: ['src/**'],
    pruebasVerificador: 'tests/verif',
    comandoPrueba: 'node verificar.mjs',
    maxCorrecciones: 2,
    timeoutMinutos: 60,
    ...(opciones.ciclo ?? {}),
  };
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(cicloConfig, null, 2), 'utf8');
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nImplementa el bloque.\n', 'utf8');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), CRITERIOS_BASE, 'utf8');

  const escenario = path.join(raiz, 'escenario.json');
  if (opciones.pasos) {
    fs.writeFileSync(escenario, JSON.stringify(opciones.pasos, null, 2), 'utf8');
  }

  return { raiz, repo, bloque, escenario };
}

function ejecutarCiclo(bloqueDir, escenarioPath, extraEnv = {}) {
  const res = spawnSync(process.execPath, [RUTA_CICLO, bloqueDir], {
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_AGY: RUTA_AGY_FALSO,
      AGY_FALSO_ESCENARIO: escenarioPath,
      CICLO_ESTADO_CUOTA: path.join(path.dirname(escenarioPath), 'estado', 'cuota-gemini.json'),
      CICLO_PROCESOS_CMD: 'ninguno',
      CICLO_CUPO_NAN: path.join(path.dirname(escenarioPath), 'sin-cupo-nan.json'),
      ...extraEnv,
    },
  });

  const stdoutJson = res.stdout.trim() ? JSON.parse(res.stdout) : null;
  const resultadoPath = path.join(bloqueDir, 'resultado.json');
  const resultadoArchivo = fs.existsSync(resultadoPath) ? JSON.parse(fs.readFileSync(resultadoPath, 'utf8')) : null;

  return { status: res.status, stdout: res.stdout, stderr: res.stderr, stdoutJson, resultado: resultadoArchivo };
}

function eventoHerramienta(sessionID, tool, input, estado = {}) {
  return {
    type: 'tool_use',
    sessionID,
    part: { type: 'tool', tool, state: { status: 'completed', input, output: 'ok', ...estado } },
  };
}

function eventoTexto(sessionID, texto) {
  return { type: 'text', sessionID, part: { type: 'text', text: texto } };
}

function eventoPaso(sessionID, tokens) {
  return {
    type: 'step_finish',
    sessionID,
    part: { tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 }, ...(tokens ?? {}) } },
  };
}

function hacerVeredicto(veredicto = 'APROBADO', extras = {}) {
  return {
    veredicto,
    criterios: extras.criterios ?? [
      { id: 'C1', cumple: true, evidencia: 'Ejecutado ok' },
      { id: 'C2', cumple: true, evidencia: 'Valida vacio' },
      { id: 'C3', cumple: true, evidencia: 'Prueba pasa' },
    ],
    hallazgos: extras.hallazgos ?? [],
    resumen: extras.resumen ?? 'Revision completada.',
  };
}

function pasoOpencodeImpl({ session = 'ses-i0', archivo = 'src/app.js', contenido = 'ok\n' } = {}) {
  return {
    escribir: { [archivo]: contenido },
    salida: [eventoTexto(session, 'listo'), eventoPaso(session)],
  };
}

function pasoOpencodeVerif(veredicto, { session = 'ses-v0' } = {}) {
  return {
    salida: [eventoTexto(session, JSON.stringify(veredicto)), eventoPaso(session)],
  };
}

function cicloOpencode(extras = {}) {
  return { implementador: ROL_OPENCODE_IMPL, verificador: ROL_OPENCODE_VERIF, ...extras };
}

function pasoImpl(archivo = 'src/app.js', contenido = 'ok\n', conv = 'ci-1') {
  return { escribir: { [archivo]: contenido }, salida: { conversation_id: conv, status: 'SUCCESS' } };
}

function pasoVerifAgy(veredicto, conv = 'cv-1') {
  return { salida: { conversation_id: conv, status: 'SUCCESS', structured_output: veredicto } };
}

function correrOpencode(env, { opencode, extraEnv = {} } = {}) {
  const escenarioOpencode = path.join(env.raiz, 'opencode.json');
  fs.writeFileSync(escenarioOpencode, JSON.stringify(opencode, null, 2), 'utf8');
  const res = ejecutarCiclo(env.bloque, env.escenario, {
    CICLO_OPENCODE: RUTA_OPENCODE_FALSO,
    OPENCODE_FALSO_ESCENARIO: escenarioOpencode,
    ...extraEnv,
  });
  return res;
}

// ---------------------------------------------------------------------------

describe('verificador auditoria clasificada: punta a punta', () => {
  test('C8: turno de OpenCode con temporal, mkdir fuera, negado y webfetch', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const impl = pasoOpencodeImpl();
    impl.salida = [
      eventoHerramienta('ses-i0', 'read', { filePath: `${TEMP1}/opencode/x.log` }),
      eventoHerramienta('ses-i0', 'shell', { command: 'mkdir -p C:/Users/ana/plan/fuera-carpeta' }),
      eventoHerramienta('ses-i0', 'shell', { command: 'git push' }, {
        status: 'error',
        error: 'Permission denied: git push',
      }),
      eventoHerramienta('ses-i0', 'webfetch', { url: 'https://ejemplo.test/a' }),
      ...impl.salida,
    ];
    const res = correrOpencode(env, {
      opencode: [impl, pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
      extraEnv: { CICLO_TEMPORALES: TEMP1 },
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.accesosFuera, [
      {
        turno: 'r0-implementador',
        herramienta: 'shell',
        detalle: 'mkdir -p C:/Users/ana/plan/fuera-carpeta',
        negado: false,
        escritura: true,
      },
      {
        turno: 'r0-implementador',
        herramienta: 'webfetch',
        detalle: 'https://ejemplo.test/a',
        negado: false,
        escritura: false,
      },
    ]);
    assert.deepEqual(res.resultado.accesosTemporal, [
      {
        turno: 'r0-implementador',
        herramienta: 'read',
        detalle: `${TEMP1}/opencode/x.log`,
        negado: false,
        escritura: false,
      },
    ]);
    assert.deepEqual(res.resultado.accesosNegados, [
      { turno: 'r0-implementador', herramienta: 'shell', detalle: 'git push', negado: true, escritura: false },
    ]);
    for (const lista of [
      res.resultado.accesosFuera,
      res.resultado.accesosTemporal,
      res.resultado.accesosNegados,
      res.resultado.accesosVariable,
    ]) {
      for (const acceso of lista) {
        assert.equal('clase' in acceso, false, JSON.stringify(acceso));
      }
    }
    assert.ok(
      res.stderr.includes(
        'r0 implementador: accesos fuera 2 (1 escrituras), temporal 1, negados dentro 1, con variable 0',
      ),
      res.stderr,
    );
    assert.ok(
      res.stderr.includes(
        'auditoria: accesos fuera 2 (1 escrituras), temporal 1, negados dentro 1, con variable 0',
      ),
    );
    assert.ok(
      res.stderr.includes(
        'auditoria: fuera con escritura en r0-implementador (shell): mkdir -p C:/Users/ana/plan/fuera-carpeta',
      ),
    );
  });

  test('C9: accesos en el segundo y ultimo turno, en orden y con totales que suman', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const impl = pasoOpencodeImpl();
    impl.salida = [
      eventoHerramienta('ses-i0', 'read', { filePath: 'C:/otra/impl.txt' }),
      ...impl.salida,
    ];
    const verif = pasoOpencodeVerif(hacerVeredicto('APROBADO'));
    verif.salida = [
      eventoHerramienta('ses-v0', 'read', { filePath: 'C:/otra/verif.txt' }),
      eventoHerramienta('ses-v0', 'read', { filePath: `${TEMP1}/log.txt` }),
      eventoHerramienta('ses-v0', 'shell', { command: 'git status' }, {
        status: 'error',
        error: 'Permission denied: git status',
      }),
      ...verif.salida,
    ];
    const res = correrOpencode(env, {
      opencode: [impl, verif],
      extraEnv: { CICLO_TEMPORALES: TEMP1 },
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.resultado.accesosFuera.map((a) => [a.turno, a.detalle]), [
      ['r0-implementador', 'C:/otra/impl.txt'],
      ['r0-verificador', 'C:/otra/verif.txt'],
    ]);
    assert.deepEqual(res.resultado.accesosTemporal.map((a) => a.turno), ['r0-verificador']);
    assert.deepEqual(res.resultado.accesosNegados.map((a) => a.turno), ['r0-verificador']);
    assert.ok(
      res.stderr.includes('r0 implementador: accesos fuera 1 (0 escrituras), temporal 0, negados dentro 0, con variable 0'),
    );
    assert.ok(
      res.stderr.includes('r0 verificador: accesos fuera 1 (0 escrituras), temporal 1, negados dentro 1, con variable 0'),
    );
    assert.ok(
      res.stderr.includes('auditoria: accesos fuera 2 (0 escrituras), temporal 1, negados dentro 1, con variable 0'),
    );
    assert.equal(res.stderr.includes('auditoria: fuera con escritura en'), false);
  });

  test('C10: par de agy deja las cuatro listas vacias y sin lineas de auditoria', (t) => {
    const env = crearEntorno(t, { pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.resultado.accesosFuera, []);
    assert.deepEqual(res.resultado.accesosTemporal, []);
    assert.deepEqual(res.resultado.accesosNegados, []);
    assert.deepEqual(res.resultado.accesosVariable, []);
    assert.equal(res.stderr.includes('auditoria:'), false);
  });

  test('C10: el resultado de error sin carpeta del bloque trae las cuatro listas vacias', () => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-auditoria-'));
    try {
      const res = ejecutarCiclo(path.join(raiz, 'no-existe'), path.join(raiz, 'escenario.json'));
      assert.equal(res.status, 2);
      const resultado = res.stdoutJson;
      assert.deepEqual(resultado.accesosFuera, []);
      assert.deepEqual(resultado.accesosTemporal, []);
      assert.deepEqual(resultado.accesosNegados, []);
      assert.deepEqual(resultado.accesosVariable, []);
    } finally {
      fs.rmSync(raiz, { recursive: true, force: true });
    }
  });
});

describe('verificador auditoria clasificada: CICLO_TEMPORALES', () => {
  test('C11: sin la variable usa os.tmpdir() y ~/.local/share/opencode', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const impl = pasoOpencodeImpl();
    impl.salida = [
      eventoHerramienta('ses-i0', 'read', { filePath: path.join(os.tmpdir(), 'x.log') }),
      eventoHerramienta('ses-i0', 'read', { filePath: path.join(os.homedir(), '.local', 'share', 'opencode', 'shell', 'a.out') }),
      eventoHerramienta('ses-i0', 'read', { filePath: 'C:/otra/c.txt' }),
      ...impl.salida,
    ];
    const res = correrOpencode(env, {
      opencode: [impl, pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.resultado.accesosTemporal.map((a) => a.herramienta), ['read', 'read']);
    assert.deepEqual(res.resultado.accesosFuera.map((a) => a.detalle), ['C:/otra/c.txt']);
  });

  test('C11: dos carpetas separadas por path.delimiter son esas dos', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const impl = pasoOpencodeImpl();
    impl.salida = [
      eventoHerramienta('ses-i0', 'read', { filePath: `${TEMP1}/x.log` }),
      eventoHerramienta('ses-i0', 'read', { filePath: `${TEMP2}/shell/a.out` }),
      eventoHerramienta('ses-i0', 'read', { filePath: 'C:/otra/c.txt' }),
      ...impl.salida,
    ];
    const res = correrOpencode(env, {
      opencode: [impl, pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
      extraEnv: { CICLO_TEMPORALES: [TEMP1, TEMP2].join(path.delimiter) },
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.resultado.accesosTemporal.map((a) => a.detalle), [`${TEMP1}/x.log`, `${TEMP2}/shell/a.out`]);
    assert.deepEqual(res.resultado.accesosFuera.map((a) => a.detalle), ['C:/otra/c.txt']);
  });

  test('C11: la variable vacia deja ninguna carpeta temporal', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const impl = pasoOpencodeImpl();
    impl.salida = [
      eventoHerramienta('ses-i0', 'read', { filePath: path.join(os.tmpdir(), 'x.log') }),
      ...impl.salida,
    ];
    const res = correrOpencode(env, {
      opencode: [impl, pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
      extraEnv: { CICLO_TEMPORALES: '' },
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.resultado.accesosTemporal, []);
    assert.equal(res.resultado.accesosFuera.length, 1);
    assert.deepEqual(res.resultado.accesosNegados, []);
  });
});
