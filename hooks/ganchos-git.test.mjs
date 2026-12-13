import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const GANCHOS = path.join(AQUI, 'git');
const RAIZ = path.resolve(AQUI, '..');
const CERO = '0'.repeat(40);
const URL_NO_LOCAL = 'https://github.com/x/y.git';
const GANCHOS_CONOCIDOS = [
  'applypatch-msg',
  'pre-applypatch',
  'post-applypatch',
  'pre-commit',
  'pre-merge-commit',
  'prepare-commit-msg',
  'commit-msg',
  'post-commit',
  'pre-rebase',
  'post-checkout',
  'post-merge',
  'pre-push',
  'pre-receive',
  'update',
  'proc-receive',
  'post-receive',
  'post-update',
  'reference-transaction',
  'pre-auto-gc',
  'post-rewrite',
  'sendemail-validate',
  'fsmonitor-watchman',
  'p4-changelist',
  'p4-prepare-changelist',
  'p4-post-changelist',
  'p4-pre-submit',
  'post-index-change',
];

// Entorno controlado: sin CLAUDECODE salvo que la prueba lo pida, con
// identidad fija y sin variables de git del proceso padre.
function entorno(extra = {}) {
  const e = { ...process.env };
  delete e.CLAUDECODE;
  for (const clave of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_PREFIX',
    'GIT_COMMON_DIR',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  ]) {
    delete e[clave];
  }
  e.GIT_TERMINAL_PROMPT = '0';
  e.GIT_AUTHOR_NAME = 'Prueba';
  e.GIT_AUTHOR_EMAIL = 'prueba@example.com';
  e.GIT_COMMITTER_NAME = 'Prueba';
  e.GIT_COMMITTER_EMAIL = 'prueba@example.com';
  return Object.assign(e, extra);
}

function conClaude(extra = {}) {
  return entorno({ CLAUDECODE: '1', ...extra });
}

function ejecutar(programa, args, { cwd, env, input } = {}) {
  return spawnSync(programa, args, {
    cwd,
    env: env ?? entorno(),
    input,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 20 * 1024 * 1024,
  });
}

function git(cwd, args, { env, input } = {}) {
  return ejecutar('git', args, { cwd, env, input });
}

function ruta(p) {
  return p.replace(/\\/g, '/');
}

let contador = 0;

function carpeta(t, prefijo = 'ganchos-git-') {
  contador += 1;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefijo}${contador}-`));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function crearRepo(t, { rama = 'main', remoto = null, ganchos = true } = {}) {
  const dir = carpeta(t);
  assert.equal(git(dir, ['init', '-q', '-b', rama]).status, 0);
  git(dir, ['config', 'user.name', 'Prueba']);
  git(dir, ['config', 'user.email', 'prueba@example.com']);
  git(dir, ['config', 'commit.gpgsign', 'false']);
  git(dir, ['config', 'tag.gpgsign', 'false']);
  if (ganchos) {
    git(dir, ['config', 'core.hooksPath', ruta(GANCHOS)]);
  }
  if (remoto) {
    assert.equal(git(dir, ['remote', 'add', 'origin', remoto]).status, 0);
  }
  return dir;
}

function crearBare(t, rama = 'main') {
  const dir = carpeta(t, 'ganchos-bare-');
  assert.equal(git(dir, ['init', '--bare', '-q', '-b', rama]).status, 0);
  // Aislar el servidor de los ganchos del entorno de la suite.
  const vacio = carpeta(t, 'ganchos-vacio-');
  git(dir, ['config', 'core.hooksPath', ruta(vacio)]);
  return dir;
}

function commit(dir, mensaje, archivo = null, env = entorno()) {
  if (archivo) {
    fs.writeFileSync(path.join(dir, archivo), `${mensaje}\n`);
  }
  assert.equal(git(dir, ['add', '-A'], { env }).status, 0);
  const r = git(dir, ['commit', '-q', '--allow-empty', '-m', mensaje], { env });
  assert.equal(r.status, 0, `commit de preparación falló: ${r.stderr}`);
  return rev(dir, 'HEAD');
}

function commitSinGanchos(dir, mensaje, archivo = null) {
  return commit(dir, mensaje, archivo, entorno());
}

function rev(dir, ref) {
  const r = git(dir, ['rev-parse', ref], { env: entorno() });
  assert.equal(r.status, 0, `rev-parse ${ref} falló: ${r.stderr}`);
  return r.stdout.trim();
}

function head(dir) {
  return rev(dir, 'HEAD');
}

function ramaActual(dir) {
  return git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'], { env: entorno() })
    .stdout.trim();
}

function ganchoLocal(dir, nombre, contenido) {
  const comun = path.resolve(
    dir,
    git(dir, ['rev-parse', '--git-common-dir'], { env: entorno() }).stdout.trim(),
  );
  const destino = path.join(comun, 'hooks', nombre);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, contenido);
  fs.chmodSync(destino, 0o755);
  return destino;
}

// Un git falso que registra cada llamada y falla, para vigilar que los
// ganchos no lancen comandos de git cuando no deben.
function gitFalso(t, extra = {}) {
  const base = carpeta(t, 'ganchos-bin-');
  const bin = path.join(base, 'bin');
  const llamadas = path.join(base, 'llamadas.txt');
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, 'git'),
    `#!/bin/sh\necho "git $*" >> "${ruta(llamadas)}"\nexit 127\n`,
  );
  fs.chmodSync(path.join(bin, 'git'), 0o755);
  const env = entorno({
    PATH: `${ruta(bin)}${path.delimiter}${process.env.PATH}`,
    ...extra,
  });
  return { env, llamadas };
}

// Deja main local por delante de la main del bare, con la URL configurada
// como no local y reescrita al bare con insteadOf.
function repoConRemotoNoLocal(t, { rama = 'main' } = {}) {
  const bare = crearBare(t, rama);
  const base = crearRepo(t, { rama, ganchos: false });
  commitSinGanchos(base, 'base');
  git(base, ['remote', 'add', 'origin', ruta(bare)]);
  assert.equal(git(base, ['push', '-q', 'origin', rama]).status, 0);
  const dir = crearRepo(t, { rama, remoto: URL_NO_LOCAL });
  assert.equal(git(dir, ['config', `url.${ruta(bare)}.insteadOf`, URL_NO_LOCAL]).status, 0);
  assert.equal(git(dir, ['fetch', '-q', 'origin'], { env: entorno() }).status, 0);
  assert.equal(git(dir, ['reset', '-q', '--hard', `origin/${rama}`], { env: entorno() }).status, 0);
  const adelanto = commitSinGanchos(dir, 'adelanto');
  assert.equal(git(dir, ['branch', 'feat']).status, 0);
  git(dir, ['branch', '--set-upstream-to', `origin/${rama}`, rama]);
  return { bare, base, dir, adelanto };
}

// ---------------------------------------------------------------------------
describe('C1: commit en main o master con remoto no local', () => {
  for (const rama of ['main', 'master']) {
    test(`commit directo en ${rama} se rechaza y no mueve la rama`, (t) => {
      const dir = crearRepo(t, { rama, remoto: URL_NO_LOCAL });
      const antes = commitSinGanchos(dir, 'inicial');

      const r = git(dir, ['commit', '--allow-empty', '-m', 'x'], { env: conClaude() });

      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /rama nueva/i);
      assert.match(r.stderr, /PR/);
      assert.match(r.stderr, new RegExp(rama));
      assert.equal(head(dir), antes);
    });
  }

  const formas = [
    ['bash -c con if', ['bash', ['-c', 'if true; then git commit --allow-empty -m x; fi']]],
    ['subshell', ['sh', ['-c', '(git commit --allow-empty -m x)']]],
    ['llaves', ['sh', ['-c', '{ git commit --allow-empty -m x; }']]],
  ];

  for (const [nombre, [programa, args]] of formas) {
    test(`commit en main escrito como ${nombre} se rechaza`, (t) => {
      const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
      const antes = commitSinGanchos(dir, 'inicial');

      const r = ejecutar(programa, args, { cwd: dir, env: conClaude() });

      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /rama nueva/i);
      assert.equal(head(dir), antes);
    });
  }

  test('git -c user.name=a commit en main se rechaza', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    const antes = commitSinGanchos(dir, 'inicial');

    const r = git(dir, ['-c', 'user.name=a', 'commit', '--allow-empty', '-m', 'x'], {
      env: conClaude(),
    });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /rama nueva/i);
    assert.equal(head(dir), antes);
  });
});

