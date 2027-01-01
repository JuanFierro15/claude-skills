// Pruebas de eventos negacion y veredicto-invalido del supervisor, horaInicio/horaEscalado,
// metricas del supervisor, auditoria de la sesion del supervisor y revision tiempo tardia (B6.3b).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  armarFotoNegacion,
  armarFotoVeredictoInvalido,
  carpetaRepoClaude,
  ejecutarSupervisor,
  validarFoto,
} from './ciclo.mjs';
import { formatearMetricasMd, recolectarMetricas } from './lib/metricas.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const RAIZ_SKILL = path.resolve(DIR, '..');
const RUTA_CICLO = path.join(DIR, 'ciclo.mjs');
const AGY_FALSO = path.join(DIR, 'pruebas', 'agy-falso.mjs');
const CLAUDE_FALSO = path.join(DIR, 'pruebas', 'claude-falso.mjs');
const OPENCODE_FALSO = path.join(DIR, 'pruebas', 'opencode-falso.mjs');

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

function crearEntorno(t, ciclo = {}, opciones = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'sup-eventos-'));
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

  const bloqueNombre = opciones.bloqueNombre ?? 'b-eventos';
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
    claude: jsonl(`${escClaude}.llamadas.jsonl`),
    opencode: jsonl(`${escOpencode}.llamadas.jsonl`),
  };
}

const veredictoBloque = (tipo = 'APROBADO', extra = {}) => ({
  veredicto: tipo,
  criterios: extra.criterios ?? [
    { id: 'C1', cumple: true, evidencia: 'ok 1' },
    { id: 'C2', cumple: tipo === 'APROBADO', evidencia: 'ok 2' },
  ],
  hallazgos:
    extra.hallazgos ??
    (tipo === 'APROBADO'
      ? []
      : [{ archivo: 'src/a.js', criterio: 'C2', bloqueante: true, descripcion: 'falta c2' }]),
  resumen: extra.resumen ?? 'ok',
});

const implAgy = (extra = {}) => ({
  escribir: { 'src/a.js': 'export const a = 1;\n' },
  salida: { conversation_id: 'conv-impl', status: 'SUCCESS' },
  ...extra,
});

const verifAgy = (extra = {}) => ({
  salida: { conversation_id: 'conv-verif', status: 'SUCCESS', structured_output: veredictoBloque() },
  ...extra,
});

const verifClaude = (extra = {}) => ({
  salida: {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    session_id: 'ses-verif',
    total_cost_usd: 0.1,
    usage: { input_tokens: 20, output_tokens: 10 },
    structured_output: veredictoBloque(),
  },
  ...extra,
});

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

function valorDe(argv, opcion) {
  const idx = argv.indexOf(opcion);
  assert.notEqual(idx, -1, `falta ${opcion} en ${JSON.stringify(argv)}`);
  return argv[idx + 1];
}

function escribirPermisos(env, allow = ['command(node verificar.mjs tests/verif)']) {
  const ruta = path.join(env.bloque, 'permisos.json');
  fs.writeFileSync(ruta, JSON.stringify({ permissions: { allow } }), 'utf8');
  return ruta;
}

// ---------------------------------------------------------------- fotos nuevas

describe('Fotos negacion y veredicto-invalido', () => {
  test('armarFotoNegacion: limpia carpeta previa, valida foto.json y acompaña diff, log-cola, ciclo, instruccion y agy-settings', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const previa = path.join(env.bloque, 'supervisor', 'negacion-r0-implementador-1');
    fs.mkdirSync(previa, { recursive: true });
    fs.writeFileSync(path.join(previa, 'sobra.txt'), 'basura', 'utf8');

    const revAnt = { hora: '2026-12-19T10:00:00.000Z', accion: 'extender', causa: 'seguia bien' };
    const ajustes = { toolPermission: 'strict', permissions: { allow: ['command(git status)'] } };
    const llamadas35 = Array.from({ length: 35 }, (_, i) => ({
      herramienta: 'bash',
      detalle: `cmd-${i}`,
      ...(i === 34 ? { negado: true } : {}),
    }));

    const res = armarFotoNegacion({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      repo: env.repo,
      rol: 'implementador',
      motor: 'agy',
      modelo: 'gemini-4-hydrogen-high',
      ronda: 0,
      revision: 1,
      minutosTranscurridos: 4.8,
      timeoutMinutos: 60,
      extensiones: 1,
      motivoNegacion: 'acciones negadas por agy en el turno del implementador (r0): 1 (RunCommand)',
      prompt: 'Prompt original',
      salidaParcial: 'linea 1\nlinea 2\n',
      revisionAnterior: revAnt,
      lecturaLlamadas: { disponible: true, llamadas: llamadas35 },
      ajustesAgy: ajustes,
    });

    assert.equal(res.fotoDir, previa);
    assert.equal(fs.existsSync(path.join(previa, 'sobra.txt')), false);
    const val = validarFoto(previa);
    assert.equal(val.ok, true, val.motivo);
    assert.equal(val.foto.evento, 'negacion');
    assert.equal(val.foto.turno.minutosTranscurridos, 4);
    assert.equal(val.foto.turno.extensiones, 1);
    assert.deepEqual(val.foto.revisionAnterior, revAnt);
    assert.equal(val.foto.llamadas.length, 30);
    assert.equal(val.foto.llamadas[29].negado, true);
    assert.ok(val.foto.detalleEvento.includes('acciones negadas por agy en el turno del implementador (r0): 1 (RunCommand)'));
    assert.ok(val.foto.detalleEvento.includes('En -p, agy cancela el turno entero al negar.'));
    assert.ok(val.foto.detalleEvento.includes('Prompt con que se lanzo el turno: Prompt original'));
    assert.equal(val.foto.detalleEvento.includes('Llamadas no disponibles:'), false);

    assert.deepEqual(fs.readdirSync(previa).sort(), [
      'agy-settings.json',
      'ciclo.json',
      'diff.txt',
      'foto.json',
      'instruccion.md',
      'log-cola.txt',
    ]);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(previa, 'agy-settings.json'), 'utf8')), ajustes);
    assert.equal(fs.readFileSync(path.join(previa, 'ciclo.json'), 'utf8'), fs.readFileSync(path.join(env.bloque, 'ciclo.json'), 'utf8'));
    assert.equal(fs.readFileSync(path.join(previa, 'instruccion.md'), 'utf8'), fs.readFileSync(path.join(env.bloque, 'instruccion.md'), 'utf8'));

    // Sin ajustesAgy, con llamadas no disponibles y minutos negativos acotados a 0.
    const res2 = armarFotoNegacion({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      repo: env.repo,
      rol: 'implementador',
      motor: 'agy',
      modelo: 'm',
      ronda: 0,
      revision: 2,
      minutosTranscurridos: -3,
      timeoutMinutos: 60,
      extensiones: 0,
      motivoNegacion: 'negado 2',
      prompt: 'P2',
      lecturaLlamadas: { disponible: false, motivo: 'sin db', llamadas: [] },
      ajustesAgy: null,
    });
    assert.equal(res2.foto.turno.minutosTranscurridos, 0);
    assert.equal(fs.existsSync(path.join(res2.fotoDir, 'agy-settings.json')), false);
    assert.ok(res2.foto.detalleEvento.includes('Llamadas no disponibles: sin db'));
  });

  test('armarFotoVeredictoInvalido: limpia carpeta, corta salida-turno.txt > 200k y arma detalleEvento', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const previa = path.join(env.bloque, 'supervisor', 'veredicto-invalido-r1');
    fs.mkdirSync(previa, { recursive: true });
    fs.writeFileSync(path.join(previa, 'viejo.txt'), 'x', 'utf8');

    const salidaLarga = 'a'.repeat(210000);
    const res = armarFotoVeredictoInvalido({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      repo: env.repo,
      motor: 'claude',
      modelo: 'sonnet',
      ronda: 1,
      minutosTranscurridos: 2.3,
      timeoutMinutos: 60,
      extensiones: 0,
      motivo: 'faltan criterios: C2',
      prompt: 'Prompt reintento',
      salidaParcial: 'comb 1',
      stdoutTurno: salidaLarga,
      lecturaLlamadas: { disponible: false, motivo: 'sin sesion', llamadas: [] },
    });

    assert.equal(res.fotoDir, previa);
    assert.equal(fs.existsSync(path.join(previa, 'viejo.txt')), false);
    const val = validarFoto(previa);
    assert.equal(val.ok, true, val.motivo);
    assert.equal(val.foto.evento, 'veredicto-invalido');
    assert.equal(val.foto.turno.rol, 'verificador');
    assert.equal(val.foto.turno.ronda, 1);
    assert.equal(val.foto.revisionAnterior, null);
    assert.ok(val.foto.detalleEvento.includes('el verificador no devolvio un veredicto valido: faltan criterios: C2 (tambien en el reintento)'));
    assert.ok(val.foto.detalleEvento.includes('Prompt con que se lanzo el turno: Prompt reintento'));
    assert.ok(val.foto.detalleEvento.includes('Llamadas no disponibles: sin sesion'));

    const salidaArchivo = fs.readFileSync(path.join(previa, 'salida-turno.txt'), 'utf8');
    assert.ok(salidaArchivo.length <= 200000);
    assert.ok(salidaArchivo.trimEnd().endsWith('[salida cortada]'));
    assert.deepEqual(fs.readdirSync(previa).sort(), [
      'diff.txt',
      'foto.json',
      'log-cola.txt',
      'salida-turno.txt',
    ]);

    const resNeg = armarFotoVeredictoInvalido({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      repo: env.repo,
      motor: 'claude',
      modelo: 'sonnet',
      ronda: 2,
      minutosTranscurridos: -2,
      timeoutMinutos: 60,
      extensiones: 0,
      motivo: 'm',
      prompt: 'p',
      stdoutTurno: 'salida corta\n',
      lecturaLlamadas: { disponible: true, llamadas: [] },
    });
    assert.equal(resNeg.foto.turno.minutosTranscurridos, 0);
    assert.equal(fs.readFileSync(path.join(resNeg.fotoDir, 'salida-turno.txt'), 'utf8'), 'salida corta\n');

    const salidaExacta = 'b'.repeat(200000);
    const resExacta = armarFotoVeredictoInvalido({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      repo: env.repo,
      motor: 'claude',
      modelo: 'sonnet',
      ronda: 3,
      minutosTranscurridos: 0,
      timeoutMinutos: 60,
      extensiones: 0,
      motivo: 'm',
      prompt: 'p',
      stdoutTurno: salidaExacta,
      lecturaLlamadas: { disponible: true, llamadas: [] },
    });
    assert.equal(fs.readFileSync(path.join(resExacta.fotoDir, 'salida-turno.txt'), 'utf8'), salidaExacta);
  });
});

