import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  coincideGlob,
  decidirVeredicto,
  diferenciaInstantaneas,
  generarHallazgosMd,
  parsearPorcelain,
  validarVeredicto,
} from '../ciclo.mjs';
import { TOPE_CICLO_MS, cerrarAlTerminar, pidsDeArchivo } from '../pruebas/cerrar-procesos.mjs';

const DIR_ACTUAL = path.dirname(fileURLToPath(import.meta.url));
const DIR_SCRIPTS = path.resolve(DIR_ACTUAL, '..');
const RAIZ_SKILL = path.resolve(DIR_SCRIPTS, '..');
const RUTA_CICLO = path.join(DIR_SCRIPTS, 'ciclo.mjs');
const RUTA_AGY_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'agy-falso.mjs');
const RUTA_ESQUEMA = path.join(RAIZ_SKILL, 'esquemas', 'veredicto.json');

const CRITERIOS_3 = [
  '- C1: Primer criterio.',
  '- C2: Segundo criterio.',
  '- C3: Ultimo criterio.',
].join('\n');

function git(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function crearEntornoVerif(t, opciones = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-ciclo-'));
  t.after(() => {
    fs.rmSync(raiz, { recursive: true, force: true });
  });

  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'Verificador']);
  git(repo, ['config', 'user.email', 'verif@example.com']);
  git(repo, ['config', 'core.autocrlf', 'false']);

  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'inicial.js'), 'export const x = 1;\n', 'utf8');
  fs.mkdirSync(path.join(repo, 'fuera'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'fuera', 'protegido.js'), 'export const p = 1;\n', 'utf8');
  fs.writeFileSync(
    path.join(repo, 'probar.mjs'),
    [
      "import fs from 'node:fs';",
      "if (fs.existsSync('src/fallar-50.flag')) {",
      "  for (let i = 1; i <= 50; i++) console.log('LINEA_' + i);",
      '  process.exit(2);',
      '}',
      "process.exit(fs.existsSync('src/ok.flag') ? 0 : 1);",
    ].join('\n'),
    'utf8',
  );
  if (opciones.okInicial !== false) {
    fs.writeFileSync(path.join(repo, 'src', 'ok.flag'), '1\n', 'utf8');
  }
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'init']);

  const bloqueNombre = opciones.bloqueNombre ?? 'bloque-verif';
  const bloque = opciones.bloqueEnRepo
    ? path.join(repo, 'bloques', bloqueNombre)
    : path.join(raiz, 'bloques', bloqueNombre);
  fs.mkdirSync(bloque, { recursive: true });

  const cfg = {
    repo,
    implementador: 'gemini-4-hydrogen-high',
    verificador: 'gemini-4-argon-high',
    permitidos: ['src/**'],
    pruebasVerificador: 'tests/verificador',
    comandoPrueba: 'node probar.mjs',
    maxCorrecciones: 2,
    timeoutMinutos: 45,
    ...(opciones.ciclo ?? {}),
  };

  if (opciones.sinCicloJson !== true) {
    fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(cfg, null, 2), 'utf8');
  }
  if (opciones.sinInstruccion !== true) {
    fs.writeFileSync(
      path.join(bloque, 'instruccion.md'),
      opciones.instruccion ?? '[MODO EJECUTOR]\n\nTarea de prueba.\n',
      'utf8',
    );
  }
  if (opciones.sinCriterios !== true) {
    fs.writeFileSync(path.join(bloque, 'criterios.md'), opciones.criterios ?? CRITERIOS_3, 'utf8');
  }

  const escenario = path.join(raiz, 'escenario.json');
  if (opciones.pasos) {
    fs.writeFileSync(escenario, JSON.stringify(opciones.pasos, null, 2), 'utf8');
  }

  return { raiz, repo, bloque, escenario };
}

function correr(bloque, escenario, extraEnv = {}) {
  // cwd fuera de todo repositorio: el agy falso de C8 cambia de rama en su carpeta actual, y el script
  // tambien lo llama para leer la cuota; desde la carpeta de las pruebas cambiaria la rama del repo real.
  const res = spawnSync(process.execPath, [RUTA_CICLO, bloque], {
    timeout: TOPE_CICLO_MS,
    cwd: path.dirname(bloque),
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_AGY: RUTA_AGY_FALSO,
      AGY_FALSO_ESCENARIO: escenario,
      CICLO_PROCESOS_CMD: 'ninguno',
      ...extraEnv,
    },
  });

  const llamadasPath = `${escenario}.llamadas.jsonl`;
  const llamadas = fs.existsSync(llamadasPath)
    ? fs
        .readFileSync(llamadasPath, 'utf8')
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

  const resPath = path.join(bloque, 'resultado.json');
  const resultado = fs.existsSync(resPath) ? JSON.parse(fs.readFileSync(resPath, 'utf8')) : null;

  return { status: res.status, stdout: res.stdout, stderr: res.stderr, resultado, llamadas };
}

