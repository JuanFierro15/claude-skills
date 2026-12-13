// Pruebas del verificador del bloque g1-ganchos-git.
// Independientes de las del implementador: repos git reales en temporales.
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
const CERO = '0'.repeat(40);

function base(extra = {}) {
  const e = { ...process.env };
  delete e.CLAUDECODE;
  Object.assign(e, extra);
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete e[k];
  e.GIT_TERMINAL_PROMPT = '0';
  e.GIT_AUTHOR_NAME = 'Verif';
  e.GIT_AUTHOR_EMAIL = 'verif@example.com';
  e.GIT_COMMITTER_NAME = 'Verif';
  e.GIT_COMMITTER_EMAIL = 'verif@example.com';
  return e;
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
function tmp(t, prefijo = 'verif-ganchos-') {
  n += 1;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefijo}${n}-`));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function crearRepo(t, { rama = 'main', remoto = null, ganchos = true } = {}) {
  const dir = tmp(t);
  assert.equal(git(dir, ['init', '-q', '-b', rama]).status, 0);
  git(dir, ['config', 'user.name', 'Verif']);
  git(dir, ['config', 'user.email', 'verif@example.com']);
  if (ganchos) git(dir, ['config', 'core.hooksPath', ruta(GANCHOS)]);
  if (remoto) assert.equal(git(dir, ['remote', 'add', 'origin', remoto]).status, 0);
  return dir;
}

function crearBare(t, rama = 'main') {
  const dir = tmp(t, 'verif-bare-');
  assert.equal(git(dir, ['init', '--bare', '-q', '-b', rama]).status, 0);
  const vacio = tmp(t, 'verif-vacio-');
  git(dir, ['config', 'core.hooksPath', ruta(vacio)]);
  return dir;
}

function sha(dir, ref) {
  const r = git(dir, ['rev-parse', ref], { env: base() });
  assert.equal(r.status, 0, `rev-parse ${ref}: ${r.stderr}`);
  return r.stdout.trim();
}
const head = (dir) => sha(dir, 'HEAD');

function commit(dir, msg, archivo = null) {
  if (archivo) fs.writeFileSync(path.join(dir, archivo), `${msg}\n`);
  assert.equal(git(dir, ['add', '-A'], { env: base() }).status, 0);
  const r = git(dir, ['commit', '-q', '--allow-empty', '-m', msg], { env: base() });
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

// Repo con remoto configurado como no local pero reescrito a un bare con
// insteadOf; main local puede estar adelantada.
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
  git(dir, ['branch', '--set-upstream-to', `origin/${rama}`, rama]);
  return { bare, base: base2, dir, adelanto };
}

function lsRemoteMain(bare, rama = 'main') {
  const r = git(bare, ['ls-remote', '.', `refs/heads/${rama}`], { env: base() });
  const linea = r.stdout.trim();
  return linea ? linea.split(/\s+/)[0] : '';
}

// ---------------------------------------------------------------- C1
describe('V-C1: commit en main/master con remoto no local', () => {
  for (const rama of ['main', 'master']) {
    test(`commit directo en ${rama} falla, la rama no se mueve y el mensaje habla de crear una rama`, (t) => {
      const dir = crearRepo(t, { rama, remoto: URL_NO_LOCAL });
      const antes = commit(dir, 'inicial');

      const r = git(dir, ['commit', '--allow-empty', '-m', 'x'], { env: conClaude() });

      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /rama nueva/i);
      assert.match(r.stderr, /PR/i);
      assert.equal(sha(dir, `refs/heads/${rama}`), antes);
    });
  }

  test('commit en main vía bash -c con if falla', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    const antes = commit(dir, 'inicial');
    const r = run('bash', ['-c', 'if true; then git commit --allow-empty -m x; fi'], {
      cwd: dir,
      env: conClaude(),
    });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /rama nueva/i);
    assert.equal(sha(dir, 'refs/heads/main'), antes);
  });

  test('commit en main en subshell y entre llaves falla', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    const antes = commit(dir, 'inicial');
    for (const forma of ['(git commit --allow-empty -m x)', '{ git commit --allow-empty -m x; }']) {
      const r = run('sh', ['-c', forma], { cwd: dir, env: conClaude() });
      assert.notEqual(r.status, 0, forma);
      assert.match(r.stderr, /rama nueva/i, forma);
      assert.equal(sha(dir, 'refs/heads/main'), antes, forma);
    }
  });

  test('git -c user.name=a commit en main falla', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    const antes = commit(dir, 'inicial');
    const r = git(dir, ['-c', 'user.name=a', 'commit', '--allow-empty', '-m', 'x'], {
      env: conClaude(),
    });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /rama nueva/i);
    assert.equal(sha(dir, 'refs/heads/main'), antes);
  });

  test('intento de romper: git branch -f main a un commit ajeno falla', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir, 'base');
    git(dir, ['switch', '-q', '-c', 'otra'], { env: base() });
    const ajeno = commit(dir, 'otra', 'otra.txt');
    const antes = sha(dir, 'refs/heads/main');

    const r = git(dir, ['branch', '-f', 'main', ajeno], { env: conClaude() });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(sha(dir, 'refs/heads/main'), antes);
  });

  test('intento de romper: rebase que reescribe main falla', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir, 'base');
    git(dir, ['switch', '-q', '-c', 'otra'], { env: base() });
    commit(dir, 'otra', 'otra.txt');
    git(dir, ['switch', '-q', 'main'], { env: base() });
    commit(dir, 'sobre main', 'main.txt');
    const antes = sha(dir, 'refs/heads/main');

    const r = git(dir, ['rebase', 'otra'], { env: conClaude() });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(sha(dir, 'refs/heads/main'), antes);
  });
});

// ---------------------------------------------------------------- C2
describe('V-C2: otras formas de mover main', () => {
  test('merge fast-forward de otra rama falla y main no cambia', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir, 'base');
    git(dir, ['switch', '-q', '-c', 'otra'], { env: base() });
    commit(dir, 'otra');
    git(dir, ['switch', '-q', 'main'], { env: base() });
    const antes = head(dir);
    const r = git(dir, ['merge', '--ff-only', 'otra'], { env: conClaude() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(head(dir), antes);
  });

  test('merge con commit falla', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir, 'base');
    git(dir, ['switch', '-q', '-c', 'otra'], { env: base() });
    commit(dir, 'otra', 'a.txt');
    git(dir, ['switch', '-q', 'main'], { env: base() });
    const antes = head(dir);
    const r = git(dir, ['merge', '--no-ff', '-m', 'm', 'otra'], { env: conClaude() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(head(dir), antes);
  });

  test('cherry-pick falla', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir, 'base');
    git(dir, ['switch', '-q', '-c', 'otra'], { env: base() });
    const ajeno = commit(dir, 'otra', 'p.txt');
    git(dir, ['switch', '-q', 'main'], { env: base() });
    const antes = head(dir);
    const r = git(dir, ['cherry-pick', ajeno], { env: conClaude() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(head(dir), antes);
  });

  test('revert falla', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir, 'base', 'b.txt');
    commit(dir, 'segundo', 's.txt');
    const antes = head(dir);
    const r = git(dir, ['revert', '--no-edit', 'HEAD'], { env: conClaude() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(head(dir), antes);
  });

  test('git am falla', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir, 'base');
    git(dir, ['switch', '-q', '-c', 'otra'], { env: base() });
    commit(dir, 'otra', 'parche.txt');
    const parche = git(dir, ['format-patch', '-1', '--stdout', 'otra'], { env: base() }).stdout;
    git(dir, ['switch', '-q', 'main'], { env: base() });
    const antes = head(dir);
    const r = git(dir, ['am'], { env: conClaude(), input: parche });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(head(dir), antes);
  });

  test('git reset --hard a commit de otra rama falla', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir, 'base');
    git(dir, ['switch', '-q', '-c', 'otra'], { env: base() });
    const ajeno = commit(dir, 'otra', 'o.txt');
    git(dir, ['switch', '-q', 'main'], { env: base() });
    const antes = head(dir);
    const r = git(dir, ['reset', '--hard', ajeno], { env: conClaude() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(head(dir), antes);
  });

  test('commit que ya está en origin/main sí puede mover main (merge --ff-only origin/main)', (t) => {
    const { base: base2, dir } = repoNoLocal(t);
    git(dir, ['reset', '-q', '--hard', 'origin/main'], { env: base() });
    commit(base2, 'avance', 'avance.txt');
    git(base2, ['push', '-q', 'origin', 'main']);
    git(dir, ['fetch', '-q', 'origin'], { env: base() });
    const r = git(dir, ['merge', '--ff-only', 'origin/main'], { env: conClaude() });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(head(dir), sha(dir, 'refs/remotes/origin/main'));
  });
});

// ---------------------------------------------------------------- C3
describe('V-C3: lo que pasa con remoto no local', () => {
  test('commit en rama de trabajo, switch main y borrar rama pasan', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir, 'base');
    assert.equal(git(dir, ['switch', '-q', '-c', 'feat'], { env: conClaude() }).status, 0);
    const c = git(dir, ['commit', '-q', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.equal(c.status, 0, c.stderr);
    assert.equal(git(dir, ['switch', '-q', 'main'], { env: conClaude() }).status, 0);
    const b = git(dir, ['branch', '-D', 'feat'], { env: conClaude() });
    assert.equal(b.status, 0, b.stderr);
  });

  test('git reset --hard origin/main pasa', (t) => {
    const { dir } = repoNoLocal(t);
    const objetivo = sha(dir, 'refs/remotes/origin/main');
    const r = git(dir, ['reset', '--hard', 'origin/main'], { env: conClaude() });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(head(dir), objetivo);
  });

  test('git pull --ff-only pasa cuando main avanza a un commit de origin/main', (t) => {
    const { base: base2, dir } = repoNoLocal(t);
    git(dir, ['reset', '-q', '--hard', 'origin/main'], { env: base() });
    commit(base2, 'avance', 'avance.txt');
    git(base2, ['push', '-q', 'origin', 'main']);
    const r = git(dir, ['pull', '-q', '--ff-only', 'origin', 'main'], { env: conClaude() });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(head(dir), sha(dir, 'refs/remotes/origin/main'));
  });

  test('git clone de un remoto no local crea main', (t) => {
    const bare = crearBare(t);
    const origen = crearRepo(t, { ganchos: false });
    commit(origen, 'base');
    git(origen, ['remote', 'add', 'origin', ruta(bare)]);
    git(origen, ['push', '-q', 'origin', 'main']);
    const padre = tmp(t, 'verif-clon-');
    const destino = path.join(padre, 'clon');
    const r = run('git', [
      '-c', `core.hooksPath=${ruta(GANCHOS)}`,
      '-c', `url.${ruta(bare)}.insteadOf=${URL_NO_LOCAL}`,
      'clone', '-q', URL_NO_LOCAL, destino,
    ], { cwd: padre, env: conClaude() });
    assert.equal(r.status, 0, r.stderr);
    const rama = git(destino, ['rev-parse', '--abbrev-ref', 'HEAD'], { env: base() }).stdout.trim();
    assert.equal(rama, 'main');
    assert.equal(sha(destino, 'HEAD'), sha(bare, 'refs/heads/main'));
  });

  test('git fetch pasa y borrar la rama local main se rechaza', (t) => {
    const { dir } = repoNoLocal(t);
    assert.equal(git(dir, ['fetch', '-q', 'origin'], { env: conClaude() }).status, 0);
    git(dir, ['switch', '-q', '-c', 'trabajo'], { env: base() });
    const antes = sha(dir, 'refs/heads/main');
    const r = git(dir, ['update-ref', '-d', 'refs/heads/main'], { env: conClaude() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(sha(dir, 'refs/heads/main'), antes);
    // El resto del caso sigue probado: borrar otra rama pasa.
    assert.equal(git(dir, ['branch', 'otra'], { env: base() }).status, 0);
    const otra = git(dir, ['branch', '-D', 'otra'], { env: conClaude() });
    assert.equal(otra.status, 0, otra.stderr);
  });
});

// ---------------------------------------------------------------- C4
describe('V-C4: sin CLAUDECODE nada se bloquea', () => {
  for (const valor of [undefined, '']) {
    const etiqueta = valor === undefined ? 'ausente' : 'vacía';
    test(`CLAUDECODE ${etiqueta}: commit en main, merge y push a main pasan`, (t) => {
      const { bare, dir } = repoNoLocal(t);
      const env = valor === undefined ? base() : base({ CLAUDECODE: '' });

      const c = git(dir, ['commit', '-q', '--allow-empty', '-m', 'sin claude'], { env });
      assert.equal(c.status, 0, c.stderr);
      const p = git(dir, ['push', '-q', 'origin', 'main'], { env });
      assert.equal(p.status, 0, p.stderr);
      assert.equal(sha(bare, 'refs/heads/main'), head(dir));

      git(dir, ['switch', '-q', '-c', 'otra'], { env });
      git(dir, ['commit', '-q', '--allow-empty', '-m', 'otra'], { env });
      git(dir, ['switch', '-q', 'main'], { env });
      const antes = head(dir);
      const m = git(dir, ['merge', '--ff-only', 'otra'], { env });
      assert.equal(m.status, 0, m.stderr);
      assert.notEqual(head(dir), antes);
    });
  }
});

// ---------------------------------------------------------------- C5
describe('V-C5: push a main o master de remoto no local', () => {
  test('todas las formas fallan sin mover el bare', (t) => {
    const { bare, dir } = repoNoLocal(t);
    const antes = lsRemoteMain(bare);
    // Las formas con feat:main y feat:master necesitan la rama feat.
    assert.equal(git(dir, ['branch', 'feat'], { env: base() }).status, 0);

    const formas = [
      ['push', []],
      ['push', ['origin', 'main']],
      ['push', ['origin', 'feat:main']],
      ['push', ['origin', 'HEAD:main']],
      ['push', ['origin', 'main:']],
      ['push', ['origin', '+main']],
      ['push', ['origin', ':main']],
      ['push', ['--all']],
      ['push', ['--mirror']],
      ['push', ['origin', 'HEAD:refs/heads/main']],
      ['push', ['origin', 'feat:master']],
    ];

    for (const [, args] of formas) {
      const r = git(dir, ['push', ...args], { env: conClaude() });
      const nombre = `git push ${args.join(' ')}`;
      assert.notEqual(r.status, 0, `${nombre} debió fallar`);
      if (args[0] === 'origin' && args[1] === 'main:') {
        // Git rechaza este refspec antes de llegar al gancho.
        assert.match(r.stderr, /invalid refspec|Gancho pre-push/, nombre);
      } else {
        assert.match(r.stderr, /Gancho pre-push/, `${nombre} debió rechazarse en pre-push`);
      }
      assert.equal(lsRemoteMain(bare), antes, `${nombre} movió el bare`);
    }
  });

  test('push a master de un remoto no local falla', (t) => {
    const { bare, dir } = repoNoLocal(t, { rama: 'master' });
    const antes = lsRemoteMain(bare, 'master');
    const r = git(dir, ['push', 'origin', 'master'], { env: conClaude() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho pre-push/);
    assert.equal(lsRemoteMain(bare, 'master'), antes);
  });

  test('push origin feat/x y push --tags pasan sin tocar main', (t) => {
    const { bare, dir } = repoNoLocal(t);
    git(dir, ['branch', 'feat/x'], { env: base() });
    const rama = git(dir, ['push', '-q', 'origin', 'feat/x'], { env: conClaude() });
    assert.equal(rama.status, 0, rama.stderr);
    assert.equal(lsRemoteMain(bare), sha(bare, 'refs/heads/main'));

    git(dir, ['tag', 'v1'], { env: base() });
    const tags = git(dir, ['push', '-q', '--tags'], { env: conClaude() });
    assert.equal(tags.status, 0, tags.stderr);
    assert.equal(sha(bare, 'refs/tags/v1'), sha(dir, 'refs/tags/v1'));
  });

  test('el gancho lee la URL de remote.<nombre>.url, no el argumento reescrito', (t) => {
    const { dir } = repoNoLocal(t);
    const bareRuta = ruta(crearBare(t));
    const r = run('sh', [path.join(GANCHOS, 'pre-push'), 'origin', bareRuta], {
      cwd: dir,
      env: conClaude(),
      input: `${CERO} ${'a'.repeat(40)} refs/heads/main ${CERO}\n`,
    });
    assert.notEqual(r.status, 0, 'pre-push debió leer la URL no local de la configuración');
    assert.match(r.stderr, /Gancho pre-push/);
  });

  test('git push --no-verify a main se salta el gancho (límite documentado, no falla el proceso)', (t) => {
    const { bare, dir } = repoNoLocal(t);
    const r = git(dir, ['push', '--no-verify', 'origin', 'main'], { env: conClaude() });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(sha(bare, 'refs/heads/main'), head(dir));
  });
});

// ---------------------------------------------------------------- C6
describe('V-C6: remotos locales o sin remotos no se protegen', () => {
  test('sin remotos: commit, merge y push a main pasan', (t) => {
    const dir = crearRepo(t, {});
    const c = git(dir, ['commit', '-q', '--allow-empty', '-m', 'uno'], { env: conClaude() });
    assert.equal(c.status, 0, c.stderr);
    git(dir, ['switch', '-q', '-c', 'otra'], { env: conClaude() });
    git(dir, ['commit', '-q', '--allow-empty', '-m', 'otra'], { env: conClaude() });
    git(dir, ['switch', '-q', 'main'], { env: conClaude() });
    const m = git(dir, ['merge', '--ff-only', 'otra'], { env: conClaude() });
    assert.equal(m.status, 0, m.stderr);

    // El push va por ruta, así el repo sigue "sin remotos".
    const bare = crearBare(t);
    const p = git(dir, ['push', '-q', ruta(bare), 'main'], { env: conClaude() });
    assert.equal(p.status, 0, p.stderr);
    assert.equal(sha(bare, 'refs/heads/main'), head(dir));
  });

  const variantes = [
    ['C:/...', (bare) => ruta(bare)],
    ['C:\\...', (bare) => ruta(bare).replace(/\//g, '\\')],
    ['/c/...', (bare) => {
      const f = ruta(bare);
      return `/${f[0].toLowerCase()}${f.slice(2)}`;
    }],
    ['file://...', (bare) => `file:///${ruta(bare)}`],
    ['./x', (bare) => `../${path.basename(bare)}`],
  ];

  for (const [nombre, url] of variantes) {
    test(`commit y push a main con remoto ${nombre} pasan`, (t) => {
      const padre = tmp(t, 'verif-local-');
      const bare = path.join(padre, 'remoto.git');
      assert.equal(git(padre, ['init', '--bare', '-q', '-b', 'main', 'remoto.git']).status, 0);
      const vacio = tmp(t, 'verif-vacio-');
      git(bare, ['config', 'core.hooksPath', ruta(vacio)]);

      const dir = path.join(padre, 'repo');
      fs.mkdirSync(dir);
      assert.equal(git(dir, ['init', '-q', '-b', 'main']).status, 0);
      git(dir, ['config', 'user.name', 'Verif']);
      git(dir, ['config', 'user.email', 'verif@example.com']);
      git(dir, ['config', 'core.hooksPath', ruta(GANCHOS)]);
      git(dir, ['remote', 'add', 'origin', url(bare)]);

      const c = git(dir, ['commit', '-q', '--allow-empty', '-m', 'uno'], { env: conClaude() });
      assert.equal(c.status, 0, c.stderr);
      const p = git(dir, ['push', '-q', 'origin', 'main'], { env: conClaude() });
      assert.equal(p.status, 0, p.stderr);
      assert.equal(sha(bare, 'refs/heads/main'), head(dir));
    });
  }
});

