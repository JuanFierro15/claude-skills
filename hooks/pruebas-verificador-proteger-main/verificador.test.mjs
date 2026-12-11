// Pruebas del verificador para el bloque h1-proteger-main.
// Complementan hooks/proteger-main.test.mjs con casos limite y de ruptura.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { evaluar } from '../proteger-main.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(AQUI, '..', 'proteger-main.mjs');
const RAIZ = fs.mkdtempSync(path.join(os.tmpdir(), 'verificador-h1-'));

after(() => {
  fs.rmSync(RAIZ, { recursive: true, force: true });
});

const FRASE_TERMINAL = 'Si de verdad hace falta, lo corre una persona en su terminal.';

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} fallo: ${r.stderr}`);
  return r.stdout;
}

function crearRepo(nombre, rama = 'main') {
  const dir = fs.mkdtempSync(path.join(RAIZ, `${nombre}-`));
  git(['init', '-b', rama], dir);
  git(['config', 'user.name', 'V'], dir);
  git(['config', 'user.email', 'v@example.com'], dir);
  git(['config', 'commit.gpgsign', 'false'], dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  git(['add', 'a.txt'], dir);
  git(['commit', '-m', 'inicial'], dir);
  return dir;
}

function ejecutarHook(entrada) {
  return spawnSync(process.execPath, [SCRIPT], {
    input: typeof entrada === 'string' ? entrada : JSON.stringify(entrada),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
  });
}

function entradaBash(cwd, command) {
  return { tool_name: 'Bash', cwd, tool_input: { command } };
}

function assertPasa(r) {
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '', `tenia que pasar y imprimio: ${r.stdout}`);
}

function assertBloquea(r, prefijo) {
  assert.equal(r.status, 0, r.stderr);
  const texto = r.stdout.trim();
  assert.equal(texto.split('\n').length, 1, 'un solo objeto JSON');
  const salida = JSON.parse(texto).hookSpecificOutput;
  assert.equal(salida.permissionDecision, 'deny');
  assert.ok(salida.permissionDecisionReason.startsWith(prefijo), salida.permissionDecisionReason);
  assert.ok(salida.permissionDecisionReason.includes(FRASE_TERMINAL));
  return salida.permissionDecisionReason;
}

function bloquea(cwd, comando, prefijo) {
  return assertBloquea(ejecutarHook(entradaBash(cwd, comando)), prefijo);
}

function pasa(cwd, comando) {
  assertPasa(ejecutarHook(entradaBash(cwd, comando)));
}

// C1: el repo no cambia cuando el bloqueo sale (el indice incluido).
describe('C1: el bloqueo no altera el repo ni el indice', () => {
  test('un cambio preparado sigue preparado despues del bloqueo', () => {
    const repo = crearRepo('v1-indice');
    fs.writeFileSync(path.join(repo, 'b.txt'), 'b\n');
    git(['add', 'b.txt'], repo);
    const antes = {
      head: git(['rev-parse', 'HEAD'], repo).trim(),
      estado: git(['status', '--porcelain'], repo).trim(),
      ramas: git(['for-each-ref', 'refs/heads'], repo).trim(),
    };
    bloquea(repo, 'git commit -m x', 'Estás en main');
    bloquea(repo, 'git commit --amend --no-edit', 'Estás en main');
    const despues = {
      head: git(['rev-parse', 'HEAD'], repo).trim(),
      estado: git(['status', '--porcelain'], repo).trim(),
      ramas: git(['for-each-ref', 'refs/heads'], repo).trim(),
    };
    assert.deepEqual(despues, antes);
    assert.ok(antes.estado.includes('A  b.txt'), 'el archivo sigue preparado');
  });

  test('el motivo completo trae el segmento y la frase de la terminal', () => {
    const repo = crearRepo('v1-motivo');
    const motivo = bloquea(repo, 'git cherry-pick abc1234', 'Estás en main');
    assert.ok(motivo.includes('`git cherry-pick abc1234`'));
    assert.ok(
      motivo.startsWith('Estás en main: crea una rama (feat/, fix/, docs/ o chore/) antes del cambio.'),
      motivo,
    );
    assert.ok(motivo.endsWith(FRASE_TERMINAL));
  });
});

// C2: master y Main con un comando distinto del de la suite.
describe('C2: master y Main', () => {
  test('bloquea git rebase en master y Main', () => {
    const enMaster = crearRepo('v2-master', 'master');
    bloquea(enMaster, 'git rebase feat', 'Estás en master');
    const enMain = crearRepo('v2-main-mayusculas', 'Main');
    bloquea(enMain, 'git rebase feat', 'Estás en Main');
  });
});

// C3: detached y feat/x con un comando de la lista de C1.
describe('C3: feat/x y HEAD separado', () => {
  test('git revert pasa en feat/x y en detached', () => {
    const feat = crearRepo('v3-feat');
    git(['switch', '-c', 'feat/x'], feat);
    pasa(feat, 'git revert abc1234');
    const suelto = crearRepo('v3-suelto');
    git(['checkout', '--detach'], suelto);
    pasa(suelto, 'git revert abc1234');
  });
});

// C4: el resto pasa en main (segundo y ultimo de la lista).
describe('C4: comandos que pasan en main', () => {
  test('git log -3 y gh pr merge 12 --merge pasan en main', () => {
    const repo = crearRepo('v4-main');
    git(['branch', 'feat/x'], repo);
    pasa(repo, 'git log -3');
    pasa(repo, 'gh pr merge 12 --merge');
    pasa(repo, 'git branch -d feat/x');
  });
});

// C5: formas de push que bloquea, mas casos limite.
describe('C5: push que bloquea', () => {
  test('formas con +, mayusculas y refs/heads', () => {
    const repo = crearRepo('v5-feat');
    git(['switch', '-c', 'feat/x'], repo);
    bloquea(repo, 'git push origin +feat/x:main', 'Este push apunta a main');
    bloquea(repo, 'git push origin feat/x:MAIN', 'Este push apunta a main');
    bloquea(repo, 'git push origin HEAD:Master', 'Este push apunta a master');
    bloquea(repo, 'git push origin refs/heads/main:main', 'Este push apunta a main');
    const ultimo = bloquea(repo, 'git push origin main', 'Este push apunta a main');
    assert.ok(ultimo.includes('`git push origin main`'));
  });
});

// C6: push que pasa y por que --delete=main es inofensivo.
describe('C6: push que pasa', () => {
  test('destinos y borrados de otras ramas pasan', () => {
    const repo = crearRepo('v6-feat');
    git(['switch', '-c', 'feat/x'], repo);
    pasa(repo, 'git push origin feat/x:refs/heads/mainx');
    pasa(repo, 'git push origin :feat/x');
    pasa(repo, 'git push origin @');
    pasa(repo, 'git push origin --delete=main');
  });

  test('desde main se bloquea el push sin refspec', () => {
    const repo = crearRepo('v6-main');
    bloquea(repo, 'git push -u origin HEAD', 'Este push apunta a main');
  });
});

// C7: git.exe y rutas delante de git.
describe('C7: el comando sigue siendo git con prefijos y rutas', () => {
  test('git.exe y /usr/bin/git se bloquean en main', () => {
    const repo = crearRepo('v7-exe');
    bloquea(repo, 'git.exe commit -m x', 'Estás en main');
    bloquea(repo, '/usr/bin/git commit -m x', 'Estás en main');
  });
});

// C9: el ultimo segmento es el que bloquea y formas de subshell/prefijos.
describe('C9: segmentos compuestos', () => {
  test('bloquea cuando el segmento bloqueado es el ultimo', () => {
    const repo = crearRepo('v9-ultimo');
    const motivo = bloquea(repo, 'echo hola && git commit -m y', 'Estás en main');
    assert.ok(motivo.includes('`git commit -m y`'));
  });

  test('subshell, nohup y redirecciones no esconden el commit', () => {
    const repo = crearRepo('v9-formas');
    bloquea(repo, '(git commit -m x)', 'Estás en main');
    bloquea(repo, 'nohup git commit -m x', 'Estás en main');
    bloquea(repo, 'git commit -m x >/dev/null', 'Estás en main');
    bloquea(repo, 'git commit -m x 2>&1', 'Estás en main');
  });

  test('git switch main && git push desde feat/x se bloquea', () => {
    const repo = crearRepo('v9-simulada');
    git(['switch', '-c', 'feat/x'], repo);
    bloquea(repo, 'git switch main && git push', 'Este push apunta a main');
  });
});

// C10: comillas dobles alrededor del refspec y echo con el comando.
describe('C10: comillas y texto que no es comando', () => {
  test('el refspec entre comillas sigue bloqueando y echo pasa', () => {
    const repo = crearRepo('v10-feat');
    git(['switch', '-c', 'feat/x'], repo);
    bloquea(repo, 'git push origin "feat/x:main"', 'Este push apunta a main');
    pasa(repo, 'echo "git commit -m x"');
  });
});

// C11: entradas raras fallan abierto y en silencio.
describe('C11: falla abierto', () => {
  test('JSON no objeto, objeto vacio y cwd que es un archivo', () => {
    assertPasa(ejecutarHook('null'));
    assertPasa(ejecutarHook('[]'));
    assertPasa(ejecutarHook('{}'));
    pasa(path.join(AQUI, 'verificador.test.mjs'), 'git commit -m x');
  });

  test('termina rapido con cwd inexistente', () => {
    const inicio = Date.now();
    pasa(path.join(RAIZ, 'no-existe'), 'git commit -m x');
    assert.ok(Date.now() - inicio < 5000);
  });
});

// C13: con un comando que bloquea si se llama a git.
describe('C13: evaluar llama a git cuando hace falta', () => {
  test('git commit si consulta la rama; los comandos de lectura no la consultan', () => {
    const llamadas = [];
    const ejecutarGit = (args) => {
      llamadas.push(args.join(' '));
      if (args.includes('--show-toplevel')) return { codigo: 0, salida: 'C:/repo\n' };
      if (args.includes('--abbrev-ref')) return { codigo: 0, salida: 'main\n' };
      return { codigo: 1, salida: '' };
    };
    const resultado = evaluar(entradaBash('C:/repo', 'git commit -m x'), { ejecutarGit });
    assert.ok(resultado && resultado.motivo.startsWith('Estás en main'));
    assert.ok(llamadas.length >= 1, 'el bloqueo consulto la rama real');
    llamadas.length = 0;
    for (const comando of ['git status', 'git log -5', 'git diff HEAD', 'npm test && git log']) {
      assert.equal(evaluar(entradaBash('C:/repo', comando), { ejecutarGit }), null);
    }
    assert.equal(llamadas.length, 0);
  });
});

// C14: ninguna via de escape por entorno o por texto.
describe('C14: no hay forma de apagarlo', () => {
  test('otras variables de entorno sospechosas no desactivan', () => {
    const repo = crearRepo('v14-entorno');
    const r = spawnSync(process.execPath, [SCRIPT], {
      input: JSON.stringify(entradaBash(repo, 'git commit -m x')),
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, HOOK_DISABLED: '1', DISABLE_HOOKS: '1', GIT_PROTEGER_MAIN: 'off', NODE_ENV: 'test' },
    });
    assertBloquea(r, 'Estás en main');
  });
});
