import test from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { analizar as leerComando, issuesDeRama } from './ordenes.mjs';

const BASE = resolve('/repos/base');
// Todas las carpetas existen, menos las que se llamen «falta».
const analizar = (comando, cwd, opciones) => leerComando(comando, cwd, { esCarpeta: (r) => !/falta/.test(r), ...opciones });
const ramas = (comando, opciones) => analizar(comando, BASE, opciones).filter((a) => a.tipo === 'rama').map((a) => a.rama);
const tipos = (comando, opciones) => analizar(comando, BASE, opciones).map((a) => a.tipo).filter((t) => t !== 'cambio');

test('número de issue en el nombre de la rama', () => {
  const casos = {
    'fix/39-telefono': [39], 'feat/1-a': [1], 'fix/39': [39], 'Fix/39-X': [39], 'docs/123456-x': [123456],
    'fix/24-25-dos': [24, 25], 'fix/24-25-26': [24, 25, 26],
    'feat/1899-x': [1899], 'feat/2100-x': [2100], 'fix/999999-x': [999999],
    'fix/issue-39': [39], 'feat/issue-39-2': [39], 'fix/issue-2026-x': [2026], 'fix/39-2fa': [39],
  };
  for (const [rama, numeros] of Object.entries(casos)) assert.deepEqual(issuesDeRama(rama), numeros, rama);
});

test('números de la rama que no son una issue', () => {
  const casos = ['main2', 'main', '39', '39-telefono', 'telefono-39', 'fix/telefono-39', 'fix/v2-39', 'chore/2026-12-23-notas',
    'chore/23-12-2026', 'docs/2026-notas', 'feat/1900-x', 'feat/2099-x', 'fix/39-1900-x', 'chore/23-12-poda', 'fix/01-12-poda', 'fix/039-x', 'feat/0-x', 'fix/1.2.3', 'release/39-x',
    'feat/3d-visor', 'fix/24-24-x', 'fix/1234567-x', 'fix/issue-', 'fix/issues-39', 'a/fix/39-x', 'worktree-agent-39', '', null, undefined];
  for (const rama of casos) assert.deepEqual(issuesDeRama(rama), [], String(rama));
});

test('formas de crear una rama', () => {
  const casos = ['git switch -c NUEVA', 'git switch -C NUEVA', 'git switch --create NUEVA', 'git switch --create=NUEVA', 'git switch --force-create NUEVA origin/main',
    'git switch -qc NUEVA', 'git switch -cNUEVA', 'git switch --orphan NUEVA', 'git switch --no-track -c NUEVA origin/main', 'git switch origin/main -c NUEVA',
    'git checkout -b NUEVA', 'git checkout -B NUEVA origin/main', 'git checkout -qb NUEVA', 'git checkout --orphan NUEVA',
    'git branch NUEVA', 'git branch NUEVA origin/main', 'git branch -f NUEVA', 'git branch --no-track NUEVA origin/main',
    'git branch -m NUEVA', 'git branch -m vieja NUEVA', 'git branch -M vieja NUEVA', 'git branch --move NUEVA', 'git branch -c vieja NUEVA',
    'git worktree add -b NUEVA ../w', 'git worktree add ../w -b NUEVA origin/main', 'git worktree add -B NUEVA ../w', 'git worktree add --lock --reason x -b NUEVA ../w',
    'git.exe switch -c NUEVA', '/usr/bin/git switch -c NUEVA', '"C:/Program Files/Git/bin/git.exe" switch -c NUEVA',
    'git -c user.name=x switch -c NUEVA', 'git --no-pager switch -c NUEVA', 'GIT_TRACE=1 git switch -c NUEVA', 'env A=1 git switch -c NUEVA', 'timeout 30 git switch -c NUEVA',
    'git switch -c "NUEVA"', "git switch -c 'NUEVA'", 'git switch -c fix/"39"-x', 'git switch \\\n  -c NUEVA', 'git switch -c NUEVA >/dev/null 2>&1', '2>&1 git switch -c NUEVA', 'git switch -c NUEVA &> log'];
  for (const c of casos) assert.deepEqual(ramas(c.replaceAll('NUEVA', 'fix/39-x')), ['fix/39-x'], c);
});

