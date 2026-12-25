// Pruebas del verificador: nombres de modelo y archivos de la foto de `revision-pr` (B10.2).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { ejecutarSupervisor, validarFoto } from '../ciclo.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const CLAUDE_FALSO = path.join(DIR, '..', 'pruebas', 'claude-falso.mjs');
const REFERENCIA = path.join(DIR, '..', '..', 'referencia');
const ARCHIVOS = ['ronda-1.md', 'ronda-2.md', 'propuesta.md', 'diff.patch'];
const PERSONA = 'una persona';

function crearRaiz(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-nombres-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  return raiz;
}

let contador = 0;
function guardar(raiz, revisionPr = {}, extra = {}) {
  contador += 1;
  const dir = path.join(raiz, `foto-${contador}`);
  fs.mkdirSync(dir);
  const foto = {
    version: 1,
    evento: 'revision-pr',
    bloque: 'PR #51',
    llamadas: [],
    detalleEvento: 'sigue con bloqueantes',
    revisionPr: { pr: 51, rondas: 2, modeloPropuesta: 'opus', revisores: [PERSONA], ...revisionPr },
    ...extra,
  };
  fs.writeFileSync(path.join(dir, 'foto.json'), JSON.stringify(foto), 'utf8');
  for (const nombre of ARCHIVOS) fs.writeFileSync(path.join(dir, nombre), `${nombre}\n`, 'utf8');
  return dir;
}

// Motor falso: sin esto se lanzaria el claude real. `llamadas()` cuenta los lanzamientos.
function motor(t, raiz, accion = 'continuar') {
  contador += 1;
  const escenario = path.join(raiz, `escenario-${contador}.json`);
  const veredicto = { accion, tipoCausa: 'ninguna', causa: 'x', evidencia: ['propuesta.md'] };
  const paso = { salida: { type: 'result', is_error: false, session_id: 's', result: '', structured_output: veredicto, usage: {} } };
  fs.writeFileSync(escenario, JSON.stringify(Array(60).fill(paso)), 'utf8');
  for (const [nombre, valor] of [['CICLO_CLAUDE', CLAUDE_FALSO], ['CLAUDE_FALSO_ESCENARIO', escenario]]) {
    const previo = process.env[nombre];
    process.env[nombre] = valor;
    t.after(() => {
      if (previo === undefined) delete process.env[nombre];
      else process.env[nombre] = previo;
    });
  }
  const ruta = `${escenario}.llamadas.jsonl`;
  return () => (fs.existsSync(ruta) ? fs.readFileSync(ruta, 'utf8').trim().split('\n').length : 0);
}

const noReconocido = (campo) => ({ ok: false, motivo: `configuracion: ${campo} no es un nombre de modelo reconocido` });

test('C1: autor, primer revisor, el del medio y el ultimo se rechazan con su campo', async (t) => {
  const raiz = crearRaiz(t);
  const llamadas = motor(t, raiz);
  const nombres = [
    'opusplan', 'default', 'anthropic', 'anthropic/default', 'misonnet', 'gemini', 'gemini-x', 'nan/gemini-4-neon-medium',
    'opus, default', 'opus y opusplan', 'opus-default', 'gemini-4-neon-medium default', 'una persona y default', 'z'.repeat(100000),
    // Otros intentos: saltos de linea, controles, otras letras parecidas y mezclas.
    'opus\ndefault', 'default\nopus', 'una persona\ndefault', 'gemini-4\u200b', '\u043epus', 'una  persona', 'opus/default',
    'anthropic/anthropic.opus', 'us.anthropic/opus', 'gemini-٤', 'haiku٥', 'constructor', '__proto__', '[1m]', 'best',
    // Salen de los aceptados en B10.3.
    'claude-3-5-haiku-20241022', 'anthropic/claude-opus-5-6', 'us.anthropic.claude-opus-5-6-v1:0',
  ];
  for (const nombre of nombres) {
    for (const [cambios, campo] of [
      [{ modeloPropuesta: nombre }, 'revisionPr.modeloPropuesta'],
      [{ revisores: [nombre, PERSONA, PERSONA] }, 'revisionPr.revisores[0]'],
      [{ revisores: [PERSONA, nombre, PERSONA] }, 'revisionPr.revisores[1]'],
      [{ revisores: [PERSONA, PERSONA, nombre] }, 'revisionPr.revisores[2]'],
    ]) {
      const res = await ejecutarSupervisor({ fotoDir: guardar(raiz, cambios), modelo: 'sonnet' });
      assert.deepEqual(res, noReconocido(campo), `${JSON.stringify(nombre.slice(0, 40))} en ${campo}`);
    }
  }
  assert.equal(llamadas(), 0);
});