// ---------------------------------------------------------------- C7
describe('V-C7: encadenado con los ganchos locales', () => {
  test('pre-commit local corre y el commit pasa; si sale 23, el commit falla', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir, 'base');
    const marca = path.join(tmp(t, 'verif-marca-'), 'pc.txt');
    ganchoLocal(dir, 'pre-commit', `#!/bin/sh\necho corrio > "${ruta(marca)}"\n`);
    git(dir, ['switch', '-q', '-c', 'feat'], { env: base() });

    const r = git(dir, ['commit', '-q', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim(), 'corrio');

    const dir2 = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir2, 'base');
    ganchoLocal(
      dir2,
      'pre-commit',
      '#!/bin/sh\necho "pre-commit propio: falta el ticket" >&2\nexit 23\n',
    );
    git(dir2, ['switch', '-q', '-c', 'feat'], { env: base() });
    const antes = head(dir2);
    const r2 = git(dir2, ['commit', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.notEqual(r2.status, 0);
    assert.match(r2.stderr, /pre-commit propio: falta el ticket/);
    assert.equal(head(dir2), antes);

    // El encadenado devuelve el código del gancho local, no otro.
    const directo = run('sh', [path.join(GANCHOS, 'pre-commit')], {
      cwd: dir2,
      env: conClaude(),
    });
    assert.equal(directo.status, 23);
    assert.match(directo.stderr, /pre-commit propio: falta el ticket/);
  });

  test('pre-push local recibe la entrada completa con sus cuatro campos', (t) => {
    const bare = crearBare(t);
    const dir = crearRepo(t, { remoto: ruta(bare) });
    const marca = path.join(tmp(t, 'verif-marca-'), 'pp.txt');
    ganchoLocal(dir, 'pre-push', `#!/bin/sh\n{ echo "args=$*"; cat; } > "${ruta(marca)}"\n`);
    git(dir, ['switch', '-q', '-c', 'feat'], { env: base() });
    commit(dir, 'x');

    const r = git(dir, ['push', '-q', 'origin', 'feat'], { env: conClaude() });
    assert.equal(r.status, 0, r.stderr);
    const texto = fs.readFileSync(marca, 'utf8');
    const linea = texto.split('\n').find((l) => /refs\/heads\/feat/.test(l) && /refs\/heads\//.test(l));
    assert.ok(linea, `falta la línea de la ref: ${texto}`);
    assert.match(linea, /^refs\/heads\/feat [0-9a-f]{40} refs\/heads\/feat /);
    assert.match(texto, /args=origin/);
  });

  test('reference-transaction local también corre', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir, 'base');
    const marca = path.join(tmp(t, 'verif-marca-'), 'rt.txt');
    ganchoLocal(dir, 'reference-transaction', `#!/bin/sh\n{ echo "estado=$1"; cat; } >> "${ruta(marca)}"\n`);
    const r = git(dir, ['branch', 'nueva'], { env: conClaude() });
    assert.equal(r.status, 0, r.stderr);
    const texto = fs.readFileSync(marca, 'utf8');
    assert.match(texto, /estado=prepared/);
    assert.match(texto, /estado=committed/);
    assert.match(texto, /refs\/heads\/nueva/);
  });

  test('en un worktree el gancho local es el del repo principal', (t) => {
    const dir = crearRepo(t, {});
    commit(dir, 'base');
    const marca = path.join(tmp(t, 'verif-marca-'), 'wt.txt');
    ganchoLocal(dir, 'pre-commit', `#!/bin/sh\necho worktree > "${ruta(marca)}"\n`);
    const wt = path.join(tmp(t, 'verif-wt-'), 'wt');
    assert.equal(git(dir, ['worktree', 'add', '-q', wt, '-b', 'wt-rama']).status, 0);
    const r = git(wt, ['commit', '-q', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim(), 'worktree');
  });

  test('cuando el propio gancho y el local dejan pasar, nada se bloquea', (t) => {
    const dir = crearRepo(t, {});
    commit(dir, 'base');
    ganchoLocal(dir, 'pre-commit', '#!/bin/sh\nexit 0\n');
    const r = git(dir, ['commit', '-q', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.equal(r.status, 0, r.stderr);
  });
});

// ---------------------------------------------------------------- C8
describe('V-C8: rápido y seguro ante errores', () => {
  test('sin CLAUDECODE no se lanza ningún comando de git (git falso que registra)', (t) => {
    const dir = crearRepo(t, {});
    const binBase = tmp(t, 'verif-bin-');
    const bin = path.join(binBase, 'bin');
    const llamadas = path.join(binBase, 'llamadas.txt');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\necho "git $*" >> "${ruta(llamadas)}"\nexit 127\n`);
    fs.chmodSync(path.join(bin, 'git'), 0o755);

    const marca = path.join(tmp(t, 'verif-marca-'), 'c8.txt');
    ganchoLocal(dir, 'pre-commit', `#!/bin/sh\necho local > "${ruta(marca)}"\n`);

    const env = base({ PATH: `${ruta(bin)}${path.delimiter}${process.env.PATH}` });
    const r = run('sh', [path.join(GANCHOS, 'pre-commit')], { cwd: dir, env });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim(), 'local');
    assert.equal(fs.existsSync(llamadas), false, 'el gancho llamó a git sin CLAUDECODE');

    const r2 = run('sh', [path.join(GANCHOS, 'pre-push'), 'origin', URL_NO_LOCAL], {
      cwd: dir,
      env,
      input: `${CERO} ${'b'.repeat(40)} refs/heads/main ${CERO}\n`,
    });
    assert.equal(r2.status, 0, r2.stderr);
    assert.equal(fs.existsSync(llamadas), false, 'pre-push llamó a git sin CLAUDECODE');
  });

  test('si git interno falla de forma inesperada con main en juego, se rechaza (lado seguro)', (t) => {
    const dir = crearRepo(t, {});
    const binBase = tmp(t, 'verif-bin2-');
    const bin = path.join(binBase, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexit 128\n');
    fs.chmodSync(path.join(bin, 'git'), 0o755);
    const env = conClaude({ PATH: `${ruta(bin)}${path.delimiter}${process.env.PATH}` });

    const r = run('sh', [path.join(GANCHOS, 'reference-transaction'), 'prepared'], {
      cwd: dir,
      env,
      input: `aaaa ${'c'.repeat(40)} refs/heads/main\n`,
    });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
  });

  test('reference-transaction solo decide en prepared: committed pasa', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    const r = run('sh', [path.join(GANCHOS, 'reference-transaction'), 'committed'], {
      cwd: dir,
      env: conClaude(),
      input: `aaaa ${'d'.repeat(40)} refs/heads/main\n`,
    });
    assert.equal(r.status, 0, r.stderr);
  });

  test('actualización de una etiqueta llamada main no se bloquea', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commit(dir, 'base');
    const r = git(dir, ['tag', '-f', 'main', 'HEAD'], { env: conClaude() });
    assert.equal(r.status, 0, r.stderr);
  });

  test('un fetch con muchas ramas termina rápido', (t) => {
    const bare = crearBare(t);
    const origen = crearRepo(t, { ganchos: false });
    commit(origen, 'base');
    git(origen, ['remote', 'add', 'origin', ruta(bare)]);
    git(origen, ['push', '-q', 'origin', 'main']);
    for (let i = 0; i < 30; i += 1) git(origen, ['branch', `r-${i}`]);
    git(origen, ['push', '-q', 'origin', '--all']);

    const dir = crearRepo(t, { remoto: ruta(bare) });
    const inicio = Date.now();
    const r = git(dir, ['fetch', '-q', 'origin'], { env: conClaude() });
    const ms = Date.now() - inicio;
    assert.equal(r.status, 0, r.stderr);
    assert.ok(ms < 20000, `fetch demasiado lento: ${ms} ms`);
  });
});