test('varias órdenes en un comando, también la segunda y la última', () => {
  const s = 'git switch -c fix/1-a', u = 'git switch -c fix/2-b';
  for (const c of [`${s} && ${u}`, `${s}; ${u}`, `${s}\n${u}`, `${s} || ${u}`, `${s} | ${u}`, `${s} & ${u}`, `(${s}); (${u})`, `{ ${s}; ${u}; }`,
    `if ${s}; then ${u}; fi`, `x=$(${s})\n${u}`, `echo "$(${s})" && ${u}`, `echo \`${s}\`; ${u}`, `cat <(${s}); ${u}`, `! ${s}; ${u}`]) {
    assert.deepEqual(ramas(c), ['fix/1-a', 'fix/2-b'], c);
  }
  assert.deepEqual(ramas(`for i in 1 2; do ${s}; done`), ['fix/1-a']);
  assert.deepEqual(ramas(`bash -c "${s} && ${u}"`), ['fix/1-a', 'fix/2-b']);
  assert.deepEqual(ramas(`bash -lc '${s}'`), ['fix/1-a']);
  assert.deepEqual(ramas(`eval "${s}"`), ['fix/1-a']);
});

test('un texto que menciona la orden no la ejecuta', () => {
  const o = 'git switch -c fix/39-x';
  for (const c of [`echo "${o}"`, `echo '${o}'`, `echo ${o}`, `git commit -m "usa ${o}; ${o}"`, `grep -rn '${o}' .`, `# ${o}`, `ls # y luego; ${o}`,
    `cat > a.md <<'EOF'\n${o}\nEOF`, `cat > a.md <<EOF\n${o}\nEOF\n`, `cat <<-FIN\n\t${o}\n\tFIN`, `gh pr comment 3 --body "${o}"`,
    `git commit -m "$(cat <<'EOF'\nfix: it's (raro\n\n${o}\n\`${o}\`\n"comillas\nEOF\n)"`, `echo "a \\" ; ${o}"`, `printf %s $'it\\'s; ${o}'`, `lista=(${o})`]) {
    assert.deepEqual(ramas(c), [], c);
  }
  // Y lo que va después del texto sí cuenta.
  assert.deepEqual(ramas(`git commit -m "$(cat <<'EOF'\nit's (raro\nEOF\n)" && ${o}`), ['fix/39-x']);
  assert.deepEqual(ramas(`cat > a <<'EOF'\n'\nEOF\n${o}`), ['fix/39-x']);
  assert.deepEqual(ramas(`echo a#b; ${o}`), ['fix/39-x']);
});

test('órdenes de git que no crean una rama', () => {
  for (const c of ['git switch fix/39-x', 'git switch -', 'git checkout fix/39-x', 'git checkout -- fix/39-x', 'git branch', 'git branch -a', 'git branch -vv',
    'git branch -d fix/39-x', 'git branch -D fix/39-x', 'git branch -dr origin/fix/39-x', "git branch --list 'fix/39*'", 'git branch --show-current',
    'git branch --contains fix/39-x', 'git branch -u origin/fix/39-x', 'git branch --merged fix/39-x', 'git worktree add ../w fix/39-x',
    'git worktree add --detach ../w HEAD', 'git worktree remove fix/39-x', 'git worktree list', 'git push origin fix/39-x', 'git log fix/39-x', 'git switch --help -c fix/39-x', 'git']) {
    assert.deepEqual(ramas(c), [], c);
  }
});

