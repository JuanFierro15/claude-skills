// Verificacion independiente del bloque o1b-ajustes-opencode.
// Intenta romper los dos ajustes: la cuota de opencode que ahora lee solo los
// eventos de error y el stderr, y la normalizacion de rutas absolutas con ..
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { auditarAccesosOpencode } from '../ciclo.mjs';

const DIR_ACTUAL = path.dirname(fileURLToPath(import.meta.url));
const DIR_SCRIPTS = path.resolve(DIR_ACTUAL, '..');
const RUTA_CICLO = path.join(DIR_SCRIPTS, 'ciclo.mjs');
const RUTA_OPENCODE_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'opencode-falso.mjs');
const RUTA_AGY_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'agy-falso.mjs');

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
        cache: { read: tokens.cacheRead ?? 0, write: 0 },
      },
    },
  };
}

function eventoError(sessionID, mensaje) {
  return { type: 'error', sessionID, part: { error: mensaje } };
}

function eventoHerramienta(sessionID, tool, input, estado = {}) {
  return {
    type: 'tool_use',
    sessionID,
    part: { type: 'tool', tool, state: { status: 'completed', input, output: 'ok', ...estado } },
  };
}

// ---------------------------------------------------------------- ciclo e2e

function crearEntorno(t, { ciclo } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-o1b-'));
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

  const bloque = path.join(raiz, 'bloques', '1-bloque');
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
    ...ciclo,
  };
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(cicloConfig, null, 2), 'utf8');
  fs.writeFileSync(
    path.join(bloque, 'instruccion.md'),
    '[MODO EJECUTOR]\n\nImplementa el bloque.\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(bloque, 'criterios.md'),
    '- C1: Primero\n- C2: Segundo\n- C3: Tercero\n',
    'utf8',
  );

  return { raiz, repo, bloque };
}