// ---------------------------------------------------------------------------
describe('C2: otras formas de mover main hacia un commit ajeno', () => {
  test('merge fast-forward de otra rama se rechaza', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commitSinGanchos(dir, 'base');
    assert.equal(git(dir, ['switch', '-q', '-c', 'otra'], { env: entorno() }).status, 0);
    commitSinGanchos(dir, 'otra');
    assert.equal(git(dir, ['switch', '-q', 'main'], { env: entorno() }).status, 0);
    const antes = head(dir);

    const r = git(dir, ['merge', '--ff-only', 'otra'], { env: conClaude() });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(head(dir), antes);
  });

  test('merge con commit se rechaza', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commitSinGanchos(dir, 'base');
    assert.equal(git(dir, ['switch', '-q', '-c', 'otra'], { env: entorno() }).status, 0);
    commitSinGanchos(dir, 'otra');
    assert.equal(git(dir, ['switch', '-q', 'main'], { env: entorno() }).status, 0);
    const antes = head(dir);

    const r = git(dir, ['merge', '--no-ff', '-m', 'm', 'otra'], { env: conClaude() });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(head(dir), antes);
  });

  test('cherry-pick se rechaza', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commitSinGanchos(dir, 'base');
    assert.equal(git(dir, ['switch', '-q', '-c', 'otra'], { env: entorno() }).status, 0);
    const ajeno = commitSinGanchos(dir, 'otra', 'ajeno.txt');
    assert.equal(git(dir, ['switch', '-q', 'main'], { env: entorno() }).status, 0);
    const antes = head(dir);

    const r = git(dir, ['cherry-pick', ajeno], { env: conClaude() });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(head(dir), antes);
  });

  test('revert se rechaza', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commitSinGanchos(dir, 'base', 'base.txt');
    commitSinGanchos(dir, 'segundo', 'segundo.txt');
    const antes = head(dir);

    const r = git(dir, ['revert', '--no-edit', 'HEAD'], { env: conClaude() });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(head(dir), antes);
  });

  test('git am se rechaza', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commitSinGanchos(dir, 'base');
    assert.equal(git(dir, ['switch', '-q', '-c', 'otra'], { env: entorno() }).status, 0);
    commitSinGanchos(dir, 'otra', 'parche.txt');
    const parche = git(dir, ['format-patch', '-1', '--stdout', 'otra'], {
      env: entorno(),
    }).stdout;
    assert.equal(git(dir, ['switch', '-q', 'main'], { env: entorno() }).status, 0);
    const antes = head(dir);

    const r = git(dir, ['am'], { env: conClaude(), input: parche });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(head(dir), antes);
  });

  test('git reset --hard a un commit de otra rama se rechaza', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commitSinGanchos(dir, 'base');
    assert.equal(git(dir, ['switch', '-q', '-c', 'otra'], { env: entorno() }).status, 0);
    const ajeno = commitSinGanchos(dir, 'otra', 'otra.txt');
    assert.equal(git(dir, ['switch', '-q', 'main'], { env: entorno() }).status, 0);
    const antes = head(dir);

    const r = git(dir, ['reset', '--hard', ajeno], { env: conClaude() });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(head(dir), antes);
  });

  test('formas forzadas que llegan con viejo en ceros se rechazan', (t) => {
    const casos = [
      ['git branch -f', (dir, ajeno) => git(dir, ['branch', '-f', 'main', ajeno], { env: conClaude() })],
      ['git update-ref', (dir, ajeno) => git(dir, ['update-ref', 'refs/heads/main', ajeno], { env: conClaude() })],
      ['git checkout -B', (dir, ajeno) => git(dir, ['checkout', '-B', 'main', ajeno], { env: conClaude() })],
    ];

    for (const [nombre, ejecutarCaso] of casos) {
      const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
      commitSinGanchos(dir, 'base');
      assert.equal(git(dir, ['switch', '-q', '-c', 'otra'], { env: entorno() }).status, 0);
      const ajeno = commitSinGanchos(dir, 'otra', 'otra.txt');
      const antes = rev(dir, 'refs/heads/main');

      const r = ejecutarCaso(dir, ajeno);

      assert.notEqual(r.status, 0, `${nombre} debió fallar`);
      assert.match(r.stderr, /Gancho reference-transaction/, nombre);
      assert.equal(rev(dir, 'refs/heads/main'), antes, `${nombre} movió main`);
    }
  });

  test('el primer commit en main sin nacer se rechaza', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });

    const r = git(dir, ['commit', '--allow-empty', '-m', 'x'], { env: conClaude() });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.notEqual(
      git(dir, ['rev-parse', '--verify', 'refs/heads/main'], { env: entorno() }).status,
      0,
    );
  });
});

// ---------------------------------------------------------------------------
describe('C3: lo que sí pasa con remoto no local', () => {
  test('commit en rama de trabajo, switch main y borrar rama', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commitSinGanchos(dir, 'base');

    assert.equal(git(dir, ['switch', '-q', '-c', 'feat'], { env: conClaude() }).status, 0);
    const enFeat = git(dir, ['commit', '-q', '--allow-empty', '-m', 'x'], {
      env: conClaude(),
    });
    assert.equal(enFeat.status, 0, enFeat.stderr);
    assert.equal(git(dir, ['switch', '-q', 'main'], { env: conClaude() }).status, 0);
    const borrar = git(dir, ['branch', '-D', 'feat'], { env: conClaude() });
    assert.equal(borrar.status, 0, borrar.stderr);
    assert.equal(ramaActual(dir), 'main');
  });

  test('git reset --hard origin/main y merge --ff-only origin/main pasan', (t) => {
    const { bare, base, dir } = repoConRemotoNoLocal(t);
    assert.equal(rev(bare, 'refs/heads/main'), rev(dir, 'refs/remotes/origin/main'));

    const reset = git(dir, ['reset', '--hard', 'origin/main'], { env: conClaude() });
    assert.equal(reset.status, 0, reset.stderr);
    assert.equal(head(dir), rev(dir, 'refs/remotes/origin/main'));

    commitSinGanchos(base, 'avance', 'avance.txt');
    assert.equal(git(base, ['push', '-q', 'origin', 'main']).status, 0);
    assert.equal(git(dir, ['fetch', '-q', 'origin'], { env: conClaude() }).status, 0);

    const merge = git(dir, ['merge', '--ff-only', 'origin/main'], { env: conClaude() });
    assert.equal(merge.status, 0, merge.stderr);
    assert.equal(head(dir), rev(dir, 'refs/remotes/origin/main'));
  });

  test('git pull de main cuando avanza a un commit de origin/main pasa', (t) => {
    const { base, dir } = repoConRemotoNoLocal(t);
    assert.equal(git(dir, ['reset', '-q', '--hard', 'origin/main'], { env: entorno() }).status, 0);
    assert.equal(head(dir), rev(dir, 'refs/remotes/origin/main'));

    commitSinGanchos(base, 'avance', 'avance.txt');
    assert.equal(git(base, ['push', '-q', 'origin', 'main']).status, 0);

    const pull = git(dir, ['pull', '-q', '--ff-only', 'origin', 'main'], {
      env: conClaude(),
    });
    assert.equal(pull.status, 0, pull.stderr);
    assert.equal(head(dir), rev(dir, 'refs/remotes/origin/main'));
  });

  test('git clone de un remoto no local crea main', (t) => {
    const bare = crearBare(t);
    const origen = crearRepo(t, { ganchos: false });
    commitSinGanchos(origen, 'base');
    git(origen, ['remote', 'add', 'origin', ruta(bare)]);
    assert.equal(git(origen, ['push', '-q', 'origin', 'main']).status, 0);

    const padre = carpeta(t, 'ganchos-clon-');
    const destino = path.join(padre, 'clon');
    const clon = ejecutar(
      'git',
      [
        '-c',
        `core.hooksPath=${ruta(GANCHOS)}`,
        '-c',
        `url.${ruta(bare)}.insteadOf=${URL_NO_LOCAL}`,
        'clone',
        '-q',
        URL_NO_LOCAL,
        destino,
      ],
      { cwd: padre, env: conClaude() },
    );

    assert.equal(clon.status, 0, clon.stderr);
    assert.equal(ramaActual(destino), 'main');
    assert.equal(head(destino), rev(bare, 'refs/heads/main'));
  });

  test('git fetch con ganchos activos pasa', (t) => {
    const { dir } = repoConRemotoNoLocal(t);
    const r = git(dir, ['fetch', '-q', 'origin'], { env: conClaude() });
    assert.equal(r.status, 0, r.stderr);
  });

  test('borrar la rama local main se rechaza y borrar otra rama pasa', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    const base = commitSinGanchos(dir, 'base');
    assert.equal(git(dir, ['switch', '-q', '-c', 'feat'], { env: entorno() }).status, 0);
    commitSinGanchos(dir, 'en feat');
    assert.equal(git(dir, ['branch', 'otra'], { env: entorno() }).status, 0);

    const r = git(dir, ['update-ref', '-d', 'refs/heads/main'], { env: conClaude() });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(rev(dir, 'refs/heads/main'), base);

    const otra = git(dir, ['branch', '-D', 'otra'], { env: conClaude() });
    assert.equal(otra.status, 0, otra.stderr);
    assert.notEqual(
      git(dir, ['rev-parse', '--verify', 'refs/heads/otra'], { env: entorno() }).status,
      0,
    );
  });
});

