// Un texto que empieza por su propio REVISA_PR no es el dato del texto siguiente.

import test from 'node:test';
import assert from 'node:assert/strict';
import { RAIZ, antes, estado, llamadas, notas, ponerConfig, ponerEstado } from '../pruebas/entorno-tablero.mjs';

const AGY = 'agy -p x --mode plan';
const CLAUDE = 'claude -p x --model opus --tools Read';
const preparar = () => {
  ponerConfig({ tableros: [{ url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App'], personas: { Yo: 'Miguel' } }] });
  ponerEstado({ prs: { 50: { enTablero: true }, 51: { enTablero: true } } });
};
const motivo = (c) => { const r = antes(c, RAIZ); assert.equal(r?.permissionDecision, 'deny', c); return r.permissionDecisionReason.split('. Va así:')[0]; };

test('C1 y C5: con REVISA_PR=ninguno delante pasa aunque un texto anterior lleve el suyo', () => {
  preparar();
  for (const t of ['bash -c', 'bash dos.sh', 'zsh -3 -c', 'SHELL=/bin/bash bash -c', 'env SHELL=/bin/sh dash']) for (const p of [`"REVISA_PR=ninguno ${AGY}"`, `'REVISA_PR=ninguno ${CLAUDE}'`, '"REVISA_PR=$PR true"', '"REVISA_PR=a/b#1 true"',
    `"REVISA_PR=ninguno\t${AGY}"`, `"REVISA_PR=ninguno\ntrue"`, `"REVISA_PR=ninguno ${AGY}" "REVISA_PR=ninguno ${CLAUDE}" otra`]) {
    const c = `REVISA_PR=ninguno ${t} ${p} "${AGY}"`;
    assert.equal(antes(c, RAIZ), null, c);
  }
  assert.deepEqual([llamadas(), notas()], [[], []]);
});

test('C5: el dato de un texto no le sirve al siguiente, y uno suelto sí', () => {
  preparar();
  const FALTA = 'No se corrió el comando: falta REVISA_PR en la orden que lanza a ';
  assert.equal(motivo(`bash dos.sh "REVISA_PR=ninguno ${AGY}" "${CLAUDE}"`), FALTA + 'claude');
  assert.equal(motivo(`bash dos.sh "${AGY}" "REVISA_PR=ninguno ${CLAUDE}"`), FALTA + 'agy');
  assert.equal(motivo(`REVISA_PR=ninguno bash dos.sh REVISA_PR=$PR "${AGY}"`), 'No se corrió el comando: el REVISA_PR de la orden que lanza a agy no vale');
  assert.deepEqual(llamadas(), []);
  assert.equal(antes(`bash dos.sh REVISA_PR=ninguno "${AGY}"`, RAIZ), null);
  assert.equal(antes(`REVISA_PR=equipo/App#50 bash dos.sh "REVISA_PR=ninguno ${AGY}" "${CLAUDE}"`, RAIZ), null);
  assert.deepEqual([estado().prs[50].valores.Revisa.name, estado().prs[51].valores], ['Miguel', undefined]);
});
