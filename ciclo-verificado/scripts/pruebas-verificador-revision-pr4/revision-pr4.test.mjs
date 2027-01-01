// Pruebas del verificador del bloque o6-revision-pr4.
// Reejercitan los criterios con sus propios datos, aparte de las de ciclo.test.mjs.
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { auditarAccesosOpencode, sinCuotaOpencode } from '../ciclo.mjs';
import { describe, test } from 'node:test';

const DIR_SCRIPTS = path.dirname(import.meta.dirname);
const DIR_PRUEBAS = path.join(DIR_SCRIPTS, 'pruebas');
const RUTA_CICLO = path.join(DIR_SCRIPTS, 'ciclo.mjs');
const RUTA_AGY_FALSO = path.join(DIR_PRUEBAS, 'agy-falso.mjs');
const RUTA_CLAUDE_FALSO = path.join(DIR_PRUEBAS, 'claude-falso.mjs');

const TIMESTAMP_CON_429 = 1765139429000;

// ---------------------------------------------------------------------------
// C1 / C2: la funcion que decide si el turno se corto por cuota
// ---------------------------------------------------------------------------

function evento(error, extras = {}) {
  return { type: 'error', timestamp: TIMESTAMP_CON_429, sessionID: 'ses-verif', error, ...extras };
}

function eventoPart(mensaje, extras = {}) {
  return {
    type: 'error',
    timestamp: TIMESTAMP_CON_429,
    sessionID: 'ses-verif',
    part: { error: mensaje },
    ...extras,
  };
}

const decidir = (caso) =>
  sinCuotaOpencode({ errores: [], exitCode: 1, texto: null, stderr: '', ...caso });

describe('verificador o6: C1 sinCuotaOpencode ignora lo ajeno a la cuota', () => {
  const casos = [
    { nombre: 'connection reset', evento: evento({ message: 'connection reset' }) },
    {
      nombre: 'maximum context length exceeded',
      evento: evento({ message: 'maximum context length exceeded' }),
    },
    { nombre: 'Headers Timeout Exceeded', evento: evento({ message: 'Headers Timeout Exceeded' }) },
    { nombre: 'insufficient permissions', evento: evento({ message: 'insufficient permissions' }) },
    {
      nombre: 'socket hang up con ses-429x',
      evento: evento({ message: 'socket hang up' }, { sessionID: 'ses-429x' }),
    },
  ];
  for (const { nombre, evento: unEvento } of casos) {
    test(`C1: no escala con ${nombre}`, () => {
      assert.equal(decidir({ errores: [unEvento] }), false, JSON.stringify(unEvento));
    });
  }

  test('C1: no escala con stderr ECONNREFUSED y salida sin texto con codigo 1', () => {
    assert.equal(decidir({ stderr: 'connect ECONNREFUSED 127.0.0.1:54291' }), false);
  });

  // Intentos de romper: metadatos con texto de cuota, 429 incrustado en palabras
  // y variantes que la vieja regex pegaba como falso positivo.
  test('C1: los metadatos no cuentan, aunque traigan texto de cuota o 429', () => {
    assert.equal(
      decidir({ errores: [evento({ message: 'sin internet del todo' }, { sessionID: 'ses-quota-429' })] }),
      false,
    );
    assert.equal(decidir({ errores: [{ type: 'error', timestamp: 429, error: { message: 'revisado' } }] }), false);
    assert.equal(decidir({ errores: [evento({ message: 'x429y' })] }), false);
    assert.equal(decidir({ errores: [evento({ message: 'HTTP 4290 42900' })] }), false);
  });

  test('C1: sin errores, el stderr solo cuenta con codigo distinto de 0 y sin texto', () => {
    assert.equal(decidir({ stderr: 'HTTP 429', texto: 'sigo' }), false);
    assert.equal(decidir({ stderr: 'HTTP 429', exitCode: 0 }), false);
  });
});