// ------------------------------------------------------------ evento negacion

describe('Evento negacion', () => {
  test('sin supervisor escala PERMISO_NEGADO igual que hoy y no llama al supervisor', (t) => {
    const env = crearEntorno(t);
    const impl = implAgy();
    impl.salida.denied_actions = [{ display_name: 'npm test', action: 'command' }];
    const r = correr(env, { agy: [impl] });
    assert.equal(r.status, 1);
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(r.claude.length, 0);
    assert.equal(Object.hasOwn(r.resultado, 'supervisor'), false);
    assert.equal(fs.existsSync(path.join(env.bloque, 'avisos.md')), false);
  });

  test('controles de HEAD, permitidos y verificador siguen primero que negacion', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const impl = implAgy({ escribir: { 'fuera/ilegal.js': 'x' } });
    impl.salida.denied_actions = [{ display_name: 'rm', action: 'command' }];
    const r = correr(env, {
      claude: [supContinuar()],
      agy: [impl],
    });
    assert.equal(r.status, 1);
    assert.equal(r.resultado.codigo, 'FUERA_DE_PERMITIDOS');
    // Solo se llamo al supervisor en revision-previa, nunca en negacion.
    assert.equal(r.claude.length, 1);
    assert.equal(r.resultado.supervisor.llamadas.some((l) => l.evento === 'negacion'), false);
  });

  test('turno cortado por tiempo con acciones negadas escala PERMISO_NEGADO sin llamar al supervisor por negacion', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'cancelar', tipoCausa: 'contenido', causa: 'cancelo tiempo', evidencia: ['diff.txt'] }),
      ],
      agy: [
        {
          stdoutParcial: `${JSON.stringify({ conversation_id: 'ci', status: 'CANCELLED', denied_actions: [{ display_name: 'x' }] })}\n`,
          esperarMs: 6000,
        },
      ],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '500', CICLO_TIMEOUT_AGY_MS: '5000' },
    });
    assert.equal(r.status, 1);
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(r.claude.length, 2);
    assert.deepEqual(r.resultado.supervisor.fallas, []);
    assert.equal(r.resultado.supervisor.llamadas.some((l) => l.evento === 'negacion'), false);
  });

  test('negacion -> relanzar (agente con mensajeAgente) continua conversacion, usa prompt exacto, no deja aviso y aprueba', (t) => {
    const env = crearEntorno(t, { permisosAgy: 'permisos.json', supervisor: {} });
    escribirPermisos(env);
    const impl1 = implAgy({ escribir: { 'src/a.js': 'v0' } });
    impl1.salida.denied_actions = [{ display_name: 'rm /tmp/x', action: 'command' }];

    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'agente',
          causa: 'intento borrar fuera del repo',
          evidencia: ['foto.json'],
          mensajeAgente: 'No uses rm fuera del repositorio.',
        }),
      ],
      agy: [impl1, implAgy({ escribir: { 'src/b.js': 'v1' } }), verifAgy()],
    });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.agy.length, 3);
    assert.equal(valorDe(r.agy[1].argv, '--conversation'), 'conv-impl');
    const promptOriginal = valorDe(r.agy[0].argv, '-p');
    const promptRelanzado = valorDe(r.agy[1].argv, '-p');
    assert.equal(
      promptRelanzado,
      `[MODO EJECUTOR] agy nego una accion de tu turno anterior y el supervisor lo relanza: intento borrar fuera del repo.\n\nNo uses rm fuera del repositorio.\n\n${promptOriginal}`,
    );
    assert.equal(fs.existsSync(path.join(env.bloque, 'logs', 'r0-implementador-relanzado.json')), true);
    assert.equal(fs.existsSync(path.join(env.bloque, 'avisos.md')), false);
    assert.deepEqual(r.resultado.archivosImplementador, ['src/a.js', 'src/b.js']);
    assert.equal(fs.existsSync(path.join(env.bloque, 'supervisor', 'negacion-r0-implementador-1', 'agy-settings.json')), true);
    const llamada = r.resultado.supervisor.llamadas.find((l) => l.evento === 'negacion');
    assert.equal(llamada.turno, 'r0-implementador');
    assert.equal(llamada.accion, 'relanzar');
    assert.equal(Object.hasOwn(llamada, 'accionAplicada'), false);
  });

  test('tope compartido de relanzar: segundo relanzar en negacion se convierte en avisar con nota y escala PERMISO_NEGADO', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const implNeg = (v) => ({
      escribir: { 'src/a.js': v },
      salida: { conversation_id: 'conv-impl', status: 'ERROR', denied_actions: [{ display_name: 'cmd' }] },
    });
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'relanzar', tipoCausa: 'infraestructura', causa: 'primera negacion', evidencia: ['foto.json'] }),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'agente',
          causa: 'segunda negacion',
          evidencia: ['foto.json'],
          mensajeAgente: 'No insistas.',
        }),
      ],
      agy: [implNeg('v0'), implNeg('v1')],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(r.agy.length, 2);
    const f2 = validarFoto(path.join(env.bloque, 'supervisor', 'negacion-r0-implementador-2')).foto;
    assert.equal(f2.revisionAnterior.accion, 'relanzar');
    const llamadas = r.resultado.supervisor.llamadas.filter((l) => l.evento === 'negacion');
    assert.equal(llamadas.length, 2);
    assert.equal(llamadas[1].accion, 'relanzar');
    assert.equal(llamadas[1].accionAplicada, 'avisar');
    const avisos = fs.readFileSync(path.join(env.bloque, 'avisos.md'), 'utf8');
    assert.match(avisos, /^## .+ · negacion · avisar$/m);
    assert.ok(avisos.includes('- Nota: relanzar convertido en avisar: ya se relanzo una vez'));
    assert.ok(r.stderr.split(/\r?\n/).some((l) => l.startsWith('AVISO supervisor: negacion r0 implementador (avisar):')));
  });

  test('tope compartido entre tiempo y negacion: relanzado por tiempo convierte relanzar de negacion en avisar', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'relanzar', tipoCausa: 'infraestructura', causa: 'corte tiempo', evidencia: ['log-cola.txt'] }),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'agente',
          causa: 'nego despues de tiempo',
          evidencia: ['foto.json'],
          mensajeAgente: 'No hagas eso.',
        }),
      ],
      agy: [
        implAgy({ esperarMs: 6000 }),
        {
          escribir: { 'src/a.js': 'v1' },
          salida: { conversation_id: 'conv-impl', status: 'ERROR', denied_actions: [{ display_name: 'cmd' }] },
          esperarMs: 20,
        },
      ],
      // El aviso va despues de un turno corto con arranque lento.
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '20000' },
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    const neg = r.resultado.supervisor.llamadas.find((l) => l.evento === 'negacion');
    assert.equal(neg.accionAplicada, 'avisar');
    assert.ok(fs.existsSync(path.join(env.bloque, 'supervisor', 'negacion-r0-implementador-1')));
    assert.ok(fs.readFileSync(path.join(env.bloque, 'avisos.md'), 'utf8').includes('ya se relanzo una vez'));
  });

  test('negacion -> cancelar deja aviso y escala SUPERVISOR; avisar deja aviso y escala PERMISO_NEGADO', (t) => {
    const envCancel = crearEntorno(t, { supervisor: {} });
    const implNeg = implAgy();
    implNeg.salida.denied_actions = [{ display_name: 'npm run lint' }];
    const rc = correr(envCancel, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'cancelar', tipoCausa: 'contenido', causa: 'imposible sin permiso', evidencia: ['ciclo.json'] }),
      ],
      agy: [implNeg],
    });
    assert.equal(rc.status, 1);
    assert.equal(rc.resultado.codigo, 'SUPERVISOR');
    assert.equal(rc.resultado.motivo, 'supervisor: imposible sin permiso');
    assert.match(fs.readFileSync(path.join(envCancel.bloque, 'avisos.md'), 'utf8'), /^## .+ · negacion · cancelar$/m);

    const envAviso = crearEntorno(t, { supervisor: {} });
    const ra = correr(envAviso, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'avisar', tipoCausa: 'orquestador', causa: 'falta permiso en lista', evidencia: ['agy-settings.json'] }),
      ],
      agy: [implNeg],
    });
    assert.equal(ra.status, 1);
    assert.equal(ra.resultado.codigo, 'PERMISO_NEGADO');
    assert.match(fs.readFileSync(path.join(envAviso.bloque, 'avisos.md'), 'utf8'), /^## .+ · negacion · avisar$/m);
  });

  test('fallas en negacion: error del supervisor o de avisos.md con avisar escala PERMISO_NEGADO; error de avisos.md con cancelar escala SUPERVISOR', (t) => {
    const implNeg = implAgy();
    implNeg.salida.denied_actions = [{ display_name: 'cmd' }];

    // 1) Falla supervisor (ok: false con consumo y segundos >= 1)
    const envFalla = crearEntorno(t, { supervisor: {} });
    const fallaConConsumo = pasoSup({ accion: 'avisar', tipoCausa: 'ninguna', causa: 'x', evidencia: ['foto.json'] }, { esperarMs: 1100 });
    fallaConConsumo.salida.is_error = true;
    const rf = correr(envFalla, {
      claude: [supContinuar(), fallaConConsumo],
      agy: [implNeg],
    });
    assert.equal(rf.status, 1);
    assert.equal(rf.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(rf.resultado.supervisor.fallas[0].evento, 'negacion');
    assert.equal(rf.resultado.supervisor.fallas[0].turno, 'r0-implementador');
    assert.ok(rf.resultado.supervisor.fallas[0].segundos >= 1);
    assert.equal(rf.resultado.supervisor.fallas[0].consumo.turno, 'supervisor');
    assert.match(rf.stderr, /supervisor: fallo en negacion r0 implementador:/);

    // 2) Falla al escribir avisos.md con avisar -> escala PERMISO_NEGADO y anota falla
    const envAvisoDir = crearEntorno(t, { supervisor: {} });
    fs.mkdirSync(path.join(envAvisoDir.bloque, 'avisos.md'));
    const rad = correr(envAvisoDir, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'avisar', tipoCausa: 'orquestador', causa: 'falta', evidencia: ['ciclo.json'] }),
      ],
      agy: [implNeg],
    });
    assert.equal(rad.status, 1);
    assert.equal(rad.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(rad.resultado.supervisor.fallas[0].evento, 'negacion');
    assert.match(rad.resultado.supervisor.fallas[0].motivo, /^no se pudo escribir avisos\.md:/);

    // 3) Falla al escribir avisos.md con cancelar -> NO pierde cancelar: escala SUPERVISOR y anota falla
    const envCancelDir = crearEntorno(t, { supervisor: {} });
    fs.mkdirSync(path.join(envCancelDir.bloque, 'avisos.md'));
    const rcd = correr(envCancelDir, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'cancelar', tipoCausa: 'contenido', causa: 'no seguir', evidencia: ['ciclo.json'] }),
      ],
      agy: [implNeg],
    });
    assert.equal(rcd.status, 1);
    assert.equal(rcd.resultado.codigo, 'SUPERVISOR');
    assert.equal(rcd.resultado.motivo, 'supervisor: no seguir');
    assert.equal(rcd.resultado.supervisor.fallas[0].evento, 'negacion');
    assert.match(rcd.resultado.supervisor.fallas[0].motivo, /^no se pudo escribir avisos\.md:/);
  });

  test('si el turno logico ya se relanzo, cancelar en negacion sigue escalando SUPERVISOR sin convertirse en avisar', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const implNeg = (v) => ({
      escribir: { 'src/a.js': v },
      salida: { conversation_id: 'conv-impl', status: 'ERROR', denied_actions: [{ display_name: 'cmd' }] },
    });
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'relanzar', tipoCausa: 'infraestructura', causa: 'primera', evidencia: ['foto.json'] }),
        pasoSup({ accion: 'cancelar', tipoCausa: 'contenido', causa: 'cancelar tras relanzar', evidencia: ['foto.json'] }),
      ],
      agy: [implNeg('v0'), implNeg('v1')],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'SUPERVISOR');
    assert.equal(r.resultado.motivo, 'supervisor: cancelar tras relanzar');
    const negs = r.resultado.supervisor.llamadas.filter((l) => l.evento === 'negacion');
    assert.equal(negs.length, 2);
    assert.equal(negs[1].accion, 'cancelar');
    assert.equal(Object.hasOwn(negs[1], 'accionAplicada'), false);
    assert.equal(fs.readFileSync(path.join(env.bloque, 'avisos.md'), 'utf8').includes('ya se relanzo una vez'), false);
  });

  test('si falla armar la foto en negacion, escala PERMISO_NEGADO, anota falla sin consumo y omite auditoria', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const implNeg = implAgy({ borrar: [path.join(env.bloque, 'instruccion.md')] });
    implNeg.salida.denied_actions = [{ display_name: 'cmd' }];
    const r = correr(env, {
      claude: [supContinuar()],
      agy: [implNeg],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(r.claude.length, 1);
    assert.equal(r.resultado.supervisor.fallas.length, 1);
    const falla = r.resultado.supervisor.fallas[0];
    assert.equal(falla.evento, 'negacion');
    assert.equal(falla.turno, 'r0-implementador');
    assert.match(falla.motivo, /^no se pudo armar la foto:/);
    assert.equal(Object.hasOwn(falla, 'consumo'), false);
    assert.deepEqual(
      r.resultado.supervisor.sinAuditar.map((s) => s.foto),
      ['revision-previa'],
    );
  });

  test('negacion descubre conversacion en disco, actualiza conversaciones para r1, y reinicia pasosAntes al cambiar id', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const implR0 = {
      escribir: { 'src/a.js': 'v0' },
      salida: { status: 'ERROR', denied_actions: [{ display_name: 'ls' }] },
      conversacionAgy: {
        id: 'conv-desc',
        pasos: [{ herramienta: 'run_command', argumentos: { CommandLine: 'ls' }, negado: true }],
      },
    };
    const implRelanzado = {
      escribir: { 'src/a.js': 'v1' },
      salida: { status: 'SUCCESS' },
      conversacionAgy: {
        id: 'conv-desc',
        pasos: [{ herramienta: 'read_file', argumentos: { Path: path.join(env.repo, 'src', 'base.js') } }],
      },
    };
    const implR1 = {
      escribir: { 'src/a.js': 'v2' },
      salida: { conversation_id: 'conv-nueva', status: 'ERROR', denied_actions: [{ display_name: 'pwd' }] },
      conversacionAgy: {
        id: 'conv-nueva',
        pasos: [{ herramienta: 'run_command', argumentos: { CommandLine: 'pwd' }, negado: true }],
      },
    };
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'relanzar', tipoCausa: 'infraestructura', causa: 'retomar', evidencia: ['foto.json'] }),
        pasoSup({ accion: 'avisar', tipoCausa: 'orquestador', causa: 'otra negacion', evidencia: ['foto.json'] }),
      ],
      agy: [implR0, implRelanzado, verifAgy({ salida: { conversation_id: 'conv-verif', status: 'SUCCESS', structured_output: veredictoBloque('CAMBIOS') } }), implR1],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(valorDe(r.agy[1].argv, '--conversation'), 'conv-desc');
    assert.equal(valorDe(r.agy[3].argv, '--conversation'), 'conv-desc');
    const fotoR1 = validarFoto(path.join(env.bloque, 'supervisor', 'negacion-r1-implementador-1')).foto;
    assert.equal(fotoR1.llamadas.length, 1);
    assert.equal(fotoR1.llamadas[0].detalle, 'pwd');
  });

  test('negacion con conversation_id igual o vacio conserva conversacionId previo y pasosAntes', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'relanzar', tipoCausa: 'infraestructura', causa: 'retomar', evidencia: ['foto.json'] }),
      ],
      agy: [
        implAgy({
          conversacionAgy: {
            id: 'conv-impl',
            pasos: [{ herramienta: 'read_file', argumentos: { Path: path.join(env.repo, 'src', 'base.js') } }],
          },
        }),
        verifAgy({ salida: { conversation_id: 'conv-verif', status: 'SUCCESS', structured_output: veredictoBloque('CAMBIOS') } }),
        {
          escribir: { 'src/a.js': 'v2' },
          salida: { conversation_id: '', status: 'ERROR', denied_actions: [{ display_name: 'rm x' }] },
          conversacionAgy: {
            id: 'conv-impl',
            pasos: [{ herramienta: 'run_command', argumentos: { CommandLine: 'rm x' }, negado: true }],
          },
        },
        implAgy({ escribir: { 'src/a.js': 'v3' } }),
        verifAgy(),
      ],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(valorDe(r.agy[3].argv, '--conversation'), 'conv-impl');
    const fotoR1 = validarFoto(path.join(env.bloque, 'supervisor', 'negacion-r1-implementador-1')).foto;
    assert.equal(fotoR1.llamadas.length, 1);
    assert.equal(fotoR1.llamadas[0].detalle, 'rm x');

    // Mismo conversation_id en r1 conserva pasosAntes (no relee la llamada de r0).
    const envMismo = crearEntorno(t, { supervisor: {} });
    const rm = correr(envMismo, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'avisar', tipoCausa: 'orquestador', causa: 'misma conv', evidencia: ['foto.json'] }),
      ],
      agy: [
        implAgy({
          conversacionAgy: {
            id: 'conv-impl',
            pasos: [{ herramienta: 'read_file', argumentos: { Path: path.join(envMismo.repo, 'src', 'base.js') } }],
          },
        }),
        verifAgy({ salida: { conversation_id: 'conv-verif', status: 'SUCCESS', structured_output: veredictoBloque('CAMBIOS') } }),
        {
          escribir: { 'src/a.js': 'v2' },
          salida: { conversation_id: 'conv-impl', status: 'ERROR', denied_actions: [{ display_name: 'rm y' }] },
          conversacionAgy: {
            id: 'conv-impl',
            pasos: [{ herramienta: 'run_command', argumentos: { CommandLine: 'rm y' }, negado: true }],
          },
        },
      ],
    });
    assert.equal(rm.status, 1, rm.stderr);
    assert.equal(rm.resultado.codigo, 'PERMISO_NEGADO');
    const fotoMismo = validarFoto(path.join(envMismo.bloque, 'supervisor', 'negacion-r1-implementador-1')).foto;
    assert.equal(fotoMismo.llamadas.length, 1);
    assert.equal(fotoMismo.llamadas[0].detalle, 'rm y');
  });

  test('negacion -> relanzar actualiza statAnterior para el segundo aviso de tiempo', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const sigT1 = path.join(env.raiz, 't1-listo.txt');
    const sigT2 = path.join(env.raiz, 't2-listo.txt');
    const impl1 = implAgy({ esperarArchivo: sigT1 });
    impl1.salida.denied_actions = [{ display_name: 'cmd' }];
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup(
          {
            accion: 'extender',
            tipoCausa: 'ninguna',
            causa: 'sigue',
            evidencia: ['diff.txt'],
          },
          {
            escribir: { [path.join(env.repo, 'src', 'base.js')]: 'export const x = 2;\n' },
            avisarArchivo: sigT1,
          },
        ),
        pasoSup({ accion: 'relanzar', tipoCausa: 'infraestructura', causa: 'relanzar', evidencia: ['foto.json'] }),
        pasoSup(
          { accion: 'extender', tipoCausa: 'ninguna', causa: 'sigue 2', evidencia: ['diff.txt'] },
          { avisarArchivo: sigT2 },
        ),
      ],
      agy: [impl1, implAgy({ esperarArchivo: sigT2 }), verifAgy({ esperarMs: 20 })],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '300', CICLO_TIMEOUT_AGY_MS: '5000' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    const diffRev2 = fs.readFileSync(
      path.join(env.bloque, 'supervisor', 'tiempo-r0-implementador-2', 'diff-desde-revision.txt'),
      'utf8',
    );
    const seccionAnterior = diffRev2.split('## Ahora')[0];
    assert.ok(seccionAnterior.includes('src/base.js'));
  });
});

