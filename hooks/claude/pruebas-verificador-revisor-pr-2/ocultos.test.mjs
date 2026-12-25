// Revisores dentro de `bash -c` y `eval`, por el gancho entero.

import test from 'node:test';
import assert from 'node:assert/strict';
import { ENV, RAIZ, antes, estado, llamadas, notas, ponerConfig, ponerEstado } from '../pruebas/entorno-tablero.mjs';

const AGY = 'agy -p x --mode plan';
const CLAUDE = 'claude -p x --model opus --tools Read';
const preparar = () => {
  ponerConfig({ tableros: [{ url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App'], personas: { Yo: 'Miguel' } }] });
  ponerEstado({ prs: { 50: { enTablero: true } } });
};
const motivo = (r) => { assert.equal(r?.permissionDecision, 'deny', JSON.stringify(r)); return r.permissionDecisionReason.split('. Va así:')[0]; };
const FALTA = (p) => `No se corrió el comando: falta REVISA_PR en la orden que lanza a ${p}`;
const NO_VALE = 'No se corrió el comando: el REVISA_PR de la orden que lanza a agy no vale';

const FORMAS = [
  `bash -c "agy -p 'Lee e.md' --mode plan > $SALIDA"`, `bash -c "agy -p '$(cat p.md)' --mode plan"`, 'bash -c "cd $HOME/r && agy -p x --mode plan"',
  `bash -ce '${AGY}'`, `bash -c -e '${AGY}'`, `eval "${AGY}"`, `bash -lce '${AGY}'`, `bash -co pipefail '${AGY}'`, `bash -c -o pipefail '${AGY}'`,
  `bash -c -e -- '${AGY}'`, `bash -c "agy -p x --mode '$MODO'"`, `eval ${AGY}`, `bash -c "eval '${AGY}'"`, `X=1 eval "${AGY}"`,
  // Otras del mismo tipo.
  `sh -c "${AGY} | tee $S"`, `bash -c "agy -p \\"\\$(cat p.md)\\" --mode plan"`, 'bash -c "agy -p `cat p.md` --mode plan"', `bash -euo pipefail -c '${AGY}'`,
  `X=$Y eval "${AGY}"`, `eval "cd $D && ${AGY}"`, `bash -c "bash -c '${AGY} > $S'"`, `ls; eval '${AGY}'`,
  `bash script.sh -c '${AGY}'`, `bash -- -c '${AGY}'`,
];

test('C7: cada forma se bloquea sin dato y pasa con ninguno', () => {
  preparar();
  for (const c of FORMAS) {
    assert.equal(motivo(antes(c, RAIZ)), FALTA('agy'), c);
    assert.equal(antes(c.startsWith('ls; ') ? c.replace('ls; ', 'ls; REVISA_PR=ninguno ') : `REVISA_PR=ninguno ${c}`, RAIZ), null, c);
  }
  assert.equal(motivo(antes(`bash -c "${CLAUDE} > $S"`, RAIZ)), FALTA('claude'));
  assert.equal(motivo(antes(`eval '${CLAUDE}'`, RAIZ)), FALTA('claude'));
  for (const c of [`bash -c "REVISA_PR=ninguno ${AGY} > $S"`, `eval "REVISA_PR=ninguno ${AGY} > $S"`]) assert.equal(antes(c, RAIZ), null, c);
  for (const c of [`bash -c "REVISA_PR=$PR ${AGY} > $S"`, `eval "REVISA_PR=$PR ${AGY}"`, `REVISA_PR=$PR eval "${AGY}"`]) assert.equal(motivo(antes(c, RAIZ)), NO_VALE, c);
  assert.deepEqual([llamadas(), notas(), estado().prs[50]], [[], [], { enTablero: true }]);
});

test('C7: con el PR dentro del texto o delante, se marca', () => {
  for (const c of [`bash -c "REVISA_PR=equipo/App#50 ${AGY} > $S"`, `REVISA_PR=equipo/App#50 eval "${AGY}"`]) {
    preparar();
    assert.equal(antes(c, RAIZ), null, c);
    assert.equal(estado().prs[50].valores.Revisa.name, 'Miguel', c);
  }
});

test('C8: lo que casi lo es no da salida ni llama', () => {
  preparar();
  for (const c of ['bash -c "$ORDEN"', 'bash -c "$AGY -p x --mode plan"', `bash -c "echo '${AGY}' > $S"`, 'bash -c "agy -p x --mode accept-edits > $S"', 'eval "$ORDEN"',
    `echo eval "${AGY}"`, 'git commit -m "eval agy -p x --mode plan"', 'eval "$AGY -p x --mode plan"', `eval "echo '${AGY}'"`]) {
    assert.equal(antes(c, RAIZ), null, c);
  }
  assert.deepEqual([llamadas(), notas()], [[], []]);
});

test('C9: entradas enormes por el gancho entero, en menos de un segundo', () => {
  preparar();
  const anidar = (veces) => Array.from({ length: veces }).reduce((c) => `eval ${JSON.stringify(c)}`, AGY);
  const entradas = {
    'eval en fila con ;': 'eval a; '.repeat(15000) + 'agy -p x', 'eval en fila': 'eval '.repeat(25000) + 'agy -p x', 'eval en fila entre comillas': 'eval "a b"; '.repeat(10000) + 'agy -p x',
    'eval anidado 14': anidar(14) + ' ' + 'x'.repeat(90000), 'eval de eval': `eval "eval 'eval ${'$A '.repeat(40000)}'" agy -p x`,
    'opciones -e': `bash -c ${'-e '.repeat(40000)}'agy -p x'`, 'opciones -o a': `bash -c ${'-o a '.repeat(25000)}'agy -p x'`, 'muchos -o juntos': `bash -c${'o'.repeat(110000)} 'agy -p x'`,
    'muchos bash -c': "bash -c 'a'; ".repeat(9000) + 'agy -p x', 'bash repetido': 'bash '.repeat(25000) + '-c agy -p x',
    'variables': `bash -c "${'$A '.repeat(40000)} agy -p x --mode accept-edits"`, 'variables pegadas': `bash -c "${'$A'.repeat(55000)} agy -p x"`,
    'asignaciones y eval': 'A=1 '.repeat(28000) + 'eval agy -p x', 'corchetes': 'A['.repeat(55000) + ' agy -p x', 'corchetes con ]': 'A[' + ']'.repeat(110000) + ' eval agy -p x',
    'letras sin =': 'a'.repeat(120000) + ' agy -p x', 'variables en eval sueltas': `eval ${'$A '.repeat(40000)} agy -p x`,
  };
  const tiempos = {};
  for (const [nombre, c] of Object.entries(entradas)) {
    assert.ok(c.length > 90000, `${nombre} ${c.length}`);
    const inicio = Date.now();
    antes(c, RAIZ);
    tiempos[nombre] = Date.now() - inicio;
  }
  assert.deepEqual(Object.entries(tiempos).filter(([, ms]) => ms >= 1000), []);
});

// En bash y en sh, un guion solo termina las opciones, igual que `--`.
test('C7: el texto de -c detrás de un guion solo se mira', () => {
  preparar();
  for (const c of [`bash -c - '${AGY}'`, `sh -c - '${AGY}'`]) assert.equal(motivo(antes(c, RAIZ)), FALTA('agy'), c);
});
