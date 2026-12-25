import test from 'node:test';
import assert from 'node:assert/strict';
import { leerPr, revisores } from './revisores.mjs';

const AGY = 'agy -p x --mode plan';
const CLAUDE = 'claude -p x --model sonnet --tools Read';
const programas = (comando, opciones) => revisores(comando, opciones).map((r) => r.programa);
const datos = (comando) => revisores(comando).map((r) => r.dato);
const de = (repo, numero) => ({ relevo: false, prs: [{ repo, numero }] });

test('agy en modo plan con -p, --print o --prompt', () => {
  for (const c of [AGY, 'agy --print x --mode=plan', 'agy --prompt x --mode plan', 'agy --prompt=x --mode plan --model "$M"',
    'agy -p x --mode "$MODO"', 'agy -p x --mode=$MODO', 'agy --mode plan -p "$(cat pedido.md)"', 'agy -p x --mode accept-edits --mode plan',
    '"/c/Program Files/agy.exe" -p x --mode plan', "'C:\\herramientas\\AGY.CMD' -p x --mode plan", './bin/Agy -p x --mode plan']) {
    assert.deepEqual(programas(c), ['agy'], c);
  }
});

test('claude de solo lectura con sonnet u opus', () => {
  for (const c of [CLAUDE, 'claude --print x --model opus --tools Read Grep', 'claude -p x --model claude-opus-5-6 --tools=Read',
    'claude -p x --model=claude-sonnet-5-6 --tools "Read, Glob"', 'claude -p x --model "$M" --tools "Read,Grep,Glob"', 'claude -p x --model=$M --tools Glob',
    'claude -p x --model haiku --model opus --tools Read', 'claude -p x --model sonnet --disallowedTools "Edit" "Write" "NotebookEdit"',
    'claude -p x --model sonnet --disallowed-tools=Edit,Write', 'claude -p x --model sonnet --tools "Read,Bash" --disallowedTools "Edit Write"',
    'claude -p x --model sonnet --disallowedTools Edit --disallowedTools Write', 'claude.exe -p --tools Read --model sonnet',
    'claude -p --model sonnet --tools=Read "revisa esto"', 'claude -p x --model sonnet --tools "Read,"']) {
    assert.deepEqual(programas(c), ['claude'], c);
  }
});

test('detrás de un envoltorio y dentro de funciones, bucles, subshells y bash -c', () => {
  for (const c of [`node /x/con-limite.mjs --minutos 30 --log x -- ${AGY}`, `timeout 100 ${AGY}`, `env A=1 ${AGY}`, `f() { ${AGY}; }`, `for n in 1 2; do ${AGY}; done`,
    `( cd x && ${AGY} )`, `true && ${AGY}`, `cat x | ${AGY}`, `${AGY} &`, `sleep 1 & ${AGY}`, `echo "$(${AGY})"`, `bash -c "${AGY}"`, `bash -lc '${AGY}'`,
    `sh -c '${AGY}'`, `zsh -c '${AGY}'`, `dash -c '${AGY}'`, `/usr/bin/bash.exe -c '${AGY}'`, `timeout 5 bash -c '${AGY}'`, `bash --norc -c '${AGY}'`, `bash -c -- '${AGY}'`]) {
    assert.deepEqual(programas(c), ['agy'], c);
  }
  assert.deepEqual(programas(`${AGY} & ${CLAUDE}`), ['agy', 'claude']);
  // Uno por orden: el primero que cumple.
  assert.deepEqual(programas(`${AGY} -- ${CLAUDE}`), ['agy']);
  assert.deepEqual(programas(`${CLAUDE} -- agy -p --mode plan`), ['claude']);
});

test('bash -c se mira hasta 3 niveles', () => {
  const envolver = (veces) => Array.from({ length: veces }).reduce((c) => `bash -c "${c.replace(/[\\"]/g, '\\$&')}"`, AGY);
  assert.deepEqual(programas(envolver(3)), ['agy']);
  assert.deepEqual(programas(envolver(4)), []);
});

