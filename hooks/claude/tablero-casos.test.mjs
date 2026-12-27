// Repositorios, carpetas y configuración, y GitHub caído o lento.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LIMITE_ANTES_MS, procesar, validarConfig } from './tablero.mjs';
import { CONFIG, ENV, RAIZ, antes, despues, estado, ghFalso, git, issue, leer, llamadas, notas, ponerEstado, repoNuevo, tomar } from './pruebas/entorno-tablero.mjs';

test('una carpeta que no existe, o que no es un repositorio: no frena, no toca nada y avisa', () => {
  ponerEstado({ issues: { 39: issue(39, { asignados: ['ana'] }) } });
  const vacia = join(RAIZ, 'vacia');
  mkdirSync(vacia);
  for (const c of [`cd "${join(RAIZ, 'no-existe')}" && git switch -c fix/39-x`, `cd "${vacia}" && git switch -c fix/39-x`, `git clone x "${join(RAIZ, 'clon')}" && cd "${join(RAIZ, 'clon')}" && git switch -c fix/39-x`]) {
    assert.equal(antes(c, repoNuevo()), null, c);
    assert.match(despues(c, repoNuevo()).additionalContext, /No se supo en qué carpeta se crea fix\/39-x: no se revisó ni se tocó nada/, c);
  }
  assert.deepEqual([llamadas(), estado().issues[39].etiquetas], [[], []]);
});

test('si la rama no quedó creada, no toca nada', () => {
  const repo = repoNuevo();
  assert.equal(antes('false && git switch -c fix/39-x; true', repo), null);
  assert.equal(despues('', repo), null);
  assert.deepEqual(estado().issues[39], issue(39));
});

