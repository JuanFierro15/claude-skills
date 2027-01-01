// Verificador o10: pruebas independientes de la auditoria sin seguimiento de cd
// y del texto TEXTO_TERMINAL_OPENCODE en los turnos de OpenCode.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { auditarAccesosOpencode, TEXTO_TERMINAL_OPENCODE } from '../ciclo.mjs';

const DIR_SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUTA_CICLO = path.join(DIR_SCRIPTS, 'ciclo.mjs');
const RUTA_AGY_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'agy-falso.mjs');
const RUTA_OPENCODE_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'opencode-falso.mjs');
const RUTA_CLAUDE_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'claude-falso.mjs');

const REPO = 'C:/trabajo/repo';
const BLOQUE = 'C:/trabajo/bloques/b';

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

const detalles = (input) =>
  auditarAccesosOpencode([eventoHerramienta('s', 'bash', input)], {
    repo: REPO,
    bloqueDir: BLOQUE,
  }).map((acceso) => acceso.detalle);

describe('o10 verificador: auditoria sin seguimiento', () => {
  // C1: cada uno devuelve un acceso con su detalle exacto.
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
    test(`C1: registra ${JSON.stringify(command)}`, () => {
      assert.deepEqual(detalles({ command }), [command]);
    });
  }
  for (const command of ['cd .. && true; cat ../a/secreto.txt', 'cd .. && false || cat ../a/secreto.txt']) {
    test(`C1 con workdir: registra ${JSON.stringify(command)}`, () => {
      assert.deepEqual(detalles({ command, workdir: `${REPO}/a` }), [command]);
    });
  }

  // C2: antes el seguimiento escondia la base de siempre.
  for (const command of [
    'cd ciclo-verificado/scripts/pruebas-x && node --test a.test.mjs > ../../../salidas/v.log 2>&1',
    'cd sub && cat ../x.txt',
    'pushd sub && cat ../x.txt',
    'cd "dir con espacios" && cat ../x.txt',
  ]) {
    test(`C2: registra ${JSON.stringify(command)}`, () => {
      assert.deepEqual(detalles({ command }), [command]);
    });
  }

  // C3: ninguno devuelve acceso.
  for (const command of [
    'cd sub && cat x.txt',
    'cd sub && npm test',
    'cd - && ls',
    'git log HEAD~1',
    'node --test a.test.mjs > ../bloques/b/salidas/v.log 2>&1',
    'tasklist //FI "IMAGENAME eq node.exe"',
  ]) {
    test(`C3: no registra ${JSON.stringify(command)}`, () => {
      assert.deepEqual(detalles({ command }), []);
    });
  }
  for (const command of ['cat ../x.txt', 'cd sub && cat ../x.txt']) {
    test(`C3 con workdir: no registra ${JSON.stringify(command)}`, () => {
      assert.deepEqual(detalles({ command, workdir: `${REPO}/a` }), []);
    });
  }

  // C4: limite exacto de bases y de variantes de llaves.
  test('C4: 16 bases no se marcan', () => {
    assert.deepEqual(detalles({ command: 'cd a; cd b; cd c; cd d; ls' }), []);
  });
  test('C4: 32 bases se marcan una vez', () => {
    assert.deepEqual(detalles({ command: 'cd a; cd b; cd c; cd d; cd e; ls' }), [
      'cd a; cd b; cd c; cd d; cd e; ls',
    ]);
  });
  test('C4: bases repetidas con cd . no suman', () => {
    assert.deepEqual(detalles({ command: 'cd .; cd .; cd .; cd .; cd .; ls' }), []);
  });
  test('C4: 64 variantes de llaves no se marcan', () => {
    assert.deepEqual(detalles({ command: 'echo {a,b}{c,d}{e,f}{g,h}{i,j}{k,l}' }), []);
  });
  test('C4: 128 variantes de llaves se marcan', () => {
    assert.deepEqual(detalles({ command: 'echo {a,b}{c,d}{e,f}{g,h}{i,j}{k,l}{m,n}' }), [
      'echo {a,b}{c,d}{e,f}{g,h}{i,j}{k,l}{m,n}',
    ]);
  });

  // C5: cd sin carpeta se marca; cd - no.
  for (const command of [
    'cd',
    'cd 2>/dev/null',
    'cd > salida.log',
    "c'd'",
    'builtin cd',
    'command cd && ls',
    'cd -- && ls',
  ]) {
    test(`C5: registra ${JSON.stringify(command)}`, () => {
      assert.deepEqual(detalles({ command }), [command]);
    });
  }
  test('C5: cd - solo no se marca', () => {
    assert.deepEqual(detalles({ command: 'cd -' }), []);
  });

  // C6: invariante, rompimientos propios. Lo que se marcaba leyendo las rutas
  // desde la base de siempre sigue marcandose con bases acumuladas.
  for (const command of [
    'cd sub && cd sub && cat ../secreto.txt',
    'cd sub && popd && cat ../secreto.txt',
    'cd - && cd sub && cat ../secreto.txt',
    'cd sub; cd sub; cd sub; cat ../secreto.txt',
    'cd sub | cat ../secreto.txt',
    'cd sub || cat ../secreto.txt',
    'cd sub && cd - && cat ../secreto.txt',
    'cd sub && cat ..//secreto.txt',
    'cd sub && cat .././secreto.txt',
    'cat ../a/../a/secreto.txt',
    'pushd sub && cat ../{..,sub}/secreto.txt',
    'export CDPATH=../.. && cd sub && cat x.txt',
    'FOO=../secreto.txt cat limites.txt',
    'cd sub && export CDPATH=.. && cat ../secreto.txt',
  ]) {
    test(`C6: registra ${JSON.stringify(command)}`, () => {
      assert.deepEqual(detalles({ command }), [command]);
    });
  }
  test('C6: la cadena completa marcada desde la base de siempre sigue marcada', () => {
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
      assert.deepEqual(detalles({ command }), [command], command);
    }
  });
});