// -------------------------------------------------- evento veredicto-invalido

describe('Evento veredicto-invalido', () => {
  test('sin supervisor escala VEREDICTO_INVALIDO sin llamar al supervisor', (t) => {
    const env = crearEntorno(t);
    const inv = { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: { veredicto: 'MAL' } } };
    const r = correr(env, { agy: [implAgy(), inv, inv] });
    assert.equal(r.status, 1);
    assert.equal(r.resultado.codigo, 'VEREDICTO_INVALIDO');
    assert.equal(r.claude.length, 0);
  });

  test('veredicto-invalido -> relanzar con conversacion conocida pide de nuevo, usa prompt exacto y aprueba', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const inv = {
      salida: {
        conversation_id: 'cv-1',
        status: 'SUCCESS',
        structured_output: { veredicto: 'OTRO', criterios: [], hallazgos: [] },
      },
    };
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'agente',
          causa: 'olvido el formato del veredicto',
          evidencia: ['salida-turno.txt'],
          mensajeAgente: 'Usa solo APROBADO o CAMBIOS.',
        }),
      ],
      agy: [implAgy(), inv, inv, verifAgy()],
    });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.agy.length, 4);
    assert.equal(valorDe(r.agy[3].argv, '--conversation'), 'cv-1');
    const promptReintento = valorDe(r.agy[2].argv, '-p');
    const promptSup = valorDe(r.agy[3].argv, '-p');
    assert.equal(
      promptSup,
      `[MODO EJECUTOR] El supervisor pide de nuevo tu veredicto: olvido el formato del veredicto.\n\nUsa solo APROBADO o CAMBIOS.\n\n${promptReintento}`,
    );
    assert.equal(fs.existsSync(path.join(env.bloque, 'logs', 'r0-verificador-supervisor.json')), true);
    assert.equal(fs.existsSync(path.join(env.bloque, 'avisos.md')), false);
    const llamada = r.resultado.supervisor.llamadas.find((l) => l.evento === 'veredicto-invalido');
    assert.equal(llamada.turno, 'r0-verificador');
    assert.equal(llamada.accion, 'relanzar');
    assert.equal(Object.hasOwn(llamada, 'accionAplicada'), false);
  });

  test('veredicto-invalido -> relanzar sin conversacion conocida empieza sesion nueva con prompt original de la ronda', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'infraestructura',
          causa: 'salida truncada',
          evidencia: ['salida-turno.txt'],
        }),
      ],
      agy: [implAgy(), { salidaCruda: 'basura 1' }, { salidaCruda: 'basura 2' }, verifAgy()],
    });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.agy[3].argv.includes('--conversation'), false);
    const promptOriginalVerif = valorDe(r.agy[1].argv, '-p');
    const promptSup = valorDe(r.agy[3].argv, '-p');
    assert.equal(
      promptSup,
      `[MODO EJECUTOR] El supervisor pide de nuevo tu veredicto: salida truncada.\n\n${promptOriginalVerif}`,
    );
  });

  test('si tras el pedido del supervisor vuelve a ser invalido, escala con sufijo exacto sin llamar de nuevo al supervisor', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const inv = { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: { veredicto: 'MAL' } } };
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({
          accion: 'relanzar',
          tipoCausa: 'infraestructura',
          causa: 'reintentar',
          evidencia: ['salida-turno.txt'],
        }),
      ],
      agy: [implAgy(), inv, inv, inv],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'VEREDICTO_INVALIDO');
    assert.equal(
      r.resultado.motivo,
      'el verificador no devolvio un veredicto valido: veredicto ausente o invalido (tambien tras el pedido del supervisor)',
    );
    assert.equal(r.claude.length, 2);
  });

  test('r0-verificador-supervisor es turno logico nuevo: su vigia de tiempo funciona', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const inv = { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: { veredicto: 'MAL' } } };
    const revisando = path.join(env.raiz, 'revisando.flag');
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'relanzar', tipoCausa: 'infraestructura', causa: 'reintentar', evidencia: ['salida-turno.txt'] }),
        pasoSup(
          { accion: 'extender', tipoCausa: 'ninguna', causa: 'verificando aun', evidencia: ['diff.txt'] },
          { avisarArchivo: revisando },
        ),
      ],
      agy: [implAgy({ esperarMs: 20 }), inv, inv, verifAgy({ esperarArchivo: revisando, esperarMs: 500 })],
      // El aviso va despues de un turno corto con arranque lento.
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '20000' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.supervisor.llamadas.some((l) => l.evento === 'tiempo' && l.accion === 'extender'), true);
  });

  test('veredicto-invalido -> avisar deja aviso y escala VEREDICTO_INVALIDO; falla del supervisor tambien escala', (t) => {
    const inv = { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: { veredicto: 'MAL' } } };

    const envAviso = crearEntorno(t, { supervisor: {} });
    const ra = correr(envAviso, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'avisar', tipoCausa: 'contenido', causa: 'criterios imposibles', evidencia: ['foto.json'] }),
      ],
      agy: [implAgy(), inv, inv],
    });
    assert.equal(ra.status, 1);
    assert.equal(ra.resultado.codigo, 'VEREDICTO_INVALIDO');
    assert.equal(ra.resultado.motivo, 'el verificador no devolvio un veredicto valido: veredicto ausente o invalido');
    assert.match(fs.readFileSync(path.join(envAviso.bloque, 'avisos.md'), 'utf8'), /^## .+ · veredicto-invalido · avisar$/m);
    const llamadaAviso = ra.resultado.supervisor.llamadas.find((l) => l.evento === 'veredicto-invalido');
    assert.ok(llamadaAviso);
    assert.equal(llamadaAviso.accion, 'avisar');
    assert.equal(Object.hasOwn(llamadaAviso, 'accionAplicada'), false);
    assert.equal(llamadaAviso.turno, 'r0-verificador');

    const envFalla = crearEntorno(t, { supervisor: {} });
    const rf = correr(envFalla, {
      claude: [supContinuar(), { salidaCruda: 'no-json' }],
      agy: [implAgy(), inv, inv],
    });
    assert.equal(rf.status, 1);
    assert.equal(rf.resultado.codigo, 'VEREDICTO_INVALIDO');
    assert.equal(rf.resultado.supervisor.fallas[0].evento, 'veredicto-invalido');
    assert.equal(rf.resultado.supervisor.fallas[0].turno, 'r0-verificador');
    assert.equal(rf.resultado.supervisor.fallas[0].motivo, 'la salida del supervisor no es JSON');
    assert.match(rf.stderr, /supervisor: fallo en veredicto-invalido r0 verificador:/);

    const envAvisoDir = crearEntorno(t, { supervisor: {} });
    fs.mkdirSync(path.join(envAvisoDir.bloque, 'avisos.md'));
    const rad = correr(envAvisoDir, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'avisar', tipoCausa: 'contenido', causa: 'criterios imposibles', evidencia: ['foto.json'] }),
      ],
      agy: [implAgy(), inv, inv],
    });
    assert.equal(rad.status, 1);
    assert.equal(rad.resultado.codigo, 'VEREDICTO_INVALIDO');
    assert.equal(rad.resultado.motivo, 'el verificador no devolvio un veredicto valido: veredicto ausente o invalido');
    assert.equal(rad.resultado.supervisor.fallas[0].evento, 'veredicto-invalido');
    assert.equal(rad.resultado.supervisor.fallas[0].turno, 'r0-verificador');
    assert.match(rad.resultado.supervisor.fallas[0].motivo, /^no se pudo escribir avisos\.md:/);
    assert.match(rad.stderr, /supervisor: fallo en veredicto-invalido r0 verificador: no se pudo escribir avisos\.md:/);
    assert.match(rad.stderr, /ESCALADO VEREDICTO_INVALIDO: el verificador no devolvio un veredicto valido:/);
  });

  test('si falla armar la foto en veredicto-invalido, escala VEREDICTO_INVALIDO, anota falla sin consumo y omite auditoria', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const inv = { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: { veredicto: 'MAL' } } };
    const invFallaFoto = {
      ...inv,
      borrarRecursivo: [path.join(env.bloque, 'supervisor')],
      escribirDespues: { [path.join(env.bloque, 'supervisor')]: 'no-dir' },
    };
    const r = correr(env, {
      claude: [supContinuar()],
      agy: [implAgy(), inv, invFallaFoto],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'VEREDICTO_INVALIDO');
    assert.equal(r.claude.length, 1);
    assert.equal(r.resultado.supervisor.fallas.length, 1);
    const falla = r.resultado.supervisor.fallas[0];
    assert.equal(falla.evento, 'veredicto-invalido');
    assert.equal(falla.turno, 'r0-verificador');
    assert.match(falla.motivo, /^no se pudo armar la foto:/);
    assert.equal(Object.hasOwn(falla, 'consumo'), false);
    assert.deepEqual(
      r.resultado.supervisor.sinAuditar.map((s) => s.foto),
      ['revision-previa'],
    );
  });

  test('si el turno pedido por el supervisor tras veredicto-invalido escala, devuelve ese escalado', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const inv = { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: { veredicto: 'MAL' } } };
    const r = correr(env, {
      claude: [
        supContinuar(),
        pasoSup({ accion: 'relanzar', tipoCausa: 'infraestructura', causa: 'reintentar', evidencia: ['salida-turno.txt'] }),
      ],
      agy: [implAgy(), inv, inv, verifAgy({ escribir: { 'src/ilegal.js': 'x' } })],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
  });

  test('veredicto-invalido con verificador claude reinicia lineasAntes al cambiar session_id y lo conserva si sigue igual o vacio', (t) => {
    const toolUse = (id, file) => ({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: file } }] },
    });
    const toolRes = (id) => ({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
    });

    // 1) Cambia session_id -> reinicia lineasAntes a 0
    const env = crearEntorno(t, {
      verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      supervisor: {},
    });
    const r = correr(env, {
      claude: [
        supContinuar(),
        {
          salida: {
            type: 'result',
            subtype: 'success',
            is_error: false,
            session_id: 'ses-v1',
            structured_output: { veredicto: 'MAL' },
          },
          sesion: {
            id: 'ses-v1',
            carpetaRepo: true,
            lineas: [toolUse('v1', path.join(env.repo, 'src', 'base.js')), toolRes('v1')],
          },
        },
        {
          salida: {
            type: 'result',
            subtype: 'success',
            is_error: false,
            session_id: 'ses-v2',
            structured_output: { veredicto: 'MAL' },
          },
          sesion: {
            id: 'ses-v2',
            carpetaRepo: true,
            lineas: [toolUse('v2', path.join(env.repo, 'verificar.mjs')), toolRes('v2')],
          },
        },
        pasoSup({ accion: 'avisar', tipoCausa: 'contenido', causa: 'invalido', evidencia: ['foto.json'] }),
      ],
      agy: [implAgy()],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'VEREDICTO_INVALIDO');
    const foto = validarFoto(path.join(env.bloque, 'supervisor', 'veredicto-invalido-r0')).foto;
    assert.equal(foto.llamadas.length, 1);
    assert.ok(foto.llamadas[0].detalle.includes('verificar.mjs'));

    // 2) Mismo session_id en reintento -> conserva lineasAntes (no relee llamadas anteriores)
    const envIgual = crearEntorno(t, {
      verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      supervisor: {},
    });
    const ri = correr(envIgual, {
      claude: [
        supContinuar(),
        {
          salida: {
            type: 'result',
            subtype: 'success',
            is_error: false,
            session_id: 'ses-v1',
            structured_output: { veredicto: 'MAL' },
          },
          sesion: {
            id: 'ses-v1',
            carpetaRepo: true,
            lineas: [toolUse('v1', path.join(envIgual.repo, 'src', 'base.js')), toolRes('v1')],
          },
        },
        {
          salida: {
            type: 'result',
            subtype: 'success',
            is_error: false,
            session_id: 'ses-v1',
            structured_output: { veredicto: 'MAL' },
          },
          sesion: {
            id: 'ses-v1',
            carpetaRepo: true,
            lineas: [toolUse('v2', path.join(envIgual.repo, 'verificar.mjs')), toolRes('v2')],
          },
        },
        pasoSup({ accion: 'avisar', tipoCausa: 'contenido', causa: 'invalido', evidencia: ['foto.json'] }),
      ],
      agy: [implAgy()],
    });
    assert.equal(ri.status, 1, ri.stderr);
    const fotoIgual = validarFoto(path.join(envIgual.bloque, 'supervisor', 'veredicto-invalido-r0')).foto;
    assert.equal(fotoIgual.llamadas.length, 1);
    assert.ok(fotoIgual.llamadas[0].detalle.includes('verificar.mjs'));

    // 3) session_id vacio en reintento -> conserva el previo y lineasAntes
    const envVacio = crearEntorno(t, {
      verificador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      supervisor: {},
    });
    const rv = correr(envVacio, {
      claude: [
        supContinuar(),
        {
          salida: {
            type: 'result',
            subtype: 'success',
            is_error: false,
            session_id: 'ses-v1',
            structured_output: { veredicto: 'MAL' },
          },
          sesion: {
            id: 'ses-v1',
            carpetaRepo: true,
            lineas: [toolUse('v1', path.join(envVacio.repo, 'src', 'base.js')), toolRes('v1')],
          },
        },
        {
          salida: {
            type: 'result',
            subtype: 'success',
            is_error: false,
            session_id: '',
            structured_output: { veredicto: 'MAL' },
          },
          sesion: {
            id: 'ses-v1',
            carpetaRepo: true,
            lineas: [toolUse('v2', path.join(envVacio.repo, 'verificar.mjs')), toolRes('v2')],
          },
        },
        pasoSup({ accion: 'avisar', tipoCausa: 'contenido', causa: 'invalido', evidencia: ['foto.json'] }),
      ],
      agy: [implAgy()],
    });
    assert.equal(rv.status, 1, rv.stderr);
    const fotoVacio = validarFoto(path.join(envVacio.bloque, 'supervisor', 'veredicto-invalido-r0')).foto;
    assert.equal(fotoVacio.llamadas.length, 1);
    assert.ok(fotoVacio.llamadas[0].detalle.includes('verificar.mjs'));
  });
});