test('lo que casi es un revisor, no lo es', () => {
  for (const c of ['agy -p x --mode accept-edits', 'agy -p x', 'agy -p x --mode', 'agy -p x --mode plan --mode accept-edits', 'agy -p x --mode planear', 'agy usage', 'agy -i --mode plan', 'agy --mode plan',
    'claude -p x --model haiku --tools Read', 'claude -p x --tools Read', 'claude -p x --model --tools Read', 'claude --model sonnet --tools Read', 'claude --prompt x --model sonnet --tools Read',
    'claude -p x --model sonnet', 'claude -p x --model sonnet --tools "Read,Bash"', 'claude -p x --model sonnet --tools ""', 'claude -p x --model sonnet --tools', 'claude -p x --model sonnet --tools "$T"',
    'claude -p x --model sonnet --tools Read --tools Bash', 'claude -p x --model sonnet --tools=Read,Edit', 'claude -p x --model sonnet --disallowedTools Edit', 'claude -p x --model sonnet --disallowedTools Write', 'claude -p x --model sonnet --allowedTools Read',
    ...['xsonnet', 'sonnetx', 'xopus', 'opusplan', 'xclaude-opus-5', 'claude-opus', 'claude-haiku-5-5'].map((m) => `claude -p x --model ${m} --tools Read`),
    'node ciclo.mjs -p x --mode plan', 'magy -p x --mode plan', 'agy-x -p x --mode plan', 'agy.exe.bak -p x --mode plan', 'a.exegy -p x --mode plan', 'claude -p x --model sonnet --tools Read "$T"','agy_exe -p x --mode plan', '$AGY -p x --mode plan', '"$HOME/bin/agy" -p x --mode plan',
    'agy "$X-p" --mode plan', `"${AGY}" bash`, 'node limite.mjs -p 3 -- agy --mode plan',
    `echo "${AGY}"`, `git commit -m 'usar ${AGY}'`, `# ${AGY}`, `cat > a.md <<'EOF'\n${AGY}\nEOF`, `grep "${AGY}" notas.md`, `grep -c "${AGY}" bash`,
    `echo -c "${AGY}"`, `bash --norc "${AGY}"`, `bash -col "${AGY}"`, `bash guion.sh "${AGY}"`, 'bash -c "$ORDEN"', 'bash -c']) {
    assert.deepEqual(revisores(c), [], c);
  }
});

test('en PowerShell se lee como PowerShell', () => {
  const c = '& C:\\herramientas\\agy.exe -p x --mode plan';
  assert.deepEqual(programas(c, { ps: true }), ['agy']);
  assert.deepEqual(programas(c), []);
  // Lo que va dentro de bash -c es Bash.
  assert.deepEqual(programas("bash -c 'ag\\y -p x --mode plan'", { ps: true }), ['agy']);
});

test('el dato de REVISA_PR', () => {
  assert.deepEqual(datos(`REVISA_PR=a/b#1 ${AGY}`), [de('a/b', 1)]);
  assert.deepEqual(datos(`REVISA_PR="a/b#1,Due-1/re.po_x-y#9999999" ${CLAUDE}`), [{ relevo: false, prs: [{ repo: 'a/b', numero: 1 }, { repo: 'Due-1/re.po_x-y', numero: 9999999 }] }]);
  assert.deepEqual(datos(`REVISA_PR=relevo:a/b#1 ${AGY}`), [{ relevo: true, prs: [{ repo: 'a/b', numero: 1 }] }]);
  assert.deepEqual(datos(`REVISA_PR=ninguno ${AGY}`), [{ relevo: false, prs: [] }]);
  assert.deepEqual(datos(`REVISA_PR=equipo/web3#5 ${AGY}`), [de('equipo/web3', 5)]);
  assert.deepEqual(datos(`env REVISA_PR=a/b#1 ${AGY}`), [de('a/b', 1)]);
  assert.deepEqual(datos(`REVISA_PR=a/b#1 timeout 9 node w.mjs -- ${AGY}`), [de('a/b', 1)]);
  assert.deepEqual(datos(`f() { REVISA_PR=a/b#1 ${AGY}; }`), [de('a/b', 1)]);
  // Gana el último, como en la terminal.
  assert.deepEqual(datos(`REVISA_PR=mal REVISA_PR=a/b#2 ${AGY}`), [de('a/b', 2)]);
});

