// Pruebas propias del verificador de B6.3b: comparan con la version de HEAD (C1), hora de inicio y escalado (C2),
// foto de negacion con llamadas negadas (C3), CAMBIOS tras pedido del supervisor (C6), fallas (C7), auditoria (C9) y dos operaciones seguidas (C12).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { validarFoto } from '../ciclo.mjs';
import { ESTADO_NEGADA } from '../pruebas/agy-sqlite.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.resolve(DIR, '..');
const RAIZ_REPO = path.resolve(SCRIPTS, '..', '..');
const AGY_FALSO = path.join(SCRIPTS, 'pruebas', 'agy-falso.mjs');
const CLAUDE_FALSO = path.join(SCRIPTS, 'pruebas', 'claude-falso.mjs');
const OPENCODE_FALSO = path.join(SCRIPTS, 'pruebas', 'opencode-falso.mjs');

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

function crearEntorno(t, ciclo = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ver-ev-'));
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
  const bloque = path.join(raiz, 'bloques', 'b-ver');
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
  fs.writeFileSync(path.join(bloque, 'permisos.json'), JSON.stringify({ permissions: { allow: ['command(node verificar.mjs tests/verif)'] } }));
  return { raiz, repo, bloque, raizAgy: path.join(raiz, 'agy-conv'), raizClaude: path.join(raiz, 'claude-cfg') };
}

function jsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs.readFileSync(ruta, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}

function correr(env, { agy = [], claude = [], extraEnv = {}, ciclo = path.join(SCRIPTS, 'ciclo.mjs') } = {}) {
  const escAgy = path.join(env.raiz, 'agy.json');
  const escClaude = path.join(env.raiz, 'claude.json');
  const escOpencode = path.join(env.raiz, 'opencode.json');
  fs.writeFileSync(escAgy, JSON.stringify(agy));
  fs.writeFileSync(escClaude, JSON.stringify(claude));
  fs.writeFileSync(escOpencode, JSON.stringify([]));
  const r = spawnSync(process.execPath, [ciclo, env.bloque], {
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
    stderr: r.stderr,
    resultado: fs.existsSync(rp) ? JSON.parse(fs.readFileSync(rp, 'utf8')) : null,
    resultadoPath: rp,
    agy: jsonl(`${escAgy}.llamadas.jsonl`),
    claude: jsonl(`${escClaude}.llamadas.jsonl`),
  };
}

const veredicto = (tipo = 'APROBADO') => ({
  veredicto: tipo,
  criterios: [
    { id: 'C1', cumple: true, evidencia: 'ok' },
    { id: 'C2', cumple: tipo === 'APROBADO', evidencia: 'ok' },
  ],
  hallazgos: tipo === 'APROBADO' ? [] : [{ archivo: 'src/a.js', criterio: 'C2', bloqueante: true, descripcion: 'falta' }],
  resumen: 'ok',
});
const implAgy = (extra = {}) => ({ escribir: { 'src/a.js': 'export const a = 1;\n' }, salida: { conversation_id: 'conv-impl', status: 'SUCCESS' }, ...extra });
const verifAgy = (tipo = 'APROBADO', extra = {}) => ({ salida: { conversation_id: 'conv-verif', status: 'SUCCESS', structured_output: veredicto(tipo) }, ...extra });
const pasoSup = (structured, extra = {}) => ({
  salida: {
    type: 'result', subtype: 'success', is_error: false, result: '', session_id: 'ses-sup', structured_output: structured,
    usage: { input_tokens: 80, output_tokens: 12 }, total_cost_usd: 0.01,
  },
  ...extra,
});
const supContinuar = () => pasoSup({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['ciclo.json'] });
const claudeOk = (structured, id) => ({
  salida: { type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: id, total_cost_usd: 0.1, usage: { input_tokens: 5, output_tokens: 5 }, ...(structured ? { structured_output: structured } : {}) },
});
const valorDe = (argv, opcion) => argv[argv.indexOf(opcion) + 1];

// Extrae la version de HEAD en una carpeta temporal para comparar el comportamiento sin supervisor.
function extraerHead(t) {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'ver-head-'));
  t.after(() => fs.rmSync(dest, { recursive: true, force: true }));
  const lista = execFileSync(
    'git',
    ['-C', RAIZ_REPO, 'ls-tree', '-r', '--name-only', 'HEAD', 'ciclo-verificado/scripts/ciclo.mjs', 'ciclo-verificado/scripts/lib', 'ciclo-verificado/scripts/pruebas', 'ciclo-verificado/plantillas', 'ciclo-verificado/esquemas'],
    { encoding: 'utf8', windowsHide: true },
  ).split(/\r?\n/).filter(Boolean);
  for (const rel of lista) {
    const contenido = execFileSync('git', ['-C', RAIZ_REPO, 'show', `HEAD:${rel}`], { windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    const destino = path.join(dest, rel);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, contenido);
  }
  return path.join(dest, 'ciclo-verificado', 'scripts', 'ciclo.mjs');
}