// ---------------------------------------------------------------------------
// C7: cada turno de OpenCode termina con dos saltos de linea y el texto.
// ---------------------------------------------------------------------------

function valorFlag(argv, flag) {
  const idx = argv.indexOf(flag);
  return idx !== -1 && idx + 1 < argv.length ? argv[idx + 1] : null;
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

function pasoOpencodeImpl({ session = 'ses-i0', archivo = 'src/app.js', contenido = 'ok\n' } = {}) {
  return {
    escribir: { [archivo]: contenido },
    salida: [eventoTexto(session, 'listo'), eventoPaso(session)],
  };
}

function pasoOpencodeVerif(veredicto, { session = 'ses-v0', texto } = {}) {
  const contenido = texto !== undefined ? texto : JSON.stringify(veredicto);
  return {
    salida: [eventoTexto(session, contenido), eventoPaso(session)],
  };
}

// Paso de claude-falso que termina bien sin tocar el arbol. El turno del
// implementador Claude Code de 'Claude Code no lleva el texto' solo mira el
// prompt; sin este paso el falso se queda sin escenario, sale con codigo 3,
// sin salida y sin cambios, y el ciclo escala CLAUDE_NO_DISPONIBLE en vez de
// llegar al verificador.
function pasoClaudeOk({ session = 'sess-i' } = {}) {
  return {
    salida: {
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: 'ok',
      session_id: session,
      total_cost_usd: 0.2,
      usage: {
        input_tokens: 2,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        output_tokens: 3,
      },
    },
  };
}

const ROL_IMPL = { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' };
const ROL_VERIF = { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' };

const CRITERIOS_BASE = [
  '- C1: Crea la funcion principal.',
  '- C2: Valida entrada vacia.',
  '- C3: Pasa el comando de prueba.',
].join('\n');

function criteriosVeredicto(estados, evidencia = 'ok') {
  return Object.entries(estados).map(([id, cumple]) => ({ id, cumple, evidencia: `${evidencia} ${id}` }));
}

function hacerVeredicto(veredicto = 'APROBADO', extras = {}) {
  return {
    veredicto,
    criterios:
      extras.criterios ??
      criteriosVeredicto({
        C1: true,
        C2: true,
        C3: true,
      }),
    hallazgos: extras.hallazgos ?? [],
    ...(extras.otro ?? {}),
  };
}

describe('o10 verificador: TEXTO_TERMINAL_OPENCODE en los turnos', () => {
  function crearEntorno(t) {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-o10-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const repo = path.join(raiz, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    const git = (...args) =>
      execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    git('init');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.com');
    git('config', 'core.autocrlf', 'false');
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
    git('add', '-A');
    git('commit', '-m', 'inicial');
    const bloque = path.join(raiz, 'bloques', '3-bloque-prueba');
    fs.mkdirSync(bloque, { recursive: true });
    fs.writeFileSync(
      path.join(bloque, 'ciclo.json'),
      JSON.stringify(
        {
          repo,
          implementador: ROL_IMPL,
          verificador: ROL_VERIF,
          permitidos: ['src/**'],
          pruebasVerificador: 'tests/verif',
          comandoPrueba: 'node verificar.mjs',
          maxCorrecciones: 2,
          timeoutMinutos: 60,
        },
        null,
        2,
      ),
      'utf8',
    );
    fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nImplementa el bloque.\n', 'utf8');
    fs.writeFileSync(path.join(bloque, 'criterios.md'), CRITERIOS_BASE, 'utf8');
    const escenario = path.join(raiz, 'escenario.json');
    fs.writeFileSync(escenario, JSON.stringify([], null, 2), 'utf8');
    return { raiz, repo, bloque, escenario };
  }

  function correr(env, pasos, pasosClaude = []) {
    const escenarioOpencode = path.join(env.raiz, 'opencode.json');
    fs.writeFileSync(escenarioOpencode, JSON.stringify(pasos, null, 2), 'utf8');
    const escenarioClaude = path.join(env.raiz, 'claude-opencode.json');
    fs.writeFileSync(escenarioClaude, JSON.stringify(pasosClaude, null, 2), 'utf8');
    const res = spawnSync(process.execPath, [RUTA_CICLO, env.bloque], {
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        CICLO_AGY: RUTA_AGY_FALSO,
        AGY_FALSO_ESCENARIO: escenarioOpencode,
        CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota-gemini.json'),
        CICLO_PROCESOS_CMD: 'ninguno',
        CICLO_CUPO_NAN: path.join(env.raiz, 'sin-cupo-nan.json'),
        CICLO_OPENCODE: RUTA_OPENCODE_FALSO,
        OPENCODE_FALSO_ESCENARIO: escenarioOpencode,
        CICLO_CLAUDE: RUTA_CLAUDE_FALSO,
        CLAUDE_FALSO_ESCENARIO: escenarioClaude,
      },
    });
    const llamadas = leerJsonl(`${escenarioOpencode}.llamadas.jsonl`);
    return { status: res.status, stderr: res.stderr, llamadas };
  }

  test('implementador, verificador, correccion y reverificacion llevan el texto una vez', (t) => {
    const r0 = hacerVeredicto('CAMBIOS', {
      criterios: criteriosVeredicto({ C1: true, C2: false, C3: true }, 'r0'),
      hallazgos: [{ archivo: 'src/app.js', criterio: 'C2', bloqueante: true, descripcion: 'Falla C2' }],
    });
    const r1 = hacerVeredicto('APROBADO', {
      criterios: criteriosVeredicto({ C2: true }, 'r1'),
    });
    const env = crearEntorno(t);
    const res = correr(env, [
      pasoOpencodeImpl({ session: 'ses-i0' }),
      pasoOpencodeVerif(r0, { session: 'ses-v0' }),
      pasoOpencodeImpl({ session: 'ses-i1', contenido: 'v1\n' }),
      pasoOpencodeVerif(r1, { session: 'ses-v1' }),
    ]);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.llamadas.length, 4);

    const turnos = [
      { nombre: 'implementador r0', esVerificador: false, empieza: '[MODO EJECUTOR] Lee el archivo' },
      { nombre: 'verificador r0', esVerificador: true, empieza: '[MODO EJECUTOR] Lee el archivo' },
      { nombre: 'correccion r1', esVerificador: false, empieza: '[MODO EJECUTOR] El verificador encontro fallas' },
      {
        nombre: 'reverificacion r1',
        esVerificador: true,
        empieza: '[MODO EJECUTOR] El implementador corrigio los hallazgos',
      },
    ];
    for (const [i, turno] of turnos.entries()) {
      const prompt = res.llamadas[i].argv.at(-1);
      assert.ok(prompt.startsWith(turno.empieza), `${turno.nombre}: ${prompt.slice(0, 200)}`);
      const partes = prompt.split(TEXTO_TERMINAL_OPENCODE);
      assert.equal(partes.length, 2, `${turno.nombre}: el texto aparece una sola vez`);
      if (turno.esVerificador) {
        // Justo antes de la instruccion del JSON del veredicto.
        const iTexto = prompt.indexOf(TEXTO_TERMINAL_OPENCODE);
        assert.ok(
          prompt.slice(iTexto).startsWith(`${TEXTO_TERMINAL_OPENCODE}\n\nResponde solo con un objeto JSON valido`),
          `${turno.nombre}: el texto va antes de la instruccion del veredicto; sigue de: ${JSON.stringify(prompt.slice(iTexto, iTexto + 80))}`,
        );
      } else {
        assert.ok(prompt.endsWith(`\n\n${TEXTO_TERMINAL_OPENCODE}`), `${turno.nombre}: termina con el texto`);
      }
    }
  });

  test('Claude Code no lleva el texto', (t) => {
    const env = crearEntorno(t);
    fs.writeFileSync(
      path.join(env.bloque, 'ciclo.json'),
      JSON.stringify(
        {
          repo: env.repo,
          implementador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
          verificador: ROL_VERIF,
          permitidos: ['src/**'],
          pruebasVerificador: 'tests/verif',
          comandoPrueba: 'node verificar.mjs',
          maxCorrecciones: 2,
          timeoutMinutos: 60,
        },
        null,
        2,
      ),
      'utf8',
    );
    const res = correr(env, [pasoOpencodeVerif(hacerVeredicto('APROBADO'))], [pasoClaudeOk()]);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.llamadas.length, 1);
    // El verificador es opencode y lleva el texto.
    assert.ok(res.llamadas[0].argv.at(-1).includes(TEXTO_TERMINAL_OPENCODE));
    // El turno de Claude Code (implementador) guardo sus llamadas aparte.
    const llamadasClaude = leerJsonl(path.join(env.raiz, 'claude-opencode.json.llamadas.jsonl'));
    assert.equal(llamadasClaude.length, 1);
    const argvClaude = llamadasClaude[0].argv;
    const promptClaude = argvClaude[argvClaude.indexOf('-p') + 1];
    assert.ok(promptClaude.includes('Lee el archivo'));
    assert.ok(!promptClaude.includes(TEXTO_TERMINAL_OPENCODE), 'Claude Code no lleva el texto');
  });
});