describe('verificador o6: C2 sinCuotaOpencode escala con la cuota agotada', () => {
  const casos = [
    { nombre: '429 Too Many Requests', evento: evento({ message: '429 Too Many Requests' }) },
    { nombre: 'Rate limit exceeded', evento: evento({ message: 'Rate limit exceeded' }) },
    {
      nombre: 'You exceeded your current quota',
      evento: evento({ message: 'You exceeded your current quota' }),
    },
    { nombre: 'error type insufficient_quota', evento: evento({ type: 'insufficient_quota' }) },
    { nombre: 'insufficient balance', evento: evento({ message: 'insufficient balance' }) },
    { nombre: 'usage limit reached', evento: evento({ message: 'usage limit reached' }) },
  ];
  for (const { nombre, evento: unEvento } of casos) {
    test(`C2: escala con ${nombre}`, () => {
      assert.equal(decidir({ errores: [unEvento] }), true, JSON.stringify(unEvento));
    });
  }

  test('C2: escala con part.error "quota exceeded"', () => {
    assert.equal(decidir({ errores: [eventoPart('quota exceeded')] }), true);
    assert.equal(decidir({ errores: [{ ...eventoPart('quota exceeded'), error: { message: 'otro' } }] }), true);
  });

  test('C2: escala con stderr HTTP 429 y salida sin texto con codigo 1', () => {
    assert.equal(decidir({ stderr: 'HTTP 429' }), true);
  });

  test('C2: reconocimiento en variantes del borde', () => {
    assert.equal(decidir({ errores: [evento({ message: 'insufficient-funds' })] }), true);
    assert.equal(decidir({ errores: [evento({ message: 'usage-limit reached' })] }), true);
    assert.equal(decidir({ errores: [evento({ message: 'rate_limit exceeded' })] }), true);
    assert.equal(decidir({ errores: [evento({ message: '429' })] }), true);
    assert.equal(
      decidir({ errores: [evento({ message: 'cosas' }, { part: { error: '429 Too Many Requests' } })] }),
      true,
    );
  });
});

// ---------------------------------------------------------------------------
// C3 / C4 / C5 / C6: auditoria de comandos con workdir
// ---------------------------------------------------------------------------

const REPO = 'D:/verifico/repo';
const BLOQUE = 'D:/verifico/bloques/9-carpeta';

function accesos(input) {
  return auditarAccesosOpencode(
    [
      {
        sessionID: 's-1',
        type: 'tool_use',
        part: { type: 'tool', tool: 'bash', state: { status: 'completed', input, output: 'ok' } },
      },
    ],
    { repo: REPO, bloqueDir: BLOQUE },
  );
}

describe('verificador o6: C3 workdir fuera del repositorio', () => {
  test('C3: registra un turno con workdir fuera de todo el alcance y el detalle es el comando', () => {
    const a = accesos({ command: 'cat secreto.txt', workdir: 'D:/otra' });
    assert.equal(a.length, 1);
    assert.equal(a[0].detalle, 'cat secreto.txt');
    assert.equal(a[0].negado, false);

    const b = accesos({ command: 'git status', workdir: '..' });
    assert.deepEqual(b.map((x) => x.detalle), ['git status']);
  });

  test('C3: no registra workdir dentro del repo, su subcarpeta o el bloque, si el comando no sale', () => {
    for (const workdir of [REPO, `${REPO}/sub`, 'sub', BLOQUE]) {
      assert.deepEqual(accesos({ command: 'git status', workdir }), [], workdir);
    }
  });
});

describe('verificador o6: C4 rutas relativas contra el workdir', () => {
  for (const workdir of [`${REPO}/a`, 'a']) {
    test(`C4: con workdir '${workdir}', cat ../x.txt queda dentro y cat ../../x.txt sale`, () => {
      assert.deepEqual(accesos({ command: 'cat ../x.txt', workdir }).map((a) => a.detalle), [], workdir);
      assert.deepEqual(
        accesos({ command: 'cat ../../x.txt', workdir }).map((a) => a.detalle),
        ['cat ../../x.txt'],
        workdir,
      );
    });
  }
});

describe('verificador o6: C5 comandos que salen del repositorio', () => {
  const casos = [
    'git --git-dir="C:/otro/.git" log',
    'git --work-tree="../otro" status',
    "git --work-tree='../otro' status",
    'cd ..; cat secreto.txt',
    'cd .. && ls',
    'cat <../secreto.txt',
    'echo x >C:/otra/a.txt',
    'echo x 2>../err.txt',
    'git -C../otro status',
  ];
  for (const command of casos) {
    test(`C5: registra ${command}`, () => {
      assert.deepEqual(accesos({ command }).map((a) => a.detalle), [command], command);
    });
  }

  test('C5: variantes pegadas y sin espacios tambien cuentan', () => {
    assert.deepEqual(accesos({ command: 'cd ..;cat secreto.txt' }).length, 1);
    assert.deepEqual(accesos({ command: 'cd ~/cosas' }).length, 1);
    assert.deepEqual(accesos({ command: 'echo y 2>>../otro.err' }).length, 1);
    assert.deepEqual(accesos({ command: 'echo y &>../otro.err' }).length, 1);
    assert.deepEqual(accesos({ command: 'cat > "dentro.txt"' }), []);
  });
});