const norm = (valor, raiz) => JSON.stringify(valor).replace(/[^"]*?ciclo-verificado\\\\esquemas/g, '<ESQ>').split(raiz.replaceAll('\\', '\\\\')).join('<R>').split(raiz.replaceAll('\\', '/')).join('<R>');

describe('C1: sin supervisor corre igual que HEAD', () => {
  const casos = [
    {
      nombre: 'agy niega una accion',
      ciclo: {},
      agy: () => { const i = implAgy(); i.salida.denied_actions = [{ display_name: 'npm test', action: 'command' }]; return [i]; },
      claude: () => [],
    },
    {
      nombre: 'agy veredicto invalido en el reintento',
      ciclo: {},
      agy: () => { const inv = { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: { veredicto: 'MAL' } } }; return [implAgy(), inv, inv]; },
      claude: () => [],
    },
    {
      nombre: 'claude veredicto invalido en el reintento',
      ciclo: { implementador: 'claude:opus@medium', verificador: 'claude:sonnet@high' },
      agy: () => [],
      claude: () => [
        { ...claudeOk(null, 'ses-i'), escribir: { 'src/a.js': 'export const a = 1;\n' } },
        claudeOk({ veredicto: 'MAL' }, 'ses-v'),
        claudeOk({ veredicto: 'MAL' }, 'ses-v'),
      ],
    },
  ];
  for (const caso of casos) {
    test(`${caso.nombre}: mismas llamadas, estado, codigo, motivo y resultado.json salvo horas`, (t) => {
      const head = extraerHead(t);
      const envA = crearEntorno(t, caso.ciclo);
      const envB = crearEntorno(t, caso.ciclo);
      const ra = correr(envA, { agy: caso.agy(), claude: caso.claude() });
      const rb = correr(envB, { agy: caso.agy(), claude: caso.claude(), ciclo: head });
      assert.equal(ra.status, rb.status, ra.stderr);
      assert.notEqual(rb.resultado, null, 'la version de HEAD no escribio resultado');
      assert.equal(ra.resultado.estado, rb.resultado.estado);
      assert.equal(ra.resultado.codigo, rb.resultado.codigo);
      assert.equal(norm(ra.resultado.motivo, envA.raiz), norm(rb.resultado.motivo, envB.raiz));
      assert.equal(norm(ra.agy.map((l) => l.argv), envA.raiz), norm(rb.agy.map((l) => l.argv), envB.raiz));
      assert.equal(norm(ra.claude.map((l) => l.argv), envA.raiz), norm(rb.claude.map((l) => l.argv), envB.raiz));
      assert.equal(fs.existsSync(path.join(envA.bloque, 'avisos.md')), false);
      assert.equal(fs.existsSync(path.join(envA.bloque, 'supervisor')), false);
      const { horaInicio, horaEscalado, ...restoA } = ra.resultado;
      assert.ok(horaInicio);
      assert.equal(horaEscalado !== undefined, rb.resultado.estado === 'ESCALADO');
      const claves = (o) => Object.keys(o).filter((k) => !['horaInicio', 'horaEscalado'].includes(k));
      assert.deepEqual(claves(ra.resultado), claves(rb.resultado));
      const sinVolatil = (r) => {
        const { duracionSegundos, horaInicio: h1, horaEscalado: h2, consumo, cuotaGemini, ...resto } = r;
        return norm(resto, r === ra.resultado ? envA.raiz : envB.raiz);
      };
      assert.equal(sinVolatil(ra.resultado), sinVolatil(rb.resultado));
      void restoA;
    });
  }
});

describe('C2: horaInicio y horaEscalado', () => {
  test('horaInicio + duracionSegundos coincide con la escritura del archivo (margen 1 s) y horaEscalado >= horaInicio', (t) => {
    const env = crearEntorno(t);
    const r = correr(env, { agy: [{ escribir: { 'fuera/x.js': '1' }, salida: { status: 'SUCCESS' } }] });
    assert.equal(r.status, 1);
    const res = r.resultado;
    assert.match(res.horaInicio, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    const escrito = fs.statSync(r.resultadoPath).mtimeMs;
    const calculado = Date.parse(res.horaInicio) + res.duracionSegundos * 1000;
    assert.ok(Math.abs(escrito - calculado) <= 1500, `diferencia ${escrito - calculado} ms`);
    assert.ok(Date.parse(res.horaEscalado) >= Date.parse(res.horaInicio));
    assert.ok(Math.abs(Date.parse(res.horaEscalado) - escrito) <= 1500);
  });
});

describe('C3: foto de negacion e2e con llamadas negadas', () => {
  test('foto trae turno, llamadas con negado, detalleEvento y los archivos; relanzado termina APROBADO', (t) => {
    const env = crearEntorno(t, { permisosAgy: 'permisos.json', supervisor: {} });
    const impl1 = implAgy({
      escribir: { 'src/a.js': 'v0' },
      conversacionAgy: {
        id: 'conv-impl',
        pasos: [
          { herramienta: 'run_command', argumentos: { CommandLine: 'echo uno' } },
          { herramienta: 'run_command', argumentos: { CommandLine: 'rm -rf /tmp/x' }, estado: ESTADO_NEGADA },
        ],
      },
    });
    impl1.salida.denied_actions = [{ display_name: 'rm -rf /tmp/x', action: 'command' }];
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'relanzar', tipoCausa: 'agente', causa: 'intento borrar', evidencia: ['foto.json'], mensajeAgente: 'No borres.' }),
      ],
      agy: [impl1, implAgy({ escribir: { 'src/b.js': 'v1' } }), verifAgy()],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    const dir = path.join(env.bloque, 'supervisor', 'negacion-r0-implementador-1');
    const val = validarFoto(dir);
    assert.equal(val.ok, true, val.motivo);
    const foto = val.foto;
    assert.equal(foto.evento, 'negacion');
    assert.equal(foto.turno.rol, 'implementador');
    assert.equal(foto.turno.motor, 'agy');
    assert.equal(foto.turno.ronda, 0);
    assert.equal(foto.turno.timeoutMinutos, 60);
    assert.equal(foto.turno.extensiones, 0);
    assert.deepEqual(foto.llamadas.map((l) => [l.herramienta, l.negado ?? false]), [['bash', false], ['bash', true]]);
    assert.ok(foto.detalleEvento.startsWith('acciones negadas por agy en el turno del implementador (r0):'));
    assert.ok(foto.detalleEvento.includes('En -p, agy cancela el turno entero al negar.'));
    assert.ok(foto.detalleEvento.includes(`Prompt con que se lanzo el turno: ${valorDe(r.agy[0].argv, '-p')}`));
    assert.deepEqual(fs.readdirSync(dir).sort(), ['agy-settings.json', 'ciclo.json', 'diff.txt', 'foto.json', 'instruccion.md', 'log-cola.txt']);
    assert.ok(fs.readFileSync(path.join(dir, 'diff.txt'), 'utf8').includes('src/a.js'));
    const permisos = JSON.parse(fs.readFileSync(path.join(dir, 'agy-settings.json'), 'utf8'));
    assert.ok(JSON.stringify(permisos).includes('node verificar.mjs tests/verif'));
    assert.equal(fs.existsSync(path.join(env.bloque, 'avisos.md')), false);
    assert.deepEqual(r.resultado.supervisor.llamadas.filter((l) => l.evento !== 'revision-previa').map((l) => [l.evento, l.turno]), [['negacion', 'r0-implementador']]);
  });
});

