// Pruebas del verificador independiente del bloque o1-motor-opencode.
// Casos que el implementador no cubre: limites exactos, segundo y ultimo
// elemento, mayusculas en el motor, turnos del verificador y comandos con
// comillas en la auditoria.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  auditarAccesosOpencode,
  contenidoConfigOpencode,
  parsearSalidaOpencode,
} from '../ciclo.mjs';

const DIR_ACTUAL = path.dirname(fileURLToPath(import.meta.url));
const DIR_SCRIPTS = path.resolve(DIR_ACTUAL, '..');
const RAIZ_SKILL = path.resolve(DIR_SCRIPTS, '..');
const RUTA_CICLO = path.join(DIR_SCRIPTS, 'ciclo.mjs');
const RUTA_OPENCODE_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'opencode-falso.mjs');

const CRITERIOS_3 = [
  '- C1: Primer criterio.',
  '- C2: Segundo criterio.',
  '- C3: Ultimo criterio.',
].join('\n');

// ---------------------------------------------------------------- unidades

function eventoTexto(sessionID, texto) {
  return { type: 'text', sessionID, part: { type: 'text', text: texto } };
}

function eventoPaso(sessionID, tokens = {}) {
  return {
    type: 'step_finish',
    sessionID,
    part: {
      tokens: {
        input: tokens.input ?? 0,
        output: tokens.output ?? 0,
        reasoning: tokens.reasoning ?? 0,
        cache: { read: tokens.cacheRead ?? 0, write: tokens.cacheWrite ?? 0 },
      },
    },
  };
}

function eventoHerramienta(sessionID, tool, input, estado = {}) {
  return {
    type: 'tool_use',
    sessionID,
    part: { type: 'tool', tool, state: { status: 'completed', input, output: 'ok', ...estado } },
  };
}

describe('V-o. contenidoConfigOpencode (C2)', () => {
  test('usa / como separador, quita / final y trae las cuatro reglas en orden', () => {
    const config = JSON.parse(contenidoConfigOpencode('C:\\trabajo\\bloques\\3-bloque\\'));
    assert.deepEqual(config, {
      permissions: [
        { action: 'external_directory', resource: '*', effect: 'deny' },
        { action: 'external_directory', resource: 'C:/trabajo/bloques/3-bloque/*', effect: 'allow' },
        { action: 'webfetch', resource: '*', effect: 'deny' },
        { action: 'websearch', resource: '*', effect: 'deny' },
      ],
    });
  });

  test('la regla allow no deja acceso a la carpeta padre del bloque', () => {
    const config = JSON.parse(contenidoConfigOpencode('C:/trabajo/bloques/3-bloque'));
    const allow = config.permissions.find((r) => r.effect === 'allow');
    assert.equal(allow.resource.endsWith('/*'), true);
    assert.equal(allow.resource.includes('bloques/3-bloque'), true);
    assert.equal(allow.resource.includes('bloques/*'), false);
  });
});

