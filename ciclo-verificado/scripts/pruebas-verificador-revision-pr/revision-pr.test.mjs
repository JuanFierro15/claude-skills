// Pruebas del verificador para el evento `revision-pr` del supervisor (B10.1).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { ejecutarSupervisor, validarFoto, validarVeredictoSupervisor } from '../ciclo.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const RUTA_CICLO = path.join(DIR, '..', 'ciclo.mjs');
const CLAUDE_FALSO = path.join(DIR, '..', 'pruebas', 'claude-falso.mjs');
const REFERENCIA = path.join(DIR, '..', '..', 'referencia');
const ARCHIVOS = ['ronda-1.md', 'ronda-2.md', 'propuesta.md', 'diff.patch'];
const VEREDICTO = { accion: 'continuar', tipoCausa: 'ninguna', causa: 'cierra la causa', evidencia: ['propuesta.md'] };
const TURNO = { rol: 'verificador', motor: 'claude', modelo: 'x', ronda: 0, minutosTranscurridos: 1, timeoutMinutos: 2, extensiones: 0 };

function crearRaiz(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-revision-pr-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  return raiz;
}

function fotoPr(cambios = {}, extra = {}) {
  return {
    version: 1,
    evento: 'revision-pr',
    bloque: 'PR #51',
    llamadas: [],
    detalleEvento: 'sigue con bloqueantes',
    revisionPr: { pr: 51, rondas: 2, modeloPropuesta: 'opus', revisores: ['gemini-4-neon-medium', 'una persona'], ...cambios },
    ...extra,
  };
}

let contador = 0;
function guardar(raiz, foto, archivos = ARCHIVOS) {
  contador += 1;
  const dir = path.join(raiz, `foto-${contador}`);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'foto.json'), JSON.stringify(foto), 'utf8');
  for (const nombre of archivos) fs.writeFileSync(path.join(dir, nombre), `${nombre}\n`, 'utf8');
  return dir;
}

// Un motor falso con pasos de sobra; `llamadas()` cuenta las veces que se lanzo.
// La ruta del motor se lee de process.env: sin esto se lanzaria el claude real.
function motor(t, raiz, veredicto = VEREDICTO) {
  contador += 1;
  const escenario = path.join(raiz, `escenario-${contador}.json`);
  const paso = { salida: { type: 'result', is_error: false, session_id: 's', result: '', structured_output: veredicto, usage: {} } };
  fs.writeFileSync(escenario, JSON.stringify(Array(20).fill(paso)), 'utf8');
  for (const [nombre, valor] of [['CICLO_CLAUDE', CLAUDE_FALSO], ['CLAUDE_FALSO_ESCENARIO', escenario]]) {
    const previo = process.env[nombre];
    process.env[nombre] = valor;
    t.after(() => {
      if (previo === undefined) delete process.env[nombre];
      else process.env[nombre] = previo;
    });
  }
  const ruta = `${escenario}.llamadas.jsonl`;
  const llamadas = () => (fs.existsSync(ruta) ? fs.readFileSync(ruta, 'utf8').trim().split('\n').length : 0);
  return { llamadas };
}

function huella(dir) {
  return fs.readdirSync(dir).sort().map((n) => [n, fs.readFileSync(path.join(dir, n), 'utf8'), fs.statSync(path.join(dir, n)).mtimeMs]);
}

test('C1: revision-pr rechaza las otras siete acciones por no ser del evento', () => {
  const otras = { extender: 'ninguna', cancelar: 'agente', relanzar: 'infraestructura', avisar: 'contenido', responder: 'contenido', permitir: 'ninguna', negar: 'contenido' };
  for (const [accion, tipoCausa] of Object.entries(otras)) {
    const v = { ...VEREDICTO, accion, tipoCausa, ...(accion === 'responder' ? { respuesta: 'x' } : {}) };
    const res = validarVeredictoSupervisor(v, 'revision-pr');
    assert.equal(res.valido, false, accion);
    assert.ok(res.motivo.includes(accion) && res.motivo.includes('revision-pr'), res.motivo);
    assert.equal(res.motivo, `veredicto invalido: la accion ${accion} no esta permitida en el evento revision-pr`);
  }
  assert.equal(validarVeredictoSupervisor(VEREDICTO, 'revision-pr').valido, true);
  assert.equal(validarVeredictoSupervisor({ ...VEREDICTO, accion: 'consultar', tipoCausa: 'contenido' }, 'revision-pr').valido, true);
  assert.equal(validarVeredictoSupervisor({ ...VEREDICTO, accion: 'consultar' }, 'revision-pr').valido, false);
  assert.equal(
    validarVeredictoSupervisor({ ...VEREDICTO, accion: 'consultar' }, 'revision-pr').motivo,
    'veredicto invalido: consultar exige un tipoCausa distinto de ninguna',
  );
});

