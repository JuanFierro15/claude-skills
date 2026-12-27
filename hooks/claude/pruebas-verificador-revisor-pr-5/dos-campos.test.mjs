// Los dos campos de la revisión o ninguno, y todo apagado sin «personas».

import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { cerrarRevision, procesar } from '../tablero.mjs';
import { revisores } from '../lib/revisores.mjs';
import { CONFIG, ENV, RAIZ, antes, despues, esperadas, estado, ghFalso, leer, llamadas, ponerConfig, ponerEstado, tocar } from '../pruebas/entorno-tablero.mjs';

const TABLERO = { url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App', 'equipo/web'], personas: { yo: 'Miguel', ana: 'Juan' } };
const AGY = 'agy -p x --mode plan';
const enCurso = (quien, updatedAt = new Date().toISOString()) => ({ enTablero: true, valores: { ...(quien && { Revisa: { name: quien, updatedAt } }), 'Estado revisión': { name: 'En curso', updatedAt } } });
const vacia = { enTablero: true };
const lanzar = (dato) => antes(`REVISA_PR=${dato} ${AGY}`, RAIZ);
const queda = (n) => Object.fromEntries(Object.entries(estado().prs[n].valores ?? {}).map(([c, v]) => [c, v.name]));
const mutaciones = () => llamadas().filter((q) => q.startsWith('mutation'));
const ESTADOS = ['En curso', 'Aprobado'];

test('C1: cada cosa que falta deja los tres PR, con y sin tarjeta, sin ninguna mutación y con un solo aviso', () => {
  for (const [campos, yo, motivo] of [
    [undefined, 'luis', '«luis» no está en «personas» de tablero.json'],
    [{ 'Estado revisión': ESTADOS }, 'yo', 'el tablero no tiene el campo «Revisa»'],
    [{ Revisa: 'texto', 'Estado revisión': ESTADOS }, 'yo', 'el tablero no tiene el campo «Revisa»'],
    [{ Revisa: ['Juan'], 'Estado revisión': ESTADOS }, 'yo', '«Revisa» no tiene la opción «Miguel»'],
    [{ Revisa: [], 'Estado revisión': ESTADOS }, 'yo', '«Revisa» no tiene la opción «Miguel»'],
    [{ Revisa: ['Miguel'] }, 'yo', 'el tablero no tiene el campo «Estado revisión»'],
    [{ Revisa: ['Miguel'], 'Estado revisión': 'texto' }, 'yo', 'el tablero no tiene el campo «Estado revisión»'],
    [{ Revisa: ['Miguel'], 'Estado revisión': ['Aprobado'] }, 'yo', '«Estado revisión» no tiene la opción «En curso»'],
  ]) {
    ponerConfig({ tableros: [TABLERO] });
    ponerEstado({ campos, yo, prs: { 50: vacia, 51: {}, 60: { repo: 'equipo/web' } } });
    const r = lanzar('equipo/App#50,equipo/App#51,equipo/web#60');
    assert.equal(r.permissionDecision, undefined);
    assert.equal(r.additionalContext, `Tablero: no se anotó la revisión de equipo/App#50, equipo/App#51, equipo/web#60: ${motivo}. El comando sigue.`);
    assert.deepEqual([mutaciones(), queda(50), estado().prs[51].enTablero, estado().prs[60].enTablero], [[], {}, undefined, undefined]);
  }
});

test('C2: bloquea aunque falte una opción, también si el ocupado es el último PR', () => {
  for (const campos of [{ Revisa: ['Juan'], 'Estado revisión': ESTADOS }, { Revisa: ['Miguel', 'Juan'], 'Estado revisión': ['Aprobado'] }]) {
    ponerConfig({ tableros: [TABLERO] });
    ponerEstado({ campos, prs: { 50: vacia, 51: {}, 60: { ...enCurso('Juan'), repo: 'equipo/web' } } });
    const r = lanzar('equipo/App#50,equipo/App#51,equipo/web#60');
    assert.equal(r.permissionDecision, 'deny');
    assert.match(r.permissionDecisionReason, /Juan tiene la revisión de equipo\/web#60/);
    assert.deepEqual(mutaciones(), []);
  }
});

test('C2: un solo aviso por PR cuando no se sabe quién lanza, falta «Revisa» o ya es propia', () => {
  for (const [extra, quien, texto] of [
    [{ yo: 'luis' }, 'Juan', /^Tablero: no se pudo comprobar si la revisión de equipo\/App#50, .*«luis» no está en «personas»/],
    [{ campos: { 'Estado revisión': ESTADOS } }, null, /^Tablero: no se pudo comprobar si la revisión de equipo\/App#50, .*no tiene el campo «Revisa»/],
    [{ campos: { Revisa: ['Miguel'], 'Estado revisión': ['Aprobado'] } }, 'Miguel', /^Tablero: ya tienes la revisión de equipo\/App#50 /],
  ]) {
    ponerConfig({ tableros: [TABLERO] });
    ponerEstado({ ...extra, prs: { 50: enCurso(quien) } });
    const r = lanzar('equipo/App#50');
    assert.equal(r.permissionDecision, undefined);
    assert.equal(r.additionalContext.split('\n').length, 1, r.additionalContext);
    assert.match(r.additionalContext, texto);
    assert.deepEqual(mutaciones(), []);
  }
});

test('C3 y C5: activar «personas» entre dos lanzamientos', () => {
  ponerConfig({ tableros: [{ ...TABLERO, personas: undefined }] });
  ponerEstado({ prs: { 50: {} } });
  assert.equal(lanzar('equipo/App#50'), null);
  ponerConfig({ tableros: [{ ...TABLERO, personas: {} }] });
  assert.match(lanzar('equipo/App#50').additionalContext, /«yo» no está en «personas»/);
  assert.deepEqual([mutaciones(), estado().prs[50].enTablero], [[], undefined]);
  ponerConfig({ tableros: [TABLERO] });
  assert.equal(lanzar('equipo/App#50'), null);
  assert.deepEqual(queda(50), { Revisa: 'Miguel', 'Estado revisión': 'En curso' });
  // Quitar la opción después de marcarla: otra persona sigue bloqueada.
  tocar((e) => { e.yo = 'ana'; e.campos = { Revisa: ['Miguel'], 'Estado revisión': ESTADOS }; });
  assert.equal(lanzar('equipo/App#50').permissionDecision, 'deny');
});

test('C5: sin «personas», --revision sigue diciendo por qué no anota', () => {
  ponerConfig({ tableros: [{ ...TABLERO, personas: undefined }] });
  ponerEstado({ prs: { 50: enCurso('Miguel') } });
  const r = cerrarRevision(['aprobado', 'equipo/App#50'], ENV, ghFalso);
  assert.deepEqual(r, { codigo: 1, lineas: ['Tablero: no se anotó equipo/App#50: no se pudo comprobar si la revisión es tuya (tablero.json no tiene «personas»); «Revisa» dice Miguel.'] });
});

test('C5: un PR en cada tablero en el mismo comando: solo el activo toca su tarjeta', () => {
  ponerConfig({ tableros: [{ ...TABLERO, repos: ['equipo/web'], personas: undefined }, { ...TABLERO, repos: ['equipo/App'], url: 'https://github.com/users/Equipo/projects/2' }] });
  ponerEstado({ prs: { 50: {}, 60: {} } });
  antes('gh pr create --fill', RAIZ);
  const r = despues('', RAIZ, 'https://github.com/Equipo/web/pull/60\nhttps://github.com/Equipo/app/pull/50\n');
  assert.equal(r, null);
  assert.deepEqual([estado().prs[60].enTablero, estado().prs[50].columna, esperadas().length], [undefined, 'En revisión', 1]);
});

// Lo primero tarda `previo`; devuelve las esperas y los límites que recibe gh después.
function reponer(t, previo) {
  let reloj = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => reloj);
  ponerConfig({ tableros: [TABLERO] });
  ponerEstado({ prs: { 50: {} } });
  antes('gh pr create --fill', RAIZ);
  const limites = [], esperas = [];
  const gh = (cuerpo, env, limite) => {
    if (esperas.length) limites.push(limite);
    else if (cuerpo.includes('fieldId:$f')) reloj += previo;
    return ghFalso(cuerpo);
  };
  const esperar = (ms) => { esperas.push(ms); reloj += ms; tocar((e) => { e.prs[50].columna = 'Planteado'; }); };
  const r = leer(procesar({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_response: { stdout: 'https://github.com/Equipo/app/pull/50\n' } }, ENV, gh, esperar));
  t.mock.restoreAll();
  return [r?.additionalContext ?? null, esperas, limites, estado().prs[50].columna];
}

test('C6: los límites a cada lado, con el reloj simulado', (t) => {
  assert.deepEqual(reponer(t, 17999), [null, [10000], [10000, 10000], 'En revisión']);
  assert.deepEqual(reponer(t, 18001), [null, [10000], [9999, 9999], 'En revisión']);
  assert.deepEqual(reponer(t, 24000), [null, [10000], [4000, 4000], 'En revisión']);
  assert.deepEqual(reponer(t, 25999), [null, [10000], [2001, 2001], 'En revisión']);
  assert.deepEqual(reponer(t, 26000), [null, [10000], [2000, 2000], 'En revisión']);
  const [texto, esperas, limites] = reponer(t, 26001);
  assert.match(texto, /Quedó sin hacer: tarjeta del PR #50 \(segunda lectura\): no quedaba tiempo/);
  assert.deepEqual([esperas, limites], [[], []]);
});

// Un generador fijo, para que un fallo se pueda repetir.
function azar(semilla) {
  let s = semilla;
  return (n) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return Math.floor((s / 2 ** 32) * n); };
}

test('C9: todo comando con un revisor pasa el filtro, escrito con cualquier mezcla de comillas y escapes', () => {
  ponerConfig({ tableros: [TABLERO] });
  const al = azar(20261226);
  const elegir = (l) => l[al(l.length)];
  for (const ps of [false, true]) {
    const e = ps ? '`' : '\\';
    const ruido = (c) => elegir([c, c, c, e + c, `"${c}"`, `'${c}'`, `""${c}`, `''${c}`, `${e}\n${c}`, `${e}\r\n${c}`, ...(ps ? [] : [`$'${c}'`, `$'\\${c}'`, `"${e}\n${c}"`])]);
    const ensuciar = (t) => [...t].map(ruido).join('');
    let vistos = 0;
    for (let i = 0; i < 4000; i++) {
      const nombre = elegir(['agy', 'AGY', 'agy.exe', 'claude', 'Claude.cmd', '/usr/bin/agy']);
      const cola = /agy/i.test(nombre) ? [elegir(['-p', '--print', '--prompt', '--print=x']), '--mode', 'plan'] : [elegir(['-p', '--print']), '--model', 'opus', '--tools', 'Read'];
      let c = [nombre, ...cola].map(ensuciar).join(' ');
      if (!ps && al(3) === 0) c = elegir([`bash -c '${c.replaceAll("'", "'\\''")}'`, `eval '${c.replaceAll("'", "'\\''")}'`, `(${c})`, `x=$(${c})`]);
      if (!revisores(c, { ps }).length) continue;
      vistos++;
      const r = antes(c, RAIZ, { tool_name: ps ? 'PowerShell' : 'Bash' });
      if (ps) assert.match(r?.additionalContext ?? '', /en PowerShell no se anota la revisión/, JSON.stringify(c));
      else assert.match(r?.permissionDecisionReason ?? '', /falta REVISA_PR/, JSON.stringify(c));
    }
    assert.ok(vistos > 1000, `${ps ? 'PowerShell' : 'Bash'}: ${vistos}`);
  }
  assert.deepEqual(llamadas(), []);
});

test('C9: lo que no nombra a un revisor sale sin leer la configuración', () => {
  writeFileSync(CONFIG, '{');
  for (const c of ['ls -la', 'npm test -- -p', 'echo a g y -p', 'echo "imagy - pasos"', 'git commit -m "claude - prueba"', 'claude --version']) {
    for (const tool_name of ['Bash', 'PowerShell']) assert.equal(antes(c, RAIZ, { tool_name }), null, c);
  }
});