test('bajar la rama de otro con su mismo nombre no es tomar la issue', () => {
  for (const c of ['git switch -c fix/39-x origin/fix/39-x', 'git switch -c fix/39-x --track origin/fix/39-x', 'git checkout -b fix/39-x origin/fix/39-x',
    'git worktree add -b fix/39-x ../w origin/fix/39-x', 'git branch fix/39-x refs/remotes/origin/fix/39-x']) assert.deepEqual(ramas(c), [], c);
  assert.deepEqual(ramas('git switch -c fix/39-y origin/fix/39-x'), ['fix/39-y']);
});

const BAJAR = 'git fetch origin fix/39-x', DESDE_FETCH = 'git switch -c fix/39-x FETCH_HEAD';

test('bajarla con git fetch y FETCH_HEAD tampoco es tomar la issue', () => {
  for (const c of [`${BAJAR} && ${DESDE_FETCH}`, `${BAJAR} &&\n${DESDE_FETCH}`, `git status && ${BAJAR} && ${DESDE_FETCH}`, `if true; then :; fi\n${BAJAR} && ${DESDE_FETCH}`, `if true; then ${BAJAR} && ${DESDE_FETCH}; fi`,
    `(cd ../b && ${BAJAR} && ${DESDE_FETCH})`, 'git -C ../b fetch origin fix/39-x && git -C ../b branch fix/39-x FETCH_HEAD', `git fetch https://github.com/Otro/app.git fix/39-x && ${DESDE_FETCH}`,
    `${BAJAR} && git worktree add -b fix/39-x ../w FETCH_HEAD`, `${BAJAR} && git checkout -B fix/39-x FETCH_HEAD`,
    ...['tail -1', 'head -5', 'grep x', 'cat', 'grep x | tail -1'].map((o) => `${BAJAR} 2>&1 | ${o} && ${DESDE_FETCH}`), `${BAJAR} |& tail -1 && ${DESDE_FETCH}`,
    ...['-q', '-p', '-n', '-qpn', '--quiet', '--prune', '--no-tags', '--depth=1', '--depth=10', '--depth=2147483647', '-q --depth=1'].map((o) => `git fetch ${o} origin fix/39-x && ${DESDE_FETCH}`)]) assert.deepEqual(ramas(c), [], c);
});