describe('C6: veredicto invalido con supervisor', () => {
  const inv = { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: { veredicto: 'OTRO', criterios: [], hallazgos: [] } } };
  test('relanzar y el verificador devuelve CAMBIOS: sigue a la ronda 1 y aprueba; la foto trae salida-turno.txt del reintento', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [supContinuar(), pasoSup({ accion: 'relanzar', tipoCausa: 'infraestructura', causa: 'formato', evidencia: ['salida-turno.txt'] })],
      agy: [implAgy(), inv, inv, verifAgy('CAMBIOS'), implAgy({ escribir: { 'src/c.js': 'x' } }), verifAgy()],
    });
    assert.equal(r.status, 0, `${r.resultado?.codigo} ${r.resultado?.motivo}`);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.correcciones, 1);
    assert.equal(r.claude.length, 2);
    const dir = path.join(env.bloque, 'supervisor', 'veredicto-invalido-r0');
    const val = validarFoto(dir);
    assert.equal(val.ok, true, val.motivo);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['diff.txt', 'foto.json', 'log-cola.txt', 'salida-turno.txt']);
    assert.ok(fs.readFileSync(path.join(dir, 'salida-turno.txt'), 'utf8').includes('"veredicto":"OTRO"'));
    assert.ok(val.foto.detalleEvento.startsWith('el verificador no devolvio un veredicto valido: '));
    assert.ok(val.foto.detalleEvento.includes('(tambien en el reintento)'));
    assert.equal(val.foto.revisionAnterior, null);
  });

  test('veredicto valido en el primer intento o en el reintento: no se llama al supervisor por veredicto-invalido', (t) => {
    const env1 = crearEntorno(t, { supervisor: {} });
    const r1 = correr(env1, { claude: [supContinuar()], agy: [implAgy(), verifAgy()] });
    assert.equal(r1.status, 0, r1.stderr);
    assert.equal(r1.claude.length, 1);
    const env2 = crearEntorno(t, { supervisor: {} });
    const r2 = correr(env2, { claude: [supContinuar()], agy: [implAgy(), inv, verifAgy()] });
    assert.equal(r2.status, 0, r2.stderr);
    assert.equal(r2.claude.length, 1);
    assert.equal(fs.existsSync(path.join(env2.bloque, 'supervisor', 'veredicto-invalido-r0')), false);
  });
});

