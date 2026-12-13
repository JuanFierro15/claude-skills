// Pruebas del verificador r2 del bloque g2-ganchos-git-r1.
// Cubren C1 a C7 de los criterios: borrado de main/master, la ref remota de
// pre-push contada desde el final, push a URL suelta, todas las url y
// pushurl, lectura de la entrada sin archivo temporal, la carpeta común bajo
// una ruta con "worktrees" y los remotos leídos por línea.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CARPETA = path.dirname(fileURLToPath(import.meta.url));
const GANCHOS = path.resolve(CARPETA, '..', 'git');
const URL_NO_LOCAL = 'https://github.com/x/y.git';
const CERO40 = '0'.repeat(40);
const CERO64 = '0'.repeat(64);

function base(extra = {}) {
  const e = { ...process.env };
  delete e.CLAUDECODE;
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) {
    delete e[k];
  }
  e.GIT_TERMINAL_PROMPT = '0';
  e.GIT_AUTHOR_NAME = 'Verif';
  e.GIT_AUTHOR_EMAIL = 'verif@example.com';
  e.GIT_COMMITTER_NAME = 'Verif';
  e.GIT_COMMITTER_EMAIL = 'verif@example.com';
  return Object.assign(e, extra);
}
const conClaude = (x = {}) => base({ ...x, CLAUDECODE: '1' });

function run(programa, args, { cwd, env, input } = {}) {
  return spawnSync(programa, args, {
    cwd,
    env: env ?? base(),
    input,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 20 * 1024 * 1024,
  });
}
const git = (cwd, args, opt = {}) => run('git', args, { cwd, ...opt });

function ruta(p) {
  return p.replace(/\\/g, '/');
}