// -------------------------------------------------- horaInicio y horaEscalado

describe('horaInicio y horaEscalado en resultado.json', () => {
  test('APROBADO y ERROR traen horaInicio tras duracionSegundos y NO traen horaEscalado; ESCALADO trae ambos', (t) => {
    // APROBADO
    const envOk = crearEntorno(t);
    const rOk = correr(envOk, { agy: [implAgy(), verifAgy()] });
    assert.equal(rOk.status, 0);
    const kOk = Object.keys(rOk.resultado);
    assert.equal(kOk[kOk.indexOf('duracionSegundos') + 1], 'horaInicio');
    assert.equal(Object.hasOwn(rOk.resultado, 'horaEscalado'), false);
    assert.ok(Number.isFinite(Date.parse(rOk.resultado.horaInicio)));

    // ESCALADO
    const envEsc = crearEntorno(t);
    const rEsc = correr(envEsc, { agy: [{ escribir: { 'fuera/x.js': '1' }, salida: { status: 'SUCCESS' } }] });
    assert.equal(rEsc.status, 1);
    const kEsc = Object.keys(rEsc.resultado);
    const idxIni = kEsc.indexOf('horaInicio');
    assert.equal(idxIni, kEsc.indexOf('duracionSegundos') + 1);
    assert.equal(kEsc[idxIni + 1], 'horaEscalado');
    assert.ok(Number.isFinite(Date.parse(rEsc.resultado.horaInicio)));
    assert.ok(Number.isFinite(Date.parse(rEsc.resultado.horaEscalado)));
    assert.ok(Date.parse(rEsc.resultado.horaEscalado) >= Date.parse(rEsc.resultado.horaInicio));

    // ERROR
    const envErr = crearEntorno(t, { maxCorrecciones: -1 });
    const rErr = correr(envErr);
    assert.equal(rErr.status, 2);
    const kErr = Object.keys(rErr.resultado);
    assert.equal(kErr[kErr.indexOf('duracionSegundos') + 1], 'horaInicio');
    assert.equal(Object.hasOwn(rErr.resultado, 'horaEscalado'), false);
  });
});