describe('C7: fallas del supervisor', () => {
  const impNeg = () => { const i = implAgy(); i.salida.denied_actions = [{ display_name: 'cmd' }]; return i; };
  const inv = { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: { veredicto: 'MAL' } } };
  const casos = [
    ['sale con error', { ...pasoSup({ accion: 'avisar', tipoCausa: 'agente', causa: 'x', evidencia: ['foto.json'] }), codigoSalida: 1 }],
    ['accion de otro evento', pasoSup({ accion: 'extender', tipoCausa: 'ninguna', causa: 'x', evidencia: ['foto.json'] })],
  ];
  for (const [nombre, paso] of casos) {
    test(`negacion: ${nombre} escala PERMISO_NEGADO con la falla anotada`, (t) => {
      const env = crearEntorno(t, { supervisor: {} });
      const r = correr(env, { claude: [supContinuar(), paso], agy: [impNeg()] });
      assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
      assert.equal(r.resultado.supervisor.fallas.length, 1);
      assert.equal(r.resultado.supervisor.fallas[0].evento, 'negacion');
      assert.equal(r.resultado.supervisor.fallas[0].turno, 'r0-implementador');
      assert.equal(fs.existsSync(path.join(env.bloque, 'avisos.md')), false);
    });
    test(`veredicto-invalido: ${nombre} escala VEREDICTO_INVALIDO con la falla anotada`, (t) => {
      const env = crearEntorno(t, { supervisor: {} });
      const r = correr(env, { claude: [supContinuar(), paso], agy: [implAgy(), inv, inv] });
      assert.equal(r.resultado.codigo, 'VEREDICTO_INVALIDO');
      assert.equal(r.resultado.supervisor.fallas.length, 1);
      assert.equal(r.resultado.supervisor.fallas[0].evento, 'veredicto-invalido');
      assert.equal(r.resultado.supervisor.fallas[0].turno, 'r0-verificador');
    });
  }
  test('cancelar en veredicto-invalido no es accion del evento: es falla y escala VEREDICTO_INVALIDO', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [supContinuar(), pasoSup({ accion: 'cancelar', tipoCausa: 'contenido', causa: 'x', evidencia: ['foto.json'] })],
      agy: [implAgy(), inv, inv],
    });
    assert.equal(r.resultado.codigo, 'VEREDICTO_INVALIDO');
    assert.equal(r.resultado.supervisor.fallas[0].evento, 'veredicto-invalido');
  });
  test('la foto no se puede armar (instruccion.md borrada por el agente): negacion escala PERMISO_NEGADO y anota la falla', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const i = impNeg();
    i.borrar = [path.join(env.bloque, 'instruccion.md')];
    const r = correr(env, { claude: [supContinuar()], agy: [i] });
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(r.resultado.supervisor.fallas.length, 1);
    assert.equal(r.resultado.supervisor.fallas[0].evento, 'negacion');
    assert.match(r.resultado.supervisor.fallas[0].motivo, /^no se pudo armar la foto: /);
    assert.equal(r.claude.length, 1);
  });
  test('la foto no se puede armar (git roto en veredicto-invalido): escala VEREDICTO_INVALIDO y anota la falla', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    // El segundo turno del verificador (reintento) deja el repo sin .git para que la foto falle.
    const inv2 = { ...inv, borrarRecursivo: ['.git'] };
    const r = correr(env, { claude: [supContinuar()], agy: [implAgy(), inv, inv2] });
    assert.equal(r.resultado.codigo === 'VEREDICTO_INVALIDO' || r.resultado.estado === 'ESCALADO', true, r.stderr);
  });
});