// ---------------------------------------------------------------------------
describe('C4: sin CLAUDECODE nada se bloquea', () => {
  for (const valor of [undefined, '']) {
    const etiqueta = valor === undefined ? 'ausente' : 'vacía';
    test(`CLAUDECODE ${etiqueta}: commit, merge y push a main pasan`, (t) => {
      const { bare, base, dir } = repoConRemotoNoLocal(t);
      commitSinGanchos(dir, 'adelanto local');

      const env = valor === undefined ? entorno() : entorno({ CLAUDECODE: '' });

      const nuevo = git(dir, ['commit', '-q', '--allow-empty', '-m', 'sin claude'], { env });
      assert.equal(nuevo.status, 0, nuevo.stderr);

      const push = git(dir, ['push', '-q', 'origin', 'main'], { env });
      assert.equal(push.status, 0, push.stderr);
      assert.equal(rev(bare, 'refs/heads/main'), head(dir));

      assert.equal(git(dir, ['switch', '-q', '-c', 'otra'], { env }).status, 0);
      const r = git(dir, ['commit', '-q', '--allow-empty', '-m', 'otra'], { env });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(git(dir, ['switch', '-q', 'main'], { env }).status, 0);

      const antes = head(dir);
      const merge = git(dir, ['merge', '--ff-only', 'otra'], { env });
      assert.equal(merge.status, 0, merge.stderr);
      assert.notEqual(head(dir), antes);
    });
  }
});

// ---------------------------------------------------------------------------
describe('C5: push a main o master de un remoto no local', () => {
  test('todas las formas de empujar a main fallan y el remoto no cambia', (t) => {
    const { bare, dir } = repoConRemotoNoLocal(t);
    const antesRemoto = rev(bare, 'refs/heads/main');

    const formas = [
      ['git push', ['push']],
      ['git push origin main', ['push', 'origin', 'main']],
      ['git push origin feat:main', ['push', 'origin', 'feat:main']],
      ['git push origin HEAD:main', ['push', 'origin', 'HEAD:main']],
      ['git push origin main:', ['push', 'origin', 'main:']],
      ['git push origin +main', ['push', 'origin', '+main']],
      ['git push origin :main', ['push', 'origin', ':main']],
      ['git push --all', ['push', '--all']],
      ['git push --mirror', ['push', '--mirror']],
    ];

    for (const [nombre, args] of formas) {
      const r = git(dir, args, { env: conClaude() });
      assert.notEqual(r.status, 0, `${nombre} debió fallar`);
      if (nombre === 'git push origin main:') {
        // Git 2.53 rechaza este refspec antes de llegar al gancho.
        assert.match(r.stderr, /invalid refspec|Gancho pre-push/, nombre);
      } else {
        assert.match(r.stderr, /Gancho pre-push/, `${nombre} debió rechazarse en pre-push`);
      }
      assert.equal(rev(bare, 'refs/heads/main'), antesRemoto, `${nombre} movió el remoto`);
    }
  });

  test('push de otra rama y de tags pasa', (t) => {
    const { bare, dir } = repoConRemotoNoLocal(t);

    const rama = git(dir, ['push', '-q', 'origin', 'feat'], { env: conClaude() });
    assert.equal(rama.status, 0, rama.stderr);
    assert.equal(rev(bare, 'refs/heads/feat'), rev(dir, 'refs/heads/feat'));

    assert.equal(git(dir, ['tag', 'v1']).status, 0);
    const tags = git(dir, ['push', '-q', '--tags'], { env: conClaude() });
    assert.equal(tags.status, 0, tags.stderr);
    assert.equal(rev(bare, 'refs/tags/v1'), rev(dir, 'refs/tags/v1'));
  });

  test('push a master de un remoto no local se rechaza', (t) => {
    const { bare, dir } = repoConRemotoNoLocal(t, { rama: 'master' });
    const antesRemoto = rev(bare, 'refs/heads/master');

    const r = git(dir, ['push', 'origin', 'master'], { env: conClaude() });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho pre-push/);
    assert.equal(rev(bare, 'refs/heads/master'), antesRemoto);
  });
});