// ------------------------------------------------ metricas del supervisor y relanzar

describe('Metricas del supervisor y tiempo hasta relanzar', () => {
  test('resultados sin supervisor ni horas dejan JSON y Markdown identicos a antes', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'met-sin-sup-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const bloque = path.join(raiz, 'b1');
    fs.mkdirSync(bloque, { recursive: true });
    fs.writeFileSync(
      path.join(bloque, 'resultado.json'),
      JSON.stringify({
        estado: 'APROBADO',
        codigo: 'OK',
        correcciones: 0,
        duracionSegundos: 10,
        consumo: [{ motor: 'claude', modelo: 'sonnet', tokensEntrada: 100, tokensCache: 0, tokensSalida: 20, costoUsd: 0.5 }],
      }),
    );

    const met = recolectarMetricas(raiz);
    assert.equal(Object.hasOwn(met.bloques[0], 'supervisor'), false);
    assert.equal(Object.hasOwn(met.bloques[0], 'relanzamientos'), false);
    assert.equal(Object.hasOwn(met.totales, 'supervisor'), false);
    const md = formatearMetricasMd(met);
    assert.equal(md.includes('### Supervisor'), false);
    assert.equal(md.includes('### Tiempo hasta relanzar'), false);
  });

  test('consumo y resumen del supervisor en JSON, porModelo aparte aunque coincida modelo verificador, y Markdown', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'met-con-sup-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const b1 = path.join(raiz, 'b1');
    fs.mkdirSync(b1, { recursive: true });

    fs.writeFileSync(
      path.join(b1, 'resultado-intento1.json'),
      JSON.stringify({
        estado: 'ESCALADO',
        codigo: 'PERMISO_NEGADO',
        correcciones: 0,
        duracionSegundos: 60,
        horaInicio: '2026-12-19T10:00:00.000Z',
        horaEscalado: '2026-12-19T10:01:00.000Z',
        consumo: [{ motor: 'claude', modelo: 'sonnet', tokensEntrada: 100, tokensCache: 10, tokensSalida: 20, costoUsd: 0.1 }],
        supervisor: {
          modelo: 'sonnet',
          effort: 'medium',
          llamadas: [
            {
              evento: 'revision-previa',
              accion: 'continuar',
              consumo: { motor: 'claude', modelo: 'sonnet', tokensEntrada: 50, tokensCache: 5, tokensSalida: 10, costoUsd: 0.02 },
            },
            {
              evento: 'tiempo',
              accion: 'extender',
              consumo: { motor: 'claude', modelo: 'sonnet', tokensEntrada: 60, tokensCache: 0, tokensSalida: 10, costoUsd: 0.03 },
            },
            {
              evento: 'tiempo',
              accion: 'relanzar',
              accionAplicada: 'avisar',
              consumo: { motor: 'claude', modelo: 'sonnet', tokensEntrada: 40, tokensCache: 0, tokensSalida: 5, costoUsd: null },
            },
          ],
          fallas: [
            {
              evento: 'negacion',
              motivo: 'error',
              consumo: { motor: 'claude', modelo: 'sonnet', tokensEntrada: 30, tokensCache: 0, tokensSalida: 5, costoUsd: 0.01 },
            },
            { evento: 'negacion', motivo: 'sin consumo' },
          ],
        },
      }),
    );

    fs.writeFileSync(
      path.join(b1, 'resultado.json'),
      JSON.stringify({
        estado: 'APROBADO',
        codigo: 'OK',
        correcciones: 0,
        duracionSegundos: 30,
        horaInicio: '2026-12-19T10:03:30.000Z',
        consumo: [{ motor: 'claude', modelo: 'sonnet', tokensEntrada: 200, tokensCache: 0, tokensSalida: 40, costoUsd: 0.2 }],
        supervisor: {
          modelo: 'sonnet',
          effort: 'medium',
          llamadas: [
            { evento: 'negacion', accion: 'relanzar', consumo: null },
            { evento: 'tiempo', accion: 'cancelar', consumo: null },
          ],
          fallas: [],
        },
      }),
    );

    const met = recolectarMetricas(raiz);
    const bloque = met.bloques[0];
    assert.equal(bloque.tokensEntrada, 480);
    assert.equal(bloque.tokensCache, 15);
    assert.equal(bloque.tokensSalida, 90);
    assert.ok(Math.abs(bloque.costoUsd - 0.36) < 1e-9);
    assert.equal(bloque.porModelo['claude:sonnet'].turnos, 2);
    assert.equal(bloque.porModelo['supervisor claude:sonnet'].turnos, 4);
    assert.equal(bloque.porModelo['supervisor claude:sonnet'].tokensEntrada, 180);

    assert.deepEqual(
      { ...bloque.supervisor, costoUsd: Number(bloque.supervisor.costoUsd.toFixed(4)) },
      {
        llamadas: 5,
        fallas: 2,
        extensiones: 1,
        cancelaciones: 1,
        relanzamientos: 1,
        avisos: 1,
        costoUsd: 0.06,
      },
    );
    assert.deepEqual(bloque.relanzamientos, [{ intento: 1, minutos: 2.5 }]);
    assert.deepEqual(
      { ...met.totales.supervisor, costoUsd: Number(met.totales.supervisor.costoUsd.toFixed(4)) },
      { ...bloque.supervisor, costoUsd: Number(bloque.supervisor.costoUsd.toFixed(4)) },
    );

    const md = formatearMetricasMd(met);
    assert.ok(md.includes('| supervisor claude:sonnet | 4 |'));
    assert.ok(md.includes('### Supervisor'));
    assert.ok(md.includes('- Llamadas: 5 (2 fallas)'));
    assert.ok(md.includes('- Extensiones: 1'));
    assert.ok(md.includes('- Cancelaciones: 1'));
    assert.ok(md.includes('- Relanzamientos: 1'));
    assert.ok(md.includes('- Avisos: 1'));
    assert.ok(md.includes('- USD: 0,06'));
    assert.ok(md.includes('### Tiempo hasta relanzar'));
    assert.ok(md.includes('- b1, intento 1: 2.5 min'));
    assert.ok(md.includes('- Promedio: 2.5 min'));
  });

  test('tiempo hasta relanzar ignora negativos, horas invalidas, no escalados, y promedia multiples bloques', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'met-relanzar-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));

    // Bloque a: intento 1 escalado valido (1.5 min), intento 2 con fecha invalida, intento 3 negativo -> solo intento 1 cuenta
    const a = path.join(raiz, 'a');
    fs.mkdirSync(a, { recursive: true });
    fs.writeFileSync(
      path.join(a, 'resultado-intento1.json'),
      JSON.stringify({ estado: 'ESCALADO', horaEscalado: '2026-12-19T10:00:00.000Z' }),
    );
    fs.writeFileSync(
      path.join(a, 'resultado-intento2.json'),
      JSON.stringify({
        estado: 'ESCALADO',
        horaInicio: '2026-12-19T10:01:30.000Z',
        horaEscalado: 'no-es-fecha',
      }),
    );
    fs.writeFileSync(
      path.join(a, 'resultado-intento3.json'),
      JSON.stringify({
        estado: 'ESCALADO',
        horaInicio: '2026-12-19T10:05:00.000Z',
        horaEscalado: '2026-12-19T10:10:00.000Z',
      }),
    );
    fs.writeFileSync(
      path.join(a, 'resultado.json'),
      JSON.stringify({ estado: 'APROBADO', horaInicio: '2026-12-19T10:08:00.000Z' }),
    );

    // Bloque b: intento 1 ERROR con horaEscalado (no ESCALADO -> no cuenta), intento 2 ESCALADO -> 3.0 min
    const b = path.join(raiz, 'b');
    fs.mkdirSync(b, { recursive: true });
    fs.writeFileSync(
      path.join(b, 'resultado-intento1.json'),
      JSON.stringify({ estado: 'ERROR', horaEscalado: '2026-12-19T10:00:00.000Z' }),
    );
    fs.writeFileSync(
      path.join(b, 'resultado-intento2.json'),
      JSON.stringify({
        estado: 'ESCALADO',
        horaInicio: '2026-12-19T10:02:00.000Z',
        horaEscalado: '2026-12-19T10:03:00.000Z',
      }),
    );
    fs.writeFileSync(
      path.join(b, 'resultado.json'),
      JSON.stringify({ estado: 'APROBADO', horaInicio: '2026-12-19T10:06:00.000Z' }),
    );

    const met = recolectarMetricas(raiz);
    assert.deepEqual(met.bloques[0].relanzamientos, [{ intento: 1, minutos: 1.5 }]);
    assert.deepEqual(met.bloques[1].relanzamientos, [{ intento: 2, minutos: 3 }]);
    const md = formatearMetricasMd(met);
    assert.ok(md.includes('- a, intento 1: 1.5 min'));
    assert.ok(md.includes('- b, intento 2: 3 min'));
    assert.ok(md.includes('- Promedio: 2.3 min'));
  });

  test('metricas tolera llamadas/fallas no arreglo o no objeto, mantiene costoUsd null cuando ninguno trae costo y redondea/numera relanzamientos', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'met-bordes-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));

    const b1 = path.join(raiz, 'b1');
    fs.mkdirSync(b1, { recursive: true });
    fs.writeFileSync(
      path.join(b1, 'resultado-intento2.json'),
      JSON.stringify({
        estado: 'ESCALADO',
        horaEscalado: '2026-12-19T10:00:00.000Z',
        supervisor: {
          llamadas: 'no-arreglo',
          fallas: 'no-arreglo',
        },
      }),
    );
    fs.writeFileSync(
      path.join(b1, 'resultado-intento3.json'),
      JSON.stringify({
        estado: 'ESCALADO',
        horaInicio: '2026-12-19T10:00:00.000Z',
        horaEscalado: '2026-12-19T10:00:00.000Z',
      }),
    );
    fs.writeFileSync(
      path.join(b1, 'resultado-intento4.json'),
      JSON.stringify({
        estado: 'ESCALADO',
        horaInicio: '2026-12-19T10:01:10.000Z',
        horaEscalado: '2026-12-19T10:05:00.000Z',
      }),
    );
    fs.writeFileSync(
      path.join(b1, 'resultado.json'),
      JSON.stringify({
        estado: 'APROBADO',
        horaInicio: 'invalida',
        supervisor: {
          llamadas: [
            null,
            'x',
            {
              accion: 'extender',
              consumo: { motor: 'claude', modelo: 'sonnet', tokensEntrada: 10, tokensCache: 0, tokensSalida: 5, costoUsd: null },
            },
          ],
          fallas: [
            null,
            42,
            {
              motivo: 'f',
              consumo: { motor: 'claude', modelo: 'sonnet', tokensEntrada: 5, tokensCache: 0, tokensSalida: 2, costoUsd: null },
            },
          ],
        },
      }),
    );

    const met = recolectarMetricas(raiz);
    const bloque = met.bloques[0];
    assert.equal(bloque.supervisor.llamadas, 1);
    assert.equal(bloque.supervisor.extensiones, 1);
    assert.equal(bloque.supervisor.fallas, 1);
    assert.equal(bloque.supervisor.costoUsd, null);
    assert.equal(met.totales.supervisor.costoUsd, null);
    assert.deepEqual(bloque.relanzamientos, [
      { intento: 2, minutos: 0 },
      { intento: 3, minutos: 1.2 },
    ]);
    const md = formatearMetricasMd(met);
    assert.ok(md.includes('- USD: —'));
    assert.ok(md.includes('- b1, intento 2: 0 min'));
    assert.ok(md.includes('- b1, intento 3: 1.2 min'));

    // supervisor sin llamadas ni fallas (ausentes) no debe lanzar TypeError.
    const raizVacio = fs.mkdtempSync(path.join(os.tmpdir(), 'met-sup-vacio-'));
    t.after(() => fs.rmSync(raizVacio, { recursive: true, force: true }));
    const b2 = path.join(raizVacio, 'b2');
    fs.mkdirSync(b2, { recursive: true });
    fs.writeFileSync(path.join(b2, 'resultado.json'), JSON.stringify({ estado: 'APROBADO', supervisor: {} }));
    const metVacio = recolectarMetricas(raizVacio);
    assert.equal(metVacio.bloques[0].supervisor.llamadas, 0);
    assert.equal(metVacio.bloques[0].supervisor.fallas, 0);
    assert.equal(metVacio.bloques[0].supervisor.costoUsd, null);
  });
});