test('un REVISA_PR que no vale', () => {
  for (const valor of ['$PR', '"$PR"', 'a/b#1,$PR', 'a/b#$N', 'a/b#1$N','a/b', 'a/b#0', 'a/b#07', 'a/b#12x', 'a/b#10000000', '"#12"', 'a/b#1,', 'a/b#1,,a/b#2', '"a/b#1 a/b#2"',
    'ninguno,a/b#1', 'relevo:ninguno', 'relevo:relevo:a/b#1', 'Ninguno', '', '""', 'a_b/c#1', 'a.b/c#1', 'a/b+c#1', 'x/a/b#1', 'a/b#1x']) {
    assert.deepEqual(datos(`REVISA_PR=${valor} ${AGY}`), ['mal'], valor);
  }
  assert.equal(leerPr('a/b#1,a/b#2'), null);
  assert.equal(leerPr('relevo:a/b#1'), null);
});

test('sin dato: REVISA_PR en otra parte no vale', () => {
  for (const c of [AGY, `REVISA_PR=a/b#1; ${AGY}`, `export REVISA_PR=a/b#1; ${AGY}`, `REVISA_PR=a/b#1 f() { ${AGY}; }`, `${AGY} REVISA_PR=a/b#1`,
    `revisa_pr=a/b#1 ${AGY}`, `XREVISA_PR=a/b#1 ${AGY}`, `bash -c "${AGY}" REVISA_PR=a/b#1`]) {
    assert.deepEqual(datos(c), [null], c);
  }
  assert.deepEqual(datos(`REVISA_PR=a/b#1 ${AGY} & ${AGY}`), [de('a/b', 1), null]);
});

test('la orden de dentro de bash -c usa el dato de fuera si no trae uno', () => {
  assert.deepEqual(datos(`REVISA_PR=a/b#1 bash -c "${AGY}"`), [de('a/b', 1)]);
  assert.deepEqual(datos(`REVISA_PR=a/b#1 bash -c "REVISA_PR=c/d#2 ${AGY}"`), [de('c/d', 2)]);
  assert.deepEqual(datos(`REVISA_PR=a/b#1 bash -c "bash -c '${AGY}'"`), [de('a/b', 1)]);
  assert.deepEqual(datos(`REVISA_PR=a/b#1 timeout 9 bash -c "${AGY}; REVISA_PR=x ${AGY}"`), [de('a/b', 1), 'mal']);
});

test('una entrada enorme responde en menos de un segundo', () => {
  for (const c of [`REVISA_PR=${'a/b#1,'.repeat(20000)}x ${AGY}`, `claude -p x --model sonnet ${'--tools=a '.repeat(12000)}`, `claude -p x --model sonnet --tools ${'a,'.repeat(150000)}`,
    `${'bash -c '.repeat(15000)}agy`, `${'bash '.repeat(30000)}`, `${'agy '.repeat(30000)}-p --mode accept-edits`, `${'claude '.repeat(20000)}`,
    `${'true; '.repeat(20000)}${AGY}`, `${'x'.repeat(200000)} -p`, `agy ${'-p '.repeat(40000)}`]) {
    const inicio = Date.now();
    revisores(c);
    assert.ok(Date.now() - inicio < 1000, `${c.slice(0, 40)}: ${Date.now() - inicio} ms`);
  }
});
