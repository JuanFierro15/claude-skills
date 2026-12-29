// Pruebas del verificador para las ramas que ninguna prueba del bloque atrapa:
// comprueban que el código de hoy sí se comporta bien en esos casos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { procesar } from '../tablero.mjs';
import { analizar } from '../lib/ordenes.mjs';
import { ENV, RAIZ, estado, etiquetasQuitadas, ghFalso, issue, leer, ponerConfig, ponerEstado } from '../pruebas/entorno-tablero.mjs';

function correr(comando, salida, gh = ghFalso) {
  const e = { tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_input: { command: comando } };
  procesar({ ...e, hook_event_name: 'PreToolUse' }, ENV, gh);
  return leer(procesar({ ...e, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: salida } }, ENV, gh, () => {}))?.additionalContext ?? null;
}

test('gh issue close en un repositorio con guion y punto en el nombre', () => {
  for (const repo of ['mi-equipo/mi-app', 'mi.equipo/app.web']) {
    ponerConfig({ tableros: [{ url: 'https://github.com/users/Equipo/projects/1', repos: [repo] }] });
    ponerEstado({ issues: { 39: issue(39, { state: 'CLOSED', etiquetas: ['en proceso'] }) } });
    assert.equal(correr('gh issue close 39', `✓ Closed issue ${repo}#39 (T)\n`), 'Tablero: Etiqueta «en proceso» quitada de #39.');
    assert.deepEqual(estado().issues[39].etiquetas, []);
  }
  assert.equal(etiquetasQuitadas().length, 2);
});

test('sin acceso al repositorio del PR, se dice con el motivo de GitHub', () => {
  const gh = () => ({ status: 1, stdout: JSON.stringify({ data: { repository: null }, errors: [{ message: 'Could not resolve to a Repository' }] }), stderr: '' });
  assert.match(correr('gh pr merge 50 -R Equipo/app --merge', '', gh), /etiqueta de las issues del PR Equipo\/app#50: Could not resolve to a Repository\./);
});

test('un enlace dentro de una opción no es la issue que se cierra', () => {
  const [a] = analizar('gh issue close --comment=https://github.com/otros/cosa/issues/3 39', RAIZ);
  assert.equal(a.repo, null);
});