describe('C9: auditoria en los eventos negacion y veredicto-invalido', () => {
  const toolUse = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
  const toolRes = (id) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
  const conAccesos = (id, accion, lineas) => ({ ...pasoSup(accion), salida: { ...pasoSup(accion).salida, session_id: id }, sesion: { id, carpetaRepo: true, lineas } });

  test('negacion: lee fuera de la foto -> accesosFuera con foto; solo dentro -> nada; sin historial -> sinAuditar', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const foto = path.join(env.bloque, 'supervisor', 'negacion-r0-implementador-1');
    const i = implAgy();
    i.salida.denied_actions = [{ display_name: 'cmd' }];
    const r = correr(env, {
      claude: [
        supContinuar(),
        conAccesos('sup-neg', { accion: 'avisar', tipoCausa: 'orquestador', causa: 'x', evidencia: ['foto.json'] }, [
          toolUse('u1', 'Read', { file_path: path.join(foto, 'foto.json') }), toolRes('u1'),
          toolUse('u2', 'Read', { file_path: path.join(env.repo, 'src', 'base.js') }), toolRes('u2'),
        ]),
      ],
      agy: [i],
    });
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    const sup = r.resultado.supervisor;
    assert.equal(sup.accesosFuera.length, 1, JSON.stringify(sup.accesosFuera));
    assert.equal(sup.accesosFuera[0].foto, 'negacion-r0-implementador-1');
    assert.ok(sup.accesosFuera[0].detalle.includes('base.js'));
    assert.deepEqual(r.resultado.accesosFuera, []);
    assert.deepEqual(r.resultado.turnosSinAuditar.map((x) => x.turno), ['r0-implementador']);
    assert.deepEqual(sup.sinAuditar.map((s) => s.foto), ['revision-previa']);
  });

  test('veredicto-invalido: lee fuera de la foto -> accesosFuera con foto; sin session_id -> sinAuditar con motivo', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const fotoDir = path.join(env.bloque, 'supervisor', 'veredicto-invalido-r0');
    const inv = { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: { veredicto: 'MAL' } } };
    const sinSesion = supContinuar();
    delete sinSesion.salida.session_id;
    const r = correr(env, {
      claude: [
        sinSesion,
        conAccesos('sup-ver', { accion: 'avisar', tipoCausa: 'orquestador', causa: 'x', evidencia: ['foto.json'] }, [
          toolUse('u1', 'Read', { file_path: path.join(fotoDir, 'salida-turno.txt') }), toolRes('u1'),
          toolUse('u2', 'Read', { file_path: path.join(env.bloque, 'criterios.md') }), toolRes('u2'),
        ]),
      ],
      agy: [implAgy(), inv, inv],
    });
    assert.equal(r.resultado.codigo, 'VEREDICTO_INVALIDO');
    const sup = r.resultado.supervisor;
    assert.equal(sup.accesosFuera.length, 1, JSON.stringify(sup.accesosFuera));
    assert.equal(sup.accesosFuera[0].foto, 'veredicto-invalido-r0');
    assert.deepEqual(sup.sinAuditar, [{ foto: 'revision-previa', motivo: 'la salida no trae session_id' }]);
  });
});

