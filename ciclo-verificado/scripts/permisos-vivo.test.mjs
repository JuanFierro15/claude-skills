// Pruebas de permisos en vivo con `agy acp` (B6.4b): configuracion,
// clasificador puro, evento permiso, puente ACP, respaldo, limites,
// continuaciones, auditoria, corte por tiempo y documentacion.
import assert from 'node:assert/strict';
import childProcess, { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  ACCIONES_POR_EVENTO,
  EVENTOS_SUPERVISOR,
  TEXTO_PREGUNTAR,
  armarFotoPermiso,
  clasificarPeticion,
  correrPuenteAcp,
  ejecutarSupervisor,
  recargarEncargo,
  validarFoto,
  validarVeredictoSupervisor,
  validarYLeerConfiguracion,
} from './ciclo.mjs';
import { recolectarMetricas } from './lib/metricas.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const RAIZ_SKILL = path.resolve(DIR, '..');
const RUTA_CICLO = path.join(DIR, 'ciclo.mjs');
const RUTA_AGY_ACP = path.join(DIR, 'agy-acp.mjs');
const AGY_FALSO = path.join(DIR, 'pruebas', 'agy-falso.mjs');
const CLAUDE_FALSO = path.join(DIR, 'pruebas', 'claude-falso.mjs');
const OPENCODE_FALSO = path.join(DIR, 'pruebas', 'opencode-falso.mjs');

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

function crearEntorno(t, ciclo = {}, opciones = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'permisos-vivo-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'T']);
  git(repo, ['config', 'user.email', 't@example.com']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'src', 'base.js'), 'export const x = 1;\n', 'utf8');
  fs.writeFileSync(path.join(repo, 'src', 'pasa.flag'), 'ok\n', 'utf8');
  fs.writeFileSync(
    path.join(repo, 'verificar.mjs'),
    "import fs from 'node:fs'; process.exitCode = fs.existsSync('src/pasa.flag') ? 0 : 1;\n",
    'utf8',
  );
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'inicial']);

  const bloqueNombre = opciones.bloqueNombre ?? 'b-permisos';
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
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz la tarea.\n', 'utf8');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: uno.\n- C2: dos.\n', 'utf8');
  return {
    raiz,
    repo,
    bloque,
    bloqueNombre,
    raizAgy: path.join(raiz, 'agy-conversaciones'),
    raizClaude: path.join(raiz, 'claude-config'),
  };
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
      CLAUDE_CONFIG_DIR: env.raizClaude,
      CICLO_AGY_CONVERSACIONES: env.raizAgy,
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
    acp: jsonl(`${escAgy}.acp.jsonl`),
    claude: jsonl(`${escClaude}.llamadas.jsonl`),
    opencode: jsonl(`${escOpencode}.llamadas.jsonl`),
  };
}

function pasoSup(structured, extra = {}) {
  return {
    salida: {
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: '',
      session_id: 'ses-sup',
      structured_output: structured,
      usage: { input_tokens: 80, cache_creation_input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 12 },
      total_cost_usd: 0.01,
    },
    ...extra,
  };
}

const supContinuar = () =>
  pasoSup({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'todo bien', evidencia: ['ciclo.json'] });

const supPermitir = (causa = 'sirve para leer codigo del repo') =>
  pasoSup({ accion: 'permitir', tipoCausa: 'ninguna', causa, evidencia: ['foto.json'] });

const supNegar = (causa = 'no hace falta para la tarea') =>
  pasoSup({ accion: 'negar', tipoCausa: 'agente', causa, evidencia: ['foto.json'] });

const veredictoBloque = (tipo = 'APROBADO') => ({
  veredicto: tipo,
  criterios: [
    { id: 'C1', cumple: true, evidencia: 'ok 1' },
    { id: 'C2', cumple: tipo === 'APROBADO', evidencia: 'ok 2' },
  ],
  hallazgos: tipo === 'APROBADO' ? [] : [{ archivo: 'src/a.js', criterio: 'C2', bloqueante: true, descripcion: 'falta' }],
  resumen: 'ok',
});

const verifAgy = (extra = {}) => ({
  salida: { conversation_id: 'conv-verif', status: 'SUCCESS', structured_output: veredictoBloque() },
  ...extra,
});

function crearJunction(destino, enlace) {
  fs.symlinkSync(destino, enlace, process.platform === 'win32' ? 'junction' : 'dir');
}

function intentarCrearEnlaceArchivo(destino, enlace) {
  try {
    fs.symlinkSync(destino, enlace, 'file');
    return true;
  } catch (err) {
    if (err?.code === 'EPERM') return false;
    throw err;
  }
}

function procesoVivo(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Como `!procesoVivo`, pero un zombie de Linux tambien cuenta como terminado. */
function terminoProceso(pid) {
  if (!procesoVivo(pid)) return true;
  try {
    return fs.readFileSync(`/proc/${pid}/stat`, 'utf8').includes(') Z ');
  } catch {
    return false;
  }
}

// ------------------------------------------------ C1 y C2: configuracion y motores

describe('C1 y C2: configuracion permisosEnVivo y motores sin cambios', () => {
  test('C1/C2: supervisor solo trae permisosEnVivo cuando es true; otro tipo o toolPermission fallan sin lanzar nada', (t) => {
    const envSin = crearEntorno(t, { supervisor: {} });
    const cfgSin = validarYLeerConfiguracion(envSin.bloque, envSin.bloqueNombre);
    assert.equal(cfgSin.ok, true, cfgSin.motivo);
    assert.deepEqual(cfgSin.config.supervisor, { modelo: 'sonnet', effort: 'medium' });
    assert.equal(Object.hasOwn(cfgSin.config.supervisor, 'permisosEnVivo'), false);

    const envFalse = crearEntorno(t, { supervisor: { permisosEnVivo: false } });
    const cfgFalse = validarYLeerConfiguracion(envFalse.bloque, envFalse.bloqueNombre);
    assert.equal(cfgFalse.ok, true, cfgFalse.motivo);
    assert.deepEqual(cfgFalse.config.supervisor, { modelo: 'sonnet', effort: 'medium' });
    assert.equal(Object.hasOwn(cfgFalse.config.supervisor, 'permisosEnVivo'), false);

    const envTrue = crearEntorno(t, { supervisor: { modelo: 'opus', effort: 'high', permisosEnVivo: true } });
    const cfgTrue = validarYLeerConfiguracion(envTrue.bloque, envTrue.bloqueNombre);
    assert.equal(cfgTrue.ok, true, cfgTrue.motivo);
    assert.deepEqual(cfgTrue.config.supervisor, { modelo: 'opus', effort: 'high', permisosEnVivo: true });

    for (const invalido of ['true', 1, 0, null, {}, []]) {
      const envMal = crearEntorno(t, { supervisor: { permisosEnVivo: invalido } });
      const r = correr(envMal, { claude: [supContinuar()], agy: [{ salida: { status: 'SUCCESS' } }, verifAgy()] });
      assert.equal(r.status, 2, String(invalido));
      assert.equal(r.resultado.estado, 'ERROR');
      assert.equal(r.resultado.codigo, 'CONFIGURACION');
      assert.equal(r.resultado.motivo, 'configuracion: supervisor.permisosEnVivo debe ser booleano');
      assert.equal(r.agy.length, 0);
      assert.equal(r.claude.length, 0);
    }

    // Con permisosEnVivo: true y toolPermission en permisosAgy falla; sin toolPermission pasa.
    for (const tp of ['request-review', 'strict']) {
      const envTp = crearEntorno(t, { permisosAgy: 'permisos.json', supervisor: { permisosEnVivo: true } });
      fs.writeFileSync(
        path.join(envTp.bloque, 'permisos.json'),
        JSON.stringify({ toolPermission: tp, permissions: { allow: ['command(git status)'] } }),
      );
      const r = correr(envTp, { claude: [supContinuar()] });
      assert.equal(r.status, 2);
      assert.equal(r.resultado.codigo, 'CONFIGURACION');
      assert.match(r.resultado.motivo, /^configuracion: .*toolPermission/);
      assert.equal(r.agy.length, 0);
      assert.equal(r.claude.length, 0);
    }

    // recargarEncargo tambien rechaza toolPermission cuando permisosEnVivo esta activo.
    const cargada = validarYLeerConfiguracion(envTrue.bloque, envTrue.bloqueNombre);
    assert.equal(cargada.ok, true);
    fs.writeFileSync(
      path.join(envTrue.bloque, 'permisos.json'),
      JSON.stringify({ toolPermission: 'strict', permissions: { allow: ['command(git status)'] } }),
    );
    fs.writeFileSync(
      path.join(envTrue.bloque, 'ciclo.json'),
      JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(envTrue.bloque, 'ciclo.json'), 'utf8')), permisosAgy: 'permisos.json' }),
    );
    const rec = recargarEncargo(cargada.config, envTrue.bloque, envTrue.bloqueNombre);
    assert.equal(rec.ok, false);
    assert.match(rec.motivo, /toolPermission/);
  });

  test('C1: sin permisosEnVivo, o con claude/opencode, o en el verificador agy, nada cambia', (t) => {
    const envFalse = crearEntorno(t, { supervisor: { permisosEnVivo: false } });
    const rFalse = correr(envFalse, {
      claude: [supContinuar()],
      agy: [
        { escribir: { 'src/a.js': 'export const a = 1;\n' }, salida: { conversation_id: 'ci', status: 'SUCCESS' } },
        verifAgy(),
      ],
    });
    assert.equal(rFalse.status, 0, rFalse.stderr);
    assert.equal(rFalse.agy.length, 2);
    assert.equal(rFalse.acp.length, 0);
    assert.equal(Object.hasOwn(rFalse.resultado.supervisor, 'permisos'), false);

    // Con permisosEnVivo: true, el implementador claude y el verificador agy siguen igual.
    const envClaude = crearEntorno(t, {
      implementador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      verificador: 'gemini-4-neon-high',
      supervisor: { permisosEnVivo: true },
    });
    const rClaude = correr(envClaude, {
      claude: [
        supContinuar(),
        {
          escribir: { 'src/a.js': 'export const a = 1;\n' },
          salida: { type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 'sc', total_cost_usd: 0.05, usage: { input_tokens: 10, output_tokens: 5 } },
        },
      ],
      agy: [verifAgy()],
    });
    assert.equal(rClaude.status, 0, rClaude.stderr);
    assert.equal(rClaude.acp.length, 0);
    assert.equal(rClaude.agy.length, 1);

    // Con permisosEnVivo: true e implementador opencode tampoco usa acp.
    const envOp = crearEntorno(t, {
      implementador: { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' },
      verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      supervisor: { permisosEnVivo: true },
    });
    const rOp = correr(envOp, {
      claude: [
        supContinuar(),
        {
          salida: {
            type: 'result',
            subtype: 'success',
            is_error: false,
            result: 'ok',
            session_id: 'sv',
            total_cost_usd: 0.05,
            usage: { input_tokens: 10, output_tokens: 5 },
            structured_output: veredictoBloque(),
          },
        },
      ],
      opencode: [
        {
          escribir: { 'src/a.js': 'export const a = 1;\n' },
          salida: [
            { type: 'step_start', sessionID: 'oc1' },
            { type: 'text', part: { text: 'ok' } },
            { type: 'step_finish', part: { tokens: { input: 5, output: 2, reasoning: 0, cache: { read: 0 } } } },
          ],
        },
      ],
    });
    assert.equal(rOp.status, 0, rOp.stderr);
    assert.equal(rOp.acp.length, 0);
    assert.equal(rOp.opencode.length, 1);
  });
});

// -------------------------------------------- C3, C4, C5: clasificarPeticion