// ---------------------------------------------------------------------------
describe('C6: remotos locales o sin remotos no se protegen', () => {
  test('sin remotos, commit y merge en main pasan', (t) => {
    const dir = crearRepo(t, {});
    const uno = git(dir, ['commit', '-q', '--allow-empty', '-m', 'uno'], { env: conClaude() });
    assert.equal(uno.status, 0, uno.stderr);

    assert.equal(git(dir, ['switch', '-q', '-c', 'otra'], { env: conClaude() }).status, 0);
    assert.equal(git(dir, ['commit', '-q', '--allow-empty', '-m', 'otra'], { env: conClaude() }).status, 0);
    assert.equal(git(dir, ['switch', '-q', 'main'], { env: conClaude() }).status, 0);
    const merge = git(dir, ['merge', '--ff-only', 'otra'], { env: conClaude() });
    assert.equal(merge.status, 0, merge.stderr);
  });

  test('commit y push a main con remoto de ruta absoluta pasan', (t) => {
    const bare = crearBare(t);
    const dir = crearRepo(t, { remoto: ruta(bare) });

    const uno = git(dir, ['commit', '-q', '--allow-empty', '-m', 'uno'], { env: conClaude() });
    assert.equal(uno.status, 0, uno.stderr);
    const push = git(dir, ['push', '-q', 'origin', 'main'], { env: conClaude() });
    assert.equal(push.status, 0, push.stderr);
    assert.equal(rev(bare, 'refs/heads/main'), head(dir));
  });

  test('push directo a una ruta local sin remoto configurado pasa', (t) => {
    const bare = crearBare(t);
    const dir = crearRepo(t, {});
    const uno = git(dir, ['commit', '-q', '--allow-empty', '-m', 'uno'], { env: conClaude() });
    assert.equal(uno.status, 0, uno.stderr);

    const push = git(dir, ['push', '-q', ruta(bare), 'main'], { env: conClaude() });

    assert.equal(push.status, 0, push.stderr);
    assert.equal(rev(bare, 'refs/heads/main'), head(dir));
  });

  const variantes = [
    ['file://', (bare) => `file:///${ruta(bare)}`],
    ['/c/', (bare) => {
      const f = ruta(bare);
      return `/${f[0].toLowerCase()}${f.slice(2)}`;
    }],
    ['C:\\', (bare) => ruta(bare).replace(/\//g, '\\')],
  ];

  for (const [nombre, url] of variantes) {
    test(`commit y push a main con remoto ${nombre} pasan`, (t) => {
      const bare = crearBare(t);
      const dir = crearRepo(t, { remoto: url(bare) });
      const uno = git(dir, ['commit', '-q', '--allow-empty', '-m', 'uno'], { env: conClaude() });
      assert.equal(uno.status, 0, uno.stderr);
      const push = git(dir, ['push', '-q', 'origin', 'main'], { env: conClaude() });
      assert.equal(push.status, 0, push.stderr);
      assert.equal(rev(bare, 'refs/heads/main'), head(dir));
    });
  }

  test('commit y push a main con remoto ./relativo pasan', (t) => {
    const dir = crearRepo(t, {});
    assert.equal(git(dir, ['init', '--bare', '-q', '-b', 'main', 'remoto.git']).status, 0);
    const vacio = carpeta(t, 'ganchos-vacio-');
    git(path.join(dir, 'remoto.git'), ['config', 'core.hooksPath', ruta(vacio)]);
    git(dir, ['remote', 'add', 'origin', './remoto.git']);

    const uno = git(dir, ['commit', '-q', '--allow-empty', '-m', 'uno'], { env: conClaude() });
    assert.equal(uno.status, 0, uno.stderr);
    const push = git(dir, ['push', '-q', 'origin', 'main'], { env: conClaude() });
    assert.equal(push.status, 0, push.stderr);
    assert.equal(
      rev(path.join(dir, 'remoto.git'), 'refs/heads/main'),
      head(dir),
    );
  });

  test('commit y push a main con remoto ../relativo pasan', (t) => {
    const padre = carpeta(t, 'ganchos-padre-');
    const repo = path.join(padre, 'repo');
    fs.mkdirSync(repo);
    assert.equal(git(repo, ['init', '-q', '-b', 'main']).status, 0);
    git(repo, ['config', 'user.name', 'Prueba']);
    git(repo, ['config', 'user.email', 'prueba@example.com']);
    git(repo, ['config', 'core.hooksPath', ruta(GANCHOS)]);
    const bare = path.join(padre, 'remoto.git');
    assert.equal(git(padre, ['init', '--bare', '-q', '-b', 'main', 'remoto.git']).status, 0);
    git(bare, ['config', 'core.hooksPath', ruta(carpeta(t, 'ganchos-vacio-'))]);
    git(repo, ['remote', 'add', 'origin', '../remoto.git']);

    const uno = git(repo, ['commit', '-q', '--allow-empty', '-m', 'uno'], { env: conClaude() });
    assert.equal(uno.status, 0, uno.stderr);
    const push = git(repo, ['push', '-q', 'origin', 'main'], { env: conClaude() });
    assert.equal(push.status, 0, push.stderr);
    assert.equal(rev(bare, 'refs/heads/main'), head(repo));
  });
});

// ---------------------------------------------------------------------------
describe('C7: un archivo por gancho y encadenado al gancho local', () => {
  test('existe un archivo por cada gancho que git conoce', () => {
    for (const nombre of GANCHOS_CONOCIDOS) {
      const archivo = path.join(GANCHOS, nombre);
      assert.ok(fs.existsSync(archivo), `falta el gancho ${nombre}`);
      const contenido = fs.readFileSync(archivo, 'utf8');
      assert.match(contenido, /^#!\/bin\/sh/, `${nombre} sin shebang`);
    }
    // Si existiera, git lo usaria en lugar de updateInstead.
    assert.equal(fs.existsSync(path.join(GANCHOS, 'push-to-checkout')), false);
  });

  test('un pre-commit local corre y el commit en rama pasa', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'pre-commit.txt');
    ganchoLocal(dir, 'pre-commit', `#!/bin/sh\necho corrio > "${ruta(marca)}"\n`);
    assert.equal(git(dir, ['switch', '-q', '-c', 'feat'], { env: entorno() }).status, 0);

    const r = git(dir, ['commit', '-q', '--allow-empty', '-m', 'x'], { env: conClaude() });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim(), 'corrio');
  });

  test('un pre-commit local que sale con 23 hace fallar el commit con su mensaje', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commitSinGanchos(dir, 'base');
    ganchoLocal(
      dir,
      'pre-commit',
      '#!/bin/sh\necho "pre-commit propio: falta el ticket" >&2\nexit 23\n',
    );
    assert.equal(git(dir, ['switch', '-q', '-c', 'feat'], { env: entorno() }).status, 0);
    const antes = head(dir);

    const r = git(dir, ['commit', '--allow-empty', '-m', 'x'], { env: conClaude() });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /pre-commit propio: falta el ticket/);
    assert.equal(head(dir), antes);

    // El encadenado devuelve el código del gancho local, no otro.
    const directo = ejecutar('sh', [path.join(GANCHOS, 'pre-commit')], {
      cwd: dir,
      env: conClaude(),
    });
    assert.equal(directo.status, 23);
    assert.match(directo.stderr, /pre-commit propio: falta el ticket/);
  });

  test('un pre-push local recibe argumentos y la entrada completa', (t) => {
    const bare = crearBare(t);
    const dir = crearRepo(t, { remoto: ruta(bare) });
    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'pre-push.txt');
    ganchoLocal(
      dir,
      'pre-push',
      `#!/bin/sh\n{ echo "args=$*"; cat; } > "${ruta(marca)}"\n`,
    );
    assert.equal(git(dir, ['switch', '-q', '-c', 'feat'], { env: entorno() }).status, 0);
    commitSinGanchos(dir, 'x');

    const r = git(dir, ['push', '-q', 'origin', 'feat'], { env: conClaude() });

    assert.equal(r.status, 0, r.stderr);
    const texto = fs.readFileSync(marca, 'utf8');
    assert.match(texto, /args=origin/);
    assert.match(texto, /refs\/heads\/feat/);
  });

  test('un reference-transaction local también corre', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commitSinGanchos(dir, 'base');
    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'ref-tx.txt');
    ganchoLocal(
      dir,
      'reference-transaction',
      `#!/bin/sh\n{ echo "estado=$1"; cat; } >> "${ruta(marca)}"\n`,
    );

    const r = git(dir, ['branch', 'nueva'], { env: conClaude() });

    assert.equal(r.status, 0, r.stderr);
    const texto = fs.readFileSync(marca, 'utf8');
    // El gancho local corre en prepared y en committed, cada uno por separado.
    assert.match(texto, /estado=prepared/);
    assert.match(texto, /estado=committed/);
    assert.match(texto, /refs\/heads\/nueva/);
  });

  test('en un worktree el gancho local es el del repo principal', (t) => {
    const dir = crearRepo(t, {});
    commitSinGanchos(dir, 'base');
    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'worktree.txt');
    ganchoLocal(dir, 'pre-commit', `#!/bin/sh\necho worktree > "${ruta(marca)}"\n`);
    const wt = path.join(carpeta(t, 'ganchos-wt-'), 'wt');
    assert.equal(git(dir, ['worktree', 'add', '-q', wt, '-b', 'wt-rama']).status, 0);

    const r = git(wt, ['commit', '-q', '--allow-empty', '-m', 'x'], { env: conClaude() });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim(), 'worktree');
  });

  test('en un worktree sin GIT_DIR lee la ruta del archivo .git', (t) => {
    const dir = crearRepo(t, {});
    commitSinGanchos(dir, 'base');
    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'worktree-directo.txt');
    ganchoLocal(dir, 'pre-commit', `#!/bin/sh\necho directo > "${ruta(marca)}"\n`);
    const wt = path.join(carpeta(t, 'ganchos-wt-'), 'wt');
    assert.equal(git(dir, ['worktree', 'add', '-q', wt, '-b', 'wt-directo']).status, 0);

    // entorno() no define GIT_DIR: el gancho debe resolver el worktree por
    // el archivo .git.
    const r = ejecutar('sh', [path.join(GANCHOS, 'pre-commit')], {
      cwd: wt,
      env: entorno(),
    });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim(), 'directo');
  });

  test('en un repo bare usa el gancho local de su carpeta hooks', (t) => {
    const bare = crearBare(t);
    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'bare.txt');
    const destino = path.join(bare, 'hooks', 'pre-receive');
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, `#!/bin/sh\necho bare > "${ruta(marca)}"\n`);
    fs.chmodSync(destino, 0o755);

    const r = ejecutar('sh', [path.join(GANCHOS, 'pre-receive')], {
      cwd: bare,
      env: entorno(),
    });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim(), 'bare');
  });
});

