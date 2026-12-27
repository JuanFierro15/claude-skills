// El gancho contra bash y git de verdad: frena y toma la issue solo si el comando
// empieza su rama en el repositorio del tablero. Sin red y con el GitHub de mentira.

import test from 'node:test';
import assert from 'node:assert/strict';
import { basename, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { RAIZ, antes, despues, estado, git, issue, ponerEstado, repoNuevo } from './pruebas/entorno-tablero.mjs';

for (const quien of ['AUTHOR', 'COMMITTER']) Object.assign(process.env, { [`GIT_${quien}_NAME`]: 'x', [`GIT_${quien}_EMAIL`]: 'x@x' });

// En Windows, el bash de Git: el del PATH puede ser el de WSL.
const BASH = process.platform === 'win32' ? resolve(git(RAIZ, '--exec-path'), '../../../bin/bash.exe') : 'bash';

const C = 'git switch -c fix/39-x', DE_FETCH = `${C} FETCH_HEAD`;
// [comando, si empieza la rama de una issue en el repositorio]. `copia` es un remoto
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
];

const otro = repoNuevo('https://github.com/otros/cosa.git'), copia = repoNuevo(null);
git(copia, 'switch', '-qc', 'fix/39-x');
git(copia, 'commit', '-q', '--allow-empty', '-m', 'de otra persona');
const AJENA = git(copia, 'rev-parse', 'fix/39-x');
const AYER = { ...process.env, GIT_COMMITTER_DATE: new Date(Date.now() - 864e5).toISOString() };

for (const [plantilla, empieza] of CASOS) {
  test(`${empieza ? 'empieza la rama' : 'no la empieza'}: ${plantilla}`, () => {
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
    despues(comando, repo, r.stdout);
    const tomadas = Object.entries(estado().issues).filter(([, i]) => i.asignados.length).map(([n]) => n);

    // Lo que hizo git: hay una rama nueva y no es la de la otra persona.
    const punta = spawnSync('git', ['-C', repo, 'rev-parse', '-q', '--verify', 'refs/heads/fix/39-x'], { encoding: 'utf8', windowsHide: true }).stdout.trim();
    assert.equal(punta !== '' && punta !== AJENA, empieza, `git no hizo lo esperado: ${r.stderr}`);
    assert.deepEqual({ frena, tomadas }, { frena: empieza, tomadas: empieza ? ['39'] : [] });
  });
}
