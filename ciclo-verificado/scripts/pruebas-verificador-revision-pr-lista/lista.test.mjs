// Pruebas del verificador: lista exacta de modelos y `foto.json` en `revision-pr` (B10.3).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { ejecutarSupervisor, validarFoto } from '../ciclo.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const CICLO = path.join(DIR, '..', 'ciclo.mjs');
const CLAUDE_FALSO = path.join(DIR, '..', 'pruebas', 'claude-falso.mjs');
const REFERENCIA = path.join(DIR, '..', '..', 'referencia');
const ARCHIVOS = ['ronda-1.md', 'ronda-2.md', 'propuesta.md', 'diff.patch'];
const PERSONA = 'una persona';
const NO_ES_TEXTO = { ok: false, motivo: 'foto invalida: foto.json debe ser un archivo con texto' };
const SUPERVISOR_NO = { ok: false, motivo: 'configuracion: modelo no es un nombre de modelo reconocido' };
const SIN_FAMILIA = { ok: false, motivo: 'configuracion: en revision-pr modelo debe nombrar opus, sonnet, haiku o fable' };
const noReconocido = (campo) => ({ ok: false, motivo: `configuracion: ${campo} no es un nombre de modelo reconocido` });

const GEMINI = [
  'gemini-4-neon-low', 'gemini-4-neon-medium', 'gemini-4-neon-high', 'gemini-4-neon-xhigh',
  'gemini-4-carbon-low', 'gemini-4-carbon-medium', 'gemini-4-carbon-high', 'gemini-4-carbon-xhigh',
  'gemini-4-hydrogen-low', 'gemini-4-hydrogen-medium', 'gemini-4-hydrogen-high', 'gemini-4-hydrogen-xhigh',
  'gemini-helium-low', 'gemini-helium-medium', 'gemini-helium-high', 'gemini-helium-xhigh',
];
const NAN = [
  'deepseek-v4-flash', 'deepseek-v4-flash#high', 'nan/deepseek-v4-flash', 'nan/deepseek-v4-flash#high',
  'glm5.3-flash', 'glm5.3-flash#high', 'nan/glm5.3-flash', 'nan/glm5.3-flash#high',
];

function crearRaiz(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-lista-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  return raiz;
}

function fotoPr(revisionPr = {}, extra = {}) {
  return {
    version: 1,
    evento: 'revision-pr',
    bloque: 'PR #51',
    llamadas: [],
    detalleEvento: 'sigue con bloqueantes',
    revisionPr: { pr: 51, rondas: 2, modeloPropuesta: PERSONA, revisores: [PERSONA], ...revisionPr },
    ...extra,
  };
}

let contador = 0;
function guardar(raiz, foto = fotoPr()) {
  contador += 1;
  const dir = path.join(raiz, `foto-${contador}`);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'foto.json'), JSON.stringify(foto), 'utf8');
  for (const nombre of ARCHIVOS) fs.writeFileSync(path.join(dir, nombre), `${nombre}\n`, 'utf8');
  return dir;
}