describe('C3, C4, C5: clasificarPeticion pura', () => {
  test('C3: lista del bloque aplica a la accion entera y compara rutas reales en read_file', (t) => {
    const env = crearEntorno(t);
    const bloquePermitido = path.join(env.raiz, 'bloque-permitido');
    const bloqueHermano = path.join(env.raiz, 'bloque-permitido-otro');
    const secretoFuera = path.join(env.raiz, 'fuera', 'secreto.txt');
    fs.mkdirSync(path.join(bloquePermitido, 'sub'), { recursive: true });
    fs.mkdirSync(bloqueHermano, { recursive: true });
    fs.mkdirSync(path.dirname(secretoFuera), { recursive: true });
    fs.writeFileSync(path.join(bloquePermitido, 'instruccion.md'), 'ok', 'utf8');
    fs.writeFileSync(path.join(bloqueHermano, 'x.txt'), 'no', 'utf8');
    fs.writeFileSync(secretoFuera, 'secreto', 'utf8');

    const enlaceArchivo = path.join(bloquePermitido, 'enlace.txt');
    const enlaceDir = path.join(bloquePermitido, 'enlace-dir');
    const enlaceRoto = path.join(bloquePermitido, 'enlace-roto');
    // Windows crea este sin permisos especiales, asi que el caso corre siempre.
    const enlaceDirRoto = path.join(bloquePermitido, 'enlace-dir-roto');
    crearJunction(path.dirname(secretoFuera), enlaceDir);
    crearJunction(path.join(env.raiz, 'no-existe-jam-dir'), enlaceDirRoto);
    const conEnlaceArchivo = intentarCrearEnlaceArchivo(secretoFuera, enlaceArchivo);
    const conEnlaceRoto = intentarCrearEnlaceArchivo(path.join(env.raiz, 'no-existe-jam'), enlaceRoto);

    const allow = [
      'command(npm test)',
      'command(regex:node verificar\\.mjs( [\\w ./:=,+*-]*)?)',
      'command(regex:echo (uno|dos))',
      'command(regex:[invalida)',
      'regla_invalida',
      'read_file()',
      `read_file(${bloquePermitido})`,
    ];

    // Exact y regex enteros
    assert.equal(clasificarPeticion({ toolCall: { name: 'run_command', args: { CommandLine: 'npm test' } }, allow, repo: env.repo }).decision, 'permitir');
    assert.equal(clasificarPeticion({ toolCall: { name: 'run_command', args: { CommandLine: 'echo dos' } }, allow, repo: env.repo }).decision, 'permitir');
    assert.equal(clasificarPeticion({ toolCall: { name: 'run_command', args: { CommandLine: 'node verificar.mjs tests/verif' } }, allow, repo: env.repo }).decision, 'permitir');

    // Coincidencias parciales (prefijo, sufijo, multilinea) NO cubiertas por allow
    for (const cmd of ['npm test && whoami', 'x && npm test', 'npm test\necho pwned', 'echo uno && ls', 'node verificar.mjs\nrm -rf /']) {
      assert.notEqual(
        clasificarPeticion({ toolCall: { name: 'run_command', args: { CommandLine: cmd } }, allow, repo: env.repo }).decision,
        'permitir',
        cmd,
      );
    }

    // read_file: permitidos y rechazos
    assert.equal(clasificarPeticion({ toolCall: { name: 'read_file', args: { Path: bloquePermitido } }, allow, repo: env.repo }).decision, 'permitir');
    assert.equal(clasificarPeticion({ toolCall: { name: 'read_file', args: { Path: path.join(bloquePermitido, 'instruccion.md') } }, allow, repo: env.repo }).decision, 'permitir');
    assert.equal(clasificarPeticion({ toolCall: { name: 'read_file', args: { Path: path.join(bloquePermitido, 'sub', 'nuevo.txt') } }, allow, repo: env.repo }).decision, 'permitir');

    for (const rutaMala of [
      path.join(bloqueHermano, 'x.txt'),
      `${bloquePermitido}/../bloque-permitido-otro/x.txt`,
      `${bloquePermitido}/sub/../instruccion.md`,
      ...(conEnlaceArchivo ? [enlaceArchivo] : []),
      path.join(enlaceDir, 'secreto.txt'),
      path.join(enlaceDir, 'aun-no-existe.txt'),
      ...(conEnlaceRoto ? [enlaceRoto] : []),
      enlaceDirRoto,
      path.join(enlaceDirRoto, 'x.txt'),
      'C:x',
    ]) {
      assert.equal(
        clasificarPeticion({ toolCall: { name: 'read_file', args: { Path: rutaMala } }, allow, repo: env.repo }).decision,
        'negar',
        rutaMala,
      );
    }

    // toolCall sin campos o de otra herramienta
    for (const tc of [
      null,
      {},
      { name: 'run_command' },
      { name: 'run_command', args: { CommandLine: '   ' } },
      { name: 'read_file', args: {} },
      { name: 'write_file', args: { Path: path.join(env.repo, 'src', 'a.js') } },
      { name: 'edit_file', args: { Path: path.join(env.repo, 'src', 'a.js') } },
      { name: 'search_web', args: { query: 'algo' } },
    ]) {
      assert.equal(clasificarPeticion({ toolCall: tc, allow, repo: env.repo }).decision, 'negar', JSON.stringify(tc));
    }
  });

  test('C4: forma fija de lectura manda al supervisor los validos y niega todos los intentos de engano', (t) => {
    const env = crearEntorno(t);
    const secretoFuera = path.join(env.raiz, 'secreto-fuera.txt');
    const dirFuera = path.join(env.raiz, 'dir-fuera');
    fs.writeFileSync(secretoFuera, 's', 'utf8');
    fs.mkdirSync(dirFuera, { recursive: true });
    fs.writeFileSync(path.join(dirFuera, 'f.txt'), 's', 'utf8');
    crearJunction(dirFuera, path.join(env.repo, 'link-dir'));
    const conEnlaceArchivo = intentarCrearEnlaceArchivo(secretoFuera, path.join(env.repo, 'link-archivo.txt'));
    // Los sensibles existen: si no, `cat` los negaria solo por no encontrarlos.
    for (const nombre of [
      '.env',
      '.env.local',
      'a/secrets/b',
      'a/SECRETS/b',
      '.ssh/id_rsa',
      '.aws/credentials',
      '.credentials/token',
      'x.pem',
      'x.KEY',
    ]) {
      const ruta = path.join(env.repo, nombre);
      fs.mkdirSync(path.dirname(ruta), { recursive: true });
      fs.writeFileSync(ruta, 's', 'utf8');
    }

    const validos = [
      'git status',
      'git status --short',
      'git log -n 5 --oneline',
      'git log -n5',
      'git ls-files src',
      'git ls-tree -r HEAD',
      'git rev-parse --show-toplevel',
      'git rev-list --count HEAD',
      'git merge-base HEAD HEAD',
      'git describe --tags --always',
      'cat src/base.js',
      'head -n 10 src/base.js',
      'tail -n 10 src/base.js',
      'wc -l src/base.js',
      'nl src/base.js',
      'stat src/base.js',
      'file src/base.js',
      'pwd',
      'sha256sum src/base.js',
    ];
    for (const cmd of validos) {
      const res = clasificarPeticion({
        toolCall: { name: 'run_command', args: { CommandLine: cmd } },
        allow: [],
        repo: env.repo,
      });
      assert.equal(res.decision, 'supervisor', `${cmd} -> ${res.motivo}`);
    }

    const rutaAbs = path.join(env.repo, 'src', 'base.js');
    const enganios = [
      // salieron de la lista fija
      'git diff --stat src/base.js',
      'git diff -U3 src/base.js',
      'git show HEAD:src/base.js',
      'git show HEAD~1',
      'git cat-file -p HEAD',
      'git blame src/base.js',
      'git grep -n const -- src',
      'rg "const x" src/base.js',
      'ls -la src',
      'Get-Content -Path src/base.js -TotalCount 10',
      'Get-ChildItem -Path src -Recurse',
      'Select-String -Pattern x -Path src/base.js',
      'Test-Path -Path src/base.js',
      'Get-Item -Path src/base.js',
      'Get-FileHash -Path src/base.js -Algorithm SHA256',
      'git status && x',
      'git status; x',
      'git status | x',
      'git log > x',
      'git log < x',
      'git status\nwhoami',
      'git status\rwhoami',
      'cat $(whoami)',
      'cat `whoami`',
      'cat %USERPROFILE%',
      'cat $HOME',
      'git -c a=b status',
      'git -C ../otro status',
      'git --git-dir=.git status',
      'git',
      'git checkout -- .',
      'git diff --output=x',
      'git diff --no-index a b',
      'git diff --ext-diff',
      'git diff --textconv HEAD',
      'git grep -Ox',
      'git grep -O vi x',
      'git grep --open-files-in-pager=vi x',
      'rg --pre=cat foo',
      'git diff --outp=x',
      'cat ../x',
      'cat src/../../x',
      'git show HEAD:../x',
      `cat ${rutaAbs}`,
      'cat /etc/passwd',
      'cat \\\\servidor\\recurso\\x',
      'cat C:x',
      'cat .env',
      'cat .ENV',
      'cat .env.local',
      'cat a/secrets/b',
      'cat a/SECRETS/b',
      'cat .git/config',
      'cat .ssh/id_rsa',
      'cat .aws/credentials',
      'cat .credentials/token',
      'git show HEAD:.env',
      'git diff HEAD:a/secrets/b',
      'cat x.pem',
      'cat x.KEY',
      'cat .env.',
      'cat ".env "',
      'cat .env::$DATA',
      'cat x.pem::$DATA',
      ...(conEnlaceArchivo ? ['cat link-archivo.txt'] : []),
      'cat link-dir/f.txt',
      'cat link-dir/nuevo.txt',
      './git status',
      '/usr/bin/cat src/base.js',
      'git  status',
      ' git status',
      'git status ',
      'cat ""',
      'cat "src/base.js',
      'git\u00a0status',
      'c\u0430t src/base.js',
      'git diff \u2013stat',
      'cat @algo',
      'cat ~',
      'cat ~/.ssh/id_rsa',
      'git log --author=@x',
      'git log -n',
      'git diff --stat=1',
      'Get-Content -Stream $DATA .env',
    ];
    for (const cmd of enganios) {
      const res = clasificarPeticion({
        toolCall: { name: 'run_command', args: { CommandLine: cmd } },
        allow: [],
        repo: env.repo,
      });
      assert.equal(res.decision, 'negar', `debia negar: ${JSON.stringify(cmd)}`);
    }

    assert.equal(
      clasificarPeticion({
        toolCall: { name: 'run_command', args: { CommandLine: 'git status', BypassSandbox: true } },
        allow: [],
        repo: env.repo,
      }).decision,
      'negar',
    );
  });

  test('C4: comillas, comas, dos puntos, claves heredadas y opciones que PowerShell o la tarea rechazan', (t) => {
    const env = crearEntorno(t);
    const clasificar = (cmd) =>
      clasificarPeticion({ toolCall: { name: 'run_command', args: { CommandLine: cmd } }, allow: [], repo: env.repo });

    for (const cmd of [
      // comillas que no encierran el argumento entero, o terminadas en barra
      'cat "a".env',
      'cat a"b"',
      'cat "a""b"',
      'rg x "a b\\" "c d"',
      // la coma separa elementos en PowerShell
      'cat a,..\\x',
      'cat a,.env',
      'cat a,/x',
      'cat "a",.env',
      'cat src/base.js,src/pasa.flag',
      'git show HEAD,HEAD~1',
      'git log --format=a,b',
      'git blame -L 1,a src/base.js',
      'git blame -L 1,2,3 src/base.js',
      'git blame -L=1,2 src/base.js',
      'git blame -S 1,2 src/base.js',
      'git grep -e 1,2',
      // dos puntos fuera de git: unidades de PowerShell y flujos alternos
      'cat env:PATH',
      'cat variable:x',
      'ls env:',
      'ls HKLM:',
      'cat src/base.js:flujo',
      'Get-Content -Path env:PATH',
      // la parte de atras de <revision>:<ruta> no puede ser absoluta
      'git show HEAD:/x',
      'git show HEAD:C:x',
      'git show a:b:/x',
      'git show HEAD:~x',
      // PowerShell parte `-x.y` en dos argumentos
      'rg -e=x.env src',
      'rg -e=x.. src',
      'rg -m=1..\\x src',
      'rg x -- -a.env',
      'git log -S=a:b',
      // claves heredadas
      'constructor',
      'constructor -x',
      'toString',
      '__proto__ x',
      'git constructor',
      'git constructor -x',
      'git toString',
      // opciones que leen por fuera, esperan stdin o lanzan otro programa
      'rg --follow x',
      'rg -L x',
      'rg --hidden x',
      'rg --no-ignore x',
      'rg -u x',
      'rg --unrestricted x',
      'git grep --untracked x',
      'git grep --no-exclude-standard x',
      'git grep --recurse-submodules x',
      'sha256sum -c src/base.js',
      'sha256sum --check src/base.js',
      'git cat-file --batch-check',
      'file -z src/base.js',
      'cat -s flujo src/base.js',
      // demasiado largo para ser una ruta
      `cat ${'a/'.repeat(3000)}b`,
      // salieron de la lista fija
      'git show HEAD:src/a.js',
      'git blame -L 1,20 a.js',
      'git log -L 1,20 src/base.js',
      'git log --since=10:00',
      'git log --since=2.weeks',
      'Get-Content -Path "dos palabras.txt" -Tail 5',
    ]) {
      assert.equal(clasificar(cmd).decision, 'negar', `debia negar: ${JSON.stringify(cmd)}`);
    }

    fs.writeFileSync(path.join(env.repo, 'dos palabras.txt'), 'x\n', 'utf8');
    for (const cmd of ['git log --oneline -n 5 -- src/a.js', 'cat "src/base.js"', 'cat "dos palabras.txt"']) {
      const res = clasificar(cmd);
      assert.equal(res.decision, 'supervisor', `${cmd} -> ${res.motivo}`);
    }
  });

  test('C4: la ruta real y el Cwd deciden: enlaces internos, nombres cortos y enlaces de la subcarpeta', (t) => {
    const env = crearEntorno(t);
    const fuera = path.join(env.raiz, 'fuera');
    fs.mkdirSync(fuera);
    fs.writeFileSync(path.join(fuera, 'f.txt'), 's', 'utf8');
    fs.mkdirSync(path.join(env.repo, 'secrets'));
    fs.writeFileSync(path.join(env.repo, 'secrets', 'x'), 's', 'utf8');
    fs.writeFileSync(path.join(env.repo, '.env'), 'CLAVE=1\n', 'utf8');
    crearJunction(path.join(env.repo, 'secrets'), path.join(env.repo, 'interno'));
    crearJunction(path.join(env.repo, '.git'), path.join(env.repo, 'metadatos'));
    crearJunction(fuera, path.join(env.repo, 'src', 'enlace'));

    const decidir = (cmd, Cwd) =>
      clasificarPeticion({ toolCall: { name: 'run_command', args: { CommandLine: cmd, Cwd } }, allow: [], repo: env.repo })
        .decision;

    assert.equal(decidir('cat interno/x'), 'negar');
    assert.equal(decidir('cat metadatos/config'), 'negar');
    // El nombre corto de `.env` solo existe si el disco crea nombres 8.3.
    if (fs.existsSync(path.join(env.repo, 'ENV~1'))) assert.equal(decidir('cat ENV~1'), 'negar');

    // Desde la raiz `enlace` no existe; desde `src` sale del repositorio.
    assert.equal(decidir('git log -- enlace/f.txt'), 'supervisor');
    assert.equal(decidir('git log -- enlace/f.txt', 'src'), 'negar');
    assert.equal(decidir('cat enlace/f.txt', path.join(env.repo, 'src')), 'negar');
    assert.equal(decidir('cat base.js', path.join(env.repo, 'src')), 'supervisor');
    assert.equal(decidir('pwd', 'secrets'), 'negar');
    assert.equal(decidir('pwd', 'interno'), 'negar');
    assert.equal(decidir('pwd', fuera), 'negar');
    assert.equal(decidir('pwd', 'src/..'), 'negar');
  });

  test('C3: una expresion que solo compila envuelta no cubre nada', (t) => {
    const env = crearEntorno(t);
    const res = clasificarPeticion({
      toolCall: { name: 'run_command', args: { CommandLine: 'a; whoami' } },
      allow: ['command(regex:a)|(b)'],
      repo: env.repo,
    });
    assert.equal(res.decision, 'negar');
  });

  test('C4: PowerShell 5.1 lee de lo aceptado lo mismo que se valido', { skip: process.platform !== 'win32' }, (t) => {
    const env = crearEntorno(t);
    const eco = path.join(env.raiz, 'eco.mjs');
    fs.writeFileSync(eco, 'process.stdout.write(`${JSON.stringify(process.argv.slice(2))}\\n`);\n', 'utf8');
    for (const [nombre, contenido] of [
      ['dos palabras.txt', 'con-espacio'],
      ['010', 'cero-diez'],
      ['1kb', 'un-kb'],
    ]) {
      fs.writeFileSync(path.join(env.repo, nombre), `${contenido}\n`, 'utf8');
    }

    // Cada comando aceptado, con los argumentos que la funcion valido.
    const nativos = [
      ['git log -n10 --max-count=5 --skip 1', ['log', '-n10', '--max-count=5', '--skip', '1']],
      ['git rev-list --count main..HEAD HEAD~1 a^ a@b', ['rev-list', '--count', 'main..HEAD', 'HEAD~1', 'a^', 'a@b']],
      ['git log --oneline "dos palabras" -- src b+c', ['log', '--oneline', 'dos palabras', '--', 'src', 'b+c']],
      ['git log 010 1e3 1kb 0x10 1.50', ['log', '010', '1e3', '1kb', '0x10', '1.50']],
    ];
    const cmdlets = ['cat "dos palabras.txt"', 'cat 010', 'cat 1kb'];
    for (const cmd of [...nativos.map(([cmd]) => cmd), ...cmdlets]) {
      const res = clasificarPeticion({ toolCall: { name: 'run_command', args: { CommandLine: cmd } }, allow: [], repo: env.repo });
      assert.equal(res.decision, 'supervisor', cmd);
    }

    const guion = [
      ...nativos.map(([cmd]) => `& '${process.execPath}' '${eco}' ${cmd.slice('git '.length)}`),
      ...cmdlets,
    ].join('\n');
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', guion], {
      cwd: env.repo,
      encoding: 'utf8',
      windowsHide: true,
    });
    const lineas = r.stdout.trim().split(/\r?\n/);
    assert.deepEqual(
      lineas.slice(0, nativos.length).map((linea) => JSON.parse(linea)),
      nativos.map(([, args]) => args),
      r.stderr,
    );
    assert.deepEqual(lineas.slice(nativos.length), ['con-espacio', 'cero-diez', 'un-kb'], r.stderr);
  });

  test('C5: entrada de 100 000 caracteres con final invalido responde en menos de 1 s', (t) => {
    const env = crearEntorno(t);
    fs.mkdirSync(path.join(env.raiz, 'fuera'));
    crearJunction(path.join(env.raiz, 'fuera'), path.join(env.repo, 'sal'));
    // Nombres distintos y un final que solo falla al resolver la ruta real.
    const distintos = (largo) => {
      const nombres = [];
      for (let usado = 0, i = 0; usado < largo; i += 1) {
        nombres.push(`a${i}`);
        usado += nombres.at(-1).length + 1;
      }
      return `git log ${nombres.join(' ')} sal/f.txt`;
    };
    const largos = [
      `cat ${'a '.repeat(50000)}../x`,
      `rg ${'-n '.repeat(33000)}--pre=x`,
      `cat ${'.'.repeat(100000)}a ../x`,
      `git show ${'a:'.repeat(50000)} ../x`,
      distintos(99900),
    ];
    for (const cmd of largos) assert.ok(cmd.length > 99000);

    // El ultimo cabe en el tope: recorre el disco entero y tambien responde a tiempo.
    for (const cmd of [...largos, distintos(4000)]) {
      const inicio = Date.now();
      const res = clasificarPeticion({
        toolCall: { name: 'run_command', args: { CommandLine: cmd } },
        allow: [],
        repo: env.repo,
      });
      const transcurrido = Date.now() - inicio;
      assert.equal(res.decision, 'negar');
      assert.ok(transcurrido < 1000, `tardo ${transcurrido} ms`);
    }
  });
});

// ------------------------------------------------ C3 y C4: bordes del clasificador

