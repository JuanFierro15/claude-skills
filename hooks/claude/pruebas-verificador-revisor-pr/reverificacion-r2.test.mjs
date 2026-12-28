// Verificador, ronda 2: la tarjeta del PR y la lista, con lecturas a medias.

import test from 'node:test';
import assert from 'node:assert/strict';
import { procesar } from '../tablero.mjs';
import { ENV, RAIZ, antes, estado, ghFalso, leer, mientrasEspera, ponerConfig, ponerEstado } from '../pruebas/entorno-tablero.mjs';

const TABLERO = { url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App'], personas: { yo: 'Miguel' } }, MAL = 'Something went wrong';
const COLUMNAS = ['Planteado', 'En proceso', 'En revisión', 'Hecho', 'Bloqueado', 'Listo para empezar'];
const enlaces = (...n) => n.map((x) => `https://github.com/Equipo/app/pull/${x}\n`).join('');
function abrir(prs, trozo = null, cambiar = null, alEsperar = null) {
  ponerConfig({ tableros: [TABLERO] });
  ponerEstado({ prs, columnas: COLUMNAS });
  antes('gh pr create --fill', RAIZ);
  let esperas = 0;
  const gh = (cuerpo) => {
    const r = ghFalso(cuerpo);
    if (!trozo || !cuerpo.includes(trozo)) return r;
    const d = JSON.parse(r.stdout);
    d.errors ??= [];
    cambiar(d);
    return { status: 1, stdout: JSON.stringify(d), stderr: '' };
  };
  const r = leer(procesar({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_response: { stdout: enlaces(...Object.keys(prs)), stderr: '' } }, ENV, gh, () => { esperas++; alEsperar?.(); }));
  return { texto: r?.additionalContext ?? null, esperas };
}
const sinColumna = (n) => (d) => { if (d.data[`i${n}`]?.item) { d.data[`i${n}`].item.fieldValueByName = null; d.errors.push({ message: MAL, path: [`i${n}`, 'item', 'fieldValueByName'] }); } };

test('C15: con la columna ilegible no se mueve desde ninguna, en borrador o no, y la issue sí', () => {
  for (const isDraft of [false, true]) for (const columna of ['Bloqueado', 'Hecho', 'Listo para empezar', 'En revisión', 'Planteado']) {
    const { texto, esperas } = abrir({ 50: { enTablero: true, columna, isDraft, cierra: [['Equipo/app', 39]] } }, 'addProjectV2ItemById', sinColumna(50));
    assert.equal(estado().prs[50].columna, columna);
    assert.match(texto, /Tarjeta de #39 en «En revisión»[\s\S]*tarjeta del PR #50: Something went wrong/);
    assert.equal(esperas, 0);
  }
});
test('C15: sin errores, cada columna como pide la sección 4 y sin mensajes', () => {
  for (const [isDraft, desde, queda] of [[false, null, 'En revisión'], [false, 'Planteado', 'En revisión'], [false, 'En proceso', 'En revisión'], [true, null, 'En proceso'], [true, 'Planteado', 'En proceso'],
    ...[false, true].flatMap((d) => ['Bloqueado', 'Hecho', 'Listo para empezar', 'En revisión'].map((c) => [d, c, c]))]) {
    const r = abrir({ 50: { ...(desde && { enTablero: true, columna: desde }), isDraft } });
    assert.deepEqual([r.texto, estado().prs[50].columna, r.esperas], [null, queda, desde ? 0 : 1], `${isDraft} ${desde}`);
  }
});
test('C16: de dos tarjetas nuevas, la que se relee mal se dice y la otra se repone, con una espera', () => {
  let movidas = null;
  mientrasEspera(null);
  const r = abrir({ 50: {}, 51: {} }, ':node(id:', (d) => { d.data.t0 = { fieldValueByName: null }; d.data.t1 = { fieldValueByName: { name: 'Planteado' } }; d.errors.push({ message: MAL, path: ['t0', 'fieldValueByName'] }); movidas = true; });
  assert.ok(movidas);
  assert.match(r.texto, /tarjeta del PR #50 \(segunda lectura\): Something went wrong/);
  assert.doesNotMatch(r.texto, /#51/);
  assert.deepEqual([r.esperas, estado().prs[51].columna], [1, 'En revisión']);
});

const hace = new Date(Date.now() - 300000).toISOString();
test('falla el nombre de un campo y, a la vez, el valor de mi tarjeta', () => {
  ponerConfig({ tableros: [TABLERO] });
  const juan = { enTablero: true, valores: { Revisa: { name: 'Juan', updatedAt: hace }, 'Estado revisión': { name: 'En curso', updatedAt: hace } } };
  ponerEstado({ prs: { 50: juan, 51: { enTablero: true } } });
  const gh = (cuerpo) => {
    const r = ghFalso(cuerpo);
    if (!cuerpo.includes('viewer{login}')) return r;
    const d = JSON.parse(r.stdout), p = d.data.tablero.projectV2;
    p.campos.nodes[1] = null; p.t0.nodes[0].estado = null;
    d.errors = [{ message: MAL, path: ['tablero', 'projectV2', 'campos', 'nodes', 1] }, { message: MAL, path: ['tablero', 'projectV2', 't0', 'nodes', 0, 'estado'] }];
    return { status: 1, stdout: JSON.stringify(d), stderr: '' };
  };
  const r = leer(procesar({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 't', cwd: RAIZ, tool_input: { command: 'REVISA_PR=equipo/App#50 agy -p x --mode plan' } }, ENV, gh));
  assert.equal(estado().prs[50].valores.Revisa.name, 'Juan', 'pisó la revisión de Juan');
  assert.match(r?.additionalContext ?? '', /Something went wrong/);
});