// Motor falso: sin esto se lanzaria el claude real. `llamadas()` da los argumentos de cada lanzamiento.
function motor(t, raiz, accion = 'continuar') {
  contador += 1;
  const escenario = path.join(raiz, `escenario-${contador}.json`);
  const veredicto = { accion, tipoCausa: 'ninguna', causa: 'x', evidencia: ['propuesta.md'] };
  const paso = { salida: { type: 'result', is_error: false, session_id: 's', result: '', structured_output: veredicto, usage: {} } };
  fs.writeFileSync(escenario, JSON.stringify(Array(90).fill(paso)), 'utf8');
  for (const [nombre, valor] of [['CICLO_CLAUDE', CLAUDE_FALSO], ['CLAUDE_FALSO_ESCENARIO', escenario]]) {
    const previo = process.env[nombre];
    process.env[nombre] = valor;
    t.after(() => {
      if (previo === undefined) delete process.env[nombre];
      else process.env[nombre] = previo;
    });
  }
  const ruta = `${escenario}.llamadas.jsonl`;
  return () => (fs.existsSync(ruta) ? fs.readFileSync(ruta, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
}

const CAMPOS = [
  [(n) => ({ modeloPropuesta: n }), 'revisionPr.modeloPropuesta'],
  [(n) => ({ revisores: [n, PERSONA, PERSONA] }), 'revisionPr.revisores[0]'],
  [(n) => ({ revisores: [PERSONA, n, PERSONA] }), 'revisionPr.revisores[1]'],
  [(n) => ({ revisores: [PERSONA, PERSONA, n] }), 'revisionPr.revisores[2]'],
];

test('C1: cada nombre del criterio se rechaza como autor y como primer, segundo y ultimo revisor', async (t) => {
  const raiz = crearRaiz(t);
  const llamadas = motor(t, raiz);
  const nombres = [
    'opus.anthropic.haiku', 'anthropic/claude-opus-5-6', 'anthropic.opus', 'us.anthropic.claude-opus-5-6-v1:0',
    'claude-3-5-haiku-20241022', '3-opus', 'claude-opus-5-6-v1', 'opus-5-', 'opus5..6', 'opus-5.-6', 'opus--5',
    'opus.5', 'opus[1m]5',
    'gemini-4', 'gemini-4-default', 'gemini-4-neon', 'gemini-helium', 'gemini-4-neon-y-carbon', 'gemini-4-opus',
    'gemini-4-neon-max', 'gemini-4-neon-high-low', 'gemini-3-neon-high', 'gemini-4-helium-high', 'gemini-pro-orchestrator',
    'deepseek-v4', 'deepseek-v4-default', 'glm5', 'glm5#default', 'glm5.3-flash#max', 'glm5x3-flash',
    'nan/nan/glm5.3-flash', 'nan/opus',
    // Fuera del criterio: otros intentos.
    'opus-٥', 'opus\n5', 'opus 5', 'opus_5', 'opus5-.6', 'opus[1m] [1m]', 'opus [1m]', 'opus-[1m]', 'opus(1m)',
    'opus#high', 'nan/gemini-4-neon-high', 'nan/una persona', 'una persona-high', 'una persona#high', 'dos personas',
    'gemini-4-neon-high[1m]', 'gemini-4-neon-high#high', 'glm5.3-flash[1m]', 'glm5.3-flash-high', 'glm5.3-flash#',
    'gemini-4-pro-high', 'gemini-4.1-neon-high', 'gemini-4-neon-minimal', 'gemini-4-neon-', 'gemini-4-neon-high ,opus',
  ];
  for (const nombre of nombres) {
    for (const [cambios, campo] of CAMPOS) {
      const res = await ejecutarSupervisor({ fotoDir: guardar(raiz, fotoPr(cambios(nombre))), modelo: 'sonnet' });
      assert.deepEqual(res, noReconocido(campo), `${JSON.stringify(nombre)} en ${campo}`);
    }
  }
  assert.equal(llamadas().length, 0);
});

test('C1 y C2: a un solo caracter de un nombre de Gemini, de NaN o de la persona no se acepta nada mas', async (t) => {
  const raiz = crearRaiz(t);
  const llamadas = motor(t, raiz);
  const buenos = new Set([...GEMINI, ...NAN, PERSONA]);
  const dir = guardar(raiz);
  // Sin plantilla el nombre aceptado se ve por su motivo y no se lanza el motor.
  const rutaPlantilla = path.join(raiz, 'no-existe.md');
  const casos = new Set(buenos);
  for (const bueno of buenos) {
    for (let i = 0; i <= bueno.length; i += 1) {
      casos.add(bueno.slice(0, i) + bueno.slice(i + 1));
      casos.add(`${bueno.slice(0, i)}x${bueno.slice(i)}`);
      casos.add(`${bueno.slice(0, i)}x${bueno.slice(i + 1)}`);
    }
  }
  let aceptados = 0;
  for (const nombre of casos) {
    fs.writeFileSync(path.join(dir, 'foto.json'), JSON.stringify(fotoPr({ revisores: [nombre] })), 'utf8');
    const res = await ejecutarSupervisor({ fotoDir: dir, modelo: 'sonnet', rutaPlantilla });
    if (res.motivo.startsWith('plantilla: ')) {
      aceptados += 1;
      assert.ok(buenos.has(nombre), `no debia aceptarse: ${JSON.stringify(nombre)}`);
    } else {
      assert.deepEqual(res, noReconocido('revisionPr.revisores[0]'), nombre);
      assert.equal(buenos.has(nombre), false, nombre);
    }
  }
  assert.equal(aceptados, 25);
  assert.ok(casos.size > 1000, `${casos.size}`);
  assert.equal(llamadas().length, 0);
});

test('C2: cada nombre aceptado llega al motor como autor y como revisor', async (t) => {
  const raiz = crearRaiz(t);
  const llamadas = motor(t, raiz);
  const nombres = [
    'opus', ' Opus ', 'opus[1m]', 'claude-opus-5-6', 'claude-opus-5-6[1m]', 'haiku5', 'opus-4.5',
    'claude-haiku-4-5-20251001', 'fable', ...GEMINI, ...NAN, PERSONA, ' Una Persona\n', 'GEMINI-4-NEON-HIGH', 'OPUS[1M]',
  ];
  for (const nombre of nombres) {
    const fotoDir = guardar(raiz, fotoPr({ modeloPropuesta: nombre, revisores: [PERSONA, nombre] }));
    const res = await ejecutarSupervisor({ fotoDir, modelo: 'sonnet' });
    assert.equal(res.ok, true, `${nombre}: ${res.motivo}`);
  }
  const conOtro = guardar(raiz, fotoPr({ modeloPropuesta: 'claude-sonnet-5-6', revisores: ['claude-sonnet-5-6'] }));
  assert.equal((await ejecutarSupervisor({ fotoDir: conOtro, modelo: 'opus' })).ok, true);
  assert.equal(llamadas().length, nombres.length + 1);
});

test('C3 y C4: el supervisor sin la forma de Claude se rechaza y el valido llega sin cambios', async (t) => {
  const raiz = crearRaiz(t);
  const llamadas = motor(t, raiz);
  const fotoDir = guardar(raiz);
  const porLinea = (modelo) =>
    spawnSync(process.execPath, [CICLO, '--supervisar', fotoDir, '--modelo', modelo], { encoding: 'utf8', windowsHide: true });
  const malos = [
    'opusplan-sonnet', 'sonnet default', 'gemini-4-sonnet', 'anthropic/claude-sonnet-5-6',
    'us.anthropic.claude-sonnet-5-6-v1:0', 'claude-3-5-sonnet',
    'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/sonnet',
  ];
  for (const modelo of malos) {
    assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo }), SUPERVISOR_NO, modelo);
    const res = porLinea(modelo);
    assert.equal(res.status, 1, modelo);
    assert.deepEqual(JSON.parse(res.stdout), SUPERVISOR_NO, modelo);
  }
  for (const modelo of ['-sonnet', 'sonnet\ndefault', 'sonnet-', 'sonnet[1m]5', 'claude-claude-sonnet']) {
    assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo }), SUPERVISOR_NO, modelo);
  }
  const conGuion = porLinea('-sonnet');
  assert.equal(conGuion.status, 2);
  assert.equal(conGuion.stdout, '');
  assert.ok(conGuion.stderr.startsWith('uso: '), conGuion.stderr);
  // Los nombres de las otras casas y una persona no son un supervisor.
  for (const modelo of ['gemini-4-neon-high', 'nan/glm5.3-flash#high', PERSONA]) {
    assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo }), SIN_FAMILIA, modelo);
  }
  assert.equal(llamadas().length, 0);

  const buenos = ['sonnet', 'Sonnet', ' Sonnet ', 'claude-sonnet-5-6', 'claude-sonnet-5-6[1m]', 'sonnet5', 'haiku', 'fable', 'opus'];
  for (const modelo of buenos) {
    const res = await ejecutarSupervisor({ fotoDir, modelo });
    assert.equal(res.ok, true, `${modelo}: ${res.motivo}`);
  }
  assert.equal(porLinea('sonnet').status, 0);
  const modelos = llamadas().map(({ argv }) => argv[argv.indexOf('--model') + 1]);
  assert.deepEqual(modelos, [...buenos, 'sonnet']);
});