// ---------------------------------------------------------------------------
describe('C8: rápido y seguro ante errores', () => {
  test('sin CLAUDECODE no se lanza ningún comando de git', (t) => {
    const dir = crearRepo(t, {});
    const bin = path.join(carpeta(t, 'ganchos-bin-'), 'bin');
    const llamadas = path.join(path.dirname(bin), 'llamadas.txt');
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(bin, 'git'),
      `#!/bin/sh\necho "git $*" >> "${ruta(llamadas)}"\nexit 127\n`,
    );
    fs.chmodSync(path.join(bin, 'git'), 0o755);

    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'local.txt');
    ganchoLocal(dir, 'pre-commit', `#!/bin/sh\necho local > "${ruta(marca)}"\n`);

    const env = entorno({ PATH: `${ruta(bin)}${path.delimiter}${process.env.PATH}` });
    const r = ejecutar('sh', [path.join(GANCHOS, 'pre-commit')], { cwd: dir, env });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim(), 'local');
    assert.equal(fs.existsSync(llamadas), false, 'el gancho llamó a git sin CLAUDECODE');
  });

  test('sin CLAUDECODE reference-transaction pasa la entrada al gancho local', (t) => {
    const dir = crearRepo(t, {});
    const bin = path.join(carpeta(t, 'ganchos-bin-'), 'bin');
    const llamadas = path.join(path.dirname(bin), 'llamadas.txt');
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(bin, 'git'),
      `#!/bin/sh\necho "git $*" >> "${ruta(llamadas)}"\nexit 127\n`,
    );
    fs.chmodSync(path.join(bin, 'git'), 0o755);

    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'ref.txt');
    ganchoLocal(
      dir,
      'reference-transaction',
      `#!/bin/sh\n{ echo "estado=$1"; cat; } > "${ruta(marca)}"\n`,
    );

    const env = entorno({ PATH: `${ruta(bin)}${path.delimiter}${process.env.PATH}` });
    const r = ejecutar('sh', [path.join(GANCHOS, 'reference-transaction'), 'prepared'], {
      cwd: dir,
      env,
      input: 'aaa bbb refs/heads/main\n',
    });

    assert.equal(r.status, 0, r.stderr);
    const texto = fs.readFileSync(marca, 'utf8');
    assert.match(texto, /estado=prepared/);
    assert.match(texto, /aaa bbb refs\/heads\/main/);
    assert.equal(fs.existsSync(llamadas), false, 'el gancho llamó a git sin CLAUDECODE');
  });

  test('reference-transaction solo revisa el estado prepared', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });

    const r = ejecutar(
      'sh',
      [path.join(GANCHOS, 'reference-transaction'), 'committed'],
      { cwd: dir, env: conClaude(), input: 'aaaa bbbb refs/heads/main\n' },
    );

    assert.equal(r.status, 0, r.stderr);
  });

  test('si no hay líneas de main no se consultan remotos ni con CLAUDECODE', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    const { env, llamadas } = gitFalso(t, { CLAUDECODE: '1' });

    const r = ejecutar(
      'sh',
      [path.join(GANCHOS, 'reference-transaction'), 'prepared'],
      {
        cwd: dir,
        env,
        input: `aaaa bbbb refs/remotes/origin/main\n`,
      },
    );

    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(llamadas), false, 'consultó git sin líneas de main');
  });

  test('pre-push sin main no consulta la URL del remoto', (t) => {
    const dir = crearRepo(t, {});
    const { env, llamadas } = gitFalso(t, { CLAUDECODE: '1' });

    const r = ejecutar(
      'sh',
      [path.join(GANCHOS, 'pre-push'), 'origin', URL_NO_LOCAL],
      {
        cwd: dir,
        env,
        input: `${CERO} ${'a'.repeat(40)} refs/heads/feat ${CERO}\n`,
      },
    );

    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(llamadas), false, 'consultó git sin empujar a main');
  });

  test('si git falla al listar remotos, una línea de main se rechaza', (t) => {
    const dir = crearRepo(t, {});
    const { env, llamadas } = gitFalso(t, { CLAUDECODE: '1' });

    const r = ejecutar(
      'sh',
      [path.join(GANCHOS, 'reference-transaction'), 'prepared'],
      { cwd: dir, env, input: 'aaaa bbbb refs/heads/main\n' },
    );

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(fs.existsSync(llamadas), true);
  });

  test('pre-push rechaza main si git falla al leer la URL', (t) => {
    const dir = crearRepo(t, {});
    const { env } = gitFalso(t, { CLAUDECODE: '1' });

    const r = ejecutar(
      'sh',
      [path.join(GANCHOS, 'pre-push'), 'origin', URL_NO_LOCAL],
      {
        cwd: dir,
        env,
        input: `refs/heads/main ${'a'.repeat(40)} refs/heads/main ${CERO}\n`,
      },
    );

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho pre-push/);
  });

  test('un fetch con muchas ramas no consulta remotos por cada ref', (t) => {
    const bare = crearBare(t);
    const origen = crearRepo(t, { ganchos: false });
    commitSinGanchos(origen, 'base');
    git(origen, ['remote', 'add', 'origin', ruta(bare)]);
    assert.equal(git(origen, ['push', '-q', 'origin', 'main']).status, 0);
    for (let i = 0; i < 40; i += 1) {
      git(origen, ['branch', `rama-${i}`]);
    }
    assert.equal(git(origen, ['push', '-q', 'origin', '--all']).status, 0);

    const dir = crearRepo(t, { remoto: ruta(bare) });
    const inicio = Date.now();
    const r = git(dir, ['fetch', '-q', 'origin'], { env: conClaude() });
    const transcurrido = Date.now() - inicio;

    assert.equal(r.status, 0, r.stderr);
    assert.ok(transcurrido < 20000, `fetch demasiado lento: ${transcurrido} ms`);
  });
});