function gitEn(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

const ROL_IMPL = { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' };
const ROL_VERIF = { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' };

function hacerCicloOpencode() {
  return { implementador: ROL_IMPL, verificador: ROL_VERIF };
}

function pasoImpl() {
  return {
    escribir: { 'src/app.js': 'ok\n' },
    salida: [eventoTexto('ses-i0', 'listo'), eventoPaso('ses-i0')],
  };
}

function pasoVerif() {
  const veredicto = {
    veredicto: 'APROBADO',
    criterios: [
      { id: 'C1', cumple: true, evidencia: 'Ok' },
      { id: 'C2', cumple: true, evidencia: 'Ok' },
      { id: 'C3', cumple: true, evidencia: 'Ok' },
    ],
    hallazgos: [],
    resumen: 'Todo bien.',
  };
  return { salida: [eventoTexto('ses-v0', JSON.stringify(veredicto)), eventoPaso('ses-v0')] };
}

function correrCiclo(env, { opencode } = {}) {
  const escenario = path.join(env.raiz, 'escenario-opencode.json');
  fs.writeFileSync(escenario, JSON.stringify(opencode ?? [], null, 2), 'utf8');
  const res = spawnSync(process.execPath, [RUTA_CICLO, env.bloque], {
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_PROCESOS_CMD: 'ninguno',
      CICLO_AGY: RUTA_AGY_FALSO,
      AGY_FALSO_ESCENARIO: path.join(env.raiz, 'escenario-agy.json'),
      CICLO_OPENCODE: RUTA_OPENCODE_FALSO,
      OPENCODE_FALSO_ESCENARIO: escenario,
      CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota-opencode.json'),
      CICLO_CUPO_NAN: path.join(env.raiz, 'sin-cupo-nan.json'),
    },
  });
  const resultadoPath = path.join(env.bloque, 'resultado.json');
  return {
    status: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
    resultado: fs.existsSync(resultadoPath)
      ? JSON.parse(fs.readFileSync(resultadoPath, 'utf8'))
      : null,
  };
}

// ------------------------------------------------------------------- C3

describe('V-o1b. C3 auditarAccesosOpencode normaliza rutas absolutas con ..', () => {
  const repo = 'C:/trabajo/repo';
  const bloque = 'C:/trabajo/bloques/x-bloque';
  const auditar = (eventos) => auditarAccesosOpencode(eventos, { repo, bloqueDir: bloque });

  test('un filePath con .. que sale del repo se marca, con / y con \\', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'read', { filePath: 'C:/trabajo/repo/../../otra/x.txt' }),
      eventoHerramienta('s', 'read', { path: 'C:\\trabajo\\repo\\..\\otra\\x.txt' }),
    ]);
    assert.deepEqual(
      accesos.map((a) => a.detalle),
      ['C:/trabajo/repo/../../otra/x.txt', 'C:\\trabajo\\repo\\..\\otra\\x.txt'],
    );
  });

  test('un comando de terminal con una ruta que sale del repo se marca', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'shell', { command: 'cat C:/trabajo/repo/../x.txt' }),
      eventoHerramienta('s', 'bash', { command: 'ls "C:/trabajo/repo/../../otra"' }),
    ]);
    assert.deepEqual(
      accesos.map((a) => a.detalle),
      ['cat C:/trabajo/repo/../x.txt', 'ls "C:/trabajo/repo/../../otra"'],
    );
  });

  test('la forma /c/... de una ruta del repo que sale con .. se marca', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'read', { filePath: '/c/trabajo/repo/../../otra/x.txt' }),
      eventoHerramienta('s', 'shell', { command: 'cat /c/trabajo/repo/../x.txt' }),
    ]);
    assert.deepEqual(
      accesos.map((a) => a.detalle),
      ['/c/trabajo/repo/../../otra/x.txt', 'cat /c/trabajo/repo/../x.txt'],
    );
  });

  test('una ruta con .. que se resuelve dentro del repo o del bloque no se marca', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'read', { filePath: 'C:/trabajo/repo/src/../a.js' }),
      eventoHerramienta('s', 'read', { path: 'C:\\trabajo\\bloques\\x-bloque\\sub\\..\\instruccion.md' }),
      eventoHerramienta('s', 'read', { filePath: 'C:/trabajo/repo/../repo/x.js' }),
      eventoHerramienta('s', 'read', { filePath: '/c/trabajo/repo/a/../src/a.js' }),
    ]);
    assert.deepEqual(accesos, []);
  });

  test('casos limite: el segundo y el ultimo tool_use, repeticion, y mayusculas invertidas', () => {
    const accesos = auditar([
      eventoHerramienta('s', 'read', { filePath: 'C:/trabajo/repo/src/a.js' }),
      eventoHerramienta('s', 'read', { filePath: 'c:/TRABAJO/REPO/../otro/x.txt' }),
      eventoHerramienta('s', 'edit', { path: 'C:/trabajo/repo/../../otra/x.txt' }),
      eventoHerramienta('s', 'read', { path: 'C:/trabajo/repo/../../otra/x.txt' }),
    ]);
    assert.equal(accesos.length, 3);
    assert.equal(accesos[0].detalle, 'c:/TRABAJO/REPO/../otro/x.txt');
    assert.equal(accesos[1].detalle, 'C:/trabajo/repo/../../otra/x.txt');
    assert.equal(accesos[2].detalle, 'C:/trabajo/repo/../../otra/x.txt');
  });

  test('un repo con prefijo parecido no se confunde y una ruta relativa con .. que entra y sale', () => {
    const accesos = auditarAccesosOpencode(
      [
        eventoHerramienta('s', 'read', { filePath: 'C:/trabajo/repo2/../../otra.txt' }),
        eventoHerramienta('s', 'read', { filePath: '../secreto.txt' }),
      ],
      { repo, bloque },
    );
    assert.equal(accesos.length, 2);
  });
});

// ---------------------------------------------------------------- C1 y C2

