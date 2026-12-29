import test from 'node:test';
import assert from 'node:assert/strict';
import { leerPr, revisores } from './revisores.mjs';
import { RAIZ, antes, ponerConfig } from '../pruebas/entorno-tablero.mjs';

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
  for (const c of [`node /x/con-limite.mjs --minutos 30 --log x -- ${AGY}`, `node /x/con-limite.mjs --turno gemini --minutos 30 -- ${AGY}`, `timeout 100 ${AGY}`, `env A=1 ${AGY}`, `f() { ${AGY}; }`, `for n in 1 2; do ${AGY}; done`,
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
    `echo -c "${AGY}"`, 'bash -c "$ORDEN"', 'bash -c']) {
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

test('el texto de bash -c se mira aunque lleve variables o sustituciones', () => {
  for (const c of [`bash -c "agy -p 'Lee e.md' --mode plan > $SALIDA"`, `bash -c "agy -p '$(cat p.md)' --mode plan"`, 'bash -c "cd $HOME/r && agy -p x --mode plan"',
    `bash -c "agy -p x --mode '$MODO'"`, 'bash -c "agy -p x --mode=$MODO"', `bash -c "${AGY} $X"`]) {
    assert.deepEqual(programas(c), ['agy'], c);
  }
  assert.deepEqual(datos(`bash -c "REVISA_PR=a/b#1 ${AGY} > $S"`), [de('a/b', 1)]);
  assert.deepEqual(datos(`bash -c "REVISA_PR=$PR ${AGY}"`), ['mal']);
  assert.deepEqual(datos(`bash -c "REVISA_PR=a/b#1$N ${AGY}"`), ['mal']);
  for (const c of ['bash -c "$AGY -p x --mode plan"', 'bash -c "$DIR/agy -p x --mode plan"', `bash -c "echo '${AGY}' > $S"`, 'bash -c "agy -p x --mode accept-edits > $S"']) {
    assert.deepEqual(revisores(c), [], c);
  }
});

test('las opciones que van junto a -c y después de él', () => {
  for (const c of [`bash -ce '${AGY}'`, `bash -lce '${AGY}'`, `bash -c -e '${AGY}'`, `bash -c +e '${AGY}'`, `bash -co pipefail '${AGY}'`, `bash -oc pipefail '${AGY}'`,
    `bash -coO pipefail extglob '${AGY}'`, `bash -c -o pipefail '${AGY}'`, `bash -c -O extglob '${AGY}'`, `bash -c +o posix '${AGY}'`, `bash -c -e -- '${AGY}'`, `bash -c -- '-x; ${AGY}'`,
    `bash -co '${AGY}'`, `bash -c -o '${AGY}'`, `bash script.sh -c '${AGY}'`, `bash -x script.sh -c '${AGY}'`, `bash -- -c '${AGY}'`, `bash -- '${AGY}'`, `bash -c.x '${AGY}'`, `bash -c=x '${AGY}'`, `bash - -c '${AGY}'`, `bash -o -c '${AGY}'`, `bash --rcfile -c '${AGY}'`, `bash --init-file -c '${AGY}'`, `bash +c '${AGY}'`]) {
    assert.deepEqual(programas(c), ['agy'], c);
  }
  for (const c of ['bash -c -e', 'bash -c --']) assert.deepEqual(revisores(c), [], c);
});

test('eval se lee uniendo sus argumentos y usa el dato de fuera', () => {
  for (const c of [`eval "${AGY}"`, `eval ${AGY}`, 'eval agy "-p x" "--mode plan"', `eval "agy -p '$(cat p.md)' --mode plan"`, 'eval agy -p x --mode "$MODO"',
    `bash -c "eval '${AGY}'"`, `X=1 eval "${AGY}"`, `X+=1 Y[0]=2 eval "${AGY}"`]) {
    assert.deepEqual(programas(c), ['agy'], c);
  }
  assert.deepEqual(programas(`eval "${AGY}; ${CLAUDE}"`), ['agy', 'claude']);
  assert.deepEqual(datos(`REVISA_PR=a/b#1 eval "${AGY}"`), [de('a/b', 1)]);
  assert.deepEqual(datos(`REVISA_PR=a/b#1 eval "REVISA_PR=c/d#2 ${AGY}"`), [de('c/d', 2)]);
  assert.deepEqual(datos(`REVISA_PR=a/b#1 eval ${AGY}`), [de('a/b', 1)]);
  for (const c of ['eval "$ORDEN"', 'eval', `echo eval "${AGY}"`, `git commit -m "eval ${AGY}"`, `$X eval "${AGY}"`]) assert.deepEqual(revisores(c), [], c);
});

test('eval se mira hasta 3 niveles', () => {
  const envolver = (veces) => Array.from({ length: veces }).reduce((c) => `eval "${c.replace(/[\\"]/g, '\\$&')}"`, AGY);
  assert.deepEqual(programas(envolver(3)), ['agy']);
  assert.deepEqual(programas(envolver(4)), []);
  // El cuarto nivel no se mira.
  assert.deepEqual(programas(`eval eval eval eval ${AGY}`), []);
});

test('un guion o un más solos, y las opciones largas, no son el texto de -c', () => {
  for (const c of [`bash -c - '${AGY}'`, `sh -c - '${AGY}'`, `bash -c - '-x; ${AGY}'`, `bash -c + '${AGY}'`, `zsh -c --no-rcs '${AGY}'`]) {
    assert.deepEqual(programas(c), ['agy'], c);
  }
});

test('el texto que sigue a una terminal se mira aunque no haya un -c', () => {
  for (const c of [`bash -x '${AGY}'`, `bash -x.c '${AGY}'`, `bash --norc "${AGY}"`, `bash -col "${AGY}"`, `bash guion.sh "${AGY}"`]) assert.deepEqual(programas(c), ['agy'], c);
});

test('el valor pegado a -p puede no leerse', () => {
  for (const c of ['agy -p"$(cat p.md)" --mode plan', 'agy -p$X --mode plan']) assert.deepEqual(programas(c), ['agy'], c);
});

test('delante de eval solo cuentan asignaciones que Bash acepta', () => {
  for (const c of [`x=1 eval "${AGY}"`, `_X=1 eval "${AGY}"`]) assert.deepEqual(programas(c), ['agy'], c);
  for (const c of [`1X=2 eval "${AGY}"`, `Y[0]z[1]=2 eval "${AGY}"`]) assert.deepEqual(revisores(c), [], c);
});

test('una terminal se ve con cualquier opción o palabra antes del texto', () => {
  for (const c of [`SHELL=/bin/bash bash -c "${AGY}"`, `env SHELL=/bin/bash bash -c '${AGY}'`, `bash --$OPCION -c "${AGY}"`, `bash -c -"$OPCION" '${AGY}'`, `zsh -3 -c "${AGY}"`,
    `zsh -opipefail -c '${AGY}'`, `zsh -ono_rcs -c '${AGY}'`, `sh -oerrexit -c '${AGY}'`, `zsh -orcs script.sh '${AGY}'`, `sh -oxtrace script.sh '${AGY}'`,
    `bash --rcfile ~/.bashrc -c '${AGY}'`, `bash --init-file ~/.bashrc -c '${AGY}'`]) {
    assert.deepEqual(programas(c), ['agy'], c);
  }
});

test('el dato de cada texto es el último REVISA_PR que tiene delante', () => {
  for (const c of [`REVISA_PR=a/b#1 SHELL=/bin/bash bash -c "${AGY}"`, `SHELL=/bin/bash REVISA_PR=a/b#1 bash -c "${AGY}"`, `env REVISA_PR=a/b#1 SHELL=/bin/sh bash -c "${AGY}"`,
    `env SHELL=/bin/sh REVISA_PR=a/b#1 bash -c "${AGY}"`, `REVISA_PR=a/b#1 SHELL=/bin/bash bash -c "${AGY}" REVISA_PR=c/d#2`]) {
    assert.deepEqual(datos(c), [de('a/b', 1)], c);
  }
  assert.deepEqual(datos(`REVISA_PR=a/b#1 SHELL=/bin/bash REVISA_PR=c/d#2 bash -c "${AGY}"`), [de('c/d', 2)]);
  assert.deepEqual(datos(`REVISA_PR=a/b#1 SHELL=/bin/bash bash -c "REVISA_PR=c/d#2 ${AGY}"`), [de('c/d', 2)]);
  assert.deepEqual(datos(`SHELL=/bin/bash bash -c "${AGY}" REVISA_PR=a/b#1`), [null]);
  assert.deepEqual(datos(`SHELL=/bin/bash REVISA_PR=$PR bash -c "${AGY}"`), ['mal']);
  assert.deepEqual(datos(`bash -c "${AGY}" REVISA_PR=a/b#1 "${AGY}"`), [null, de('a/b', 1)]);
  // Lo que un texto trae dentro no es el dato de ese texto visto desde fuera.
  assert.deepEqual(datos(`bash -c "REVISA_PR=a/b#1 true; ${AGY}"`), [null]);
  // Un texto que empieza por su REVISA_PR no tapa el dato de delante a los demás.
  assert.deepEqual(datos(`REVISA_PR=ninguno bash dos.sh "REVISA_PR=ninguno ${AGY}" "${AGY}"`), [{ relevo: false, prs: [] }, { relevo: false, prs: [] }]);
  assert.deepEqual(datos(`REVISA_PR=a/b#1 bash -c "REVISA_PR=c/d#2 ${AGY}" "${CLAUDE}"`), [de('c/d', 2), de('a/b', 1)]);
});

test('una terminal cuyas palabras no lanzan un revisor no cuenta', () => {
  for (const c of ['bash script.sh "hola mundo"', `bash -c "echo '${AGY}'"`, 'bash script.sh "agy -p x --mode accept-edits"']) assert.deepEqual(revisores(c), [], c);
});

test('muchas palabras detrás de una terminal responden en menos de un segundo', () => {
  for (const [c, esperados] of [[`bash ${'"a b" '.repeat(40000)}"${AGY}"`, ['agy']], [`bash ${'REVISA_PR=a/b#1 "a b" '.repeat(10000)}`, []]]) {
    const inicio = Date.now();
    assert.deepEqual(programas(c), esperados);
    assert.ok(Date.now() - inicio < 1000, `${c.slice(0, 40)}: ${Date.now() - inicio} ms`);
  }
});

const cuentan = (casos, programa = 'agy', opciones) => {
  for (const c of casos) assert.deepEqual(programas(c, opciones), [programa], c);
};
const noCuentan = (casos, opciones) => {
  for (const c of casos) assert.deepEqual(revisores(c, opciones), [], c);
};

test('C1: detrás de asignaciones y de cada envoltorio', () => {
  cuentan([`X=1 ${AGY}`, `X+=1 ${AGY}`, `X[0]+=1 ${AGY}`, `Y[0]=2 ${AGY}`, `Y[$i]=2 ${AGY}`, `X=$Y ${AGY}`,
    ...['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', '{', 'time', 'command', 'builtin', 'exec', 'nohup', 'env', 'sudo', 'setsid', 'winpty', 'coproc'].map((e) => `${e} ${AGY}`),
    `/usr/bin/env ${AGY}`, `env -i ${AGY}`, `env -- ${AGY}`, `env - A=1 ${AGY}`, `sudo -E -H ${AGY}`, `time -p ${AGY}`, `command -- ${AGY}`, `setsid -f ${AGY}`, `env -$X ${AGY}`,
    `command env X=1 nohup ${AGY}`, `command eval "${AGY}"`, `env bash -c "${AGY}"`]);
});

test('C1: timeout con sus opciones y su duración', () => {
  cuentan([`timeout 100 ${AGY}`, `/usr/bin/timeout 5m ${AGY}`, `timeout -k 5 10 ${AGY}`, `timeout -s KILL 10 ${AGY}`, `timeout --kill-after 5 10 ${AGY}`, `timeout --signal TERM 10 ${AGY}`,
    `timeout --signal=TERM 10 ${AGY}`, `timeout -k5 10 ${AGY}`, `timeout --foreground -v 10 ${AGY}`, `timeout -- 10 ${AGY}`, `timeout "$T" ${AGY}`, `timeout 9 env timeout 8 ${AGY}`]);
  // El valor pegado puede no leerse, y solo la opción entera lleva el valor suelto.
  cuentan([`timeout -k"$K" 10 ${AGY}`, `timeout -s$S 10 ${AGY}`, `timeout --x-k 10 ${AGY}`]);
  noCuentan(['timeout', 'timeout -k', `timeout ${AGY}`]);
});

test('C1: function y coproc con nombre se saltan enteros', () => {
  cuentan([`function f { ${AGY}; }`, `function f() { ${AGY}; }`, `function f\n{ ${AGY}; }`, `function f ${AGY}`, `coproc P { ${AGY}; }`, `coproc ${AGY}`, `coproc { ${AGY}; }`]);
  noCuentan(['function agy -p x --mode plan', 'coproc agy { -p x --mode plan', `echo x { ${AGY}`, 'coproc', 'coproc a']);
});

test('C1: con node, el programa va después del primer --', () => {
  cuentan([`node w.mjs -- ${AGY}`, `node -- ${AGY}`, `"C:\\Program Files\\nodejs\\node.exe" w.mjs -- ${AGY}`, `node "$L" --minutos 30 -- ${AGY}`, `node a.mjs -- node b.mjs -- ${AGY}`, `node w.mjs -- timeout 9 ${AGY}`]);
  noCuentan([`node ${AGY}`, `node w.mjs ${AGY}`, 'node w.mjs --', `node w.mjs -- grep -- ${AGY}`, `node w.mjs -- node ${AGY}`]);
});

test('C1: en PowerShell, asignar a una variable deja ver el programa', () => {
  const ps = { ps: true };
  cuentan([`$x = ${AGY}`, `$x=${AGY}`, `$x= ${AGY}`, `$x =${AGY}`, `[string]$x = ${AGY}`, `[System.String]$x=${AGY}`, `[string[]]$x = ${AGY}`, `$env:SALIDA = ${AGY}`], 'agy', ps);
  noCuentan(['$x', '$x =', `= ${AGY}`, `$x x${AGY}`, `a$x = ${AGY}`, `[a]b$x = ${AGY}`, `[]$x = ${AGY}`, `$x = echo ${AGY}`, `$x = "${AGY}"`], ps);
  // En Bash no es una asignación.
  noCuentan([`$x = ${AGY}`]);
});

test('C1: en cualquier otra posición no cuenta', () => {
  noCuentan(['x agy', 'x claude', 'x bash', 'x eval', 'x env', 'x timeout 5', 'x node w.mjs --', 'fi', 'export'].map((antesDe) => `${antesDe} ${antesDe.startsWith('x bash') ? `"${AGY}"` : AGY}`));
  noCuentan([`./eval "${AGY}"`, 'constructor -p x --mode plan', `echo ${CLAUDE}`]);
});

test('C2: nombrar un revisor no es lanzarlo', () => {
  noCuentan([`echo ${AGY}`, `grep -F -e bash -e "${AGY}" hooks/README.md`, `git log -S bash --grep "${AGY}"`, `gh pr create --title "docs: aclarar bash/sh" --body "Ejemplo:\n${AGY}"`,
    `gh pr create --title "docs: aclarar bash/sh" --body "Ejemplo:\nREVISA_PR=equipo/App#50 ${AGY}"`, `node w.mjs ${AGY}`, `node w.mjs -- grep "${AGY}" x`, `echo bash "${AGY}"`]);
});

test('C3: otras asignaciones delante no tapan el PR', () => {
  assert.deepEqual(datos('CICLO_AGY=/c/bin/agy.cmd REVISA_PR=equipo/App#50 agy -p "Lee" --mode plan'), [de('equipo/App', 50)]);
  assert.deepEqual(datos(`SHELL=/bin/bash REVISA_PR=equipo/App#50 bash -c "${AGY}"`), [de('equipo/App', 50)]);
  assert.deepEqual(datos(`env -i REVISA_PR=a/b#1 ${AGY}`), [de('a/b', 1)]);
  assert.deepEqual(datos(`REVISA_PR=a/b#1 command eval "${AGY}"`), [de('a/b', 1)]);
  assert.deepEqual(datos(`node w.mjs REVISA_PR=a/b#1 -- ${AGY}`), [de('a/b', 1)]);
});

test('C4: el -- de eval no es el programa', () => {
  cuentan([`eval -- "${AGY}"`, `eval -- ${AGY}`]);
});

test('C5: el texto pegado a -p y los modelos', () => {
  cuentan(['agy -p"Lee encargo.md" --mode plan', 'agy -p"a=b" --mode plan', 'agy -p"Lee $X" --mode plan', 'agy -p"\nLee" --mode plan']);
  cuentan(['claude -p"Lee encargo.md" --model sonnet --tools Read',
    ...['sonnet[1m]', 'opus[1m]', '"sonnet[1M]"', 'Sonnet', 'OPUS', 'Claude-Opus-5-6'].map((m) => `claude -p x --model ${m} --tools Read`)], 'claude');
  noCuentan([...['opusplan', 'sonnet[2m]', 'sonnet[1m]x', 'haiku[1m]', 'sonnet1m', 'x-claude-opus-5'].map((m) => `claude -p x --model ${m} --tools Read`),
    'claude --print-algo --model sonnet --tools Read', 'claude --permission-mode auto --model sonnet --tools Read', 'claude --prompt=x --model sonnet --tools Read']);
});

test('C8: un programa en una variable no cuenta y las demás órdenes se ven', () => {
  noCuentan(['$AGY -p x --mode plan', '"$DIR/agy" -p x --mode plan', `$E ${AGY}`]);
  cuentan([`$AGY -p x --mode plan; ${AGY}`, `"$DIR/agy" -p x --mode plan && ${AGY}`]);
});

// Por el gancho entero.
const falta = (comando) => {
  ponerConfig({ tableros: [{ url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App'], personas: { Yo: 'Miguel' } }] });
  return antes(comando, RAIZ)?.permissionDecisionReason.split('. Va así:')[0] ?? null;
};
const FALTA = 'No se corrió el comando: falta REVISA_PR en la orden que lanza a agy';

test('C6: las formas reales se siguen viendo', () => {
  for (const c of [`node "$L" --minutos 30 -- ${AGY}`, `( cd x && node "$L" -- ${AGY} ) &`, `f() { ${AGY}; }`, `function f { ${AGY}; }`, `function f() { ${AGY}; }`,
    `for n in 1 2; do node "$L" -- ${AGY}; done`, `if true; then ${AGY}; fi`, `case x in a) ${AGY};; esac`, `echo "$(${AGY})"`, `r=$(${AGY})`, `bash -c "${AGY}"`]) {
    assert.equal(falta(c), FALTA, c);
  }
  assert.equal(falta(`echo ${AGY}; true`), null);
});

test('C7: más de 100.000 caracteres responden en menos de un segundo por el gancho entero', () => {
  for (const c of [`${'node -- '.repeat(15000)}true`, `${'timeout -k '.repeat(10000)}true`, `${'env '.repeat(30000)}true`, `${'X=1 '.repeat(30000)}true`, `${'coproc x { '.repeat(10000)}true`, `${'node '.repeat(25000)}x`]) {
    const comando = `${c} agy -p`;
    assert.ok(comando.length > 100000, comando.slice(0, 40));
    const inicio = Date.now();
    assert.equal(falta(comando), null);
    assert.ok(Date.now() - inicio < 1000, `${comando.slice(0, 40)}: ${Date.now() - inicio} ms`);
  }
});

test('lo que no se ve: límites aceptados', () => {
  noCuentan([`xargs -n1 bash -c '${AGY}'`, `find . -exec ${AGY} ;`, `ssh host ${AGY}`, `env -u X ${AGY}`, `sudo -u y ${AGY}`, `exec -a z ${AGY}`, `echo "${AGY}" | bash`]);
});
