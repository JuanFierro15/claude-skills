// Pruebas de la revision previa del supervisor (B6.2b): config, foto,
// veredictos, fallas y documentacion.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  TEXTO_TERMINAL_OPENCODE,
  armarFotoRevisionPrevia,
  ejecutarSupervisor,
  promptPrimerTurnoImplementador,
  validarFoto,
  validarVeredictoSupervisor,
  validarYLeerConfiguracion,
} from './ciclo.mjs';
import { decidirRevisionPrevia, leerRuta } from './lib/material-previa.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const RAIZ_SKILL = path.resolve(DIR, '..');
const RUTA_CICLO = path.join(DIR, 'ciclo.mjs');
const AGY_FALSO = path.join(DIR, 'pruebas', 'agy-falso.mjs');
const CLAUDE_FALSO = path.join(DIR, 'pruebas', 'claude-falso.mjs');
const OPENCODE_FALSO = path.join(DIR, 'pruebas', 'opencode-falso.mjs');

const ALLOW_SANO = ['command(regex:node verificar\\.mjs( [\\w ./:=,+*-]*)?)'];

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

function entorno(t, ciclo = {}, opciones = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'sup-revprev-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'T']);
  git(repo, ['config', 'user.email', 't@example.com']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'src', 'pasa.flag'), 'ok\n');
  fs.writeFileSync(
    path.join(repo, 'verificar.mjs'),
    "import fs from 'node:fs'; process.exitCode = fs.existsSync('src/pasa.flag') ? 0 : 1;\n",
  );
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'inicial']);

  const bloqueNombre = opciones.bloqueNombre ?? 'b-revprev';
  const bloque = path.join(raiz, 'bloques', bloqueNombre);
  fs.mkdirSync(bloque, { recursive: true });
  const cfg = {
    repo,
    implementador: 'gemini-4-hydrogen-high',
    verificador: 'gemini-4-neon-high',
    permitidos: ['src/**'],
    pruebasVerificador: 'tests/verif',
    comandoPrueba: 'node verificar.mjs tests/verif',
    maxCorrecciones: 2,
    timeoutMinutos: 60,
    ...ciclo,
  };
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz algo.\n', 'utf8');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: uno.\n- C2: dos.\n', 'utf8');
  return {
    raiz,
    repo,
    bloque,
    bloqueNombre,
    fotoDir: path.join(bloque, 'supervisor', 'revision-previa'),
  };
}

function escribirPermisos(env, allow = ALLOW_SANO) {
  const ruta = path.join(env.bloque, 'permisos.json');
  fs.writeFileSync(ruta, JSON.stringify({ permissions: { allow } }), 'utf8');
  return ruta;
}

function jsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs
    .readFileSync(ruta, 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((linea) => JSON.parse(linea));
}

function correr(env, { agy = [], claude = [], opencode = [], extraEnv = {} } = {}) {
  const escAgy = path.join(env.raiz, 'agy.json');
  const escClaude = path.join(env.raiz, 'claude.json');
  const escOpencode = path.join(env.raiz, 'opencode.json');
  fs.writeFileSync(escAgy, JSON.stringify(agy));
  fs.writeFileSync(escClaude, JSON.stringify(claude));
  fs.writeFileSync(escOpencode, JSON.stringify(opencode));
  const r = spawnSync(process.execPath, [RUTA_CICLO, env.bloque], {
    cwd: env.raiz,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_AGY: AGY_FALSO,
      AGY_FALSO_ESCENARIO: escAgy,
      CICLO_CLAUDE: CLAUDE_FALSO,
      CLAUDE_FALSO_ESCENARIO: escClaude,
      CICLO_OPENCODE: OPENCODE_FALSO,
      OPENCODE_FALSO_ESCENARIO: escOpencode,
      CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota.json'),
      CICLO_PROCESOS_CMD: 'ninguno',
      CICLO_CUPO_NAN: path.join(env.raiz, 'sin-cupo-nan.json'),
      CLAUDE_CONFIG_DIR: path.join(env.raiz, 'claude-config'),
      CICLO_AGY_CONVERSACIONES: path.join(env.raiz, 'agy-conversaciones'),
      ...extraEnv,
    },
  });
  const rp = path.join(env.bloque, 'resultado.json');
  return {
    status: r.status,
    stdout: r.stdout,
    stderr: r.stderr,
    resultado: fs.existsSync(rp) ? JSON.parse(fs.readFileSync(rp, 'utf8')) : null,
    agy: jsonl(`${escAgy}.llamadas.jsonl`),
    claude: jsonl(`${escClaude}.llamadas.jsonl`),
    opencode: jsonl(`${escOpencode}.llamadas.jsonl`),
  };
}

const veredictoBloque = (tipo = 'APROBADO') => ({
  veredicto: tipo,
  criterios: [
    { id: 'C1', cumple: true, evidencia: 'e C1' },
    { id: 'C2', cumple: true, evidencia: 'e C2' },
  ],
  hallazgos: [],
  resumen: 'r',
});

const implAgy = () => ({ escribir: { 'src/a.js': 'v0' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } });
const verifAgy = () => ({
  salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: veredictoBloque() },
});

const implClaude = () => ({
  escribir: { 'src/a.js': 'v0' },
  salida: {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    session_id: 'si',
    total_cost_usd: 0.05,
    usage: { input_tokens: 10, output_tokens: 5 },
  },
});

const verifClaude = () => ({
  salida: {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    session_id: 'sv',
    total_cost_usd: 0.1,
    usage: { input_tokens: 20, output_tokens: 10 },
    structured_output: veredictoBloque(),
  },
});

const implOpencode = () => ({
  escribir: { 'src/a.js': 'v0' },
  salida: [
    { type: 'step_start', sessionID: 'oci' },
    { type: 'text', part: { text: 'ok' } },
    { type: 'step_finish', part: { tokens: { input: 5, output: 2, reasoning: 0, cache: { read: 0 } } } },
  ],
});

const verifOpencode = () => ({
  salida: [
    { type: 'step_start', sessionID: 'ocv' },
    { type: 'text', part: { text: JSON.stringify(veredictoBloque()) } },
    { type: 'step_finish', part: { tokens: { input: 5, output: 2, reasoning: 0, cache: { read: 0 } } } },
  ],
});

function pasoSupervisor(structured, extra = {}) {
  return {
    salida: {
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: '',
      session_id: 'sesion-sup',
      structured_output: structured,
      usage: { input_tokens: 100, cache_creation_input_tokens: 20, cache_read_input_tokens: 30, output_tokens: 15 },
      total_cost_usd: 0.02,
    },
    ...extra,
  };
}

function valorDe(argv, opcion) {
  const idx = argv.indexOf(opcion);
  assert.notEqual(idx, -1, `falta ${opcion} en ${JSON.stringify(argv)}`);
  return argv[idx + 1];
}