test('si el comando falló después de crear la rama, la toma igual', () => {
  const repo = repoNuevo();
  antes('git switch -c fix/39-x && npm test', repo);
  git(repo, 'switch', '-c', 'fix/39-x');
  const r = leer(procesar({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: repo, error: 'Exit code 1' }, ENV, ghFalso));
  assert.equal(r.hookEventName, 'PostToolUseFailure');
  assert.match(r.additionalContext, /#39 tomada/);
});

test('un nombre que no se puede leer se mira en git después', () => {
  const repo = repoNuevo();
  assert.equal(antes('git switch -c "$(cat nombre)"', repo), null);
  git(repo, 'switch', '-c', 'fix/39-x');
  assert.match(despues('', repo).additionalContext, /#39 tomada/);
  antes('git switch -c "$(cat nombre)"', repo);
  assert.equal(despues('', repo), null, 'sigue en la misma rama');
});

test('carpeta que no se puede leer en el comando: no toca la issue de la sesión', () => {
  const repo = repoNuevo();
  git(repo, 'switch', '-c', 'fix/39-x');
  for (const [c, rama] of [['cd "$d" && git switch -c fix/39-x', 'fix/39-x'], ['cd "$d" && git switch -c "$n"', 'la rama'], ['pushd ../otro; git switch -c fix/39-x; popd', 'fix/39-x']]) {
    assert.equal(antes(c, repo), null);
    assert.ok(despues(c, repo).additionalContext.includes(`No se supo en qué carpeta se crea ${rama}:`), c);
  }
  assert.equal(antes('cd "$d" && git switch -c chore/x', repo), null);
  assert.equal(despues('', repo), null, 'sin número no hay nada que hacer');
  assert.deepEqual([llamadas(), estado().issues[39]], [[], issue(39)]);
});

test('PowerShell: no frena, no llama a GitHub y recuerda hacerlo a mano', () => {
  ponerEstado({ issues: { 39: issue(39, { asignados: ['ana'] }) } });
  const ps = { tool_name: 'PowerShell' }, repo = repoNuevo();
  const correrPs = (c, salida = '') => { assert.equal(antes(c, repo, ps), null, c); return despues(c, repo, salida, ps)?.additionalContext ?? null; };
  assert.match(correrPs('git switch -c fix/39-x'), /en PowerShell no se actualiza solo\. Si fix\/39-x es de una issue/);
  assert.match(correrPs('$u = gh issue create -t a', 'https://github.com/Equipo/app/issues/39\n'), /a mano la tarjeta de la issue nueva/);
  assert.match(correrPs('gh pr create --fill', 'https://github.com/Equipo/app/pull/5\n'), /a mano la tarjeta de la issue que cierra el PR/);
  assert.equal(correrPs('gh pr create --fill', 'https://github.com/otros/app/pull/5\n'), null);
  assert.match(correrPs('Git switch -c fix/39-x'), /Si fix\/39-x es de una issue/);
  assert.match(correrPs('GH pr create --fill', 'https://github.com/Equipo/app/pull/5\n'), /a mano la tarjeta/);
  assert.equal(correrPs('git switch -c chore/x'), null);
  assert.deepEqual([llamadas(), notas()], [[], []]);
});

test('sin configuración, en otro repositorio o sin remoto, silencio', () => {
  for (const origen of ['https://github.com/otros/app.git', 'https://gitlab.com/equipo/app.git', null]) {
    assert.deepEqual(tomar('fix/39-x', repoNuevo(origen)), { previo: null, posterior: null });
  }
  rmSync(CONFIG);
  assert.deepEqual(tomar('fix/39-x'), { previo: null, posterior: null });
  assert.equal(antes('gh issue create -t a', RAIZ), null);
  assert.deepEqual([llamadas(), notas()], [[], []]);
});

test('un repo que no está en la lista, de un dueño que sí: una línea y nada más', () => {
  const repo = repoNuevo('git@github.com:equipo/cliente-nuevo.git');
  const { previo, posterior } = tomar('fix/39-x', repo);
  assert.equal(previo, null);
  assert.match(posterior, /equipo\/cliente-nuevo no está en tablero\.json: no se tocó #39/);
  assert.equal(tomar('fix/sin-numero', repo).posterior, null);
  assert.deepEqual(llamadas(), []);
});

test('configuración dañada: avisa y no bloquea', () => {
  writeFileSync(CONFIG, '{');
  assert.match(antes('git switch -c fix/39-x', repoNuevo()).additionalContext, /no se pudo leer tablero\.json/);
  const url = 'https://github.com/users/a/projects/1';
  for (const [mala, mensaje] of [[{}, /falta la lista «tableros»/], [{ tableros: [] }, /falta la lista «tableros»/], [{ tableros: [{ url: 'https://github.com/equipo/app', repos: ['a/b'] }] }, /«url» debe ser/],
    [{ tableros: [{ url, repos: ['app'] }] }, /«repos» debe ser/], [{ tableros: [{ url }] }, /«repos» debe ser/], [{ tableros: [{ url, repos: ['a/b'] }, { url, repos: ['a/b', 3] }] }, /«repos» debe ser/],
    ...[5, 'x', { enProceso: 5 }, { enProceso: '' }].map((columnas) => [{ tableros: [{ url, repos: ['a/b'], columnas }] }, /«columnas» debe ser/]),
    ...[5, ''].flatMap((v) => [[{ tableros: [{ url, repos: ['a/b'], campo: v }] }, /«campo» debe ser/], [{ etiqueta: v, tableros: [{ url, repos: ['a/b'] }] }, /«etiqueta» debe ser/]])]) {
    assert.throws(() => validarConfig(mala), mensaje, JSON.stringify(mala));
  }
  assert.equal(validarConfig({ tableros: [{ url: 'https://github.com/orgs/a/projects/12/views/1', repos: ['a/b'], columnas: { enProceso: 'Doing' } }] }).tableros[0].numero, 12);
});

test('GitHub caído o sin sesión: el comando sigue y dice qué quedó sin hacer', () => {
  for (const [stderr, motivo] of [['error connecting to api.github.com', 'error connecting'], ['To get started, please run: gh auth login', 'gh no tiene la sesión iniciada'], ['', 'gh no devolvió nada']]) {
    ponerEstado({ stderr });
    const { previo, posterior } = tomar('fix/39-x');
    assert.equal(previo.permissionDecision, undefined);
    assert.match(previo.additionalContext, /no se revisó si otra persona tiene #39/);
    assert.ok(posterior.includes(`Quedó sin hacer: etiqueta, asignación y tarjeta de #39: ${motivo}`), posterior);
  }
  const entrada = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: repoNuevo(), tool_input: { command: 'git switch -c fix/39-x' } };
  assert.match(leer(procesar(entrada, { ...ENV, GANCHO_GH: join(RAIZ, 'no-existe.exe') })).additionalContext, /no se encontró gh/);
});

test('GitHub lento: antes del comando espera poco y deja pasar', () => {
  const entrada = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: repoNuevo(), tool_input: { command: 'git switch -c fix/39-x' } };
  const inicio = Date.now();
  const r = leer(procesar(entrada, { ...ENV, FALSO_DORMIR: '1' }));
  assert.ok(Date.now() - inicio < LIMITE_ANTES_MS + 2500, `${Date.now() - inicio} ms`);
  assert.match(r.additionalContext, /no respondió a tiempo.*El comando sigue/);
});
