// El gancho contra bash y git de verdad: frena y toma la issue solo si el comando
// empieza su rama en el repositorio del tablero. Sin red y con el GitHub de mentira.

import test from 'node:test';
import assert from 'node:assert/strict';
import { basename, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { RAIZ, antes, despues, estado, git, issue, ponerEstado, repoNuevo } from './pruebas/entorno-tablero.mjs';

for (const quien of ['AUTHOR', 'COMMITTER']) Object.assign(process.env, { [`GIT_${quien}_NAME`]: 'x', [`GIT_${quien}_EMAIL`]: 'x@x' });
// Los comandos la usan sin definir.
delete process.env.x;

// En Windows, el bash de Git: el del PATH puede ser el de WSL.
const BASH = process.platform === 'win32' ? resolve(git(RAIZ, '--exec-path'), '../../../bin/bash.exe') : 'bash';

const C = 'git switch -c fix/39-x', DE_FETCH = `${C} FETCH_HEAD`;
// [comando, si empieza la rama de una issue en el repositorio, si solo lo sabe después
// y avisa]. `copia` es un remoto
// que ya tiene fix/39-x, y fix/24-x existe en local desde ayer. `otro` no está en el tablero.
const CASOS = [
  [C, true],
  ['(cd "@otro@"); ' + C, true],
  ['cd "@otro@" && ' + C, false],
  [`git show-ref -q fix/39-x || ${C}`, true],
  ['git switch fix/24-x || git switch -c fix/24-x', false],
  ['git checkout -B fix/24-x main', false],
  [`git fetch copia main && ${DE_FETCH}`, true],
  [`git fetch copia fix/39-x && (git fetch copia main) && ${DE_FETCH}`, true],
  [`git fetch copia main; git fetch --depth=0 copia fix/39-x | tail -1 && ${DE_FETCH}`, true],
  [`git fetch copia fix/39-x && ${DE_FETCH}`, false],
  [`git fetch copia fix/39-x 2>&1 | tail -1 && ${DE_FETCH}`, false],
  ['git fetch copia fix/39-x && git worktree add -b fix/39-x ../bajada FETCH_HEAD', false],
  // El fetch no corre, y FETCH_HEAD sigue en main.
  [`git fetch copia main; git fetch copia fix/39-x >no/existe | tail -1 && ${DE_FETCH}`, true, true],
  [`git fetch copia main; ! git fetch copia fix/39-x >no/existe && ${DE_FETCH}`, true, true],
];

const otro = repoNuevo('https://github.com/otros/cosa.git'), copia = repoNuevo(null);
git(copia, 'switch', '-qc', 'fix/39-x');
git(copia, 'commit', '-q', '--allow-empty', '-m', 'de otra persona');
const AJENA = git(copia, 'rev-parse', 'fix/39-x');
const AYER = { ...process.env, GIT_COMMITTER_DATE: new Date(Date.now() - 864e5).toISOString() };

for (const [plantilla, empieza, avisa = false] of CASOS) {
  test(`${avisa ? 'la empieza y solo avisa' : empieza ? 'empieza la rama' : 'no la empieza'}: ${plantilla}`, () => {
    const repo = repoNuevo();
    git(repo, 'remote', 'add', 'copia', copia);
    assert.equal(spawnSync('git', ['-C', repo, 'branch', 'fix/24-x'], { env: AYER, windowsHide: true }).status, 0);
    const comando = plantilla.replaceAll('@otro@', `../${basename(otro)}`);

    const ajena = { asignados: ['ana'] };
    ponerEstado({ issues: { 39: issue(39, ajena), 24: issue(24, ajena) } });
    const frena = antes(comando, repo)?.permissionDecision === 'deny';

    ponerEstado();
    antes(comando, repo);
    const r = spawnSync(BASH, ['-c', comando], { cwd: repo, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.equal(r.error, undefined);
    const aviso = despues(comando, repo, r.stdout)?.additionalContext ?? '';
    const tomadas = Object.entries(estado().issues).filter(([, i]) => i.asignados.length).map(([n]) => n);

    // Lo que hizo git: hay una rama nueva y no es la de la otra persona.
    const punta = spawnSync('git', ['-C', repo, 'rev-parse', '-q', '--verify', 'refs/heads/fix/39-x'], { encoding: 'utf8', windowsHide: true }).stdout.trim();
    assert.equal(punta !== '' && punta !== AJENA, empieza, `git no hizo lo esperado: ${r.stderr}`);
    const actua = empieza && !avisa;
    assert.deepEqual({ frena, tomadas }, { frena: actua, tomadas: actua ? ['39'] : [] });
    assert.equal(/No se comprobó que fix\/39-x sea la rama que bajaste.* No se tocó #39\./.test(aviso), avisa, aviso);
  });
}

// Después de bajar la rama de otra persona, lo que sigue sale de ella: no la toma ni avisa.
const BAJADAS = [`git fetch copia fix/39-x && ${DE_FETCH}`, `${C} origin/fix/39-x`];
const SIN_NUMERO = 'Tablero: La rama feat/bloque-a no lleva número de issue. Si es de una, su nombre es <tipo>/<número>-texto (git branch -m).';
const VACIO = "fatal: '' is not a valid branch name";
// Por caso: la rama en la que queda git, su código, sus errores y lo que avisa el gancho.
const BLOQUE = { queda: 'feat/bloque-a', sale: 0, errores: [], aviso: null };
for (const [comando, { queda, sale, errores, aviso }] of [
  ...BAJADAS.flatMap((b) => [
    [`${b} && git switch -c feat/bloque-a`, BLOQUE],
    [`${b} && git switch -c "$x"`, { queda: 'fix/39-x', sale: 128, errores: [VACIO], aviso: null }],
  ]),
  // Estas no cambian de rama la carpeta: lo que sigue sale de main.
  ['git fetch copia fix/39-x && git branch fix/39-x FETCH_HEAD && git switch -c feat/bloque-a', { ...BLOQUE, aviso: SIN_NUMERO }],
  ['git branch fix/39-x origin/fix/39-x && git switch -c feat/bloque-a', { ...BLOQUE, aviso: SIN_NUMERO }],
  ['git fetch copia fix/39-x && git worktree add -b fix/39-x ../bajada-2 FETCH_HEAD && git switch -c feat/bloque-a', { ...BLOQUE, aviso: SIN_NUMERO }],
  // Aquí fix/24-x ya existe, y ninguna orden crea una rama.
  ['git switch fix/24-x; git switch -c main origin/main; git switch -c "$x"',
    { queda: 'fix/24-x', sale: 128, errores: ["fatal: a branch named 'main' already exists", VACIO], aviso: null }],
]) {
  test(`${aviso ? 'no la toma y avisa del número' : 'no toma ni avisa'}: ${comando}`, () => {
    const repo = repoNuevo();
    git(repo, 'remote', 'add', 'copia', copia);
    git(repo, 'fetch', '-q', copia, '+refs/heads/*:refs/remotes/origin/*');
    assert.equal(spawnSync('git', ['-C', repo, 'branch', 'fix/24-x'], { env: AYER, windowsHide: true }).status, 0);
    ponerEstado();
    assert.equal(antes(comando, repo), null);
    const r = spawnSync(BASH, ['-c', comando], { cwd: repo, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' }, windowsHide: true, timeout: 30000 });
    assert.equal(r.error, undefined);
    assert.deepEqual({ queda: git(repo, 'branch', '--show-current'), sale: r.status, errores: r.stderr.match(/^fatal: .*$/gm) ?? [] }, { queda, sale, errores });
    assert.equal(despues(comando, repo, r.stdout)?.additionalContext ?? null, aviso, r.stderr);
    assert.deepEqual(Object.values(estado().issues).filter((i) => i.asignados.length), []);
  });
}