describe('V-o. parsearSalidaOpencode (C3)', () => {
  test('los saltos CRLF y los espacios alrededor no rompen el JSONL', () => {
    const stdout = [
      '  ',
      JSON.stringify(eventoTexto('s1', 'uno')),
      JSON.stringify(eventoPaso('s1', { input: 1, output: 1, reasoning: 1, cacheRead: 1 })),
      JSON.stringify(eventoTexto('s1', 'dos')),
      ' ',
    ].join('\r\n');
    const r = parsearSalidaOpencode(stdout);
    assert.equal(r.sessionID, 's1');
    assert.equal(r.texto, 'dos');
    assert.deepEqual(r.tokens, { input: 1, output: 1, reasoning: 1, cacheRead: 1 });
    assert.deepEqual(r.errores, []);
  });

  test('toma el primer sessionID no vacio aunque el primer evento lo traiga vacio', () => {
    const stdout = [
      JSON.stringify(eventoTexto('', 'sin sesion')),
      JSON.stringify(eventoPaso('')),
      JSON.stringify(eventoTexto('s-segundo', 'fin')),
    ].join('\n');
    const r = parsearSalidaOpencode(stdout);
    assert.equal(r.sessionID, 's-segundo');
  });

  test('los tokens no numericos no cuentan, la cache.write no se suma y un negativo suma tal cual', () => {
    const stdout = [
      JSON.stringify({ type: 'step_finish', sessionID: 's', part: { tokens: null } }),
      JSON.stringify({
        type: 'step_finish',
        sessionID: 's',
        part: { tokens: { input: '2', output: -1, cache: { read: 7, write: 9 } } },
      }),
      JSON.stringify({ type: 'step_finish', sessionID: 's', part: {} }),
    ].join('\n');
    const r = parsearSalidaOpencode(stdout);
    // El '2' entre comillas no es numero: no cuenta. Un -1 finito suma tal cual.
    assert.deepEqual(r.tokens, { input: 0, output: -1, reasoning: 0, cacheRead: 7 });
  });

  test('un text con part.text no string se ignora y un texto previo se conserva', () => {
    const stdout = [
      JSON.stringify(eventoTexto('s', 'valido')),
      JSON.stringify({ type: 'text', sessionID: 's', part: { text: 42 } }),
      JSON.stringify({ type: 'text', sessionID: 's', part: { otro: true } }),
    ].join('\n');
    const r = parsearSalidaOpencode(stdout);
    assert.equal(r.texto, 'valido');
  });

  test('un {[ de mas y un arrastre de lineas abiertas no se cuentan como tokens', () => {
    const stdout = [
      JSON.stringify(eventoPaso('s', { input: 3, output: 3, reasoning: 3, cacheRead: 3 })),
      '{"type":"step_finish","part":{"tokens":{"input":100,"output":100}}}   truncado sin }',
      '{"type":"step_finish","part":{"tokens":{"input":',
      '{ noo {"type":"step_finish"',
    ].join('\n');
    const r = parsearSalidaOpencode(stdout);
    assert.deepEqual(r.tokens, { input: 3, output: 3, reasoning: 3, cacheRead: 3 });
    assert.deepEqual(r.errores, []);
  });

  test('un array JSON o una sola palabra devuelven neutro sin lanzar', () => {
    const neutro = {
      sessionID: null,
      texto: null,
      tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0 },
      errores: [],
    };
    assert.deepEqual(parsearSalidaOpencode('[1,2,3]'), neutro);
    assert.deepEqual(parsearSalidaOpencode('   '), neutro);
    assert.deepEqual(parsearSalidaOpencode(undefined), neutro);
  });
});

