// Pruebas del verificador de B6.3c: fotos por turno logico (C6), intentos
// consecutivos de --metricas (C7) y sigueActivo sin nieto (C2).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { armarFotoNegacion, armarFotoTiempo, validarFoto } from '../ciclo.mjs';
import { formatearMetricasMd, recolectarMetricas } from '../lib/metricas.mjs';
import { ejecutarProcesoConLimite } from '../lib/procesos.mjs';

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function crearEntorno(t, ciclo = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ver-pr74-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git('init');
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@example.com');
  git('config', 'core.autocrlf', 'false');
  fs.writeFileSync(path.join(repo, 'src', 'base.js'), 'export const x = 1;\n', 'utf8');
  fs.writeFileSync(path.join(repo, 'verificar.mjs'), 'process.exitCode = 0;\n', 'utf8');
  git('add', '-A');
  git('commit', '-m', 'inicial');
  const bloque = path.join(raiz, 'bloques', 'b-pr74');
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
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(cfg), 'utf8');
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz la tarea.\n', 'utf8');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: uno.\n', 'utf8');
  return { raiz, repo, bloque };
}

function correr(env, { agy = [], claude = [], extraEnv = {} }) {
  const esc = (nombre, pasos) => {
    const ruta = path.join(env.raiz, `${nombre}.json`);
    fs.writeFileSync(ruta, JSON.stringify(pasos));
    return ruta;
  };
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'ciclo.mjs'), env.bloque], {
    cwd: env.raiz,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_AGY: path.join(SCRIPTS, 'pruebas', 'agy-falso.mjs'),
      AGY_FALSO_ESCENARIO: esc('agy', agy),
      CICLO_CLAUDE: path.join(SCRIPTS, 'pruebas', 'claude-falso.mjs'),
      CLAUDE_FALSO_ESCENARIO: esc('claude', claude),
      CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota.json'),
      CICLO_PROCESOS_CMD: 'ninguno',
      CICLO_CUPO_NAN: path.join(env.raiz, 'sin-cupo-nan.json'),
      CLAUDE_CONFIG_DIR: path.join(env.raiz, 'claude-cfg'),
      CICLO_AGY_CONVERSACIONES: path.join(env.raiz, 'agy-conv'),
      ...extraEnv,
    },
  });
  const ruta = path.join(env.bloque, 'resultado.json');
  return { status: r.status, stderr: r.stderr, resultado: fs.existsSync(ruta) ? JSON.parse(fs.readFileSync(ruta, 'utf8')) : null };
}

const sup = (accion, tipoCausa, { id = 'ses-sup', extra = {} } = {}) => ({
  salida: {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: '',
    session_id: id,
    structured_output: { accion, tipoCausa, causa: 'x', evidencia: ['foto.json'] },
    usage: { input_tokens: 1, output_tokens: 1 },
    total_cost_usd: 0.01,
  },
  ...extra,
});
// Historial del supervisor que lee un archivo fuera de la foto.
const leeFuera = (id, archivo) => ({
  id,
  carpetaRepo: true,
  lineas: [
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'u1', name: 'Read', input: { file_path: archivo } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'ok' }] } },
  ],
});
const impl = (extra = {}) => ({ escribir: { 'src/a.js': '1\n' }, salida: { conversation_id: 'ci', status: 'SUCCESS' }, ...extra });
const malo = ({ negado = false, extra = {} } = {}) => ({
  salida: {
    conversation_id: 'cv',
    status: 'SUCCESS',
    structured_output: { veredicto: 'MAL' },
    ...(negado ? { denied_actions: [{ display_name: 'cmd' }] } : {}),
  },
  ...extra,
});
const bueno = (extra = {}) => ({
  salida: {
    conversation_id: 'cv',
    status: 'SUCCESS',
    structured_output: { veredicto: 'APROBADO', criterios: [{ id: 'C1', cumple: true, evidencia: 'ok' }], hallazgos: [], resumen: 'ok' },
  },
  ...extra,
});
const fotos = (env, prefijo) => fs.readdirSync(path.join(env.bloque, 'supervisor')).filter((n) => n.startsWith(prefijo)).sort();

