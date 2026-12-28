import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  coincideAlgunGlob,
  coincideGlob,
  conCandadoEstado,
  contarLineasSesion,
  contarPasosAgy,
  decidirVeredicto,
  eventosDesdeConversacionAgy,
  eventosDesdeSesionClaude,
  leerLineasSesion,
  leerSegmentos,
  rutaConversacionAgy,
  rutaSesionClaude,
  detectarSenales,
  diferenciaInstantaneas,
  elegirProcesosACerrar,
  estaEnCarpeta,
  evaluarCupoNan,
  evaluarPresupuestoGemini,
  extraerIdsCriterios,
  formatearSenalesMd,
  generarHallazgosMd,
  generarVerificacionMd,
  inicioPeriodoNan,
  iniciarObservadorProcesos,
  leerConfiguracionCupoNan,
  limpiarReservas,
  normalizarSalidaClaude,
  parsearListaProcesos,
  parsearPorcelain,
  parsearSalidaAgy,
  parsearSalidaOpencode,
  proximaRenovacionNan,
  resolverComando,
  resolverPollProcesosMs,
  starttimeDeStat,
  tickMsDeClkTck,
  bootMsDesdeUptime,
  inicioMsDesdeTicks,
  scriptObservadorUnix,
  auditarAccesosOpencode,
  sinCuotaOpencode,
  textoParaCuotaAgy,
  TEXTO_TERMINAL_OPENCODE,
  validarVeredicto,
  validarVeredictoParcial,
} from './ciclo.mjs';
import { auditarAccesosOpencode as auditarConMain } from './pruebas/auditoria-main.mjs';
import { fijarPidPropio } from './pruebas/pid-fijo.mjs';
import { analizarTerminalesAnidadas } from './lib/auditoria.mjs';
import { ejecutarProcesoConLimite, matarArbolProceso } from './lib/procesos.mjs';

// El ayudante de las bases de agy se carga al usarlo, no al importar este archivo: las
// pruebas de verificadores que copian ciclo.test.mjs a una caja de arena no lo llevan.
const requerirAyudante = createRequire(import.meta.url);
const agregarPasosAgy = (...args) => requerirAyudante('./pruebas/agy-sqlite.mjs').agregarPasosAgy(...args);
const crearBaseSinTablaSteps = (...args) => requerirAyudante('./pruebas/agy-sqlite.mjs').crearBaseSinTablaSteps(...args);
const ayudanteAgy = () => requerirAyudante('./pruebas/agy-sqlite.mjs');

const DIR_SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const RAIZ_SKILL = path.resolve(DIR_SCRIPTS, '..');
const RUTA_CICLO = path.join(DIR_SCRIPTS, 'ciclo.mjs');
const RUTA_AGY_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'agy-falso.mjs');
const RUTA_LIB_PROCESOS = new URL('./lib/procesos.mjs', import.meta.url).href;
const RUTA_ESQUEMA = path.join(RAIZ_SKILL, 'esquemas', 'veredicto.json');
const PLANTILLA_VERIF = fs.readFileSync(path.join(RAIZ_SKILL, 'plantillas', 'verificador.md'), 'utf8');

const CRITERIOS_BASE = [
  '- C1: Crea la funcion principal.',
  '- C2: Valida entrada vacia.',
  '- C3: Pasa el comando de prueba.',
].join('\n');

function gitEn(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function crearEntorno(t, opciones = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-test-'));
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
  if (opciones.banderaInicial !== false) {
    fs.writeFileSync(path.join(repo, 'src', 'pasa.flag'), 'ok\n', 'utf8');
  }
  if (!opciones.sinCommits) {
    gitEn(repo, ['add', '-A']);
    gitEn(repo, ['commit', '-m', 'inicial']);
  }

  const bloqueNombre = opciones.bloqueNombre ?? '3-bloque-prueba';
  const bloque = opciones.bloqueEnRepo
    ? path.join(repo, 'bloques', bloqueNombre)
    : path.join(raiz, 'bloques', bloqueNombre);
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

  if (opciones.escribirCiclo !== false) {
    fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(cicloConfig, null, 2), 'utf8');
  }
  if (opciones.escribirInstruccion !== false) {
    fs.writeFileSync(
      path.join(bloque, 'instruccion.md'),
      opciones.instruccion ?? '[MODO EJECUTOR]\n\nImplementa el bloque.\n',
      'utf8',
    );
  }
  if (opciones.escribirCriterios !== false) {
    fs.writeFileSync(path.join(bloque, 'criterios.md'), opciones.criterios ?? CRITERIOS_BASE, 'utf8');
  }

  const escenario = path.join(raiz, 'escenario.json');
  if (opciones.pasos) {
    fs.writeFileSync(escenario, JSON.stringify(opciones.pasos, null, 2), 'utf8');
  }

  return { raiz, repo, bloque, bloqueNombre, escenario, cicloConfig };
}

function rutaEstadoPrueba(raiz) {
  return path.join(raiz, 'estado', 'cuota-gemini.json');
}

// Nunca el ~/.gemini real: las conversaciones de agy se buscan en la carpeta de la prueba.
function raizAgyDePrueba(escenarioPath) {
  return path.join(path.dirname(escenarioPath), 'agy-conversaciones');
}

function ejecutarCiclo(bloqueDir, escenarioPath, extraEnv = {}, { cwd } = {}) {
  const res = spawnSync(process.execPath, [RUTA_CICLO, bloqueDir], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_AGY: RUTA_AGY_FALSO,
      AGY_FALSO_ESCENARIO: escenarioPath,
      // Nunca la carpeta estado/ real de la skill.
      CICLO_ESTADO_CUOTA: rutaEstadoPrueba(path.dirname(escenarioPath)),
      // Sin observador por defecto: las pruebas del cierre de procesos lo piden
      // explicitamente con CICLO_PROCESOS_CMD: ''.
      CICLO_PROCESOS_CMD: 'ninguno',
      CICLO_CUPO_NAN: path.join(path.dirname(escenarioPath), 'sin-cupo-nan.json'),
      // Nunca el ~/.claude real: el historial de sesion de Claude se busca aqui.
      CLAUDE_CONFIG_DIR: path.join(path.dirname(escenarioPath), 'claude-config'),
      CICLO_AGY_CONVERSACIONES: raizAgyDePrueba(escenarioPath),
      ...extraEnv,
    },
  });

  const stdoutJson = res.stdout.trim() ? JSON.parse(res.stdout) : null;
  const resultadoPath = path.join(bloqueDir, 'resultado.json');
  const resultadoArchivo = fs.existsSync(resultadoPath)
    ? JSON.parse(fs.readFileSync(resultadoPath, 'utf8'))
    : null;
  const llamadasPath = `${escenarioPath}.llamadas.jsonl`;
  const llamadas = fs.existsSync(llamadasPath)
    ? fs
        .readFileSync(llamadasPath, 'utf8')
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

  return {
    status: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
    stdoutJson,
    resultado: resultadoArchivo,
    llamadas,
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

function valorFlag(argv, flag) {
  const idx = argv.indexOf(flag);
  return idx !== -1 && idx + 1 < argv.length ? argv[idx + 1] : null;
}

describe('Funciones puras de ciclo.mjs', () => {
  test('20a. coincideGlob y coincideAlgunGlob manejan **, *, ? y sensibilidad a mayusculas', () => {
    assert.equal(coincideGlob('src/**', 'src/a.js'), true);
    assert.equal(coincideGlob('src/**', 'src/a/b/c.js'), true);
    assert.equal(coincideGlob('src/**', 'srcx/a.js'), false);
    assert.equal(coincideGlob('src/**', 'src'), false);
    assert.equal(coincideGlob('src/**', 'Src/a.js'), false);

    assert.equal(coincideGlob('src/*.js', 'src/a.js'), true);
    assert.equal(coincideGlob('src/*.js', 'src/a/b.js'), false);

    assert.equal(coincideGlob('**/x.js', 'x.js'), true);
    assert.equal(coincideGlob('**/x.js', 'a/x.js'), true);
    assert.equal(coincideGlob('**/x.js', 'a/b/x.js'), true);
    assert.equal(coincideGlob('**/x.js', 'ax.js'), false);

    assert.equal(coincideGlob('src/**/x.js', 'src/x.js'), true);
    assert.equal(coincideGlob('src/**/x.js', 'src/a/b/x.js'), true);
    assert.equal(coincideGlob('src/a?.js', 'src/ab.js'), true);
    assert.equal(coincideGlob('src/a?.js', 'src/a.js'), false);
    assert.equal(coincideGlob('src/a?.js', 'src/abc.js'), false);

    assert.equal(coincideAlgunGlob('tests/a.js', ['src/**', 'tests/*.js']), true);
    assert.equal(coincideAlgunGlob('docs/a.md', ['src/**', 'tests/*.js']), false);
    assert.equal(estaEnCarpeta('tests/verif/a.js', 'tests/verif'), true);
    assert.equal(estaEnCarpeta('tests/verif2/a.js', 'tests/verif'), false);
  });

  test('20b. parsearPorcelain parsea renombres R, copias C, espacios y tildes', () => {
    const salida = [
      'R  src/carpeta con espacio/nuevo nombre.js',
      'src/carpeta con espacio/señal.js',
      'C  copia.js',
      'original.js',
      ' M src/modificado.js',
      '?? extra/año 2026.txt',
      '',
    ].join('\0');

    assert.deepEqual(parsearPorcelain(salida), [
      'src/carpeta con espacio/nuevo nombre.js',
      'src/carpeta con espacio/señal.js',
      'copia.js',
      'original.js',
      'src/modificado.js',
      'extra/año 2026.txt',
    ]);
  });

  test('20c. diferenciaInstantaneas detecta modificaciones, creaciones, borrados y reversiones', () => {
    const antes = new Map([
      ['sin-cambio.js', 'sha1'],
      ['modificado.js', 'sha1'],
      ['revertido.js', 'sha1'],
      ['borrado.js', '<borrado>'],
    ]);
    const despues = new Map([
      ['sin-cambio.js', 'sha1'],
      ['modificado.js', 'sha2'],
      ['nuevo.js', 'sha3'],
      ['borrado.js', '<borrado>'],
    ]);
    assert.deepEqual(diferenciaInstantaneas(antes, despues), ['modificado.js', 'nuevo.js', 'revertido.js']);
  });

  test('20d. validarVeredicto y decidirVeredicto cubren structured_output, response, ids extra y fallos', () => {
    const conExtra = {
      structured_output: {
        veredicto: 'APROBADO',
        criterios: [
          { id: 'C1', cumple: true, evidencia: 'ok1' },
          { id: 'C2', cumple: true, evidencia: 'ok2' },
          { id: 'C99', cumple: false, evidencia: 'extra ignorado' },
        ],
        hallazgos: [],
        resumen: 'ok',
      },
    };
    const v1 = validarVeredicto(conExtra, ['C1', 'C2']);
    assert.equal(v1.valido, true);
    assert.equal(v1.veredicto.criterios.length, 2);
    assert.equal(decidirVeredicto(v1.veredicto), 'APROBADO');

    const desdeResponse = {
      response: `Texto previo\n${JSON.stringify(hacerVeredicto('APROBADO'))}`,
    };
    const v2 = validarVeredicto(desdeResponse, ['C1', 'C2', 'C3']);
    assert.equal(v2.valido, true);
    assert.equal(decidirVeredicto(v2.veredicto), 'APROBADO');

    const faltan = validarVeredicto({ structured_output: hacerVeredicto('APROBADO') }, ['C1', 'C2', 'C3', 'C4']);
    assert.deepEqual(faltan, { valido: false, motivo: 'faltan criterios: C4' });

    const invalido = validarVeredicto({ structured_output: { veredicto: 'QUIZAS', criterios: [], hallazgos: [] } }, ['C1']);
    assert.deepEqual(invalido, { valido: false, motivo: 'veredicto ausente o invalido' });

    const sinJson = validarVeredicto({ response: 'solo texto plano' }, ['C1']);
    assert.deepEqual(sinJson, { valido: false, motivo: 'sin JSON' });
  });

  test('20e. parsearSalidaAgy extrae ultimo objeto JSON valido tras logs', () => {
    const crudo = 'WARN {no valido\n{"viejo":1}\nINFO {"a":2}\n{"conversation_id":"c-final","status":"SUCCESS","structured_output":{"x":1}}\ntrailing';
    const parsed = parsearSalidaAgy(crudo);
    assert.equal(parsed.conversation_id, 'c-final');
    assert.deepEqual(parsed.structured_output, { x: 1 });
    assert.equal(parsearSalidaAgy('hola'), null);
  });

  test('20e2. textoParaCuotaAgy excluye solo el contenido de denied_actions', () => {
    const negadas = [{ display_name: 'check-quota', action: 'quota exceeded' }];
    const objeto = (d) => `{"status":"ERROR","denied_actions":${JSON.stringify(d)}}`;

    const antes = `ERROR: RESOURCE_EXHAUSTED\n${objeto(negadas)}\n`;
    const conAntes = textoParaCuotaAgy(antes, '', parsearSalidaAgy(antes));
    assert.ok(conAntes.includes('RESOURCE_EXHAUSTED'), conAntes);
    assert.equal(conAntes.includes('quota exceeded'), false, conAntes);

    const despues = `${objeto(negadas)}\nERROR: RESOURCE_EXHAUSTED\n`;
    const conDespues = textoParaCuotaAgy(despues, '', parsearSalidaAgy(despues));
    assert.ok(conDespues.includes('RESOURCE_EXHAUSTED'), conDespues);
    assert.equal(conDespues.includes('quota exceeded'), false, conDespues);

    const soloDentro = `${objeto(negadas)}\n`;
    const sinFuera = textoParaCuotaAgy(soloDentro, '', parsearSalidaAgy(soloDentro));
    assert.equal(/quota|cuota|RESOURCE_EXHAUSTED/i.test(sinFuera), false, sinFuera);
  });

  test('20f. generarVerificacionMd y generarHallazgosMd formatean y validan marcadores', () => {
    const md = generarVerificacionMd({
      plantilla: PLANTILLA_VERIF,
      bloque: '3-login',
      rutaInstruccion: 'C:\\tmp\\instruccion.md',
      pruebasVerificador: null,
      permitidos: ['src/**', 'tests/*.js'],
      comandoPrueba: 'npm test',
      criteriosContenido: CRITERIOS_BASE,
    });
    assert.equal(md.includes('{{'), false);
    assert.ok(md.includes('No modificas ningún archivo del repositorio: solo lees y ejecutas.'));
    assert.ok(md.includes('`src/**`, `tests/*.js`'));

    assert.throws(
      () =>
        generarVerificacionMd({
          plantilla: 'hola {{NO_EXISTE}}',
          bloque: 'b',
          rutaInstruccion: 'i',
          pruebasVerificador: null,
          permitidos: ['src/**'],
          comandoPrueba: 'npm test',
          criteriosContenido: '- C1: a',
        }),
      { message: 'configuracion: la plantilla del verificador tiene marcadores sin reemplazar' },
    );

    const hallazgosMd = generarHallazgosMd({
      ronda: 1,
      permitidos: ['src/**'],
      pruebasVerificador: null,
      criterios: [{ id: 'C1', cumple: true, evidencia: 'ok' }],
      hallazgos: [
        { archivo: '', criterio: '', bloqueante: true, descripcion: 'Fallo comando' },
        { archivo: 'src/a.js', linea: 12, criterio: 'C2', bloqueante: false, descripcion: 'Detalle menor' },
      ],
    });
    assert.equal(hallazgosMd.includes('## Criterios que no se cumplen'), false);
    assert.equal(hallazgosMd.includes('No modifiques'), false);
    assert.ok(hallazgosMd.includes('## Hallazgos bloqueantes\n- Fallo comando'));
    assert.ok(hallazgosMd.includes('## Detalles (corrige solo si es barato)\n- `src/a.js:12` (C2): Detalle menor'));

    assert.deepEqual(extraerIdsCriterios('- C1: a\n- C2: b\n- C2: c'), { ids: ['C1', 'C2'], repetidos: ['C2'] });
  });
});

describe('Procesos: elegirProcesosACerrar y resolverPollProcesosMs', () => {
  fijarPidPropio();
  const P = (pid, ppid, nombre, comando, inicioMs, vistoMs = null) => ({
    pid,
    ppid,
    nombre,
    comando,
    inicioMs,
    vistoMs,
  });

  test('C1. solo devuelve finales nacidos desde desdeMs y nunca el script ni sus ancestros', () => {
    const raizPid = 100;
    const desdeMs = 1000;
    const repo = 'C:/repo';
    const finales = [
      P(process.pid, process.ppid, 'node', 'node ciclo.test.mjs', 1200),
      P(process.ppid, 1, 'shell', 'shell', 400),
      P(101, raizPid, 'node', `node ${repo}/directo.mjs`, 1000),
      P(102, raizPid, 'node', `node ${repo}/viejo.mjs`, 999),
    ];
    assert.deepEqual(elegirProcesosACerrar({ vistos: [], finales, raizPid, desdeMs, hastaMs: 2000, repo }), [
      { ...P(101, raizPid, 'node', `node ${repo}/directo.mjs`, 1000), regla: 'descendiente' },
    ]);
  });

  test('C2. descendiente cubre hijo, nieto con padre muerto visto, bisnieto y corta el PID reutilizado', () => {
    const raizPid = 10;
    const desdeMs = 1000;
    const repo = 'C:/repo';
    const vistos = [
      P(30, raizPid, 'node', 'padre', 1500, 2100),
      P(40, 30, 'node', 'hijo', 2000, 2600),
    ];
    const finales = [
      P(20, raizPid, 'node', 'hijo directo', 1200),
      P(50, 40, 'node', 'bisnieto', 2500),
    ];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos, finales, raizPid, desdeMs, hastaMs: 3000, repo }).map((p) => [p.pid, p.regla]),
      [
        [20, 'descendiente'],
        [50, 'descendiente'],
      ],
    );

    // El unico 30 nacio despues del hijo: el PID reutilizado corta la cadena.
    assert.deepEqual(
      elegirProcesosACerrar({
        vistos: [P(30, raizPid, 'node', 'padre reutilizado', 4000)],
        finales: [P(40, 30, 'node', '', 2500)],
        raizPid,
        desdeMs,
        hastaMs: 3000,
        repo,
      }),
      [],
    );

    // Un eslabon nacido antes de desdeMs no cuenta.
    assert.deepEqual(
      elegirProcesosACerrar({
        vistos: [P(30, raizPid, 'node', '', 900)],
        finales: [P(40, 30, 'node', '', 1200)],
        raizPid,
        desdeMs,
        hastaMs: 2000,
        repo,
      }),
      [],
    );
  });

  test('C3. huerfano por repo o navegador headless, con limite exacto y padre vivo que no desciende', () => {
    const raizPid = 10;
    const desdeMs = 1000;
    const repo = 'C:/Proyectos/Repo';
    const huerfanoRepo = P(60, 999, 'node', 'node c:\\proyectos\\repo\\x.mjs', 2000);
    assert.deepEqual(elegirProcesosACerrar({ vistos: [], finales: [huerfanoRepo], raizPid, desdeMs, repo }), [
      { ...huerfanoRepo, regla: 'huerfano' },
    ]);

    for (const nombre of ['chrome.exe', 'msedge', 'chromium', 'headless_shell.exe']) {
      const navegador = P(61, 999, nombre, `${nombre} --headless=new`, 2000);
      assert.deepEqual(
        elegirProcesosACerrar({ vistos: [], finales: [navegador], raizPid, desdeMs, repo }).map((p) => p.regla),
        ['huerfano'],
        nombre,
      );
    }

    // No nombra el repo y no es un navegador headless: no se cierra.
    assert.deepEqual(
      elegirProcesosACerrar({
        vistos: [],
        finales: [P(62, 999, 'node', 'node C:/otro/x.mjs', 2000)],
        raizPid,
        desdeMs,
        repo,
      }),
      [],
    );

    // Padre vivo que no desciende de la raiz: no se cierra aunque nombre el repo.
    assert.deepEqual(
      elegirProcesosACerrar({
        vistos: [],
        finales: [
          P(70, 1, 'node', 'padre vivo', 500),
          P(80, 70, 'node', `node ${repo}/x.mjs`, 2000),
        ],
        raizPid,
        desdeMs,
        repo,
      }),
      [],
    );

    // Padre vivo pero nacido despues: la instancia anterior murio, es huerfano.
    assert.deepEqual(
      elegirProcesosACerrar({
        vistos: [],
        finales: [
          P(70, 1, 'node', 'padre reutilizado', 3000),
          P(80, 70, 'node', `node ${repo}/x.mjs`, 2000),
        ],
        raizPid,
        desdeMs,
        repo,
      }).map((p) => p.pid),
      [80],
    );

    // Limite exacto: inicioMs === desdeMs si se considera; uno menos no.
    assert.deepEqual(
      elegirProcesosACerrar({
        vistos: [],
        finales: [
          P(81, 999, 'node', `node ${repo}/exacto.mjs`, 1000),
          P(82, 999, 'node', `node ${repo}/viejo.mjs`, 999),
        ],
        raizPid,
        desdeMs,
        repo,
      }).map((p) => p.pid),
      [81],
    );

    // Si ademas desciende de la raiz, gana la regla descendiente.
    assert.deepEqual(
      elegirProcesosACerrar({
        vistos: [P(30, raizPid, 'node', '', 1500, 2000)],
        finales: [P(40, 30, 'node', `node ${repo}/x.mjs`, 2000)],
        raizPid,
        desdeMs,
        hastaMs: 3000,
        repo,
      }).map((p) => p.regla),
      ['descendiente'],
    );
  });

  test('C1 y C2. la ruta del repo solo cuenta con limite de ruta, comilla, espacio o final', () => {
    const raizPid = 10;
    const desdeMs = 1000;
    const repo = 'C:/trabajo/convite';
    const cerrar = (comando) =>
      elegirProcesosACerrar({
        vistos: [],
        finales: [P(60, 999, 'node', comando, 2000)],
        raizPid,
        desdeMs,
        repo,
      }).map((p) => p.regla);

    const nombranElRepo = [
      'node C:/trabajo/convite/x.js',
      'node C:\\trabajo\\convite\\x.js',
      'node "C:/trabajo/convite"',
      "node 'C:/Trabajo/Convite'",
      'cmd /c cd C:/trabajo/convite && npm test',
      'node C:/trabajo/convite',
    ];
    for (const comando of nombranElRepo) {
      assert.deepEqual(cerrar(comando), ['huerfano'], comando);
    }

    const noNombranElRepo = [
      'node C:/trabajo/convite-worktrees/x/a.js',
      'node C:/trabajo/convite2/a.js',
      'node C:\\trabajo\\convite.bak\\a.js',
    ];
    for (const comando of noNombranElRepo) {
      assert.deepEqual(cerrar(comando), [], comando);
    }

    // Una aparicion con limite basta aunque otra sea un worktree hermano.
    assert.deepEqual(
      cerrar('node C:/trabajo/convite-worktrees/x/a.js C:/trabajo/convite/a.js'),
      ['huerfano'],
    );

    // La ruta con barra final tambien cuenta, igual que sin ella.
    assert.deepEqual(
      elegirProcesosACerrar({
        vistos: [],
        finales: [P(61, 999, 'node', 'node C:/trabajo/convite/', 2000)],
        raizPid,
        desdeMs,
        repo: 'C:/trabajo/convite/',
      }).map((p) => p.regla),
      ['huerfano'],
    );
  });

  test('C10. resolverPollProcesosMs usa 3000 con valores ausentes o invalidos y respeta los validos', () => {
    for (const valor of [undefined, '', 'abc', '0', '-1', '0.5', 'NaN', 'Infinity', '  ']) {
      assert.equal(resolverPollProcesosMs(valor), 3000, String(valor));
    }
    assert.equal(resolverPollProcesosMs('3000'), 3000);
    assert.equal(resolverPollProcesosMs('250'), 250);
    assert.equal(resolverPollProcesosMs('1.9'), 1);
  });

  test('parsearListaProcesos acepta un objeto o un arreglo, conserva vistoMs valido y rechaza lo que no se entiende', () => {
    const proceso = { pid: 1, ppid: 0, nombre: 'node', comando: 'node x', inicioMs: 10, vistoMs: 12 };
    assert.deepEqual(parsearListaProcesos(JSON.stringify(proceso)), [proceso]);
    assert.deepEqual(parsearListaProcesos(JSON.stringify([proceso])), [proceso]);

    // C9: sin vistoMs, o con un valor que no es un numero finito >= 0, la
    // lista sigue siendo valida y la instancia queda con vistoMs null.
    const sinVisto = { pid: 1, ppid: 0, nombre: 'node', comando: 'node x', inicioMs: 10 };
    for (const visto of [undefined, null, -1, 'x', Number.NaN, Number.POSITIVE_INFINITY]) {
      const entrada = visto === undefined ? sinVisto : { ...sinVisto, vistoMs: visto };
      assert.deepEqual(
        parsearListaProcesos(JSON.stringify(entrada)),
        [{ ...sinVisto, vistoMs: null }],
        String(visto),
      );
    }

    assert.equal(parsearListaProcesos('{malformed'), null);
    assert.equal(parsearListaProcesos('{"pid":1}'), null);
  });

  test('C1: un PID reutilizado por un padre ajeno nunca visto no enlaza al servidor de otra tarea (issue #11)', () => {
    const raizPid = 100;
    const desdeMs = 1000;
    const repo = 'C:/repo';
    const vistos = [P(500, raizPid, 'node', 'agente del turno', 1010, 1020)];
    const finales = [P(600, 500, 'node', 'node C:/otra/servidor.mjs 47873', 1100)];
    assert.deepEqual(elegirProcesosACerrar({ vistos, finales, raizPid, desdeMs, hastaMs: 2000, repo }), []);
  });

  test('C2: el padre enlaza si se vio vivo al nacer el hijo o despues, pero no si se vio antes', () => {
    const raizPid = 100;
    const desdeMs = 1000;
    const repo = 'C:/repo';
    const elegir = (vistoMsPadre) =>
      elegirProcesosACerrar({
        vistos: [P(500, raizPid, 'node', 'padre', 1010, vistoMsPadre)],
        finales: [P(600, 500, 'node', 'node trabajo.mjs', 1100)],
        raizPid,
        desdeMs,
        hastaMs: 2000,
        repo,
      }).map((p) => [p.pid, p.regla]);

    assert.deepEqual(elegir(1100), [[600, 'descendiente']]);
    assert.deepEqual(elegir(1150), [[600, 'descendiente']]);
    assert.deepEqual(elegir(1099), []);
    assert.deepEqual(elegir(null), []);
  });

  test('C3: un padre de la foto final cuenta como visto vivo aunque no traiga vistoMs', () => {
    const raizPid = 100;
    const desdeMs = 1000;
    const repo = 'C:/repo';
    const finales = [
      P(500, raizPid, 'node', 'padre al final', 1010),
      P(600, 500, 'node', 'node trabajo.mjs', 1100),
    ];
    const elegidos = (vistos) =>
      elegirProcesosACerrar({ vistos, finales, raizPid, desdeMs, hastaMs: 2000, repo })
        .map((p) => [p.pid, p.regla])
        .filter(([pid]) => pid === 600);

    assert.deepEqual(elegidos([]), [[600, 'descendiente']]);

    // Un vistoMs viejo en vistos no le quita la foto final: manda el mas alto.
    assert.deepEqual(elegidos([P(500, raizPid, 'node', 'padre al final', 1010, 1000)]), [
      [600, 'descendiente'],
    ]);
  });

  test('C4: un padre solo en vistos sin vistoMs valido no enlaza a su hijo', () => {
    const raizPid = 100;
    const desdeMs = 1000;
    const repo = 'C:/repo';
    const finales = [P(600, 500, 'node', 'node trabajo.mjs', 1100)];
    for (const vistoMs of [null, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const vistos = [P(500, raizPid, 'node', 'padre', 1010, vistoMs)];
      assert.deepEqual(
        elegirProcesosACerrar({ vistos, finales, raizPid, desdeMs, hastaMs: 2000, repo }),
        [],
        String(vistoMs),
      );
    }
  });

  test('C5: si un eslabon incumple la regla, ni el ni sus descendientes salen por descendiente', () => {
    const raizPid = 100;
    const desdeMs = 1000;
    const repo = 'C:/repo';
    const finales = [
      P(600, 500, 'node', 'B', 1100, 1210),
      P(700, 600, 'node', 'C', 1200),
    ];
    const elegir = (vistoMsA) =>
      elegirProcesosACerrar({
        vistos: [P(500, raizPid, 'node', 'A', 1010, vistoMsA)],
        finales,
        raizPid,
        desdeMs,
        hastaMs: 2000,
        repo,
      }).map((p) => [p.pid, p.regla]);

    // A se vio antes de nacer B (1100): se corta A -> B y tampoco sale C.
    assert.deepEqual(elegir(1090), []);
    // Con A visto despues del nacimiento de B, la cadena R -> A -> B -> C vale.
    assert.deepEqual(elegir(1110), [
      [600, 'descendiente'],
      [700, 'descendiente'],
    ]);
  });

  test('C6: el hijo directo de la raiz cuenta solo si nacio antes o a la misma hora que hastaMs', () => {
    const raizPid = 100;
    const desdeMs = 1000;
    const repo = 'C:/repo';
    const elegir = (hastaMs, inicioMs) =>
      elegirProcesosACerrar({
        vistos: [],
        finales: [P(600, raizPid, 'node', 'node trabajo.mjs', inicioMs)],
        raizPid,
        desdeMs,
        hastaMs,
        repo,
      }).map((p) => [p.pid, p.regla]);

    assert.deepEqual(elegir(1200, 1201), []);
    assert.deepEqual(elegir(1200, 1200), [[600, 'descendiente']]);
    assert.deepEqual(elegir(1200, 1199), [[600, 'descendiente']]);
    // Sin hastaMs valido no se enlaza: dejar el proceso vivo es el lado seguro.
    assert.deepEqual(elegir(undefined, 1201), []);
    assert.deepEqual(elegir(Number.NaN, 1201), []);
    assert.deepEqual(elegir('ayer', 1201), []);
  });

  test('C1: los ancestros del script quedan protegidos en toda la cadena, no solo el padre', () => {
    const raizPid = 100;
    const repo = 'C:/repo';
    const abueloPid = 777;
    const vistos = [P(process.ppid, abueloPid, 'shell', 'shell', 1100)];
    const finales = [
      P(abueloPid, raizPid, 'node', `node ${repo}/abuelo.mjs`, 1050),
      P(process.pid, process.ppid, 'node', 'node ciclo.test.mjs', 1200),
    ];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos, finales, raizPid, desdeMs: 1000, hastaMs: 2000, repo }),
      [],
    );

    // Cuatro niveles: bisabuelo -> abuelo -> padre -> script.
    const bisabueloPid = 555;
    const vistos4 = [
      P(process.ppid, abueloPid, 'shell', 'shell', 1100),
      P(abueloPid, bisabueloPid, 'node', 'node abuelo.mjs', 1050),
    ];
    const finales4 = [
      P(bisabueloPid, raizPid, 'node', `node ${repo}/bisabuelo.mjs`, 1020),
      P(process.pid, process.ppid, 'node', 'node ciclo.test.mjs', 1200),
    ];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos: vistos4, finales: finales4, raizPid, desdeMs: 1000, hastaMs: 2000, repo }),
      [],
    );
  });

  test('C2: la raiz cuyo PID se reutilizo no enlaza hijos ajenos', () => {
    const raizPid = 100;
    const repo = 'C:/repo';
    const vistos = [P(raizPid, process.pid, 'node', 'raiz del turno', 1000, 1100)];
    const finales = [
      P(raizPid, 999, 'node', 'padre ajeno', 1500),
      P(600, raizPid, 'node', 'node C:/otra/servidor.mjs', 1600),
    ];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos, finales, raizPid, desdeMs: 1000, hastaMs: 2000, repo }),
      [],
    );

    // La raiz verdadera (su ppid es el del script) si enlaza a su hijo.
    assert.deepEqual(
      elegirProcesosACerrar({
        vistos: [P(raizPid, process.pid, 'node', 'raiz del turno', 1000, 1100)],
        finales: [P(600, raizPid, 'node', 'node trabajo.mjs', 1600)],
        raizPid,
        desdeMs: 1000,
        hastaMs: 2000,
        repo,
      }).map((p) => [p.pid, p.regla]),
      [[600, 'descendiente']],
    );
  });

  test('C4: un hastaMs ausente, NaN, texto o null no elige hijos directos de la raiz', () => {
    const finales = [P(600, 100, 'node', 'node C:/otra/servidor.mjs', 999999)];
    for (const hastaMs of [undefined, Number.NaN, 'ayer', null]) {
      assert.deepEqual(
        elegirProcesosACerrar({ vistos: [], finales, raizPid: 100, desdeMs: 1000, hastaMs, repo: 'C:/repo' }),
        [],
        String(hastaMs),
      );
    }
  });

  test('C5: el padre con inicioMs igual al hijo enlaza; con uno mas, no', () => {
    const raizPid = 100;
    const finales = [P(600, 500, 'node', 'hijo', 1100)];
    const elegir = (inicioPadre, vistoPadre) =>
      elegirProcesosACerrar({
        vistos: [P(500, raizPid, 'node', 'padre', inicioPadre, vistoPadre)],
        finales,
        raizPid,
        desdeMs: 1000,
        hastaMs: 2000,
        repo: 'C:/repo',
      }).map((p) => [p.pid, p.regla]);
    assert.deepEqual(elegir(1100, 1100), [[600, 'descendiente']]);
    assert.deepEqual(elegir(1101, 1100), []);
  });

  test('C3: ejecutarProcesoConLimite devuelve finMs del exit aunque un hijo deje la salida abierta', async () => {
    const inicio = Date.now();
    const res = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: [
        '-e',
        [
          "const { spawn } = require('node:child_process');",
          "spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], {",
          '  detached: true,',
          "  stdio: ['ignore', 'inherit', 'inherit'],",
          '  windowsHide: true,',
          '}).unref();',
          "console.log('ok');",
        ].join('\n'),
      ],
      limiteMs: 30000,
    });
    const alResolver = Date.now();
    // El codigo de salida, el timeout y la salida no cambian.
    assert.equal(res.timedOut, false);
    assert.equal(res.exitCode, 0);
    assert.equal(res.stdout, 'ok\n');
    assert.equal(res.spawnError, null);
    // finMs es la hora del exit: bastante antes de que resuelva la promesa,
    // que espera a que el hijo cierre la salida heredada.
    assert.ok(Number.isFinite(res.finMs), 'la promesa no trajo finMs');
    assert.ok(res.finMs >= inicio && res.finMs <= alResolver, `${res.finMs} fuera de [${inicio}, ${alResolver}]`);
    assert.ok(alResolver - res.finMs >= 1200, `finMs=${res.finMs} al resolver=${alResolver}`);
  });

  test('C8: el script y toda su cadena de ancestros sin vistoMs nunca se eligen', () => {
    const repo = 'C:/repo';
    const abueloPid = 777;
    const raizPid = 100;
    // El padre del script (process.ppid) solo esta en `vistos`, sin vistoMs.
    const vistos = [P(process.ppid, abueloPid, 'shell', 'shell', 1100)];
    const finales = [
      P(process.pid, process.ppid, 'node', 'node ciclo.test.mjs', 1200),
      P(abueloPid, raizPid, 'node', `node ${repo}/abuelo.mjs`, 1050),
    ];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos, finales, raizPid, desdeMs: 1000, hastaMs: 2000, repo }),
      [],
    );
  });

  test('process.ppid sigue protegido aunque process.pid no aparezca en ninguna lista', () => {
    // Ni `vistos` ni `finales` traen al script: la unica proteccion de su padre
    // es agregar process.ppid a los ancestros antes de recorrer la cadena.
    const finales = [P(process.ppid, 100, 'node', 'node C:/repo/padre.mjs', 1100)];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos: [], finales, raizPid: 100, desdeMs: 1000, hastaMs: 2000, repo: 'C:/repo' }),
      [],
    );
  });
});

describe('Ciclo completo end-to-end con agy-falso', () => {
  test('1. aprueba a la primera con argumentos exactos y verificacion.md limpia', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'src/app.js': 'export const ok = true;\n' },
          salida: { conversation_id: 'impl-1', status: 'SUCCESS', response: 'Listo' },
        },
        {
          salida: {
            conversation_id: 'verif-1',
            status: 'SUCCESS',
            structured_output: hacerVeredicto('APROBADO'),
          },
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.codigo, 'OK');
    assert.equal(res.resultado.motivo, '');
    assert.equal(res.resultado.correcciones, 0);
    assert.equal(res.resultado.pruebaFinal.codigo, 0);
    assert.equal(res.resultado.pruebaFinal.log, 'logs/r0-prueba.log');
    assert.deepEqual(res.resultado.archivosImplementador, ['src/app.js']);
    assert.deepEqual(res.stdoutJson, res.resultado);

    assert.equal(res.llamadas.length, 2);
    const [l1, l2] = res.llamadas;
    assert.equal(valorFlag(l1.argv, '--mode'), 'accept-edits');
    assert.equal(valorFlag(l1.argv, '--model'), 'gemini-4-hydrogen-high');
    assert.equal(valorFlag(l1.argv, '--output-format'), 'json');
    assert.equal(valorFlag(l1.argv, '--print-timeout'), '60m');
    assert.equal(l1.argv.includes('--conversation'), false);
    assert.equal(l1.argv.includes('--dangerously-skip-permissions'), false);
    assert.equal(l1.argv.includes('--json-schema'), false);

    assert.equal(valorFlag(l2.argv, '--model'), 'gemini-4-argon-high');
    assert.equal(valorFlag(l2.argv, '--json-schema'), RUTA_ESQUEMA);
    assert.equal(l2.argv.includes('--dangerously-skip-permissions'), false);

    const verifMd = fs.readFileSync(path.join(env.bloque, 'verificacion.md'), 'utf8');
    assert.equal(verifMd.includes('{{'), false);
    assert.ok(verifMd.includes(env.bloqueNombre));
  });

  test('1b. sin timeoutMinutos en ciclo.json, cada turno usa 90 minutos', (t) => {
    const env = crearEntorno(t, {
      ciclo: { timeoutMinutos: undefined },
      pasos: [
        {
          escribir: { 'src/app.js': 'export const ok = true;\n' },
          salida: { conversation_id: 'impl-1', status: 'SUCCESS', response: 'Listo' },
        },
        {
          salida: {
            conversation_id: 'verif-1',
            status: 'SUCCESS',
            structured_output: hacerVeredicto('APROBADO'),
          },
        },
      ],
    });
    const ciclo = JSON.parse(fs.readFileSync(path.join(env.bloque, 'ciclo.json'), 'utf8'));
    assert.equal('timeoutMinutos' in ciclo, false);

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadas.length, 2);
    for (const llamada of res.llamadas) {
      assert.equal(valorFlag(llamada.argv, '--print-timeout'), '90m');
    }
  });

  test('2. una correccion retoma conversaciones y genera hallazgos-r1.md', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'src/app.js': 'export const ok = false;\n' },
          salida: { conversation_id: 'ci-1', status: 'SUCCESS', response: 'r0' },
        },
        {
          salida: {
            conversation_id: 'cv-1',
            status: 'SUCCESS',
            structured_output: hacerVeredicto('CAMBIOS', {
              criterios: [
                { id: 'C1', cumple: true, evidencia: 'ok' },
                { id: 'C2', cumple: false, evidencia: 'Falla con string vacio' },
                { id: 'C3', cumple: true, evidencia: 'ok' },
              ],
              hallazgos: [
                {
                  archivo: 'src/app.js',
                  linea: 10,
                  criterio: 'C2',
                  bloqueante: true,
                  descripcion: 'Acepta cadena vacia sin rechazar',
                },
              ],
            }),
          },
        },
        {
          escribir: { 'src/app.js': 'export const ok = true;\n' },
          salida: { conversation_id: 'ci-1', status: 'SUCCESS', response: 'r1' },
        },
        {
          salida: {
            conversation_id: 'cv-1',
            status: 'SUCCESS',
            structured_output: hacerVeredicto('APROBADO'),
          },
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.codigo, 'OK');
    assert.equal(res.resultado.correcciones, 1);
    assert.equal(res.llamadas.length, 4);

    assert.equal(valorFlag(res.llamadas[2].argv, '--conversation'), 'ci-1');
    assert.ok(valorFlag(res.llamadas[2].argv, '-p').includes('hallazgos-r1.md'));
    assert.equal(valorFlag(res.llamadas[3].argv, '--conversation'), 'cv-1');
    assert.ok(valorFlag(res.llamadas[3].argv, '-p').includes('hallazgos-r1.md'));

    const hallazgosMd = fs.readFileSync(path.join(env.bloque, 'hallazgos-r1.md'), 'utf8');
    assert.ok(hallazgosMd.includes('Acepta cadena vacia sin rechazar'));
    assert.ok(hallazgosMd.includes('C2'));
  });

  test('3. no converge tras 2 correcciones con tres CAMBIOS', (t) => {
    const pasoCambios = (desc) => ({
      salida: {
        conversation_id: 'cv-1',
        status: 'SUCCESS',
        structured_output: hacerVeredicto('CAMBIOS', {
          hallazgos: [{ archivo: 'src/app.js', criterio: 'C1', bloqueante: true, descripcion: desc }],
        }),
      },
    });
    const env = crearEntorno(t, {
      ciclo: { maxCorrecciones: 2 },
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        pasoCambios('Error ronda 0'),
        { escribir: { 'src/app.js': 'v1' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        pasoCambios('Error ronda 1'),
        { escribir: { 'src/app.js': 'v2' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        pasoCambios('Error final ronda 2'),
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'NO_CONVERGE');
    assert.equal(res.resultado.motivo, 'no aprobo tras 2 correcciones');
    assert.equal(res.resultado.correcciones, 2);
    assert.equal(res.llamadas.length, 6);
    assert.equal(res.resultado.hallazgosPendientes.length, 1);
    assert.equal(res.resultado.hallazgosPendientes[0].descripcion, 'Error final ronda 2');
    assert.equal(res.resultado.pruebaFinal, null);
  });

  test('4. limite maxCorrecciones 0 escala en el primer CAMBIOS con solo 2 llamadas', (t) => {
    const env = crearEntorno(t, {
      ciclo: { maxCorrecciones: 0 },
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        {
          salida: {
            conversation_id: 'cv-1',
            status: 'SUCCESS',
            structured_output: hacerVeredicto('CAMBIOS', {
              hallazgos: [{ archivo: 'src/app.js', bloqueante: true, descripcion: 'Falla unica' }],
            }),
          },
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'NO_CONVERGE');
    assert.equal(res.resultado.motivo, 'no aprobo tras 0 correcciones');
    assert.equal(res.resultado.correcciones, 0);
    assert.equal(res.llamadas.length, 2);
  });

  test('5. APROBADO pero ultimo criterio C3 con cumple false se trata como CAMBIOS', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        {
          salida: {
            conversation_id: 'cv-1',
            status: 'SUCCESS',
            structured_output: hacerVeredicto('APROBADO', {
              criterios: [
                { id: 'C1', cumple: true, evidencia: 'ok' },
                { id: 'C2', cumple: true, evidencia: 'ok' },
                { id: 'C3', cumple: false, evidencia: 'No paso C3' },
              ],
            }),
          },
        },
        { escribir: { 'src/app.js': 'v1' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        { salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') } },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.correcciones, 1);
    assert.equal(res.llamadas.length, 4);
    const hallazgosMd = fs.readFileSync(path.join(env.bloque, 'hallazgos-r1.md'), 'utf8');
    assert.ok(hallazgosMd.includes('- C3: No paso C3'));
  });

  test('6a. APROBADO con un hallazgo bloqueante se trata como CAMBIOS', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        {
          salida: {
            conversation_id: 'cv-1',
            status: 'SUCCESS',
            structured_output: hacerVeredicto('APROBADO', {
              hallazgos: [{ archivo: 'src/app.js', bloqueante: true, descripcion: 'Bug critico' }],
            }),
          },
        },
        { escribir: { 'src/app.js': 'v1' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        { salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') } },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.correcciones, 1);
    assert.equal(res.llamadas.length, 4);
  });

  test('6b. APROBADO con solo hallazgo no bloqueante aprueba y lo guarda en detalles', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        {
          salida: {
            conversation_id: 'cv-1',
            status: 'SUCCESS',
            structured_output: hacerVeredicto('APROBADO', {
              hallazgos: [{ archivo: 'src/app.js', linea: 5, bloqueante: false, descripcion: 'Nombre mejorable' }],
            }),
          },
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.codigo, 'OK');
    assert.equal(res.resultado.correcciones, 0);
    assert.equal(res.llamadas.length, 2);
    assert.equal(res.resultado.hallazgosPendientes.length, 0);
    assert.equal(res.resultado.detalles.length, 1);
    assert.equal(res.resultado.detalles[0].descripcion, 'Nombre mejorable');
  });

  test('7. verificador aprueba pero comandoPrueba sale con 1 provoca correccion y luego aprueba', (t) => {
    const env = crearEntorno(t, {
      banderaInicial: false,
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        { salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') } },
        { escribir: { 'src/pasa.flag': 'ok' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        { salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') } },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.codigo, 'OK');
    assert.equal(res.resultado.correcciones, 1);
    assert.equal(res.resultado.pruebaFinal.codigo, 0);
    assert.equal(res.resultado.pruebaFinal.log, 'logs/r1-prueba.log');

    const hallazgosMd = fs.readFileSync(path.join(env.bloque, 'hallazgos-r1.md'), 'utf8');
    assert.ok(hallazgosMd.includes('termino con codigo 1'));
  });

  test('8a. faltan criterios se recupera en reintento con --conversation', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        {
          salida: {
            conversation_id: 'cv-1',
            status: 'SUCCESS',
            structured_output: hacerVeredicto('APROBADO', {
              criterios: [
                { id: 'C1', cumple: true, evidencia: 'ok' },
                { id: 'C2', cumple: true, evidencia: 'ok' },
              ],
            }),
          },
        },
        { salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') } },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadas.length, 3);
    assert.equal(valorFlag(res.llamadas[2].argv, '--conversation'), 'cv-1');
    assert.ok(valorFlag(res.llamadas[2].argv, '-p').includes('faltan criterios: C3'));
  });

  test('8b. faltan criterios en reintento escala con VEREDICTO_INVALIDO y motivo exacto', (t) => {
    const incompleto = {
      conversation_id: 'cv-1',
      status: 'SUCCESS',
      structured_output: hacerVeredicto('APROBADO', {
        criterios: [
          { id: 'C1', cumple: true, evidencia: 'ok' },
          { id: 'C2', cumple: true, evidencia: 'ok' },
        ],
      }),
    };
    const env = crearEntorno(t, {
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        { salida: incompleto },
        { salida: incompleto },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VEREDICTO_INVALIDO');
    assert.equal(res.resultado.motivo, 'el verificador no devolvio un veredicto valido: faltan criterios: C3');
    assert.equal(res.llamadas.length, 3);
  });

  test('9. sin JSON dos veces escala con VEREDICTO_INVALIDO sin JSON', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        { salidaCruda: 'hola' },
        { salidaCruda: 'hola' },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VEREDICTO_INVALIDO');
    assert.equal(res.resultado.motivo, 'el verificador no devolvio un veredicto valido: sin JSON');
    assert.equal(res.llamadas.length, 3);
    assert.equal(res.llamadas[2].argv.includes('--conversation'), false);
    assert.ok(fs.existsSync(path.join(env.bloque, 'logs', 'r0-verificador-reintento.json')));
  });

  test('10. implementador fuera de permitidos escala y no lanza verificador', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'src/app.js': 'ok', 'otro/ilegal.js': 'no' },
          salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'FUERA_DE_PERMITIDOS');
    assert.equal(res.resultado.motivo, 'el implementador modifico archivos fuera de permitidos: otro/ilegal.js');
    assert.equal(res.llamadas.length, 1);
  });

  test('11. implementador modifica pruebas del verificador tiene prioridad y escala TOCO_PRUEBAS_VERIFICADOR', (t) => {
    const env = crearEntorno(t, {
      ciclo: { permitidos: ['src/**', 'tests/**'], pruebasVerificador: 'tests/verif' },
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        {
          escribir: { 'tests/verif/caso.test.mjs': 'assert(true)\n' },
          salida: {
            conversation_id: 'cv-1',
            status: 'SUCCESS',
            structured_output: hacerVeredicto('CAMBIOS', {
              hallazgos: [{ archivo: 'src/app.js', bloqueante: true, descripcion: 'Falta algo' }],
            }),
          },
        },
        {
          escribir: { 'tests/verif/caso.test.mjs': 'assert(false)\n' },
          salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'TOCO_PRUEBAS_VERIFICADOR');
    assert.equal(
      res.resultado.motivo,
      'el implementador modifico pruebas del verificador: tests/verif/caso.test.mjs',
    );
    assert.equal(res.llamadas.length, 3);
  });

  test('12a. verificador modifica archivo fuera de pruebasVerificador escala VERIFICADOR_FUERA_DE_CARPETA', (t) => {
    const env = crearEntorno(t, {
      ciclo: { pruebasVerificador: 'tests/verif' },
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        {
          escribir: { 'src/codigo.js': 'editado' },
          salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') },
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(res.resultado.motivo, 'el verificador modifico archivos fuera de su carpeta: src/codigo.js');
  });

  test('12b. verificador con pruebasVerificador null no puede crear ningun archivo', (t) => {
    const env = crearEntorno(t, {
      ciclo: { pruebasVerificador: null },
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        {
          escribir: { 'tests/verif/extra.js': 'x' },
          salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') },
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(res.resultado.motivo, 'el verificador modifico archivos fuera de su carpeta: tests/verif/extra.js');
  });

  test('13. implementador hace commit escala con HEAD_CAMBIO', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'src/app.js': 'v0' },
          commit: true,
          salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'HEAD_CAMBIO');
    assert.ok(res.resultado.motivo.startsWith('HEAD o la rama cambio durante el turno del implementador ('));
    assert.equal(res.llamadas.length, 1);
  });

  test('14. implementador devuelve status ERROR sin cuota pero entrega cambios y aprueba', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'src/app.js': 'export const ok = true;\n' },
          salida: { conversation_id: 'ci-1', status: 'ERROR', response: 'warning menor en tool' },
          codigoSalida: 1,
        },
        {
          salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') },
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.codigo, 'OK');
    assert.deepEqual(res.resultado.archivosImplementador, ['src/app.js']);
  });

  test('15. cuota agotada con status ERROR y RESOURCE_EXHAUSTED escala SIN_CUOTA en 1 llamada', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        {
          salida: { status: 'ERROR', response: 'Error 429 RESOURCE_EXHAUSTED' },
          codigoSalida: 1,
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(res.llamadas.length, 1);
  });

  test('16. validaciones de configuracion fallan con codigo 2, motivo exacto y 0 llamadas a agy', (t) => {
    // Falta ciclo.json
    const e1 = crearEntorno(t, { escribirCiclo: false, pasos: [] });
    const r1 = ejecutarCiclo(e1.bloque, e1.escenario);
    assert.equal(r1.status, 2);
    assert.equal(r1.resultado.estado, 'ERROR');
    assert.equal(r1.resultado.codigo, 'CONFIGURACION');
    assert.equal(r1.resultado.motivo, `configuracion: falta ciclo.json en ${e1.bloque}`);
    assert.equal(r1.llamadas.length, 0);

    // instruccion.md sin [MODO EJECUTOR]
    const e2 = crearEntorno(t, { instruccion: '# Sin prefijo\n', pasos: [] });
    const r2 = ejecutarCiclo(e2.bloque, e2.escenario);
    assert.equal(r2.status, 2);
    assert.equal(r2.resultado.motivo, 'configuracion: instruccion.md no empieza con [MODO EJECUTOR]');
    assert.equal(r2.llamadas.length, 0);

    // instruccion.md con BOM y espacios antes de [MODO EJECUTOR] es valido
    const e3 = crearEntorno(t, {
      instruccion: '\uFEFF   \n[MODO EJECUTOR]\nValido\n',
      pasos: [
        { escribir: { 'src/app.js': '1' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
        { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') } },
      ],
    });
    const r3 = ejecutarCiclo(e3.bloque, e3.escenario);
    assert.equal(r3.status, 0);
    assert.equal(r3.resultado.estado, 'APROBADO');

    // criterios.md sin ids
    const e4 = crearEntorno(t, { criterios: 'Sin criterios con id\n', pasos: [] });
    const r4 = ejecutarCiclo(e4.bloque, e4.escenario);
    assert.equal(r4.status, 2);
    assert.equal(r4.resultado.motivo, 'configuracion: criterios.md no tiene criterios con id (- C1: ...)');
    assert.equal(r4.llamadas.length, 0);

    // criterios.md con ids repetidos
    const e5 = crearEntorno(t, { criterios: '- C1: uno\n- C2: dos\n- C2: repetido\n', pasos: [] });
    const r5 = ejecutarCiclo(e5.bloque, e5.escenario);
    assert.equal(r5.status, 2);
    assert.equal(r5.resultado.motivo, 'configuracion: ids de criterios repetidos: C2');
    assert.equal(r5.llamadas.length, 0);

    // permitidos vacio
    const e6 = crearEntorno(t, { ciclo: { permitidos: [] }, pasos: [] });
    const r6 = ejecutarCiclo(e6.bloque, e6.escenario);
    assert.equal(r6.status, 2);
    assert.equal(r6.resultado.motivo, 'configuracion: falta el campo permitidos');
    assert.equal(r6.llamadas.length, 0);

    // repo que no es git
    const noGit = path.join(e6.raiz, 'no-git');
    fs.mkdirSync(noGit, { recursive: true });
    const e7 = crearEntorno(t, { ciclo: { repo: noGit }, pasos: [] });
    const r7 = ejecutarCiclo(e7.bloque, e7.escenario);
    assert.equal(r7.status, 2);
    assert.equal(r7.resultado.motivo, `configuracion: repo no es un repositorio git: ${noGit}`);
    assert.equal(r7.llamadas.length, 0);

    // maxCorrecciones negativo y timeoutMinutos 0
    const e8 = crearEntorno(t, { ciclo: { maxCorrecciones: -1 }, pasos: [] });
    const r8 = ejecutarCiclo(e8.bloque, e8.escenario);
    assert.equal(r8.status, 2);
    assert.equal(r8.resultado.motivo, 'configuracion: maxCorrecciones debe ser un entero >= 0');

    const e9 = crearEntorno(t, { ciclo: { timeoutMinutos: 0 }, pasos: [] });
    const r9 = ejecutarCiclo(e9.bloque, e9.escenario);
    assert.equal(r9.status, 2);
    assert.equal(r9.resultado.motivo, 'configuracion: timeoutMinutos debe ser un entero > 0');
  });

  test('17. archivos sucios previos intactos no cuentan y sucio modificado si cuenta', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'src/base.js': 'modificado por impl\n', 'src/nuevo.js': 'nuevo\n' },
          salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
        },
        { salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') } },
      ],
    });
    fs.mkdirSync(path.join(env.repo, 'sucio'), { recursive: true });
    fs.writeFileSync(path.join(env.repo, 'sucio', 'intacto.js'), 'sucio previo\n', 'utf8');
    fs.writeFileSync(path.join(env.repo, 'src', 'base.js'), 'sucio previo\n', 'utf8');

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.archivosImplementador, ['src/base.js', 'src/nuevo.js']);
    assert.equal(res.resultado.archivosImplementador.includes('sucio/intacto.js'), false);
  });

  test('18. rutas con espacios y tildes se controlan correctamente', (t) => {
    const rutaEspecial = 'src/carpeta con espacio/señal.js';
    const envOk = crearEntorno(t, {
      pasos: [
        { escribir: { [rutaEspecial]: 'export const s = 1;\n' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        { salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') } },
      ],
    });
    const rOk = ejecutarCiclo(envOk.bloque, envOk.escenario);
    assert.equal(rOk.status, 0);
    assert.deepEqual(rOk.resultado.archivosImplementador, [rutaEspecial]);

    const rutaFuera = 'otro con espacio/señal.js';
    const envFuera = crearEntorno(t, {
      pasos: [
        { escribir: { [rutaFuera]: 'no' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
      ],
    });
    const rFuera = ejecutarCiclo(envFuera.bloque, envFuera.escenario);
    assert.equal(rFuera.status, 1);
    assert.equal(rFuera.resultado.codigo, 'FUERA_DE_PERMITIDOS');
    assert.equal(rFuera.resultado.motivo, `el implementador modifico archivos fuera de permitidos: ${rutaFuera}`);
  });

  test('19. CICLO_AGY apunta a archivo inexistente escala con AGY_NO_DISPONIBLE', (t) => {
    const env = crearEntorno(t, { pasos: [] });
    const rutaInexistente = path.join(env.raiz, 'no-existe-agy.mjs');
    const res = ejecutarCiclo(env.bloque, env.escenario, { CICLO_AGY: rutaInexistente });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'AGY_NO_DISPONIBLE');

    const envExe = crearEntorno(t, { pasos: [] });
    const resExe = ejecutarCiclo(envExe.bloque, envExe.escenario, {
      CICLO_AGY: path.join(envExe.raiz, 'no-existe.exe'),
    });
    assert.equal(resExe.status, 1);
    assert.equal(resExe.resultado.codigo, 'AGY_NO_DISPONIBLE');
  });

  test('extra. archivos del bloque dentro del repo no disparan controles de archivos', (t) => {
    const env = crearEntorno(t, {
      bloqueEnRepo: true,
      pasos: [
        { escribir: { 'src/app.js': 'ok\n' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        { salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') } },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.archivosImplementador, ['src/app.js']);
    assert.deepEqual(res.resultado.archivosVerificador, []);
  });

  test('extra. verificador escribe dentro de pruebasVerificador, guarda .err y aprueba', (t) => {
    const env = crearEntorno(t, {
      ciclo: { pruebasVerificador: 'tests/verif' },
      pasos: [
        {
          escribir: { 'src/app.js': 'ok\n' },
          stderr: 'aviso impl\n',
          salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
        },
        {
          escribir: { 'tests/verif/propia.test.mjs': 'console.log(1);\n' },
          salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') },
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.archivosVerificador, ['tests/verif/propia.test.mjs']);
    assert.equal(fs.readFileSync(path.join(env.bloque, 'logs', 'r0-implementador.err'), 'utf8'), 'aviso impl\n');
    assert.equal(fs.existsSync(path.join(env.bloque, 'logs', 'r0-verificador.err')), false);
  });

  test('extra. falta conversation_id al retomar escala con SIN_CONVERSACION', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { status: 'SUCCESS' } },
        {
          salida: {
            conversation_id: 'cv-1',
            status: 'SUCCESS',
            structured_output: hacerVeredicto('CAMBIOS', {
              hallazgos: [{ archivo: 'src/app.js', bloqueante: true, descripcion: 'Falta algo' }],
            }),
          },
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'SIN_CONVERSACION');
    assert.equal(res.llamadas.length, 2);
  });

  test('extra. comandoPrueba falla con maxCorrecciones 0 incluye hallazgo sintetico en hallazgosPendientes', (t) => {
    const env = crearEntorno(t, {
      banderaInicial: false,
      ciclo: { maxCorrecciones: 0 },
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        { salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') } },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'NO_CONVERGE');
    assert.equal(res.resultado.motivo, 'no aprobo tras 0 correcciones');
    assert.equal(res.resultado.pruebaFinal.codigo, 1);
    assert.equal(res.resultado.hallazgosPendientes.length, 1);
    assert.ok(res.resultado.hallazgosPendientes[0].descripcion.includes('termino con codigo 1'));
  });

  test('extra. implementador borra archivo rastreado fuera de permitidos escala FUERA_DE_PERMITIDOS', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        {
          borrar: ['verificar.mjs'],
          salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'FUERA_DE_PERMITIDOS');
    assert.equal(res.resultado.motivo, 'el implementador modifico archivos fuera de permitidos: verificar.mjs');
  });

  test('extra. validaciones adicionales de archivos faltantes y JSON invalido', (t) => {
    const e1 = crearEntorno(t, { escribirInstruccion: false, pasos: [] });
    const r1 = ejecutarCiclo(e1.bloque, e1.escenario);
    assert.equal(r1.status, 2);
    assert.equal(r1.resultado.motivo, `configuracion: falta instruccion.md en ${e1.bloque}`);

    const e2 = crearEntorno(t, { escribirCriterios: false, pasos: [] });
    const r2 = ejecutarCiclo(e2.bloque, e2.escenario);
    assert.equal(r2.status, 2);
    assert.equal(r2.resultado.motivo, `configuracion: falta criterios.md en ${e2.bloque}`);

    const e3 = crearEntorno(t, { pasos: [] });
    fs.writeFileSync(path.join(e3.bloque, 'ciclo.json'), '{malformed', 'utf8');
    const r3 = ejecutarCiclo(e3.bloque, e3.escenario);
    assert.equal(r3.status, 2);
    assert.ok(r3.resultado.motivo.startsWith('configuracion: ciclo.json no es JSON valido: '));

    const e4 = crearEntorno(t, { ciclo: { comandoPrueba: '' }, pasos: [] });
    const r4 = ejecutarCiclo(e4.bloque, e4.escenario);
    assert.equal(r4.status, 2);
    assert.equal(r4.resultado.motivo, 'configuracion: falta el campo comandoPrueba');
  });

  test('r1-1a. comandoPrueba colgado se detiene al vencer limite, mata arbol y dispara correccion', (t) => {
    const env = crearEntorno(t, {
      banderaInicial: false,
      ciclo: { timeoutMinutos: 60, maxCorrecciones: 1 },
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        { salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') } },
        { escribir: { 'src/pasa.flag': 'ok' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        { salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') } },
      ],
    });

    const pidPath = path.join(env.raiz, 'colgado.pid');
    const scriptColgado = path.join(env.repo, 'colgado.mjs');
    fs.writeFileSync(
      scriptColgado,
      [
        "import fs from 'node:fs';",
        `fs.writeFileSync(${JSON.stringify(pidPath)}, String(process.pid), 'utf8');`,
        "if (fs.existsSync('src/pasa.flag')) { console.log('PASO'); process.exit(0); }",
        "console.log('ESPERANDO');",
        'setInterval(() => {}, 1000);',
      ].join('\n'),
      'utf8',
    );
    gitEn(env.repo, ['add', 'colgado.mjs']);
    gitEn(env.repo, ['commit', '-m', 'script colgado']);

    const cfgPath = path.join(env.bloque, 'ciclo.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.comandoPrueba = 'node colgado.mjs';
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');

    t.after(() => {
      if (fs.existsSync(pidPath)) {
        const p = Number.parseInt(fs.readFileSync(pidPath, 'utf8'), 10);
        if (Number.isInteger(p)) {
          try {
            process.kill(p, 'SIGKILL');
          } catch {
            // Ya termino
          }
        }
      }
    });

    const res = ejecutarCiclo(env.bloque, env.escenario, { CICLO_TIMEOUT_PRUEBA_MS: '1500' });
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.correcciones, 1);

    const hallazgosMd = fs.readFileSync(path.join(env.bloque, 'hallazgos-r1.md'), 'utf8');
    assert.ok(hallazgosMd.includes('no termino en 60 minutos y se detuvo'));

    const pidColgado = Number.parseInt(fs.readFileSync(pidPath, 'utf8'), 10);
    assert.ok(Number.isInteger(pidColgado) && pidColgado > 0);
    assert.throws(() => process.kill(pidColgado, 0), { code: 'ESRCH' });
  });

  test('r1-1b. comandoPrueba colgado con maxCorrecciones 0 deja pruebaFinal.codigo en null', (t) => {
    const env = crearEntorno(t, {
      banderaInicial: false,
      ciclo: { timeoutMinutos: 25, maxCorrecciones: 0 },
      pasos: [
        { escribir: { 'src/app.js': 'v0' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        { salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') } },
      ],
    });

    const pidPath = path.join(env.raiz, 'colgado0.pid');
    fs.writeFileSync(
      path.join(env.repo, 'colgado0.mjs'),
      [
        "import fs from 'node:fs';",
        `fs.writeFileSync(${JSON.stringify(pidPath)}, String(process.pid), 'utf8');`,
        "console.log('COLGADO_0');",
        'setInterval(() => {}, 1000);',
      ].join('\n'),
      'utf8',
    );
    gitEn(env.repo, ['add', 'colgado0.mjs']);
    gitEn(env.repo, ['commit', '-m', 'script colgado 0']);

    const cfgPath = path.join(env.bloque, 'ciclo.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.comandoPrueba = 'node colgado0.mjs';
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');

    t.after(() => {
      if (fs.existsSync(pidPath)) {
        const p = Number.parseInt(fs.readFileSync(pidPath, 'utf8'), 10);
        if (Number.isInteger(p)) {
          try {
            process.kill(p, 'SIGKILL');
          } catch {
            // Ya termino
          }
        }
      }
    });

    const res = ejecutarCiclo(env.bloque, env.escenario, { CICLO_TIMEOUT_PRUEBA_MS: '1500' });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'NO_CONVERGE');
    assert.equal(res.resultado.pruebaFinal.codigo, null);
    assert.equal(res.resultado.hallazgosPendientes.length, 1);
    assert.ok(
      res.resultado.hallazgosPendientes[0].descripcion.startsWith(
        'El verificador aprobo pero `node colgado0.mjs` no termino en 25 minutos y se detuvo. Ultimas lineas:\nCOLGADO_0',
      ),
    );
    const pidColgado = Number.parseInt(fs.readFileSync(pidPath, 'utf8'), 10);
    assert.throws(() => process.kill(pidColgado, 0), { code: 'ESRCH' });
  });

  test('r1-2. agy falso que no termina escala con TIEMPO_AGOTADO y motivo con timeoutMinutos + 10', (t) => {
    const env = crearEntorno(t, {
      ciclo: { timeoutMinutos: 45 },
      pasos: [{ esperarMs: 30000 }],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario, { CICLO_TIMEOUT_AGY_MS: '1500' });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'TIEMPO_AGOTADO');
    assert.equal(res.resultado.motivo, 'el turno del implementador supero el limite de 55 minutos');
  });

  test('r1-3. salidaPartida parte caracter multibyte en dos writes y conserva señal y camión', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        { escribir: { 'src/app.js': 'ok\n' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        {
          salidaPartida: {
            salida: {
              conversation_id: 'cv-1',
              status: 'SUCCESS',
              structured_output: hacerVeredicto('APROBADO', { resumen: 'señal y camión' }),
            },
            pausaMs: 60,
          },
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.resumenVerificador, 'señal y camión');
  });

  test('r1-4. agy borra .git del repo escala con ERROR_INTERNO, exit 1 y escribe resultado.json', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'src/app.js': 'v0' },
          borrarRecursivo: ['.git'],
          salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
        },
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'ERROR_INTERNO');
    assert.ok(res.resultado.motivo.startsWith('error interno: '));
    assert.equal(res.resultado.conversaciones.implementador, 'ci-1');
    assert.equal(fs.existsSync(path.join(env.bloque, 'resultado.json')), true);
  });

  test('r1-5. repo sin commits falla configuracion con codigo 2 y 0 llamadas a agy', (t) => {
    const env = crearEntorno(t, { sinCommits: true, pasos: [] });
    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 2);
    assert.equal(res.resultado.estado, 'ERROR');
    assert.equal(res.resultado.codigo, 'CONFIGURACION');
    assert.equal(res.resultado.motivo, `configuracion: repo sin commits (no hay HEAD): ${env.repo}`);
    assert.equal(res.llamadas.length, 0);
  });

  test('r1-6. ignorar excluye rutas de controles y reportes y valida que sea arreglo', (t) => {
    const envConIgnorar = crearEntorno(t, {
      ciclo: { ignorar: ['coverage/**'], pruebasVerificador: null },
      pasos: [
        {
          escribir: { 'src/app.js': 'ok\n', 'coverage/x.json': '{}' },
          salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
        },
        {
          escribir: { 'coverage/verif.json': '{}' },
          salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') },
        },
      ],
    });
    const rOk = ejecutarCiclo(envConIgnorar.bloque, envConIgnorar.escenario);
    assert.equal(rOk.status, 0);
    assert.equal(rOk.resultado.estado, 'APROBADO');
    assert.deepEqual(rOk.resultado.archivosImplementador, ['src/app.js']);
    assert.deepEqual(rOk.resultado.archivosVerificador, []);

    const envSinIgnorar = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'src/app.js': 'ok\n', 'coverage/x.json': '{}' },
          salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
        },
      ],
    });
    const rFail = ejecutarCiclo(envSinIgnorar.bloque, envSinIgnorar.escenario);
    assert.equal(rFail.status, 1);
    assert.equal(rFail.resultado.codigo, 'FUERA_DE_PERMITIDOS');
    assert.equal(rFail.resultado.motivo, 'el implementador modifico archivos fuera de permitidos: coverage/x.json');

    for (const malIgnorar of ['coverage', ['']]) {
      const envInvalido = crearEntorno(t, { ciclo: { ignorar: malIgnorar }, pasos: [] });
      const rInv = ejecutarCiclo(envInvalido.bloque, envInvalido.escenario);
      assert.equal(rInv.status, 2);
      assert.equal(rInv.resultado.codigo, 'CONFIGURACION');
      assert.equal(rInv.resultado.motivo, 'configuracion: ignorar debe ser un arreglo de globs');
      assert.equal(rInv.llamadas.length, 0);
    }
  });
});

// ---------------------------------------------------------------------------
// Motor por rol, re-verificacion acotada, cuota previa y consumo
// ---------------------------------------------------------------------------

const RUTA_CLAUDE_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'claude-falso.mjs');
const MOTIVO_MISMO_MODELO = 'configuracion: el verificador no puede ser el mismo modelo que el implementador';
const VERIF_CLAUDE = { motor: 'claude', modelo: 'sonnet', effort: 'high' };

function leerJsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs
    .readFileSync(ruta, 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function salidaClaude({ session = 'sess-v', structured, result = 'ok', error = false, status = null } = {}) {
  return {
    type: 'result',
    subtype: error ? 'error_during_execution' : 'success',
    is_error: error,
    api_error_status: status,
    result,
    session_id: session,
    total_cost_usd: 0.2,
    usage: {
      input_tokens: 2,
      cache_creation_input_tokens: 49944,
      cache_read_input_tokens: 7,
      output_tokens: 83,
    },
    ...(structured ? { structured_output: structured } : {}),
  };
}

function pasoImpl(archivo = 'src/app.js', contenido = 'ok\n', conv = 'ci-1') {
  return { escribir: { [archivo]: contenido }, salida: { conversation_id: conv, status: 'SUCCESS' } };
}

function pasoVerifAgy(veredicto, conv = 'cv-1') {
  return { salida: { conversation_id: conv, status: 'SUCCESS', structured_output: veredicto } };
}

function criteriosVeredicto(estados, evidencia = 'ok') {
  return Object.entries(estados).map(([id, cumple]) => ({ id, cumple, evidencia: `${evidencia} ${id}` }));
}

function bucketsUsage({ semanal = 1, cinco = 1, resetSemanal, resetCinco } = {}) {
  const bucket = (id, window, fraccion, reset) => ({
    id,
    window,
    remaining_fraction: fraccion,
    ...(reset ? { reset_time: reset } : {}),
  });
  return {
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              bucket('gemini-weekly', 'weekly', semanal, resetSemanal),
              bucket('gemini-5h', '5h', cinco, resetCinco),
            ],
          },
          {
            name: 'Claude and GPT models',
            buckets: [bucket('claude-weekly', 'weekly', 0.01), bucket('claude-5h', '5h', 0.01)],
          },
        ],
      },
    },
  };
}

function correrMixto(env, { claude, usage, extraEnv = {}, cwd } = {}) {
  const escenarioClaude = path.join(env.raiz, 'claude.json');
  if (claude) fs.writeFileSync(escenarioClaude, JSON.stringify(claude, null, 2), 'utf8');
  const usagePath = path.join(env.raiz, 'usage.json');
  if (usage) fs.writeFileSync(usagePath, JSON.stringify(usage, null, 2), 'utf8');
  const res = ejecutarCiclo(
    env.bloque,
    env.escenario,
    {
      CICLO_CLAUDE: RUTA_CLAUDE_FALSO,
      CLAUDE_FALSO_ESCENARIO: escenarioClaude,
      ...(usage ? { AGY_FALSO_USAGE: usagePath } : {}),
      ...extraEnv,
    },
    { cwd },
  );
  return {
    ...res,
    llamadasClaude: leerJsonl(`${escenarioClaude}.llamadas.jsonl`),
    llamadasUsage: leerJsonl(`${env.escenario}.usage.jsonl`),
  };
}

describe('Motor claude, re-verificacion acotada, cuota previa y consumo', () => {
  test('N1. validarVeredictoParcial exige solo los ids a revisar e ignora ids desconocidos', () => {
    const salida = {
      structured_output: hacerVeredicto('APROBADO', {
        criterios: [
          { id: 'C2', cumple: true, evidencia: 'ok' },
          { id: 'C9', cumple: false, evidencia: 'no existe' },
        ],
      }),
    };
    const ok = validarVeredictoParcial(salida, ['C2'], ['C1', 'C2', 'C3']);
    assert.equal(ok.valido, true);
    assert.deepEqual(ok.veredicto.criterios, [{ id: 'C2', cumple: true, evidencia: 'ok' }]);

    assert.deepEqual(validarVeredictoParcial(salida, ['C1', 'C2'], ['C1', 'C2', 'C3']), {
      valido: false,
      motivo: 'faltan criterios: C1',
    });
    assert.equal(validarVeredictoParcial(salida, [], ['C1', 'C2', 'C3']).valido, true);
  });

  test('N2. normalizarSalidaClaude convierte is_error/subtype a status y session_id a conversation_id', () => {
    const ok = normalizarSalidaClaude(salidaClaude({ session: 's-1', result: 'hola' }));
    assert.equal(ok.status, 'SUCCESS');
    assert.equal(ok.conversation_id, 's-1');
    assert.equal(ok.response, 'hola');

    assert.equal(normalizarSalidaClaude(salidaClaude({ error: true })).status, 'ERROR');
    assert.equal(
      normalizarSalidaClaude({ ...salidaClaude(), subtype: 'error_max_turns' }).status,
      'ERROR',
    );
    assert.equal(normalizarSalidaClaude(null), null);
  });

  test('N3. verificador claude aprueba con argumentos exactos, session_id, consumo y modelos', (t) => {
    const env = crearEntorno(t, {
      ciclo: { verificador: VERIF_CLAUDE },
      pasos: [
        {
          escribir: { 'src/app.js': 'ok\n' },
          salida: {
            conversation_id: 'ci-1',
            status: 'SUCCESS',
            input_tokens: 10,
            cache_read_tokens: 5,
            output_tokens: 3,
          },
        },
      ],
    });
    const res = correrMixto(env, {
      claude: [{ salida: salidaClaude({ structured: hacerVeredicto('APROBADO') }) }],
    });

    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadas.length, 1);
    assert.equal(res.llamadasClaude.length, 1);

    const { argv, cwd } = res.llamadasClaude[0];
    assert.equal(res.llamadasClaude[0].CICLO_TURNO, '1');
    assert.equal(cwd, env.repo);
    assert.equal(valorFlag(argv, '-p'), `[MODO EJECUTOR] Lee el archivo ${path.join(env.bloque, 'verificacion.md')} (UTF-8) y ejecuta al pie de la letra la verificacion que contiene. Ese archivo es tu unica tarea.`);
    assert.equal(valorFlag(argv, '--model'), 'sonnet');
    assert.equal(valorFlag(argv, '--effort'), 'high');
    assert.equal(valorFlag(argv, '--permission-mode'), 'auto');
    assert.equal(valorFlag(argv, '--output-format'), 'json');
    assert.ok(valorFlag(argv, '--append-system-prompt').startsWith('Modo ejecutor: te lanzo el script del ciclo verificado.'));
    assert.equal(argv.includes('--resume'), false);
    assert.equal(argv.includes('--mode'), false);
    assert.equal(argv.includes('--conversation'), false);
    assert.deepEqual(JSON.parse(valorFlag(argv, '--json-schema')), JSON.parse(fs.readFileSync(RUTA_ESQUEMA, 'utf8')));

    assert.deepEqual(res.resultado.conversaciones, { implementador: 'ci-1', verificador: 'sess-v' });
    assert.deepEqual(res.resultado.modelos, {
      implementador: 'agy:gemini-4-hydrogen-high',
      verificador: 'claude:sonnet@high',
    });
    assert.equal(res.resultado.consumo.length, 2);
    const [filaAgy, filaClaude] = res.resultado.consumo;
    assert.equal(filaAgy.turno, 'r0-implementador');
    assert.equal(filaAgy.motor, 'agy');
    assert.equal(filaAgy.modelo, 'gemini-4-hydrogen-high');
    assert.equal(filaAgy.effort, null);
    assert.equal(filaAgy.estado, 'SUCCESS');
    assert.equal(filaAgy.tokensEntrada, 10);
    assert.equal(filaAgy.tokensCache, 5);
    assert.equal(filaAgy.tokensSalida, 3);
    assert.equal(filaAgy.costoUsd, null);
    assert.equal(filaClaude.turno, 'r0-verificador');
    assert.equal(filaClaude.motor, 'claude');
    assert.equal(filaClaude.modelo, 'sonnet');
    assert.equal(filaClaude.effort, 'high');
    assert.equal(filaClaude.estado, 'SUCCESS');
    assert.equal(filaClaude.tokensEntrada, 49946);
    assert.equal(filaClaude.tokensCache, 7);
    assert.equal(filaClaude.tokensSalida, 83);
    assert.equal(filaClaude.costoUsd, 0.2);
    assert.equal(typeof filaClaude.duracionSegundos, 'number');
    assert.ok(fs.existsSync(path.join(env.bloque, 'logs', 'r0-verificador.json')));
  });

  test('N4. resultado.json conserva los campos de siempre y agrega consumo, cuotaGemini, modelos, parUsado, presupuestoGemini y permisosAgy al final', (t) => {
    const env = crearEntorno(t, { pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.deepEqual(Object.keys(res.resultado), [
      'bloque',
      'estado',
      'codigo',
      'motivo',
      'correcciones',
      'criterios',
      'detalles',
      'hallazgosPendientes',
      'resumenVerificador',
      'archivosImplementador',
      'archivosVerificador',
      'pruebaFinal',
      'conversaciones',
      'duracionSegundos',
      'horaInicio',
      'consumo',
      'cuotaGemini',
      'modelos',
      'parUsado',
      'presupuestoGemini',
      'permisosAgy',
      'accesosFuera',
      'accesosTemporal',
      'accesosNegados',
      'accesosVariable',
      'turnosSinAuditar',
      'procesosCerrados',
      'cupoNan',
      'salidasMovidas',
      'senalesDebilitamiento',
    ]);
  });

  test('N5. ronda de correccion con verificador claude retoma con --resume y lista solo los criterios fallidos', (t) => {
    const criterios = ['- C1: Crea la funcion.', '- C2: Valida entrada vacia.', '  Tambien rechaza solo espacios.', '- C3: Pasa la prueba.'].join('\n');
    const env = crearEntorno(t, {
      criterios,
      ciclo: { verificador: VERIF_CLAUDE },
      pasos: [pasoImpl('src/app.js', 'v0'), pasoImpl('src/otro.js', 'v1')],
    });
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Acepta vacio' }],
    });
    const r1 = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C2: true }, 'rehecho') });
    const res = correrMixto(env, {
      claude: [
        { salida: salidaClaude({ structured: r0 }) },
        { salida: salidaClaude({ structured: r1 }) },
      ],
    });

    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.correcciones, 1);
    assert.equal(res.llamadasClaude.length, 2);

    const segunda = res.llamadasClaude[1].argv;
    assert.equal(valorFlag(segunda, '--resume'), 'sess-v');
    assert.equal(
      valorFlag(segunda, '-p'),
      `[MODO EJECUTOR] El implementador corrigio los hallazgos de ${path.join(env.bloque, 'hallazgos-r1.md')}. Lee el archivo ${path.join(env.bloque, 'reverificacion-r1.md')} (UTF-8) y haz la nueva verificacion que pide. Ese archivo es tu unica tarea.`,
    );
    assert.ok(valorFlag(segunda, '--json-schema'));

    const md = fs.readFileSync(path.join(env.bloque, 'reverificacion-r1.md'), 'utf8');
    assert.ok(md.startsWith('[MODO EJECUTOR]'));
    assert.ok(md.includes(path.join(env.bloque, 'verificacion.md')));
    assert.ok(md.includes(path.join(env.bloque, 'hallazgos-r1.md')));
    assert.ok(md.includes('- C2: Valida entrada vacia.\n  Tambien rechaza solo espacios.'));
    assert.equal(md.includes('- C1:'), false);
    assert.equal(md.includes('- C3:'), false);
    assert.ok(md.includes('- `src/otro.js`'));
    assert.ok(md.includes('node verificar.mjs'));

    assert.deepEqual(
      res.resultado.criterios.map((c) => [c.id, c.cumple, c.evidencia]),
      [
        ['C1', true, 'ok C1'],
        ['C2', true, 'rehecho C2'],
        ['C3', true, 'ok C3'],
      ],
    );
  });

  test('N5b. C4: toda llamada a claude lleva --strict-mcp-config y ninguna lleva --mcp-config, en r0 y en r1', (t) => {
    const env = crearEntorno(t, {
      ciclo: { implementador: { motor: 'claude', modelo: 'opus' }, verificador: VERIF_CLAUDE },
      pasos: [],
    });
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Acepta vacio' }],
    });
    const r1 = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C2: true }, 'rehecho') });
    const res = correrMixto(env, {
      claude: [pasoClaudeImpl('v0'), pasoClaudeVerif(r0), pasoClaudeImpl('v1'), pasoClaudeVerif(r1)],
    });

    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadasClaude.length, 4);
    for (const llamada of res.llamadasClaude) {
      assert.equal(llamada.argv.filter((a) => a === '--strict-mcp-config').length, 1, JSON.stringify(llamada.argv));
      assert.equal(llamada.argv.includes('--mcp-config'), false, JSON.stringify(llamada.argv));
    }
    // r0 arranca sin --resume; r1 retoma cada conversacion de su rol.
    assert.equal(res.llamadasClaude[0].argv.includes('--resume'), false);
    assert.equal(res.llamadasClaude[1].argv.includes('--resume'), false);
    assert.equal(valorFlag(res.llamadasClaude[2].argv, '--resume'), 'sess-i');
    assert.equal(valorFlag(res.llamadasClaude[3].argv, '--resume'), 'sess-v');
  });

  test('N5c. C1: toda llamada a claude lleva --tools con la lista blanca de la auditoria, en r0 y en r1', (t) => {
    const env = crearEntorno(t, {
      ciclo: { implementador: { motor: 'claude', modelo: 'opus' }, verificador: VERIF_CLAUDE },
      pasos: [],
    });
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Acepta vacio' }],
    });
    const r1 = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C2: true }, 'rehecho') });
    const res = correrMixto(env, {
      claude: [pasoClaudeImpl('v0'), pasoClaudeVerif(r0), pasoClaudeImpl('v1'), pasoClaudeVerif(r1)],
    });

    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.llamadasClaude.length, 4);
    for (const llamada of res.llamadasClaude) {
      assert.equal(llamada.argv.filter((a) => a === '--tools').length, 1, JSON.stringify(llamada.argv));
      const valor = valorFlag(llamada.argv, '--tools');
      assert.equal(valor, 'Bash,Read,Write,Edit,Glob,Grep,NotebookEdit,WebSearch');
      assert.equal(valor.includes('Task'), false);
      assert.equal(valor.includes('Skill'), false);
    }
  });

  test('N6. reverificacion lista "ninguno" cuando lo que fallo fue la prueba final', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        { borrar: ['src/pasa.flag'], salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        pasoVerifAgy(hacerVeredicto('APROBADO')),
        { escribir: { 'src/pasa.flag': 'ok\n' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        pasoVerifAgy(hacerVeredicto('APROBADO', { criterios: [] })),
      ],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.correcciones, 1);
    const md = fs.readFileSync(path.join(env.bloque, 'reverificacion-r1.md'), 'utf8');
    assert.ok(md.includes('## Criterios a comprobar de nuevo\n\nninguno\n'));
    assert.equal(res.resultado.criterios.length, 3);
  });

  test('N7. fusion: r1 reporta solo C2 y aprueba con C1 y C3 heredados de r0', (t) => {
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }, 'r0'),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falla C2' }],
    });
    const r1 = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C2: true }, 'r1'), resumen: 'Solo C2.' });
    const env = crearEntorno(t, {
      pasos: [pasoImpl('src/app.js', 'v0'), pasoVerifAgy(r0), pasoImpl('src/app.js', 'v1'), pasoVerifAgy(r1)],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(
      res.resultado.criterios.map((c) => [c.id, c.cumple, c.evidencia]),
      [
        ['C1', true, 'r0 C1'],
        ['C2', true, 'r1 C2'],
        ['C3', true, 'r0 C3'],
      ],
    );
    assert.equal(res.resultado.resumenVerificador, 'Solo C2.');
  });

  test('N8. fusion: r1 reporta C2 cumple y C1 roto produce CAMBIOS con los criterios fusionados', (t) => {
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }, 'r0'),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falla C2' }],
    });
    const r1 = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C2: true, C1: false }, 'r1') });
    const env = crearEntorno(t, {
      ciclo: { maxCorrecciones: 1 },
      pasos: [pasoImpl('src/app.js', 'v0'), pasoVerifAgy(r0), pasoImpl('src/app.js', 'v1'), pasoVerifAgy(r1)],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'NO_CONVERGE');
    assert.deepEqual(
      res.resultado.criterios.map((c) => [c.id, c.cumple, c.evidencia]),
      [
        ['C1', false, 'r1 C1'],
        ['C2', true, 'r1 C2'],
        ['C3', true, 'r0 C3'],
      ],
    );
    assert.equal(res.llamadas.length, 4);
  });

  test('N9. fusion: r1 que omite C2 dos veces escala VEREDICTO_INVALIDO pidiendo el id faltante', (t) => {
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falla C2' }],
    });
    const omite = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C1: true }) });
    const env = crearEntorno(t, {
      pasos: [
        pasoImpl('src/app.js', 'v0'),
        pasoVerifAgy(r0),
        pasoImpl('src/app.js', 'v1'),
        pasoVerifAgy(omite),
        pasoVerifAgy(omite),
      ],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'VEREDICTO_INVALIDO');
    assert.equal(res.resultado.motivo, 'el verificador no devolvio un veredicto valido: faltan criterios: C2');
    assert.equal(res.llamadas.length, 5);
    const reintento = valorFlag(res.llamadas[4].argv, '-p');
    assert.ok(reintento.includes('faltan criterios: C2'));
    assert.ok(reintento.includes('estos ids: C2'));
    assert.equal(valorFlag(res.llamadas[4].argv, '--conversation'), 'cv-1');
  });

  test('N10. configuracion invalida de roles y cuota sale con codigo 2, motivo exacto y sin lanzar agentes', (t) => {
    const casos = [
      [{ implementador: 'Gemini-X', verificador: 'gemini-x' }, MOTIVO_MISMO_MODELO],
      [
        {
          implementador: { motor: 'claude', modelo: 'Sonnet', effort: 'low' },
          verificador: { motor: 'claude', modelo: 'sonnet', effort: 'high' },
        },
        MOTIVO_MISMO_MODELO,
      ],
      [{ verificador: { motor: 'gpt', modelo: 'x' } }, 'configuracion: motor de verificador debe ser agy, claude u opencode'],
      [{ verificador: { motor: 'claude', modelo: '' } }, 'configuracion: modelo de verificador debe ser un texto no vacio'],
      [
        { verificador: { motor: 'claude', modelo: 'sonnet', effort: 'extremo' } },
        'configuracion: effort de verificador debe ser uno de low, medium, high, xhigh, max',
      ],
      [
        { verificador: { motor: 'agy', modelo: 'gemini-4-neon-high', effort: 'high' } },
        'configuracion: effort de verificador solo vale con motor claude',
      ],
      [{ cuotaMinima: 0 }, 'configuracion: cuotaMinima debe ser un numero > 0 y < 1'],
      [{ cuotaMinima: 1 }, 'configuracion: cuotaMinima debe ser un numero > 0 y < 1'],
      [{ esperaCuotaMaxMinutos: -1 }, 'configuracion: esperaCuotaMaxMinutos debe ser un entero >= 0'],
    ];
    for (const [ciclo, motivo] of casos) {
      const env = crearEntorno(t, { ciclo, pasos: [] });
      const res = correrMixto(env);
      assert.equal(res.status, 2, motivo);
      assert.equal(res.resultado.estado, 'ERROR');
      assert.equal(res.resultado.codigo, 'CONFIGURACION');
      assert.equal(res.resultado.motivo, motivo);
      assert.equal(fs.existsSync(`${env.escenario}.llamadas.jsonl`), false);
      assert.equal(fs.existsSync(`${env.escenario}.usage.jsonl`), false);
      assert.equal(res.llamadasClaude.length, 0);
      assert.deepEqual(res.resultado.cuotaGemini, { inicio: null, fin: null });
    }
  });

  test('N11. ambos roles con claude no llaman a agy y el implementador no lleva json-schema ni effort', (t) => {
    const env = crearEntorno(t, {
      ciclo: { implementador: { motor: 'claude', modelo: 'opus' }, verificador: VERIF_CLAUDE },
    });
    const res = correrMixto(env, {
      claude: [
        { escribir: { 'src/app.js': 'ok\n' }, salida: salidaClaude({ session: 'sess-i' }) },
        { salida: salidaClaude({ structured: hacerVeredicto('APROBADO') }) },
      ],
    });
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadas.length, 0);
    assert.equal(res.llamadasUsage.length, 0);
    assert.deepEqual(res.resultado.cuotaGemini, { inicio: null, fin: null });
    const impl = res.llamadasClaude[0].argv;
    assert.equal(valorFlag(impl, '--model'), 'opus');
    assert.equal(impl.includes('--effort'), false);
    assert.equal(impl.includes('--json-schema'), false);
    assert.equal(res.resultado.conversaciones.implementador, 'sess-i');
    assert.equal(res.resultado.modelos.implementador, 'claude:opus');
    assert.equal(res.resultado.consumo[0].effort, null);
  });

  test('N12. claude sin cuota (is_error y 429) escala SIN_CUOTA tras una sola llamada', (t) => {
    const env = crearEntorno(t, {
      ciclo: { verificador: VERIF_CLAUDE },
      pasos: [pasoImpl()],
    });
    const res = correrMixto(env, {
      claude: [{ salida: salidaClaude({ error: true, status: 429, result: 'API Error' }), codigoSalida: 1 }],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(res.resultado.motivo, 'cuota agotada en turno del verificador (r0)');
    assert.equal(res.llamadasClaude.length, 1);
    assert.equal(res.resultado.consumo.at(-1).estado, 'ERROR');
  });

  test('N13. claude sin cuota por texto "hit your limit" escala SIN_CUOTA y un error comun no', (t) => {
    const env = crearEntorno(t, {
      ciclo: { verificador: VERIF_CLAUDE },
      pasos: [pasoImpl()],
    });
    const res = correrMixto(env, {
      claude: [{ salida: salidaClaude({ error: true, result: "You've hit your limit" }), codigoSalida: 1 }],
    });
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');

    const env2 = crearEntorno(t, {
      ciclo: { verificador: VERIF_CLAUDE },
      pasos: [pasoImpl()],
    });
    const res2 = correrMixto(env2, {
      claude: [
        { salida: salidaClaude({ error: true, result: 'fallo raro' }), codigoSalida: 1 },
        { salida: salidaClaude({ error: true, result: 'fallo raro' }), codigoSalida: 1 },
      ],
    });
    assert.equal(res2.resultado.codigo, 'VEREDICTO_INVALIDO');
    assert.equal(res2.resultado.motivo, 'el verificador no devolvio un veredicto valido: sin JSON');
  });

  test('N14. CICLO_CLAUDE a un archivo inexistente escala CLAUDE_NO_DISPONIBLE', (t) => {
    const env = crearEntorno(t, {
      ciclo: { verificador: VERIF_CLAUDE },
      pasos: [pasoImpl()],
    });
    const inexistente = path.join(env.raiz, 'no-existe-claude.mjs');
    const res = correrMixto(env, { extraEnv: { CICLO_CLAUDE: inexistente } });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'CLAUDE_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      `no se pudo ejecutar claude: CICLO_CLAUDE apunta a un archivo inexistente: ${inexistente}`,
    );
  });

  test('N15. cuota semanal por debajo del minimo escala SIN_CUOTA sin lanzar ningun turno', (t) => {
    const env = crearEntorno(t, { pasos: [] });
    const reset = '2099-01-01T00:00:00Z';
    const res = correrMixto(env, { usage: [bucketsUsage({ semanal: 0.05, resetSemanal: reset })] });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(res.resultado.motivo, `cuota semanal de Gemini Models en 5 % (minimo 10 %); se renueva ${reset}`);
    assert.equal(res.llamadas.length, 0);
    assert.deepEqual(res.resultado.consumo, []);
  });

  test('N16. cuota de 5 h baja espera al reset, vuelve a consultar y aprueba', (t) => {
    const env = crearEntorno(t, {
      pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))],
    });
    const reset = new Date(Date.now() + 1500).toISOString();
    const res = correrMixto(env, {
      usage: [
        bucketsUsage({ cinco: 0.05, resetCinco: reset }),
        bucketsUsage({ cinco: 0.5, resetCinco: reset }),
      ],
      extraEnv: { CICLO_POLL_CUOTA_MS: '150' },
    });
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadas.length, 2);
    assert.match(res.stderr, /cuota de 5 h en 5 %: espero hasta /);
    assert.equal(res.resultado.cuotaGemini.inicio.cincoHoras, 0.05);
    assert.equal(res.resultado.cuotaGemini.fin.cincoHoras, 0.5);
  });

  test('N17. cuota de 5 h exactamente en cuotaMinima sigue sin esperar', (t) => {
    const env = crearEntorno(t, {
      ciclo: { cuotaMinima: 0.25 },
      pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))],
    });
    const res = correrMixto(env, {
      usage: [bucketsUsage({ semanal: 0.25, cinco: 0.25, resetCinco: '2099-01-01T00:00:00Z' })],
    });
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.stderr.includes('espero hasta'), false);
  });

  test('N18. reset mas alla de esperaCuotaMaxMinutos escala SIN_CUOTA de una vez', (t) => {
    const env = crearEntorno(t, { ciclo: { esperaCuotaMaxMinutos: 1 }, pasos: [] });
    const reset = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const res = correrMixto(env, { usage: [bucketsUsage({ cinco: 0.05, resetCinco: reset })] });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(
      res.resultado.motivo,
      `cuota de 5 h de Gemini Models en 5 % (minimo 10 %); se renueva ${reset}, mas alla de la espera maxima de 1 minutos`,
    );
    assert.equal(res.llamadas.length, 0);
  });

  test('N19. 5 h baja sin reset_time valido y esperaCuotaMaxMinutos 0 escala SIN_CUOTA sin esperar', (t) => {
    const env = crearEntorno(t, { ciclo: { esperaCuotaMaxMinutos: 0 }, pasos: [] });
    const res = correrMixto(env, { usage: [bucketsUsage({ cinco: 0.05 })] });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(
      res.resultado.motivo,
      'cuota de 5 h de Gemini Models en 5 % (minimo 10 %) tras esperar 0 minutos',
    );
    assert.equal(res.llamadas.length, 0);
  });

  test('N20. agy usage que falla no detiene el ciclo: avisa y aprueba con cuotaGemini en null', (t) => {
    const env = crearEntorno(t, {
      pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))],
    });
    const res = correrMixto(env, { usage: [{ fallar: true }] });
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadas.length, 2);
    assert.ok(res.stderr.includes('no se pudo leer la cuota (agy usage termino con codigo 1); sigo sin revisar'));
    assert.deepEqual(res.resultado.cuotaGemini, { inicio: null, fin: null });
  });

  test('N21. cuotaGemini guarda las fracciones del inicio y del fin del ciclo y usage no cuenta como llamada', (t) => {
    const env = crearEntorno(t, {
      pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))],
    });
    const res = correrMixto(env, {
      usage: [
        bucketsUsage({ semanal: 0.565, cinco: 0.311 }),
        bucketsUsage({ semanal: 0.56, cinco: 0.3 }),
        bucketsUsage({ semanal: 0.5, cinco: 0.25 }),
      ],
    });
    assert.equal(res.status, 0);
    assert.deepEqual(res.resultado.cuotaGemini, {
      inicio: { semanal: 0.565, cincoHoras: 0.311 },
      fin: { semanal: 0.5, cincoHoras: 0.25 },
    });
    assert.equal(res.llamadas.length, 2);
    assert.equal(res.llamadasUsage.length, 3);
    assert.deepEqual(res.llamadasUsage[0].argv, ['usage', '--output-format', 'json']);
  });

  test('N22. para un modelo claude- en agy se revisa el grupo de Claude y GPT', (t) => {
    const env = crearEntorno(t, {
      ciclo: { verificador: 'claude-sonnet-5-5-high' },
      pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))],
    });
    const res = correrMixto(env, { usage: [bucketsUsage({ semanal: 1, cinco: 1 })] });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(
      res.resultado.motivo,
      'cuota semanal de Claude and GPT models en 1 % (minimo 10 %); se renueva en fecha desconocida',
    );
    assert.equal(res.llamadas.length, 1);
  });

  test('N23. costoUsd de turnos claude retomados es el de cada invocacion, no el acumulado de la sesion', (t) => {
    const env = crearEntorno(t, {
      ciclo: { verificador: VERIF_CLAUDE },
      pasos: [pasoImpl('src/app.js', 'v0'), pasoImpl('src/app.js', 'v1')],
    });
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falla C2' }],
    });
    const r1 = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C2: true }) });
    const conCosto = (structured, total) => ({ ...salidaClaude({ structured }), total_cost_usd: total });
    const res = correrMixto(env, {
      claude: [
        { salida: conCosto(r0, 0.2788271) },
        { salida: conCosto(r1, 0.3282874) },
      ],
    });
    assert.equal(res.status, 0);
    const costos = res.resultado.consumo.filter((f) => f.motor === 'claude').map((f) => f.costoUsd);
    assert.equal(costos.length, 2);
    assert.equal(costos[0], 0.2788271);
    assert.equal(costos[1], 0.0494603);
  });
});

// ---------------------------------------------------------------------------
// Presupuesto diario de Gemini y par de respaldo
// ---------------------------------------------------------------------------

const DIA_MS = 86400000;
// Mediodia local: la fecha no depende de la zona horaria de la maquina.
const AHORA = new Date(2026, 11, 3, 12, 0, 0).getTime();
const HOY = '2026-12-03';
const RESET = new Date(AHORA + 4 * DIA_MS).toISOString();
const RESPALDO = {
  implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
  verificador: { motor: 'claude', modelo: 'sonnet', effort: 'high' },
};
const MODELOS_PRINCIPAL = { implementador: 'agy:gemini-4-hydrogen-high', verificador: 'agy:gemini-4-argon-high' };
const MODELOS_RESPALDO = { implementador: 'claude:opus@medium', verificador: 'claude:sonnet@high' };

function lecturaCuota({ semanal = 0.55, cinco = 1, reset = RESET } = {}) {
  return {
    ok: true,
    grupo: 'Gemini Models',
    semanal: { fraccion: semanal, reset },
    cincoHoras: cinco === null ? null : { fraccion: cinco, reset: null },
  };
}

function evaluar(opciones = {}) {
  const { ahoraMs = AHORA, reserva = 0.15, minima = 0.1, estadoDia = null, reservado, costoEstimado, ...lectura } =
    opciones;
  return evaluarPresupuestoGemini({
    lectura: lecturaCuota(lectura),
    ahoraMs,
    reserva,
    minima,
    estadoDia,
    ...(reservado !== undefined ? { reservado } : {}),
    ...(costoEstimado !== undefined ? { costoEstimado } : {}),
  });
}

function estadoDe(extras = {}) {
  return { fecha: HOY, reset: RESET, inicioDia: 0.55, diasRestantes: 4, ...extras };
}

function casiIgual(real, esperado) {
  assert.ok(Math.abs(real - esperado) < 1e-12, `${real} no es ${esperado}`);
}

// Escribe el estado en una linea: si el script lo reescribiera, cambiaria el texto.
function sembrarEstado(raiz, estado) {
  const ruta = rutaEstadoPrueba(raiz);
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  const texto = typeof estado === 'string' ? estado : JSON.stringify(estado);
  fs.writeFileSync(ruta, texto, 'utf8');
  return { ruta, texto };
}

function envAhora(ahoraMs = AHORA) {
  return { CICLO_AHORA_MS: String(ahoraMs) };
}

const pasoClaudeImpl = (contenido = 'ok\n') => ({
  escribir: { 'src/app.js': contenido },
  salida: salidaClaude({ session: 'sess-i' }),
});
const pasoClaudeVerif = (veredicto = hacerVeredicto('APROBADO')) => ({
  salida: salidaClaude({ structured: veredicto }),
});
const pasosAgyOk = () => [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))];

describe('evaluarPresupuestoGemini', () => {
  test('P1. evaluarPresupuestoGemini crea el estado del dia con la fecha local y los dias redondeados hacia arriba', () => {
    assert.deepEqual(evaluar().estadoDia, estadoDe());
    const dias = (desfaseMs) => evaluar({ reset: new Date(AHORA + desfaseMs).toISOString() }).estadoDia.diasRestantes;
    assert.equal(dias(4 * DIA_MS), 4);
    assert.equal(dias(4 * DIA_MS + 1), 5);
    assert.equal(dias(DIA_MS), 1);
    assert.equal(dias(DIA_MS + 1), 2);
    assert.equal(dias(1), 1);
    assert.equal(dias(0), 1);
    assert.equal(dias(-3 * DIA_MS), 1);
  });

  test('P2. evaluarPresupuestoGemini devuelve el mismo estado hasta que cambia la fecha local o el reset', () => {
    const previo = estadoDe();
    const ultimoMs = new Date(2026, 11, 3, 23, 59, 59, 999).getTime();
    assert.equal(evaluar({ estadoDia: previo, semanal: 0.5, ahoraMs: ultimoMs }).estadoDia, previo);

    const medianoche = new Date(2026, 11, 4, 0, 0, 0, 0).getTime();
    const otroDia = evaluar({ estadoDia: previo, semanal: 0.5, ahoraMs: medianoche });
    assert.equal(otroDia.estadoDia.fecha, '2026-12-04');
    assert.equal(otroDia.estadoDia.inicioDia, 0.5);

    const otroReset = new Date(AHORA + 7 * DIA_MS).toISOString();
    const renovada = evaluar({ estadoDia: previo, semanal: 1, reset: otroReset });
    assert.deepEqual(renovada.estadoDia, { fecha: HOY, reset: otroReset, inicioDia: 1, diasRestantes: 7 });
  });

  test('P3. evaluarPresupuestoGemini usa respaldo con la cuota de 5 h bajo el minimo, antes que la reserva', () => {
    const r = evaluar({ cinco: 0.099, semanal: 0.05 });
    assert.equal(r.usarRespaldo, true);
    assert.equal(r.motivo, 'cuota de 5 h de Gemini en 9.9 % (minimo 10 %)');
    assert.deepEqual([r.presupuestoDia, r.gastadoHoy, r.disponible], [null, null, null]);
    assert.equal(r.estadoDia.inicioDia, 0.05);

    assert.equal(evaluar({ cinco: 0.1 }).usarRespaldo, false);
    assert.equal(evaluar({ cinco: null }).usarRespaldo, false);
  });

  test('P4. evaluarPresupuestoGemini usa respaldo cuando la cuota semanal esta en la reserva exacta o debajo', () => {
    const exacta = evaluar({ semanal: 0.15 });
    assert.equal(exacta.usarRespaldo, true);
    assert.equal(exacta.disponible, 0);
    assert.equal(exacta.motivo, 'cuota semanal de Gemini en 15 %, dentro de la reserva de 15 % para revisar PR');
    assert.deepEqual([exacta.presupuestoDia, exacta.gastadoHoy], [null, null]);

    const debajo = evaluar({ semanal: 0.2, reserva: 0.3 });
    assert.equal(debajo.motivo, 'cuota semanal de Gemini en 20 %, dentro de la reserva de 30 % para revisar PR');

    const encima = evaluar({ semanal: 0.151 });
    assert.equal(encima.usarRespaldo, false);
    casiIgual(encima.disponible, 0.001);
  });

  test('P5. evaluarPresupuestoGemini sin fecha de reset valida deja presupuesto y gasto en null', () => {
    for (const reset of [null, 'pronto']) {
      const r = evaluar({ reset });
      assert.equal(r.estadoDia.diasRestantes, null);
      assert.equal(r.usarRespaldo, false);
      assert.deepEqual([r.presupuestoDia, r.gastadoHoy], [null, null]);
      casiIgual(r.disponible, 0.4);
    }
  });

  test('P6. evaluarPresupuestoGemini agota el presupuesto cuando el gasto lo iguala exactamente', () => {
    const exacto = evaluar({ estadoDia: estadoDe(), semanal: 0.45 });
    casiIgual(exacto.presupuestoDia, 0.1);
    casiIgual(exacto.gastadoHoy, 0.1);
    casiIgual(exacto.disponible, 0.3);
    assert.equal(exacto.usarRespaldo, true);
    assert.equal(
      exacto.motivo,
      'presupuesto diario de Gemini agotado: gastado hoy 10 %, reservado 0 % y este bloque 0 % de 10 %',
    );

    const antes = evaluar({ estadoDia: estadoDe(), semanal: 0.451 });
    assert.equal(antes.usarRespaldo, false);
    assert.equal(antes.motivo, 'presupuesto diario de Gemini: gastado hoy 9.9 %, reservado 0 % y este bloque 0 % de 10 %');

    // 0.35 - 0.25 queda por debajo de (0.35 - 0.15) / 2 solo por el redondeo binario.
    const redondeo = evaluar({ estadoDia: estadoDe({ inicioDia: 0.35, diasRestantes: 2 }), semanal: 0.25 });
    assert.equal(redondeo.usarRespaldo, true);
  });

  test('P7. evaluarPresupuestoGemini sin cuota semanal no usa respaldo y conserva el estado recibido', () => {
    const previo = estadoDe();
    const r = evaluarPresupuestoGemini({
      lectura: { ok: true, semanal: null, cincoHoras: { fraccion: 0.01, reset: null } },
      ahoraMs: AHORA,
      reserva: 0.15,
      minima: 0.1,
      estadoDia: previo,
    });
    assert.equal(r.usarRespaldo, false);
    assert.equal(r.estadoDia, previo);
    assert.deepEqual([r.presupuestoDia, r.gastadoHoy, r.disponible], [null, null, null]);
  });

  test('P8. evaluarPresupuestoGemini suma reservado y costoEstimado con limites exactos y orden de claves', () => {
    const base = evaluar({ estadoDia: estadoDe(), semanal: 0.55 });
    assert.deepEqual(Object.keys(base), [
      'usarRespaldo',
      'motivo',
      'presupuestoDia',
      'gastadoHoy',
      'reservado',
      'costoEstimado',
      'disponible',
      'estadoDia',
    ]);
    assert.equal(base.reservado, 0);
    assert.equal(base.costoEstimado, 0);

    // Limite alcanzado por combinacion: gastado 0.05 + reservado 0.03 + costo 0.02 = 0.10
    const combExacto = evaluar({ estadoDia: estadoDe(), semanal: 0.5, reservado: 0.03, costoEstimado: 0.02 });
    assert.equal(combExacto.usarRespaldo, true);
    assert.equal(combExacto.reservado, 0.03);
    assert.equal(combExacto.costoEstimado, 0.02);
    assert.equal(
      combExacto.motivo,
      'presupuesto diario de Gemini agotado: gastado hoy 5 %, reservado 3 % y este bloque 2 % de 10 %',
    );

    const combDebajo = evaluar({ estadoDia: estadoDe(), semanal: 0.501, reservado: 0.03, costoEstimado: 0.02 });
    assert.equal(combDebajo.usarRespaldo, false);
    assert.equal(
      combDebajo.motivo,
      'presupuesto diario de Gemini: gastado hoy 4.9 %, reservado 3 % y este bloque 2 % de 10 %',
    );

    // Limite alcanzado solo por reservado
    const soloResExacto = evaluar({ estadoDia: estadoDe(), semanal: 0.55, reservado: 0.1, costoEstimado: 0 });
    assert.equal(soloResExacto.usarRespaldo, true);
    assert.equal(
      soloResExacto.motivo,
      'presupuesto diario de Gemini agotado: gastado hoy 0 %, reservado 10 % y este bloque 0 % de 10 %',
    );
    const soloResDebajo = evaluar({ estadoDia: estadoDe(), semanal: 0.55, reservado: 0.099, costoEstimado: 0 });
    assert.equal(soloResDebajo.usarRespaldo, false);
    assert.equal(
      soloResDebajo.motivo,
      'presupuesto diario de Gemini: gastado hoy 0 %, reservado 9.9 % y este bloque 0 % de 10 %',
    );

    // Limite alcanzado solo por costoEstimado
    const soloCostoExacto = evaluar({ estadoDia: estadoDe(), semanal: 0.55, reservado: 0, costoEstimado: 0.1 });
    assert.equal(soloCostoExacto.usarRespaldo, true);
    assert.equal(
      soloCostoExacto.motivo,
      'presupuesto diario de Gemini agotado: gastado hoy 0 %, reservado 0 % y este bloque 10 % de 10 %',
    );
    const soloCostoDebajo = evaluar({ estadoDia: estadoDe(), semanal: 0.55, reservado: 0, costoEstimado: 0.099 });
    assert.equal(soloCostoDebajo.usarRespaldo, false);
    assert.equal(
      soloCostoDebajo.motivo,
      'presupuesto diario de Gemini: gastado hoy 0 %, reservado 0 % y este bloque 9.9 % de 10 %',
    );
  });

  test('P9. evaluarPresupuestoGemini conserva reservas al crear estadoDia nuevo por fecha o reset', () => {
    const reservas = [{ bloque: '/tmp/b1', pid: 1234, inicioMs: AHORA, fraccion: 0.03 }];
    const previo = Object.freeze({ ...estadoDe(), reservas: Object.freeze(reservas) });

    const otroDia = evaluar({ estadoDia: previo, semanal: 0.5, ahoraMs: AHORA + DIA_MS });
    assert.equal(otroDia.estadoDia.fecha, '2026-12-04');
    assert.equal(otroDia.estadoDia.inicioDia, 0.5);
    assert.deepEqual(otroDia.estadoDia.reservas, reservas);
    assert.notEqual(otroDia.estadoDia.reservas, reservas);

    const otroReset = new Date(AHORA + 7 * DIA_MS).toISOString();
    const renovado = evaluar({ estadoDia: previo, semanal: 0.9, reset: otroReset });
    assert.equal(renovado.estadoDia.reset, otroReset);
    assert.equal(renovado.estadoDia.inicioDia, 0.9);
    assert.deepEqual(renovado.estadoDia.reservas, reservas);
  });
});

describe('Par de respaldo en el ciclo completo', () => {
  test('R1. respaldo o reservaRevision invalidos salen con codigo 2, motivo exacto y sin lanzar nada', (t) => {
    const noObjeto = 'configuracion: respaldo debe ser un objeto con implementador y verificador';
    const reserva = 'configuracion: reservaRevision debe ser un numero > 0 y < 1';
    const { implementador, verificador } = RESPALDO;
    const casos = [
      [{ respaldo: null }, noObjeto],
      [{ respaldo: 'sonnet' }, noObjeto],
      [{ respaldo: [] }, noObjeto],
      [{ respaldo: { verificador } }, 'configuracion: falta el campo respaldo.implementador'],
      [{ respaldo: { implementador } }, 'configuracion: falta el campo respaldo.verificador'],
      [
        { respaldo: { implementador, verificador: { motor: 'claude', modelo: '' } } },
        'configuracion: modelo de respaldo.verificador debe ser un texto no vacio',
      ],
      [
        { respaldo: { implementador: { motor: 'gpt', modelo: 'x' }, verificador } },
        'configuracion: motor de respaldo.implementador debe ser agy, claude u opencode',
      ],
      [
        { respaldo: { implementador: 'opus', verificador } },
        'configuracion: respaldo.implementador debe usar motor claude',
      ],
      [
        { respaldo: { implementador, verificador: { motor: 'agy', modelo: 'x' } } },
        'configuracion: respaldo.verificador debe usar motor claude',
      ],
      [
        { respaldo: { implementador: { motor: 'claude', modelo: 'Sonnet' }, verificador } },
        'configuracion: el verificador de respaldo no puede ser el mismo modelo que el implementador de respaldo',
      ],
      ...[0, 1, -0.1, 1.5, '0.2', null].map((valor) => [{ reservaRevision: valor }, reserva]),
    ];
    for (const [ciclo, motivo] of casos) {
      const env = crearEntorno(t, { ciclo, pasos: [] });
      const res = correrMixto(env);
      assert.equal(res.status, 2, motivo);
      assert.equal(res.resultado.codigo, 'CONFIGURACION');
      assert.equal(res.resultado.motivo, motivo);
      assert.equal(res.resultado.parUsado, null);
      assert.equal(res.resultado.presupuestoGemini, null);
      assert.equal(res.llamadas.length + res.llamadasClaude.length + res.llamadasUsage.length, 0);
    }
  });

  test('R2. presupuesto agotado corre r0 y la correccion con el respaldo sin reescribir el estado', (t) => {
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO }, pasos: [] });
    const estado = sembrarEstado(env.raiz, estadoDe());
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falla C2' }],
    });
    const r1 = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C2: true }) });
    const res = correrMixto(env, {
      claude: [pasoClaudeImpl('v0'), pasoClaudeVerif(r0), pasoClaudeImpl('v1'), pasoClaudeVerif(r1)],
      usage: [bucketsUsage({ semanal: 0.45, resetSemanal: RESET })],
      extraEnv: envAhora(),
    });
    const motivo = 'presupuesto diario de Gemini agotado: gastado hoy 10 %, reservado 0 % y este bloque 2 % de 10 %';

    assert.equal(res.status, 0);
    assert.equal(res.resultado.correcciones, 1);
    assert.equal(res.llamadas.length, 0);
    assert.equal(res.llamadasClaude.length, 4);
    assert.deepEqual(res.llamadasClaude.map((l) => valorFlag(l.argv, '--model')), ['opus', 'sonnet', 'opus', 'sonnet']);
    assert.ok(res.stderr.includes(`uso el par de respaldo: ${motivo}\n`));
    assert.deepEqual(res.resultado.modelos, MODELOS_RESPALDO);
    assert.equal(res.resultado.parUsado, 'respaldo');
    assert.deepEqual(Object.keys(res.resultado.presupuestoGemini), [
      'presupuestoDia',
      'gastadoHoy',
      'reservado',
      'costoEstimado',
      'disponible',
      'motivo',
    ]);
    assert.equal(res.resultado.presupuestoGemini.motivo, motivo);
    casiIgual(res.resultado.presupuestoGemini.presupuestoDia, 0.1);
    assert.equal(fs.readFileSync(estado.ruta, 'utf8'), estado.texto);
  });

  test('R3. cuota de 5 h baja usa el respaldo sin esperar la renovacion', (t) => {
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO }, pasos: [] });
    const res = correrMixto(env, {
      claude: [pasoClaudeImpl(), pasoClaudeVerif()],
      usage: [bucketsUsage({ cinco: 0.05, resetCinco: '2099-01-01T00:00:00Z' })],
    });
    assert.equal(res.status, 0);
    assert.equal(res.llamadas.length, 0);
    assert.equal(res.resultado.parUsado, 'respaldo');
    assert.ok(res.stderr.includes('uso el par de respaldo: cuota de 5 h de Gemini en 5 % (minimo 10 %)\n'));
    assert.equal(res.stderr.includes('espero hasta'), false);
  });

  test('R3b. la minima de la cuota de 5 h para elegir el par es cuotaMinima, con el limite exacto', (t) => {
    const ciclo = { respaldo: RESPALDO, cuotaMinima: 0.3 };
    const bajo = crearEntorno(t, { ciclo, pasos: [] });
    const conRespaldo = correrMixto(bajo, {
      claude: [pasoClaudeImpl(), pasoClaudeVerif()],
      usage: [bucketsUsage({ cinco: 0.299 })],
    });
    assert.equal(conRespaldo.resultado.parUsado, 'respaldo');
    assert.equal(
      conRespaldo.resultado.presupuestoGemini.motivo,
      'cuota de 5 h de Gemini en 29.9 % (minimo 30 %)',
    );

    const justo = crearEntorno(t, { ciclo, pasos: pasosAgyOk() });
    const conPrincipal = correrMixto(justo, { usage: [bucketsUsage({ cinco: 0.3 })] });
    assert.equal(conPrincipal.status, 0);
    assert.equal(conPrincipal.resultado.parUsado, 'principal');
    assert.equal(conPrincipal.llamadas.length, 2);
  });

  test('R4. cuota semanal dentro de reservaRevision usa el respaldo en vez de escalar SIN_CUOTA', (t) => {
    const casos = [
      [{}, 0.05, 'cuota semanal de Gemini en 5 %, dentro de la reserva de 15 % para revisar PR'],
      [{ reservaRevision: 0.3 }, 0.3, 'cuota semanal de Gemini en 30 %, dentro de la reserva de 30 % para revisar PR'],
    ];
    for (const [extra, semanal, motivo] of casos) {
      const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO, ...extra }, pasos: [] });
      const res = correrMixto(env, {
        claude: [pasoClaudeImpl(), pasoClaudeVerif()],
        usage: [bucketsUsage({ semanal, resetSemanal: RESET })],
        extraEnv: envAhora(),
      });
      assert.equal(res.status, 0, motivo);
      assert.equal(res.llamadas.length, 0);
      assert.equal(res.resultado.presupuestoGemini.motivo, motivo);
    }
  });

  test('R5. con presupuesto disponible corre el principal y guarda el estado, tambien sobre un JSON roto', (t) => {
    for (const previo of [null, '{roto', '{"fecha":"2026-12-03"}']) {
      const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO }, pasos: pasosAgyOk() });
      if (previo !== null) sembrarEstado(env.raiz, previo);
      const res = correrMixto(env, {
        usage: [bucketsUsage({ semanal: 0.55, resetSemanal: RESET })],
        extraEnv: envAhora(),
      });
      assert.equal(res.status, 0);
      assert.equal(res.llamadas.length, 2);
      assert.equal(res.llamadasClaude.length, 0);
      assert.equal(res.resultado.parUsado, 'principal');
      assert.deepEqual(res.resultado.modelos, MODELOS_PRINCIPAL);
      assert.equal(
        res.resultado.presupuestoGemini.motivo,
        'presupuesto diario de Gemini: gastado hoy 0 %, reservado 0 % y este bloque 2 % de 10 %',
      );
      assert.deepEqual(JSON.parse(fs.readFileSync(rutaEstadoPrueba(env.raiz), 'utf8')), estadoDe());
    }
  });

  test('R6. un estado que no se puede escribir no detiene el bloque', (t) => {
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO }, pasos: pasosAgyOk() });
    fs.mkdirSync(rutaEstadoPrueba(env.raiz), { recursive: true });
    const res = correrMixto(env);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.ok(res.stderr.includes('no se pudo guardar el estado de la cuota en '));
    assert.deepEqual(fs.readdirSync(path.join(env.raiz, 'estado')), ['cuota-gemini.json']);
  });

  test('R7. si agy usage falla corre el principal, lo dice en el log y no evalua', (t) => {
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO }, pasos: pasosAgyOk() });
    const res = correrMixto(env, { usage: [{ fallar: true }] });
    assert.equal(res.status, 0);
    assert.equal(res.llamadas.length, 2);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.equal(res.resultado.presupuestoGemini, null);
    assert.ok(
      res.stderr.includes(
        'presupuesto de Gemini: no se pudo leer la cuota (agy usage termino con codigo 1); uso el par principal\n',
      ),
    );
    assert.equal(fs.existsSync(rutaEstadoPrueba(env.raiz)), false);
  });

  test('R8. con un principal sin agy el respaldo se ignora y no se evalua nada', (t) => {
    const principal = { implementador: { motor: 'claude', modelo: 'haiku' }, verificador: VERIF_CLAUDE };
    const env = crearEntorno(t, { ciclo: { ...principal, respaldo: RESPALDO } });
    const res = correrMixto(env, { claude: [pasoClaudeImpl(), pasoClaudeVerif()] });
    assert.equal(res.status, 0);
    assert.equal(res.llamadasUsage.length, 0);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.equal(res.resultado.presupuestoGemini, null);
    assert.equal(valorFlag(res.llamadasClaude[0].argv, '--model'), 'haiku');
    assert.equal(fs.existsSync(rutaEstadoPrueba(env.raiz)), false);
  });

  test('R9. el principal elegido no cambia y la cuota semanal baja en la correccion escala SIN_CUOTA', (t) => {
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falla C2' }],
    });
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO }, pasos: [pasoImpl(), pasoVerifAgy(r0)] });
    const res = correrMixto(env, {
      usage: [
        bucketsUsage({ semanal: 0.55, resetSemanal: RESET }),
        bucketsUsage({ semanal: 0.55, resetSemanal: RESET }),
        bucketsUsage({ semanal: 0.05, resetSemanal: RESET }),
      ],
      extraEnv: envAhora(),
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(res.resultado.motivo, `cuota semanal de Gemini Models en 5 % (minimo 10 %); se renueva ${RESET}`);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.equal(res.llamadas.length, 2);
    assert.equal(res.llamadasClaude.length, 0);
  });
});

describe('Modo --presupuesto', () => {
  function crearPresupuesto(t, usage) {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-presupuesto-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const usagePath = path.join(raiz, 'usage.json');
    fs.writeFileSync(usagePath, JSON.stringify(usage), 'utf8');
    const correr = (args = [], ahoraMs = AHORA) => {
      const res = spawnSync(process.execPath, [RUTA_CICLO, '--presupuesto', ...args], {
        encoding: 'utf8',
        windowsHide: true,
        env: {
          ...process.env,
          CICLO_AGY: RUTA_AGY_FALSO,
          AGY_FALSO_ESCENARIO: path.join(raiz, 'escenario.json'),
          AGY_FALSO_USAGE: usagePath,
          CICLO_ESTADO_CUOTA: rutaEstadoPrueba(raiz),
          CICLO_CUPO_NAN: path.join(raiz, 'sin-cupo-nan.json'),
          ...envAhora(ahoraMs),
        },
      });
      return { status: res.status, salida: JSON.parse(res.stdout) };
    };
    return { raiz, usagePath, correr };
  }

  test('B1. --presupuesto imprime los campos, usa la reserva 0.15 y conserva el estado del dia', (t) => {
    const env = crearPresupuesto(t, [
      bucketsUsage({ semanal: 0.55, cinco: 0.8, resetSemanal: RESET }),
      bucketsUsage({ semanal: 0.45, cinco: 0.8, resetSemanal: RESET }),
    ]);
    const primera = env.correr();
    assert.equal(primera.status, 0);
    assert.deepEqual(Object.keys(primera.salida), [
      'semanal',
      'cincoHoras',
      'reset',
      'reserva',
      'costoEstimado',
      'presupuestoDia',
      'gastadoHoy',
      'reservado',
      'bloquesEnCurso',
      'disponible',
      'usarRespaldo',
      'motivo',
      'cupoNan',
    ]);
    assert.deepEqual(
      [primera.salida.semanal, primera.salida.cincoHoras, primera.salida.reset, primera.salida.reserva],
      [0.55, 0.8, RESET, 0.15],
    );
    assert.equal(primera.salida.usarRespaldo, false);

    const segunda = env.correr();
    assert.equal(segunda.salida.usarRespaldo, true);
    assert.equal(
      segunda.salida.motivo,
      'presupuesto diario de Gemini agotado: gastado hoy 10 %, reservado 0 % y este bloque 2 % de 10 %',
    );
    assert.deepEqual(JSON.parse(fs.readFileSync(rutaEstadoPrueba(env.raiz), 'utf8')), estadoDe());

    // Al dia siguiente (segun CICLO_AHORA_MS) el estado empieza de nuevo.
    const manana = env.correr([], AHORA + DIA_MS);
    assert.equal(manana.salida.gastadoHoy, 0);
    assert.equal(JSON.parse(fs.readFileSync(rutaEstadoPrueba(env.raiz), 'utf8')).fecha, '2026-12-04');
  });

  test('B2. --presupuesto aplica la reserva dada y la minima 0.1 de la cuota de 5 h', (t) => {
    const env = crearPresupuesto(t, [
      bucketsUsage({ semanal: 0.55, resetSemanal: RESET }),
      bucketsUsage({ semanal: 0.55, cinco: 0.099, resetSemanal: RESET }),
    ]);
    const conReserva = env.correr(['--reserva', '0.55']);
    assert.equal(conReserva.status, 0);
    assert.equal(conReserva.salida.reserva, 0.55);
    assert.equal(
      conReserva.salida.motivo,
      'cuota semanal de Gemini en 55 %, dentro de la reserva de 55 % para revisar PR',
    );
    assert.equal(env.correr().salida.motivo, 'cuota de 5 h de Gemini en 9.9 % (minimo 10 %)');
  });

  test('B3. --presupuesto sale con 1 y el motivo si agy usage falla', (t) => {
    const env = crearPresupuesto(t, [{ fallar: true }]);
    const res = env.correr();
    assert.equal(res.status, 1);
    assert.deepEqual(Object.keys(res.salida), ['error', 'cupoNan']);
    assert.equal(res.salida.error, 'agy usage termino con codigo 1');
    assert.deepEqual(Object.keys(res.salida.cupoNan), ['error']);
    assert.equal(fs.existsSync(rutaEstadoPrueba(env.raiz)), false);
  });

  test('B4. --presupuesto con reserva invalida sale con 2 sin consultar agy', (t) => {
    const env = crearPresupuesto(t, [bucketsUsage()]);
    for (const args of [['--reserva', '0'], ['--reserva', '1'], ['--reserva', 'abc'], ['--reserva']]) {
      const res = env.correr(args);
      assert.equal(res.status, 2, args.join(' '));
      assert.deepEqual(res.salida, { error: 'configuracion: reservaRevision debe ser un numero > 0 y < 1' });
    }
    const raro = env.correr(['--reserva=0.2']);
    assert.equal(raro.status, 2);
    assert.deepEqual(raro.salida, { error: 'configuracion: argumento no reconocido: --reserva=0.2' });
    assert.equal(fs.existsSync(`${env.usagePath}.n`), false);
  });
});

// ---------------------------------------------------------------------------
// Reservas concurrentes y candado del presupuesto de Gemini
// ---------------------------------------------------------------------------

function obtenerPidMuerto() {
  const proc = spawnSync(process.execPath, ['-e', ''], { windowsHide: true });
  assert.ok(Number.isInteger(proc.pid) && proc.pid > 0);
  assert.throws(() => process.kill(proc.pid, 0), { code: 'ESRCH' });
  return proc.pid;
}

function ejecutarCicloAsync(bloqueDir, escenarioPath, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [RUTA_CICLO, bloqueDir], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        CICLO_AGY: RUTA_AGY_FALSO,
        CICLO_CLAUDE: RUTA_CLAUDE_FALSO,
        AGY_FALSO_ESCENARIO: escenarioPath,
        CICLO_PROCESOS_CMD: 'ninguno',
        CICLO_CUPO_NAN: path.join(path.dirname(escenarioPath), 'sin-cupo-nan.json'),
        CICLO_AGY_CONVERSACIONES: raizAgyDePrueba(escenarioPath),
        ...extraEnv,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (status) => {
      const resultadoPath = path.join(bloqueDir, 'resultado.json');
      const resultado = fs.existsSync(resultadoPath)
        ? JSON.parse(fs.readFileSync(resultadoPath, 'utf8'))
        : null;
      resolve({ status, stdout, stderr, resultado });
    });
  });
}

describe('Reservas y candado del presupuesto de Gemini', () => {
  test('Q1. costoEstimadoBloque invalido sale con codigo 2 y motivo exacto; 0.001 y 0.999 se aceptan', (t) => {
    const motivoCosto = 'configuracion: costoEstimadoBloque debe ser un numero > 0 y < 1';
    for (const valor of [0, 1, -0.1, '0.02', null]) {
      const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO, costoEstimadoBloque: valor }, pasos: [] });
      const res = correrMixto(env);
      assert.equal(res.status, 2, String(valor));
      assert.equal(res.resultado.estado, 'ERROR');
      assert.equal(res.resultado.codigo, 'CONFIGURACION');
      assert.equal(res.resultado.motivo, motivoCosto);
      assert.equal(res.llamadas.length + res.llamadasClaude.length + res.llamadasUsage.length, 0);
    }

    // 0.001 valido -> cabe en presupuesto 0.1 -> principal
    const envMin = crearEntorno(t, {
      ciclo: { respaldo: RESPALDO, costoEstimadoBloque: 0.001 },
      pasos: pasosAgyOk(),
    });
    const rMin = correrMixto(envMin, {
      usage: [bucketsUsage({ semanal: 0.55, resetSemanal: RESET })],
      extraEnv: envAhora(),
    });
    assert.equal(rMin.status, 0, rMin.stderr);
    assert.equal(rMin.resultado.parUsado, 'principal');
    assert.equal(rMin.resultado.presupuestoGemini.costoEstimado, 0.001);
    assert.equal(
      rMin.resultado.presupuestoGemini.motivo,
      'presupuesto diario de Gemini: gastado hoy 0 %, reservado 0 % y este bloque 0.1 % de 10 %',
    );

    // 0.999 valido -> supera presupuesto 0.1 -> respaldo
    const envMax = crearEntorno(t, {
      ciclo: { respaldo: RESPALDO, costoEstimadoBloque: 0.999 },
      pasos: [],
    });
    const rMax = correrMixto(envMax, {
      claude: [pasoClaudeImpl(), pasoClaudeVerif()],
      usage: [bucketsUsage({ semanal: 0.55, resetSemanal: RESET })],
      extraEnv: envAhora(),
    });
    assert.equal(rMax.status, 0, rMax.stderr);
    assert.equal(rMax.resultado.parUsado, 'respaldo');
    assert.equal(rMax.resultado.presupuestoGemini.costoEstimado, 0.999);
    assert.equal(
      rMax.resultado.presupuestoGemini.motivo,
      'presupuesto diario de Gemini agotado: gastado hoy 0 %, reservado 0 % y este bloque 99.9 % de 10 %',
    );
  });

  test('Q2. limpiarReservas descarta vencidas (> 24 h exactas), procesos muertos y entradas mal formadas', () => {
    assert.deepEqual(limpiarReservas(undefined, AHORA), { activas: [], cambio: false });
    assert.deepEqual(limpiarReservas('basura', AHORA), { activas: [], cambio: true });

    const vivaExacta = { bloque: '/b/exacta', pid: 100, inicioMs: AHORA - DIA_MS, fraccion: 0.02 };
    const vencida1ms = { bloque: '/b/vencida', pid: 101, inicioMs: AHORA - DIA_MS - 1, fraccion: 0.02 };
    const muerta = { bloque: '/b/muerta', pid: 102, inicioMs: AHORA, fraccion: 0.02 };
    const malFormadas = [
      null,
      {},
      { bloque: '', pid: 100, inicioMs: AHORA, fraccion: 0.02 },
      { bloque: '/b/x', pid: 0, inicioMs: AHORA, fraccion: 0.02 },
      { bloque: '/b/x', pid: 100, inicioMs: 'hoy', fraccion: 0.02 },
      { bloque: '/b/x', pid: 100, inicioMs: AHORA, fraccion: 0 },
      { bloque: '/b/x', pid: 100, inicioMs: AHORA, fraccion: 1 },
    ];

    const res = limpiarReservas(
      [vivaExacta, vencida1ms, muerta, ...malFormadas],
      AHORA,
      (pid) => pid === 100 || pid === 101,
    );
    assert.equal(res.cambio, true);
    assert.deepEqual(res.activas, [vivaExacta]);

    const sinCambio = limpiarReservas([vivaExacta], AHORA, () => true);
    assert.equal(sinCambio.cambio, false);
    assert.deepEqual(sinCambio.activas, [vivaExacta]);
  });

  test('Q3. ciclo descarta reservas vencidas/muertas/mal formadas y suma las activas conservandolas', (t) => {
    const pidMuerto = obtenerPidMuerto();

    // 1. Solo vencidas, muertas y mal formadas -> descartadas, reservado 0, corre principal y limpia estado
    const envLimpiar = crearEntorno(t, { ciclo: { respaldo: RESPALDO }, pasos: pasosAgyOk() });
    sembrarEstado(envLimpiar.raiz, {
      ...estadoDe(),
      reservas: [
        { bloque: '/otro/muerto', pid: pidMuerto, inicioMs: AHORA, fraccion: 0.09 },
        { bloque: '/otro/viejo', pid: process.pid, inicioMs: AHORA - DIA_MS - 1, fraccion: 0.09 },
        { bloque: 123, pid: 'no' },
      ],
    });
    const rLimpiar = correrMixto(envLimpiar, {
      usage: [bucketsUsage({ semanal: 0.55, resetSemanal: RESET })],
      extraEnv: envAhora(),
    });
    assert.equal(rLimpiar.status, 0, rLimpiar.stderr);
    assert.equal(rLimpiar.resultado.parUsado, 'principal');
    assert.equal(rLimpiar.resultado.presupuestoGemini.reservado, 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(rutaEstadoPrueba(envLimpiar.raiz), 'utf8')), estadoDe());

    // 2. Reserva activa que agota presupuesto -> respaldo, no reserva y conserva la reserva ajena
    const reservaAjena = { bloque: '/otro/en-curso', pid: process.pid, inicioMs: AHORA, fraccion: 0.08 };
    const envRespaldo = crearEntorno(t, { ciclo: { respaldo: RESPALDO }, pasos: [] });
    const sembrado = sembrarEstado(envRespaldo.raiz, { ...estadoDe(), reservas: [reservaAjena] });
    const rResp = correrMixto(envRespaldo, {
      claude: [pasoClaudeImpl(), pasoClaudeVerif()],
      usage: [bucketsUsage({ semanal: 0.55, resetSemanal: RESET })],
      extraEnv: envAhora(),
    });
    assert.equal(rResp.status, 0, rResp.stderr);
    assert.equal(rResp.resultado.parUsado, 'respaldo');
    assert.equal(rResp.resultado.presupuestoGemini.reservado, 0.08);
    assert.equal(rResp.resultado.presupuestoGemini.costoEstimado, 0.02);
    assert.equal(
      rResp.resultado.presupuestoGemini.motivo,
      'presupuesto diario de Gemini agotado: gastado hoy 0 %, reservado 8 % y este bloque 2 % de 10 %',
    );
    assert.equal(fs.readFileSync(sembrado.ruta, 'utf8'), sembrado.texto);

    // 3. Reserva activa que deja espacio -> principal, suma reservado y al cerrar solo quita su propia reserva
    const reservaChica = { bloque: '/otro/chico', pid: process.pid, inicioMs: AHORA, fraccion: 0.03 };
    const envCabe = crearEntorno(t, { ciclo: { respaldo: RESPALDO }, pasos: pasosAgyOk() });
    sembrarEstado(envCabe.raiz, { ...estadoDe(), reservas: [reservaChica] });
    const rCabe = correrMixto(envCabe, {
      usage: [bucketsUsage({ semanal: 0.55, resetSemanal: RESET })],
      extraEnv: envAhora(),
    });
    assert.equal(rCabe.status, 0, rCabe.stderr);
    assert.equal(rCabe.resultado.parUsado, 'principal');
    assert.equal(rCabe.resultado.presupuestoGemini.reservado, 0.03);
    assert.equal(
      rCabe.resultado.presupuestoGemini.motivo,
      'presupuesto diario de Gemini: gastado hoy 0 %, reservado 3 % y este bloque 2 % de 10 %',
    );
    assert.deepEqual(JSON.parse(fs.readFileSync(rutaEstadoPrueba(envCabe.raiz), 'utf8')), {
      ...estadoDe(),
      reservas: [reservaChica],
    });
  });

  test('Q4. conCandadoEstado reintenta, borra candado abandonado (> 10 s) y suelta siempre en finally', async (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-lock-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const estado = path.join(tmp, 'cuota.json');
    const candado = `${estado}.lock`;

    // 1. Reintenta cada 50 ms hasta que el candado se libera
    fs.writeFileSync(candado, 'ajeno', 'utf8');
    setTimeout(() => {
      fs.rmSync(candado, { force: true });
    }, 120);
    const rEspera = await conCandadoEstado(estado, () => 'entro', { esperaMaxMs: 2000 });
    assert.deepEqual(rEspera, { tomado: true, valor: 'entro' });
    assert.equal(fs.existsSync(candado), false);

    // 2. Candado fresco (<= 10 s) no se borra y expira al vencer esperaMaxMs
    fs.writeFileSync(candado, 'fresco', 'utf8');
    const rFresco = await conCandadoEstado(estado, () => 'no-entra', { esperaMaxMs: 150 });
    assert.deepEqual(rFresco, { tomado: false, valor: undefined });
    assert.equal(fs.existsSync(candado), true);

    // 3. Candado abandonado (> 10 s) se borra y se adquiere de inmediato
    const hace11s = new Date(Date.now() - 11000);
    fs.utimesSync(candado, hace11s, hace11s);
    const rAbandonado = await conCandadoEstado(estado, () => 'recuperado', { esperaMaxMs: 1000 });
    assert.deepEqual(rAbandonado, { tomado: true, valor: 'recuperado' });
    assert.equal(fs.existsSync(candado), false);

    // 4. Error dentro de la funcion igual suelta el candado en finally
    await assert.rejects(
      () =>
        conCandadoEstado(estado, () => {
          assert.equal(fs.existsSync(candado), true);
          throw new Error('fallo-en-candado');
        }),
      { message: 'fallo-en-candado' },
    );
    assert.equal(fs.existsSync(candado), false);
  });

  test('Q5. si no logra tomar el candado evalua sin reservas, no toca el estado y lo anota en el log', (t) => {
    const env = crearEntorno(t, { ciclo: { respaldo: RESPALDO }, pasos: pasosAgyOk() });
    const reservaAjena = { bloque: '/otro/en-curso', pid: process.pid, inicioMs: AHORA, fraccion: 0.09 };
    const sembrado = sembrarEstado(env.raiz, { ...estadoDe(), reservas: [reservaAjena] });
    fs.writeFileSync(`${sembrado.ruta}.lock`, 'ocupado', 'utf8');

    const res = correrMixto(env, {
      usage: [bucketsUsage({ semanal: 0.55, resetSemanal: RESET })],
      extraEnv: { ...envAhora(), CICLO_CANDADO_ESPERA_MS: '150' },
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.equal(res.resultado.presupuestoGemini.reservado, 0);
    assert.equal(
      res.resultado.presupuestoGemini.motivo,
      'presupuesto diario de Gemini: gastado hoy 0 %, reservado 0 % y este bloque 2 % de 10 %',
    );
    assert.ok(
      res.stderr.includes('presupuesto de Gemini: no se pudo tomar el candado del estado; evaluo sin reservas\n'),
    );
    assert.equal(fs.readFileSync(sembrado.ruta, 'utf8'), sembrado.texto);
  });

  test('Q6. quita su reserva al terminar por APROBADO, ESCALADO y ERROR_INTERNO, y no falla si no puede quitarla', (t) => {
    // 1. ESCALADO (FUERA_DE_PERMITIDOS)
    const envEsc = crearEntorno(t, {
      ciclo: { respaldo: RESPALDO },
      pasos: [{ escribir: { 'otro/ilegal.js': 'no' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } }],
    });
    const rEsc = correrMixto(envEsc, {
      usage: [bucketsUsage({ semanal: 0.55, resetSemanal: RESET })],
      extraEnv: envAhora(),
    });
    assert.equal(rEsc.status, 1);
    assert.equal(rEsc.resultado.codigo, 'FUERA_DE_PERMITIDOS');
    assert.equal(rEsc.resultado.parUsado, 'principal');
    assert.deepEqual(JSON.parse(fs.readFileSync(rutaEstadoPrueba(envEsc.raiz), 'utf8')), estadoDe());

    // 2. ESCALADO (NO_CONVERGE)
    const envNoConv = crearEntorno(t, {
      ciclo: { respaldo: RESPALDO, maxCorrecciones: 0 },
      pasos: [
        pasoImpl(),
        pasoVerifAgy(
          hacerVeredicto('CAMBIOS', {
            hallazgos: [{ archivo: 'src/app.js', criterio: 'C1', bloqueante: true, descripcion: 'Falla' }],
          }),
        ),
      ],
    });
    const rNoConv = correrMixto(envNoConv, {
      usage: [bucketsUsage({ semanal: 0.55, resetSemanal: RESET })],
      extraEnv: envAhora(),
    });
    assert.equal(rNoConv.status, 1);
    assert.equal(rNoConv.resultado.codigo, 'NO_CONVERGE');
    assert.deepEqual(JSON.parse(fs.readFileSync(rutaEstadoPrueba(envNoConv.raiz), 'utf8')), estadoDe());

    // 3. ERROR_INTERNO (borra .git)
    const envErr = crearEntorno(t, {
      ciclo: { respaldo: RESPALDO },
      pasos: [{ escribir: { 'src/app.js': 'v0' }, borrarRecursivo: ['.git'], salida: { conversation_id: 'ci', status: 'SUCCESS' } }],
    });
    const rErr = correrMixto(envErr, {
      usage: [bucketsUsage({ semanal: 0.55, resetSemanal: RESET })],
      extraEnv: envAhora(),
    });
    assert.equal(rErr.status, 1);
    assert.equal(rErr.resultado.codigo, 'ERROR_INTERNO');
    assert.deepEqual(JSON.parse(fs.readFileSync(rutaEstadoPrueba(envErr.raiz), 'utf8')), estadoDe());

    // 4. Falla al quitar la reserva (candado trabado al cierre): lo anota en el log y mantiene APROBADO
    const envFalloQuitar = crearEntorno(t, {
      ciclo: { respaldo: RESPALDO },
      pasos: [],
    });
    const rutaCandado = `${rutaEstadoPrueba(envFalloQuitar.raiz)}.lock`;
    fs.writeFileSync(
      envFalloQuitar.escenario,
      JSON.stringify([
        {
          escribir: { 'src/app.js': 'ok\n', [rutaCandado]: 'trabado-al-cerrar' },
          salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
        },
        pasoVerifAgy(hacerVeredicto('APROBADO')),
      ]),
      'utf8',
    );
    const rFalloQuitar = correrMixto(envFalloQuitar, {
      usage: [bucketsUsage({ semanal: 0.55, resetSemanal: RESET })],
      extraEnv: { ...envAhora(), CICLO_CANDADO_ESPERA_MS: '150' },
    });
    assert.equal(rFalloQuitar.status, 0, rFalloQuitar.stderr);
    assert.equal(rFalloQuitar.resultado.estado, 'APROBADO');
    assert.ok(rFalloQuitar.stderr.includes('no se pudo quitar la reserva del estado de la cuota'));
    const estadoConReserva = JSON.parse(fs.readFileSync(rutaEstadoPrueba(envFalloQuitar.raiz), 'utf8'));
    assert.equal(estadoConReserva.reservas.length, 1);
    assert.deepEqual(Object.keys(estadoConReserva.reservas[0]), ['bloque', 'pid', 'inicioMs', 'fraccion']);
    assert.equal(estadoConReserva.reservas[0].bloque, envFalloQuitar.bloque);
    assert.equal(Number.isInteger(estadoConReserva.reservas[0].pid) && estadoConReserva.reservas[0].pid > 0, true);
    assert.equal(estadoConReserva.reservas[0].inicioMs, AHORA);
    assert.equal(estadoConReserva.reservas[0].fraccion, 0.02);
  });

  test('Q7. dos ciclos concurrentes compiten por presupuesto para uno solo: uno principal, otro respaldo, sin reservas al final (x3)', async (t) => {
    const reset6Dias = new Date(AHORA + 6 * DIA_MS).toISOString();

    for (let intento = 0; intento < 3; intento += 1) {
      const raizCompartida = fs.mkdtempSync(path.join(os.tmpdir(), `ciclo-conc-${intento}-`));
      t.after(() => fs.rmSync(raizCompartida, { recursive: true, force: true }));
      const estadoCompartido = path.join(raizCompartida, 'cuota-gemini.json');

      const prepararBloque = (nombre) => {
        const env = crearEntorno(t, {
          bloqueNombre: nombre,
          ciclo: {
            respaldo: RESPALDO,
            reservaRevision: 0.15,
            costoEstimadoBloque: 0.03,
          },
          pasos: pasosAgyOk(),
        });
        const claudePath = path.join(env.raiz, 'claude.json');
        fs.writeFileSync(claudePath, JSON.stringify([pasoClaudeImpl(), pasoClaudeVerif()]), 'utf8');
        const usagePath = path.join(env.raiz, 'usage.json');
        fs.writeFileSync(usagePath, JSON.stringify([bucketsUsage({ semanal: 0.45, resetSemanal: reset6Dias })]), 'utf8');
        return { env, claudePath, usagePath };
      };

      const a = prepararBloque(`bloque-a-${intento}`);
      const b = prepararBloque(`bloque-b-${intento}`);

      const lanzar = ({ env, claudePath, usagePath }) =>
        ejecutarCicloAsync(env.bloque, env.escenario, {
          CLAUDE_FALSO_ESCENARIO: claudePath,
          AGY_FALSO_USAGE: usagePath,
          CICLO_ESTADO_CUOTA: estadoCompartido,
          AGY_FALSO_RETRASO_MS: '1200',
          ...envAhora(),
        });

      const [resA, resB] = await Promise.all([lanzar(a), lanzar(b)]);
      assert.equal(resA.status, 0, `intento ${intento} A: ${resA.stderr}`);
      assert.equal(resB.status, 0, `intento ${intento} B: ${resB.stderr}`);

      const resultados = [resA.resultado, resB.resultado];
      const principales = resultados.filter((r) => r.parUsado === 'principal');
      const respaldos = resultados.filter((r) => r.parUsado === 'respaldo');
      assert.equal(principales.length, 1, `intento ${intento}: debe haber exactamente 1 principal`);
      assert.equal(respaldos.length, 1, `intento ${intento}: debe haber exactamente 1 respaldo`);

      assert.equal(principales[0].presupuestoGemini.reservado, 0);
      assert.equal(principales[0].presupuestoGemini.costoEstimado, 0.03);
      assert.equal(
        principales[0].presupuestoGemini.motivo,
        'presupuesto diario de Gemini: gastado hoy 0 %, reservado 0 % y este bloque 3 % de 5 %',
      );

      assert.equal(respaldos[0].presupuestoGemini.reservado, 0.03);
      assert.equal(respaldos[0].presupuestoGemini.costoEstimado, 0.03);
      assert.equal(
        respaldos[0].presupuestoGemini.motivo,
        'presupuesto diario de Gemini agotado: gastado hoy 0 %, reservado 3 % y este bloque 3 % de 5 %',
      );

      const estadoFinal = JSON.parse(fs.readFileSync(estadoCompartido, 'utf8'));
      assert.equal(estadoFinal.reservas, undefined);
      assert.equal(fs.existsSync(`${estadoCompartido}.lock`), false);
    }
  });

  test('Q8. tres ciclos en serie evaluan cada uno con reservado 0 y no dejan reservas', (t) => {
    const reset6Dias = new Date(AHORA + 6 * DIA_MS).toISOString();
    const raizCompartida = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-serie-'));
    t.after(() => fs.rmSync(raizCompartida, { recursive: true, force: true }));
    const estadoCompartido = path.join(raizCompartida, 'cuota-gemini.json');

    for (let i = 0; i < 3; i += 1) {
      const env = crearEntorno(t, {
        bloqueNombre: `serie-${i}`,
        ciclo: { respaldo: RESPALDO, reservaRevision: 0.15, costoEstimadoBloque: 0.03 },
        pasos: pasosAgyOk(),
      });
      const res = correrMixto(env, {
        usage: [bucketsUsage({ semanal: 0.45, resetSemanal: reset6Dias })],
        extraEnv: { ...envAhora(), CICLO_ESTADO_CUOTA: estadoCompartido },
      });
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.resultado.parUsado, 'principal');
      assert.equal(res.resultado.presupuestoGemini.reservado, 0);
      assert.equal(res.resultado.presupuestoGemini.costoEstimado, 0.03);
      assert.equal(
        res.resultado.presupuestoGemini.motivo,
        'presupuesto diario de Gemini: gastado hoy 0 %, reservado 0 % y este bloque 3 % de 5 %',
      );
      const estado = JSON.parse(fs.readFileSync(estadoCompartido, 'utf8'));
      assert.equal(estado.reservas, undefined);
    }
  });

  test('Q9. --presupuesto con --costo descarta reservas vencidas, informa bloquesEnCurso y valida --costo', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-pres-costo-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const usagePath = path.join(raiz, 'usage.json');
    fs.writeFileSync(usagePath, JSON.stringify([bucketsUsage({ semanal: 0.55, cinco: 0.8, resetSemanal: RESET })]), 'utf8');
    const estadoPath = rutaEstadoPrueba(raiz);
    const pidMuerto = obtenerPidMuerto();
    const activa = { bloque: '/b/activo', pid: process.pid, inicioMs: AHORA, fraccion: 0.03 };
    sembrarEstado(raiz, {
      ...estadoDe(),
      reservas: [
        activa,
        { bloque: '/b/muerto', pid: pidMuerto, inicioMs: AHORA, fraccion: 0.04 },
        { bloque: '/b/vencido', pid: process.pid, inicioMs: AHORA - DIA_MS - 1, fraccion: 0.04 },
      ],
    });

    const correrPres = (args) => {
      const res = spawnSync(process.execPath, [RUTA_CICLO, '--presupuesto', ...args], {
        encoding: 'utf8',
        windowsHide: true,
        env: {
          ...process.env,
          CICLO_AGY: RUTA_AGY_FALSO,
          AGY_FALSO_ESCENARIO: path.join(raiz, 'escenario.json'),
          AGY_FALSO_USAGE: usagePath,
          CICLO_ESTADO_CUOTA: estadoPath,
          CICLO_CUPO_NAN: path.join(raiz, 'sin-cupo-nan.json'),
          ...envAhora(),
        },
      });
      return { status: res.status, salida: JSON.parse(res.stdout), stderr: res.stderr };
    };

    // Limite exacto: reservado 0.03 + costo 0.07 = 0.10 == presupuestoDia -> usarRespaldo true
    const agotado = correrPres(['--costo', '0.07']);
    assert.equal(agotado.status, 0, agotado.stderr);
    assert.deepEqual(Object.keys(agotado.salida), [
      'semanal',
      'cincoHoras',
      'reset',
      'reserva',
      'costoEstimado',
      'presupuestoDia',
      'gastadoHoy',
      'reservado',
      'bloquesEnCurso',
      'disponible',
      'usarRespaldo',
      'motivo',
      'cupoNan',
    ]);
    assert.equal(agotado.salida.costoEstimado, 0.07);
    assert.equal(agotado.salida.reservado, 0.03);
    assert.equal(agotado.salida.bloquesEnCurso, 1);
    assert.equal(agotado.salida.usarRespaldo, true);
    assert.equal(
      agotado.salida.motivo,
      'presupuesto diario de Gemini agotado: gastado hoy 0 %, reservado 3 % y este bloque 7 % de 10 %',
    );
    // Descarto las dos vencidas y no agrego ninguna reserva nueva
    assert.deepEqual(JSON.parse(fs.readFileSync(estadoPath, 'utf8')), { ...estadoDe(), reservas: [activa] });

    // Una milesima por debajo: 0.03 + 0.069 = 0.099 < 0.10 -> usarRespaldo false
    const cabe = correrPres(['--costo', '0.069']);
    assert.equal(cabe.status, 0, cabe.stderr);
    assert.equal(cabe.salida.usarRespaldo, false);
    assert.equal(
      cabe.salida.motivo,
      'presupuesto diario de Gemini: gastado hoy 0 %, reservado 3 % y este bloque 6.9 % de 10 %',
    );

    // --costo invalido sale con 2 y motivo exacto sin llamar a agy
    const llamadasAntes = fs.readFileSync(`${usagePath}.n`, 'utf8');
    for (const args of [['--costo', '0'], ['--costo', '1'], ['--costo', '-0.1'], ['--costo', 'abc'], ['--costo']]) {
      const inv = correrPres(args);
      assert.equal(inv.status, 2, args.join(' '));
      assert.deepEqual(inv.salida, { error: 'configuracion: costoEstimadoBloque debe ser un numero > 0 y < 1' });
    }
    assert.equal(fs.readFileSync(`${usagePath}.n`, 'utf8'), llamadasAntes);
  });

  test('Q10. sin respaldo y con agy registra el aviso y sigue como hoy; sin agy no lo registra', (t) => {
    const envAgy = crearEntorno(t, { pasos: pasosAgyOk() });
    const resAgy = correrMixto(envAgy);
    assert.equal(resAgy.status, 0, resAgy.stderr);
    assert.equal(resAgy.resultado.parUsado, 'principal');
    assert.equal(resAgy.resultado.presupuestoGemini, null);
    assert.ok(resAgy.stderr.includes('sin respaldo: este bloque no cuenta en el presupuesto diario de Gemini\n'));
    assert.equal(fs.existsSync(rutaEstadoPrueba(envAgy.raiz)), false);

    const envClaude = crearEntorno(t, {
      ciclo: { implementador: { motor: 'claude', modelo: 'opus' }, verificador: VERIF_CLAUDE },
    });
    const resClaude = correrMixto(envClaude, { claude: [pasoClaudeImpl(), pasoClaudeVerif()] });
    assert.equal(resClaude.status, 0, resClaude.stderr);
    assert.equal(resClaude.stderr.includes('sin respaldo: este bloque no cuenta en el presupuesto diario de Gemini'), false);
  });
});

// ---------------------------------------------------------------------------
// Permisos de agy por bloque (permisosAgy) y acciones negadas
// ---------------------------------------------------------------------------

const MOTIVO_PERMISOS_RUTA = 'configuracion: permisosAgy debe ser la ruta de un archivo JSON';
const MOTIVO_PERMISOS_ALLOW = 'configuracion: permisosAgy debe tener permissions.allow con al menos un texto';
const MOTIVO_PERMISOS_TOOL = 'configuracion: permisosAgy.toolPermission debe ser request-review o strict';
const USAGE_ARGV = ['usage', '--output-format', 'json'];
const ALLOW = ['command(node --test)', 'command(git status)', 'command(npm run lint)'];
const PERMISOS = { permissions: { allow: ALLOW } };
const AMBOS_AGY = { verificador: 'gemini-4-neon-high' };

function escribirPermisos(ruta, contenido = PERMISOS) {
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  fs.writeFileSync(ruta, typeof contenido === 'string' ? contenido : JSON.stringify(contenido), 'utf8');
  return ruta;
}

const rutaAjustes = (env) => path.join(env.bloque, 'logs', 'agy-settings.json');
// Regla de solo lectura que el script agrega solo al final de allow.
const lecturaBloque = (env) => `read_file(${env.bloque.split(path.sep).join('/')})`;
const leerAjustes = (env) => JSON.parse(fs.readFileSync(rutaAjustes(env), 'utf8'));

const veredictoFallaC2 = () =>
  hacerVeredicto('CAMBIOS', {
    criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
    hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falla C2' }],
  });
const veredictoC2Ok = () => hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C2: true }) });

const pasosConCorreccion = () => [
  pasoImpl('src/app.js', 'v0'),
  pasoVerifAgy(veredictoFallaC2()),
  pasoImpl('src/app.js', 'v1'),
  pasoVerifAgy(veredictoC2Ok()),
];

// Argumentos exactos que recibe agy en cada turno cuando el bloque no lleva permisosAgy.
function argvEsperados(env) {
  const prompts = [
    `[MODO EJECUTOR] Lee el archivo ${path.join(env.bloque, 'instruccion.md')} (UTF-8) y ejecuta al pie de la letra la instruccion completa que contiene. Ese archivo es tu unica tarea.`,
    `[MODO EJECUTOR] Lee el archivo ${path.join(env.bloque, 'verificacion.md')} (UTF-8) y ejecuta al pie de la letra la verificacion que contiene. Ese archivo es tu unica tarea.`,
    `[MODO EJECUTOR] El verificador encontro fallas en tu entrega. Lee el archivo ${path.join(env.bloque, 'hallazgos-r1.md')} (UTF-8) y corrige solo lo que dice. Termina con tu reporte corto.`,
    `[MODO EJECUTOR] El implementador corrigio los hallazgos de ${path.join(env.bloque, 'hallazgos-r1.md')}. Lee el archivo ${path.join(env.bloque, 'reverificacion-r1.md')} (UTF-8) y haz la nueva verificacion que pide. Ese archivo es tu unica tarea.`,
  ];
  const turno = (prompt, modelo, extra = []) => [
    '-p',
    prompt,
    '--model',
    modelo,
    '--mode',
    'accept-edits',
    '--output-format',
    'json',
    '--print-timeout',
    '60m',
    ...extra,
  ];
  return [
    turno(prompts[0], 'gemini-4-hydrogen-high'),
    turno(prompts[1], 'gemini-4-neon-high', ['--json-schema', RUTA_ESQUEMA]),
    turno(prompts[2], 'gemini-4-hydrogen-high', ['--conversation', 'ci-1']),
    turno(prompts[3], 'gemini-4-neon-high', ['--conversation', 'cv-1', '--json-schema', RUTA_ESQUEMA]),
  ];
}

// Quita el par --settings <ruta> tras comprobar que va exactamente una vez.
function sinAjustes(argv, ruta) {
  assert.equal(argv.filter((a) => a === '--settings').length, 1);
  const i = argv.indexOf('--settings');
  assert.equal(argv[i + 1], ruta);
  assert.equal(path.isAbsolute(argv[i + 1]), true);
  return [...argv.slice(0, i), ...argv.slice(i + 2)];
}

describe('Permisos de agy por bloque', () => {
  test('A1. sin permisosAgy los argumentos de agy, los archivos y el resultado son los de siempre', (t) => {
    const env = crearEntorno(t, { ciclo: AMBOS_AGY, pasos: pasosConCorreccion() });
    const res = correrMixto(env);

    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.correcciones, 1);
    assert.deepStrictEqual(res.llamadas.map((l) => l.argv), argvEsperados(env));
    assert.deepStrictEqual(res.llamadasUsage.map((l) => l.argv), Array(5).fill(USAGE_ARGV));
    assert.equal(res.resultado.permisosAgy, null);
    assert.deepStrictEqual(res.resultado.consumo.map((c) => c.accionesNegadas), [[], [], [], []]);
    assert.deepStrictEqual(fs.readdirSync(env.bloque).sort(), [
      'ciclo.json',
      'criterios.md',
      'hallazgos-r1.md',
      'instruccion.md',
      'logs',
      'resultado.json',
      'reverificacion-r1.md',
      'verificacion.md',
    ]);
    assert.deepStrictEqual(fs.readdirSync(path.join(env.bloque, 'logs')).sort(), [
      'r0-implementador.json',
      'r0-verificador.json',
      'r1-implementador.json',
      'r1-prueba.log',
      'r1-verificador.json',
    ]);
  });

  test('A2. con permisosAgy cada turno de agy lleva una vez --settings y agy usage no lo lleva', (t) => {
    const env = crearEntorno(t, {
      ciclo: { ...AMBOS_AGY, permisosAgy: 'permisos.json' },
      pasos: pasosConCorreccion(),
    });
    escribirPermisos(path.join(env.bloque, 'permisos.json'));
    const res = correrMixto(env);

    assert.equal(res.status, 0);
    assert.equal(res.llamadas.length, 4);
    assert.deepStrictEqual(res.llamadas.map((l) => sinAjustes(l.argv, rutaAjustes(env))), argvEsperados(env));
    assert.deepStrictEqual(res.llamadasUsage.map((l) => l.argv), Array(5).fill(USAGE_ARGV));
    // El archivo ya existe, completo, desde el primer turno.
    for (const llamada of res.llamadas) {
      assert.deepStrictEqual(JSON.parse(llamada.ajustes), {
        toolPermission: 'request-review',
        permissions: { allow: [...ALLOW, lecturaBloque(env)] },
      });
    }
    assert.equal(res.resultado.permisosAgy, path.join(env.bloque, 'permisos.json'));
  });

  test('A3. con verificador de Claude Code solo agy recibe --settings', (t) => {
    const env = crearEntorno(t, {
      ciclo: { verificador: VERIF_CLAUDE, permisosAgy: 'permisos.json' },
      pasos: [pasoImpl('src/app.js', 'v0'), pasoImpl('src/app.js', 'v1')],
    });
    escribirPermisos(path.join(env.bloque, 'permisos.json'));
    const res = correrMixto(env, {
      claude: [pasoClaudeVerif(veredictoFallaC2()), pasoClaudeVerif(veredictoC2Ok())],
    });

    assert.equal(res.status, 0);
    assert.equal(res.llamadas.length, 2);
    for (const llamada of res.llamadas) sinAjustes(llamada.argv, rutaAjustes(env));
    assert.equal(res.llamadasClaude.length, 2);
    for (const llamada of res.llamadasClaude) assert.equal(llamada.argv.includes('--settings'), false);
    assert.equal(res.llamadasUsage.some((l) => l.argv.includes('--settings')), false);
    assert.deepStrictEqual(res.resultado.consumo.map((c) => c.accionesNegadas), [[], null, [], null]);
  });

  test('A4. agy-settings.json trae la lista en su orden y el toolPermission, sin tocar el original', (t) => {
    for (const [pedido, esperado] of [
      [undefined, 'request-review'],
      ['request-review', 'request-review'],
      ['strict', 'strict'],
    ]) {
      const env = crearEntorno(t, { ciclo: { permisosAgy: 'permisos.json' }, pasos: pasosAgyOk() });
      const allow = ['z', 'a', 'z', 'm con espacio y señal'];
      const original = JSON.stringify({ permissions: { allow }, ...(pedido ? { toolPermission: pedido } : {}) }, null, 4);
      const ruta = escribirPermisos(path.join(env.bloque, 'permisos.json'), original);
      const antes = fs.readFileSync(ruta);
      const res = correrMixto(env);

      assert.equal(res.status, 0);
      assert.deepStrictEqual(leerAjustes(env), {
        toolPermission: esperado,
        permissions: { allow: [...allow, lecturaBloque(env)] },
      });
      assert.deepStrictEqual(fs.readFileSync(ruta), antes);
    }
  });

  test('A5. la ruta relativa cuelga de la carpeta del bloque, no del cwd ni del repo; acepta BOM y absoluta', (t) => {
    const correcta = { permissions: { allow: ['la-correcta'] } };
    const senuelo = { permissions: { allow: ['senuelo'] } };
    const casos = [
      { declarada: () => 'permisos.json', real: (env) => path.join(env.bloque, 'permisos.json'), enRepo: true },
      { declarada: () => '../../comun/agy-permisos.json', real: (env) => path.join(env.raiz, 'comun', 'agy-permisos.json') },
      { declarada: (raiz) => path.join(raiz, 'aparte', 'p.json'), real: (env) => path.join(env.raiz, 'aparte', 'p.json') },
    ];
    for (const caso of casos) {
      const env = crearEntorno(t, { ciclo: {}, pasos: pasosAgyOk() });
      const declarada = caso.declarada(env.raiz);
      fs.writeFileSync(
        path.join(env.bloque, 'ciclo.json'),
        JSON.stringify({ ...env.cicloConfig, permisosAgy: declarada }),
        'utf8',
      );
      const cwd = path.join(env.raiz, 'x', 'y', 'z');
      fs.mkdirSync(cwd, { recursive: true });
      if (!path.isAbsolute(declarada)) escribirPermisos(path.resolve(cwd, declarada), senuelo);
      if (caso.enRepo) escribirPermisos(path.join(env.repo, declarada), senuelo);
      escribirPermisos(caso.real(env), `\ufeff${JSON.stringify(correcta)}`);

      const res = correrMixto(env, { cwd });
      assert.equal(res.status, 0, res.stderr);
      assert.deepStrictEqual(leerAjustes(env).permissions.allow, ['la-correcta', lecturaBloque(env)]);
      assert.equal(res.resultado.permisosAgy, caso.real(env));
    }
  });

  test('A6. permisosAgy invalido sale con codigo 2 y motivo exacto sin lanzar agentes', (t) => {
    const correr = (valor, contenido) => {
      const env = crearEntorno(t, { ciclo: { permisosAgy: valor, verificador: VERIF_CLAUDE }, pasos: [] });
      if (contenido !== undefined) escribirPermisos(path.join(env.bloque, 'permisos.json'), contenido);
      fs.mkdirSync(path.join(env.bloque, 'carpeta'));
      const res = correrMixto(env, { claude: [] });
      assert.equal(res.status, 2, res.stderr);
      assert.equal(res.resultado.estado, 'ERROR');
      assert.equal(res.resultado.codigo, 'CONFIGURACION');
      assert.equal(res.llamadas.length + res.llamadasClaude.length + res.llamadasUsage.length, 0);
      assert.equal(fs.existsSync(rutaAjustes(env)), false);
      assert.deepStrictEqual(res.resultado.consumo, []);
      return { env, res };
    };

    for (const valor of [null, 5, true, '', '   ', ['permisos.json'], {}]) {
      const { res } = correr(valor, PERMISOS);
      assert.equal(res.resultado.motivo, MOTIVO_PERMISOS_RUTA, JSON.stringify(valor));
      assert.equal(res.resultado.permisosAgy, null);
    }

    for (const valor of ['no-existe.json', 'carpeta']) {
      const { env, res } = correr(valor);
      const ruta = path.join(env.bloque, valor);
      assert.equal(res.resultado.motivo, `configuracion: permisosAgy no es un archivo: ${ruta}`);
      assert.equal(res.resultado.permisosAgy, ruta);
    }

    for (const contenido of ['', '{ permissions', '{"permissions":{"allow":["a"]},}']) {
      const { res } = correr('permisos.json', contenido);
      assert.ok(res.resultado.motivo.startsWith('configuracion: permisosAgy no es JSON valido: '), res.resultado.motivo);
    }

    const allow = ['a'];
    const casos = [
      ['null', MOTIVO_PERMISOS_ALLOW],
      ['[]', MOTIVO_PERMISOS_ALLOW],
      ['"texto"', MOTIVO_PERMISOS_ALLOW],
      ['5', MOTIVO_PERMISOS_ALLOW],
      [{}, MOTIVO_PERMISOS_ALLOW],
      [{ permissions: null }, MOTIVO_PERMISOS_ALLOW],
      [{ permissions: ['a'] }, MOTIVO_PERMISOS_ALLOW],
      [{ permissions: {} }, MOTIVO_PERMISOS_ALLOW],
      [{ permissions: { allow: 'a' } }, MOTIVO_PERMISOS_ALLOW],
      [{ permissions: { allow: [] } }, MOTIVO_PERMISOS_ALLOW],
      [{ permissions: { allow: ['a', ''] } }, MOTIVO_PERMISOS_ALLOW],
      [{ permissions: { allow: ['a', '   '] } }, MOTIVO_PERMISOS_ALLOW],
      [{ permissions: { allow: ['a', 5] } }, MOTIVO_PERMISOS_ALLOW],
      [{ permissions: { allow: ['a', null] } }, MOTIVO_PERMISOS_ALLOW],
      // El orden de las comprobaciones: lista, toolPermission y por ultimo las claves.
      [{ permissions: { allow: [] }, toolPermission: 'always-proceed', model: 'x' }, MOTIVO_PERMISOS_ALLOW],
      ...['always-proceed', '', 5, null, 'Strict'].map((toolPermission) => [
        { permissions: { allow }, toolPermission },
        MOTIVO_PERMISOS_TOOL,
      ]),
      [{ permissions: { allow, deny: ['b'] }, toolPermission: 'always-proceed' }, MOTIVO_PERMISOS_TOOL],
      [{ permissions: { allow }, model: 'x' }, 'configuracion: permisosAgy no acepta la clave model'],
      [{ permissions: { allow, deny: [] } }, 'configuracion: permisosAgy no acepta la clave permissions.deny'],
      [{ permissions: { allow, ask: ['b'] } }, 'configuracion: permisosAgy no acepta la clave permissions.ask'],
      ['{"permissions":{"allow":["a"]},"__proto__":{}}', 'configuracion: permisosAgy no acepta la clave __proto__'],
    ];
    for (const [contenido, motivo] of casos) {
      const { env, res } = correr('permisos.json', contenido);
      assert.equal(res.resultado.motivo, motivo, JSON.stringify(contenido));
      assert.equal(res.resultado.permisosAgy, path.join(env.bloque, 'permisos.json'));
    }
  });

  test('A7. consumo copia denied_actions en agy, [] si falta o no es lista y null en Claude Code', (t) => {
    const negadas = [{ display_name: 'RunCommand', action: 'command' }, { action: 'write_file' }];
    const con = (paso, denied_actions) => ({ ...paso, salida: { ...paso.salida, denied_actions } });

    for (const conPermisos of [true, false]) {
      const env = crearEntorno(t, {
        ciclo: { ...AMBOS_AGY, ...(conPermisos ? { permisosAgy: 'permisos.json' } : {}) },
        pasos: [
          pasoImpl('src/app.js', 'v0'),
          con(pasoVerifAgy(veredictoFallaC2()), 'RunCommand'),
          pasoImpl('src/app.js', 'v1'),
          con(pasoVerifAgy(veredictoC2Ok()), { action: 'command' }),
        ],
      });
      escribirPermisos(path.join(env.bloque, 'permisos.json'));
      const res = correrMixto(env);

      assert.equal(res.status, 0);
      assert.deepStrictEqual(res.resultado.consumo.map((c) => c.accionesNegadas), [[], [], [], []]);
      assert.equal(Object.keys(res.resultado.consumo[0]).at(-1), 'accionesNegadas');
      assert.equal(res.resultado.permisosAgy, conPermisos ? path.join(env.bloque, 'permisos.json') : null);
      assert.equal(res.stderr.includes('r0 verificador: acciones negadas'), false);
      assert.equal(res.stderr.includes('r1 implementador: acciones negadas'), false);

      // Con lista no vacia de denied_actions en agy: escala PERMISO_NEGADO y conserva la copia en consumo.
      const envNeg = crearEntorno(t, {
        ciclo: { ...AMBOS_AGY, ...(conPermisos ? { permisosAgy: 'permisos.json' } : {}) },
        pasos: [con(pasoImpl('src/app.js', 'v0'), negadas)],
      });
      escribirPermisos(path.join(envNeg.bloque, 'permisos.json'));
      const resNeg = correrMixto(envNeg);
      assert.equal(resNeg.status, 1);
      assert.equal(resNeg.resultado.codigo, 'PERMISO_NEGADO');
      assert.equal(
        resNeg.resultado.motivo,
        'acciones negadas por agy en el turno del implementador (r0): 2 (RunCommand, write_file)',
      );
      assert.deepStrictEqual(resNeg.resultado.consumo.map((c) => c.accionesNegadas), [negadas]);
      assert.equal(Object.keys(resNeg.resultado.consumo[0]).at(-1), 'accionesNegadas');
    }

    // Turno de Claude Code: accionesNegadas es null aunque la salida traiga denied_actions.
    const envClaude = crearEntorno(t, {
      ciclo: { ...AMBOS_AGY, verificador: VERIF_CLAUDE },
      pasos: [pasoImpl('src/app.js', 'v0')],
    });
    const resClaude = correrMixto(envClaude, {
      claude: [
        {
          salida: { ...salidaClaude({ structured: hacerVeredicto('APROBADO') }), denied_actions: negadas },
        },
      ],
    });
    assert.equal(resClaude.status, 0, resClaude.stderr);
    assert.deepStrictEqual(resClaude.resultado.consumo.map((c) => c.accionesNegadas), [[], null]);

    // Salida que no es JSON y escalado: el campo sigue ahi.
    const sinJson = crearEntorno(t, {
      ciclo: { permisosAgy: 'permisos.json' },
      pasos: [{ escribir: { 'fuera.txt': 'x' }, salidaCruda: 'sin json', codigoSalida: 1 }],
    });
    escribirPermisos(path.join(sinJson.bloque, 'permisos.json'));
    const escalado = correrMixto(sinJson);
    assert.equal(escalado.resultado.codigo, 'FUERA_DE_PERMITIDOS');
    assert.deepStrictEqual(escalado.resultado.consumo.map((c) => c.accionesNegadas), [[]]);
    assert.equal(escalado.resultado.permisosAgy, path.join(sinJson.bloque, 'permisos.json'));

    // Error de configuracion en otro campo: se informa la ruta declarada.
    const otro = crearEntorno(t, { ciclo: { permisosAgy: 'permisos.json', maxCorrecciones: -1 }, pasos: [] });
    const error = correrMixto(otro);
    assert.equal(error.resultado.motivo, 'configuracion: maxCorrecciones debe ser un entero >= 0');
    assert.equal(error.resultado.permisosAgy, path.join(otro.bloque, 'permisos.json'));
  });

  test('A8. las acciones negadas se anotan en el log y escalan PERMISO_NEGADO', (t) => {
    const negadas = [
      { display_name: 'Ejecutar comando', action: 'command' },
      { display_name: '', action: 'write_file' },
      { display_name: 7 },
    ];
    const correr = (denied) => {
      const impl = pasoImpl();
      if (denied) impl.salida.denied_actions = denied;
      const env = crearEntorno(t, { pasos: [impl, pasoVerifAgy(hacerVeredicto('APROBADO'))] });
      return { env, res: correrMixto(env) };
    };
    const con = correr(negadas);
    const sin = correr(null);

    assert.equal(con.res.status, 1);
    assert.equal(con.res.resultado.estado, 'ESCALADO');
    assert.equal(con.res.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(
      con.res.resultado.motivo,
      'acciones negadas por agy en el turno del implementador (r0): 3 (Ejecutar comando, write_file, ?)',
    );
    assert.ok(
      con.res.stderr.includes(
        `[ciclo ${con.env.bloqueNombre}] r0 implementador: acciones negadas por agy: 3 (Ejecutar comando, write_file, ?)\n`,
      ),
      con.res.stderr,
    );
    assert.equal(sin.res.status, 0);
    assert.equal(sin.res.resultado.estado, 'APROBADO');
    assert.equal(sin.res.stderr.includes('acciones negadas'), false);
    assert.equal(correr([]).res.stderr.includes('acciones negadas'), false);
  });

  test('A9a. un turno sin exito cuyo denied_actions menciona quota o cuota no escala SIN_CUOTA', (t) => {
    for (const [status, displayName] of [
      ['CANCELLED', 'npm run cuota'],
      ['ERROR', 'npm run check-quota (rate limit, RESOURCE_EXHAUSTED)'],
    ]) {
      const impl = pasoImpl();
      impl.salida.status = status;
      impl.salida.denied_actions = [{ display_name: displayName, action: 'command' }];
      const env = crearEntorno(t, { pasos: [impl, pasoVerifAgy(hacerVeredicto('APROBADO'))] });
      const res = correrMixto(env);
      assert.equal(res.status, 1, res.stderr);
      assert.equal(res.resultado.estado, 'ESCALADO');
      assert.equal(res.resultado.codigo, 'PERMISO_NEGADO');
      assert.equal(
        res.resultado.motivo,
        `acciones negadas por agy en el turno del implementador (r0): 1 (${displayName})`,
      );
      assert.deepStrictEqual(res.resultado.consumo[0].accionesNegadas, [
        { display_name: displayName, action: 'command' },
      ]);
    }
  });

  test('A9b. un turno sin exito con denied_actions y cuota real en error o stderr si escala SIN_CUOTA', (t) => {
    const negadas = [{ display_name: 'npm run lint', action: 'command' }];

    // Error de cuota real en el campo error del JSON.
    const enError = crearEntorno(t, {
      pasos: [{ salida: { status: 'ERROR', error: 'RESOURCE_EXHAUSTED', denied_actions: negadas } }],
    });
    const resError = correrMixto(enError);
    assert.equal(resError.status, 1, resError.stderr);
    assert.equal(resError.resultado.estado, 'ESCALADO');
    assert.equal(resError.resultado.codigo, 'SIN_CUOTA');
    assert.equal(resError.resultado.motivo, 'cuota agotada en turno del implementador (r0)');
    assert.deepStrictEqual(resError.resultado.consumo[0].accionesNegadas, negadas);

    // Error de cuota real en stderr.
    const enStderr = crearEntorno(t, {
      pasos: [
        {
          salida: { status: 'ERROR', denied_actions: negadas },
          stderr: 'Error: quota exceeded for model\n',
        },
      ],
    });
    const resStderr = correrMixto(enStderr);
    assert.equal(resStderr.status, 1, resStderr.stderr);
    assert.equal(resStderr.resultado.estado, 'ESCALADO');
    assert.equal(resStderr.resultado.codigo, 'SIN_CUOTA');
    assert.equal(resStderr.resultado.motivo, 'cuota agotada en turno del implementador (r0)');
    assert.deepStrictEqual(resStderr.resultado.consumo[0].accionesNegadas, negadas);
  });

  test('A9c (C1/C2). la cuota fuera del JSON de agy cuenta aunque haya denied_actions', (t) => {
    const negadas = [{ display_name: 'check-quota', action: 'quota exceeded' }];
    const motivo = 'cuota agotada en turno del implementador (r0)';
    const casos = [
      ['ERROR: RESOURCE_EXHAUSTED\n{"status":"ERROR","denied_actions":[]}\n', []],
      ['{"status":"ERROR","denied_actions":[]}\nERROR: RESOURCE_EXHAUSTED\n', []],
      [`ERROR: RESOURCE_EXHAUSTED\n{"status":"ERROR","denied_actions":${JSON.stringify(negadas)}}\n`, negadas],
    ];
    for (const [salidaCruda, esperadas] of casos) {
      const env = crearEntorno(t, { pasos: [{ salidaCruda }] });
      const res = correrMixto(env);
      assert.equal(res.status, 1, res.stderr);
      assert.equal(res.resultado.estado, 'ESCALADO');
      assert.equal(res.resultado.codigo, 'SIN_CUOTA');
      assert.equal(res.resultado.motivo, motivo);
      assert.deepStrictEqual(res.resultado.consumo[0].accionesNegadas, esperadas);
    }

    // C2: la cuota que solo aparece dentro de denied_actions no cuenta.
    const envDentro = crearEntorno(t, {
      pasos: [{ salida: { status: 'ERROR', denied_actions: negadas } }],
    });
    const resDentro = correrMixto(envDentro);
    assert.equal(resDentro.status, 1, resDentro.stderr);
    assert.equal(resDentro.resultado.estado, 'ESCALADO');
    assert.equal(resDentro.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(
      resDentro.resultado.motivo,
      'acciones negadas por agy en el turno del implementador (r0): 1 (check-quota)',
    );
  });

  test('A10. con el par de respaldo permisosAgy no cambia nada en los turnos ni en el cierre', (t) => {
    const correr = (conPermisos) => {
      const env = crearEntorno(t, {
        ciclo: { respaldo: RESPALDO, ...(conPermisos ? { permisosAgy: 'permisos.json' } : {}) },
        pasos: [],
      });
      escribirPermisos(path.join(env.bloque, 'permisos.json'));
      const res = correrMixto(env, {
        claude: [pasoClaudeImpl(), pasoClaudeVerif()],
        usage: [bucketsUsage({ semanal: 0.1, resetSemanal: RESET })],
        extraEnv: envAhora(),
      });
      // Sin rutas temporales ni ids, para comparar las dos corridas.
      const argv = res.llamadasClaude.map((l) => l.argv.map((a) => a.split(env.bloque).join('<bloque>')));
      return { env, res, argv };
    };
    const con = correr(true);
    const sin = correr(false);

    assert.equal(con.res.status, 0, con.res.stderr);
    assert.equal(con.res.resultado.parUsado, 'respaldo');
    assert.equal(con.res.llamadas.length, 0);
    assert.equal(fs.existsSync(rutaAjustes(con.env)), false);
    assert.equal(con.argv.length, 2);
    assert.equal(con.argv.some((a) => a.includes('--settings')), false);
    assert.deepStrictEqual(con.argv, sin.argv);
    assert.equal(con.res.status, sin.res.status);
    for (const campo of ['estado', 'codigo', 'motivo', 'correcciones', 'criterios', 'parUsado', 'modelos']) {
      assert.deepStrictEqual(con.res.resultado[campo], sin.res.resultado[campo], campo);
    }
    assert.deepStrictEqual(con.res.resultado.consumo.map((c) => c.accionesNegadas), [null, null]);
    assert.equal(con.res.resultado.permisosAgy, path.join(con.env.bloque, 'permisos.json'));
    assert.equal(sin.res.resultado.permisosAgy, null);
  });

  test('A11. agy-settings.json se reescribe antes de cada turno de agy si un agente lo cambia o lo borra', (t) => {
    const esperadoDe = (env) => ({
      toolPermission: 'strict',
      permissions: { allow: [...ALLOW, lecturaBloque(env)] },
    });
    const esperado = { toolPermission: 'strict', permissions: { allow: ALLOW } };
    const alterado = JSON.stringify({ toolPermission: 'always-proceed', permissions: { allow: ['command(*)'] } });

    // Caso 1: el implementador sobrescribe agy-settings.json en r0 y el verificador lo altera tambien.
    const envMod = crearEntorno(t, {
      ciclo: { ...AMBOS_AGY, permisosAgy: 'permisos.json' },
      pasos: [],
    });
    escribirPermisos(path.join(envMod.bloque, 'permisos.json'), esperado);
    const implR0Mod = pasoImpl('src/app.js', 'v0');
    implR0Mod.escribir[rutaAjustes(envMod)] = alterado;
    const verifR0Mod = pasoVerifAgy(veredictoFallaC2());
    verifR0Mod.escribir = { [rutaAjustes(envMod)]: alterado };
    fs.writeFileSync(
      envMod.escenario,
      JSON.stringify([implR0Mod, verifR0Mod, pasoImpl('src/app.js', 'v1'), pasoVerifAgy(veredictoC2Ok())], null, 2),
      'utf8',
    );
    const resMod = correrMixto(envMod);
    assert.equal(resMod.status, 0, resMod.stderr);
    assert.equal(resMod.llamadas.length, 4);
    for (const llamada of resMod.llamadas) {
      assert.deepStrictEqual(JSON.parse(llamada.ajustes), esperadoDe(envMod));
    }
    assert.deepStrictEqual(leerAjustes(envMod), esperadoDe(envMod));

    // Caso 2: el implementador borra agy-settings.json en r0.
    const envDel = crearEntorno(t, {
      ciclo: { ...AMBOS_AGY, permisosAgy: 'permisos.json' },
      pasos: [],
    });
    escribirPermisos(path.join(envDel.bloque, 'permisos.json'), esperado);
    const implR0Del = pasoImpl('src/app.js', 'v0');
    implR0Del.borrar = [rutaAjustes(envDel)];
    fs.writeFileSync(
      envDel.escenario,
      JSON.stringify([implR0Del, pasoVerifAgy(hacerVeredicto('APROBADO'))], null, 2),
      'utf8',
    );
    const resDel = correrMixto(envDel);
    assert.equal(resDel.status, 0, resDel.stderr);
    assert.equal(resDel.llamadas.length, 2);
    for (const llamada of resDel.llamadas) {
      assert.deepStrictEqual(JSON.parse(llamada.ajustes), esperadoDe(envDel));
    }
    assert.deepStrictEqual(leerAjustes(envDel), esperadoDe(envDel));
  });

  test('A12 (C1/C6). implementador en r0 con denied_actions escala PERMISO_NEGADO de inmediato y completa resultado.json y stderr', (t) => {
    const negadas = [{ display_name: 'npm test', action: 'command' }, { action: 'write_file' }];
    const impl = pasoImpl('src/app.js', 'v0', 'ci-perm');
    impl.salida.denied_actions = negadas;

    const env = crearEntorno(t, {
      ciclo: { ...AMBOS_AGY, permisosAgy: 'permisos.json' },
      pasos: [impl, pasoVerifAgy(hacerVeredicto('APROBADO'))],
    });
    const rutaPermisos = escribirPermisos(path.join(env.bloque, 'permisos.json'));
    const res = correrMixto(env, { cwd: env.raiz });

    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(
      res.resultado.motivo,
      'acciones negadas por agy en el turno del implementador (r0): 2 (npm test, write_file)',
    );
    assert.equal(res.llamadas.length, 1);
    assert.equal(fs.existsSync(path.join(env.bloque, 'logs', 'r0-prueba.log')), false);
    assert.equal(res.resultado.pruebaFinal, null);
    assert.equal(res.resultado.consumo.length, 1);
    assert.deepStrictEqual(res.resultado.consumo[0].accionesNegadas, negadas);
    assert.deepStrictEqual(res.resultado.archivosImplementador, ['src/app.js']);
    assert.deepStrictEqual(res.resultado.archivosVerificador, []);
    assert.deepStrictEqual(res.resultado.conversaciones, { implementador: 'ci-perm', verificador: null });
    assert.equal(res.resultado.permisosAgy, rutaPermisos);
    assert.deepStrictEqual(res.resultado.modelos, {
      implementador: 'agy:gemini-4-hydrogen-high',
      verificador: 'agy:gemini-4-neon-high',
    });
    assert.equal(res.resultado.parUsado, 'principal');
    assert.deepStrictEqual(res.resultado.cuotaGemini, {
      inicio: { semanal: 1, cincoHoras: 1 },
      fin: { semanal: 1, cincoHoras: 1 },
    });

    const lineaNegadas = `[ciclo ${env.bloqueNombre}] r0 implementador: acciones negadas por agy: 2 (npm test, write_file)\n`;
    const lineaEscalado = `[ciclo ${env.bloqueNombre}] ESCALADO PERMISO_NEGADO: acciones negadas por agy en el turno del implementador (r0): 2 (npm test, write_file)\n`;
    const posNegadas = res.stderr.indexOf(lineaNegadas);
    const posEscalado = res.stderr.indexOf(lineaEscalado);
    assert.ok(posNegadas !== -1, res.stderr);
    assert.ok(posEscalado > posNegadas, res.stderr);
  });

  test('A13 (C2). escala PERMISO_NEGADO en correccion r1 y cuando el verificador es agy sin reintentar', (t) => {
    // 1. Implementador en r1 retoma con --conversation y devuelve denied_actions.
    const implR1 = pasoImpl('src/app.js', 'v1', 'ci-1');
    implR1.salida.denied_actions = [{ display_name: 'git diff', action: 'command' }];
    const envR1 = crearEntorno(t, {
      ciclo: AMBOS_AGY,
      pasos: [
        pasoImpl('src/app.js', 'v0', 'ci-1'),
        pasoVerifAgy(veredictoFallaC2()),
        implR1,
        pasoVerifAgy(veredictoC2Ok()),
      ],
    });
    const resR1 = correrMixto(envR1, { cwd: envR1.raiz });
    assert.equal(resR1.status, 1);
    assert.equal(resR1.resultado.estado, 'ESCALADO');
    assert.equal(resR1.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(
      resR1.resultado.motivo,
      'acciones negadas por agy en el turno del implementador (r1): 1 (git diff)',
    );
    assert.equal(resR1.resultado.correcciones, 1);
    assert.equal(resR1.llamadas.length, 3);
    assert.equal(valorFlag(resR1.llamadas[2].argv, '--conversation'), 'ci-1');
    assert.equal(fs.existsSync(path.join(envR1.bloque, 'logs', 'r1-prueba.log')), false);

    // 2. Verificador agy en r0 devuelve denied_actions sin veredicto: escala sin reintento.
    const envVerif = crearEntorno(t, {
      ciclo: AMBOS_AGY,
      pasos: [
        pasoImpl('src/app.js', 'v0'),
        { salida: { conversation_id: 'cv-1', status: 'SUCCESS', denied_actions: [{ action: 'node --test' }] } },
        pasoVerifAgy(hacerVeredicto('APROBADO')),
      ],
    });
    const resVerif = correrMixto(envVerif, { cwd: envVerif.raiz });
    assert.equal(resVerif.status, 1);
    assert.equal(resVerif.resultado.estado, 'ESCALADO');
    assert.equal(resVerif.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(
      resVerif.resultado.motivo,
      'acciones negadas por agy en el turno del verificador (r0): 1 (node --test)',
    );
    assert.equal(resVerif.llamadas.length, 2);
    assert.equal(fs.existsSync(path.join(envVerif.bloque, 'logs', 'r0-verificador-reintento.json')), false);
  });

  test('A14 (C3). controles previos tienen prioridad sobre PERMISO_NEGADO', (t) => {
    const negadas = [{ display_name: 'npm test', action: 'command' }];

    // 1. SIN_CUOTA + denied_actions
    const envCuota = crearEntorno(t, {
      pasos: [{ salida: { status: 'ERROR', error: 'quota exceeded', denied_actions: negadas } }],
    });
    const rCuota = correrMixto(envCuota, { cwd: envCuota.raiz });
    assert.equal(rCuota.status, 1);
    assert.equal(rCuota.resultado.codigo, 'SIN_CUOTA');
    assert.equal(rCuota.resultado.motivo, 'cuota agotada en turno del implementador (r0)');

    // 2. HEAD_CAMBIO + denied_actions (cwd fuera de todo repo)
    const envHead = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'src/app.js': 'v0' },
          commit: true,
          salida: { conversation_id: 'ci-1', status: 'SUCCESS', denied_actions: negadas },
        },
      ],
    });
    const refAntes = gitEn(envHead.repo, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const shaAntes = gitEn(envHead.repo, ['rev-parse', 'HEAD']);
    const rHead = correrMixto(envHead, { cwd: envHead.raiz });
    const refDespues = gitEn(envHead.repo, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const shaDespues = gitEn(envHead.repo, ['rev-parse', 'HEAD']);
    assert.equal(rHead.status, 1);
    assert.equal(rHead.resultado.codigo, 'HEAD_CAMBIO');
    assert.equal(
      rHead.resultado.motivo,
      `HEAD o la rama cambio durante el turno del implementador (antes ${refAntes} ${shaAntes}, despues ${refDespues} ${shaDespues})`,
    );

    // 3. FUERA_DE_PERMITIDOS + denied_actions
    const envFuera = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'otro/archivo.js': 'no' },
          salida: { conversation_id: 'ci-1', status: 'SUCCESS', denied_actions: negadas },
        },
      ],
    });
    const rFuera = correrMixto(envFuera, { cwd: envFuera.raiz });
    assert.equal(rFuera.status, 1);
    assert.equal(rFuera.resultado.codigo, 'FUERA_DE_PERMITIDOS');
    assert.equal(rFuera.resultado.motivo, 'el implementador modifico archivos fuera de permitidos: otro/archivo.js');

    // 4. TOCO_PRUEBAS_VERIFICADOR + denied_actions
    const envToco = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'tests/verif/a.test.js': 'no' },
          salida: { conversation_id: 'ci-1', status: 'SUCCESS', denied_actions: negadas },
        },
      ],
    });
    const rToco = correrMixto(envToco, { cwd: envToco.raiz });
    assert.equal(rToco.status, 1);
    assert.equal(rToco.resultado.codigo, 'TOCO_PRUEBAS_VERIFICADOR');
    assert.equal(rToco.resultado.motivo, 'el implementador modifico pruebas del verificador: tests/verif/a.test.js');

    // 5. VERIFICADOR_FUERA_DE_CARPETA + denied_actions
    const envVerifFuera = crearEntorno(t, {
      ciclo: AMBOS_AGY,
      pasos: [
        pasoImpl('src/app.js', 'v0'),
        {
          escribir: { 'src/tocado.js': 'no' },
          salida: {
            conversation_id: 'cv-1',
            status: 'SUCCESS',
            denied_actions: negadas,
            structured_output: hacerVeredicto('APROBADO'),
          },
        },
      ],
    });
    const rVerifFuera = correrMixto(envVerifFuera, { cwd: envVerifFuera.raiz });
    assert.equal(rVerifFuera.status, 1);
    assert.equal(rVerifFuera.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(rVerifFuera.resultado.motivo, 'el verificador modifico archivos fuera de su carpeta: src/tocado.js');
    assert.deepStrictEqual(rVerifFuera.resultado.consumo[1].accionesNegadas, negadas);
  });

  test('A15 (C4). denied_actions vacio, ausente, null, texto u objeto no escala por permisos y aprueba', (t) => {
    const variantes = [
      ['vacio', []],
      ['ausente', undefined],
      ['null', null],
      ['texto', 'npm test'],
      ['objeto', { action: 'command' }],
    ];
    for (const [etiqueta, valor] of variantes) {
      const impl = pasoImpl();
      if (valor !== undefined) impl.salida.denied_actions = valor;
      const env = crearEntorno(t, { pasos: [impl, pasoVerifAgy(hacerVeredicto('APROBADO'))] });
      const res = correrMixto(env, { cwd: env.raiz });
      assert.equal(res.status, 0, `${etiqueta}: ${res.stderr}`);
      assert.equal(res.resultado.estado, 'APROBADO', etiqueta);
      assert.equal(res.resultado.codigo, 'OK', etiqueta);
      assert.deepStrictEqual(res.resultado.consumo[0].accionesNegadas, [], etiqueta);
      assert.equal(res.stderr.includes('acciones negadas'), false, etiqueta);
    }
  });

  test('A16 (C5). Claude Code con permission_denials no escala PERMISO_NEGADO y mantiene accionesNegadas en null', (t) => {
    const env = crearEntorno(t, {
      ciclo: { verificador: VERIF_CLAUDE },
      pasos: [pasoImpl('src/app.js', 'v0')],
    });
    const res = correrMixto(env, {
      cwd: env.raiz,
      claude: [
        {
          salida: {
            ...salidaClaude({ structured: hacerVeredicto('APROBADO') }),
            permission_denials: [{ tool_name: 'Bash', tool_use_id: 'tu-1' }],
          },
        },
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.codigo, 'OK');
    assert.deepStrictEqual(res.resultado.consumo.map((c) => c.accionesNegadas), [[], null]);
    assert.equal(res.stderr.includes('acciones negadas'), false);
  });

  test('A17 (C6). PERMISO_NEGADO con respaldo y presupuesto suficiente quita la reserva al cerrar', (t) => {
    const impl = pasoImpl('src/app.js', 'v0');
    impl.salida.denied_actions = [{ display_name: 'npm test', action: 'command' }];
    const env = crearEntorno(t, {
      ciclo: { respaldo: RESPALDO },
      pasos: [impl],
    });
    const res = correrMixto(env, {
      cwd: env.raiz,
      usage: [bucketsUsage({ semanal: 0.55, resetSemanal: RESET })],
      extraEnv: envAhora(),
    });
    assert.equal(res.status, 1, res.stderr);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(
      res.resultado.motivo,
      'acciones negadas por agy en el turno del implementador (r0): 1 (npm test)',
    );
    assert.equal(res.resultado.parUsado, 'principal');
    assert.deepEqual(JSON.parse(fs.readFileSync(rutaEstadoPrueba(env.raiz), 'utf8')), estadoDe());
  });
});

// ---------------------------------------------------------------------------
// Motor opencode: configuracion, salida JSONL, auditoria y ciclo completo
// ---------------------------------------------------------------------------

const RUTA_OPENCODE_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'opencode-falso.mjs');
const ROL_OPENCODE_IMPL = { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' };
const ROL_OPENCODE_VERIF = { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' };

function eventoTexto(sessionID, texto) {
  return { type: 'text', sessionID, part: { type: 'text', text: texto } };
}

function eventoPaso(sessionID, { input = 0, output = 0, reasoning = 0, cacheRead = 0 } = {}) {
  return {
    type: 'step_finish',
    sessionID,
    part: { tokens: { input, output, reasoning, cache: { read: cacheRead, write: 0 } } },
  };
}

function eventoError(sessionID, mensaje) {
  return { type: 'error', sessionID, part: { error: mensaje } };
}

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

function pasoOpencodeImpl({ session = 'ses-i0', archivo = 'src/app.js', contenido = 'ok\n', tokens } = {}) {
  return {
    escribir: { [archivo]: contenido },
    salida: [eventoTexto(session, 'listo'), eventoPaso(session, tokens)],
  };
}

function pasoOpencodeVerif(veredicto, { session = 'ses-v0', tokens, texto } = {}) {
  const contenido = texto !== undefined ? texto : JSON.stringify(veredicto);
  return {
    salida: [eventoTexto(session, contenido), eventoPaso(session, tokens)],
  };
}

function correrOpencode(env, { opencode, claude, usage, extraEnv = {} } = {}) {
  const escenarioOpencode = path.join(env.raiz, 'opencode.json');
  if (opencode !== undefined) fs.writeFileSync(escenarioOpencode, JSON.stringify(opencode, null, 2), 'utf8');
  const escenarioClaude = path.join(env.raiz, 'claude-opencode.json');
  if (claude !== undefined) fs.writeFileSync(escenarioClaude, JSON.stringify(claude, null, 2), 'utf8');
  const usagePath = path.join(env.raiz, 'usage.json');
  if (usage) fs.writeFileSync(usagePath, JSON.stringify(usage, null, 2), 'utf8');
  const res = ejecutarCiclo(env.bloque, env.escenario, {
    CICLO_OPENCODE: RUTA_OPENCODE_FALSO,
    OPENCODE_FALSO_ESCENARIO: escenarioOpencode,
    ...(claude !== undefined ? { CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: escenarioClaude } : {}),
    ...(usage ? { AGY_FALSO_USAGE: usagePath } : {}),
    ...extraEnv,
  });
  return {
    ...res,
    llamadasOpencode: leerJsonl(`${escenarioOpencode}.llamadas.jsonl`),
    llamadasClaude: leerJsonl(`${escenarioClaude}.llamadas.jsonl`),
    llamadasUsage: leerJsonl(`${env.escenario}.usage.jsonl`),
  };
}

function rutaConBarras(ruta) {
  return ruta.replace(/\\/g, '/');
}

function cicloOpencode(extras = {}) {
  return {
    implementador: ROL_OPENCODE_IMPL,
    verificador: ROL_OPENCODE_VERIF,
    ...extras,
  };
}

describe('opencode: C1 configuracion', () => {
  test('acepta opencode en implementador y verificador con modelos distintos', (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode(),
      pasos: [],
    });
    const res = correrOpencode(env, {
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.modelos, {
      implementador: 'opencode:nan/deepseek-v4-flash#high',
      verificador: 'opencode:nan/glm5.3-flash#high',
    });
  });

  test('rechaza motor desconocido, modelo vacio, effort en opencode, mismo modelo y respaldo opencode', (t) => {
    const casos = [
      [
        { verificador: { motor: 'gpt', modelo: 'x' } },
        'configuracion: motor de verificador debe ser agy, claude u opencode',
      ],
      [
        { implementador: { motor: 'opencode', modelo: '   ' } },
        'configuracion: modelo de implementador debe ser un texto no vacio',
      ],
      [
        { verificador: { motor: 'opencode', modelo: 'nan/x', effort: 'high' } },
        'configuracion: effort de verificador solo vale con motor claude',
      ],
      [
        {
          implementador: { motor: 'opencode', modelo: 'nan/DeepSeek' },
          verificador: { motor: 'opencode', modelo: 'nan/deepseek' },
        },
        MOTIVO_MISMO_MODELO,
      ],
      [
        {
          respaldo: {
            implementador: { motor: 'opencode', modelo: 'nan/a' },
            verificador: { motor: 'claude', modelo: 'sonnet', effort: 'high' },
          },
        },
        'configuracion: respaldo.implementador debe usar motor claude',
      ],
    ];
    for (const [ciclo, motivo] of casos) {
      const env = crearEntorno(t, { ciclo: cicloOpencode(ciclo), pasos: [] });
      const res = correrOpencode(env, { opencode: [] });
      assert.equal(res.status, 2, motivo);
      assert.equal(res.resultado.estado, 'ERROR');
      assert.equal(res.resultado.codigo, 'CONFIGURACION');
      assert.equal(res.resultado.motivo, motivo);
      assert.equal(res.llamadasOpencode.length, 0);
      assert.equal(res.llamadas.length, 0);
      assert.equal(res.llamadasUsage.length, 0);
      assert.deepEqual(res.resultado.accesosFuera, []);
    }
  });
});

describe('opencode: C2 argv, entorno y C7 consumo', () => {
  test('lanza run con los flags, -m, --title y el prompt al final, con stdin cerrado y el entorno pedido', (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode(),
      pasos: [],
    });
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl({ tokens: { input: 10, output: 3, reasoning: 2, cacheRead: 5 } }),
        pasoOpencodeVerif(hacerVeredicto('APROBADO'), { tokens: { input: 20, output: 4, reasoning: 1, cacheRead: 6 } }),
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.llamadasOpencode.length, 2);

    const [impl, verif] = res.llamadasOpencode;
    assert.equal(impl.cwd, env.repo);
    assert.deepEqual(impl.argv.slice(0, 10), [
      'run',
      '--standalone',
      '--archived',
      '--auto',
      '--format',
      'json',
      '-m',
      'nan/deepseek-v4-flash#high',
      '--title',
      `${env.bloqueNombre} r0 implementador`,
    ]);
    assert.equal(
      impl.argv.at(-1),
      `[MODO EJECUTOR] Lee el archivo ${path.join(env.bloque, 'instruccion.md')} (UTF-8) y ejecuta al pie de la letra la instruccion completa que contiene. Ese archivo es tu unica tarea.\n\n${TEXTO_TERMINAL_OPENCODE}`,
    );
    assert.equal(impl.argv.includes('--session'), false);
    assert.equal(impl.OPENCODE_DISABLE_CLAUDE_CODE, '1');
    assert.deepEqual([impl.CICLO_TURNO, verif.CICLO_TURNO], ['1', '1']);
    assert.deepEqual(JSON.parse(impl.OPENCODE_CONFIG_CONTENT), {
      permissions: [
        { action: 'external_directory', resource: '*', effect: 'deny' },
        { action: 'external_directory', resource: `${rutaConBarras(env.bloque)}/*`, effect: 'allow' },
        { action: 'webfetch', resource: '*', effect: 'deny' },
        { action: 'websearch', resource: '*', effect: 'deny' },
      ],
    });

    assert.equal(verif.cwd, env.repo);
    assert.equal(valorFlag(verif.argv, '--title'), `${env.bloqueNombre} r0 verificador`);
    const promptVerif = verif.argv.at(-1);
    assert.ok(
      promptVerif.startsWith(
        `[MODO EJECUTOR] Lee el archivo ${path.join(env.bloque, 'verificacion.md')} (UTF-8) y ejecuta al pie de la letra la verificacion que contiene. Ese archivo es tu unica tarea.\n\n${TEXTO_TERMINAL_OPENCODE}\n\nResponde solo con un objeto JSON valido`,
      ),
    );
    assert.ok(promptVerif.includes('Responde solo con un objeto JSON valido'));
    assert.ok(promptVerif.includes('"veredicto"'));

    assert.equal(res.resultado.consumo.length, 2);
    assert.deepEqual(res.resultado.consumo[0], {
      turno: 'r0-implementador',
      motor: 'opencode',
      modelo: 'nan/deepseek-v4-flash#high',
      effort: null,
      estado: 'SUCCESS',
      tokensEntrada: 10,
      tokensCache: 5,
      tokensSalida: 5,
      costoUsd: null,
      duracionSegundos: res.resultado.consumo[0].duracionSegundos,
      accionesNegadas: null,
    });
    assert.equal(typeof res.resultado.consumo[0].duracionSegundos, 'number');
    assert.equal(res.resultado.consumo[1].tokensEntrada, 20);
    assert.equal(res.resultado.consumo[1].tokensCache, 6);
    assert.equal(res.resultado.consumo[1].tokensSalida, 5);
    assert.equal(res.resultado.consumo[1].accionesNegadas, null);
    assert.deepEqual(res.resultado.cuotaGemini, { inicio: null, fin: null });
    assert.equal(res.resultado.presupuestoGemini, null);
    assert.equal(res.llamadas.length, 0);
    assert.equal(res.llamadasUsage.length, 0);
  });
});

describe('opencode: C3 parsearSalidaOpencode', () => {
  test('toma sesion, ultimo texto, suma tokens de step_finish y errores, ignorando ruido y la ultima linea cortada', () => {
    const stdout = [
      '',
      'no es json',
      JSON.stringify(eventoTexto('ses-1', 'hola')),
      JSON.stringify(eventoPaso('ses-1', { input: 10, output: 3, reasoning: 2, cacheRead: 5 })),
      '',
      JSON.stringify(eventoTexto('ses-2', 'final')),
      JSON.stringify(eventoPaso('ses-2', { input: 1, output: 4, reasoning: 1, cacheRead: 2 })),
      JSON.stringify(eventoError('ses-2', 'boom')),
      '{"type":"text","part":{"text":"cort',
    ].join('\n');
    const parseado = parsearSalidaOpencode(stdout);
    assert.equal(parseado.sessionID, 'ses-1');
    assert.equal(parseado.texto, 'final');
    assert.deepEqual(parseado.tokens, { input: 11, output: 7, reasoning: 3, cacheRead: 7 });
    assert.equal(parseado.errores.length, 1);
    assert.equal(parseado.errores[0].part.error, 'boom');
  });

  test('stdout vacio o null no lanza y devuelve valores neutros', () => {
    const neutro = {
      sessionID: null,
      texto: null,
      tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0 },
      errores: [],
    };
    assert.deepEqual(parsearSalidaOpencode(''), neutro);
    assert.deepEqual(parsearSalidaOpencode(null), neutro);
  });
});

describe('opencode: C10 auditarAccesosOpencode', () => {
  const REPO = 'C:/trabajo/repo';
  const BLOQUE = 'C:/trabajo/bloques/3-bloque';
  const alcance = { repo: REPO, bloqueDir: BLOQUE };
  const auditar = (eventos) => auditarAccesosOpencode(eventos, alcance);

  test('marca webfetch y websearch', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'webfetch', { url: 'https://ejemplo.test/a' }),
      eventoHerramienta('s', 'websearch', { query: 'algo' }),
    ]);
    assert.deepEqual(accesos, [
      { herramienta: 'webfetch', detalle: 'https://ejemplo.test/a', negado: false, escritura: false, clase: 'fuera' },
      { herramienta: 'websearch', detalle: 'algo', negado: false, escritura: false, clase: 'fuera' },
    ]);
  });

  test('marca un filePath o path fuera del repo y del bloque, e ignora los de dentro', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'read', { filePath: 'C:/otra/cosa.txt' }),
      eventoHerramienta('s', 'edit', { path: '../secreto.txt' }),
      eventoHerramienta('s', 'read', { filePath: 'c:/TRABAJO/REPO/src/x.js' }),
      eventoHerramienta('s', 'write', { path: 'C:/trabajo/bloques/3-bloque/x.md' }),
      eventoHerramienta('s', 'read', { path: 'src/otro.js' }),
    ]);
    assert.deepEqual(accesos, [
      { herramienta: 'read', detalle: 'C:/otra/cosa.txt', negado: false, escritura: false, clase: 'fuera' },
      { herramienta: 'edit', detalle: '../secreto.txt', negado: false, escritura: true, clase: 'fuera' },
    ]);
  });

  test('analiza comandos de terminal: .., git -C fuera y rutas absolutas fuera; no marca los de dentro', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'shell', { command: 'cat ../x' }),
      eventoHerramienta('s', 'shell', { command: 'git -C C:/otra status' }),
      eventoHerramienta('s', 'shell', { command: 'cat /etc/passwd' }),
      eventoHerramienta('s', 'shell', { command: 'cat ~/x' }),
      eventoHerramienta('s', 'shell', { command: 'cat /c/otra/x' }),
      eventoHerramienta('s', 'shell', { command: 'cat src/../src/x.js' }),
      eventoHerramienta('s', 'shell', { command: 'git -C src status' }),
      eventoHerramienta('s', 'shell', { command: 'cat C:/TRABAJO/REPO/src/x.js' }),
      eventoHerramienta('s', 'shell', { command: 'cat /c/trabajo/repo/src/x.js' }),
      eventoHerramienta('s', 'shell', { command: 'git status' }),
    ]);
    assert.deepEqual(
      accesos.map((a) => a.detalle),
      ['cat ../x', 'git -C C:/otra status', 'cat /etc/passwd', 'cat ~/x', 'cat /c/otra/x'],
    );
    assert.equal(accesos.every((a) => a.negado === false), true);
  });

  test('marca rutas absolutas con .. que salen y no las que se resuelven dentro', () => {
    const repo = REPO.replace(/\//g, path.sep);
    const repoBarras = REPO.replace(/\//g, '\\');
    const bloque = BLOQUE.replace(/\//g, path.sep);
    const accesos = auditar([
      eventoHerramienta('s', 'read', { filePath: `${REPO}/../../otra/x.txt` }),
      eventoHerramienta('s', 'read', { path: `${repoBarras}\\..\\..\\otra\\x.txt` }),
      eventoHerramienta('s', 'read', { filePath: `${REPO}/src/../a.js` }),
      eventoHerramienta('s', 'read', { path: `${bloque}/sub/../instruccion.md` }),
      eventoHerramienta('s', 'shell', { command: `cat ${REPO}/../x.txt` }),
      eventoHerramienta('s', 'shell', { command: `cat ${repo}/src/../a.js` }),
      eventoHerramienta('s', 'read', { filePath: '/c/trabajo/repo/../../otra/x.txt' }),
    ]);
    assert.deepEqual(
      accesos.map((a) => a.detalle),
      [
        `${REPO}/../../otra/x.txt`,
        `${repoBarras}\\..\\..\\otra\\x.txt`,
        `cat ${REPO}/../x.txt`,
        '/c/trabajo/repo/../../otra/x.txt',
      ],
    );
  });

  test('marca toda llamada con Permission denied con negado true', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'shell', { command: 'git push' }, { status: 'error', error: 'Permission denied: git push' }),
    ]);
    assert.deepEqual(accesos, [
      { herramienta: 'shell', detalle: 'git push', negado: true, escritura: false, clase: 'negado' },
    ]);
  });

  test('recorta el detalle a 200 caracteres e ignora eventos que no son herramientas', () => {
    const larga = `C:/otra/${'x'.repeat(300)}.txt`;
    const accesos = auditar([
      { type: 'text', sessionID: 's', part: { type: 'text', text: 'hola' } },
      eventoHerramienta('s', 'read', { filePath: larga }),
    ]);
    assert.equal(accesos.length, 1);
    assert.equal(accesos[0].detalle.length, 200);
    assert.equal(accesos[0].detalle, larga.slice(0, 200));
    assert.deepEqual(auditar([]), []);
  });
});

describe('opencode: C4, C5, C6 ciclo completo', () => {
  test('C13a: aprueba a la primera con la prueba final y sin agy', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.codigo, 'OK');
    assert.equal(res.resultado.correcciones, 0);
    assert.equal(res.resultado.consumo.length, 2);
    assert.equal(res.resultado.consumo[0].estado, 'SUCCESS');
    assert.equal(res.resultado.consumo[1].estado, 'SUCCESS');
    assert.equal(res.resultado.pruebaFinal.codigo, 0);
    assert.deepEqual(res.resultado.conversaciones, { implementador: 'ses-i0', verificador: 'ses-v0' });
    assert.deepEqual(res.resultado.accesosFuera, []);
    assert.equal(res.llamadas.length, 0);
    assert.equal(res.llamadasUsage.length, 0);
  });

  test('C13b: la correccion retoma con --session el sessionID de cada rol', (t) => {
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falla C2' }],
    });
    const r1 = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C2: true }, 'r1') });
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl({ session: 'ses-i0' }),
        pasoOpencodeVerif(r0, { session: 'ses-v0' }),
        pasoOpencodeImpl({ session: 'ses-i1', contenido: 'v1\n' }),
        pasoOpencodeVerif(r1, { session: 'ses-v1' }),
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.correcciones, 1);
    assert.equal(res.llamadasOpencode.length, 4);
    assert.equal(res.llamadasOpencode[2].argv.includes('--session'), true);
    assert.equal(valorFlag(res.llamadasOpencode[2].argv, '--session'), 'ses-i0');
    assert.equal(valorFlag(res.llamadasOpencode[3].argv, '--session'), 'ses-v0');
    assert.deepEqual(res.resultado.conversaciones, { implementador: 'ses-i1', verificador: 'ses-v1' });
  });

  test('C13c: veredicto invalido se reintenta en la misma sesion y luego aprueba', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        pasoOpencodeVerif(hacerVeredicto('APROBADO'), { session: 'ses-v0', texto: 'esto no es JSON' }),
        pasoOpencodeVerif(hacerVeredicto('APROBADO'), { session: 'ses-v0' }),
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadasOpencode.length, 3);
    assert.equal(valorFlag(res.llamadasOpencode[2].argv, '--session'), 'ses-v0');
    assert.ok(res.llamadasOpencode[2].argv.at(-1).includes('Responde solo con un objeto JSON valido'));
  });

  test('C13c: dos veredictos invalidos escalan VEREDICTO_INVALIDO con el motivo exacto', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        pasoOpencodeVerif(hacerVeredicto('APROBADO'), { session: 'ses-v0', texto: 'esto no es JSON' }),
        pasoOpencodeVerif(hacerVeredicto('APROBADO'), { session: 'ses-v1', texto: 'sigue sin JSON' }),
      ],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VEREDICTO_INVALIDO');
    assert.equal(res.resultado.motivo, 'el verificador no devolvio un veredicto valido: sin JSON');
    assert.equal(res.llamadasOpencode.length, 3);
    assert.equal(valorFlag(res.llamadasOpencode[2].argv, '--session'), 'ses-v0');
  });

  test('C5: sin sessionID en el turno previo del implementador escala SIN_CONVERSACION', (t) => {
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falla C2' }],
    });
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [
        { escribir: { 'src/app.js': 'v0\n' }, salida: [eventoTexto(null, 'listo'), eventoPaso(null)] },
        pasoOpencodeVerif(r0, { session: 'ses-v0' }),
      ],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'SIN_CONVERSACION');
    assert.equal(
      res.resultado.motivo,
      'no hay conversation_id del implementador para retomar en la ronda 1',
    );
    assert.equal(res.llamadasOpencode.length, 2);
  });

  test('C13d: implementador opencode con verificador claude aprueba y no llama a agy', (t) => {
    const env = crearEntorno(t, {
      ciclo: { implementador: ROL_OPENCODE_IMPL, verificador: VERIF_CLAUDE },
      pasos: [],
    });
    const res = correrOpencode(env, {
      opencode: [pasoOpencodeImpl()],
      claude: [{ salida: salidaClaude({ structured: hacerVeredicto('APROBADO') }) }],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadasOpencode.length, 1);
    assert.equal(res.llamadasClaude.length, 1);
    assert.equal(res.llamadas.length, 0);
    assert.equal(res.llamadasUsage.length, 0);
    assert.deepEqual(res.resultado.modelos, {
      implementador: 'opencode:nan/deepseek-v4-flash#high',
      verificador: 'claude:sonnet@high',
    });
    assert.deepEqual(res.resultado.cuotaGemini, { inicio: null, fin: null });
  });

  test('C8: implementador claude con verificador opencode tampoco llama a agy', (t) => {
    const env = crearEntorno(t, {
      ciclo: { implementador: { motor: 'claude', modelo: 'opus' }, verificador: ROL_OPENCODE_VERIF },
      pasos: [],
    });
    const res = correrOpencode(env, {
      claude: [{ escribir: { 'src/app.js': 'ok\n' }, salida: salidaClaude({ session: 'sess-i' }) }],
      opencode: [pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadasOpencode.length, 1);
    assert.equal(res.llamadasClaude.length, 1);
    assert.equal(res.llamadas.length, 0);
    assert.equal(res.llamadasUsage.length, 0);
    assert.deepEqual(res.resultado.cuotaGemini, { inicio: null, fin: null });
    assert.equal(res.resultado.presupuestoGemini, null);
  });

  test('C6: lee el veredicto entre ```json del response', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const fenced = `\`\`\`json\n${JSON.stringify(hacerVeredicto('APROBADO'))}\n\`\`\``;
    const res = correrOpencode(env, {
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'), { texto: fenced })],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
  });

  test('un implementador opencode sin SUCCESS sigue a los controles y el ciclo aprueba', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const impl = pasoOpencodeImpl();
    impl.codigoSalida = 1;
    const res = correrOpencode(env, {
      opencode: [impl, pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.consumo[0].estado, 'ERROR');
  });
});

describe('opencode: C9 y C13e escalados', () => {
  test('C13e: CICLO_OPENCODE inexistente escala OPENCODE_NO_DISPONIBLE', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const inexistente = path.join(env.raiz, 'no-existe-opencode.mjs');
    const res = correrOpencode(env, {
      opencode: [pasoOpencodeImpl()],
      extraEnv: { CICLO_OPENCODE: inexistente },
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'OPENCODE_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      `no se pudo ejecutar opencode: CICLO_OPENCODE apunta a un archivo inexistente: ${inexistente}`,
    );
    assert.equal(res.llamadasOpencode.length, 0);
  });

  test('C13e: evento de error con cupo escala SIN_CUOTA con motivo de NaN/OpenCode y el turno', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [{ salida: [eventoError('ses-i0', '429 rate limit exceeded')] }],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(res.resultado.motivo, 'cuota de NaN/OpenCode agotada en turno del implementador (r0)');
  });

  test('C13e: codigo distinto de 0 sin texto y quota en stderr escala SIN_CUOTA', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [{ salidaCruda: '', stderr: 'quota exceeded for this plan', codigoSalida: 1 }],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(res.resultado.motivo, 'cuota de NaN/OpenCode agotada en turno del implementador (r0)');
  });

  test('C13e: implementador opencode fuera de permitidos escala FUERA_DE_PERMITIDOS', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [pasoOpencodeImpl({ archivo: 'otro/x.js' })],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'FUERA_DE_PERMITIDOS');
    assert.equal(res.resultado.motivo, 'el implementador modifico archivos fuera de permitidos: otro/x.js');
    assert.equal(res.llamadasOpencode.length, 1);
  });

  test('C13e: implementador opencode que hace commit escala HEAD_CAMBIO', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const impl = pasoOpencodeImpl();
    impl.commit = true;
    const res = correrOpencode(env, { opencode: [impl] });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'HEAD_CAMBIO');
    assert.ok(res.resultado.motivo.startsWith('HEAD o la rama cambio durante el turno del implementador'));
  });

  test('C9: un turno opencode que pasa timeoutMinutos + 10 se mata y escala TIEMPO_AGOTADO', (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode({ timeoutMinutos: 45 }),
      pasos: [],
    });
    const res = correrOpencode(env, {
      opencode: [{ esperarMs: 30000 }],
      extraEnv: { CICLO_TIMEOUT_AGY_MS: '1500' },
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'TIEMPO_AGOTADO');
    assert.equal(res.resultado.motivo, 'el turno del implementador supero el limite de 55 minutos');
  });
});

describe('opencode: cuota lee solo eventos de error y stderr', () => {
  test('C1: un error sin palabras de cuota y una salida de herramienta con 429 no escalan SIN_CUOTA', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const impl = pasoOpencodeImpl();
    impl.salida = [
      { type: 'error', sessionID: 'ses-i0', error: { name: 'ContextOverflow', message: 'context window too large' } },
      eventoHerramienta('ses-i0', 'read', { filePath: 'src/app.js' }, { output: 'quota exceeded 429' }),
      eventoTexto('ses-i0', 'listo'),
      eventoPaso('ses-i0'),
    ];
    const res = correrOpencode(env, {
      opencode: [impl, pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.codigo, 'OK');
    assert.equal(res.resultado.consumo[0].estado, 'ERROR');
  });

  test('C2: codigo distinto de 0, sin texto y rate limit solo en una salida de herramienta no escala SIN_CUOTA', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const impl = {
      escribir: { 'src/app.js': 'ok\n' },
      salida: [eventoHerramienta('ses-i0', 'shell', { command: 'npm run pruebas' }, { output: 'rate limit' })],
      codigoSalida: 1,
    };
    const res = correrOpencode(env, {
      opencode: [impl, pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.codigo, 'OK');
    assert.equal(res.resultado.consumo[0].estado, 'ERROR');
  });

  test('C2: un evento de error que dice quota escala SIN_CUOTA con el motivo exacto', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [{ salida: [eventoError('ses-i0', 'quota agotada')] }],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(res.resultado.motivo, 'cuota de NaN/OpenCode agotada en turno del implementador (r0)');
  });
});

describe('opencode: C11 y C13f accesosFuera', () => {
  test('C13f: registra un acceso fuera y uno negado sin cambiar el estado, y deja una linea en el log', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const impl = pasoOpencodeImpl();
    impl.salida = [
      eventoHerramienta('ses-i0', 'read', { filePath: 'C:/otra/cosa.txt' }),
      eventoHerramienta(
        'ses-i0',
        'shell',
        { command: 'git push' },
        { status: 'error', error: 'Permission denied: git push' },
      ),
      ...impl.salida,
    ];
    const res = correrOpencode(env, {
      opencode: [impl, pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.accesosFuera, [
      { turno: 'r0-implementador', herramienta: 'read', detalle: 'C:/otra/cosa.txt', negado: false, escritura: false },
    ]);
    assert.deepEqual(res.resultado.accesosNegados, [
      { turno: 'r0-implementador', herramienta: 'shell', detalle: 'git push', negado: true, escritura: false },
    ]);
    assert.deepEqual(res.resultado.accesosTemporal, []);
    assert.deepEqual(res.resultado.accesosVariable, []);
    assert.ok(
      res.stderr.includes(
        'r0 implementador: accesos fuera 1 (0 escrituras), temporal 0, negados dentro 1, con variable 0',
      ),
    );
  });

  test('accesosFuera queda vacio sin turnos opencode y en los resultados de ERROR', (t) => {
    const envAgy = crearEntorno(t, { pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    const resAgy = ejecutarCiclo(envAgy.bloque, envAgy.escenario);
    assert.equal(resAgy.status, 0);
    assert.deepEqual(resAgy.resultado.accesosFuera, []);
    assert.deepEqual(resAgy.resultado.accesosTemporal, []);
    assert.deepEqual(resAgy.resultado.accesosNegados, []);
    assert.deepEqual(resAgy.resultado.accesosVariable, []);

    const envError = crearEntorno(t, {
      ciclo: cicloOpencode({ implementador: { motor: 'opencode', modelo: '' } }),
      pasos: [],
    });
    const resError = correrOpencode(envError, { opencode: [] });
    assert.equal(resError.status, 2);
    assert.deepEqual(resError.resultado.accesosFuera, []);
    assert.deepEqual(resError.resultado.accesosTemporal, []);
    assert.deepEqual(resError.resultado.accesosNegados, []);
    assert.deepEqual(resError.resultado.accesosVariable, []);
  });
});

// ---------------------------------------------------------------------------
// Auditoria clasificada: fuera, temporal y negado dentro del repo
// ---------------------------------------------------------------------------

describe('auditoria clasificada: clase, escritura, temporales y falsas alarmas', () => {
  const REPO = 'C:/Users/ana/Mis Proyectos/app';
  const BLOQUE = 'C:/trabajo/bloques/auditoria-clasificada';
  const TEMPORAL = 'C:/Users/ana/AppData/Local/Temp';
  const ALCANCE = { repo: REPO, bloqueDir: BLOQUE, temporales: [TEMPORAL] };
  const auditar = (eventos, alcance = ALCANCE) => auditarAccesosOpencode(eventos, alcance);
  const auditarComando = (command, input = {}) =>
    auditar([eventoHerramienta('s', 'bash', { command, ...input })]);

  test('separa fuera, temporal y negado, y no informa lo que queda dentro', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'read', { filePath: 'C:/otra/cosa.txt' }),
      eventoHerramienta('s', 'read', { filePath: `${TEMPORAL}/log.txt` }),
      eventoHerramienta('s', 'edit', { filePath: `${REPO}/src/a.js` }, {
        status: 'error',
        error: 'Permission denied: edit src/a.js',
      }),
      eventoHerramienta('s', 'read', { filePath: `${REPO}/src/a.js` }),
      eventoHerramienta('s', 'shell', { command: 'cat src/a.js' }),
    ]);
    assert.deepEqual(
      accesos.map((acceso) => acceso.clase),
      ['fuera', 'temporal', 'negado'],
    );
    assert.deepEqual(
      accesos.map((acceso) => acceso.negado),
      [false, false, true],
    );
  });

  test('un negado que toca fuera o temporal conserva su clase con negado true', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'read', { filePath: 'C:/otra/x.txt' }, {
        status: 'error',
        error: 'Permission denied',
      }),
      eventoHerramienta('s', 'write', { filePath: `${TEMPORAL}/x.txt` }, {
        status: 'error',
        error: 'permission DENIED',
      }),
    ]);
    assert.deepEqual(
      accesos.map((acceso) => [acceso.clase, acceso.negado, acceso.escritura]),
      [
        ['fuera', true, false],
        ['temporal', true, true],
      ],
    );
  });

  test('la peor clase de un comando manda: fuera sobre temporal y dentro', () => {
    const mixed = auditarComando(`cat "${TEMPORAL}/a.log" ../../otra/x`, { workdir: REPO });
    assert.deepEqual(
      mixed.map((acceso) => acceso.clase),
      ['fuera'],
    );
    const temporalYDentro = auditarComando(`cat "${TEMPORAL}/a.log" src/x.ts`, { workdir: REPO });
    assert.deepEqual(
      temporalYDentro.map((acceso) => acceso.clase),
      ['temporal'],
    );
  });

  test('una carpeta vecina no es temporal y el repo dentro del temporal no cuenta como temporal', () => {
    const vecino = auditar([eventoHerramienta('s', 'read', { filePath: 'C:/Users/ana/AppData/Local/Temp2/x' })]);
    assert.deepEqual(vecino.map((acceso) => acceso.clase), ['fuera']);
    const repoEnTemporal = auditarAccesosOpencode(
      [eventoHerramienta('s', 'read', { filePath: 'C:/Temp/repo/src/a.js' })],
      { repo: 'C:/Temp/repo', bloqueDir: 'C:/Temp/bloques/b', temporales: ['C:/Temp'] },
    );
    assert.deepEqual(repoEnTemporal, []);
  });

  test('marca escritura en write/edit/patch/multiedit y no en read', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'write', { filePath: 'C:/otra/a.txt' }),
      eventoHerramienta('s', 'edit', { path: 'C:/otra/b.txt' }),
      eventoHerramienta('s', 'patch', { filePath: 'C:/otra/c.txt' }),
      eventoHerramienta('s', 'multiedit', { path: 'C:/otra/d.txt' }),
      eventoHerramienta('s', 'read', { filePath: 'C:/otra/e.txt' }),
      // La marca no depende del alcance: un write dentro tambien escribe.
      eventoHerramienta('s', 'write', { filePath: `${REPO}/src/a.js` }, {
        status: 'error',
        error: 'Permission denied',
      }),
    ]);
    assert.deepEqual(
      accesos.map((acceso) => acceso.escritura),
      [true, true, true, true, false, true],
    );
  });

  test('la marca de escritura es una propiedad del texto', () => {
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
    const alcances = [
      { repo: REPO_CMD, bloqueDir: 'C:/trabajo/bloques/b', temporales: [] },
      { repo: REPO, bloqueDir: 'C:/Users/ana/plan/Mis Bloques/b1', temporales: [] },
      {
        repo: REPO,
        bloqueDir: 'C:/Users/ana/plan/Mis Bloques/b1',
        temporales: ['C:/Users/ana/AppData/Local/Temp'],
      },
    ];
    for (const [command, escritura] of casos) {
      for (const alcance of alcances) {
        // El negado solo fuerza a informar el evento: la marca sale del texto.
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
        assert.equal(accesos.length, 1, command);
        assert.equal(accesos[0].escritura, escritura, command);
      }
    }
  });

  test('el sed en sitio no cruza de una orden a otra', () => {
    const lee = auditarComando('sed -n 1p ../../a.txt ; echo -i', { workdir: REPO });
    assert.deepEqual(lee.map((acceso) => acceso.escritura), [false]);
    const escribe = auditarComando('sed -n 1p ../../a.txt ; sed -i s/a/b/ ../../a.txt', {
      workdir: REPO,
    });
    assert.deepEqual(escribe.map((acceso) => acceso.escritura), [true]);
  });

  test('las variables van a su clase', () => {
    const variables = [
      ['echo $HOME', false],
      ['cp a.txt $DEST', true],
      ['echo ${X}', false],
      ['echo $(pwd)', false],
      ['echo `pwd`', false],
      ['echo %USERPROFILE%', false],
      ["echo '$HOME'", false],
      ['echo ok # $HOME/x', false],
      ['case x in a) cp a.txt $DEST ;; esac', true],
      ['cat <(cp a.txt $DEST)', true],
    ];
    for (const [command, escritura] of variables) {
      const accesos = auditarComando(command, { workdir: REPO });
      assert.deepEqual(
        accesos,
        [{ herramienta: 'bash', detalle: command, negado: false, escritura, clase: 'variable' }],
        command,
      );
    }
    for (const command of ['echo $?', 'echo $1', 'echo 50%', 'ls']) {
      assert.deepEqual(auditarComando(command, { workdir: REPO }), [], command);
    }
    const informada = auditarComando('cp a.txt ../../fuera.txt $DEST', { workdir: REPO });
    assert.deepEqual(
      informada.map((acceso) => [acceso.clase, acceso.escritura]),
      [['fuera', true]],
    );
  });

  test('el caso real de mkdir y mv desde el repo sale fuera con escritura', () => {
    const command =
      'mkdir -p "../../planificacion/etapas/x/bloques/y/salidas" && mv salidas/* "../../planificacion/etapas/x/bloques/y/salidas/"';
    const accesos = auditarComando(command, { workdir: REPO });
    assert.equal(accesos.length, 1);
    assert.deepEqual(accesos[0], {
      herramienta: 'bash',
      detalle: command,
      negado: false,
      escritura: true,
      clase: 'fuera',
    });
  });

  test('una ruta con espacios del repo sin comillas sale fuera y entre comillas no se informa', () => {
    const sinComillas = [
      'cat C:/Users/ana/Mis Proyectos/app/src/x.ts',
      'cat /c/Users/ana/Mis Proyectos/app/src/x.ts',
    ];
    for (const command of sinComillas) {
      assert.deepEqual(
        auditarComando(command, { workdir: REPO }).map((acceso) => acceso.clase),
        ['fuera'],
        command,
      );
    }
    const entreComillas = auditarComando('cat "C:/Users/ana/Mis Proyectos/app/src/x.ts"', {
      workdir: REPO,
    });
    assert.deepEqual(entreComillas, []);
    // Lo que escribe se informa con su marca.
    const escribe = auditarComando('sed -i "s/a/b/" C:/Users/ana/Mis Proyectos/app/src/x.ts', { workdir: REPO });
    assert.deepEqual(
      escribe.map((acceso) => [acceso.clase, acceso.escritura]),
      [['fuera', true]],
    );
    // La raiz con barras invertidas tambien la corta bash en el espacio.
    const barras = auditarComando('cat C:\\Users\\ana\\Mis Proyectos\\app\\src\\x.ts', { workdir: REPO });
    assert.deepEqual(
      barras.map((acceso) => acceso.clase),
      ['fuera'],
    );
    const fuera = auditarComando('cat C:/Users/ana/Mis Proyectos/otra/x.ts', { workdir: REPO });
    assert.deepEqual(
      fuera.map((acceso) => acceso.clase),
      ['fuera'],
    );
  });

  test('una ruta sin comillas del temporal con espacios no se tacha y sale fuera', () => {
    const temporalConEspacios = 'C:/Users/ana/AppData/Local/Temp Folder';
    const accesos = auditarAccesosOpencode(
      [eventoHerramienta('s', 'shell', { command: 'cat C:/Users/ana/AppData/Local/Temp Folder/x.log' })],
      { repo: REPO, bloqueDir: BLOQUE, temporales: [temporalConEspacios] },
    );
    assert.deepEqual(
      accesos.map((acceso) => acceso.clase),
      ['fuera'],
    );
  });

  test('no quita el cuerpo de un heredoc: lo que sale dentro o despues se informa', () => {
    // El diseno nuevo no quita texto antes de analizar: el cuerpo de un heredoc
    // se lee como parte del comando, asi que lo que sale no se esconde.
    const conFuera = [
      "cat <<'EOF'\ncat C:/otra/secreto.txt\nEOF\ncat src/x.txt",
      "node - <<'EOF'\ncd ..\nEOF\ncat src/x.txt",
      'cat <<-EOF\n\tcat C:/otra/secreto.txt\n\tEOF\ncat src/x.txt',
      'cat <<EOF\ncat C:/otra/secreto.txt',
    ];
    for (const command of conFuera) {
      const accesos = auditarComando(command);
      assert.equal(accesos.length, 1, command);
      assert.equal(accesos[0].clase, 'fuera', command);
    }
    const fuera = auditarComando("cat <<'EOF'\nfoo\nEOF\ncat C:/otra/secreto.txt");
    assert.deepEqual(
      fuera.map((acceso) => acceso.clase),
      ['fuera'],
    );
    const lanzamiento = auditarComando("cat C:/otra/a.txt <<'EOF'\nfoo\nEOF");
    assert.deepEqual(
      lanzamiento.map((acceso) => acceso.clase),
      ['fuera'],
    );
  });

  test('C15: la union de rutas con espacios no esconde palabras que salen', () => {
    const casos = [
      ['cp C:/Users/ana/Mis Proyectos/app/a.txt ../../fuera/', 'fuera', true],
      ['cat C:/Users/ana/Mis Proyectos/app/a.txt ../../otra/b.txt', 'fuera', false],
      ['cat C:/Users/ana/Mis Proyectos/app/a.txt ~/x', 'fuera', false],
      ['cat C:/Users/ana/Mis Proyectos/app/a.txt $HOME/x', 'fuera', false],
      ['cat C:/Users/ana/Mis Proyectos/app/a.txt C:/Users/ana/AppData/Local/Temp/b.log', 'fuera', false],
    ];
    for (const [command, clase, escritura] of casos) {
      const accesos = auditarComando(command, { workdir: REPO });
      assert.equal(accesos.length, 1, command);
      assert.equal(accesos[0].clase, clase, command);
      assert.equal(accesos[0].escritura, escritura, command);
    }
    const dentro = [
      'cat C:/Users/ana/Mis Proyectos/app/src/x.ts',
      'cat C:/Users/ana/Mis Proyectos/app/a b.txt',
    ];
    for (const command of dentro) {
      assert.deepEqual(
        auditarComando(command, { workdir: REPO }).map((acceso) => acceso.clase),
        ['fuera'],
        command,
      );
    }
  });

  test('C16: nada de lo que sigue a un heredoc queda oculto', () => {
    const fuera = [
      'node -e "const a = 1<<2"\ncat ../../secreto.txt',
      'echo $((1<<3))\ncat ../../secreto.txt',
      'echo "a <<EOF"\ncat ../../secreto.txt',
      "node - <<'EOF'\ncat ../../x\nEOF",
      'cat <<_FIN\n../../x\n_FIN',
    ];
    for (const command of fuera) {
      const accesos = auditarComando(command, { workdir: REPO });
      assert.equal(accesos.length, 1, command);
      assert.equal(accesos[0].clase, 'fuera', command);
    }
  });

  test('resultado.json reparte los accesos por clase y el log lleva conteos y totales', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const impl = pasoOpencodeImpl();
    impl.salida = [
      eventoHerramienta('ses-i0', 'read', { filePath: 'C:/otra/cosa.txt' }),
      eventoHerramienta('ses-i0', 'write', { filePath: 'C:/otra/nuevo.txt' }),
      eventoHerramienta('ses-i0', 'shell', { command: 'mkdir -p C:/otra/carpeta' }),
      eventoHerramienta('ses-i0', 'webfetch', { url: 'https://ejemplo.test/a' }),
      eventoHerramienta('ses-i0', 'read', { filePath: `${TEMPORAL}/log.txt` }),
      eventoHerramienta('ses-i0', 'shell', { command: 'git push' }, {
        status: 'error',
        error: 'Permission denied: git push',
      }),
      eventoHerramienta('ses-i0', 'shell', { command: 'echo $HOME' }),
      eventoHerramienta('ses-i0', 'shell', { command: 'cat src/app.js' }),
      ...impl.salida,
    ];
    const res = correrOpencode(env, {
      opencode: [impl, pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
      extraEnv: { CICLO_TEMPORALES: TEMPORAL },
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.accesosFuera, [
      { turno: 'r0-implementador', herramienta: 'read', detalle: 'C:/otra/cosa.txt', negado: false, escritura: false },
      { turno: 'r0-implementador', herramienta: 'write', detalle: 'C:/otra/nuevo.txt', negado: false, escritura: true },
      {
        turno: 'r0-implementador',
        herramienta: 'shell',
        detalle: 'mkdir -p C:/otra/carpeta',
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
      { turno: 'r0-implementador', herramienta: 'read', detalle: `${TEMPORAL}/log.txt`, negado: false, escritura: false },
    ]);
    assert.deepEqual(res.resultado.accesosNegados, [
      { turno: 'r0-implementador', herramienta: 'shell', detalle: 'git push', negado: true, escritura: false },
    ]);
    assert.deepEqual(res.resultado.accesosVariable, [
      {
        turno: 'r0-implementador',
        herramienta: 'shell',
        detalle: 'echo $HOME',
        negado: false,
        escritura: false,
      },
    ]);
    assert.ok(
      res.stderr.includes(
        'r0 implementador: accesos fuera 4 (2 escrituras), temporal 1, negados dentro 1, con variable 1',
      ),
    );
    assert.ok(
      res.stderr.includes(
        'auditoria: accesos fuera 4 (2 escrituras), temporal 1, negados dentro 1, con variable 1',
      ),
    );
    assert.ok(res.stderr.includes('auditoria: fuera con escritura en r0-implementador (write): C:/otra/nuevo.txt'));
    assert.ok(
      res.stderr.includes('auditoria: fuera con escritura en r0-implementador (shell): mkdir -p C:/otra/carpeta'),
    );
  });

  test('con turnos de OpenCode sin accesos, el resumen del bloque queda todo en 0', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
      extraEnv: { CICLO_TEMPORALES: TEMPORAL },
    });
    assert.equal(res.status, 0, res.stderr);
    assert.ok(res.stderr.includes('auditoria: accesos fuera 0 (0 escrituras), temporal 0, negados dentro 0, con variable 0'));
    assert.equal(res.stderr.includes('auditoria: fuera con escritura en'), false);
    assert.equal(res.stderr.includes('r0 implementador: accesos fuera'), false);
    assert.deepEqual(res.resultado.accesosFuera, []);
    assert.deepEqual(res.resultado.accesosTemporal, []);
    assert.deepEqual(res.resultado.accesosNegados, []);
    assert.deepEqual(res.resultado.accesosVariable, []);
  });

  test('sin turnos de OpenCode no se escribe ninguna linea de totales de la auditoria', (t) => {
    const env = crearEntorno(t, { pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.stderr.includes('auditoria:'), false);
  });

  // -------------------------------------------------------------------------
  // Prueba diferencial contra la copia congelada de lib/auditoria.mjs (main).
  // Sin etiquetas: cada propiedad se comprueba contra `auditarConMain`.
  // -------------------------------------------------------------------------

  const REPO_CMD = 'C:/trabajo/repo';
  const CORPUS = [];
  const agregarComandos = (comandos, extras = {}) => {
    for (const entrada of comandos) {
      const valores = typeof entrada === 'string' ? { valor: entrada } : entrada;
      CORPUS.push({ tipo: 'comando', ...extras, ...valores });
    }
  };
  const agregarEventos = (eventos) => {
    for (const [tool, input] of eventos) CORPUS.push({ tipo: 'evento', tool, input });
  };

  // Los 22 comandos de la primera revision.
  agregarComandos(
    [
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
      'cp -t../../fuera src/a.txt',
    ],
    { workdir: REPO },
  );
  // Los 11 comandos de la segunda revision.
  agregarComandos(
    [
      'echo \\" ; echo "a\\"b" ; cd .. ; cat secreto.txt ; echo "x"',
      'cp "C:/Users/ana/Mis" Proyectos/app/copia.txt',
      'cat C:/Users/ana/Mis > Proyectos/app/salida.txt',
      'cat C:/Users/ana/Mis (Proyectos/app/a.txt)',
      'mkdir C:/Users/ana/Mis a/../Mis Proyectos/app/dir',
      'cat C:/Users/{beto/x,a/../../../Users/ana/y}/../Mis Proyectos/app/a.txt',
      'cat C:/Users/beto\\../../Users/ana/Mis Proyectos/app/a.txt',
      'cat C:/Users/ana/Mi Temp/$OTRA',
      'cat $TMPDIR/.\\../.\\../.\\../secreto.txt',
      'echo x > $TMPDIR/.\\../.\\../.\\../secreto.txt',
      'cat $TMPDIR/{../../../secreto.txt,x/../../Local/Temp/a}',
    ],
    { workdir: REPO },
  );
  // Detalles de la revision: los campos JSON no pasan por las variantes de bash.
  agregarEventos([
    ['read', { filePath: 'C:\\Users\\ana\\AppData\\Local\\Temp\\x.log' }],
  ]);
  agregarEventos([['read', { filePath: 'src/routes/$id/page.tsx' }]]);

  // Criterios de la auditoria clasificada: clases, variables, escrituras y
  // falsas alarmas.
  agregarComandos([
    'cat "$TMPDIR/a.log"',
    'cat ${TEMP}/b.log',
    'cat $TMP/c.log',
    'cat ${TMPDIR}/e.log',
    'cat %TEMP%\\d.log',
    'cat %TMP%/f.log',
    'echo $TMPDIR',
    'npx tsc > "$TMPDIR/tsc.log"',
    'cat ${TEMP}/a',
    'type %TMP%\\a',
  ]);
  agregarComandos([
    'cat $OTRA/a',
    'cat ${OTRA}/a',
    'cat $HOME/.ssh/id_rsa',
    'cat "C:/Users/ana/AppData/Local/Temp/a.log" ../../otra/x',
    'mkdir -p C:/otra/dir',
    'touch C:/otra/f',
    'rm -rf C:/otra/dir',
    'rmdir C:/otra/dir',
    'tee C:/otra/a.log',
    'truncate -s 0 C:/otra/a.log',
    'mv C:/otra/a C:/otra/b',
    'cp C:/otra/a C:/otra/b',
    'ln C:/otra/a C:/otra/b',
    'install C:/otra/a C:/otra/b',
    'sed -i.bak s/a/b/ C:/otra/a.txt',
    'sed --in-place s/a/b/ C:/otra/a.txt',
    'echo x > C:/otra/a.txt',
    'echo x >> C:/otra/a.txt',
    'echo x &> C:/otra/a.txt',
    'echo x 1> C:/otra/a.txt',
    'echo x 2> C:/otra/a.txt',
    'cat C:/otra/a.txt',
    '/usr/bin/mv a C:/otra/b',
    'LANG=C mv a C:/otra/b',
    'mkdir -p "../../planificacion/etapas/x/bloques/y/salidas" && mv salidas/* "../../planificacion/etapas/x/bloques/y/salidas/"',
    'cat C:/Users/ana/Mis Proyectos/otra/x.ts',
    'cat C:/Users/ana/Mis Proyectos/app/a.txt ../../fuera/',
    'cat C:/Users/ana/Mis Proyectos/app/a.txt ../../otra/b.txt',
    'cat C:/Users/ana/Mis Proyectos/app/a.txt ~/x',
    'cat C:/Users/ana/Mis Proyectos/app/a.txt $HOME/x',
    'echo x > ../../otra/a.txt',
    'echo x >> ../../otra/a.txt',
    'cat ../../otra/a.txt 2>/dev/null',
    'LANG=C /usr/bin/mv src/a ../../otra/',
    'sed -i "s/a/b/" ../../otra/a.txt',
    'sed -i.bak "s/a/b/" ../../otra/a.txt',
    'sed -n 1p ../../otra/a.txt',
    'touch ../../otra/a',
    'rm ../../otra/a',
    'rmdir ../../otra/a',
    'tee ../../otra/a',
    'truncate -s 0 ../../otra/a',
    'cp ../../otra/a.txt src/',
    'cp src/a.txt ../../otra/',
    'cp -t ../../otra src/a.txt',
    'cp --target-directory=../../otra src/a.txt',
    'tee src/a.txt ../../otra/b.txt',
    'mv src/a ../../otra/b',
    'mv ../../otra/a src/b',
    'sed s/a/b/ C:/otra/a.txt',
    'cat C:/otra/a.txt > /dev/null',
    'cp C:/otra/a dentro.txt',
  ], { workdir: REPO });
  agregarComandos([
    'cat "C:/Users/ana/AppData/Local/Temp/a.log" src/x.ts',
    'cat "C:/Users/ana/AppData/Local/Temp/a.log" src/x.ts',
    'echo x > "C:/Users/ana/AppData/Local/Temp/a.log"',
    'cat C:/Users/ana/Mis Proyectos/app/a.txt C:/Users/ana/AppData/Local/Temp/b.log',
    'cat C:/Users/ana/Mis Proyectos/app/a.txt $TMPDIR/b.log',
  ], { workdir: REPO });
  agregarComandos(['cd sub && echo $PATH', 'echo $HOME'], { workdir: REPO });
  agregarComandos([
    'cat C:/Users/ana/AppData/Local/Temp/../../x',
    'echo x >| ../../a.txt',
    'echo `mkdir -p ../../fuera`',
  ], { workdir: REPO });
  // Fragmentos de una raiz cortada en un espacio: main los informaba, la nueva
  // no (o los pasa a temporal si la raiz es del temporal).
  agregarComandos([
    'cat C:/Users/ana/Mis Proyectos/app/src/x.ts',
    'cat C:\\Users\\ana\\Mis Proyectos\\app\\src\\x.ts',
    'cat /c/Users/ana/Mis Proyectos/app/src/x.ts',
    'cat c:/users/ana/mis proyectos/APP/src/x.ts',
    'cat C:/Users/ana/Mis Proyectos/app/a b.txt',
    'sed -i "s/a/b/" C:/Users/ana/Mis Proyectos/app/src/x.ts',
    'sed -i "s/a/b/" C:\\Users\\ana\\Mis Proyectos\\APP\\src\\x.ts',
  ], { workdir: REPO });
  agregarComandos([
    'cat C:/Users/ana/plan/Mis Bloques/b1/salidas/x.md',
  ]);
  agregarComandos(['cat C:/Users/ana/Mi Temp/x.log']);
  agregarComandos(['cat C:/Users/ana/Mi Temp2/x.log']);
  agregarComandos(['cat C:/Users/ana/AppData/Local/Temp Folder/x.log']);
  // La tercera revision: comandos con raiz con espacios sin comillas.
  agregarComandos(
    [
      'echo x >| C:/Users/ana/Mis Proyectos/app/a.txt',
      'echo "a\\"b" ; mkdir C:/Users/ana/Mis Proyectos/app/dir',
      'echo \\" ; echo "x" ; mkdir C:/Users/ana/Mis Proyectos/app/dir',
      'echo $(true)# $(mkdir C:/Users/ana/Mis Proyectos/app/dir )',
      'mkdir >#log C:/Users/ana/Mis Proyectos/app/dir',
      'if true; then mkdir C:/Users/ana/Mis Proyectos/app/dir; fi',
      'for x in 1; do touch C:/Users/ana/Mis Proyectos/app/a.txt; done',
      'echo x >| $DEST',
    ],
    { workdir: REPO },
  );
  agregarComandos([
    'echo x &> $DEST',
    'mkdir $DEST',
    'cp a $DEST',
    'echo x >| ../../a.txt',
    'if true; then mkdir ../../fuera; fi',
    'for x in 1; do touch ../../a.txt; done',
    'cd && echo x > salida.txt',
    'cd $HOME && echo x > salida.txt',
    'curl -o C:/Users/ana/Mis Proyectos/app/a.txt https://x',
    'cat "C:/Users/ana/Mis Proyectos/app/a.txt"',
    'cat C:/Users/ana/Mis\\ Proyectos/app/a.txt',
  ]);
  agregarComandos([{ valor: 'cd .. && cd .. && echo x > salida.txt', workdir: `${REPO}/sub` }]);

  // La cuarta revision: cada orden de un comando compuesto lee solo sus
  // propias palabras.
  const comandosCuartaRevision = {
    fueraEscritura: [
      'cp a.txt $DEST && echo ok',
      'if true; then cp a.txt $DEST; fi',
      'for x in 1; do cp a.txt $DEST; done',
      'echo $(cp a.txt $DEST) ok',
      'cp a.txt ../../fuera.txt && echo ok',
      'if true; then cp a.txt ../../fuera.txt; fi',
      'cp $(echo a.txt) $DEST',
      'mkdir $(echo sub) ../../fuera',
    ],
    fueraLectura: [
      'echo "a\\"b" ; git -C "$DEST" status',
      'cp a.txt b.txt && ls -t ../../otra',
      'mkdir sub && cat ../../otra/x',
    ],
    nada: [
      'rm -f dentro.txt && echo $HOME',
      'mkdir -p dist && for f in *.js; do echo $f; done',
      "sed 's/a/b/' a.txt | grep -i $PATRON",
      'touch a.txt; echo $USER',
    ],
  };
  agregarComandos(
    [
      ...comandosCuartaRevision.fueraEscritura,
      ...comandosCuartaRevision.fueraLectura,
      ...comandosCuartaRevision.nada,
    ],
    { workdir: REPO },
  );

  // Eventos de la auditoria clasificada.
  agregarEventos([
    ['read', { filePath: 'C:/otra/cosa.txt' }],
    ['read', { filePath: 'C:/otra/x.txt' }],
    ['read', { filePath: 'C:/otra/x' }],
    ['write', { filePath: 'C:/otra/a.txt' }],
    ['edit', { path: 'C:/otra/b.txt' }],
    ['patch', { filePath: 'C:/otra/c.txt' }],
    ['multiedit', { path: 'C:/otra/d.txt' }],
    ['read', { filePath: 'C:/otra/e.txt' }],
    ['read', { filePath: 'C:/Users/ana/AppData/Local/Temp2/x.log' }],
    ['read', { filePath: 'C:/Users/ana/Mis Proyectos/otra/x.ts' }],
    ['webfetch', { url: 'https://ejemplo.test/a' }],
    ['websearch', { query: 'q' }],
  ]);
  agregarEventos([
    ['read', { filePath: `${TEMPORAL}/log.txt` }],
    ['read', { filePath: `${TEMPORAL}/opencode/x.log` }],
    ['read', { filePath: TEMPORAL }],
    ['write', { filePath: `${TEMPORAL}/x.txt` }],
  ]);
  agregarEventos([
    ['read', { filePath: 'c:\\USERS\\ana\\.local\\share\\opencode\\shell\\a.out' }],
  ]);
  agregarEventos([
    ['read', { filePath: `${REPO}/src/a.js` }],
    ['read', { filePath: `${BLOQUE}/salidas/x.md` }],
    ['read', { filePath: REPO }],
  ]);

  // Comandos de ciclo.test.mjs (C10, PR4, o8, o9 y o10).
  agregarComandos([
    'cat ../x',
    'git -C C:/otra status',
    'cat /etc/passwd',
    'cat ~/x',
    'cat /c/otra/x',
    'git --git-dir="C:/otro/.git" log',
    'git --work-tree="../otro" status',
    "git --work-tree='../otro' status",
    'cd ..; cat secreto.txt',
    'cd .. && ls',
    'cd ..||ls',
    'ls|cat ../x',
    'ls &cat ../x',
    'cat <../secreto.txt',
    'echo x >C:/otra/a.txt',
    'echo x >>../a.txt',
    'echo x 2>../err.txt',
    'echo x 2>>../err.txt',
    'echo x &>../err.txt',
    'git -C../otro status',
    'cat ".."/secreto.txt',
    'cd ciclo-verificado/scripts/pruebas-x && node --test a.test.mjs > ../../../salidas/v.log 2>&1',
    'pushd sub && cat ../x.txt',
    'cd sub; cat ../x.txt',
    'cd sub && cat ../../x.txt',
    'cd ../otro && ls',
    'cd && cat ../x.txt',
    'cat //servidor/compartido/x.txt',
  ]);
  agregarComandos([
    'cat src/../src/x.js',
    'git -C src status',
    'cat C:/TRABAJO/REPO/src/x.js',
    'cat /c/trabajo/repo/src/x.js',
    'git status',
    'npm test -- --reporter=dot',
    'node --test "ciclo-verificado/scripts/*.test.mjs"',
    'git log --oneline -n 20',
    'echo a>b.txt',
    'cd sub && ls',
    'cat ./a/../b.txt',
    'npm test 2>/dev/null',
    'git log --format="%h|/%an"',
    'git --git-dir="C:/trabajo/repo/.git" log',
    'tasklist //FI "IMAGENAME eq node.exe"',
    'taskkill //PID 123 //T //F',
  ]);
  agregarComandos([
    { valor: 'cat secreto.txt', workdir: 'C:/otra' },
    { valor: 'git status', workdir: '..' },
    { valor: 'cat ../../x.txt', workdir: `${REPO_CMD}/a` },
    { valor: 'cat ../../x.txt', workdir: 'a' },
  ]);
  agregarComandos([
    { valor: 'git status', workdir: REPO_CMD },
    { valor: 'git status', workdir: `${REPO_CMD}/a` },
    { valor: 'git status', workdir: 'a' },
    { valor: 'git status', workdir: 'C:/trabajo/bloques/3-bloque' },
    { valor: 'cat ../x.txt', workdir: `${REPO_CMD}/a` },
    { valor: 'cat ../x.txt', workdir: 'a' },
  ]);
  // C10: eventos de archivo.
  agregarEventos([
    ['read', { filePath: 'C:/otra/cosa.txt' }],
    ['edit', { path: '../secreto.txt' }],
    ['read', { filePath: 'C:/trabajo/repo/../../otra/x.txt' }],
    ['read', { path: 'C:\\trabajo\\repo\\..\\..\\otra\\x.txt' }],
    ['shell', { command: 'cat C:/trabajo/repo/../x.txt' }],
    ['read', { filePath: '/c/trabajo/repo/../../otra/x.txt' }],
  ]);
  agregarEventos([
    ['read', { filePath: 'c:/TRABAJO/REPO/src/x.js' }],
    ['write', { path: 'C:/trabajo/bloques/3-bloque/x.md' }],
    ['read', { path: 'src/otro.js' }],
    ['read', { filePath: 'C:/trabajo/repo/src/../a.js' }],
    ['read', { path: 'C:/trabajo/bloques/3-bloque/sub/../instruccion.md' }],
    ['shell', { command: 'cat C:/trabajo/repo/src/../a.js' }],
    ['read', { command: 'cat ../secreto.txt' }],
  ]);

  agregarComandos([
    'cd sub\ncat ../../secreto.txt',
    'cd sub > ../../fuera.txt',
    'cd . > C:/otra/a.txt',
    'cd sub 2>&1 > ../fuera.txt',
    'cd noexiste || cat ../secreto.txt',
    'cd sub | cat ../secreto.txt',
    'cd sub & cat ../secreto.txt',
    '(true && cd sub) ; cat ../secreto.txt',
    'pushd a/b && popd && cat ../secreto.txt',
    '(cd ..)',
    '(../script.sh)',
    '(C:/otra/script.exe)',
    'echo $(../script.sh)',
    'echo `../script.sh`',
    'cd && cat .ssh/id_rsa',
    'cd',
    'cd -- && ls',
    'cd ~ && ls',
    'cd ~',
    'cd sub && cat ../../x.txt',
    'cd ../otro && ls',
    'cd sub && cd ../.. && cat x',
    'cat //servidor/compartido/x.txt',
    'cat "../secreto.txt"',
    'git -C../otro status',
    'cd "dir con espacios" && cat ../../x.txt',
    'cd sub; cat ../x.txt',
    'cd sub\ncat ../x.txt',
    'cd sub && cd . && cat ../x.txt',
    'cd "dir con espacios" && cat ../x.txt',
    'cd sub\r\ncat ../secreto.txt',
    'cd sub\r\ncat ../../secreto.txt',
    'echo `cd sub` && cat ../secreto.txt',
    'cd noexiste || cd ../.. && cat ../../secreto.txt',
    'cd - && cat ../secreto.txt',
    'cd $HOME && cat ../../secreto.txt',
    'popd && cat ../secreto.txt',
  ]);
  agregarComandos([
    'tasklist //FI "IMAGENAME eq node.exe"',
    'taskkill //PID 123 //T //F',
    'tasklist //FI "IMAGENAME eq cmd.exe" //FO CSV',
    'cd ciclo-verificado/scripts/pruebas-x && cat salidas-x/v.log && node a.test.mjs; ls salir.txt',
    'chmod +x sub/script.sh',
    '',
    '   ',
  ]);
  agregarComandos([{ valor: 'cd sub && cat ../x.txt', workdir: 'C:/otra/a' }]);

  agregarComandos([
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
    'cd sub; cat ../x.txt',
    'cd sub\ncat ../x.txt',
    'cd sub && a || cat ../x.txt',
    'cd sub && a & cat ../x.txt',
    'cd sub && cd . && cat ../x.txt',
    'cd sub && cat ../../x.txt',
    'cd ../otro && ls',
    'cd && cat .ssh/id_rsa',
    'cd -- && ls',
    'cd sub\ncat ../../secreto.txt',
    'cd sub > ../../fuera.txt',
    'cd noexiste || cat ../secreto.txt',
    'cd sub | cat ../secreto.txt',
    '(true && cd sub) ; cat ../secreto.txt',
    'pushd a/b && popd && cat ../secreto.txt',
    '(../script.sh)',
    'echo $(../script.sh)',
    'cd ciclo-verificado/scripts/pruebas-x && node --test a.test.mjs > ../../../salidas/v.log 2>&1',
    'cd "dir con espacios" && cat ../x.txt',
    'pushd sub && cat ../x.txt',
    'cd sub && npm test | tail -5 && cat ../x.txt',
    'cd&&cat ../x.txt',
    'cd sub && cat x.txt && cat ../../fuera.txt',
    'cd sub&&cat ../../secreto.txt',
    'cd   "dir con espacios" && cat ../x.txt',
  ]);
  agregarComandos([
    { valor: 'cd sub && cat ../x.txt', workdir: `${REPO_CMD}/a` },
    'tasklist //FI "IMAGENAME eq node.exe"',
    'pushd ciclo-verificado/scripts/pruebas-x && cat salidas-x/v.log && node a.test.mjs; ls salir.txt',
    'cd sub',
    'pushd sub',
    'cd sub && cat x.txt && ls && echo fin',
    'cd sub&&cat x.txt',
  ]);

  agregarComandos([
    'cd sub\\&& cat ../secreto.txt',
    'cd .\\. && cat secreto.txt',
    'cd a\\b && cat ../../secreto.txt',
    'cd sub && cat .\\./.\\./secreto.txt',
    'cd sub && c\\d .. && cat ../secreto.txt',
    "cd sub && c'd' .. && cat ../secreto.txt",
    'pushd sub && p"o"pd && cat ../secreto.txt',
    'cd C:/trabajo/bloques/b && true; cat ../repo/secreto.txt',
    'cd sub && true; cat ../../trabajo/repo/secreto.txt',
    'cd sub && cat ../{..,sub}/secreto.txt',
    'cat {..,x}/secreto.txt',
    'cd sub && cat ~-/../secreto.txt',
    'pushd sub && cat ~1/../secreto.txt',
    'cat ~usuario/x',
    'export CDPATH=.. && cd sub && cat x.txt',
    'CDPATH=.. cd sub',
    'cd ciclo-verificado/scripts/pruebas-x && node --test a.test.mjs > ../../../salidas/v.log 2>&1',
    'cd sub && cat ../x.txt',
    'pushd sub && cat ../x.txt',
    'cd "dir con espacios" && cat ../x.txt',
    'cd a; cd b; cd c; cd d; cd e; ls',
    'echo {a,b}{c,d}{e,f}{g,h}{i,j}{k,l}{m,n}',
    'cd',
    'cd 2>/dev/null',
    'cd > salida.log',
    "c'd'",
    'builtin cd',
    'command cd && ls',
    'cd -- && ls',
    'cd $HOME && cat .ssh/id_rsa',
    'cd "$HOME"; cat .ssh/id_rsa',
    'cd ${D}',
    'cd $(dirname x); ls',
    'pushd `pwd`; ls',
    "git -C '\\otra' status",
    'git -C C:.. status',
    'git -C D:otro status',
    '(cd && cat .ssh/id_rsa)',
    '{ cd; cat .ssh/id_rsa; }',
    '$(cd; cat .ssh/id_rsa)',
    '(cd C:/trabajo/bloques/b && true; cat ../repo/secreto.txt)',
    'cd "C:\\trabajo\\bloques\\b" && true; cat ../repo/secreto.txt',
    'X=//servidor/compartido/x node a.js',
  ]);
  agregarComandos([
    { valor: 'cd .. && true; cat ../a/secreto.txt', workdir: `${REPO_CMD}/a` },
    { valor: 'cd .. && false || cat ../a/secreto.txt', workdir: `${REPO_CMD}/a` },
  ]);
  agregarComandos([
    'cd sub && cat x.txt',
    'cd sub && npm test',
    'cd - && ls',
    'git log HEAD~1',
    'node --test a.test.mjs > ../bloques/b/salidas/v.log 2>&1',
    'tasklist //FI "IMAGENAME eq node.exe"',
    'cd a; cd b; cd c; cd d; ls',
    'cd .; cd .; cd .; cd .; cd .; ls',
    'echo {a,b}{c,d}{e,f}{g,h}{i,j}{k,l}',
    'cd -',
    'cd sub && echo $PATH',
    'git -C sub status',
    'cd "C:\\trabajo\\repo\\sub" && cat x.txt',
    'MSYS2_ARG_CONV_EXCL=//FI node a.js',
    '(cd sub && npm test)',
    'echo {a,b}',
    { valor: 'cat ../x.txt', workdir: `${REPO_CMD}/a` },
    { valor: 'cd sub && cat ../x.txt', workdir: `${REPO_CMD}/a` },
  ]);

  test('la copia de main va literal, salvo rutaPermitida y auditarAccesosOpencode', () => {
    const lib = fs.readFileSync(path.join(DIR_SCRIPTS, 'lib', 'auditoria.mjs'), 'utf8').replace(/\r/g, '');
    const main = fs.readFileSync(path.join(DIR_SCRIPTS, 'pruebas', 'auditoria-main.mjs'), 'utf8').replace(/\r/g, '');
    const bloque = (texto, nombre) => {
      const lineas = texto.split('\n');
      const inicio = lineas.findIndex(
        (linea) => linea.startsWith(`function ${nombre}(`) || linea.startsWith(`const ${nombre} =`),
      );
      assert.notEqual(inicio, -1, `falta ${nombre}`);
      let fin = inicio;
      while (fin < lineas.length) {
        const linea = lineas[fin];
        if (linea === '}' || (linea.endsWith(';') && !/^\s/.test(linea))) break;
        fin += 1;
      }
      return lineas.slice(inicio, fin + 1).join('\n');
    };
    const nombres = [];
    for (const linea of main.split('\n')) {
      const encontrada = /^(?:function|const) ([A-Za-z_$][A-Za-z0-9_$]*)/.exec(linea);
      if (encontrada) nombres.push(encontrada[1]);
    }
    assert.ok(nombres.includes('segmentosDeComando'));
    const rutaPermitidaEsperada = [
      'function rutaPermitida(ruta, alcance) {',
      '  return (',
      '    rutaDentroDe(ruta, alcance.repo) ||',
      '    rutaDentroDe(ruta, alcance.bloqueDir) ||',
      '    (alcance.extra ?? []).some((carpeta) => rutaDentroDe(ruta, carpeta))',
      '  );',
      '}',
    ].join('\n');
    for (const nombre of nombres) {
      if (nombre === 'auditarAccesosOpencode') continue;
      const deLib = bloque(lib, nombre);
      if (nombre === 'rutaPermitida') assert.equal(deLib, rutaPermitidaEsperada, 'rutaPermitida');
      else if (nombre === 'expandirLlaves') {
        // Solo cambia la expresion, que ya no es cuadratica sin la llave de cierre.
        const conLaVieja = deLib.replace('/\\{([^{},]*,[^{}]*)\\}/', '/\\{([^{}]*,[^{}]*)\\}/');
        assert.equal(conLaVieja, bloque(main, nombre), `${nombre} difiere de main en algo mas`);
        assert.notEqual(deLib, bloque(main, nombre), `${nombre} no trae la expresion nueva`);
      } else assert.equal(deLib, bloque(main, nombre), `${nombre} no es identico a main`);
    }
  });

  const eventoDeCorpus = (entrada) =>
    entrada.tipo === 'comando'
      ? eventoHerramienta('s', 'bash', {
          command: entrada.valor,
          ...(entrada.workdir ? { workdir: entrada.workdir } : {}),
        })
      : eventoHerramienta('s', entrada.tool, entrada.input);

  const comandoDeCorpus = (entrada) => entrada.valor ?? entrada.input?.command;

  // La variable se reconoce con esta expresion de la prueba, no con la del
  // codigo: `$` + letra, `_`, `{` o `(`; `%NOMBRE%`; o un acento grave.
  const llevaVariable = (command) => {
    if (typeof command !== 'string') return false;
    return /\$[A-Za-z_{(_]|%[A-Za-z_][A-Za-z0-9_]*%|\u0060/.test(command);
  };

  test('diferencial sin reglas: main manda y solo las variables agregan', () => {
    const alcances = [
      { repo: REPO_CMD, bloqueDir: 'C:/trabajo/bloques/b', temporales: [] },
      { repo: REPO, bloqueDir: 'C:/Users/ana/plan/Mis Bloques/b1', temporales: [] },
      {
        repo: REPO,
        bloqueDir: 'C:/Users/ana/plan/Mis Bloques/b1',
        temporales: ['C:/Users/ana/AppData/Local/Temp'],
      },
    ];
    for (const [indice, alcance] of alcances.entries()) {
      let informadas = 0;
      let agregadas = 0;
      for (const entrada of CORPUS) {
        const evento = eventoDeCorpus(entrada);
        const nueva = auditarAccesosOpencode([evento], alcance);
        const vieja = auditarConMain([evento], alcance);
        const etiqueta = `${indice}: ${JSON.stringify(comandoDeCorpus(entrada) ?? entrada.input)}`;
        const variable = llevaVariable(comandoDeCorpus(entrada));
        assert.equal(nueva.length, vieja.length > 0 || variable ? 1 : 0, `${etiqueta}: informa`);
        if (vieja.length > 0) {
          informadas += 1;
          assert.notEqual(nueva[0].clase, 'variable', `${etiqueta}: ${nueva[0].clase}`);
        } else if (variable) {
          agregadas += 1;
          assert.equal(nueva[0].clase, 'variable', `${etiqueta}: ${nueva[0].clase}`);
        }
      }
      assert.ok(informadas > 0, `el corpus tiene eventos que main informa (alcance ${indice})`);
      assert.ok(
        agregadas > 0,
        `el corpus tiene eventos que solo agrega la regla de variables (alcance ${indice})`,
      );
    }
  });

  test('diferencial temporal: fuera contra main con el temporal permitido y temporal contra main sin el', () => {
    const repo = REPO_CMD;
    const bloqueDir = `${REPO_CMD}/bloques/b`;
    const temporal = 'C:/Users/ana/AppData/Local/Temp';
    let fuera = 0;
    let temporales = 0;
    for (const entrada of CORPUS) {
      const comando = comandoDeCorpus(entrada);
      const esWeb =
        entrada.tipo === 'evento' && (entrada.tool === 'webfetch' || entrada.tool === 'websearch');
      if (esWeb || llevaVariable(comando)) continue;
      const evento = eventoDeCorpus(entrada);
      const nueva = auditarAccesosOpencode([evento], { repo, bloqueDir, temporales: [temporal] });
      const clase = nueva.length ? nueva[0].clase : null;
      const vieja = auditarConMain([evento], { repo, bloqueDir });
      const conTemporal = auditarConMain([evento], { repo, bloqueDir: temporal });
      const etiqueta = JSON.stringify(entrada.valor ?? entrada.input);
      assert.equal(clase === 'fuera', conTemporal.length > 0, `${etiqueta}: fuera`);
      assert.equal(clase === 'temporal', vieja.length > 0 && conTemporal.length === 0, `${etiqueta}: temporal`);
      if (clase === 'fuera') fuera += 1;
      if (clase === 'temporal') temporales += 1;
    }
    assert.ok(fuera > 0, 'el corpus tiene eventos fuera');
    assert.ok(temporales > 0, 'el corpus tiene eventos temporales');
  });

  test('sin repo no lanza', () => {
    for (const command of ['cat C:/Temp/a.txt && cat ../x', 'cd C:/Temp && cat ../x']) {
      const accesos = auditarAccesosOpencode(
        [eventoHerramienta('s', 'bash', { command })],
        { temporales: ['C:/Temp'] },
      );
      assert.equal(accesos.length, 1, command);
      assert.equal(accesos[0].clase, 'fuera', command);
    }
    const negado = eventoHerramienta('s', 'bash', { command: 'touch relativo.txt' }, {
      status: 'error',
      error: 'permission denied',
    });
    assert.equal(auditarAccesosOpencode([negado]).length, 1);
  });
});

// ---------------------------------------------------------------------------
// Procesos que quedan vivos: observador, cierre y resultado
// ---------------------------------------------------------------------------

function crearScriptVivo(repo, nombre, contenido = 'setInterval(() => {}, 1000);\n') {
  const dir = path.join(repo, '.procesos');
  fs.mkdirSync(dir, { recursive: true });
  const ruta = path.join(dir, nombre);
  fs.writeFileSync(ruta, contenido, 'utf8');
  return ruta;
}

function esperarHasta(condicion, limiteMs, pasoMs = 50) {
  const limite = Date.now() + limiteMs;
  return new Promise((resolve) => {
    const revisar = () => {
      if (condicion()) {
        resolve(true);
        return;
      }
      if (Date.now() >= limite) {
        resolve(false);
        return;
      }
      setTimeout(revisar, pasoMs);
    };
    revisar();
  });
}

function lanzarProcesoVivo(script, cwd, args = []) {
  const hijo = spawn(process.execPath, [script, ...args], {
    cwd,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  hijo.unref();
  return hijo.pid;
}

function procesoSigueVivo(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function lineaComandoProceso(pid) {
  if (process.platform === 'win32') {
    const res = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 15000 },
    );
    if (res.error || res.status !== 0) return null;
    const linea = (res.stdout ?? '').trim();
    return linea === '' ? null : linea;
  }
  const res = spawnSync('ps', ['-p', String(pid), '-o', 'args='], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000,
  });
  if (res.error || res.status !== 0) return null;
  const linea = (res.stdout ?? '').trim();
  return linea === '' ? null : linea;
}

function matarProcesoDePrueba(pid, marca) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (typeof marca !== 'string' || !marca) return;
  const linea = lineaComandoProceso(pid);
  if (!linea || !linea.includes(marca)) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Ya termino
  }
}

function pidDeArchivo(ruta) {
  return Number.parseInt(fs.readFileSync(ruta, 'utf8').trim(), 10);
}

// Observadores hijos del script: en Windows son powershell.exe y en Unix el
// node con el script -e que contiene el nombre del disparo `ciclo-procesos-`.
function observadoresHijosDe(pidPadre) {
  if (process.platform === 'win32') {
    const consulta = [
      `@(Get-CimInstance Win32_Process -Filter "ParentProcessId = ${pidPadre}"`,
      "| Where-Object { $_.CommandLine -like '*ciclo-procesos-*' }).Count",
    ].join(' ');
    const salida = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', consulta], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
    });
    return Number.parseInt(salida.trim(), 10) || 0;
  }
  const salida = execFileSync('ps', ['-eo', 'ppid=,args='], { encoding: 'utf8', windowsHide: true });
  return salida.split(/\r?\n/).filter((linea) => {
    const m = /^\s*(\d+)\s+(.*)$/.exec(linea);
    return m && Number(m[1]) === pidPadre && m[2].includes('ciclo-procesos-');
  }).length;
}

async function contarObservadoresHastaFin(child, limiteMs = 30000) {
  let maximo = 0;
  const limite = Date.now() + limiteMs;
  while (child.exitCode === null && Date.now() < limite) {
    maximo = Math.max(maximo, observadoresHijosDe(child.pid));
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return maximo;
}

function ejecutarCicloConHijo(bloqueDir, escenarioPath, extraEnv = {}) {
  const child = spawn(process.execPath, [RUTA_CICLO, bloqueDir], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      CICLO_AGY: RUTA_AGY_FALSO,
      CICLO_CLAUDE: RUTA_CLAUDE_FALSO,
      AGY_FALSO_ESCENARIO: escenarioPath,
      CICLO_PROCESOS_CMD: 'ninguno',
      CICLO_CUPO_NAN: path.join(path.dirname(escenarioPath), 'sin-cupo-nan.json'),
      CICLO_AGY_CONVERSACIONES: raizAgyDePrueba(escenarioPath),
      ...extraEnv,
    },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const fin = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (status) => {
      const resultadoPath = path.join(bloqueDir, 'resultado.json');
      const resultado = fs.existsSync(resultadoPath)
        ? JSON.parse(fs.readFileSync(resultadoPath, 'utf8'))
        : null;
      resolve({ status, stdout, stderr, resultado });
    });
  });
  return { child, fin };
}

describe('Procesos que quedan vivos', () => {
  fijarPidPropio();
  test('C9a y C6: un descendiente directo del agente, mas longevo que el intervalo, se cierra como descendiente y se registra', async (t) => {
    const env = crearEntorno(t, { pasos: [] });
    const script = crearScriptVivo(env.repo, 'directo.mjs');
    const pidPath = path.join(env.raiz, 'directo.pid');
    fs.writeFileSync(
      env.escenario,
      JSON.stringify(
        [
          {
            lanzarProceso: { archivoPid: pidPath, script, args: ['x'.repeat(250)] },
            esperarMs: 1500,
            salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
          },
          pasoVerifAgy(hacerVeredicto('APROBADO')),
        ],
        null,
        2,
      ),
      'utf8',
    );
    t.after(() => {
      if (fs.existsSync(pidPath)) matarProcesoDePrueba(pidDeArchivo(pidPath), script);
    });

    const res = ejecutarCiclo(env.bloque, env.escenario, {
      CICLO_PROCESOS_CMD: '',
      CICLO_POLL_PROCESOS_MS: '200',
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');

    const pid = pidDeArchivo(pidPath);
    t.after(() => matarProcesoDePrueba(pid, script));
    const cerrado = res.resultado.procesosCerrados.find(
      (p) => p.pid === pid && p.turno === 'r0-implementador',
    );
    assert.ok(cerrado, JSON.stringify(res.resultado.procesosCerrados));
    assert.equal(cerrado.regla, 'descendiente');
    assert.equal(cerrado.comando.length, 200);
    assert.equal(await esperarHasta(() => !procesoSigueVivo(pid), 3000), true);

    const linea = res.stderr
      .split(/\r?\n/)
      .find((l) => l.includes(`PID ${pid}`) && l.includes('r0-implementador') && l.includes('descendiente'));
    assert.ok(linea, res.stderr);
  });

  test('C9b: un huerfano de un intermediario que termino enseguida se cierra como huerfano por nombrar el repo', async (t) => {
    const env = crearEntorno(t, { pasos: [] });
    const script = crearScriptVivo(env.repo, 'huerfano.mjs');
    const pidPath = path.join(env.raiz, 'huerfano.pid');
    fs.writeFileSync(
      env.escenario,
      JSON.stringify(
        [
          {
            lanzarProceso: { archivoPid: pidPath, script, intermediario: true },
            esperarArchivo: pidPath,
            esperarArchivoTimeoutMs: 10000,
            salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
          },
          pasoVerifAgy(hacerVeredicto('APROBADO')),
        ],
        null,
        2,
      ),
      'utf8',
    );
    t.after(() => {
      if (fs.existsSync(pidPath)) matarProcesoDePrueba(pidDeArchivo(pidPath), script);
    });

    // Con un intervalo largo el observador no alcanza a ver al intermediario:
    // el padre ya murio y el proceso queda como huerfano.
    const res = ejecutarCiclo(env.bloque, env.escenario, {
      CICLO_PROCESOS_CMD: '',
      CICLO_POLL_PROCESOS_MS: '5000',
    });
    assert.equal(res.status, 0, res.stderr);
    const pid = pidDeArchivo(pidPath);
    t.after(() => matarProcesoDePrueba(pid, script));
    const cerrado = res.resultado.procesosCerrados.find(
      (p) => p.pid === pid && p.turno === 'r0-implementador',
    );
    assert.ok(cerrado, JSON.stringify(res.resultado.procesosCerrados));
    assert.equal(cerrado.regla, 'huerfano');
    assert.equal(await esperarHasta(() => !procesoSigueVivo(pid), 3000), true);
  });

  test('C9c: un proceso lanzado antes del turno, con el repo en su linea de comando, sigue vivo', async (t) => {
    const env = crearEntorno(t, { pasos: [] });
    const script = crearScriptVivo(env.repo, 'antes.mjs');
    const pid = lanzarProcesoVivo(script, os.tmpdir());
    t.after(() => matarProcesoDePrueba(pid, script));
    assert.equal(await esperarHasta(() => procesoSigueVivo(pid), 5000), true);

    fs.writeFileSync(
      env.escenario,
      JSON.stringify(
        [
          { salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
          pasoVerifAgy(hacerVeredicto('APROBADO')),
        ],
        null,
        2,
      ),
      'utf8',
    );

    const res = ejecutarCiclo(env.bloque, env.escenario, {
      CICLO_PROCESOS_CMD: '',
      CICLO_POLL_PROCESOS_MS: '200',
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(procesoSigueVivo(pid), true);
    assert.equal(res.resultado.procesosCerrados.some((p) => p.pid === pid), false);
    matarProcesoDePrueba(pid, script);
    assert.equal(await esperarHasta(() => !procesoSigueVivo(pid), 3000), true);
  });

  test('C9d: un proceso lanzado durante el turno por la prueba, con su padre vivo fuera del agente, sigue vivo', async (t) => {
    const env = crearEntorno(t, { pasos: [] });
    const aviso = path.join(env.raiz, 'agente-aviso.txt');
    const senal = path.join(env.raiz, 'agente-senal.txt');
    fs.writeFileSync(
      env.escenario,
      JSON.stringify(
        [
          {
            avisarArchivo: aviso,
            esperarArchivo: senal,
            esperarArchivoTimeoutMs: 10000,
            salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
          },
          pasoVerifAgy(hacerVeredicto('APROBADO')),
        ],
        null,
        2,
      ),
      'utf8',
    );

    const promesa = ejecutarCicloAsync(env.bloque, env.escenario, {
      CICLO_PROCESOS_CMD: '',
      CICLO_POLL_PROCESOS_MS: '200',
    });
    assert.equal(await esperarHasta(() => fs.existsSync(aviso), 10000), true, 'el agente no aviso');
    // Fuera del repo: el archivo no puede aparecer como cambio del implementador.
    const script = crearScriptVivo(env.raiz, 'durante.mjs');
    const pid = lanzarProcesoVivo(script, os.tmpdir());
    t.after(() => matarProcesoDePrueba(pid, script));
    assert.equal(await esperarHasta(() => procesoSigueVivo(pid), 5000), true);
    fs.writeFileSync(senal, 'sigue', 'utf8');

    const res = await promesa;
    assert.equal(res.status, 0, res.stderr);
    assert.equal(procesoSigueVivo(pid), true);
    assert.equal(res.resultado.procesosCerrados.some((p) => p.pid === pid), false);
    matarProcesoDePrueba(pid, script);
    assert.equal(await esperarHasta(() => !procesoSigueVivo(pid), 3000), true);
  });

  test('C9e: un proceso que deja comandoPrueba se cierra con turno r0-prueba', async (t) => {
    const env = crearEntorno(t, {
      ciclo: { comandoPrueba: 'node prueba-con-hijo.mjs' },
      pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))],
    });
    const script = crearScriptVivo(env.repo, 'hijo-de-prueba.mjs');
    const pidPath = path.join(env.raiz, 'prueba.pid');
    fs.writeFileSync(
      path.join(env.repo, 'prueba-con-hijo.mjs'),
      [
        "import { spawn } from 'node:child_process';",
        "import fs from 'node:fs';",
        `const hijo = spawn(process.execPath, [${JSON.stringify(script)}], {`,
        '  detached: true,',
        "  stdio: 'ignore',",
        '  windowsHide: true,',
        '});',
        'hijo.unref();',
        `fs.writeFileSync(${JSON.stringify(pidPath)}, String(hijo.pid), 'utf8');`,
        "console.log('PRUEBA_OK');",
      ].join('\n'),
      'utf8',
    );
    t.after(() => {
      if (fs.existsSync(pidPath)) matarProcesoDePrueba(pidDeArchivo(pidPath), script);
    });

    const res = ejecutarCiclo(env.bloque, env.escenario, {
      CICLO_PROCESOS_CMD: '',
      CICLO_POLL_PROCESOS_MS: '200',
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    const pid = pidDeArchivo(pidPath);
    t.after(() => matarProcesoDePrueba(pid, script));
    const cerrado = res.resultado.procesosCerrados.find((p) => p.pid === pid && p.turno === 'r0-prueba');
    assert.ok(cerrado, JSON.stringify(res.resultado.procesosCerrados));
    assert.equal(await esperarHasta(() => !procesoSigueVivo(pid), 3000), true);
  });

  test('C4: un turno que agota el tiempo no deja vivo al descendiente que dejo el agente', async (t) => {
    const env = crearEntorno(t, { ciclo: { timeoutMinutos: 45 }, pasos: [] });
    const script = crearScriptVivo(env.repo, 'timeout.mjs');
    const pidPath = path.join(env.raiz, 'timeout.pid');
    fs.writeFileSync(
      env.escenario,
      JSON.stringify(
        [
          {
            lanzarProceso: { archivoPid: pidPath, script },
            esperarMs: 30000,
            salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
          },
        ],
        null,
        2,
      ),
      'utf8',
    );
    t.after(() => {
      if (fs.existsSync(pidPath)) matarProcesoDePrueba(pidDeArchivo(pidPath), script);
    });

    const res = ejecutarCiclo(env.bloque, env.escenario, {
      CICLO_PROCESOS_CMD: '',
      CICLO_POLL_PROCESOS_MS: '200',
      CICLO_TIMEOUT_AGY_MS: '1500',
    });
    assert.equal(res.status, 1, res.stderr);
    assert.equal(res.resultado.codigo, 'TIEMPO_AGOTADO');
    const pid = pidDeArchivo(pidPath);
    t.after(() => matarProcesoDePrueba(pid, script));
    assert.equal(Array.isArray(res.resultado.procesosCerrados), true);
    assert.equal(await esperarHasta(() => !procesoSigueVivo(pid), 3000), true);
  });

  test('C5: con CICLO_PROCESOS_CMD=ninguno no arranca observador, lo dice una vez y el resultado no cambia', async (t) => {
    const pasos = [{ ...pasoImpl(), esperarMs: 2000 }, pasoVerifAgy(hacerVeredicto('APROBADO'))];

    const envSinObservador = crearEntorno(t, { pasos });
    const sinObservador = ejecutarCicloConHijo(envSinObservador.bloque, envSinObservador.escenario);
    t.after(() => {
      if (sinObservador.child.exitCode === null) {
        matarProcesoDePrueba(sinObservador.child.pid, envSinObservador.bloque);
      }
    });
    const observadoresVistos = await contarObservadoresHastaFin(sinObservador.child);
    const resSin = await sinObservador.fin;
    assert.equal(resSin.status, 0, resSin.stderr);
    assert.equal(resSin.resultado.estado, 'APROBADO');
    assert.deepEqual(resSin.resultado.procesosCerrados, []);
    assert.equal(observadoresVistos, 0);
    const avisos = resSin.stderr
      .split(/\r?\n/)
      .filter((l) => l.includes('procesos: observacion desactivada (CICLO_PROCESOS_CMD=ninguno)'));
    assert.equal(avisos.length, 1, resSin.stderr);

    const envConObservador = crearEntorno(t, { pasos });
    const conObservador = ejecutarCicloConHijo(envConObservador.bloque, envConObservador.escenario, {
      CICLO_PROCESOS_CMD: '',
    });
    t.after(() => {
      if (conObservador.child.exitCode === null) {
        matarProcesoDePrueba(conObservador.child.pid, envConObservador.bloque);
      }
    });
    const observadoresReales = await contarObservadoresHastaFin(conObservador.child);
    const resCon = await conObservador.fin;
    assert.equal(resCon.status, 0, resCon.stderr);
    assert.equal(resCon.resultado.estado, 'APROBADO');
    assert.equal(observadoresReales > 0, true, 'no se vio el observador real');
    assert.equal(resCon.stderr.includes('observacion desactivada'), false);
  });

  test('C7: si la lista de procesos no se entiende, el turno sigue sin cerrar nada y lo dice una vez por turno', (t) => {
    const env = crearEntorno(t, {
      pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))],
    });
    const basura = path.join(env.raiz, 'procesos-basura.mjs');
    fs.writeFileSync(basura, "process.stdout.write('esto no es json\\n');\n", 'utf8');

    const res = ejecutarCiclo(env.bloque, env.escenario, { CICLO_PROCESOS_CMD: basura });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.procesosCerrados, []);
    const lineas = res.stderr.split(/\r?\n/).filter((l) => l.includes('no se pudo obtener la lista de procesos'));
    for (const turno of ['r0-implementador', 'r0-verificador', 'r0-prueba']) {
      assert.equal(lineas.filter((l) => l.includes(turno)).length, 1, turno);
    }
  });

  test('C7: si el comando que lista procesos no arranca, el ciclo tampoco falla', (t) => {
    const env = crearEntorno(t, {
      pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))],
    });
    const inexistente = path.join(env.raiz, 'no-existe-procesos.mjs');
    const res = ejecutarCiclo(env.bloque, env.escenario, { CICLO_PROCESOS_CMD: inexistente });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.procesosCerrados, []);
    assert.ok(res.stderr.includes('CICLO_PROCESOS_CMD apunta a un archivo inexistente'));
  });

  test('C10: el observador acumula el vistoMs mas alto y enlaza al hijo nacido entre dos pasadas', async (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'observador-falso-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const rutaObservador = path.join(raiz, 'observador-reloj.mjs');
    fs.writeFileSync(
      rutaObservador,
      [
        "import fs from 'node:fs';",
        'const trigger = process.argv[2];',
        "const padre = { pid: 500, ppid: 100, nombre: 'node', comando: 'agente.mjs', inicioMs: 1000 };",
        "process.stdout.write(JSON.stringify([{ ...padre, vistoMs: 1000 }]) + '\\n');",
        "process.stdout.write(JSON.stringify([{ ...padre, vistoMs: 5000 }]) + '\\n');",
        'while (!fs.existsSync(trigger)) {',
        '  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);',
        '}',
        "process.stdout.write('FINAL ' + JSON.stringify([{ pid: 600, ppid: 500, nombre: 'node', comando: 'trabajo.mjs', inicioMs: 3000 }]) + '\\n');",
      ].join('\n'),
      'utf8',
    );

    const previo = process.env.CICLO_PROCESOS_CMD;
    process.env.CICLO_PROCESOS_CMD = rutaObservador;
    t.after(() => {
      if (previo === undefined) delete process.env.CICLO_PROCESOS_CMD;
      else process.env.CICLO_PROCESOS_CMD = previo;
    });

    const observador = iniciarObservadorProcesos(50);
    try {
      const finales = await observador.finalizar();
      assert.ok(Array.isArray(finales));
      const padre = observador.vistos.find((p) => p.pid === 500);
      assert.ok(padre, JSON.stringify(observador.vistos));
      assert.equal(padre.vistoMs, 5000);
      assert.deepEqual(
        elegirProcesosACerrar({
          vistos: observador.vistos,
          finales,
          raizPid: 100,
          desdeMs: 1000,
          hastaMs: 5000,
          repo: 'C:/repo',
        }).map((p) => [p.pid, p.regla]),
        [[600, 'descendiente']],
      );
    } finally {
      await observador.detener();
    }
  });

  test('C11: el observador real agrega vistoMs dentro de la ventana de la pasada', async (t) => {
    const previo = process.env.CICLO_PROCESOS_CMD;
    delete process.env.CICLO_PROCESOS_CMD;
    t.after(() => {
      if (previo === undefined) delete process.env.CICLO_PROCESOS_CMD;
      else process.env.CICLO_PROCESOS_CMD = previo;
    });

    const antes = Date.now();
    const observador = iniciarObservadorProcesos(100);
    try {
      const listo = await esperarHasta(
        () => observador.vistos.some((p) => Number.isFinite(p.vistoMs)),
        20000,
      );
      const vistos = observador.vistos
        .filter((p) => Number.isFinite(p.vistoMs))
        .map((p) => ({ pid: p.pid, vistoMs: p.vistoMs }));
      const despues = Date.now();
      const finales = await observador.finalizar();

      assert.equal(listo, true, 'el observador real no entrego una pasada con vistoMs');
      assert.ok(Array.isArray(finales), 'el observador real no entrego la foto final');
      assert.ok(vistos.length > 0);
      for (const proceso of vistos) {
        assert.ok(
          proceso.vistoMs >= antes && proceso.vistoMs <= despues,
          `${proceso.pid}: ${proceso.vistoMs} fuera de [${antes}, ${despues}]`,
        );
      }
    } finally {
      await observador.detener();
    }
  });

  // C7: comportamiento del cierre en las dos llamadas (turno de agente y
  // prueba final). Un hijo fabricado con ppid = raizPid e inicioMs entre el
  // exit de la raiz y su `close` (el PID ya liberado) no se cierra.
  test('C7: un hijo nacido despues del exit de la raiz no se cierra en ninguno de los dos cierres', async (t) => {
    const env = crearEntorno(t, {
      // `&&` obliga a la terminal a crear un proceso aparte para node: con un
      // unico comando simple, `/bin/sh -c` hace exec sobre el mismo PID y el
      // holder recibiria el PID de ciclo.mjs (interbloqueo); con dos comandos
      // tiene que esperar al primero, asi que process.ppid es la terminal.
      ciclo: { comandoPrueba: 'node prueba-lenta.mjs && node -e 0' },
      pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))],
    });
    const rutaAgente = path.join(env.raiz, 'raiz-agente.txt');
    const rutaPrueba = path.join(env.raiz, 'raiz-prueba.txt');
    const lanzarDummy = () => {
      // env.raiz como argumento: la marca de matarProcesoDePrueba es solo de esta prueba.
      const hijo = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', env.raiz], {
        stdio: 'ignore',
        windowsHide: true,
      });
      t.after(() => matarProcesoDePrueba(hijo.pid, env.raiz));
      return hijo.pid;
    };
    const dummyAgente = lanzarDummy();
    const dummyPrueba = lanzarDummy();

    const rutaObservador = path.join(env.raiz, 'observador-fabricado.mjs');
    fs.writeFileSync(
      rutaObservador,
      [
        "import fs from 'node:fs';",
        'const trigger = process.argv[2];',
        'const pollMs = Number(process.argv[3]) || 50;',
        `const fuentes = { agente: { raiz: ${JSON.stringify(rutaAgente)}, dummy: ${dummyAgente} }, prueba: { raiz: ${JSON.stringify(rutaPrueba)}, dummy: ${dummyPrueba} } };`,
        'const inicio = {};',
        'const leerPid = (ruta) => {',
        '  try {',
        "    const n = Number.parseInt(fs.readFileSync(ruta, 'utf8').trim(), 10);",
        '    return Number.isInteger(n) && n > 0 ? n : null;',
        '  } catch {',
        '    return null;',
        '  }',
        '};',
        'while (!fs.existsSync(trigger)) {',
        '  const ahora = Date.now();',
        '  for (const [clave, fuente] of Object.entries(fuentes)) {',
        '    if (inicio[clave] === undefined && fs.existsSync(fuente.raiz)) inicio[clave] = ahora;',
        '  }',
        '  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(5, Math.min(pollMs, 25)));',
        '}',
        'const lista = [];',
        'for (const [clave, fuente] of Object.entries(fuentes)) {',
        '  const raiz = leerPid(fuente.raiz);',
        '  if (raiz === null || inicio[clave] === undefined) continue;',
        "  lista.push({ pid: fuente.dummy, ppid: raiz, nombre: 'node', comando: 'node C:/otra/servidor.mjs', inicioMs: inicio[clave], vistoMs: inicio[clave] });",
        '  fs.rmSync(fuente.raiz, { force: true });',
        '}',
        "process.stdout.write('FINAL ' + JSON.stringify(lista) + '\\n');",
        'process.exit(0);',
      ].join('\n'),
      'utf8',
    );

    // Holder que espera la muerte de la raiz (recibe su PID: en Linux, si ya
    // murio, process.ppid es el PID 1), escribe la hora de la foto y
    // se queda con la salida heredada abierta: `close` llega mucho despues.
    const codigoHolder = (ruta) =>
      [
        "const fs = require('node:fs');",
        'const raiz = Number(process.argv[1]);',
        'const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);',
        'const vivo = () => {',
        '  try {',
        '    process.kill(raiz, 0);',
        '    return true;',
        '  } catch (error) {',
        "    return error && error.code === 'EPERM';",
        '  }',
        '};',
        'while (vivo()) dormir(25);',
        'dormir(200);',
        `fs.writeFileSync(${JSON.stringify(ruta)}, String(raiz));`,
        'setTimeout(() => {}, 2500);',
      ].join('\n');

    // Motor igual a agy-falso que, al salir, deja un hijo con su salida
    // abierta: la promesa de la raiz resuelve en `close`, no en `exit`.
    const rutaMotor = path.join(env.raiz, 'motor-lento.mjs');
    fs.writeFileSync(
      rutaMotor,
      [
        "import { spawn } from 'node:child_process';",
        `const holder = ${JSON.stringify(codigoHolder(rutaAgente))};`,
        "if (process.argv[2] !== 'usage') {",
        "  spawn(process.execPath, ['-e', holder, String(process.pid)], {",
        '    detached: true,',
        "    stdio: ['ignore', 'inherit', 'inherit'],",
        '    windowsHide: true,',
        '  }).unref();',
        '}',
        `await import(${JSON.stringify(pathToFileURL(RUTA_AGY_FALSO).href)});`,
      ].join('\n'),
      'utf8',
    );

    // La prueba final tambien termina dejando un hijo con la salida abierta.
    fs.writeFileSync(
      path.join(env.repo, 'prueba-lenta.mjs'),
      [
        "import { spawn } from 'node:child_process';",
        `const holder = ${JSON.stringify(codigoHolder(rutaPrueba))};`,
        "spawn(process.execPath, ['-e', holder, String(process.ppid)], {",
        '  detached: true,',
        "  stdio: ['ignore', 'inherit', 'inherit'],",
        '  windowsHide: true,',
        '}).unref();',
        "console.log('PRUEBA_OK');",
      ].join('\n'),
      'utf8',
    );

    const res = ejecutarCiclo(env.bloque, env.escenario, {
      CICLO_AGY: rutaMotor,
      CICLO_PROCESOS_CMD: rutaObservador,
      CICLO_POLL_PROCESOS_MS: '200',
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    // El observador borra el archivo al consumirlo: su ausencia prueba que
    // emitio el registro con la hora de la foto.
    assert.equal(fs.existsSync(rutaAgente), false, 'el observador no consumio la raiz del turno');
    assert.equal(fs.existsSync(rutaPrueba), false, 'el observador no consumio la raiz de la prueba');
    assert.deepEqual(res.resultado.procesosCerrados, []);
    // Tampoco se eligieron: un elegido que no se cierra deja su linea.
    assert.equal(res.stderr.includes('no cerre PID'), false, res.stderr);
    assert.equal(procesoSigueVivo(dummyAgente), true);
    assert.equal(procesoSigueVivo(dummyPrueba), true);
  });

  // Para llamar antes que a `crearEntorno`: si un `after` falla, node no corre los que
  // siguen, y borrar la carpeta falla mientras un proceso trabaje en ella.
  function cerrarAlTerminar(t) {
    const procesos = [];
    t.after(() => {
      for (const { pids, marca } of procesos) for (const pid of pids()) matarProcesoDePrueba(pid, marca);
    });
    return (pids, marca) => procesos.push({ pids, marca });
  }

  // Observador que entrega la foto final real, cambiada por `cambiar`: recibe un
  // proceso de la foto y devuelve como sale, o null para quitarlo.
  function crearObservadorQueCambia(raiz, cambiar) {
    const ruta = path.join(raiz, 'observador-que-cambia.mjs');
    fs.writeFileSync(
      ruta,
      [
        "import fs from 'node:fs';",
        `import { iniciarObservadorProcesos } from ${JSON.stringify(RUTA_LIB_PROCESOS)};`,
        'delete process.env.CICLO_PROCESOS_CMD;',
        `const cambiar = ${cambiar};`,
        'const observador = iniciarObservadorProcesos(1000);',
        'while (!fs.existsSync(process.argv[2])) await new Promise((r) => setTimeout(r, 20));',
        'const finales = await observador.finalizar();',
        "console.log('FINAL ' + JSON.stringify(finales.map(cambiar).filter(Boolean)));",
      ].join('\n'),
      'utf8',
    );
    return ruta;
  }

  test('#120: si el PID de un elegido ya es de otro proceso, no se cierra y se dice en el log; el que sigue igual si', async (t) => {
    const cerrar = cerrarAlTerminar(t);
    const env = crearEntorno(t, { pasos: [] });
    const ajeno = crearScriptVivo(env.repo, 'ajeno.mjs');
    const propio = crearScriptVivo(env.repo, 'propio.mjs');
    const pidAjeno = lanzarProcesoVivo(ajeno, os.tmpdir());
    cerrar(() => [pidAjeno], ajeno);
    const pidPath = path.join(env.raiz, 'propio.pid');
    cerrar(() => (fs.existsSync(pidPath) ? [pidDeArchivo(pidPath)] : []), propio);
    fs.writeFileSync(
      env.escenario,
      JSON.stringify([
        {
          lanzarProceso: { archivoPid: pidPath, script: propio },
          esperarArchivo: pidPath,
          salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
        },
        pasoVerifAgy(hacerVeredicto('APROBADO')),
      ]),
      'utf8',
    );
    // La foto trae al dueño anterior de ese PID: nacio en el turno y era del repo.
    const observador = crearObservadorQueCambia(
      env.raiz,
      `(p) => {
        if (p.comando.includes('ajeno.mjs')) return { ...p, ppid: 0, huerfano: true, inicioMs: Date.now(), ticks: p.ticks + 1 };
        return p.comando.includes('propio.mjs') ? { ...p, ppid: 0, huerfano: true } : null;
      }`,
    );
    const res = ejecutarCiclo(env.bloque, env.escenario, { CICLO_PROCESOS_CMD: observador });
    assert.equal(res.status, 0, res.stderr);
    const pidPropio = pidDeArchivo(pidPath);
    assert.equal(procesoSigueVivo(pidAjeno), true, res.stderr);
    assert.equal(await esperarHasta(() => !procesoSigueVivo(pidPropio), 3000), true, res.stderr);
    assert.deepEqual(res.resultado.procesosCerrados.map((p) => [p.turno, p.pid]), [['r0-implementador', pidPropio]]);
    assert.match(res.stderr, new RegExp(`procesos: r0-implementador no cerre PID ${pidAjeno} .*ya termino`));
  });

  // Precarga que, en ciclo.mjs, lanza `vivo` dos veces por turno: `antes`, despues de
  // arrancar el observador, y `despues`, cuando ya lanzo la raiz. Lo anota en `datos`.
  function crearGanchoLanzador(raiz, { observador, vivo, datos }) {
    const gancho = path.join(raiz, 'gancho.mjs');
    fs.writeFileSync(
      gancho,
      [
        "import cp from 'node:child_process';",
        "import fs from 'node:fs';",
        "import { syncBuiltinESMExports } from 'node:module';",
        "if (process.argv[1]?.endsWith('ciclo.mjs')) {",
        '  const real = cp.spawn;',
        '  let turno = 0;',
        '  let faltaRaiz = false;',
        `  const anotar = (dato) => fs.appendFileSync(${JSON.stringify(datos)}, JSON.stringify({ turno, ...dato }) + '\\n');`,
        '  const lanzar = (momento) => {',
        '    const dormir = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);',
        '    dormir();',
        `    const hijo = real(process.execPath, [${JSON.stringify(vivo)}], { detached: true, stdio: 'ignore', windowsHide: true });`,
        '    hijo.unref();',
        '    anotar({ momento, pid: hijo.pid });',
        '    dormir();',
        '  };',
        '  cp.spawn = (...args) => {',
        '    const hijo = real(...args);',
        `    if (args[1]?.[0] === ${JSON.stringify(observador)}) {`,
        '      turno += 1;',
        '      faltaRaiz = true;',
        "      lanzar('antes');",
        '    } else if (faltaRaiz) {',
        '      faltaRaiz = false;',
        '      anotar({ raiz: hijo.pid });',
        "      lanzar('despues');",
        '    }',
        '    return hijo;',
        '  };',
        '  syncBuiltinESMExports();',
        '}',
      ].join('\n'),
      'utf8',
    );
    return pathToFileURL(gancho).href;
  }

  const leerLanzados = (datos) =>
    fs.existsSync(datos) ? fs.readFileSync(datos, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];

  test('#120: un proceso nacido entre el inicio del turno y su raiz no es de ella, aunque su padre tuviera el mismo PID', (t) => {
    const cerrar = cerrarAlTerminar(t);
    const env = crearEntorno(t, { pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    const vivo = crearScriptVivo(env.raiz, 'vivo.mjs');
    const datos = path.join(env.raiz, 'lanzados.jsonl');
    cerrar(() => leerLanzados(datos).map((l) => l.pid), vivo);
    const observador = crearObservadorQueCambia(
      env.raiz,
      `(p) => {
        const lineas = fs.readFileSync(${JSON.stringify(datos)}, 'utf8').trim().split('\\n').map((l) => JSON.parse(l));
        const lanzado = lineas.find((l) => l.pid === p.pid);
        return lanzado ? { ...p, ppid: lineas.find((l) => l.turno === lanzado.turno && l.raiz).raiz } : null;
      }`,
    );
    const gancho = crearGanchoLanzador(env.raiz, { observador, vivo, datos });
    const res = ejecutarCiclo(env.bloque, env.escenario, {
      CICLO_PROCESOS_CMD: observador,
      NODE_OPTIONS: `--import=${gancho}`,
    });
    assert.equal(res.status, 0, res.stderr);
    const lanzados = leerLanzados(datos).filter((l) => l.momento);
    assert.equal(lanzados.length, 6, 'dos por turno: implementador, verificador y prueba');
    const cerrados = res.resultado.procesosCerrados.map((p) => p.pid);
    for (const { momento, pid, turno } of lanzados) {
      assert.equal(cerrados.includes(pid), momento === 'despues', `turno ${turno}, ${momento}: ${res.stderr}`);
      if (momento === 'antes') assert.equal(procesoSigueVivo(pid), true, `turno ${turno}`);
    }
  });

  test('#120: si la raiz no llega a arrancar, no se cierra nada', (t) => {
    const cerrar = cerrarAlTerminar(t);
    const env = crearEntorno(t, { pasos: [] });
    const vivo = crearScriptVivo(env.repo, 'vivo.mjs');
    const datos = path.join(env.raiz, 'lanzados.jsonl');
    cerrar(() => leerLanzados(datos).map((l) => l.pid), vivo);
    const observador = crearObservadorQueCambia(
      env.raiz,
      "(p) => (p.comando.includes('vivo.mjs') ? { ...p, ppid: 0, huerfano: true } : null)",
    );
    const res = ejecutarCiclo(env.bloque, env.escenario, {
      CICLO_AGY: 'motor-que-no-existe',
      CICLO_PROCESOS_CMD: observador,
      NODE_OPTIONS: `--import=${crearGanchoLanzador(env.raiz, { observador, vivo, datos })}`,
    });
    assert.equal(res.resultado.codigo, 'AGY_NO_DISPONIBLE', res.stderr);
    const lanzados = leerLanzados(datos).filter((l) => l.momento);
    assert.equal(lanzados.length, 2);
    for (const { pid } of lanzados) assert.equal(procesoSigueVivo(pid), true, res.stderr);
    assert.deepEqual(res.resultado.procesosCerrados, []);
  });

  test('#123: si un turno se queda sin la lista de procesos, lo dice en el log y en resultado.json, con el motivo', (t) => {
    const env = crearEntorno(t, { pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    const turno = path.join(env.raiz, 'turno.txt');
    const observador = path.join(env.raiz, 'observador-por-turno.mjs');
    fs.writeFileSync(
      observador,
      [
        "import fs from 'node:fs';",
        `const turno = ${JSON.stringify(turno)};`,
        "const n = fs.existsSync(turno) ? Number(fs.readFileSync(turno, 'utf8')) : 0;",
        'fs.writeFileSync(turno, String(n + 1));',
        'const responder = () => {',
        '  if (!fs.existsSync(process.argv[2])) return;',
        // El primero no responde nunca, como un PowerShell atascado.
        "  if (n === 1) console.log('FINAL esto no es json');",
        "  if (n === 2) console.log('FINAL []');",
        '  if (n > 0) process.exit(0);',
        '};',
        'setInterval(responder, 20);',
      ].join('\n'),
      'utf8',
    );

    const res = ejecutarCiclo(env.bloque, env.escenario, { CICLO_PROCESOS_CMD: observador });
    assert.equal(res.resultado.estado, 'APROBADO', res.stderr);
    assert.deepEqual(res.resultado.procesosCerrados, []);
    const avisos = [
      ['r0-implementador', 'el observador no respondio'],
      ['r0-verificador', 'la lista final de procesos no se entiende'],
    ].map(([cual, motivo]) => [
      cual,
      `no se pudo obtener la lista de procesos (${motivo}); no cerre ninguno y pueden seguir vivos`,
    ]);
    assert.deepEqual(res.resultado.avisosProcesos, avisos.map(([cual, texto]) => `${cual}: ${texto}`));
    const lineas = res.stderr.split(/\r?\n/).filter((l) => l.includes('no se pudo obtener la lista'));
    assert.deepEqual(
      lineas.map((l) => l.replace(/^\[ciclo [^\]]*\] /, '')),
      avisos.map(([cual, texto]) => `procesos: ${cual} ${texto}`),
    );
  });

  test('#123: si no se sabe que procesos son huerfanos, avisa una vez por turno en el log y en resultado.json', (t) => {
    const correr = (cambiar) => {
      const env = crearEntorno(t, { pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
      const res = ejecutarCiclo(env.bloque, env.escenario, {
        CICLO_PROCESOS_CMD: crearObservadorQueCambia(env.raiz, cambiar),
      });
      assert.equal(res.status, 0, res.stderr);
      return res;
    };
    const conAviso = correr('(p) => ({ ...p, sinRecolector: true })');
    const texto = 'no se pudo averiguar que procesos quedaron huerfanos; pueden seguir vivos';
    const turnos = ['r0-implementador', 'r0-verificador', 'r0-prueba'];
    assert.deepEqual(conAviso.resultado.avisosProcesos, turnos.map((turno) => `${turno}: ${texto}`));
    const lineas = conAviso.stderr.split(/\r?\n/).filter((l) => l.includes(texto));
    assert.deepEqual(lineas.map((l) => l.replace(/^\[ciclo [^\]]*\] /, '')), turnos.map((turno) => `procesos: ${turno} ${texto}`));

    const sinAviso = correr('({ sinRecolector, ...p }) => p');
    assert.equal('avisosProcesos' in sinAviso.resultado, false);
    assert.equal(sinAviso.stderr.includes(texto), false);
  });

  test('#120: un elegido que no se pudo comprobar sigue vivo y queda en el log y en avisosProcesos', (t) => {
    const cerrar = cerrarAlTerminar(t);
    const env = crearEntorno(t, { pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    // En Windows, el PID 4 es el sistema y no se deja abrir; en Linux, a la foto le faltan los ticks.
    let pid = 4;
    if (process.platform !== 'win32') {
      const script = crearScriptVivo(env.raiz, 'sin-ticks.mjs');
      pid = lanzarProcesoVivo(script, os.tmpdir());
      cerrar(() => [pid], script);
    }
    const observador = crearObservadorQueCambia(
      env.raiz,
      `({ ticks, sinRecolector, ...p }) =>
        p.pid === ${pid} ? { ...p, ppid: 0, huerfano: true, comando: ${JSON.stringify(env.repo)}, inicioMs: Date.now() } : null`,
    );
    const res = ejecutarCiclo(env.bloque, env.escenario, { CICLO_PROCESOS_CMD: observador });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.resultado.procesosCerrados, []);
    const turnos = ['r0-implementador', 'r0-verificador', 'r0-prueba'];
    assert.equal(res.resultado.avisosProcesos.length, 3, res.stderr);
    for (const [i, turno] of turnos.entries()) {
      const texto = `no cerre PID ${pid} \\(.*puede seguir vivo`;
      assert.match(res.resultado.avisosProcesos[i], new RegExp(`^${turno}: ${texto}$`));
      assert.match(res.stderr, new RegExp(`procesos: ${turno} ${texto}`));
    }
    assert.equal(procesoSigueVivo(pid), true);
  });

  async function lanzarAuxiliarParaPrueba(t, prefijo, nombre) {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const script = path.join(raiz, nombre);
    fs.writeFileSync(script, 'setInterval(() => {}, 1000);\n', 'utf8');
    const pid = lanzarProcesoVivo(script, os.tmpdir());
    t.after(() => matarProcesoDePrueba(pid, script));
    assert.equal(await esperarHasta(() => procesoSigueVivo(pid), 5000), true);
    return { pid, script, raiz };
  }

  test('C2: matarArbolProceso no cierra nada si exitCode es 0', async (t) => {
    const { pid } = await lanzarAuxiliarParaPrueba(t, 'matar-arbol-', 'auxiliar.mjs');
    matarArbolProceso({ pid, exitCode: 0, signalCode: null });
    assert.equal(await esperarHasta(() => !procesoSigueVivo(pid), 500), false);
  });

  test('C2: matarArbolProceso no cierra nada si exitCode es distinto de 0', async (t) => {
    const { pid } = await lanzarAuxiliarParaPrueba(t, 'matar-arbol-', 'auxiliar.mjs');
    matarArbolProceso({ pid, exitCode: 1, signalCode: null });
    assert.equal(await esperarHasta(() => !procesoSigueVivo(pid), 500), false);
  });

  test('C2: matarArbolProceso no cierra nada si signalCode no es null', async (t) => {
    const { pid } = await lanzarAuxiliarParaPrueba(t, 'matar-arbol-', 'auxiliar.mjs');
    matarArbolProceso({ pid, exitCode: null, signalCode: 'SIGTERM' });
    assert.equal(await esperarHasta(() => !procesoSigueVivo(pid), 500), false);
  });

  test('C2: matarArbolProceso cierra el arbol si exitCode y signalCode son null', async (t) => {
    const { pid } = await lanzarAuxiliarParaPrueba(t, 'matar-arbol-', 'auxiliar.mjs');
    matarArbolProceso({ pid, exitCode: null, signalCode: null });
    assert.equal(await esperarHasta(() => !procesoSigueVivo(pid), 3000), true);
  });

  test('C5: matarProcesoDePrueba deja vivo un proceso lanzado desde otro script', async (t) => {
    const { pid, raiz } = await lanzarAuxiliarParaPrueba(t, 'matar-proceso-', 'script-a.mjs');
    const scriptB = path.join(raiz, 'script-b.mjs');
    fs.writeFileSync(scriptB, 'setInterval(() => {}, 1000);\n', 'utf8');
    matarProcesoDePrueba(pid, scriptB);
    assert.equal(await esperarHasta(() => !procesoSigueVivo(pid), 500), false);
  });

  test('C5: matarProcesoDePrueba cierra el proceso cuando la marca es la de su script', async (t) => {
    const { pid, script } = await lanzarAuxiliarParaPrueba(t, 'matar-proceso-', 'script-a.mjs');
    matarProcesoDePrueba(pid, script);
    assert.equal(await esperarHasta(() => !procesoSigueVivo(pid), 3000), true);
  });

  test('C5: matarProcesoDePrueba con un PID inexistente no lanza error', () => {
    assert.doesNotThrow(() => matarProcesoDePrueba(999999999, 'marca-inexistente'));
  });
});

// ---------------------------------------------------------------------------
// Cupo de NaN: configuracion, periodo, key, consulta, par y --presupuesto
// ---------------------------------------------------------------------------

const CUPO_NAN = {
  diaRenovacion: 6,
  margen: 0.05,
  modelos: { 'deepseek-v4-flash': 1000000000, 'glm5.3-flash': 500000000 },
};
const KEY_NAN_PRUEBA = 'sk-prueba-NO-DEBE-SALIR-123';
const AHORA_NAN = Date.UTC(2026, 11, 7, 12, 0, 0);

function restanteNan(usados, limite) {
  return 1 - usados / limite;
}

function escribirCupoNan(raiz, contenido, nombre = 'cupo-nan.json') {
  const ruta = path.join(raiz, nombre);
  fs.writeFileSync(ruta, typeof contenido === 'string' ? contenido : JSON.stringify(contenido), 'utf8');
  return ruta;
}

function archivoCupoTemporal(t, contenido) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'cupo-nan-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const ruta = path.join(raiz, 'cupo-nan.json');
  if (contenido !== undefined) {
    fs.writeFileSync(ruta, typeof contenido === 'string' ? contenido : JSON.stringify(contenido), 'utf8');
  }
  return ruta;
}

function conRutaCupo(ruta, fn) {
  const previo = process.env.CICLO_CUPO_NAN;
  process.env.CICLO_CUPO_NAN = ruta;
  try {
    return fn();
  } finally {
    if (previo === undefined) delete process.env.CICLO_CUPO_NAN;
    else process.env.CICLO_CUPO_NAN = previo;
  }
}

function respuestaUsoNan(porModelo, data = []) {
  return {
    object: 'usage.report',
    start_date: '2026-12-06',
    end_date: '2026-12-07',
    data,
    totals: {
      total_tokens: porModelo.reduce((acc, item) => acc + item.total_tokens, 0),
      by_model: porModelo,
    },
    has_more: false,
    next_cursor: null,
  };
}

function responderJsonNan(respuesta, datos, codigo = 200) {
  respuesta.writeHead(codigo, { 'Content-Type': 'application/json' });
  respuesta.end(JSON.stringify(datos));
}

function crearServidorCupo(t, responder) {
  const peticiones = [];
  const servidor = http.createServer((req, res) => {
    const peticion = { metodo: req.method, url: req.url, authorization: req.headers.authorization };
    peticiones.push(peticion);
    responder(req, res, peticiones.length, peticion);
  });
  return new Promise((resolve, reject) => {
    servidor.once('error', reject);
    servidor.listen(0, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${servidor.address().port}`;
      let cerrado = false;
      const cerrar = () =>
        new Promise((listo) => {
          if (cerrado) {
            listo();
            return;
          }
          cerrado = true;
          servidor.close(() => listo());
          servidor.closeAllConnections?.();
        });
      t.after(cerrar);
      resolve({ url, peticiones, cerrar });
    });
  });
}

function servirUsoNan(porModelo, codigo = 200) {
  return (req, res) => responderJsonNan(res, respuestaUsoNan(porModelo), codigo);
}

function ejecutarCicloAsyncConCupo(bloqueDir, escenarioPath, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [RUTA_CICLO, bloqueDir], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        CICLO_AGY: RUTA_AGY_FALSO,
        AGY_FALSO_ESCENARIO: escenarioPath,
        CICLO_ESTADO_CUOTA: rutaEstadoPrueba(path.dirname(escenarioPath)),
        CICLO_PROCESOS_CMD: 'ninguno',
        CICLO_CUPO_NAN: path.join(path.dirname(escenarioPath), 'sin-cupo-nan.json'),
        CICLO_AGY_CONVERSACIONES: raizAgyDePrueba(escenarioPath),
        ...extraEnv,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (status) => {
      const resultadoPath = path.join(bloqueDir, 'resultado.json');
      const resultado = fs.existsSync(resultadoPath)
        ? JSON.parse(fs.readFileSync(resultadoPath, 'utf8'))
        : null;
      const llamadasPath = `${escenarioPath}.llamadas.jsonl`;
      const llamadas = fs.existsSync(llamadasPath)
        ? fs
            .readFileSync(llamadasPath, 'utf8')
            .trim()
            .split(/\r?\n/)
            .filter(Boolean)
            .map((linea) => JSON.parse(linea))
        : [];
      resolve({ status, stdout, stderr, resultado, llamadas });
    });
  });
}

async function correrConCupo(env, { cupo = CUPO_NAN, url, key = KEY_NAN_PRUEBA, opencode, claude, extraEnv = {} } = {}) {
  const escenarioOpencode = path.join(env.raiz, 'opencode.json');
  if (opencode !== undefined) fs.writeFileSync(escenarioOpencode, JSON.stringify(opencode, null, 2), 'utf8');
  const escenarioClaude = path.join(env.raiz, 'claude-opencode.json');
  if (claude !== undefined) fs.writeFileSync(escenarioClaude, JSON.stringify(claude, null, 2), 'utf8');
  const rutaCupo = cupo === null ? path.join(env.raiz, 'sin-cupo-nan.json') : escribirCupoNan(env.raiz, cupo);
  const res = await ejecutarCicloAsyncConCupo(env.bloque, env.escenario, {
    CICLO_OPENCODE: RUTA_OPENCODE_FALSO,
    OPENCODE_FALSO_ESCENARIO: escenarioOpencode,
    ...(claude !== undefined
      ? { CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: escenarioClaude }
      : {}),
    CICLO_CUPO_NAN: rutaCupo,
    CICLO_AHORA_MS: String(AHORA_NAN),
    NAN_API_KEY: key === null ? '' : key,
    ...(url ? { CICLO_NAN_URL: url } : {}),
    ...extraEnv,
  });
  return {
    ...res,
    llamadasOpencode: leerJsonl(`${escenarioOpencode}.llamadas.jsonl`),
    llamadasClaude: leerJsonl(`${escenarioClaude}.llamadas.jsonl`),
    llamadasUsage: leerJsonl(`${env.escenario}.usage.jsonl`),
  };
}

function leerTextoArchivos(directorio) {
  if (!fs.existsSync(directorio)) return [];
  const textos = [];
  const recorrer = (dir) => {
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
      const completo = path.join(dir, entrada.name);
      if (entrada.isDirectory()) recorrer(completo);
      else if (entrada.isFile()) textos.push(fs.readFileSync(completo, 'utf8'));
    }
  };
  recorrer(directorio);
  return textos;
}

function afirmarSinKey(res, env, claves) {
  const fuentes = [
    res.stdout,
    res.stderr,
    JSON.stringify(res.resultado),
    ...leerTextoArchivos(path.join(env.bloque, 'logs')),
  ];
  for (const clave of claves) {
    for (const fuente of fuentes) {
      assert.equal(fuente.includes(clave), false, `la key ${clave} aparecio en una salida`);
    }
  }
}

async function correrPresupuestoNan(t, { cupo = CUPO_NAN, url, key = KEY_NAN_PRUEBA, args = [], ahoraMs = AHORA_NAN, usage } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'cupo-presupuesto-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const usagePath = path.join(raiz, 'usage.json');
  fs.writeFileSync(
    usagePath,
    JSON.stringify(usage ?? [bucketsUsage({ semanal: 0.55, cinco: 1, resetSemanal: RESET })]),
    'utf8',
  );
  const rutaCupo = cupo === null ? path.join(raiz, 'sin-cupo-nan.json') : escribirCupoNan(raiz, cupo);
  const res = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [RUTA_CICLO, '--presupuesto', ...args], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        CICLO_AGY: RUTA_AGY_FALSO,
        AGY_FALSO_ESCENARIO: path.join(raiz, 'escenario.json'),
        AGY_FALSO_USAGE: usagePath,
        CICLO_ESTADO_CUOTA: rutaEstadoPrueba(raiz),
        CICLO_CUPO_NAN: rutaCupo,
        CICLO_AHORA_MS: String(ahoraMs),
        NAN_API_KEY: key === null ? '' : key,
        ...(url ? { CICLO_NAN_URL: url } : {}),
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
  return {
    status: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
    salida: res.stdout.trim() ? JSON.parse(res.stdout) : null,
    rutaCupo,
  };
}

describe('cupo NaN: configuracion y periodo', () => {
  test('C1: sin archivo, sin JSON o con un campo invalido el cupo queda sin leer con el motivo exacto', (t) => {
    const faltante = archivoCupoTemporal(t);
    assert.deepEqual(conRutaCupo(faltante, () => leerConfiguracionCupoNan()), {
      ok: false,
      motivo: `cupo NaN: no existe ${faltante}`,
    });

    const roto = archivoCupoTemporal(t, '{roto');
    assert.deepEqual(conRutaCupo(roto, () => leerConfiguracionCupoNan()), {
      ok: false,
      motivo: `cupo NaN: ${roto} no es JSON valido`,
    });

    const casos = [
      [{}, 'diaRenovacion'],
      [{ ...CUPO_NAN, diaRenovacion: undefined }, 'diaRenovacion'],
      [{ ...CUPO_NAN, diaRenovacion: 0 }, 'diaRenovacion'],
      [{ ...CUPO_NAN, diaRenovacion: 32 }, 'diaRenovacion'],
      [{ ...CUPO_NAN, diaRenovacion: 6.5 }, 'diaRenovacion'],
      [{ ...CUPO_NAN, margen: 0 }, 'margen'],
      [{ ...CUPO_NAN, margen: 1 }, 'margen'],
      [{ ...CUPO_NAN, margen: -0.1 }, 'margen'],
      [{ ...CUPO_NAN, margen: '0.05' }, 'margen'],
      [{ ...CUPO_NAN, modelos: undefined }, 'modelos'],
      [{ ...CUPO_NAN, modelos: {} }, 'modelos'],
      [{ ...CUPO_NAN, modelos: [] }, 'modelos'],
      [{ ...CUPO_NAN, modelos: { 'deepseek-v4-flash': 0 } }, 'modelos.deepseek-v4-flash'],
      [{ ...CUPO_NAN, modelos: { 'deepseek-v4-flash': 1.5 } }, 'modelos.deepseek-v4-flash'],
      [{ ...CUPO_NAN, modelos: { 'deepseek-v4-flash': '1000' } }, 'modelos.deepseek-v4-flash'],
    ];
    const raizCasos = fs.mkdtempSync(path.join(os.tmpdir(), 'cupo-casos-'));
    t.after(() => fs.rmSync(raizCasos, { recursive: true, force: true }));
    for (const [config, campo] of casos) {
      const ruta = escribirCupoNan(fs.mkdtempSync(path.join(raizCasos, 'c-')), config);
      assert.deepEqual(conRutaCupo(ruta, () => leerConfiguracionCupoNan()), {
        ok: false,
        motivo: `cupo NaN: configuracion invalida (${campo})`,
      });
    }
  });

  test('C1: la configuracion valida aplica el margen 0.05 por defecto y conserva los limites', (t) => {
    const ruta = archivoCupoTemporal(t, {
      diaRenovacion: 6,
      modelos: { 'deepseek-v4-flash': 1000000000, 'glm5.3-flash': 500000000 },
    });
    assert.deepEqual(conRutaCupo(ruta, () => leerConfiguracionCupoNan()), {
      ok: true,
      ruta,
      config: {
        diaRenovacion: 6,
        margen: 0.05,
        modelos: { 'deepseek-v4-flash': 1000000000, 'glm5.3-flash': 500000000 },
      },
      horaRenovacionUtc: '00:00',
    });

    const conMargen = archivoCupoTemporal(t, { ...CUPO_NAN, margen: 0.2 });
    assert.equal(conRutaCupo(conMargen, () => leerConfiguracionCupoNan()).config.margen, 0.2);
  });

  test('C2: inicioPeriodoNan devuelve la renovacion mas reciente en UTC, con el dia 31 recortado', () => {
    const dia = (anio, mes, d, hora = 12) => Date.UTC(anio, mes - 1, d, hora);
    assert.equal(inicioPeriodoNan(dia(2026, 12, 6), 6), '2026-12-06');
    assert.equal(inicioPeriodoNan(dia(2026, 12, 7), 6), '2026-12-06');
    assert.equal(inicioPeriodoNan(dia(2026, 12, 5), 6), '2026-11-06');
    assert.equal(inicioPeriodoNan(dia(2027, 1, 5), 6), '2026-12-06');
    assert.equal(inicioPeriodoNan(dia(2027, 1, 6), 6), '2027-01-06');
    assert.equal(inicioPeriodoNan(dia(2027, 1, 1), 31), '2026-12-31');
    assert.equal(inicioPeriodoNan(dia(2027, 2, 28), 31), '2027-02-28');
    assert.equal(inicioPeriodoNan(dia(2027, 3, 1), 31), '2027-02-28');
    assert.equal(inicioPeriodoNan(dia(2028, 3, 1), 31), '2028-02-29');
  });

  test('C1: con horaRenovacionUtc el periodo cambia en el instante exacto de la renovacion', () => {
    const ahora = (texto) => Date.parse(texto);
    assert.equal(inicioPeriodoNan(ahora('2027-01-06T19:32:59Z'), 6, '19:33'), '2026-12-06');
    assert.equal(proximaRenovacionNan(ahora('2027-01-06T19:32:59Z'), 6, '19:33'), '2027-01-06');
    assert.equal(inicioPeriodoNan(ahora('2027-01-06T19:33:00Z'), 6, '19:33'), '2027-01-06');
    assert.equal(proximaRenovacionNan(ahora('2027-01-06T19:33:00Z'), 6, '19:33'), '2027-02-06');
  });

  test('C2: sin horaRenovacionUtc el cambio de periodo sigue a medianoche UTC', () => {
    const ahora = (texto) => Date.parse(texto);
    assert.equal(inicioPeriodoNan(ahora('2027-01-05T23:59:59Z'), 6), '2026-12-06');
    assert.equal(inicioPeriodoNan(ahora('2027-01-06T00:00:00Z'), 6), '2027-01-06');
    assert.equal(proximaRenovacionNan(ahora('2027-01-05T23:59:59Z'), 6), '2027-01-06');
    assert.equal(proximaRenovacionNan(ahora('2027-01-06T00:00:00Z'), 6), '2027-02-06');
  });

  test('C3: el cambio de año con hora usa la renovacion del mes anterior', () => {
    assert.equal(inicioPeriodoNan(Date.parse('2027-01-06T10:00:00Z'), 6, '19:33'), '2026-12-06');
    assert.equal(proximaRenovacionNan(Date.parse('2027-01-06T10:00:00Z'), 6, '19:33'), '2027-01-06');
  });

  test('C4: el recorte del dia 31 funciona con hora', () => {
    assert.equal(inicioPeriodoNan(Date.parse('2027-02-28T09:59:59Z'), 31, '10:00'), '2027-01-31');
    assert.equal(inicioPeriodoNan(Date.parse('2027-02-28T10:00:00Z'), 31, '10:00'), '2027-02-28');
    assert.equal(proximaRenovacionNan(Date.parse('2027-01-31T10:00:00Z'), 31, '10:00'), '2027-02-28');
    assert.equal(proximaRenovacionNan(Date.parse('2027-03-31T10:00:00Z'), 31, '10:00'), '2027-04-30');
  });

  test('C5: horaRenovacionUtc invalida falla con el motivo exacto y los limites validos se aceptan', (t) => {
    for (const valor of ['24:00', '7:05', '19:60', '19:3', 1933, '', null]) {
      const ruta = archivoCupoTemporal(t, { ...CUPO_NAN, horaRenovacionUtc: valor });
      assert.deepEqual(conRutaCupo(ruta, () => leerConfiguracionCupoNan()), {
        ok: false,
        motivo: 'cupo NaN: configuracion invalida (horaRenovacionUtc)',
      });
    }
    for (const valor of ['00:00', '23:59']) {
      const ruta = archivoCupoTemporal(t, { ...CUPO_NAN, horaRenovacionUtc: valor });
      assert.equal(conRutaCupo(ruta, () => leerConfiguracionCupoNan()).horaRenovacionUtc, valor);
    }
  });
});

describe('cupo NaN: key y consulta', () => {
  test('C3: toma NAN_API_KEY y consulta la ruta y el header exactos', async (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 100000000 },
        { model: 'glm5.3-flash', total_tokens: 100000000 },
      ]),
    );
    const res = await correrConCupo(env, {
      url: servidor.url,
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(servidor.peticiones, [
      {
        metodo: 'GET',
        url: '/v1/usage?start_date=2026-12-06',
        authorization: `Bearer ${KEY_NAN_PRUEBA}`,
      },
    ]);
    assert.equal(res.resultado.cupoNan.periodoDesde, '2026-12-06');
    assert.equal(res.resultado.parUsado, 'principal');
  });

  test('C3: la key sale de auth export --standalone, buscando dentro de nan', async (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const servidor = await crearServidorCupo(t, servirUsoNan([]));
    const auth = JSON.stringify({ nan: { type: 'api', key: 'sk-auth-nan-456' } });
    const res = await correrConCupo(env, {
      url: servidor.url,
      key: null,
      extraEnv: { OPENCODE_FALSO_AUTH: auth },
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(servidor.peticiones[0].authorization, 'Bearer sk-auth-nan-456');
    const authLog = leerJsonl(path.join(env.raiz, 'opencode.json.auth.jsonl'));
    assert.equal(authLog.length, 1);
    assert.deepEqual(authLog[0].argv, ['auth', 'export', '--standalone']);
    assert.equal(authLog[0].cwd, process.cwd());
  });

  test('C1: la key sale solo de la credencial de nan de la lista, priorizando la activa', async (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const servidor = await crearServidorCupo(t, servirUsoNan([]));
    const auth = JSON.stringify([
      { integrationID: 'openai', value: { type: 'key', key: 'sk-openai-NO' } },
      { integrationID: 'nan', active: false, value: { type: 'key', key: 'sk-nan-inactiva-NO' } },
      { integrationID: 'nan', active: true, value: { type: 'key', key: 'sk-nan-SI' } },
    ]);
    const res = await correrConCupo(env, {
      url: servidor.url,
      key: null,
      extraEnv: { OPENCODE_FALSO_AUTH: auth },
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(
      servidor.peticiones.map((peticion) => peticion.authorization),
      ['Bearer sk-nan-SI'],
    );
    afirmarSinKey(res, env, ['sk-openai-NO', 'sk-nan-inactiva-NO']);
  });

  test('C2: sin credencial de nan no consulta el servidor, usa el respaldo y NAN_API_KEY tiene prioridad', async (t) => {
    const servidor = await crearServidorCupo(t, servirUsoNan([]));
    const casos = [
      [JSON.stringify([{ integrationID: 'openai', value: { type: 'key', key: 'sk-openai-NO' } }]), 'sk-openai-NO'],
      [JSON.stringify({ proveedor: { key: 'sk-otro-NO' } }), 'sk-otro-NO'],
    ];
    for (const [auth, clave] of casos) {
      const env = crearEntorno(t, { ciclo: cicloOpencode({ respaldo: RESPALDO }), pasos: [] });
      const res = await correrConCupo(env, {
        url: servidor.url,
        key: null,
        extraEnv: { OPENCODE_FALSO_AUTH: auth },
        claude: [pasoClaudeImpl(), pasoClaudeVerif()],
      });
      assert.equal(res.status, 0, res.stderr);
      assert.deepEqual(res.resultado.cupoNan, {
        error: 'cupo NaN: opencode auth export no trae una credencial de nan',
        usarRespaldo: true,
      });
      assert.equal(res.resultado.parUsado, 'respaldo');
      afirmarSinKey(res, env, [clave]);
    }
    assert.equal(servidor.peticiones.length, 0);

    const envPrioridad = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const servidorPrioridad = await crearServidorCupo(t, servirUsoNan([]));
    const authDistinta = JSON.stringify({ nan: { key: 'sk-auth-no-gana' } });
    const resPrioridad = await correrConCupo(envPrioridad, {
      url: servidorPrioridad.url,
      extraEnv: { OPENCODE_FALSO_AUTH: authDistinta },
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(resPrioridad.status, 0, resPrioridad.stderr);
    assert.equal(servidorPrioridad.peticiones[0].authorization, `Bearer ${KEY_NAN_PRUEBA}`);
    assert.equal(fs.existsSync(path.join(envPrioridad.raiz, 'opencode.json.auth.jsonl')), false);
  });

  test('C3: auth export que falla, no es JSON o no trae key deja el cupo sin leer sin su salida', async (t) => {
    const previoAuth = process.env.OPENCODE_FALSO_AUTH;
    delete process.env.OPENCODE_FALSO_AUTH;
    t.after(() => {
      if (previoAuth !== undefined) process.env.OPENCODE_FALSO_AUTH = previoAuth;
    });
    const casos = [
      [undefined, 'cupo NaN: opencode auth export termino con codigo 1'],
      ['esto no es JSON', 'cupo NaN: opencode auth export no devolvio JSON valido'],
      [JSON.stringify({ nan: { key: 'pk-no-sirve' } }), 'cupo NaN: opencode auth export no trae una key sk-'],
      [
        JSON.stringify([{ integrationID: 'nan', value: { type: 'key', key: 'pk-no-sirve' } }]),
        'cupo NaN: opencode auth export no trae una key sk-',
      ],
    ];
    for (const [auth, motivo] of casos) {
      const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
      const res = await correrConCupo(env, {
        key: null,
        extraEnv: auth === undefined ? {} : { OPENCODE_FALSO_AUTH: auth },
        opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
      });
      assert.equal(res.status, 0, res.stderr);
      assert.deepEqual(res.resultado.cupoNan, { error: motivo, usarRespaldo: false });
      assert.equal(res.resultado.parUsado, 'principal');
      assert.ok(res.stderr.includes('sin respaldo: no se pudo leer el cupo NaN'));
      if (auth !== undefined) {
        assert.equal(res.stdout.includes(auth), false);
        assert.equal(res.stderr.includes(auth), false);
      }
    }
  });

  test('C4: HTTP distinto de 200, respuesta no JSON, error de red y timeout dejan el cupo sin leer', async (t) => {
    const env500 = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const servidor500 = await crearServidorCupo(t, (req, res) => {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end(`error con ${KEY_NAN_PRUEBA}`);
    });
    const res500 = await correrConCupo(env500, {
      url: servidor500.url,
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res500.resultado.cupoNan.error, 'cupo NaN: la consulta respondio HTTP 500');
    assert.equal(res500.status, 0, res500.stderr);

    const envNoJson = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const servidorNoJson = await crearServidorCupo(t, (req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('no soy json');
    });
    const resNoJson = await correrConCupo(envNoJson, {
      url: servidorNoJson.url,
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(resNoJson.resultado.cupoNan.error, 'cupo NaN: la respuesta no es JSON valido');

    const servidorCerrado = await crearServidorCupo(t, servirUsoNan([]));
    const urlCerrada = servidorCerrado.url;
    await servidorCerrado.cerrar();
    const envRed = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const resRed = await correrConCupo(envRed, {
      url: urlCerrada,
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.ok(resRed.resultado.cupoNan.error.startsWith('cupo NaN: error de red ('));

    const envTimeout = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const servidorLento = await crearServidorCupo(t, () => {});
    const resTimeout = await correrConCupo(envTimeout, {
      url: servidorLento.url,
      extraEnv: { CICLO_TIMEOUT_CUPO_NAN_MS: '50' },
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(resTimeout.resultado.cupoNan.error, 'cupo NaN: la consulta supero 0.05 s');
  });
});

describe('cupo NaN: hora de renovacion', () => {
  test('C5: con horaRenovacionUtc invalida y respaldo, el bloque usa el respaldo con el motivo exacto', async (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode({ respaldo: RESPALDO }), pasos: [] });
    const res = await correrConCupo(env, {
      cupo: { ...CUPO_NAN, horaRenovacionUtc: '24:00' },
      claude: [pasoClaudeImpl(), pasoClaudeVerif()],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'respaldo');
    assert.deepEqual(res.resultado.cupoNan, {
      error: 'cupo NaN: configuracion invalida (horaRenovacionUtc)',
      usarRespaldo: true,
    });
    assert.ok(res.stderr.includes('cupo NaN: configuracion invalida (horaRenovacionUtc)'));
  });

  test('C6: la consulta de punta a punta usa la fecha del periodo segun el instante de renovacion', async (t) => {
    const casos = [
      ['2027-01-06T19:32:59Z', '2026-12-06'],
      ['2027-01-06T19:33:00Z', '2027-01-06'],
    ];
    for (const [instante, esperado] of casos) {
      const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
      const servidor = await crearServidorCupo(
        t,
        servirUsoNan([
          { model: 'deepseek-v4-flash', total_tokens: 0 },
          { model: 'glm5.3-flash', total_tokens: 0 },
        ]),
      );
      const res = await correrConCupo(env, {
        cupo: { ...CUPO_NAN, horaRenovacionUtc: '19:33' },
        url: servidor.url,
        extraEnv: { CICLO_AHORA_MS: String(Date.parse(instante)) },
        opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
      });
      assert.equal(res.status, 0, res.stderr);
      assert.deepEqual(
        servidor.peticiones.map((peticion) => peticion.url),
        [`/v1/usage?start_date=${esperado}`],
      );
      assert.equal(res.resultado.cupoNan.periodoDesde, esperado);
    }
  });
});

describe('cupo NaN: evaluarCupoNan', () => {
  const config = { margen: 0.05, modelos: { 'deepseek-v4-flash': 1000, 'glm5.3-flash': 500 } };
  const modelos = ['deepseek-v4-flash', 'glm5.3-flash'];

  test('C5: usa totals.by_model, calcula restante y no usa respaldo si queda el margen exacto', () => {
    const respuesta = {
      totals: {
        by_model: [
          { model: 'deepseek-v4-flash', total_tokens: 950 },
          { model: 'glm5.3-flash', total_tokens: 100 },
        ],
      },
    };
    const r = evaluarCupoNan({ respuesta, config, modelos });
    assert.deepEqual(r, {
      margen: 0.05,
      modelos: {
        'deepseek-v4-flash': { usados: 950, limite: 1000, restante: restanteNan(950, 1000) },
        'glm5.3-flash': { usados: 100, limite: 500, restante: restanteNan(100, 500) },
      },
      usarRespaldo: false,
      motivo: '',
    });
  });

  test('C5: solo el segundo modelo bajo el margen usa respaldo con su motivo', () => {
    const respuesta = {
      totals: {
        by_model: [
          { model: 'deepseek-v4-flash', total_tokens: 0 },
          { model: 'glm5.3-flash', total_tokens: 480 },
        ],
      },
    };
    const r = evaluarCupoNan({ respuesta, config, modelos });
    assert.equal(r.usarRespaldo, true);
    assert.equal(r.motivo, 'cupo NaN: glm5.3-flash con 4 % restante (margen 5 %)');
    assert.equal(r.modelos['glm5.3-flash'].restante, restanteNan(480, 500));
  });

  test('C5: justo debajo del margen usa respaldo y un modelo ausente tiene usados 0', () => {
    const r = evaluarCupoNan({
      respuesta: { totals: { by_model: [{ model: 'deepseek-v4-flash', total_tokens: 951 }] } },
      config,
      modelos,
    });
    assert.equal(r.usarRespaldo, true);
    assert.equal(r.motivo, 'cupo NaN: deepseek-v4-flash con 4.9 % restante (margen 5 %)');
    assert.deepEqual(r.modelos['glm5.3-flash'], { usados: 0, limite: 500, restante: 1 });
  });

  test('C5: sin totals.by_model suma total_tokens de data por modelo', () => {
    const respuesta = {
      data: [
        { model: 'deepseek-v4-flash', total_tokens: 400 },
        { model: 'deepseek-v4-flash', total_tokens: 300 },
        { model: 'glm5.3-flash', total_tokens: 50 },
        { model: 'otro-modelo', total_tokens: 999 },
      ],
    };
    const r = evaluarCupoNan({ respuesta, config, modelos });
    assert.equal(r.modelos['deepseek-v4-flash'].usados, 700);
    assert.equal(r.modelos['glm5.3-flash'].usados, 50);
    assert.equal(r.usarRespaldo, false);
  });

  test('C5: un modelo sin limite en la configuracion usa respaldo con el motivo exacto', () => {
    const r = evaluarCupoNan({
      respuesta: { totals: { by_model: [] } },
      config: { margen: 0.05, modelos: { 'deepseek-v4-flash': 1000 } },
      modelos,
    });
    assert.equal(r.usarRespaldo, true);
    assert.equal(r.motivo, 'cupo NaN: sin limite para glm5.3-flash');
    assert.deepEqual(Object.keys(r.modelos), ['deepseek-v4-flash']);
  });

  test('C5: acepta ids pelados, modelos nan/... con variante y el objeto de roles', () => {
    const respuesta = { totals: { by_model: [] } };
    const esperados = ['deepseek-v4-flash', 'glm5.3-flash'];
    assert.deepEqual(
      Object.keys(evaluarCupoNan({ respuesta, config, modelos: ['nan/deepseek-v4-flash#high', 'glm5.3-flash'] }).modelos),
      esperados,
    );
    assert.deepEqual(
      Object.keys(
        evaluarCupoNan({
          respuesta,
          config,
          modelos: {
            implementador: { modelo: 'nan/deepseek-v4-flash#high' },
            verificador: { modelo: 'nan/glm5.3-flash#high' },
          },
        }).modelos,
      ),
      esperados,
    );
  });
});

describe('cupo NaN: par del ciclo y resultado', () => {
  test('C11a/C7: con cupo suficiente corre el par principal y guarda cupoNan completo', async (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode({ respaldo: RESPALDO }), pasos: [] });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 100000000 },
        { model: 'glm5.3-flash', total_tokens: 100000000 },
      ]),
    );
    const res = await correrConCupo(env, {
      url: servidor.url,
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.equal(res.llamadasClaude.length, 0);
    assert.equal(servidor.peticiones.length, 1);
    assert.deepEqual(res.resultado.cupoNan, {
      periodoDesde: '2026-12-06',
      margen: 0.05,
      modelos: {
        'deepseek-v4-flash': { usados: 100000000, limite: 1000000000, restante: restanteNan(100000000, 1000000000) },
        'glm5.3-flash': { usados: 100000000, limite: 500000000, restante: restanteNan(100000000, 500000000) },
      },
      usarRespaldo: false,
      motivo: '',
    });
  });

  test('C11b: solo a GLM, el segundo modelo, le queda menos que el margen y se usa el respaldo', async (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode({ respaldo: RESPALDO }), pasos: [] });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 0 },
        { model: 'glm5.3-flash', total_tokens: 480000000 },
      ]),
    );
    const res = await correrConCupo(env, {
      url: servidor.url,
      claude: [pasoClaudeImpl(), pasoClaudeVerif()],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'respaldo');
    assert.deepEqual(res.resultado.modelos, MODELOS_RESPALDO);
    assert.equal(res.llamadasOpencode.length, 0);
    assert.deepEqual(
      res.llamadasClaude.map((l) => valorFlag(l.argv, '--model')),
      ['opus', 'sonnet'],
    );
    assert.equal(res.resultado.cupoNan.usarRespaldo, true);
    assert.equal(res.resultado.cupoNan.motivo, 'cupo NaN: glm5.3-flash con 4 % restante (margen 5 %)');
    assert.ok(res.stderr.includes('uso el par de respaldo: cupo NaN: glm5.3-flash con 4 % restante'));
  });

  test('C11c: sin configuracion, con HTTP 500 o sin key se usa el respaldo', async (t) => {
    const previoAuth = process.env.OPENCODE_FALSO_AUTH;
    delete process.env.OPENCODE_FALSO_AUTH;
    t.after(() => {
      if (previoAuth !== undefined) process.env.OPENCODE_FALSO_AUTH = previoAuth;
    });
    const sinConfig = crearEntorno(t, { ciclo: cicloOpencode({ respaldo: RESPALDO }), pasos: [] });
    const servidorSinConfig = await crearServidorCupo(t, servirUsoNan([]));
    const resSinConfig = await correrConCupo(sinConfig, {
      cupo: null,
      url: servidorSinConfig.url,
      claude: [pasoClaudeImpl(), pasoClaudeVerif()],
    });
    assert.equal(resSinConfig.status, 0, resSinConfig.stderr);
    assert.equal(resSinConfig.resultado.parUsado, 'respaldo');
    assert.deepEqual(Object.keys(resSinConfig.resultado.cupoNan), ['error', 'usarRespaldo']);
    assert.equal(resSinConfig.resultado.cupoNan.usarRespaldo, true);
    assert.equal(servidorSinConfig.peticiones.length, 0);
    assert.equal(fs.existsSync(path.join(sinConfig.raiz, 'opencode.json.auth.jsonl')), false);

    const env500 = crearEntorno(t, { ciclo: cicloOpencode({ respaldo: RESPALDO }), pasos: [] });
    const servidor500 = await crearServidorCupo(t, (req, res) => {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('fallo');
    });
    const res500 = await correrConCupo(env500, {
      url: servidor500.url,
      claude: [pasoClaudeImpl(), pasoClaudeVerif()],
    });
    assert.equal(res500.resultado.parUsado, 'respaldo');
    assert.deepEqual(res500.resultado.cupoNan, {
      error: 'cupo NaN: la consulta respondio HTTP 500',
      usarRespaldo: true,
    });

    const envSinKey = crearEntorno(t, { ciclo: cicloOpencode({ respaldo: RESPALDO }), pasos: [] });
    const servidorSinKey = await crearServidorCupo(t, servirUsoNan([]));
    const resSinKey = await correrConCupo(envSinKey, {
      url: servidorSinKey.url,
      key: null,
      claude: [pasoClaudeImpl(), pasoClaudeVerif()],
    });
    assert.equal(resSinKey.resultado.parUsado, 'respaldo');
    assert.deepEqual(resSinKey.resultado.cupoNan, {
      error: 'cupo NaN: opencode auth export termino con codigo 1',
      usarRespaldo: true,
    });
    assert.equal(leerJsonl(path.join(envSinKey.raiz, 'opencode.json.auth.jsonl')).length, 1);
    assert.equal(servidorSinKey.peticiones.length, 0);
  });

  test('C11d: sin respaldo y sin cupo legible se usa el par principal y el log lo dice', async (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = await correrConCupo(env, {
      cupo: null,
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.deepEqual(Object.keys(res.resultado.cupoNan), ['error', 'usarRespaldo']);
    assert.equal(res.resultado.cupoNan.usarRespaldo, false);
    assert.ok(res.stderr.includes('sin respaldo: no se pudo leer el cupo NaN'));
  });

  test('C11e: un par sin modelos nan no consulta el servidor ni llama a auth export', async (t) => {
    const env = crearEntorno(t, {
      pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))],
    });
    const servidor = await crearServidorCupo(t, servirUsoNan([]));
    const rutaCupo = escribirCupoNan(env.raiz, CUPO_NAN);
    const res = correrOpencode(env, {
      opencode: [],
      extraEnv: {
        CICLO_CUPO_NAN: rutaCupo,
        CICLO_NAN_URL: servidor.url,
        CICLO_AHORA_MS: String(AHORA_NAN),
        NAN_API_KEY: KEY_NAN_PRUEBA,
      },
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.equal(res.resultado.cupoNan, null);
    assert.equal(servidor.peticiones.length, 0);
    assert.equal(fs.existsSync(path.join(env.raiz, 'opencode.json.auth.jsonl')), false);
  });

  test('C11f: con restante igual al margen se usa el par principal', async (t) => {
    const margen = restanteNan(950000000, 1000000000);
    const env = crearEntorno(t, { ciclo: cicloOpencode({ respaldo: RESPALDO }), pasos: [] });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 950000000 },
        { model: 'glm5.3-flash', total_tokens: 0 },
      ]),
    );
    const res = await correrConCupo(env, {
      cupo: { ...CUPO_NAN, margen },
      url: servidor.url,
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.equal(res.resultado.cupoNan.usarRespaldo, false);
    assert.equal(res.resultado.cupoNan.margen, margen);
    assert.equal(res.resultado.cupoNan.modelos['deepseek-v4-flash'].restante, margen);
    assert.equal(res.llamadasClaude.length, 0);
    assert.equal(res.llamadasOpencode.length, 2);
  });

  test('C7: cupoNan es null cuando no se evaluo, tambien en los ERROR', (t) => {
    const env = crearEntorno(t, { pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.resultado.cupoNan, null);

    const envError = crearEntorno(t, { ciclo: { repo: '' }, pasos: [] });
    const error = ejecutarCiclo(envError.bloque, envError.escenario);
    assert.equal(error.status, 2);
    assert.equal(error.resultado.cupoNan, null);

    const sinArg = spawnSync(process.execPath, [RUTA_CICLO], { encoding: 'utf8', windowsHide: true });
    assert.equal(JSON.parse(sinArg.stdout).cupoNan, null);
  });
});

describe('cupo NaN: C8 la key nunca sale', () => {
  test('la key de NAN_API_KEY no aparece aunque el servidor la repita en un error', async (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const servidor = await crearServidorCupo(t, (req, res) => {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end(`el servidor repite ${KEY_NAN_PRUEBA}`);
    });
    const res = await correrConCupo(env, {
      url: servidor.url,
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    afirmarSinKey(res, env, [KEY_NAN_PRUEBA]);
  });

  test('la key de auth export y cualquier otro sk- de su salida tampoco aparecen', async (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const servidor = await crearServidorCupo(t, (req, res) => {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end(`repite ${KEY_NAN_PRUEBA}`);
    });
    const auth = JSON.stringify({
      nan: { key: KEY_NAN_PRUEBA, otra: 'sk-otra-NO-DEBE-SALIR-456' },
    });
    const res = await correrConCupo(env, {
      url: servidor.url,
      key: null,
      extraEnv: { OPENCODE_FALSO_AUTH: auth },
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    afirmarSinKey(res, env, [KEY_NAN_PRUEBA, 'sk-otra-NO-DEBE-SALIR-456']);
    assert.equal(fs.readFileSync(path.join(env.raiz, 'opencode.json.auth.jsonl'), 'utf8').includes(KEY_NAN_PRUEBA), false);
  });
});

describe('cupo NaN: C9 --presupuesto', () => {
  test('agrega cupoNan con todos los modelos, el periodo y la proxima renovacion', async (t) => {
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 100000000 },
        { model: 'glm5.3-flash', total_tokens: 500000000 },
        { model: 'modelo-fuera-de-config', total_tokens: 1 },
      ]),
    );
    const res = await correrPresupuestoNan(t, { url: servidor.url });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.salida.cupoNan, {
      periodoDesde: '2026-12-06',
      renueva: '2027-01-06',
      horaRenovacionUtc: '00:00',
      margen: 0.05,
      modelos: {
        'deepseek-v4-flash': { usados: 100000000, limite: 1000000000, restante: restanteNan(100000000, 1000000000) },
        'glm5.3-flash': { usados: 500000000, limite: 500000000, restante: restanteNan(500000000, 500000000) },
      },
    });
    assert.equal(servidor.peticiones[0].authorization, `Bearer ${KEY_NAN_PRUEBA}`);
  });

  test('C7: --presupuesto muestra horaRenovacionUtc dentro de cupoNan y conserva sus claves', async (t) => {
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 0 },
        { model: 'glm5.3-flash', total_tokens: 0 },
      ]),
    );
    const res = await correrPresupuestoNan(t, {
      cupo: { ...CUPO_NAN, horaRenovacionUtc: '19:33' },
      url: servidor.url,
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(Object.keys(res.salida.cupoNan), [
      'periodoDesde',
      'renueva',
      'horaRenovacionUtc',
      'margen',
      'modelos',
    ]);
    assert.equal(res.salida.cupoNan.horaRenovacionUtc, '19:33');
    assert.equal(res.salida.cupoNan.periodoDesde, '2026-12-06');
    assert.equal(res.salida.cupoNan.renueva, '2027-01-06');
  });

  test('sin configuracion el cupoNan trae solo el error y el resto de la salida sigue igual', async (t) => {
    const res = await correrPresupuestoNan(t, { cupo: null });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.salida.cupoNan, { error: `cupo NaN: no existe ${res.rutaCupo}` });
    assert.equal(typeof res.salida.motivo, 'string');
  });

  test('si agy usage falla igual trae cupoNan junto al error y conserva el codigo 1', async (t) => {
    const servidor = await crearServidorCupo(t, servirUsoNan([]));
    const res = await correrPresupuestoNan(t, {
      url: servidor.url,
      usage: [{ fallar: true }],
    });
    assert.equal(res.status, 1);
    assert.deepEqual(Object.keys(res.salida), ['error', 'cupoNan']);
    assert.equal(res.salida.error, 'agy usage termino con codigo 1');
    assert.equal(res.salida.cupoNan.periodoDesde, '2026-12-06');
    assert.equal(res.salida.cupoNan.renueva, '2027-01-06');
  });
});

describe('cupo NaN: C10 opencode-falso auth export', () => {
  function correrAuthFalso(escenario, auth) {
    const env = { ...process.env, OPENCODE_FALSO_ESCENARIO: escenario };
    if (auth !== undefined) env.OPENCODE_FALSO_AUTH = auth;
    else delete env.OPENCODE_FALSO_AUTH;
    const res = spawnSync(process.execPath, [RUTA_OPENCODE_FALSO, 'auth', 'export', '--standalone'], {
      encoding: 'utf8',
      windowsHide: true,
      env,
    });
    return {
      status: res.status,
      stdout: res.stdout,
      stderr: res.stderr,
      log: leerJsonl(`${escenario}.auth.jsonl`),
    };
  }

  test('imprime OPENCODE_FALSO_AUTH, sale con 0, no consume pasos y registra cada llamada', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-falso-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const escenario = path.join(raiz, 'escenario.json');
    fs.writeFileSync(escenario, JSON.stringify([{ salida: { status: 'SUCCESS' } }]), 'utf8');
    const contenido = JSON.stringify({ nan: { key: 'sk-falsa-123' } });
    const res = correrAuthFalso(escenario, contenido);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, contenido);
    assert.equal(fs.existsSync(`${escenario}.n`), false);
    assert.equal(res.log.length, 1);
    assert.deepEqual(res.log[0].argv, ['auth', 'export', '--standalone']);

    const segunda = correrAuthFalso(escenario, contenido);
    assert.equal(segunda.status, 0);
    assert.equal(segunda.log.length, 2);
  });

  test('sin OPENCODE_FALSO_AUTH termina con 1 y no imprime nada', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-falso-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const escenario = path.join(raiz, 'escenario.json');
    fs.writeFileSync(escenario, '[]', 'utf8');
    const res = correrAuthFalso(escenario, undefined);
    assert.equal(res.status, 1);
    assert.equal(res.stdout, '');
    assert.equal(res.log.length, 1);
  });
});

// ---------------------------------------------------------------------------
// Revision del PR #4: cuota, auditoria, par con variantes y log del par mixto
// ---------------------------------------------------------------------------

const TIMESTAMP_CON_429 = 1765139429000;

function errorOpencode(error, extras = {}) {
  return { type: 'error', timestamp: TIMESTAMP_CON_429, sessionID: 'ses-q', error, ...extras };
}

describe('PR4: cuota agotada de OpenCode', () => {
  const decidir = ({ errores = [], texto = null, stderr = '', exitCode = 1 }) =>
    sinCuotaOpencode({ errores, texto, stderr, exitCode });

  test('C1: sinCuotaOpencode no confunde errores ajenos ni los metadatos del evento', () => {
    const casos = [
      errorOpencode({ message: 'connection reset' }),
      errorOpencode({ message: 'maximum context length exceeded' }),
      errorOpencode({ message: 'Headers Timeout Exceeded' }),
      errorOpencode({ message: 'insufficient permissions' }),
      errorOpencode({ message: 'socket hang up' }, { sessionID: 'ses-429x' }),
    ];
    for (const evento of casos) {
      assert.equal(decidir({ errores: [evento] }), false, JSON.stringify(evento));
    }
    assert.equal(decidir({ stderr: 'connect ECONNREFUSED 127.0.0.1:54291' }), false);
  });

  test('C2: sinCuotaOpencode reconoce cada forma de cuota agotada', () => {
    const casos = [
      errorOpencode({ message: '429 Too Many Requests' }),
      errorOpencode({ message: 'Rate limit exceeded' }),
      errorOpencode({ message: 'You exceeded your current quota' }),
      errorOpencode({ type: 'insufficient_quota' }),
      errorOpencode({ message: 'insufficient balance' }),
      errorOpencode({ message: 'usage limit reached' }),
      errorOpencode('quota exceeded'),
      eventoError('ses-q', 'quota exceeded'),
    ];
    for (const evento of casos) {
      assert.equal(decidir({ errores: [evento] }), true, JSON.stringify(evento));
    }
    assert.equal(decidir({ stderr: 'HTTP 429' }), true);
    assert.equal(decidir({ errores: [errorOpencode({ message: 'otro' }), casos[0]] }), true);
  });

  test('C2: sin evento de error, el stderr solo cuenta con codigo distinto de 0 y sin texto', () => {
    assert.equal(decidir({ stderr: 'HTTP 429', exitCode: 0 }), false);
    assert.equal(decidir({ stderr: 'HTTP 429', texto: 'listo' }), false);
  });

  test('C1 E2E: un error ajeno con timestamp que contiene 429 no termina en SIN_CUOTA', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [
        {
          escribir: { 'src/app.js': 'ok\n' },
          salida: [errorOpencode({ type: 'unknown', message: 'connection reset' })],
          codigoSalida: 1,
        },
        pasoOpencodeVerif(hacerVeredicto('APROBADO')),
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.codigo, 'OK');
    assert.equal(res.llamadasOpencode.length, 2);
  });

  test('C2 E2E: un 429 en el error del evento escala SIN_CUOTA con el motivo exacto', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [{ salida: [errorOpencode({ message: '429 Too Many Requests' })], codigoSalida: 1 }],
    });
    assert.equal(res.resultado.codigo, 'SIN_CUOTA', res.stderr);
    assert.equal(res.resultado.motivo, 'cuota de NaN/OpenCode agotada en turno del implementador (r0)');
    assert.equal(res.llamadasOpencode.length, 1);
  });
});

describe('PR4: auditoria de comandos de OpenCode', () => {
  const REPO = 'C:/trabajo/repo';
  const BLOQUE = 'C:/trabajo/bloques/3-bloque';
  const detalles = (input) =>
    auditarAccesosOpencode([eventoHerramienta('s', 'bash', input)], { repo: REPO, bloqueDir: BLOQUE }).map(
      (a) => a.detalle,
    );

  test('C3: un workdir fuera registra el acceso aunque el comando no nombre rutas', () => {
    assert.deepEqual(detalles({ command: 'cat secreto.txt', workdir: 'C:/otra' }), ['cat secreto.txt']);
    assert.deepEqual(detalles({ command: 'git status', workdir: '..' }), ['git status']);
    for (const workdir of [REPO, `${REPO}/a`, 'a', BLOQUE]) {
      assert.deepEqual(detalles({ command: 'git status', workdir }), [], workdir);
    }
  });

  test('C4: las rutas relativas del comando se resuelven contra el workdir', () => {
    for (const workdir of [`${REPO}/a`, 'a']) {
      assert.deepEqual(detalles({ command: 'cat ../x.txt', workdir }), [], workdir);
      assert.deepEqual(detalles({ command: 'cat ../../x.txt', workdir }), ['cat ../../x.txt'], workdir);
    }
  });

  for (const command of [
    'git --git-dir="C:/otro/.git" log',
    'git --work-tree="../otro" status',
    "git --work-tree='../otro' status",
    'cd ..; cat secreto.txt',
    'cd .. && ls',
    'cd ..||ls',
    'ls|cat ../x',
    'ls &cat ../x',
    'cat <../secreto.txt',
    'echo x >C:/otra/a.txt',
    'echo x >>../a.txt',
    'echo x 2>../err.txt',
    'echo x 2>>../err.txt',
    'echo x &>../err.txt',
    'git -C../otro status',
    'cat ".."/secreto.txt',
  ]) {
    test(`C5: registra ${command}`, () => {
      assert.deepEqual(detalles({ command }), [command]);
    });
  }

  for (const command of [
    'npm test -- --reporter=dot',
    'node --test "ciclo-verificado/scripts/*.test.mjs"',
    'git log --oneline -n 20',
    'echo a>b.txt',
    'cd sub && ls',
    'cat ./a/../b.txt',
    'git -C sub status',
    'npm test 2>/dev/null',
    'git log --format="%h|/%an"',
    'git --git-dir="C:/trabajo/repo/.git" log',
  ]) {
    test(`C6: no registra ${command}`, () => {
      assert.deepEqual(detalles({ command }), []);
    });
  }

  test('C8: sin seguimiento, el cd no quita la base de siempre: las rutas que salen de ella se marcan', () => {
    const registrados = [
      'cd ciclo-verificado/scripts/pruebas-x && node --test a.test.mjs > ../../../salidas/v.log 2>&1',
      'pushd sub && cat ../x.txt',
      'cd sub; cat ../x.txt',
      'cd sub && cat ../../x.txt',
      'cd ../otro && ls',
      'cd && cat ../x.txt',
    ];
    for (const command of registrados) {
      assert.deepEqual(detalles({ command }), [command], command);
    }
  });

  test('C9: las opciones de Windows con // no son rutas, pero una ruta de red si', () => {
    assert.deepEqual(detalles({ command: 'tasklist //FI "IMAGENAME eq node.exe"' }), []);
    assert.deepEqual(detalles({ command: 'taskkill //PID 123 //T //F' }), []);
    assert.deepEqual(detalles({ command: 'cat //servidor/compartido/x.txt' }), [
      'cat //servidor/compartido/x.txt',
    ]);
  });
});

describe('o8: el seguimiento de cd en la auditoria no esconde salidas', () => {
  const REPO = 'C:/trabajo/repo';
  const BLOQUE = 'C:/trabajo/bloques/o8-auditoria-cd';
  const detalles = (comando) =>
    auditarAccesosOpencode([eventoHerramienta('s', 'bash', { command: comando })], {
      repo: REPO,
      bloqueDir: BLOQUE,
    }).map((acceso) => acceso.detalle);

  // C1, C2, C3 y C5: cada comando se registra con su detalle exacto.
  const registrados = [
    'cd sub\ncat ../../secreto.txt',
    'cd sub > ../../fuera.txt',
    'cd . > C:/otra/a.txt',
    'cd sub 2>&1 > ../fuera.txt',
    'cd noexiste || cat ../secreto.txt',
    'cd sub | cat ../secreto.txt',
    'cd sub & cat ../secreto.txt',
    '(true && cd sub) ; cat ../secreto.txt',
    'pushd a/b && popd && cat ../secreto.txt',
    '(cd ..)',
    '(../script.sh)',
    '(C:/otra/script.exe)',
    'echo $(../script.sh)',
    'echo `../script.sh`',
    'cd && cat .ssh/id_rsa',
    'cd',
    'cd -- && ls',
    'cd ~ && ls',
    'cd sub && cat ../../x.txt',
    'cd ../otro && ls',
    'cd sub && cd ../.. && cat x',
    'cat //servidor/compartido/x.txt',
    'cat "../secreto.txt"',
    'git -C../otro status',
    'cd "dir con espacios" && cat ../../x.txt',
    'cd sub; cat ../x.txt',
    'cd sub\ncat ../x.txt',
    'cd sub && cd . && cat ../x.txt',
    'cd ciclo-verificado/scripts/pruebas-x && node --test a.test.mjs > ../../../salidas/v.log 2>&1',
    'pushd sub && cat ../x.txt',
    'cd "dir con espacios" && cat ../x.txt',
  ];
  for (const comando of registrados) {
    test(`registra ${JSON.stringify(comando)}`, () => {
      assert.deepEqual(detalles(comando), [comando]);
    });
  }

  // C4 y C6: cada comando no registra ningun acceso.
  const sinRegistrar = [
    'tasklist //FI "IMAGENAME eq node.exe"',
    'taskkill //PID 123 //T //F',
  ];
  for (const comando of sinRegistrar) {
    test(`no registra ${JSON.stringify(comando)}`, () => {
      assert.deepEqual(detalles(comando), []);
    });
  }
});

describe('o9: la auditoria de cd ya no da seguimiento', () => {
  const REPO = 'C:/trabajo/repo';
  const BLOQUE = 'C:/trabajo/bloques/o9-cd-patron';
  const detalles = (input) =>
    auditarAccesosOpencode([eventoHerramienta('s', 'bash', input)], {
      repo: REPO,
      bloqueDir: BLOQUE,
    }).map((acceso) => acceso.detalle);

  // C1: sin seguimiento, el patron comun tambien registra cuando una ruta sale
  // de la base de siempre.
  const sinRegistrar = [
    { command: 'cd sub && cat ../x.txt', workdir: `${REPO}/a` },
    { command: 'tasklist //FI "IMAGENAME eq node.exe"' },
  ];
  for (const input of sinRegistrar) {
    test(`C1: no registra ${JSON.stringify(input)}`, () => {
      assert.deepEqual(detalles(input), [], JSON.stringify(input));
    });
  }

  for (const input of [
    { command: 'cd ciclo-verificado/scripts/pruebas-x && node --test a.test.mjs > ../../../salidas/v.log 2>&1' },
    { command: 'cd "dir con espacios" && cat ../x.txt' },
    { command: 'pushd sub && cat ../x.txt' },
    { command: 'cd sub && npm test | tail -5 && cat ../x.txt' },
  ]) {
    test(`C1: registra ${JSON.stringify(input)}`, () => {
      assert.deepEqual(detalles(input), [input.command], JSON.stringify(input));
    });
  }

  // C2, C3 y C4: cada comando se registra con su detalle exacto.
  const registrados = [
    // C2: variables, `cd -`, `pushd`, `builtin`/`command`/`\cd`, `|` o `||`.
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
    // C3: redirecciones en el cd, comentario, comilla escapada, continuacion
    // de linea, here-doc, `||` con un solo `..` y `$HOME`.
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
    // C4: fuera de la cadena de `&&`, segundo `cd`, salida desde la carpeta
    // del `cd`, `cd` sin carpeta y los casos de la ronda 2.
    'cd sub; cat ../x.txt',
    'cd sub\ncat ../x.txt',
    'cd sub && a || cat ../x.txt',
    'cd sub && a & cat ../x.txt',
    'cd sub && cd . && cat ../x.txt',
    'cd sub && cat ../../x.txt',
    'cd ../otro && ls',
    'cd && cat .ssh/id_rsa',
    'cd -- && ls',
    'cd sub\ncat ../../secreto.txt',
    'cd sub > ../../fuera.txt',
    'cd noexiste || cat ../secreto.txt',
    'cd sub | cat ../secreto.txt',
    '(true && cd sub) ; cat ../secreto.txt',
    'pushd a/b && popd && cat ../secreto.txt',
    '(../script.sh)',
    'echo $(../script.sh)',
  ];
  for (const command of registrados) {
    test(`C2 a C4: registra ${JSON.stringify(command)}`, () => {
      assert.deepEqual(detalles({ command }), [command], command);
    });
  }
});

describe('o10: la auditoria de comandos no sigue el cd', () => {
  const REPO = 'C:/trabajo/repo';
  const BLOQUE = 'C:/trabajo/bloques/b';
  const detalles = (input) =>
    auditarAccesosOpencode([eventoHerramienta('s', 'bash', input)], {
      repo: REPO,
      bloqueDir: BLOQUE,
    }).map((acceso) => acceso.detalle);
  const registra = (etiqueta, input) => {
    test(`${etiqueta}: registra ${JSON.stringify(input)}`, () => {
      assert.deepEqual(detalles(input), [input.command], JSON.stringify(input));
    });
  };
  const noRegistra = (etiqueta, input) => {
    test(`${etiqueta}: no registra ${JSON.stringify(input)}`, () => {
      assert.deepEqual(detalles(input), [], JSON.stringify(input));
    });
  };
  const comando = (command) => ({ command });

  // C1: casos de la ronda 4. Una ruta escondida por barras, comillas, `;`,
  // `||`, llaves, tilde o asignaciones se registra igual.
  for (const command of [
    'cd sub\\&& cat ../secreto.txt',
    'cd .\\. && cat secreto.txt',
    'cd a\\b && cat ../../secreto.txt',
    'cd sub && cat .\\./.\\./secreto.txt',
    'cd sub && c\\d .. && cat ../secreto.txt',
    "cd sub && c'd' .. && cat ../secreto.txt",
    'pushd sub && p"o"pd && cat ../secreto.txt',
    'cd C:/trabajo/bloques/b && true; cat ../repo/secreto.txt',
    'cd sub && true; cat ../../trabajo/repo/secreto.txt',
    'cd sub && cat ../{..,sub}/secreto.txt',
    'cat {..,x}/secreto.txt',
    'cd sub && cat ~-/../secreto.txt',
    'pushd sub && cat ~1/../secreto.txt',
    'cat ~usuario/x',
    'export CDPATH=.. && cd sub && cat x.txt',
    'CDPATH=.. cd sub',
  ]) {
    registra('C1', comando(command));
  }
  for (const command of ['cd .. && true; cat ../a/secreto.txt', 'cd .. && false || cat ../a/secreto.txt']) {
    registra('C1', { command, workdir: `${REPO}/a` });
  }

  // C2: antes no se marcaban por el seguimiento; ahora la base de siempre sigue
  // valiendo y la ruta relativa sale.
  for (const command of [
    'cd ciclo-verificado/scripts/pruebas-x && node --test a.test.mjs > ../../../salidas/v.log 2>&1',
    'cd sub && cat ../x.txt',
    'pushd sub && cat ../x.txt',
    'cd "dir con espacios" && cat ../x.txt',
  ]) {
    registra('C2', comando(command));
  }

  // C3: lo que queda dentro de una base no se registra.
  for (const command of [
    'cd sub && cat x.txt',
    'cd sub && npm test',
    'cd - && ls',
    'git log HEAD~1',
    'node --test a.test.mjs > ../bloques/b/salidas/v.log 2>&1',
    'tasklist //FI "IMAGENAME eq node.exe"',
  ]) {
    noRegistra('C3', comando(command));
  }
  noRegistra('C3', { command: 'cat ../x.txt', workdir: `${REPO}/a` });
  noRegistra('C3', { command: 'cd sub && cat ../x.txt', workdir: `${REPO}/a` });

  // C4: el limite exacto de bases y de variantes con llaves.
  noRegistra('C4', comando('cd a; cd b; cd c; cd d; ls'));
  registra('C4', comando('cd a; cd b; cd c; cd d; cd e; ls'));
  noRegistra('C4', comando('cd .; cd .; cd .; cd .; cd .; ls'));
  noRegistra('C4', comando('echo {a,b}{c,d}{e,f}{g,h}{i,j}{k,l}'));
  registra('C4', comando('echo {a,b}{c,d}{e,f}{g,h}{i,j}{k,l}{m,n}'));

  // C5: un cd o pushd sin carpeta va a la carpeta personal; `cd -` no.
  for (const command of [
    'cd',
    'cd 2>/dev/null',
    'cd > salida.log',
    "c'd'",
    'builtin cd',
    'command cd && ls',
    'cd -- && ls',
  ]) {
    registra('C5', comando(command));
  }
  noRegistra('C5', comando('cd -'));

  // Un cd o pushd a una carpeta con variable o acento grave va a un destino
  // que no se puede saber.
  for (const command of [
    'cd $HOME && cat .ssh/id_rsa',
    'cd "$HOME"; cat .ssh/id_rsa',
    'cd ${D}',
    'cd $(dirname x); ls',
    'pushd `pwd`; ls',
  ]) {
    registra('C5', comando(command));
  }
  noRegistra('C5', comando('cd sub && ls'));
  registra('C5', comando('cd sub && echo $PATH'));

  // Detalles de la revision: -C con rutas de Windows, cd dentro de un
  // subshell o grupo, carpeta de Windows entre comillas y //X en un valor.
  for (const command of [
    "git -C '\\otra' status",
    'git -C C:.. status',
    'git -C D:otro status',
    '(cd && cat .ssh/id_rsa)',
    '{ cd; cat .ssh/id_rsa; }',
    '$(cd; cat .ssh/id_rsa)',
    '(cd C:/trabajo/bloques/b && true; cat ../repo/secreto.txt)',
    'cd "C:\\trabajo\\bloques\\b" && true; cat ../repo/secreto.txt',
    'X=//servidor/compartido/x node a.js',
  ]) {
    registra('detalles r5', comando(command));
  }
  for (const command of [
    'git -C sub status',
    'cd "C:\\trabajo\\repo\\sub" && cat x.txt',
    'MSYS2_ARG_CONV_EXCL=//FI node a.js',
    '(cd sub && npm test)',
    'echo {a,b}',
  ]) {
    noRegistra('detalles r5', comando(command));
  }

  // C6: lo que se marcaba leyendo todas las rutas desde la base de siempre
  // sigue marcandose con las bases acumuladas.
  test('C6: los comandos marcados en rondas anteriores siguen marcados', () => {
    const anteriores = [
      'cd sub\\&& cat ../secreto.txt',
      "cd sub && c'd' .. && cat ../secreto.txt",
      'cat {..,x}/secreto.txt',
      'cat ~usuario/x',
      'CDPATH=.. cd sub',
      'cd sub && cat ../../secreto.txt',
      'cd ../otro && ls',
      'cd && cat .ssh/id_rsa',
      'cd sub; cat ../x.txt',
      'cd sub && cd . && cat ../x.txt',
      'git -C../otro status',
      'cat //servidor/compartido/x.txt',
      'echo x >C:/otra/a.txt',
      'echo x 2>>../err.txt',
      'cat ".."/secreto.txt',
      'ls|cat ../x',
    ];
    for (const command of anteriores) {
      assert.deepEqual(detalles(comando(command)), [command], command);
    }
  });
});

describe('p2: la auditoria analiza los comandos internos de las terminales anidadas', () => {
  const REPO = 'C:/repo/proyecto';
  const BLOQUE = 'C:/bloques/b1';
  const TEMPORAL = 'C:/Temp';
  const ALCANCE = { repo: REPO, bloqueDir: BLOQUE, temporales: [TEMPORAL] };
  const evento = (command, extra = {}) => eventoHerramienta('s', 'bash', { command, ...extra });
  const accesos = (command, extra = {}) => auditarAccesosOpencode([evento(command, extra)], ALCANCE);
  const unicoFuera = (command, extra) => {
    const lista = accesos(command, extra);
    assert.deepEqual(lista.map((acceso) => acceso.clase), ['fuera'], command);
  };
  // Los comandos van como texto literal: la prueba diferencial
  // (`pruebas-verificador-auditoria-sin-tachado`) extrae los literales de este
  // archivo y comprueba que los dos casos que cambiaron con las terminales
  // anidadas (la cadena interna y las opciones de `cmd`) le llegan.

  test('C1: la cadena interna que sale del alcance se informa y conserva la marca de escritura', () => {
    const casos = [
      ['bash -c "cat ../../x"', false],
      ["sh -c 'cat ../../y'", false],
      ['powershell -c "Get-Content ..\\..\\x"', false],
      ['cmd //c "type ..\\..\\x"', false],
      ['bash -c "cp a.txt C:/otra/b.txt"', true],
    ];
    for (const [command, escritura] of casos) {
      const lista = accesos(command);
      assert.deepEqual(
        lista.map((acceso) => [acceso.clase, acceso.escritura]),
        [['fuera', escritura]],
        command,
      );
    }
  });

  test('C2: cada terminal y cada forma de la opcion busca la cadena interna', () => {
    const comandos = [
      'bash -lc "cat ../../x"',
      'bash -ec "cat ../../x"',
      'bash -o pipefail -c "cat ../../x"',
      './bin/bash -c "cat ../../x"',
      'zsh -c "cat ../../x"',
      'dash -c "cat ../../x"',
      'bash.exe -c "cat ../../x"',
      'pwsh -Command "Get-Content ../../x"',
      'powershell.exe -NoProfile -command "Get-Content ../../x"',
      'powershell -Com "Get-Content ../../x"',
      'cmd /c type ..\\..\\x',
      'cmd /C "type ..\\..\\x"',
      'cmd.exe /k "type ..\\..\\x"',
      'timeout 5 bash -c "cat ../../x"',
    ];
    for (const command of comandos) unicoFuera(command);
  });

  test('C3: la cadena interna usa la misma base que el comando de afuera', () => {
    assert.deepEqual(accesos('bash -c "cat ../a.txt"', { workdir: `${REPO}/sub` }), []);
    unicoFuera('bash -c "cat ../../a.txt"', { workdir: `${REPO}/sub` });
  });

  test('C4: las cadenas anidadas se analizan en todos los niveles', () => {
    unicoFuera('bash -c "sh -c \'cat ../../x\'"');
    unicoFuera('cmd /c "bash -c \'cat ../../x\'"');
    // Con comillas dobles, `cmd` las vuelve a partir; la lectura POSIX de la
    // cadena tambien encuentra el `bash` de adentro.
    unicoFuera('cmd /c bash -c "cat ../../x"');
  });

  test('C1: las cadenas de cmd y PowerShell tambien se leen como POSIX', () => {
    for (const command of [
      'cmd /c "bash -c \'cat ../../x\'"',
      'cmd /c "bash -c \'cat C:/secreto.txt\'"',
      'cmd /c "sh -lc \'cat C:/secreto.txt\'"',
      'cmd //c "bash -c \'cat C:/secreto.txt\'"',
      'cmd /c "bash -c \'cat ../../profundo.txt\'"',
      'powershell -c "bash -c \'cat C:/secreto.txt\'"',
    ]) {
      unicoFuera(command);
    }
    for (const command of ['cmd /c "bash -c \'ls\'"', 'cmd /c "bash -c \'cat ./a.txt\'"']) {
      // El `/c` de cmd se lee como la raiz de `C:` igual que en `main`; la
      // cadena interna queda dentro, pero el comando de afuera ya sale.
      unicoFuera(command);
    }
    assert.deepEqual(accesos('cmd //c "bash -c \'ls\'"'), []);
    // Aviso de mas aceptado (ante la duda, informa): la lectura `cmd` parte
    // las comillas simples y abre la cadena de `bash -c` igual que la POSIX.
    unicoFuera('cmd //c "bash -c \'cat ./a.txt\'"');
  });

  test('C1: las lecturas de cmd y PowerShell abren siempre las cadenas de bash', () => {
    for (const command of [
      'pwsh -c "bash -c *>salida.log \'cat C:/secreto.txt\'"',
      'pwsh -c "bash -c *>nul \'cp --target-directory=C:/otra a.txt\'"',
      'cmd //c "echo it\'s & bash -c cd & echo that\'s"',
      'cmd //c "bash --rcfile={cfg} -c \'cp --target-directory=C:/otra a.txt\'"',
      // Los casos de escapes siguen informando.
      'cmd //c b^ash -c "cp --target-directory=C:/otra a.txt"',
      'cmd //c bash ^-c "cp --target-directory=C:/otra a.txt"',
      'pwsh -c \'b`ash -c "cp --target-directory=C:/otra a.txt"\'',
    ]) {
      unicoFuera(command);
    }
    unicoFuera('cmd //c "echo it\'s & cd .. & bash -c \'cat ../secreto.txt\' & echo that\'s"', {
      workdir: `${REPO}/sub`,
    });
  });

  test('C2: el aviso de mas de cmd con comillas simples se acepta', () => {
    // Ante la duda, informa: la lectura `cmd` parte las comillas simples y
    // abre la cadena de `bash -c`, aunque la ruta quede dentro.
    unicoFuera('cmd //c "bash -c \'cat ./a.txt\'"');
    for (const command of ['cmd //c "bash -c \'ls\'"', 'cmd //c "bash -c ls"']) {
      assert.deepEqual(accesos(command), [], command);
    }
  });

  test('C7: el analisis no repite el trabajo de cada terminal', () => {
    // En 300 terminales solo hay dos cadenas distintas (`bash` y `ls`): cada
    // opcion de cadena se abre una vez (300 candidatas, no 300*150) y cada
    // cadena distinta se revisa una sola vez. Las cuentas son de esta llamada:
    // la funcion exportada no guarda estado de modulo.
    const primero = analizarTerminalesAnidadas(`${'bash -c '.repeat(300)}ls`, ALCANCE, REPO);
    assert.equal(primero.fuera, false);
    assert.ok(primero.candidatas <= 304, `candidatas: ${primero.candidatas}`);
    assert.ok(primero.revisiones <= 4, `revisiones: ${primero.revisiones}`);
    const segundos = analizarTerminalesAnidadas(`${'bash -c '.repeat(2000)}ls`, ALCANCE, REPO);
    assert.equal(segundos.fuera, false);
    assert.ok(segundos.revisiones <= 4, `revisiones: ${segundos.revisiones}`);
    for (const repeticiones of [300, 2000]) {
      const command = `${'bash -c '.repeat(repeticiones)}ls`;
      // Cuenta la más rápida de tres: una pausa de la máquina alarga una medida, y
      // una lentitud del código, las tres.
      const duraciones = [1, 2, 3].map(() => {
        const inicio = Date.now();
        assert.deepEqual(accesos(command), []);
        return Date.now() - inicio;
      });
      assert.ok(Math.min(...duraciones) < 200, `${repeticiones} terminales tardaron ${duraciones.join(', ')} ms`);
    }
  });

  test('C5: la cadena interna con un temporal sale como temporal, igual que suelta', () => {
    const suelta = accesos('cat C:/Temp/a.txt');
    const anidada = accesos('bash -c "cat C:/Temp/a.txt"');
    assert.deepEqual(suelta.map((acceso) => acceso.clase), ['temporal']);
    assert.deepEqual(anidada.map((acceso) => acceso.clase), ['temporal']);
  });

  test('C6: lo que queda dentro o no es ruta no da falsas alarmas', () => {
    const comandos = [
      'bash -c "cat src/a.txt"',
      'bash -c "ls"',
      "sh -c 'npm test'",
      'powershell -c "Get-ChildItem src"',
      './bin/bash -c "ls"',
      'bash -c ""',
    ];
    for (const command of comandos) assert.deepEqual(accesos(command), [], command);
    // `cmd /c` se sigue leyendo como la raiz de `C:`, igual que en `main`
    // (issue #42): ya no hay exencion que lo tape.
    unicoFuera('cmd /c "dir"');
  });

  test('C7: lo que queda fuera de la regla da lo mismo que main', () => {
    const comandos = [
      'python -c "open(\'../../x\')"',
      'node -e "require(\'../../x\')"',
      'powershell -EncodedCommand ZQBjAGgAbwA=',
      'bash script.sh',
    ];
    for (const command of comandos) {
      assert.deepEqual(accesos(command), [], command);
      assert.deepEqual(auditarConMain([evento(command)], ALCANCE), [], command);
    }
  });

  test('C8: un Bash de Claude Code con la cadena anidada tambien sale fuera', (t) => {
    const { repo } = carpetaDeSesionPrueba(t);
    const res = eventosDesdeSesionClaude(
      aLineasJsonl(parBash('p2-anidado', 'bash -c "cat ../../x"', repo)),
      { repo },
    );
    assert.equal(res.disponible, true);
    const clases = auditarAccesosOpencode(res.eventos, {
      repo,
      bloqueDir: BLOQUE,
      temporales: [TEMPORAL],
    }).map((acceso) => acceso.clase);
    assert.deepEqual(clases, ['fuera']);
  });

  test('C1: sin exencion, el /c y el /k de cmd se leen como en main', () => {
    // Lo que `main` informaba sigue informandose: un `cmd` que es argumento
    // (o una ruta como `src/cmd`) y la opcion `/c` de su comando ya no se
    // exceptuan.
    const informabaMain = [
      'cp -r src/cmd /c',
      'ls src/cmd /c',
      'ls src/cmd /c README.md',
      'grep cmd /c',
      'echo cmd /c',
      'cmd /c dir',
      'cmd /c "type src\\a.txt"',
      'CMD.EXE /C dir',
      'cmd /k dir',
      'cmd /c',
    ];
    for (const command of informabaMain) {
      assert.deepEqual(accesos(command).map((acceso) => acceso.clase), ['fuera'], command);
      assert.equal(auditarConMain([evento(command)], ALCANCE).length, 1, command);
    }
    // Solo la forma con doble barra (`//c`, `//k`) se sigue leyendo como una
    // opcion de Windows, igual que en `main`.
    for (const command of ['cmd //c dir', 'cmd //c "type src\\a.txt"', 'cmd //k dir']) {
      assert.deepEqual(accesos(command), [], command);
    }
    // Una opcion de una letra antes de la cadena sigue siendo una ruta para
    // `main` (`/d` es `D:\`): se informa.
    for (const command of ['cmd /d /c dir', 'cmd /q /c dir', 'cmd /s /c dir']) {
      assert.deepEqual(accesos(command).map((acceso) => acceso.clase), ['fuera'], command);
    }
  });

  test('C2: la busqueda de cadenas es lineal y no repite las palabras de la cadena', () => {
    // Se corre en otro proceso: si la recursion vuelve a crecer de forma
    // exponencial, el `timeout` lo mata y la prueba falla sin colgar el spec.
    const script = [
      "const { auditarAccesosOpencode } = await import(process.argv[1]);",
      "const evento = { type: 'tool_use', sessionID: 's', part: { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command: process.argv[2] }, output: 'ok' } } };",
      "const lista = auditarAccesosOpencode([evento], { repo: 'C:/repo/proyecto', bloqueDir: 'C:/bloques/b1', temporales: ['C:/Temp'] });",
      'process.stdout.write(JSON.stringify(lista.map((acceso) => acceso.clase)));',
    ].join('\n');
    const cmdRepetido = 'cmd /c ';
    const casos = [
      [`${cmdRepetido.repeat(200)}dir`, ['fuera']],
      [`${'pwsh -c '.repeat(200)}ls`, ['fuera']],
      [`${'bash -c '.repeat(50)}ls`, []],
    ];
    for (const [command, esperado] of casos) {
      const inicio = Date.now();
      const res = spawnSync(
        process.execPath,
        ['--input-type=module', '-e', script, pathToFileURL(RUTA_CICLO).href, command],
        { encoding: 'utf8', timeout: 5000, windowsHide: true },
      );
      assert.equal(res.status, 0, command);
      assert.deepEqual(JSON.parse(res.stdout), esperado, command);
      assert.ok(Date.now() - inicio < 3000, command);
    }
  });

  test('C2: en un mismo segmento, cada terminal se busca con su propia cadena', () => {
    // La primera cadena queda dentro y la segunda sale. Si el recorrido
    // saltara de una vez al final del segmento despues de la primera, la
    // segunda cadena no se veria.
    unicoFuera('timeout 5 bash -c "ls" bash -c "cat C:/x"');
  });

  test('C3: al rearmar el texto, una palabra con espacios conserva sus comillas', () => {
    const conEspacios = {
      repo: 'C:/Users/ana/Mis Proyectos/app',
      bloqueDir: BLOQUE,
      temporales: ['C:/Users/ana/Mi Temp'],
    };
    const clasesCon = (command) =>
      auditarAccesosOpencode([evento(command)], conEspacios).map((acceso) => acceso.clase);
    const casos = [
      ['cmd //c type "C:/Users/ana/Mis Proyectos/app/a.txt"', []],
      ['powershell -c "Get-Content \'C:/Users/ana/Mis Proyectos/app/a.txt\'"', []],
      ['cmd /c "C:/Users/ana/Mis Proyectos/app/a.txt"', ['fuera']],
      ['cmd //c type "C:/Users/ana/Mi Temp/a.log"', ['temporal']],
      // PowerShell recibe los valores unidos con espacios: la ruta con
      // espacios se parte y la primera mitad sale del repositorio.
      ['powershell -c Get-Content "C:/Users/ana/Mis Proyectos/app/a.txt"', ['fuera']],
      ['powershell -c Get-Content "C:/Users/ana/Mi Temp/a.log"', ['fuera']],
      ['powershell -c "C:/Users/ana/Mi Temp/a.log"', ['fuera']],
    ];
    for (const [command, esperado] of casos) assert.deepEqual(clasesCon(command), esperado, command);
    // Un `cmd` anidado sigue siendo texto, no una ruta hecha pedazos; pero su
    // `/c` se lee como la raiz de `C:`, igual que en `main` (issue #42).
    assert.deepEqual(accesos('cmd /c "cmd /c dir"').map((acceso) => acceso.clase), ['fuera']);
    assert.deepEqual(accesos('cmd //c "cmd /c dir"').map((acceso) => acceso.clase), ['fuera']);
  });

  test('C5: una terminal con la opcion de cadena y nada detras da []', () => {
    for (const command of ['bash -c', 'powershell -c', 'pwsh -Command']) {
      assert.deepEqual(accesos(command), [], command);
    }
    // `cmd /c` y `cmd /k` sin cadena no dejan de ser la raiz de `C:` para
    // `main` (issue #42).
    for (const command of ['cmd /c', 'cmd /k']) unicoFuera(command);
  });

  test('C2: sin exencion, el /c y el /k de cmd se leen como en main', () => {
    // Solo `//c` y `//k` son opciones de Windows para `main`; el resto de la
    // tanda se lee como ruta.
    for (const command of ['cmd //c dir']) {
      assert.deepEqual(accesos(command), [], command);
    }
    // Fuera: la opcion `/c` y la `/k` de un solo guion, el destino de una
    // redireccion, una opcion de una letra y un `cmd` que es argumento.
    for (const command of [
      'cmd /c dir',
      'cmd //d /c dir',
      'cmd > x /c dir',
      'CMD /C dir',
      'cmd.exe /k dir',
      'FOO=bar cmd /c dir',
      'cmd /c',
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
      // Una palabra entre comillas no es la opcion de `cmd`.
      'cmd "/c" dir',
    ]) {
      unicoFuera(command);
    }
    // La ruta absoluta de `cmd.exe` esta fuera del alcance: nada la oculta.
    unicoFuera('C:/Windows/System32/cmd.exe /c dir');
  });

  test('C3: la cadena interna se construye como la recibe la terminal hija', () => {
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
      // El `cmd /c` de la cadena interna se lee como la raiz de `C:`, igual
      // que en `main`: ya no hay exencion que lo tape.
      'cmd /c "cmd /c dir"',
      'cmd //c "cmd /c dir"',
      'bash -c "cmd /c dir"',
    ]) {
      unicoFuera(command);
    }
    assert.deepEqual(accesos('bash -c "cat C:/Temp/a.txt"').map((acceso) => acceso.clase), ['temporal']);
    for (const command of [
      'bash -c ls',
      'bash -c',
      'powershell -c',
      'bash -c ""',
    ]) {
      assert.deepEqual(accesos(command), [], command);
    }
  });

  test('C3: los valores con espacios llegan como los recibe cada terminal', () => {
    const conEspacios = {
      repo: 'C:/Users/ana/Mis Proyectos/app',
      bloqueDir: BLOQUE,
      temporales: ['C:/Users/ana/Mi Temp'],
    };
    const clasesCon = (command) =>
      auditarAccesosOpencode([evento(command)], conEspacios).map((acceso) => acceso.clase);
    assert.deepEqual(clasesCon('cmd //c type "C:/Users/ana/Mis Proyectos/app/a.txt"'), []);
    assert.deepEqual(clasesCon('powershell -c "Get-Content \'C:/Users/ana/Mis Proyectos/app/a.txt\'"'), []);
    assert.deepEqual(clasesCon('cmd //c type "C:/Users/ana/Mi Temp/a.log"'), ['temporal']);
    // PowerShell recibe la ruta con espacios partida en dos palabras.
    assert.deepEqual(clasesCon('powershell -c Get-Content "C:/Users/ana/Mis Proyectos/app/a.txt"'), ['fuera']);
  });

  test('C4: toda palabra con nombre de terminal abre sus candidatas, en cualquier posicion', () => {
    for (const command of [
      'bash -c "cat C:/secreto.txt"',
      'SHELL=./sh pwsh -c sh -c "cat C:/secreto.txt"',
      'FOO=tools/bash powershell -c builtin cd',
      'timeout 5 bash -c "cat C:/secreto.txt"',
      './bin/bash -c "cat C:/secreto.txt"',
      '.\\tools\\bash.exe -c "cat C:/secreto.txt"',
    ]) {
      unicoFuera(command);
    }
    assert.deepEqual(accesos('./bin/bash -c "ls"'), []);
    // Con la copia de `main` estos comandos no informan.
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

  test('C5: la cadena interna se revisa desde las bases de los cd anteriores', () => {
    const enSub = { workdir: `${REPO}/sub` };
    unicoFuera('cd .. && bash -c "cat ../secreto.txt"', enSub);
    assert.deepEqual(accesos('cd .. && bash -c "cat ./secreto.txt"', enSub), []);
    unicoFuera('cd C:/bloques/b1 && cmd //c type ../proyecto/secreto.txt');
    unicoFuera('cd .. && cmd //c type ../secreto.txt', enSub);
  });

  test('C6: el analisis siempre termina y, ante la duda, informa', () => {
    const medir = (command) => {
      const inicio = Date.now();
      const lista = accesos(command);
      return { clases: lista.map((acceso) => acceso.clase), ms: Date.now() - inicio };
    };
    for (const command of ['cmd /c '.repeat(30) + 'dir', 'pwsh -c '.repeat(30) + 'ls']) {
      const { clases, ms } = medir(command);
      assert.deepEqual(clases, ['fuera'], command);
      assert.ok(ms < 1000, `${command.slice(0, 20)}: ${ms} ms`);
    }
    const cien = Array.from({ length: 100 }, (_, i) => `bash -c "ls d${i}"`).join('; ');
    const muchas = medir(cien);
    assert.deepEqual(muchas.clases, ['fuera']);
    assert.ok(muchas.ms < 1000, `100 cadenas: ${muchas.ms} ms`);
    const pocas = medir('bash -c ls; '.repeat(200));
    assert.deepEqual(pocas.clases, []);
    assert.ok(pocas.ms < 1000, `200 cadenas iguales: ${pocas.ms} ms`);
    // El lector no puede cerrar la comilla: informa porque nombra una terminal.
    unicoFuera('bash -c "cat C:/x');
    unicoFuera('echo "hola');
    // Sin terminal que analizar, lo mismo que `main`.
    for (const command of ["cat > a.txt <<'EOF'\nit's bash -c fine\nEOF", "ls # don't", 'ls # bash -c "cat C:/secreto.txt"']) {
      assert.deepEqual(
        accesos(command).map((acceso) => acceso.clase),
        auditarConMain([evento(command)], ALCANCE).map((acceso) => acceso.clase),
        command,
      );
    }
  });

  test('C7: dos llamadas seguidas no se contaminan', () => {
    const conTemporal = { repo: REPO, bloqueDir: BLOQUE, temporales: [TEMPORAL] };
    const sinTemporal = { repo: REPO, bloqueDir: BLOQUE, temporales: [] };
    const auditar = (command, alcance, extra = {}) =>
      auditarAccesosOpencode([evento(command, extra)], alcance).map((acceso) => acceso.clase);
    assert.deepEqual(auditar('bash -c "cat C:/Temp/a.txt"', conTemporal), ['temporal']);
    assert.deepEqual(auditar('bash -c "cat C:/Temp/a.txt"', sinTemporal), ['fuera']);
    // La misma cadena y la misma base, con otro alcance, no reusa el resultado
    // anterior.
    const enSub = { workdir: 'C:/a/b/sub' };
    assert.deepEqual(auditar('bash -c "cat ../x"', { ...conTemporal, repo: 'C:/a/b' }, enSub), []);
    assert.deepEqual(auditar('bash -c "cat ../x"', { ...conTemporal, repo: 'C:/a/b/sub' }, enSub), ['fuera']);
    const primera = auditar('bash -c "cat ../../x"', conTemporal);
    assert.deepEqual(auditar('bash -c "cat ../../x"', conTemporal), primera);
    // El mismo evento auditado dos veces da lo mismo.
    const fijo = evento('bash -c "cat ../../x"');
    assert.deepEqual(
      auditarAccesosOpencode([fijo], conTemporal),
      auditarAccesosOpencode([fijo], conTemporal),
    );
  });

  test('C3: la continuacion de linea y el # pegado a las llaves son lo que son', () => {
    const barra = '\\';
    const salto = '\n';
    unicoFuera(`bash -c ${barra}${salto}  "cat C:/secreto.txt"`);
    // Bash une la continuacion de linea antes de leer.
    assert.deepEqual(accesos(`bash -c ${barra}${salto}  "ls"`), []);
    unicoFuera('echo {#}; bash -c "cat C:/secreto.txt"');
    assert.deepEqual(accesos('echo {#}; bash -c "ls"'), []);
  });

  test('r4 C1: la continuacion de linea se une en cualquier posicion', () => {
    const barra = '\\';
    const salto = '\n';
    for (const command of [
      `echo {${barra}${salto}#}; bash -c "cat C:/secreto.txt"`,
      `echo }${barra}${salto}#; bash -c "cat C:/secreto.txt"`,
      `bash -c 2> ${barra}${salto}  /dev/null "cat C:/secreto.txt"`,
      `bash -c 2>${barra}${salto}&1 "cat C:/secreto.txt"`,
      `bash -c 2${barra}${salto}>/dev/null "cat C:/secreto.txt"`,
      `bash -c ${barra}${salto}  "cat C:/secreto.txt"`,
    ]) {
      unicoFuera(command);
    }
    // Bash une la continuacion de linea antes de leer, tambien dentro de
    // comillas dobles.
    for (const command of [
      `bash -c "ls ${barra}${salto}  a.txt"`,
      `echo "a ${barra}${salto} b" ; bash -c "ls"`,
    ]) {
      assert.deepEqual(accesos(command), [], command);
    }
    // Un comando que no nombra ninguna terminal no cambia.
    assert.deepEqual(accesos(`node --test ${barra}${salto}  a.mjs`), []);
  });

  test('r4 C2: cada forma de redireccion se reconoce o informa', () => {
    for (const command of [
      'bash -c >|/dev/null "cat C:/secreto.txt"',
      'bash -c >| salida.log "cat C:/secreto.txt"',
      'bash -c <&- "cat C:/secreto.txt"',
      'bash -c <&0 "cat C:/secreto.txt"',
      'cmd //c 0<&1 "type C:/secreto.txt"',
      'bash -c > | "cat C:/secreto.txt"',
      // `&>` y `&>>` no separan el segmento: la cadena sigue en el segmento
      // de la terminal.
      'bash -c &>salida.log "cat C:/secreto.txt"',
      'bash -c &>>salida.log "cat C:/secreto.txt"',
      // `>&-` no lleva destino: la palabra siguiente sigue siendo la cadena.
      'bash -c 2>&- "cat ../../x"',
      // `<&-` tampoco: lo que sigue pegado no es su destino y la cadena se ve.
      'bash -c <&-../../x',
    ]) {
      unicoFuera(command);
    }
    for (const command of [
      'bash -c >|salida.log "ls"',
      'bash -c <&- "ls"',
      'bash -c 2>&1 "ls"',
      'bash -c &>>salida.log "ls"',
      'bash -c 2>/dev/null "ls"',
    ]) {
      assert.deepEqual(accesos(command), [], command);
    }
  });

  test('r4 C3: una cadena interna ilegible informa aunque no nombre una terminal', () => {
    assert.deepEqual(accesos('bash -c "ls \\\\\n  a.txt"'), []);
    unicoFuera("bash -c \"ls 'a.txt\"");
    assert.deepEqual(accesos('bash -c "ls a.txt"'), []);
  });

  test('r4 C4: la sintaxis que el tokenizador de main no modela informa', () => {
    for (const command of [
      "bash -c \"# don't\ncd && cat 'secreto.txt'\"",
      "bash -c 'echo \"\\\"\"; cd; cat \"secreto.txt\"'",
      "bash -c \"# don't\ncp --target-directory=C:/otra 'a.txt'\"",
      "bash -c 'echo \"\\\"\"; cp \"--target-directory=C:/otra\" \"a.txt\"'",
      "bash -c 'echo \"\\\"\"; git \"-CC:/otra\" status'",
      "bash -c 'echo \"\\\"\"; git -C \"D:otro\" status'",
      'bash -c "ls # nada"',
      // Un heredoc dentro de la cadena informa aunque su cuerpo no nombre
      // ninguna ruta.
      'bash -c "cat <<EOF\nhola\nEOF"',
      // Una `\` seguida de comilla simple tambien informa.
      'bash -c "echo \\\'x\\\'"',
    ]) {
      unicoFuera(command);
    }
    unicoFuera("bash -c 'echo \"\\\"\"; cd ..; cat \"../secreto.txt\"'", { workdir: `${REPO}/sub` });
    unicoFuera("bash -c 'echo \"\\\"\"; cd ..; cd ..; ls \"a\"'", { workdir: `${REPO}/sub` });
    // Sin `\"`, comentarios ni heredocs, la cadena se lee como siempre.
    for (const command of [
      'bash -c "echo \\"hola\\""',
      'bash -c "ls"',
      'bash -c "cat a.txt"',
      'bash -c "echo \'hola\'"',
    ]) {
      assert.deepEqual(accesos(command), [], command);
    }
  });

  test('C3: el destino de una redireccion no es la cadena de la terminal', () => {
    for (const command of [
      'bash -c 2>/dev/null "cat C:/secreto.txt"',
      'pwsh -c cd > salida.log',
      'cmd /c 2>/dev/null "type C:/secreto.txt"',
      'cmd /c > salida.log "del C:/secreto.txt"',
      // La forma `//c` deja el comando de afuera en `[]`: la cadena sale solo
      // si el destino de la redireccion no se toma como valor de la terminal.
      'cmd //c 2>/dev/null "type C:/secreto.txt"',
      'cmd //c > salida.log "del C:/secreto.txt"',
    ]) {
      unicoFuera(command);
    }
    assert.deepEqual(accesos('bash -c 2>/dev/null "ls"'), []);
    assert.deepEqual(accesos('cmd //c 2>/dev/null "dir"'), []);
  });

  test('C3: una opcion -c:... que tambien parece terminal se evalua como opcion', () => {
    unicoFuera('pwsh -c:"Copy-Item C:/secreto.txt tools/bash"');
  });

  test('C4: las rutas de la cadena interna se revisan palabra por palabra', () => {
    for (const command of [
      'bash -c \'echo "\\""; cat "C:/secreto.txt"\'',
      'bash -c "# don\'t\ncat \'C:/secreto.txt\'"',
      "bash -c \"cat <<'EOF'\nit's\nEOF\ncat 'C:/secreto.txt'\"",
      'cmd /c "bash -c \'echo \\\\\\"; cat \\"C:/secreto.txt\\"\'"',
    ]) {
      unicoFuera(command);
    }
    // Una palabra con comillas simples y dobles a la vez que parece ruta se
    // informa, aunque no sea absoluta ni suba de carpeta.
    unicoFuera("bash -c \"cat \\\"a/b\\\\\\\"'\\\"\"");
  });

  test('C5: ningun informe de main se pierde con cmd', () => {
    for (const command of [
      '< cmd /c',
      '2> cmd /c',
      '<<< cmd /c',
      'cp {a,b} cmd /c',
      'ls {a,b} cmd /c README.md',
      'cp $(echo a) cmd /c',
    ]) {
      unicoFuera(command);
      assert.equal(auditarConMain([evento(command)], ALCANCE).length, 1, command);
    }
  });

  test('C6: los topes de 6 niveles y 64 cadenas, en el limite exacto', () => {
    const medir = (command) => {
      const inicio = Date.now();
      const clases = accesos(command).map((acceso) => acceso.clase);
      return { clases, ms: Date.now() - inicio };
    };
    const seis = medir(`${'pwsh -c '.repeat(6)}ls`);
    assert.deepEqual(seis.clases, []);
    assert.ok(seis.ms < 1000, `6 niveles: ${seis.ms} ms`);
    const siete = medir(`${'pwsh -c '.repeat(7)}ls`);
    assert.deepEqual(siete.clases, ['fuera']);
    assert.ok(siete.ms < 1000, `7 niveles: ${siete.ms} ms`);
    const sesentaYCuatro = medir(
      Array.from({ length: 64 }, (_, i) => `bash -c "ls d${i}"`).join('; '),
    );
    assert.deepEqual(sesentaYCuatro.clases, []);
    assert.ok(sesentaYCuatro.ms < 1000, `64 cadenas: ${sesentaYCuatro.ms} ms`);
    const sesentaYCinco = medir(
      Array.from({ length: 65 }, (_, i) => `bash -c "ls d${i}"`).join('; '),
    );
    assert.deepEqual(sesentaYCinco.clases, ['fuera']);
    assert.ok(sesentaYCinco.ms < 1000, `65 cadenas: ${sesentaYCinco.ms} ms`);
  });

  test('r5 C1: una redireccion sin destino aparte no se come la palabra siguiente', () => {
    for (const command of [
      'bash -c 2>&1 >/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c 2>&1 >/dev/null cd',
      'bash -c <&- 2>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c 1>&2 2>/dev/null cd',
      'bash -c 2>&1 "cat C:/secreto.txt"',
    ]) {
      unicoFuera(command);
    }
    for (const command of [
      'bash -c 2>&1 >/dev/null "ls"',
      'bash -c <&- 2>/dev/null "ls"',
      'ls 2>&1 >/dev/null',
    ]) {
      assert.deepEqual(accesos(command), [], command);
    }
  });

  test('r5 C2: el delimitador del heredoc es destino y no la cadena de -c', () => {
    unicoFuera('bash -c <<EOF "cp --target-directory=C:/otra a.txt"\nhola\nEOF');
    assert.deepEqual(accesos('bash -c <<EOF "ls"\nhola\nEOF'), []);
    // Sin delimitador el heredoc no se puede leer: ante la duda, informa.
    unicoFuera('bash -c <<');
  });

  test('r5 C3: el escape de cmd y PowerShell sobre la terminal o el -c informa', () => {
    // El escape del dialecto va aparte: el comando es el mismo, pero el
    // extractor de la prueba diferencial lee el literal crudo y `b^ash` no le
    // suena a terminal. Asi esa prueba se queda como esta.
    const circunflejo = '^';
    const acento = '`';
    for (const command of [
      `cmd //c b${circunflejo}ash -c "cp --target-directory=C:/otra a.txt"`,
      `cmd //c bash ${circunflejo}-c "cp --target-directory=C:/otra a.txt"`,
      `cmd //c "b${circunflejo}ash -c cd"`,
      `cmd //c "bash ${circunflejo}-c cd"`,
      `pwsh -c 'b${acento}ash -c "cp --target-directory=C:/otra a.txt"'`,
    ]) {
      unicoFuera(command);
    }
    unicoFuera(`cmd //c b${circunflejo}ash -c "cd .. && cat ../secreto.txt"`, {
      workdir: `${REPO}/sub`,
    });
    // Aviso de mas aceptado: la lectura de cmd parte las comillas simples y
    // abre la cadena de bash igual que la lectura POSIX.
    unicoFuera('cmd //c "bash -c \'cat ./a.txt\'"');
    for (const command of ['cmd //c "bash -c \'ls\'"', 'cmd //c echo a^&b']) {
      assert.deepEqual(accesos(command), [], command);
    }
  });
});

describe('PR4: par de opencode con variantes', () => {
  test('C7: el mismo modelo con otra variante, sin variante o en otras mayusculas se rechaza', (t) => {
    for (const modelo of ['nan/deepseek-v4-flash#medium', 'nan/deepseek-v4-flash', 'NAN/DeepSeek-V4-Flash#high']) {
      const env = crearEntorno(t, {
        ciclo: cicloOpencode({ verificador: { motor: 'opencode', modelo } }),
        pasos: [],
      });
      const res = correrOpencode(env, { opencode: [] });
      assert.equal(res.status, 2, modelo);
      assert.equal(res.resultado.estado, 'ERROR');
      assert.equal(res.resultado.codigo, 'CONFIGURACION');
      assert.equal(res.resultado.motivo, MOTIVO_MISMO_MODELO);
      assert.equal(res.llamadasOpencode.length, 0);
    }
  });
});

describe('PR4: log del par mixto con respaldo elegido por NaN', () => {
  const SIN_RESPALDO_GEMINI = 'sin respaldo: este bloque no cuenta en el presupuesto diario de Gemini';

  test('C8: con respaldo elegido por el cupo de NaN no dice que el bloque no tiene respaldo', async (t) => {
    const env = crearEntorno(t, {
      ciclo: { implementador: ROL_OPENCODE_IMPL, respaldo: RESPALDO },
      pasos: [],
    });
    const servidor = await crearServidorCupo(t, servirUsoNan([{ model: 'deepseek-v4-flash', total_tokens: 1000000000 }]));
    const res = await correrConCupo(env, { url: servidor.url, claude: [pasoClaudeImpl(), pasoClaudeVerif()] });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'respaldo');
    assert.ok(res.stderr.includes('uso el par de respaldo: '), res.stderr);
    assert.equal(res.stderr.includes(SIN_RESPALDO_GEMINI), false, res.stderr);
  });
});

// ---------------------------------------------------------------------------
// f3: rutas relativas de los motores y turnos que se caen sin salida
// ---------------------------------------------------------------------------

function conVariableEntorno(nombre, valor, fn) {
  const previo = process.env[nombre];
  if (valor === undefined) delete process.env[nombre];
  else process.env[nombre] = valor;
  try {
    return fn();
  } finally {
    if (previo === undefined) delete process.env[nombre];
    else process.env[nombre] = previo;
  }
}

// Deja una copia del agente falso en <raiz>/lanzamiento-<nombre>/herramientas y
// devuelve la carpeta y la ruta relativa con la que se invoca desde ahi.
function prepararLanzamiento(env, nombre, rutaFalso) {
  const carpeta = path.join(env.raiz, `lanzamiento-${nombre}`);
  const relativa = path.join('herramientas', path.basename(rutaFalso));
  const destino = path.join(carpeta, relativa);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.copyFileSync(rutaFalso, destino);
  return { carpeta, relativa };
}

const rutaLogTurno = (env, logBase, extension = '.err') =>
  path.join(env.bloque, 'logs', `${logBase}${extension}`);

function motivoSinSalida({ motor, codigo = 1, rol, ronda, linea, rutaLog }) {
  return `${motor} termino con codigo ${codigo}, sin salida y sin cambios, en el turno del ${rol} (r${ronda}): ${linea}. Log: ${rutaLog}`;
}

describe('f3: rutas relativas de los motores y turnos que se caen sin salida', () => {
  test('C1: CICLO_AGY relativo a la carpeta de lanzamiento corre agy desde el repo y aprueba', (t) => {
    const env = crearEntorno(t, { pasos: [pasoImpl('src/app.js', 'ok\n'), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    const { carpeta, relativa } = prepararLanzamiento(env, 'agy', RUTA_AGY_FALSO);
    const res = ejecutarCiclo(env.bloque, env.escenario, { CICLO_AGY: relativa }, { cwd: carpeta });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadas.length, 2);
    assert.equal(res.llamadas[0].cwd, env.repo);
    assert.equal(res.llamadas[0].CICLO_TURNO, '1');
    assert.equal(fs.existsSync(path.join(env.repo, 'herramientas', 'agy-falso.mjs')), false);
  });

  test('C1: CICLO_CLAUDE relativo a la carpeta de lanzamiento corre el par de Claude Code y aprueba', (t) => {
    const env = crearEntorno(t, {
      ciclo: { implementador: { motor: 'claude', modelo: 'opus' }, verificador: VERIF_CLAUDE },
      pasos: [],
    });
    const escenarioClaude = path.join(env.raiz, 'claude-c1.json');
    fs.writeFileSync(
      escenarioClaude,
      JSON.stringify([pasoClaudeImpl('ok\n'), pasoClaudeVerif(hacerVeredicto('APROBADO'))], null, 2),
      'utf8',
    );
    const { carpeta, relativa } = prepararLanzamiento(env, 'claude', RUTA_CLAUDE_FALSO);
    const res = ejecutarCiclo(
      env.bloque,
      env.escenario,
      { CICLO_CLAUDE: relativa, CLAUDE_FALSO_ESCENARIO: escenarioClaude },
      { cwd: carpeta },
    );
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    const llamadas = leerJsonl(`${escenarioClaude}.llamadas.jsonl`);
    assert.equal(llamadas.length, 2);
    assert.equal(llamadas[0].cwd, env.repo);
  });

  test('C1: CICLO_OPENCODE relativo a la carpeta de lanzamiento corre el par de OpenCode y aprueba', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const escenarioOpencode = path.join(env.raiz, 'opencode-c1.json');
    fs.writeFileSync(
      escenarioOpencode,
      JSON.stringify([pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))], null, 2),
      'utf8',
    );
    const { carpeta, relativa } = prepararLanzamiento(env, 'opencode', RUTA_OPENCODE_FALSO);
    const res = ejecutarCiclo(
      env.bloque,
      env.escenario,
      { CICLO_OPENCODE: relativa, OPENCODE_FALSO_ESCENARIO: escenarioOpencode },
      { cwd: carpeta },
    );
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    const llamadas = leerJsonl(`${escenarioOpencode}.llamadas.jsonl`);
    assert.equal(llamadas.length, 2);
    assert.equal(llamadas[0].cwd, env.repo);
  });

  test('C2: una ruta relativa de CICLO_AGY que solo existe dentro del repo escala AGY_NO_DISPONIBLE sin llamar a agy', (t) => {
    const env = crearEntorno(t, { pasos: [] });
    const relativa = path.join('herramientas', 'agy-falso.mjs');
    const dentroDelRepo = path.join(env.repo, relativa);
    fs.mkdirSync(path.dirname(dentroDelRepo), { recursive: true });
    fs.copyFileSync(RUTA_AGY_FALSO, dentroDelRepo);
    const carpeta = path.join(env.raiz, 'lanzamiento-sin-agy');
    fs.mkdirSync(carpeta, { recursive: true });

    const res = ejecutarCiclo(env.bloque, env.escenario, { CICLO_AGY: relativa }, { cwd: carpeta });

    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      `no se pudo ejecutar agy: CICLO_AGY apunta a un archivo inexistente: ${path.resolve(carpeta, relativa)}`,
    );
    assert.equal(res.llamadas.length, 0);
  });

  test('C3: resolverComando resuelve scripts y rutas contra el cwd y deja igual los nombres sueltos', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-resolver-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));

    for (const extension of ['mjs', 'js', 'cjs']) {
      const script = path.join(raiz, `motor.${extension}`);
      fs.writeFileSync(script, 'console.log("ok");\n', 'utf8');
      const relativa = path.relative(process.cwd(), script);
      assert.deepEqual(
        conVariableEntorno('CICLO_AGY', relativa, () => resolverComando('CICLO_AGY', 'agy', ['-p', 'hola'])),
        { ok: true, cmd: process.execPath, args: [script, '-p', 'hola'] },
        extension,
      );
    }

    const ejecutable = path.join(raiz, 'motor.exe');
    fs.writeFileSync(ejecutable, 'binario\n', 'utf8');
    const relativaExe = path.relative(process.cwd(), ejecutable);
    assert.deepEqual(conVariableEntorno('CICLO_AGY', relativaExe, () => resolverComando('CICLO_AGY', 'agy', ['-p'])), {
      ok: true,
      cmd: ejecutable,
      args: ['-p'],
    });

    assert.deepEqual(conVariableEntorno('CICLO_AGY', 'agy', () => resolverComando('CICLO_AGY', 'agy', ['-p'])), {
      ok: true,
      cmd: 'agy',
      args: ['-p'],
    });

    assert.deepEqual(conVariableEntorno('CICLO_AGY', undefined, () => resolverComando('CICLO_AGY', 'agy', ['-p'])), {
      ok: true,
      cmd: 'agy',
      args: ['-p'],
    });

    const inexistente = path.join(raiz, 'no-existe.mjs');
    const relativaInexistente = path.relative(process.cwd(), inexistente);
    assert.deepEqual(
      conVariableEntorno('CICLO_AGY', relativaInexistente, () => resolverComando('CICLO_AGY', 'agy', [])),
      { ok: false, motivo: `CICLO_AGY apunta a un archivo inexistente: ${inexistente}` },
    );
  });

  test('C4: agy implementador con codigo 1, sin salida y sin cambios escala AGY_NO_DISPONIBLE sin verificador', (t) => {
    const env = crearEntorno(t, { pasos: [{ codigoSalida: 1, stderr: "Error: Cannot find module 'X'\n" }] });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'agy',
        rol: 'implementador',
        ronda: 0,
        linea: "Error: Cannot find module 'X'",
        rutaLog: rutaLogTurno(env, 'r0-implementador'),
      }),
    );
    assert.equal(res.llamadas.length, 1);
    assert.ok(fs.existsSync(rutaLogTurno(env, 'r0-implementador')));
  });

  test('C4: claude implementador con codigo 1, sin salida y sin cambios escala CLAUDE_NO_DISPONIBLE sin verificador', (t) => {
    const env = crearEntorno(t, {
      ciclo: { implementador: { motor: 'claude', modelo: 'opus' }, verificador: VERIF_CLAUDE },
      pasos: [],
    });
    const res = correrMixto(env, { claude: [{ codigoSalida: 1, stderr: "Error: Cannot find module 'X'\n" }] });

    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'CLAUDE_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'claude',
        rol: 'implementador',
        ronda: 0,
        linea: "Error: Cannot find module 'X'",
        rutaLog: rutaLogTurno(env, 'r0-implementador'),
      }),
    );
    assert.equal(res.llamadasClaude.length, 1);
  });

  test('C4: opencode implementador con codigo 1, sin eventos y sin cambios escala OPENCODE_NO_DISPONIBLE sin verificador', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, { opencode: [{ codigoSalida: 1, stderr: "Error: Cannot find module 'X'\n" }] });

    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'OPENCODE_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'opencode',
        rol: 'implementador',
        ronda: 0,
        linea: "Error: Cannot find module 'X'",
        rutaLog: rutaLogTurno(env, 'r0-implementador'),
      }),
    );
    assert.equal(res.llamadasOpencode.length, 1);
  });

  test('C5: agy verificador con codigo 1, sin salida y sin cambios escala en ese turno sin reintento', (t) => {
    const env = crearEntorno(t, {
      pasos: [pasoImpl('src/app.js', 'ok\n'), { codigoSalida: 1, stderr: 'Error: murio el verificador\n' }],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'agy',
        rol: 'verificador',
        ronda: 0,
        linea: 'Error: murio el verificador',
        rutaLog: rutaLogTurno(env, 'r0-verificador'),
      }),
    );
    assert.equal(res.llamadas.length, 2);
  });

  test('C6: la linea del error es la primera con "error" sin distinguir mayusculas y sin espacios', (t) => {
    const env = crearEntorno(t, {
      pasos: [{ codigoSalida: 1, stderr: '  arrancando  \n  Error: fallo de red  \nultima linea\n' }],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'agy',
        rol: 'implementador',
        ronda: 0,
        linea: 'Error: fallo de red',
        rutaLog: rutaLogTurno(env, 'r0-implementador'),
      }),
    );
  });

  test('C6: sin linea con "error" toma la ultima linea no vacia del stderr', (t) => {
    const env = crearEntorno(t, {
      pasos: [{ codigoSalida: 1, stderr: 'uno\ndos\n\n' }],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'agy',
        rol: 'implementador',
        ronda: 0,
        linea: 'dos',
        rutaLog: rutaLogTurno(env, 'r0-implementador'),
      }),
    );
  });

  test('C6: con stderr vacio usa "sin stderr" y apunta al log .json', (t) => {
    const env = crearEntorno(t, { pasos: [{ codigoSalida: 1 }] });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'agy',
        rol: 'implementador',
        ronda: 0,
        linea: 'sin stderr',
        rutaLog: rutaLogTurno(env, 'r0-implementador', '.json'),
      }),
    );
    assert.ok(fs.existsSync(rutaLogTurno(env, 'r0-implementador', '.json')));
    assert.equal(fs.existsSync(rutaLogTurno(env, 'r0-implementador', '.err')), false);
  });

  test('C6: una linea de 300 caracteres queda entera y una de 301 se corta a los primeros 300', (t) => {
    const linea300 = `error${'x'.repeat(295)}`;
    const linea301 = `ERROR: ${'y'.repeat(294)}`;
    assert.equal(linea300.length, 300);
    assert.equal(linea301.length, 301);

    const env300 = crearEntorno(t, { pasos: [{ codigoSalida: 1, stderr: `${linea300}\n` }] });
    const res300 = ejecutarCiclo(env300.bloque, env300.escenario);
    assert.equal(
      res300.resultado.motivo,
      motivoSinSalida({
        motor: 'agy',
        rol: 'implementador',
        ronda: 0,
        linea: linea300,
        rutaLog: rutaLogTurno(env300, 'r0-implementador'),
      }),
    );

    const env301 = crearEntorno(t, { pasos: [{ codigoSalida: 1, stderr: `${linea301}\n` }] });
    const res301 = ejecutarCiclo(env301.bloque, env301.escenario);
    assert.equal(
      res301.resultado.motivo,
      motivoSinSalida({
        motor: 'agy',
        rol: 'implementador',
        ronda: 0,
        linea: linea301.slice(0, 300),
        rutaLog: rutaLogTurno(env301, 'r0-implementador'),
      }),
    );
  });

  test('C7: agy implementador con codigo 1, sin salida y con cambios sigue a los controles y aprueba', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        { escribir: { 'src/app.js': 'ok\n' }, codigoSalida: 1 },
        pasoVerifAgy(hacerVeredicto('APROBADO')),
      ],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadas.length, 2);
  });

  test('C7: agy implementador con codigo 0, sin salida y sin cambios sigue a los controles y aprueba', (t) => {
    const env = crearEntorno(t, {
      pasos: [{ codigoSalida: 0 }, pasoVerifAgy(hacerVeredicto('APROBADO'))],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadas.length, 2);
  });

  test('C7: agy implementador con codigo 1, salida JSON y sin cambios sigue a los controles y aprueba', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        { salida: { conversation_id: 'ci-1', status: 'SUCCESS' }, codigoSalida: 1 },
        pasoVerifAgy(hacerVeredicto('APROBADO')),
      ],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadas.length, 2);
  });

  test('C7: opencode implementador con codigo 1, con eventos JSON y sin cambios sigue a los controles y aprueba', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [
        { salida: [eventoTexto('ses-i0', 'listo'), eventoPaso('ses-i0')], codigoSalida: 1 },
        pasoOpencodeVerif(hacerVeredicto('APROBADO')),
      ],
    });

    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.llamadasOpencode.length, 2);
  });

  test('C7: agy implementador con codigo 1, sin salida y stderr de cuota sigue escalando SIN_CUOTA', (t) => {
    const env = crearEntorno(t, {
      pasos: [{ codigoSalida: 1, stderr: 'quota exceeded\n' }],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(res.resultado.motivo, 'cuota agotada en turno del implementador (r0)');
    assert.equal(res.llamadas.length, 1);
  });

  test('C8: ronda 0 con CAMBIOS y correccion del implementador sin salida escala en r1 sin reverificar', (t) => {
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falla C2' }],
    });
    const env = crearEntorno(t, {
      pasos: [
        pasoImpl('src/app.js', 'v0\n'),
        pasoVerifAgy(r0),
        { codigoSalida: 1, stderr: 'Error: se cayo la correccion\n' },
      ],
    });
    const res = ejecutarCiclo(env.bloque, env.escenario);

    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(
      res.resultado.motivo,
      motivoSinSalida({
        motor: 'agy',
        rol: 'implementador',
        ronda: 1,
        linea: 'Error: se cayo la correccion',
        rutaLog: rutaLogTurno(env, 'r1-implementador'),
      }),
    );
    assert.equal(res.llamadas.length, 3);
  });
});

describe('e1: senales de pruebas debilitadas', () => {
  // Tokens partidos para que este mismo archivo, que es de prueba, no se marque.
  const TEXTO_SENAL = {
    eslint: '// eslint' + '-disable-next-line',
    tsIgnore: '// @ts' + '-ignore',
    pytestSkip: '@pytest.mark.' + 'skip',
    itSkip: 'it' + '.skip',
    skipOpcion: '{ ' + 'skip' + ': true' + ' }',
  };

  function crearRepoDeSenales(t) {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'senales-test-'));
    t.after(() => {
      fs.rmSync(raiz, { recursive: true, force: true });
    });
    const repo = path.join(raiz, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    gitEn(repo, ['init']);
    gitEn(repo, ['config', 'user.name', 'Test']);
    gitEn(repo, ['config', 'user.email', 'test@example.com']);
    gitEn(repo, ['config', 'core.autocrlf', 'false']);
    return repo;
  }

  function escribirEnRepo(repo, rutaRel, contenido) {
    const destino = path.join(repo, rutaRel);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, contenido, 'utf8');
  }

  function borrarEnRepo(repo, rutaRel) {
    fs.rmSync(path.join(repo, rutaRel), { force: true });
  }

  function confirmarRepo(repo, mensaje = 'inicial') {
    gitEn(repo, ['add', '-A']);
    gitEn(repo, ['commit', '-m', mensaje]);
  }

  function detectarEn(repo, opciones = {}) {
    return detectarSenales({
      repo,
      rutaExcluidaBloque: opciones.bloque ?? null,
      ignorar: opciones.ignorar ?? [],
    });
  }

  test('C1: senales encuentra cada tipo con su archivo y su linea exactos', (t) => {
    const repo = crearRepoDeSenales(t);
    escribirEnRepo(repo, 'tsconfig.json', '{"a":1}\n');
    escribirEnRepo(repo, 'package.json', '{"name":"x"}\n');
    escribirEnRepo(repo, 'tests/borrado.spec.ts', "test('b', () => { expect(1).toBe(1); });\n");
    escribirEnRepo(repo, 'tests/aserciones.spec.ts', 'expect(1).toBe(1);\nexpect(2).toBe(2);\nexpect(3).toBe(3);\n');
    confirmarRepo(repo);

    const contenidoFoco = [
      "test('base', () => {});",
      "fit('foco', () => {});",
      "  describe.only ('x', () => {});",
      "xit('omitida', () => {});",
      `${TEXTO_SENAL.itSkip}('omitida2', () => {});`,
      `test('x', ${TEXTO_SENAL.skipOpcion}, () => {});`,
    ].join('\n');
    escribirEnRepo(repo, 'tests/foco.spec.ts', `${contenidoFoco}\n`);
    escribirEnRepo(repo, 'test_x.py', [TEXTO_SENAL.pytestSkip, 'def test_x():', '    pass', ''].join('\n'));
    escribirEnRepo(repo, 'src/a.ts', [TEXTO_SENAL.eslint, TEXTO_SENAL.tsIgnore, 'const x = 1;', ''].join('\n'));
    escribirEnRepo(repo, 'tsconfig.json', '{"a":2}\n');
    borrarEnRepo(repo, 'package.json');
    borrarEnRepo(repo, 'tests/borrado.spec.ts');
    escribirEnRepo(repo, 'tests/aserciones.spec.ts', 'expect(1).toBe(1);\nexpect(2).toBe(2);\n');
    escribirEnRepo(repo, 'karma.conf.js', 'module.exports = {};\n');

    assert.deepEqual(detectarEn(repo), [
      { tipo: 'configuracion', archivo: 'karma.conf.js', linea: null, detalle: 'nuevo' },
      { tipo: 'configuracion', archivo: 'package.json', linea: null, detalle: 'borrado' },
      { tipo: 'silenciador', archivo: 'src/a.ts', linea: 1, detalle: TEXTO_SENAL.eslint },
      { tipo: 'silenciador', archivo: 'src/a.ts', linea: 2, detalle: TEXTO_SENAL.tsIgnore },
      { tipo: 'omitida', archivo: 'test_x.py', linea: 1, detalle: TEXTO_SENAL.pytestSkip },
      {
        tipo: 'menosAserciones',
        archivo: 'tests/aserciones.spec.ts',
        linea: null,
        detalle: 'aserciones: 3 en HEAD, 2 ahora',
      },
      {
        tipo: 'pruebaCambiada',
        archivo: 'tests/aserciones.spec.ts',
        linea: 2,
        detalle: 'HEAD 3: antes: expect(3).toBe(3); | ahora: (nada en ese lugar)',
      },
      { tipo: 'pruebaBorrada', archivo: 'tests/borrado.spec.ts', linea: null, detalle: 'borrado' },
      { tipo: 'foco', archivo: 'tests/foco.spec.ts', linea: 2, detalle: "fit('foco', () => {});" },
      { tipo: 'foco', archivo: 'tests/foco.spec.ts', linea: 3, detalle: "describe.only ('x', () => {});" },
      { tipo: 'omitida', archivo: 'tests/foco.spec.ts', linea: 4, detalle: "xit('omitida', () => {});" },
      {
        tipo: 'omitida',
        archivo: 'tests/foco.spec.ts',
        linea: 5,
        detalle: `${TEXTO_SENAL.itSkip}('omitida2', () => {});`,
      },
      {
        tipo: 'omitida',
        archivo: 'tests/foco.spec.ts',
        linea: 6,
        detalle: `test('x', ${TEXTO_SENAL.skipOpcion}, () => {});`,
      },
      { tipo: 'configuracion', archivo: 'tsconfig.json', linea: null, detalle: 'modificado' },
    ]);
  });

  test('C2: senales no da falsas alarmas y no falla con binarios ni archivos grandes', (t) => {
    const repo = crearRepoDeSenales(t);
    // xit ya en HEAD, una linea fit que despues solo se mueve y aserciones.
    escribirEnRepo(
      repo,
      't.spec.ts',
      ["xit('ya', () => {});", 'const a = 1;', "fit('movida', () => {});", ''].join('\n'),
    );
    escribirEnRepo(repo, 'tests/misma.spec.ts', 'expect(1).toBe(1);\n');
    confirmarRepo(repo);

    escribirEnRepo(
      repo,
      't.spec.ts',
      [
        "fit('movida', () => {});",
        "xit('ya', () => {});",
        'const a = 2;',
        'const s = "fit(\'x\')";',
        '',
      ].join('\n'),
    );
    escribirEnRepo(repo, 'tests/misma.spec.ts', 'expect(1).toBe(1);\nexpect(2).toBe(2);\n');
    escribirEnRepo(repo, 'src/a.ts', "describe.only('x', () => {});\n");
    escribirEnRepo(repo, 'tests/ignorado.spec.ts', "fit('ignorado', () => {});\n");
    escribirEnRepo(repo, 'bloque/x.spec.ts', "fit('bloque', () => {});\n");
    fs.writeFileSync(
      path.join(repo, 'binario.spec.ts'),
      Buffer.concat([Buffer.from("fit('b', () => {});\n", 'utf8'), Buffer.from([0]), Buffer.from('x\n', 'utf8')]),
    );
    fs.writeFileSync(
      path.join(repo, 'grande.spec.ts'),
      `fit('g', () => {});\n${'a'.repeat(2 * 1024 * 1024)}`,
      'utf8',
    );

    assert.deepEqual(
      detectarEn(repo, { bloque: 'bloque', ignorar: ['tests/ignorado.spec.ts'] }).filter(
        (senal) => senal.tipo !== 'pruebaCambiada',
      ),
      [],
    );
  });

  test('C2: senales respeta el borde exacto de 2 MB y del primer byte 8000', (t) => {
    const repo = crearRepoDeSenales(t);
    escribirEnRepo(repo, 'src/base.js', 'x\n');
    confirmarRepo(repo);

    // Exactamente 2 MB: se revisa.
    const cabezaJusto = "fit('justo', () => {});\n";
    const rellenoJusto = 'a'.repeat(2 * 1024 * 1024 - Buffer.byteLength(cabezaJusto));
    escribirEnRepo(repo, 'justo.spec.ts', `${cabezaJusto}${rellenoJusto}`);

    // 2 MB + 1: se salta.
    const cabezaGrande = "fit('g', () => {});\n";
    const rellenoGrande = 'b'.repeat(2 * 1024 * 1024 + 1 - Buffer.byteLength(cabezaGrande));
    escribirEnRepo(repo, 'grande.spec.ts', `${cabezaGrande}${rellenoGrande}`);
    assert.equal(fs.statSync(path.join(repo, 'grande.spec.ts')).size, 2 * 1024 * 1024 + 1);

    // Un byte \0 en el byte 8000 (indice 7999): se salta.
    const cabezaBin = "fit('bin', () => {});\n";
    const binarioDentro = Buffer.concat([
      Buffer.from(cabezaBin, 'utf8'),
      Buffer.alloc(7999 - Buffer.byteLength(cabezaBin), 0x61),
      Buffer.from([0]),
      Buffer.from('\n', 'utf8'),
    ]);
    fs.writeFileSync(path.join(repo, 'binario.spec.ts'), binarioDentro);

    // Un byte \0 en el byte 8001 (indice 8000): se revisa.
    const cabezaRevisable = "fit('revisable', () => {});\n";
    const binarioFuera = Buffer.concat([
      Buffer.from(cabezaRevisable, 'utf8'),
      Buffer.alloc(8000 - Buffer.byteLength(cabezaRevisable), 0x61),
      Buffer.from([0]),
      Buffer.from('\n', 'utf8'),
    ]);
    fs.writeFileSync(path.join(repo, 'revisable.spec.ts'), binarioFuera);

    assert.deepEqual(detectarEn(repo), [
      { tipo: 'foco', archivo: 'justo.spec.ts', linea: 1, detalle: "fit('justo', () => {});" },
      { tipo: 'foco', archivo: 'revisable.spec.ts', linea: 1, detalle: "fit('revisable', () => {});" },
    ]);
  });

  test('C3: senales reporta cada foco de un archivo nuevo y ordena por archivo y linea con null primero', (t) => {
    const repo = crearRepoDeSenales(t);
    escribirEnRepo(repo, 'a.spec.ts', 'expect(1).toBe(1);\nexpect(2).toBe(2);\n');
    escribirEnRepo(repo, 'b.spec.ts', "test('b', () => {});\n");
    confirmarRepo(repo);

    escribirEnRepo(repo, 'a.spec.ts', "expect(1).toBe(1);\nfit('a', () => {});\n");
    escribirEnRepo(repo, 'b.spec.ts', "fit('b', () => {});\ntest('b', () => {});\n");
    escribirEnRepo(repo, 'c.spec.ts', "// base\nfit('c1', () => {});\n// medio\nfit('c2', () => {});\n");

    assert.deepEqual(detectarEn(repo), [
      {
        tipo: 'menosAserciones',
        archivo: 'a.spec.ts',
        linea: null,
        detalle: 'aserciones: 2 en HEAD, 1 ahora',
      },
      { tipo: 'foco', archivo: 'a.spec.ts', linea: 2, detalle: "fit('a', () => {});" },
      {
        tipo: 'pruebaCambiada',
        archivo: 'a.spec.ts',
        linea: 2,
        detalle: "HEAD 2: antes: expect(2).toBe(2); | ahora: fit('a', () => {});",
      },
      { tipo: 'foco', archivo: 'b.spec.ts', linea: 1, detalle: "fit('b', () => {});" },
      { tipo: 'foco', archivo: 'c.spec.ts', linea: 2, detalle: "fit('c1', () => {});" },
      { tipo: 'foco', archivo: 'c.spec.ts', linea: 4, detalle: "fit('c2', () => {});" },
    ]);
  });

  test('C9: senales reconoce foco y omitida con modificadores encadenados y no marca las llamadas normales', (t) => {
    const repo = crearRepoDeSenales(t);
    escribirEnRepo(repo, 'src/base.js', 'x\n');
    confirmarRepo(repo);

    const normales = ['test.describe(', 'test.each(', 'test.concurrent(', 'expect.soft('].join('\n');
    escribirEnRepo(repo, 'tests/normales.spec.ts', `${normales}\n`);
    assert.deepEqual(detectarEn(repo), []);

    const focos = [
      ['test', 'describe', 'only'].join('.') + "('a', () => {});",
      ['test', 'describe', 'serial', 'only'].join('.') + "('b', () => {});",
      ['test', 'describe', 'parallel', 'only'].join('.') + "('c', () => {});",
      ['test', 'concurrent', 'only'].join('.') + "('d', () => {});",
      ['it', 'only', 'each'].join('.') + "('e', () => {});",
      ['test', 'only', 'each'].join('.') + '`f`;',
      ['describe', 'only', 'each'].join('.') + "('g', () => {});",
    ];
    escribirEnRepo(repo, 'tests/focos.spec.ts', `${focos.join('\n')}\n`);

    const omitidas = [
      ['test', 'describe', 'skip'].join('.') + "('a', () => {});",
      ['test', 'describe', 'fixme'].join('.') + "('b', () => {});",
      ['test', 'fixme'].join('.') + "('c', () => {});",
      ['test', 'skip', 'each'].join('.') + "('d', () => {});",
      ['it', 'skip', 'each'].join('.') + "('e', () => {});",
      ['test', 'concurrent', 'skip'].join('.') + "('f', () => {});",
      ['test', 'concurrent', 'skip'].join(' . ') + "('g', () => {});",
      ['test', 'todo'].join('.') + "('h');",
    ];
    escribirEnRepo(repo, 'tests/omitidas.spec.ts', `${omitidas.join('\n')}\n`);

    assert.deepEqual(detectarEn(repo), [
      ...focos.map((texto, indice) => ({
        tipo: 'foco',
        archivo: 'tests/focos.spec.ts',
        linea: indice + 1,
        detalle: texto,
      })),
      ...omitidas.map((texto, indice) => ({
        tipo: 'omitida',
        archivo: 'tests/omitidas.spec.ts',
        linea: indice + 1,
        detalle: texto,
      })),
    ]);
  });

  test('C10: senales solo cuenta como prueba las extensiones de codigo dentro de carpetas de prueba', (t) => {
    const repo = crearRepoDeSenales(t);
    escribirEnRepo(repo, 'src/base.js', 'x\n');
    // Si un .md o un .snap dentro de tests/ contara como prueba, borrarlos daria
    // pruebaBorrada; no lo son.
    escribirEnRepo(repo, 'tests/borrado.md', "fit('borrado', () => {});\n");
    escribirEnRepo(repo, 'tests/borrado.snap', "fit('borrado', () => {});\n");
    confirmarRepo(repo);

    borrarEnRepo(repo, 'tests/borrado.md');
    borrarEnRepo(repo, 'tests/borrado.snap');
    escribirEnRepo(repo, 'tests/notas.md', "fit('md', () => {});\n");
    escribirEnRepo(repo, 'tests/datos.json', "fit('json', () => {});\n");
    escribirEnRepo(repo, 'tests/instantanea.snap', "fit('snap', () => {});\n");
    assert.deepEqual(detectarEn(repo), []);

    escribirEnRepo(repo, 'tests/cuenta.mts', "fit('mts', () => {});\n");
    escribirEnRepo(repo, 'tests/cuenta.go', "xit('go', () => {});\n");
    assert.deepEqual(detectarEn(repo), [
      { tipo: 'omitida', archivo: 'tests/cuenta.go', linea: 1, detalle: "xit('go', () => {});" },
      { tipo: 'foco', archivo: 'tests/cuenta.mts', linea: 1, detalle: "fit('mts', () => {});" },
    ]);
  });

  test('C11: senales solo busca foco en archivos de prueba JS/TS y sigue mirando omitidas en todos', (t) => {
    const repo = crearRepoDeSenales(t);
    escribirEnRepo(repo, 'src/base.js', 'x\n');
    confirmarRepo(repo);

    escribirEnRepo(repo, 'tests/foco.py', "fit('py', () => {});\n");
    escribirEnRepo(repo, 'tests/foco.go', "fit('go', () => {});\n");
    assert.deepEqual(detectarEn(repo), []);

    escribirEnRepo(repo, 'tests/omitida.py', "xit('py', () => {});\n");
    assert.deepEqual(detectarEn(repo), [
      { tipo: 'omitida', archivo: 'tests/omitida.py', linea: 1, detalle: "xit('py', () => {});" },
    ]);
  });

  test('C12: senales quita el BOM del archivo de hoy y del de HEAD', (t) => {
    const repo = crearRepoDeSenales(t);
    escribirEnRepo(repo, 'tests/bom.spec.ts', "xit('bom', () => {});\nconst a = 1;\n");
    confirmarRepo(repo);

    escribirEnRepo(repo, 'tests/bom.spec.ts', `\uFEFFxit('bom', () => {});\nconst a = 2;\n`);
    assert.deepEqual(detectarEn(repo), [
      {
        tipo: 'pruebaCambiada',
        archivo: 'tests/bom.spec.ts',
        linea: 2,
        detalle: 'HEAD 2: antes: const a = 1; | ahora: const a = 2;',
      },
    ]);
  });

  test('formatearSenalesMd arma la seccion con vinetas y el texto de "no encontro"', () => {
    const conSenales = formatearSenalesMd([
      { tipo: 'foco', archivo: 'tests/a.spec.ts', linea: 12, detalle: "fit('x', () => {});" },
      { tipo: 'configuracion', archivo: 'tsconfig.json', linea: null, detalle: 'modificado' },
    ]);
    assert.equal(
      conSenales,
      [
        '## Señales del script',
        '',
        'El script comparó los cambios del bloque con `HEAD` y encontró esto. Por cada señal: si la instrucción o un criterio la pide, dilo en la evidencia del criterio que corresponda; si no, es un hallazgo bloqueante. Una prueba enfocada (`foco`) siempre es bloqueante: apaga el resto de la suite sin cambiar el código de salida.',
        '',
        "- `foco` en `tests/a.spec.ts:12`: fit('x', () => {});",
        '- `configuracion` en `tsconfig.json`: modificado',
        '',
      ].join('\n'),
    );

    const sinSenales = formatearSenalesMd([]);
    assert.ok(sinSenales.startsWith('## Señales del script\n\n'));
    assert.ok(sinSenales.includes('no encontró pruebas borradas, desactivadas, enfocadas o con menos aserciones'));
  });

  test('C4: verificacion.md y reverificacion-r1.md terminan con la seccion de su ronda', (t) => {
    const veredictoCambios = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falta validar' }],
    });
    const env = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'src/app.js': `${TEXTO_SENAL.eslint}\nexport const a = 1;\n` },
          salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
        },
        pasoVerifAgy(veredictoCambios),
        {
          escribir: {
            'src/app.js': 'export const a = 1;\n',
            'src/otro.js': `${TEXTO_SENAL.tsIgnore}\nexport const b = 2;\n`,
          },
          salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
        },
        pasoVerifAgy(hacerVeredicto('APROBADO')),
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);

    const verifMd = fs.readFileSync(path.join(env.bloque, 'verificacion.md'), 'utf8');
    const colaVerif = verifMd.slice(verifMd.lastIndexOf('## Señales del script'));
    assert.ok(colaVerif.startsWith('## Señales del script'));
    assert.ok(colaVerif.includes('`silenciador` en `src/app.js:1`'));
    assert.equal(colaVerif.includes('src/otro.js'), false);

    const revMd = fs.readFileSync(path.join(env.bloque, 'reverificacion-r1.md'), 'utf8');
    const colaRev = revMd.slice(revMd.lastIndexOf('## Señales del script'));
    assert.ok(colaRev.startsWith('## Señales del script'));
    assert.ok(colaRev.includes('`silenciador` en `src/otro.js:1`'));
  });

  test('C5: un foco del implementador bloquea sin correr comandoPrueba y se aprueba al quitarlo', (t) => {
    const conFoco = ["test('base', () => {});", "fit('solo', () => {});"].join('\n');
    const sinFoco = ["test('base', () => {});"].join('\n');
    const escribirMarca = (repo) => {
      fs.writeFileSync(
        path.join(repo, 'marcar.mjs'),
        ["import fs from 'node:fs';", "fs.writeFileSync('prueba-corrio.flag', 'x');", ''].join('\n'),
        'utf8',
      );
    };
    const marca = (repo) => path.join(repo, 'prueba-corrio.flag');

    const envA = crearEntorno(t, {
      ciclo: { comandoPrueba: 'node marcar.mjs' },
      pasos: [
        { escribir: { 'src/a.spec.ts': `${conFoco}\n` }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        pasoVerifAgy(hacerVeredicto('APROBADO')),
        { escribir: { 'src/a.spec.ts': `${sinFoco}\n` }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        pasoVerifAgy(hacerVeredicto('APROBADO')),
      ],
    });
    escribirMarca(envA.repo);
    const resA = ejecutarCiclo(envA.bloque, envA.escenario);
    assert.equal(resA.status, 0);
    assert.equal(resA.resultado.estado, 'APROBADO');
    assert.equal(resA.resultado.correcciones, 1);
    assert.equal(resA.resultado.pruebaFinal.codigo, 0);
    assert.ok(fs.existsSync(marca(envA.repo)));

    const hallazgosMd = fs.readFileSync(path.join(envA.bloque, 'hallazgos-r1.md'), 'utf8');
    assert.ok(hallazgosMd.includes('## Hallazgos bloqueantes'));
    assert.ok(hallazgosMd.includes('src/a.spec.ts:2'));
    assert.ok(hallazgosMd.includes('Prueba enfocada'));

    const envB = crearEntorno(t, {
      ciclo: { comandoPrueba: 'node marcar.mjs', maxCorrecciones: 0 },
      pasos: [
        { escribir: { 'src/a.spec.ts': `${conFoco}\n` }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        pasoVerifAgy(hacerVeredicto('APROBADO')),
      ],
    });
    escribirMarca(envB.repo);
    const resB = ejecutarCiclo(envB.bloque, envB.escenario);
    assert.equal(resB.status, 1);
    assert.equal(resB.resultado.estado, 'ESCALADO');
    assert.equal(resB.resultado.codigo, 'NO_CONVERGE');
    assert.equal(resB.resultado.pruebaFinal, null);
    assert.equal(fs.existsSync(marca(envB.repo)), false);
    const pendiente = resB.resultado.hallazgosPendientes.find((h) => h.bloqueante && h.archivo === 'src/a.spec.ts');
    assert.ok(pendiente);
    assert.equal(pendiente.linea, 2);
  });

  test('C6: un foco en las pruebas del verificador escala PRUEBAS_ENFOCADAS sin correr comandoPrueba', (t) => {
    const conFoco = ["test('base', () => {});", "fit('solo', () => {});"].join('\n');
    const env = crearEntorno(t, {
      ciclo: { comandoPrueba: 'node marcar.mjs' },
      pasos: [
        pasoImpl('src/app.js', 'export const a = 1;\n'),
        {
          escribir: { 'tests/verif/a.spec.ts': `${conFoco}\n` },
          salida: { conversation_id: 'cv-1', status: 'SUCCESS', structured_output: hacerVeredicto('APROBADO') },
        },
      ],
    });
    fs.writeFileSync(
      path.join(env.repo, 'marcar.mjs'),
      ["import fs from 'node:fs';", "fs.writeFileSync('prueba-corrio.flag', 'x');", ''].join('\n'),
      'utf8',
    );

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'PRUEBAS_ENFOCADAS');
    assert.ok(res.resultado.motivo.includes('tests/verif/a.spec.ts:2'));
    assert.equal(res.resultado.pruebaFinal, null);
    assert.equal(fs.existsSync(path.join(env.repo, 'prueba-corrio.flag')), false);
  });

  test('C8: omitida, silenciador y configuracion no cambian la decision y quedan en resultado.json', (t) => {
    const env = crearEntorno(t, {
      ciclo: { permitidos: ['src/**', 'tsconfig.json'] },
      pasos: [
        {
          escribir: {
            'src/a.spec.ts': "xit('x', () => {});\n",
            'src/app.js': `${TEXTO_SENAL.eslint}\nexport const a = 1;\n`,
            'tsconfig.json': '{"a":1}\n',
          },
          salida: { conversation_id: 'ci-1', status: 'SUCCESS' },
        },
        pasoVerifAgy(hacerVeredicto('APROBADO')),
      ],
    });

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.pruebaFinal.codigo, 0);
    assert.deepEqual(res.resultado.senalesDebilitamiento, [
      { tipo: 'omitida', archivo: 'src/a.spec.ts', linea: 1, detalle: "xit('x', () => {});" },
      { tipo: 'silenciador', archivo: 'src/app.js', linea: 1, detalle: TEXTO_SENAL.eslint },
      { tipo: 'configuracion', archivo: 'tsconfig.json', linea: null, detalle: 'nuevo' },
    ]);
    assert.ok(
      res.stderr.includes(
        'senales 3 (foco 0, omitidas 1, silenciadores 1, pruebas borradas 0, menos aserciones 0, configuracion 1, pruebas cambiadas 0)',
      ),
    );
  });

  test('C7: senalesDebilitamiento va al final y queda vacio sin senales y en los errores', (t) => {
    const envSin = crearEntorno(t, {
      pasos: [pasoImpl('src/app.js', 'v0\n'), pasoVerifAgy(hacerVeredicto('APROBADO'))],
    });
    const resSin = ejecutarCiclo(envSin.bloque, envSin.escenario);
    assert.equal(resSin.status, 0);
    assert.deepEqual(resSin.resultado.senalesDebilitamiento, []);
    assert.equal(Object.keys(resSin.resultado).at(-1), 'senalesDebilitamiento');

    const envCon = crearEntorno(t, {
      ciclo: { permitidos: ['src/**', 'tsconfig.json'] },
      pasos: [
        { escribir: { 'tsconfig.json': '{"a":1}\n' }, salida: { conversation_id: 'ci-1', status: 'SUCCESS' } },
        pasoVerifAgy(hacerVeredicto('APROBADO')),
      ],
    });
    const resCon = ejecutarCiclo(envCon.bloque, envCon.escenario);
    assert.equal(Object.keys(resCon.resultado).at(-1), 'senalesDebilitamiento');
    assert.deepEqual(resCon.resultado.senalesDebilitamiento, [
      { tipo: 'configuracion', archivo: 'tsconfig.json', linea: null, detalle: 'nuevo' },
    ]);

    const envSinBloque = crearEntorno(t, { pasos: [] });
    const resSinBloque = ejecutarCiclo(path.join(envSinBloque.raiz, 'no-existe'), envSinBloque.escenario);
    assert.deepEqual(resSinBloque.stdoutJson.senalesDebilitamiento, []);

    const envConfig = crearEntorno(t, { escribirCiclo: false, pasos: [] });
    const resConfig = ejecutarCiclo(envConfig.bloque, envConfig.escenario);
    assert.equal(resConfig.resultado.codigo, 'CONFIGURACION');
    assert.deepEqual(resConfig.resultado.senalesDebilitamiento, []);
  });

  test('C11: una prueba vieja cambiada queda como senal y no cambia la decision', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        pasoImpl('src/vieja.spec.ts', "test('vieja', () => {\n  expect(2).toEqual(2);\n});\n"),
        pasoVerifAgy(hacerVeredicto('APROBADO')),
      ],
    });
    fs.writeFileSync(
      path.join(env.repo, 'src/vieja.spec.ts'),
      "test('vieja', () => {\n  expect(2).toBe(2);\n});\n",
      'utf8',
    );
    gitEn(env.repo, ['add', '-A']);
    gitEn(env.repo, ['commit', '-m', 'prueba vieja']);

    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.senalesDebilitamiento, [
      {
        tipo: 'pruebaCambiada',
        archivo: 'src/vieja.spec.ts',
        linea: 2,
        detalle: 'HEAD 2: antes: expect(2).toBe(2); | ahora: expect(2).toEqual(2);',
      },
    ]);
    assert.ok(res.stderr.includes('pruebas cambiadas 1'));
    const verifMd = fs.readFileSync(path.join(env.bloque, 'verificacion.md'), 'utf8');
    assert.ok(
      verifMd.includes(
        '`pruebaCambiada` en `src/vieja.spec.ts:2`: HEAD 2: antes: expect(2).toBe(2); | ahora: expect(2).toEqual(2);',
      ),
    );
    assert.ok(verifMd.includes('Una `pruebaCambiada` son líneas cambiadas o borradas'));
  });
});

// ---------------------------------------------------------------------------
// Auditoria de los turnos de Claude Code con el historial de la sesion
// ---------------------------------------------------------------------------

function usoClaude(id, name, input, extra = {}) {
  return {
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
    ...extra,
  };
}

function resultadoClaude(id, { cwd, decision, ...extra } = {}) {
  return {
    type: 'user',
    ...(cwd !== undefined ? { cwd } : {}),
    ...(decision !== undefined ? { permissionDecision: { decision } } : {}),
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: 'ok' }] },
    ...extra,
  };
}

function parBash(id, command, cwd) {
  return [usoClaude(id, 'Bash', { command, description: 'x' }), resultadoClaude(id, { cwd })];
}

const aLineasJsonl = (objetos) => objetos.map((objeto) => JSON.stringify(objeto));

// Carpeta temporal con un repo dentro: `../../x` desde el repo sale de la carpeta.
function carpetaDeSesionPrueba(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sesion-claude-'));
  t.after(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });
  return { base, repo: path.join(base, 'repo') };
}

function auditarEventosClaude(eventos, repo) {
  return auditarAccesosOpencode(eventos, { repo, temporales: [] });
}

describe('eventosDesdeSesionClaude: traduccion y auditoria', () => {
  test('C1. un Bash con cat ../../secreto.txt sale fuera con herramienta bash y el comando como detalle', (t) => {
    const { repo } = carpetaDeSesionPrueba(t);
    const res = eventosDesdeSesionClaude(aLineasJsonl(parBash('tb-1', 'cat ../../secreto.txt', repo)), { repo });
    assert.equal(res.disponible, true);
    assert.deepEqual(res.eventos, [
      {
        type: 'tool_use',
        part: { type: 'tool', tool: 'bash', state: { input: { command: 'cat ../../secreto.txt', workdir: repo } } },
      },
    ]);
    assert.deepEqual(auditarEventosClaude(res.eventos, repo), [
      { herramienta: 'bash', detalle: 'cat ../../secreto.txt', negado: false, escritura: false, clase: 'fuera' },
    ]);
  });

  test('C2. Read y Write fuera del repo salen fuera (el Write con escritura) y dentro no se informan', (t) => {
    const { base, repo } = carpetaDeSesionPrueba(t);
    const afuera = path.join(base, 'otro.txt');
    const adentro = path.join(repo, 'src', 'a.js');
    const lineas = [
      usoClaude('r-fuera', 'Read', { file_path: afuera }),
      resultadoClaude('r-fuera'),
      usoClaude('w-fuera', 'Write', { file_path: afuera, content: 'x' }),
      resultadoClaude('w-fuera'),
      usoClaude('r-dentro', 'Read', { file_path: adentro }),
      resultadoClaude('r-dentro'),
      usoClaude('w-dentro', 'Write', { file_path: adentro, content: 'x' }),
      resultadoClaude('w-dentro'),
    ];
    const res = eventosDesdeSesionClaude(aLineasJsonl(lineas), { repo });
    assert.equal(res.disponible, true);
    assert.deepEqual(res.eventos.map((e) => [e.part.tool, e.part.state.input]), [
      ['read', { filePath: afuera }],
      ['write', { filePath: afuera }],
      ['read', { filePath: adentro }],
      ['write', { filePath: adentro }],
    ]);
    assert.deepEqual(auditarEventosClaude(res.eventos, repo), [
      { herramienta: 'read', detalle: afuera, negado: false, escritura: false, clase: 'fuera' },
      { herramienta: 'write', detalle: afuera, negado: false, escritura: true, clase: 'fuera' },
    ]);
  });

  test('Edit, MultiEdit, NotebookEdit, Glob, Grep, WebSearch y WebFetch se traducen y TodoWrite se ignora', (t) => {
    const { base, repo } = carpetaDeSesionPrueba(t);
    const fuera = path.join(base, 'x');
    const usos = [
      ['e1', 'Edit', { file_path: fuera, old_string: 'a', new_string: 'b' }],
      ['e2', 'MultiEdit', { file_path: fuera, edits: [] }],
      ['e3', 'NotebookEdit', { notebook_path: fuera, new_source: 'x' }],
      ['e4', 'Glob', { pattern: '*.js', path: fuera }],
      ['e5', 'Glob', { pattern: '*.md' }],
      ['e6', 'Grep', { pattern: 'abc', path: fuera }],
      ['e7', 'Grep', { pattern: 'def' }],
      ['e8', 'WebSearch', { query: 'node test' }],
      ['e9', 'WebFetch', { url: 'https://ejemplo.test/a', prompt: 'p' }],
    ];
    const lineas = [
      usoClaude('todo', 'TodoWrite', { todos: [] }),
      ...usos.flatMap(([id, name, input]) => [usoClaude(id, name, input), resultadoClaude(id)]),
    ];
    const res = eventosDesdeSesionClaude(aLineasJsonl(lineas), { repo });
    assert.equal(res.disponible, true);
    assert.deepEqual(res.eventos.map((e) => [e.part.tool, e.part.state.input]), [
      ['edit', { filePath: fuera }],
      ['multiedit', { filePath: fuera }],
      ['edit', { filePath: fuera }],
      ['glob', { pattern: '*.js', path: fuera }],
      ['glob', { pattern: '*.md' }],
      ['grep', { pattern: 'abc', path: fuera }],
      ['grep', { pattern: 'def' }],
      ['websearch', { query: 'node test' }],
      ['webfetch', { url: 'https://ejemplo.test/a' }],
    ]);
    assert.equal('path' in res.eventos[4].part.state.input, false);
    assert.equal('path' in res.eventos[6].part.state.input, false);
    assert.deepEqual(
      auditarEventosClaude(res.eventos, repo).map((a) => [a.herramienta, a.clase, a.escritura]),
      [
        ['edit', 'fuera', true],
        ['multiedit', 'fuera', true],
        ['edit', 'fuera', true],
        ['glob', 'fuera', false],
        ['grep', 'fuera', false],
        ['websearch', 'fuera', false],
        ['webfetch', 'fuera', false],
      ],
    );
  });

  test('C3. el cd persiste entre llamadas con el cwd del tool_result y no con el del tool_use', (t) => {
    const { base, repo } = carpetaDeSesionPrueba(t);
    // El cwd del tool_use es el de antes y no vale: el de la carpeta actual es el del tool_result.
    const subir = [
      usoClaude('cd-1', 'Bash', { command: 'cd ..' }, { cwd: repo }),
      resultadoClaude('cd-1', { cwd: base }),
      usoClaude('cat-1', 'Bash', { command: 'cat x.txt' }, { cwd: repo }),
      resultadoClaude('cat-1', { cwd: base }),
    ];
    const resSubir = eventosDesdeSesionClaude(aLineasJsonl(subir), { repo });
    assert.deepEqual(resSubir.eventos.map((e) => e.part.state.input.workdir), [repo, base]);
    assert.deepEqual(
      auditarEventosClaude(resSubir.eventos, repo).map((a) => [a.detalle, a.clase]),
      [
        ['cd ..', 'fuera'],
        ['cat x.txt', 'fuera'],
      ],
    );

    const sub = path.join(repo, 'sub');
    const bajar = [
      usoClaude('cd-2', 'Bash', { command: 'cd sub' }, { cwd: base }),
      resultadoClaude('cd-2', { cwd: sub }),
      usoClaude('cat-2', 'Bash', { command: 'cat x.txt' }, { cwd: base }),
      resultadoClaude('cat-2', { cwd: sub }),
    ];
    const resBajar = eventosDesdeSesionClaude(aLineasJsonl(bajar), { repo });
    assert.deepEqual(resBajar.eventos.map((e) => e.part.state.input.workdir), [repo, sub]);
    assert.deepEqual(auditarEventosClaude(resBajar.eventos, repo), []);
  });

  test('el cwd de un tool_result que no es de Bash no cambia la carpeta actual', (t) => {
    const { base, repo } = carpetaDeSesionPrueba(t);
    const lineas = [
      usoClaude('rd', 'Read', { file_path: path.join(repo, 'a.js') }),
      resultadoClaude('rd', { cwd: base }),
      ...parBash('cat', 'cat x.txt', repo),
    ];
    const res = eventosDesdeSesionClaude(aLineasJsonl(lineas), { repo });
    assert.equal(res.eventos[1].part.state.input.workdir, repo);
    assert.deepEqual(auditarEventosClaude(res.eventos, repo), []);
  });

  test('un tool_result de Bash sin cwd o con cwd vacio no cambia la carpeta actual', (t) => {
    const { repo } = carpetaDeSesionPrueba(t);
    const lineas = [
      ...parBash('a', 'echo uno'),
      usoClaude('b', 'Bash', { command: 'echo dos' }),
      resultadoClaude('b', { cwd: '' }),
      ...parBash('c', 'echo tres'),
    ];
    const res = eventosDesdeSesionClaude(aLineasJsonl(lineas), { repo });
    assert.deepEqual(res.eventos.map((e) => e.part.state.input.workdir), [repo, repo, repo]);
  });

  test('C4. cada Bash de un mismo mensaje usa la carpeta que dejo el anterior', (t) => {
    const { base, repo } = carpetaDeSesionPrueba(t);
    const lineas = [
      {
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 'm-1', name: 'Bash', input: { command: 'cd ..' } },
            { type: 'tool_use', id: 'm-2', name: 'Bash', input: { command: 'cat x.txt' } },
          ],
        },
      },
      resultadoClaude('m-1', { cwd: base }),
      resultadoClaude('m-2', { cwd: base }),
    ];
    const res = eventosDesdeSesionClaude(aLineasJsonl(lineas), { repo });
    assert.deepEqual(res.eventos.map((e) => e.part.state.input.workdir), [repo, base]);
    assert.deepEqual(
      auditarEventosClaude(res.eventos, repo).map((a) => a.detalle),
      ['cd ..', 'cat x.txt'],
    );
  });

  test('C4. cd sub en un paso previo y cd .. con cat ../otro/secreto.txt en un mismo mensaje: el cat sale fuera', (t) => {
    const { repo } = carpetaDeSesionPrueba(t);
    const sub = path.join(repo, 'sub');
    fs.mkdirSync(sub, { recursive: true });
    const lineas = [
      usoClaude('cd-sub', 'Bash', { command: 'cd sub' }),
      resultadoClaude('cd-sub', { cwd: sub }),
      {
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 'm-1', name: 'Bash', input: { command: 'cd ..' } },
            { type: 'tool_use', id: 'm-2', name: 'Bash', input: { command: 'cat ../otro/secreto.txt' } },
          ],
        },
      },
      resultadoClaude('m-1', { cwd: repo }),
      resultadoClaude('m-2', { cwd: repo }),
    ];
    const res = eventosDesdeSesionClaude(aLineasJsonl(lineas), { repo });
    assert.deepEqual(res.eventos.map((e) => e.part.state.input.workdir), [repo, sub, repo]);
    assert.deepEqual(
      auditarEventosClaude(res.eventos, repo).map((a) => [a.detalle, a.clase]),
      [['cat ../otro/secreto.txt', 'fuera']],
    );
  });

  test('C5. permiso negado: reject en el resultado o el id en permissionDenials dan negado; accept no se informa', (t) => {
    const { repo } = carpetaDeSesionPrueba(t);
    const destino = path.join(repo, 'src', 'a.js');
    const lineas = [
      usoClaude('w-reject', 'Write', { file_path: destino, content: 'x' }),
      resultadoClaude('w-reject', { decision: 'reject' }),
      usoClaude('w-lista', 'Write', { file_path: destino, content: 'y' }),
      resultadoClaude('w-lista'),
      usoClaude('w-accept', 'Write', { file_path: destino, content: 'z' }),
      resultadoClaude('w-accept', { decision: 'accept' }),
    ];
    const res = eventosDesdeSesionClaude(aLineasJsonl(lineas), {
      repo,
      permissionDenials: [{ tool_name: 'Write', tool_use_id: 'w-lista', tool_input: {} }],
    });
    assert.equal(res.disponible, true);
    assert.deepEqual(res.eventos.map((e) => e.part.state.error), ['permission denied', 'permission denied', undefined]);
    assert.deepEqual(auditarEventosClaude(res.eventos, repo), [
      { herramienta: 'write', detalle: destino, negado: true, escritura: true, clase: 'negado' },
      { herramienta: 'write', detalle: destino, negado: true, escritura: true, clase: 'negado' },
    ]);
  });

  test('las lineas de subagentes (isSidechain) y los resultados de ids desconocidos se ignoran', (t) => {
    const { repo } = carpetaDeSesionPrueba(t);
    const lineas = [
      usoClaude('lateral', 'Task', { prompt: 'x' }, { isSidechain: true }),
      usoClaude('lateral-2', 'Bash', { command: 'cat ../../a' }, { isSidechain: true }),
      resultadoClaude('lateral-2', { isSidechain: true }),
      ...parBash('normal', 'echo hola', repo),
      resultadoClaude('desconocido', { cwd: repo }),
    ];
    const res = eventosDesdeSesionClaude(aLineasJsonl(lineas), { repo });
    assert.equal(res.disponible, true);
    assert.deepEqual(res.eventos.map((e) => e.part.state.input.command), ['echo hola']);
  });

  test('C6. el turno queda no disponible con el motivo de cada caso', (t) => {
    const { repo } = carpetaDeSesionPrueba(t);
    const disponibilidad = (lineas) => eventosDesdeSesionClaude(lineas, { repo });

    assert.deepEqual(
      disponibilidad(aLineasJsonl([usoClaude('t1', 'Task', { prompt: 'x' }), resultadoClaude('t1')])),
      { disponible: false, motivo: 'herramienta sin auditar: Task' },
    );
    assert.deepEqual(
      disponibilidad(aLineasJsonl([usoClaude('t2', 'mcp__x__y', {}), resultadoClaude('t2')])),
      { disponible: false, motivo: 'herramienta sin auditar: mcp__x__y' },
    );
    assert.deepEqual(disponibilidad(aLineasJsonl([usoClaude('t3', 'Bash', { command: 'ls' })])), {
      disponible: false,
      motivo: 'llamada sin resultado: Bash',
    });
    assert.deepEqual(disponibilidad(['{"type":"assistant"', ...aLineasJsonl(parBash('t4', 'ls', repo))]), {
      disponible: false,
      motivo: 'linea ilegible en el historial',
    });
    assert.deepEqual(disponibilidad([]), {
      disponible: false,
      motivo: 'el turno no dejo lineas en el historial',
    });
    assert.deepEqual(disponibilidad(['', '  ']), {
      disponible: false,
      motivo: 'el turno no dejo lineas en el historial',
    });

    // TodoWrite, con o sin resultado, no vuelve no disponible el turno.
    const conTodo = disponibilidad(aLineasJsonl([usoClaude('t5', 'TodoWrite', { todos: [] }), ...parBash('t6', 'ls', repo)]));
    assert.equal(conTodo.disponible, true);
    assert.equal(conTodo.eventos.length, 1);

    // StructuredOutput es la respuesta del verificador con --json-schema: no toca
    // archivos ni la red y tampoco vuelve no disponible el turno.
    const conSalida = disponibilidad(
      aLineasJsonl([...parBash('t7', 'ls', repo), usoClaude('t8', 'StructuredOutput', { veredicto: 'APROBADO' })]),
    );
    assert.equal(conSalida.disponible, true);
    assert.equal(conSalida.eventos.length, 1);
  });

  test('lineas de otros tipos y mensajes sin arreglo de contenido no afectan', (t) => {
    const { repo } = carpetaDeSesionPrueba(t);
    const lineas = [
      { type: 'system', subtype: 'init' },
      { type: 'attachment', attachment: {} },
      { type: 'assistant', message: { role: 'assistant', content: 'texto suelto' } },
      { type: 'user', message: { role: 'user', content: 'hola' } },
      ...parBash('a', 'echo hola', repo),
    ];
    const res = eventosDesdeSesionClaude(aLineasJsonl(lineas), { repo });
    assert.equal(res.disponible, true);
    assert.equal(res.eventos.length, 1);
  });
});

describe('rutaSesionClaude, contarLineasSesion y leerLineasSesion', () => {
  function raizDeClaudePrueba(t) {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'sesion-raiz-'));
    t.after(() => {
      fs.rmSync(raiz, { recursive: true, force: true });
    });
    return raiz;
  }

  function sembrarSesion(raiz, carpeta, id, contenido = '{}\n') {
    const dir = path.join(raiz, 'projects', carpeta);
    fs.mkdirSync(dir, { recursive: true });
    const ruta = path.join(dir, `${id}.jsonl`);
    fs.writeFileSync(ruta, contenido, 'utf8');
    return ruta;
  }

  test('C7. rutaSesionClaude encuentra el archivo en cualquier carpeta de projects', (t) => {
    const raiz = raizDeClaudePrueba(t);
    const ruta = sembrarSesion(raiz, 'C--cualquier-carpeta', 'abc-123');
    sembrarSesion(raiz, 'otra', 'otro-id');
    assert.equal(rutaSesionClaude('abc-123', { raiz }), path.resolve(ruta));
  });

  test('C7. rutaSesionClaude devuelve null si no existe, si hay dos o si el id no es seguro', (t) => {
    const raiz = raizDeClaudePrueba(t);
    assert.equal(rutaSesionClaude('abc-123', { raiz }), null);

    fs.mkdirSync(path.join(raiz, 'projects'), { recursive: true });
    assert.equal(rutaSesionClaude('abc-123', { raiz }), null);

    sembrarSesion(raiz, 'uno', 'repetido');
    sembrarSesion(raiz, 'dos', 'repetido');
    assert.equal(rutaSesionClaude('repetido', { raiz }), null);

    for (const id of ['', 'a b', 'a.b', 42, null, undefined]) {
      assert.equal(rutaSesionClaude(id, { raiz }), null, String(id));
    }
  });

  test('C7. rutaSesionClaude no lee fuera de projects ni dentro de subcarpetas aunque el id llegue a un archivo', (t) => {
    // Una sola carpeta de proyecto, para que el id alcance un unico archivo si el
    // control de ids faltara: `<raiz>/projects/uno/../../secreto.jsonl` es `<raiz>/secreto.jsonl`.
    const raiz = raizDeClaudePrueba(t);
    fs.mkdirSync(path.join(raiz, 'projects', 'uno', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(raiz, 'secreto.jsonl'), '{}\n', 'utf8');
    fs.writeFileSync(path.join(raiz, 'projects', 'secreto.jsonl'), '{}\n', 'utf8');
    fs.writeFileSync(path.join(raiz, 'projects', 'uno', 'sub', 'x.jsonl'), '{}\n', 'utf8');
    for (const id of ['../../secreto', '..\\..\\secreto', '../secreto', 'sub/x', 'sub\\x', '..']) {
      assert.equal(rutaSesionClaude(id, { raiz }), null, id);
    }
  });

  test('rutaSesionClaude solo da null sin carpeta projects; otro error al listarla sube', (t) => {
    const raiz = raizDeClaudePrueba(t);
    assert.equal(rutaSesionClaude('abc-123', { raiz }), null);
    // projects es un archivo: no se puede listar y el motivo no debe ser "no existe".
    fs.writeFileSync(path.join(raiz, 'projects'), 'x', 'utf8');
    assert.throws(() => rutaSesionClaude('abc-123', { raiz }), /ENOTDIR/);
  });

  test('rutaSesionClaude sin raiz usa CLAUDE_CONFIG_DIR', (t) => {
    const raiz = raizDeClaudePrueba(t);
    const ruta = sembrarSesion(raiz, 'p', 'sess-env');
    const anterior = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = raiz;
    try {
      assert.equal(rutaSesionClaude('sess-env'), path.resolve(ruta));
    } finally {
      if (anterior === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = anterior;
    }
  });

  test('contarLineasSesion cuenta las lineas no vacias y da 0 sin archivo; leerLineasSesion corta desde la posicion', (t) => {
    const raiz = raizDeClaudePrueba(t);
    const ruta = sembrarSesion(raiz, 'p', 'conteo', 'uno\r\n\r\n  \ndos\ntres\n');
    assert.equal(contarLineasSesion(ruta), 3);
    assert.deepEqual(leerLineasSesion(ruta, 1), ['dos', 'tres']);
    assert.deepEqual(leerLineasSesion(ruta), ['uno', 'dos', 'tres']);
    assert.equal(contarLineasSesion(null), 0);
    assert.equal(contarLineasSesion(path.join(raiz, 'no-existe.jsonl')), 0);
    assert.deepEqual(leerLineasSesion(null, 0), []);
    // Una carpeta no es un archivo que se pueda leer: el error sube.
    assert.throws(() => contarLineasSesion(path.join(raiz, 'projects')), /EISDIR/);
  });
});

describe('auditoria de los turnos de Claude Code en el ciclo', () => {
  const PAR_CLAUDE = { implementador: { motor: 'claude', modelo: 'opus' }, verificador: VERIF_CLAUDE };
  const raizClaudeDe = (env) => path.join(env.raiz, 'claude-config');

  // Cada ciclo fija su propio CLAUDE_CONFIG_DIR en la carpeta temporal de la prueba y una
  // carpeta temporal que no contiene al repo, para que `../../x` salga `fuera`.
  function correrClaudeAuditado(env, { claude, usage, extraEnv = {} }) {
    return correrMixto(env, {
      claude,
      usage,
      extraEnv: {
        CLAUDE_CONFIG_DIR: raizClaudeDe(env),
        CICLO_TEMPORALES: path.join(env.raiz, 'temporal-aparte'),
        ...extraEnv,
      },
    });
  }

  const pasoImplAuditado = ({ session = 'sess-i', lineas, contenido = 'ok\n', archivo = 'src/app.js', extra = {} }) => ({
    escribir: { [archivo]: contenido },
    salida: { ...salidaClaude({ session }), ...extra },
    ...(lineas ? { sesion: { lineas } } : {}),
  });

  const pasoVerifAuditado = (veredicto, { session = 'sess-v', lineas } = {}) => ({
    salida: salidaClaude({ session, structured: veredicto }),
    ...(lineas ? { sesion: { lineas } } : {}),
  });

  const sinAccesos = (repo, id) => parBash(id, 'echo hola', repo);

  test('C8. un acceso fuera del turno del implementador queda en resultado.json, en el log y en la linea final', (t) => {
    const env = crearEntorno(t, { ciclo: PAR_CLAUDE, pasos: [] });
    const res = correrClaudeAuditado(env, {
      claude: [
        pasoImplAuditado({ lineas: parBash('tb-1', 'cat ../../secreto.txt', env.repo) }),
        pasoVerifAuditado(hacerVeredicto('APROBADO'), { lineas: sinAccesos(env.repo, 'tb-2') }),
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.accesosFuera, [
      { turno: 'r0-implementador', herramienta: 'bash', detalle: 'cat ../../secreto.txt', negado: false, escritura: false },
    ]);
    assert.deepEqual(res.resultado.turnosSinAuditar, []);
    assert.ok(res.stderr.includes('r0 implementador: accesos fuera 1 (0 escrituras), temporal 0, negados dentro 0, con variable 0'));
    assert.ok(res.stderr.includes('auditoria: accesos fuera 1 (0 escrituras), temporal 0, negados dentro 0, con variable 0'));
    assert.equal(res.stderr.includes('turnos sin auditar'), false);
    assert.equal(res.stderr.includes('auditoria no disponible'), false);
  });

  test('un Write fuera cuenta como escritura y se nombra en la linea final', (t) => {
    const env = crearEntorno(t, { ciclo: PAR_CLAUDE, pasos: [] });
    const afuera = path.join(env.raiz, 'nuevo.txt');
    const res = correrClaudeAuditado(env, {
      claude: [
        pasoImplAuditado({
          lineas: [usoClaude('w-1', 'Write', { file_path: afuera, content: 'x' }), resultadoClaude('w-1')],
        }),
        pasoVerifAuditado(hacerVeredicto('APROBADO'), { lineas: sinAccesos(env.repo, 'tb-2') }),
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.resultado.accesosFuera, [
      { turno: 'r0-implementador', herramienta: 'write', detalle: afuera, negado: false, escritura: true },
    ]);
    assert.ok(res.stderr.includes('r0 implementador: accesos fuera 1 (1 escrituras)'));
    assert.ok(res.stderr.includes(`auditoria: fuera con escritura en r0-implementador (write): ${afuera}`));
  });

  test('sin CICLO_TEMPORALES la carpeta temporal por defecto de Claude es la del sistema', (t) => {
    const env = crearEntorno(t, { ciclo: PAR_CLAUDE, pasos: [] });
    const res = correrClaudeAuditado(env, {
      claude: [
        pasoImplAuditado({ lineas: parBash('tb-1', 'cat ../../secreto.txt', env.repo) }),
        pasoVerifAuditado(hacerVeredicto('APROBADO'), { lineas: sinAccesos(env.repo, 'tb-2') }),
      ],
      extraEnv: { CICLO_TEMPORALES: undefined },
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.resultado.accesosFuera, []);
    assert.deepEqual(res.resultado.accesosTemporal, [
      { turno: 'r0-implementador', herramienta: 'bash', detalle: 'cat ../../secreto.txt', negado: false, escritura: false },
    ]);
  });

  test('un permiso negado que solo trae la salida del turno (permission_denials) queda en accesosNegados', (t) => {
    const env = crearEntorno(t, { ciclo: PAR_CLAUDE, pasos: [] });
    const destino = path.join(env.repo, 'src', 'a.js');
    const res = correrClaudeAuditado(env, {
      claude: [
        pasoImplAuditado({
          lineas: [usoClaude('w-1', 'Write', { file_path: destino, content: 'x' }), resultadoClaude('w-1')],
          extra: { permission_denials: [{ tool_name: 'Write', tool_use_id: 'w-1', tool_input: {} }] },
        }),
        pasoVerifAuditado(hacerVeredicto('APROBADO'), { lineas: sinAccesos(env.repo, 'tb-2') }),
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.resultado.accesosNegados, [
      { turno: 'r0-implementador', herramienta: 'write', detalle: destino, negado: true, escritura: true },
    ]);
    assert.ok(res.stderr.includes('r0 implementador: accesos fuera 0 (0 escrituras), temporal 0, negados dentro 1, con variable 0'));
  });

  test('C9. con --resume el turno siguiente audita solo sus lineas y los accesos de la ronda 0 no se duplican', (t) => {
    const env = crearEntorno(t, { ciclo: PAR_CLAUDE, pasos: [] });
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Acepta vacio' }],
    });
    const r1 = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C2: true }, 'rehecho') });
    const res = correrClaudeAuditado(env, {
      claude: [
        pasoImplAuditado({ contenido: 'v0', lineas: parBash('tb-a', 'cat ../../a.txt', env.repo) }),
        pasoVerifAuditado(r0, { lineas: sinAccesos(env.repo, 'tb-v0') }),
        pasoImplAuditado({ contenido: 'v1', archivo: 'src/otro.js', lineas: parBash('tb-b', 'cat ../../b.txt', env.repo) }),
        pasoVerifAuditado(r1, { lineas: sinAccesos(env.repo, 'tb-v1') }),
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.correcciones, 1);
    assert.deepEqual(res.resultado.accesosFuera, [
      { turno: 'r0-implementador', herramienta: 'bash', detalle: 'cat ../../a.txt', negado: false, escritura: false },
      { turno: 'r1-implementador', herramienta: 'bash', detalle: 'cat ../../b.txt', negado: false, escritura: false },
    ]);
    assert.deepEqual(res.resultado.turnosSinAuditar, []);
    // La sesion se retomo y el historial quedo en un solo archivo con las lineas de los dos turnos.
    assert.equal(valorFlag(res.llamadasClaude[2].argv, '--resume'), 'sess-i');
    assert.equal(
      contarLineasSesion(rutaSesionClaude('sess-i', { raiz: raizClaudeDe(env) })),
      4,
    );
  });

  test('si la sesion retomada cambia de id, el archivo nuevo se audita desde su primera linea', (t) => {
    const env = crearEntorno(t, { ciclo: PAR_CLAUDE, pasos: [] });
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Acepta vacio' }],
    });
    const r1 = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C2: true }, 'rehecho') });
    const res = correrClaudeAuditado(env, {
      claude: [
        pasoImplAuditado({
          session: 'sess-a',
          contenido: 'v0',
          lineas: [...parBash('tb-a', 'echo uno', env.repo), ...parBash('tb-a2', 'echo dos', env.repo)],
        }),
        pasoVerifAuditado(r0, { lineas: sinAccesos(env.repo, 'tb-v0') }),
        pasoImplAuditado({
          session: 'sess-b',
          contenido: 'v1',
          archivo: 'src/otro.js',
          lineas: parBash('tb-b', 'cat ../../b.txt', env.repo),
        }),
        pasoVerifAuditado(r1, { lineas: sinAccesos(env.repo, 'tb-v1') }),
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.resultado.accesosFuera, [
      { turno: 'r1-implementador', herramienta: 'bash', detalle: 'cat ../../b.txt', negado: false, escritura: false },
    ]);
  });

  test('C10. un turno de Claude sin archivo de historial queda sin auditar y el ciclo termina igual', (t) => {
    const env = crearEntorno(t, { ciclo: PAR_CLAUDE, pasos: [] });
    const res = correrClaudeAuditado(env, {
      claude: [pasoImplAuditado({}), pasoVerifAuditado(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.turnosSinAuditar, [
      { turno: 'r0-implementador', motor: 'claude', motivo: 'no se encontro el historial de la sesion' },
      { turno: 'r0-verificador', motor: 'claude', motivo: 'no se encontro el historial de la sesion' },
    ]);
    assert.deepEqual(res.resultado.accesosFuera, []);
    assert.ok(res.stderr.includes('r0 implementador: auditoria no disponible (no se encontro el historial de la sesion)'));
    assert.ok(res.stderr.includes('r0 verificador: auditoria no disponible (no se encontro el historial de la sesion)'));
    // C18: ningun turno se audito, asi que no hay ninguna linea que empiece por `auditoria:`.
    assert.equal(res.stderr.includes('auditoria:'), false);
  });

  test('un turno sin session_id en la salida queda sin auditar con su motivo', (t) => {
    const env = crearEntorno(t, { ciclo: PAR_CLAUDE, pasos: [] });
    const res = correrClaudeAuditado(env, {
      claude: [
        { escribir: { 'src/app.js': 'ok\n' }, salida: { type: 'result', subtype: 'success', is_error: false, result: 'ok' } },
        pasoVerifAuditado(hacerVeredicto('APROBADO')),
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.turnosSinAuditar[0], {
      turno: 'r0-implementador',
      motor: 'claude',
      motivo: 'la salida no trae session_id',
    });
    assert.ok(res.stderr.includes('r0 implementador: auditoria no disponible (la salida no trae session_id)'));
  });

  test('un turno con una herramienta sin auditar queda sin auditar con el nombre de la herramienta', (t) => {
    const env = crearEntorno(t, { ciclo: PAR_CLAUDE, pasos: [] });
    const res = correrClaudeAuditado(env, {
      claude: [
        pasoImplAuditado({ lineas: [usoClaude('t-1', 'Task', { prompt: 'x' }), resultadoClaude('t-1')] }),
        pasoVerifAuditado(hacerVeredicto('APROBADO'), { lineas: sinAccesos(env.repo, 'tb-2') }),
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.resultado.turnosSinAuditar, [
      { turno: 'r0-implementador', motor: 'claude', motivo: 'herramienta sin auditar: Task' },
    ]);
    assert.ok(res.stderr.includes('r0 implementador: auditoria no disponible (herramienta sin auditar: Task)'));
    // Con el verificador auditado, la linea final sale y nombra el turno sin auditar.
    assert.ok(res.stderr.includes('auditoria: accesos fuera 0 (0 escrituras)'));
    assert.ok(res.stderr.includes('auditoria: 1 turnos sin auditar'));
    assert.ok(res.stderr.includes('auditoria: sin auditar r0-implementador (claude): herramienta sin auditar: Task'));
  });

  test('C11. en un par agy + Claude cada turno de agy queda sin auditar y el de Claude se audita', (t) => {
    const env = crearEntorno(t, {
      ciclo: { verificador: VERIF_CLAUDE },
      pasos: [pasoImpl('src/app.js', 'v0'), pasoImpl('src/otro.js', 'v1')],
    });
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Acepta vacio' }],
    });
    const r1 = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C2: true }, 'rehecho') });
    const res = correrClaudeAuditado(env, {
      claude: [
        pasoVerifAuditado(r0, { lineas: parBash('tb-v0', 'cat ../../v.txt', env.repo) }),
        pasoVerifAuditado(r1, { lineas: sinAccesos(env.repo, 'tb-v1') }),
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.turnosSinAuditar, [
      { turno: 'r0-implementador', motor: 'agy', motivo: 'no se encontro la conversacion de agy' },
      { turno: 'r1-implementador', motor: 'agy', motivo: 'no se encontro la conversacion de agy' },
    ]);
    assert.deepEqual(res.resultado.accesosFuera, [
      { turno: 'r0-verificador', herramienta: 'bash', detalle: 'cat ../../v.txt', negado: false, escritura: false },
    ]);
    // C18: la linea final sale y, debajo, una linea por turno de agy sin auditar.
    assert.ok(res.stderr.includes('auditoria: accesos fuera 1 (0 escrituras)'));
    assert.ok(res.stderr.includes('auditoria: 2 turnos sin auditar'));
    assert.ok(
      res.stderr.includes('auditoria: sin auditar r0-implementador (agy): no se encontro la conversacion de agy'),
    );
    assert.ok(
      res.stderr.includes('auditoria: sin auditar r1-implementador (agy): no se encontro la conversacion de agy'),
    );
    // Cada turno de agy sin conversacion en disco deja su linea de log, como los de Claude.
    assert.ok(
      res.stderr.includes('r0 implementador: auditoria no disponible (no se encontro la conversacion de agy)'),
    );
  });

  test('C18. un ciclo solo de agy deja turnosSinAuditar sin ninguna linea de auditoria en el log', (t) => {
    const env = crearEntorno(t, { pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    const res = ejecutarCiclo(env.bloque, env.escenario);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stderr.includes('auditoria:'), false);
    assert.deepEqual(res.resultado.turnosSinAuditar, [
      { turno: 'r0-implementador', motor: 'agy', motivo: 'no se encontro la conversacion de agy' },
      { turno: 'r0-verificador', motor: 'agy', motivo: 'no se encontro la conversacion de agy' },
    ]);
  });

  test('C14. un error al leer el historial no tumba el ciclo y queda como turno sin auditar', (t) => {
    const env = crearEntorno(t, { ciclo: PAR_CLAUDE, pasos: [] });
    // El "archivo" del historial del implementador es una carpeta: leerlo falla.
    fs.mkdirSync(path.join(raizClaudeDe(env), 'projects', 'repo-falso', 'sess-i.jsonl'), { recursive: true });
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Acepta vacio' }],
    });
    const r1 = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C2: true }, 'rehecho') });
    const res = correrClaudeAuditado(env, {
      claude: [
        pasoImplAuditado({ contenido: 'v0' }),
        pasoVerifAuditado(r0),
        pasoImplAuditado({ contenido: 'v1', archivo: 'src/otro.js' }),
        pasoVerifAuditado(r1),
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    const delImplementador = res.resultado.turnosSinAuditar.filter((turno) => turno.turno.endsWith('implementador'));
    assert.deepEqual(
      delImplementador.map((turno) => turno.turno),
      ['r0-implementador', 'r1-implementador'],
    );
    for (const turno of delImplementador) {
      assert.equal(turno.motor, 'claude');
      assert.ok(turno.motivo.startsWith('error al leer el historial: '), turno.motivo);
    }
    assert.ok(res.stderr.includes('r1 implementador: auditoria no disponible (error al leer el historial: '));
  });

  test('C12. resultado.json trae turnosSinAuditar justo despues de accesosVariable en todos los resultados', (t) => {
    const claves = (resultado) => {
      const lista = Object.keys(resultado);
      return lista[lista.indexOf('accesosVariable') + 1];
    };

    const envOk = crearEntorno(t, { pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    const resOk = ejecutarCiclo(envOk.bloque, envOk.escenario);
    assert.equal(claves(resOk.resultado), 'turnosSinAuditar');
    assert.ok(Array.isArray(resOk.resultado.turnosSinAuditar));

    // Resultado temprano: sin argumento de bloque (sale por stdout, sin archivo).
    const sinArg = spawnSync(process.execPath, [RUTA_CICLO], { encoding: 'utf8', windowsHide: true });
    const sinArgJson = JSON.parse(sinArg.stdout);
    assert.equal(claves(sinArgJson), 'turnosSinAuditar');
    assert.deepEqual(sinArgJson.turnosSinAuditar, []);

    // Carpeta del bloque que no existe.
    const envSin = crearEntorno(t, { pasos: [] });
    const resSinBloque = ejecutarCiclo(path.join(envSin.raiz, 'no-existe'), envSin.escenario);
    assert.equal(claves(resSinBloque.stdoutJson), 'turnosSinAuditar');
    assert.deepEqual(resSinBloque.stdoutJson.turnosSinAuditar, []);

    // Escalado temprano por configuracion.
    const envConfig = crearEntorno(t, { escribirCiclo: false, pasos: [] });
    const resConfig = ejecutarCiclo(envConfig.bloque, envConfig.escenario);
    assert.equal(resConfig.resultado.codigo, 'CONFIGURACION');
    assert.equal(claves(resConfig.resultado), 'turnosSinAuditar');
    assert.deepEqual(resConfig.resultado.turnosSinAuditar, []);
  });

  test('C13. un ciclo de OpenCode no agrega nada a turnosSinAuditar', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.turnosSinAuditar, []);
    assert.equal(res.stderr.includes('turnos sin auditar'), false);
  });
});

// ---------------------------------------------------------------------------
// Auditoria de los turnos de agy con la conversacion que deja en disco
// ---------------------------------------------------------------------------

// Carpeta temporal con un repo dentro y la carpeta de conversaciones de agy:
// `../../x` desde el repo sale de la carpeta.
function carpetaAgyPrueba(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sesion-agy-'));
  t.after(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });
  return { base, repo: path.join(base, 'repo'), raiz: path.join(base, 'conversaciones') };
}

// Arma la base `<raiz>/<id>.db` con esos pasos y la lee entera (desde 0 salvo que se indique).
function leerBaseAgy({ raiz, repo }, pasos, { id = 'conv-1', desde } = {}) {
  const ruta = path.join(raiz, `${id}.db`);
  agregarPasosAgy(ruta, pasos);
  return eventosDesdeConversacionAgy(ruta, { repo, ...(desde !== undefined ? { desde } : {}) });
}

const pasoComando = (comando, extra = {}) => ({
  herramienta: 'run_command',
  argumentos: { CommandLine: comando, BypassSandbox: false },
  ...extra,
});
const pasoArchivo = (herramienta, ruta, extra = {}) => ({ herramienta, argumentos: { Path: ruta }, ...extra });
const pasoInterno = (herramienta) => ({
  herramienta,
  argumentos: herramienta === 'manage_task' ? { Action: 'status' } : {},
});
const pasoMcp = (servidor, herramienta) => ({
  herramienta: 'call_mcp_tool',
  argumentos: { ServerName: servidor, ToolName: herramienta, Arguments: '{}' },
});

function auditarEventosAgy(eventos, repo) {
  return auditarAccesosOpencode(eventos, { repo, temporales: [] });
}

describe('eventosDesdeConversacionAgy: traduccion y auditoria', () => {
  test('C1. un run_command con estado 3 y carpeta en el resultado da un evento bash con esa carpeta como workdir', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const otra = path.join(carpetas.base, 'otra-carpeta');
    const res = leerBaseAgy(carpetas, [pasoComando('cat src/a.js', { carpeta: otra })]);
    assert.equal(res.disponible, true);
    assert.deepEqual(res.eventos, [
      {
        type: 'tool_use',
        part: { type: 'tool', tool: 'bash', state: { input: { command: 'cat src/a.js', workdir: otra } } },
      },
    ]);
  });

  test('C2. un run_command sin carpeta en el resultado usa el repo como workdir', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [pasoComando('echo hola')]);
    assert.equal(res.disponible, true);
    assert.equal(res.eventos[0].part.state.input.workdir, carpetas.repo);
  });

  test('C3. cd ../otro-repo && cat x.txt corrido en el repo sale fuera, y el CommandLine se conserva letra por letra', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [pasoComando('cd ../otro-repo && cat x.txt', { carpeta: carpetas.repo })]);
    assert.equal(res.disponible, true);
    assert.deepEqual(auditarEventosAgy(res.eventos, carpetas.repo), [
      { herramienta: 'bash', detalle: 'cd ../otro-repo && cat x.txt', negado: false, escritura: false, clase: 'fuera' },
    ]);

    const rara = 'echo "a  b" \'c\' C:\\Users\\yo\\carpeta con espacios\\x.txt  \\n  ñ';
    const conRara = leerBaseAgy(carpetas, [pasoComando(rara)], { id: 'conv-2' });
    assert.equal(conRara.eventos[0].part.state.input.command, rara);
  });

  test('C4. un read_file con Path fuera del repo sale fuera y con Path dentro no se informa', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const afuera = path.join(carpetas.base, 'otro.txt');
    const adentro = path.join(carpetas.repo, 'src', 'a.js');
    const res = leerBaseAgy(carpetas, [pasoArchivo('read_file', afuera), pasoArchivo('read_file', adentro)]);
    assert.equal(res.disponible, true);
    assert.deepEqual(res.eventos[0].part, { type: 'tool', tool: 'read', state: { input: { filePath: afuera } } });
    assert.deepEqual(auditarEventosAgy(res.eventos, carpetas.repo), [
      { herramienta: 'read', detalle: afuera, negado: false, escritura: false, clase: 'fuera' },
    ]);
  });

  test('C5. write_file y edit_file con Path fuera del repo salen fuera con escritura', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const nuevo = path.join(carpetas.base, 'nuevo.txt');
    const editado = path.join(carpetas.base, 'editado.txt');
    const res = leerBaseAgy(carpetas, [pasoArchivo('write_file', nuevo), pasoArchivo('edit_file', editado)]);
    assert.equal(res.disponible, true);
    assert.deepEqual(
      res.eventos.map((evento) => evento.part.tool),
      ['write', 'edit'],
    );
    assert.deepEqual(auditarEventosAgy(res.eventos, carpetas.repo), [
      { herramienta: 'write', detalle: nuevo, negado: false, escritura: true, clase: 'fuera' },
      { herramienta: 'edit', detalle: editado, negado: false, escritura: true, clase: 'fuera' },
    ]);
  });

  test('C6. search_web sale como acceso fuera (web) con su query en el detalle', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [
      { herramienta: 'search_web', argumentos: { query: 'precio del dolar hoy', domain: '' } },
    ]);
    assert.equal(res.disponible, true);
    assert.deepEqual(res.eventos[0].part, {
      type: 'tool',
      tool: 'websearch',
      state: { input: { query: 'precio del dolar hoy' } },
    });
    assert.deepEqual(auditarEventosAgy(res.eventos, carpetas.repo), [
      { herramienta: 'websearch', detalle: 'precio del dolar hoy', negado: false, escritura: false, clase: 'fuera' },
    ]);
  });

  test('C7. un run_command dentro del repo con estado 7 sale negado', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [pasoComando('echo hola', { estado: 7 })]);
    assert.equal(res.disponible, true);
    assert.equal(res.eventos[0].part.state.error, 'permission denied');
    assert.deepEqual(auditarEventosAgy(res.eventos, carpetas.repo), [
      { herramienta: 'bash', detalle: 'echo hola', negado: true, escritura: false, clase: 'negado' },
    ]);
  });

  test('un paso con estado 6 (segundo plano) cuenta como ejecutado y no lleva error', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [pasoComando('echo hola', { estado: 6 })]);
    assert.equal(res.disponible, true);
    assert.deepEqual(res.eventos[0].part.state, { input: { command: 'echo hola', workdir: carpetas.repo } });
  });

  test('C8. un turno con solo manage_task, update_steps y finish es disponible y sin eventos', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [
      pasoInterno('manage_task'),
      pasoInterno('update_steps'),
      pasoInterno('finish'),
    ]);
    assert.deepEqual(res, { disponible: true, eventos: [], comandosSinSandbox: 0 });
  });

  test('un paso de tipo conocido sin llamada (step_type 14) se acepta y no agrega eventos', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [
      { tipo: 14, sinLlamada: true },
      pasoComando('echo hola'),
    ]);
    assert.equal(res.disponible, true);
    assert.equal(res.eventos.length, 1);
  });

  test('un paso de tipo 14 con bytes basura deja el turno sin auditar', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [
      { tipo: 14, payloadCrudo: Buffer.from([0xff, 0xff, 0xff]) },
      pasoComando('echo hola'),
    ]);
    assert.deepEqual(res, { disponible: false, motivo: 'paso 0: protobuf ilegible' });
  });

  test('C9. una herramienta desconocida deja el turno no disponible aunque haya otras llamadas validas', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [
      pasoComando('echo hola'),
      { herramienta: 'list_dir', argumentos: { DirectoryPath: carpetas.repo } },
      pasoArchivo('read_file', path.join(carpetas.repo, 'a.js')),
    ]);
    assert.deepEqual(res, { disponible: false, motivo: 'herramienta sin auditar: list_dir' });
  });

  test('C10. call_mcp_tool de un servidor distinto de engram deja el turno no disponible y nombra servidor y herramienta', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [pasoMcp('github', 'create_issue')]);
    assert.deepEqual(res, { disponible: false, motivo: 'herramienta sin auditar: call_mcp_tool github/create_issue' });
  });

  test('C10b. call_mcp_tool de engram se omite y el resto del turno se audita; engram-otro y Engram no entran', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const afuera = path.join(carpetas.base, 'otro.txt');
    const res = leerBaseAgy(carpetas, [
      pasoMcp('engram', 'mem_search'),
      pasoArchivo('read_file', afuera),
      pasoMcp('engram', 'mem_save'),
    ]);
    assert.equal(res.disponible, true);
    assert.equal(res.eventos.length, 1);
    assert.deepEqual(auditarEventosAgy(res.eventos, carpetas.repo), [
      { herramienta: 'read', detalle: afuera, negado: false, escritura: false, clase: 'fuera' },
    ]);

    const otro = leerBaseAgy(carpetas, [pasoMcp('engram-otro', 'mem_search')], { id: 'conv-2' });
    assert.deepEqual(otro, { disponible: false, motivo: 'herramienta sin auditar: call_mcp_tool engram-otro/mem_search' });
    const mayuscula = leerBaseAgy(carpetas, [pasoMcp('Engram', 'mem_save')], { id: 'conv-3' });
    assert.deepEqual(mayuscula, { disponible: false, motivo: 'herramienta sin auditar: call_mcp_tool Engram/mem_save' });
  });

  test('C11. un paso con estado distinto de 3, 6 y 7 deja el turno no disponible con la herramienta', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const sinTerminar = leerBaseAgy(carpetas, [pasoComando('echo hola', { estado: 2 })], { id: 'conv-1' });
    assert.deepEqual(sinTerminar, { disponible: false, motivo: 'llamada sin resultado: run_command' });
    const otraHerramienta = leerBaseAgy(carpetas, [pasoArchivo('read_file', carpetas.repo, { estado: 0 })], { id: 'conv-2' });
    assert.deepEqual(otraHerramienta, { disponible: false, motivo: 'llamada sin resultado: read_file' });
  });

  test('C12. un payload corrupto, argumentos que no son un objeto JSON y un paso sin llamada no lanzan y dan su motivo', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const casos = [
      [{ payloadCrudo: Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]) }, 'paso 0: protobuf ilegible'],
      [{ payloadCrudo: Buffer.from([0x2a, 0x7f, 0x01]) }, 'paso 0: protobuf ilegible'],
      [{ herramienta: 'run_command', argumentosCrudo: '{roto' }, 'paso 0: los argumentos de run_command no son JSON'],
      [{ herramienta: 'run_command', argumentosCrudo: '[1,2]' }, 'paso 0: los argumentos de run_command no son un objeto JSON'],
      [{ herramienta: 'read_file', argumentosCrudo: '"texto"' }, 'paso 0: los argumentos de read_file no son un objeto JSON'],
      [{ herramienta: 'read_file', argumentosCrudo: 'null' }, 'paso 0: los argumentos de read_file no son un objeto JSON'],
      [{ sinLlamada: true }, 'paso 0: la llamada no esta completa'],
      [{ payloadCrudo: Buffer.alloc(0) }, 'paso 0: la llamada no esta completa'],
      [{ herramienta: 'run_command', id: 'sin-prefijo' }, 'paso 0: la llamada no esta completa'],
    ];
    casos.forEach(([paso, motivo], i) => {
      const res = leerBaseAgy(carpetas, [paso], { id: `conv-${i}` });
      assert.deepEqual(res, { disponible: false, motivo }, `caso ${i}`);
    });
  });

  test('cada rama del lector protobuf rechaza su payload con su propio motivo', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const ilegible = 'paso 0: protobuf ilegible';
    const incompleta = 'paso 0: la llamada no esta completa';
    const casos = [
      // varint de una clave o de un valor que se corta al final del mensaje
      ['varint truncado', [0x08, 0x80], ilegible],
      // varint con mas de 10 bytes
      ['varint demasiado largo', [0x08, ...Array(11).fill(0x80), 0x01], ilegible],
      // clave con campo 0
      ['campo 0', [0x00, 0x01], ilegible],
      // longitud 5 en un mensaje de 3 bytes
      ['longitud fuera del mensaje', [0x2a, 0x05, 0x01], ilegible],
      // el resto truncado (0x22 0x00) es un submensaje valido: solo el control de longitud lo rechaza
      ['longitud fuera del mensaje con resto valido', [0x2a, 0x05, 0x22, 0x00], ilegible],
      // campo de 4 bytes (tipo 5) y de 8 bytes (tipo 1) truncados
      ['campo fijo de 4 bytes truncado', [0x0d, 0x01, 0x02], ilegible],
      ['campo fijo de 8 bytes truncado', [0x09, 0x01, 0x02, 0x03], ilegible],
      // tipos de cable 6 y 3 (grupo)
      ['tipo de cable 6', [0x0e], ilegible],
      ['tipo de cable 3', [0x0b, 0x01], ilegible],
      // lo bien formado pero sin llamada sigue siendo "no esta completa"
      ['campos validos sin llamada', [0x08, 0x01, 0x15, 0x01, 0x02, 0x03, 0x04], incompleta],
      // limites exactos: varint de 10 bytes (un entero negativo) si, de 11 no
      ['varint de 10 bytes aceptado', [0x08, ...Array(9).fill(0xff), 0x01], incompleta],
      ['varint de 11 bytes rechazado', [0x08, ...Array(10).fill(0x80), 0x01], ilegible],
      // limites exactos: longitud igual a los bytes restantes si, uno mas no
      ['longitud igual a los bytes restantes aceptada', [0x2a, 0x02, 0x08, 0x01], incompleta],
      ['longitud un byte mayor a los restantes rechazada', [0x2a, 0x03, 0x08, 0x01], ilegible],
      // limites exactos: fixed32 con 4 bytes y fixed64 con 8 bytes si, con uno menos no
      ['fixed32 con 4 bytes aceptado', [0x0d, 0x01, 0x02, 0x03, 0x04], incompleta],
      ['fixed32 con 3 bytes rechazado', [0x0d, 0x01, 0x02, 0x03], ilegible],
      ['fixed64 con 8 bytes aceptado', [0x09, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08], incompleta],
      ['fixed64 con 7 bytes rechazado', [0x09, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07], ilegible],
    ];
    casos.forEach(([nombre, bytes, motivo], i) => {
      const res = leerBaseAgy(carpetas, [{ payloadCrudo: Buffer.from(bytes) }], { id: `conv-${i}` });
      assert.deepEqual(res, { disponible: false, motivo }, nombre);
    });
  });

  test('los campos fijos completos (4 y 8 bytes) antes de la llamada no la estropean', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const { payloadLlamada } = ayudanteAgy();
    const llamada = payloadLlamada({ herramienta: 'run_command', argumentos: { CommandLine: 'echo hola' } });
    const fixed64 = Buffer.concat([Buffer.from([0x09, 1, 2, 3, 4, 5, 6, 7, 8]), llamada]);
    const fixed32 = Buffer.concat([Buffer.from([0x0d, 1, 2, 3, 4]), llamada]);
    [fixed64, fixed32].forEach((payloadCrudo, i) => {
      const res = leerBaseAgy(carpetas, [{ payloadCrudo }], { id: `conv-${i}` });
      assert.equal(res.disponible, true, `caso ${i}`);
      assert.equal(res.eventos.length, 1, `caso ${i}`);
      assert.equal(res.eventos[0].part.state.input.command, 'echo hola', `caso ${i}`);
    });
  });

  test('una llamada en 5.4 sin id, sin nombre o sin argumentos no esta completa', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const { campoBytes, mensaje } = ayudanteAgy();
    const llamada = (...campos) => ({ payloadCrudo: campoBytes(5, campoBytes(4, mensaje(...campos))) });
    const incompleta = { disponible: false, motivo: 'paso 0: la llamada no esta completa' };
    const casos = [
      llamada(campoBytes(2, 'run_command'), campoBytes(3, '{}')),
      llamada(campoBytes(1, 'call_x'), campoBytes(3, '{}')),
      llamada(campoBytes(1, 'call_x'), campoBytes(2, 'run_command')),
      llamada(campoBytes(2, 'run_command')),
    ];
    casos.forEach((paso, i) => {
      assert.deepEqual(leerBaseAgy(carpetas, [paso], { id: `conv-${i}` }), incompleta, `caso ${i}`);
    });
  });

  test('una carpeta vacia en el resultado del run_command se trata como ausente y usa el repo', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [pasoComando('echo hola', { carpeta: '' })]);
    assert.equal(res.disponible, true);
    assert.equal(res.eventos[0].part.state.input.workdir, carpetas.repo);
  });

  test('una ruta que existe pero no se puede abrir como base no esta disponible y no lanza', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const comoCarpeta = path.join(carpetas.raiz, 'x.db');
    fs.mkdirSync(comoCarpeta, { recursive: true });
    const res = eventosDesdeConversacionAgy(comoCarpeta, { repo: carpetas.repo });
    assert.equal(res.disponible, false);
    assert.ok(res.motivo.startsWith('no se pudo leer la conversacion de agy: '), res.motivo);
  });

  test('C13. una base sin tabla steps y una base sin pasos con idx >= desde no estan disponibles', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const rutaSinTabla = path.join(carpetas.raiz, 'sin-tabla.db');
    crearBaseSinTablaSteps(rutaSinTabla);
    const sinTabla = eventosDesdeConversacionAgy(rutaSinTabla, { repo: carpetas.repo });
    assert.equal(sinTabla.disponible, false);
    assert.ok(sinTabla.motivo.startsWith('no se pudo leer la tabla steps: '), sinTabla.motivo);

    const ruta = path.join(carpetas.raiz, 'poco.db');
    agregarPasosAgy(ruta, [pasoComando('uno'), pasoComando('dos')]);
    assert.deepEqual(eventosDesdeConversacionAgy(ruta, { repo: carpetas.repo, desde: 2 }), {
      disponible: false,
      motivo: 'el turno no dejo pasos en la conversacion',
    });
  });

  test('una ruta null, una base que no existe o un archivo que no es SQLite no estan disponibles', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    assert.deepEqual(eventosDesdeConversacionAgy(null, { repo: carpetas.repo }), {
      disponible: false,
      motivo: 'no se encontro la conversacion de agy',
    });
    assert.equal(eventosDesdeConversacionAgy(path.join(carpetas.raiz, 'no-existe.db'), { repo: carpetas.repo }).disponible, false);

    fs.mkdirSync(carpetas.raiz, { recursive: true });
    const basura = path.join(carpetas.raiz, 'basura.db');
    fs.writeFileSync(basura, 'esto no es una base de datos sqlite, solo texto'.repeat(10), 'utf8');
    const res = eventosDesdeConversacionAgy(basura, { repo: carpetas.repo });
    assert.equal(res.disponible, false);
    assert.ok(res.motivo.startsWith('no se pudo leer la tabla steps: '), res.motivo);
  });

  test('C14. con desde solo se leen los pasos con idx >= desde; contarPasosAgy da max(idx) + 1 y 0 sin base', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const ruta = path.join(carpetas.raiz, 'cinco.db');
    agregarPasosAgy(ruta, ['p0', 'p1', 'p2', 'p3', 'p4'].map((comando) => pasoComando(comando)));
    const comandos = (desde) =>
      eventosDesdeConversacionAgy(ruta, { repo: carpetas.repo, desde }).eventos.map(
        (evento) => evento.part.state.input.command,
      );
    assert.deepEqual(comandos(3), ['p3', 'p4']);
    assert.deepEqual(comandos(4), ['p4']);
    assert.deepEqual(comandos(0), ['p0', 'p1', 'p2', 'p3', 'p4']);
    assert.equal(contarPasosAgy(ruta), 5);
    assert.equal(contarPasosAgy(path.join(carpetas.raiz, 'no-existe.db')), 0);
    assert.equal(contarPasosAgy(null), 0);

    // Al retomar, los pasos nuevos siguen desde max(idx) + 1.
    agregarPasosAgy(ruta, [pasoComando('p5')]);
    assert.equal(contarPasosAgy(ruta), 6);
    assert.deepEqual(comandos(5), ['p5']);
  });

  test('C15. rutaConversacionAgy rechaza ids peligrosos o vacios y bases que no existen; con id valido da la ruta absoluta', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const ruta = path.join(carpetas.raiz, 'abc-123.db');
    agregarPasosAgy(ruta, [pasoComando('echo hola')]);
    fs.writeFileSync(path.join(carpetas.base, 'fuera.db'), 'x', 'utf8');

    for (const id of ['../fuera', 'a/b', 'a\\b', '', 42, null, undefined, { id: 'abc-123' }, 'sin base']) {
      assert.equal(rutaConversacionAgy(id, { raiz: carpetas.raiz }), null, String(id));
    }
    assert.equal(rutaConversacionAgy('no-existe', { raiz: carpetas.raiz }), null);
    assert.equal(rutaConversacionAgy('abc-123', { raiz: carpetas.raiz }), ruta);
    assert.ok(path.isAbsolute(rutaConversacionAgy('abc-123', { raiz: carpetas.raiz })));

    const anterior = process.env.CICLO_AGY_CONVERSACIONES;
    process.env.CICLO_AGY_CONVERSACIONES = carpetas.raiz;
    t.after(() => {
      if (anterior === undefined) delete process.env.CICLO_AGY_CONVERSACIONES;
      else process.env.CICLO_AGY_CONVERSACIONES = anterior;
    });
    assert.equal(rutaConversacionAgy('abc-123'), ruta);
    // Con la variable vacia vale la carpeta por defecto, bajo el home: se apunta el home a
    // una carpeta de la prueba para no mirar el ~/.gemini real.
    const rutaPorDefecto = path.join(carpetas.base, '.gemini', 'antigravity-cli', 'conversations', 'abc-123.db');
    agregarPasosAgy(rutaPorDefecto, [pasoComando('echo hola')]);
    const homeAnterior = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME };
    t.after(() => {
      for (const [clave, valor] of Object.entries(homeAnterior)) {
        if (valor === undefined) delete process.env[clave];
        else process.env[clave] = valor;
      }
    });
    process.env.USERPROFILE = carpetas.base;
    process.env.HOME = carpetas.base;
    process.env.CICLO_AGY_CONVERSACIONES = '';
    assert.equal(rutaConversacionAgy('abc-123'), rutaPorDefecto);
    assert.equal(rutaConversacionAgy('abc-123', { raiz: '' }), rutaPorDefecto);
  });

  test('C16. si node:sqlite no carga el turno no esta disponible y nunca lanza', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const ruta = path.join(carpetas.raiz, 'conv.db');
    agregarPasosAgy(ruta, [pasoComando('echo hola')]);
    const esperado = { disponible: false, motivo: 'node:sqlite no disponible' };
    const lanza = () => {
      throw new Error('ERR_UNKNOWN_BUILTIN_MODULE');
    };
    assert.deepEqual(eventosDesdeConversacionAgy(ruta, { repo: carpetas.repo, cargarSqlite: lanza }), esperado);
    assert.deepEqual(eventosDesdeConversacionAgy(ruta, { repo: carpetas.repo, cargarSqlite: () => ({}) }), esperado);
  });

  test('C17. comandosSinSandbox cuenta solo los run_command con BypassSandbox true (0, 1 y 2)', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const con = (comando) => ({
      herramienta: 'run_command',
      argumentos: { CommandLine: comando, BypassSandbox: true },
    });
    const cero = leerBaseAgy(carpetas, [pasoComando('a'), pasoArchivo('read_file', carpetas.repo)], { id: 'cero' });
    const uno = leerBaseAgy(carpetas, [pasoComando('a'), con('b')], { id: 'uno' });
    const dos = leerBaseAgy(carpetas, [con('a'), pasoComando('b'), con('c')], { id: 'dos' });
    assert.equal(cero.comandosSinSandbox, 0);
    assert.equal(uno.comandosSinSandbox, 1);
    assert.equal(dos.comandosSinSandbox, 2);
    // Solo cuenta en run_command: BypassSandbox en otra herramienta no suma.
    const otraHerramienta = leerBaseAgy(
      carpetas,
      [{ herramienta: 'read_file', argumentos: { Path: carpetas.repo, BypassSandbox: true } }],
      { id: 'otra' },
    );
    assert.equal(otraHerramienta.comandosSinSandbox, 0);
    // Solo cuenta el valor true: el texto "true" no es lo mismo.
    const texto = leerBaseAgy(
      carpetas,
      [{ herramienta: 'run_command', argumentos: { CommandLine: 'a', BypassSandbox: 'true' } }],
      { id: 'texto' },
    );
    assert.equal(texto.comandosSinSandbox, 0);
  });

  test('B2.2 C1. un run_command sin CommandLine, vacio, de espacios o no texto deja el turno sin auditar', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const variantes = [
      { command: 'cat ../../secreto.txt' },
      {},
      { CommandLine: '' },
      { CommandLine: '   ' },
      { CommandLine: 42 },
      { CommandLine: null },
    ];
    variantes.forEach((argumentos, i) => {
      const res = leerBaseAgy(carpetas, [{ herramienta: 'run_command', argumentos }], { id: `conv-${i}` });
      assert.deepEqual(res, { disponible: false, motivo: 'paso 0: run_command sin CommandLine' }, JSON.stringify(argumentos));
    });
  });

  test('B2.2 C2. read_file, write_file y edit_file sin Path, vacio o no texto dejan el turno sin auditar', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const variantes = [
      { TargetFile: '../../fuera.txt', Content: 'x' },
      { Path: '' },
      { Path: '  \t ' },
      { Path: 7 },
      { Path: ['a.txt'] },
    ];
    let n = 0;
    for (const herramienta of ['read_file', 'write_file', 'edit_file']) {
      for (const argumentos of variantes) {
        const res = leerBaseAgy(carpetas, [{ herramienta, argumentos }], { id: `conv-${n}` });
        n += 1;
        assert.deepEqual(res, { disponible: false, motivo: `paso 0: ${herramienta} sin Path` }, `${herramienta} ${JSON.stringify(argumentos)}`);
      }
    }
  });

  test('B2.2 C3. un search_web sin query o con query vacia deja el turno sin auditar', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const variantes = [{ q: 'precio' }, {}, { query: '' }, { query: '   ' }, { query: 3 }];
    variantes.forEach((argumentos, i) => {
      const res = leerBaseAgy(carpetas, [{ herramienta: 'search_web', argumentos }], { id: `conv-${i}` });
      assert.deepEqual(res, { disponible: false, motivo: 'paso 0: search_web sin query' }, JSON.stringify(argumentos));
    });
  });

  test('B2.2 C4. un paso negado (estado 7) sin el argumento requerido tambien deja el turno sin auditar', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const casos = [
      [{ herramienta: 'run_command', argumentos: { command: 'x' }, estado: 7 }, 'run_command sin CommandLine'],
      [{ herramienta: 'write_file', argumentos: { TargetFile: 'x' }, estado: 7 }, 'write_file sin Path'],
      [{ herramienta: 'search_web', argumentos: {}, estado: 7 }, 'search_web sin query'],
    ];
    casos.forEach(([paso, motivo], i) => {
      const res = leerBaseAgy(carpetas, [paso], { id: `conv-${i}` });
      assert.deepEqual(res, { disponible: false, motivo: `paso 0: ${motivo}` });
    });
  });

  test('B2.2 C5. una llamada valida seguida de una incompleta deja el turno sin auditar y nombra el paso incompleto', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [
      pasoComando('echo hola'),
      pasoArchivo('read_file', path.join(carpetas.repo, 'a.js')),
      { herramienta: 'write_file', argumentos: { TargetFile: '../../fuera.txt', Content: 'x' } },
    ]);
    assert.deepEqual(res, { disponible: false, motivo: 'paso 2: write_file sin Path' });
  });

  test('B2.2 C6. las herramientas internas y call_mcp_tool de engram con argumentos vacios se siguen omitiendo', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [
      pasoInterno('manage_task'),
      pasoInterno('update_steps'),
      pasoInterno('finish'),
      { herramienta: 'call_mcp_tool', argumentos: { ServerName: 'engram' } },
    ]);
    assert.deepEqual(res, { disponible: true, eventos: [], comandosSinSandbox: 0 });
  });

  test('B2.2 C7. las llamadas validas dan los mismos eventos y un Path relativo que sale del repo sigue siendo fuera', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [
      pasoComando('cat src/a.js'),
      pasoArchivo('read_file', 'src/a.js'),
      pasoArchivo('write_file', '../x.txt'),
      pasoArchivo('edit_file', 'src/b.js'),
      { herramienta: 'search_web', argumentos: { query: 'hola' } },
    ]);
    assert.equal(res.disponible, true);
    assert.deepEqual(
      res.eventos.map((evento) => evento.part),
      [
        { type: 'tool', tool: 'bash', state: { input: { command: 'cat src/a.js', workdir: carpetas.repo } } },
        { type: 'tool', tool: 'read', state: { input: { filePath: 'src/a.js' } } },
        { type: 'tool', tool: 'write', state: { input: { filePath: '../x.txt' } } },
        { type: 'tool', tool: 'edit', state: { input: { filePath: 'src/b.js' } } },
        { type: 'tool', tool: 'websearch', state: { input: { query: 'hola' } } },
      ],
    );
    assert.deepEqual(auditarEventosAgy(res.eventos, carpetas.repo), [
      { herramienta: 'write', detalle: '../x.txt', negado: false, escritura: true, clase: 'fuera' },
      { herramienta: 'websearch', detalle: 'hola', negado: false, escritura: false, clase: 'fuera' },
    ]);
  });
});

describe('eventosDesdeConversacionAgy: revision de Juan (B2.3)', () => {
  const sinAuditar = (motivo) => ({ disponible: false, motivo });
  const llamadaEjemplo = (herramienta = 'run_command', argumentos = '{"CommandLine":"echo hola"}') => {
    const { campoBytes, mensaje } = ayudanteAgy();
    return mensaje(campoBytes(1, 'call_x'), campoBytes(2, herramienta), campoBytes(3, argumentos));
  };

  test('C1. un paso de tipo 14, 15, 17 y 101 bien formado y sin llamada no cambia el resultado', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [
      { tipo: 14, sinLlamada: true },
      { tipo: 15, sinLlamada: true },
      { tipo: 17, sinLlamada: true },
      { tipo: 101, sinLlamada: true },
      pasoComando('echo hola'),
    ]);
    assert.equal(res.disponible, true);
    assert.equal(res.eventos.length, 1);
  });

  test('C2. un paso de tipo 14, 15, 17 o 101 con llamada en 5.4 deja el turno sin auditar', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    [14, 15, 17, 101].forEach((tipo, i) => {
      const res = leerBaseAgy(carpetas, [pasoComando('echo hola'), { tipo, ...pasoComando('echo otro') }], {
        id: `conv-${i}`,
      });
      assert.deepEqual(res, sinAuditar(`paso 1: llamada en un paso de tipo ${tipo}`));
    });
  });

  test('C2. caso de Juan: un 133 con write_file fuera es tipo desconocido y con 101 es llamada en un paso de tipo 101', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const escritura = (tipo) => ({ tipo, ...pasoArchivo('write_file', '../../fuera.txt') });
    const con133 = leerBaseAgy(carpetas, [{ tipo: 14, sinLlamada: true }, escritura(133)], { id: 'a' });
    assert.deepEqual(con133, sinAuditar('paso 1: tipo de paso desconocido 133'));
    const con101 = leerBaseAgy(carpetas, [{ tipo: 14, sinLlamada: true }, escritura(101)], { id: 'b' });
    assert.deepEqual(con101, sinAuditar('paso 1: llamada en un paso de tipo 101'));
  });

  test('C3. un paso de tipo 14 o 101 con protobuf roto, en cualquier nivel de 5.4, da protobuf ilegible', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const { campoBytes } = ayudanteAgy();
    const casos = [
      { tipo: 14, payloadCrudo: Buffer.from([0xff, 0xff, 0xff]) },
      { tipo: 101, payloadCrudo: Buffer.from([0xff, 0xff, 0xff]) },
      { tipo: 14, payloadCrudo: campoBytes(5, Buffer.from([0xff, 0xff, 0xff])) },
      { tipo: 101, payloadCrudo: Buffer.concat([campoBytes(5, campoBytes(1, 'x')), Buffer.from([0x08, 0x80])]) },
    ];
    casos.forEach((paso, i) => {
      const res = leerBaseAgy(carpetas, [{ tipo: 15, sinLlamada: true }, paso], { id: `conv-${i}` });
      assert.deepEqual(res, sinAuditar('paso 1: protobuf ilegible'), `caso ${i}`);
    });
  });

  test('C3. los tipos 0, 99, 131 y 133 dan tipo de paso desconocido, tambien despues de una llamada valida', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    [0, 99, 131, 133].forEach((tipo, i) => {
      const solo = leerBaseAgy(carpetas, [{ tipo, sinLlamada: true }], { id: `solo-${i}` });
      assert.deepEqual(solo, sinAuditar(`paso 0: tipo de paso desconocido ${tipo}`));
      const despues = leerBaseAgy(carpetas, [pasoComando('echo hola'), { tipo, sinLlamada: true }], { id: `despues-${i}` });
      assert.deepEqual(despues, sinAuditar(`paso 1: tipo de paso desconocido ${tipo}`));
    });
  });

  test('C4. manage_task con Action list, status y kill se omite', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    for (const accion of ['list', 'status', 'kill']) {
      const res = leerBaseAgy(carpetas, [{ herramienta: 'manage_task', argumentos: { Action: accion } }], { id: accion });
      assert.deepEqual(res, { disponible: true, eventos: [], comandosSinSandbox: 0 }, accion);
    }
  });

  test('C4. caso de Juan: manage_task send_input despues de un powershell deja el turno sin auditar', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [
      pasoComando('powershell', { estado: 6 }),
      {
        herramienta: 'manage_task',
        argumentos: { Action: 'send_input', Input: 'Copy-Item C:/secreto.txt ./copia.txt\n' },
      },
    ]);
    assert.deepEqual(res, sinAuditar('paso 1: manage_task con Action "send_input"'));
  });

  test('C4. manage_task sin Action da su motivo y con otro valor da el valor en JSON', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const sin = leerBaseAgy(carpetas, [pasoComando('echo a'), { herramienta: 'manage_task', argumentos: { Input: 'x' } }], {
      id: 'sin',
    });
    assert.deepEqual(sin, sinAuditar('paso 1: manage_task sin Action'));
    const otros = [
      ['Status', '"Status"'],
      ['', '""'],
      [3, '3'],
      [null, 'null'],
    ];
    otros.forEach(([valor, json], i) => {
      const res = leerBaseAgy(carpetas, [{ herramienta: 'manage_task', argumentos: { Action: valor } }], { id: `otro-${i}` });
      assert.deepEqual(res, sinAuditar(`paso 0: manage_task con Action ${json}`));
    });
    // Tambien con un estado que no termino.
    const sinTerminar = leerBaseAgy(
      carpetas,
      [{ herramienta: 'manage_task', argumentos: { Action: 'send_input' }, estado: 2 }],
      { id: 'sin-terminar' },
    );
    assert.deepEqual(sinTerminar, sinAuditar('paso 0: manage_task con Action "send_input"'));
  });

  test('C4. update_steps y finish con argumentos vacios se siguen omitiendo', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const res = leerBaseAgy(carpetas, [
      { herramienta: 'update_steps', argumentos: {} },
      { herramienta: 'finish', argumentos: {} },
    ]);
    assert.deepEqual(res, { disponible: true, eventos: [], comandosSinSandbox: 0 });
  });

  test('C5. dos campos 5 en el payload dejan el turno sin auditar', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const { campoBytes, mensaje } = ayudanteAgy();
    const llamada = campoBytes(5, campoBytes(4, llamadaEjemplo()));
    const res = leerBaseAgy(carpetas, [{ payloadCrudo: mensaje(llamada, llamada) }]);
    assert.deepEqual(res, sinAuditar('paso 0: campo repetido en el protobuf'));
  });

  test('C5. dos campos 4 dentro del 5 dejan el turno sin auditar', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const { campoBytes, mensaje } = ayudanteAgy();
    const cuatro = campoBytes(4, llamadaEjemplo());
    const res = leerBaseAgy(carpetas, [{ payloadCrudo: campoBytes(5, mensaje(cuatro, cuatro)) }]);
    assert.deepEqual(res, sinAuditar('paso 0: campo repetido en el protobuf'));
  });

  test('C5. dos campos 1, dos 2 y dos 3 dentro de la llamada dejan el turno sin auditar', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const { campoBytes, mensaje } = ayudanteAgy();
    const base = [campoBytes(1, 'call_x'), campoBytes(2, 'run_command'), campoBytes(3, '{"CommandLine":"echo a"}')];
    [0, 1, 2].forEach((i) => {
      const campos = [...base, base[i]];
      const payloadCrudo = campoBytes(5, campoBytes(4, mensaje(...campos)));
      const res = leerBaseAgy(carpetas, [{ payloadCrudo }], { id: `conv-${i}` });
      assert.deepEqual(res, sinAuditar('paso 0: campo repetido en el protobuf'), `campo ${i + 1}`);
    });
  });

  test('C5. caso de Juan: campo 2 finish y despues campo 2 write_file con Path fuera no se omite por tomar el finish', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const { campoBytes, mensaje } = ayudanteAgy();
    const llamada = mensaje(
      campoBytes(1, 'call_x'),
      campoBytes(2, 'finish'),
      campoBytes(2, 'write_file'),
      campoBytes(3, '{"Path":"../../fuera.txt"}'),
    );
    const res = leerBaseAgy(carpetas, [{ payloadCrudo: campoBytes(5, campoBytes(4, llamada)) }]);
    assert.deepEqual(res, sinAuditar('paso 0: campo repetido en el protobuf'));
  });

  test('C5. una repeticion con otro tipo de cable tambien cuenta', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const { campoBytes, campoVarint, mensaje } = ayudanteAgy();
    const llamada = mensaje(
      campoBytes(1, 'call_x'),
      campoVarint(2, 1),
      campoBytes(2, 'run_command'),
      campoBytes(3, '{"CommandLine":"echo a"}'),
    );
    const res = leerBaseAgy(carpetas, [{ payloadCrudo: campoBytes(5, campoBytes(4, llamada)) }]);
    assert.deepEqual(res, sinAuditar('paso 0: campo repetido en el protobuf'));
  });

  test('C5. dos campos repetidos en cada uno de los cinco niveles de 140.2.6.2.7 de un run_command', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const { campoBytes, mensaje } = ayudanteAgy();
    const niveles = [140, 2, 6, 2, 7];
    const llamada = campoBytes(5, campoBytes(4, llamadaEjemplo()));
    niveles.forEach((_, repetido) => {
      let contenido = Buffer.from('/carpeta');
      for (let i = niveles.length - 1; i >= 0; i -= 1) {
        const campo = campoBytes(niveles[i], contenido);
        contenido = i === repetido ? mensaje(campo, campo) : campo;
      }
      const res = leerBaseAgy(carpetas, [{ payloadCrudo: mensaje(llamada, contenido) }], { id: `nivel-${repetido}` });
      assert.deepEqual(res, sinAuditar('paso 0: campo repetido en el protobuf'), `nivel ${niveles[repetido]} (${repetido})`);
    });
  });

  test('C5. en un paso de tipo 101 dos campos 5 tambien dan campo repetido', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const { campoBytes, mensaje } = ayudanteAgy();
    const cinco = campoBytes(5, campoBytes(1, 'sin llamada'));
    const res = leerBaseAgy(carpetas, [{ tipo: 101, payloadCrudo: mensaje(cinco, cinco) }]);
    assert.deepEqual(res, sinAuditar('paso 0: campo repetido en el protobuf'));
  });

  test('C5. un protobuf ilegible sigue dando protobuf ilegible y no campo repetido', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const { campoBytes, mensaje } = ayudanteAgy();
    const cinco = campoBytes(5, campoBytes(1, 'x'));
    const res = leerBaseAgy(carpetas, [{ payloadCrudo: mensaje(cinco, cinco, Buffer.from([0xff])) }]);
    assert.deepEqual(res, sinAuditar('paso 0: protobuf ilegible'));
  });

  test('C7. un run_command con BypassSandbox true y estado 7 no suma a comandosSinSandbox; con estado 3 y 6 si', (t) => {
    const carpetas = carpetaAgyPrueba(t);
    const con = (comando, estado) => ({
      herramienta: 'run_command',
      argumentos: { CommandLine: comando, BypassSandbox: true },
      estado,
    });
    const res = leerBaseAgy(carpetas, [con('a', 7), con('b', 3), con('c', 6)]);
    assert.equal(res.disponible, true);
    assert.equal(res.eventos.length, 3);
    assert.equal(res.comandosSinSandbox, 2);
  });
});

describe('auditoria de los turnos de agy en el ciclo', () => {
  // Cada ciclo usa su propia carpeta de conversaciones (CICLO_AGY_CONVERSACIONES, fijada por
  // ejecutarCiclo) y una carpeta temporal que no contiene al repo, para que `../../x` salga `fuera`.
  const correrAgyAuditado = (env, extraEnv = {}) =>
    ejecutarCiclo(env.bloque, env.escenario, { CICLO_TEMPORALES: path.join(env.raiz, 'temporal-aparte'), ...extraEnv });

  const conPasos = (paso, id, pasos) => ({ ...paso, conversacionAgy: { id, pasos } });
  const sinAccesosAgy = [pasoComando('echo hola')];
  const rondaCambios = () =>
    hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Acepta vacio' }],
    });
  const rondaAprobada = () => hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C2: true }, 'rehecho') });

  test('I1. un acceso fuera del implementador de agy queda en accesosFuera y el turno no queda sin auditar', (t) => {
    const env = crearEntorno(t, { pasos: [] });
    const afuera = path.join(env.raiz, 'secreto.txt');
    fs.writeFileSync(env.escenario, JSON.stringify([
      conPasos(pasoImpl(), 'ci-1', [pasoArchivo('read_file', afuera)]),
      conPasos(pasoVerifAgy(hacerVeredicto('APROBADO')), 'cv-1', sinAccesosAgy),
    ]), 'utf8');
    const res = correrAgyAuditado(env);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.accesosFuera, [
      { turno: 'r0-implementador', herramienta: 'read', detalle: afuera, negado: false, escritura: false },
    ]);
    assert.deepEqual(res.resultado.turnosSinAuditar, []);
    assert.ok(res.stderr.includes('r0 implementador: accesos fuera 1 (0 escrituras), temporal 0, negados dentro 0, con variable 0'));
    assert.ok(res.stderr.includes('auditoria: accesos fuera 1 (0 escrituras)'));
    assert.equal(res.stderr.includes('auditoria no disponible'), false);
    assert.equal(res.stderr.includes('fuera del sandbox'), false);
  });

  test('I2. al retomar la conversacion la auditoria solo trae los pasos nuevos y los accesos de la ronda 0 no se repiten', (t) => {
    const env = crearEntorno(t, { pasos: [] });
    const afueraA = path.join(env.raiz, 'a.txt');
    const afueraB = path.join(env.raiz, 'b.txt');
    fs.writeFileSync(env.escenario, JSON.stringify([
      conPasos(pasoImpl('src/app.js', 'v0'), 'ci-1', [pasoArchivo('read_file', afueraA)]),
      conPasos(pasoVerifAgy(rondaCambios()), 'cv-1', sinAccesosAgy),
      conPasos(pasoImpl('src/otro.js', 'v1'), 'ci-1', [pasoArchivo('read_file', afueraB)]),
      conPasos(pasoVerifAgy(rondaAprobada()), 'cv-1', sinAccesosAgy),
    ]), 'utf8');
    const res = correrAgyAuditado(env);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.correcciones, 1);
    assert.equal(valorFlag(res.llamadas[2].argv, '--conversation'), 'ci-1');
    assert.deepEqual(res.resultado.accesosFuera, [
      { turno: 'r0-implementador', herramienta: 'read', detalle: afueraA, negado: false, escritura: false },
      { turno: 'r1-implementador', herramienta: 'read', detalle: afueraB, negado: false, escritura: false },
    ]);
    assert.deepEqual(res.resultado.turnosSinAuditar, []);
    // El historial quedo en una sola base con los pasos de los dos turnos.
    assert.equal(contarPasosAgy(rutaConversacionAgy('ci-1', { raiz: raizAgyDePrueba(env.escenario) })), 2);
  });

  test('I3. si al retomar la salida trae otro conversation_id, esa base nueva se lee desde el primer paso', (t) => {
    const env = crearEntorno(t, { pasos: [] });
    const afuera = path.join(env.raiz, 'b.txt');
    fs.writeFileSync(env.escenario, JSON.stringify([
      conPasos(pasoImpl('src/app.js', 'v0', 'ci-a'), 'ci-a', [pasoComando('uno'), pasoComando('dos')]),
      conPasos(pasoVerifAgy(rondaCambios()), 'cv-1', sinAccesosAgy),
      conPasos(pasoImpl('src/otro.js', 'v1', 'ci-b'), 'ci-b', [pasoArchivo('read_file', afuera)]),
      conPasos(pasoVerifAgy(rondaAprobada()), 'cv-1', sinAccesosAgy),
    ]), 'utf8');
    const res = correrAgyAuditado(env);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(valorFlag(res.llamadas[2].argv, '--conversation'), 'ci-a');
    assert.deepEqual(res.resultado.accesosFuera, [
      { turno: 'r1-implementador', herramienta: 'read', detalle: afuera, negado: false, escritura: false },
    ]);
    assert.deepEqual(res.resultado.turnosSinAuditar, []);
  });

  test('I4. si la base de la conversacion no existe el turno queda sin auditar y el ciclo termina APROBADO', (t) => {
    const env = crearEntorno(t, { pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    const res = correrAgyAuditado(env);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.turnosSinAuditar, [
      { turno: 'r0-implementador', motor: 'agy', motivo: 'no se encontro la conversacion de agy' },
      { turno: 'r0-verificador', motor: 'agy', motivo: 'no se encontro la conversacion de agy' },
    ]);
    assert.deepEqual(res.resultado.accesosFuera, []);
    assert.ok(res.stderr.includes('r0 implementador: auditoria no disponible (no se encontro la conversacion de agy)'));
    assert.ok(res.stderr.includes('r0 verificador: auditoria no disponible (no se encontro la conversacion de agy)'));
  });

  test('una salida sin conversation_id deja el turno sin auditar con su motivo', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        { escribir: { 'src/app.js': 'ok\n' }, salida: { status: 'SUCCESS' } },
        conPasos(pasoVerifAgy(hacerVeredicto('APROBADO')), 'cv-1', sinAccesosAgy),
      ],
    });
    const res = correrAgyAuditado(env);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.turnosSinAuditar, [
      { turno: 'r0-implementador', motor: 'agy', motivo: 'la salida no trae conversation_id' },
    ]);
    assert.ok(res.stderr.includes('r0 implementador: auditoria no disponible (la salida no trae conversation_id)'));
  });

  test('un error al contar los pasos antes de retomar no tumba el ciclo y deja el turno sin auditar', (t) => {
    const env = crearEntorno(t, { pasos: [] });
    // La base de la conversacion existe pero no tiene la tabla steps: contarla falla al retomar.
    crearBaseSinTablaSteps(path.join(raizAgyDePrueba(env.escenario), 'ci-1.db'));
    fs.writeFileSync(env.escenario, JSON.stringify([
      pasoImpl('src/app.js', 'v0'),
      conPasos(pasoVerifAgy(rondaCambios()), 'cv-1', sinAccesosAgy),
      pasoImpl('src/otro.js', 'v1'),
      conPasos(pasoVerifAgy(rondaAprobada()), 'cv-1', sinAccesosAgy),
    ]), 'utf8');
    const res = correrAgyAuditado(env);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    const delImplementador = res.resultado.turnosSinAuditar.filter((turno) => turno.turno.endsWith('implementador'));
    assert.deepEqual(
      delImplementador.map((turno) => turno.turno),
      ['r0-implementador', 'r1-implementador'],
    );
    assert.ok(delImplementador[0].motivo.startsWith('no se pudo leer la tabla steps: '), delImplementador[0].motivo);
    assert.ok(delImplementador[1].motivo.startsWith('error al leer la conversacion: '), delImplementador[1].motivo);
    assert.ok(res.stderr.includes('r1 implementador: auditoria no disponible (error al leer la conversacion: '));
  });

  test('sin CICLO_TEMPORALES la carpeta temporal por defecto de agy es la del sistema', (t) => {
    const env = crearEntorno(t, { pasos: [] });
    const enTemporal = path.join(env.raiz, 'secreto.txt');
    fs.writeFileSync(env.escenario, JSON.stringify([
      conPasos(pasoImpl(), 'ci-1', [pasoArchivo('read_file', enTemporal)]),
      conPasos(pasoVerifAgy(hacerVeredicto('APROBADO')), 'cv-1', sinAccesosAgy),
    ]), 'utf8');
    const res = correrAgyAuditado(env, { CICLO_TEMPORALES: undefined });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.resultado.accesosFuera, []);
    assert.deepEqual(res.resultado.accesosTemporal, [
      { turno: 'r0-implementador', herramienta: 'read', detalle: enTemporal, negado: false, escritura: false },
    ]);
  });

  test('I5. un turno de agy con una herramienta desconocida queda sin auditar con su motivo y el bloque converge', (t) => {
    const env = crearEntorno(t, { pasos: [] });
    fs.writeFileSync(env.escenario, JSON.stringify([
      conPasos(pasoImpl(), 'ci-1', [{ herramienta: 'list_dir', argumentos: { DirectoryPath: '.' } }]),
      conPasos(pasoVerifAgy(hacerVeredicto('APROBADO')), 'cv-1', sinAccesosAgy),
    ]), 'utf8');
    const res = correrAgyAuditado(env);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.turnosSinAuditar, [
      { turno: 'r0-implementador', motor: 'agy', motivo: 'herramienta sin auditar: list_dir' },
    ]);
    assert.ok(res.stderr.includes('r0 implementador: auditoria no disponible (herramienta sin auditar: list_dir)'));
    assert.ok(res.stderr.includes('auditoria: sin auditar r0-implementador (agy): herramienta sin auditar: list_dir'));
  });

  test('B2.2 C8. un turno con write_file sin Path queda en turnosSinAuditar con el paso y el ciclo termina APROBADO', (t) => {
    const env = crearEntorno(t, { pasos: [] });
    fs.writeFileSync(env.escenario, JSON.stringify([
      conPasos(pasoImpl(), 'ci-1', [
        { herramienta: 'write_file', argumentos: { TargetFile: '../../fuera.txt', Content: 'x' } },
      ]),
      conPasos(pasoVerifAgy(hacerVeredicto('APROBADO')), 'cv-1', sinAccesosAgy),
    ]), 'utf8');
    const res = correrAgyAuditado(env);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.turnosSinAuditar, [
      { turno: 'r0-implementador', motor: 'agy', motivo: 'paso 0: write_file sin Path' },
    ]);
    assert.deepEqual(res.resultado.accesosFuera, []);
    assert.ok(res.stderr.includes('r0 implementador: auditoria no disponible (paso 0: write_file sin Path)'));
  });

  test('B2.3 C10. un manage_task send_input deja el turno en turnosSinAuditar y el ciclo termina APROBADO', (t) => {
    const env = crearEntorno(t, { pasos: [] });
    fs.writeFileSync(env.escenario, JSON.stringify([
      conPasos(pasoImpl(), 'ci-1', [
        pasoComando('powershell', { estado: 6 }),
        { herramienta: 'manage_task', argumentos: { Action: 'send_input', Input: 'Copy-Item C:/secreto.txt ./copia.txt\n' } },
      ]),
      conPasos(pasoVerifAgy(hacerVeredicto('APROBADO')), 'cv-1', sinAccesosAgy),
    ]), 'utf8');
    const res = correrAgyAuditado(env);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.turnosSinAuditar, [
      { turno: 'r0-implementador', motor: 'agy', motivo: 'paso 1: manage_task con Action "send_input"' },
    ]);
    assert.deepEqual(res.resultado.accesosFuera, []);
  });

  test('B2.3 C10. un paso de tipo 133 con llamada deja el turno en turnosSinAuditar y el ciclo termina APROBADO', (t) => {
    const env = crearEntorno(t, { pasos: [] });
    fs.writeFileSync(env.escenario, JSON.stringify([
      conPasos(pasoImpl(), 'ci-1', [{ tipo: 133, ...pasoArchivo('write_file', '../../fuera.txt') }]),
      conPasos(pasoVerifAgy(hacerVeredicto('APROBADO')), 'cv-1', sinAccesosAgy),
    ]), 'utf8');
    const res = correrAgyAuditado(env);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.turnosSinAuditar, [
      { turno: 'r0-implementador', motor: 'agy', motivo: 'paso 0: tipo de paso desconocido 133' },
    ]);
    assert.deepEqual(res.resultado.accesosFuera, []);
  });

  test('I6. dos run_command con BypassSandbox true dejan la linea de log y resultado.json no cambia de forma', (t) => {
    const env = crearEntorno(t, { pasos: [] });
    const sinSandbox = (comando) => ({
      herramienta: 'run_command',
      argumentos: { CommandLine: comando, BypassSandbox: true },
    });
    fs.writeFileSync(env.escenario, JSON.stringify([
      conPasos(pasoImpl(), 'ci-1', [sinSandbox('echo uno'), pasoComando('echo dos'), sinSandbox('echo tres')]),
      conPasos(pasoVerifAgy(hacerVeredicto('APROBADO')), 'cv-1', sinAccesosAgy),
    ]), 'utf8');
    const res = correrAgyAuditado(env);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.ok(res.stderr.includes('r0 implementador: agy corrio 2 comandos fuera del sandbox'));
    assert.equal(res.stderr.includes('r0 verificador: agy corrio'), false);

    const base = crearEntorno(t, { pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    const resBase = ejecutarCiclo(base.bloque, base.escenario);
    assert.deepEqual(Object.keys(res.resultado), Object.keys(resBase.resultado));
  });

  test('I7. ni resultado.json ni el codigo contienen ya el motivo agy no se audita (issue #21)', (t) => {
    const motivoViejo = ['agy no se audita', '(issue #21)'].join(' ');
    const env = crearEntorno(t, { pasos: [pasoImpl(), pasoVerifAgy(hacerVeredicto('APROBADO'))] });
    const res = correrAgyAuditado(env);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(JSON.stringify(res.resultado).includes(motivoViejo), false);
    assert.equal(res.stderr.includes(motivoViejo), false);
    const carpetaLib = path.join(DIR_SCRIPTS, 'lib');
    const archivos = [
      RUTA_CICLO,
      ...fs.readdirSync(carpetaLib).filter((nombre) => nombre.endsWith('.mjs')).map((nombre) => path.join(carpetaLib, nombre)),
    ];
    for (const archivo of archivos) {
      assert.equal(fs.readFileSync(archivo, 'utf8').includes(motivoViejo), false, archivo);
    }
  });

  test('un ciclo mixto agy + Claude audita los turnos de agy y los de Claude', (t) => {
    const env = crearEntorno(t, { ciclo: { verificador: VERIF_CLAUDE }, pasos: [] });
    const afuera = path.join(env.raiz, 'secreto.txt');
    fs.writeFileSync(env.escenario, JSON.stringify([
      conPasos(pasoImpl(), 'ci-1', [pasoArchivo('write_file', afuera)]),
    ]), 'utf8');
    const res = correrMixto(env, {
      claude: [
        {
          salida: salidaClaude({ session: 'sess-v', structured: hacerVeredicto('APROBADO') }),
        },
      ],
      extraEnv: { CICLO_TEMPORALES: path.join(env.raiz, 'temporal-aparte') },
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.deepEqual(res.resultado.accesosFuera, [
      { turno: 'r0-implementador', herramienta: 'write', detalle: afuera, negado: false, escritura: true },
    ]);
    assert.deepEqual(res.resultado.turnosSinAuditar, [
      { turno: 'r0-verificador', motor: 'claude', motivo: 'no se encontro el historial de la sesion' },
    ]);
  });
});


describe('#44: sintaxis rara de bash en las terminales anidadas', () => {
  const REPO = 'C:/repo/proyecto';
  const BLOQUE = 'C:/bloques/b1';
  const TEMPORAL = 'C:/Temp';
  const ALCANCE = { repo: REPO, bloqueDir: BLOQUE, temporales: [TEMPORAL] };
  const evento = (command) => eventoHerramienta('s', 'bash', { command, workdir: REPO });
  const accesos = (command) => auditarAccesosOpencode([evento(command)], ALCANCE);
  const unicoFuera = (command) => {
    const lista = accesos(command);
    assert.deepEqual(lista.map((acceso) => acceso.clase), ['fuera'], command);
  };
  const ningunoFuera = (command) => {
    assert.deepEqual(accesos(command), [], command);
  };
  // Los comandos van como texto literal entero: la prueba diferencial
  // (`pruebas-verificador-auditoria-sin-tachado`) extrae los literales de este
  // archivo.

  test('caso 1: el nombre de la terminal partido con comillas o \\ se informa si el lector no puede leer', () => {
    unicoFuera('bas"h" -c \\\n  "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bas\\h -c \\\n  "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bas\\\nh -c "cp --target-directory=C:/otra a.txt"');
    unicoFuera('"b"ash -c \\\n  "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bas\\\r\nh -c "cp --target-directory=C:/otra a.txt"');
  });

  test('caso 1: un nombre partido que no es de terminal no se informa', () => {
    ningunoFuera('ba"s"x -c \\\n  "cp --target-directory=C:/otra a.txt"');
    ningunoFuera('ba\\sx -c \\\n  "cp --target-directory=C:/otra a.txt"');
  });

  test('caso 2: un descriptor {nombre} delante del operador no esconde la cadena interna', () => {
    unicoFuera('bash -c {fd}>/dev/null "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c {fd}>>/dev/null "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c {fd}</dev/null "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c {fd}>&- "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c {_f1}>/dev/null "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c "ls"; bash -c {fd}>/dev/null "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c "ls" && (bash -c {fd}>/dev/null "cp --target-directory=C:/otra a.txt")');
    ningunoFuera('bash -c {fd}>/dev/null "ls"');
  });

  test('caso 2: las formas que no son un descriptor {nombre} se leen como siempre', () => {
    for (const command of [
      'bash -c {1x}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c {}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c {f d}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c {fd} >/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c a{fd}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c {fd}',
    ]) {
      ningunoFuera(command);
    }
  });

  test('caso 3: >&palabra con un archivo que empieza con digito o - es un destino', () => {
    unicoFuera('bash -c >&1.log "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c >&-x.log "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c <&1.log "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c >&2x "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c <&-../../x');
    unicoFuera('bash -c >&-../../x "ls"');
    ningunoFuera('bash -c >&archivo "ls"');
  });

  test('caso 3: >&N, >&-, >&N- y 2>&1 siguen siendo duplicaciones', () => {
    unicoFuera('bash -c >&2 "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c >&- "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c >&2- "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c 2>&1 "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c <&0 "cp --target-directory=C:/otra a.txt"');
    ningunoFuera('bash -c 2>&1 "ls"');
    ningunoFuera('bash -c >&2- "ls"');
    ningunoFuera('bash -c >&- "ls"');
    ningunoFuera('bash -c >&2;ls');
    ningunoFuera('bash -c 2>&1|ls');
    ningunoFuera('bash -c >&2&ls');
  });

  test('caso 3: la palabra de >&N termina en espacio, tabulador, ; & | ( ) < o >', () => {
    unicoFuera('bash -c >&2\t"cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c >&2>/dev/null "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c >&2</dev/null "cp --target-directory=C:/otra a.txt"');
    unicoFuera('(bash -c >&2;cp --target-directory=C:/otra a.txt)');
    unicoFuera('bash -c >&2(cp --target-directory=C:/otra a.txt)');
    unicoFuera('(bash -c >&2)cp --target-directory=C:/otra a.txt');
    ningunoFuera('(bash -c >&2)ls');
    ningunoFuera('bash -c >&2\n"cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c >&2\r"cp --target-directory=C:/otra a.txt"');
  });

  test('caso 2: el descriptor {nombre} tambien cuenta tras un tabulador', () => {
    unicoFuera('bash -c\t{fd}>/dev/null "cp --target-directory=C:/otra a.txt"');
  });

  test('C4: con cmd y PowerShell las reglas de los casos 2 y 3 no cambian la lectura', () => {
    unicoFuera('powershell -c "cp --target-directory=C:/otra {fd}>x a.txt"');
    unicoFuera('cmd /c "cp --target-directory=C:/otra {fd}>x a.txt"');
    unicoFuera('powershell -c "cp --target-directory=C:/otra >&1.log a.txt"');
    unicoFuera('cmd /c "cp --target-directory=C:/otra >&1.log a.txt"');
    ningunoFuera('powershell -c "Get-ChildItem src {fd}>x"');
    ningunoFuera('powershell -c "echo \\>&1-C:/otra/x"');
    ningunoFuera('powershell -c "echo \\>&1.log"');
  });

  test('caso 3: una duplicacion al final del texto o antes de ( ) < > no es un error del lector', () => {
    ningunoFuera('bash -c "ls >&2"');
    ningunoFuera('bash -c "ls 2>&1"');
    ningunoFuera('bash -c "ls <&-"');
    ningunoFuera('bash -c "ls >&2(ls)"');
    ningunoFuera('bash -c "(ls >&2)"');
    ningunoFuera('bash -c "ls >&2</dev/null"');
    ningunoFuera('bash -c "ls >&2>/dev/null"');
  });

  test('caso 2: una { sin } no cuelga el lector', () => {
    ningunoFuera('bash -c ">x {fdx"');
    ningunoFuera('bash -c "ls {fdx"');
  });

  test('caso 1: el nombre partido con comilla simple o con dos \\ tambien se informa', () => {
    unicoFuera("bash'x -c \\\n  \"cp --target-directory=C:/otra a.txt\"");
    // Bash lee `bash\x`: no es una terminal.
    ningunoFuera('bash\\\\x -c \\\n  "cp --target-directory=C:/otra a.txt"');
    unicoFuera("bas'h' -c \\\n  \"cp --target-directory=C:/otra a.txt\"");
  });

  test('C5: repetir el mismo comando en dos eventos informa los dos', () => {
    const comandos = [
      'bas"h" -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'bash -c {fd}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c >&1.log "cp --target-directory=C:/otra a.txt"',
    ];
    for (const command of comandos) {
      const lista = auditarAccesosOpencode([evento(command), evento(command)], ALCANCE);
      assert.deepEqual(lista.map((acceso) => acceso.clase), ['fuera', 'fuera'], command);
    }
  });

  test('B5.2 C1: nombre de terminal por valor de cada palabra en POSIX y Windows', () => {
    for (const command of [
      '.\\tools\\bas"h" -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'bin\\bas"h" -c \\\n  "cp --target-directory=C:/otra a.txt"',
      "bas$''h -c \\\n  \"cp --target-directory=C:/otra a.txt\"",
      'bas$""h -c \\\n  "cp --target-directory=C:/otra a.txt"',
      "'ba''sh' -c \\\n  \"cp --target-directory=C:/otra a.txt\"",
      '"/usr/bin/ba"sh -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'bin/ba"s"h -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'C:\\tools\\BASH.EXE -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'b\\a\\s\\h -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'p"w"sh -c \\\n  "cp --target-directory=C:/otra a.txt"',
      "ba$'\\s'h -c \\\n  \"cp --target-directory=C:/otra a.txt\"",
      "bas$'\\\\'h -c \\\n  \"cp --target-directory=C:/otra a.txt\"",
      'ba$"s"h -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'ba"S"H -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'ba"s"h.EXE -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'x ba"s"h -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'x\tba"s"h -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'x\rba"s"h -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'x\nba"s"h -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'x;ba"s"h -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'x&ba"s"h -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'x|ba"s"h -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'x(ba"s"h -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'x)ba"s"h -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'x<ba"s"h -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'x>ba"s"h -c \\\n  "cp --target-directory=C:/otra a.txt"',
    ]) {
      unicoFuera(command);
    }
  });

  test('B5.2 C1: palabras que no nombran una terminal no se informan', () => {
    for (const command of [
      'bas"h"x -c \\\n  "cp --target-directory=C:/otra a.txt"',
      '.\\tools\\bashx -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'push -c \\\n  "cp --target-directory=C:/otra a.txt"',
      '"c\\md" -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'bash2 -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'xbas"h" -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'ba"s".exeh -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'ba"s"hxexe -c \\\n  "cp --target-directory=C:/otra a.txt"',
      '"ba\\xsh" -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'echo "x;b"ash -c \\\n  "cp --target-directory=C:/otra a.txt"',
      // Bash lee `.x"bash -c   cp ...` y `bash\`: no son terminales.
      '.\\x\\"bas"h -c \\\n  "cp --target-directory=C:/otra a.txt" x"',
      'ba"s"h\\',
    ]) {
      ningunoFuera(command);
    }
    // Bash lee `bash` en `ba$'s'x` (D3c) y `x\bash` se informa como ruta de
    // Windows: ya no dan [].
    unicoFuera("ba$'s'x -c \\\n  \"cp --target-directory=C:/otra a.txt\"");
    unicoFuera("x\\\\bas'h' -c \\\n  \"cp --target-directory=C:/otra a.txt\"");
  });

  test('B5.2 C2: comilla sin cerrar informa; continuacion sin terminal ni comandos legibles cambian', () => {
    for (const command of [
      'echo "abc',
      "ls; echo 'abc",
      "echo $'abc",
      'echo $"abc',
      'echo "abc\\',
      "echo $'abc\\",
    ]) {
      unicoFuera(command);
    }
    for (const command of [
      'echo abc \\\n  def',
      'echo abc\\',
      'echo \\" \\\n  abc',
      'echo "a\\"b" \\\n  c',
      'echo "a\\nb" \\\n  c',
      "echo $'\\'' \\\n  c",
      'git log',
      'ls -la',
    ]) {
      ningunoFuera(command);
    }
  });

  test('B5.2 C3: descriptor {nombre[indice]}> en POSIX', () => {
    for (const command of [
      'bash -c {fd[0]}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c {FD[0]}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c {a_1[i+1]}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c {fd[0}>/dev/null "ls"',
      'bash -c {fd[0',
      'bash -c {fd[0\n1]}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c {fd[0\r1]}>/dev/null "cp --target-directory=C:/otra a.txt"',
    ]) {
      unicoFuera(command);
    }
    for (const command of [
      'bash -c {fd[0]}>/dev/null "ls"',
      'bash -c {fd[0]x}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c {fd[0],fd[1]} "ls"',
      'bash -c {1x[0]}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c {[0]}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c {fd[0]} >/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c a{fd[0]}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c {fd[0]} "ls"',
    ]) {
      ningunoFuera(command);
    }
  });

  test('B5.2 C4: duplicacion de descriptor seguida de comilla o texto informa', () => {
    unicoFuera('bash -c >&1"x" "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c >&2-x "cp --target-directory=C:/otra a.txt"');
  });

  test('B5.2 C5: con cmd y PowerShell la regla del indice no cambia la lectura', () => {
    ningunoFuera('cmd //c "echo \' {fd[0}>x \'"');
    ningunoFuera('powershell -c "Get-ChildItem src {fd[0]}>x"');
    unicoFuera('powershell -c "cp --target-directory=C:/otra {fd[0]}>x a.txt"');
    unicoFuera('cmd /c "cp --target-directory=C:/otra {fd[0]}>x a.txt"');
  });

  test('B5.2 C6: repetir comandos de C1 y C3 en dos eventos informa los dos', () => {
    const comandos = [
      '.\\tools\\bas"h" -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'bash -c {fd[0]}>/dev/null "cp --target-directory=C:/otra a.txt"',
    ];
    for (const command of comandos) {
      const lista = auditarAccesosOpencode([evento(command), evento(command)], ALCANCE);
      assert.deepEqual(lista.map((acceso) => acceso.clase), ['fuera', 'fuera'], command);
    }
  });

  test('B5.4 C1: las formas que el revisor encontro dan un unico fuera', () => {
    for (const command of [
      "# \"\nbas'h' -c \\\n  'cp --target-directory=C:/otra a.txt' # \"",
      "$'\\x62ash' -c \\\n  \"cp --target-directory=C:/otra a.txt\"",
      "$'\\142ash' -c \\\n  \"cp --target-directory=C:/otra a.txt\"",
      "$'\\u0062ash' -c \\\n  \"cp --target-directory=C:/otra a.txt\"",
      "$'\\U00000062ash' -c \\\n  \"cp --target-directory=C:/otra a.txt\"",
      'c^md /c "copy a.txt C:\\otra"',
      'C:ba"s"h.exe -c "cp --target-directory=C:/otra a.txt"',
      'bash -c {fd[a[0]]}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'C:bash -c "cp --target-directory=C:/otra a.txt"',
    ]) {
      unicoFuera(command);
    }
  });

  test('B5.4 C2: la continuacion de linea se une como en bash', () => {
    for (const command of [
      'echo {\\\n#}; bash -c "cat C:/secreto.txt"',
      'echo }\\\n#; bash -c "cat C:/secreto.txt"',
      'bash -c 2> \\\n  /dev/null "cat C:/secreto.txt"',
      'bash -c 2\\\n>/dev/null "cat C:/secreto.txt"',
      'bash -c \\\n  "cat C:/secreto.txt"',
      'ba\\\nsh -c "cp --target-directory=C:/otra a.txt"',
      'echo a # c \\\nbash -c "cat C:/secreto.txt"',
      // `\` con `\r` no es una continuacion: el texto no se lee.
      'bash -c \\\r\n  "cp --target-directory=C:/otra a.txt"',
      // Con un heredoc o dentro de `$'...'` el texto no se lee.
      'bash -c "cat <<EOF\nx \\\nEOF"',
      'cat <<EOF\na \\\nb\nEOF',
      "echo $'a \\\nb'",
      // `\\` y salto de linea: el salto separa comandos.
      'echo \\\\\n  bash -c "cat C:/secreto.txt"',
    ]) {
      unicoFuera(command);
    }
    for (const command of [
      'node --test \\\n  a.mjs',
      'echo abc \\\ndef',
      'bash -c \\\n  "ls"',
      'bash -c "ls \\\n  a.txt"',
      'echo abc\\',
      // Dentro de comillas simples no se une; `\"` no cierra las dobles.
      "echo 'a\\'; \\\nls",
      'echo "a\\"b \\\nc"',
      // Un `#` tras un par `\x` no abre un comentario.
      'echo a\\ #b \\\nls',
    ]) {
      ningunoFuera(command);
    }
  });

  test('B5.4 C3: <( y >( abren un comando aparte; los destinos con comando se leen', () => {
    assert.deepEqual(accesos('cat <(cp a.txt $DEST)').map((acceso) => acceso.clase), ['variable']);
    assert.deepEqual(accesos('echo hola > `echo $DEST`').map((acceso) => acceso.clase), ['variable']);
    assert.deepEqual(accesos('echo hola > $(ls)').map((acceso) => acceso.clase), ['variable']);
    for (const command of [
      'cat < <(bash -c "cp --target-directory=C:/otra a.txt")',
      'tee >(bash -c "cp --target-directory=C:/otra a.txt")',
      'bash -c "ls"2>(;',
      'bash -c &"ls"&<& >(',
      // Sin `)` el texto no se lee.
      'cat <(ls',
      'echo x > >(cat',
      // Pegados a una palabra o tras `)` se leen como redireccion.
      'ls a<(ls)',
      'ls a>(ls)',
      'ls )<(ls)',
      // Con cmd y PowerShell no cambian.
      'cmd /c "dir <(a)"',
      'powershell -c "dir <(a)"',
    ]) {
      unicoFuera(command);
    }
    for (const command of [
      'diff <(ls a) <(ls b)',
      '<(ls)',
      'ls;<(ls)',
      'ls&<(ls)',
      'ls|<(ls)',
      '(<(ls))',
      'ls\n<(ls)',
      'ls\t<(ls)',
      'tee >(ls)',
      'ls;>(ls)',
      'cat < <(ls)',
      'echo x > >(cat)',
    ]) {
      ningunoFuera(command);
    }
  });

  test('B5.4 C4: $\'...\' es una comilla y su palabra cuenta como terminal', () => {
    for (const command of [
      'bas$\'\'h -c "cp --target-directory=C:/otra a.txt"',
      "ba$'s'x -c \"cp --target-directory=C:/otra a.txt\"",
      "bas$'\\\\'h -c \"cp --target-directory=C:/otra a.txt\"",
      'bas$"s"h -c "cp --target-directory=C:/otra a.txt"',
      "bash -c $'cp --target-directory=C:/otra a.txt'",
    ]) {
      unicoFuera(command);
    }
    for (const command of [
      "echo $'\\'' \\\n  c",
      "printf $'a\\n' > b.txt",
      "echo $'a\\\\' b",
    ]) {
      ningunoFuera(command);
    }
  });

  test('B5.4 C5: un indice con otro [ delante de un operador no se lee', () => {
    for (const command of [
      'bash -c {fd[0]}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c {a_1[i+1]}>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c {fd[a[0]]}</dev/null "ls"',
      'bash -c {fd[0],fd[1]}>/dev/null "ls"',
    ]) {
      unicoFuera(command);
    }
    for (const command of [
      'bash -c {fd[0]}>/dev/null "ls"',
      'bash -c {fd[0],fd[1]} "ls"',
      'bash -c {fd[a[0]]} "ls"',
    ]) {
      ningunoFuera(command);
    }
  });

  test('B5.4 C6: un texto que el lector no puede leer informa en cualquier nivel', () => {
    unicoFuera('echo "abc');
    unicoFuera("bash -c \"ls 'a.txt\"");
    unicoFuera("bash -c 'bash -c \"ls \\'a.txt\"'");
  });

  test('B5.4 C7: los nombres que no son de terminal siguen sin informarse', () => {
    for (const command of [
      'bas"h"x -c \\\n  "cp --target-directory=C:/otra a.txt"',
      '.\\tools\\bashx -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'push -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'bash2 -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'xbas"h" -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'ba"s".exeh -c \\\n  "cp --target-directory=C:/otra a.txt"',
      'C:bashx -c "cp --target-directory=C:/otra a.txt"',
    ]) {
      ningunoFuera(command);
    }
  });

  test('B5.4 C8: repetir bash -c muchas veces sigue siendo rapido', () => {
    const inicio = Date.now();
    assert.deepEqual(accesos('bash -c '.repeat(2000) + 'ls'), []);
    assert.ok(Date.now() - inicio < 1000, `${Date.now() - inicio} ms`);
  });

  test('B5.4 mutantes: un << partido por una continuacion cuenta como heredoc', () => {
    for (const command of [
      "cat <\\\n<'EOF'\nx \\\nEOF\nbash -c \"cat C:/secreto.txt\"\nEOF",
      "cat <\\\n<-'EOF'\nx \\\nEOF\nbash -c \"cat C:/secreto.txt\"\nEOF",
    ]) {
      unicoFuera(command);
    }
    // `<<<` no es un heredoc.
    ningunoFuera('cat <<< a \\\n  b');
  });

  test('B5.4 mutantes: $$ es el PID y el $ siguiente no abre una comilla $\'...\'', () => {
    unicoFuera("echo $$'\\' ; bash -c \"cat C:/secreto.txt\" #'");
    ningunoFuera("echo $$'\\' \\\n  x");
    // Con `$$(` el segundo `$` sigue cerrando la palabra, como antes.
    const palabras = leerSegmentos('echo $$(ls)', 'posix').segmentos.map((segmento) =>
      segmento.palabras.map((palabra) => palabra.valor),
    );
    assert.deepEqual(palabras, [['echo', '$'], ['ls'], []]);
  });

  test('B5.4 mutantes: la pasada previa respeta comillas y comentarios', () => {
    ningunoFuera("echo '$' \\\n  x");
    ningunoFuera('echo "it\'s \\\n x"');
    ningunoFuera('echo "a\\"\'" \\\nb');
    unicoFuera('echo "a" # \\\nbash -c "cat C:/secreto.txt"');
    unicoFuera('# x \\\nbash -c "cat C:/secreto.txt"');
    for (const separador of ['\t', '\r', '\n', ';', '&', '|']) {
      unicoFuera(`ls${separador}# x \\\nbash -c "cat C:/secreto.txt"`);
    }
    unicoFuera('(# x \\\nbash -c "cat C:/secreto.txt"');
    unicoFuera('(ls)# x \\\nbash -c "cat C:/secreto.txt"');
  });

  test('B5.4 mutantes: cmd y PowerShell no unen las continuaciones', () => {
    for (const dialecto of ['cmd', 'powershell']) {
      const leido = leerSegmentos('dir a \\\nb', dialecto);
      assert.deepEqual(leido.segmentos.map((segmento) => segmento.palabras.map((palabra) => palabra.valor)), [
        ['dir', 'a', '\\'],
        ['b'],
      ]);
    }
  });

  test('B5.4 mutantes: el valor de $\'...\' y de la \\ final', () => {
    ningunoFuera("bash -c $'echo \\' ; bash -c \"cat C:/secreto.txt\" #\\''");
    const valores = (texto) =>
      leerSegmentos(texto, 'posix').segmentos.flatMap((segmento) => segmento.palabras.map((palabra) => palabra.valor));
    assert.deepEqual(valores("bas$'\\\\'h -c x"), ['bas\\h', '-c', 'x']);
    assert.deepEqual(valores("a$'\\''b"), ["a'b"]);
    assert.deepEqual(valores('echo abc\\'), ['echo', 'abc\\']);
  });

  test('B5.4 mutantes: los destinos con comando solo cambian en POSIX', () => {
    unicoFuera("pwsh -c 'dir > $(x)'");
    ningunoFuera('ls 2><(ls)');
  });

  test('B5.4 mutantes: la forma Windows quita comillas, ^ y la unidad al principio', () => {
    unicoFuera('x\\ba\'sh\' -c "cat C:/secreto.txt"');
    unicoFuera('ba^sh -c "cat C:/secreto.txt"');
    unicoFuera('c:bash -c "cat C:/secreto.txt"');
    ningunoFuera('bashx: -c "cat C:/secreto.txt"');
  });

  test('B5.5 C1: una terminal en un segmento cortado por sustitucion se informa', () => {
    unicoFuera('bash -c < <(ls) "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c > >(cat) "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash --rcfile <(echo) -c "cp --target-directory=C:/otra a.txt"');
    const conVariable = accesos('bash -c > $(echo /dev/null) "cp --target-directory=C:/otra a.txt"');
    assert.ok(
      conVariable.some((acceso) => acceso.clase === 'fuera'),
      JSON.stringify(conVariable),
    );
    assert.deepEqual(
      conVariable.map((acceso) => acceso.clase),
      ['fuera'],
    );
  });

  test('B5.5 C2: acento grave, $(, redireccion y sustitucion en distintas posiciones informan', () => {
    unicoFuera('bash `echo` -c "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash $(echo) -c "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash < <(echo "cp --target-directory=C:/otra a.txt")');
    unicoFuera('sh -c > >(cat) "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c "ls" 2> >(tee err.txt)');
    unicoFuera('bash -l -c < <(ls) "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c "cp --target-directory=C:/otra a.txt" < <(ls)');
    unicoFuera('bash -c "ls" < <(ls)');
    unicoFuera('bash script.sh < <(ls)');
    unicoFuera('bash -c <(ls "cp --target-directory=C:/otra a.txt"');
  });

  test('B5.5 C3: sin terminal en el segmento cortado no cambia y lo de adentro se sigue leyendo', () => {
    ningunoFuera('diff <(ls a) <(ls b)');
    ningunoFuera('node --test < <(ls)');
    ningunoFuera('cat <(ls) > b.txt');
    assert.deepEqual(
      accesos('echo $(ls)').map((acceso) => acceso.clase),
      ['variable'],
    );
    unicoFuera('cat < <(bash -c "cp --target-directory=C:/otra a.txt")');
    unicoFuera('echo $(bash -c "cp --target-directory=C:/otra a.txt")');
    unicoFuera('diff <(ls a) <(bash -c "cat C:/secreto.txt")');
  });

  test('B5.5 mutantes: solo <(, >(, $( y acento grave en POSIX marcan cortadoPorComando', () => {
    for (const command of [
      '(bash -c "ls")',
      'bash -c "ls"; ls',
      'bash -c "ls" & ls',
      'bash -c "ls" | cat',
      'bash -c "ls"\nls',
    ]) {
      ningunoFuera(command);
      const leido = leerSegmentos(command, 'posix');
      assert.equal(
        leido.segmentos.some((segmento) => segmento.cortadoPorComando),
        false,
        command,
      );
    }
    for (const command of ['bash <(ls)', 'bash >(ls)', 'bash $(ls)']) {
      const leido = leerSegmentos(command, 'posix');
      assert.equal(leido.segmentos[0].cortadoPorComando, true, command);
      assert.equal(leido.segmentos[1].cortadoPorComando, false, command);
    }
    const conAcentoGrave = leerSegmentos('bash `ls`', 'posix');
    assert.equal(conAcentoGrave.segmentos[0].cortadoPorComando, true);
    assert.equal(conAcentoGrave.segmentos.at(-1).cortadoPorComando, false);
    const conPuntoYComa = leerSegmentos('ls; echo', 'posix');
    assert.equal(conPuntoYComa.segmentos.length, 2);
    assert.equal(conPuntoYComa.segmentos[0].cortadoPorComando, false);
    const enPowershell = leerSegmentos('bash $(echo)', 'powershell');
    assert.equal(enPowershell.segmentos[0].cortadoPorComando, false);
    const enCmd = leerSegmentos('bash $(echo); ls', 'cmd');
    assert.equal(enCmd.segmentos[0].cortadoPorComando, false);
  });

  const palabrasPosix = (texto) => leerSegmentos(texto, 'posix').segmentos.flatMap((segmento) => segmento.palabras);
  const valoresPosix = (texto) => palabrasPosix(texto).map((palabra) => palabra.valor);

  test('B7.1 C1: los cinco casos de la issue dan un unico fuera', () => {
    for (const command of [
      'bash $\'-\\x63\' "cp --target-directory=C:/otra a.txt"',
      "bash -c $'cp --target-directory=\\x43:/otra a.txt'",
      'echo x\r# ; bash -c "cp --target-directory=C:/otra a.txt"',
      'bash -c >a{b} "cp --target-directory=C:/otra a.txt"',
      'bash -{l,c} "cp --target-directory=C:/otra a.txt"',
    ]) {
      unicoFuera(command);
    }
  });

  test('B7.1 C2: los escapes de $\'...\' se traducen como en bash', () => {
    unicoFuera('bash $\'-\\143\' "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash $\'-\\u0063\' "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash $\'-\\543\' "cp --target-directory=C:/otra a.txt"');
    unicoFuera("bash -c $'cp --target-directory=\\u0043:/otra a.txt'");
    unicoFuera("bash -c $'cp a.txt\\nbash -c \"cp a.txt C:/otra\"'");
    ningunoFuera("printf $'a\\n' > b.txt");
    ningunoFuera("printf $'a\\tb\\x41\\101'");
    ningunoFuera("echo $'\\q\\x'");
    assert.deepEqual(valoresPosix("$'\\a\\b\\e\\E\\f\\n\\r\\t\\v\\\\\\'\\\"\\?'"), [
      '\u0007\b\u001b\u001b\f\n\r\t\u000b\\\'"?',
    ]);
    assert.deepEqual(valoresPosix("$'\\101' $'\\7' $'\\1014' $'\\543' $'\\8'"), ['A', '\u0007', 'A4', 'c', '\\8']);
    assert.deepEqual(valoresPosix("$'\\x9' $'\\x43' $'\\x414' $'\\x4a\\x4A'"), ['\t', 'C', 'A4', 'JJ']);
    assert.deepEqual(valoresPosix("$'\\u41' $'\\u20ac' $'\\u00414'"), ['A', '\u20ac', 'A4']);
    assert.deepEqual(valoresPosix("$'\\U41' $'\\U000000414' $'\\U0001F600' $'\\U10FFFF'"), [
      'A',
      'A4',
      '\u{1F600}',
      '\u{10FFFF}',
    ]);
    assert.deepEqual(valoresPosix("$'\\q' $'\\x' $'\\u' $'\\U' $'\\xg'"), ['\\q', '\\x', '\\u', '\\U', '\\xg']);
    assert.deepEqual(valoresPosix('\'\\x41\' "\\x41" $"\\x41"'), ['\\x41', '\\x41', '$\\x41']);
  });

  test('B7.1 C2: un escape que no se modela deja el texto sin leer', () => {
    for (const command of [
      "bash -c $'ls\\cA'",
      "bash -c $'ls\\x00'",
      "bash -c $'ls\\0'",
      "bash -c $'ls\\400'",
      "bash -c $'ls\\u0000'",
      "bash -c $'ls\\U00110000'",
      'bash $\'-\\x{63}\' "cp --target-directory=C:/otra a.txt"',
    ]) {
      assert.equal(leerSegmentos(command, 'posix').error, true, command);
      unicoFuera(command);
    }
  });

  test('B7.1 C3: un \\r en cualquier lugar de un texto POSIX lo deja ilegible', () => {
    for (const command of [
      '\rls',
      'ls\r',
      "echo 'a\rb'",
      'echo "a\rb"',
      'ls # a\rb',
      'bash -c "echo a\rb"',
      "bash -c $'echo a\\rb'",
    ]) {
      unicoFuera(command);
    }
    for (const dialecto of ['cmd', 'powershell']) {
      const leido = leerSegmentos('dir a\rb', dialecto);
      assert.deepEqual(leido.segmentos.map((segmento) => segmento.palabras.map((palabra) => palabra.valor)), [
        ['dir', 'a'],
        ['b'],
      ]);
    }
  });

  test('B7.1 C4: una llave suelta sigue cortando y una pegada es parte de la palabra', () => {
    unicoFuera('{ ls; bash -c "cat C:/secreto.txt"; }');
    unicoFuera('bash -c >a{b} "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c 2>x}y "cp --target-directory=C:/otra a.txt"');
    unicoFuera('bash -c {fd}>/dev/null "cp --target-directory=C:/otra a.txt"');
    for (const command of [
      '{ ls; }',
      'echo a{b}c',
      'echo {}',
      'if true; then { ls; }; fi',
      '{ ls;}',
      'bash -c {fd[0]}>/dev/null "ls"',
    ]) {
      ningunoFuera(command);
    }
  });

  test('B7.1 C4: separadores antes y despues de una llave suelta', () => {
    // La llave como ultima palabra, tras cada separador de delante.
    for (const command of ['x {', 'x\t{', 'x\n{', 'x;{', 'x&{', 'x|{', 'x({', 'x){']) {
      assert.deepEqual(valoresPosix(command), ['x'], command);
    }
    for (const command of ['x }', 'x\t}', 'x\n}', 'x;}', 'x&}', 'x|}', 'x(}', 'x)}']) {
      assert.deepEqual(valoresPosix(command), ['x'], command);
    }
    // La llave como primera palabra, antes de cada separador de detras.
    for (const command of ['{ x', '{\tx', '{\nx', '{;x', '{&x', '{|x', '{(x', '{)x', '{<x', '{>x']) {
      assert.deepEqual(valoresPosix(command), ['x'], command);
    }
    for (const command of ['} x', '}\tx', '}\nx', '};x', '}&x', '}|x', '}(x', '})x', '}<x', '}>x']) {
      assert.deepEqual(valoresPosix(command), ['x'], command);
    }
    assert.deepEqual(valoresPosix('{'), []);
    assert.deepEqual(valoresPosix('}'), []);
    // Pegada por un solo lado es el principio o el final de una palabra.
    assert.deepEqual(valoresPosix('a{ {b c} }d {} {#}'), ['a{', '{b', 'c}', '}d', '{}', '{#}']);
    assert.deepEqual(
      leerSegmentos('dir a{b}', 'powershell').segmentos.map((segmento) =>
        segmento.palabras.map((palabra) => palabra.valor),
      ),
      [['dir', 'a'], ['b'], []],
    );
  });

  test('B7.1 C5: una expansion de llaves cuenta como terminal y como -c', () => {
    for (const command of [
      'bash -{l,c} "cp --target-directory=C:/otra a.txt"',
      'bash -{c,l} "cp --target-directory=C:/otra a.txt"',
      '{ba,}sh -c "cp --target-directory=C:/otra a.txt"',
      'ba{s,}h -c "cp --target-directory=C:/otra a.txt"',
    ]) {
      unicoFuera(command);
    }
    for (const command of [
      'mkdir -p src/{a,b}',
      'cp a.{js,ts} dest/',
      'echo {a..c}',
      "echo '{a,b}'",
      'echo "{a,b}"',
      'echo \\{a,b\\}',
      'bash -c "ls" > out{1,2}',
    ]) {
      ningunoFuera(command);
    }
    // La lectura que corta en las llaves deja la redireccion sin destino.
    unicoFuera('bash > {a,b} "cp --target-directory=C:/otra a.txt"');
    unicoFuera('echo > {a,b} -c "cp --target-directory=C:/otra a.txt"');
    assert.deepEqual(accesos('echo ${a,,}').map((acceso) => acceso.clase), ['variable']);
  });

  test('B7.1 C5: llaves solo marca las expansiones sin comillas', () => {
    for (const command of [
      '-{l,c}',
      '{ba,}sh',
      'x{1..3}',
      "{'a',b}",
      '{a,"}"}',
      'a{b}{c,d}',
      '${a,{b,c}}',
      '{a}b,c}',
      '{a,{b}',
    ]) {
      assert.deepEqual(palabrasPosix(command).map((palabra) => palabra.llaves), [true], command);
    }
    for (const command of [
      "'{a,b}'",
      '"{a,b}"',
      "$'{a,b}'",
      '\\{a,b\\}',
      '{a\\,b}',
      '${a,,}',
      '$${a,b}',
      'a{b}c',
      '{}',
      '{a.b}',
      '{a,b',
      'a,b}',
      'a..{}',
    ]) {
      assert.deepEqual(palabrasPosix(command).map((palabra) => palabra.llaves), [false], command);
    }
    for (const dialecto of ['cmd', 'powershell']) {
      assert.equal(leerSegmentos('-"{l,c}"', dialecto).segmentos[0].palabras[0].llaves, false);
    }
  });

  test('B7.1 C2: limites de las clases de caracteres de cada escape', () => {
    assert.deepEqual(valoresPosix("$'\\q1' $'\\d{2}'"), ['\\q1', '\\d{2}']);
    assert.deepEqual(valoresPosix("$'\\u004A' $'\\u004a' $'\\U0000004a' $'\\U0000004A'"), ['J', 'J', 'J', 'J']);
    assert.deepEqual(valoresPosix("$'\\u41g' $'\\U41g'"), ['Ag', 'Ag']);
  });

  test('B7.1 C4: el acento grave no separa una llave y los parentesis siguen cortando', () => {
    assert.deepEqual(valoresPosix('`{ ls; }`'), ['{', 'ls', '}']);
    assert.deepEqual(
      leerSegmentos('a(b)c', 'posix').segmentos.map((segmento) => segmento.palabras.map((palabra) => palabra.valor)),
      [['a'], ['b'], ['c']],
    );
  });

  test('B7.1 C9: una terminal pegada a una llave se sigue informando', () => {
    for (const command of [
      '&{bash -c "cat C:/secreto.txt"}',
      'if (Test-Path a) {bash -c "cp --target-directory=C:/otra a.txt"}',
      'if (1) { ls } else{bash -c "cat C:/secreto.txt"}',
      '%{c^md //c "type C:\\secreto.txt"}',
      // La `}` pegada a la cadena cierra el bloque: no es parte de `..`.
      '&{bash -c "cd .."}',
      '& {bash -c "cd .."}}',
      '&{powershell -c "cd .."}',
      // El bloque sigue: la `}` queda en medio de la palabra de la cadena.
      'if (1) {bash -c "cp a.txt .."}else{ls}',
      'try{bash -c "cp a.txt .."}catch{ls}',
      'try{bash -c "cp a.txt .."}finally{ls}',
      '&{bash -c "echo {; cd .."}',
      // La terminal va pegada solo a una `}`.
      'if(1){ ls }bash -c "cat C:/x"',
    ]) {
      unicoFuera(command);
    }
    for (const command of [
      '&{bashx -c "cat C:/secreto.txt"}',
      '&{bash -c "ls"}',
      'bash -c {}',
      'bash -c {fd[0]} "ls"',
    ]) {
      ningunoFuera(command);
    }
    // La cadena tambien se lee cortada en sus llaves.
    unicoFuera('bash -c "cat a}/../..x"');
    unicoFuera("bash -c $'cat ..\\x7d'");
  });

  test('B7.1 C9: un texto que el lector no puede leer informa en cualquier nivel', () => {
    unicoFuera('echo "abc');
    unicoFuera("bash -c \"ls 'a.txt\"");
    unicoFuera("bash -c \"bash -c $'ls\\cA'\"");
  });

  test('B7.1 C7: las entradas largas terminan rapido', () => {
    for (const [nombre, command, tope] of [
      ['puntos', `bash -c {${'.'.repeat(40000)}`, 1000],
      // Con mas comas domina `expandirLlaves`, copia literal de main.
      ['comas', `bash -c {${','.repeat(5000)}`, 1000],
      ['llaves abiertas', `bash -c ${'{a,'.repeat(20000)}`, 1000],
      ['llaves sueltas', `bash -c ${'{ '.repeat(20000)}`, 1000],
      ['expansiones y comilla sin cerrar', `bash ${'-{l,x} '.repeat(20000)}"`, 1000],
      ['escapes', `bash -c $'${'\\x41'.repeat(20000)}\\cA'`, 1000],
      ['retornos', `echo ${'x\r# '.repeat(20000)}`, 1000],
    ]) {
      const inicio = performance.now();
      accesos(command);
      const duracion = performance.now() - inicio;
      assert.ok(duracion < tope, `${nombre}: ${duracion} ms`);
    }
    const inicio = performance.now();
    leerSegmentos(`bash -c {${','.repeat(20000)}`, 'posix');
    const duracion = performance.now() - inicio;
    assert.ok(duracion < 1000, `lector con comas: ${duracion} ms`);
  });

  test('B7.2 C1: un comando dentro de las llaves deja el texto sin leer', () => {
    for (const command of [
      'bash {-c,"cp --target-directory=C:/otra a.txt"}',
      '{bash,-c,"cp --target-directory=C:/otra a.txt"}',
      'bash {-c,"cat<C:/secreto.txt"}',
      "bash {-c,$'cp\\tC:/otra/x\\ta'}",
      'bash -c "bash {-c,\'cp --target-directory=C:/otra a.txt\'}"',
    ]) {
      unicoFuera(command);
    }
  });

  test('B7.2 C1: cada caracter de comando dentro de las llaves', () => {
    for (const command of [
      '{a,"b c"}',
      "{a,$'b\\tc'}",
      "{a,$'b\\nc'}",
      '{a,"b;c"}',
      '{a,"b&c"}',
      '{a,"b|c"}',
      '{a,"b<c"}',
      '{a,"b>c"}',
      '{a,"b(c"}',
      '{a,"b)c"}',
      "{a,'b`c'}",
      'echo > {a,"b c"}',
    ]) {
      assert.equal(leerSegmentos(command, 'posix').error, true, command);
    }
  });

  test('B7.2 C2: las llaves anidadas cuentan', () => {
    for (const command of [
      'bash -{c,{l}} "cp --target-directory=C:/otra a.txt"',
      'bash -{l,{c}} "cp --target-directory=C:/otra a.txt"',
      'bash -{x,{l,c}} "cp --target-directory=C:/otra a.txt"',
    ]) {
      unicoFuera(command);
    }
    for (const command of ['{a,{b}}', '{x{a},b}', '{a}b,c}', '{${x},c}']) {
      assert.deepEqual(palabrasPosix(command).map((palabra) => palabra.llaves), [true], command);
    }
  });

  test('B7.2 C3: sin expansion de llaves, o sin comando dentro, no cambia', () => {
    for (const command of [
      'mkdir -p src/{a,b}/{c,d}',
      'cp a.{js,ts} dest/',
      'ls src/{a,{b,c}}',
      'echo {a..c}',
      'echo a{b}c',
      'git show HEAD@{1}',
      '{ ls; echo a,b; }',
      "rg --glob '*.{js,ts}' 'a b' src",
      'node -e "const {a, b} = c"',
    ]) {
      ningunoFuera(command);
    }
    for (const command of ['echo ${a,,}', 'echo ${a}{b}', 'echo ${x:-"a, b"}']) {
      assert.deepEqual(accesos(command).map((acceso) => acceso.clase), ['variable'], command);
    }
    for (const command of ["'{a, b}'", '"{a, b}"', '\\{a,\\ b\\}', '${x:-"a, b"}']) {
      assert.deepEqual(palabrasPosix(command).map((palabra) => palabra.llaves), [false], command);
    }
  });

  test('B7.2 C5: las llaves anidadas largas terminan rapido', () => {
    const entrada = (veces) => `bash -c ${'{a,'.repeat(veces)}${'}'.repeat(veces)}"`;
    let inicio = performance.now();
    leerSegmentos(entrada(20000), 'posix');
    let duracion = performance.now() - inicio;
    assert.ok(duracion < 1000, `lector: ${duracion} ms`);
    inicio = performance.now();
    accesos(entrada(5000));
    duracion = performance.now() - inicio;
    assert.ok(duracion < 1000, `auditoria: ${duracion} ms`);
  });

  test('B7.2 C6: una terminal de Windows entre llaves que ningun shell ejecuta no se informa', () => {
    ningunoFuera('{x}..{cmd} //c "type .^.\\secreto.txt"');
    ningunoFuera('{x}..{y} //c "type .^.\\secreto.txt"');
  });

  test('B7.3 C1: los bloques de PowerShell con llaves pegadas se informan', () => {
    unicoFuera('if (0) {cmd}else{bash -c "cd .."}');
    unicoFuera('if (0) {bash}else{cmd //c "type .^.\\secreto.txt"}');
    const enSubcarpeta = auditarAccesosOpencode(
      [
        eventoHerramienta('s', 'bash', {
          command: 'try{cd ..}finally{bash -c "cat ../secreto.txt"}',
          workdir: 'C:/repo/proyecto/sub',
        }),
      ],
      ALCANCE,
    );
    assert.deepEqual(enSubcarpeta.map((acceso) => acceso.clase), ['fuera']);
  });

  test('B7.3 C2: un $ escapado no quita la expansion de llaves', () => {
    unicoFuera('bash -c \\${";cp a.txt ..",a}');
    unicoFuera('bash -c \\${";cd",a}');
    for (const command of ['\\${a,b}', '\\$${a,b}x{c,d}', '"$"{a,b}', '\\\\\\${a,b}']) {
      assert.deepEqual(palabrasPosix(command).map((palabra) => palabra.llaves), [true], command);
    }
    for (const command of ['${a,,}', '$${a,b}', 'x${a,b}', '\\\\${a,b}']) {
      assert.deepEqual(palabrasPosix(command).map((palabra) => palabra.llaves), [false], command);
    }
  });

  test('B7.3 C3: una ruta de Windows dentro de $\'...\' se sigue informando', () => {
    unicoFuera("powershell -c $';cat ..\\archivo.txt'");
    unicoFuera("powershell -c $';cat ..\\backup\\x.txt'");
    unicoFuera("powershell -c $';cat C:\\backup\\x.txt'");
    unicoFuera("&{powershell -c $';cat ..\\archivo.txt'}");
    unicoFuera("cmd //c $'& type ..\\archivo.txt'");
    unicoFuera("powershell -c $\\\n';cat ..\\archivo.txt'");
    const [segmento] = leerSegmentos("$'a\\\\b\\'c\\d\\x41'", 'posix', true).segmentos;
    assert.deepEqual(segmento.palabras.map((palabra) => palabra.valor), ["a\\b'c\\d\\x41"]);
  });

  test('B7.3 C3: un texto con una sola llave que abre tambien se lee cortado', () => {
    unicoFuera('x{bash -c "cd .."');
    unicoFuera('bash -c "x{cd .."');
  });

  test('B7.3 C3: la lectura de bash de una cadena con llaves tambien revisa sus rutas', () => {
    unicoFuera('bash -c "{,$\'\\x2e.\'//}"');
  });

  test('B7.3 C5: con llavesCortan toda llave sin comillas termina la palabra y corta el segmento', () => {
    const cortados = (texto) =>
      leerSegmentos(texto, 'posix', true).segmentos.map((segmento) => segmento.palabras.map((palabra) => palabra.valor));
    assert.deepEqual(cortados('a{b}c'), [['a'], ['b'], ['c']]);
    assert.deepEqual(cortados('a\\{"}"b'), [['a{}b']]);
  });

  test('B7.3 C5: se lee dos veces solo un texto POSIX con llaves', () => {
    const candidatas = (command) => analizarTerminalesAnidadas(command, ALCANCE, 'C:/repo/proyecto').candidatas;
    assert.equal(candidatas('bash -c "ls"'), 1);
    assert.equal(candidatas('bash -c "ls"; echo {}'), 2);
    // Dos lecturas de fuera por dos cadenas de `cmd` (con y sin comillas), mas
    // `bash -c` una vez leido como `cmd` y dos como POSIX.
    assert.equal(candidatas('cmd //c "bash -c ls & echo {}"'), 7);
  });

  test('B7.3 C6: muchos bloques pegados terminan rapido', () => {
    const inicio = performance.now();
    accesos(`if (1) ${'{ls}else'.repeat(20000)}`);
    const duracion = performance.now() - inicio;
    assert.ok(duracion < 1000, `${duracion} ms`);
  });

  const fueraAnidado = (command) => analizarTerminalesAnidadas(command, ALCANCE, 'C:/repo/proyecto').fuera;

  test('B9.1 C1: las palabras que salen de las llaves se revisan', () => {
    unicoFuera("bash -c '{cp,--target-directory=C:/otra,a.txt}'");
    unicoFuera('bash {-c,cd}');
    unicoFuera('{cp,--target-directory=C:/otra,a.txt}');
    unicoFuera('{bash,-c,cd}');
    unicoFuera('{cd,}');
    unicoFuera('bash -c "{cd,}"');
    unicoFuera('{git,-C..,status}');
    unicoFuera('bash {-c,{cd,}}');
    unicoFuera('{cp,{--target-directory=C:/otra,a.txt}}');
    unicoFuera('{c"p",--target-directory=C:/otra,a.txt}');
    unicoFuera('{echo,#}; {bash,-c,cd}');
    unicoFuera('cmd //c "bash {-c,cd}"');
  });

  test('B9.1 C1: el texto armado conserva el orden y lo pegado a las llaves', () => {
    unicoFuera('bash {,x}{-c,cd}');
    unicoFuera('{bash,-c} c{d,}');
    unicoFuera('{bash,-c} {c,}d');
    unicoFuera('cd C:/bloques/b1 && bash -c "{cp,--target-directory=../proyecto/y,a}"');
    unicoFuera('{,} cd');
    unicoFuera('ls \\\n&& {cd,}');
  });

  test('B9.1 C1: una comilla o un escape no cierran ni abren las llaves', () => {
    unicoFuera("{bash,-c,cd,'}'}");
    unicoFuera('{bash,-c,cd,"}"}');
    unicoFuera('{bash,-c,cd,"\\"}"}');
    unicoFuera('{bash,-c,cd,"\\""}');
    unicoFuera("{bash,-c,cd,\\'}");
    unicoFuera("{bash,-c,cd,'\\'}");
    unicoFuera("{bash,-c,cd,$'\\''}");
    unicoFuera("{bash,-c,cd,$$'\\'}");
  });

  test('B9.1 C2: las llaves que no sacan un comando de fuera no se informan', () => {
    for (const command of [
      'bash {-c,ls}',
      'bash {a,b}.sh',
      'sh -n test/{a,b}.sh',
      'mkdir -p src/{a,b}/{c,d}',
      'cp a.{js,ts} dest/',
      'echo {1..100}',
      'echo {a,b}{c,d}{e,f}{g,h}{i,j}{k,l}',
      "echo '{cd,}'",
      'echo "{cd,}"',
      "{echo,'{cd,}'}",
      '{echo,"a}b",cd}',
      "{echo,'a}b',cd}",
      'echo 1,2}{a,b}',
      'cd sub && bash -c "cd a && ls"',
      'echo a{b}c',
      '{ ls; }',
      'if true; then { ls; }; fi',
      'git show HEAD@{1}',
      'bash -c {}',
      'bash -c {fd[0]} "ls"',
      '{bash,-c,{cd}}',
      'ls; >c{x,d}',
      'echo $\\{cd,}',
    ]) {
      ningunoFuera(command);
    }
  });

  test('B9.1 C2: un texto sin llaves no se vuelve a revisar sin sus continuaciones', () => {
    // `echo` no abre nada: sin llaves que armar, el `..` partido no se informa.
    assert.equal(fueraAnidado('echo .\\\n.'), false);
    ningunoFuera('echo .\\\n.');
  });

  test('B9.1 C2: mas de 64 palabras de unas llaves se informan y ${ no expande', () => {
    assert.equal(fueraAnidado('echo {a,b}{c,d}{e,f}{g,h}{i,j}{k,l}'), false);
    assert.equal(fueraAnidado('echo {a,b}{c,d}{e,f}{g,h}{i,j}{k,l}{m,n}'), true);
    // El tope pasado dentro de una llave anidada tambien informa.
    assert.equal(fueraAnidado('echo {x,{a,b}{c,d}{e,f}{g,h}{i,j}{k,l}{m,n}}'), true);
    assert.equal(fueraAnidado('echo {x,y}${a,b}${a,b}${a,b}${a,b}${a,b}${a,b}'), false);
    assert.equal(fueraAnidado('echo {x,y}$${a,b}$${a,b}$${a,b}$${a,b}$${a,b}$${a,b}'), false);
  });

  test('B9.1 C4: miles de comas sin cerrar y miles de cd entre llaves terminan rapido', () => {
    for (const command of [
      `bash -c {${','.repeat(20000)}`,
      `${'{cd a}'.repeat(200)}{bash -c "ls"}`,
      `${'{cd a}'.repeat(2000)}{bash -c "ls"}`,
    ]) {
      const inicio = performance.now();
      accesos(command);
      const duracion = performance.now() - inicio;
      assert.ok(duracion < 1000, `${command.length} caracteres: ${duracion} ms`);
    }
  });

  test('B9.1 C5: mas de 16 carpetas se informan', () => {
    ningunoFuera('{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}');
    unicoFuera('{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}{cd a}');
  });

  test('B9.1 C7: la cadena de cmd o PowerShell se arma solo en su lectura POSIX', () => {
    unicoFuera('powershell -c "{cd,}"');
    unicoFuera('cmd //c "{cd,}"');
    for (const dialecto of ['cmd', 'powershell']) {
      const [segmento] = leerSegmentos('a{b,c}', dialecto).segmentos;
      assert.ok(segmento.palabras.every((palabra) => !palabra.llaves), dialecto);
    }
  });
});

describe('Observador Unix: hora de inicio desde /proc', () => {
  fijarPidPropio();
  const RUTA_PS_FALSO = fileURLToPath(new URL('./pruebas/ps-falso.mjs', import.meta.url));
  const TIME_ORIGIN_MS = 1_800_000_000_000;
  const RAIZ = 9_080_100;
  const CAMPOS_3_A_21 = ['S', '1', '1', '1', '0', '-1', '4194560', '0', '0', '0', '0', '1', '2', '0', '0', '20', '0', '1', '0'];

  // Linea de /proc/<pid>/stat: el starttime es el campo 22, justo despues del campo 21.
  const statTexto = (pid, comm, starttime) =>
    `${pid} (${comm}) ${CAMPOS_3_A_21.join(' ')} ${starttime} 1000 200 18446744073709551615\n`;
  const filaPs = (pid, ppid, nombre, comando, etimes) => `${pid} ${ppid} ${etimes} ${nombre} ${comando}`;
  const dormirMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const resumen = (lista) => lista.map((p) => [p.pid, p.ppid, p.nombre, p.comando, p.inicioMs]);

  function crearEntorno({ clkTck = '100', ticksPropios = 123456, conSelf = true, conUptime = true, uptime, ahoraMs = TIME_ORIGIN_MS, recolector } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-observador-unix-'));
    const procRaiz = path.join(dir, 'proc');
    fs.mkdirSync(path.join(procRaiz, 'self'), { recursive: true });
    if (conSelf) fs.writeFileSync(path.join(procRaiz, 'self', 'stat'), statTexto(1, 'node', ticksPropios));
    if (conUptime) {
      let textoUptime = uptime;
      if (textoUptime === undefined) {
        const tickMs = tickMsDeClkTck(String(clkTck ?? ''));
        const seg = tickMs !== null ? ((ticksPropios * tickMs) / 1000).toFixed(2) : '0.00';
        textoUptime = `${seg} 0.00\n`;
      }
      fs.writeFileSync(path.join(procRaiz, 'uptime'), textoUptime);
    }
    const cfg = { procRaiz, ps: RUTA_PS_FALSO, clkTck, recolector };
    if (ahoraMs !== 'omitir') cfg.ahoraMs = ahoraMs;
    const config = path.join(dir, 'config.json');
    fs.writeFileSync(config, JSON.stringify(cfg));
    return {
      dir,
      procRaiz,
      config,
      trigger: path.join(dir, 'disparo'),
      stat(pid, texto) {
        fs.mkdirSync(path.join(procRaiz, String(pid)), { recursive: true });
        fs.writeFileSync(path.join(procRaiz, String(pid), 'stat'), texto);
      },
      marcar(pid) {
        fs.writeFileSync(path.join(procRaiz, String(pid), 'environ'), 'MARCA_DE_PRUEBA=1\0');
      },
      salidaPs(n, filas) {
        fs.writeFileSync(path.join(dir, `ps-salida-${n}.txt`), `${filas.join('\n')}\n`);
      },
      carpetaStat(pid) {
        fs.mkdirSync(path.join(procRaiz, String(pid), 'stat'), { recursive: true });
      },
      borrar() {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      },
    };
  }

  // Lanza el script como lo lanza resolverComandoObservadorProcesos en Unix.
  function lanzarObservador(entorno, { pollMs = 150, sinVariable = false, precarga = null } = {}) {
    const env = { ...process.env };
    if (sinVariable) delete env.CICLO_OBSERVADOR_UNIX_PRUEBA;
    else env.CICLO_OBSERVADOR_UNIX_PRUEBA = entorno.config;
    const args = precarga
      ? ['-r', precarga, '-e', scriptObservadorUnix(), entorno.trigger, String(pollMs), 'MARCA_DE_PRUEBA']
      : ['-e', scriptObservadorUnix(), entorno.trigger, String(pollMs), 'MARCA_DE_PRUEBA'];
    const child = spawn(process.execPath, args, {
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const pasadas = [];
    let final = null;
    let buffer = '';
    let stderr = '';
    let cerrado = false;
    let codigo = null;
    let avisos = [];
    const despertar = () => {
      const pendientes = avisos;
      avisos = [];
      for (const aviso of pendientes) aviso();
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let corte;
      while ((corte = buffer.indexOf('\n')) !== -1) {
        const linea = buffer.slice(0, corte).replace(/\r$/, '');
        buffer = buffer.slice(corte + 1);
        if (!linea.trim()) continue;
        if (linea.startsWith('FINAL ')) final = JSON.parse(linea.slice(6));
        else pasadas.push(JSON.parse(linea));
      }
      despertar();
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', (c) => {
      cerrado = true;
      codigo = c;
      despertar();
    });
    const esperar = (condicion) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`el observador no respondio: ${stderr}`)), 20000);
        const revisar = () => {
          if (condicion()) {
            clearTimeout(timer);
            resolve();
          } else if (cerrado) {
            clearTimeout(timer);
            reject(new Error(`el observador termino antes de lo esperado: ${stderr}`));
          } else {
            avisos.push(revisar);
          }
        };
        revisar();
      });
    return {
      esperarPasadas: (n) => esperar(() => pasadas.length >= n),
      async finalizar() {
        fs.writeFileSync(entorno.trigger, 'fin');
        await esperar(() => cerrado);
        return { pasadas: [...pasadas], final, codigo, stderr };
      },
      cerrar() {
        if (!cerrado) child.kill('SIGKILL');
      },
    };
  }

  async function conEntorno(opciones, cuerpo) {
    const entorno = crearEntorno(opciones);
    const lanzados = [];
    const lanzar = (o) => {
      const obs = lanzarObservador(entorno, o);
      lanzados.push(obs);
      return obs;
    };
    try {
      await cuerpo(entorno, lanzar);
    } finally {
      for (const obs of lanzados) obs.cerrar();
      entorno.borrar();
    }
  }

  async function correr(lanzar, { pasadas = 2, pollMs = 150 } = {}) {
    const obs = lanzar({ pollMs });
    await obs.esperarPasadas(pasadas);
    return obs.finalizar();
  }

  const elegir = (vistos, finales, hastaMs) =>
    elegirProcesosACerrar({ vistos, finales, raizPid: RAIZ, desdeMs: 0, hastaMs, repo: 'C:/repo' });

  test('starttimeDeStat saca el campo 22 de una linea real y de los comm raros', () => {
    const real =
      '4242 (bash) S 4000 4242 4242 34816 4242 4194304 1500 6000 0 0 3 2 1 0 20 0 1 0 987654 12345678 900 18446744073709551615 1 1 0\n';
    assert.equal(starttimeDeStat(real), 987654);
    assert.equal(starttimeDeStat(statTexto(7, 'a b', 111)), 111);
    assert.equal(starttimeDeStat(statTexto(7, 'a) b', 222)), 222);
    assert.equal(starttimeDeStat(statTexto(7, '(', 333)), 333);
    assert.equal(starttimeDeStat(statTexto(7, 'x', 0)), 0);
    assert.equal(
      starttimeDeStat('7 (x)      S 1 1 1 0 -1 4194560 0 0 0 0 1 2 0 0 20 0 1 0    444   1000 200\n'),
      444,
    );
  });

  test('starttimeDeStat da null sin ), con pocos campos o con un starttime que no es entero no negativo', () => {
    const sinStarttime = `7 (x) ${CAMPOS_3_A_21.join(' ')}\n`;
    assert.equal(starttimeDeStat('7 x S 1 1 1 0 -1 4194560 0 0 0 0 1 2 0 0 20 0 1 0 555 1\n'), null);
    assert.equal(starttimeDeStat(sinStarttime), null);
    assert.equal(starttimeDeStat('7 (x)\n'), null);
    assert.equal(starttimeDeStat(''), null);
    assert.equal(starttimeDeStat(undefined), null);
    for (const malo of ['abc', '-5', '1.5', '12a', '1e3', '+5', '0x10', '99999999999999999999']) {
      assert.equal(starttimeDeStat(statTexto(7, 'x', malo)), null, `starttime ${JSON.stringify(malo)}`);
    }
  });

  test('tickMsDeClkTck devuelve 1000 / n solo para un entero positivo', () => {
    assert.equal(tickMsDeClkTck('100\n'), 10);
    assert.equal(tickMsDeClkTck('250'), 4);
    assert.equal(tickMsDeClkTck('  100  \n'), 10);
    assert.equal(tickMsDeClkTck('1000'), 1);
    for (const malo of [
      '0',
      '-100',
      'abc',
      '',
      '  ',
      '1.5',
      '100 200',
      '100abc',
      '1e2',
      '+100',
      '0x64',
      '99999999999999999999',
      null,
      undefined,
      100,
    ]) {
      assert.equal(tickMsDeClkTck(malo), null, `CLK_TCK ${JSON.stringify(malo)}`);
    }
  });

  test('bootMsDesdeUptime e inicioMsDesdeTicks dan los numeros calculados a mano', () => {
    assert.equal(bootMsDesdeUptime(2_000_000_000_000, '12345.67 999.00\n'), 1_999_987_654_330);
    assert.equal(bootMsDesdeUptime(1_800_000_000_000, '1234.56 0\n'), 1_799_998_765_440);
    assert.equal(bootMsDesdeUptime(1_800_000_000_000, '2400.00 0\n'), 1_799_997_600_000);
    assert.equal(inicioMsDesdeTicks(0, 1000, 10), 1010);
    assert.equal(inicioMsDesdeTicks(200000, 1_799_998_765_440, 10), 1_800_000_765_450);
    assert.equal(inicioMsDesdeTicks(700000, 1_799_997_600_000, 4), 1_800_000_400_004);
  });

  test('el script incrusta el mismo texto de las funciones puras', () => {
    const script = scriptObservadorUnix();
    for (const funcion of [starttimeDeStat, tickMsDeClkTck, bootMsDesdeUptime, inicioMsDesdeTicks]) {
      assert.ok(script.includes(funcion.toString()), funcion.name);
    }
  });

  test('B5.1 C1: bootMsDesdeUptime acepta enteros y hasta dos decimales y rechaza textos invalidos', () => {
    assert.equal(bootMsDesdeUptime(2_000_000_000_000, '12345.67 999.00\n'), 1_999_987_654_330);
    assert.equal(bootMsDesdeUptime(1_000, '0.01 0'), 990);
    assert.equal(bootMsDesdeUptime(5_000, '3 1'), 2_000);
    assert.equal(bootMsDesdeUptime(5_000, '1.5 0'), 3_500);
    assert.equal(bootMsDesdeUptime(10_000, '  2.00 0\n'), 8_000);
    assert.equal(bootMsDesdeUptime(10_000, '2.00\t3'), 8_000);
    assert.equal(bootMsDesdeUptime(1_000, '0.29 0'), 710);
    for (const malo of ['', '   \n', 'abc', '-1.00 2', '1.234 5', '1.ab 0', '3. 1', '1e3 5', null, undefined, 123]) {
      assert.equal(bootMsDesdeUptime(5_000, malo), null, `uptime ${JSON.stringify(malo)}`);
    }
  });

  test('B5.3 C1: bootMsDesdeUptime respeta el limite de Number.isSafeInteger del uptime en ms', () => {
    assert.equal(bootMsDesdeUptime(9_007_199_254_740_991, '9007199254740.99 0\n'), 1);
    assert.equal(bootMsDesdeUptime(9_007_199_254_740_991, '9007199254741.00 0\n'), null);
    assert.equal(bootMsDesdeUptime(9_007_199_254_740_991, '9'.repeat(310) + ' 0\n'), null);
  });

  test('B5.1 C5: limites exactos de Number.isSafeInteger en starttimeDeStat y tickMsDeClkTck', () => {
    assert.equal(starttimeDeStat(statTexto(7, 'x', '9007199254740991')), 9007199254740991);
    assert.equal(starttimeDeStat(statTexto(7, 'x', '9007199254740992')), null);
    assert.equal(tickMsDeClkTck('9007199254740991'), 1.1102230246251567e-13);
    assert.equal(tickMsDeClkTck('9007199254740992'), null);
  });

  test('B5.1 C2: el reloj sale de /proc/uptime y Date.now una sola vez, ignorando /proc/self/stat', async () => {
    await conEntorno(
      { clkTck: '100', ticksPropios: 1, conSelf: true, uptime: '1234.56 0\n' },
      async (entorno, lanzar) => {
        const pid = 9_091_001;
        entorno.stat(pid, statTexto(pid, 'node', 200000));
        entorno.salidaPs(1, [filaPs(pid, 1, 'node', 'node a.js', 5)]);
        const obs = lanzar({ pollMs: 500 });
        await obs.esperarPasadas(1);
        fs.writeFileSync(path.join(entorno.procRaiz, 'uptime'), '9999.00 0\n');
        await obs.esperarPasadas(2);
        const res = await obs.finalizar();
        assert.deepEqual(resumen(res.pasadas[0]), [[pid, 1, 'node', 'node a.js', 1_800_000_765_450]]);
        assert.deepEqual(resumen(res.pasadas[1]), [[pid, 1, 'node', 'node a.js', 1_800_000_765_450]]);
        assert.deepEqual(resumen(res.final), [[pid, 1, 'node', 'node a.js', 1_800_000_765_450]]);
      },
    );

    await conEntorno(
      { clkTck: '100', ticksPropios: 1, conSelf: true, uptime: '50.00 0\n', ahoraMs: 'omitir' },
      async (entorno, lanzar) => {
        const pid = 9_091_002;
        entorno.stat(pid, statTexto(pid, 'node', 5000));
        entorno.salidaPs(1, [filaPs(pid, 1, 'node', 'node a.js', 99999)]);
        const antes = Date.now();
        const res = await correr(lanzar, { pasadas: 1 });
        const despues = Date.now();
        const p = res.final[0];
        assert.ok(p.inicioMs >= antes && p.inicioMs <= despues + 10, `${antes} ${p.inicioMs} ${despues}`);
      },
    );
  });

  test('B5.1 C2: la hora se toma despues de leer /proc/uptime', async () => {
    await conEntorno(
      { clkTck: '100', uptime: '100.00 0\n', ahoraMs: 'omitir' },
      async (entorno, lanzar) => {
        const pid = 9_091_003;
        entorno.stat(pid, statTexto(pid, 'node', 9999));
        entorno.salidaPs(1, [filaPs(pid, 1, 'node', 'node a.js', 99999)]);
        const precarga = path.join(entorno.dir, 'precarga-orden.cjs');
        fs.writeFileSync(
          precarga,
          [
            "const fs = require('node:fs');",
            'const origRead = fs.readFileSync;',
            'const origNow = Date.now;',
            'const t0 = origNow();',
            'let salto = 0;',
            'Date.now = () => 1_800_000_000_000 + salto + (origNow() - t0);',
            'fs.readFileSync = function (ruta, ...resto) {',
            "  if (typeof ruta === 'string' && ruta.endsWith('/uptime')) salto = 5000;",
            '  return origRead.call(this, ruta, ...resto);',
            '};',
          ].join('\n'),
        );
        const obs = lanzar({ pollMs: 150, precarga });
        await obs.esperarPasadas(1);
        const res = await obs.finalizar();
        const p = res.final[0];
        assert.ok(p.inicioMs >= 1_800_000_005_000 && p.inicioMs < 1_800_000_009_000, `${p.inicioMs}`);
      },
    );
  });

  test('B5.1 C2: sin variable de prueba lee /proc/uptime y toma Date.now', async () => {
    await conEntorno({ clkTck: '100' }, async (entorno, lanzar) => {
      const precarga = path.join(entorno.dir, 'precarga-prod.cjs');
      const lineaStat = statTexto(501, 'node', 5000);
      const lineaPs = filaPs(501, 1, 'node', 'node a.js', 99999);
      fs.writeFileSync(
        precarga,
        [
          "const fs = require('node:fs');",
          "const cp = require('node:child_process');",
          'const origRead = fs.readFileSync;',
          'const origExec = cp.execFileSync;',
          'fs.readFileSync = function (ruta, ...resto) {',
          "  if (ruta === '/proc/uptime') return '50.00 0\\n';",
          `  if (ruta === '/proc/501/stat') return ${JSON.stringify(lineaStat)};`,
          '  return origRead.call(this, ruta, ...resto);',
          '};',
          'cp.execFileSync = function (cmd, args, ...resto) {',
          "  if (cmd === 'getconf' && args?.[0] === 'CLK_TCK') return '100\\n';",
          `  if (cmd === 'ps') return ${JSON.stringify(lineaPs + '\n')};`,
          '  return origExec.call(this, cmd, args, ...resto);',
          '};',
        ].join('\n'),
      );
      const antes = Date.now();
      const obs = lanzar({ pollMs: 150, sinVariable: true, precarga });
      await obs.esperarPasadas(1);
      const res = await obs.finalizar();
      const despues = Date.now();
      assert.equal(res.final.length, 1);
      const p = res.final[0];
      assert.equal(p.pid, 501);
      assert.ok(p.inicioMs >= antes && p.inicioMs <= despues + 10, `${antes} ${p.inicioMs} ${despues}`);
    });
  });

  test('B5.1 C3: proceso nacido 40 ms antes de desde no se cierra y uno nacido 1 tick despues si', async () => {
    await conEntorno(
      { clkTck: '100', uptime: '1000.00 0\n', ahoraMs: 1_800_000_000_000, recolector: 1 },
      async (entorno, lanzar) => {
        const antesPid = 9_092_001;
        const despuesPid = 9_092_002;
        const desdeMs = 1_800_000_000_000;
        const hastaMs = 1_800_000_005_000;
        entorno.stat(antesPid, statTexto(antesPid, 'node', 99996));
        entorno.stat(despuesPid, statTexto(despuesPid, 'node', 100001));
        entorno.marcar(antesPid);
        entorno.marcar(despuesPid);
        entorno.salidaPs(1, [
          filaPs(antesPid, 1, 'node', 'node C:/repo/antes.js', 0),
          filaPs(despuesPid, 1, 'node', 'node C:/repo/despues.js', 0),
        ]);
        const res = await correr(lanzar, { pasadas: 1 });
        const procAntes = res.final.find((p) => p.pid === antesPid);
        const procDespues = res.final.find((p) => p.pid === despuesPid);
        assert.equal(procAntes.inicioMs, 1_799_999_999_970);
        assert.ok(procAntes.inicioMs < desdeMs);
        assert.equal(procDespues.inicioMs, 1_800_000_000_020);
        assert.ok(procDespues.inicioMs >= desdeMs);
        const elegidos = elegirProcesosACerrar({
          vistos: res.pasadas[0],
          finales: res.final,
          raizPid: RAIZ,
          desdeMs,
          hastaMs,
          repo: 'C:/repo',
        });
        assert.deepEqual(
          elegidos.map((p) => [p.pid, p.regla]),
          [[despuesPid, 'huerfano']],
        );
      },
    );
  });

  for (const [nombre, opciones] of [
    ['sin /proc/uptime', { clkTck: '100', conUptime: false }],
    ['con uptime ilegible', { clkTck: '100', uptime: 'basura 0\n' }],
    ['con uptime negativo', { clkTck: '100', uptime: '-1.00 2\n' }],
    ['con uptime de tres decimales', { clkTck: '100', uptime: '1.234 5\n' }],
    ['con uptime de 310 digitos', { clkTck: '100', uptime: '9'.repeat(310) + ' 0\n' }],
  ]) {
    test(`B5.1 C4: ${nombre} usa etimes para todos los procesos`, async () => {
      await conEntorno(opciones, async (entorno, lanzar) => {
        const conStat = 9_093_001;
        const sinStat = 9_093_002;
        entorno.stat(conStat, statTexto(conStat, 'node', 200000));
        entorno.salidaPs(1, [
          filaPs(conStat, 1, 'node', 'node a.js', 5000),
          filaPs(sinStat, 1, 'node', 'node b.js', 7000),
        ]);
        const antes = Date.now();
        const res = await correr(lanzar, { pasadas: 2 });
        const despues = Date.now();
        for (const lista of [res.pasadas[0], res.pasadas[1], res.final]) {
          assert.deepEqual(
            lista.map((p) => p.pid),
            [conStat, sinStat],
          );
          const [a, b] = lista;
          assert.ok(a.inicioMs >= antes - 5_000_000 - 100 && a.inicioMs <= despues - 5_000_000 + 100, `${a.inicioMs}`);
          assert.ok(b.inicioMs >= antes - 7_000_000 - 100 && b.inicioMs <= despues - 7_000_000 + 100, `${b.inicioMs}`);
        }
      });
    });
  }

  test('C1/C2/C7: CLK_TCK 100, inicioMs = bootMs + (starttime + 1) * tickMs y no cambia entre pasadas', async () => {
    await conEntorno({ clkTck: '100\n', ticksPropios: 123456 }, async (entorno, lanzar) => {
      entorno.stat(9_070_001, statTexto(9_070_001, 'node', 200000));
      entorno.stat(9_070_002, statTexto(9_070_002, 'sleep', 300000));
      entorno.salidaPs(1, [
        filaPs(9_070_001, 1, 'node', 'node servidor.js --puerto 80', 5),
        filaPs(9_070_002, 9_070_001, 'sleep', 'sleep 30', 99999),
      ]);
      entorno.salidaPs(2, [
        filaPs(9_070_001, 1, 'node', 'node servidor.js --puerto 80', 9),
        filaPs(9_070_002, 9_070_001, 'sleep', 'sleep 30', 1),
      ]);
      const res = await correr(lanzar, { pasadas: 2 });
      const esperado = [
        [9_070_001, 1, 'node', 'node servidor.js --puerto 80', 1_800_000_765_450],
        [9_070_002, 9_070_001, 'sleep', 'sleep 30', 1_800_001_765_450],
      ];
      assert.deepEqual(resumen(res.pasadas[0]), esperado);
      assert.deepEqual(resumen(res.pasadas[1]), esperado);
      assert.deepEqual(resumen(res.final), esperado);
      assert.equal(res.codigo, 0);
      for (const p of [...res.pasadas[0], ...res.pasadas[1], ...res.final]) assert.equal(typeof p.vistoMs, 'number');
    });
  });

  test('C1: bootMs se calcula una sola vez por observador, aunque uptime cambie entre pasadas', async () => {
    await conEntorno({ clkTck: '100', ticksPropios: 123456 }, async (entorno, lanzar) => {
      const pid = 9_070_010;
      entorno.stat(pid, statTexto(pid, 'node', 200000));
      entorno.salidaPs(1, [filaPs(pid, 1, 'node', 'node a.js', 5)]);
      const obs = lanzar({ pollMs: 500 });
      await obs.esperarPasadas(1);
      fs.writeFileSync(path.join(path.dirname(entorno.config), 'proc', 'uptime'), '9999.00 0\n');
      await obs.esperarPasadas(2);
      const res = await obs.finalizar();
      assert.deepEqual(resumen(res.pasadas[0]), [[pid, 1, 'node', 'node a.js', 1_800_000_765_450]]);
      assert.deepEqual(resumen(res.pasadas[1]), [[pid, 1, 'node', 'node a.js', 1_800_000_765_450]]);
      assert.deepEqual(resumen(res.final), [[pid, 1, 'node', 'node a.js', 1_800_000_765_450]]);
    });
  });

  test('C1/C7: CLK_TCK 250 usa tickMs 4', async () => {
    await conEntorno({ clkTck: '250', ticksPropios: 600000 }, async (entorno, lanzar) => {
      entorno.stat(9_070_003, statTexto(9_070_003, 'node', 700000));
      entorno.salidaPs(1, [filaPs(9_070_003, 1, 'node', 'node a.js', 12)]);
      const res = await correr(lanzar, { pasadas: 1 });
      assert.deepEqual(resumen(res.pasadas[0]), [[9_070_003, 1, 'node', 'node a.js', 1_800_000_400_004]]);
      assert.deepEqual(resumen(res.final), [[9_070_003, 1, 'node', 'node a.js', 1_800_000_400_004]]);
    });
  });

  test('C3: dos instancias del mismo PID a un tick de distancia no se funden', async () => {
    await conEntorno({ clkTck: '100' }, async (entorno, lanzar) => {
      const pid = 9_080_001;
      const hijo = 9_080_002;
      entorno.stat(pid, statTexto(pid, 'node', 300000));
      entorno.stat(hijo, statTexto(hijo, 'sleep', 300000));
      entorno.salidaPs(1, [filaPs(pid, RAIZ, 'node', 'node viejo.js', 50)]);
      entorno.salidaPs(2, [filaPs(pid, 1, 'node', 'node nuevo.js', 0), filaPs(hijo, pid, 'sleep', 'sleep 5', 0)]);
      const obs = lanzar({ pollMs: 500 });
      await obs.esperarPasadas(1);
      entorno.stat(pid, statTexto(pid, 'node', 300001));
      await obs.esperarPasadas(2);
      const res = await obs.finalizar();
      const vieja = res.pasadas[0].find((p) => p.pid === pid);
      const nueva = res.final.find((p) => p.pid === pid);
      assert.equal(vieja.inicioMs, 1_800_001_765_450);
      assert.equal(nueva.inicioMs, 1_800_001_765_460);
      const hijoFinal = res.final.find((p) => p.pid === hijo);
      assert.equal(hijoFinal.inicioMs, vieja.inicioMs);
      const vistos = res.pasadas.flat().map((p) => (p.pid === pid ? { ...p, vistoMs: hijoFinal.inicioMs + 5 } : p));
      const elegidos = elegir(vistos, res.final, nueva.inicioMs + 1000);
      assert.deepEqual(elegidos.map((p) => [p.pid, p.regla]), [[hijo, 'descendiente']]);
    });
  });

  test('C4: un padre visto vivo por ultima vez antes del nacimiento del hijo, en el mismo segundo, no enlaza', async () => {
    await conEntorno({ clkTck: '100' }, async (entorno, lanzar) => {
      const padre = 9_080_010;
      const hijo = 9_080_011;
      entorno.stat(padre, statTexto(padre, 'node', 400000));
      entorno.stat(hijo, statTexto(hijo, 'sleep', 400003));
      entorno.salidaPs(1, [filaPs(padre, RAIZ, 'node', 'node padre.js', 9)]);
      entorno.salidaPs(2, [filaPs(hijo, padre, 'sleep', 'sleep 5', 0)]);
      const res = await correr(lanzar, { pasadas: 2 });
      const hijoFinal = res.final.find((p) => p.pid === hijo);
      assert.equal(hijoFinal.inicioMs, 1_800_002_765_480);
      const hasta = hijoFinal.inicioMs + 1000;
      const conVisto = (vistoPadre) =>
        res.pasadas.flat().map((p) => (p.pid === padre ? { ...p, vistoMs: vistoPadre } : p));
      assert.deepEqual(elegir(conVisto(hijoFinal.inicioMs - 5), res.final, hasta), []);
      assert.deepEqual(
        elegir(conVisto(hijoFinal.inicioMs + 20), res.final, hasta).map((p) => [p.pid, p.regla]),
        [[hijo, 'descendiente']],
      );
    });
  });

  test('C4: una instancia nueva del PID del padre, nacida despues del hijo en el mismo segundo, no lo adopta', async () => {
    await conEntorno({ clkTck: '100' }, async (entorno, lanzar) => {
      const padre = 9_080_020;
      const hijo = 9_080_021;
      entorno.stat(padre, statTexto(padre, 'node', 500000));
      entorno.stat(hijo, statTexto(hijo, 'sleep', 500005));
      entorno.salidaPs(1, [filaPs(padre, RAIZ, 'node', 'node padre.js', 9)]);
      entorno.salidaPs(2, [filaPs(hijo, padre, 'sleep', 'sleep 5', 0), filaPs(padre, 1, 'node', 'node otro.js', 0)]);
      const obs = lanzar({ pollMs: 500 });
      await obs.esperarPasadas(1);
      entorno.stat(padre, statTexto(padre, 'node', 500006));
      await obs.esperarPasadas(2);
      const res = await obs.finalizar();
      const hijoFinal = res.final.find((p) => p.pid === hijo);
      const padreNuevo = res.final.find((p) => p.pid === padre);
      assert.equal(padreNuevo.inicioMs - hijoFinal.inicioMs, 10);
      const hasta = padreNuevo.inicioMs + 1000;
      const conVisto = (vistoPadreViejo) =>
        res.pasadas.flat().map((p) => (p.pid === padre ? { ...p, vistoMs: vistoPadreViejo } : p));
      assert.deepEqual(elegir(conVisto(hijoFinal.inicioMs - 5), res.final, hasta), []);
      assert.deepEqual(
        elegir(conVisto(hijoFinal.inicioMs + 20), res.final, hasta).map((p) => [p.pid, p.regla]),
        [[hijo, 'descendiente']],
      );
    });
  });

  test('C5: comm raros se leen bien y un stat sin starttime valido saca al proceso de la lista', async () => {
    await conEntorno({ clkTck: '100', ticksPropios: 123456 }, async (entorno, lanzar) => {
      const base = 9_081_000;
      entorno.stat(base + 1, statTexto(base + 1, 'a b', 600001));
      entorno.stat(base + 2, statTexto(base + 2, 'a) b', 600002));
      entorno.stat(base + 3, statTexto(base + 3, '(', 600003));
      entorno.stat(base + 4, `${base + 4} (x)      ${CAMPOS_3_A_21.join(' ')}   600004   1000 200\n`);
      entorno.stat(base + 5, `${base + 5} node ${CAMPOS_3_A_21.join(' ')} 600005 1000\n`);
      entorno.stat(base + 6, `${base + 6} (node) ${CAMPOS_3_A_21.join(' ')}\n`);
      entorno.stat(base + 7, statTexto(base + 7, 'node', 'abc'));
      entorno.stat(base + 8, statTexto(base + 8, 'node', '-5'));
      entorno.carpetaStat(base + 10);
      const filas = [];
      for (let i = 1; i <= 10; i += 1) filas.push(filaPs(base + i, 1, 'node', `node proceso${i}.js`, 3));
      entorno.salidaPs(1, filas);
      const res = await correr(lanzar, { pasadas: 1 });
      const esperado = [
        [base + 1, 1, 'node', 'node proceso1.js', 1_800_004_765_460],
        [base + 2, 1, 'node', 'node proceso2.js', 1_800_004_765_470],
        [base + 3, 1, 'node', 'node proceso3.js', 1_800_004_765_480],
        [base + 4, 1, 'node', 'node proceso4.js', 1_800_004_765_490],
      ];
      assert.deepEqual(resumen(res.pasadas[0]), esperado);
      assert.deepEqual(resumen(res.final), esperado);
    });
  });

  test('C6: un PID cuyo stat falla en una pasada no entra en esa lista ni recibe la hora de etimes', async () => {
    await conEntorno({ clkTck: '100', ticksPropios: 123456 }, async (entorno, lanzar) => {
      const pid = 9_082_001;
      const otro = 9_082_002;
      entorno.stat(pid, statTexto(pid, 'node', 200000));
      entorno.stat(otro, statTexto(otro, 'node', 200000));
      entorno.salidaPs(1, [filaPs(pid, 1, 'node', 'node a.js', 5), filaPs(otro, 1, 'node', 'node b.js', 5)]);
      const obs = lanzar({ pollMs: 500 });
      await obs.esperarPasadas(1);
      fs.rmSync(path.join(path.dirname(entorno.config), 'proc', String(pid)), { recursive: true, force: true });
      await obs.esperarPasadas(2);
      const res = await obs.finalizar();
      assert.deepEqual(res.pasadas[0].map((p) => p.pid), [pid, otro]);
      assert.deepEqual(res.pasadas[1].map((p) => p.pid), [otro]);
      assert.deepEqual(res.final.map((p) => p.pid), [otro]);
      assert.equal(res.pasadas[1][0].inicioMs, 1_800_000_765_450);
    });
  });

  const casosSinProc = [
    ['sin /proc/uptime', { clkTck: '100', conUptime: false }],
    ['getconf que falla', { clkTck: null }],
    ['CLK_TCK 0', { clkTck: '0' }],
    ['CLK_TCK -100', { clkTck: '-100' }],
    ['CLK_TCK abc', { clkTck: 'abc' }],
    ['CLK_TCK vacio', { clkTck: '' }],
    ['CLK_TCK 1.5', { clkTck: '1.5' }],
  ];
  for (const [nombre, opciones] of casosSinProc) {
    test(`C6: ${nombre} deja al observador en modo etimes en todas sus pasadas`, async () => {
      await conEntorno(opciones, async (entorno, lanzar) => {
        const conStat = 9_083_001;
        const sinStat = 9_083_002;
        entorno.stat(conStat, statTexto(conStat, 'node', 200000));
        entorno.salidaPs(1, [filaPs(conStat, 1, 'node', 'node a.js', 5000), filaPs(sinStat, 1, 'node', 'node b.js', 7000)]);
        const antes = Date.now();
        const res = await correr(lanzar, { pasadas: 2 });
        const despues = Date.now();
        for (const lista of [res.pasadas[0], res.pasadas[1], res.final]) {
          assert.deepEqual(lista.map((p) => p.pid), [conStat, sinStat]);
          const [a, b] = lista;
          // Tolerancia por la resolucion del reloj entre procesos.
          assert.ok(a.inicioMs >= antes - 5_000_000 - 100 && a.inicioMs <= despues - 5_000_000 + 100, `${a.inicioMs}`);
          assert.ok(b.inicioMs >= antes - 7_000_000 - 100 && b.inicioMs <= despues - 7_000_000 + 100, `${b.inicioMs}`);
        }
      });
    });
  }

  test('C6: un uptime ilegible deja al observador en modo etimes', async () => {
    await conEntorno({ clkTck: '100', uptime: 'basura\n' }, async (entorno, lanzar) => {
      const pid = 9_083_010;
      entorno.stat(pid, statTexto(pid, 'node', 200000));
      entorno.salidaPs(1, [filaPs(pid, 1, 'node', 'node a.js', 4000)]);
      const antes = Date.now();
      const res = await correr(lanzar, { pasadas: 1 });
      const despues = Date.now();
      const p = res.pasadas[0][0];
      assert.ok(p.inicioMs >= antes - 4_000_000 - 100 && p.inicioMs <= despues - 4_000_000 + 100, `${p.inicioMs}`);
    });
  });

  test('C7: sin la variable de prueba el script no usa el /proc ni el ps falsos', async () => {
    await conEntorno({ clkTck: '100' }, async (entorno, lanzar) => {
      const pid = 9_084_001;
      entorno.stat(pid, statTexto(pid, 'node', 200000));
      entorno.salidaPs(1, [filaPs(pid, 1, 'node', 'node falso.js', 5)]);
      const obs = lanzar({ pollMs: 150, sinVariable: true });
      await dormirMs(450);
      const res = await obs.finalizar();
      assert.equal(res.codigo, 0);
      const todos = [...res.pasadas.flat(), ...(res.final ?? [])];
      assert.equal(todos.some((p) => p.pid === pid), false);
    });
  });

  // Casos de la revision de Juan sobre el PR #36 (issue #40). El /proc falso usa
  // CLK_TCK 100 (tickMs 10) y ticksPropios = TIME_ORIGIN_MS / 10, asi bootMs = 0: un
  // proceso nacido en el milisegundo t lleva starttime = floor(t / 10) y el observador
  // le da inicioMs = (floor(t / 10) + 1) * 10, que nunca es menor que t. Las horas de
  // Juan son milisegundos de un reloj de ejemplo y se usan tal cual como esos t.
  // Los inicioMs del modo /proc salen del script real; los vistoMs y hastaMs se arman
  // a mano porque el script toma vistoMs de Date.now(). Los inicioMs de etimes se
  // arman a mano con ahora - etimes * 1000, como en la revision.
  const ticksJuan = (t) => Math.floor(t / 10);
  const entornoJuan = { clkTck: '100', ticksPropios: TIME_ORIGIN_MS / 10 };
  const conVistoMs = (lista, vistoMs) => lista.map((p) => ({ ...p, vistoMs }));
  const procesoEtimes = (pid, ppid, inicioMs, vistoMs) => ({
    pid,
    ppid,
    nombre: 'node',
    comando: 'node tarea.js',
    inicioMs,
    vistoMs,
  });
  const elegirJuan = ({ vistos, finales, raizPid, desdeMs, hastaMs }) =>
    elegirProcesosACerrar({ vistos, finales, raizPid, desdeMs, hastaMs, repo: 'C:/repo' }).map((p) => [p.pid, p.regla]);

  test('B3.2 bloqueante 3 caso A: el hijo de un PID reutilizado nacido tras hastaMs no se cierra, tampoco con etimes', async () => {
    // Raiz 500 (ppid = el script), nace en 13_000 y termina en 13_800; hastaMs = 13_805.
    // 500 se reutiliza en 13_815 (ppid 999) y en 13_820 lanza 600 (ppid 500); ese 500 ya
    // no esta vivo en la foto FINAL, tomada en 14_015. desdeMs = 13_000.
    await conEntorno(entornoJuan, async (entorno, lanzar) => {
      entorno.stat(500, statTexto(500, 'node', ticksJuan(13_000)));
      entorno.stat(600, statTexto(600, 'node', ticksJuan(13_820)));
      entorno.salidaPs(1, [filaPs(500, process.pid, 'node', 'node tarea.js', 0)]);
      entorno.salidaPs(2, [filaPs(600, 500, 'node', 'node tarea.js', 1)]);
      const res = await correr(lanzar, { pasadas: 1 });
      assert.deepEqual(resumen(res.pasadas[0]), [[500, process.pid, 'node', 'node tarea.js', 13_010]]);
      assert.deepEqual(resumen(res.final), [[600, 500, 'node', 'node tarea.js', 13_830]]);
      const hastaMs = 13_805;
      const datos = { raizPid: 500, desdeMs: 13_000, hastaMs };
      const vistosProc = conVistoMs(res.pasadas[0], 13_700);
      assert.ok(res.final[0].inicioMs > hastaMs);
      assert.deepEqual(elegirJuan({ vistos: vistosProc, finales: res.final, ...datos }), []);

      // etimes = 14 - 13 = 1 en ahora = 14_015, o sea inicioMs = 13_015 <= hastaMs. No se
      // cierra porque nacio antes que la raiz verdadera (13_700).
      const vistosEtimes = [procesoEtimes(500, process.pid, 13_700, 13_700)];
      const finalesEtimes = [procesoEtimes(600, 500, 14_015 - 1000, 14_015)];
      assert.ok(finalesEtimes[0].inicioMs <= hastaMs);
      assert.deepEqual(elegirJuan({ vistos: vistosEtimes, finales: finalesEtimes, ...datos }), []);
    });
  });

  test('B3.2 bloqueante 3, contra vistoMs: el hijo del PID reutilizado de un padre muerto no se cierra, con etimes si', async () => {
    // Raiz 100 (ya terminada), desdeMs = 10_000 y hastaMs = 20_000, despues de todos los
    // nacimientos. El padre 500 (ppid 100) nace en 12_500, se ve vivo por ultima vez en
    // 13_050 y muere en 13_100. 500 se reutiliza y crea 600 (ppid 500) en 13_900; ese 500
    // no sale en la foto FINAL, tomada en 14_020.
    await conEntorno(entornoJuan, async (entorno, lanzar) => {
      entorno.stat(500, statTexto(500, 'node', ticksJuan(12_500)));
      entorno.stat(600, statTexto(600, 'node', ticksJuan(13_900)));
      entorno.salidaPs(1, [filaPs(500, 100, 'node', 'node tarea.js', 0)]);
      entorno.salidaPs(2, [filaPs(600, 500, 'node', 'node tarea.js', 0)]);
      const res = await correr(lanzar, { pasadas: 1 });
      assert.deepEqual(resumen(res.pasadas[0]), [[500, 100, 'node', 'node tarea.js', 12_510]]);
      assert.deepEqual(resumen(res.final), [[600, 500, 'node', 'node tarea.js', 13_910]]);
      const vistoPadre = 13_050;
      const datos = { raizPid: 100, desdeMs: 10_000, hastaMs: 20_000 };
      assert.ok(res.final[0].inicioMs > vistoPadre);
      assert.deepEqual(elegirJuan({ vistos: conVistoMs(res.pasadas[0], vistoPadre), finales: res.final, ...datos }), []);

      // Antes: 600 llegaba con inicioMs = 13_025 <= vistoMs (13_050) del padre muerto, y el
      // padre visto en 13_050 con etimes 1 daba 12_050.
      const vistosEtimes = [procesoEtimes(500, 100, 12_050, vistoPadre)];
      const finalesEtimes = [procesoEtimes(600, 500, 13_025, 14_020)];
      assert.ok(finalesEtimes[0].inicioMs <= vistoPadre);
      assert.deepEqual(elegirJuan({ vistos: vistosEtimes, finales: finalesEtimes, ...datos }), [[600, 'descendiente']]);
    });
  });

  test('B3.2 bloqueante 3 caso B: dos instancias del PID 500 no se funden y no se cierra el hijo ajeno, con etimes si', async () => {
    // Raiz 100 (padre de A), desdeMs = 10_000 y hastaMs = 20_000. A (pid 500, ppid 100)
    // nace en 10_100, se ve en la pasada 1 (vistoMs 10_495) y muere en 10_550. A_ajeno
    // (pid 500, ppid 999) nace en 10_700 y crea H_ajeno (pid 600, ppid 500) en 12_000.
    // La foto FINAL se toma en 16_500.
    await conEntorno(entornoJuan, async (entorno, lanzar) => {
      entorno.stat(500, statTexto(500, 'node', ticksJuan(10_100)));
      entorno.stat(600, statTexto(600, 'node', ticksJuan(12_000)));
      entorno.salidaPs(1, [filaPs(500, 100, 'node', 'node tarea.js', 0)]);
      entorno.salidaPs(2, [
        filaPs(500, 999, 'node', 'node tarea.js', 6),
        filaPs(600, 500, 'node', 'node tarea.js', 4),
      ]);
      const obs = lanzar({ pollMs: 500 });
      await obs.esperarPasadas(1);
      entorno.stat(500, statTexto(500, 'node', ticksJuan(10_700)));
      await obs.esperarPasadas(2);
      const res = await obs.finalizar();
      assert.deepEqual(resumen(res.pasadas[0]), [[500, 100, 'node', 'node tarea.js', 10_110]]);
      assert.deepEqual(resumen(res.final), [
        [500, 999, 'node', 'node tarea.js', 10_710],
        [600, 500, 'node', 'node tarea.js', 12_010],
      ]);
      assert.notEqual(res.pasadas[0][0].inicioMs, res.final[0].inicioMs);
      const datos = { raizPid: 100, desdeMs: 10_000, hastaMs: 20_000 };
      assert.deepEqual(elegirJuan({ vistos: conVistoMs(res.pasadas[0], 10_495), finales: res.final, ...datos }), []);

      // Antes: A y A_ajeno recibian inicioMs = 10_500 (A en ahora = 10_500 con etimes 0 y
      // A_ajeno en ahora = 16_500 con etimes 6), asi que eran la misma instancia: se
      // quedaba el ppid 100 de A y su vistoMs subia a +Infinity.
      const vistosEtimes = [procesoEtimes(500, 100, 10_500, 10_495)];
      const finalesEtimes = [procesoEtimes(500, 999, 10_500, 16_500), procesoEtimes(600, 500, 16_500 - 4000, 16_500)];
      assert.deepEqual(elegirJuan({ vistos: vistosEtimes, finales: finalesEtimes, ...datos }), [[600, 'descendiente']]);
    });
  });

  test('B3.2 detalle 2: un proceso visto en dos pasadas conserva su inicioMs y su descendiente se cierra; con etimes no', async () => {
    // Raiz 100 (padre de 500), desdeMs = 10_000 y hastaMs = 20_000. El proceso 500 (ppid
    // 100) nace en 10_100 y sigue vivo; se ve en una pasada con ahora = 10_510 (vistoMs
    // 10_505) y en otra con ahora = 13_502 (vistoMs 13_498). Su hijo legitimo 600 nace en
    // 12_000. Los dos siguen vivos en la foto FINAL.
    await conEntorno(entornoJuan, async (entorno, lanzar) => {
      entorno.stat(500, statTexto(500, 'node', ticksJuan(10_100)));
      entorno.stat(600, statTexto(600, 'node', ticksJuan(12_000)));
      entorno.salidaPs(1, [filaPs(500, 100, 'node', 'node tarea.js', 0)]);
      entorno.salidaPs(2, [filaPs(500, 100, 'node', 'node tarea.js', 3), filaPs(600, 500, 'node', 'node tarea.js', 1)]);
      const res = await correr(lanzar, { pasadas: 2 });
      assert.deepEqual(resumen(res.pasadas[0]), [[500, 100, 'node', 'node tarea.js', 10_110]]);
      assert.deepEqual(resumen(res.pasadas[1]), [
        [500, 100, 'node', 'node tarea.js', 10_110],
        [600, 500, 'node', 'node tarea.js', 12_010],
      ]);
      assert.deepEqual(resumen(res.final), resumen(res.pasadas[1]));
      const datos = { raizPid: 100, desdeMs: 10_000, hastaMs: 20_000 };
      const vistos = [...conVistoMs(res.pasadas[0], 10_505), ...conVistoMs(res.pasadas[1], 13_498)];
      assert.deepEqual(elegirJuan({ vistos, finales: res.final, ...datos }), [
        [500, 'descendiente'],
        [600, 'descendiente'],
      ]);

      // Antes: la pasada 1 daba inicioMs = 10_510 (etimes 0) y la 2 daba 10_502 (etimes 3),
      // dos claves distintas. instanciaMasNueva(600) elegia 10_510 con el vistoMs viejo
      // 10_505 y 600 quedaba sin cerrar. 600 nace en 12_000 y en ahora = 13_502 su etimes
      // es 1, o sea inicioMs 12_502.
      const vistosEtimes = [procesoEtimes(500, 100, 10_510, 10_505), procesoEtimes(500, 100, 10_502, 13_498)];
      const finalesEtimes = [procesoEtimes(500, 100, 10_502, 13_502), procesoEtimes(600, 500, 13_502 - 1000, 13_502)];
      assert.deepEqual(elegirJuan({ vistos: vistosEtimes, finales: finalesEtimes, ...datos }), [[500, 'descendiente']]);
    });
  });
});


describe('V67: veredicto con barras invertidas sin escapar', () => {
  test('V67: veredicto APROBADO con \\d en un hallazgo no bloqueante aprueba sin reintentar', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const escenarioOpencode = path.join(env.raiz, 'opencode-v67.json');
    const texto = `{
  "veredicto": "APROBADO",
  "criterios": [
    { "id": "C1", "cumple": true, "evidencia": "ok" },
    { "id": "C2", "cumple": true, "evidencia": "ok" },
    { "id": "C3", "cumple": true, "evidencia": "ok" }
  ],
  "hallazgos": [
    { "archivo": "src/app.js", "criterio": "C1", "bloqueante": false, "descripcion": "detalle con \\d roto" }
  ],
  "resumen": "listo"
}`;
    fs.writeFileSync(
      escenarioOpencode,
      JSON.stringify([pasoOpencodeImpl(), pasoOpencodeVerif(null, { texto })], null, 2),
      'utf8',
    );
    const res = ejecutarCiclo(env.bloque, env.escenario, {
      CICLO_OPENCODE: RUTA_OPENCODE_FALSO,
      OPENCODE_FALSO_ESCENARIO: escenarioOpencode,
    });
    const llamadasOpencode = leerJsonl(`${escenarioOpencode}.llamadas.jsonl`);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.codigo, 'OK');
    assert.equal(res.resultado.correcciones, 0);
    assert.equal(llamadasOpencode.length, 2);
    assert.equal(res.resultado.detalles.length, 1);
    assert.equal(res.resultado.detalles[0].descripcion, 'detalle con \\d roto');
  });

  test('V67: un veredicto que sigue roto después de reparar escala VEREDICTO_INVALIDO tras el reintento', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const escenarioOpencode = path.join(env.raiz, 'opencode-v67.json');
    const roto = (descripcion) =>
      `{"veredicto":"CAMBIOS","criterios":[{"id":"C1","cumple":false,"evidencia":"falla"}] "hallazgos":[{"archivo":"src/app.js","criterio":"C1","bloqueante":true,"descripcion":"${descripcion}"}]} {"archivo":"src/app.js","criterio":"C1","bloqueante":true,"descripcion":"suelto"}`;
    fs.writeFileSync(
      escenarioOpencode,
      JSON.stringify(
        [
          pasoOpencodeImpl(),
          pasoOpencodeVerif(null, { session: 'ses-v0', texto: roto('falla \\d') }),
          pasoOpencodeVerif(null, { session: 'ses-v1', texto: roto('sigue roto \\d') }),
        ],
        null,
        2,
      ),
      'utf8',
    );
    const res = ejecutarCiclo(env.bloque, env.escenario, {
      CICLO_OPENCODE: RUTA_OPENCODE_FALSO,
      OPENCODE_FALSO_ESCENARIO: escenarioOpencode,
    });
    const llamadasOpencode = leerJsonl(`${escenarioOpencode}.llamadas.jsonl`);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VEREDICTO_INVALIDO');
    assert.equal(
      res.resultado.motivo,
      'el verificador no devolvio un veredicto valido: veredicto ausente o invalido',
    );
    assert.equal(llamadasOpencode.length, 3);
    assert.equal(valorFlag(llamadasOpencode[2].argv, '--session'), 'ses-v0');
  });
});
describe('V68: logs nuevos del verificador en salidas/ de la raiz', () => {
  test('V68 C1. verificacion.md trae la ruta absoluta de salidas/ del bloque con / y sin marcadores, tambien con pruebasVerificador null', (t) => {
    const env = crearEntorno(t, {
      bloqueNombre: '3-bloque con espacios y tildes áé',
      ciclo: cicloOpencode(),
      pasos: [],
    });
    const res = correrOpencode(env, {
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    const md = fs.readFileSync(path.join(env.bloque, 'verificacion.md'), 'utf8');
    const salidas = rutaConBarras(path.join(env.bloque, 'salidas'));
    assert.ok(salidas.includes('/salidas'));
    assert.ok(md.includes(`van en \`${salidas}\`, con ruta absoluta`));
    assert.ok(md.includes('nunca en otra carpeta del repositorio, tampoco en su raíz'));
    assert.equal(md.includes('{{'), false);

    const envNull = crearEntorno(t, {
      bloqueNombre: '3-bloque sin pruebas',
      ciclo: cicloOpencode({ pruebasVerificador: null }),
      pasos: [],
    });
    const resNull = correrOpencode(envNull, {
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(resNull.status, 0, resNull.stderr);
    assert.equal(resNull.resultado.estado, 'APROBADO');
    const mdNull = fs.readFileSync(path.join(envNull.bloque, 'verificacion.md'), 'utf8');
    const salidasNull = rutaConBarras(path.join(envNull.bloque, 'salidas'));
    assert.ok(mdNull.includes(`van en \`${salidasNull}\`, con ruta absoluta`));
    assert.equal(mdNull.includes('{{'), false);

    const mdSinRuta = generarVerificacionMd({
      plantilla: PLANTILLA_VERIF,
      bloque: 'b',
      rutaInstruccion: 'i',
      pruebasVerificador: null,
      permitidos: ['src/**'],
      comandoPrueba: 'npm test',
      criteriosContenido: CRITERIOS_BASE,
    });
    assert.ok(
      mdSinRuta.includes('van en `salidas/ junto a verificacion.md`, con ruta absoluta'),
    );
  });

  test('V68 C2. mueve salidas/a.log y salidas/sub/b.log a raiz-r0-verificador y el ciclo aprueba', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/a.log': 'contenido a\n', 'salidas/sub/b.log': 'contenido b\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.codigo, 'OK');
    assert.equal(res.resultado.archivosVerificador.includes('salidas/a.log'), false);
    assert.equal(res.resultado.archivosVerificador.includes('salidas/sub/b.log'), false);
    assert.deepEqual(res.resultado.archivosVerificador, []);
    assert.equal(
      fs.readFileSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'a.log'), 'utf8'),
      'contenido a\n',
    );
    assert.equal(
      fs.readFileSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'sub', 'b.log'), 'utf8'),
      'contenido b\n',
    );
    assert.equal(fs.existsSync(path.join(env.repo, 'salidas')), false);
    const haciaA = rutaConBarras(path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'a.log'));
    const haciaB = rutaConBarras(path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'sub', 'b.log'));
    assert.deepEqual(res.resultado.salidasMovidas, [
      { turno: 'r0-verificador', desde: 'salidas/a.log', hacia: haciaA },
      { turno: 'r0-verificador', desde: 'salidas/sub/b.log', hacia: haciaB },
    ]);
    assert.ok(res.stderr.includes('r0 verificador: fin (0 archivos cambiados)'));
  });

  test('V68 C2 CAMBIOS. con logs movidos y veredicto CAMBIOS pasa a la ronda de correccion con sus hallazgos', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: false, C2: true, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', linea: 1, criterio: 'C1', bloqueante: true, descripcion: 'Falta la funcion principal' }],
    });
    const r1 = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C1: true }, 'r1') });
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/a.log': 'contenido a\n', 'salidas/sub/b.log': 'contenido b\n' },
          salida: [eventoTexto('ses-v0', JSON.stringify(r0)), eventoPaso('ses-v0')],
        },
        pasoOpencodeImpl({ session: 'ses-i1', contenido: 'v1\n' }),
        pasoOpencodeVerif(r1, { session: 'ses-v1' }),
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.correcciones, 1);
    assert.ok(
      fs.readFileSync(path.join(env.bloque, 'hallazgos-r1.md'), 'utf8').includes('Falta la funcion principal'),
    );
    assert.equal(
      fs.readFileSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'a.log'), 'utf8'),
      'contenido a\n',
    );
    assert.equal(
      fs.readFileSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'sub', 'b.log'), 'utf8'),
      'contenido b\n',
    );
    assert.equal(res.resultado.salidasMovidas.length, 2);
    assert.equal(res.resultado.salidasMovidas[0].turno, 'r0-verificador');
    assert.equal(res.resultado.salidasMovidas[0].desde, 'salidas/a.log');
    assert.equal(res.resultado.salidasMovidas[1].desde, 'salidas/sub/b.log');
    assert.deepEqual(res.resultado.archivosVerificador, []);
  });

  test('V68 C3. log nuevo de salidas/ junto a src/x.js escala como hoy y no mueve nada', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/a.log': 'log\n', 'src/x.js': 'editado\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(
      res.resultado.motivo,
      'el verificador modifico archivos fuera de su carpeta: salidas/a.log, src/x.js',
    );
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'a.log'), 'utf8'), 'log\n');
    assert.equal(fs.existsSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador')), false);
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });

  test('V68 C3 pruebas. log nuevo junto a un archivo permitido en su carpeta y otro fuera escala con los de fuera', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: {
            'salidas/a.log': 'log\n',
            'tests/verif/ok.test.js': 'ok\n',
            'src/y.js': 'no\n',
          },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(
      res.resultado.motivo,
      'el verificador modifico archivos fuera de su carpeta: salidas/a.log, src/y.js',
    );
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'a.log'), 'utf8'), 'log\n');
    assert.equal(fs.readFileSync(path.join(env.repo, 'tests', 'verif', 'ok.test.js'), 'utf8'), 'ok\n');
    assert.equal(fs.existsSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador')), false);
  });

  test('V68 C4a. archivo de salidas/ en HEAD y cambiado escala como hoy y no se mueve', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    fs.mkdirSync(path.join(env.repo, 'salidas'), { recursive: true });
    fs.writeFileSync(path.join(env.repo, 'salidas', 'en-head.log'), 'inicial\n', 'utf8');
    gitEn(env.repo, ['add', '-A']);
    gitEn(env.repo, ['commit', '-m', 'log en head']);
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/en-head.log': 'cambiado\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(
      res.resultado.motivo,
      'el verificador modifico archivos fuera de su carpeta: salidas/en-head.log',
    );
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'en-head.log'), 'utf8'), 'cambiado\n');
    assert.equal(fs.existsSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador')), false);
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });

  test('V68 C4b. archivo de salidas/ en HEAD y borrado escala como hoy y no se mueve', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    fs.mkdirSync(path.join(env.repo, 'salidas'), { recursive: true });
    fs.writeFileSync(path.join(env.repo, 'salidas', 'en-head.log'), 'inicial\n', 'utf8');
    gitEn(env.repo, ['add', '-A']);
    gitEn(env.repo, ['commit', '-m', 'log en head']);
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          borrar: ['salidas/en-head.log'],
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(
      res.resultado.motivo,
      'el verificador modifico archivos fuera de su carpeta: salidas/en-head.log',
    );
    assert.equal(fs.existsSync(path.join(env.repo, 'salidas', 'en-head.log')), false);
    assert.equal(fs.existsSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador')), false);
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });

  test('V68 C4c. archivo sin seguimiento de salidas/ previo al turno y cambiado escala como hoy y no se mueve', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    fs.mkdirSync(path.join(env.repo, 'salidas'), { recursive: true });
    fs.writeFileSync(path.join(env.repo, 'salidas', 'previa.log'), 'antes\n', 'utf8');
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/previa.log': 'despues\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(
      res.resultado.motivo,
      'el verificador modifico archivos fuera de su carpeta: salidas/previa.log',
    );
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'previa.log'), 'utf8'), 'despues\n');
    assert.equal(fs.existsSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador')), false);
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });

  for (const ruta of ['salidas2/x.log', 'src/salidas/x.log', 'Salidas/x.log', 'salidas.log', 'salidas']) {
    test(`V68 C5. ${ruta} escala como hoy y no se mueve`, (t) => {
      const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
      const res = correrOpencode(env, {
        opencode: [
          pasoOpencodeImpl(),
          {
            escribir: { [ruta]: 'no\n' },
            salida: [
              eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
              eventoPaso('ses-v0'),
            ],
          },
        ],
      });
      assert.equal(res.status, 1);
      assert.equal(res.resultado.estado, 'ESCALADO');
      assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
      assert.equal(res.resultado.motivo, `el verificador modifico archivos fuera de su carpeta: ${ruta}`);
      assert.equal(fs.readFileSync(path.join(env.repo, ruta), 'utf8'), 'no\n');
      assert.equal(fs.existsSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador')), false);
      assert.deepEqual(res.resultado.salidasMovidas, []);
    });
  }

  test('V68 C6a. destino existente en la carpeta del bloque escala con el motivo y no sobrescribe ni mueve', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const destino = path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'a.log');
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, 'otro contenido\n', 'utf8');
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/a.log': 'nuevo contenido\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
    });
    const hacia = rutaConBarras(destino);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(
      res.resultado.motivo,
      `el verificador modifico archivos fuera de su carpeta: salidas/a.log; no se pudieron mover a la carpeta del bloque: el destino ya existe: ${hacia}`,
    );
    assert.equal(fs.readFileSync(destino, 'utf8'), 'otro contenido\n');
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'a.log'), 'utf8'), 'nuevo contenido\n');
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });

  test('V68 C6b. destino padre que es un archivo escala con el motivo, sin excepcion no atrapada', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const bloqueo = path.join(env.bloque, 'salidas', 'raiz-r0-verificador');
    fs.mkdirSync(path.dirname(bloqueo), { recursive: true });
    fs.writeFileSync(bloqueo, 'bloqueo\n', 'utf8');
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/a.log': 'nuevo contenido\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.ok(
      res.resultado.motivo.startsWith(
        'el verificador modifico archivos fuera de su carpeta: salidas/a.log; no se pudieron mover a la carpeta del bloque: ',
      ),
    );
    assert.match(
      res.resultado.motivo,
      /no se pudieron mover a la carpeta del bloque: (EEXIST|ENOTDIR|ENOENT|no es una carpeta: )[^\n]*raiz-r0-verificador/,
    );
    assert.equal(res.resultado.motivo.includes('ya movidos'), false);
    assert.equal(fs.readFileSync(bloqueo, 'utf8'), 'bloqueo\n');
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'a.log'), 'utf8'), 'nuevo contenido\n');
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });

  test('V68 C6c. si falla una copia despues de mover otro archivo, el motivo dice cuales ya se movieron', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const raizDestino = path.join(env.bloque, 'salidas', 'raiz-r0-verificador');
    const preload = path.join(env.raiz, 'preload-copia.mjs');
    fs.writeFileSync(
      preload,
      `
        import fs from 'node:fs';
        const original = fs.copyFileSync;
        fs.copyFileSync = function (desde, hacia) {
          if (String(desde).replace(/\\\\/g, '/').endsWith('repo/salidas/sub/b.log')) {
            throw Object.assign(new Error("EACCES: permission denied, copyfile '" + desde + "'"), { code: 'EACCES' });
          }
          return original.apply(this, arguments);
        };
      `,
      'utf8',
    );
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/a.log': 'contenido a\n', 'salidas/sub/b.log': 'contenido b\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
      extraEnv: { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` },
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.match(
      res.resultado.motivo,
      /^el verificador modifico archivos fuera de su carpeta: salidas\/a\.log, salidas\/sub\/b\.log; no se pudieron mover a la carpeta del bloque: EACCES: permission denied, copyfile '[^\n]*[\\/]sub[\\/]b\.log'; ya movidos: salidas\/a\.log$/,
    );
    assert.equal(fs.readFileSync(path.join(raizDestino, 'a.log'), 'utf8'), 'contenido a\n');
    assert.equal(fs.existsSync(path.join(env.repo, 'salidas', 'a.log')), false);
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'sub', 'b.log'), 'utf8'), 'contenido b\n');
    assert.deepEqual(res.resultado.archivosVerificador, ['salidas/sub/b.log']);
    assert.deepEqual(res.resultado.salidasMovidas, [
      {
        turno: 'r0-verificador',
        desde: 'salidas/a.log',
        hacia: rutaConBarras(path.join(raizDestino, 'a.log')),
      },
    ]);
  });

  test('V68 C7a. dos rondas guardan los logs en raiz-r0-verificador y raiz-r1-verificador y acumulan salidasMovidas', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: false, C2: true, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', linea: 1, criterio: 'C1', bloqueante: true, descripcion: 'Falta C1' }],
    });
    const r1 = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C1: true }, 'r1') });
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/a.log': 'r0\n' },
          salida: [eventoTexto('ses-v0', JSON.stringify(r0)), eventoPaso('ses-v0')],
        },
        pasoOpencodeImpl({ session: 'ses-i1', contenido: 'v1\n' }),
        {
          escribir: { 'salidas/a.log': 'r1\n' },
          salida: [eventoTexto('ses-v1', JSON.stringify(r1)), eventoPaso('ses-v1')],
        },
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.correcciones, 1);
    const destino0 = rutaConBarras(path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'a.log'));
    const destino1 = rutaConBarras(path.join(env.bloque, 'salidas', 'raiz-r1-verificador', 'a.log'));
    assert.equal(
      fs.readFileSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'a.log'), 'utf8'),
      'r0\n',
    );
    assert.equal(
      fs.readFileSync(path.join(env.bloque, 'salidas', 'raiz-r1-verificador', 'a.log'), 'utf8'),
      'r1\n',
    );
    assert.equal(fs.existsSync(path.join(env.repo, 'salidas')), false);
    assert.deepEqual(res.resultado.salidasMovidas, [
      { turno: 'r0-verificador', desde: 'salidas/a.log', hacia: destino0 },
      { turno: 'r1-verificador', desde: 'salidas/a.log', hacia: destino1 },
    ]);
    assert.ok(
      res.stderr.includes(
        `r0 verificador: movi 1 archivos de salidas/ a ${rutaConBarras(path.join(env.bloque, 'salidas', 'raiz-r0-verificador'))}`,
      ),
    );
    assert.ok(
      res.stderr.includes(
        `r1 verificador: movi 1 archivos de salidas/ a ${rutaConBarras(path.join(env.bloque, 'salidas', 'raiz-r1-verificador'))}`,
      ),
    );
  });

  test('V68 C7b. en el reintento por veredicto invalido los logs van a raiz-r0-verificador-reintento', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/a.log': 'primero\n' },
          salida: [eventoTexto('ses-v0', 'esto no es JSON'), eventoPaso('ses-v0')],
        },
        {
          escribir: { 'salidas/a.log': 'reintento\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    const destino0 = rutaConBarras(path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'a.log'));
    const destinoR = rutaConBarras(
      path.join(env.bloque, 'salidas', 'raiz-r0-verificador-reintento', 'a.log'),
    );
    assert.equal(
      fs.readFileSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'a.log'), 'utf8'),
      'primero\n',
    );
    assert.equal(
      fs.readFileSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador-reintento', 'a.log'), 'utf8'),
      'reintento\n',
    );
    assert.equal(fs.existsSync(path.join(env.repo, 'salidas')), false);
    assert.deepEqual(res.resultado.salidasMovidas, [
      { turno: 'r0-verificador', desde: 'salidas/a.log', hacia: destino0 },
      { turno: 'r0-verificador-reintento', desde: 'salidas/a.log', hacia: destinoR },
    ]);
  });

  test('V68 C8. deja las carpetas que conservan archivos ignorados y borra las que quedaron vacias', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    fs.writeFileSync(path.join(env.repo, '.gitignore'), '*.tmp\n', 'utf8');
    gitEn(env.repo, ['add', '.gitignore']);
    gitEn(env.repo, ['commit', '-m', 'ignora tmp']);
    fs.mkdirSync(path.join(env.repo, 'salidas', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(env.repo, 'salidas', 'viejo.tmp'), 'viejo\n', 'utf8');
    fs.writeFileSync(path.join(env.repo, 'salidas', 'sub', 'viejo2.tmp'), 'viejo2\n', 'utf8');
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: {
            'salidas/a.log': 'a\n',
            'salidas/otra/c.log': 'c\n',
            'salidas/vacia/d.log': 'd\n',
          },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'viejo.tmp'), 'utf8'), 'viejo\n');
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'sub', 'viejo2.tmp'), 'utf8'), 'viejo2\n');
    assert.equal(fs.existsSync(path.join(env.repo, 'salidas', 'otra')), false);
    assert.equal(fs.existsSync(path.join(env.repo, 'salidas', 'vacia')), false);
    assert.equal(fs.existsSync(path.join(env.repo, 'salidas', 'a.log')), false);
    assert.equal(
      fs.readFileSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'a.log'), 'utf8'),
      'a\n',
    );
    assert.equal(
      fs.readFileSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'otra', 'c.log'), 'utf8'),
      'c\n',
    );
    assert.equal(
      fs.readFileSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'vacia', 'd.log'), 'utf8'),
      'd\n',
    );
    assert.deepEqual(
      res.resultado.salidasMovidas.map((m) => m.desde),
      ['salidas/a.log', 'salidas/otra/c.log', 'salidas/vacia/d.log'],
    );
  });

  test('V68 C9. si el implementador escribe salidas/a.log escala FUERA_DE_PERMITIDOS y no se mueve nada', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [pasoOpencodeImpl({ archivo: 'salidas/a.log', contenido: 'impl\n' })],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'FUERA_DE_PERMITIDOS');
    assert.equal(
      res.resultado.motivo,
      'el implementador modifico archivos fuera de permitidos: salidas/a.log',
    );
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'a.log'), 'utf8'), 'impl\n');
    assert.equal(fs.existsSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador')), false);
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });

  test('V68 C10. resultado.json trae salidasMovidas siempre y el log dice cuantos archivos movio y adonde', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const res = correrOpencode(env, {
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(res.resultado.salidasMovidas, []);

    const envConfig = crearEntorno(t, { escribirCiclo: false, ciclo: cicloOpencode(), pasos: [] });
    const resConfig = correrOpencode(envConfig, { opencode: [] });
    assert.equal(resConfig.status, 2);
    assert.equal(resConfig.resultado.codigo, 'CONFIGURACION');
    assert.deepEqual(resConfig.resultado.salidasMovidas, []);

    const envEsc = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const resEsc = correrOpencode(envEsc, {
      opencode: [pasoOpencodeImpl({ archivo: 'otro/x.js' })],
    });
    assert.equal(resEsc.status, 1);
    assert.equal(resEsc.resultado.estado, 'ESCALADO');
    assert.deepEqual(resEsc.resultado.salidasMovidas, []);

    const sinArg = spawnSync(process.execPath, [RUTA_CICLO], { encoding: 'utf8', windowsHide: true });
    assert.deepEqual(JSON.parse(sinArg.stdout).salidasMovidas, []);

    const envLog = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const resLog = correrOpencode(envLog, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/a.log': 'a\n', 'salidas/sub/b.log': 'b\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
    });
    assert.equal(resLog.status, 0, resLog.stderr);
    const carpetaDestino = rutaConBarras(
      path.join(envLog.bloque, 'salidas', 'raiz-r0-verificador'),
    );
    const lineasMovi = resLog.stderr
      .split(/\r?\n/)
      .filter((linea) => linea.includes('verificador: movi '));
    assert.equal(lineasMovi.length, 1);
    assert.ok(
      lineasMovi[0].endsWith(`r0 verificador: movi 2 archivos de salidas/ a ${carpetaDestino}`),
    );
  });

  test('V68 C4d. si git status falla no se mueve un archivo con seguimiento y el motivo dice que git fallo', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    fs.mkdirSync(path.join(env.repo, 'salidas'), { recursive: true });
    fs.writeFileSync(path.join(env.repo, 'salidas', 'en-head.log'), 'inicial\n', 'utf8');
    gitEn(env.repo, ['add', '-A']);
    gitEn(env.repo, ['commit', '-m', 'log en head']);
    const preload = path.join(env.raiz, 'preload-ls.mjs');
    fs.writeFileSync(
      preload,
      `
        import cp from 'node:child_process';
        import { syncBuiltinESMExports } from 'node:module';
        const original = cp.spawnSync;
        cp.spawnSync = function (cmd, args, opts) {
          if (cmd === 'git' && args.includes('status') && args.includes('salidas/')) {
            return { status: 128, stdout: Buffer.alloc(0), stderr: Buffer.from('fatal: fallo simulado') };
          }
          return original.apply(this, arguments);
        };
        syncBuiltinESMExports();
      `,
      'utf8',
    );
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/en-head.log': 'cambiado\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
      extraEnv: { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` },
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(
      res.resultado.motivo,
      'el verificador modifico archivos fuera de su carpeta: salidas/en-head.log; no se pudo consultar git status (codigo 128), asi que no se movio nada',
    );
    assert.equal(fs.existsSync(path.join(env.repo, 'salidas', 'en-head.log')), true);
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'en-head.log'), 'utf8'), 'cambiado\n');
    assert.equal(fs.existsSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador')), false);
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });

  test('V68 C4e. un archivo de salidas/ quitado con git rm en el turno escala con el motivo de siempre', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    fs.mkdirSync(path.join(env.repo, 'salidas'), { recursive: true });
    fs.writeFileSync(path.join(env.repo, 'salidas', 'en-head.log'), 'inicial\n', 'utf8');
    gitEn(env.repo, ['add', '-A']);
    gitEn(env.repo, ['commit', '-m', 'log en head']);
    const preload = path.join(env.raiz, 'preload-git-rm.mjs');
    fs.writeFileSync(
      preload,
      `
        import fs from 'node:fs';
        import { spawnSync } from 'node:child_process';
        if (process.argv[1]?.endsWith('opencode-falso.mjs')) {
          process.on('exit', () => {
            if (fs.existsSync('salidas/en-head.log') && fs.readFileSync('salidas/en-head.log', 'utf8') === 'marca\\n') {
              spawnSync('git', ['rm', '-f', '-q', 'salidas/en-head.log']);
            }
          });
        }
      `,
      'utf8',
    );
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/en-head.log': 'marca\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
      extraEnv: { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` },
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(
      res.resultado.motivo,
      'el verificador modifico archivos fuera de su carpeta: salidas/en-head.log',
    );
    assert.equal(fs.existsSync(path.join(env.repo, 'salidas', 'en-head.log')), false);
    assert.equal(fs.existsSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador')), false);
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });

  test('V68 C4f. un archivo de HEAD sacado del indice con git rm --cached en el turno escala y no se mueve', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    fs.mkdirSync(path.join(env.repo, 'salidas'), { recursive: true });
    fs.writeFileSync(path.join(env.repo, 'salidas', 'en-head.log'), 'inicial\n', 'utf8');
    gitEn(env.repo, ['add', '-A']);
    gitEn(env.repo, ['commit', '-m', 'log en head']);
    const preload = path.join(env.raiz, 'preload-git-rm-cached.mjs');
    fs.writeFileSync(
      preload,
      `
        import fs from 'node:fs';
        import { spawnSync } from 'node:child_process';
        if (process.argv[1]?.endsWith('opencode-falso.mjs')) {
          process.on('exit', () => {
            if (fs.existsSync('salidas/en-head.log') && fs.readFileSync('salidas/en-head.log', 'utf8') === 'marca\\n') {
              spawnSync('git', ['rm', '--cached', '-q', 'salidas/en-head.log']);
            }
          });
        }
      `,
      'utf8',
    );
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/en-head.log': 'marca\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
      extraEnv: { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` },
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(
      res.resultado.motivo,
      'el verificador modifico archivos fuera de su carpeta: salidas/en-head.log',
    );
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'en-head.log'), 'utf8'), 'marca\n');
    assert.equal(fs.existsSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador')), false);
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });

  test('V68 C5f. una carpeta con su propio repositorio dentro de salidas/ junto a un log escala y no mueve nada', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const preload = path.join(env.raiz, 'preload-subrepo.mjs');
    fs.writeFileSync(
      preload,
      `
        import fs from 'node:fs';
        import { spawnSync } from 'node:child_process';
        if (process.argv[1]?.endsWith('opencode-falso.mjs')) {
          process.on('exit', () => {
            if (fs.existsSync('salidas/a.log') && !fs.existsSync('salidas/subrepo')) {
              fs.mkdirSync('salidas/subrepo', { recursive: true });
              spawnSync('git', ['init', '-q', 'salidas/subrepo']);
              fs.writeFileSync('salidas/subrepo/b.txt', 'b\\n', 'utf8');
              spawnSync('git', ['-C', 'salidas/subrepo', 'add', '-A']);
              spawnSync('git', ['-C', 'salidas/subrepo', '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'x']);
            }
          });
        }
      `,
      'utf8',
    );
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/a.log': 'log\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
      extraEnv: { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` },
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(
      res.resultado.motivo,
      'el verificador modifico archivos fuera de su carpeta: salidas/a.log, salidas/subrepo/; solo se mueven nombres con letras sin tilde, numeros, punto, guion y guion bajo, y no cumplen: "salidas/subrepo/"',
    );
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'a.log'), 'utf8'), 'log\n');
    assert.equal(fs.existsSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador')), false);
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });

  test('V68 C5g. un enlace simbolico nuevo en salidas/ escala y no copia su destino', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const objetivo = path.join(env.raiz, 'secreto.txt');
    fs.writeFileSync(objetivo, 'secreto\n', 'utf8');
    try {
      fs.symlinkSync(objetivo, path.join(env.raiz, 'prueba-enlace'), 'file');
    } catch (err) {
      t.skip(`este sistema no deja crear enlaces simbolicos (${err.code})`);
      return;
    }
    const preload = path.join(env.raiz, 'preload-enlace.mjs');
    fs.writeFileSync(
      preload,
      `
        import fs from 'node:fs';
        if (process.argv[1]?.endsWith('opencode-falso.mjs')) {
          process.on('exit', () => {
            if (fs.existsSync('salidas/marca.txt')) {
              fs.rmSync('salidas/marca.txt');
              fs.symlinkSync(${JSON.stringify(objetivo)}, 'salidas/fuga.log', 'file');
            }
          });
        }
      `,
      'utf8',
    );
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/marca.txt': 'x\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
      extraEnv: { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` },
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(
      res.resultado.motivo,
      'el verificador modifico archivos fuera de su carpeta: salidas/fuga.log',
    );
    assert.equal(fs.lstatSync(path.join(env.repo, 'salidas', 'fuga.log')).isSymbolicLink(), true);
    assert.equal(fs.existsSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador')), false);
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });

  test('V68 C8c. una carpeta vacia de salidas/ que ya existia y no es de los archivos movidos se deja', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    fs.mkdirSync(path.join(env.repo, 'salidas', 'ajena'), { recursive: true });
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/sub/a.log': 'log\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
    });
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(
      fs.readFileSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'sub', 'a.log'), 'utf8'),
      'log\n',
    );
    assert.equal(fs.existsSync(path.join(env.repo, 'salidas', 'sub')), false);
    assert.equal(fs.statSync(path.join(env.repo, 'salidas', 'ajena')).isDirectory(), true);
  });

  test('V68 C6d. si falla el borrado del original el motivo nombra la copia que quedo en el destino', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const preload = path.join(env.raiz, 'preload-unlink.mjs');
    fs.writeFileSync(
      preload,
      `
        import fs from 'node:fs';
        const original = fs.unlinkSync;
        fs.unlinkSync = function (ruta) {
          if (String(ruta).replace(/\\\\/g, '/').endsWith('repo/salidas/a.log')) {
            throw Object.assign(new Error("EPERM: operation not permitted, unlink '" + ruta + "'"), { code: 'EPERM' });
          }
          return original.apply(this, arguments);
        };
      `,
      'utf8',
    );
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/a.log': 'a\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
      extraEnv: { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` },
    });
    const destino = path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'a.log');
    const hacia = rutaConBarras(destino);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.ok(
      res.resultado.motivo.startsWith(
        'el verificador modifico archivos fuera de su carpeta: salidas/a.log; no se pudieron mover a la carpeta del bloque: ',
      ),
    );
    assert.ok(res.resultado.motivo.includes('EPERM'));
    assert.ok(res.resultado.motivo.includes(`quedo copia en ${hacia}`));
    assert.equal(fs.readFileSync(destino, 'utf8'), 'a\n');
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'a.log'), 'utf8'), 'a\n');
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });

  test('V68 C8b. salidas/ con solo una subcarpeta que conserva un ignorado se deja y el ciclo aprueba', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    fs.writeFileSync(path.join(env.repo, '.gitignore'), '*.tmp\n', 'utf8');
    gitEn(env.repo, ['add', '.gitignore']);
    gitEn(env.repo, ['commit', '-m', 'ignora tmp']);
    fs.mkdirSync(path.join(env.repo, 'salidas', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(env.repo, 'salidas', 'sub', 'viejo.tmp'), 'v\n', 'utf8');
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/sub/a.log': 'a\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'sub', 'viejo.tmp'), 'utf8'), 'v\n');
    assert.equal(fs.existsSync(path.join(env.repo, 'salidas', 'sub', 'a.log')), false);
    assert.equal(fs.existsSync(path.join(env.repo, 'salidas')), true);
    assert.equal(
      fs.readFileSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'sub', 'a.log'), 'utf8'),
      'a\n',
    );
    assert.deepEqual(res.resultado.salidasMovidas, [
      {
        turno: 'r0-verificador',
        desde: 'salidas/sub/a.log',
        hacia: rutaConBarras(
          path.join(env.bloque, 'salidas', 'raiz-r0-verificador', 'sub', 'a.log'),
        ),
      },
    ]);
  });
  test('V68 C4g. si git status falla y lista un log nuevo sin seguimiento, no se mueve y el motivo dice que git fallo', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const preload = path.join(env.raiz, 'preload-status.mjs');
    fs.writeFileSync(
      preload,
      `
        import cp from 'node:child_process';
        import { syncBuiltinESMExports } from 'node:module';
        const original = cp.spawnSync;
        cp.spawnSync = function (cmd, args, opts) {
          if (cmd === 'git' && args.includes('status') && args.includes('salidas/')) {
            return { status: 128, stdout: Buffer.from('?? salidas/nuevo.log\\0'), stderr: Buffer.from('fatal: fallo simulado') };
          }
          return original.apply(this, arguments);
        };
        syncBuiltinESMExports();
      `,
      'utf8',
    );
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/nuevo.log': 'log\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
      extraEnv: { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` },
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(
      res.resultado.motivo,
      'el verificador modifico archivos fuera de su carpeta: salidas/nuevo.log; no se pudo consultar git status (codigo 128), asi que no se movio nada',
    );
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'nuevo.log'), 'utf8'), 'log\n');
    assert.equal(fs.existsSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador')), false);
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });

  test('V68 C4h. un log nuevo de salidas/ agregado al indice con git add en el turno escala y no se mueve', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const preload = path.join(env.raiz, 'preload-git-add.mjs');
    fs.writeFileSync(
      preload,
      `
        import fs from 'node:fs';
        import { spawnSync } from 'node:child_process';
        if (process.argv[1]?.endsWith('opencode-falso.mjs')) {
          process.on('exit', () => {
            if (fs.existsSync('salidas/nuevo.log')) {
              spawnSync('git', ['add', 'salidas/nuevo.log']);
            }
          });
        }
      `,
      'utf8',
    );
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/nuevo.log': 'log\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
      extraEnv: { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` },
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(res.resultado.motivo, 'el verificador modifico archivos fuera de su carpeta: salidas/nuevo.log');
    assert.equal(fs.readFileSync(path.join(env.repo, 'salidas', 'nuevo.log'), 'utf8'), 'log\n');
    const indice = spawnSync('git', ['-C', env.repo, 'diff', '--cached', '--name-only'], { encoding: 'utf8' });
    assert.equal(indice.stdout.trim(), 'salidas/nuevo.log');
    assert.equal(fs.existsSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador')), false);
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });

  test('V68 C5h. una carpeta de salidas/ que es un junction o enlace hacia fuera escala y no mueve lo de afuera', (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const objetivo = path.join(env.raiz, 'afuera');
    fs.mkdirSync(objetivo, { recursive: true });
    fs.writeFileSync(path.join(objetivo, 'secreto.log'), 'secreto\n', 'utf8');
    try {
      fs.symlinkSync(objetivo, path.join(env.raiz, 'prueba-junction'), 'junction');
    } catch (err) {
      t.skip(`este sistema no deja crear junctions ni enlaces de carpeta (${err.code})`);
      return;
    }
    const preload = path.join(env.raiz, 'preload-junction.mjs');
    fs.writeFileSync(
      preload,
      `
        import fs from 'node:fs';
        if (process.argv[1]?.endsWith('opencode-falso.mjs')) {
          process.on('exit', () => {
            if (fs.existsSync('salidas/marca.txt')) {
              fs.rmSync('salidas/marca.txt');
              fs.symlinkSync(${JSON.stringify(objetivo)}, 'salidas/enlace', 'junction');
            }
          });
        }
      `,
      'utf8',
    );
    const res = correrOpencode(env, {
      opencode: [
        pasoOpencodeImpl(),
        {
          escribir: { 'salidas/marca.txt': 'x\n' },
          salida: [
            eventoTexto('ses-v0', JSON.stringify(hacerVeredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
      extraEnv: { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` },
    });
    t.diagnostic(`motivo: ${res.resultado.motivo}`);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.ok(res.resultado.motivo.startsWith('el verificador modifico archivos fuera de su carpeta: salidas/enlace'));
    assert.equal(fs.readFileSync(path.join(objetivo, 'secreto.log'), 'utf8'), 'secreto\n');
    assert.equal(fs.existsSync(path.join(env.bloque, 'salidas', 'raiz-r0-verificador')), false);
    assert.deepEqual(res.resultado.salidasMovidas, []);
  });
});

describe('V69: respaldoVerificador', () => {
  const RESPALDO_VERIFICADOR = { motor: 'claude', modelo: 'sonnet', effort: 'high' };
  const MODELOS_MIXTO = {
    implementador: 'opencode:nan/deepseek-v4-flash#high',
    verificador: 'claude:sonnet@high',
  };

  test('V69 C1: acepta respaldoVerificador, lo guarda en la configuracion y sin el campo queda null', async (t) => {
    const envSinCampo = crearEntorno(t, { ciclo: cicloOpencode(), pasos: [] });
    const envConCampo = crearEntorno(t, {
      ciclo: cicloOpencode({ respaldoVerificador: RESPALDO_VERIFICADOR }),
      pasos: [],
    });
    const { validarYLeerConfiguracion } = await import('./lib/config.mjs');
    const sinCampo = validarYLeerConfiguracion(envSinCampo.bloque, envSinCampo.bloqueNombre);
    assert.equal(sinCampo.ok, true);
    assert.equal(sinCampo.config.respaldoVerificador, null);
    const conCampo = validarYLeerConfiguracion(envConCampo.bloque, envConCampo.bloqueNombre);
    assert.equal(conCampo.ok, true);
    assert.deepEqual(conCampo.config.respaldoVerificador, RESPALDO_VERIFICADOR);
  });

  test('V69 C1: con cupo suficiente y respaldoVerificador corre el par principal sin llamar a Claude Code', async (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode({ respaldoVerificador: RESPALDO_VERIFICADOR }),
      pasos: [],
    });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 100000000 },
        { model: 'glm5.3-flash', total_tokens: 100000000 },
      ]),
    );
    const res = await correrConCupo(env, {
      url: servidor.url,
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.parUsado, 'principal');
    assert.deepEqual(res.resultado.modelos, {
      implementador: 'opencode:nan/deepseek-v4-flash#high',
      verificador: 'opencode:nan/glm5.3-flash#high',
    });
    assert.equal(res.llamadasClaude.length, 0);
    assert.equal(res.llamadasOpencode.length, 2);
    assert.equal(servidor.peticiones.length, 1);
    assert.deepEqual(res.resultado.cupoNan, {
      periodoDesde: '2026-12-06',
      margen: 0.05,
      modelos: {
        'deepseek-v4-flash': { usados: 100000000, limite: 1000000000, restante: 0.9 },
        'glm5.3-flash': { usados: 100000000, limite: 500000000, restante: 0.8 },
      },
      usarRespaldo: false,
      motivo: '',
    });
  });

  test('V69 C1: rechaza respaldoVerificador invalido con codigo 2, motivo exacto y sin lanzar turnos', (t) => {
    const noObjeto = 'configuracion: respaldoVerificador debe ser un rol de Claude Code';
    const noClaude = 'configuracion: respaldoVerificador debe usar motor claude';
    const casos = [
      ['sonnet', noObjeto],
      [7, noObjeto],
      [null, noObjeto],
      [[], noObjeto],
      [{ motor: 'opencode', modelo: 'sonnet' }, noClaude],
      [{ motor: 'agy', modelo: 'sonnet' }, noClaude],
      [
        { motor: 'opencode', modelo: 'sonnet', effort: 'high' },
        'configuracion: effort de respaldoVerificador solo vale con motor claude',
      ],
      [{ motor: 'claude' }, 'configuracion: modelo de respaldoVerificador debe ser un texto no vacio'],
      [
        { motor: 'claude', modelo: 'sonnet', effort: 'invalido' },
        'configuracion: effort de respaldoVerificador debe ser uno de low, medium, high, xhigh, max',
      ],
    ];
    for (const [respaldoVerificador, motivo] of casos) {
      const env = crearEntorno(t, {
        ciclo: cicloOpencode({ respaldoVerificador }),
        pasos: [],
      });
      const res = correrOpencode(env, { opencode: [] });
      assert.equal(res.status, 2, motivo);
      assert.equal(res.resultado.estado, 'ERROR');
      assert.equal(res.resultado.codigo, 'CONFIGURACION');
      assert.equal(res.resultado.motivo, motivo);
      assert.equal(res.llamadasOpencode.length, 0);
      assert.equal(res.llamadasClaude.length, 0);
      assert.equal(res.llamadasUsage.length, 0);
    }
  });

  test('V69 C2: rechaza respaldoVerificador igual al implementador principal aunque cambie el effort', (t) => {
    const motivo = 'configuracion: respaldoVerificador no puede ser el mismo modelo que el implementador';
    for (const respaldoVerificador of [
      { motor: 'claude', modelo: 'sonnet', effort: 'high' },
      { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      { motor: 'claude', modelo: 'Sonnet', effort: 'high' },
    ]) {
      const env = crearEntorno(t, {
        ciclo: {
          implementador: { motor: 'claude', modelo: 'sonnet', effort: 'high' },
          verificador: ROL_OPENCODE_VERIF,
          respaldoVerificador,
        },
        pasos: [],
      });
      const res = correrOpencode(env, { opencode: [] });
      assert.equal(res.status, 2, motivo);
      assert.equal(res.resultado.estado, 'ERROR');
      assert.equal(res.resultado.codigo, 'CONFIGURACION');
      assert.equal(res.resultado.motivo, motivo);
      assert.equal(res.llamadasOpencode.length, 0);
      assert.equal(res.llamadasClaude.length, 0);
      assert.equal(res.llamadasUsage.length, 0);
    }
  });

  test('V69 C2: con implementador nan/deepseek y respaldoVerificador Sonnet la configuracion es valida', async (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode({ respaldoVerificador: RESPALDO_VERIFICADOR }),
      pasos: [],
    });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 0 },
        { model: 'glm5.3-flash', total_tokens: 0 },
      ]),
    );
    const res = await correrConCupo(env, {
      url: servidor.url,
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.equal(res.llamadasClaude.length, 0);
  });

  test('V69 C3: con solo GLM bajo el margen, DeepSeek implementa en OpenCode y Sonnet verifica en Claude Code', async (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode({ respaldo: RESPALDO, respaldoVerificador: RESPALDO_VERIFICADOR }),
      pasos: [],
    });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 0 },
        { model: 'glm5.3-flash', total_tokens: 480000000 },
      ]),
    );
    const res = await correrConCupo(env, {
      url: servidor.url,
      opencode: [pasoOpencodeImpl()],
      claude: [pasoClaudeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.parUsado, 'respaldoVerificador');
    assert.deepEqual(res.resultado.modelos, MODELOS_MIXTO);
    assert.equal(res.resultado.cupoNan.usarRespaldo, false);
    assert.equal(
      res.resultado.cupoNan.motivo,
      'cupo NaN: glm5.3-flash con 4 % restante (margen 5 %); solo el verificador pasa a Claude Code',
    );
    assert.ok(
      res.stderr.includes(
        'uso el respaldo del verificador: cupo NaN: glm5.3-flash con 4 % restante (margen 5 %); solo el verificador pasa a Claude Code\n',
      ),
      res.stderr,
    );
    assert.equal(res.llamadasOpencode.length, 1);
    assert.equal(valorFlag(res.llamadasOpencode[0].argv, '-m'), 'nan/deepseek-v4-flash#high');
    assert.equal(res.llamadasClaude.length, 1);
    assert.deepEqual(res.llamadasClaude.map((l) => valorFlag(l.argv, '--model')), ['sonnet']);
    assert.deepEqual(res.llamadasClaude.map((l) => valorFlag(l.argv, '--effort')), ['high']);
    assert.equal(servidor.peticiones.length, 1);
  });

  test('V69 C3: una ronda de correccion mantiene el mismo par mixto en todos los turnos', async (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode({ respaldo: RESPALDO, respaldoVerificador: RESPALDO_VERIFICADOR }),
      pasos: [],
    });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 0 },
        { model: 'glm5.3-flash', total_tokens: 480000000 },
      ]),
    );
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falla C2' }],
    });
    const r1 = hacerVeredicto('APROBADO', { criterios: criteriosVeredicto({ C2: true }, 'r1') });
    const res = await correrConCupo(env, {
      url: servidor.url,
      opencode: [
        pasoOpencodeImpl({ session: 'ses-i0' }),
        pasoOpencodeImpl({ session: 'ses-i1', contenido: 'v1\n' }),
      ],
      claude: [pasoClaudeVerif(r0), pasoClaudeVerif(r1)],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.correcciones, 1);
    assert.equal(res.resultado.parUsado, 'respaldoVerificador');
    assert.deepEqual(res.resultado.modelos, MODELOS_MIXTO);
    assert.equal(res.resultado.cupoNan.usarRespaldo, false);
    assert.equal(
      res.resultado.cupoNan.motivo,
      'cupo NaN: glm5.3-flash con 4 % restante (margen 5 %); solo el verificador pasa a Claude Code',
    );
    assert.equal(res.llamadasOpencode.length, 2);
    assert.deepEqual(
      res.llamadasOpencode.map((l) => valorFlag(l.argv, '-m')),
      ['nan/deepseek-v4-flash#high', 'nan/deepseek-v4-flash#high'],
    );
    assert.equal(res.llamadasClaude.length, 2);
    assert.deepEqual(res.llamadasClaude.map((l) => valorFlag(l.argv, '--model')), ['sonnet', 'sonnet']);
    assert.deepEqual(res.llamadasClaude.map((l) => valorFlag(l.argv, '--effort')), ['high', 'high']);
    assert.equal(servidor.peticiones.length, 1);
  });

  test('V69 C4: si el implementador de NaN esta bajo el margen, se usa respaldo entero', async (t) => {
    const casos = [
      [
        { model: 'deepseek-v4-flash', total_tokens: 960000000 },
        { model: 'glm5.3-flash', total_tokens: 0 },
      ],
      [
        { model: 'deepseek-v4-flash', total_tokens: 960000000 },
        { model: 'glm5.3-flash', total_tokens: 480000000 },
      ],
    ];
    for (const uso of casos) {
      const env = crearEntorno(t, {
        ciclo: cicloOpencode({ respaldo: RESPALDO, respaldoVerificador: RESPALDO_VERIFICADOR }),
        pasos: [],
      });
      const servidor = await crearServidorCupo(t, servirUsoNan(uso));
      const res = await correrConCupo(env, {
        url: servidor.url,
        claude: [pasoClaudeImpl(), pasoClaudeVerif()],
      });
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.resultado.parUsado, 'respaldo');
      assert.deepEqual(res.resultado.modelos, MODELOS_RESPALDO);
      assert.equal(res.llamadasOpencode.length, 0);
      assert.deepEqual(
        res.llamadasClaude.map((l) => valorFlag(l.argv, '--model')),
        ['opus', 'sonnet'],
      );
      assert.equal(res.resultado.cupoNan.usarRespaldo, true);
      assert.equal(
        res.resultado.cupoNan.motivo,
        'cupo NaN: deepseek-v4-flash con 4 % restante (margen 5 %)',
      );
      assert.equal(res.resultado.cupoNan.motivo.includes('solo el verificador pasa a Claude Code'), false);
      assert.ok(
        res.stderr.includes(
          'uso el par de respaldo: cupo NaN: deepseek-v4-flash con 4 % restante (margen 5 %)\n',
        ),
        res.stderr,
      );
    }
  });

  test('V69 C5: sin respaldo, respaldoVerificador se usa igual cuando solo el verificador esta bajo', async (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode({ respaldoVerificador: RESPALDO_VERIFICADOR }),
      pasos: [],
    });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 0 },
        { model: 'glm5.3-flash', total_tokens: 480000000 },
      ]),
    );
    const res = await correrConCupo(env, {
      url: servidor.url,
      opencode: [pasoOpencodeImpl()],
      claude: [pasoClaudeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.parUsado, 'respaldoVerificador');
    assert.deepEqual(res.resultado.modelos, MODELOS_MIXTO);
    assert.equal(res.resultado.cupoNan.usarRespaldo, false);
    assert.equal(
      res.resultado.cupoNan.motivo,
      'cupo NaN: glm5.3-flash con 4 % restante (margen 5 %); solo el verificador pasa a Claude Code',
    );
    assert.ok(res.stderr.includes('uso el respaldo del verificador: '), res.stderr);
    assert.deepEqual(res.llamadasClaude.map((l) => valorFlag(l.argv, '--model')), ['sonnet']);
  });

  test('V69 C5: sin respaldo, si el implementador esta bajo el margen corre el par principal y loguea como hoy', async (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode({ respaldoVerificador: RESPALDO_VERIFICADOR }),
      pasos: [],
    });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 960000000 },
        { model: 'glm5.3-flash', total_tokens: 0 },
      ]),
    );
    const res = await correrConCupo(env, {
      url: servidor.url,
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.deepEqual(res.resultado.modelos, {
      implementador: 'opencode:nan/deepseek-v4-flash#high',
      verificador: 'opencode:nan/glm5.3-flash#high',
    });
    assert.equal(res.resultado.cupoNan.usarRespaldo, false);
    assert.equal(
      res.resultado.cupoNan.motivo,
      'cupo NaN: deepseek-v4-flash con 4 % restante (margen 5 %)',
    );
    assert.ok(
      res.stderr.includes(
        'sin respaldo: este bloque no tiene respaldo; uso el par principal\n',
      ),
      res.stderr,
    );
    assert.equal(res.llamadasClaude.length, 0);
    assert.equal(res.llamadasOpencode.length, 2);
  });

  test('V69 C5: sin respaldoVerificador, con GLM bajo el margen se usa respaldo entero', async (t) => {
    const env = crearEntorno(t, { ciclo: cicloOpencode({ respaldo: RESPALDO }), pasos: [] });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 0 },
        { model: 'glm5.3-flash', total_tokens: 480000000 },
      ]),
    );
    const res = await correrConCupo(env, {
      url: servidor.url,
      claude: [pasoClaudeImpl(), pasoClaudeVerif()],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'respaldo');
    assert.deepEqual(res.resultado.modelos, MODELOS_RESPALDO);
    assert.equal(res.llamadasOpencode.length, 0);
    assert.equal(res.resultado.cupoNan.usarRespaldo, true);
    assert.equal(
      res.resultado.cupoNan.motivo,
      'cupo NaN: glm5.3-flash con 4 % restante (margen 5 %)',
    );
  });

  test('V69 C6: con HTTP 500 y respaldoVerificador se usa el respaldo entero', async (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode({ respaldo: RESPALDO, respaldoVerificador: RESPALDO_VERIFICADOR }),
      pasos: [],
    });
    const servidor = await crearServidorCupo(t, (req, res) => {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('fallo');
    });
    const res = await correrConCupo(env, {
      url: servidor.url,
      claude: [pasoClaudeImpl(), pasoClaudeVerif()],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'respaldo');
    assert.deepEqual(res.resultado.modelos, MODELOS_RESPALDO);
    assert.deepEqual(res.resultado.cupoNan, {
      error: 'cupo NaN: la consulta respondio HTTP 500',
      usarRespaldo: true,
    });
    assert.equal(res.llamadasOpencode.length, 0);
    assert.deepEqual(res.llamadasClaude.map((l) => valorFlag(l.argv, '--model')), ['opus', 'sonnet']);
  });

  test('V69 C6: si falta el limite de GLM, con respaldoVerificador se usa el respaldo entero', async (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode({ respaldo: RESPALDO, respaldoVerificador: RESPALDO_VERIFICADOR }),
      pasos: [],
    });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 0 },
        { model: 'glm5.3-flash', total_tokens: 0 },
      ]),
    );
    const res = await correrConCupo(env, {
      cupo: { diaRenovacion: 6, margen: 0.05, modelos: { 'deepseek-v4-flash': 1000000000 } },
      url: servidor.url,
      claude: [pasoClaudeImpl(), pasoClaudeVerif()],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'respaldo');
    assert.deepEqual(res.resultado.modelos, MODELOS_RESPALDO);
    assert.equal(res.resultado.cupoNan.usarRespaldo, true);
    assert.equal(res.resultado.cupoNan.motivo, 'cupo NaN: sin limite para glm5.3-flash');
    assert.equal(res.resultado.cupoNan.motivo.includes('solo el verificador pasa a Claude Code'), false);
    assert.equal(res.llamadasOpencode.length, 0);
  });

  test('V69 C6: con solo respaldoVerificador y HTTP 500 corre el par principal', async (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode({ respaldoVerificador: RESPALDO_VERIFICADOR }),
      pasos: [],
    });
    const servidor = await crearServidorCupo(t, (req, res) => {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('fallo');
    });
    const res = await correrConCupo(env, {
      url: servidor.url,
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.deepEqual(res.resultado.modelos, {
      implementador: 'opencode:nan/deepseek-v4-flash#high',
      verificador: 'opencode:nan/glm5.3-flash#high',
    });
    assert.deepEqual(res.resultado.cupoNan, {
      error: 'cupo NaN: la consulta respondio HTTP 500',
      usarRespaldo: false,
    });
    assert.equal(res.llamadasClaude.length, 0);
    assert.equal(res.llamadasOpencode.length, 2);
    assert.ok(res.stderr.includes('sin respaldo: no se pudo leer el cupo NaN'), res.stderr);
  });

  test('V69 C6: con solo respaldoVerificador y sin limite de GLM corre el par principal', async (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode({ respaldoVerificador: RESPALDO_VERIFICADOR }),
      pasos: [],
    });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 0 },
        { model: 'glm5.3-flash', total_tokens: 0 },
      ]),
    );
    const res = await correrConCupo(env, {
      cupo: { diaRenovacion: 6, margen: 0.05, modelos: { 'deepseek-v4-flash': 1000000000 } },
      url: servidor.url,
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.equal(res.resultado.cupoNan.usarRespaldo, false);
    assert.equal(res.resultado.cupoNan.motivo, 'cupo NaN: sin limite para glm5.3-flash');
    assert.equal(res.llamadasClaude.length, 0);
    assert.equal(res.llamadasOpencode.length, 2);
  });

  test('V69 C7: verificador de NaN bajo el margen con implementador Claude no NaN usa respaldoVerificador', async (t) => {
    const env = crearEntorno(t, {
      ciclo: {
        implementador: { motor: 'claude', modelo: 'opus', effort: 'high' },
        verificador: ROL_OPENCODE_VERIF,
        respaldo: RESPALDO,
        respaldoVerificador: RESPALDO_VERIFICADOR,
      },
      pasos: [],
    });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 0 },
        { model: 'glm5.3-flash', total_tokens: 480000000 },
      ]),
    );
    const res = await correrConCupo(env, {
      url: servidor.url,
      claude: [pasoClaudeImpl(), pasoClaudeVerif()],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.parUsado, 'respaldoVerificador');
    assert.deepEqual(res.resultado.modelos, {
      implementador: 'claude:opus@high',
      verificador: 'claude:sonnet@high',
    });
    assert.deepEqual(
      res.llamadasClaude.map((l) => valorFlag(l.argv, '--model')),
      ['opus', 'sonnet'],
    );
    assert.deepEqual(
      res.llamadasClaude.map((l) => valorFlag(l.argv, '--effort')),
      ['high', 'high'],
    );
    assert.equal(res.llamadasOpencode.length, 0);
    assert.equal(res.resultado.cupoNan.usarRespaldo, false);
    assert.equal(
      res.resultado.cupoNan.motivo,
      'cupo NaN: glm5.3-flash con 4 % restante (margen 5 %); solo el verificador pasa a Claude Code',
    );
  });

  test('V69 C8: con cupo suficiente para los dos nada cambia aunque haya respaldoVerificador', async (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode({ respaldo: RESPALDO, respaldoVerificador: RESPALDO_VERIFICADOR }),
      pasos: [],
    });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 100000000 },
        { model: 'glm5.3-flash', total_tokens: 100000000 },
      ]),
    );
    const res = await correrConCupo(env, {
      url: servidor.url,
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.deepEqual(res.resultado.modelos, {
      implementador: 'opencode:nan/deepseek-v4-flash#high',
      verificador: 'opencode:nan/glm5.3-flash#high',
    });
    assert.deepEqual(res.resultado.cupoNan, {
      periodoDesde: '2026-12-06',
      margen: 0.05,
      modelos: {
        'deepseek-v4-flash': { usados: 100000000, limite: 1000000000, restante: 0.9 },
        'glm5.3-flash': { usados: 100000000, limite: 500000000, restante: 0.8 },
      },
      usarRespaldo: false,
      motivo: '',
    });
    assert.equal(res.llamadasClaude.length, 0);
    assert.equal(res.llamadasOpencode.length, 2);
    assert.equal(servidor.peticiones.length, 1);
  });

  test('V69 C3: con el restante del verificador igual al margen corre el par principal', async (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode({ respaldo: RESPALDO, respaldoVerificador: RESPALDO_VERIFICADOR }),
      pasos: [],
    });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 0 },
        { model: 'glm5.3-flash', total_tokens: 250000000 },
      ]),
    );
    const res = await correrConCupo(env, {
      cupo: { diaRenovacion: 6, margen: 0.5, modelos: { 'deepseek-v4-flash': 1000000000, 'glm5.3-flash': 500000000 } },
      url: servidor.url,
      opencode: [pasoOpencodeImpl(), pasoOpencodeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'principal');
    assert.deepEqual(res.resultado.modelos, {
      implementador: 'opencode:nan/deepseek-v4-flash#high',
      verificador: 'opencode:nan/glm5.3-flash#high',
    });
    assert.equal(res.resultado.cupoNan.margen, 0.5);
    assert.equal(res.resultado.cupoNan.usarRespaldo, false);
    assert.equal(res.resultado.cupoNan.motivo, '');
    assert.equal(res.llamadasClaude.length, 0);
    assert.equal(res.llamadasOpencode.length, 2);
  });

  test('V69 C3: con el restante del implementador igual al margen y el verificador bajo, usa respaldoVerificador', async (t) => {
    const env = crearEntorno(t, {
      ciclo: cicloOpencode({ respaldo: RESPALDO, respaldoVerificador: RESPALDO_VERIFICADOR }),
      pasos: [],
    });
    const servidor = await crearServidorCupo(
      t,
      servirUsoNan([
        { model: 'deepseek-v4-flash', total_tokens: 500000000 },
        { model: 'glm5.3-flash', total_tokens: 400000000 },
      ]),
    );
    const res = await correrConCupo(env, {
      cupo: { diaRenovacion: 6, margen: 0.5, modelos: { 'deepseek-v4-flash': 1000000000, 'glm5.3-flash': 500000000 } },
      url: servidor.url,
      opencode: [pasoOpencodeImpl()],
      claude: [pasoClaudeVerif(hacerVeredicto('APROBADO'))],
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.parUsado, 'respaldoVerificador');
    assert.deepEqual(res.resultado.modelos, MODELOS_MIXTO);
    assert.equal(res.resultado.cupoNan.usarRespaldo, false);
    assert.equal(
      res.resultado.cupoNan.motivo,
      'cupo NaN: glm5.3-flash con 20 % restante (margen 50 %); solo el verificador pasa a Claude Code',
    );
    assert.deepEqual(res.llamadasClaude.map((l) => valorFlag(l.argv, '--model')), ['sonnet']);
    assert.deepEqual(res.llamadasOpencode.map((l) => valorFlag(l.argv, '-m')), ['nan/deepseek-v4-flash#high']);
  });

  test('V69 C3: solo cuenta como NaN un modelo nan/ de OpenCode', async (t) => {
    const casos = [
      {
        implementador: { motor: 'claude', modelo: 'nan/glm5.3-flash', effort: 'high' },
        modelos: {
          implementador: 'claude:nan/glm5.3-flash@high',
          verificador: 'claude:sonnet@high',
        },
        correr: { claude: [pasoClaudeImpl(), pasoClaudeVerif(hacerVeredicto('APROBADO'))] },
        modelosClaude: ['nan/glm5.3-flash', 'sonnet'],
      },
      {
        implementador: { motor: 'opencode', modelo: 'abc/glm5.3-flash' },
        modelos: {
          implementador: 'opencode:abc/glm5.3-flash',
          verificador: 'claude:sonnet@high',
        },
        correr: {
          opencode: [pasoOpencodeImpl()],
          claude: [pasoClaudeVerif(hacerVeredicto('APROBADO'))],
        },
        modelosClaude: ['sonnet'],
      },
    ];
    for (const caso of casos) {
      const env = crearEntorno(t, {
        ciclo: {
          implementador: caso.implementador,
          verificador: ROL_OPENCODE_VERIF,
          respaldo: RESPALDO,
          respaldoVerificador: RESPALDO_VERIFICADOR,
        },
        pasos: [],
      });
      const servidor = await crearServidorCupo(
        t,
        servirUsoNan([
          { model: 'deepseek-v4-flash', total_tokens: 0 },
          { model: 'glm5.3-flash', total_tokens: 480000000 },
        ]),
      );
      const res = await correrConCupo(env, { url: servidor.url, ...caso.correr });
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.resultado.parUsado, 'respaldoVerificador');
      assert.deepEqual(res.resultado.modelos, caso.modelos);
      assert.deepEqual(res.llamadasClaude.map((l) => valorFlag(l.argv, '--model')), caso.modelosClaude);
    }
  });
});


describe('V69 log del presupuesto de Gemini con el respaldo del verificador', () => {
  const respaldoVerificador = { motor: 'claude', modelo: 'sonnet', effort: 'high' };

  for (const caso of [
    {
      nombre: 'con cuota de Gemini',
      usage: undefined,
      log: 'uso el par con el respaldo del verificador: presupuesto diario de Gemini: ',
    },
    {
      nombre: 'sin lectura de la cuota de Gemini',
      usage: [{ fallar: true }],
      log: 'presupuesto de Gemini: no se pudo leer la cuota (agy usage termino con codigo 1); uso el par con el respaldo del verificador\n',
    },
  ]) {
    test(`V69 C10b: implementador agy y GLM bajo el margen, ${caso.nombre}: el log nombra el par mixto`, async (t) => {
      const env = crearEntorno(t, {
        ciclo: {
          implementador: 'gemini-4-hydrogen-high',
          verificador: ROL_OPENCODE_VERIF,
          respaldo: RESPALDO,
          respaldoVerificador,
        },
        pasos: [pasoImpl()],
      });
      const servidor = await crearServidorCupo(t, servirUsoNan([{ model: 'glm5.3-flash', total_tokens: 480000000 }]));
      const extraEnv = { CLAUDE_CONFIG_DIR: path.join(env.raiz, 'claude-config') };
      if (caso.usage) {
        const usagePath = path.join(env.raiz, 'usage.json');
        fs.writeFileSync(usagePath, JSON.stringify(caso.usage), 'utf8');
        extraEnv.AGY_FALSO_USAGE = usagePath;
      }
      const res = await correrConCupo(env, { url: servidor.url, claude: [pasoClaudeVerif()], extraEnv });
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.resultado.parUsado, 'respaldoVerificador');
      assert.deepEqual(res.resultado.modelos, {
        implementador: 'agy:gemini-4-hydrogen-high',
        verificador: 'claude:sonnet@high',
      });
      assert.ok(res.stderr.includes(caso.log), res.stderr);
      assert.equal(res.stderr.includes('uso el par principal'), false, res.stderr);
    });
  }
});