describe('V-o. auditarAccesosOpencode (C10)', () => {
  const ALCANCE = {
    repo: 'C:/trabajo/repo',
    bloqueDir: 'C:/trabajo/bloques/3-bloque',
  };
  const auditar = (eventos) => auditarAccesosOpencode(eventos, ALCANCE);

  test('rutas dentro del bloque con separador invertido y mayuscula no se marcan', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'write', { filePath: 'C:\\TRABAJO\\bloques\\3-bloque\\hallazgos.md' }),
      eventoHerramienta('s', 'edit', { path: '/c/trabajo/bloques/3-bloque/x.md' }),
      eventoHerramienta('s', 'read', { filePath: 'C:/trabajo/bloques/3-bloque' }),
    ]);
    assert.deepEqual(accesos, []);
  });

  // Actualizado en el bloque o1b: la auditoria ahora normaliza los `..` de las
  // rutas absolutas (C3), asi que una ruta que escapa del repo si se marca.
  test('una ruta con .. se normaliza antes de comparar: la que sale se marca y la que vuelve no', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'read', { filePath: 'C:\\Trabajo\\Repo\\src\\a.js' }),
      eventoHerramienta('s', 'read', { path: '/c/TRABAJO/repo/../repo/src/b.js' }),
      eventoHerramienta('s', 'read', { filePath: 'C:/trabajo/repo/../../otra/robo.txt' }),
    ]);
    assert.deepEqual(accesos, [
      { herramienta: 'read', detalle: 'C:/trabajo/repo/../../otra/robo.txt', negado: false, escritura: false, clase: 'fuera' },
    ]);
  });

  test('subcarpetas del repo con prefijo parecido pero distinto de carpeta se marcan', () => {
    const accesos = auditar([eventoHerramienta('s', 'read', { filePath: 'C:/trabajo/repo-vecino/x.js' })]);
    assert.deepEqual(accesos, [
      { herramienta: 'read', detalle: 'C:/trabajo/repo-vecino/x.js', negado: false, escritura: false, clase: 'fuera' },
    ]);
  });

  test('git -C dentro del repo y con ruta relativa no se marcan', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'shell', { command: 'git -C C:/trabajo/repo status' }),
      eventoHerramienta('s', 'shell', { command: 'git -C src status' }),
      eventoHerramienta('s', 'bash', { command: 'ls src' }),
    ]);
    assert.deepEqual(accesos, []);
  });

  test('comandos con comillas que salen, C: solo y opcion --out=ruta fuera se marcan', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'shell', { command: 'type "C:\\otra\\a.txt"' }),
      eventoHerramienta('s', 'shell', { command: 'robocopy src C:' }),
      eventoHerramienta('s', 'shell', { command: 'node build.mjs --out=C:/otra/dist' }),
      eventoHerramienta('s', 'shell', { command: 'git -C .. rev-parse HEAD' }),
    ]);
    assert.deepEqual(
      accesos.map((a) => a.detalle),
      ['type "C:\\otra\\a.txt"', 'robocopy src C:', 'node build.mjs --out=C:/otra/dist', 'git -C .. rev-parse HEAD'],
    );
  });

  test('un Permission denied en una ruta dentro del repo se marca como negado, sin duplicar', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'edit', { filePath: 'C:/trabajo/repo/src/a.js' }, {
        status: 'error',
        error: 'Permission denied: edit src/a.js',
      }),
      eventoHerramienta('s', 'webfetch', { url: 'https://ejemplo.test' }, {
        status: 'error',
        error: 'Permission denied: webfetch',
      }),
    ]);
    assert.deepEqual(accesos, [
      { herramienta: 'edit', detalle: 'C:/trabajo/repo/src/a.js', negado: true, escritura: false, clase: 'negado' },
      { herramienta: 'webfetch', detalle: 'https://ejemplo.test', negado: true, escritura: false, clase: 'fuera' },
    ]);
  });

  test('el detalle de un command largo que sale se recorta a 200 y url gana sobre filePath', () => {
    const comando = `type C:/otra/${'x'.repeat(240)}.txt`;
    const accesos = auditar([
      eventoHerramienta('s', 'shell', { url: 'primero', filePath: 'a', command: comando, pattern: 'c' }),
    ]);
    assert.equal(accesos.length, 1);
    assert.equal(accesos[0].detalle.length, 200);
    assert.equal(accesos[0].detalle, comando.slice(0, 200));
  });

  test('tool_use con part.type tool y sin evento.type externo, y eventos argumento invalido', () => {
    const accesos = auditarAccesosOpencode(
      [
        { part: { type: 'tool', tool: 'websearch', state: { input: { query: 'claves' } } } },
        { type: 'step_finish', part: {} },
        null,
        'texto',
      ],
      ALCANCE,
    );
    assert.deepEqual(accesos, [
      { herramienta: 'websearch', detalle: 'claves', negado: false, escritura: false, clase: 'fuera' },
    ]);
    assert.deepEqual(auditarAccesosOpencode(null, ALCANCE), []);
    assert.deepEqual(auditarAccesosOpencode(undefined, ALCANCE), []);
  });
});

// --------------------------------------------------------- punta a punta

function gitRepo(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { windowsHide: true, stdio: 'ignore' });
}

function crearEntorno(t, { ciclo = {}, pasos } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-opencode-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));

  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'inicial.js'), 'export const x = 1;\n', 'utf8');
  fs.writeFileSync(
    path.join(repo, 'probar.mjs'),
    [
      "import fs from 'node:fs';",
      "process.exit(fs.existsSync('src/ok.flag') ? 0 : 1);",
    ].join('\n'),
    'utf8',
  );
  fs.mkdirSync(path.join(repo, 'tests', 'verificador'), { recursive: true });
  gitRepo(repo, ['init']);
  gitRepo(repo, ['config', 'user.name', 'Verificador']);
  gitRepo(repo, ['config', 'user.email', 'verif@example.com']);
  gitRepo(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'src', 'ok.flag'), '1\n', 'utf8');
  gitRepo(repo, ['add', '-A']);
  gitRepo(repo, ['commit', '-m', 'init']);

  const bloque = path.join(raiz, 'bloques', 'bloque-v-o');
  fs.mkdirSync(bloque, { recursive: true });
  const cfg = {
    repo,
    implementador: { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' },
    verificador: { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' },
    permitidos: ['src/**'],
    pruebasVerificador: 'tests/verificador',
    comandoPrueba: 'node probar.mjs',
    maxCorrecciones: 2,
    timeoutMinutos: 45,
    ...ciclo,
  };
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(cfg, null, 2), 'utf8');
  fs.writeFileSync(
    path.join(bloque, 'instruccion.md'),
    '[MODO EJECUTOR]\n\nTarea de prueba del bloque v-o.\n',
    'utf8',
  );
  fs.writeFileSync(path.join(bloque, 'criterios.md'), CRITERIOS_3, 'utf8');

  const escenario = path.join(raiz, 'escenario-opencode.json');
  if (pasos) fs.writeFileSync(escenario, JSON.stringify(pasos, null, 2), 'utf8');
  return { raiz, repo, bloque, escenario, bloqueNombre: 'bloque-v-o' };
}