describe('V-o1b. C1 y C2 la cuota de opencode lee solo errores y stderr', () => {
  test('C1: error ContextOverflow y salida de herramienta con quota exceeded 429 no escala SIN_CUOTA', (t) => {
    const env = crearEntorno(t, { ciclo: hacerCicloOpencode() });
    const impl = pasoImpl();
    impl.salida = [
      {
        type: 'error',
        sessionID: 'ses-i0',
        error: { name: 'ContextOverflow', message: 'context window too large' },
      },
      eventoHerramienta('ses-i0', 'read', { filePath: 'src/app.js' }, { output: 'quota exceeded 429' }),
      eventoTexto('ses-i0', 'listo'),
      eventoPaso('ses-i0'),
    ];
    const res = correrCiclo(env, { opencode: [impl, pasoVerif()] });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.codigo, 'OK');
    assert.equal(res.resultado.consumo[0].estado, 'ERROR');
    assert.equal(res.resultado.accesosFuera.length, 0);
  });

  test('C2: codigo 1, sin texto, rate limit solo en stdout y stderr vacio no escala SIN_CUOTA', (t) => {
    const env = crearEntorno(t, { ciclo: hacerCicloOpencode() });
    const impl = {
      escribir: { 'src/app.js': 'ok\n' },
      salida: [
        eventoHerramienta('ses-i0', 'shell', { command: 'npm run pruebas' }, { output: 'rate limit' }),
      ],
      codigoSalida: 1,
    };
    const res = correrCiclo(env, { opencode: [impl, pasoVerif()] });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
    assert.equal(res.resultado.codigo, 'OK');
  });

  test('C2: rate limit en stderr escala SIN_CUOTA con el motivo exacto del turno r0', (t) => {
    const env = crearEntorno(t, { ciclo: hacerCicloOpencode() });
    const res = correrCiclo(env, {
      opencode: [{ salidaCruda: '', stderr: 'rate limit reached for this model', codigoSalida: 1 }],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.estado, 'ESCALADO');
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(
      res.resultado.motivo,
      'cuota de NaN/OpenCode agotada en turno del implementador (r0)',
    );
  });

  test('C2: un evento de error que dice 429 escala y uno en el turno del verificador tambien con su turno', (t) => {
    const env = crearEntorno(t, { ciclo: hacerCicloOpencode() });
    const res = correrCiclo(env, {
      opencode: [pasoImpl(), { salida: [eventoError('ses-v0', 'HTTP 429 too many requests')] }],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(
      res.resultado.motivo,
      'cuota de NaN/OpenCode agotada en turno del verificador (r0)',
    );
  });

  test('rompeintentos: palabra exceeded en el stdout del ultimo tool_use pero ciclo exitoso no escala', (t) => {
    const env = crearEntorno(t, { ciclo: hacerCicloOpencode() });
    const impl = {
      escribir: { 'src/app.js': 'ok\n' },
      salida: [
        eventoTexto('ses-i0', 'listo'),
        eventoHerramienta('ses-i0', 'read', { filePath: 'log.txt' }, { output: '429 exceeded quota' }),
        eventoPaso('ses-i0'),
      ],
    };
    const res = correrCiclo(env, { opencode: [impl, pasoVerif()] });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.resultado.estado, 'APROBADO');
  });

  test('rompeintentos: stderr con exceeded y un evento error sin texto escala SIEMPRE', (t) => {
    const env = crearEntorno(t, { ciclo: hacerCicloOpencode() });
    const res = correrCiclo(env, {
      opencode: [
        { salida: [eventoError('ses-i0', 'fallo generico')], stderr: 'insufficient credits', codigoSalida: 1 },
      ],
    });
    assert.equal(res.status, 1);
    assert.equal(res.resultado.codigo, 'SIN_CUOTA');
    assert.equal(
      res.resultado.motivo,
      'cuota de NaN/OpenCode agotada en turno del implementador (r0)',
    );
  });
});