// ------------------------------------------------ auditoria del supervisor

describe('Auditoria de la sesion del supervisor', () => {
  test('ejecutarSupervisor devuelve sessionId en exito y en fallas con salida (y null si falta)', async (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'sup-sesid-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const fotoDir = path.join(raiz, 'foto');
    fs.mkdirSync(fotoDir, { recursive: true });
    fs.writeFileSync(
      path.join(fotoDir, 'foto.json'),
      JSON.stringify({
        version: 1,
        evento: 'revision-previa',
        bloque: 'b',
        turno: null,
        llamadas: [],
        detalleEvento: 'd',
      }),
    );

    const esc = path.join(raiz, 'claude.json');
    fs.writeFileSync(
      esc,
      JSON.stringify([
        pasoSup({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['foto.json'] }),
        {
          salida: {
            type: 'result',
            subtype: 'success',
            is_error: true,
            session_id: 'ses-falla',
          },
        },
        {
          salida: {
            type: 'result',
            subtype: 'success',
            is_error: false,
            structured_output: { accion: 'continuar', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['foto.json'] },
          },
        },
        {
          salida: {
            type: 'result',
            subtype: 'success',
            is_error: false,
            session_id: '',
            structured_output: { accion: 'continuar', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['foto.json'] },
          },
        },
      ]),
    );
    const prevClaude = process.env.CICLO_CLAUDE;
    const prevEsc = process.env.CLAUDE_FALSO_ESCENARIO;
    process.env.CICLO_CLAUDE = CLAUDE_FALSO;
    process.env.CLAUDE_FALSO_ESCENARIO = esc;
    t.after(() => {
      if (prevClaude === undefined) delete process.env.CICLO_CLAUDE;
      else process.env.CICLO_CLAUDE = prevClaude;
      if (prevEsc === undefined) delete process.env.CLAUDE_FALSO_ESCENARIO;
      else process.env.CLAUDE_FALSO_ESCENARIO = prevEsc;
    });

    const r1 = await ejecutarSupervisor({ fotoDir, modelo: 'sonnet', env: process.env });
    assert.equal(r1.ok, true);
    assert.equal(r1.sessionId, 'ses-sup');

    const r2 = await ejecutarSupervisor({ fotoDir, modelo: 'sonnet', env: process.env });
    assert.equal(r2.ok, false);
    assert.equal(r2.sessionId, 'ses-falla');

    const r3 = await ejecutarSupervisor({ fotoDir, modelo: 'sonnet', env: process.env });
    assert.equal(r3.ok, true);
    assert.equal(r3.sessionId, null);

    const r4 = await ejecutarSupervisor({ fotoDir, modelo: 'sonnet', env: process.env });
    assert.equal(r4.ok, true);
    assert.equal(r4.sessionId, null);
  });

  test('audita la sesion del supervisor con la carpeta de la foto como unica zona permitida', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const fotoRev = path.join(env.bloque, 'supervisor', 'revision-previa');

    // Para que rutaSesionClaude encuentre la sesion, creamos el jsonl en env.raizClaude/projects/<carpeta>.
    const pasoConAccesos = (id, accion, lineas) => ({
      ...pasoSup(accion),
      salida: {
        ...pasoSup(accion).salida,
        session_id: id,
      },
      sesion: {
        id,
        carpetaRepo: true,
        lineas,
      },
    });

    const toolUse = (id, name, input) => ({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id, name, input }] },
    });
    const toolRes = (id) => ({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
    });

    const revisando = path.join(env.raiz, 'revisando.flag');
    const r = correr(env, {
      claude: [
        // 1) revision-previa: lee dentro de su foto (permitido) y lee el repo y bloqueDir (fuera de su foto!)
        pasoConAccesos(
          'sup-ses-1',
          { accion: 'continuar', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['foto.json'] },
          [
            toolUse('u1', 'Read', { file_path: path.join(fotoRev, 'foto.json') }),
            toolRes('u1'),
            toolUse('u2', 'Read', { file_path: path.join(env.repo, 'src', 'base.js') }),
            toolRes('u2'),
            toolUse('u3', 'Read', { file_path: path.join(env.bloque, 'ciclo.json') }),
            toolRes('u3'),
            // Acceso de clase 'variable' (no 'fuera'): no debe entrar en supervisor.accesosFuera.
            toolUse('u4', 'Bash', { command: 'echo $HOME' }),
            toolRes('u4'),
          ],
        ),
        // 2) tiempo: sin sesion en disco -> va a supervisor.sinAuditar
        pasoSup(
          { accion: 'extender', tipoCausa: 'ninguna', causa: 'avanza', evidencia: ['diff.txt'] },
          { avisarArchivo: revisando },
        ),
      ],
      agy: [
        implAgy({
          esperarArchivo: revisando,
          esperarMs: 500,
          conversacionAgy: {
            id: 'conv-impl',
            pasos: [{ herramienta: 'read_file', argumentos: { Path: path.join(env.repo, 'src', 'base.js') } }],
          },
        }),
        verifAgy({
          esperarMs: 20,
          conversacionAgy: {
            id: 'conv-verif',
            pasos: [{ herramienta: 'read_file', argumentos: { Path: path.join(env.repo, 'src', 'base.js') } }],
          },
        }),
      ],
      // El aviso va despues de un turno corto con arranque lento.
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '20000' },
    });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    // No contamina accesosFuera ni turnosSinAuditar del ciclo.
    assert.deepEqual(r.resultado.accesosFuera, []);
    assert.deepEqual(r.resultado.turnosSinAuditar, []);

    assert.equal(r.resultado.supervisor.accesosFuera.length, 2);
    assert.equal(r.resultado.supervisor.accesosFuera[0].foto, 'revision-previa');
    assert.equal(r.resultado.supervisor.accesosFuera[0].herramienta, 'read');
    assert.equal(Object.hasOwn(r.resultado.supervisor.accesosFuera[0], 'clase'), false);
    assert.ok(r.resultado.supervisor.accesosFuera[0].detalle.includes('base.js'));
    assert.equal(r.resultado.supervisor.accesosFuera[1].foto, 'revision-previa');
    assert.ok(r.resultado.supervisor.accesosFuera[1].detalle.includes('ciclo.json'));
    assert.match(r.stderr, /supervisor: auditoria revision-previa: accesos fuera 2/);

    assert.equal(r.resultado.supervisor.sinAuditar.length, 1);
    assert.equal(r.resultado.supervisor.sinAuditar[0].foto, 'tiempo-r0-implementador-1');
    assert.equal(r.resultado.supervisor.sinAuditar[0].motivo, 'no se encontro el historial de la sesion');

    // Si el supervisor solo lee dentro de su foto (o usa variables), no registra ni imprime accesos fuera.
    const envLimpio = crearEntorno(t, { supervisor: {} });
    const fotoRevLimpio = path.join(envLimpio.bloque, 'supervisor', 'revision-previa');
    const rl = correr(envLimpio, {
      claude: [
        pasoConAccesos(
          'sup-ses-limpia',
          { accion: 'continuar', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['foto.json'] },
          [
            toolUse('l1', 'Read', { file_path: path.join(fotoRevLimpio, 'foto.json') }),
            toolRes('l1'),
            toolUse('l2', 'Bash', { command: 'echo $HOME' }),
            toolRes('l2'),
          ],
        ),
      ],
      agy: [implAgy(), verifAgy()],
    });
    assert.equal(rl.status, 0, rl.stderr);
    assert.deepEqual(rl.resultado.supervisor.accesosFuera, []);
    assert.equal(rl.stderr.includes('accesos fuera'), false);
  });

  test('audita sesion del supervisor en negacion y veredicto-invalido', (t) => {
    const toolUse = (id, name, input) => ({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id, name, input }] },
    });
    const toolRes = (id) => ({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
    });
    const pasoConLectura = (id, accion) => ({
      ...pasoSup(accion),
      salida: { ...pasoSup(accion).salida, session_id: id },
      sesion: {
        id,
        carpetaRepo: true,
        lineas: [toolUse('x1', 'Read', { file_path: path.join(envRepo(t), 'src', 'base.js') }), toolRes('x1')],
      },
    });
    function envRepo(testCtx) {
      return testCtx.repoRef;
    }

    const envNeg = crearEntorno(t, { supervisor: {} });
    t.repoRef = envNeg.repo;
    const implNeg = implAgy();
    implNeg.salida.denied_actions = [{ display_name: 'cmd' }];
    const rn = correr(envNeg, {
      claude: [
        supContinuar(),
        pasoConLectura('ses-neg-audit', { accion: 'avisar', tipoCausa: 'orquestador', causa: 'falta', evidencia: ['foto.json'] }),
      ],
      agy: [implNeg],
    });
    assert.equal(rn.status, 1, rn.stderr);
    assert.equal(rn.resultado.supervisor.accesosFuera.some((a) => a.foto === 'negacion-r0-implementador-1'), true);
    assert.match(rn.stderr, /supervisor: auditoria negacion-r0-implementador-1: accesos fuera 1/);

    const envVer = crearEntorno(t, { supervisor: {} });
    t.repoRef = envVer.repo;
    const inv = { salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: { veredicto: 'MAL' } } };
    const rv = correr(envVer, {
      claude: [
        supContinuar(),
        pasoConLectura('ses-ver-audit', { accion: 'avisar', tipoCausa: 'contenido', causa: 'mal', evidencia: ['foto.json'] }),
      ],
      agy: [implAgy(), inv, inv],
    });
    assert.equal(rv.status, 1, rv.stderr);
    assert.equal(rv.resultado.supervisor.accesosFuera.some((a) => a.foto === 'veredicto-invalido-r0'), true);
    assert.match(rv.stderr, /supervisor: auditoria veredicto-invalido-r0: accesos fuera 1/);
  });

  test('auditoria del supervisor registra sin session_id, lectura no disponible y error de lectura sin tumbar el ciclo', (t) => {
    const toolUse = (id, name, input) => ({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id, name, input }] },
    });

    // 1) Sin session_id
    const envSinId = crearEntorno(t, { supervisor: {} });
    const supSinId = pasoSup({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['foto.json'] });
    supSinId.salida.session_id = '';
    const r1 = correr(envSinId, { claude: [supSinId], agy: [implAgy(), verifAgy()] });
    assert.equal(r1.status, 0, r1.stderr);
    assert.deepEqual(r1.resultado.supervisor.sinAuditar, [
      { foto: 'revision-previa', motivo: 'la salida no trae session_id' },
    ]);

    // 2) Historial no disponible (llamada sin tool_result)
    const envInc = crearEntorno(t, { supervisor: {} });
    const supInc = {
      ...pasoSup({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['foto.json'] }),
      salida: {
        ...pasoSup({ accion: 'continuar', tipoCausa: 'ninguna', causa: 'ok', evidencia: ['foto.json'] }).salida,
        session_id: 'ses-inc',
      },
      sesion: {
        id: 'ses-inc',
        carpetaRepo: true,
        lineas: [toolUse('u1', 'Read', { file_path: path.join(envInc.bloque, 'supervisor', 'revision-previa', 'foto.json') })],
      },
    };
    const r2 = correr(envInc, { claude: [supInc], agy: [implAgy(), verifAgy()] });
    assert.equal(r2.status, 0, r2.stderr);
    assert.deepEqual(r2.resultado.supervisor.sinAuditar, [
      { foto: 'revision-previa', motivo: 'llamada sin resultado: Read' },
    ]);

    // 3) Error al leer (projects es un archivo en lugar de carpeta -> ENOTDIR capturado por catch)
    const envErr = crearEntorno(t, { supervisor: {} });
    fs.mkdirSync(envErr.raizClaude, { recursive: true });
    fs.writeFileSync(path.join(envErr.raizClaude, 'projects'), 'no-dir', 'utf8');
    const r3 = correr(envErr, { claude: [supContinuar()], agy: [implAgy(), verifAgy()] });
    assert.equal(r3.status, 0, r3.stderr);
    assert.equal(r3.resultado.estado, 'APROBADO');
    assert.equal(r3.resultado.supervisor.sinAuditar.length, 1);
    assert.equal(r3.resultado.supervisor.sinAuditar[0].foto, 'revision-previa');
    assert.match(r3.resultado.supervisor.sinAuditar[0].motivo, /^error al leer el historial:/);
  });
});