function veredicto(valor, criterios = { C1: true, C2: true, C3: true }, hallazgos = []) {
  return {
    veredicto: valor,
    criterios: Object.keys(criterios).map((id) => ({
      id,
      cumple: criterios[id],
      evidencia: `Evidencia de ${id}`,
    })),
    hallazgos,
    resumen: 'resumen de prueba',
  };
}

function correr(bloque, escenario, extraEnv = {}) {
  const res = spawnSync(process.execPath, [RUTA_CICLO, bloque], {
    cwd: path.dirname(bloque),
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_OPENCODE: RUTA_OPENCODE_FALSO,
      OPENCODE_FALSO_ESCENARIO: escenario,
      CICLO_ESTADO_CUOTA: path.join(path.dirname(bloque), '..', 'estado-cuota', 'cuota.json'),
      CICLO_CUPO_NAN: path.join(path.dirname(bloque), '..', 'sin-cupo-nan.json'),
      CICLO_PROCESOS_CMD: 'ninguno',
      ...extraEnv,
    },
  });
  let resultado = null;
  try {
    resultado = JSON.parse(fs.readFileSync(path.join(bloque, 'resultado.json'), 'utf8'));
  } catch {
    // Sin resultado: el propio test lo esta esperando
  }
  return { ...res, resultado, stderr: res.stderr.toString(), stdout: res.stdout.toString() };
}

function leerJsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs
    .readFileSync(ruta, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
}