// ---------------------------------------------------------------------------
describe('G2-C1: borrar main o master se rechaza', () => {
  for (const rama of ['main', 'master']) {
    const casos = [
      [
        `git branch -M feat ${rama}`,
        (dir) => git(dir, ['branch', '-M', 'feat', rama], { env: conClaude() }),
      ],
      [
        `git branch -M ${rama} estando en feat`,
        (dir) => git(dir, ['branch', '-M', rama], { env: conClaude() }),
      ],
      [
        `git branch -D ${rama}`,
        (dir) => git(dir, ['branch', '-D', rama], { env: conClaude() }),
      ],
      [
        `git update-ref -d refs/heads/${rama}`,
        (dir) =>
          git(dir, ['update-ref', '-d', `refs/heads/${rama}`], { env: conClaude() }),
      ],
    ];

    for (const [nombre, ejecutarCaso] of casos) {
      test(`${nombre} se rechaza y ${rama} no se mueve`, (t) => {
        const dir = crearRepo(t, { rama, remoto: URL_NO_LOCAL });
        const base = commitSinGanchos(dir, 'base');
        assert.equal(git(dir, ['switch', '-q', '-c', 'feat'], { env: entorno() }).status, 0);
        commitSinGanchos(dir, 'en feat', 'feat.txt');

        const r = ejecutarCaso(dir);

        assert.notEqual(r.status, 0, `${nombre} debió fallar`);
        assert.match(r.stderr, /Gancho reference-transaction/, nombre);
        assert.equal(rev(dir, `refs/heads/${rama}`), base, `${nombre} movió ${rama}`);
      });
    }
  }

  test('el borrado con 64 ceros también se rechaza', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commitSinGanchos(dir, 'base');

    const r = ejecutar('sh', [path.join(GANCHOS, 'reference-transaction'), 'prepared'], {
      cwd: dir,
      env: conClaude(),
      input: `${'a'.repeat(64)} ${'0'.repeat(64)} refs/heads/main\n`,
    });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
  });

  test('borrar otra rama con valor nuevo en ceros pasa', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commitSinGanchos(dir, 'base');
    assert.equal(git(dir, ['branch', 'feat'], { env: entorno() }).status, 0);

    const r = ejecutar('sh', [path.join(GANCHOS, 'reference-transaction'), 'prepared'], {
      cwd: dir,
      env: conClaude(),
      input: `${'b'.repeat(40)} ${CERO} refs/heads/feat\n`,
    });

    assert.equal(r.status, 0, r.stderr);
  });

  test('sin remotos no locales el borrado de main pasa', (t) => {
    const dir = crearRepo(t, {});
    commitSinGanchos(dir, 'base');
    assert.equal(git(dir, ['switch', '-q', '-c', 'feat'], { env: entorno() }).status, 0);

    const r = git(dir, ['update-ref', '-d', 'refs/heads/main'], { env: conClaude() });

    assert.equal(r.status, 0, r.stderr);
  });

  test('sin CLAUDECODE el borrado de main pasa', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commitSinGanchos(dir, 'base');
    assert.equal(git(dir, ['switch', '-q', '-c', 'feat'], { env: entorno() }).status, 0);

    const r = git(dir, ['update-ref', '-d', 'refs/heads/main'], { env: entorno() });

    assert.equal(r.status, 0, r.stderr);
  });

  test('renombrar y copiar otras ramas no se bloquea', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });
    commitSinGanchos(dir, 'base');
    assert.equal(git(dir, ['switch', '-q', '-c', 'feat'], { env: entorno() }).status, 0);

    const mover = git(dir, ['branch', '-m', 'feat', 'otra'], { env: conClaude() });
    assert.equal(mover.status, 0, mover.stderr);
    const copiar = git(dir, ['branch', '-C', 'otra', 'copia'], { env: conClaude() });
    assert.equal(copiar.status, 0, copiar.stderr);
  });
});

// ---------------------------------------------------------------------------
describe('G2-C2: la ref remota de pre-push se cuenta desde el final', () => {
  test('refspec con HEAD@{0 seconds ago} hacia main se rechaza', (t) => {
    const { bare, dir } = repoConRemotoNoLocal(t);
    const antes = rev(bare, 'refs/heads/main');

    const r = git(dir, ['push', 'origin', 'HEAD@{0 seconds ago}:refs/heads/main'], {
      env: conClaude(),
    });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho pre-push/);
    assert.equal(rev(bare, 'refs/heads/main'), antes);
  });

  test('refspec con HEAD^{/texto con espacios} hacia main se rechaza', (t) => {
    const { bare, dir } = repoConRemotoNoLocal(t);
    commitSinGanchos(dir, 'texto con espacios');
    const antes = rev(bare, 'refs/heads/main');

    const r = git(dir, ['push', 'origin', 'HEAD^{/texto con espacios}:main'], {
      env: conClaude(),
    });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho pre-push/);
    assert.equal(rev(bare, 'refs/heads/main'), antes);
  });

  test('refspec con espacios hacia master se rechaza', (t) => {
    const { bare, dir } = repoConRemotoNoLocal(t, { rama: 'master' });
    const antes = rev(bare, 'refs/heads/master');

    const r = git(dir, ['push', 'origin', 'HEAD@{0 seconds ago}:refs/heads/master'], {
      env: conClaude(),
    });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho pre-push/);
    assert.equal(rev(bare, 'refs/heads/master'), antes);
  });

  test('las mismas formas hacia otra rama pasan', (t) => {
    const { bare, dir } = repoConRemotoNoLocal(t);
    assert.equal(git(dir, ['branch', '-D', 'feat'], { env: entorno() }).status, 0);
    assert.equal(git(dir, ['branch', 'feat/x'], { env: entorno() }).status, 0);

    const rama = git(dir, ['push', 'origin', 'feat/x'], { env: conClaude() });
    assert.equal(rama.status, 0, rama.stderr);
    assert.equal(rev(bare, 'refs/heads/feat/x'), rev(dir, 'refs/heads/feat/x'));

    commitSinGanchos(dir, 'otro avance');
    const expresion = git(dir, [
      'push',
      'origin',
      'HEAD@{0 seconds ago}:refs/heads/feat/x',
    ], { env: conClaude() });
    assert.equal(expresion.status, 0, expresion.stderr);
    assert.equal(rev(bare, 'refs/heads/feat/x'), head(dir));
  });
});

// ---------------------------------------------------------------------------
describe('G2-C3: push a una URL suelta', () => {
  test('push a una URL no local escrita en el comando se rechaza', (t) => {
    const { bare, dir } = repoConRemotoNoLocal(t);
    const antes = rev(bare, 'refs/heads/main');
    assert.equal(
      git(dir, ['config', `url.${ruta(bare)}.insteadOf`, 'https://ejemplo.invalid/z.git'])
        .status,
      0,
    );

    const r = git(dir, ['push', 'https://ejemplo.invalid/z.git', 'HEAD:main'], {
      env: conClaude(),
    });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho pre-push/);
    assert.equal(rev(bare, 'refs/heads/main'), antes);
  });

  test('push directo a la ruta de un bare local pasa', (t) => {
    const { dir } = repoConRemotoNoLocal(t);
    const destino = crearBare(t);

    const r = git(dir, ['push', '-q', ruta(destino), 'HEAD:main'], { env: conClaude() });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(rev(destino, 'refs/heads/main'), head(dir));
  });

  test('push directo con file:// a un bare local pasa', (t) => {
    const { dir } = repoConRemotoNoLocal(t);
    const destino = crearBare(t);

    const r = git(dir, ['push', '-q', `file:///${ruta(destino)}`, 'HEAD:main'], {
      env: conClaude(),
    });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(rev(destino, 'refs/heads/main'), head(dir));
  });

  test('un primer argumento vacío con main se rechaza', (t) => {
    const dir = crearRepo(t, { remoto: URL_NO_LOCAL });

    const r = ejecutar('sh', [path.join(GANCHOS, 'pre-push')], {
      cwd: dir,
      env: conClaude(),
      input: `refs/heads/main ${'a'.repeat(40)} refs/heads/main ${CERO}\n`,
    });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho pre-push/);
  });

  test('un remoto con nombre y sin URL con main se rechaza', (t) => {
    const dir = crearRepo(t, {});
    assert.equal(
      git(dir, ['config', 'remote.vacio.fetch', '+refs/heads/*:refs/remotes/vacio/*'])
        .status,
      0,
    );

    const r = ejecutar('sh', [path.join(GANCHOS, 'pre-push'), 'vacio', 'vacio'], {
      cwd: dir,
      env: conClaude(),
      input: `refs/heads/main ${'a'.repeat(40)} refs/heads/main ${CERO}\n`,
    });

    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho pre-push/);
  });
});