describe('verificador o6: C6 comandos que no se registran', () => {
  const casos = [
    'npm test -- --reporter=dot',
    'node --test "ciclo-verificado/scripts/*.test.mjs"',
    'git log --oneline -n 20',
    'echo a>b.txt',
    'cd sub && ls',
    'cat ./a/../b.txt',
    'git -C sub status',
  ];
  for (const command of casos) {
    test(`C6: no registra ${command}`, () => {
      assert.deepEqual(accesos({ command }), [], command);
    });
  }

  test('C6: otros falsos positivos posibles tampoco se registran', () => {
    assert.deepEqual(accesos({ command: 'npm test 2>/dev/null' }), []);
    assert.deepEqual(accesos({ command: 'echo a >b.txt' }), []);
    assert.deepEqual(accesos({ command: `git --git-dir="${REPO}/.git" log` }), []);
    assert.deepEqual(accesos({ command: 'node --test "a|b|glob"' }), []);
    assert.deepEqual(accesos({ command: 'git -C sub log --oneline' }), []);
  });
});

// ---------------------------------------------------------------------------
// C7: el mismo modelo con otra variante no pasa como par valido
// ---------------------------------------------------------------------------

const MOTIVO_MISMO_MODELO = 'configuracion: el verificador no puede ser el mismo modelo que el implementador';

function crearBloque(t, cicloExtra = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'o6-verif-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const bloque = path.join(raiz, '3-carpeta-prueba');
  fs.mkdirSync(bloque, { recursive: true });
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const gitAdd = spawnSync('git', ['init'], { cwd: repo, windowsHide: true });
  if (gitAdd.status !== 0) throw new Error('git init fallo');
  spawnSync('git', ['config', 'user.name', 'Verificador'], { cwd: repo, windowsHide: true });
  spawnSync('git', ['config', 'user.email', 'verif@example.com'], { cwd: repo, windowsHide: true });
  spawnSync('git', ['config', 'core.autocrlf', 'false'], { cwd: repo, windowsHide: true });
  fs.writeFileSync(path.join(repo, 'vacio.flag'), 'ok\n', 'utf8');
  spawnSync('git', ['add', '-A'], { cwd: repo, windowsHide: true });
  const gitCommit = spawnSync('git', ['commit', '-m', 'inicial'], { cwd: repo, windowsHide: true });
  if (gitCommit.status !== 0) throw new Error('git commit fallo');
  const ciclo = {
    repo: rutaParaJson(repo),
    comandoPrueba: 'node verificar.mjs',
    permitidos: ['src/**'],
    maxCorrecciones: 2,
    timeoutMinutos: 60,
    implementador: { motor: 'opencode', modelo: 'nan/revisado-modelo#high' },
    ...cicloExtra,
  };
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(ciclo, null, 2), 'utf8');
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz el bloque.\n', 'utf8');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: hay algo.\n', 'utf8');
  return { raiz, bloque };
}

function correrCicloConf(bloque, raiz) {
  return spawnSync(process.execPath, [RUTA_CICLO, bloque], {
    cwd: raiz,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      // Nunca toca el estado real ni ningun binario real.
      CICLO_PROCESOS_CMD: 'ninguno',
      CICLO_CUPO_NAN: path.join(raiz, 'sin-cupo-nan.json'),
      CICLO_ESTADO_CUOTA: path.join(raiz, 'estado', 'cuota.json'),
      CICLO_OPENCODE: path.join(raiz, 'opencode-inexistente.mjs'),
      CICLO_AGY: path.join(raiz, 'agy-inexistente.mjs'),
      CICLO_CLAUDE: path.join(raiz, 'claude-inexistente.mjs'),
      NAN_API_KEY: 'sk-prueba-solo-local',
    },
  });
}

