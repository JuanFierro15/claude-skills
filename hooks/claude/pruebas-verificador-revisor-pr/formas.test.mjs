// Verificador: qué se reconoce como revisor, el dato y el tiempo, por la entrada del gancho.

import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { CONFIG, RAIZ, antes, estado, llamadas, notas, ponerConfig, ponerEstado } from '../pruebas/entorno-tablero.mjs';

const TABLERO = { url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App'], personas: { yo: 'Miguel', ana: 'Juan' } };
const AGY = 'agy -p x --mode plan';
const preparar = () => { ponerConfig({ tableros: [TABLERO] }); ponerEstado({ prs: { 50: { enTablero: true } } }); };

const REVISORES = [
  AGY, 'agy --print "x" --mode plan', 'agy --prompt "x" --mode=plan', 'agy -p "$(cat p.md)" --model "$M" --mode plan', 'agy -p x --mode "$MODO"', 'agy -p x --mode=$MODO',
  'claude -p x --model sonnet --tools "Read,Grep,Glob"', 'claude -p x --model opus --tools Read Grep', 'claude -p x --model claude-opus-5-6 --disallowedTools "Edit" "Write" "NotebookEdit"',
  'claude -p "$(cat p.md)" --model "$MODELO" --tools "Read,Grep,Glob"', 'claude -p --model sonnet --disallowedTools "Edit" "Write" "NotebookEdit" < p.md > salida.log 2>&1',
  `node ~/.claude/herramientas/procesos/con-limite.mjs --minutos 30 --log x.log -- ${AGY}`, `timeout 100 ${AGY}`,
  `revisar() {\n  ${AGY}\n}\nrevisar`, `for m in a b; do ${AGY}; done`, `while read -r l; do ${AGY}; done < lista`, `( ${AGY} )`, `bash -c "${AGY}"`, `bash -lc '${AGY}'`,
  `sleep 1 & ${AGY}`, `if ${AGY}; then echo ok; fi`, `{ ${AGY}; }`, `X=$(${AGY})`, `case "$x" in a) ${AGY};; esac`, `agy \\\n  -p x \\\n  --mode plan`, `${AGY} | tee log`,
];
test('C1: cada forma se bloquea sin dato y pasa con ninguno', () => {
  preparar();
  for (const c of REVISORES) {
    const r = antes(c, RAIZ);
    assert.equal(r?.permissionDecision, 'deny', c);
    assert.match(r.permissionDecisionReason, /falta REVISA_PR/, c);
    const conDato = c.replace(/(node ~|timeout 100|bash -l?c|agy|claude) /, (m) => `REVISA_PR=ninguno ${m}`).replace('node ~/', 'REVISA_PR=ninguno node ~/');
    assert.equal(antes(conDato, RAIZ), null, conDato);
  }
  assert.deepEqual([llamadas(), notas()], [[], []]);
});

test('C2: lo que casi lo es no da salida', () => {
  preparar();
  for (const c of ['agy -p x --mode accept-edits', 'agy -p x', 'agy usage', 'agy -i', 'agy -i "x" --mode plan', 'claude -p x --model haiku --tools Read', 'claude -p x --tools Read',
    'claude -p x --model sonnet --tools "Read,Bash"', 'claude -p x --model sonnet --tools ""', 'claude -p x --model sonnet --disallowedTools "Edit"', 'node ciclo.mjs -p agy.json', 'magy -p x --mode plan',
    `echo "${AGY}"`, `echo '${AGY}'`, `ls # ${AGY}`, `cat <<'EOF'\n${AGY}\nEOF`, `cat > n.md <<EOF\n${AGY}\nEOF`, `grep -rn "${AGY}" .`, `git commit -m "docs: ${AGY}"`]) {
    assert.equal(antes(c, RAIZ), null, c);
  }
  assert.deepEqual(llamadas(), []);
});

test('C3: el dato que no vale se bloquea sin llamar', () => {
  preparar();
  const malos = ['$PR', 'a/b', 'a/b#0', 'a/b#07', 'a/b#12x', '#12', 'a/b#1,', 'a/b#1,,a/b#2', '"a/b#1 a/b#2"', 'ninguno,a/b#1', 'relevo:ninguno', 'relevo:relevo:a/b#1', 'Ninguno', '', '" a/b#1"', '"a/b#1\n"', 'a/b#1,relevo:a/b#2', 'relevo:', ',', 'a/b#99999999', 'a/ñ#1'];
  const comandos = [...malos.map((v) => `REVISA_PR=${v} ${AGY}`), `REVISA_PR=a/b#1; ${AGY}`, `export REVISA_PR=a/b#1; ${AGY}`, `export REVISA_PR=a/b#1 && ${AGY}`, `f() { ${AGY}; }; REVISA_PR=a/b#1 f`,
    `${AGY} REVISA_PR=a/b#1`, `REVISA_PR=ninguno ${AGY} & ${AGY}`, `${AGY} & REVISA_PR=ninguno ${AGY}`, `REVISA_PR=ninguno ${AGY}; REVISA_PR=ninguno ${AGY}; ${AGY}`];
  for (const [i, c] of comandos.entries()) {
    const r = antes(c, RAIZ);
    assert.equal(r?.permissionDecision, 'deny', c);
    assert.match(r.permissionDecisionReason, /REVISA_PR=<dueño>\/<repo>#<n> agy -p.*REVISA_PR=ninguno/, c);
    // Primero van los que traen un dato que no vale; en los demás, falta.
    const motivo = i < malos.length ? 'el REVISA_PR de la orden que lanza a agy no vale' : 'falta REVISA_PR en la orden que lanza a agy';
    assert.equal(r.permissionDecisionReason.split('. Va así:')[0], `No se corrió el comando: ${motivo}`, c);
  }
  assert.deepEqual([llamadas(), notas(), estado().prs[50]], [[], [], { enTablero: true }]);
  rmSync(CONFIG);
  for (const c of comandos) assert.equal(antes(c, RAIZ), null, c);
});

test('C18: entradas enormes por el gancho entero, en menos de un segundo', () => {
  preparar();
  const anidar = (n) => { let c = AGY; for (let i = 0; i < n; i++) c = `bash -c ${JSON.stringify(c)}`; return c; };
  const entradas = {
    'miles de PR con final malo': `REVISA_PR=${'equipo/App#50,'.repeat(9000)}x ${AGY}`,
    'miles de --tools=a': `claude -p x --model sonnet ${'--tools=a '.repeat(12000)}`,
    'bash -c anidado': `${anidar(12)} ${'x'.repeat(100000)}`,
    'bash -c en fila': `${'bash -c '.repeat(14000)}agy -p`,
    'bash -c grande dentro de otro': `bash -c "bash -c 'agy -p; ${'true; '.repeat(17000)}'"`,
    'miles de órdenes': `${'true; '.repeat(18000)}${AGY}`,
    'miles de && ': `${'true && '.repeat(14000)}${AGY}`,
    'miles de revisores': `REVISA_PR=ninguno ${AGY}; `.repeat(2700),
    'miles de subshells': `${'(true); '.repeat(15000)}${AGY}`,
    'un prompt enorme': `agy -p "${'a "x" $b '.repeat(12000)}" --mode plan`,
    'miles de sustituciones': `${'echo $(true) '.repeat(9000)}; ${AGY}`,
  };
  const lentas = [];
  for (const [nombre, c] of Object.entries(entradas)) {
    assert.ok(c.length > 100000, `${nombre} ${c.length}`);
    const t = performance.now();
    antes(c, RAIZ);
    const ms = Math.round(performance.now() - t);
    if (ms >= 1000) lentas.push(`${nombre}: ${ms} ms`);
  }
  assert.deepEqual(lentas, []);
});