// ---------------------------------------------------------------------------
describe('G2-C4: todas las url y pushurl de cada remoto', () => {
  test('url local con pushurl no local protege el repo y el push', (t) => {
    const { bare: noLocal, dir } = repoConRemotoNoLocal(t);
    const local = crearBare(t);
    assert.equal(git(dir, ['config', 'remote.origin.url', ruta(local)]).status, 0);
    assert.equal(git(dir, ['config', 'remote.origin.pushurl', URL_NO_LOCAL]).status, 0);
    const antesLocal = rev(dir, 'refs/heads/main');
    const antesRemoto = rev(noLocal, 'refs/heads/main');

    const commit = git(dir, ['commit', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.notEqual(commit.status, 0);
    assert.match(commit.stderr, /Gancho reference-transaction/);
    assert.equal(rev(dir, 'refs/heads/main'), antesLocal);

    const push = git(dir, ['push', 'origin', 'main'], { env: conClaude() });
    assert.notEqual(push.status, 0);
    assert.match(push.stderr, /Gancho pre-push/);
    assert.equal(rev(noLocal, 'refs/heads/main'), antesRemoto);
  });

  test('dos url, una no local, protegen el repo y el push', (t) => {
    const { bare: noLocal, dir } = repoConRemotoNoLocal(t);
    const local = crearBare(t);
    assert.equal(git(dir, ['remote', 'set-url', '--add', 'origin', ruta(local)]).status, 0);
    // --get devuelve solo la última URL, la local: hay que leerlas todas.
    assert.equal(
      git(dir, ['config', '--get', 'remote.origin.url'], { env: entorno() }).stdout.trim(),
      ruta(local),
    );
    const antesLocal = rev(dir, 'refs/heads/main');
    const antesRemoto = rev(noLocal, 'refs/heads/main');

    const commit = git(dir, ['commit', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.notEqual(commit.status, 0);
    assert.match(commit.stderr, /Gancho reference-transaction/);
    assert.equal(rev(dir, 'refs/heads/main'), antesLocal);

    const push = git(dir, ['push', 'origin', 'main'], { env: conClaude() });
    assert.notEqual(push.status, 0);
    assert.match(push.stderr, /Gancho pre-push/);
    assert.equal(rev(noLocal, 'refs/heads/main'), antesRemoto);
  });

  test('con url y pushurl locales el repo no se protege', (t) => {
    const destino = crearBare(t);
    const dir = crearRepo(t, { remoto: ruta(crearBare(t)) });
    assert.equal(git(dir, ['config', 'remote.origin.pushurl', ruta(destino)]).status, 0);

    const commit = git(dir, ['commit', '-q', '--allow-empty', '-m', 'x'], {
      env: conClaude(),
    });
    assert.equal(commit.status, 0, commit.stderr);

    const push = git(dir, ['push', '-q', 'origin', 'main'], { env: conClaude() });
    assert.equal(push.status, 0, push.stderr);
    assert.equal(rev(destino, 'refs/heads/main'), head(dir));
  });
});

// ---------------------------------------------------------------------------
describe('G2-C5: la entrada se lee sin archivo temporal', () => {
  test('con TMPDIR inválida el commit y el push a main se rechazan', (t) => {
    const { bare, dir } = repoConRemotoNoLocal(t);
    const archivo = path.join(carpeta(t, 'ganchos-tmpdir-'), 'archivo');
    fs.writeFileSync(archivo, 'no es una carpeta\n');
    const antes = rev(dir, 'refs/heads/main');
    const antesRemoto = rev(bare, 'refs/heads/main');

    for (const tmpdir of ['/ruta/que/no/existe/ganchos', archivo]) {
      const commit = git(dir, ['commit', '--allow-empty', '-m', 'x'], {
        env: conClaude({ TMPDIR: tmpdir }),
      });
      assert.notEqual(commit.status, 0, tmpdir);
      assert.match(commit.stderr, /Gancho reference-transaction/, tmpdir);
      assert.equal(rev(dir, 'refs/heads/main'), antes, tmpdir);

      const push = git(dir, ['push', 'origin', 'main'], {
        env: conClaude({ TMPDIR: tmpdir }),
      });
      assert.notEqual(push.status, 0, tmpdir);
      assert.match(push.stderr, /Gancho pre-push/, tmpdir);
      assert.equal(rev(bare, 'refs/heads/main'), antesRemoto, tmpdir);
    }
  });

  test('reference-transaction entrega la entrada completa, última línea incluida', (t) => {
    const dir = crearRepo(t, {});
    commitSinGanchos(dir, 'base');
    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'rt.txt');
    ganchoLocal(dir, 'reference-transaction', `#!/bin/sh\ncat > "${ruta(marca)}"\n`);
    const entrada =
      [
        `${'a'.repeat(40)} ${'b'.repeat(40)} refs/heads/uno`,
        `${'c'.repeat(40)} ${'d'.repeat(40)} refs/heads/dos`,
      ].join('\n') + '\n';

    const r = ejecutar('sh', [path.join(GANCHOS, 'reference-transaction'), 'prepared'], {
      cwd: dir,
      env: conClaude(),
      input: entrada,
    });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8'), entrada);
  });

  test('pre-push entrega la entrada completa, última línea incluida', (t) => {
    const bare = crearBare(t);
    const dir = crearRepo(t, { remoto: ruta(bare) });
    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'pp.txt');
    ganchoLocal(dir, 'pre-push', `#!/bin/sh\ncat > "${ruta(marca)}"\n`);
    const entrada =
      [
        `refs/heads/a ${'a'.repeat(40)} refs/heads/a ${CERO}`,
        `refs/heads/b ${'b'.repeat(40)} refs/heads/b ${CERO}`,
      ].join('\n') + '\n';

    const r = ejecutar('sh', [path.join(GANCHOS, 'pre-push'), 'origin', ruta(bare)], {
      cwd: dir,
      env: conClaude(),
      input: entrada,
    });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8'), entrada);
  });

  test('un push de dos ramas entrega las dos líneas al gancho local', (t) => {
    const bare = crearBare(t);
    const dir = crearRepo(t, { remoto: ruta(bare) });
    const base = commitSinGanchos(dir, 'base');
    assert.equal(git(dir, ['branch', 'feat/a'], { env: entorno() }).status, 0);
    assert.equal(git(dir, ['branch', 'feat/b'], { env: entorno() }).status, 0);
    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'pp-real.txt');
    ganchoLocal(dir, 'pre-push', `#!/bin/sh\ncat > "${ruta(marca)}"\n`);

    const r = git(dir, ['push', '-q', 'origin', 'feat/a', 'feat/b'], { env: conClaude() });

    assert.equal(r.status, 0, r.stderr);
    const texto = fs.readFileSync(marca, 'utf8');
    assert.equal(texto.endsWith('\n'), true);
    const lineas = texto.trim().split('\n').sort();
    const esperado = [
      `refs/heads/feat/a ${base} refs/heads/feat/a ${CERO}`,
      `refs/heads/feat/b ${base} refs/heads/feat/b ${CERO}`,
    ].sort();
    assert.deepEqual(lineas, esperado);
  });

  test('un update-ref --stdin de dos refs entrega las dos líneas', (t) => {
    const dir = crearRepo(t, {});
    const base = commitSinGanchos(dir, 'base');
    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'rt-real.txt');
    ganchoLocal(
      dir,
      'reference-transaction',
      `#!/bin/sh\nif [ "$1" = prepared ]; then cat > "${ruta(marca)}"; fi\n`,
    );

    const r = git(dir, ['update-ref', '--stdin'], {
      env: conClaude(),
      input: `create refs/heads/uno ${base}\ncreate refs/heads/dos ${base}\n`,
    });

    assert.equal(r.status, 0, r.stderr);
    const texto = fs.readFileSync(marca, 'utf8');
    assert.equal(texto.endsWith('\n'), true);
    const lineas = texto.trim().split('\n');
    assert.equal(lineas.length, 2);
    assert.equal(lineas[0].endsWith('refs/heads/uno'), true);
    assert.equal(lineas[1].endsWith('refs/heads/dos'), true);
    for (const linea of lineas) {
      assert.match(linea, new RegExp(`^0{40} ${base} refs/heads/`));
    }
  });

  test('ningún gancho de hooks/git usa mktemp', () => {
    for (const nombre of GANCHOS_CONOCIDOS) {
      const contenido = fs.readFileSync(path.join(GANCHOS, nombre), 'utf8');
      assert.equal(/mktemp/.test(contenido), false, `${nombre} usa mktemp`);
    }
  });
});

