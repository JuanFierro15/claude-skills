// Cualquier palabra detrás de una terminal, por el gancho entero.

import test from 'node:test';
import assert from 'node:assert/strict';
import { RAIZ, antes, estado, llamadas, notas, ponerConfig, ponerEstado } from '../pruebas/entorno-tablero.mjs';

const AGY = 'agy -p x --mode plan';
const CLAUDE = 'claude -p x --model opus --tools Read';
const preparar = () => {
  ponerConfig({ tableros: [{ url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App'], personas: { Yo: 'Miguel' } }] });
  ponerEstado({ prs: { 50: { enTablero: true }, 51: { enTablero: true } } });
};
const motivo = (r, c) => { assert.equal(r?.permissionDecision, 'deny', `${c}: ${JSON.stringify(r)}`); return r.permissionDecisionReason.split('. Va así:')[0]; };
const FALTA = (p) => `No se corrió el comando: falta REVISA_PR en la orden que lanza a ${p}`;
const NO_VALE = 'No se corrió el comando: el REVISA_PR de la orden que lanza a agy no vale';
const sinTocar = () => assert.deepEqual([llamadas(), notas(), estado().prs[50]], [[], [], { enTablero: true }]);

const TERMINALES = ['bash', 'sh', 'zsh', 'dash', '/bin/bash', '/usr/bin/zsh', 'bash.exe', '"C:\\Program Files\\Git\\bin\\bash.exe"', './sh', 'SH.EXE'];
const MEDIOS = ['', '-c', '-x', '-lc', '-euo pipefail -c', '-opipefail -c', '-ono_rcs -c', '-oerrexit -c', '-3 -c', '-c_x', '-c9', '--', '-', '+', '+c', '-- -c', '- -c', '-c --', '-c -', '-o -c',
  '--norc', '--rcfile ~/.bashrc -c', '--init-file=a -c', '--$OPCION -c', '-c -"$OPCION"', '-c "$A" $B', '$(opciones) -c', '`opciones` -c', 'script.sh', 'script.sh -c', '"mi script.sh" uno "dos tres" -c',
  '-orcs script.sh', '-c \'"$@"\' _', '2>/dev/null -c', '</dev/null -c', '-c "" ""', '-c "echo hola" "otra cosa" \'y otra\'', '\\\n -c', '--a=b c=d'];

test('C1: con cada terminal y cada cosa en medio se pide el dato, y con ninguno pasa', () => {
  preparar();
  for (const t of TERMINALES) for (const m of MEDIOS) for (const [p, texto] of [['agy', `"${AGY}"`], ['claude', `'${CLAUDE}'`]]) {
    const c = `${t} ${m} ${texto}`;
    assert.equal(motivo(antes(c, RAIZ), c), FALTA(p), c);
    assert.equal(antes(`REVISA_PR=ninguno ${c}`, RAIZ), null, c);
  }
  sinTocar();
});

test('C1: cuenta la primera, la segunda y la última palabra, y varias a la vez', () => {
  preparar();
  for (const c of [`bash "${AGY}" b c`, `bash a "${AGY}" c`, `bash a b "${AGY}"`, `bash ${'"a b" '.repeat(500)}"${AGY}"`, `bash "${AGY}" "${CLAUDE}"`, `bash bash "${AGY}"`, `bash -c agy\\ -p\\ x\\ --mode\\ plan`,
    `bash -c "cd r && true; ${AGY} | tee a"`, `bash -c "# nota\n${AGY}"`]) {
    assert.equal(motivo(antes(c, RAIZ), c), FALTA('agy'), c);
    assert.equal(antes(`REVISA_PR=ninguno ${c}`, RAIZ), null, c);
  }
  sinTocar();
});

test('C3: detrás de asignaciones y envoltorios y dentro de otras órdenes', () => {
  preparar();
  for (const [c, con] of [
    ['SHELL=/bin/bash bash -c T'], ['env SHELL=/bin/bash bash -c T'], ['SHELL=/bin/zsh X=1 sh -c T'], ['timeout 5 bash -c T'], ['node con-limite.mjs --minutos 30 -- bash -c T'], ['nohup bash -c T'],
    ['xargs -n1 bash -c T'], ['f() { D bash -c T; }'], ['for i in 1 2; do D SHELL=/bin/bash bash -c T; done'], ['( cd x && D bash -c T )'], ['echo "$(D bash -c T)"'], ['while true; do D zsh -3 -c T; done'],
  ].map(([c]) => [c.replace('D ', '').replace('T', `'${AGY}'`), (c.includes('D ') ? c.replace('D ', 'REVISA_PR=ninguno ') : `REVISA_PR=ninguno ${c}`).replace('T', `'${AGY}'`)])) {
    assert.equal(motivo(antes(c, RAIZ), c), FALTA('agy'), c);
    assert.equal(antes(con, RAIZ), null, con);
  }
  sinTocar();
});

test('C5: el PR que se marca es el del último REVISA_PR antes del texto', () => {
  const T = `"${AGY}"`;
  for (const [c, n] of [[`REVISA_PR=equipo/App#50 SHELL=/bin/bash bash -c ${T}`, 50], [`SHELL=/bin/bash REVISA_PR=equipo/App#50 bash -c ${T}`, 50], [`env SHELL=/bin/sh REVISA_PR=equipo/App#50 bash -c ${T}`, 50],
    [`REVISA_PR=equipo/App#51 SHELL=/bin/bash REVISA_PR=equipo/App#50 bash -c ${T} REVISA_PR=equipo/App#51`, 50], [`REVISA_PR=equipo/App#51 bash -c "REVISA_PR=equipo/App#50 ${AGY}"`, 50]]) {
    preparar();
    assert.equal(antes(c, RAIZ), null, c);
    assert.equal(estado().prs[n].valores.Revisa.name, 'Miguel', c);
    assert.equal(estado().prs[101 - n].valores, undefined, c);
  }
  preparar();
  const previas = llamadas().length;
  for (const c of [`SHELL=/bin/bash REVISA_PR=$PR bash -c ${T}`, `REVISA_PR=ninguno SHELL=/bin/bash REVISA_PR=$PR bash -c ${T}`]) assert.equal(motivo(antes(c, RAIZ), c), NO_VALE, c);
  for (const c of [`bash -c ${T} REVISA_PR=equipo/App#50`, `REVISA_PR=equipo/App#50 true; bash -c ${T}`, `bash -c ${T}; REVISA_PR=equipo/App#50 true`]) assert.equal(motivo(antes(c, RAIZ), c), FALTA('agy'), c);
  assert.deepEqual([llamadas().length, estado().prs[50]], [previas, { enTablero: true }]);
});

test('C6: si ninguna palabra lanza un revisor no hay salida ni llamadas', () => {
  preparar();
  for (const c of ['bash script.sh "hola mundo"', `bash -c "echo '${AGY}'"`, 'bash -c "agy -p x --mode accept-edits"', 'bash -c "$ORDEN"', 'bash -c "$AGY -p x --mode plan"', 'bash -c', `grep "${AGY}" bash`,
    `git commit -m "usar bash: ${AGY}"`, 'bash', `bash "echo ${AGY.replace('agy', 'magy')}"`, `bash "# ${AGY}"`]) assert.equal(antes(c, RAIZ), null, c);
  sinTocar();
});