// ------------------------------------------------ revision tiempo que llega tarde

describe('Revision tiempo que llega tarde', () => {
  test('si el turno termina mientras el supervisor revisa tiempo (exito), queda con accionAplicada ignorada y sin aviso', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [
        supContinuar(),
        {
          esperarMs: 1400,
          ...pasoSup({
            accion: 'cancelar',
            tipoCausa: 'contenido',
            causa: 'decision tardia',
            evidencia: ['diff.txt'],
          }),
        },
      ],
      agy: [implAgy({ esperarMs: 800 }), verifAgy({ esperarMs: 20 })],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '500', CICLO_TIMEOUT_AGY_MS: '5000' },
    });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(fs.existsSync(path.join(env.bloque, 'avisos.md')), false);
    const llamadaTardia = r.resultado.supervisor.llamadas.find((l) => l.evento === 'tiempo');
    assert.ok(llamadaTardia);
    assert.equal(llamadaTardia.accion, 'cancelar');
    assert.equal(llamadaTardia.accionAplicada, 'ignorada');
  });

  test('si la revision tiempo que llega tarde falla, queda en supervisor.fallas', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [
        supContinuar(),
        {
          esperarMs: 1400,
          salidaCruda: 'no-json\n',
        },
      ],
      // El turno recibe el aviso y termina antes de que el supervisor responda.
      agy: [implAgy({ esperarMs: 3000 }), verifAgy({ esperarMs: 20 })],
      // El aviso va despues de un turno corto con arranque lento.
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '2500', CICLO_TIMEOUT_AGY_MS: '20000' },
    });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.resultado.supervisor.fallas.length, 1);
    assert.equal(r.resultado.supervisor.fallas[0].evento, 'tiempo');
    assert.equal(r.resultado.supervisor.fallas[0].turno, 'r0-implementador');
  });

  test('si el turno que recibe revision tiempo tardia escala al terminar, espera la revision antes de escribir resultado.json', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [
        supContinuar(),
        {
          esperarMs: 1400,
          ...pasoSup({
            accion: 'cancelar',
            tipoCausa: 'contenido',
            causa: 'tardia tras escalado',
            evidencia: ['diff.txt'],
          }),
        },
      ],
      agy: [implAgy({ esperarMs: 800, escribir: { 'fuera/ilegal.js': 'x' } })],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '400', CICLO_TIMEOUT_AGY_MS: '5000' },
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'FUERA_DE_PERMITIDOS');
    const llamadaTardia = r.resultado.supervisor.llamadas.find((l) => l.evento === 'tiempo');
    assert.ok(llamadaTardia);
    assert.equal(llamadaTardia.accion, 'cancelar');
    assert.equal(llamadaTardia.accionAplicada, 'ignorada');
  });
});

// ------------------------------------------------ documentacion