test('C5: orden de los rechazos', async (t) => {
  const raiz = crearRaiz(t);
  const llamadas = motor(t, raiz);
  for (const [modelo, cambios, esperado] of [
    ['opus sonnet', { modeloPropuesta: 'claude' }, SIN_FAMILIA],
    ['claude-3-5-sonnet', { modeloPropuesta: 'claude', revisores: ['sonnet'] }, SUPERVISOR_NO],
    ['claude-3-5-sonnet', { modeloPropuesta: 'sonnet' }, SUPERVISOR_NO],
    ['sonnet', { modeloPropuesta: 'claude', revisores: ['sonnet'] }, { ok: false, motivo: 'configuracion: revisionPr.modeloPropuesta no dice que modelo de Claude es' }],
    ['sonnet', { modeloPropuesta: 'claude-3-5-sonnet', revisores: ['glm5'] }, { ok: false, motivo: 'configuracion: el supervisor (sonnet) es el mismo modelo que propuso el arreglo' }],
    ['sonnet', { modeloPropuesta: 'glm5', revisores: ['claude'] }, noReconocido('revisionPr.modeloPropuesta')],
    ['sonnet', { revisores: [PERSONA, 'anthropic.sonnet'] }, { ok: false, motivo: 'configuracion: el supervisor (sonnet) es el mismo modelo que reviso una de las rondas' }],
  ]) {
    const res = await ejecutarSupervisor({ fotoDir: guardar(raiz, fotoPr(cambios)), modelo });
    assert.deepEqual(res, esperado, `${modelo} ${JSON.stringify(cambios)}`);
  }
  assert.equal(llamadas().length, 0);
});