test('con FETCH_HEAD, si no se sabe que trae esa misma rama, es empezarla', () => {
  for (const c of [DESDE_FETCH, `git fetch && ${DESDE_FETCH}`, `git fetch origin && ${DESDE_FETCH}`, `git fetch origin main && ${DESDE_FETCH}`, `git fetch origin main fix/39-x && ${DESDE_FETCH}`,
    `git fetch origin fix/39-xy && ${DESDE_FETCH}`, `git fetch origin pull/7/head && ${DESDE_FETCH}`, `git fetch origin "$r" && ${DESDE_FETCH}`, `git fetch origin "$r" fix/39-x && ${DESDE_FETCH}`,
    `git fetch "$r" fix/39-x && ${DESDE_FETCH}`, `r="origin main"; git fetch $r fix/39-x && ${DESDE_FETCH}`, `git pull origin fix/39-x && ${DESDE_FETCH}`,
    // Con esto git rechaza el fetch y queda el FETCH_HEAD de antes, y la tubería lo tapa.
    ...['--dry-run fix/39-x', 'origin fix/39-x bad..ref', 'origin fix/39-x:bad..n', 'origin +fix/39-x'].map((o) => `git fetch ${o} | tail -1 && ${DESDE_FETCH}`),
    ...['--bogus', '-c x', '--no-pager'].map((o) => `git ${o} fetch origin fix/39-x | tail -1 && ${DESDE_FETCH}`),
    // Otra orden en el medio pudo cambiarlo.
    `${BAJAR} && git fetch origin main && ${DESDE_FETCH}`, `${BAJAR} && (git fetch origin main) && ${DESDE_FETCH}`, `${BAJAR} && bash -c "git fetch origin main" && ${DESDE_FETCH}`,
    `${BAJAR} && x=$(git fetch origin main) && ${DESDE_FETCH}`, `${BAJAR} && git fetch origin main | cat && ${DESDE_FETCH}`, `${BAJAR} && git remote update && ${DESDE_FETCH}`, `${BAJAR} && cat x && ${DESDE_FETCH}`,
    `${BAJAR} | (git fetch origin main) && ${DESDE_FETCH}`, `${BAJAR} | bash -c "git fetch origin main" && ${DESDE_FETCH}`, `${BAJAR} | xargs git fetch origin main && ${DESDE_FETCH}`, `(${BAJAR}) && ${DESDE_FETCH}`,
    // El fetch pudo no correr, fallar o no haber terminado.
    ...[';', '\n', ' ||', ' &', ' |'].map((o) => `${BAJAR}${o} ${DESDE_FETCH}`), `true || ${BAJAR} && ${DESDE_FETCH}`, `true || ${BAJAR} | cat && ${DESDE_FETCH}`, `true || echo | ${BAJAR} && ${DESDE_FETCH}`, `true || echo |& ${BAJAR} && ${DESDE_FETCH}`,
    `false && ${BAJAR} || >x && ${DESDE_FETCH}`, `false && ${BAJAR} | cat || >x && ${DESDE_FETCH}`, `if false; then ${BAJAR}; else ${DESDE_FETCH}; fi`,
    // Con estas, git deja el FETCH_HEAD de antes.
    ...['-a', '--append', '--dry-run', '--no-write-fetch-head', '--depth=0', '--depth=x', '--depth=1x', '--depth 1', '-qa', '--x-q', '--quieta'].map((o) => `git fetch ${o} origin fix/39-x | cat && ${DESDE_FETCH}`),
    // En otra carpeta es otro FETCH_HEAD.
    `git -C ../b fetch origin fix/39-x && ${DESDE_FETCH}`]) assert.deepEqual(ramas(c), ['fix/39-x'], c);
  // La bajada también sale, para comprobarla después del comando.
  assert.deepEqual(analizar(`${BAJAR} && ${DESDE_FETCH}`, BASE).map((a) => [a.tipo, a.rama, a.carpeta]), [['bajada', 'fix/39-x', BASE]]);
  assert.deepEqual(ramas(`${BAJAR} && git switch -c fix/39-y FETCH_HEAD`), ['fix/39-y']);
  for (const c of ['git switch -c fix/39-x', 'git switch -c fix/39-x main']) assert.deepEqual(ramas(`${BAJAR} && ${c}`), ['fix/39-x'], c);
  assert.deepEqual(ramas('git fetch origin "$a" && git switch -c "$b" FETCH_HEAD'), [null]);
  // Sin saber la carpeta, sale igual para que se avise.
  assert.deepEqual(ramas('git -C "$a" fetch origin fix/39-x && git -C "$b" switch -c fix/39-x FETCH_HEAD'), ['fix/39-x']);
});

test('carpeta en la que corre', () => {
  const carpeta = (c, o) => analizar(c, BASE, o).at(-1).carpeta;
  const g = 'git switch -c fix/39-x';
  assert.equal(carpeta(g), BASE);
  assert.equal(carpeta(`cd sub && ${g}`), join(BASE, 'sub'));
  assert.equal(carpeta(`cd "con espacio"; ${g}`), join(BASE, 'con espacio'));
  assert.equal(carpeta('git -C sub switch -c fix/39-x'), join(BASE, 'sub'));
  assert.equal(carpeta('cd sub && git -C .. -C otra switch -c fix/39-x'), join(BASE, 'otra'));
  assert.equal(carpeta(`(cd sub && ls); ${g}`), BASE);
  assert.equal(carpeta(`cd ~/x && ${g}`), join(homedir(), 'x'));
  assert.equal(carpeta(`cd "$HOME/x" && ${g}`), join(homedir(), 'x'));
  assert.equal(carpeta(`d=sub; cd "$d" && ${g}`), join(BASE, 'sub'));
  assert.equal(carpeta(`cd "$NO_SE_SABE" && ${g}`), null);
  assert.equal(carpeta(`cd - && ${g}`), null);
  assert.equal(carpeta(`cd "$(git rev-parse --show-toplevel)" && ${g}`), BASE);
  assert.equal(carpeta(`cd $(git rev-parse --show-toplevel)/.. && ${g}`), null);
  if (process.platform === 'win32') assert.equal(carpeta(`cd /c/repos/a && ${g}`).toLowerCase(), 'c:\\repos\\a');
});