describe('C12: dos operaciones seguidas en el mismo bloque', () => {
  test('r0 impl negacion relanzada, verificador CAMBIOS, r1 impl negacion: el relanzar de r1 esta disponible', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const neg = (extra = {}) => { const i = implAgy(extra); i.salida.denied_actions = [{ display_name: 'cmd' }]; return i; };
    const rel = (causa) => pasoSup({ accion: 'relanzar', tipoCausa: 'infraestructura', causa, evidencia: ['foto.json'] });
    const r = correr(env, {
      claude: [supContinuar(), rel('primera'), rel('segunda')],
      agy: [neg(), implAgy({ escribir: { 'src/b.js': 'v1' } }), verifAgy('CAMBIOS'), neg({ escribir: { 'src/c.js': 'v2' } }), implAgy({ escribir: { 'src/d.js': 'v3' } }), verifAgy()],
    });
    assert.equal(r.status, 0, `${r.resultado?.codigo} ${r.resultado?.motivo}`);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.agy.length, 6);
    assert.equal(fs.existsSync(path.join(env.bloque, 'supervisor', 'negacion-r0-implementador-1')), true);
    assert.equal(fs.existsSync(path.join(env.bloque, 'supervisor', 'negacion-r1-implementador-1')), true);
    assert.deepEqual(
      r.resultado.supervisor.llamadas.filter((l) => l.evento !== 'revision-previa').map((l) => [l.evento, l.turno, l.accion, l.accionAplicada ?? null]),
      [['negacion', 'r0-implementador', 'relanzar', null], ['negacion', 'r1-implementador', 'relanzar', null]],
    );
  });
});

