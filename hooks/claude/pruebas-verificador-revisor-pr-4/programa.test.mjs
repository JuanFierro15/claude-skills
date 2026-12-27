// Solo cuenta el programa que corre, por el gancho entero.

import test from 'node:test';
import assert from 'node:assert/strict';
import { RAIZ, antes, estado, llamadas, notas, ponerConfig, ponerEstado } from '../pruebas/entorno-tablero.mjs';

const AGY = 'agy -p x --mode plan';
const CLAUDE = 'claude -p x --model sonnet --tools Read';
const preparar = () => {
  ponerConfig({ tableros: [{ url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App'], personas: { Yo: 'Miguel' } }] });
  ponerEstado({ prs: { 50: { enTablero: true }, 51: { enTablero: true } } });
};
const FALTA = (p) => `No se corrió el comando: falta REVISA_PR en la orden que lanza a ${p}`;
const motivo = (c) => antes(c, RAIZ)?.permissionDecisionReason?.split('. Va así:')[0] ?? null;
const PS = { tool_name: 'PowerShell' };
const AVISO_PS = /en PowerShell no se anota la revisión/;
const cuentan = (casos, p = 'agy') => { preparar(); for (const c of casos) assert.equal(motivo(c), FALTA(p), c); };
const noCuentan = (casos) => {
  preparar();
  const previas = notas();
  for (const c of casos) assert.equal(antes(c, RAIZ), null, c);
  assert.deepEqual([llamadas(), estado().prs[50]], [[], { enTablero: true }]);
  // `gh pr create` guarda su propia nota: no es de los revisores.
  if (!casos.some((c) => c.includes('gh pr create'))) assert.deepEqual(notas(), previas);
};

const PALABRAS = ['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', '{', 'time', 'command', 'builtin', 'exec', 'nohup', 'env', 'sudo', 'setsid', 'winpty', 'coproc'];

test('C1: cada envoltorio, solo, con opciones, con ruta, repetido y combinado', () => {
  cuentan(PALABRAS.flatMap((e) => [`${e} ${AGY}`, `${e} -a --bb -c=1 ${AGY}`, `${e} ${e} ${AGY}`, `X=1 ${e} -a Y=2 ${AGY}`, `${e} bash -c "${AGY}"`, `${e} eval "${AGY}"`]));
  for (const a of PALABRAS) cuentan(PALABRAS.map((b) => `${a} ${b} -z ${AGY}`));
  cuentan(PALABRAS.map((e) => `${e} ${CLAUDE}`), 'claude');
});

test('C1: asignaciones, timeout, function, coproc y node', () => {
  cuentan([`X=1 ${AGY}`, `X+=1 ${AGY}`, `Y[0]=2 ${AGY}`, `X= ${AGY}`, `X="a b" Y='c d' _z=1 ${AGY}`, `X=$(date) ${AGY}`,
    `timeout 5 ${AGY}`, `timeout -k 5 -s KILL 10 ${AGY}`, `timeout --kill-after=5 --signal=9 10 ${AGY}`, `timeout --kill-after 5 --signal 9 10 ${AGY}`, `timeout --preserve-status -k 1 2 ${AGY}`, `timeout.exe 5 ${AGY}`,
    `timeout 5 X=1 ${AGY}`, `env X=1 timeout 5 nohup ${AGY}`,
    `function f { ${AGY}; }`, `function f() { ${AGY}; }`, `function f () { ${AGY}; }`, `function f { X=1 ${AGY}; }`, `coproc P { ${AGY}; }`, `coproc P { env ${AGY}; }`,
    `node a.mjs -- ${AGY}`, `node --no-warnings a.mjs -- -- node b -- ${AGY}`.replace('-- -- ', '-- '), `/usr/bin/node a -- env X=1 ${AGY}`]);
  noCuentan([`timeout ${AGY}`, 'timeout 5', 'timeout -k 5', 'timeout -s', 'function', 'function f', 'coproc', 'coproc P {', 'node', 'node --', 'env', 'env -i', 'X=1', '1X=1 agy -p x --mode plan', `X-=1 ${AGY}`]);
});

test('C1: en cualquier otra posición no cuenta', () => {
  const lanzan = [AGY, CLAUDE, `bash "${AGY}"`, `bash -c '${CLAUDE}'`, `eval "${AGY}"`, `env ${AGY}`, `node w.mjs -- ${AGY}`, `timeout 5 ${AGY}`];
  for (const p of ['echo', 'printf %s', 'cat', 'grep -e', 'git log', 'gh pr create --body', 'which', 'python x.py', 'npm run x --', 'X=1 echo', 'env echo', 'timeout 5 echo', 'node w.mjs -- echo', 'sudo -E git log', 'function f { echo', 'coproc P { echo', 'agyx', '"$V"', '--', '-p']) {
    noCuentan(lanzan.map((l) => `${p} ${l}`));
  }
});

test('C1: PowerShell', () => {
  preparar();
  for (const c of [`$x = ${AGY}`, `$x=${AGY}`, `$x= ${AGY}`, `$x =${AGY}`, `[string]$x = ${AGY}`, `$x = & ${AGY}`, `$x = & 'C:\\a b\\agy.exe' -p x --mode plan`, `$x = node w.mjs -- ${AGY}`, `$x = bash -c "${AGY}"`, `$null = ${AGY}`, `${AGY}`, `if ($a) { ${AGY} }`, `$x = $(${AGY})`, `$x = (${AGY})`]) {
    assert.match(antes(c, RAIZ, PS)?.additionalContext ?? '', AVISO_PS, c);
  }
  for (const c of [`Write-Output ${AGY}`, `$x = Write-Output ${AGY}`, `$x = "${AGY}"`, `$x ${AGY}`, `$x == ${AGY}`, '$x', '$x =', '$x = $y', '$x = $(a)', '=', `'$x' = ${AGY}`]) assert.equal(antes(c, RAIZ, PS), null, c);
});

test('C2: nombrar un revisor no da salida', () => {
  const texto = (dato) => `Aclara cómo se lanza:\n${dato}${AGY}\ny ya.`;
  noCuentan(['echo agy -p x --mode plan', 'grep -F -e bash -e "agy -p x --mode plan" hooks/README.md', 'git log -S bash --grep "agy -p x --mode plan"',
    `gh pr create --title "docs: aclarar bash/sh" --body "${texto('')}"`, `gh pr create --title "docs: aclarar bash/sh" --body "${texto('REVISA_PR=equipo/App#50 ')}"`,
    `gh pr create --title "docs: aclarar bash" --body '${texto('REVISA_PR=equipo/App#50 ')}'`, `git commit -m "bash" -m "${texto('')}"`,
    'node w.mjs agy -p x --mode plan', 'node w.mjs -- grep "agy -p x --mode plan" x', 'echo bash "agy -p x --mode plan"', 'node w.mjs bash "agy -p x --mode plan"']);
});

test('C3 y C4: el dato que cuenta es el último que hay delante', () => {
  const T = `"${AGY}"`;
  for (const c of ['CICLO_AGY=/c/bin/agy.cmd REVISA_PR=equipo/App#50 agy -p "Lee" --mode plan', `SHELL=/bin/bash REVISA_PR=equipo/App#50 bash -c ${T}`,
    `REVISA_PR=equipo/App#51 REVISA_PR=equipo/App#50 ${AGY}`, `REVISA_PR=equipo/App#51 env REVISA_PR=equipo/App#50 ${AGY}`, `REVISA_PR=equipo/App#50 command eval ${T}`, `REVISA_PR=equipo/App#50 eval ${AGY}`,
    `REVISA_PR=equipo/App#50 timeout -k 5 10 node w.mjs --minutos 30 -- ${AGY}`, `function f { REVISA_PR=equipo/App#50 ${AGY}; }`, `coproc P { REVISA_PR=equipo/App#50 ${AGY}; }`,
    `REVISA_PR=equipo/App#51 bash REVISA_PR=equipo/App#50 ${T}`, `REVISA_PR=equipo/App#50 bash -c ${T} REVISA_PR=equipo/App#51`, `REVISA_PR=equipo/App#50 agy -p"REVISA_PR=equipo/App#51" --mode plan REVISA_PR=equipo/App#51`]) {
    preparar();
    assert.equal(antes(c, RAIZ), null, c);
    assert.equal(estado().prs[50].valores?.Revisa.name, 'Miguel', c);
    assert.equal(estado().prs[51].valores, undefined, c);
  }
});

test('C4: terminales con ruta o .exe, y cada palabra que las sigue', () => {
  for (const t of ['bash', 'sh', 'zsh', 'dash', '/bin/bash', 'bash.exe', '"C:\\a b\\sh.exe"', 'BASH']) cuentan([`${t} "${AGY}"`, `${t} a "${AGY}" b`, `${t} -c a b "${AGY}"`, `env ${t} -lc "${AGY}"`]);
  noCuentan([`fish -c "${AGY}"`, `bashx -c "${AGY}"`, `bash ${AGY}`]);
});

test('C5: el -p pegado y los modelos', () => {
  cuentan(['agy -p"Lee encargo.md" --mode plan', "agy -p'Lee encargo.md' --mode plan", 'agy -pLee --mode plan', 'agy --mode plan -p"Lee"', 'agy -p"a=b" --mode=plan']);
  cuentan(['claude -p"Lee encargo.md" --model sonnet --tools Read', 'claude --tools Read --model sonnet -p"Lee"',
    ...['sonnet', 'opus', 'sonnet[1m]', 'opus[1m]', 'Sonnet', 'OPUS', 'Claude-Opus-5-6', 'claude-sonnet-5-6', "'opus[1m]'", 'claude-opus-5-6[1m]'].flatMap((m) => [`claude -p x --model ${m} --tools Read`, `claude -p x --model=${m} --tools Read`])], 'claude');
  noCuentan([...['opusplan', 'sonnet[2m]', 'sonnet[1m]x', 'haiku[1m]', 'xsonnet[1m]', 'sonnet[1m', 'sonnet1m]', 'sonnet[]', 'haiku'].map((m) => `claude -p x --model ${m} --tools Read`),
    'claude --print-algo x --model sonnet --tools Read', 'agy --print-algo x --mode plan', 'claude --permission-mode plan --model sonnet --tools Read', 'agy --permission-mode x --mode plan', 'claude --prompt=x --model sonnet --tools Read', 'claude -P x --model sonnet --tools Read', 'claude x-p --model sonnet --tools Read']);
});

test('C6: las formas reales', () => {
  for (const L of [AGY, `node "$L" --minutos 30 --log "$S/a.log" -- ${AGY}`, `REVISA_PR=mal node "$L" -- ${AGY}`, `bash -c "${AGY}"`, `timeout 600 ${AGY} > "$S/x.json" 2>&1`]) {
    const M = L.includes('=mal') ? 'No se corrió el comando: el REVISA_PR de la orden que lanza a agy no vale' : FALTA('agy');
    preparar();
    for (const c of [L, `( ${L} ) &`, `(cd x && ${L}) & wait`, `f() { ${L}; }; f`, `f () {\n  ${L}\n}\nf`, `function f { ${L}; }`, `function f() { ${L}; }`, `function f\n{\n${L}\n}`, `for n in 1 2; do ${L}; done`, `for n in 1 2\ndo\n${L} &\ndone\nwait`,
      `while read -r x; do ${L}; done < a`, `until ${L}; do sleep 1; done`, `if true; then ${L}; fi`, `if ! ${L}; then echo mal; fi`, `if a; then b; elif c; then d; else ${L}; fi`, `case x in a) ${L};; esac`, `case "$1" in\n  a) echo;;\n  b|c)\n    ${L}\n    ;;\nesac`,
      `r=$(${L})`, `echo "$(${L})"`, `echo \`${L}\``, `{ ${L}; } 2>&1 | tee a`, `cat a | ${L}`, `diff <(${L}) b`, `L="$HOME/x.mjs"; ${L}`, `[ -f a ] && ${L} || true`]) {
      if (L.includes('"') && c.startsWith('echo "$(')) { assert.equal(motivo(c), M, c); continue; }
      assert.equal(motivo(c), M, c);
    }
  }
});

test('C7: entradas enormes por el gancho entero', () => {
  preparar();
  for (const [c, espera] of [...[`${'node -- '.repeat(15000)}`, `${'timeout -k '.repeat(12000)}`, `${'timeout '.repeat(15000)}`, `${'env '.repeat(30000)}`, `${'env -i '.repeat(20000)}`, `${'X=1 '.repeat(30000)}`, `${'Y[0]=2 '.repeat(20000)}`, `Y[${'['.repeat(120000)} `,
    `${'function f '.repeat(12000)}`, `${'coproc x { '.repeat(12000)}`, `${'coproc '.repeat(15000)}`, `node ${'a '.repeat(60000)}`, `env ${'-a '.repeat(40000)}`, `timeout ${'-k '.repeat(40000)}`, `REVISA_PR=${'a/b#1,'.repeat(18000)} `, `${'REVISA_PR=a/b#1 '.repeat(8000)}`, `${'$x '.repeat(40000)}`,
    `${'a/'.repeat(60000)}b `, `bash ${'node -- '.repeat(15000)}`, `bash ${'"env env env" '.repeat(9000)}`, `eval ${'eval '.repeat(25000)}`, `eval bash ${'"node --" '.repeat(12000)}`, `${'if true; then '.repeat(8000)}`, `${'f() { '.repeat(17000)}`].map((x) => [`${x}true agy -p x`, null]),
    [`${'node -- '.repeat(15000)}${AGY}`, FALTA('agy')], [`${'X=1 '.repeat(30000)}${AGY}`, FALTA('agy')], [`agy ${'-pabc '.repeat(20000)}--mode plan`, FALTA('agy')]]) {
    assert.ok(c.length > 90000, `${c.length} ${c.slice(0, 30)}`);
    for (const extra of [{}, PS]) {
      const inicio = Date.now();
      const r = antes(c, RAIZ, extra);
      const ms = Date.now() - inicio;
      if (extra !== PS) assert.equal(r?.permissionDecisionReason?.split('. Va así:')[0] ?? null, espera, c.slice(0, 40));
      assert.ok(ms < 1000, `${c.slice(0, 40)}: ${ms} ms`);
    }
  }
});

test('C8: lo que no se puede leer no rompe nada y lo demás se ve', () => {
  noCuentan(['$AGY -p x --mode plan', '"$DIR/agy" -p x --mode plan', '$(which agy) -p x --mode plan', '${AGY:-agy} -p x --mode plan', '`which agy` -p x --mode plan', '""', '"" agy -p x --mode plan', 'env "$X"', 'timeout "$T"', 'node "$L" --', 'coproc "$X" {', 'function "$X"', 'timeout "$A" "$B"']);
  cuentan(['$AGY -p x', '"$DIR/agy" -p x --mode plan', '"$X"', '$(a)', '"'.repeat(2)].flatMap((m) => [`${m}; ${AGY}`, `${AGY}; ${m}`, `${m} && ${AGY} || ${m}`, `${m} | ${AGY}`, `${m}\n${AGY}\n${m}`]));
});