describe('Documentacion B6.3b', () => {
  test('referencia/script.md y SKILL.md documentan negacion, veredicto-invalido, horas, auditoria y metricas', () => {
    const scriptMd = fs.readFileSync(path.join(RAIZ_SKILL, 'referencia', 'script.md'), 'utf8');
    assert.match(scriptMd, /negacion-r<ronda>-<rol>-<n>/);
    assert.match(scriptMd, /veredicto-invalido-r<ronda>/);
    assert.match(scriptMd, /horaInicio/);
    assert.match(scriptMd, /horaEscalado/);
    assert.match(scriptMd, /accesosFuera/);
    assert.match(scriptMd, /sinAuditar/);
    assert.match(scriptMd, /accionAplicada.*"ignorada"/);

    const skillMd = fs.readFileSync(path.join(RAIZ_SKILL, 'SKILL.md'), 'utf8');
    assert.match(skillMd, /negación de agy.*veredicto inválido|negación.*veredicto inválido/s);
    assert.match(skillMd, /supervisor\.accesosFuera/);
    assert.match(skillMd, /Tiempo hasta relanzar|tiempo hasta relanzar/);
  });
});

// ------------------------------------------------ correcciones del PR 74 (B6.3c)

const veredictoMalo = (extra = {}) => ({
  salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: { veredicto: 'MAL' } },
  ...extra,
});

function assertFotos(env, nombres, prefijo) {
  const carpeta = path.join(env.bloque, 'supervisor');
  assert.deepEqual(
    fs.readdirSync(carpeta).filter((nombre) => nombre.startsWith(prefijo)).sort(),
    nombres,
  );
  for (const nombre of nombres) {
    assert.equal(validarFoto(path.join(carpeta, nombre)).ok, true, nombre);
  }
}

describe('B6.3c fotos por turno logico', () => {
  test('tiempo: el verificador, su reintento y el pedido del supervisor tienen carpetas propias', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const banderas = [0, 1, 2, 3].map((i) => path.join(env.raiz, `revisando-${i}.flag`));
    const extender = (i) =>
      pasoSup(
        { accion: 'extender', tipoCausa: 'ninguna', causa: 'sigue', evidencia: ['diff.txt'] },
        { avisarArchivo: banderas[i] },
      );
    const r = correr(env, {
      claude: [
        supContinuar(),
        extender(0),
        extender(1),
        extender(2),
        pasoSup({ accion: 'relanzar', tipoCausa: 'infraestructura', causa: 'pedir', evidencia: ['salida-turno.txt'] }),
        extender(3),
      ],
      agy: [
        implAgy({ esperarArchivo: banderas[0] }),
        veredictoMalo({ esperarArchivo: banderas[1] }),
        veredictoMalo({ esperarArchivo: banderas[2] }),
        verifAgy({ esperarArchivo: banderas[3] }),
      ],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '3000', CICLO_TIMEOUT_AGY_MS: '30000' },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assertFotos(
      env,
      [
        'tiempo-r0-implementador-1',
        'tiempo-r0-verificador-1',
        'tiempo-r0-verificador-reintento-1',
        'tiempo-r0-verificador-supervisor-1',
      ],
      'tiempo-',
    );
    const sinAuditar = r.resultado.supervisor.sinAuditar.map((s) => s.foto);
    assert.ok(sinAuditar.includes('tiempo-r0-verificador-reintento-1'), JSON.stringify(sinAuditar));
  });

  test('negacion: el verificador y su reintento tienen carpetas propias', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const negado = (paso) => {
      paso.salida.denied_actions = [{ display_name: 'cmd' }];
      return paso;
    };
    const relanzar = pasoSup({ accion: 'relanzar', tipoCausa: 'infraestructura', causa: 'otra vez', evidencia: ['foto.json'] });
    const r = correr(env, {
      claude: [
        supContinuar(),
        relanzar,
        pasoSup({ accion: 'avisar', tipoCausa: 'orquestador', causa: 'falta permiso', evidencia: ['foto.json'] }),
      ],
      agy: [implAgy(), negado(verifAgy()), veredictoMalo(), negado(veredictoMalo())],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    assertFotos(env, ['negacion-r0-verificador-1', 'negacion-r0-verificador-reintento-1'], 'negacion-');
    const sinAuditar = r.resultado.supervisor.sinAuditar.map((s) => s.foto);
    assert.ok(sinAuditar.includes('negacion-r0-verificador-reintento-1'), JSON.stringify(sinAuditar));
  });
});

describe('B6.3c foto del turno relanzado', () => {
  test('el reintento del verificador relanzado sigue la cuenta en la carpeta del reintento', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const negado = (paso) => {
      paso.salida.denied_actions = [{ display_name: 'cmd' }];
      return paso;
    };
    const negacion = (accion) =>
      pasoSup({ accion, tipoCausa: 'infraestructura', causa: 'nego', evidencia: ['foto.json'] });
    const r = correr(env, {
      claude: [supContinuar(), negacion('relanzar'), negacion('avisar')],
      agy: [implAgy(), veredictoMalo(), negado(veredictoMalo()), negado(veredictoMalo())],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(r.agy.length, 4);
    assertFotos(env, ['negacion-r0-verificador-reintento-1', 'negacion-r0-verificador-reintento-2'], 'negacion-');
  });
});

describe('B6.3c numero de intento mas alto', () => {
  test('con intentos 2 y 10, el mas alto es 10 aunque se lea antes que el 2', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'met-maximo-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const escribir = (nombre, datos) => fs.writeFileSync(path.join(raiz, nombre), JSON.stringify(datos), 'utf8');
    escribir('resultado-intento2.json', {
      estado: 'ESCALADO',
      horaInicio: '2026-12-19T09:00:00.000Z',
      horaEscalado: '2026-12-19T09:05:00.000Z',
    });
    escribir('resultado-intento10.json', {
      estado: 'ESCALADO',
      horaInicio: '2026-12-19T10:00:00.000Z',
      horaEscalado: '2026-12-19T10:05:00.000Z',
    });
    escribir('resultado.json', { estado: 'APROBADO', horaInicio: '2026-12-19T10:12:00.000Z' });

    const met = recolectarMetricas(raiz);
    assert.deepEqual(met.bloques[0].relanzamientos, [{ intento: 10, minutos: 7 }]);
  });
});

describe('B6.3c tiempo hasta relanzar solo entre intentos consecutivos', () => {
  const escalado = (inicio, fin) => ({
    estado: 'ESCALADO',
    horaInicio: `2026-12-19T${inicio}:00.000Z`,
    horaEscalado: `2026-12-19T${fin}:00.000Z`,
  });
  const aprobado = (inicio) => ({ estado: 'APROBADO', horaInicio: `2026-12-19T${inicio}:00.000Z` });

  test('un intento roto o ausente corta el par, sin error y sin afectar otras carpetas', (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'met-consecutivos-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const escribir = (bloque, nombre, datos) => {
      fs.mkdirSync(path.join(raiz, bloque), { recursive: true });
      const texto = typeof datos === 'string' ? datos : JSON.stringify(datos);
      fs.writeFileSync(path.join(raiz, bloque, nombre), texto, 'utf8');
    };

    // a: el intento 2 esta roto.
    escribir('a', 'resultado-intento1.json', escalado('10:00', '10:05'));
    escribir('a', 'resultado-intento2.json', '{roto');
    escribir('a', 'resultado.json', aprobado('10:30'));
    // b: no hay intento 2.
    escribir('b', 'resultado-intento1.json', escalado('10:00', '10:05'));
    escribir('b', 'resultado-intento3.json', escalado('10:20', '10:25'));
    escribir('b', 'resultado.json', aprobado('10:29'));
    // c: completos.
    escribir('c', 'resultado-intento1.json', escalado('10:00', '10:05'));
    escribir('c', 'resultado-intento2.json', escalado('10:07', '10:10'));
    escribir('c', 'resultado.json', aprobado('10:13'));
    // d: un solo intento, despues de carpetas con numeros mas altos.
    escribir('d', 'resultado-intento1.json', escalado('10:00', '10:05'));
    escribir('d', 'resultado.json', aprobado('10:11'));
    // e: sin resultado.json y sin el intento 2.
    escribir('e', 'resultado-intento1.json', escalado('10:00', '10:05'));
    escribir('e', 'resultado-intento3.json', escalado('10:20', '10:25'));

    const met = recolectarMetricas(raiz);
    assert.deepEqual(
      met.bloques.map((b) => [b.bloque, b.relanzamientos ?? null]),
      [
        ['a', null],
        ['b', [{ intento: 3, minutos: 4 }]],
        [
          'c',
          [
            { intento: 1, minutos: 2 },
            { intento: 2, minutos: 3 },
          ],
        ],
        ['d', [{ intento: 1, minutos: 6 }]],
        ['e', null],
      ],
    );
    assert.deepEqual(
      met.errores.map((e) => e.archivo),
      ['a/resultado-intento2.json'],
    );
    const md = formatearMetricasMd(met);
    assert.ok(md.includes('### Archivos que no se pudieron leer'));
    assert.ok(md.includes('- Promedio: 3.8 min'));
  });
});

describe('B6.3c corte exacto de salida-turno.txt', () => {
  test('200001 caracteres se cortan a 200000 exactos con el sufijo', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const res = armarFotoVeredictoInvalido({
      bloqueDir: env.bloque,
      bloque: env.bloqueNombre,
      repo: env.repo,
      motor: 'claude',
      modelo: 'sonnet',
      ronda: 0,
      minutosTranscurridos: 0,
      timeoutMinutos: 60,
      extensiones: 0,
      motivo: 'm',
      prompt: 'p',
      stdoutTurno: 'b'.repeat(200001),
      lecturaLlamadas: { disponible: true, llamadas: [] },
    });
    const texto = fs.readFileSync(path.join(res.fotoDir, 'salida-turno.txt'), 'utf8');
    assert.equal(texto.length, 200000);
    assert.ok(texto.endsWith('b\n[salida cortada]\n'));
  });
});

// ------------------------------------------------ accesos negados del supervisor (issue #90)

test('un acceso del supervisor negado solo en permission_denials queda en accesosFuera con negado true', (t) => {
  const env = crearEntorno(t, { supervisor: {} });
  const sup = supContinuar();
  sup.salida.permission_denials = [{ tool_name: 'Read', tool_use_id: 'u1' }];
  sup.sesion = {
    id: 'ses-sup',
    carpetaRepo: true,
    // El historial no marca la negacion: solo la salida la trae.
    lineas: [
      {
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 'u1', name: 'Read', input: { file_path: path.join(env.repo, 'src', 'base.js') } }],
        },
      },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'ok' }] } },
    ],
  };
  const r = correr(env, { claude: [sup], agy: [implAgy(), verifAgy()] });

  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.resultado.supervisor.accesosFuera.length, 1);
  assert.equal(r.resultado.supervisor.accesosFuera[0].foto, 'revision-previa');
  assert.equal(r.resultado.supervisor.accesosFuera[0].negado, true);
});
