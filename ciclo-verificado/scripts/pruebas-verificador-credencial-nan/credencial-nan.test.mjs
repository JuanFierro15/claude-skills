// Pruebas del verificador del bloque o2b-credencial-nan.
// Comprueban que `leerKeyNan` (via ciclo.mjs completo) toma la key solo de la
// credencial de NaN de `opencode auth export --standalone`, con pruebas reales
// contra el ciclo: servidor HTTP de espia y binarios falsos.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { describe } from 'node:test';

const DIR_SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const DIR_CICLO = path.resolve(DIR_SCRIPTS, '..');
const RUTA_CICLO = path.join(DIR_CICLO, 'ciclo.mjs');
const RUTA_AGY_FALSO = path.join(DIR_CICLO, 'pruebas', 'agy-falso.mjs');
const RUTA_OPENCODE_FALSO = path.join(DIR_CICLO, 'pruebas', 'opencode-falso.mjs');
const RUTA_CLAUDE_FALSO = path.join(DIR_CICLO, 'pruebas', 'claude-falso.mjs');

const CUPO_NAN = {
  diaRenovacion: 6,
  margen: 0.05,
  modelos: { 'deepseek-v4-flash': 1000000000, 'glm5.3-flash': 500000000 },
};
const AHORA_NAN = Date.UTC(2026, 11, 7, 12, 0, 0);
const RESPALDO = {
  implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
  verificador: { motor: 'claude', modelo: 'sonnet', effort: 'high' },
};

function gitEn(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function crearEntorno(t, opciones = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-cred-nan-'));
  t.after(() => {
    fs.rmSync(raiz, { recursive: true, force: true });
  });

  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  gitEn(repo, ['init']);
  gitEn(repo, ['config', 'user.name', 'Verificador']);
  gitEn(repo, ['config', 'user.email', 'verificador@example.com']);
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

  const bloque = path.join(raiz, 'bloques', 'bloque-verificador');
  fs.mkdirSync(bloque, { recursive: true });
  const cicloConfig = {
    repo,
    implementador: opciones.implementador ?? { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' },
    verificador: opciones.verificador ?? { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' },
    permitidos: ['src/**'],
    comandoPrueba: 'node verificar.mjs',
    maxCorrecciones: 2,
    timeoutMinutos: 60,
    ...(opciones.ciclo ?? {}),
  };
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(cicloConfig, null, 2), 'utf8');
  fs.writeFileSync(
    path.join(bloque, 'instruccion.md'),
    '[MODO EJECUTOR]\n\nImplementa el bloque.\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(bloque, 'criterios.md'),
    '- C1: Crea la funcion principal.\n- C2: Valida entrada vacia.\n- C3: Pasa el comando de prueba.\n',
    'utf8',
  );
  const escenario = path.join(raiz, 'escenario.json');
  fs.writeFileSync(escenario, JSON.stringify(opciones.pasos ?? [], null, 2), 'utf8');
  return { raiz, repo, bloque, escenario };
}

function eventoTexto(sessionID, texto) {
  return { type: 'text', sessionID, part: { type: 'text', text: texto } };
}

function eventoPaso(sessionID) {
  return {
    type: 'step_finish',
    sessionID,
    part: { tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } } },
  };
}

function hacerVeredicto(veredicto = 'APROBADO') {
  return {
    veredicto,
    criterios: [
      { id: 'C1', cumple: true, evidencia: 'Ejecutado ok' },
      { id: 'C2', cumple: true, evidencia: 'Valida vacio' },
      { id: 'C3', cumple: true, evidencia: 'Prueba pasa' },
    ],
    hallazgos: [],
    resumen: 'ok',
  };
}

function pasoOpencodeImpl() {
  return {
    escribir: { 'src/app.js': 'ok\n' },
    salida: [eventoTexto('ses-i0', 'listo'), eventoPaso('ses-i0')],
  };
}

function pasoOpencodeVerif(veredicto) {
  return {
    salida: [eventoTexto('ses-v0', JSON.stringify(hacerVeredicto(veredicto))), eventoPaso('ses-v0')],
  };
}

function salidaClaude({ session = 'sess-c0', texto = '{}' } = {}) {
  return {
    type: 'result',
    subtype: 'success',
    is_error: false,
    api_error_status: null,
    session_id: session,
    result: texto,
    usage: { input_tokens: 1, output_tokens: 1 },
  };
}

function pasoClaudeImpl() {
  return {
    escribir: { 'src/app.js': 'ok\n' },
    salida: salidaClaude({ session: 'sess-i', texto: 'listo' }),
  };
}

function pasoClaudeVerif() {
  return {
    salida: salidaClaude({ session: 'sess-v', texto: JSON.stringify(hacerVeredicto('APROBADO')) }),
  };
}