describe('C6 fotos por turno logico', () => {
  test('negacion: el reintento relanzado sigue la cuenta en su carpeta base y accesosFuera la nombra', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const base = path.join(env.repo, 'src', 'base.js');
    const r = correr(env, {
      claude: [
        sup('continuar', 'ninguna'),
        sup('relanzar', 'infraestructura', { id: 's1', extra: { sesion: leeFuera('s1', base) } }),
        sup('avisar', 'orquestador', { id: 's2', extra: { sesion: leeFuera('s2', base) } }),
      ],
      agy: [impl(), malo(), malo({ negado: true }), malo({ negado: true })],
    });
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO', r.stderr);
    const esperadas = ['negacion-r0-verificador-reintento-1', 'negacion-r0-verificador-reintento-2'];
    assert.deepEqual(fotos(env, 'negacion-'), esperadas);
    for (const n of esperadas) assert.equal(validarFoto(path.join(env.bloque, 'supervisor', n)).ok, true, n);
    assert.deepEqual(r.resultado.supervisor.accesosFuera.map((a) => a.foto), esperadas);
  });

  test('negacion: el pedido extra del supervisor tiene carpeta propia', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const r = correr(env, {
      claude: [sup('continuar', 'ninguna'), sup('relanzar', 'infraestructura'), sup('avisar', 'orquestador')],
      agy: [impl(), malo(), malo(), malo({ negado: true })],
    });
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO', r.stderr);
    assert.deepEqual(fotos(env, 'negacion-'), ['negacion-r0-verificador-supervisor-1']);
    assert.ok(r.resultado.supervisor.sinAuditar.some((s) => s.foto === 'negacion-r0-verificador-supervisor-1'));
  });

  test('tiempo: el reintento del verificador relanzado sigue la cuenta en su carpeta base', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const flag = path.join(env.raiz, 'segundo.flag');
    const r = correr(env, {
      claude: [
        sup('continuar', 'ninguna'),
        sup('relanzar', 'infraestructura'),
        sup('extender', 'ninguna', { extra: { avisarArchivo: flag } }),
      ],
      agy: [impl(), malo(), malo({ extra: { esperarMs: 25000 } }), bueno({ esperarArchivo: flag })],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '3000', CICLO_TIMEOUT_AGY_MS: '20000' },
    });
    assert.equal(r.resultado.estado, 'APROBADO', r.stderr);
    assert.deepEqual(fotos(env, 'tiempo-'), ['tiempo-r0-verificador-reintento-1', 'tiempo-r0-verificador-reintento-2']);
  });

  test('llamadas directas: sin turno el nombre de antes, con turno el suyo, y ninguna borra a la otra', (t) => {
    const env = crearEntorno(t);
    const comun = {
      bloqueDir: env.bloque, bloque: 'b', repo: env.repo, rol: 'verificador', motor: 'agy', modelo: 'm', ronda: 2, revision: 3,
      minutosTranscurridos: 0, timeoutMinutos: 60, extensiones: 0, prompt: 'P', motivoNegacion: 'n',
      lecturaLlamadas: { disponible: true, llamadas: [] },
    };
    armarFotoTiempo(comun);
    armarFotoNegacion(comun);
    armarFotoTiempo({ ...comun, turno: 'r2-verificador-reintento' });
    armarFotoNegacion({ ...comun, turno: 'r2-verificador-reintento' });
    assert.deepEqual(fotos(env, ''), [
      'negacion-r2-verificador-3', 'negacion-r2-verificador-reintento-3', 'tiempo-r2-verificador-3', 'tiempo-r2-verificador-reintento-3',
    ]);
    for (const n of fotos(env, '')) assert.equal(validarFoto(path.join(env.bloque, 'supervisor', n)).ok, true, n);
  });
});

describe('C7 intentos consecutivos', () => {
  const hora = (hm) => `2026-12-19T${hm}:00.000Z`;
  const esc = (ini, fin) => ({ estado: 'ESCALADO', horaInicio: hora(ini), horaEscalado: hora(fin) });
  const apr = (ini) => ({ estado: 'APROBADO', horaInicio: hora(ini) });
  const casos = [
    ['el ultimo intento roto deja sin tiempo al penultimo, no al primero', { 1: esc('10:00', '10:05'), 2: esc('10:08', '10:10'), 3: '{', final: apr('10:40') }, [{ intento: 1, minutos: 3 }], 1],
    ['numeros de dos cifras: 9, 10 y final', { 9: esc('10:00', '10:05'), 10: esc('10:09', '10:10'), final: apr('10:12') }, [{ intento: 9, minutos: 4 }, { intento: 10, minutos: 2 }], 0],
    ['el primero roto no afecta al segundo', { 1: '{', 2: esc('10:00', '10:05'), final: apr('10:12') }, [{ intento: 2, minutos: 7 }], 1],
    ['resultado.json roto: 1 y 2 siguen siendo consecutivos', { 1: esc('10:00', '10:05'), 2: esc('10:06', '10:10'), final: '[]' }, [{ intento: 1, minutos: 1 }], 1],
    ['solo intentos y el 3 roto: 1 y 2 cuentan', { 1: esc('10:00', '10:05'), 2: esc('10:06', '10:10'), 3: '' }, [{ intento: 1, minutos: 1 }], 1],
    ['un intento aprobado no cuenta', { 1: apr('10:00'), final: apr('10:12') }, null, 0],
    ['solo resultado.json', { final: esc('10:00', '10:05') }, null, 0],
  ];
  for (const [nombre, archivos, esperado, errores] of casos) {
    test(nombre, (t) => {
      const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ver-met-'));
      t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
      for (const [clave, datos] of Object.entries(archivos)) {
        const archivo = clave === 'final' ? 'resultado.json' : `resultado-intento${clave}.json`;
        fs.writeFileSync(path.join(raiz, archivo), typeof datos === 'string' ? datos : JSON.stringify(datos), 'utf8');
      }
      const met = recolectarMetricas(raiz);
      assert.equal(met.bloques.length, 1);
      assert.deepEqual(met.bloques[0].relanzamientos ?? null, esperado);
      assert.equal(met.errores.length, errores);
      assert.equal(formatearMetricasMd(met).includes('### Tiempo hasta relanzar'), esperado !== null);
    });
  }
});