function flag(argv, nombre) {
  const i = argv.indexOf(nombre);
  return i !== -1 && i + 1 < argv.length ? argv[i + 1] : null;
}

function veredictoBase(veredicto = 'APROBADO', overrides = {}) {
  return {
    veredicto,
    criterios: overrides.criterios ?? [
      { id: 'C1', cumple: true, evidencia: 'ok 1' },
      { id: 'C2', cumple: true, evidencia: 'ok 2' },
      { id: 'C3', cumple: true, evidencia: 'ok 3' },
    ],
    hallazgos: overrides.hallazgos ?? [],
    resumen: overrides.resumen ?? 'Todo revisado.',
  };
}

describe('Verificacion independiente C3..C13', () => {
  test('C3 y C4: argumentos de agy, prompts exactos y conversaciones en 2 correcciones completas', (t) => {
    const env = crearEntornoVerif(t, {
      ciclo: { maxCorrecciones: 2, timeoutMinutos: 45 },
      pasos: [
        // r0 impl
        { escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'conv-impl-A', status: 'SUCCESS' } },
        // r0 verif -> CAMBIOS
        {
          salida: {
            conversation_id: 'conv-verif-B',
            status: 'SUCCESS',
            structured_output: veredictoBase('CAMBIOS', {
              hallazgos: [{ archivo: 'src/a.js', linea: 1, criterio: 'C1', bloqueante: true, descripcion: 'Falla r0' }],
            }),
          },
        },
        // r1 impl
        { escribir: { 'src/a.js': 'v1' }, salida: { conversation_id: 'conv-impl-A', status: 'SUCCESS' } },
        // r1 verif -> CAMBIOS
        {
          salida: {
            conversation_id: 'conv-verif-B',
            status: 'SUCCESS',
            structured_output: veredictoBase('CAMBIOS', {
              hallazgos: [{ archivo: 'src/a.js', linea: 2, criterio: 'C2', bloqueante: true, descripcion: 'Falla r1' }],
            }),
          },
        },
        // r2 impl (segunda correccion)
        { escribir: { 'src/a.js': 'v2' }, salida: { conversation_id: 'conv-impl-A', status: 'SUCCESS' } },
        // r2 verif (segunda reverificacion) -> APROBADO
        {
          salida: {
            conversation_id: 'conv-verif-B',
            status: 'SUCCESS',
            structured_output: veredictoBase('APROBADO'),
          },
        },
      ],
    });

    const res = correr(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.correcciones, 2);
    assert.equal(res.llamadas.length, 6);

    for (let i = 0; i < res.llamadas.length; i += 1) {
      const { argv, cwd } = res.llamadas[i];
      const esVerif = i % 2 === 1;
      assert.equal(cwd, env.repo);
      assert.equal(argv.includes('--dangerously-skip-permissions'), false);
      assert.equal(flag(argv, '--mode'), 'accept-edits');
      assert.equal(flag(argv, '--output-format'), 'json');
      assert.equal(flag(argv, '--print-timeout'), '45m');
      assert.equal(flag(argv, '--model'), esVerif ? 'gemini-4-argon-high' : 'gemini-4-hydrogen-high');
      const prompt = flag(argv, '-p');
      assert.ok(prompt.startsWith('[MODO EJECUTOR] '));

      if (esVerif) {
        assert.equal(flag(argv, '--json-schema'), RUTA_ESQUEMA);
      } else {
        assert.equal(argv.includes('--json-schema'), false);
      }
    }

    // Conversaciones en r0, r1 y r2 sin cruzarse
    assert.equal(res.llamadas[0].argv.includes('--conversation'), false);
    assert.equal(res.llamadas[1].argv.includes('--conversation'), false);
    assert.equal(flag(res.llamadas[2].argv, '--conversation'), 'conv-impl-A');
    assert.equal(flag(res.llamadas[3].argv, '--conversation'), 'conv-verif-B');
    assert.equal(flag(res.llamadas[4].argv, '--conversation'), 'conv-impl-A');
    assert.equal(flag(res.llamadas[5].argv, '--conversation'), 'conv-verif-B');

    assert.ok(flag(res.llamadas[2].argv, '-p').includes(path.join(env.bloque, 'hallazgos-r1.md')));
    assert.ok(flag(res.llamadas[3].argv, '-p').includes(path.join(env.bloque, 'hallazgos-r1.md')));
    assert.ok(flag(res.llamadas[4].argv, '-p').includes(path.join(env.bloque, 'hallazgos-r2.md')));
    assert.ok(flag(res.llamadas[5].argv, '-p').includes(path.join(env.bloque, 'hallazgos-r2.md')));
  });

  test('C5: decision efectiva y truncado a 40 lineas en hallazgo sintetico cuando comandoPrueba falla', (t) => {
    assert.equal(decidirVeredicto(veredictoBase('CAMBIOS')), 'CAMBIOS');

    const env = crearEntornoVerif(t, {
      pasos: [
        {
          escribir: { 'src/fallar-50.flag': '1' },
          salida: { conversation_id: 'ci', status: 'SUCCESS' },
        },
        {
          salida: {
            conversation_id: 'cv',
            status: 'SUCCESS',
            structured_output: veredictoBase('APROBADO'),
          },
        },
        {
          borrar: ['src/fallar-50.flag'],
          salida: { conversation_id: 'ci', status: 'SUCCESS' },
        },
        {
          salida: {
            conversation_id: 'cv',
            status: 'SUCCESS',
            structured_output: veredictoBase('APROBADO'),
          },
        },
      ],
    });

    const res = correr(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.correcciones, 1);

    const h1 = fs.readFileSync(path.join(env.bloque, 'hallazgos-r1.md'), 'utf8');
    assert.ok(h1.includes('El verificador aprobo pero `node probar.mjs` termino con codigo 2. Ultimas lineas:'));
    assert.equal(h1.includes('LINEA_10'), false);
    assert.ok(h1.includes('LINEA_11'));
    assert.ok(h1.includes('LINEA_50'));
  });

  test('C6: maxCorrecciones=1 con APROBADO en ronda 1 termina en APROBADO', (t) => {
    const env = crearEntornoVerif(t, {
      ciclo: { maxCorrecciones: 1 },
      pasos: [
        { escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
        {
          salida: {
            conversation_id: 'cv',
            status: 'SUCCESS',
            structured_output: veredictoBase('CAMBIOS', {
              hallazgos: [{ archivo: 'src/a.js', bloqueante: true, descripcion: 'Corregir' }],
            }),
          },
        },
        { escribir: { 'src/a.js': 'v1' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
        {
          salida: {
            conversation_id: 'cv',
            status: 'SUCCESS',
            structured_output: veredictoBase('APROBADO'),
          },
        },
      ],
    });

    const res = correr(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.codigo, 'OK');
    assert.equal(res.resultado.correcciones, 1);
    assert.equal(res.llamadas.length, 4);
  });

  test('C7: archivo sucio previo que vuelve a quedar igual que HEAD cuenta como cambio y dispara control', (t) => {
    const env = crearEntornoVerif(t, {
      pasos: [
        {
          // Restaura el contenido original de HEAD en fuera/protegido.js
          escribir: { 'fuera/protegido.js': 'export const p = 1;\n' },
          salida: { conversation_id: 'ci', status: 'SUCCESS' },
        },
      ],
    });
    // Ensuciar fuera/protegido.js ANTES de iniciar el ciclo
    fs.writeFileSync(path.join(env.repo, 'fuera', 'protegido.js'), 'export const p = 999;\n', 'utf8');

    const res = correr(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'FUERA_DE_PERMITIDOS');
    assert.equal(res.resultado.motivo, 'el implementador modifico archivos fuera de permitidos: fuera/protegido.js');
    assert.equal(res.llamadas.length, 1);
  });

  test('C7: renombre git real (git mv) con espacios y tildes es detectado en ambas rutas', (t) => {
    const env = crearEntornoVerif(t, { pasos: [] });
    const origen = 'src/carpeta con espacio/origen señal.js';
    const destino = 'src/carpeta con espacio/destino camión.js';
    fs.mkdirSync(path.join(env.repo, 'src', 'carpeta con espacio'), { recursive: true });
    fs.writeFileSync(path.join(env.repo, origen), 'export const v = 123;\n', 'utf8');
    git(env.repo, ['add', '-A']);
    git(env.repo, ['commit', '-m', 'archivo con tilde']);

    git(env.repo, ['mv', origen, destino]);
    const porcelain = execFileSync('git', ['-C', env.repo, 'status', '--porcelain=v1', '-z', '-uall']);
    const rutas = parsearPorcelain(porcelain);
    assert.deepEqual(rutas.sort(), [destino, origen].sort());
  });

  test('C8: cambio de rama sin commit nuevo escala de inmediato con HEAD_CAMBIO', (t) => {
    const env = crearEntornoVerif(t, { pasos: [] });
    const agyCambiaRama = path.join(env.raiz, 'agy-rama.mjs');
    fs.writeFileSync(
      agyCambiaRama,
      [
        "import { execFileSync } from 'node:child_process';",
        "execFileSync('git', ['checkout', '-b', 'otra-rama'], { cwd: process.cwd(), stdio: 'ignore' });",
        'console.log(JSON.stringify({ conversation_id: "ci", status: "SUCCESS" }));',
      ].join('\n'),
      'utf8',
    );

    const res = correr(env.bloque, env.escenario, { CICLO_AGY: agyCambiaRama });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'HEAD_CAMBIO');
    assert.match(
      res.resultado.motivo,
      /^HEAD o la rama cambio durante el turno del implementador \(antes \S+ [0-9a-f]{40}, despues otra-rama [0-9a-f]{40}\)$/,
    );
  });

  test('C9: variantes de cuota con status ERROR escalan SIN_CUOTA, pero status SUCCESS con palabra quota NO escala', (t) => {
    for (const textoCuota of ['Quota exceeded', 'Sin cuota disponible', 'rate limit reached']) {
      const envErr = crearEntornoVerif(t, {
        pasos: [{ salida: { status: 'ERROR', response: textoCuota }, codigoSalida: 1 }],
      });
      const rErr = correr(envErr.bloque, envErr.escenario);
      assert.equal(rErr.status, 1);
      assert.equal(rErr.resultado.codigo, 'SIN_CUOTA');
      assert.equal(rErr.llamadas.length, 1);
    }

    const envOk = crearEntornoVerif(t, {
      pasos: [
        {
          escribir: { 'src/a.js': 'export const quota = 1;\n' },
          salida: {
            conversation_id: 'ci',
            status: 'SUCCESS',
            response: 'Implemented quota and rate limit check for RESOURCE_EXHAUSTED',
          },
        },
        {
          salida: {
            conversation_id: 'cv',
            status: 'SUCCESS',
            response: 'Verified quota and cuota handling',
            structured_output: veredictoBase('APROBADO'),
          },
        },
      ],
    });
    const rOk = correr(envOk.bloque, envOk.escenario);
    assert.equal(rOk.status, 0);
    assert.equal(rOk.resultado.estado, 'APROBADO');
    assert.equal(rOk.resultado.codigo, 'OK');
  });

  test('C10: veredicto ausente o invalido reintenta con --conversation y escala al segundo fallo', (t) => {
    const env = crearEntornoVerif(t, {
      pasos: [
        { escribir: { 'src/a.js': '1' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
        {
          salida: {
            conversation_id: 'cv-99',
            status: 'SUCCESS',
            structured_output: { veredicto: 'INVALIDO', criterios: [], hallazgos: [] },
          },
        },
        {
          salida: {
            conversation_id: 'cv-99',
            status: 'SUCCESS',
            structured_output: { veredicto: 'INVALIDO', criterios: [], hallazgos: [] },
          },
        },
      ],
    });

    const res = correr(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'VEREDICTO_INVALIDO');
    assert.equal(res.resultado.motivo, 'el verificador no devolvio un veredicto valido: veredicto ausente o invalido');
    assert.equal(res.llamadas.length, 3);
    assert.equal(flag(res.llamadas[2].argv, '--conversation'), 'cv-99');
  });

  test('C11: maxCorrecciones no entero y campos obligatorios faltantes salen con codigo 2 y 0 llamadas', (t) => {
    const eFloat = crearEntornoVerif(t, { ciclo: { maxCorrecciones: 1.5 }, pasos: [] });
    const rFloat = correr(eFloat.bloque, eFloat.escenario);
    assert.equal(rFloat.status, 2);
    assert.equal(rFloat.resultado.estado, 'ERROR');
    assert.equal(rFloat.resultado.motivo, 'configuracion: maxCorrecciones debe ser un entero >= 0');
    assert.equal(rFloat.llamadas.length, 0);

    for (const campo of ['repo', 'implementador', 'verificador', 'comandoPrueba']) {
      const eCampo = crearEntornoVerif(t, { ciclo: { [campo]: '   ' }, pasos: [] });
      const rCampo = correr(eCampo.bloque, eCampo.escenario);
      assert.equal(rCampo.status, 2);
      assert.equal(rCampo.resultado.estado, 'ERROR');
      assert.equal(rCampo.resultado.motivo, `configuracion: falta el campo ${campo}`);
      assert.equal(rCampo.llamadas.length, 0);
    }
  });

  test('C12: resultado.json tiene todos los campos, stdout es solo ese JSON, y archivos md son UTF-8 sin BOM', (t) => {
    const env = crearEntornoVerif(t, {
      pasos: [
        { escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
        {
          salida: {
            conversation_id: 'cv',
            status: 'SUCCESS',
            structured_output: veredictoBase('CAMBIOS', {
              criterios: [
                { id: 'C1', cumple: false, evidencia: 'Fallo C1' },
                { id: 'C2', cumple: true, evidencia: 'ok' },
                { id: 'C3', cumple: true, evidencia: 'ok' },
              ],
              hallazgos: [
                { archivo: 'src/a.js', linea: 4, criterio: 'C1', bloqueante: true, descripcion: 'Bloqueante 1' },
                { archivo: 'src/a.js', bloqueante: false, descripcion: 'Detalle 1' },
              ],
            }),
          },
        },
        { escribir: { 'src/a.js': 'v1' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
        {
          salida: {
            conversation_id: 'cv',
            status: 'SUCCESS',
            structured_output: veredictoBase('APROBADO'),
          },
        },
      ],
    });

    const res = correr(env.bloque, env.escenario);
    assert.equal(res.status, 0);

    const clavesEsperadas = [
      'accesosFuera',
      'accesosNegados',
      'accesosTemporal',
      'accesosVariable',
      'archivosImplementador',
      'archivosVerificador',
      'bloque',
      'codigo',
      'consumo',
      'conversaciones',
      'correcciones',
      'criterios',
      'cuotaGemini',
      'cupoNan',
      'detalles',
      'duracionSegundos',
      'estado',
      'hallazgosPendientes',
      'horaInicio',
      'modelos',
      'motivo',
      'parUsado',
      'permisosAgy',
      'presupuestoGemini',
      'procesosCerrados',
      'pruebaFinal',
      'resumenVerificador',
      'salidasMovidas',
      'senalesDebilitamiento',
      'turnosSinAuditar',
    ];
    assert.deepEqual(Object.keys(res.resultado).sort(), clavesEsperadas);
    assert.equal(res.stdout, fs.readFileSync(path.join(env.bloque, 'resultado.json'), 'utf8'));

    for (const archivoMd of ['verificacion.md', 'hallazgos-r1.md']) {
      const buf = fs.readFileSync(path.join(env.bloque, archivoMd));
      assert.equal(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, false);
      const txt = buf.toString('utf8');
      assert.ok(txt.startsWith('[MODO EJECUTOR]\n'));
    }
  });

  test('C14: comandoPrueba que no termina mata arbol completo (incluido nieto), deja codigo null y genera descripcion exacta', (t) => {
    const cerrar = cerrarAlTerminar(t);
    const env = crearEntornoVerif(t, {
      ciclo: { timeoutMinutos: 35, maxCorrecciones: 0 },
      pasos: [
        { escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
        {
          salida: {
            conversation_id: 'cv',
            status: 'SUCCESS',
            structured_output: veredictoBase('APROBADO'),
          },
        },
      ],
    });

    const pidHijoPath = path.join(env.raiz, 'hijo.pid');
    const pidNietoPath = path.join(env.raiz, 'nieto.pid');
    cerrar(pidsDeArchivo(pidHijoPath), 'colgado-arbol.mjs');
    cerrar(pidsDeArchivo(pidNietoPath), 'nieto.mjs');
    fs.writeFileSync(
      path.join(env.repo, 'nieto.mjs'),
      [
        "import fs from 'node:fs';",
        `fs.writeFileSync(${JSON.stringify(pidNietoPath)}, String(process.pid), 'utf8');`,
        'setInterval(() => {}, 1000);',
      ].join('\n'),
      'utf8',
    );
    fs.writeFileSync(
      path.join(env.repo, 'colgado-arbol.mjs'),
      [
        "import { spawn } from 'node:child_process';",
        "import fs from 'node:fs';",
        `fs.writeFileSync(${JSON.stringify(pidHijoPath)}, String(process.pid), 'utf8');`,
        "const nieto = spawn(process.execPath, ['nieto.mjs'], { stdio: 'ignore', windowsHide: true });",
        "console.log('INICIO_PRUEBA_COLGADA');",
        'setInterval(() => {}, 1000);',
      ].join('\n'),
      'utf8',
    );
    git(env.repo, ['add', 'nieto.mjs', 'colgado-arbol.mjs']);
    git(env.repo, ['commit', '-m', 'scripts arbol colgado']);

    const cfgPath = path.join(env.bloque, 'ciclo.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.comandoPrueba = 'node colgado-arbol.mjs';
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');

    const res = correr(env.bloque, env.escenario, { CICLO_TIMEOUT_PRUEBA_MS: '1500' });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'NO_CONVERGE');
    assert.equal(res.resultado.pruebaFinal.codigo, null);
    assert.equal(
      res.resultado.hallazgosPendientes[0].descripcion,
      'El verificador aprobo pero `node colgado-arbol.mjs` no termino en 35 minutos y se detuvo. Ultimas lineas:\nINICIO_PRUEBA_COLGADA',
    );

    const pidHijo = Number.parseInt(fs.readFileSync(pidHijoPath, 'utf8'), 10);
    const pidNieto = Number.parseInt(fs.readFileSync(pidNietoPath, 'utf8'), 10);
    assert.throws(() => process.kill(pidHijo, 0), { code: 'ESRCH' });
    assert.throws(() => process.kill(pidNieto, 0), { code: 'ESRCH' });
  });

  test('C15: turno de agy que no termina escala con TIEMPO_AGOTADO mostrando timeoutMinutos + 10', (t) => {
    const env = crearEntornoVerif(t, {
      ciclo: { timeoutMinutos: 20 },
      pasos: [
        { escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
        { esperarMs: 30000 },
      ],
    });

    const res = correr(env.bloque, env.escenario, { CICLO_TIMEOUT_AGY_MS: '1200' });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'TIEMPO_AGOTADO');
    assert.equal(res.resultado.motivo, 'el turno del verificador supero el limite de 30 minutos');
  });

  test('C16: multibyte partido entre dos writes en implementador y verificador llega intacto a logs y resultado.json', (t) => {
    const env = crearEntornoVerif(t, {
      pasos: [
        {
          escribir: { 'src/a.js': 'export const ok = true;\n' },
          salidaPartida: {
            salida: {
              conversation_id: 'ci-mb',
              status: 'SUCCESS',
              response: ' Implementación con ñ, áéíóú, € y 🚀 ',
            },
            pausaMs: 50,
          },
        },
        {
          salidaPartida: {
            salida: {
              conversation_id: 'cv-mb',
              status: 'SUCCESS',
              structured_output: veredictoBase('APROBADO', {
                resumen: 'Verificación exitosa: señal, camión, piñata y 🚀',
              }),
            },
            pausaMs: 50,
          },
        },
      ],
    });

    const res = correr(env.bloque, env.escenario);
    assert.equal(res.status, 0);
    assert.equal(res.resultado.resumenVerificador, 'Verificación exitosa: señal, camión, piñata y 🚀');

    const logImpl = JSON.parse(fs.readFileSync(path.join(env.bloque, 'logs', 'r0-implementador.json'), 'utf8'));
    assert.equal(logImpl.response, ' Implementación con ñ, áéíóú, € y 🚀 ');
    const logVerif = JSON.parse(fs.readFileSync(path.join(env.bloque, 'logs', 'r0-verificador.json'), 'utf8'));
    assert.equal(logVerif.structured_output.resumen, 'Verificación exitosa: señal, camión, piñata y 🚀');
  });

  test('C17: error inesperado en ronda 1 escala con ERROR_INTERNO y conserva estado acumulado en resultado.json y stdout', (t) => {
    const env = crearEntornoVerif(t, {
      pasos: [
        { escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'ci-acum', status: 'SUCCESS' } },
        {
          salida: {
            conversation_id: 'cv-acum',
            status: 'SUCCESS',
            structured_output: veredictoBase('CAMBIOS', {
              hallazgos: [{ archivo: 'src/a.js', bloqueante: true, descripcion: 'Falla r0' }],
            }),
          },
        },
        {
          borrarRecursivo: ['.git'],
          salida: { conversation_id: 'ci-acum', status: 'SUCCESS' },
        },
      ],
    });

    const res = correr(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'ERROR_INTERNO');
    assert.ok(res.resultado.motivo.startsWith('error interno: '));
    assert.equal(res.resultado.correcciones, 1);
    assert.deepEqual(res.resultado.conversaciones, { implementador: 'ci-acum', verificador: 'cv-acum' });
    assert.deepEqual(res.resultado.archivosImplementador, ['src/a.js']);
    assert.equal(res.stdout, fs.readFileSync(path.join(env.bloque, 'resultado.json'), 'utf8'));
  });

  test('C18: repo sin commits sale con exit 2, motivo exacto y 0 llamadas a agy', (t) => {
    const env = crearEntornoVerif(t, { pasos: [] });
    const repoVacio = path.join(env.raiz, 'repo-vacio');
    fs.mkdirSync(repoVacio, { recursive: true });
    git(repoVacio, ['init']);

    const cfgPath = path.join(env.bloque, 'ciclo.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.repo = repoVacio;
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');

    const res = correr(env.bloque, env.escenario);
    assert.equal(res.status, 2);
    assert.equal(res.resultado.estado, 'ERROR');
    assert.equal(res.resultado.codigo, 'CONFIGURACION');
    assert.equal(res.resultado.motivo, `configuracion: repo sin commits (no hay HEAD): ${repoVacio}`);
    assert.equal(res.llamadas.length, 0);
  });

  test('C19: ignorar excluye archivos de implementador y verificador fuera de su carpeta, falla sin ignorar y valida formato', (t) => {
    const envOk = crearEntornoVerif(t, {
      ciclo: {
        pruebasVerificador: 'tests/verificador',
        ignorar: ['coverage/**', '.cache/*.tmp'],
      },
      pasos: [
        {
          escribir: { 'src/a.js': 'ok', 'coverage/lcov.info': '123', '.cache/a.tmp': 'x' },
          salida: { conversation_id: 'ci', status: 'SUCCESS' },
        },
        {
          escribir: { 'tests/verificador/v.test.js': 'ok', 'coverage/verif-summary.json': '{}' },
          salida: {
            conversation_id: 'cv',
            status: 'SUCCESS',
            structured_output: veredictoBase('APROBADO'),
          },
        },
      ],
    });

    const rOk = correr(envOk.bloque, envOk.escenario);
    assert.equal(rOk.status, 0);
    assert.equal(rOk.resultado.estado, 'APROBADO');
    assert.deepEqual(rOk.resultado.archivosImplementador, ['src/a.js']);
    assert.deepEqual(rOk.resultado.archivosVerificador, ['tests/verificador/v.test.js']);

    // El mismo artefacto del verificador fuera de su carpeta SIN ignorar escala
    const envSin = crearEntornoVerif(t, {
      ciclo: { pruebasVerificador: 'tests/verificador' },
      pasos: [
        { escribir: { 'src/a.js': 'ok' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
        {
          escribir: { 'coverage/verif-summary.json': '{}' },
          salida: {
            conversation_id: 'cv',
            status: 'SUCCESS',
            structured_output: veredictoBase('APROBADO'),
          },
        },
      ],
    });
    const rSin = correr(envSin.bloque, envSin.escenario);
    assert.equal(rSin.status, 1);
    assert.equal(rSin.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
    assert.equal(
      rSin.resultado.motivo,
      'el verificador modifico archivos fuera de su carpeta: coverage/verif-summary.json',
    );

    for (const invalido of ['coverage/**', ['coverage/**', '   '], [123]]) {
      const envInv = crearEntornoVerif(t, { ciclo: { ignorar: invalido }, pasos: [] });
      const rInv = correr(envInv.bloque, envInv.escenario);
      assert.equal(rInv.status, 2);
      assert.equal(rInv.resultado.estado, 'ERROR');
      assert.equal(rInv.resultado.motivo, 'configuracion: ignorar debe ser un arreglo de globs');
      assert.equal(rInv.llamadas.length, 0);
    }
  });
});