function crearServidorEspia() {
  const peticiones = [];
  const servidor = http.createServer((req, res) => {
    peticiones.push({
      metodo: req.method,
      url: req.url,
      authorization: req.headers.authorization,
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        object: 'usage.report',
        data: [],
        totals: { total_tokens: 0, by_model: [] },
        has_more: false,
      }),
    );
  });
  return new Promise((resolve, reject) => {
    servidor.once('error', reject);
    servidor.listen(0, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${servidor.address().port}`;
      resolve({ url, peticiones, cerrar: () => new Promise((l) => servidor.close(() => l())) });
    });
  });
}

function leerJsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs
    .readFileSync(ruta, 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function leerTextosDeCarpeta(dir) {
  if (!fs.existsSync(dir)) return [];
  const textos = [];
  const recorrer = (d) => {
    for (const entrada of fs.readdirSync(d, { withFileTypes: true })) {
      const completo = path.join(d, entrada.name);
      if (entrada.isDirectory()) recorrer(completo);
      else if (entrada.isFile()) textos.push(fs.readFileSync(completo, 'utf8'));
    }
  };
  recorrer(dir);
  return textos;
}

async function correrCiclo(t, { ciclo = {}, pasosOpencode, pasosClaude, auth, key = '', url, extraEnv = {} } = {}) {
  const env = crearEntorno(t, { ciclo, pasos: [] });
  const escenarioOpencode = path.join(env.raiz, 'opencode.json');
  if (pasosOpencode !== undefined) {
    fs.writeFileSync(escenarioOpencode, JSON.stringify(pasosOpencode, null, 2), 'utf8');
  } else {
    fs.writeFileSync(escenarioOpencode, '[]', 'utf8');
  }
  const escenarioClaude = path.join(env.raiz, 'claude-opencode.json');
  if (pasosClaude !== undefined) {
    fs.writeFileSync(escenarioClaude, JSON.stringify(pasosClaude, null, 2), 'utf8');
  }
  const rutaCupo = path.join(env.raiz, 'cupo-nan.json');
  fs.writeFileSync(rutaCupo, JSON.stringify(CUPO_NAN), 'utf8');
  const envCiclo = {
    ...process.env,
    CICLO_PROCESOS_CMD: 'ninguno',
    CICLO_AGY: RUTA_AGY_FALSO,
    AGY_FALSO_ESCENARIO: env.escenario,
    CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado-cuota.json'),
    CICLO_CUPO_NAN: rutaCupo,
    CICLO_AHORA_MS: String(AHORA_NAN),
    NAN_API_KEY: key,
    ...(url ? { CICLO_NAN_URL: url } : {}),
    CICLO_OPENCODE: RUTA_OPENCODE_FALSO,
    OPENCODE_FALSO_ESCENARIO: escenarioOpencode,
    ...(pasosClaude !== undefined
      ? { CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: escenarioClaude }
      : {}),
    ...(auth !== undefined ? { OPENCODE_FALSO_AUTH: auth } : {}),
    ...extraEnv,
  };
  const res = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [RUTA_CICLO, env.bloque], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: envCiclo,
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
  const resultadoPath = path.join(env.bloque, 'resultado.json');
  const resultado = fs.existsSync(resultadoPath)
    ? JSON.parse(fs.readFileSync(resultadoPath, 'utf8'))
    : null;
  const logs = leerTextosDeCarpeta(path.join(env.bloque, 'logs'));
  const authLlamadas = leerJsonl(`${escenarioOpencode}.auth.jsonl`);
  return {
    status: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
    resultado,
    logs,
    authLlamadas,
    fuente: [res.stdout, res.stderr, resultado ? JSON.stringify(resultado) : '', ...logs].join('\n'),
  };
}

describe('verificador credencial nan', () => {
  test('C1: lista con openai y nan, y dos credenciales nan (inactiva y activa): gana la activa', async (t) => {
    const servidor = await crearServidorEspia();
    try {
      const auth = JSON.stringify([
        { id: 'cred_o', integrationID: 'openai', active: true, value: { type: 'key', key: 'sk-openai-NO' } },
        { id: 'cred_n1', integrationID: 'nan', active: false, value: { type: 'key', key: 'sk-nan-inactiva-NO' } },
        { id: 'cred_n2', integrationID: 'nan', active: true, value: { type: 'key', key: 'sk-nan-SI' } },
      ]);
      const res = await correrCiclo(t, {
        auth,
        key: '',
        url: servidor.url,
        pasosOpencode: [pasoOpencodeImpl(), pasoOpencodeVerif('APROBADO')],
      });
      assert.equal(res.status, 0, res.stderr);
      assert.deepEqual(
        servidor.peticiones.map((p) => p.authorization),
        ['Bearer sk-nan-SI', 'Bearer sk-nan-SI'],
      );
      for (const clave of ['sk-openai-NO', 'sk-nan-inactiva-NO']) {
        assert.equal(res.fuente.includes(clave), false, `la key ${clave} aparecio en una salida`);
      }
    } finally {
      await servidor.cerrar();
    }
  });

  test('C1 variante: credencial nan sin active llega cuando no hay ninguna activa', async (t) => {
    const servidor = await crearServidorEspia();
    try {
      const auth = JSON.stringify([{ integrationID: 'nan', value: { type: 'key', key: 'sk-sin-active-SI' } }]);
      const res = await correrCiclo(t, {
        auth,
        key: '',
        url: servidor.url,
        pasosOpencode: [pasoOpencodeImpl(), pasoOpencodeVerif('APROBADO')],
      });
      assert.equal(res.status, 0, res.stderr);
      assert.deepEqual(
        servidor.peticiones.map((p) => p.authorization),
        ['Bearer sk-sin-active-SI', 'Bearer sk-sin-active-SI'],
      );
    } finally {
      await servidor.cerrar();
    }
  });

  test('C1 variante 2: dos credenciales de nan sin activas gana la primera del orden', async (t) => {
    const servidor = await crearServidorEspia();
    try {
      const auth = JSON.stringify([
        { integrationID: 'nan', value: { type: 'key', key: 'sk-primera-SI' } },
        { integrationID: 'nan', value: { type: 'key', key: 'sk-segunda-NO' } },
      ]);
      const res = await correrCiclo(t, {
        auth,
        key: '',
        url: servidor.url,
        pasosOpencode: [pasoOpencodeImpl(), pasoOpencodeVerif('APROBADO')],
      });
      assert.equal(res.status, 0, res.stderr);
      assert.deepEqual(
        servidor.peticiones.map((p) => p.authorization),
        ['Bearer sk-primera-SI', 'Bearer sk-primera-SI'],
      );
      assert.equal(res.fuente.includes('sk-segunda-NO'), false);
    } finally {
      await servidor.cerrar();
    }
  });

  test('C2: lista sin nan y objeto sin clave nan: sin consultas, motivo exacto, respaldo y sin fugas', async (t) => {
    const servidor = await crearServidorEspia();
    try {
      const casos = [
        [
          JSON.stringify([{ integrationID: 'openai', active: true, value: { type: 'key', key: 'sk-openai-NO' } }]),
          'sk-openai-NO',
        ],
        [JSON.stringify({ proveedor: { key: 'sk-otro-NO' } }), 'sk-otro-NO'],
      ];
      for (const [auth, clave] of casos) {
        const res = await correrCiclo(t, {
          ciclo: { respaldo: RESPALDO },
          auth,
          key: '',
          url: servidor.url,
          pasosClaude: [pasoClaudeImpl(), pasoClaudeVerif()],
        });
        assert.equal(res.status, 0, res.stderr);
        assert.deepEqual(res.resultado.cupoNan, {
          error: 'cupo NaN: opencode auth export no trae una credencial de nan',
          usarRespaldo: true,
        });
        assert.equal(res.resultado.parUsado, 'respaldo');
        assert.equal(res.fuente.includes(clave), false, `la key ${clave} aparecio en una salida`);
      }
      assert.equal(servidor.peticiones.length, 0, 'el servidor de uso recibio consultas');
    } finally {
      await servidor.cerrar();
    }
  });

  test('C3: objeto con clave nan usa su key; credencial nan sin sk- deja el motivo exacto', async (t) => {
    const servidor = await crearServidorEspia();
    try {
      const resViejo = await correrCiclo(t, {
        auth: JSON.stringify({ nan: { type: 'api', key: 'sk-nan-viejo' } }),
        key: '',
        url: servidor.url,
        pasosOpencode: [pasoOpencodeImpl(), pasoOpencodeVerif('APROBADO')],
      });
      assert.equal(resViejo.status, 0, resViejo.stderr);
      assert.deepEqual(
        servidor.peticiones.map((p) => p.authorization),
        ['Bearer sk-nan-viejo', 'Bearer sk-nan-viejo'],
      );

      const resSinSk = await correrCiclo(t, {
        auth: JSON.stringify([{ integrationID: 'nan', active: true, value: { type: 'key', key: 'pk-no-sirve' } }]),
        key: '',
        url: servidor.url,
        pasosOpencode: [pasoOpencodeImpl(), pasoOpencodeVerif('APROBADO')],
      });
      assert.equal(resSinSk.status, 0, resSinSk.stderr);
      assert.equal(resSinSk.resultado.cupoNan.error, 'cupo NaN: opencode auth export no trae una key sk-');
      assert.equal(servidor.peticiones.length, 2, 'sin sk- no debe haber consultas nuevas');
    } finally {
      await servidor.cerrar();
    }
  });

  test('C4: NAN_API_KEY no vacia tiene prioridad y no se llama auth export', async (t) => {
    const servidor = await crearServidorEspia();
    try {
      const res = await correrCiclo(t, {
        auth: JSON.stringify({ nan: { key: 'sk-auth-no-gana' } }),
        key: 'sk-env-gana',
        url: servidor.url,
        pasosOpencode: [pasoOpencodeImpl(), pasoOpencodeVerif('APROBADO')],
      });
      assert.equal(res.status, 0, res.stderr);
      assert.deepEqual(
        servidor.peticiones.map((p) => p.authorization),
        ['Bearer sk-env-gana', 'Bearer sk-env-gana'],
      );
      assert.equal(res.authLlamadas.length, 0, 'auth export no debe llamarse con NAN_API_KEY');
    } finally {
      await servidor.cerrar();
    }
  });
});