describe('V-o. punta a punta con opencode-falso', () => {
  test('V1 (C1 con mayusculas): el motor "OpenCode" se rechaza con el motivo exacto sin lanzar agentes', (t) => {
    const env = crearEntorno(t, {
      ciclo: { implementador: { motor: 'OpenCode', modelo: 'nan/x' } },
    });
    const res = correr(env.bloque, env.escenario);
    assert.equal(res.status, 2);
    assert.equal(res.resultado.estado, 'ERROR');
    assert.equal(res.resultado.codigo, 'CONFIGURACION');
    assert.equal(res.resultado.motivo, 'configuracion: motor de implementador debe ser agy, claude u opencode');
    assert.equal(leerJsonl(`${env.escenario}.llamadas.jsonl`).length, 0);
  });

  test('V2 (C9 segundo rol): el verificador opencode con evento de error de cuota escala SIN_CUOTA con su turno', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'src/app.js': 'v0\n' },
          salida: [eventoTexto('ses-i0', 'listo'), eventoPaso('ses-i0')],
        },
        {
          salida: [eventoTexto('ses-v0', ''), eventoPaso('ses-v0'), {
            type: 'error',
            sessionID: 'ses-v0',
            part: { error: 'Provider error: 429 rate limit exceeded' },
          }],
        },
      ],
    });
    const res = correr(env.bloque, env.escenario);
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(res.resultado.motivo, 'cuota de NaN/OpenCode agotada en turno del verificador (r0)');
    assert.equal(leerJsonl(`${env.escenario}.usage.jsonl`).length, 0);
  });

  test('V3 (C4/C9 borde): exit 0 con evento error deja status ERROR y el ciclo sigue al veredicto del texto', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'src/app.js': 'v0\n' },
          salida: [
            eventoTexto('ses-i0', 'listo'),
            eventoPaso('ses-i0', { input: 4, output: 2, reasoning: 1, cacheRead: 3 }),
            { type: 'error', sessionID: 'ses-i0', part: { error: 'aviso ligeror' } },
          ],
        },
        {
          salida: [eventoTexto('ses-v0', JSON.stringify(veredicto('APROBADO'))), eventoPaso('ses-v0')],
        },
      ],
    });
    const res = correr(env.bloque, env.escenario);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.consumo[0].estado, 'ERROR');
    assert.equal(res.resultado.consumo[0].tokensEntrada, 4);
    assert.deepEqual(res.resultado.accesosFuera, []);
  });

  test('V4 (C11/C13f segundo turno): un webfetch del verificador queda en accesosFuera con turno r0-verificador y no cambia el estado', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'src/app.js': 'v0\n' },
          salida: [eventoTexto('ses-i0', 'listo'), eventoPaso('ses-i0')],
        },
        {
          salida: [
            eventoHerramienta('ses-v0', 'webfetch', { url: 'https://ejemplo.test/pagina' }),
            eventoTexto('ses-v0', JSON.stringify(veredicto('APROBADO'))),
            eventoPaso('ses-v0'),
          ],
        },
      ],
    });
    const res = correr(env.bloque, env.escenario);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.codigo, 'OK');
    assert.deepEqual(res.resultado.accesosFuera, [
      {
        turno: 'r0-verificador',
        herramienta: 'webfetch',
        detalle: 'https://ejemplo.test/pagina',
        negado: false,
        escritura: false,
      },
    ]);
    assert.ok(res.stderr.includes('r0 verificador: accesos fuera 1 (0 escrituras), temporal 0, negados dentro 0'));
  });

  test('V5 (C5 segunda correccion): en la ronda 2 el implementador retoma --session ses-i1 y el verificador ses-v1', (t) => {
    const cam1 = veredicto('CAMBIOS', { C1: true, C2: false, C3: true }, [
      { archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falla C2 (r0)' },
    ]);
    const cam2 = veredicto('CAMBIOS', { C1: true, C2: false, C3: true }, [
      { archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Aun falla C2 (r1)' },
    ]);
    const env = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'src/app.js': 'v0\n' },
          salida: [eventoTexto('ses-i0', 'hice r0'), eventoPaso('ses-i0')],
        },
        {
          salida: [eventoTexto('ses-v0', JSON.stringify(cam1)), eventoPaso('ses-v0')],
        },
        {
          escribir: { 'src/app.js': 'v1\n' },
          salida: [eventoTexto('ses-i1', 'corregi r1'), eventoPaso('ses-i1')],
        },
        {
          salida: [eventoTexto('ses-v1', JSON.stringify(cam2)), eventoPaso('ses-v1')],
        },
        {
          escribir: { 'src/app.js': 'v2\n' },
          salida: [eventoTexto('ses-i2', 'corregi r2'), eventoPaso('ses-i2')],
        },
        {
          salida: [eventoTexto('ses-v2', JSON.stringify(veredicto('APROBADO'))), eventoPaso('ses-v2')],
        },
      ],
    });
    const res = correr(env.bloque, env.escenario);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.correcciones, 2);

    const llamadas = leerJsonl(`${env.escenario}.llamadas.jsonl`);
    assert.equal(llamadas.length, 6);
    const valorFlag = (argv, nombre) => argv[argv.indexOf(nombre) + 1];
    assert.equal(valorFlag(llamadas[2].argv, '--session'), 'ses-i0', 'implementador ronda 1');
    assert.equal(valorFlag(llamadas[3].argv, '--session'), 'ses-v0', 'verificador ronda 1');
    assert.equal(valorFlag(llamadas[4].argv, '--session'), 'ses-i1', 'implementador ronda 2');
    assert.equal(valorFlag(llamadas[5].argv, '--session'), 'ses-v1', 'verificador ronda 2');
    // Los titulos nombran el bloque, la ronda y el rol en cada turno.
    assert.equal(valorFlag(llamadas[4].argv, '--title'), 'bloque-v-o r2 implementador');
    assert.equal(valorFlag(llamadas[5].argv, '--title'), 'bloque-v-o r2 verificador');
    // Ningun flag de otro motor se cuela en los turnos opencode.
    for (const llamada of llamadas) {
      assert.equal(llamada.argv.includes('--json-schema'), false);
      assert.equal(llamada.argv.includes('--permission-mode'), false);
      assert.equal(llamada.argv.includes('-p'), false);
    }
    assert.deepEqual(res.resultado.conversaciones, { implementador: 'ses-i2', verificador: 'ses-v2' });
  });

  test('V6 (C8): sin agy en el par no se llama `agy usage` ni queda archivo de uso', (t) => {
    const env = crearEntorno(t, {
      pasos: [
        {
          escribir: { 'src/app.js': 'v0\n' },
          salida: [eventoTexto('ses-i0', 'listo'), eventoPaso('ses-i0')],
        },
        {
          salida: [eventoTexto('ses-v0', JSON.stringify(veredicto('APROBADO'))), eventoPaso('ses-v0')],
        },
      ],
    });
    const res = correr(env.bloque, env.escenario);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(fs.existsSync(`${env.escenario}.usage.jsonl`), false);
    assert.deepEqual(res.resultado.cuotaGemini, { inicio: null, fin: null });
    assert.equal(res.resultado.presupuestoGemini, null);
    assert.equal(res.resultado.parUsado, 'principal');
  });
});