describe('C1. sin supervisor configurado', () => {
  test('sin supervisor (ausente o null) con agy corre igual y no crea carpeta supervisor/', (t) => {
    for (const extra of [{}, { supervisor: null }]) {
      const env = entorno(t, extra);
      const r = correr(env, { agy: [implAgy(), verifAgy()] });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.resultado.estado, 'APROBADO');
      assert.equal(r.resultado.codigo, 'OK');
      assert.equal(r.agy.length, 2);
      assert.equal(r.claude.length, 0);
      assert.equal(Object.hasOwn(r.resultado, 'supervisor'), false);
      assert.equal(fs.existsSync(path.join(env.bloque, 'supervisor')), false);
    }
  });

  test('sin supervisor con claude corre igual y resultado.json no trae supervisor', (t) => {
    const env = entorno(t, {
      implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
      verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
    });
    const r = correr(env, { claude: [implClaude(), verifClaude()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(r.claude.length, 2);
    assert.equal(Object.hasOwn(r.resultado, 'supervisor'), false);
    assert.equal(fs.existsSync(path.join(env.bloque, 'supervisor')), false);
  });
});

describe('C2. modelo y effort por defecto y explicitos', () => {
  test('supervisor {} usa --model sonnet y --effort medium, y rellena los campos faltantes', (t) => {
    const casos = [
      [{}, 'sonnet', 'medium'],
      [{ modelo: 'opus' }, 'opus', 'medium'],
      [{ effort: 'high' }, 'sonnet', 'high'],
      [{ modelo: 'haiku', effort: 'low' }, 'haiku', 'low'],
    ];
    for (const [supervisorCfg, modeloEsperado, effortEsperado] of casos) {
      const env = entorno(t, { supervisor: supervisorCfg });
      const veredictoSup = {
        accion: 'continuar',
        tipoCausa: 'ninguna',
        causa: 'todo en orden',
        evidencia: ['ciclo.json'],
      };
      const r = correr(env, {
        claude: [pasoSupervisor(veredictoSup)],
        agy: [implAgy(), verifAgy()],
      });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.claude.length, 1);
      assert.equal(valorDe(r.claude[0].argv, '--model'), modeloEsperado);
      assert.equal(valorDe(r.claude[0].argv, '--effort'), effortEsperado);
      assert.equal(r.resultado.supervisor.modelo, modeloEsperado);
      assert.equal(r.resultado.supervisor.effort, effortEsperado);
    }
  });
});

describe('C3. validacion de supervisor en ciclo.json', () => {
  test('rechaza supervisor invalido con exitCode 2, ERROR y motivo configuracion: supervisor sin lanzar nada', (t) => {
    const invalidos = [
      ['arreglo', []],
      ['texto', 'sonnet'],
      ['numero', 5],
      ['booleano', true],
      ['clave extra', { extra: 1 }],
      ['modelo + clave extra', { modelo: 'sonnet', otro: 'x' }],
      ['modelo numero', { modelo: 123 }],
      ['modelo null', { modelo: null }],
      ['modelo vacio', { modelo: '' }],
      ['modelo solo espacios', { modelo: '   \t ' }],
      ['effort numero', { effort: 42 }],
      ['effort null', { effort: null }],
      ['effort vacio', { effort: '' }],
      ['effort solo espacios', { effort: '   ' }],
    ];
    for (const [nombre, valor] of invalidos) {
      const env = entorno(t, { supervisor: valor });
      const r = correr(env, {
        claude: [pasoSupervisor({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['a'] })],
        agy: [implAgy(), verifAgy()],
      });
      assert.equal(r.status, 2, `${nombre}: ${r.stderr}`);
      assert.equal(r.resultado.estado, 'ERROR', nombre);
      assert.equal(r.resultado.codigo, 'CONFIGURACION', nombre);
      assert.match(r.resultado.motivo, /^configuracion: supervisor/, nombre);
      assert.equal(r.claude.length, 0, nombre);
      assert.equal(r.agy.length, 0, nombre);
      assert.equal(Object.hasOwn(r.resultado, 'supervisor'), false, nombre);
    }
  });

  test('effort fuera de los de claude y modelo que empieza con - terminan en ERROR con motivo exacto sin lanzar nada', (t) => {
    const invalidos = [
      ['effort medio', { effort: 'medio' }, 'configuracion: supervisor.effort debe ser uno de low, medium, high, xhigh, max'],
      ['effort HIGH', { effort: 'HIGH' }, 'configuracion: supervisor.effort debe ser uno de low, medium, high, xhigh, max'],
      ['effort alto', { modelo: 'sonnet', effort: 'alto' }, 'configuracion: supervisor.effort debe ser uno de low, medium, high, xhigh, max'],
      ['modelo -x', { modelo: '-x' }, 'configuracion: supervisor.modelo no puede empezar con -'],
      ['modelo --opcion', { modelo: '--opcion', effort: 'low' }, 'configuracion: supervisor.modelo no puede empezar con -'],
    ];
    for (const [nombre, valor, motivo] of invalidos) {
      const env = entorno(t, { supervisor: valor });
      const r = correr(env, {
        claude: [pasoSupervisor({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['a'] })],
        agy: [implAgy(), verifAgy()],
      });
      assert.equal(r.status, 2, `${nombre}: ${r.stderr}`);
      assert.equal(r.resultado.estado, 'ERROR', nombre);
      assert.equal(r.resultado.codigo, 'CONFIGURACION', nombre);
      assert.equal(r.resultado.motivo, motivo, nombre);
      assert.equal(r.claude.length, 0, nombre);
      assert.equal(r.agy.length, 0, nombre);
      assert.equal(Object.hasOwn(r.resultado, 'supervisor'), false, nombre);
    }
  });

  test('los cinco effort de claude y un modelo con - en el medio se aceptan y llegan a claude', (t) => {
    const validos = [
      { modelo: 'sonnet', effort: 'low' },
      { modelo: 'sonnet', effort: 'medium' },
      { modelo: 'sonnet', effort: 'high' },
      { modelo: 'sonnet', effort: 'xhigh' },
      { modelo: 'claude-sonnet', effort: 'max' },
    ];
    for (const valor of validos) {
      const nombre = `${valor.modelo} ${valor.effort}`;
      const env = entorno(t, { supervisor: valor });
      const r = correr(env, {
        claude: [
          pasoSupervisor({ accion: 'avisar', tipoCausa: 'contenido', causa: 'x', evidencia: ['criterios.md'] }),
        ],
      });
      assert.equal(r.status, 1, `${nombre}: ${r.stderr}`);
      assert.equal(r.resultado.codigo, 'REVISION_PREVIA', nombre);
      assert.equal(r.claude.length, 1, nombre);
      assert.equal(valorDe(r.claude[0].argv, '--model'), valor.modelo, nombre);
      assert.equal(valorDe(r.claude[0].argv, '--effort'), valor.effort, nombre);
      assert.equal(r.resultado.supervisor.modelo, valor.modelo, nombre);
      assert.equal(r.resultado.supervisor.effort, valor.effort, nombre);
    }
  });
});

describe('C4. armado de la foto de revision-previa', () => {
  test('armarFotoRevisionPrevia arma la foto, limpia restos anteriores y respeta agy-settings.json', (t) => {
    const env = entorno(t, { permisosAgy: 'permisos.json', supervisor: {} });
    escribirPermisos(env, ALLOW_SANO);
    const carpetaBloque = env.bloque.replace(/\\/g, '/').replace(/\/+$/, '');
    const ajustesAgy = {
      toolPermission: 'request-review',
      permissions: { allow: [...ALLOW_SANO, `read_file(${carpetaBloque})`] },
    };

    fs.mkdirSync(path.join(env.fotoDir, 'subvieja'), { recursive: true });
    fs.writeFileSync(path.join(env.fotoDir, 'sobrante.txt'), 'basura', 'utf8');
    fs.writeFileSync(path.join(env.fotoDir, 'subvieja', 'x.txt'), 'mas basura', 'utf8');

    const impl = { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high', effort: null };
    const verif = { motor: 'agy', modelo: 'gemini-4-neon-high', effort: null };
    const rutaInstruccion = path.join(env.bloque, 'instruccion.md');
    const rutaCriterios = path.join(env.bloque, 'criterios.md');
    const rutaCiclo = path.join(env.bloque, 'ciclo.json');
    const promptBaseEsperado = `[MODO EJECUTOR] Lee el archivo ${rutaInstruccion} (UTF-8) y ejecuta al pie de la letra la instruccion completa que contiene. Ese archivo es tu unica tarea.`;
    const promptOpencodeEsperado = `${promptBaseEsperado}\n\n${TEXTO_TERMINAL_OPENCODE}`;
    assert.equal(promptPrimerTurnoImplementador(rutaInstruccion, 'opencode'), promptOpencodeEsperado);
    assert.equal(promptPrimerTurnoImplementador(rutaInstruccion, 'claude'), promptBaseEsperado);

    const fotoDir = armarFotoRevisionPrevia({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      rutaInstruccion,
      rutaCriterios,
      rutaCiclo,
      promptImplementador: promptOpencodeEsperado,
      implementador: impl,
      verificador: verif,
      ajustesAgy,
    });

    assert.equal(fotoDir, env.fotoDir);
    const val = validarFoto(fotoDir);
    assert.equal(val.ok, true, val.motivo);
    assert.equal(val.foto.version, 1);
    assert.equal(val.foto.evento, 'revision-previa');
    assert.equal(val.foto.bloque, env.bloqueNombre);
    assert.equal(val.foto.turno, null);
    assert.deepEqual(val.foto.llamadas, []);

    assert.ok(val.foto.detalleEvento.includes(promptOpencodeEsperado));
    assert.ok(val.foto.detalleEvento.includes('opencode:nan/deepseek-v4-flash#high'));
    assert.ok(val.foto.detalleEvento.includes('agy:gemini-4-neon-high'));

    assert.deepEqual(fs.readdirSync(fotoDir).sort(), [
      'agy-settings.json',
      'ciclo.json',
      'criterios.md',
      'foto.json',
      'instruccion.md',
    ]);
    for (const nombre of ['instruccion.md', 'criterios.md', 'ciclo.json']) {
      assert.deepStrictEqual(
        fs.readFileSync(path.join(fotoDir, nombre)),
        fs.readFileSync(path.join(env.bloque, nombre)),
      );
    }
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(fotoDir, 'agy-settings.json'), 'utf8')), ajustesAgy);

    // Con otro par sin agy en la misma carpeta, limpia agy-settings.json y escribe sin el.
    armarFotoRevisionPrevia({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      rutaInstruccion,
      rutaCriterios,
      rutaCiclo,
      promptImplementador: promptBaseEsperado,
      implementador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      verificador: { motor: 'claude', modelo: 'opus', effort: null },
      ajustesAgy,
    });
    assert.equal(fs.existsSync(path.join(fotoDir, 'agy-settings.json')), false);
    const fotoSinAgy = validarFoto(fotoDir).foto;
    assert.ok(fotoSinAgy.detalleEvento.includes(promptBaseEsperado));
    assert.ok(fotoSinAgy.detalleEvento.includes('claude:sonnet@medium'));
    assert.ok(fotoSinAgy.detalleEvento.includes('claude:opus'));
    assert.equal(fotoSinAgy.detalleEvento.includes('claude:opus@'), false);
    assert.equal(fotoSinAgy.detalleEvento.includes(TEXTO_TERMINAL_OPENCODE), false);

    // Par con solo implementador agy y ajustesAgy si crea agy-settings.json.
    armarFotoRevisionPrevia({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      rutaInstruccion,
      rutaCriterios,
      rutaCiclo,
      promptImplementador: promptBaseEsperado,
      implementador: { motor: 'agy', modelo: 'gemini-4-hydrogen-high', effort: null },
      verificador: { motor: 'claude', modelo: 'sonnet', effort: null },
      ajustesAgy,
    });
    assert.equal(fs.existsSync(path.join(fotoDir, 'agy-settings.json')), true);

    // Par con agy pero sin permisosAgy (ajustesAgy null) tampoco crea agy-settings.json.
    armarFotoRevisionPrevia({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      rutaInstruccion,
      rutaCriterios,
      rutaCiclo,
      promptImplementador: promptBaseEsperado,
      implementador: { motor: 'agy', modelo: 'gemini-4-hydrogen-high', effort: null },
      verificador: { motor: 'claude', modelo: 'sonnet', effort: null },
      ajustesAgy: null,
    });
    assert.equal(fs.existsSync(path.join(fotoDir, 'agy-settings.json')), false);
  });

  test('en ciclo real, par con agy y permisosAgy incluye agy-settings.json y par sin agy no lo incluye', (t) => {
    const envAgy = entorno(t, { permisosAgy: 'permisos.json', supervisor: {} });
    escribirPermisos(envAgy, ALLOW_SANO);
    const veredictoSup = {
      accion: 'continuar',
      tipoCausa: 'ninguna',
      causa: 'ok',
      evidencia: ['ciclo.json'],
    };
    const rAgy = correr(envAgy, {
      claude: [pasoSupervisor(veredictoSup)],
      agy: [implAgy(), verifAgy()],
    });
    assert.equal(rAgy.status, 0, rAgy.stderr);
    assert.equal(fs.existsSync(path.join(envAgy.fotoDir, 'agy-settings.json')), true);
    const carpetaBloque = envAgy.bloque.replace(/\\/g, '/').replace(/\/+$/, '');
    const ajustesFoto = JSON.parse(fs.readFileSync(path.join(envAgy.fotoDir, 'agy-settings.json'), 'utf8'));
    assert.equal(ajustesFoto.permissions.allow.at(-1), `read_file(${carpetaBloque})`);
    const fotoAgy = validarFoto(envAgy.fotoDir).foto;
    assert.ok(fotoAgy.detalleEvento.includes(valorDe(rAgy.agy[0].argv, '-p')));

    // Par con implementador agy y verificador claude con permisosAgy tambien incluye agy-settings.json.
    const envMixto = entorno(t, {
      implementador: 'gemini-4-hydrogen-high',
      verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      permisosAgy: 'permisos.json',
      supervisor: {},
    });
    escribirPermisos(envMixto, ALLOW_SANO);
    const rMixto = correr(envMixto, {
      claude: [pasoSupervisor(veredictoSup), verifClaude()],
      agy: [implAgy()],
    });
    assert.equal(rMixto.status, 0, rMixto.stderr);
    assert.equal(fs.existsSync(path.join(envMixto.fotoDir, 'agy-settings.json')), true);
    const fotoMixto = validarFoto(envMixto.fotoDir).foto;
    assert.ok(fotoMixto.detalleEvento.includes(valorDe(rMixto.agy[0].argv, '-p')));

    // Par opencode sin agy, aunque ciclo.json traiga permisosAgy: no debe llevar agy-settings.json.
    const envOc = entorno(t, {
      implementador: { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' },
      verificador: { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' },
      permisosAgy: 'permisos.json',
      supervisor: {},
    });
    escribirPermisos(envOc, ALLOW_SANO);
    const rOc = correr(envOc, {
      claude: [pasoSupervisor(veredictoSup)],
      opencode: [implOpencode(), verifOpencode()],
    });
    assert.equal(rOc.status, 0, rOc.stderr);
    assert.equal(fs.existsSync(path.join(envOc.fotoDir, 'agy-settings.json')), false);
    const fotoOc = validarFoto(envOc.fotoDir).foto;
    assert.ok(fotoOc.detalleEvento.includes(TEXTO_TERMINAL_OPENCODE));
    assert.ok(fotoOc.detalleEvento.includes(rOc.opencode[0].argv.at(-1)));
  });

  test('si el presupuesto de Gemini cambia al respaldo claude, la foto refleja el par elegido sin agy-settings.json', (t) => {
    const env = entorno(t, {
      permisosAgy: 'permisos.json',
      supervisor: {},
      respaldo: {
        implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
        verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      },
    });
    escribirPermisos(env, ALLOW_SANO);
    const veredictoSup = {
      accion: 'continuar',
      tipoCausa: 'ninguna',
      causa: 'ok',
      evidencia: ['ciclo.json'],
    };
    const usagePath = path.join(env.raiz, 'usage.json');
    fs.writeFileSync(
      usagePath,
      JSON.stringify([
        {
          status: 'SUCCESS',
          command: {
            name: 'usage',
            data: {
              groups: [
                {
                  name: 'Gemini Models',
                  buckets: [
                    { window: 'weekly', remaining_fraction: 0.1, reset_time: '2099-01-01T00:00:00Z' },
                    { window: '5h', remaining_fraction: 0.05, reset_time: '2099-01-01T00:00:00Z' },
                  ],
                },
              ],
            },
          },
        },
      ]),
      'utf8',
    );
    const r = correr(env, {
      claude: [pasoSupervisor(veredictoSup), implClaude(), verifClaude()],
      extraEnv: { AGY_FALSO_USAGE: usagePath },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.parUsado, 'respaldo');
    assert.equal(fs.existsSync(path.join(env.fotoDir, 'agy-settings.json')), false);
    const foto = validarFoto(env.fotoDir).foto;
    assert.ok(foto.detalleEvento.includes('claude:sonnet@medium'));
    assert.ok(foto.detalleEvento.includes('claude:opus@medium'));
  });
});

describe('C5. veredicto continuar', () => {
  test('con continuar corre sus turnos, guarda llamada en supervisor.llamadas y no mezcla consumo', (t) => {
    const env = entorno(t, {
      implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
      verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      supervisor: { modelo: 'sonnet', effort: 'low' },
    });
    const veredictoSup = {
      accion: 'continuar',
      tipoCausa: 'ninguna',
      causa: 'instruccion y permisos consistentes',
      evidencia: ['instruccion.md', 'ciclo.json'],
    };
    const r = correr(env, {
      claude: [pasoSupervisor(veredictoSup), implClaude(), verifClaude()],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(r.claude.length, 3);
    assert.equal(r.resultado.consumo.length, 2);
    assert.ok(validarFoto(env.fotoDir).foto.detalleEvento.includes(valorDe(r.claude[1].argv, '-p')));
    assert.equal(
      r.resultado.consumo.some((c) => c.turno === 'supervisor'),
      false,
    );

    assert.equal(r.resultado.supervisor.modelo, 'sonnet');
    assert.equal(r.resultado.supervisor.effort, 'low');
    assert.deepEqual(r.resultado.supervisor.fallas, []);
    assert.equal(r.resultado.supervisor.llamadas.length, 1);
    const llamada = r.resultado.supervisor.llamadas[0];
    assert.equal(llamada.evento, 'revision-previa');
    assert.equal(llamada.accion, 'continuar');
    assert.equal(llamada.tipoCausa, 'ninguna');
    assert.equal(llamada.causa, 'instruccion y permisos consistentes');
    assert.deepEqual(llamada.evidencia, ['instruccion.md', 'ciclo.json']);
    assert.equal(typeof llamada.segundos, 'number');
    assert.equal(llamada.consumo.turno, 'supervisor');
    assert.equal(llamada.consumo.tokensEntrada, 120);
    assert.equal(llamada.consumo.tokensCache, 30);
    assert.equal(llamada.consumo.tokensSalida, 15);
  });

  test('con continuar el log trae la linea supervisor: revision-previa -> continuar', (t) => {
    const env = entorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [pasoSupervisor({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'todo bien', evidencia: ['ciclo.json'] })],
      agy: [implAgy(), verifAgy()],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.match(r.stderr, /supervisor: revision-previa -> continuar/);
  });
});

describe('C6. veredicto avisar', () => {
  test('con avisar escala REVISION_PREVIA con motivo exacto y exitCode 1 sin lanzar ningun turno', (t) => {
    const env = entorno(t, { supervisor: {} });
    const veredictoSup = {
      accion: 'avisar',
      tipoCausa: 'orquestador',
      causa: 'comandoPrueba no incluye pruebasVerificador',
      evidencia: ['ciclo.json'],
    };
    const r = correr(env, {
      claude: [pasoSupervisor(veredictoSup)],
      agy: [implAgy(), verifAgy()],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'REVISION_PREVIA');
    assert.equal(r.resultado.motivo, 'revision previa: comandoPrueba no incluye pruebasVerificador');
    assert.equal(r.agy.length, 0);
    assert.equal(r.claude.length, 1);
    assert.equal(r.resultado.consumo.length, 0);
    assert.equal(r.resultado.supervisor.llamadas.length, 1);
    assert.equal(r.resultado.supervisor.llamadas[0].accion, 'avisar');
    assert.deepEqual(r.resultado.supervisor.fallas, []);
  });

  test('con avisar y par claude registra solo la llamada del supervisor y ningun turno', (t) => {
    const env = entorno(t, {
      implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
      verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      supervisor: {},
    });
    const veredictoSup = {
      accion: 'avisar',
      tipoCausa: 'contenido',
      causa: 'criterio ambiguo',
      evidencia: ['criterios.md'],
    };
    const r = correr(env, {
      claude: [pasoSupervisor(veredictoSup), implClaude(), verifClaude()],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'REVISION_PREVIA');
    assert.equal(r.resultado.motivo, 'revision previa: criterio ambiguo');
    assert.equal(r.claude.length, 1);
    assert.equal(r.resultado.consumo.length, 0);
  });
});

describe('C7. fallas del supervisor no detienen ni escalan el ciclo', () => {
  test('codigo de salida != 0, no JSON, accion invalida en revision-previa, spawnError y timeout siguen el ciclo', (t) => {
    const casos = [
      {
        nombre: 'codigo de salida != 0 con JSON',
        claude: [pasoSupervisor({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'x', evidencia: ['a'] }, { codigoSalida: 3 })],
        esperarConsumo: true,
        motivoRegex: /claude salio con codigo 3/,
      },
      {
        nombre: 'codigo de salida != 0 sin salida',
        claude: [{ codigoSalida: 1, stderr: 'fallo claude' }],
        esperarConsumo: false,
        motivoRegex: /claude salio con codigo 1/,
      },
      {
        nombre: 'salida no JSON',
        claude: [{ salidaCruda: 'no es json\n' }],
        esperarConsumo: false,
        motivoRegex: /no es JSON/,
      },
      {
        nombre: 'accion invalida en revision-previa (relanzar)',
        claude: [pasoSupervisor({ accion: 'relanzar', tipoCausa: 'infraestructura', causa: 'x', evidencia: ['a'] })],
        esperarConsumo: true,
        motivoRegex: /relanzar no esta permitida/,
      },
      {
        nombre: 'timeout del supervisor',
        // El limite tambien corta a los agentes falsos: deja margen para abrir node.
        claude: [{ esperarMs: 15000, ...pasoSupervisor({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'x', evidencia: ['a'] }) }],
        extraEnv: { CICLO_TIMEOUT_AGY_MS: '3000' },
        esperarConsumo: false,
        motivoRegex: /paso del tiempo/,
      },
      {
        nombre: 'CICLO_CLAUDE inexistente cuando el par es agy',
        claude: [],
        extraEnv: { CICLO_CLAUDE: path.join(os.tmpdir(), 'claude-inexistente-sup-revprev.mjs') },
        esperarConsumo: false,
        motivoRegex: /no se pudo ejecutar claude/,
      },
    ];

    for (const caso of casos) {
      const env = entorno(t, { supervisor: {} });
      const r = correr(env, {
        claude: caso.claude,
        agy: [implAgy(), verifAgy()],
        extraEnv: caso.extraEnv,
      });
      assert.equal(r.status, 0, `${caso.nombre}: ${r.stderr}`);
      assert.equal(r.resultado.estado, 'APROBADO', caso.nombre);
      assert.equal(r.resultado.codigo, 'OK', caso.nombre);
      assert.equal(r.agy.length, 2, caso.nombre);
      assert.deepEqual(r.resultado.supervisor.llamadas, [], caso.nombre);
      assert.equal(r.resultado.supervisor.fallas.length, 1, caso.nombre);
      const falla = r.resultado.supervisor.fallas[0];
      assert.equal(falla.evento, 'revision-previa', caso.nombre);
      assert.match(falla.motivo, caso.motivoRegex, caso.nombre);
      assert.equal(typeof falla.segundos, 'number', caso.nombre);
      if (caso.esperarConsumo) {
        assert.equal(falla.consumo.turno, 'supervisor', caso.nombre);
      } else {
        assert.equal(Object.hasOwn(falla, 'consumo'), false, caso.nombre);
      }
      assert.match(r.stderr, /supervisor: fallo en revision-previa:/, caso.nombre);
    }
  });

  test('una foto que no se puede armar se anota en fallas con segundos 0 y el ciclo sigue sin llamar al supervisor', (t) => {
    const env = entorno(t, { supervisor: {} });
    // <bloque>/supervisor es un archivo: armar la foto lanza.
    fs.writeFileSync(path.join(env.bloque, 'supervisor'), 'no soy una carpeta\n');
    const r = correr(env, {
      claude: [pasoSupervisor({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'x', evidencia: ['a'] })],
      agy: [implAgy(), verifAgy()],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(r.agy.length, 2);
    assert.equal(r.claude.length, 0);
    assert.deepEqual(r.resultado.supervisor.llamadas, []);
    assert.equal(r.resultado.supervisor.fallas.length, 1);
    const falla = r.resultado.supervisor.fallas[0];
    assert.equal(falla.evento, 'revision-previa');
    assert.equal(falla.segundos, 0);
    assert.match(falla.motivo, /^no se pudo armar la foto: E[A-Z]+: /, falla.motivo);
    assert.equal(Object.hasOwn(falla, 'consumo'), false);
    assert.match(r.stderr, /supervisor: fallo en revision-previa: no se pudo armar la foto: E[A-Z]+: /);
  });

  test('una falla de ejecutarSupervisor sin segundos (plantilla con marcador desconocido) queda con segundos 0', (t) => {
    const env = entorno(t, { supervisor: {} });
    // Copia del script con la plantilla rota: no se toca plantillas/ del repo.
    const copia = path.join(env.raiz, 'copia-skill');
    for (const carpeta of ['plantillas', 'esquemas']) {
      fs.cpSync(path.join(RAIZ_SKILL, carpeta), path.join(copia, carpeta), { recursive: true });
    }
    fs.mkdirSync(path.join(copia, 'scripts'), { recursive: true });
    fs.copyFileSync(RUTA_CICLO, path.join(copia, 'scripts', 'ciclo.mjs'));
    fs.cpSync(path.join(DIR, 'lib'), path.join(copia, 'scripts', 'lib'), { recursive: true });
    fs.appendFileSync(path.join(copia, 'plantillas', 'revision-previa.md'), '\n{{DESCONOCIDO}}\n');

    const escAgy = path.join(env.raiz, 'agy.json');
    const escClaude = path.join(env.raiz, 'claude.json');
    fs.writeFileSync(escAgy, JSON.stringify([implAgy(), verifAgy()]));
    fs.writeFileSync(escClaude, JSON.stringify([]));
    const proc = spawnSync(process.execPath, [path.join(copia, 'scripts', 'ciclo.mjs'), env.bloque], {
      cwd: env.raiz,
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        CICLO_AGY: AGY_FALSO,
        AGY_FALSO_ESCENARIO: escAgy,
        CICLO_CLAUDE: CLAUDE_FALSO,
        CLAUDE_FALSO_ESCENARIO: escClaude,
        CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota.json'),
        CICLO_PROCESOS_CMD: 'ninguno',
        CICLO_CUPO_NAN: path.join(env.raiz, 'sin-cupo-nan.json'),
        CLAUDE_CONFIG_DIR: path.join(env.raiz, 'claude-config'),
        CICLO_AGY_CONVERSACIONES: path.join(env.raiz, 'agy-conversaciones'),
      },
    });
    assert.equal(proc.status, 0, proc.stderr);
    const resultado = JSON.parse(fs.readFileSync(path.join(env.bloque, 'resultado.json'), 'utf8'));
    assert.equal(resultado.estado, 'APROBADO');
    assert.equal(resultado.supervisor.fallas.length, 1);
    const falla = resultado.supervisor.fallas[0];
    assert.equal(falla.evento, 'revision-previa');
    assert.match(falla.motivo, /^plantilla: marcador sin reemplazar \{\{DESCONOCIDO\}\}/);
    assert.equal(falla.segundos, 0);
    assert.equal(jsonl(`${escClaude}.llamadas.jsonl`).length, 0);
  });
});

describe('C8. ruta mala de un motor del par escala antes del supervisor', () => {
  test('CICLO_AGY inexistente escala AGY_NO_DISPONIBLE y no llama al supervisor', (t) => {
    const env = entorno(t, { supervisor: {} });
    const inexistente = path.join(env.raiz, 'no-existe-agy.mjs');
    const r = correr(env, {
      claude: [pasoSupervisor({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['a'] })],
      extraEnv: { CICLO_AGY: inexistente },
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'AGY_NO_DISPONIBLE');
    assert.equal(r.claude.length, 0);
    assert.equal(fs.existsSync(env.fotoDir), false);
    assert.deepEqual(r.resultado.supervisor.llamadas, []);
    assert.deepEqual(r.resultado.supervisor.fallas, []);
  });
});

describe('C9. dos corridas seguidas en la misma carpeta del bloque', () => {
  test('primero avisar y luego continuar vacia la foto vieja, arma la nueva y lanza sus turnos', (t) => {
    const env = entorno(t, { permisosAgy: 'permisos.json', supervisor: {} });
    escribirPermisos(env, ALLOW_SANO);

    const r1 = correr(env, {
      claude: [
        pasoSupervisor({
          accion: 'avisar',
          tipoCausa: 'orquestador',
          causa: 'falta permiso',
          evidencia: ['agy-settings.json'],
        }),
      ],
    });
    assert.equal(r1.status, 1, r1.stderr);
    assert.equal(r1.resultado.codigo, 'REVISION_PREVIA');
    assert.equal(r1.agy.length, 0);
    assert.equal(fs.existsSync(path.join(env.fotoDir, 'agy-settings.json')), true);

    // Dejamos basura de la primera corrida y cambiamos el bloque a opencode sin agy.
    fs.writeFileSync(path.join(env.fotoDir, 'archivo-viejo.txt'), 'viejo', 'utf8');
    const cfgNuevo = {
      repo: env.repo,
      implementador: { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' },
      verificador: { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' },
      permitidos: ['src/**'],
      pruebasVerificador: 'tests/verif',
      comandoPrueba: 'node verificar.mjs tests/verif',
      supervisor: {},
    };
    fs.writeFileSync(path.join(env.bloque, 'ciclo.json'), `${JSON.stringify(cfgNuevo, null, 2)}\n`, 'utf8');
    fs.rmSync(path.join(env.raiz, 'claude.json.n'), { force: true });

    const r2 = correr(env, {
      claude: [
        pasoSupervisor({
          accion: 'continuar',
          tipoCausa: 'ninguna',
          causa: 'corregido',
          evidencia: ['ciclo.json'],
        }),
      ],
      opencode: [implOpencode(), verifOpencode()],
    });
    assert.equal(r2.status, 0, r2.stderr);
    assert.equal(r2.resultado.estado, 'APROBADO');
    assert.deepEqual(r2.resultado.supervisor.fallas, [], r2.stderr);
    assert.equal(r2.opencode.length, 2);
    assert.equal(fs.existsSync(path.join(env.fotoDir, 'archivo-viejo.txt')), false);
    assert.equal(fs.existsSync(path.join(env.fotoDir, 'agy-settings.json')), false);
    assert.deepEqual(fs.readdirSync(env.fotoDir).sort(), ['ciclo.json', 'criterios.md', 'foto.json', 'instruccion.md', 'material.json']);
  });
});

describe('C10 y C11. plantilla y documentacion', () => {
  test('C10. plantillas/supervisor.md incluye chequeos de revision-previa y agy-settings.json', () => {
    const plantilla = fs.readFileSync(path.join(RAIZ_SKILL, 'plantillas', 'supervisor.md'), 'utf8');
    assert.ok(plantilla.includes('agy-settings.json'));
    const seccionRevPrev = plantilla.slice(
      plantilla.indexOf('- `revision-previa`'),
      plantilla.indexOf('- `tiempo`'),
    );
    assert.ok(seccionRevPrev.includes('pruebasVerificador'));
    assert.ok(seccionRevPrev.includes('comandoPrueba'));
    assert.ok(seccionRevPrev.includes('agy-settings.json'));
    assert.ok(seccionRevPrev.includes('permissions.allow'));
    assert.ok(seccionRevPrev.includes('command('));
    assert.ok(seccionRevPrev.includes('avisar'));
    assert.ok(seccionRevPrev.includes('orquestador'));
  });

  test('C11. referencia/script.md y SKILL.md documentan supervisor y REVISION_PREVIA', () => {
    const scriptMd = fs.readFileSync(path.join(RAIZ_SKILL, 'referencia', 'script.md'), 'utf8');
    assert.ok(scriptMd.includes('REVISION_PREVIA'));
    assert.ok(scriptMd.includes('agy-settings.json'));
    assert.ok(scriptMd.includes('supervisor/revision-previa'));
    assert.ok(scriptMd.includes('`supervisor`: presente solo si'));

    const skillMd = fs.readFileSync(path.join(RAIZ_SKILL, 'SKILL.md'), 'utf8');
    assert.ok(skillMd.includes('| `supervisor` |'));
    assert.ok(skillMd.includes('REVISION_PREVIA'));
  });
});

// Claude falso que antes anota su entorno y lo que ve en la carpeta de la foto.
// `codigo` corre despues, con esa carpeta como carpeta actual.
function claudeEspia(env, codigo = '') {
  const ruta = path.join(env.raiz, 'claude-espia.mjs');
  const registro = path.join(env.raiz, 'espia.jsonl');
  fs.writeFileSync(
    ruta,
    `import fs from 'node:fs';
const material = fs.existsSync('material')
  ? fs.readdirSync('material', { recursive: true }).map((r) => r.replaceAll('\\\\', '/')).filter((r) => r.endsWith('.txt')).sort()
  : null;
fs.appendFileSync(${JSON.stringify(registro)}, JSON.stringify({ ttl: process.env.CLAUDE_CODE_PROMPT_CACHE_TTL ?? null, material }) + '\\n');
${codigo}
await import(${JSON.stringify(pathToFileURL(CLAUDE_FALSO).href)});
`,
  );
  return { extraEnv: { CICLO_CLAUDE: ruta }, leer: () => jsonl(registro) };
}

const PAR_CLAUDE = {
  implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' },
  verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
};

const PRUEBA_MENU = "test('menu', () => {\n  igual(opciones.length, 4);\n});\n";

// Un repositorio con una prueba que el encargo hace fallar sin decirlo.
function entornoConPrueba(t, ciclo = {}) {
  const env = entorno(t, { supervisor: {}, comandoPrueba: 'node verificar.mjs pruebas tests/verif', ...ciclo });
  fs.mkdirSync(path.join(env.repo, 'pruebas'));
  fs.writeFileSync(path.join(env.repo, 'pruebas', 'menu.test.mjs'), PRUEBA_MENU);
  git(env.repo, ['add', '-A']);
  git(env.repo, ['commit', '-m', 'prueba']);
  fs.writeFileSync(path.join(env.bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nAgrega una quinta opcion al menu.\n');
  return env;
}

const REVISADA = { archivo: 'pruebas/menu.test.mjs', cita: 'igual(opciones.length, 4);', exige: 'cuatro opciones' };
const CHOQUE = {
  archivo: 'pruebas/menu.test.mjs',
  cita: 'igual(opciones.length, 4);',
  pide: 'Agrega una quinta opcion al menu',
  porque: 'espera 4 opciones y habra 5',
};
const continuar = (extra = {}) => ({
  accion: 'continuar', tipoCausa: 'ninguna', causa: 'todo en orden', evidencia: ['ciclo.json'], revisadas: [REVISADA], choques: [], rutas: [], ...extra,
});

describe('Revision previa con material', () => {
  test('la llamada ve el material, con su plantilla, su esquema y la cache corta, y despues se borra la copia', (t) => {
    const env = entornoConPrueba(t, PAR_CLAUDE);
    fs.writeFileSync(path.join(env.bloque, 'aclaraciones.md'), 'El menu tiene cinco opciones.\n');
    const espia = claudeEspia(env);
    const r = correr(env, { claude: [pasoSupervisor(continuar()), implClaude(), verifClaude()], extraEnv: espia.extraEnv });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.resultado.supervisor.fallas, []);
    const [llamada] = r.resultado.supervisor.llamadas;
    assert.equal(llamada.accion, 'continuar');
    for (const campo of ['accionAplicada', 'choques', 'sinComprobar']) assert.equal(Object.hasOwn(llamada, campo), false, campo);
    assert.equal(Object.hasOwn(r.resultado.supervisor, 'sinRevisar'), false);
    assert.equal(Object.hasOwn(r.resultado.supervisor, 'revisionPrevia'), false);
    assert.deepEqual(espia.leer(), [
      { ttl: '5m', material: ['pruebas/menu.test.mjs.txt'] },
      { ttl: null, material: null },
      { ttl: null, material: null },
    ]);
    assert.match(valorDe(r.claude[0].argv, '-p'), /# Revisión previa de un bloque/);
    assert.ok(valorDe(r.claude[0].argv, '-p').includes(env.fotoDir));
    const esquema = JSON.parse(valorDe(r.claude[0].argv, '--json-schema'));
    assert.deepEqual(esquema.required, ['accion', 'tipoCausa', 'causa', 'evidencia', 'revisadas', 'choques', 'rutas']);
    // Una prueba casi vacia no tiene 12 caracteres que citar.
    assert.deepEqual(esquema.properties.revisadas.items.properties.cita, { type: 'string' });
    assert.deepEqual(fs.readdirSync(env.fotoDir).sort(), [
      'aclaraciones.md', 'ciclo.json', 'criterios.md', 'foto.json', 'instruccion.md', 'material.json',
    ]);
    assert.equal(fs.readFileSync(path.join(env.fotoDir, 'aclaraciones.md'), 'utf8'), 'El menu tiene cinco opciones.\n');
    const datos = JSON.parse(fs.readFileSync(path.join(env.fotoDir, 'material.json'), 'utf8'));
    assert.deepEqual(datos.archivos.map(({ ruta, bytes }) => [ruta, bytes]), [['pruebas/menu.test.mjs', PRUEBA_MENU.length]]);
    assert.match(datos.archivos[0].sha256, /^[0-9a-f]{64}$/);
    assert.doesNotMatch(r.stderr, /quedan carpetas|sin comprobar/);
    assert.match(r.stderr, /supervisor: material: 1 pruebas y 0 archivos; comandoPrueba no corre otras 0 pruebas; sin revisar 0\r?\n/);

    // Otra corrida arma el material con el repositorio de ese momento.
    fs.writeFileSync(path.join(env.repo, 'pruebas', 'menu.test.mjs'), 'igual(opciones.length, 5);\n');
    fs.rmSync(path.join(env.raiz, 'claude.json.n'));
    const r2 = correr(env, {
      claude: [pasoSupervisor(continuar()), implClaude(), verifClaude()],
      extraEnv: { ...espia.extraEnv, CLAUDE_CODE_PROMPT_CACHE_TTL: '1h' },
    });
    assert.equal(r2.status, 0, r2.stderr);
    assert.equal(
      r2.resultado.supervisor.fallas[0].motivo,
      'veredicto invalido: la cita no aparece en pruebas/menu.test.mjs',
    );
    assert.equal(espia.leer()[3].ttl, '1h');
  });

  test('continuar con un choque comprobado escala, sin lanzar ningun turno, y dice que archivo y por que', (t) => {
    const env = entornoConPrueba(t);
    const sinCita = { ...CHOQUE, cita: 'igual(opciones.length, 9);', porque: 'otra\nduda' };
    const r = correr(env, { claude: [pasoSupervisor(continuar({ choques: [CHOQUE, sinCita] }))], agy: [implAgy(), verifAgy()] });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'REVISION_PREVIA');
    assert.equal(r.resultado.motivo, 'revision previa: pruebas/menu.test.mjs: espera 4 opciones y habra 5');
    assert.equal(r.agy.length, 0);
    const [llamada] = r.resultado.supervisor.llamadas;
    assert.equal(llamada.accion, 'continuar');
    assert.equal(llamada.accionAplicada, 'avisar');
    assert.deepEqual(llamada.choques, [CHOQUE]);
    assert.deepEqual(llamada.sinComprobar, [sinCita]);
    assert.match(r.stderr, /supervisor: revision-previa: 1 sin comprobar: pruebas\/menu\.test\.mjs: otra duda\r?\n/);
    assert.equal(fs.existsSync(path.join(env.fotoDir, 'material')), false);
  });

  test('continuar con una ruta sin permitir que la tarea obliga a cambiar escala; avisar junta su causa y los choques', (t) => {
    const env = entornoConPrueba(t);
    fs.writeFileSync(path.join(env.bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nEscribe el cambio en pruebas/notas.md.\n');
    const rutas = [{ ruta: 'pruebas/notas.md', seCambia: true, cita: 'Escribe el cambio en pruebas/notas.md' }];
    const porque = 'pruebas/notas.md: la tarea obliga a cambiarlo y permitidos no lo cubre';
    const r = correr(env, { claude: [pasoSupervisor(continuar({ rutas }))] });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.motivo, `revision previa: ${porque}`);
    assert.equal(r.agy.length, 0);

    fs.rmSync(path.join(env.raiz, 'claude.json.n'));
    const aviso = { accion: 'avisar', tipoCausa: 'orquestador', causa: 'falta un permiso', evidencia: ['ciclo.json'], rutas };
    const r2 = correr(env, { claude: [pasoSupervisor(aviso)] });
    assert.equal(r2.status, 1, r2.stderr);
    assert.equal(r2.resultado.motivo, `revision previa: falta un permiso; ${porque}`);
    assert.equal(Object.hasOwn(r2.resultado.supervisor.llamadas[0], 'accionAplicada'), false);
  });

  test('un veredicto incompleto es una falla que dice lo que falta y conserva lo que no se comprobo; el ciclo sigue', (t) => {
    const env = entornoConPrueba(t);
    const dudoso = { ...CHOQUE, pide: 'Quita todas las opciones' };
    const r = correr(env, {
      claude: [pasoSupervisor(continuar({ revisadas: undefined, choques: [dudoso] }))],
      agy: [implAgy(), verifAgy()],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.resultado.supervisor.llamadas, []);
    const [falla] = r.resultado.supervisor.fallas;
    assert.equal(falla.motivo, 'veredicto invalido: falta revisar pruebas/menu.test.mjs');
    assert.deepEqual(falla.sinComprobar, [dudoso]);
    assert.equal(falla.consumo.turno, 'supervisor');
    assert.match(r.stderr, /1 sin comprobar: pruebas\/menu\.test\.mjs: espera 4/);
  });

  test('lo sensible y lo ambiguo salen en el log y en resultado.json, sin su contenido, aunque falle la llamada', (t) => {
    const env = entornoConPrueba(t);
    fs.writeFileSync(path.join(env.repo, 'clave.pem'), 'DATO-PRIVADO\n');
    for (const carpeta of ['src', 'pruebas']) fs.writeFileSync(path.join(env.repo, carpeta, 'menu.js'), 'x\n');
    git(env.repo, ['add', '-A']);
    git(env.repo, ['commit', '-m', 'mas']);
    fs.writeFileSync(path.join(env.bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nMira clave.pem y menu.js.\n');
    const r = correr(env, { claude: [{ codigoSalida: 3 }], agy: [implAgy(), verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.resultado.supervisor.sinRevisar, {
      omitidos: [{ ruta: 'clave.pem', motivo: 'nombre sensible', prueba: false }],
      ambiguos: [{ texto: 'menu.js', candidatas: ['pruebas/menu.js', 'src/menu.js'] }],
    });
    assert.match(r.stderr, /sin revisar 2: clave\.pem \(nombre sensible\), menu\.js \(nombra 2 archivos\)/);
    assert.match(r.resultado.supervisor.fallas[0].motivo, /claude salio con codigo 3/);
    assert.equal(fs.existsSync(path.join(env.fotoDir, 'material')), false);
    for (const texto of [r.stderr, JSON.stringify(r.resultado), fs.readFileSync(path.join(env.fotoDir, 'material.json'), 'utf8')]) {
      assert.equal(texto.includes('DATO-PRIVADO'), false);
    }
  });

  test('con solo omitidos, o con solo ambiguos, tambien sale sinRevisar', (t) => {
    const omitidos = [{ ruta: 'clave.pem', motivo: 'nombre sensible', prueba: false }];
    const ambiguos = [{ texto: 'menu.js', candidatas: ['pruebas/menu.js', 'src/menu.js'] }];
    const env = entornoConPrueba(t);
    for (const ruta of ['clave.pem', 'src/menu.js', 'pruebas/menu.js']) fs.writeFileSync(path.join(env.repo, ruta), 'x\n');
    for (const [nombre, esperado] of [['clave.pem', { omitidos, ambiguos: [] }], ['menu.js', { omitidos: [], ambiguos }]]) {
      fs.writeFileSync(path.join(env.bloque, 'instruccion.md'), `[MODO EJECUTOR]\n\nMira ${nombre}. Agrega una quinta opcion al menu.\n`);
      fs.rmSync(path.join(env.raiz, 'claude.json.n'), { force: true });
      const r = correr(env, { claude: [pasoSupervisor(continuar({ choques: [CHOQUE] }))] });
      assert.equal(r.status, 1, r.stderr);
      assert.deepEqual(r.resultado.supervisor.sinRevisar, esperado, nombre);
    }
  });

  test('una ruta que permitidos no controla no escala, y su motivo sale en el log y en resultado.json', (t) => {
    const env = entornoConPrueba(t, { ignorar: ['informes/**'] });
    fs.writeFileSync(path.join(env.repo, '.gitignore'), 'dist/\n');
    git(env.repo, ['add', '-A']);
    git(env.repo, ['commit', '-m', 'ignora']);
    const cita = 'Agrega una quinta opcion al menu';
    const casos = { 'dist/app.js': 'git la ignora', 'informes/x.md': 'la cubre ignorar', 'tests/verif/x.mjs': 'es de pruebasVerificador', '../fuera.md': 'queda fuera del repositorio' };
    const rutas = Object.keys(casos).map((ruta) => ({ ruta, seCambia: true, cita }));
    const r = correr(env, { claude: [pasoSupervisor(continuar({ rutas }))], agy: [implAgy(), verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    const [llamada] = r.resultado.supervisor.llamadas;
    assert.deepEqual(llamada.sinComprobar, Object.entries(casos).map(([archivo, motivo]) => ({ archivo, cita, porque: `permitidos no la controla: ${motivo}` })));
    assert.equal(Object.hasOwn(llamada, 'accionAplicada'), false);
    assert.match(r.stderr, /4 sin comprobar: dist\/app\.js: permitidos no la controla: git la ignora; /);
  });

  test('un archivo en la carpeta del bloque, dentro del repositorio, no escala', (t) => {
    const fuera = entornoConPrueba(t);
    const bloque = path.join(fuera.repo, 'plan', 'b1');
    fs.cpSync(fuera.bloque, bloque, { recursive: true });
    const cita = 'Deja el reporte en plan/b1/reporte.md';
    fs.writeFileSync(path.join(bloque, 'instruccion.md'), `[MODO EJECUTOR]\n\n${cita}.\n`);
    const rutas = [{ ruta: 'plan/b1/reporte.md', seCambia: true, cita }];
    const r = correr({ ...fuera, bloque }, { claude: [pasoSupervisor(continuar({ rutas }))], agy: [implAgy(), verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    const [llamada] = r.resultado.supervisor.llamadas;
    assert.deepEqual(llamada.sinComprobar, [{ archivo: rutas[0].ruta, cita, porque: 'permitidos no la controla: es de la carpeta del bloque' }]);
  });

  test('si git falla al armar el material, se anota y la revision previa sigue como antes', (t) => {
    const env = entornoConPrueba(t);
    const indice = path.join(env.repo, '.git', 'index');
    fs.writeFileSync(indice, 'roto');
    // El supervisor falso quita el indice roto: el resto del ciclo tambien usa git.
    const espia = claudeEspia(env, `fs.rmSync(${JSON.stringify(indice)}, { force: true });`);
    const r = correr(env, {
      claude: [pasoSupervisor({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['a'] })],
      agy: [implAgy(), verifAgy()],
      extraEnv: espia.extraEnv,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.resultado.supervisor.fallas, [
      { evento: 'revision-previa', motivo: 'no se pudo armar el material: no se pudo ejecutar git ls-files', segundos: 0 },
    ]);
    assert.match(r.stderr, /supervisor: fallo en revision-previa: no se pudo armar el material: /);
    assert.equal(r.resultado.supervisor.llamadas[0].accion, 'continuar');
    assert.deepEqual(espia.leer(), [{ ttl: null, material: null }]);
    assert.match(valorDe(r.claude[0].argv, '-p'), /# Supervisión del ciclo verificado/);
    assert.equal(Object.hasOwn(JSON.parse(valorDe(r.claude[0].argv, '--json-schema')).properties, 'revisadas'), false);
    assert.equal(fs.existsSync(path.join(env.fotoDir, 'material.json')), false);
  });

  test('un archivo ajeno en material/ se queda y se dice; una copia que no se puede borrar es una falla', (t) => {
    const env = entornoConPrueba(t);
    const copia = 'material/pruebas/menu.test.mjs.txt';
    const espia = claudeEspia(env, `fs.writeFileSync('material/ajeno.md', 'x'); fs.rmSync('${copia}'); fs.mkdirSync('${copia}');`);
    const r = correr(env, { claude: [pasoSupervisor(continuar())], agy: [implAgy(), verifAgy()], extraEnv: espia.extraEnv });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.supervisor.llamadas.length, 1);
    assert.equal(r.resultado.supervisor.fallas.length, 1);
    assert.match(r.resultado.supervisor.fallas[0].motivo, /^no se pudo borrar la copia del material: .*menu\.test\.mjs\.txt: ya no es un archivo normal$/);
    assert.match(r.stderr, /supervisor: material: quedan carpetas con algo que no creo el script: .*material/);
    assert.equal(fs.existsSync(path.join(env.fotoDir, 'material', 'ajeno.md')), true);
  });
});

describe('supervisor.revisionPrevia', () => {
  test('false no arma la foto ni llama al supervisor antes del primer turno, y las preguntas siguen', (t) => {
    const env = entornoConPrueba(t, { ...PAR_CLAUDE, supervisor: { revisionPrevia: false } });
    const pregunta = implClaude();
    pregunta.salida.result = 'Listo lo demas.\n\nPREGUNTA AL SUPERVISOR\nCual es el nombre de la opcion?';
    const respuesta = { accion: 'responder', tipoCausa: 'orquestador', causa: 'faltaba', evidencia: ['a'], respuesta: 'Ayuda' };
    const espia = claudeEspia(env);
    const r = correr(env, {
      claude: [pregunta, pasoSupervisor(respuesta), implClaude(), verifClaude()],
      extraEnv: espia.extraEnv,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.supervisor.revisionPrevia, false);
    assert.equal(fs.existsSync(env.fotoDir), false);
    assert.deepEqual(r.resultado.supervisor.llamadas.map(({ evento }) => evento), ['pregunta']);
    assert.deepEqual(r.resultado.supervisor.fallas, []);
    assert.match(r.stderr, /supervisor: revision previa apagada \(revisionPrevia: false\)/);
    assert.match(valorDe(r.claude[1].argv, '-p'), /# Supervisión del ciclo verificado/);
    assert.deepEqual(espia.leer().map(({ ttl }) => ttl), [null, null, null, null]);
  });

  test('true hace la revision previa y no agrega el campo', (t) => {
    const env = entornoConPrueba(t, { supervisor: { revisionPrevia: true } });
    const r = correr(env, { claude: [pasoSupervisor(continuar({ choques: [CHOQUE] }))] });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'REVISION_PREVIA');
    assert.equal(Object.hasOwn(r.resultado.supervisor, 'revisionPrevia'), false);
  });

  test('solo false queda en la configuracion leida, y no quita permisosEnVivo', (t) => {
    const env = entorno(t);
    const rutaCiclo = path.join(env.bloque, 'ciclo.json');
    const cfg = JSON.parse(fs.readFileSync(rutaCiclo, 'utf8'));
    const leer = (supervisor) => {
      fs.writeFileSync(rutaCiclo, JSON.stringify({ ...cfg, supervisor }));
      const leida = validarYLeerConfiguracion(env.bloque, env.bloqueNombre);
      assert.equal(leida.ok, true, leida.motivo);
      return leida.config.supervisor;
    };
    const base = { modelo: 'sonnet', effort: 'medium' };
    assert.deepEqual(leer({ revisionPrevia: true }), base);
    assert.deepEqual(leer({ permisosEnVivo: true, revisionPrevia: false }), { ...base, permisosEnVivo: true, revisionPrevia: false });
  });

  test('otro valor es error de configuracion sin lanzar nada', (t) => {
    for (const valor of ['false', 0, null]) {
      const env = entorno(t, { supervisor: { revisionPrevia: valor } });
      const r = correr(env, { claude: [pasoSupervisor(continuar())], agy: [implAgy(), verifAgy()] });
      assert.equal(r.status, 2, String(valor));
      assert.equal(r.resultado.motivo, 'configuracion: supervisor.revisionPrevia debe ser booleano');
      assert.equal(r.claude.length + r.agy.length, 0);
    }
  });
});

describe('aclaraciones.md en la foto', () => {
  test('se copia si es un archivo; si es una carpeta, la foto se arma sin el', (t) => {
    const env = entorno(t);
    const aclaraciones = path.join(env.bloque, 'aclaraciones.md');
    const rol = { motor: 'claude', modelo: 'sonnet', effort: null };
    const armar = () => {
      const fotoDir = armarFotoRevisionPrevia({
        bloqueDir: env.bloque,
        bloque: env.bloqueNombre,
        rutaInstruccion: path.join(env.bloque, 'instruccion.md'),
        rutaCriterios: path.join(env.bloque, 'criterios.md'),
        rutaCiclo: path.join(env.bloque, 'ciclo.json'),
        promptImplementador: 'x',
        implementador: rol,
        verificador: rol,
        ajustesAgy: null,
      });
      return fs.readdirSync(fotoDir).sort();
    };
    const siempre = ['ciclo.json', 'criterios.md', 'foto.json', 'instruccion.md'];
    fs.mkdirSync(aclaraciones);
    assert.deepEqual(armar(), siempre);
    fs.rmdirSync(aclaraciones);
    fs.writeFileSync(aclaraciones, 'dicho\n');
    assert.deepEqual(armar(), ['aclaraciones.md', ...siempre]);
  });
});

describe('ejecutarSupervisor y las listas', () => {
  test('sin material, revision-previa rechaza las listas nuevas, como los demas eventos', () => {
    for (const [evento, accion, tipoCausa] of [['revision-previa', 'continuar', 'ninguna'], ['tiempo', 'extender', 'ninguna']]) {
      for (const lista of ['revisadas', 'rutas', 'choques']) {
        assert.deepEqual(validarVeredictoSupervisor({ accion, tipoCausa, causa: 'x', evidencia: ['a'], [lista]: [] }, evento), {
          valido: false,
          motivo: `veredicto invalido: campo no permitido: ${lista}`,
        });
      }
    }
  });

  test('material solo vale en revision-previa, y con el un veredicto mal formado no vale', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sup-material-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const foto = { version: 1, bloque: 'b', detalleEvento: '', llamadas: [] };
    const escribirFoto = (extra) => fs.writeFileSync(path.join(dir, 'foto.json'), JSON.stringify({ ...foto, ...extra }));
    const escenario = path.join(dir, 'claude.json');
    const env = { ...process.env, CLAUDE_FALSO_ESCENARIO: escenario };
    const anterior = process.env.CICLO_CLAUDE;
    process.env.CICLO_CLAUDE = CLAUDE_FALSO;
    t.after(() => {
      if (anterior === undefined) delete process.env.CICLO_CLAUDE;
      else process.env.CICLO_CLAUDE = anterior;
    });
    const vacio = {
      datos: { pruebas: [], fueraDePermitidos: [] },
      textos: new Map(),
      permitidos: ['src/**'],
      pruebasVerificador: null,
      ignorar: [],
      bases: [],
      leer: (texto) => leerRuta(texto),
      ignoradaPorGit: () => false,
    };
    const material = { decidir: (juicio) => decidirRevisionPrevia({ ...juicio, material: vacio }) };

    escribirFoto({
      evento: 'tiempo',
      turno: { rol: 'implementador', motor: 'claude', modelo: 'opus', ronda: 0, minutosTranscurridos: 1, timeoutMinutos: 2, extensiones: 0 },
    });
    assert.deepEqual(await ejecutarSupervisor({ fotoDir: dir, modelo: 'sonnet', env, material }), {
      ok: false,
      motivo: 'configuracion: material solo vale en revision-previa',
    });

    escribirFoto({ evento: 'revision-previa', turno: null });
    const casos = [
      [continuar({ rutas: null }), 'rutas debe ser un arreglo'],
      [continuar({ accion: 'relanzar', revisadas: [] }), 'la accion relanzar no esta permitida en el evento revision-previa'],
      [continuar({ revisadas: [], otra: [] }), 'campo no permitido: otra'],
      ['texto', 'debe ser un objeto'],
    ];
    // Cada archivo de la foto se puede citar para una ruta.
    const citables = ['instruccion.md', 'criterios.md', 'ciclo.json', 'aclaraciones.md', 'agy-settings.json'];
    for (const nombre of citables) fs.writeFileSync(path.join(dir, nombre), `dicho solo en ${nombre}\n`);
    const rutaCitada = (nombre) => ({ ruta: 'config/menu.json', seCambia: true, cita: `dicho solo en ${nombre}` });
    fs.writeFileSync(escenario, JSON.stringify([
      ...casos.map(([veredicto]) => pasoSupervisor(veredicto)),
      ...citables.map((nombre) => pasoSupervisor(continuar({ revisadas: [], rutas: [rutaCitada(nombre)] }))),
      pasoSupervisor(continuar({ revisadas: [] })),
    ]));
    for (const [, motivo] of casos) {
      const res = await ejecutarSupervisor({ fotoDir: dir, modelo: 'sonnet', env, material });
      assert.equal(res.motivo, `veredicto invalido: ${motivo}`);
      assert.equal(res.ok, false);
    }
    for (const nombre of citables) {
      const res = await ejecutarSupervisor({ fotoDir: dir, modelo: 'sonnet', env, material });
      assert.deepEqual([res.decision.accion, res.decision.choques.length], ['avisar', 1], nombre);
    }
    // Sin `env` corre con el de este proceso, que no cambia.
    process.env.CLAUDE_FALSO_ESCENARIO = escenario;
    t.after(() => delete process.env.CLAUDE_FALSO_ESCENARIO);
    const bien = await ejecutarSupervisor({ fotoDir: dir, modelo: 'sonnet', material });
    assert.equal(Object.hasOwn(process.env, 'CLAUDE_CODE_PROMPT_CACHE_TTL'), false);
    assert.deepEqual(bien.decision, { accion: 'continuar', choques: [], sinComprobar: [] });
    assert.deepEqual(Object.keys(bien.veredicto).sort(), ['accion', 'causa', 'evidencia', 'tipoCausa']);
  });
});