function guardarBytes(raiz, bytes) {
  const dir = guardar(raiz);
  fs.writeFileSync(path.join(dir, 'foto.json'), bytes);
  return dir;
}

test('C6: foto.json en Windows-1252 se rechaza antes que los campos posteriores', async (t) => {
  const raiz = crearRaiz(t);
  const llamadas = motor(t, raiz);
  const tilde = { detalleEvento: 'revisión' };
  for (const extra of [{}, { bloque: 5 }, { turno: 3 }, { llamadas: null }, { revisionAnterior: 1 }, { revisionPr: null }]) {
    const dir = guardarBytes(raiz, Buffer.from(JSON.stringify(fotoPr({}, { ...tilde, ...extra })), 'latin1'));
    assert.deepEqual(validarFoto(dir), NO_ES_TEXTO, JSON.stringify(extra));
    assert.deepEqual(await ejecutarSupervisor({ fotoDir: dir, modelo: 'sonnet' }), NO_ES_TEXTO, JSON.stringify(extra));
  }
  const texto = JSON.stringify(fotoPr({}, tilde), null, 2);
  for (const bueno of [texto, `\ufeff${texto}`, texto.replaceAll('\n', '\r\n'), `\ufeff${texto.replaceAll('\n', '\r\n')}`]) {
    assert.equal(validarFoto(guardarBytes(raiz, Buffer.from(bueno, 'utf8'))).ok, true);
  }
  for (const [bytes, motivo] of [
    [Buffer.from('{'), 'foto invalida: foto.json no es JSON'],
    [Buffer.from(''), 'foto invalida: foto.json no es JSON'],
    [Buffer.from(texto, 'utf16le'), 'foto invalida: foto.json no es JSON'],
    [Buffer.from(`\ufeff${texto}`, 'utf16le').swap16(), 'foto invalida: foto.json no es JSON'],
    [Buffer.from(JSON.stringify(['é']), 'latin1'), 'foto invalida: foto.json debe ser un objeto'],
    [Buffer.from(JSON.stringify(fotoPr({}, { ...tilde, version: '1' })), 'latin1'), 'foto invalida: version debe ser 1'],
    [
      Buffer.from(JSON.stringify(fotoPr({}, { evento: 'revisión-pr' })), 'latin1'),
      'foto invalida: evento debe ser uno de revision-previa, negacion, tiempo, veredicto-invalido, pregunta, permiso, revision-pr',
    ],
  ]) {
    const dir = guardarBytes(raiz, bytes);
    assert.deepEqual(validarFoto(dir), { ok: false, motivo });
    assert.deepEqual(await ejecutarSupervisor({ fotoDir: dir, modelo: 'sonnet' }), { ok: false, motivo });
  }
  const sinFoto = guardar(raiz);
  fs.rmSync(path.join(sinFoto, 'foto.json'));
  assert.deepEqual(validarFoto(sinFoto), { ok: false, motivo: 'foto invalida: no se pudo leer foto.json (ENOENT)' });
  assert.equal(llamadas().length, 0);
});

test('C6: foto.json como enlace de verdad no vale en revision-pr y si en tiempo', (t) => {
  const raiz = crearRaiz(t);
  const turno = { rol: 'verificador', motor: 'claude', modelo: 'opus', ronda: 0, minutosTranscurridos: 1, timeoutMinutos: 2, extensiones: 0 };
  for (const [foto, esperado] of [[fotoPr(), NO_ES_TEXTO], [fotoPr({}, { evento: 'tiempo', turno }), null]]) {
    const dir = guardar(raiz, foto);
    const ruta = path.join(dir, 'foto.json');
    const destino = path.join(dir, 'destino.json');
    fs.renameSync(ruta, destino);
    try {
      fs.symlinkSync(destino, ruta, 'file');
    } catch (err) {
      assert.equal(err.code, 'EPERM');
      t.skip('sin permiso para crear enlaces en este equipo');
      return;
    }
    if (esperado) assert.deepEqual(validarFoto(dir), esperado);
    else assert.equal(validarFoto(dir).ok, true);
  }
});