test('C2: el turno es opcional en revision-pr, pero si viene se valida entero', (t) => {
  const raiz = crearRaiz(t);
  assert.equal(validarFoto(guardar(raiz, fotoPr())).ok, true);
  assert.equal(validarFoto(guardar(raiz, fotoPr({}, { turno: null }))).ok, true);
  assert.equal(validarFoto(guardar(raiz, fotoPr({}, { turno: TURNO }))).ok, true);
  for (const [turno, motivo] of [
    [{}, 'turno.rol debe ser implementador o verificador'],
    [[], 'turno debe ser un objeto'],
    [false, 'turno debe ser un objeto'],
    [0, 'turno debe ser un objeto'],
    ['', 'turno debe ser un objeto'],
    [{ ...TURNO, extensiones: -1 }, 'turno.extensiones debe ser un entero >= 0'],
  ]) {
    assert.deepEqual(validarFoto(guardar(raiz, fotoPr({}, { turno }))), { ok: false, motivo: `foto invalida: ${motivo}` });
  }
});

test('C3 y C5: valores raros de revisionPr dan motivo y nunca lanzan', (t) => {
  const raiz = crearRaiz(t);
  const casos = [
    [{ rondas: 3 }, 'revisionPr.rondas es 3: desde la cuarta ronda decide una persona'],
    [{ rondas: 4 }, 'revisionPr.rondas es 4: desde la cuarta ronda decide una persona'],
    ...[0, 1, -2, 2.5, '2', null, undefined, [2], true].map((rondas) => [{ rondas }, 'revisionPr.rondas debe ser 2']),
    ...[0, -1, 1.5, '51', true, [51]].map((pr) => [{ pr }, 'revisionPr.pr debe ser un entero mayor que 0']),
    [{ revisores: ['a', 'b', '\u00a0'] }, 'revisionPr.revisores[2] debe ser texto no vacio'],
    [{ revisores: ['a', ['sonnet']] }, 'revisionPr.revisores[1] debe ser texto no vacio'],
    [{ revisores: { 0: 'a', length: 1 } }, 'revisionPr.revisores debe ser un arreglo con al menos un texto'],
    [{ modeloPropuesta: ['opus'] }, 'revisionPr.modeloPropuesta debe ser texto no vacio'],
  ];
  for (const [cambios, motivo] of casos) {
    assert.deepEqual(validarFoto(guardar(raiz, fotoPr(cambios))), { ok: false, motivo: `foto invalida: ${motivo}` }, JSON.stringify(cambios));
  }
});

test('C4: un archivo solo con BOM no trae texto y el segundo y el ultimo tambien se miran', (t) => {
  const raiz = crearRaiz(t);
  for (const nombre of ARCHIVOS) {
    const dir = guardar(raiz, fotoPr());
    fs.writeFileSync(path.join(dir, nombre), '\ufeff \r\n', 'utf8');
    assert.deepEqual(validarFoto(dir), { ok: false, motivo: `foto invalida: ${nombre} debe ser un archivo con texto` });
    fs.writeFileSync(path.join(dir, nombre), '\ufeffx', 'utf8');
    assert.equal(validarFoto(dir).ok, true);
  }
});

test('C6 y C8: tabla de modelos escrita a mano, sin lanzar el motor en los rechazos', async (t) => {
  const raiz = crearRaiz(t);
  const { llamadas } = motor(t, raiz);
  const autor = 'configuracion: el supervisor (sonnet) es el mismo modelo que propuso el arreglo';
  const revisor = 'configuracion: el supervisor (sonnet) es el mismo modelo que reviso una de las rondas';
  const supervisor = 'configuracion: en revision-pr modelo debe nombrar opus, sonnet, haiku o fable';
  const casos = [
    ['sonnet', { modeloPropuesta: 'claude-sonnet-5-6[1m]' }, autor],
    ['sonnet', { modeloPropuesta: 'SONNET' }, autor],
    ['sonnet', { revisores: ['una persona', 'una persona', 'claude/sonnet'] }, revisor],
    ['sonnet', { revisores: ['opus y sonnet'] }, revisor],
    ['sonnet', { revisores: ['claude5sonnet'] }, revisor],
    ['sonnet', { modeloPropuesta: 'x-sonnet-5' }, autor],
    ['claude-sonnet-5-6', { revisores: ['sonnet'] }, revisor],
    ['us.anthropic.claude-sonnet-5-6-v1:0', { modeloPropuesta: ' Sonnet ' }, 'configuracion: modelo no es un nombre de modelo reconocido'],
    ['opusplan', {}, supervisor],
    ['default', {}, supervisor],
    ['claude-opus-sonnet', {}, supervisor],
    ['misonnet', {}, supervisor],
    ['sonnets', {}, supervisor],
    ['gemini-4-neon-medium', {}, supervisor],
    ['sonnet', { modeloPropuesta: 'claude' }, 'configuracion: revisionPr.modeloPropuesta no dice que modelo de Claude es'],
    ['sonnet', { revisores: ['una persona', 'una persona', 'claude-x'] }, 'configuracion: revisionPr.revisores[2] no dice que modelo de Claude es'],
  ];
  for (const [modelo, cambios, motivo] of casos) {
    const res = await ejecutarSupervisor({ fotoDir: guardar(raiz, fotoPr(cambios)), modelo });
    assert.deepEqual(res, { ok: false, motivo }, `${modelo} ${JSON.stringify(cambios)}`);
  }
  assert.equal(llamadas(), 0);
});