describe('C3 y C4: bordes del clasificador', () => {
  const comando = (repo, CommandLine, allow = [], Cwd = undefined) =>
    clasificarPeticion({ toolCall: { name: 'run_command', args: { CommandLine, Cwd } }, allow, repo });
  const lectura = (repo, Path, allow) =>
    clasificarPeticion({ toolCall: { name: 'read_file', args: { Path } }, allow, repo }).decision;

  test('C3: cada regla tiene que estar bien formada y cubrir la accion entera', (t) => {
    const env = crearEntorno(t);
    const base = path.join(env.repo, 'src', 'base.js');

    assert.equal(comando(env.repo, 'npm test', [null, 42, 'command(npm test)']).decision, 'permitir');
    assert.equal(comando(env.repo, 'npm test', ['comando(npm test)']).decision, 'negar');
    assert.equal(comando(env.repo, 'npm test', {}).decision, 'negar');
    assert.equal(comando(env.repo, 'xgit x', ['command(regex:git x|z)']).decision, 'negar');
    assert.equal(comando(env.repo, 'git xx', ['command(regex:git x|z)']).decision, 'negar');

    assert.equal(lectura(env.repo, base, [null, 42, `read_file(${env.repo})`]), 'permitir');
    assert.equal(lectura(env.repo, base, [`leer_todo(${env.repo})`]), 'negar');
    assert.equal(lectura(env.repo, base, ['read_file()']), 'negar');
    assert.equal(lectura(env.repo, base, [`read_file(${env.repo}/src/..)`]), 'negar');
    assert.equal(lectura(env.repo, 'src/base.js', [`read_file(${env.repo})`]), 'permitir');
    assert.equal(lectura(env.repo, base, ['read_file(src)']), 'permitir');
    assert.equal(lectura(env.repo, base, [`read_file(${path.parse(env.repo).root})`]), 'permitir');
    // `..` al comienzo y con la otra barra: vuelven a entrar, pero no valen.
    assert.equal(lectura(env.repo, '../repo/src/base.js', [`read_file(${env.repo})`]), 'negar');
    assert.equal(lectura(env.repo, `${env.repo}\\src\\..\\src\\base.js`, [`read_file(${env.repo})`]), 'negar');
  });

  test('C3 y C4: unidades de Windows relativas y unidades que no existen', { skip: process.platform !== 'win32' }, (t) => {
    const env = crearEntorno(t);
    const unidad = path.parse(env.repo).root.slice(0, 2);
    const base = path.join(env.repo, 'src', 'base.js');

    assert.equal(lectura(env.repo, `${unidad}src/base.js`, [`read_file(${env.repo})`]), 'negar');
    assert.equal(lectura(env.repo, base, [`read_file(${unidad})`]), 'negar');
    assert.equal(comando(env.repo, 'pwd', [], unidad).decision, 'negar');

    const libre = [...'ZYXWVUTSRQ'].find((letra) => !fs.existsSync(`${letra}:\\`));
    assert.equal(lectura(env.repo, `${libre}:/x`, [`read_file(${libre}:/)`]), 'negar');
  });

  test('C3 y C4: enlaces rotos o en circulo se niegan sin lanzar', (t) => {
    const env = crearEntorno(t);
    const en = (nombre) => path.join(env.repo, nombre);
    crearJunction(path.join(env.raiz, 'no-existe'), en('roto'));
    crearJunction(en('vuelta'), en('ida'));
    crearJunction(en('ida'), en('vuelta'));

    for (const cmd of ['cat roto/x', 'cat ida', 'cat ida/x']) {
      assert.equal(comando(env.repo, cmd).decision, 'negar', cmd);
    }
    assert.equal(comando(path.join(env.repo, 'roto', 'x'), 'pwd').decision, 'negar');
    assert.equal(lectura(env.repo, 'roto/x', [`read_file(${env.repo})`]), 'negar');
    assert.equal(lectura(env.repo, 'src/base.js', ['read_file(roto/x)']), 'negar');
  });

  test('C4: argumentos, comillas, numeros pegados y tope de largo', (t) => {
    const env = crearEntorno(t);
    fs.mkdirSync(path.join(env.raiz, 'fuera'));
    crearJunction(path.join(env.raiz, 'fuera'), path.join(env.repo, 'sal'));
    for (const nombre of ['a', 'aa', 'aaa']) fs.writeFileSync(path.join(env.repo, nombre), 'x', 'utf8');
    const del = (largo) => `cat ${'a '.repeat(2045)}${'a'.repeat(largo - 4094)}`;
    assert.equal(del(4096).length, 4096);

    for (const cmd of [
      'cat src/base.js sal/f.txt',
      'git log -n ../x',
      'git log -n -5',
      'git show HEAD:sal/f.txt',
      'git show HEAD:.env:x',
      'git show HEAD:@x',
      'git show C:x',
      '"cat" src/base.js',
      'git "status"',
      'git log "--"',
      'cat "-n" src/base.js',
      'cat ...',
      'cat a/..',
      'cat a/secrets./b',
      'git diff -U3x',
      'git diff --x-U3',
      'git log -n5x',
      'git log --x-n5',
      'git show -U3x',
      'git rev-list -n5x HEAD',
      'head -5x src/base.js',
      'tail -5x src/base.js',
      del(4097),
      'rg "x --follow" src',
      'ls src/',
      'git show HEAD:',
      'git diff -U3',
      'git log -U3',
      'git show -U3',
    ]) {
      assert.equal(comando(env.repo, cmd).decision, 'negar', cmd.slice(0, 80));
    }

    for (const cmd of [
      'git log "x --follow" src',
      'git log src/',
      'cat ./src/base.js',
      'git log -- -x',
      'git rev-list -n5 HEAD',
      'head -5 src/base.js',
      'tail -5 src/base.js',
      del(4096),
    ]) {
      const res = comando(env.repo, cmd);
      assert.equal(res.decision, 'supervisor', `${cmd.slice(0, 80)} -> ${res.motivo}`);
    }
    assert.equal(comando(env.repo, 'pwd', [], null).decision, 'supervisor');
    assert.equal(comando(undefined, 'pwd').decision, 'negar');
  });

  test('C3: una peticion mal formada se niega con su accion, detalle y motivo', (t) => {
    const env = crearEntorno(t);
    const clasificar = (toolCall, allow = []) => clasificarPeticion({ toolCall, allow, repo: env.repo });

    const lista = Object.assign([], { name: 'run_command', args: { CommandLine: 'git status' } });
    assert.equal(clasificar(lista).decision, 'negar');
    for (const name of [42, '']) assert.equal(clasificar({ name, args: {} }).accion, 'desconocida');
    for (const args of [{}, { CommandLine: 5 }, { CommandLine: '   ' }]) {
      const res = clasificar({ name: 'run_command', args }, ['command(regex: *)']);
      assert.deepEqual([res.decision, res.motivo], ['negar', 'run_command sin CommandLine']);
    }
    assert.equal(clasificar({ name: 'read_file', args: { Path: '  ' } }).motivo, 'read_file sin Path');
    assert.equal(clasificar({ name: 'read_file', args: { Path: 'x' } }).motivo, 'ruta fuera de la lista del bloque');
    assert.equal(clasificar({ name: 'otra', args: { valor: 1 } }).detalle, '{"valor":1}');
  });
});

// ------------------------------------------------ C6: veredictos y opciones ACP

describe('C6: opciones allow_once / reject_once y respuestas del supervisor', () => {
  test('armarFotoPermiso arma foto valida con accion y comando en detalleEvento', (t) => {
    const env = crearEntorno(t, { supervisor: { permisosEnVivo: true } });
    const res = armarFotoPermiso({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      repo: env.repo,
      rol: 'implementador',
      motor: 'agy',
      modelo: 'gemini-4-hydrogen-high',
      ronda: 0,
      revision: 1,
      minutosTranscurridos: 1,
      timeoutMinutos: 60,
      extensiones: 0,
      accion: 'run_command',
      detalle: 'git diff --stat',
      prompt: 'Haz la tarea',
      lecturaLlamadas: { disponible: true, llamadas: [{ herramienta: 'read', detalle: 'src/base.js' }] },
      ajustesAgy: { permissions: { allow: ['command(npm test)'] } },
    });
    assert.equal(res.fotoDir, path.join(env.bloque, 'supervisor', 'permiso-r0-implementador-1'));
    const val = validarFoto(res.fotoDir);
    assert.equal(val.ok, true, val.motivo);
    assert.equal(val.foto.evento, 'permiso');
    assert.ok(val.foto.detalleEvento.includes('run_command'));
    assert.ok(val.foto.detalleEvento.includes('git diff --stat'));
    assert.ok(fs.existsSync(path.join(res.fotoDir, 'agy-settings.json')));
    assert.equal(val.foto.revisionAnterior, null);

    const revisionAnterior = { hora: '2026-01-01T00:00:00.000Z', accion: 'negar', causa: 'no hacia falta' };
    const segunda = armarFotoPermiso({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      repo: env.repo,
      rol: 'implementador',
      motor: 'agy',
      modelo: 'm',
      ronda: 0,
      revision: 2,
      minutosTranscurridos: 1,
      timeoutMinutos: 60,
      extensiones: 0,
      accion: 'run_command',
      detalle: 'git status',
      prompt: 'Haz la tarea',
      revisionAnterior,
      lecturaLlamadas: { disponible: true, llamadas: [] },
    });
    assert.deepEqual(validarFoto(segunda.fotoDir).foto.revisionAnterior, revisionAnterior);
  });

  test('C6: permitir elige allow_once; negar, veredicto invalido, caido o sin respuesta eligen reject_once; nunca allow_always', async (t) => {
    const env = crearEntorno(t, { supervisor: { permisosEnVivo: true } });
    const esc = path.join(env.raiz, 'acp-c6.json');
    const registro = path.join(env.bloque, 'supervisor', 'permisos-test.jsonl');
    fs.writeFileSync(
      esc,
      JSON.stringify([
        {
          sessionId: 'conv-c6',
          turnos: [
            {
              noJsonAntes: true,
              peticionDesconocida: { method: 'custom/ping' },
              permisos: [
                {
                  // allow_always viene primero: nunca debe elegirse!
                  options: [
                    { optionId: 'siempre', kind: 'allow_always' },
                    { optionId: 'una-vez', kind: 'allow_once' },
                    { optionId: 'no', kind: 'reject_once' },
                  ],
                  toolCall: { toolCallId: 't1', name: 'run_command', args: { CommandLine: 'git status' } },
                },
                {
                  // Sin allow_once ni reject_once cuando se niega -> cancelled
                  options: [{ optionId: 'siempre', kind: 'allow_always' }],
                  toolCall: { toolCallId: 't2', name: 'run_command', args: { CommandLine: 'cat src/base.js' } },
                  cortarAlNegar: false,
                },
                {
                  options: [
                    { optionId: 'siempre', kind: 'allow_always' },
                    { optionId: 'una-vez', kind: 'allow_once' },
                    { optionId: 'no', kind: 'reject_once' },
                  ],
                  toolCall: { toolCallId: 't3', name: 'run_command', args: { CommandLine: 'wc -l src/base.js' } },
                  cortarAlNegar: false,
                },
                {
                  options: [{ optionId: 'no', kind: 'reject_once' }],
                  toolCall: { toolCallId: 't4', name: 'run_command', args: { CommandLine: 'nl src/base.js' } },
                  cortarAlNegar: false,
                },
                {
                  options: [{ optionId: 'no', kind: 'reject_once' }],
                  toolCall: { toolCallId: 't5', name: 'run_command', args: { CommandLine: 'stat src/base.js' } },
                  textoDespues: 'Listo aunque me negaron',
                },
              ],
            },
          ],
        },
      ]),
    );

    const respuestasSup = [
      { ok: true, veredicto: { accion: 'permitir', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['foto.json'] }, segundos: 0.2, consumo: { motor: 'claude', modelo: 'sonnet', tokensEntrada: 10, tokensCache: 0, tokensSalida: 5, costoUsd: 0.01 }, sessionId: null, permissionDenials: [] },
      { ok: true, veredicto: { accion: 'negar', tipoCausa: 'agente', causa: 'no hace falta', evidencia: ['foto.json'] }, segundos: 0.3, consumo: null, sessionId: null, permissionDenials: [] },
      { ok: false, motivo: 'veredicto invalido: accion no permitida', segundos: 0.1, consumo: null, sessionId: null, permissionDenials: [] },
      { ok: false, motivo: 'claude salio con codigo 1', segundos: 0.1, consumo: null, sessionId: null, permissionDenials: [] },
      { ok: false, motivo: 'el supervisor se paso del tiempo', segundos: 10, consumo: null, sessionId: null, permissionDenials: [] },
    ];
    let idxSup = 0;

    const prevAgy = process.env.CICLO_AGY;
    const prevEsc = process.env.ACP_FALSO_ESCENARIO;
    process.env.CICLO_AGY = AGY_FALSO;
    process.env.ACP_FALSO_ESCENARIO = esc;
    t.after(() => {
      if (prevAgy === undefined) delete process.env.CICLO_AGY;
      else process.env.CICLO_AGY = prevAgy;
      if (prevEsc === undefined) delete process.env.ACP_FALSO_ESCENARIO;
      else process.env.ACP_FALSO_ESCENARIO = prevEsc;
    });

    const res = await correrPuenteAcp(
      {
        prompt: 'Hazlo',
        modelo: 'gemini-4-hydrogen-high',
        conversacion: null,
        repo: env.repo,
        allow: [],
        foto: { bloqueDir: env.bloque, bloque: env.bloqueNombre, rol: 'implementador', motor: 'agy', modelo: 'm', ronda: 0, timeoutMinutos: 60, extensiones: 0, inicioLogicoMs: Date.now() },
        supervisor: { modelo: 'sonnet', effort: 'medium' },
        registro,
        argsRespaldo: [],
      },
      {
        armarFotoPermiso,
        ejecutarSupervisor: async () => respuestasSup[idxSup++],
      },
    );

    assert.equal(res.respaldo, false);
    assert.equal(res.salida.status, 'SUCCESS');
    assert.equal(res.salida.response, 'Listo aunque me negaron');

    const eventosAcp = jsonl(`${esc}.acp.jsonl`);
    const respDesc = eventosAcp.find((e) => e.tipo === 'respuesta_desconocida');
    assert.equal(respDesc.resp.error.code, -32601);

    const perms = eventosAcp.filter((e) => e.tipo === 'permiso');
    assert.deepEqual(
      perms.map((p) => p.respuesta.result.outcome),
      [
        { outcome: 'selected', optionId: 'una-vez' },
        { outcome: 'cancelled' },
        { outcome: 'selected', optionId: 'no' },
        { outcome: 'selected', optionId: 'no' },
        { outcome: 'selected', optionId: 'no' },
      ],
    );
    const lineasReg = jsonl(registro);
    assert.deepEqual(
      lineasReg.map((l) => [l.decision, l.quien]),
      [
        ['permitir', 'supervisor'],
        ['negar', 'supervisor'],
        ['negar', 'falla'],
        ['negar', 'falla'],
        ['negar', 'falla'],
      ],
    );
  });

  test('C6: validarVeredictoSupervisor y ejecutarSupervisor con evento permiso', async (t) => {
    assert.equal(EVENTOS_SUPERVISOR.includes('permiso'), true);
    assert.deepEqual(ACCIONES_POR_EVENTO.permiso, ['permitir', 'negar']);

    assert.equal(
      validarVeredictoSupervisor({ accion: 'permitir', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['foto.json'] }, 'permiso').valido,
      true,
    );
    assert.equal(
      validarVeredictoSupervisor({ accion: 'permitir', tipoCausa: 'agente', causa: 'ok', evidencia: ['foto.json'] }, 'permiso').valido,
      false,
    );
    assert.equal(
      validarVeredictoSupervisor({ accion: 'negar', tipoCausa: 'agente', causa: 'no', evidencia: ['foto.json'] }, 'permiso').valido,
      true,
    );
    assert.equal(
      validarVeredictoSupervisor({ accion: 'negar', tipoCausa: 'ninguna', causa: 'no', evidencia: ['foto.json'] }, 'permiso').valido,
      false,
    );

    const env = crearEntorno(t);
    const { fotoDir } = armarFotoPermiso({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      repo: env.repo,
      rol: 'implementador',
      motor: 'agy',
      modelo: 'm',
      ronda: 0,
      revision: 1,
      minutosTranscurridos: 0,
      timeoutMinutos: 60,
      extensiones: 0,
      accion: 'run_command',
      detalle: 'git status',
      prompt: 'Haz la tarea',
      lecturaLlamadas: { disponible: true, llamadas: [] },
    });
    const escClaude = path.join(env.raiz, 'claude-sup.json');
    fs.writeFileSync(escClaude, JSON.stringify([supPermitir()]));
    const prevClaude = process.env.CICLO_CLAUDE;
    const prevEscClaude = process.env.CLAUDE_FALSO_ESCENARIO;
    process.env.CICLO_CLAUDE = CLAUDE_FALSO;
    process.env.CLAUDE_FALSO_ESCENARIO = escClaude;
    t.after(() => {
      if (prevClaude === undefined) delete process.env.CICLO_CLAUDE;
      else process.env.CICLO_CLAUDE = prevClaude;
      if (prevEscClaude === undefined) delete process.env.CLAUDE_FALSO_ESCENARIO;
      else process.env.CLAUDE_FALSO_ESCENARIO = prevEscClaude;
    });
    const res = await ejecutarSupervisor({
      fotoDir,
      modelo: 'sonnet',
      env: process.env,
    });
    assert.equal(res.ok, true, res.motivo);
    assert.equal(res.veredicto.accion, 'permitir');
    const llamada = jsonl(`${escClaude}.llamadas.jsonl`)[0];
    assert.ok(llamada.argv[1].includes('de estas: permitir, negar.'));
  });
});

// ------------------------------- C6, C9: fallas del puente sin pasar por el ciclo

function prepararPuente(t, pasos) {
  const env = crearEntorno(t, { supervisor: { permisosEnVivo: true } });
  const esc = path.join(env.raiz, 'puente.json');
  fs.writeFileSync(esc, JSON.stringify(pasos));
  const pedido = {
    prompt: 'Hazlo',
    modelo: 'm',
    conversacion: null,
    repo: env.repo,
    allow: [],
    foto: { bloqueDir: env.bloque, bloque: env.bloqueNombre, rol: 'implementador', motor: 'agy', modelo: 'm', ronda: 0, timeoutMinutos: 60, extensiones: 0, inicioLogicoMs: Date.now() },
    supervisor: { modelo: 'sonnet', effort: 'medium' },
    registro: path.join(env.bloque, 'supervisor', 'permisos-puente.jsonl'),
    argsRespaldo: ['-p', 'Hazlo', '--output-format', 'json'],
  };
  const variables = { CICLO_AGY: AGY_FALSO, AGY_FALSO_ESCENARIO: esc, ACP_FALSO_ESCENARIO: esc, CICLO_ACP_CIERRE_MS: '200' };
  return { env, esc, pedido, variables };
}