test('sin certeza de la carpeta, no se dice ninguna', () => {
  const carpeta = (c, o) => analizar(c, BASE, o).filter((a) => a.tipo === 'rama').at(-1).carpeta;
  const g = 'git switch -c fix/39-x', sub = join(BASE, 'sub');
  for (const c of [`pushd sub; ${g}`, `pushd sub && popd && ${g}`, `popd; ${g}`, `cd -; ${g}`, `cd "$VAR"; ${g}`, `cd "$(ls)" && ${g}`, `cd falta && ${g}`, `cd falta; ${g}`,
    'git -C falta switch -c fix/39-x', 'git -C "$X" switch -c fix/39-x', 'git --git-dir=x/.git switch -c fix/39-x', 'git --git-dir x/.git switch -c fix/39-x', 'GIT_DIR=x git switch -c fix/39-x', `export GIT_DIR=x; ${g}`,
    `cd x || cd y; ${g}`, `ls x || cd y; ${g}`, `test -d x && cd x; ${g}`, `ls && cd x || ${g}`, `cd x | cat; ${g}`,
    `if test -d x; then cd x; fi; ${g}`, `for d in a b; do cd "$d"; ${g}; done`, `while read d; do cd $d; ${g}; done`, `case $a in b) cd x;; esac; ${g}`,
    `ls || { echo; cd x; }; ${g}`, `f() { cd x; }; f; ${g}`, `source a.sh; ${g}`, `. a.sh && ${g}`, `eval "cd x"; ${g}`, `eval "$X"; ${g}`,
    `d=a; test -d b && d=b; cd $d; ${g}`, `d=a; read d; cd $d; ${g}`, `cd "~/x" && ${g}`, `cd a b; ${g}`]) assert.equal(carpeta(c), null, c);
  for (const [c, esperada] of [[`(cd sub; ls); ${g}`, BASE], [`(cd sub; ${g})`, sub], [`(cd "$VAR"; ls); ${g}`, BASE], [`x=$(cd sub && pwd); ${g}`, BASE], [`cd sub || exit 1; ${g}`, sub], [`cd sub || { echo no; exit 1; }; ${g}`, sub],
    [`cd sub && git fetch && ${g}`, sub], [`cd sub && git switch fix/39-x || ${g}`, sub], [`test -d sub && cd sub && ${g}`, sub], [`cd sub &&\n${g}`, sub], [`cd sub >/dev/null; npm ci; ${g}`, sub],
    [`if ls; then ls; fi; ${g}`, BASE], [`cd -P sub; ${g}`, sub], [`npm ci && ${g}`, BASE], [`command cd sub; ${g}`, sub]]) assert.equal(carpeta(c), esperada, c);

  // Rutas absolutas: un `cd` así no se puede recuperar después de perder la certeza.
  const otra = resolve('/otra').replaceAll('\\', '/'), ir = `cd "${otra}"`;
  for (const c of [`${ir} && npm start & ${g}`, `${ir} & ${g}`, `ls; ${ir} && ls | cat & ${g}`]) assert.equal(carpeta(c), BASE, c);
  assert.equal(carpeta(`cd sub; (ls) & ${g}`), sub);
  assert.equal(carpeta(`d=sub; d=falta & cd $d; ${g}`), sub);
  for (const c of [`{ ${ir}; ls; } | tee log; ${g}`, `{ ${ir}; } & ${g}`, `f() { ${ir}; }; ${g}`, `function f { ls; ${ir}; }; ${g}`, `f() { ${g}; }; ${ir}; f`, `if ls; then ${ir}; fi; ${g}`, `for d in a; do ${ir}; done; ${g}`,
    `for d in a b; do ${g}; cd ..; done`, `while ls; do ${g}; ${ir}; done`, `pushd x; ${ir}; ${g}`, `x=$(case a in a) ls;; esac; ${g})`, `(case a in a) ${ir};; esac; ${g})`, `x=$(ls; case a in b) ls;; esac); ${ir}; ${g}`, `$orden ${otra}; ${g}`, `ls || { ${ir}; }; ${g}`, `d=sub; d+=x; cd $d; ${g}`, `d=sub; printf -v d x; cd $d; ${g}`]) assert.equal(carpeta(c), null, c);
  assert.equal(carpeta(`for d in a b; do ls; done; ${g}`), BASE);

  // En PowerShell nunca se dice una carpeta.
  for (const c of [g, `Set-Location sub; ${g}`, `cd "${otra}"; ${g}`, `git -C "${otra}" switch -c fix/39-x`, `function ir {${ir}; git fetch}; ${g}`]) assert.equal(carpeta(c, { ps: true }), null, c);
  assert.equal(carpeta(`powershell -Command "${g}"`), null);
});

