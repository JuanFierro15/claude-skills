// Las correcciones de la ronda 1, por el gancho entero.

import test from 'node:test';
import assert from 'node:assert/strict';
import { RAIZ, antes, estado, llamadas, ponerConfig, ponerEstado } from '../pruebas/entorno-tablero.mjs';

const AGY = 'agy -p x --mode plan';
const FALTA = 'No se corrió el comando: falta REVISA_PR en la orden que lanza a agy';
const PS = { tool_name: 'PowerShell' };
const preparar = () => {
  ponerConfig({ tableros: [{ url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App'], personas: { Yo: 'Miguel' } }] });
  ponerEstado({ prs: { 50: { enTablero: true } } });
};
const cuentan = (casos) => { preparar(); for (const c of casos) assert.equal(antes(c, RAIZ)?.permissionDecisionReason?.split('. Va así:')[0], FALTA, c); };
const noCuentan = (casos, extra) => { preparar(); for (const c of casos) assert.equal(antes(c, RAIZ, extra), null, c); assert.deepEqual(llamadas(), []); };

test('C1: coproc, timeout y asignaciones', () => {
  noCuentan(['coproc; agy', 'coproc a; agy', 'coproc a b; agy', `echo x { ${AGY}`, `echo { { ${AGY}`, `git x { ${AGY}`, `X+[0]=1 ${AGY}`, `X++=1 ${AGY}`, `X[0]z=1 ${AGY}`, `X[0]+ ${AGY}`, `1X[0]+=1 ${AGY}`]);
  cuentan([`X[0]+=1 ${AGY}`, `X[$i]+=1 Y+=2 Z=3 ${AGY}`, `X[a b]=1 ${AGY}`.replace('a b', 'a'), `timeout -k"$K" 10 ${AGY}`, `timeout -s$S -k $K 10 ${AGY}`, `timeout --kill-after="$K" 10 ${AGY}`, `timeout -k "$K" -s "$S" "$T" ${AGY}`, `timeout --x-s 10 ${AGY}`]);
});

test('C1: tipos de PowerShell', () => {
  preparar();
  for (const c of [`[string[]]$x = ${AGY}`, `[string[]]$x=${AGY}`, `[string]$x = ${AGY}`, `[System.Collections.Generic.List[string]]$x = ${AGY}`]) assert.match(antes(c, RAIZ, PS)?.additionalContext ?? '', /en PowerShell no se anota/, c);
  noCuentan([`[string[]]x = ${AGY}`, `[string[]]a$x = ${AGY}`, `a[string]$x = ${AGY}`, `[]$x = ${AGY}`, `[string$x = ${AGY}`, `[string[]]$x = echo ${AGY}`], PS);
});

test('C4 y C5: eval -- y el -p pegado con saltos de línea', () => {
  cuentan([`eval -- "${AGY}"`, `eval -- ${AGY}`, `bash -c "eval -- '${AGY}'"`, 'agy -p"\nLee" --mode plan', 'agy -p"\n\n a=b\n" --mode plan', "agy -p'\r\nLee' --mode plan", 'agy --mode plan -p"\n"']);
  noCuentan(['eval --; agy', 'eval; agy', `eval -- echo ${AGY}`, `eval -- "echo '${AGY}'"`, `eval -- -- ${AGY}`, 'agy --print-algo x --mode plan', 'agy --permission-mode x --mode plan', 'agy x"\n-p" --mode plan']);
  preparar();
  assert.equal(antes(`REVISA_PR=equipo/App#50 eval -- "${AGY}"`, RAIZ), null);
  assert.equal(estado().prs[50].valores.Revisa.name, 'Miguel');
});

test('C7: las expresiones que cambiaron, con entradas enormes', () => {
  preparar();
  for (const c of [`[${']'.repeat(120000)}$x = echo agy -p`, `[${'a]'.repeat(60000)}b$x = echo agy -p`, `X[${'a'.repeat(120000)} agy -p`, `${'X[0]+=1 '.repeat(15000)}true agy -p`, `${'eval -- '.repeat(15000)}true agy -p`, `timeout ${'-k$K '.repeat(25000)}true agy -p`]) {
    for (const extra of [{}, PS]) {
      const inicio = Date.now();
      assert.equal(antes(c, RAIZ, extra), null, c.slice(0, 30));
      assert.ok(Date.now() - inicio < 1000, `${c.slice(0, 30)}: ${Date.now() - inicio} ms`);
    }
  }
});