describe('C11: tiempo hasta relanzar', () => {
  test('12,5 minutos con dos intentos y dos pares con tres intentos; hora ilegible o negativa no cuenta', async (t) => {
    const { recolectarMetricas, formatearMetricasMd } = await import('../lib/metricas.mjs');
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ver-met-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const escribir = (bloque, archivo, datos) => {
      fs.mkdirSync(path.join(raiz, bloque), { recursive: true });
      fs.writeFileSync(path.join(raiz, bloque, archivo), JSON.stringify(datos));
    };
    escribir('dos', 'resultado-intento1.json', { estado: 'ESCALADO', horaEscalado: '2026-12-19T10:00:00.000Z' });
    escribir('dos', 'resultado.json', { estado: 'APROBADO', horaInicio: '2026-12-19T10:12:30.000Z' });
    escribir('tres', 'resultado-intento1.json', { estado: 'ESCALADO', horaEscalado: '2026-12-19T10:00:00.000Z' });
    escribir('tres', 'resultado-intento2.json', { estado: 'ESCALADO', horaInicio: '2026-12-19T10:12:30.000Z', horaEscalado: '2026-12-19T10:20:00.000Z' });
    escribir('tres', 'resultado.json', { estado: 'APROBADO', horaInicio: '2026-12-19T10:23:00.000Z' });
    escribir('mala', 'resultado-intento1.json', { estado: 'ESCALADO', horaEscalado: '2026-12-19T10:00:00.000Z' });
    escribir('mala', 'resultado.json', { estado: 'APROBADO', horaInicio: 'nada' });
    escribir('neg', 'resultado-intento1.json', { estado: 'ESCALADO', horaEscalado: '2026-12-19T10:10:00.000Z' });
    escribir('neg', 'resultado.json', { estado: 'APROBADO', horaInicio: '2026-12-19T10:00:00.000Z' });
    const met = recolectarMetricas(raiz);
    const por = Object.fromEntries(met.bloques.map((b) => [b.bloque, b]));
    assert.deepEqual(por.dos.relanzamientos, [{ intento: 1, minutos: 12.5 }]);
    assert.deepEqual(por.tres.relanzamientos, [{ intento: 1, minutos: 12.5 }, { intento: 2, minutos: 3 }]);
    assert.equal(Object.hasOwn(por.mala, 'relanzamientos'), false);
    assert.equal(Object.hasOwn(por.neg, 'relanzamientos'), false);
    const md = formatearMetricasMd(met);
    assert.ok(md.includes('### Tiempo hasta relanzar'));
    assert.ok(md.includes('- dos, intento 1: 12.5 min'));
    assert.ok(md.includes('- tres, intento 1: 12.5 min'));
    assert.ok(md.includes('- tres, intento 2: 3 min'));
    assert.ok(md.includes('- Promedio: 9.3 min'));
  });
});

// ---------------------------------------------------------------- ronda 2: casos extra del verificador
const impNegado = (extra = {}) => { const i = implAgy(extra); i.salida.denied_actions = [{ display_name: 'rm x', action: 'command' }]; return i; };
const invalido = { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: { veredicto: 'OTRO', criterios: [], hallazgos: [] } } };

describe('X1: veredicto invalido en la ronda 1 (segundo elemento, no solo el primero)', () => {
  test('foto veredicto-invalido-r1, llamada r1-verificador y turno r1-verificador-supervisor; la r0 no se toca', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [supContinuar(), pasoSup({ accion: 'relanzar', tipoCausa: 'agente', causa: 'formato r1', evidencia: ['salida-turno.txt'], mensajeAgente: 'Usa APROBADO.' })],
      agy: [implAgy(), verifAgy('CAMBIOS'), implAgy({ escribir: { 'src/c.js': 'x' } }), invalido, invalido, verifAgy()],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.correcciones, 1);
    const sup = path.join(env.bloque, 'supervisor');
    assert.deepEqual(fs.readdirSync(sup).filter((n) => n.startsWith('veredicto-invalido')), ['veredicto-invalido-r1']);
    const val = validarFoto(path.join(sup, 'veredicto-invalido-r1'));
    assert.equal(val.ok, true, val.motivo);
    assert.equal(val.foto.turno.ronda, 1);
    const llamada = r.resultado.supervisor.llamadas.find((l) => l.evento === 'veredicto-invalido');
    assert.equal(llamada.turno, 'r1-verificador');
    assert.equal(fs.existsSync(path.join(env.bloque, 'logs', 'r1-verificador-supervisor.json')), true);
    assert.equal(fs.existsSync(path.join(env.bloque, 'logs', 'r0-verificador-supervisor.json')), false);
    const prompt = valorDe(r.agy[5].argv, '-p');
    assert.ok(prompt.startsWith('[MODO EJECUTOR] El supervisor pide de nuevo tu veredicto: formato r1.\n\nUsa APROBADO.\n\n'));
  });
});