test('solo crea una rama la forma que se reconoce entera', () => {
  for (const o of ['-d', '-D', '-df', '-fd', '-qD', '-Dq', '-vd', '-d -f', '-f -d', '--delete', '--del', '--delete --force', '--forc', '-rd', '-l', '--list', '--contains', '--no-contains', '--merged', '--points-at', '--sort name', '--format x', '-u origin/x', '-uorigin/x', '-tq', '-tf', '--set-upstream-to=origin/x', '--unset-upstream', '--edit-description', '-a', '-i', '--track=direct --del', '--inventada', '-h', '--help'])
    assert.deepEqual(analizar(`git branch ${o} fix/39-x`, BASE), [], o);
  assert.deepEqual(analizar('git branch --list 39-x', BASE), []);
  for (const o of ['', '-f', '-q', '-qf', '-qt', '--force', '--quiet', '-t', '--track', '--track=inherit', '--no-track', '--create-reflog', '-m a', '-fm a', '-qM a', '--move a', '-c a', '-fC a', '--copy a']) assert.deepEqual(ramas(`git branch ${o} fix/39-x`), ['fix/39-x'], o);
  for (const c of ['git switch -qc fix/39-x', 'git switch -fcfix/39-x', 'git switch --create=fix/39-x', 'git switch --conflict merge -c fix/39-x', 'git switch -c fix/39-x --track=direct main', 'git checkout -fb fix/39-x', 'git checkout -bfix/39-x', 'git worktree add -fb fix/39-x ../y', 'git worktree add --lock --reason z -b fix/39-x ../y']) assert.deepEqual(ramas(c), ['fix/39-x'], c);
  for (const c of ['git switch --creat fix/39-x', 'git switch --detach -c fix/39-x', 'git switch -dc fix/39-x', 'git switch --quiet=x -c fix/39-x', 'git checkout -p -b fix/39-x', 'git checkout --inventada -b fix/39-x', 'git worktree add --detach -b fix/39-x ../y', 'git worktree add -xb fix/39-x ../y', 'git worktree remove -b fix/39-x', 'git toString -b fix/39-x']) assert.deepEqual(ramas(c), [], c);
});

test('cambiar de rama, de la que sale la siguiente', () => {
  assert.deepEqual(analizar('git switch main && git pull && git switch -c chore/x', BASE).map((a) => [a.tipo, a.rama]), [['cambio', 'main'], ['rama', 'chore/x']]);
  for (const c of ['git checkout -- a', 'git checkout main a.txt', 'git switch -', 'git switch --detach x']) assert.deepEqual(analizar(c, BASE), [], c);
});

