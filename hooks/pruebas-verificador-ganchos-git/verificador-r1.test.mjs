// Pruebas del verificador para la re-verificación r1: los vectores que
// llegan con viejo en ceros a reference-transaction.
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

function base(extra = {}) {
  const e = { ...process.env };
  delete e.CLAUDECODE;
  // El proceso de prueba puede correr dentro de un gancho de git del repo
  // padre: esas variables apuntarían al repo equivocado.
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete e[k];
  Object.assign(e, extra);
  e.GIT_TERMINAL_PROMPT = '0';
  e.GIT_AUTHOR_NAME = 'Verif';
  e.GIT_AUTHOR_EMAIL = 'verif@example.com';
  e.GIT_COMMITTER_NAME = 'Verif';
  e.GIT_COMMITTER_EMAIL = 'verif@example.com';
  return e;
}
const conClaude = (x = {}) => base({ ...x, CLAUDECODE: '1' });

const git = (cwd, args, opt = {}) =>
  spawnSync('git', args, { cwd, env: base(), ...opt, encoding: 'utf8', windowsHide: true });

function ruta(p) {
  return p.replace(/\\/g, '/');
}

let n = 0;
function tmp(t, prefijo = 'verif-r1-') {
  n += 1;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefijo}${n}-`));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function crearRepo(t, { rama = 'main' } = {}) {
  const dir = tmp(t);
  assert.equal(git(dir, ['init', '-q', '-b', rama]).status, 0);
  git(dir, ['config', 'user.name', 'Verif']);
  git(dir, ['config', 'user.email', 'verif@example.com']);
  git(dir, ['config', 'core.hooksPath', ruta(GANCHOS)]);
  assert.equal(git(dir, ['remote', 'add', 'origin', URL_NO_LOCAL]).status, 0);
  return dir;
}

function sha(dir, ref) {
  const r = git(dir, ['rev-parse', ref], { env: base() });
  assert.equal(r.status, 0, `rev-parse ${ref}: ${r.stderr}`);
  return r.stdout.trim();
}

function commit(dir, msg, archivo = null) {
  if (archivo) fs.writeFileSync(path.join(dir, archivo), `${msg}\n`);
  assert.equal(git(dir, ['add', '-A'], { env: base() }).status, 0);
  const r = git(dir, ['commit', '-q', '--allow-empty', '-m', msg], { env: base() });
  assert.equal(r.status, 0, `commit de preparación: ${r.stderr}`);
  return sha(dir, 'HEAD');
}

// Repo con main adelantada y una rama otra con un commit ajeno.
function repoConAjeno(t) {
  const dir = crearRepo(t);
  commit(dir, 'base');
  git(dir, ['switch', '-q', '-c', 'otra'], { env: base() });
  const ajeno = commit(dir, 'otra', 'otra.txt');
  const antes = sha(dir, 'refs/heads/main');
  return { dir, ajeno, antes };
}

describe('V1-C2: formas forzadas con viejo en ceros', () => {
  test('git branch -f main <ajeno> se rechaza y main no se mueve', (t) => {
    const { dir, ajeno, antes } = repoConAjeno(t);
    const r = git(dir, ['branch', '-f', 'main', ajeno], { env: conClaude() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(sha(dir, 'refs/heads/main'), antes);
  });

  test('git update-ref refs/heads/main <ajeno> se rechaza y main no se mueve', (t) => {
    const { dir, ajeno, antes } = repoConAjeno(t);
    const r = git(dir, ['update-ref', 'refs/heads/main', ajeno], { env: conClaude() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(sha(dir, 'refs/heads/main'), antes);
  });

  test('git checkout -B main <ajeno> se rechaza y main no se mueve', (t) => {
    const { dir, ajeno, antes } = repoConAjeno(t);
    const r = git(dir, ['checkout', '-B', 'main', ajeno], { env: conClaude() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(sha(dir, 'refs/heads/main'), antes);
  });

  test('el primer commit en main sin nacer se rechaza', (t) => {
    const dir = crearRepo(t);
    const r = git(dir, ['commit', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.notEqual(
      git(dir, ['rev-parse', '--verify', 'refs/heads/main'], { env: base() }).status,
      0,
    );
  });

  test('el primer commit en master sin nacer se rechaza', (t) => {
    const dir = crearRepo(t, { rama: 'master' });
    const r = git(dir, ['commit', '--allow-empty', '-m', 'x'], { env: conClaude() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.notEqual(
      git(dir, ['rev-parse', '--verify', 'refs/heads/master'], { env: base() }).status,
      0,
    );
  });

  test('borrar main (nuevo en ceros) se rechaza y borrar otra rama pasa', (t) => {
    const { dir, antes } = repoConAjeno(t);
    git(dir, ['switch', '-q', '-c', 'trabajo'], { env: base() });
    const r = git(dir, ['update-ref', '-d', 'refs/heads/main'], { env: conClaude() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Gancho reference-transaction/);
    assert.equal(sha(dir, 'refs/heads/main'), antes);

    const otra = git(dir, ['branch', '-D', 'otra'], { env: conClaude() });
    assert.equal(otra.status, 0, otra.stderr);
  });

  test('crear main desde origin/main tras un fetch pasa (caso clone)', (t) => {
    const bare = tmp(t, 'verif-r1-bare-');
    assert.equal(git(bare, ['init', '--bare', '-q', '-b', 'main']).status, 0);
    const vacio = tmp(t, 'verif-r1-vacio-');
    git(bare, ['config', 'core.hooksPath', ruta(vacio)]);
    const origen = tmp(t, 'verif-r1-orig-');
    assert.equal(git(origen, ['init', '-q', '-b', 'main']).status, 0);
    git(origen, ['config', 'user.name', 'Verif']);
    git(origen, ['config', 'user.email', 'verif@example.com']);
    commit(origen, 'base');
    assert.equal(git(origen, ['remote', 'add', 'origin', ruta(bare)]).status, 0);
    assert.equal(git(origen, ['push', '-q', 'origin', 'main']).status, 0);

    const dir = tmp(t);
    assert.equal(git(dir, ['init', '-q', '-b', 'main']).status, 0);
    git(dir, ['config', 'user.name', 'Verif']);
    git(dir, ['config', 'user.email', 'verif@example.com']);
    git(dir, ['config', 'core.hooksPath', ruta(GANCHOS)]);
    assert.equal(git(dir, ['remote', 'add', 'origin', URL_NO_LOCAL]).status, 0);
    git(dir, ['config', `url.${ruta(bare)}.insteadOf`, URL_NO_LOCAL]);
    assert.equal(git(dir, ['fetch', '-q', 'origin'], { env: conClaude() }).status, 0);

    // main está sin nacer: crearla apuntando a origin/main debe pasar.
    const r = git(dir, ['checkout', '-B', 'main', 'origin/main'], { env: conClaude() });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(sha(dir, 'refs/heads/main'), sha(dir, 'refs/remotes/origin/main'));
  });
});