test('C8: un texto largo hostil se resuelve en menos de un segundo', async (t) => {
  const raiz = crearRaiz(t);
  const { llamadas } = motor(t, raiz);
  for (const largo of ['s'.repeat(100000), 'sonnets'.repeat(14286), 'claude'.repeat(16667)]) {
    const inicio = Date.now();
    const res = await ejecutarSupervisor({ fotoDir: guardar(raiz, fotoPr()), modelo: largo });
    assert.ok(Date.now() - inicio < 1000);
    assert.deepEqual(res, { ok: false, motivo: 'configuracion: en revision-pr modelo debe nombrar opus, sonnet, haiku o fable' });
  }
  assert.equal(llamadas(), 0);
});

test('C7 y C9: los modelos distintos llegan al motor y en tiempo no rige la regla', async (t) => {
  const raiz = crearRaiz(t);
  const bueno = motor(t, raiz);
  const res = await ejecutarSupervisor({ fotoDir: guardar(raiz, fotoPr()), modelo: 'sonnet' });
  assert.deepEqual(res.veredicto, VEREDICTO);
  assert.equal(bueno.llamadas(), 1);

  const tiempo = motor(t, raiz, { ...VEREDICTO, accion: 'extender' });
  const foto = { ...fotoPr({}, { turno: TURNO }), evento: 'tiempo' };
  delete foto.revisionPr;
  const otro = await ejecutarSupervisor({ fotoDir: guardar(raiz, foto, []), modelo: 'opusplan' });
  assert.equal(otro.ok, true, otro.motivo);
  assert.equal(tiempo.llamadas(), 1);
});

test('C10: --supervisar repetido da lo mismo y no toca la foto', (t) => {
  const raiz = crearRaiz(t);
  const { llamadas } = motor(t, raiz);
  const casos = [
    [fotoPr(), 0, undefined],
    [fotoPr({ rondas: 3 }), 1, 'foto invalida: revisionPr.rondas es 3: desde la cuarta ronda decide una persona'],
    [fotoPr({ revisores: ['una persona', 'sonnet'] }), 1, 'configuracion: el supervisor (sonnet) es el mismo modelo que reviso una de las rondas'],
  ];
  for (const [foto, codigo, motivo] of casos) {
    const dir = guardar(raiz, foto);
    const antes = huella(dir);
    for (let i = 0; i < 2; i += 1) {
      const res = spawnSync(process.execPath, [RUTA_CICLO, '--supervisar', dir, '--modelo', 'sonnet', '--effort', 'medium'], { encoding: 'utf8', windowsHide: true });
      assert.equal(res.status, codigo, res.stderr);
      const salida = JSON.parse(res.stdout);
      assert.equal(salida.motivo, motivo);
      assert.deepEqual(salida.veredicto, codigo === 0 ? VEREDICTO : undefined);
    }
    assert.deepEqual(huella(dir), antes);
  }
  assert.equal(llamadas(), 2);
});

test('C12: el foto.json documentado vale y el comando documentado llega al motor', (t) => {
  const raiz = crearRaiz(t);
  const doc = fs.readFileSync(path.join(REFERENCIA, 'revision-pr.md'), 'utf8').replace(/\r\n/g, '\n');
  const seccion = doc.slice(doc.indexOf('### Antes de la tercera ronda'), doc.indexOf('## 6.'));
  const foto = JSON.parse(seccion.match(/```json\n([\s\S]*?)```/)[1].replaceAll('<n>', '51'));
  const dir = guardar(raiz, foto);
  assert.equal(validarFoto(dir).ok, true);
  const comando = seccion.match(/--supervisar <carpeta de la foto> (--modelo \S+ --effort \S+) >/)[1].split(' ');
  motor(t, raiz);
  const res = spawnSync(process.execPath, [RUTA_CICLO, '--supervisar', dir, ...comando], { encoding: 'utf8', windowsHide: true });
  assert.equal(res.status, 0, res.stdout + res.stderr);
});