describe('verificador o6: C7 mismo modelo con otra variante de opencode', () => {
  for (const modelo of ['nan/revisado-modelo#medium', 'nan/revisado-modelo', 'NAN/Revisado-Modelo#high']) {
    test(`C7: rechaza verificador ${modelo}`, (t) => {
      const env = crearBloque(t, { verificador: { motor: 'opencode', modelo } });
      const res = correrCicloConf(env.bloque, env.raiz);
      assert.equal(res.status, 2, `${modelo}: ${res.stdout} ${res.stderr}`);
      const resultado = JSON.parse(fs.readFileSync(path.join(env.bloque, 'resultado.json'), 'utf8'));
      assert.equal(resultado.estado, 'ERROR');
      assert.equal(resultado.codigo, 'CONFIGURACION');
      assert.equal(resultado.motivo, MOTIVO_MISMO_MODELO);
    });
  }

  test('C7: otro modelo completo de opencode es un par valido', (t) => {
    const env = crearBloque(t, { verificador: { motor: 'opencode', modelo: 'nan/otro-modelo#high' } });
    const res = correrCicloConf(env.bloque, env.raiz);
    // Sale bien de la configuracion: falla despues (el comando falso no existe),
    // pero nunca con el error de configuracion.
    const salida = `${res.stdout} ${res.stderr}`;
    assert.notEqual(res.status, 2, salida);
    assert.equal(salida.includes('mismo modelo'), false, salida);
  });

  test('C7: dos roles claude con el mismo modelo y distinto effort siguen rechazandose', (t) => {
    const env = crearBloque(t, {
      implementador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
    });
    const res = correrCicloConf(env.bloque, env.raiz);
    const salida = `${res.stdout}${res.stderr}`;
    assert.equal(res.status, 2, salida);
    assert.ok(salida.includes(MOTIVO_MISMO_MODELO), salida);
  });

  test('C7: el respaldo no admite opencode (exigiria motor claude) y se queda como estaba', (t) => {
    const env = crearBloque(t, {
      verificador: { motor: 'opencode', modelo: 'nan/otro-modelo#high' },
      respaldo: {
        implementador: { motor: 'opencode', modelo: 'nan/revisado-modelo#medium' },
        verificador: { motor: 'opencode', modelo: 'nan/otro-modelo' },
      },
    });
    const res = correrCicloConf(env.bloque, env.raiz);
    const salida = `${res.stdout}${res.stderr}`;
    assert.equal(res.status, 2, salida);
    assert.ok(salida.includes('configuracion: respaldo.implementador debe usar motor claude'), salida);
  });
});

// ---------------------------------------------------------------------------
// C8: par mixto con respaldo: el log no se contradice
// ---------------------------------------------------------------------------

function gitEn(repo, args) {
  spawnSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true });
}

function rutaParaJson(ruta) {
  return ruta.replace(/\\/g, '/');
}

function salidaClaude({ session = 'sess-salida', structured = null, result = 'ok' } = {}) {
  return {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result,
    session_id: session,
    total_cost_usd: 0.1,
    usage: {
      input_tokens: 2,
      cache_creation_input_tokens: 10,
      cache_read_input_tokens: 5,
      output_tokens: 20,
    },
    ...(structured ? { structured_output: structured } : {}),
  };
}

