// Entradas enormes detrás de una terminal, por el gancho entero.

import test from 'node:test';
import assert from 'node:assert/strict';
import { RAIZ, antes, ponerConfig } from '../pruebas/entorno-tablero.mjs';

const AGY = 'agy -p x --mode plan';
const FALTA = 'No se corrió el comando: falta REVISA_PR en la orden que lanza a agy';
const anidar = (veces, dentro) => Array.from({ length: veces }).reduce((c) => `bash -c ${JSON.stringify(c)}`, dentro);
const muchas = '"a b" '.repeat(40000);

const ENTRADAS = {
  'palabras con espacios': [`bash ${muchas}"${AGY}"`, true],
  'palabras con espacios sin revisor': [`bash ${muchas}"agy -p x"`, false],
  'REVISA_PR intercalados': [`bash ${'REVISA_PR=a/b#1 "a b" '.repeat(8000)}; bash "${AGY}"`, true],
  'REVISA_PR con espacios': [`bash ${'"REVISA_PR=a/b#1 a" '.repeat(8000)}; bash "${AGY}"`, true],
  'una lista enorme de PR': [`bash REVISA_PR=${'a/b#1,'.repeat(20000)} "a b"; bash "${AGY}"`, true],
  'bash y texto': [`${'bash "a b" '.repeat(12000)}"${AGY}"`, true],
  'bash dentro de cada texto': [`${'bash "bash \'bash a\' b" '.repeat(6000)}"${AGY}"`, true],
  'órdenes con bash': [`${'bash "a b"; '.repeat(12000)}bash "${AGY}"`, true],
  'tres niveles': [anidar(2, `bash ${"'a b' ".repeat(25000)}'${AGY}'`), true],
  'seis niveles': [anidar(5, `bash ${"'a b' ".repeat(20000)}`) + ` "${AGY}"`, true],
  'muchos textos con agy a medias': [`bash ${'"agy -p x" '.repeat(12000)}"${AGY}"`, true],
  'asignaciones que acaban en bash': [`${'S=/bin/bash '.repeat(10000)}bash -c "${AGY}"`, true],
};

for (const [nombre, [c, bloquea]] of Object.entries(ENTRADAS)) {
  test(`C8: ${nombre}, en menos de un segundo`, () => {
    ponerConfig();
    assert.ok(c.length > 100000, `${c.length}`);
    const inicio = Date.now(), r = antes(c, RAIZ), ms = Date.now() - inicio;
    if (bloquea) assert.equal(r?.permissionDecisionReason.split('. Va así:')[0], FALTA);
    else assert.equal(r, null);
    assert.ok(ms < 1000, `${ms} ms`);
  });
}