/** Devuelve como deshacerlo: quien corre varios puentes en una prueba lo llama tras cada uno. */
function conVariables(t, variables) {
  const previas = Object.keys(variables).map((nombre) => [nombre, process.env[nombre]]);
  Object.assign(process.env, variables);
  const restaurar = () => {
    for (const [nombre, valor] of previas) {
      if (valor === undefined) delete process.env[nombre];
      else process.env[nombre] = valor;
    }
  };
  t.after(restaurar);
  return restaurar;
}

const respaldoOk = { salida: { conversation_id: 'conv-resp', status: 'SUCCESS' } };

function lanzarPuente({ env, pedido, variables }, extra = {}) {
  const rutaPedido = path.join(env.raiz, 'pedido.json');
  fs.writeFileSync(rutaPedido, JSON.stringify(pedido));
  const r = spawnSync(process.execPath, [RUTA_AGY_ACP, rutaPedido], {
    cwd: env.repo,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120000,
    env: { ...process.env, ...variables, ...extra },
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

describe('C6 y C9: fallas del puente', () => {
  test('C9: un paso previo que no contesta vence y cae a agy -p', (t) => {
    for (const metodo of ['initialize', 'session/set_model']) {
      const puente = prepararPuente(t, [{ colgarEn: metodo }, respaldoOk]);
      const salida = lanzarPuente(puente, { CICLO_ACP_PASO_MS: '8000' });
      assert.equal(salida.conversation_id, 'conv-resp');
      const [linea] = jsonl(puente.pedido.registro);
      assert.deepEqual([linea.decision, linea.detalle], ['respaldo', metodo]);
      assert.match(linea.causa, /sin respuesta en 8000 ms/);
    }
  });

  test('C9: si agy muere mientras decide el supervisor, escribirle no tumba el puente', async (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'permisos-pid-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const archivoPid = path.join(raiz, 'pid');
    const puente = prepararPuente(t, [{ turnos: [{ morirTrasPedir: archivoPid }] }]);
    conVariables(t, puente.variables);
    const res = await correrPuenteAcp(puente.pedido, {
      armarFotoPermiso,
      // Bloquea sin devolver el control: el puente escribe antes de enterarse de la muerte.
      ejecutarSupervisor: () => {
        const pid = Number(fs.readFileSync(archivoPid, 'utf8'));
        const limite = Date.now() + 30000;
        while (!terminoProceso(pid) && Date.now() < limite);
        return { ok: true, veredicto: { accion: 'negar', tipoCausa: 'agente', causa: 'no', evidencia: ['foto.json'] } };
      },
    });
    assert.equal(res.respaldo, false);
    assert.equal(res.salida.status, 'ERROR');
    const [linea] = jsonl(puente.pedido.registro);
    assert.equal(linea.decision, 'negar');
  });

  test('C6: si el supervisor lanza, se contesta reject_once', async (t) => {
    const puente = prepararPuente(t, [
      { turnos: [{ permisos: [{ toolCall: { toolCallId: 'p1', name: 'run_command', args: { CommandLine: 'git status' } } }] }, { texto: 'ok' }] },
    ]);
    conVariables(t, puente.variables);
    const res = await correrPuenteAcp(puente.pedido, {
      armarFotoPermiso,
      ejecutarSupervisor: async () => {
        throw new Error('se rompio');
      },
    });
    assert.equal(res.salida.status, 'SUCCESS');
    const [permiso] = jsonl(`${puente.esc}.acp.jsonl`).filter((e) => e.tipo === 'permiso');
    assert.deepEqual(permiso.respuesta.result.outcome, { outcome: 'selected', optionId: 'deny' });
    const [linea] = jsonl(puente.pedido.registro);
    assert.deepEqual([linea.decision, linea.quien], ['negar', 'falla']);
    assert.match(linea.causa, /se rompio/);
  });

  test('C6: si no se puede escribir el registro, se niega aunque la lista o el supervisor permitan', async (t) => {
    const comando = (id, CommandLine) => ({
      toolCall: { toolCallId: id, name: 'run_command', args: { CommandLine } },
      cortarAlNegar: false,
    });
    const puente = prepararPuente(t, [
      { turnos: [{ permisos: [comando('p1', 'npm test'), comando('p2', 'git status')], textoDespues: 'ok' }, { texto: 'ok' }] },
    ]);
    // Una carpeta con el nombre del registro: toda escritura falla.
    fs.mkdirSync(puente.pedido.registro, { recursive: true });
    puente.pedido.allow = ['command(npm test)'];
    conVariables(t, puente.variables);
    const res = await correrPuenteAcp(puente.pedido, {
      armarFotoPermiso,
      ejecutarSupervisor: async () => ({
        ok: true,
        veredicto: { accion: 'permitir', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['foto.json'] },
      }),
    });
    assert.equal(res.salida.status, 'SUCCESS');
    const permisos = jsonl(`${puente.esc}.acp.jsonl`).filter((e) => e.tipo === 'permiso');
    assert.deepEqual(
      permisos.map((p) => p.respuesta.result.outcome.optionId),
      ['deny', 'deny'],
    );
  });

  test('C9: un registro que no se puede escribir no impide el respaldo', (t) => {
    const puente = prepararPuente(t, [{ fallarEn: 'initialize' }, respaldoOk]);
    fs.mkdirSync(puente.pedido.registro, { recursive: true });
    assert.equal(lanzarPuente(puente).conversation_id, 'conv-resp');
  });
});

// ------------------------------------- C6, C7, C9, C10: detalle del puente

const permiso = (id, CommandLine, extra = {}) => ({
  toolCall: { toolCallId: id, name: 'run_command', args: { CommandLine } },
  cortarAlNegar: false,
  ...extra,
});

const veredicto = (accion, causa = 'c') => ({
  ok: true,
  veredicto: { accion, tipoCausa: accion === 'permitir' ? 'ninguna' : 'agente', causa, evidencia: ['foto.json'] },
});

/** Corre el puente en el proceso, con el supervisor respondiendo `respuestas` en orden. */
async function correrEnProceso(t, pasos, { respuestas = [], cambios = {}, foto: datosFoto = {}, armar = armarFotoPermiso } = {}) {
  const puente = prepararPuente(t, pasos);
  Object.assign(puente.pedido, cambios);
  Object.assign(puente.pedido.foto, datosFoto);
  const restaurar = conVariables(t, puente.variables);
  const fotos = [];
  let siguiente = 0;
  const res = await correrPuenteAcp(puente.pedido, {
    armarFotoPermiso: (datos) => {
      const foto = armar(datos);
      fotos.push({ datos, foto: foto.foto, fotoDir: foto.fotoDir });
      return foto;
    },
    ejecutarSupervisor: async () => respuestas[siguiente++],
  });
  restaurar();
  const eventos = jsonl(`${puente.esc}.acp.jsonl`);
  return {
    ...puente,
    res,
    fotos,
    eventos,
    registro: jsonl(puente.pedido.registro),
    opciones: eventos.filter((e) => e.tipo === 'permiso').map((e) => e.respuesta.result.outcome.optionId ?? 'cancelled'),
    prompts: eventos.filter((e) => e.tipo === 'session/prompt').map((e) => e.prompt),
  };
}

describe('C6, C7 y C10: detalle del puente', () => {
  test('la foto y el registro llevan lo que paso en la sesion', async (t) => {
    const update = (datos) => ({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'c', update: datos } });
    const texto = (sessionUpdate, text) => update({ sessionUpdate, content: { type: 'text', text } });
    const conCarpeta = permiso('p1', 'git status');
    conCarpeta.toolCall.args.Cwd = '.';
    const sinAviso = permiso('p3', 'write_file x', { emitirToolCall: false });
    const paso = {
      sessionId: 'c',
      turnos: [
        {
          lineasSueltas: [
            'null',
            { jsonrpc: '2.0', id: 999, result: {} },
            { jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'c' } },
            texto('agent_thought_chunk', 'pensando'),
            texto('agent_message_chunk', 'Voy. '),
            // Sin texto que sumar: una imagen y un chunk sin content.
            update({ sessionUpdate: 'agent_message_chunk', content: { type: 'image' } }),
            update({ sessionUpdate: 'agent_message_chunk' }),
            update({ sessionUpdate: 'tool_call', toolCallId: 'r1', name: 'read_file', args: { Path: 'src/base.js' } }),
            update({ sessionUpdate: 'tool_call_update', toolCallId: 'r1', name: 'read_file', status: 'denied' }),
            update({ sessionUpdate: 'tool_call', toolCallId: 'r2', title: 'buscar' }),
            update({ sessionUpdate: 'tool_call_update', toolCallId: 'r2', name: 'grep_search', args: { query: 'x' } }),
            update({ sessionUpdate: 'tool_call', toolCallId: 'r3', kind: 'fetch', status: 'rejected' }),
          ],
          permisos: [
            conCarpeta,
            permiso('p2', 'cat src/base.js'),
            sinAviso,
            permiso('p4', 'git status'),
            permiso('p5', 'npm test'),
            permiso('p6', 'wc -l src/base.js'),
          ],
          texto: 'fin',
        },
      ],
    };
    const r = await correrEnProceso(t, [paso], {
      respuestas: [
        { ...veredicto('permitir', 'primera'), sessionId: 'ses-1', permissionDenials: [{ tool_name: 'Bash' }] },
        veredicto('negar', 'segunda'),
        veredicto('permitir', 'tercera'),
      ],
      cambios: {
        allow: ['command(npm test)'],
        ajustesAgy: { permissions: { allow: ['command(npm test)'] } },
      },
      foto: {
        rol: 'implementador',
        modelo: 'modelo-foto',
        turno: 'r0-implementador-reintento',
        timeoutMinutos: 45,
        extensiones: 2,
        inicioLogicoMs: Date.now() - 5 * 60000 - 1000,
      },
    });

    assert.equal(r.res.salida.response, 'Voy. fin');
    assert.equal(r.prompts.length, 1);
    assert.equal(r.eventos.some((e) => e.tipo === 'fin'), true, 'el puente no cerro el stdin de agy');

    const [primera, segunda, tercera] = r.fotos;
    assert.deepEqual(
      [primera.datos.revision, segunda.datos.revision, tercera.datos.revision],
      [1, 2, 3],
    );
    assert.deepEqual(primera.foto.turno, {
      rol: 'implementador',
      motor: 'agy',
      modelo: 'modelo-foto',
      ronda: 0,
      minutosTranscurridos: 5,
      timeoutMinutos: 45,
      extensiones: 2,
    });
    assert.ok(primera.fotoDir.endsWith('permiso-r0-implementador-reintento-1'));
    assert.ok(primera.foto.detalleEvento.includes('git status\n(carpeta: .)'));
    assert.equal(segunda.foto.detalleEvento.includes('(carpeta:'), false);
    assert.ok(primera.foto.detalleEvento.includes('Prompt con que se lanzo el turno: Hazlo'));
    assert.match(primera.datos.salidaParcial, /Voy\. \[read_file\] src\/base\.js/);
    assert.equal(primera.foto.revisionAnterior, null);
    assert.equal(segunda.foto.revisionAnterior.accion, 'permitir');
    assert.equal(segunda.foto.revisionAnterior.causa, 'primera');
    assert.ok(fs.existsSync(path.join(primera.fotoDir, 'agy-settings.json')));
    assert.deepEqual(tercera.foto.llamadas.slice(0, 6), [
      { herramienta: 'read_file', detalle: 'src/base.js', negado: true },
      { herramienta: 'grep_search', detalle: '{"query":"x"}' },
      { herramienta: 'fetch', detalle: '', negado: true },
      { herramienta: 'run_command', detalle: 'git status' },
      { herramienta: 'run_command', detalle: 'cat src/base.js', negado: true },
      { herramienta: 'run_command', detalle: 'write_file x', negado: true },
    ]);

    const [p1, , , repetido, lista] = r.registro;
    assert.equal(p1.fotoDir, primera.fotoDir);
    assert.equal(p1.sessionId, 'ses-1');
    assert.deepEqual(p1.permissionDenials, [{ tool_name: 'Bash' }]);
    assert.equal(p1.cacheado, undefined);
    assert.equal(repetido.cacheado, true);
    assert.deepEqual([lista.decision, lista.quien], ['permitir', 'lista']);
  });

  test('datos raros de agy: sin parametros, opciones rotas, usage no numerico y permitir sin allow_once', async (t) => {
    const largo = 'x'.repeat(600);
    const r = await correrEnProceso(
      t,
      [
        {
          turnos: [
            {
              permisos: [
                { sinParams: true, cortarAlNegar: false },
                permiso('p2', largo),
                permiso('p3', 'npm test', {
                  options: [null, { kind: 'allow_once' }, { optionId: '', kind: 'allow_once' }, { optionId: 'buena', kind: 'allow_once' }],
                }),
                permiso('p4', 'git status', { options: [{ optionId: 'no', kind: 'reject_once' }] }),
              ],
              texto: 'fin',
              usage: { inputTokens: '7', outputTokens: null, totalTokens: 3 },
            },
          ],
        },
      ],
      { respuestas: [veredicto('permitir')], cambios: { allow: ['command(npm test)'] } },
    );

    assert.deepEqual(r.opciones, ['cancelled', 'deny', 'buena', 'cancelled']);
    assert.deepEqual([r.registro[0].accion, r.registro[0].decision], ['desconocida', 'negar']);
    // Sin `reject_once` tambien se contesta `cancelled`, pero la causa es la de la negacion.
    assert.equal(r.registro[0].causa, 'peticion sin nombre de herramienta');
    assert.equal(r.registro[1].detalle.length, 500);
    assert.deepEqual([r.registro[3].decision, r.registro[3].causa], ['negar', 'agy no ofrecio la opcion allow_once']);
    assert.deepEqual(r.res.salida.usage, {
      input_tokens: 0,
      output_tokens: 0,
      thinking_tokens: 0,
      cache_read_tokens: 0,
      total_tokens: 3,
    });
  });

  test('si no se puede armar la foto, se niega', async (t) => {
    const r = await correrEnProceso(t, [{ turnos: [{ permisos: [permiso('p1', 'git status')], texto: 'fin' }] }], {
      armar: () => {
        throw new Error('disco lleno');
      },
    });
    assert.deepEqual(r.opciones, ['deny']);
    assert.deepEqual([r.registro[0].decision, r.registro[0].quien], ['negar', 'falla']);
    assert.equal(r.registro[0].causa, 'no se pudo armar la foto: disco lleno');
  });

  test('dos negaciones sin texto posterior: una linea por cada una, una sola continuacion y usage sumado', async (t) => {
    const usage = { inputTokens: 100, outputTokens: 10, cachedReadTokens: 5, thoughtTokens: 3, totalTokens: 118 };
    const r = await correrEnProceso(
      t,
      [
        {
          turnos: [
            {
              permisos: [permiso('p1', 'npm test', { textoDespues: 'antes ' }), permiso('p2', 'x;1'), permiso('p3', 'x;2')],
              usage,
            },
            { usage },
          ],
        },
      ],
      { cambios: { allow: ['command(npm test)'] } },
    );
    assert.equal(r.prompts.length, 2);
    assert.deepEqual(
      r.prompts[1].split('\n').slice(0, 2).map((linea) => linea.split('. No la')[0]),
      ['[MODO EJECUTOR] El supervisor nego esta accion: run_command x;1', '[MODO EJECUTOR] El supervisor nego esta accion: run_command x;2'],
    );
    assert.equal(r.res.salida.num_turns, 2);
    assert.equal(r.res.salida.response, '');
    assert.equal(Object.hasOwn(r.res.salida, 'error'), false);
    assert.deepEqual(r.res.salida.usage, {
      input_tokens: 200,
      output_tokens: 20,
      thinking_tokens: 6,
      cache_read_tokens: 10,
      total_tokens: 236,
    });
  });

  test('solo blancos tras la negacion continua; sin negacion y sin texto no', async (t) => {
    const blancos = await correrEnProceso(t, [{ turnos: [{ permisos: [permiso('p1', 'x;1')], texto: '  \n' }, { texto: 'fin' }] }]);
    assert.equal(blancos.prompts.length, 2);
    const mudo = await correrEnProceso(t, [{ turnos: [{}] }]);
    assert.equal(mudo.prompts.length, 1);
  });

  test('agotadas las continuaciones: respuesta vacia y las negaciones en denied_actions', async (t) => {
    const turno = { permisos: [permiso('p1', 'npm test', { textoDespues: 'antes' }), permiso('p2', 'x;1')] };
    const r = await correrEnProceso(t, [{ turnos: [turno] }], { cambios: { allow: ['command(npm test)'] } });
    assert.equal(r.prompts.length, 6);
    assert.equal(r.res.salida.response, '');
    assert.equal(r.res.salida.denied_actions.length, 6);
    assert.deepEqual(r.res.salida.denied_actions[0], { display_name: 'run_command x;1', action: 'run_command' });
  });

  test('C10: un turno que no termina bien da ERROR con su texto y la respuesta parcial', async (t) => {
    const casos = [
      [{ texto: 'a medias', stopReason: 'max_tokens' }, 'stopReason: max_tokens', 'a medias'],
      [{ errorRpc: { code: 1, message: 'boom', data: { status: 'RESOURCE_EXHAUSTED' } } }, 'boom: {"status":"RESOURCE_EXHAUSTED"}', ''],
      [{ errorRpc: 'texto suelto' }, 'texto suelto', ''],
      [{ errorRpc: { code: 7 } }, '{"code":7}', ''],
      [{ errorRpc: null }, 'null', ''],
    ];
    for (const [turno, error, respuesta] of casos) {
      const r = await correrEnProceso(t, [{ turnos: [turno] }]);
      assert.deepEqual([r.res.salida.status, r.res.salida.error, r.res.salida.response], ['ERROR', error, respuesta]);
    }

    const muerto = await correrEnProceso(t, [{ turnos: [{ texto: 'parcial', morir: true, stderr: `${'x'.repeat(40000)}FIN` }] }]);
    assert.equal(muerto.res.salida.response, 'parcial');
    assert.match(muerto.res.salida.error, /^agy acp termino inesperadamente \(codigo 1\): x+FIN$/);
    assert.ok(muerto.res.salida.error.length < 33000);
    assert.match(muerto.res.stderr, /FIN$/);

    const sinSalto = await correrEnProceso(t, [{ turnos: [{ texto: 'ok', respuestaSinSalto: true }] }]);
    assert.deepEqual([sinSalto.res.salida.status, sinSalto.res.salida.num_turns], ['SUCCESS', 1]);
  });

  test('C9: la sesion se abre o se retoma con su modo y su modelo', async (t) => {
    const r = await correrEnProceso(t, [{ sessionIdAlReanudar: 'conv-nueva', turnos: [{ texto: 'ok' }] }], {
      cambios: { conversacion: 'conv-vieja', modelo: 'modelo-pedido' },
    });
    assert.equal(r.res.salida.conversation_id, 'conv-nueva');
    const params = (method) => r.eventos.find((e) => e.method === method).params;
    assert.equal(params('session/resume').sessionId, 'conv-vieja');
    assert.equal(params('session/set_mode').modeId, 'accept-edits');
    assert.equal(params('session/set_model').modelId, 'modelo-pedido');

    const sinId = prepararPuente(t, [{ sinSessionId: true }, respaldoOk]);
    assert.equal(lanzarPuente(sinId).conversation_id, 'conv-resp');
    const [linea] = jsonl(sinId.pedido.registro);
    assert.equal(linea.causa, 'fallo antes del prompt en session/new: session/new no devolvio sessionId');
  });
});

describe('C9: el ejecutable del puente', () => {
  const lanzar = (argumentos, opciones = {}) =>
    spawnSync(process.execPath, [RUTA_AGY_ACP, ...argumentos], { encoding: 'utf8', windowsHide: true, timeout: 120000, ...opciones });

  function lanzarPedido({ env, pedido, variables }, extra = {}) {
    const rutaPedido = path.join(env.raiz, 'pedido.json');
    fs.writeFileSync(rutaPedido, JSON.stringify(pedido));
    return lanzar([rutaPedido], { cwd: env.repo, env: { ...process.env, ...variables, ...extra } });
  }

  test('sin pedido o con uno ilegible sale con 2', (t) => {
    const env = crearEntorno(t);
    const sin = lanzar([]);
    assert.equal(sin.status, 2);
    assert.match(sin.stderr, /^uso: node agy-acp\.mjs/);
    const roto = path.join(env.raiz, 'roto.json');
    fs.writeFileSync(roto, '{');
    const malo = lanzar([roto]);
    assert.equal(malo.status, 2);
    assert.match(malo.stderr, /no se pudo leer el pedido/);
  });

  test('el respaldo pasa stdout, stderr y codigo tal cual', (t) => {
    const puente = prepararPuente(t, [
      { fallarEn: 'initialize' },
      { salida: { conversation_id: 'conv-resp', status: 'ERROR' }, stderr: 'aviso del respaldo\n', codigoSalida: 3 },
    ]);
    const r = lanzarPedido(puente);
    assert.equal(r.status, 3);
    assert.equal(r.stderr, 'aviso del respaldo\n');
    assert.equal(r.stdout, `${JSON.stringify({ conversation_id: 'conv-resp', status: 'ERROR' })}\n`);
  });

  test('fuera del respaldo tambien pasa el stderr de agy acp', (t) => {
    const puente = prepararPuente(t, [{ turnos: [{ morir: true, stderr: 'quota exceeded\n' }] }]);
    const r = lanzarPedido(puente);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, 'quota exceeded\n');
    assert.equal(JSON.parse(r.stdout).status, 'ERROR');
  });

  test('si agy no se resuelve o no arranca, sale con 1 y dice por que', (t) => {
    const puente = prepararPuente(t, []);
    const sinArchivo = lanzarPedido(puente, { CICLO_AGY: path.join(puente.env.raiz, 'no-existe.mjs') });
    assert.equal(sinArchivo.status, 1);
    assert.match(sinArchivo.stderr, /^no se pudo ejecutar agy: CICLO_AGY apunta a un archivo inexistente/);
    assert.equal(jsonl(puente.pedido.registro)[0].detalle, 'resolverComandoAgy');

    fs.rmSync(puente.pedido.registro);
    const sinPrograma = lanzarPedido(puente, { CICLO_AGY: 'agy-que-no-existe' });
    assert.equal(sinPrograma.status, 1, sinPrograma.stderr);
    assert.match(sinPrograma.stderr, /agy-que-no-existe ENOENT/);
    assert.match(jsonl(puente.pedido.registro)[0].causa, /agy-que-no-existe ENOENT/);
  });
});