let n = 0;
function tmp(t, prefijo = 'verif-r2-') {
  n += 1;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefijo}${n}-`));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function crearRepo(t, { rama = 'main', remoto = null, ganchos = true, carpetaBase = null } = {}) {
  const dir = carpetaBase ?? tmp(t);
  if (carpetaBase) fs.mkdirSync(dir, { recursive: true });
  assert.equal(git(dir, ['init', '-q', '-b', rama]).status, 0);
  git(dir, ['config', 'user.name', 'Verif']);
  git(dir, ['config', 'user.email', 'verif@example.com']);
  if (ganchos) git(dir, ['config', 'core.hooksPath', ruta(GANCHOS)]);
  if (remoto) assert.equal(git(dir, ['remote', 'add', 'origin', remoto]).status, 0);
  return dir;
}

function crearBare(t, rama = 'main') {
  const dir = tmp(t, 'verif-r2-bare-');
  assert.equal(git(dir, ['init', '--bare', '-q', '-b', rama]).status, 0);
  const vacio = tmp(t, 'verif-r2-vacio-');
  git(dir, ['config', 'core.hooksPath', ruta(vacio)]);
  return dir;
}

function sha(dir, ref) {
  const r = git(dir, ['rev-parse', ref], { env: base() });
  assert.equal(r.status, 0, `rev-parse ${ref}: ${r.stderr}`);
  return r.stdout.trim();
}
const head = (dir) => sha(dir, 'HEAD');

function commit(dir, msg, archivo = null, env = base()) {
  if (archivo) fs.writeFileSync(path.join(dir, archivo), `${msg}\n`);
  assert.equal(git(dir, ['add', '-A'], { env }).status, 0);
  const r = git(dir, ['commit', '-q', '--allow-empty', '-m', msg], { env });
  assert.equal(r.status, 0, `commit de preparación: ${r.stderr}`);
  return head(dir);
}

function ganchoLocal(dir, nombre, contenido) {
  const comun = path.join(dir, '.git');
  const destino = path.join(comun, 'hooks', nombre);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, contenido);
  fs.chmodSync(destino, 0o755);
  return destino;
}

// Repo con remoto no local reescrito a un bare con insteadOf; main local
// adelantada respecto de origin/main.
function repoNoLocal(t, { rama = 'main' } = {}) {
  const bare = crearBare(t, rama);
  const base2 = crearRepo(t, { rama, ganchos: false });
  commit(base2, 'base');
  git(base2, ['remote', 'add', 'origin', ruta(bare)]);
  assert.equal(git(base2, ['push', '-q', 'origin', rama]).status, 0);
  const dir = crearRepo(t, { rama, remoto: URL_NO_LOCAL });
  git(dir, ['config', `url.${ruta(bare)}.insteadOf`, URL_NO_LOCAL]);
  assert.equal(git(dir, ['fetch', '-q', 'origin'], { env: base() }).status, 0);
  assert.equal(git(dir, ['reset', '-q', '--hard', `origin/${rama}`], { env: base() }).status, 0);
  const adelanto = commit(dir, 'adelanto');
  git(dir, ['branch', 'feat'], { env: base() });
  return { bare, base: base2, dir, adelanto };
}

// ------------------------------------------------------------------ C1
describe('R2-C1: borrar o renombrar main/master se rechaza', () => {
  const formas = [
    ['git branch -M feat main', (dir, rama) => git(dir, ['branch', '-M', 'feat', rama], { env: conClaude() })],
    ['git branch -M main estando en feat', (dir, rama) => git(dir, ['branch', '-M', rama], { env: conClaude() })],
    ['git branch -D main estando en otra rama', (dir, rama) => git(dir, ['branch', '-D', rama], { env: conClaude() })],
    ['git update-ref -d refs/heads/main', (dir, rama) => git(dir, ['update-ref', '-d', `refs/heads/${rama}`], { env: conClaude() })],
  ];

  for (const rama of ['main', 'master']) {
    for (const [nombre, caso] of formas) {
      test(`${nombre} (${rama}) se rechaza y la rama queda igual`, (t) => {
        const dir = crearRepo(t, { rama, remoto: URL_NO_LOCAL });
        const commitBase = commit(dir, 'base');
        assert.equal(git(dir, ['switch', '-q', '-c', 'feat'], { env: base() }).status, 0);
        commit(dir, 'en feat', 'feat.txt');

        const r = caso(dir, rama);

        assert.notEqual(r.status, 0, `${nombre} debió fallar`);
        assert.match(r.stderr, /Gancho reference-transaction/, nombre);
        assert.equal(sha(dir, `refs/heads/${rama}`), commitBase, `${nombre} movió la rama`);
      });
    }
  }

  test('git branch -C feat main copia sin gancho y el push posterior a main falla', (t) => {
    const { bare, dir } = repoNoLocal(t);
    assert.equal(git(dir, ['switch', '-q', 'feat'], { env: base() }).status, 0);
    commit(dir, 'en feat', 'feat.txt');
    const antes = sha(bare, 'refs/heads/main');

    const copiar = git(dir, ['branch', '-C', 'feat', 'main'], { env: conClaude() });
    assert.equal(copiar.status, 0, copiar.stderr);
    assert.equal(sha(dir, 'refs/heads/main'), head(dir));

    const push = git(dir, ['push', 'origin', 'main'], { env: conClaude() });
    assert.notEqual(push.status, 0);
    assert.match(push.stderr, /Gancho pre-push/);
    assert.equal(sha(bare, 'refs/heads/main'), antes);
  });

  test('el borrado con 64 ceros de valor nuevo también se rechaza', (t) => {    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir, 'base');

    const r = run('sh', [path.join(GANCHOS, 'reference-transaction'), 'prepared'], {
      cwd: dir,
      env: conClaude(),
      input: `${'a'.repeat(64)} ${CERO64} refs/heads/master\n`,
    });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
  });

  test('borrar y renombrar otras ramas pasa', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir, 'base');
    assert.equal(git(dir, ['switch', '-q', '-c', 'feat'], { env: base() }).status, 0);
    commit(dir, 'en feat', 'feat.txt');
    assert.equal(git(dir, ['switch', '-q', 'main'], { env: base() }).status, 0);
    const borrar = git(dir, ['branch', '-D', 'feat'], { env: conClaude() });
    assert.equal(borrar.status, 0, borrar.stderr);
    assert.equal(git(dir, ['branch', 'feat2'], { env: base() }).status, 0);
    const renombrar = git(dir, ['branch', '-m', 'feat2', 'otra'], { env: conClaude() });
    assert.equal(renombrar.status, 0, renombrar.stderr);
    const copiar = git(dir, ['branch', '-C', 'otra', 'copia'], { env: conClaude() });
    assert.equal(copiar.status, 0, copiar.stderr);
  });

  test('sin remotos no locales borrar main pasa', (t) => {
    const dir = crearRepo(t, {});
    commit(dir, 'base');
    assert.equal(git(dir, ['switch', '-q', '-c', 'feat'], { env: base() }).status, 0);

    const r = git(dir, ['update-ref', '-d', 'refs/heads/main'], { env: conClaude() });
    assert.equal(r.status, 0, r.stderr);
    assert.notEqual(
      git(dir, ['rev-parse', '--verify', 'refs/heads/main'], { env: base() }).status,
      0,
      'main debió borrarse',
    );
  });

  test('sin CLAUDECODE borrar main pasa', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir, 'base');
    assert.equal(git(dir, ['switch', '-q', '-c', 'feat'], { env: base() }).status, 0);

    const r = git(dir, ['update-ref', '-d', 'refs/heads/main'], { env: base() });
    assert.equal(r.status, 0, r.stderr);
  });
});

// ------------------------------------------------------------------ C2
describe('R2-C2: la ref remota de pre-push se cuenta desde el final', () => {
  test("push de 'HEAD@{0 seconds ago}:refs/heads/main' se rechaza", (t) => {
    const { bare, dir } = repoNoLocal(t);
    const antes = sha(bare, 'refs/heads/main');

    const r = git(dir, ['push', 'origin', 'HEAD@{0 seconds ago}:refs/heads/main'], {
      env: conClaude(),
    });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho pre-push/);
    assert.equal(sha(bare, 'refs/heads/main'), antes);
  });

  test("push de 'HEAD^{/texto con espacios}:main' se rechaza", (t) => {
    const { bare, dir } = repoNoLocal(t);
    commit(dir, 'texto con espacios');
    const antes = sha(bare, 'refs/heads/main');

    const r = git(dir, ['push', 'origin', 'HEAD^{/texto con espacios}:main'], {
      env: conClaude(),
    });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho pre-push/);
    assert.equal(sha(bare, 'refs/heads/main'), antes);
  });

  test('la misma forma con espacios hacia master se rechaza', (t) => {
    const { bare, dir } = repoNoLocal(t, { rama: 'master' });
    const antes = sha(bare, 'refs/heads/master');

    const r = git(dir, ['push', 'origin', 'HEAD@{0 seconds ago}:refs/heads/master'], {
      env: conClaude(),
    });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho pre-push/);
    assert.equal(sha(bare, 'refs/heads/master'), antes);
  });

  test('las formas con espacios hacia feat/x pasan', (t) => {
    const { bare, dir } = repoNoLocal(t);
    commit(dir, 'otro avance');
    assert.equal(git(dir, ['branch', '-D', 'feat'], { env: base() }).status, 0);
    assert.equal(git(dir, ['branch', 'feat/x'], { env: base() }).status, 0);

    const simple = git(dir, ['push', '-q', 'origin', 'feat/x'], { env: conClaude() });
    assert.equal(simple.status, 0, simple.stderr);
    commit(dir, 'avance dos');
    const espacios = git(dir, ['push', 'origin', 'HEAD@{0 seconds ago}:refs/heads/feat/x'], {
      env: conClaude(),
    });
    assert.equal(espacios.status, 0, espacios.stderr);
    assert.equal(sha(bare, 'refs/heads/feat/x'), head(dir));
  });
});

// ------------------------------------------------------------------ C3
describe('R2-C3: push a una URL escrita en el comando', () => {
  test('URL no local redirigida al bare se rechaza sin mover el bare', (t) => {
    const { bare, dir } = repoNoLocal(t);
    assert.equal(
      git(dir, ['config', `url.${ruta(bare)}.insteadOf`, 'https://ejemplo.invalid/z.git']).status,
      0,
    );
    const antes = sha(bare, 'refs/heads/main');

    const r = git(dir, ['push', 'https://ejemplo.invalid/z.git', 'HEAD:main'], { env: conClaude() });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho pre-push/);
    assert.equal(sha(bare, 'refs/heads/main'), antes);
  });

  test('push por ruta local y por file:// pasan', (t) => {
    const { dir } = repoNoLocal(t);
    const destinoA = crearBare(t);
    const destinoB = crearBare(t);

    const porRuta = git(dir, ['push', '-q', ruta(destinoA), 'HEAD:main'], { env: conClaude() });
    assert.equal(porRuta.status, 0, porRuta.stderr);
    assert.equal(sha(destinoA, 'refs/heads/main'), head(dir));

    const porFile = git(dir, ['push', '-q', `file:///${ruta(destinoB)}`, 'HEAD:main'], {
      env: conClaude(),
    });
    assert.equal(porFile.status, 0, porFile.stderr);
    assert.equal(sha(destinoB, 'refs/heads/main'), head(dir));
  });

  test('primer argumento vacío con main se rechaza', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });

    const r = run('sh', [path.join(GANCHOS, 'pre-push')], {
      cwd: dir,
      env: conClaude(),
      input: `refs/heads/main ${'a'.repeat(40)} refs/heads/main ${CERO40}\n`,
    });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho pre-push/);
  });

  test('remoto con nombre sin ninguna URL con main se rechaza', (t) => {
    const dir = crearRepo(t, {});
    assert.equal(
      git(dir, ['config', 'remote.vacio.fetch', '+refs/heads/*:refs/remotes/vacio/*']).status,
      0,
    );

    const r = run('sh', [path.join(GANCHOS, 'pre-push'), 'vacio', 'vacio'], {
      cwd: dir,
      env: conClaude(),
      input: `refs/heads/main ${'a'.repeat(40)} refs/heads/main ${CERO40}\n`,
    });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho pre-push/);
  });
});