test('nombre de la rama en una variable', () => {
  assert.deepEqual(ramas('r=fix/39-x; git switch -c "$r"'), ['fix/39-x']);
  assert.deepEqual(ramas('n=39 && git switch -c "fix/${n}-x"'), ['fix/39-x']);
  assert.deepEqual(ramas('git switch -c "$r"'), [null]);
  assert.deepEqual(ramas('git switch -c "fix/$(date +%s)"'), [null]);
  assert.deepEqual(ramas('(r=fix/39-x); git switch -c "$r"'), [null]);
  assert.deepEqual(ramas('r=fix/39-x; ls || r=fix/40-x; git switch -c "$r"'), [null]);
});

test('PowerShell', () => {
  const ps = { ps: true };
  assert.deepEqual(ramas("$r = 'fix/39-x'; git switch -c $r", ps), ['fix/39-x']);
  assert.deepEqual(ramas('git switch `\n -c fix/39-x', ps), ['fix/39-x']);
  assert.deepEqual(ramas("Write-Output 'it''s; git switch -c fix/39-x'", ps), []);
  assert.deepEqual(ramas("$b = @'\nit's; \ngit switch -c fix/1-a\n'@\ngit switch -c fix/39-x", ps), ['fix/39-x']);
  for (const c of ['$o = git switch -c fix/39-x 2>&1', '$o=git switch -c fix/39-x', '$o =git switch -c fix/39-x', '$o= git switch -c fix/39-x']) assert.deepEqual(ramas(c, ps), ['fix/39-x'], c);
  for (const c of ["$r='fix/39-x'; git switch -c $r", "$r = 'fix/39-x'\ngit switch -c $r"]) assert.deepEqual(ramas(c, ps), ['fix/39-x'], c);
  assert.deepEqual(ramas("$o = 'git switch -c fix/39-x'", ps), []);
  assert.deepEqual(tipos('$url = gh pr create --fill; $n=gh issue create -t a', ps), ['pr', 'issue']);
  for (const c of ['if ($ok) { $url = gh pr create --fill }', 'try { $o = gh pr create } catch {}', '[string]$url = gh pr create', '$url=(gh pr create --fill)', '$url = (gh pr create --fill)', '& gh pr create']) assert.deepEqual(tipos(c, ps), ['pr'], c);
  assert.deepEqual(ramas('<#\ngit switch -c fix/39-x\n#>\nGet-ChildItem', ps), []);
  assert.deepEqual(ramas('<# a #> git switch -c fix/39-x', ps), ['fix/39-x']);
  assert.deepEqual(ramas("$b=@'\nit's;\ngit switch -c fix/1-a\n'@\ngit switch -c fix/39-x", ps), ['fix/39-x']);
  assert.deepEqual(ramas('powershell -NoProfile -Command "git switch -c fix/39-x"'), ['fix/39-x']);
});

test('crear issues y PR', () => {
  for (const c of ['gh issue create -t a', 'gh -R a/b issue create', 'gh issue new', 'url=$(gh issue create -t a)', 'gh.exe issue create']) assert.deepEqual(tipos(c), ['issue'], c);
  for (const c of ['gh pr create --fill', 'gh pr create --body "$(cat <<\'EOF\'\nCloses #1 (it\'s)\nEOF\n)"', 'git push && gh pr new']) assert.deepEqual(tipos(c), ['pr'], c);
  for (const c of ['gh issue list', 'gh pr view create', 'gh pr create --help', 'gh pr create --dry-run', 'gh repo create', 'gh label create issue', 'echo gh pr create', 'gh']) assert.deepEqual(tipos(c), [], c);
});