test('C8: con respaldo elegido por el cupo de NaN, el log no dice que el bloque no tiene respaldo', async (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'o6-verif-par-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  gitEn(repo, ['init']);
  gitEn(repo, ['config', 'user.name', 'Verificador']);
  gitEn(repo, ['config', 'user.email', 'verif@example.com']);
  gitEn(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(
    path.join(repo, 'verificar.mjs'),
    "console.log('PRUEBA_APROBADO'); process.exitCode = 0;\n",
    'utf8',
  );
  fs.writeFileSync(path.join(repo, 'src', 'esta.flag'), 'ok\n', 'utf8');
  gitEn(repo, ['add', '-A']);
  gitEn(repo, ['commit', '-m', 'primero']);

  const bloque = path.join(raiz, '3-carpeta-flujo');
  fs.mkdirSync(bloque, { recursive: true });
  const ciclo = {
    repo: rutaParaJson(repo),
    comandoPrueba: 'node verificar.mjs',
    permitidos: ['src/**'],
    maxCorrecciones: 2,
    timeoutMinutos: 30,
    implementador: { motor: 'opencode', modelo: 'nan/flujo-modelo#high' },
    verificador: { motor: 'agy', modelo: 'gemini-numero-prueba' },
    respaldo: {
      implementador: { motor: 'claude', modelo: 'pasillo-opus', effort: 'medium' },
      verificador: { motor: 'claude', modelo: 'pasillo-sonnet', effort: 'medium' },
    },
  };
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(ciclo, null, 2), 'utf8');
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz el bloque.\n', 'utf8');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: un criterio.\n', 'utf8');

  // agy entra a la escena para responder la cuota de gemini; claude corre los dos turnos.
  fs.writeFileSync(path.join(raiz, 'escenario-agy.json'), '[]', 'utf8');
  const escenarioClaude = path.join(raiz, 'escenario-claude.json');
  const veredicto = {
    veredicto: 'APROBADO',
    criterios: [{ id: 'C1', cumple: true, evidencia: 'existe C1' }],
    hallazgos: [],
    resumen: 'listo',
  };
  fs.writeFileSync(
    escenarioClaude,
    JSON.stringify(
      [
        { escribir: { 'src/app.js': 'flujo\n' }, salida: salidaClaude({ session: 'sess-uno' }) },
        { salida: salidaClaude({ session: 'sess-dos', structured: veredicto }) },
      ],
      null,
      2,
    ),
    'utf8',
  );

  // El modelo de NaN queda con poco margen libre: se elige el respaldo.
  const rutaCupo = path.join(raiz, 'cupo-flujo.json');
  fs.writeFileSync(
    rutaCupo,
    JSON.stringify({ diaRenovacion: 6, margen: 0.4, modelos: { 'flujo-modelo': 1000 } }),
  );
  fs.writeFileSync(path.join(raiz, 'sin-cupo-nan.json'), '{}', 'utf8');

  const servidor = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        object: 'usage.report',
        data: [],
        totals: { total_tokens: 950, by_model: [{ model: 'flujo-modelo', total_tokens: 950 }] },
        has_more: false,
        next_cursor: null,
      }),
    );
  });
  await new Promise((listo) => servidor.listen(0, '127.0.0.1', listo));
  t.after(() => new Promise((listo) => servidor.close(() => listo())));

  const res = await new Promise((resolve, reject) => {
    const hijo = spawn(process.execPath, [RUTA_CICLO, bloque], {
      cwd: raiz,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        CICLO_PROCESOS_CMD: 'ninguno',
        CICLO_CUPO_NAN: rutaCupo,
        CICLO_AHORA_MS: String(Date.UTC(2026, 11, 7, 12, 0, 0)),
        CICLO_ESTADO_CUOTA: path.join(raiz, 'estado', 'cuota.json'),
        CICLO_NAN_URL: `http://127.0.0.1:${servidor.address().port}`,
        NAN_API_KEY: 'sk-verificador-local',
        CICLO_AGY: RUTA_AGY_FALSO,
        AGY_FALSO_ESCENARIO: path.join(raiz, 'escenario-agy.json'),
        CICLO_CLAUDE: RUTA_CLAUDE_FALSO,
        CLAUDE_FALSO_ESCENARIO: escenarioClaude,
      },
    });
    let stdout = '';
    let stderr = '';
    hijo.stdout.setEncoding('utf8');
    hijo.stderr.setEncoding('utf8');
    hijo.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    hijo.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    const limite = setTimeout(() => {
      hijo.kill('SIGKILL');
    }, 120000);
    hijo.on('error', (err) => {
      clearTimeout(limite);
      reject(err);
    });
    hijo.on('close', (status, signal) => {
      clearTimeout(limite);
      resolve({ status, signal, stdout, stderr });
    });
  });

  const salida = `${res.stdout}\n${res.stderr}`;
  const resultado = fs.existsSync(path.join(bloque, 'resultado.json'))
    ? JSON.parse(fs.readFileSync(path.join(bloque, 'resultado.json'), 'utf8'))
    : null;
  assert.equal(resultado?.parUsado, 'respaldo', salida);
  assert.ok(salida.includes('uso el par de respaldo: '), salida);
  assert.equal(
    salida.includes('sin respaldo: este bloque no cuenta en el presupuesto diario de Gemini'),
    false,
    salida,
  );
  assert.equal(salida.includes('la consulta supero'), false, salida);
  assert.ok(resultado?.cupoNan, salida);
  assert.equal('error' in resultado.cupoNan, false, salida);
  assert.equal(resultado.cupoNan.usarRespaldo, true, salida);
});