// ------------------------------------------------------------------ C4
describe('R2-C4: se leen todas las url y pushurl de cada remoto', () => {
  test('url local y pushurl no local protegen commit y push', (t) => {
    const { bare: noLocal, dir } = repoNoLocal(t);
    const local = crearBare(t);
    git(dir, ['config', 'remote.origin.url', ruta(local)]);
    git(dir, ['config', 'remote.origin.pushurl', URL_NO_LOCAL]);
    const antesLocal = sha(dir, 'refs/heads/main');
    const antesRemoto = sha(noLocal, 'refs/heads/main');

    const commitR = git(dir, ['commit', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.notEqual(commitR.status, 0);
    assert.match(commitR.stderr, /Gancho reference-transaction/);
    assert.equal(sha(dir, 'refs/heads/main'), antesLocal);

    const pushR = git(dir, ['push', 'origin', 'main'], { env: conClaude() });
    assert.notEqual(pushR.status, 0);
    assert.match(pushR.stderr, /Gancho pre-push/);
    assert.equal(sha(noLocal, 'refs/heads/main'), antesRemoto);
  });

  test('dos url, la primera no local y la segunda local, protegen commit y push', (t) => {
    const { bare: noLocal, dir } = repoNoLocal(t);
    const local = crearBare(t);
    assert.equal(git(dir, ['remote', 'set-url', '--add', 'origin', ruta(local)]).status, 0);
    // --get devuelve solo la última URL (la local): por eso hay que usar --get-all.
    assert.equal(git(dir, ['config', '--get', 'remote.origin.url'], { env: base() }).stdout.trim(), ruta(local));
    const antesLocal = sha(dir, 'refs/heads/main');
    const antesRemoto = sha(noLocal, 'refs/heads/main');

    const commitR = git(dir, ['commit', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.notEqual(commitR.status, 0);
    assert.match(commitR.stderr, /Gancho reference-transaction/);
    assert.equal(sha(dir, 'refs/heads/main'), antesLocal);

    const pushR = git(dir, ['push', 'origin', 'main'], { env: conClaude() });
    assert.notEqual(pushR.status, 0);
    assert.match(pushR.stderr, /Gancho pre-push/);
    assert.equal(sha(noLocal, 'refs/heads/main'), antesRemoto);
  });

  test('solo url y pushurl locales no protegen', (t) => {
    const destino = crearBare(t);
    const dir = crearRepo(t, { remoto: ruta(crearBare(t)) });
    git(dir, ['config', 'remote.origin.pushurl', ruta(destino)]);

    const commitR = git(dir, ['commit', '-q', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.equal(commitR.status, 0, commitR.stderr);

    const pushR = git(dir, ['push', '-q', 'origin', 'main'], { env: conClaude() });
    assert.equal(pushR.status, 0, pushR.stderr);
    assert.equal(sha(destino, 'refs/heads/main'), head(dir));
  });
});

// ------------------------------------------------------------------ C5
describe('R2-C5: la entrada se lee sin archivo temporal', () => {
  test('TMPDIR inexistente y TMPDIR archivo: commit y push a main fallan', (t) => {
    const { bare, dir } = repoNoLocal(t);
    const archivo = path.join(tmp(t, 'verif-r2-tmp-'), 'archivo');
    fs.writeFileSync(archivo, 'no es una carpeta\n');
    const antes = sha(dir, 'refs/heads/main');
    const antesRemoto = sha(bare, 'refs/heads/main');

    for (const valor of [`${os.tmpdir()}/ruta-inexistente-r2/${Date.now()}`, archivo]) {
      const commitR = git(dir, ['commit', '--allow-empty', '-m', 'x'], {
        env: conClaude({ TMPDIR: valor }),
      });
      assert.notEqual(commitR.status, 0, valor);
      assert.match(commitR.stderr, /Gancho reference-transaction/, valor);
      assert.equal(sha(dir, 'refs/heads/main'), antes, valor);

      const pushR = git(dir, ['push', 'origin', 'main'], { env: conClaude({ TMPDIR: valor }) });
      assert.notEqual(pushR.status, 0, valor);
      assert.match(pushR.stderr, /Gancho pre-push/, valor);
      assert.equal(sha(bare, 'refs/heads/main'), antesRemoto, valor);
    }
  });

  test('un push de dos ramas entrega las dos líneas al gancho local, última incluida', (t) => {
    const bare = crearBare(t);
    const dir = crearRepo(t, { remoto: ruta(bare) });
    const commitBase = commit(dir, 'base');
    assert.equal(git(dir, ['branch', 'feat/a'], { env: base() }).status, 0);
    assert.equal(git(dir, ['branch', 'feat/b'], { env: base() }).status, 0);
    const marca = path.join(tmp(t, 'verif-r2-marca-'), 'pp.txt');
    ganchoLocal(dir, 'pre-push', `#!/bin/sh\ncat > "${ruta(marca)}"\n`);

    const r = git(dir, ['push', '-q', 'origin', 'feat/a', 'feat/b'], { env: conClaude() });

    assert.equal(r.status, 0, r.stderr);
    const lineas = fs.readFileSync(marca, 'utf8').trim().split('\n').sort();
    assert.deepEqual(lineas, [
      `refs/heads/feat/a ${commitBase} refs/heads/feat/a ${CERO40}`,
      `refs/heads/feat/b ${commitBase} refs/heads/feat/b ${CERO40}`,
    ]);
  });

  test('un update-ref --stdin de dos refs entrega las dos líneas al gancho local', (t) => {
    const dir = crearRepo(t, {});
    const commitBase = commit(dir, 'base');
    const marca = path.join(tmp(t, 'verif-r2-marca-'), 'rt.txt');
    ganchoLocal(
      dir,
      'reference-transaction',
      `#!/bin/sh\nif [ "$1" = prepared ]; then cat > "${ruta(marca)}"; fi\n`,
    );

    const r = git(dir, ['update-ref', '--stdin'], {
      env: conClaude(),
      input: `create refs/heads/uno ${commitBase}\ncreate refs/heads/dos ${commitBase}\n`,
    });

    assert.equal(r.status, 0, r.stderr);
    const lineas = fs.readFileSync(marca, 'utf8').trim().split('\n');
    assert.equal(lineas.length, 2);
    assert.match(lineas[0], new RegExp(`^${CERO40} ${commitBase} refs/heads/uno$`));
    assert.match(lineas[1], new RegExp(`^${CERO40} ${commitBase} refs/heads/dos$`));
  });

  test('ningún script de hooks/git usa mktemp', () => {
    for (const nombre of fs.readdirSync(GANCHOS)) {
      const contenido = fs.readFileSync(path.join(GANCHOS, nombre), 'utf8');
      assert.equal(/mktemp/.test(contenido), false, `${nombre} usa mktemp`);
    }
  });
});

// ------------------------------------------------------------------ C6
describe('R2-C6: la carpeta común se calcula bien bajo worktrees', () => {
  function repoBajoWorktrees(t) {
    const padre = tmp(t, 'verif-r2-wt-');
    const dir = path.join(padre, 'worktrees', 'app');
    const repo = crearRepo(t, { carpetaBase: dir });
    assert.equal(repo, dir);
    commit(dir, 'base');
    return { dir, padre };
  }

  test('el repo principal corre su gancho local con y sin CLAUDECODE', (t) => {
    const { dir } = repoBajoWorktrees(t);
    const marca = path.join(tmp(t, 'verif-r2-marca-'), 'app.txt');
    ganchoLocal(dir, 'pre-commit', `#!/bin/sh\necho app >> "${ruta(marca)}"\n`);

    const con = git(dir, ['commit', '-q', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.equal(con.status, 0, con.stderr);
    const sin = git(dir, ['commit', '-q', '--allow-empty', '-m', 'y'], { env: base() });
    assert.equal(sin.status, 0, sin.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim().split('\n').length, 2);
  });

  test('con GIT_DIR exportada también corre el gancho local', (t) => {
    const { dir } = repoBajoWorktrees(t);
    const marca = path.join(tmp(t, 'verif-r2-marca-'), 'gitdir.txt');
    ganchoLocal(dir, 'pre-commit', `#!/bin/sh\necho app > "${ruta(marca)}"\n`);

    const r = run('sh', [path.join(GANCHOS, 'pre-commit')], {
      cwd: dir,
      env: base({ GIT_DIR: path.join(dir, '.git') }),
    });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim(), 'app');
  });

  test('un worktree en <tmp>/worktrees/app-wt usa el gancho del principal', (t) => {
    const { dir, padre } = repoBajoWorktrees(t);
    const marca = path.join(tmp(t, 'verif-r2-marca-'), 'wt.txt');
    ganchoLocal(dir, 'pre-commit', `#!/bin/sh\necho app > "${ruta(marca)}"\n`);
    const wt = path.join(padre, 'worktrees', 'app-wt');
    assert.equal(git(dir, ['worktree', 'add', '-q', wt, '-b', 'wt-rama']).status, 0);

    const con = git(wt, ['commit', '-q', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.equal(con.status, 0, con.stderr);
    fs.writeFileSync(marca, '');
    const sin = git(wt, ['commit', '-q', '--allow-empty', '-m', 'y'], { env: base() });
    assert.equal(sin.status, 0, sin.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim(), 'app');
  });

  test('los 27 scripts respetan GIT_COMMON_DIR y el archivo commondir', () => {
    const nombres = fs.readdirSync(GANCHOS).filter((f) => !f.endsWith('.test.mjs'));
    assert.equal(nombres.length, 27);
    for (const nombre of nombres) {
      const contenido = fs.readFileSync(path.join(GANCHOS, nombre), 'utf8');
      assert.match(
        contenido,
        /\[\[?-n "\$\{GIT_COMMON_DIR-\}"\]\]?|\[ -n "\$\{GIT_COMMON_DIR-\}" \]/,
        `${nombre} no respeta GIT_COMMON_DIR`,
      );
      assert.match(contenido, /commondir/, `${nombre} no lee el archivo commondir`);
      assert.equal(
        /worktrees\/\*/.test(contenido),
        false,
        `${nombre} todavía corta la ruta en /worktrees/`,
      );
    }
  });

  test('sin CLAUDECODE los 27 scripts no lanzan ningún comando de git', (t) => {
    const dir = crearRepo(t, {});
    const binBase = tmp(t, 'verif-r2-bin-');
    const bin = path.join(binBase, 'bin');
    const llamadas = path.join(binBase, 'llamadas.txt');
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(bin, 'git'),
      `#!/bin/sh\necho "git $*" >> "${ruta(llamadas)}"\nexit 127\n`,
    );
    fs.chmodSync(path.join(bin, 'git'), 0o755);
    const env = base({ PATH: `${ruta(bin)}${path.delimiter}${process.env.PATH}` });

    const nombres = fs.readdirSync(GANCHOS).filter((f) => !f.endsWith('.test.mjs'));
    for (const nombre of nombres) {
      const args = nombre === 'reference-transaction' ? ['prepared'] : [];
      const r = run('sh', [path.join(GANCHOS, nombre), ...args], {
        cwd: dir,
        env,
        input: nombre === 'pre-push' || nombre === 'pre-receive' ? `${CERO40} a b\n` : '',
      });
      assert.equal(r.status, 0, `${nombre} falló sin CLAUDECODE: ${r.stderr}`);
    }
    assert.equal(fs.existsSync(llamadas), false, 'algún gancho llamó a git sin CLAUDECODE');
  });
});

// ------------------------------------------------------------------ C7
describe('R2-C7: los nombres de remoto se leen por línea', () => {
  test('un remoto con espacios en el nombre no protege el repo', (t) => {
    const dir = crearRepo(t, {});
    commit(dir, 'base');
    const bare = crearBare(t);
    assert.equal(git(dir, ['config', 'remote.copia local.url', ruta(bare)]).status, 0);
    assert.match(git(dir, ['remote'], { env: base() }).stdout, /^copia local$/m);

    const commitR = git(dir, ['commit', '-q', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.equal(commitR.status, 0, commitR.stderr);

    const pushR = git(dir, ['push', '-q', 'copia local', 'main'], { env: conClaude() });
    assert.equal(pushR.status, 0, pushR.stderr);
    assert.equal(sha(bare, 'refs/heads/main'), head(dir));
  });
});