test('C7: los otros seis eventos aceptan foto.json en Windows-1252 y como enlace simulado', async (t) => {
  const raiz = crearRaiz(t);
  const llamadas = motor(t, raiz, 'extender');
  const turno = { rol: 'verificador', motor: 'claude', modelo: 'opusplan', ronda: 0, minutosTranscurridos: 1, timeoutMinutos: 2, extensiones: 0 };
  for (const evento of ['revision-previa', 'negacion', 'tiempo', 'veredicto-invalido', 'pregunta', 'permiso']) {
    const foto = fotoPr({}, { evento, turno, detalleEvento: 'revisión' });
    const dir = guardarBytes(raiz, Buffer.from(JSON.stringify(foto), 'latin1'));
    assert.equal(validarFoto(dir).ok, true, evento);
    const original = fs.lstatSync;
    const simulado = t.mock.method(fs, 'lstatSync', (ruta, ...resto) =>
      path.basename(String(ruta)) === 'foto.json' ? { isFile: () => false } : original(ruta, ...resto));
    assert.equal(validarFoto(dir).ok, true, `${evento} enlace`);
    simulado.mock.restore();
    if (evento === 'tiempo') assert.equal((await ejecutarSupervisor({ fotoDir: dir, modelo: 'opusplan' })).ok, true);
  }
  assert.equal(llamadas().length, 1);
});

test('C8: nombres hostiles en menos de un segundo, como revisor y como supervisor', async (t) => {
  const raiz = crearRaiz(t);
  const llamadas = motor(t, raiz);
  const n = 100000;
  const casos = [
    [`opus${'-5'.repeat(n)}`, SUPERVISOR_NO], [`opus${'5.'.repeat(n)}`, SUPERVISOR_NO], [`opus${'5'.repeat(n)}`, SUPERVISOR_NO],
    ['claude-'.repeat(n), SIN_FAMILIA], [`gemini-4-neon-high${'-'.repeat(n)}`, SIN_FAMILIA],
    [`opus${'[1m]'.repeat(n)}`, SUPERVISOR_NO], [`${' '.repeat(n)}opus${' '.repeat(n)}x`, SUPERVISOR_NO],
    ['nan/'.repeat(n), SIN_FAMILIA], [`glm5.3-flash${'#high'.repeat(n)}`, SIN_FAMILIA],
  ];
  const buena = guardar(raiz);
  for (const [i, [base, comoSupervisor]] of casos.entries()) {
    for (const final of ['!', '-', '.']) {
      const nombre = `${base}${final}`;
      const fotoDir = guardar(raiz, fotoPr({ revisores: [PERSONA, nombre] }));
      const campo = 'revisionPr.revisores[1]';
      const comoRevisor = i === 3 ? { ok: false, motivo: `configuracion: ${campo} no dice que modelo de Claude es` } : noReconocido(campo);
      for (const [dir, modelo, esperado] of [[fotoDir, 'sonnet', comoRevisor], [buena, nombre, comoSupervisor]]) {
        const inicio = performance.now();
        const res = await ejecutarSupervisor({ fotoDir: dir, modelo });
        const ms = performance.now() - inicio;
        assert.ok(ms < 1000, `caso ${i}${final}: ${ms} ms`);
        assert.deepEqual(res, esperado, `caso ${i}${final}`);
      }
    }
  }
  assert.equal(llamadas().length, 0);
});

test('C10: cada nombre que script.md da por aceptado se acepta y la lista esta completa', async (t) => {
  const raiz = crearRaiz(t);
  const rutaPlantilla = path.join(raiz, 'no-existe.md');
  const guion = fs.readFileSync(path.join(REFERENCIA, 'script.md'), 'utf8').replace(/\s+/g, ' ');
  const desde = guion.indexOf('Cada nombre se compara entero');
  const lista = guion.slice(desde, guion.indexOf('Un prefijo de otro proveedor', desde));
  const cods = [...lista.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  assert.deepEqual(cods, [
    'claude-', 'opus', 'sonnet', 'haiku', 'fable', '5', '-5-6', '-4.5', '-4-5-20250929', '[1m]',
    'gemini-4-neon', 'gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-helium', '-low', '-medium', '-high', '-xhigh',
    'deepseek-v4-flash', 'glm5.3-flash', 'nan/', '#high', 'una persona',
  ]);
  for (const familia of ['opus', 'haiku', 'fable']) {
    for (const prefijo of ['', 'claude-']) {
      for (const version of ['', '5', '-5-6', '-4.5', '-4-5-20250929']) {
        for (const cola of ['', '[1m]']) {
          const nombre = `${prefijo}${familia}${version}${cola}`;
          const res = await ejecutarSupervisor({ fotoDir: guardar(raiz, fotoPr({ revisores: [nombre] })), modelo: 'sonnet', rutaPlantilla });
          assert.ok(res.motivo.startsWith('plantilla: '), `${nombre}: ${res.motivo}`);
        }
      }
    }
  }
});