describe('C2 sigueActivo', () => {
  test('cada aviso trae una funcion viva; tras cortar sigue la muerte del proceso y al resolver da false', async () => {
    const funciones = [];
    const res = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', 'setTimeout(() => {}, 20000)'],
      limiteMs: 15000,
      vigia: {
        avisoMs: 100,
        alAviso: async (datos) => {
          assert.deepEqual(Object.keys(datos).sort(), ['combinada', 'sigueActivo', 'stderr', 'stdout', 'transcurridoMs']);
          funciones.push([datos.sigueActivo, datos.sigueActivo()]);
          return funciones.length === 3 ? 'cortar' : 'extender';
        },
      },
    });
    assert.equal(res.cortado, true);
    assert.deepEqual(funciones.map(([, antes]) => antes), [true, true, true]);
    assert.deepEqual(funciones.map(([f]) => f()), [false, false, false]);
  });
});

describe('C3 revision tardia en ciclo.mjs', () => {
  test('la segunda revision tardia no cambia lo que dejo la primera, aplicada con el proceso activo', (t) => {
    const env = crearEntorno(t, { supervisor: {} });
    const segunda = path.join(env.raiz, 'segunda.flag');
    const salio = path.join(env.raiz, 'salio.flag');
    const conCausa = (paso, causa) => {
      paso.salida.structured_output.causa = causa;
      return paso;
    };
    const r = correr(env, {
      claude: [
        sup('continuar', 'ninguna'),
        conCausa(sup('extender', 'ninguna'), 'primera'),
        conCausa(sup('extender', 'ninguna', { extra: { avisarArchivo: segunda, esperarArchivo: salio } }), 'segunda'),
        conCausa(sup('avisar', 'orquestador'), 'negacion'),
      ],
      agy: [
        impl({
          salida: { conversation_id: 'ci', status: 'SUCCESS', denied_actions: [{ display_name: 'cmd' }] },
          esperarArchivo: segunda,
          nietoRetieneSalida: { bandera: salio, ms: 3000 },
        }),
      ],
      extraEnv: { CICLO_AVISO_TIEMPO_MS: '3000', CICLO_TIMEOUT_AGY_MS: '20000' },
    });
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO', r.stderr);
    assert.equal(fs.existsSync(salio), true);
    const tiempo = r.resultado.supervisor.llamadas.filter((l) => l.evento === 'tiempo');
    assert.deepEqual(tiempo.map((l) => [l.causa, l.accionAplicada ?? null]), [['primera', null], ['segunda', 'ignorada']]);
    const { foto } = validarFoto(path.join(env.bloque, 'supervisor', 'negacion-r0-implementador-1'));
    assert.equal(foto.turno.extensiones, 1);
    assert.equal(foto.revisionAnterior.causa, 'primera');
    const avisos = fs.readFileSync(path.join(env.bloque, 'avisos.md'), 'utf8');
    assert.equal((avisos.match(/^## /gm) ?? []).length, 1);
    assert.equal(avisos.includes('segunda'), false);
  });

  for (const motor of ['agy', 'claude']) {
    test(`${motor}: cancelar que llega con el limite duro vencido queda ignorado y escala TIEMPO_AGOTADO`, (t) => {
      const cfg = motor === 'claude' ? { implementador: { motor: 'claude', modelo: 'opus', effort: 'medium' } } : {};
      const env = crearEntorno(t, { supervisor: {}, ...cfg });
      const lento = {
        escribir: { 'src/a.js': '1\n' },
        esperarMs: 25000,
        salida: { type: 'result', subtype: 'success', is_error: false, result: '', session_id: 's', conversation_id: 'ci', status: 'SUCCESS', usage: {} },
      };
      // CICLO_TIMEOUT_AGY_MS tambien limita al supervisor: responde despues del
      // limite del turno (8 s + 5 s > 10 s) y antes del suyo (5 s < 10 s).
      const tardio = sup('cancelar', 'contenido', { extra: { esperarMs: 5000 } });
      const r = correr(env, {
        claude: [sup('continuar', 'ninguna'), ...(motor === 'claude' ? [lento] : []), tardio],
        agy: motor === 'agy' ? [lento] : [],
        extraEnv: { CICLO_AVISO_TIEMPO_MS: '8000', CICLO_TIMEOUT_AGY_MS: '10000' },
      });
      assert.equal(r.resultado.codigo, 'TIEMPO_AGOTADO', r.stderr);
      const tiempo = r.resultado.supervisor.llamadas.filter((l) => l.evento === 'tiempo');
      assert.deepEqual(tiempo.map((l) => [l.accion, l.accionAplicada]), [['cancelar', 'ignorada']]);
      assert.equal(fs.existsSync(path.join(env.bloque, 'avisos.md')), false);
    });
  }
});