test('fusionar un PR: cuál es y de qué repositorio', () => {
  const de = (c) => analizar(c, BASE).map(({ tipo, repo, carpeta, numero }) => [tipo, repo, carpeta, numero]);
  for (const c of ['gh pr merge 50 -R a/b --merge', 'gh pr merge 50 --repo a/b -s -d', 'gh pr merge 50 --repo=a/b --merge', 'gh -R a/b pr merge 50 --merge', 'gh.exe pr merge 50 -R a/b', 'r=a/b; gh pr merge 50 -R "$r"']) assert.deepEqual(de(c), [['fusion', 'a/b', BASE, 50]], c);
  assert.deepEqual(de('gh pr merge 999999999 -R a/b'), [['fusion', 'a/b', BASE, 999999999]]);
  // Sin un número justo después de `merge`, o sin repositorio, no se sabe cuál es.
  for (const c of ['gh pr merge -R a/b', 'gh pr merge -t 12 50 -R a/b', 'gh pr merge fix/39-x -R a/b', 'gh pr merge "$n" -R a/b', 'gh pr merge 0 -R a/b', 'gh pr merge 5x -R a/b', 'gh pr merge 1234567890 -R a/b']) assert.deepEqual(de(c), [['fusion', 'a/b', BASE, null]], c);
  assert.deepEqual(de('gh pr merge 50 --merge'), [['fusion', null, BASE, null]]);
  // Con un `-R` que no se lee, la carpeta no dice cuál es.
  for (const c of ['gh pr merge 50 -R "$r"', 'gh pr merge 50 --repo "$r"']) assert.deepEqual(de(c), [['fusion', null, null, null]], c);
  for (const c of ['gh pr merge --help', 'gh pr view merge', 'gh issue merge 5', 'gh merge pr 5', 'git merge pr', `echo "gh pr merge 50 -R a/b"`]) assert.deepEqual(de(c), [], c);
});

test('cerrar una issue: de qué repositorio es, si se puede leer', () => {
  const de = (c) => analizar(c, BASE).map(({ tipo, repo, carpeta }) => [tipo, repo, carpeta]);
  for (const c of ['gh issue close 39', 'gh issue close "$n"', 'gh issue close -c hola 39', 'gh issue close']) assert.deepEqual(de(c), [['cierre', null, BASE]], c);
  for (const c of ['gh issue close 39 -R a/b', 'gh issue close 39 -R github.com/a/b', 'gh issue close 39 -R https://github.com/a/b', 'gh issue close https://github.com/a/b/issues/39', 'gh issue close http://github.com/a/b/issues/39', 'gh issue close HTTPS://GitHub.com/a/b/issues/39', 'gh issue close https://github.com/a/b/pull/39 -R c/d']) assert.deepEqual(de(c), [['cierre', 'a/b', BASE]], c);
  // Un enlace en el comentario no es la issue que se cierra.
  for (const c of ['gh issue close 39 -c https://github.com/a/b/issues/3', 'gh issue close --comment=https://github.com/a/b/issues/3 39', 'gh issue close https://github.com/a/b/issues/nueva', 'gh issue close https://github.com/x/a/b/issues/3']) assert.deepEqual(de(c), [['cierre', null, BASE]], c);
  assert.deepEqual(de('gh issue close 39 -R "$r"'), [['cierre', null, null]]);
  assert.deepEqual(de('for n in 1 2; do gh issue close $n; done'), [['cierre', null, null]]);
  for (const c of ['gh pr close 39', 'gh issue view close', 'gh issue close --help', 'gh issue reopen 39']) assert.deepEqual(de(c), [], c);
});

test('un comando raro o enorme termina pronto y no lanza', () => {
  const inicio = Date.now();
  for (const c of ['git switch -c', "git switch -c 'abierta", 'git switch -c "abierta $(', 'cat <<', 'cat <<EOF\nsin cerrar', ')))', '$(', '`', '\\', '((((', '$((', '${',
    '('.repeat(50000), '$('.repeat(50000), '"$('.repeat(50000), 'git '.repeat(50000), `echo "${'a$'.repeat(50000)}"`]) analizar(c, BASE);
  assert.ok(Date.now() - inicio < 3000);
});