test('C2: los nombres aceptados llegan al motor como autor y como ultimo revisor', async (t) => {
  const raiz = crearRaiz(t);
  const llamadas = motor(t, raiz);
  const nombres = [
    'opus', ' Opus ', 'opus[1m]', 'claude-opus-5-6', 'claude-opus-5-6[1m]', 'haiku5',
    'gemini-4-neon-medium', 'gemini-4-carbon-high',
    'deepseek-v4-flash', 'nan/deepseek-v4-flash#high', 'nan/glm5.3-flash#high', PERSONA,
  ];
  for (const nombre of nombres) {
    const fotoDir = guardar(raiz, { modeloPropuesta: nombre, revisores: [PERSONA, nombre] });
    const res = await ejecutarSupervisor({ fotoDir, modelo: 'sonnet' });
    assert.equal(res.ok, true, `${nombre}: ${res.motivo}`);
  }
  assert.equal(llamadas(), nombres.length);
});

test('C3: el mismo modelo se rechaza con su motivo aunque la forma sea valida o no', async (t) => {
  const raiz = crearRaiz(t);
  const llamadas = motor(t, raiz);
  const mismo = (hizo) => `configuracion: el supervisor (sonnet) es el mismo modelo que ${hizo}`;
  const autor = mismo('propuso el arreglo');
  const revisor = mismo('reviso una de las rondas');
  for (const [cambios, motivo] of [
    [{ modeloPropuesta: 'us.anthropic.claude-sonnet-5-6-v1:0' }, autor],
    [{ modeloPropuesta: 'gemini-4-sonnet', revisores: ['claude'] }, autor],
    [{ revisores: [PERSONA, 'opusplan', 'sonnet'] }, noReconocido('revisionPr.revisores[1]').motivo],
    [{ revisores: [PERSONA, 'sonnet', 'opusplan'] }, revisor],
    [{ revisores: ['claude-opus-sonnet'] }, 'configuracion: revisionPr.revisores[0] no dice que modelo de Claude es'],
    [{ modeloPropuesta: 'opusplan', revisores: ['claude'] }, noReconocido('revisionPr.modeloPropuesta').motivo],
  ]) {
    assert.deepEqual(await ejecutarSupervisor({ fotoDir: guardar(raiz, cambios), modelo: 'sonnet' }), { ok: false, motivo });
  }
  assert.equal(llamadas(), 0);
});

test('C4: los nombres hostiles se rechazan en menos de un segundo', async (t) => {
  const raiz = crearRaiz(t);
  const llamadas = motor(t, raiz);
  const n = 100000;
  const casos = [
    '1-'.repeat(n), 'claude-'.repeat(n), 'a.'.repeat(n), `gemini-4${'-'.repeat(n)}`, `nan/glm5${'.'.repeat(n)}`,
    '1'.repeat(n), `opus5${'-v1'.repeat(n)}`, `opus-5${'-5'.repeat(n)}`, `glm5#${'a'.repeat(n)}`, `claude-opus${'5'.repeat(n)}`,
  ];
  for (const [i, base] of casos.entries()) {
    const inicio = performance.now();
    const res = await ejecutarSupervisor({ fotoDir: guardar(raiz, { revisores: [PERSONA, `${base}!`] }), modelo: 'sonnet' });
    const ms = performance.now() - inicio;
    assert.ok(ms < 1000, `caso ${i}: ${ms} ms`);
    const motivo = i === 1
      ? 'configuracion: revisionPr.revisores[1] no dice que modelo de Claude es'
      : 'configuracion: revisionPr.revisores[1] no es un nombre de modelo reconocido';
    assert.deepEqual(res, { ok: false, motivo }, `caso ${i}`);
  }
  assert.equal(llamadas(), 0);
});