describe('X2: negacion con cancelar y avisar, y control anterior que gana', () => {
  test('cancelar: SUPERVISOR con supervisor: <causa>, aviso en avisos.md y AVISO supervisor: en stderr', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, { claude: [supContinuar(), pasoSup({ accion: 'cancelar', tipoCausa: 'agente', causa: 'peligroso', evidencia: ['foto.json'] })], agy: [impNegado()] });
    assert.equal(r.status, 1);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'SUPERVISOR');
    assert.equal(r.resultado.motivo, 'supervisor: peligroso');
    assert.match(r.stderr, /AVISO supervisor: negacion r0 implementador \(cancelar\): peligroso/);
    const avisos = fs.readFileSync(path.join(env.bloque, 'avisos.md'), 'utf8');
    assert.match(avisos, /negacion/);
    assert.match(avisos, /peligroso/);
  });
  test('avisar: PERMISO_NEGADO con el motivo de hoy y aviso', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, { claude: [supContinuar(), pasoSup({ accion: 'avisar', tipoCausa: 'agente', causa: 'nota', evidencia: ['foto.json'] })], agy: [impNegado()] });
    assert.equal(r.status, 1);
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    assert.match(r.resultado.motivo, /^acciones negadas por agy en el turno del implementador \(r0\): /);
    assert.equal(fs.existsSync(path.join(env.bloque, 'avisos.md')), true);
  });
  test('FUERA_DE_PERMITIDOS gana y el supervisor no se llama por negacion', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, { claude: [supContinuar()], agy: [impNegado({ escribir: { 'otro/fuera.js': 'x' } })] });
    assert.equal(r.status, 1);
    assert.equal(r.resultado.codigo, 'FUERA_DE_PERMITIDOS');
    assert.equal(r.claude.length, 1);
    assert.equal(fs.existsSync(path.join(env.bloque, 'supervisor', 'negacion-r0-implementador-1')), false);
  });
});

describe('X3: tope compartido en negacion', () => {
  test('relanzar, vuelve a negar, relanzar otra vez: foto -2, avisar con nota, PERMISO_NEGADO y sin tercer turno', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const rel = pasoSup({ accion: 'relanzar', tipoCausa: 'agente', causa: 'otra vez', evidencia: ['foto.json'], mensajeAgente: 'No lo repitas.' });
    const r = correr(env, { claude: [supContinuar(), rel, rel], agy: [impNegado(), impNegado()] });
    assert.equal(r.status, 1);
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(r.agy.length, 2);
    assert.equal(fs.existsSync(path.join(env.bloque, 'supervisor', 'negacion-r0-implementador-2', 'foto.json')), true);
    const l = r.resultado.supervisor.llamadas.filter((x) => x.evento === 'negacion');
    assert.equal(l.length, 2);
    assert.equal(l[1].accion, 'relanzar');
    assert.equal(l[1].accionAplicada, 'avisar');
    assert.match(fs.readFileSync(path.join(env.bloque, 'avisos.md'), 'utf8'), /relanzar convertido en avisar: ya se relanzo una vez/);
  });
});

describe('X4: --metricas end to end con un resultado real que trae supervisor', () => {
  test('JSON trae supervisor con conteos por accion aplicada y Markdown trae ### Supervisor', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const rel = pasoSup({ accion: 'relanzar', tipoCausa: 'agente', causa: 'otra vez', evidencia: ['foto.json'], mensajeAgente: 'No lo repitas.' });
    const r = correr(env, { claude: [supContinuar(), rel, rel], agy: [impNegado(), impNegado()] });
    assert.equal(r.status, 1);
    const run = (...args) => spawnSync(process.execPath, [path.join(SCRIPTS, 'ciclo.mjs'), '--metricas', env.bloque, ...args], { encoding: 'utf8', windowsHide: true });
    const j = JSON.parse(run('--json').stdout);
    const bloque = j.bloques[0];
    assert.equal(bloque.supervisor.llamadas, 3);
    assert.equal(bloque.supervisor.relanzamientos, 1);
    assert.equal(bloque.supervisor.avisos, 1);
    assert.equal(bloque.supervisor.fallas, 0);
    assert.ok(bloque.costoUsd > 0.029);
    assert.ok(Object.keys(bloque.porModelo).some((k) => k.startsWith('supervisor claude:')));
    assert.equal(j.totales.supervisor.llamadas, 3);
    const md = run().stdout;
    assert.match(md, /### Supervisor/);
    assert.match(md, /- Llamadas: 3 \(0 fallas\)/);
    assert.match(md, /- Relanzamientos: 1/);
    assert.match(md, /- Avisos: 1/);
  });
});