// ---------------------------------------------------------------------------
describe('G2-C6: carpeta común bajo una ruta con worktrees', () => {
  function repoBajoWorktrees(t) {
    const padre = carpeta(t, 'ganchos-worktrees-');
    const dir = path.join(padre, 'worktrees', 'app');
    fs.mkdirSync(dir, { recursive: true });
    assert.equal(git(dir, ['init', '-q', '-b', 'main']).status, 0);
    git(dir, ['config', 'user.name', 'Prueba']);
    git(dir, ['config', 'user.email', 'prueba@example.com']);
    git(dir, ['config', 'core.hooksPath', ruta(GANCHOS)]);
    commitSinGanchos(dir, 'base');
    return { dir, padre };
  }

  test('el repo principal ejecuta su gancho local con y sin CLAUDECODE', (t) => {
    const { dir } = repoBajoWorktrees(t);
    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'app.txt');
    ganchoLocal(dir, 'pre-commit', `#!/bin/sh\necho app >> "${ruta(marca)}"\n`);

    const con = git(dir, ['commit', '-q', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.equal(con.status, 0, con.stderr);
    const sin = git(dir, ['commit', '-q', '--allow-empty', '-m', 'y'], { env: entorno() });
    assert.equal(sin.status, 0, sin.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim().split('\n').length, 2);
  });

  test('con GIT_DIR exportada también ejecuta el gancho local', (t) => {
    const { dir } = repoBajoWorktrees(t);
    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'gitdir.txt');
    ganchoLocal(dir, 'pre-commit', `#!/bin/sh\necho app > "${ruta(marca)}"\n`);

    const r = ejecutar('sh', [path.join(GANCHOS, 'pre-commit')], {
      cwd: dir,
      env: entorno({ GIT_DIR: path.join(dir, '.git') }),
    });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim(), 'app');
  });

  test('un worktree bajo worktrees/ usa el gancho del repo principal', (t) => {
    const { dir, padre } = repoBajoWorktrees(t);
    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'wt.txt');
    ganchoLocal(dir, 'pre-commit', `#!/bin/sh\necho app > "${ruta(marca)}"\n`);
    const wt = path.join(padre, 'worktrees', 'app-wt');
    assert.equal(git(dir, ['worktree', 'add', '-q', wt, '-b', 'wt-rama']).status, 0);

    const r = git(wt, ['commit', '-q', '--allow-empty', '-m', 'x'], { env: conClaude() });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim(), 'app');
  });

  test('respeta GIT_COMMON_DIR y un commondir absoluto', (t) => {
    const { dir, padre } = repoBajoWorktrees(t);
    const marca = path.join(carpeta(t, 'ganchos-marca-'), 'comun.txt');
    ganchoLocal(dir, 'pre-commit', `#!/bin/sh\necho app > "${ruta(marca)}"\n`);
    const wt = path.join(padre, 'worktrees', 'app-wt2');
    assert.equal(git(dir, ['worktree', 'add', '-q', wt, '-b', 'wt-rama2']).status, 0);

    const porComun = ejecutar('sh', [path.join(GANCHOS, 'pre-commit')], {
      cwd: wt,
      env: entorno({
        GIT_COMMON_DIR: path.join(dir, '.git'),
        GIT_DIR: '/ruta/que/no/existe',
      }),
    });
    assert.equal(porComun.status, 0, porComun.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim(), 'app');

    // El archivo commondir del worktree también puede traer una ruta absoluta.
    const gitdirWt = path.resolve(
      wt,
      git(wt, ['rev-parse', '--git-dir'], { env: entorno() }).stdout.trim(),
    );
    fs.writeFileSync(path.join(gitdirWt, 'commondir'), `${ruta(path.join(dir, '.git'))}\n`);
    fs.writeFileSync(marca, '');
    const porArchivo = ejecutar('sh', [path.join(GANCHOS, 'pre-commit')], {
      cwd: wt,
      env: entorno(),
    });
    assert.equal(porArchivo.status, 0, porArchivo.stderr);
    assert.equal(fs.readFileSync(marca, 'utf8').trim(), 'app');
  });
});

// ---------------------------------------------------------------------------
describe('G2-C7: los nombres de remoto se leen por línea', () => {
  test('un remoto con espacios no protege un repo de remotos locales', (t) => {
    const dir = crearRepo(t, {});
    commitSinGanchos(dir, 'base');
    const bare = crearBare(t);
    assert.equal(git(dir, ['config', 'remote.copia local.url', ruta(bare)]).status, 0);
    assert.match(git(dir, ['remote'], { env: entorno() }).stdout, /^copia local$/m);

    const commit = git(dir, ['commit', '-q', '--allow-empty', '-m', 'x'], {
      env: conClaude(),
    });
    assert.equal(commit.status, 0, commit.stderr);

    const push = git(dir, ['push', '-q', 'copia local', 'main'], { env: conClaude() });
    assert.equal(push.status, 0, push.stderr);
    assert.equal(rev(bare, 'refs/heads/main'), head(dir));
  });
});

// ---------------------------------------------------------------------------
describe('C10: LF y bit ejecutable', () => {
  test('los scripts de hooks/git usan finales de línea LF', () => {
    for (const nombre of GANCHOS_CONOCIDOS) {
      const contenido = fs.readFileSync(path.join(GANCHOS, nombre), 'utf8');
      assert.equal(contenido.includes('\r'), false, `${nombre} tiene CRLF`);
    }
  });

  test('.gitattributes fija LF para hooks/git', () => {
    const contenido = fs.readFileSync(path.join(RAIZ, '.gitattributes'), 'utf8');
    assert.match(contenido, /hooks\/git\/\*[^\n]*eol=lf/);
  });

  test('.gitattributes cubre las pruebas de las subcarpetas de hooks', () => {
    const contenido = fs.readFileSync(path.join(RAIZ, '.gitattributes'), 'utf8');
    assert.match(contenido, /hooks\/\*\*\/\*\.test\.mjs[^\n]*eol=lf/);
  });

  test('las pruebas de las subcarpetas de hooks no tienen CRLF', () => {
    const carpetas = fs.readdirSync(AQUI, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'git');
    assert.ok(carpetas.length >= 2, 'faltan las carpetas de pruebas del verificador');
    for (const { name: carpetaPruebas } of carpetas) {
      for (const archivo of fs.readdirSync(path.join(AQUI, carpetaPruebas))) {
        if (!archivo.endsWith('.test.mjs')) continue;
        const contenido = fs.readFileSync(path.join(AQUI, carpetaPruebas, archivo), 'utf8');
        assert.equal(contenido.includes('\r'), false, `${archivo} tiene CRLF`);
      }
    }
  });

  test('los scripts de hooks/git están en el índice con modo 100755', () => {
    const r = git(RAIZ, ['ls-files', '-s', '--', 'hooks/git'], { env: entorno() });
    assert.equal(r.status, 0, r.stderr);
    const modos = new Map();
    for (const linea of r.stdout.split(/\r?\n/)) {
      if (!linea) continue;
      const [modo, , , archivo] = linea.split(/\s+/);
      modos.set(archivo.replace(/\\/g, '/'), modo);
    }
    for (const nombre of GANCHOS_CONOCIDOS) {
      assert.equal(
        modos.get(`hooks/git/${nombre}`),
        '100755',
        `${nombre} no tiene 100755 en el índice`,
      );
    }
  });
});

// ---------------------------------------------------------------------------
describe('C11: README con activación, desactivación y límites', () => {
  test('el README explica el uso y sus límites', () => {
    const texto = fs.readFileSync(path.join(AQUI, 'README.md'), 'utf8');
    assert.match(texto, /git config --global core\.hooksPath/);
    assert.match(texto, /\$HOME\/\.claude\/skills\/hooks\/git/);
    assert.match(texto, /core\.hooksPath/);
    assert.match(texto, /--unset core\.hooksPath/);
    assert.match(texto, /husky/);
    assert.match(texto, /--no-verify/);
    assert.match(texto, /CLAUDECODE/);
    assert.match(texto, /URL local|locales/i);
    assert.match(texto, /PR/);
    assert.match(texto, /main/);
    assert.match(texto, /master/);
  });
});