// ------------------------------ C7, C8, C9, C10, C11: integracion en ciclo.mjs

describe('C7-C11: ciclo completo con permisosEnVivo', () => {
  test('C7: tras negacion sin texto sigue en la misma sesion con el prompt exacto y aprueba sin PERMISO_NEGADO', (t) => {
    const env = crearEntorno(t, { permisosAgy: 'permisos.json', supervisor: { permisosEnVivo: true } });
    fs.writeFileSync(
      path.join(env.bloque, 'permisos.json'),
      JSON.stringify({ permissions: { allow: ['command(node verificar.mjs tests/verif)'] } }),
    );
    const r = correr(env, {
      claude: [supContinuar(), supNegar('no necesitas ver .env')],
      agy: [
        {
          sessionId: 'conv-c7',
          turnos: [
            {
              permisos: [
                {
                  toolCall: { toolCallId: 'c1', name: 'run_command', args: { CommandLine: 'cat .env' } },
                },
              ],
            },
            {
              escribir: { 'src/a.js': 'export const a = 1;\n' },
              texto: 'Listo.',
            },
          ],
        },
        verifAgy(),
      ],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.codigo, 'OK');
    assert.equal(r.agy.length, 1); // Solo el verificador uso agy -p

    const prompts = r.acp.filter((e) => e.tipo === 'session/prompt');
    assert.equal(prompts.length, 2);
    assert.equal(prompts[1].sessionId, 'conv-c7');
    assert.equal(
      prompts[1].prompt,
      `[MODO EJECUTOR] El supervisor nego esta accion: run_command cat .env. No la intentes de otra forma. Sigue con lo demas y termina la tarea.\n\n${TEXTO_PREGUNTAR}`,
    );
    assert.deepEqual(r.resultado.supervisor.permisos, [
      {
        turno: 'r0-implementador',
        accion: 'run_command',
        detalle: 'cat .env',
        decision: 'negar',
        quien: 'regla',
        causa: 'comando fuera de la lista fija',
      },
    ]);
  });

  test('sin permisosAgy, el agente puede leer la carpeta de su bloque y nada mas de fuera del repo', (t) => {
    const env = crearEntorno(t, { supervisor: { permisosEnVivo: true } });
    const leer = (toolCallId, Path) => ({ toolCall: { toolCallId, name: 'read_file', args: { Path } } });
    const r = correr(env, {
      claude: [supContinuar()],
      agy: [
        {
          sessionId: 'conv-bloque',
          turnos: [
            {
              permisos: [
                leer('c1', path.join(env.bloque, 'instruccion.md')),
                leer('c2', path.join(env.raiz, 'bloques', 'otro', 'instruccion.md')),
              ],
            },
            { escribir: { 'src/a.js': 'export const a = 1;\n' }, texto: 'Listo.' },
          ],
        },
        verifAgy(),
      ],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(
      r.resultado.supervisor.permisos.map(({ decision, quien }) => [decision, quien]),
      [
        ['permitir', 'lista'],
        ['negar', 'regla'],
      ],
    );
  });

  test('C7: si ya contesto con texto tras negacion no manda continuacion; si agota 5 continuaciones escala por negacion', (t) => {
    // 1) Con texto tras negacion -> no manda segundo session/prompt
    const envTexto = crearEntorno(t, { supervisor: { permisosEnVivo: true } });
    const rt = correr(envTexto, {
      claude: [supContinuar()],
      agy: [
        {
          sessionId: 'conv-texto',
          turnos: [
            {
              permisos: [
                {
                  toolCall: { toolCallId: 'c1', name: 'write_file', args: { Path: path.join(envTexto.repo, 'src', 'a.js') } },
                  textoDespues: 'Entendido, sigo sin eso.',
                },
              ],
              escribir: { 'src/a.js': 'export const a = 1;\n' },
            },
          ],
        },
        verifAgy(),
      ],
    });
    assert.equal(rt.status, 0, rt.stderr);
    assert.equal(rt.acp.filter((e) => e.tipo === 'session/prompt').length, 1);

    // 2) Agotadas las 5 continuaciones -> devuelve denied_actions y entra al camino de negacion
    const envAgota = crearEntorno(t, { supervisor: { permisosEnVivo: true } });
    const turnoNeg = (n) => ({
      permisos: [{ toolCall: { toolCallId: `n${n}`, name: 'write_file', args: { Path: `f${n}` } } }],
    });
    const ra = correr(envAgota, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'avisar', tipoCausa: 'agente', causa: 'insistio 6 veces', evidencia: ['foto.json'] }),
      ],
      agy: [
        {
          sessionId: 'conv-agota',
          turnos: [turnoNeg(1), turnoNeg(2), turnoNeg(3), turnoNeg(4), turnoNeg(5), turnoNeg(6)],
        },
      ],
    });
    assert.equal(ra.status, 1, ra.stderr);
    assert.equal(ra.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(ra.acp.filter((e) => e.tipo === 'session/prompt').length, 6);
    assert.equal(ra.resultado.supervisor.llamadas.some((l) => l.evento === 'negacion' && l.accion === 'avisar'), true);
  });

  test('C8: maximo 5 llamadas al supervisor por turno, cache del mismo comando, y reinicio en turno siguiente', (t) => {
    const env = crearEntorno(t, { supervisor: { permisosEnVivo: true } });
    const cmd = (c) => ({ toolCall: { toolCallId: c, name: 'run_command', args: { CommandLine: c } }, cortarAlNegar: false });
    const r = correr(env, {
      claude: [
        supContinuar(),
        // Turno r0: 5 llamadas al supervisor (c1..c5), c1 repetido usa cache, c6 llega a limite
        supPermitir('1'),
        supPermitir('2'),
        supPermitir('3'),
        supPermitir('4'),
        supPermitir('5'),
        // Turno r1: la cuenta empieza de cero -> c7 vuelve a consultar al supervisor
        supPermitir('r1-1'),
      ],
      agy: [
        {
          sessionId: 'conv-c8',
          turnos: [
            {
              permisos: [
                cmd('git status'),
                cmd('git ls-files'),
                cmd('git log -n 1'),
                cmd('cat src/base.js'),
                cmd('git status'), // repetido -> cache, no gasta cupo ni llama supervisor
                cmd('wc -l src/base.js'), // 5ta llamada
                cmd('nl src/base.js'), // 6ta -> limite (niega sin llamar al supervisor)
              ],
              texto: 'Sigo adelante',
              escribir: { 'src/a.js': 'export const a = 1;\n' },
            },
          ],
        },
        verifAgy({ salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: veredictoBloque('CAMBIOS') } }),
        {
          sessionId: 'conv-c8',
          turnos: [
            {
              permisos: [cmd('pwd')],
              escribir: { 'src/a.js': 'export const a = 2;\n' },
              texto: 'Corregido',
            },
          ],
        },
        verifAgy(),
      ],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    // 1 revision-previa + 5 en r0 + 1 en r1 = 7 llamadas a claude
    assert.equal(r.claude.length, 7);

    const permisosR0 = r.resultado.supervisor.permisos.filter((p) => p.turno === 'r0-implementador');
    assert.deepEqual(
      permisosR0.map((p) => [p.detalle, p.decision, p.quien]),
      [
        ['git status', 'permitir', 'supervisor'],
        ['git ls-files', 'permitir', 'supervisor'],
        ['git log -n 1', 'permitir', 'supervisor'],
        ['cat src/base.js', 'permitir', 'supervisor'],
        ['git status', 'permitir', 'supervisor'],
        ['wc -l src/base.js', 'permitir', 'supervisor'],
        ['nl src/base.js', 'negar', 'limite'],
      ],
    );
    const permisosR1 = r.resultado.supervisor.permisos.filter((p) => p.turno === 'r1-implementador');
    assert.deepEqual(permisosR1, [
      {
        turno: 'r1-implementador',
        accion: 'run_command',
        detalle: 'pwd',
        decision: 'permitir',
        quien: 'supervisor',
        causa: 'r1-1',
      },
    ]);
    assert.equal(r.resultado.supervisor.llamadas.filter((l) => l.evento === 'permiso').length, 6);
  });

  test('C9: fallas previas al prompt caen a agy -p con argsRespaldo; muerte a mitad no repite el turno', (t) => {
    const pasosPrevios = [
      { fallarAlArrancar: true, stderr: 'boom arranque\n' },
      { fallarEn: 'initialize' },
      { morirEn: 'session/new' },
      { fallarEn: 'session/set_mode' },
      { basuraEn: 'session/set_model' },
    ];
    for (const falloPrevio of pasosPrevios) {
      const env = crearEntorno(t, { permisosAgy: 'permisos.json', supervisor: { permisosEnVivo: true } });
      fs.writeFileSync(
        path.join(env.bloque, 'permisos.json'),
        JSON.stringify({ permissions: { allow: ['command(node verificar.mjs tests/verif)'] } }),
      );
      const r = correr(env, {
        claude: [supContinuar()],
        agy: [
          falloPrevio,
          // Respaldo ejecutado por `agy -p`:
          { escribir: { 'src/a.js': 'export const a = 1;\n' }, salida: { conversation_id: 'conv-resp', status: 'SUCCESS' } },
          verifAgy(),
        ],
      });
      assert.equal(r.status, 0, `${JSON.stringify(falloPrevio)}: ${r.stderr}`);
      assert.equal(r.resultado.estado, 'APROBADO');
      // 2 llamadas agy -p: respaldo del implementador + verificador
      assert.equal(r.agy.length, 2);
      assert.ok(r.agy[0].argv.includes('--settings'));
      assert.equal(r.resultado.supervisor.fallas.some((f) => f.evento === 'permiso'), true);
      assert.equal(r.resultado.supervisor.permisos.some((p) => p.decision === 'respaldo' && p.quien === 'falla'), true);
    }

    // Muerte de agy acp a mitad del turno -> NO repite con agy -p; escala AGY_NO_DISPONIBLE o sigue sin salida
    const envMuerte = crearEntorno(t, { supervisor: { permisosEnVivo: true } });
    const rm = correr(envMuerte, {
      claude: [supContinuar()],
      agy: [
        {
          sessionId: 'conv-muerte',
          turnos: [{ morir: true, codigoSalida: 2, stderr: 'error fatal acp\n' }],
        },
        verifAgy(),
      ],
    });
    // La unica llamada a `agy -p` es la del verificador: no hubo respaldo del implementador.
    assert.deepEqual(
      rm.agy.map((a) => a.argv[a.argv.indexOf('--model') + 1]),
      ['gemini-4-neon-high'],
    );
    assert.equal(rm.resultado.consumo[0].estado, 'ERROR');
  });

  test('C10: controles de hoy: auditoria SQLite, consumo sumado, SIN_CUOTA y pregunta con respuesta en misma sesion', (t) => {
    // 1) Auditoria SQLite + consumo sumado + pregunta al supervisor + respuesta en misma conversacion
    const env = crearEntorno(t, { permisosAgy: 'permisos.json', supervisor: { permisosEnVivo: true } });
    fs.writeFileSync(
      path.join(env.bloque, 'permisos.json'),
      JSON.stringify({ permissions: { allow: [`read_file(${env.bloque})`, 'command(git status)'] } }),
    );
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'responder', tipoCausa: 'orquestador', causa: 'aclarado', evidencia: ['criterios.md'], respuesta: 'Usa src/a.js.' }),
      ],
      agy: [
        {
          sessionId: 'conv-c10',
          turnos: [
            {
              permisos: [
                { toolCall: { toolCallId: 'p1', name: 'read_file', args: { Path: path.join(env.bloque, 'instruccion.md') } } },
                { toolCall: { toolCallId: 'p2', name: 'run_command', args: { CommandLine: 'git status' } } },
              ],
              texto: ['Necesito saber.\n', 'PREGUNTA AL SUPERVISOR\nDonde escribo?'],
              usage: { inputTokens: 100, outputTokens: 20, cachedReadTokens: 30, cachedWriteTokens: 0, thoughtTokens: 10, totalTokens: 160 },
              conversacionAgy: {
                id: 'conv-c10',
                pasos: [
                  { herramienta: 'read_file', argumentos: { Path: path.join(env.raiz, 'externo.txt') } },
                ],
              },
            },
          ],
        },
        {
          sessionId: 'conv-c10',
          turnos: [
            {
              escribir: { 'src/a.js': 'export const a = 1;\n' },
              texto: 'Hecho.',
              usage: { inputTokens: 50, outputTokens: 10, cachedReadTokens: 15, cachedWriteTokens: 0, thoughtTokens: 5, totalTokens: 80 },
              conversacionAgy: {
                id: 'conv-c10',
                pasos: [
                  { herramienta: 'read_file', argumentos: { Path: path.join(env.repo, 'src', 'base.js') } },
                ],
              },
            },
          ],
        },
        verifAgy(),
      ],
      extraEnv: { CICLO_TEMPORALES: '' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.conversaciones.implementador, 'conv-c10');
    assert.equal(r.resultado.consumo[0].tokensEntrada, 100);
    assert.equal(r.resultado.consumo[0].tokensCache, 30);
    assert.equal(r.resultado.consumo[0].tokensSalida, 20);
    assert.equal(r.resultado.accesosFuera.some((a) => a.detalle.includes('externo.txt')), true);
    assert.equal(
      r.acp.some((e) => e.tipo === 'rpc' && e.method === 'session/resume' && e.params?.sessionId === 'conv-c10'),
      true,
      `acp eventos: ${JSON.stringify(r.acp)}`,
    );
    assert.equal(r.resultado.supervisor.preguntas[0].respondio, 'supervisor');

    // Metricas suman el consumo del supervisor en evento permiso
    const met = recolectarMetricas(path.dirname(env.bloque));
    assert.ok(met.bloques[0].porModelo['supervisor claude:sonnet'].turnos >= 1);

    // 2) Cuota agotada (RESOURCE_EXHAUSTED en error JSON-RPC) -> SIN_CUOTA
    const envCuota = crearEntorno(t, { supervisor: { permisosEnVivo: true } });
    const rc = correr(envCuota, {
      claude: [supContinuar()],
      agy: [
        {
          // Sin `cuota` ni `quota` en el id: solo el texto del error puede delatarla.
          sessionId: 'conv-limite',
          turnos: [{ errorRpc: { code: 429, message: 'Internal error', data: 'RESOURCE_EXHAUSTED' } }],
        },
      ],
    });
    assert.equal(rc.status, 1, rc.stderr);
    assert.equal(rc.resultado.codigo, 'SIN_CUOTA');
  });

  test('C11: corte por tiempo cierra el puente y su agy sin procesos vivos y conserva lo decidido; linea rota no tumba', async (t) => {
    const env = crearEntorno(t, { supervisor: { permisosEnVivo: true } });
    const banderaAviso = path.join(env.raiz, 'aviso.flag');
    const archivoPid = path.join(env.raiz, 'hijo-acp.pid');

    const r = correr(env, {
      claude: [
        supContinuar(),
        supPermitir('lectura valida antes del corte'),
        pasoSup({ accion: 'cancelar', tipoCausa: 'contenido', causa: 'tiempo cancelado', evidencia: ['diff.txt'] }),
      ],
      agy: [
        {
          sessionId: 'conv-c11',
          lanzarHijoVivo: { archivoPid },
          colgarAlCerrar: true,
          turnos: [
            {
              permisos: [{ toolCall: { toolCallId: 'p1', name: 'run_command', args: { CommandLine: 'git status' } } }],
              avisarArchivo: banderaAviso,
              esperarArchivo: path.join(env.raiz, 'nunca-llega.flag'),
              esperarArchivoTimeoutMs: 30000,
            },
          ],
        },
      ],
      extraEnv: {
        CICLO_AVISO_TIEMPO_MS: '6000',
        CICLO_TIMEOUT_AGY_MS: '20000',
        CICLO_ACP_CIERRE_MS: '200',
      },
    });

    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'SUPERVISOR', r.stderr);
    assert.equal(r.resultado.supervisor.permisos.length, 1);
    assert.equal(r.resultado.supervisor.permisos[0].decision, 'permitir');
    assert.equal(r.resultado.supervisor.llamadas.some((l) => l.evento === 'permiso'), true);
    const pid = Number(fs.readFileSync(archivoPid, 'utf8').trim());
    assert.equal(procesoVivo(pid), false, `el hijo ${pid} quedo vivo`);

    // Cierre limpio del puente directo cuando agy acp se cuelga al cerrar stdin (Item 7)
    const escCuelgue = path.join(env.raiz, 'cuelgue.json');
    const pidCuelgue = path.join(env.raiz, 'cuelgue-hijo.pid');
    const pedCuelgue = path.join(env.raiz, 'pedido-cuelgue.json');
    fs.writeFileSync(
      escCuelgue,
      JSON.stringify([{ sessionId: 'conv-cuelgue', lanzarHijoVivo: { archivoPid: pidCuelgue }, colgarAlCerrar: true, turnos: [{ texto: 'ok' }] }]),
    );
    fs.writeFileSync(
      pedCuelgue,
      JSON.stringify({
        prompt: 'p',
        modelo: 'm',
        conversacion: null,
        repo: env.repo,
        allow: [],
        foto: { bloqueDir: env.bloque, bloque: env.bloqueNombre, rol: 'implementador', motor: 'agy', modelo: 'm', ronda: 0, timeoutMinutos: 60, extensiones: 0, inicioLogicoMs: Date.now() },
        supervisor: { modelo: 'sonnet', effort: 'medium' },
        registro: path.join(env.bloque, 'supervisor', 'permisos-cuelgue.jsonl'),
        argsRespaldo: [],
      }),
    );
    const puente = spawnSync(process.execPath, [RUTA_AGY_ACP, pedCuelgue], {
      cwd: env.repo,
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, CICLO_AGY: AGY_FALSO, ACP_FALSO_ESCENARIO: escCuelgue, CICLO_ACP_CIERRE_MS: '200' },
    });
    assert.equal(puente.status, 0, puente.stderr);
    const pidHijo = Number(fs.readFileSync(pidCuelgue, 'utf8').trim());
    assert.equal(procesoVivo(pidHijo), false, `el hijo ${pidHijo} quedo vivo tras cerrar el puente`);

    // Linea rota en permisos-*.jsonl se anota como falla sin tumbar el ciclo y detalle se recorta a 500
    const envRota = crearEntorno(t, { supervisor: { permisosEnVivo: true } });
    const cmdLargo = `git log -- ${'a/'.repeat(300)}b.txt`;
    const rRota = correr(envRota, {
      claude: [supContinuar(), supPermitir('comando largo permitido')],
      agy: [
        {
          sessionId: 'conv-rota',
          turnos: [
            {
              permisos: [{ toolCall: { toolCallId: 'p1', name: 'run_command', args: { CommandLine: cmdLargo } }, cortarAlNegar: false }],
              escribir: {
                [path.join(envRota.bloque, 'supervisor', 'permisos-r0-implementador.jsonl')]: '{roto\n{"sin":"campos"}\n',
                'src/a.js': 'export const a = 1;\n',
              },
              textoDespues: 'ok',
            },
          ],
        },
        verifAgy(),
      ],
    });
    assert.equal(rRota.status, 0, rRota.stderr);
    assert.equal(rRota.resultado.estado, 'APROBADO');
    assert.equal(rRota.resultado.supervisor.fallas.filter((f) => f.evento === 'permiso').length, 2);
    assert.equal(rRota.resultado.supervisor.permisos[0].detalle.length, 500);
  });
});