test('C5: UTF-16, nulos y bytes sueltos invalidan cada archivo; UTF-8 vale', async (t) => {
  const raiz = crearRaiz(t);
  const llamadas = motor(t, raiz);
  const texto = 'hallazgo con tildes: revisión\r\n';
  const utf16 = Buffer.from(texto, 'utf16le');
  const malos = {
    'utf16le con marca': Buffer.concat([Buffer.from([0xff, 0xfe]), utf16]),
    'utf16be con marca': Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(utf16).swap16()]),
    'utf16le sin marca': utf16,
    'utf16be sin marca': Buffer.from(utf16).swap16(),
    'nulo en medio': Buffer.from('bueno\0bueno'),
    'nulo al final': Buffer.from('bueno\0'),
    '0xE9 en medio': Buffer.from([0x61, 0xe9, 0x62]),
    '0xE9 al final': Buffer.from([0x61, 0xe9]),
    'sustituto suelto': Buffer.from([0x61, 0xed, 0xa0, 0x80]),
  };
  for (const archivo of ARCHIVOS) {
    const esperado = { ok: false, motivo: `foto invalida: ${archivo} debe ser un archivo con texto` };
    for (const [caso, bytes] of Object.entries(malos)) {
      const fotoDir = guardar(raiz);
      fs.writeFileSync(path.join(fotoDir, archivo), bytes);
      assert.deepEqual(validarFoto(fotoDir), esperado, `${archivo} ${caso}`);
      assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo: 'sonnet' }), esperado, `${archivo} ${caso}`);
    }
    for (const bueno of [texto, `\ufeff${texto}`, 'ñ', '\ufffd reemplazo escrito a proposito']) {
      const fotoDir = guardar(raiz);
      fs.writeFileSync(path.join(fotoDir, archivo), bueno, 'utf8');
      assert.equal(validarFoto(fotoDir).ok, true, `${archivo} ${bueno}`);
    }
  }
  assert.equal(llamadas(), 0);
});

test('C6: un enlace de verdad a un archivo bueno no vale', (t) => {
  const raiz = crearRaiz(t);
  const destino = path.join(raiz, 'bueno.md');
  fs.writeFileSync(destino, 'texto bueno\n', 'utf8');
  for (const archivo of ARCHIVOS) {
    const fotoDir = guardar(raiz);
    const ruta = path.join(fotoDir, archivo);
    fs.rmSync(ruta);
    try {
      fs.symlinkSync(destino, ruta, 'file');
    } catch (err) {
      assert.equal(err.code, 'EPERM');
      t.skip('sin permiso para crear enlaces en este equipo');
      return;
    }
    assert.equal(fs.readFileSync(ruta, 'utf8'), 'texto bueno\n');
    assert.deepEqual(validarFoto(fotoDir), { ok: false, motivo: `foto invalida: ${archivo} debe ser un archivo con texto` });
  }
});

test('C8: en tiempo no rigen la regla de los nombres ni la de los archivos', async (t) => {
  const raiz = crearRaiz(t);
  const llamadas = motor(t, raiz, 'extender');
  const turno = { rol: 'verificador', motor: 'claude', modelo: 'opusplan', ronda: 0, minutosTranscurridos: 1, timeoutMinutos: 2, extensiones: 0 };
  const fotoDir = guardar(raiz, { modeloPropuesta: 'opusplan', revisores: ['default'] }, { evento: 'tiempo', turno });
  for (const archivo of ARCHIVOS) fs.writeFileSync(path.join(fotoDir, archivo), Buffer.from('x\0', 'utf16le'));
  const res = await ejecutarSupervisor({ fotoDir, modelo: 'opusplan' });
  assert.equal(res.ok, true, res.motivo);
  assert.equal(llamadas(), 1);
});

test('C9: los ejemplos de script.md y de revision-pr.md se aceptan y los alias que cita se rechazan', async (t) => {
  const raiz = crearRaiz(t);
  const llamadas = motor(t, raiz);
  const doc = fs.readFileSync(path.join(REFERENCIA, 'revision-pr.md'), 'utf8');
  const seccion = doc.slice(doc.indexOf('### Antes de la tercera ronda'), doc.indexOf('## 6.'));
  const { revisionPr } = JSON.parse(seccion.match(/```json\r?\n([\s\S]*?)```/)[1].replaceAll('<n>', '51'));
  const guion = fs.readFileSync(path.join(REFERENCIA, 'script.md'), 'utf8').replace(/\s+/g, ' ');
  const formas = guion.slice(guion.indexOf('Las formas aceptadas son tres'), guion.indexOf('Es una lista cerrada'));
  const ejemplos = [...formas.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  assert.deepEqual(ejemplos, ['claude-sonnet-5-6', 'gemini-4-neon-medium', 'una persona']);
  const correr = (cambios, modelo) => ejecutarSupervisor({ fotoDir: guardar(raiz, cambios), modelo });
  assert.equal((await correr(revisionPr, 'sonnet')).ok, true);
  assert.equal((await correr({ modeloPropuesta: PERSONA, revisores: ejemplos }, 'haiku')).ok, true);
  assert.equal(llamadas(), 2);
  for (const alias of ['opusplan', 'default']) {
    assert.ok(guion.includes(`\`${alias}\``));
    assert.deepEqual(await correr({ revisores: [alias] }, 'haiku'), noReconocido('revisionPr.revisores[0]'));
  }
  assert.equal(llamadas(), 2);
});