// ------------------------------------- C11: lectura del registro en ciclo.mjs

describe('C11: lectura del registro de permisos', () => {
  const preparar = (t) => {
    const env = crearEntorno(t, { supervisor: { permisosEnVivo: true } });
    return { env, registro: path.join(env.bloque, 'supervisor', 'permisos-r0-implementador.jsonl') };
  };
  const implementar = (turno) => ({
    sessionId: 'conv-registro',
    turnos: [{ ...turno, escribir: { 'src/a.js': 'export const a = 1;\n', ...turno.escribir }, texto: 'ok' }],
  });
  const fallasPermiso = (r) => r.resultado.supervisor.fallas.filter((f) => f.evento === 'permiso');

  test('el registro de un intento anterior se borra y sin registro no hay falla', (t) => {
    const { env, registro } = preparar(t);
    fs.mkdirSync(path.dirname(registro), { recursive: true });
    fs.writeFileSync(registro, '{"accion":"run_command","decision":"negar","quien":"regla","causa":"vieja"}\n', 'utf8');
    const r = correr(env, { claude: [supContinuar()], agy: [implementar({}), verifAgy()] });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(Object.hasOwn(r.resultado.supervisor, 'permisos'), false);
    assert.deepEqual(fallasPermiso(r), []);
  });

  test('cada linea incompleta es una falla y un detalle que no es texto queda vacio', (t) => {
    const { env, registro } = preparar(t);
    const completa = { accion: 'run_command', detalle: 7, decision: 'negar', quien: 'regla', causa: 'c' };
    const incompletas = ['accion', 'decision', 'quien', 'causa'].map((campo) => ({ ...completa, [campo]: undefined }));
    const lineas = [null, ...incompletas, completa].map((linea) => JSON.stringify(linea)).join('\n');
    const r = correr(env, {
      claude: [supContinuar()],
      agy: [implementar({ escribir: { [registro]: `${lineas}\n` } }), verifAgy()],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fallasPermiso(r).length, 5);
    assert.deepEqual(r.resultado.supervisor.permisos, [
      { turno: 'r0-implementador', accion: 'run_command', detalle: '', decision: 'negar', quien: 'regla', causa: 'c' },
    ]);
  });

  test('un registro que no se puede leer se anota como falla', (t) => {
    const { env, registro } = preparar(t);
    const r = correr(env, {
      claude: [supContinuar()],
      agy: [implementar({ escribir: { [path.join(registro, 'x')]: 'x' } }), verifAgy()],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(fallasPermiso(r)[0].motivo, /no se pudo leer el registro de permisos/);
  });

  test('audita cada sesion del supervisor, anota la accion aplicada y no repite la falla en cache', (t) => {
    const { env } = preparar(t);
    const pide = (id, CommandLine, extra) => permiso(id, CommandLine, extra);
    const r = correr(env, {
      claude: [
        supContinuar(),
        supPermitir('lectura valida'),
        pasoSup({ accion: 'permitir' }, { salida: { type: 'result', subtype: 'success', is_error: true, result: 'roto' } }),
      ],
      agy: [
        implementar({
          permisos: [
            pide('p1', 'git status', { options: [{ optionId: 'no', kind: 'reject_once' }] }),
            pide('p2', 'cat src/base.js'),
            pide('p3', 'cat src/base.js'),
          ],
        }),
        verifAgy(),
      ],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fallasPermiso(r).length, 1);
    const [llamada] = r.resultado.supervisor.llamadas.filter((l) => l.evento === 'permiso');
    assert.deepEqual([llamada.accion, llamada.accionAplicada], ['permitir', 'negar']);
    assert.ok(r.resultado.supervisor.sinAuditar.some((s) => s.foto.startsWith('permiso-r0-implementador-1')));
  });
});

// ------------------------------------------------ C12: documentacion

describe('C12: documentacion actualizada', () => {
  test('SKILL.md, referencia/agy.md, referencia/script.md, plantilla y esquema documentan permisosEnVivo', () => {
    const skill = fs.readFileSync(path.join(RAIZ_SKILL, 'SKILL.md'), 'utf8');
    assert.match(skill, /permisosEnVivo/);
    assert.match(skill, /agy acp/);

    const agyMd = fs.readFileSync(path.join(RAIZ_SKILL, 'referencia', 'agy.md'), 'utf8');
    for (const termino of ['permisosEnVivo', 'clasificarPeticion', 'agy acp', 'supervisor.permisos', 'permisos-<logBase>.jsonl', '5']) {
      assert.ok(agyMd.includes(termino), `falta ${termino} en agy.md`);
    }
    assert.match(agyMd, /lista global.*sigue valiendo|lista global de agy sigue valiendo/s);

    const scriptMd = fs.readFileSync(path.join(RAIZ_SKILL, 'referencia', 'script.md'), 'utf8');
    for (const termino of ['permisos-vivo.mjs', 'acp.mjs', 'permisosEnVivo', 'supervisor.permisos', 'permisos-<logBase>.jsonl', 'agy-acp.mjs']) {
      assert.ok(scriptMd.includes(termino), `falta ${termino} en script.md`);
    }

    const plantilla = fs.readFileSync(path.join(RAIZ_SKILL, 'plantillas', 'supervisor.md'), 'utf8');
    assert.match(plantilla, /- `permiso`:/);
    assert.match(plantilla, /`permitir`/);
    assert.match(plantilla, /`negar`/);

    const esquema = JSON.parse(fs.readFileSync(path.join(RAIZ_SKILL, 'esquemas', 'supervisor.json'), 'utf8'));
    assert.ok(esquema.properties.accion.enum.includes('permitir'));
    assert.ok(esquema.properties.accion.enum.includes('negar'));
  });
});

// ------------------------------ Correcciones de la revision: la lista fija

describe('lista fija recortada', () => {
  const preparar = (t) => {
    const env = crearEntorno(t);
    fs.writeFileSync(path.join(env.repo, 'src', 'a.js'), '1\n', 'utf8');
    fs.writeFileSync(path.join(env.repo, 'src', 'b.js'), '2\n', 'utf8');
    fs.writeFileSync(path.join(env.repo, 'dos palabras.txt'), 'x\n', 'utf8');
    const clasificar = (CommandLine, extra = {}, allow = []) =>
      clasificarPeticion({ toolCall: { name: 'run_command', args: { CommandLine, ...extra } }, allow, repo: env.repo });
    const todos = (decision, comandos) => {
      for (const cmd of comandos) {
        const res = clasificar(cmd);
        assert.equal(res.decision, decision, `${cmd} -> ${res.motivo}`);
      }
    };
    return { env, clasificar, todos };
  };

  test('cada programa, subcomando y opcion de la tabla llega al supervisor', (t) => {
    const { todos } = preparar(t);
    const banderasGit = {
      status: ['--short', '-s', '--branch', '-b', '--porcelain', '--long'],
      log: ['--oneline', '--stat', '--shortstat', '--numstat', '--name-only', '--name-status', '--graph', '--decorate', '--all', '--merges', '--no-merges', '--first-parent', '--reverse'],
      'ls-files': ['--cached', '-c', '--modified', '-m', '--deleted', '-d', '--others', '-o', '--exclude-standard', '--stage', '-s'],
      'ls-tree': ['-r', '-d', '-t', '-l', '--long', '--name-only', '--full-name'],
      'rev-parse': ['--short', '--abbrev-ref', '--verify', '--show-toplevel', '--is-inside-work-tree'],
      'rev-list': ['--count', '--all', '--merges', '--no-merges', '--first-parent', '--reverse'],
      'merge-base': ['--is-ancestor', '--all'],
      describe: ['--tags', '--always', '--long', '--all'],
    };
    for (const [sub, banderas] of Object.entries(banderasGit)) {
      todos('supervisor', [`git ${sub}`, ...banderas.map((bandera) => `git ${sub} ${bandera} HEAD`)]);
    }
    for (const [sub, conNumero] of Object.entries({ log: ['-n', '--max-count', '--skip'], 'rev-list': ['-n', '--max-count'], describe: ['--abbrev'] })) {
      for (const opcion of conNumero) {
        const pegado = opcion.startsWith('--') ? `${opcion}=5` : `${opcion}5`;
        todos('supervisor', [`git ${sub} ${opcion} 5 HEAD`, `git ${sub} ${pegado} HEAD`]);
      }
    }
    for (const programa of ['cat', 'nl', 'stat', 'sha256sum', 'file', 'wc', 'head', 'tail']) {
      todos('supervisor', [`${programa} src/a.js`, `${programa} src/a.js src/b.js`, `${programa} -- src/a.js`]);
    }
    todos(
      'supervisor',
      ['file -b', 'file --brief', 'wc -l', 'wc -w', 'wc -c', 'wc -m', 'head -5', 'tail -5', 'head -n 5', 'head -n5', 'head -c 5', 'head -c5', 'tail -n 5', 'tail -n5', 'tail -c 5', 'tail -c5', 'head -123456789', 'head -n 123456789', 'tail -n123456789'].map(
        (inicio) => `${inicio} src/a.js`,
      ),
    );
    todos('supervisor', ['pwd', 'git log -n999999999', 'git log --max-count=999999999', 'git log --skip 999999999']);
  });

  test('lo que no esta en la tabla se niega, con o sin archivo', (t) => {
    const { todos } = preparar(t);
    todos('negar', [
      'git diff',
      'git show HEAD',
      'git blame src/a.js',
      'git grep a',
      'git cat-file -p HEAD',
      'rg a src/a.js',
      'ls',
      'ls src',
      'Get-Content src/a.js',
      'Get-ChildItem',
      'Select-String x src/a.js',
      'Test-Path src/a.js',
      'Get-Item src/a.js',
      'Get-FileHash src/a.js',
      // opciones que salieron o que nunca entraron
      'git status -u',
      'git status --untracked-files',
      'git status --ignored',
      'git status -v',
      'git status --porcelain=v1',
      'git log -p',
      'git log -n 1 -p',
      'git log --patch',
      'git log --format a',
      'git log --since 2',
      'git log -5',
      'git log -U3',
      'git log --oneline=1',
      'git ls-files -i',
      'git ls-tree -z HEAD',
      'git rev-parse --short=7 HEAD',
      'git rev-parse --all',
      'git rev-list --objects HEAD',
      'git rev-list --skip 1 HEAD',
      'git merge-base --fork-point HEAD',
      'git describe --dirty',
      'cat -n src/a.js',
      'nl -b a src/a.js',
      'stat -L src/a.js',
      'sha256sum -b src/a.js',
      'file -L src/a.js',
      'wc -L src/a.js',
      'wc -5 src/a.js',
      'cat -5 src/a.js',
      'head --lines 5 src/a.js',
      'head -q src/a.js',
      'tail -f src/a.js',
      'pwd -P',
    ]);
  });

  test('el valor de una opcion con numero es de 1 a 9 cifras', (t) => {
    const { todos } = preparar(t);
    todos('negar', [
      'git log -n',
      'git log --max-count',
      'git log --max-count=',
      'git log -n=5',
      'git log --skip5',
      'git log -n x',
      'git log -n -5',
      'git log --max-count=x',
      'git log --max-count=5x',
      'git log -n5x',
      'git log --x-n5',
      'git log --x=5',
      'git log --oneline=5',
      'git describe --abbrev=',
      'git log -n 1234567890',
      'git log -n1234567890',
      'git log --max-count=1234567890',
      'head -1234567890 src/a.js',
      'head -n 1234567890 src/a.js',
      'head -n src/a.js',
      'head -n -5 src/a.js',
      'tail -c x src/a.js',
    ]);
  });

  test('caracteres: ni dos puntos, comas ni iguales; ~ ^ @ solo en git y no al comienzo', (t) => {
    const { env, todos } = preparar(t);
    for (const nombre of ['a~b', 'a^b', 'a@b', 'a+b', 'a=b', 'a b']) {
      fs.writeFileSync(path.join(env.repo, nombre), 'x', 'utf8');
    }
    todos('supervisor', ['git log a~1', 'git log b^', 'git log c@d', 'git log e+f', 'cat a+b', 'cat "a b"']);
    todos('negar', [
      'git log ~x',
      'git log @x',
      'git log a:b',
      'git log a,b',
      'git log a=b',
      'git log "a=b"',
      'git log " "',
      'cat a~b',
      'cat a^b',
      'cat a@b',
      'cat a=b',
      'cat "a=b"',
    ]);
  });

  test('cat y los demas solo leen archivos que existen, dentro del repositorio y nombrados uno por uno', (t) => {
    const { env, todos } = preparar(t);
    for (const programa of ['cat', 'nl', 'stat', 'sha256sum', 'file', 'wc', 'head', 'tail']) {
      todos('negar', [programa, `${programa} src`, `${programa} .`, `${programa} noexiste.txt`, `${programa} src/a.js src`, `${programa} src/a.js noexiste`]);
    }
    todos('negar', ['wc -l', 'head -n 5', 'cat --', 'pwd src', 'pwd -- src/a.js']);
    // Un enlace interno a un archivo normal vale; a `.env`, no.
    fs.writeFileSync(path.join(env.repo, '.env'), 'CLAVE=1\n', 'utf8');
    if (intentarCrearEnlaceArchivo(path.join(env.repo, 'src', 'a.js'), path.join(env.repo, 'bueno'))) {
      todos('supervisor', ['cat bueno']);
      intentarCrearEnlaceArchivo(path.join(env.repo, '.env'), path.join(env.repo, 'malo'));
      todos('negar', ['cat malo']);
    }
  });

  test('nada que muestre lo que no se nombra, salga del repositorio o sea sensible', (t) => {
    const { env, todos } = preparar(t);
    const en = (...partes) => path.join(env.repo, ...partes);
    fs.mkdirSync(en('secrets'));
    fs.mkdirSync(en('certs'));
    for (const nombre of ['secrets/clave.txt', 'certs/privada.key', '.env', '.env.production', 'src/.env']) {
      fs.writeFileSync(en(nombre), 'CLAVE=1\n', 'utf8');
    }
    git(env.repo, ['add', '-A', '-f']);
    git(env.repo, ['commit', '-m', 'secretos']);
    fs.mkdirSync(path.join(env.raiz, 'fuera'));
    crearJunction(path.join(env.raiz, 'fuera'), en('enlace'));
    intentarCrearEnlaceArchivo(en('.env'), en('src', 'enlace.txt'));
    todos('negar', [
      'rg .',
      'rg a',
      'rg --passthrough a .',
      'git grep .',
      'git show HEAD',
      'git diff',
      'git log -p',
      'git log -n 1 -p',
      'git blame a',
      'git show :0:enlace',
      'git diff ::enlace',
      'git log -L :x:ENV~1',
      'Get-Content -Path src -Filter enlace.txt',
      'Get-Content -Path src -Filter ENV~1',
      'Get-ChildItem -Recurse -Hidden',
      'cat src',
      'cat .',
      'cat enlace',
      'wc -l',
      'cat noexiste.txt',
      'cat a,b',
      'cat ENV~1',
      'cat src/enlace.txt',
      'cat secrets/clave.txt',
      'cat certs/privada.key',
      'cat .env.production',
      'cat src/.env',
    ]);
  });

  test('siguen llegando al supervisor los comandos de lectura de siempre', (t) => {
    const { todos } = preparar(t);
    todos('supervisor', [
      'git rev-list --count HEAD',
      'git log --oneline -n 5 -- src/a.js',
      'git log --stat main..HEAD',
      'git ls-tree -r --name-only HEAD',
      'cat src/a.js',
      'head -n 5 src/a.js',
      'tail -5 src/a.js',
      'wc -l src/a.js src/b.js',
      'cat "dos palabras.txt"',
    ]);
  });

  test('el sandbox y la carpeta se niegan antes de mirar la lista del bloque', (t) => {
    const { env, clasificar } = preparar(t);
    const allow = ['command(npm test)'];
    fs.mkdirSync(path.join(env.raiz, 'fuera'));
    fs.mkdirSync(path.join(env.repo, 'secrets'));
    crearJunction(path.join(env.raiz, 'fuera'), path.join(env.repo, 'sale'));
    crearJunction(path.join(env.raiz, 'no-existe'), path.join(env.repo, 'roto'));
    const resultado = (extra) => {
      const res = clasificar('npm test', extra, allow);
      return [res.decision, res.motivo];
    };

    for (const BypassSandbox of [true, 'true', 'false', 1, 0, '', {}]) {
      assert.deepEqual(resultado({ BypassSandbox }), ['negar', 'pide correr fuera del sandbox'], JSON.stringify(BypassSandbox));
    }
    for (const BypassSandbox of [false, null, undefined]) {
      assert.equal(resultado({ BypassSandbox })[0], 'permitir', String(BypassSandbox));
    }
    assert.deepEqual(clasificar('git status', { BypassSandbox: true }).motivo, 'pide correr fuera del sandbox');

    const fueraDelRepo = ['..', 'src/..', 'sale', env.raiz, path.join(env.raiz, 'fuera'), 'roto/x', 5, 0, false, true, {}, ['src']];
    if (process.platform === 'win32') fueraDelRepo.push('D:x', `${path.parse(env.repo).root.slice(0, 2)}src`);
    for (const Cwd of fueraDelRepo) {
      assert.deepEqual(resultado({ Cwd }), ['negar', 'carpeta fuera del repositorio'], JSON.stringify(Cwd));
    }
    for (const Cwd of [undefined, null, '', '.', 'src', path.join(env.repo, 'src'), env.repo, 'aun-no-existe', 'secrets']) {
      assert.equal(clasificar('npm test', { Cwd }, allow).decision, 'permitir', String(Cwd));
    }
    // Sin repositorio no hay carpeta que entender; sin `Cwd`, la lista vale como antes.
    const sinRepo = (Cwd) =>
      clasificarPeticion({ toolCall: { name: 'run_command', args: { CommandLine: 'npm test', Cwd } }, allow }).decision;
    assert.equal(sinRepo('src'), 'negar');
    assert.equal(sinRepo(undefined), 'permitir');
    assert.equal(sinRepo(''), 'permitir');

    // Un repositorio vacio o que no se puede resolver niega el `Cwd`, sin lanzar.
    const conRepo = (repo, Cwd) =>
      clasificarPeticion({ toolCall: { name: 'run_command', args: { CommandLine: 'npm test', Cwd } }, allow, repo }).motivo;
    assert.equal(conRepo('', 'src'), 'carpeta fuera del repositorio');
    assert.equal(conRepo(path.join(env.repo, 'roto', 'x'), env.repo), 'carpeta fuera del repositorio');
  });

  test('el sandbox y la carpeta solo se miran en run_command', (t) => {
    const { env } = preparar(t);
    const res = clasificarPeticion({
      toolCall: { name: 'read_file', args: { Path: 'src/a.js', Cwd: '..', BypassSandbox: true } },
      allow: [`read_file(${env.repo})`],
      repo: env.repo,
    });
    assert.equal(res.decision, 'permitir', res.motivo);
  });

  test('un guion solo con punto se niega; el guion en medio o el doble no', (t) => {
    const { env, todos } = preparar(t);
    for (const nombre of ['-x.y', '-a.env', '--x.y', 'mi-archivo.js']) {
      fs.writeFileSync(path.join(env.repo, nombre), 'x', 'utf8');
    }
    todos('negar', ['cat -- -x.y', 'cat -- -a.env', 'git log -- -a.env', 'git log -- -x.y']);
    todos('supervisor', ['cat mi-archivo.js', 'cat -- --x.y']);
  });

  test('guion bajo y barra invertida valen; las opciones entre comillas y un segundo -- no', (t) => {
    const { env, todos } = preparar(t);
    for (const nombre of [path.join('src', 'a_b.js'), 'src\\a.js']) {
      fs.writeFileSync(path.join(env.repo, nombre), 'x', 'utf8');
    }
    todos('supervisor', ['cat src/a_b.js', 'cat src\\a.js']);
    todos('negar', ['git status "--short"', 'cat -- src/a.js --']);
  });

  test('una ruta que empieza en la raiz o sube con .. se niega aunque caiga dentro del repositorio', (t) => {
    const { env, todos } = preparar(t);
    // La ruta larga, sin `~` de nombres cortos, y sin la unidad de Windows.
    const desdeRaiz = path.join(fs.realpathSync.native(env.repo), 'src', 'a.js').replace(/^[A-Za-z]:/, '');
    for (const ruta of [desdeRaiz.replace(/\\/g, '/'), desdeRaiz.replace(/\//g, '\\')]) {
      todos('negar', [`cat "${ruta}"`, `git log "${ruta}"`]);
    }
    todos('negar', ['cat src/../src/a.js', 'git log src/../src/a.js']);
  });
});

// ------------------------------ Correcciones de la revision: el puente

/** Corre el puente en el proceso con un supervisor a medida. */
async function correrCon(t, pasos, supervisor, cambios = {}) {
  const puente = prepararPuente(t, pasos);
  Object.assign(puente.pedido, cambios);
  const restaurar = conVariables(t, puente.variables);
  const consultas = [];
  const res = await correrPuenteAcp(puente.pedido, {
    armarFotoPermiso,
    ejecutarSupervisor: async (datos) => {
      consultas.push(datos.fotoDir);
      return supervisor(consultas.length, puente);
    },
  });
  restaurar();
  const eventos = jsonl(`${puente.esc}.acp.jsonl`);
  return {
    ...puente,
    res,
    consultas,
    eventos,
    registro: jsonl(puente.pedido.registro),
    sueltas: eventos.filter((e) => e.tipo === 'respuesta_suelta').map((e) => [e.resp.id, e.resp.result.outcome.outcome]),
    opciones: eventos.filter((e) => e.tipo === 'permiso').map((e) => e.respuesta.result.outcome.optionId ?? 'cancelled'),
    prompts: eventos.filter((e) => e.tipo === 'session/prompt').map((e) => e.prompt),
  };
}

const suelta = (id, CommandLine) => ({
  jsonrpc: '2.0',
  id,
  method: 'session/request_permission',
  params: {
    sessionId: 'c',
    toolCall: { toolCallId: id, name: 'run_command', args: { CommandLine } },
    options: [
      { optionId: 'allow', kind: 'allow_once' },
      { optionId: 'deny', kind: 'reject_once' },
    ],
  },
});

const pausa = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Espera a que aparezca `ruta`. */
async function esperarRuta(ruta) {
  const limite = Date.now() + 30000;
  while (!fs.existsSync(ruta) && Date.now() < limite) await pausa(20);
}

describe('peticiones fuera de turno', () => {
  test('antes del prompt, con un paso previo que despues falla', async (t) => {
    const r = await correrCon(
      t,
      [{ alPedir: { 'session/set_model': [suelta('s1', 'git status')] }, fallarEn: 'session/set_model' }, respaldoOk],
      () => veredicto('permitir'),
    );
    assert.equal(r.res.respaldo, true);
    assert.equal(r.consultas.length, 0);
    assert.deepEqual(r.registro.map((l) => l.decision), ['respaldo']);
    assert.deepEqual(r.sueltas, [['s1', 'cancelled']]);
  });

  test('en el mismo volcado que la respuesta del prompt, antes o despues de ella', async (t) => {
    const r = await correrCon(
      t,
      [
        {
          turnos: [
            {
              texto: 'ya entregado',
              antesDeRespuesta: [suelta('a1', 'git status')],
              trasRespuesta: [suelta('a2', 'git status'), suelta('a3', 'npm test'), suelta('a4', 'x;1')],
            },
          ],
        },
      ],
      () => veredicto('permitir'),
      { allow: ['command(npm test)'] },
    );
    assert.equal(r.consultas.length, 0);
    assert.deepEqual(r.registro, []);
    assert.equal(r.prompts.length, 1);
    assert.equal(r.res.salida.response, 'ya entregado');
    assert.deepEqual(r.sueltas, ['a1', 'a2', 'a3', 'a4'].map((id) => [id, 'cancelled']));
  });

  test('durante el cierre', async (t) => {
    const r = await correrCon(t, [{ alCerrar: [suelta('c1', 'git status'), suelta('c2', 'x;1')], turnos: [{ texto: 'ok' }] }], () =>
      veredicto('permitir'),
    );
    assert.equal(r.res.salida.status, 'SUCCESS');
    assert.equal(r.consultas.length, 0);
    assert.deepEqual(r.registro, []);
    assert.equal(r.prompts.length, 1);
  });

  test('con agy muerto: ni la que se decidia ni las que hacian cola', async (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'permisos-cola-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const archivoPid = path.join(raiz, 'pid');
    const bandera = path.join(raiz, 'consultado');
    const turno = {
      escribirPid: archivoPid,
      lineasSueltas: [suelta('m1', 'git status'), suelta('m2', 'cat src/base.js'), suelta('m3', 'x;1')],
      esperarArchivo: bandera,
      morir: true,
    };
    const r = await correrCon(t, [{ turnos: [turno] }], async () => {
      fs.writeFileSync(bandera, 'si', 'utf8');
      await esperarRuta(archivoPid);
      const pid = Number(fs.readFileSync(archivoPid, 'utf8'));
      const limite = Date.now() + 30000;
      while (!terminoProceso(pid) && Date.now() < limite) await pausa(20);
      await pausa(300);
      return veredicto('permitir');
    });
    assert.equal(r.res.salida.status, 'ERROR');
    assert.equal(r.consultas.length, 1);
    assert.deepEqual(r.registro, []);
  });

  // Cada senal de que agy murio basta por si sola; se provocan sobre el proceso real.
  test('con el stdin roto o el proceso ya terminado no se anota lo decidido', async (t) => {
    const spawnReal = childProcess.spawn;
    let hijo = null;
    let cerrado = null;
    t.mock.method(childProcess, 'spawn', (...args) => {
      const creado = spawnReal(...args);
      if (args[1]?.includes('acp')) {
        hijo = creado;
        cerrado = new Promise((resolve) => creado.once('close', resolve));
      }
      return creado;
    });
    syncBuiltinESMExports();
    t.after(() => {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    });

    const matar = {
      stdin: () => hijo.stdin.emit('error', new Error('EPIPE')),
      codigo: () => {
        hijo.exitCode = 1;
      },
      senal: () => {
        hijo.signalCode = 'SIGKILL';
      },
    };
    for (const [nombre, provocar] of Object.entries(matar)) {
      const r = await correrCon(
        t,
        [{ turnos: [{ permisos: [permiso('p1', 'git status')], texto: 'fin' }] }],
        () => {
          provocar();
          return veredicto('permitir');
        },
        { allow: [] },
      );
      // El puente creyo muerto a un agy vivo: se espera a que salga antes de borrar su carpeta.
      await cerrado;
      assert.equal(r.consultas.length, 1, nombre);
      assert.deepEqual(r.registro, [], nombre);
    }
  });
});

describe('revalidar, cache, preguntas, respaldo y uso', () => {
  test('si atender la peticion lanza, se contesta cancelled', async (t) => {
    // `String()` de este valor lanza.
    const rara = { toolCall: { toolCallId: 'p1', name: 'search_web', args: { query: { toString: null, valueOf: null } } } };
    const r = await correrCon(t, [{ turnos: [{ permisos: [{ ...rara, cortarAlNegar: false }], texto: 'fin' }] }], () =>
      veredicto('permitir'),
    );
    assert.deepEqual(r.opciones, ['cancelled']);
    assert.equal(r.res.salida.status, 'SUCCESS');
    assert.deepEqual(r.registro, []);
  });

  /** Cambia `src` por un enlace a una carpeta de fuera con su propio `base.js`. */
  const sacarSrc = (env) => {
    const fuera = path.join(env.raiz, 'fuera');
    fs.mkdirSync(fuera);
    fs.writeFileSync(path.join(fuera, 'base.js'), 'secreto\n', 'utf8');
    fs.rmSync(path.join(env.repo, 'src'), { recursive: true, force: true });
    crearJunction(fuera, path.join(env.repo, 'src'));
  };

  test('si la ruta deja de valer mientras decide el supervisor, se niega aunque permita', async (t) => {
    const r = await correrCon(t, [{ turnos: [{ permisos: [permiso('p1', 'cat src/base.js')], texto: 'fin' }] }], (n, { env }) => {
      sacarSrc(env);
      return veredicto('permitir');
    });
    assert.deepEqual(r.opciones, ['deny']);
    assert.deepEqual(
      [r.registro[0].decision, r.registro[0].quien, r.registro[0].causa],
      ['negar', 'regla', 'comando fuera de la lista fija'],
    );
    assert.equal(r.registro[0].veredicto.accion, 'permitir');
  });

  test('una negacion del supervisor sigue siendo suya aunque la ruta ya no valga', async (t) => {
    const r = await correrCon(t, [{ turnos: [{ permisos: [permiso('p1', 'cat src/base.js')], texto: 'fin' }] }], (n, { env }) => {
      sacarSrc(env);
      return veredicto('negar', 'no hace falta');
    });
    assert.deepEqual([r.registro[0].quien, r.registro[0].causa], ['supervisor', 'no hace falta']);
  });

  test('una decision guardada tampoco vale si la ruta ya no vale', async (t) => {
    const r = await correrCon(
      t,
      [{ turnos: [{ permisos: [permiso('p1', 'cat src/base.js'), permiso('p2', 'pwd'), permiso('p3', 'cat src/base.js')], texto: 'fin' }] }],
      (n, { env }) => {
        if (n === 2) sacarSrc(env);
        return veredicto('permitir');
      },
    );
    assert.equal(r.consultas.length, 2);
    assert.deepEqual(r.opciones, ['allow', 'allow', 'deny']);
    assert.deepEqual([r.registro[2].decision, r.registro[2].quien], ['negar', 'regla']);
  });

  test('el mismo comando en otra carpeta se consulta de nuevo; en la misma, no', async (t) => {
    const env = { carpetas: [undefined, '.', 'src', null, 'src/'] };
    const puenteRepo = (Cwd, i) => {
      const pedido = permiso(`p${i}`, 'git status');
      if (Cwd !== undefined) pedido.toolCall.args.Cwd = Cwd;
      return pedido;
    };
    const r = await correrCon(t, [{ turnos: [{ permisos: env.carpetas.map(puenteRepo), texto: 'fin' }] }], () => veredicto('permitir'));
    assert.equal(r.consultas.length, 2);
    assert.deepEqual(
      r.registro.map((l) => l.cacheado === true),
      [false, true, false, true, true],
    );
  });

  test('la continuacion ofrece preguntar solo si el pedido lo admite', async (t) => {
    const pasos = [{ turnos: [{ permisos: [permiso('p1', 'x;1')] }, { texto: 'fin' }] }];
    const linea =
      '[MODO EJECUTOR] El supervisor nego esta accion: run_command x;1. No la intentes de otra forma. Sigue con lo demas y termina la tarea.';
    for (const [admitePreguntas, esperado] of [
      [true, `${linea}\n\n${TEXTO_PREGUNTAR}`],
      [false, linea],
      [undefined, linea],
      ['true', linea],
    ]) {
      const r = await correrCon(t, pasos, () => veredicto('permitir'), { admitePreguntas });
      assert.equal(r.prompts[1], esperado, String(admitePreguntas));
    }
  });

  test('un error sincrono de spawn en el respaldo deja su mensaje en stderr', async (t) => {
    const r = await correrCon(t, [{ fallarEn: 'initialize' }], () => veredicto('permitir'), { argsRespaldo: ['-p', 'a\0b'] });
    assert.deepEqual([r.res.respaldo, r.res.exitCode, r.res.stdout], [true, 1, '']);
    assert.match(r.res.stderr, /^no se pudo ejecutar agy: .*null bytes/s);
  });

  test('sin usage en ningun prompt la salida no lo lleva; con uno basta', async (t) => {
    const sin = await correrCon(t, [{ turnos: [{ texto: 'fin', sinUsage: true }] }], () => veredicto('permitir'));
    assert.equal(sin.res.salida.status, 'SUCCESS');
    assert.equal(Object.hasOwn(sin.res.salida, 'usage'), false);

    const uno = await correrCon(
      t,
      [{ turnos: [{ permisos: [permiso('p1', 'x;1')] }, { texto: 'fin', sinUsage: true }] }],
      () => veredicto('permitir'),
    );
    assert.equal(uno.res.salida.usage.total_tokens, 18);
  });

  test('el detalle del registro se recorta a 500 caracteres', async (t) => {
    const r = await correrCon(t, [{ turnos: [{ permisos: [permiso('p1', 'x'.repeat(500)), permiso('p2', `${'x'.repeat(500)}y`)], texto: 'fin' }] }], () =>
      veredicto('permitir'),
    );
    assert.deepEqual(
      r.registro.map((l) => l.detalle),
      ['x'.repeat(500), 'x'.repeat(500)],
    );
  });

  test('de stderr se guardan los ultimos 32 000 caracteres', async (t) => {
    for (const [largo, empieza] of [
      [32000, 'A'],
      [32001, 'x'],
    ]) {
      const stderr = `A${'x'.repeat(largo - 1)}`;
      const r = await correrCon(t, [{ turnos: [{ morir: true, stderr }] }], () => veredicto('permitir'));
      assert.equal(r.res.stderr.length, 32000);
      assert.equal(r.res.stderr[0], empieza, String(largo));
    }
  });

  test('la foto lleva las ultimas 30 llamadas de la sesion', async (t) => {
    for (const [previas, primera] of [
      [29, 'c0'],
      [30, 'c1'],
    ]) {
      const lineasSueltas = Array.from({ length: previas }, (_, i) => ({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId: 'c', update: { sessionUpdate: 'tool_call', toolCallId: `c${i}`, name: 'read', args: { Path: `c${i}` } } },
      }));
      let llamadas;
      const puente = prepararPuente(t, [{ turnos: [{ lineasSueltas, permisos: [permiso('p1', 'git status')], texto: 'fin' }] }]);
      const restaurar = conVariables(t, puente.variables);
      await correrPuenteAcp(puente.pedido, {
        armarFotoPermiso: (datos) => {
          llamadas = datos.lecturaLlamadas.llamadas;
          return armarFotoPermiso(datos);
        },
        ejecutarSupervisor: async () => veredicto('permitir'),
      });
      restaurar();
      assert.equal(llamadas.length, 30);
      assert.equal(llamadas[0].detalle, primera);
      assert.equal(llamadas[29].detalle, 'git status');
    }
  });
});

// ------------------------------ Correcciones de la revision: fotos y configuracion

describe('fotos y configuracion', () => {
  const datosFoto = (env) => ({
    bloqueDir: env.bloque,
    bloque: env.bloqueNombre,
    repo: env.repo,
    rol: 'implementador',
    motor: 'agy',
    modelo: 'm',
    ronda: 0,
    revision: 1,
    minutosTranscurridos: 0,
    timeoutMinutos: 60,
    extensiones: 0,
    accion: 'run_command',
    detalle: 'git status',
    prompt: 'p',
    lecturaLlamadas: { disponible: true, llamadas: [] },
  });

  test('un archivo opcional que es una carpeta se deja fuera de la foto', (t) => {
    const env = crearEntorno(t);
    fs.mkdirSync(path.join(env.bloque, 'aclaraciones.md'));
    const { fotoDir } = armarFotoPermiso(datosFoto(env));
    assert.equal(validarFoto(fotoDir).ok, true);
    assert.equal(fs.existsSync(path.join(fotoDir, 'aclaraciones.md')), false);

    fs.rmSync(path.join(env.bloque, 'aclaraciones.md'), { recursive: true });
    fs.writeFileSync(path.join(env.bloque, 'aclaraciones.md'), 'dicho', 'utf8');
    const otra = armarFotoPermiso(datosFoto(env));
    assert.equal(fs.readFileSync(path.join(otra.fotoDir, 'aclaraciones.md'), 'utf8'), 'dicho');
  });

  test('una recarga rechaza toolPermission segun el supervisor vigente, no el nuevo', (t) => {
    for (const [vigente, nuevo, ok] of [
      [{ permisosEnVivo: true }, {}, false],
      [{}, { permisosEnVivo: true }, true],
    ]) {
      const env = crearEntorno(t, { supervisor: vigente });
      const { config } = validarYLeerConfiguracion(env.bloque, env.bloqueNombre);
      fs.writeFileSync(
        path.join(env.bloque, 'permisos.json'),
        JSON.stringify({ toolPermission: 'strict', permissions: { allow: ['command(git status)'] } }),
      );
      const rutaCiclo = path.join(env.bloque, 'ciclo.json');
      const ciclo = JSON.parse(fs.readFileSync(rutaCiclo, 'utf8'));
      fs.writeFileSync(rutaCiclo, JSON.stringify({ ...ciclo, supervisor: nuevo, permisosAgy: 'permisos.json' }));
      const recarga = recargarEncargo(config, env.bloque, env.bloqueNombre);
      assert.equal(recarga.ok, ok, recarga.motivo);
      if (!ok) assert.match(recarga.motivo, /toolPermission/);
    }
  });

  const supRelanzar = () =>
    pasoSup({ accion: 'relanzar', tipoCausa: 'agente', causa: 'no insistas', evidencia: ['foto.json'], mensajeAgente: 'sigue sin escribir' });
  const negada = (id) => ({ toolCall: { toolCallId: id, name: 'write_file', args: { Path: id } } });
  const fotoNegacion = (env, nombre) =>
    JSON.parse(fs.readFileSync(path.join(env.bloque, 'supervisor', nombre, 'foto.json'), 'utf8')).detalleEvento;

  test('sin mas preguntas no se ofrece preguntar, tampoco al relanzar; las fotos del primer intento quedan', (t) => {
    const env = crearEntorno(t, { supervisor: { permisosEnVivo: true } });
    const pregunta = (texto) => ({
      sessionId: 'conv-q',
      turnos: [{ texto: `PREGUNTA AL SUPERVISOR\n${texto}` }],
    });
    const lectura = { toolCall: { toolCallId: 'g1', name: 'run_command', args: { CommandLine: 'git status' } } };
    const supResponder = () =>
      pasoSup({ accion: 'responder', tipoCausa: 'ninguna', causa: 'claro', evidencia: ['instruccion.md'], respuesta: 'si' });
    const r = correr(env, {
      claude: [
        supContinuar(),
        supResponder(),
        supResponder(),
        supResponder(),
        supPermitir('primer intento'),
        supRelanzar(),
        supPermitir('relanzado'),
      ],
      agy: [
        // El primer turno si ofrece preguntar tras una negacion.
        { sessionId: 'conv-q', turnos: [{ permisos: [negada('n0')] }, { texto: 'PREGUNTA AL SUPERVISOR\nP1' }] },
        pregunta('P2'),
        pregunta('P3'),
        pregunta('P4'),
        { sessionId: 'conv-q', turnos: [{ permisos: [lectura, negada('n1')] }] },
        { sessionId: 'conv-q', turnos: [{ permisos: [lectura, negada('n2')] }, { texto: 'fin', escribir: { 'src/a.js': 'a' } }] },
        verifAgy(),
      ],
    });
    assert.equal(r.status, 0, r.stderr);
    const prompts = r.acp.filter((e) => e.tipo === 'session/prompt').map((e) => e.prompt);
    const continuaciones = prompts.filter((p) => p.startsWith('[MODO EJECUTOR] El supervisor nego esta accion'));
    assert.equal(continuaciones.length, 7);
    assert.equal(continuaciones[0].endsWith(TEXTO_PREGUNTAR), true);
    assert.deepEqual(
      continuaciones.slice(1).filter((p) => p.includes('PREGUNTA AL SUPERVISOR')),
      [],
    );

    const carpeta = (nombre) => path.join(env.bloque, 'supervisor', nombre);
    assert.equal(fs.existsSync(carpeta('permiso-r0-implementador-respuesta-4-1')), true);
    assert.equal(fs.existsSync(carpeta('permiso-r0-implementador-respuesta-4-relanzado-1')), true);

    const detalle = fotoNegacion(env, 'negacion-r0-implementador-respuesta-4-1');
    assert.ok(detalle.includes('Por agy acp, el turno siguio 5 veces tras negar y se agoto.'));
    assert.equal(detalle.includes('En -p'), false);
  });

  test('tras caer a agy -p, la foto de la negacion dice lo de -p', (t) => {
    const env = crearEntorno(t, { supervisor: { permisosEnVivo: true } });
    const r = correr(env, {
      claude: [supContinuar(), pasoSup({ accion: 'avisar', tipoCausa: 'agente', causa: 'negado', evidencia: ['foto.json'] })],
      agy: [
        { fallarEn: 'initialize' },
        { salida: { conversation_id: 'conv-resp', status: 'SUCCESS', denied_actions: [{ display_name: 'npm test', action: 'command' }] } },
      ],
    });
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO', r.stderr);
    const detalle = fotoNegacion(env, 'negacion-r0-implementador-1');
    assert.ok(detalle.includes('En -p, agy cancela el turno entero al negar.'));
    assert.equal(detalle.includes('Por agy acp'), false);
  });

  test('un veredicto anulado por una regla cuenta como llamada del supervisor', (t) => {
    const env = crearEntorno(t, { supervisor: { permisosEnVivo: true } });
    const registro = path.join(env.bloque, 'supervisor', 'permisos-r0-implementador.jsonl');
    const entrada = {
      accion: 'run_command',
      detalle: 'cat src/base.js',
      decision: 'negar',
      quien: 'regla',
      causa: 'comando fuera de la lista fija',
      veredicto: { accion: 'permitir', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['foto.json'] },
    };
    const r = correr(env, {
      claude: [supContinuar()],
      agy: [
        {
          sessionId: 'conv-anulada',
          turnos: [{ escribir: { [registro]: `${JSON.stringify(entrada)}\n`, 'src/a.js': 'a' }, texto: 'ok' }],
        },
        verifAgy(),
      ],
    });
    assert.equal(r.status, 0, r.stderr);
    const [llamada] = r.resultado.supervisor.llamadas.filter((l) => l.evento === 'permiso');
    assert.deepEqual([llamada.accion, llamada.accionAplicada], ['permitir', 'negar']);
  });
});
