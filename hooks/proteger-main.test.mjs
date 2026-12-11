import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { evaluar } from './proteger-main.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(AQUI, 'proteger-main.mjs');
const RAIZ = fs.mkdtempSync(path.join(os.tmpdir(), 'proteger-main-pruebas-'));
const CASA = path.join(RAIZ, 'casa');
fs.mkdirSync(CASA, { recursive: true });

after(() => {
  fs.rmSync(RAIZ, { recursive: true, force: true });
});

const PREFIJO_RAMA = (rama) =>
  `Estás en ${rama}: crea una rama (feat/, fix/, docs/ o chore/) antes del cambio`;
const FRASE_FINAL = 'Si de verdad hace falta, lo corre una persona en su terminal.';

// ---------------------------------------------------------------------------
// Ayudas
// ---------------------------------------------------------------------------

function git(args, cwd) {
  const resultado = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (resultado.status !== 0) {
    throw new Error(`git ${args.join(' ')} fallo en ${cwd}: ${resultado.stderr}`);
  }
  return resultado.stdout;
}

function crearRepo(nombre, rama = 'main', padre = RAIZ) {
  const dir = fs.mkdtempSync(path.join(padre, `${nombre}-`));
  git(['init', '-b', rama], dir);
  git(['config', 'user.name', 'Prueba'], dir);
  git(['config', 'user.email', 'prueba@example.com'], dir);
  git(['config', 'commit.gpgsign', 'false'], dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  git(['add', 'a.txt'], dir);
  git(['commit', '-m', 'inicial'], dir);
  return dir;
}

function estadoRepo(repo) {
  return {
    head: git(['rev-parse', 'HEAD'], repo).trim(),
    rama: git(['branch', '--show-current'], repo).trim(),
    ramas: git(['for-each-ref', '--format=%(refname:short)', 'refs/heads'], repo).trim(),
    estado: git(['status', '--porcelain'], repo).trim(),
  };
}

function ejecutarHook(entrada, opciones = {}) {
  const texto = typeof entrada === 'string' ? entrada : JSON.stringify(entrada);
  const env = {};
  for (const [clave, valor] of Object.entries(process.env)) {
    if (opciones.sinPath && clave.toLowerCase() === 'path') continue;
    env[clave] = valor;
  }
  env.HOME = CASA;
  env.USERPROFILE = CASA;
  Object.assign(env, opciones.env ?? {});
  if (opciones.sinPath) env.PATH = path.join(RAIZ, 'sin-git');

  const resultado = spawnSync(process.execPath, [SCRIPT], {
    input: texto,
    encoding: 'utf8',
    windowsHide: true,
    timeout: opciones.timeout ?? 30000,
    env,
  });
  return {
    codigo: resultado.status,
    salida: resultado.stdout ?? '',
    error: resultado.stderr ?? '',
    senal: resultado.signal,
  };
}

function entradaBash(cwd, command) {
  return {
    session_id: 'sesion-prueba',
    cwd,
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command },
  };
}

function entradaPowerShell(cwd, command) {
  return {
    session_id: 'sesion-prueba',
    cwd,
    hook_event_name: 'PreToolUse',
    tool_name: 'PowerShell',
    tool_input: { command },
  };
}

function assertPasa(resultado) {
  assert.equal(resultado.codigo, 0, `codigo de salida: ${resultado.error}`);
  assert.equal(resultado.salida, '');
}

function assertBloqueado(resultado, prefijo) {
  assert.equal(resultado.codigo, 0, `codigo de salida: ${resultado.error}`);
  const texto = resultado.salida.trim();
  assert.ok(texto.length > 0, 'tenia que bloquear y no imprimio nada');
  assert.equal(texto.split('\n').length, 1, 'debe imprimir un solo objeto JSON');
  const objeto = JSON.parse(texto);
  assert.deepEqual(Object.keys(objeto), ['hookSpecificOutput']);
  const salida = objeto.hookSpecificOutput;
  assert.deepEqual(Object.keys(salida).sort(), [
    'hookEventName',
    'permissionDecision',
    'permissionDecisionReason',
  ]);
  assert.equal(salida.hookEventName, 'PreToolUse');
  assert.equal(salida.permissionDecision, 'deny');
  assert.ok(
    salida.permissionDecisionReason.startsWith(prefijo),
    `motivo inesperado: ${salida.permissionDecisionReason}`,
  );
  assert.ok(salida.permissionDecisionReason.includes(FRASE_FINAL));
  return salida.permissionDecisionReason;
}

function assertPasaComando(cwd, comando) {
  assertPasa(ejecutarHook(entradaBash(cwd, comando)));
}

function assertBloqueaComando(cwd, comando, prefijo) {
  const motivo = assertBloqueado(ejecutarHook(entradaBash(cwd, comando)), prefijo);
  return motivo;
}

function assertPasaPowerShell(cwd, comando) {
  assertPasa(ejecutarHook(entradaPowerShell(cwd, comando)));
}

function assertBloqueaPowerShell(cwd, comando, prefijo) {
  return assertBloqueado(ejecutarHook(entradaPowerShell(cwd, comando)), prefijo);
}

function rutaGitBash(ruta) {
  return ruta
    .replace(/\\/g, '/')
    .replace(/^([A-Za-z]):\//, (coincidencia, letra) => `/${letra.toLowerCase()}/`);
}

function comandosDeRama(sha) {
  return [
    'git commit -m x',
    'git commit --amend --no-edit',
    'git merge feat',
    'git merge --continue',
    `git cherry-pick ${sha}`,
    `git revert ${sha}`,
    'git am x.patch',
    'git rebase feat',
  ];
}

// ---------------------------------------------------------------------------
// C1
// ---------------------------------------------------------------------------

describe('C1: en main se bloquean los comandos que crean commits', () => {
  test('bloquea la lista de C1 y no toca el repo', () => {
    const repo = crearRepo('c1-main');
    git(['branch', 'feat'], repo);
    const sha = git(['rev-parse', 'HEAD'], repo).trim();
    const antes = estadoRepo(repo);

    for (const comando of comandosDeRama(sha)) {
      const motivo = assertBloqueaComando(repo, comando, PREFIJO_RAMA('main'));
      assert.ok(motivo.includes(comando), `el motivo debe nombrar el segmento: ${comando}`);
    }

    assert.deepEqual(estadoRepo(repo), antes);
  });
});

// ---------------------------------------------------------------------------
// C2
// ---------------------------------------------------------------------------

describe('C2: master y Main tambien estan protegidas', () => {
  test('bloquea la lista de C1 en master', () => {
    const repo = crearRepo('c2-master', 'master');
    git(['branch', 'feat'], repo);
    const sha = git(['rev-parse', 'HEAD'], repo).trim();
    for (const comando of comandosDeRama(sha)) {
      assertBloqueaComando(repo, comando, PREFIJO_RAMA('master'));
    }
  });

  test('bloquea la lista de C1 en Main sin distinguir mayusculas', () => {
    const repo = crearRepo('c2-main-mayusculas', 'Main');
    git(['branch', 'feat'], repo);
    const sha = git(['rev-parse', 'HEAD'], repo).trim();
    for (const comando of comandosDeRama(sha)) {
      assertBloqueaComando(repo, comando, PREFIJO_RAMA('Main'));
    }
  });
});

// ---------------------------------------------------------------------------
// C3
// ---------------------------------------------------------------------------

describe('C3: en feat/x y con HEAD separado los comandos pasan', () => {
  test('pasan en feat/x', () => {
    const repo = crearRepo('c3-feat');
    git(['switch', '-c', 'feat/x'], repo);
    const sha = git(['rev-parse', 'HEAD'], repo).trim();
    for (const comando of comandosDeRama(sha)) {
      assertPasaComando(repo, comando);
    }
  });

  test('pasan con HEAD separado', () => {
    const repo = crearRepo('c3-detached');
    git(['checkout', '--detach'], repo);
    git(['branch', 'feat'], repo);
    const sha = git(['rev-parse', 'HEAD'], repo).trim();
    for (const comando of comandosDeRama(sha)) {
      assertPasaComando(repo, comando);
    }
  });
});

// ---------------------------------------------------------------------------
// C4
// ---------------------------------------------------------------------------

describe('C4: en main el resto de comandos pasa', () => {
  test('pasa la lista de C4', () => {
    const repo = crearRepo('c4-main');
    git(['branch', 'feat/x'], repo);
    const comandos = [
      'git status',
      'git log -3',
      'git diff',
      'git pull',
      'git pull --rebase',
      'git fetch',
      'git switch main',
      'git switch -c feat/x',
      'git reset --hard origin/main',
      'git stash',
      'git merge-base main feat',
      'git merge --abort',
      'git rebase --abort',
      'git cherry-pick --abort',
      'git revert --quit',
      'git am --abort',
      'git branch -d feat/x',
      'gh pr merge 12 --merge',
    ];
    for (const comando of comandos) {
      assertPasaComando(repo, comando);
    }
  });
});

// ---------------------------------------------------------------------------
// C5
// ---------------------------------------------------------------------------

describe('C5: los push que apuntan a main o master se bloquean', () => {
  test('bloquea la lista de C5 desde feat/x', () => {
    const repo = crearRepo('c5-feat');
    git(['switch', '-c', 'feat/x'], repo);
    const casos = [
      ['git push origin feat/x:main', 'main'],
      ['git push origin HEAD:main', 'main'],
      ['git push origin +main', 'main'],
      ['git push origin main', 'main'],
      ['git push origin HEAD:refs/heads/main', 'main'],
      ['git push origin :main', 'main'],
      ['git push origin --delete main', 'main'],
      ['git push -f origin feat/x:master', 'master'],
      ['git push --all', 'main'],
      ['git push --mirror', 'main'],
      ['git push --force-with-lease origin feat/x:main', 'main'],
    ];
    for (const [comando, destino] of casos) {
      const motivo = assertBloqueaComando(repo, comando, `Este push apunta a ${destino}`);
      assert.ok(motivo.includes(comando), `el motivo debe nombrar el segmento: ${comando}`);
    }
  });

  test('bloquea otras formas equivalentes', () => {
    const repo = crearRepo('c5-extra');
    git(['switch', '-c', 'feat/x'], repo);
    for (const comando of [
      'git push --branches',
      'git push origin --delete refs/heads/main',
      'git push origin refs/heads/master',
      'git push origin :refs/heads/master',
      'git push --repo origin feat/x:main',
      'git push --delete main',
      'git push -d main',
      'git push origin -d main',
      'git push origin main:main',
      'git push origin refs/heads/main:refs/heads/main',
      'git push --force-if-includes origin feat/x:main',
      'git push origin --delete master',
    ]) {
      assertBloqueaComando(repo, comando, 'Este push apunta a');
    }
  });
});

// ---------------------------------------------------------------------------
// C6
// ---------------------------------------------------------------------------

describe('C6: los push que no apuntan a main pasan', () => {
  test('pasa la lista de C6 desde feat/x', () => {
    const repo = crearRepo('c6-feat');
    git(['switch', '-c', 'feat/x'], repo);
    const comandos = [
      'git push',
      'git push -u origin feat/x',
      'git push origin HEAD',
      'git push origin feat/x 2>&1 | tail -3',
      'git push origin main:feat/copia',
      'git push --tags',
      'git push origin v1.0',
      'git push origin feat/x > main',
      'git push -o ci.skip origin feat/x',
      'git push --push-option=ci.skip origin feat/x',
      'git push origin --delete feat/x',
      'git push --receive-pack main origin feat/x',
      'git push --exec main origin feat/x',
      'git push --repo origin --push-option feat:main feat/x',
      'git push --repo origin --receive-pack feat:main feat/x',
      'git push --repo origin --exec feat:main feat/x',
    ];
    for (const comando of comandos) {
      assertPasaComando(repo, comando);
    }
  });

  test('desde main se bloquean los push sin refspec', () => {
    const repo = crearRepo('c6-main');
    for (const comando of [
      'git push',
      'git push origin',
      'git push origin HEAD',
      'git push -u origin HEAD',
      'git push origin @',
    ]) {
      assertBloqueaComando(repo, comando, 'Este push apunta a main');
    }
  });
});

// ---------------------------------------------------------------------------
// C7
// ---------------------------------------------------------------------------

describe('C7: -C, --git-dir, --work-tree y las opciones globales', () => {
  test('usa el repo indicado con -C', () => {
    const enFeat = crearRepo('c7-feat');
    git(['switch', '-c', 'feat/x'], enFeat);
    const enMain = crearRepo('c7-main');

    assertBloqueaComando(enFeat, `git -C "${enMain}" commit -m x`, PREFIJO_RAMA('main'));
    assertPasaComando(enMain, `git -C "${enFeat}" commit -m x`);
    assertPasaComando(enFeat, `git -C "${enFeat}" commit -m x`);
  });

  test('usa el repo indicado con --git-dir y --work-tree', () => {
    const enFeat = crearRepo('c7-gitdir-feat');
    git(['switch', '-c', 'feat/x'], enFeat);
    const enMain = crearRepo('c7-gitdir-main');

    assertBloqueaComando(
      enFeat,
      `git --git-dir="${path.join(enMain, '.git')}" --work-tree="${enMain}" commit -m x`,
      PREFIJO_RAMA('main'),
    );
    assertBloqueaComando(
      enFeat,
      `git --git-dir "${path.join(enMain, '.git')}" --work-tree "${enMain}" commit -m x`,
      PREFIJO_RAMA('main'),
    );
    assertPasaComando(
      enMain,
      `git --git-dir="${path.join(enFeat, '.git')}" --work-tree="${enFeat}" commit -m x`,
    );
  });

  test('acumula varios -C', () => {
    const enMain = crearRepo('c7-multi-c');
    const relativo = path.basename(enMain);
    assertBloqueaComando(
      RAIZ,
      `git -C "${RAIZ}" -C ${relativo} commit -m x`,
      PREFIJO_RAMA('main'),
    );
  });

  test('las opciones globales y los prefijos no evitan el bloqueo en main', () => {
    const repo = crearRepo('c7-opciones');
    const comandos = [
      'git -c user.name=x commit -m x',
      'git --no-pager commit -m x',
      'FOO=1 git commit -m x',
      'env FOO=1 git commit -m x',
      'command git commit -m x',
    ];
    for (const comando of comandos) {
      assertBloqueaComando(repo, comando, PREFIJO_RAMA('main'));
    }
  });
});

// ---------------------------------------------------------------------------
// C8
// ---------------------------------------------------------------------------

describe('C8: cd cambia la carpeta de los segmentos siguientes', () => {
  test('resuelve la ruta de cd en sus distintas formas', () => {
    const enMain = crearRepo('c8-main');
    const variantes = [
      rutaGitBash(enMain),
      enMain.replace(/\\/g, '/'),
      enMain,
    ];
    for (const variante of variantes) {
      const comando = `cd "${variante}" && git commit -m x`;
      assertBloqueaComando(RAIZ, comando, PREFIJO_RAMA('main'));
    }
    assertBloqueaComando(RAIZ, `cd ${enMain} && git commit -m x`, PREFIJO_RAMA('main'));
  });

  test('resuelve una ruta relativa al cwd', () => {
    const enMain = crearRepo('c8-relativa');
    const nombre = path.basename(enMain);
    assertBloqueaComando(RAIZ, `cd ${nombre} && git commit -m x`, PREFIJO_RAMA('main'));
  });

  test('resuelve rutas con espacios', () => {
    const enMain = crearRepo('con espacios');
    const ruta = enMain.replace(/\\/g, '/');
    assertBloqueaComando(RAIZ, `cd "${ruta}" && git commit -m x`, PREFIJO_RAMA('main'));
  });

  test('resuelve ~, $HOME y ${HOME}', () => {
    const enMain = crearRepo('c8-casa', 'main', CASA);
    const relativa = path.relative(CASA, enMain).replace(/\\/g, '/');
    for (const inicio of ['~', '$HOME', '${HOME}']) {
      assertBloqueaComando(CASA, `cd ${inicio}/${relativa} && git commit -m x`, PREFIJO_RAMA('main'));
    }
  });

  test('no usa la rama del cwd cuando el comando hizo cd a otro repo', () => {
    const enFeat = crearRepo('c8-feat');
    git(['switch', '-c', 'feat/x'], enFeat);
    const enMain = crearRepo('c8-otro-main');

    assertBloqueaComando(enFeat, `cd "${enMain}" && git commit -m x`, PREFIJO_RAMA('main'));
    assertPasaComando(enMain, `cd "${enFeat}" && git commit -m x`);
    assertBloqueaComando(
      enFeat,
      `git status && cd "${enMain}" && git commit -m x`,
      PREFIJO_RAMA('main'),
    );
  });

  test('con una ruta desconocida los segmentos siguientes pasan', () => {
    const repo = crearRepo('c8-desconocida');
    for (const comando of [
      'cd $REPO && git commit -m x',
      'cd - && git commit -m x',
      'popd && git commit -m x',
      'pushd && git commit -m x',
    ]) {
      assertPasaComando(repo, comando);
    }
  });
});

// ---------------------------------------------------------------------------
// C9
// ---------------------------------------------------------------------------

describe('C9: la rama cambia dentro del comando compuesto, por repo', () => {
  test('en main, cambiar de rama antes del commit lo deja pasar', () => {
    const repo = crearRepo('c9-main');
    assertPasaComando(repo, 'git switch -c feat/x && git commit -m a');
    assertPasaComando(repo, 'git checkout -b feat/x; git commit -m a');
    assertPasaComando(repo, 'git switch feat/x && git push');
  });

  test('en feat/x, volver a main antes del merge lo bloquea', () => {
    const repo = crearRepo('c9-feat');
    git(['switch', '-c', 'feat/x'], repo);
    assertBloqueaComando(repo, 'git switch main && git merge --no-ff feat/x', PREFIJO_RAMA('main'));
    assertBloqueaComando(repo, 'git checkout main && git commit -m a', PREFIJO_RAMA('main'));
  });

  test('git switch - toma la rama anterior', () => {
    const repo = crearRepo('c9-anterior');
    git(['switch', '-c', 'feat/x'], repo);
    assertBloqueaComando(repo, 'git switch - && git commit -m a', PREFIJO_RAMA('main'));
    assertBloqueaComando(repo, 'git checkout - && git commit -m a', PREFIJO_RAMA('main'));
  });

  test('checkout de archivos no cambia la rama', () => {
    const repo = crearRepo('c9-archivos');
    assertBloqueaComando(repo, 'git checkout -- archivo && git commit -m a', PREFIJO_RAMA('main'));
    assertBloqueaComando(
      repo,
      'git checkout main -- archivo && git commit -m a',
      PREFIJO_RAMA('main'),
    );
    assertBloqueaComando(repo, 'git checkout a.txt && git commit -m a', PREFIJO_RAMA('main'));
  });

  test('--detach y un commit dejan HEAD separado', () => {
    const repo = crearRepo('c9-detach');
    const sha = git(['rev-parse', 'HEAD'], repo).trim();
    for (const comando of [
      'git switch --detach main && git commit -m a',
      'git checkout --detach && git commit -m a',
      `git checkout ${sha} && git commit -m a`,
    ]) {
      assertPasaComando(repo, comando);
    }
  });

  test('la rama simulada es por repo', () => {
    const enFeat = crearRepo('c9-repo-a');
    git(['switch', '-c', 'feat/x'], enFeat);
    const enMain = crearRepo('c9-repo-b');

    assertBloqueaComando(
      RAIZ,
      `cd "${enFeat}" && git switch -c f && cd "${enMain}" && git commit -m a`,
      PREFIJO_RAMA('main'),
    );
    assertPasaComando(
      RAIZ,
      `cd "${enMain}" && git switch -c f && cd "${enFeat}" && git commit -m a`,
    );
  });

  test('los separadores parten el comando', () => {
    const repo = crearRepo('c9-separadores');
    const comandos = [
      'git commit -m a && echo x',
      'git commit -m a || echo x',
      'git commit -m a ; echo x',
      'echo x | git commit -m a',
      'git status & git commit -m a',
      'git status\ngit commit -m a',
    ];
    for (const comando of comandos) {
      assertBloqueaComando(repo, comando, PREFIJO_RAMA('main'));
    }
  });
});

// ---------------------------------------------------------------------------
// C10
// ---------------------------------------------------------------------------

describe('C10: comillas, heredocs y comentarios no se toman por comandos', () => {
  test('lo que va entre comillas o tras un comentario no se evalua', () => {
    const repo = crearRepo('c10-feat');
    git(['switch', '-c', 'feat/x'], repo);
    const comandos = [
      'git commit -m "arregla && git push origin main"',
      "git log --grep 'git push origin main'",
      'cat <<EOF\ngit push origin main\nEOF',
      "cat <<'EOF'\ngit commit -m x\nEOF",
      'cat <<-EOF\n\tgit push origin main\n\tEOF',
      'git commit -m "$(cat <<\'EOF\'\narregla x\nEOF\n)"',
      '# git push origin main',
      'git status # git push origin main',
      'echo git commit',
      'echo "$(git push origin main)"',
      'bash -c "git push origin main"',
      'echo `git push origin main`',
    ];
    for (const comando of comandos) {
      assertPasaComando(repo, comando);
    }
  });

  test('el commit con heredoc se bloquea en main', () => {
    const repo = crearRepo('c10-main');
    const comando = 'git commit -m "$(cat <<\'EOF\'\narregla x\nEOF\n)"';
    assertBloqueaComando(repo, comando, PREFIJO_RAMA('main'));
  });

  test('el heredoc dentro de $(...) puede traer apostrofes y parentesis', () => {
    const repo = crearRepo('c10-heredoc-raro');
    git(['switch', '-c', 'feat/x'], repo);
    const comando = 'git commit -m "$(cat <<\'EOF\'\narregla don\'t (x) y `y`\nEOF\n)"';
    assertPasaComando(repo, comando);
  });

  test('la linea que termina en barra sigue en la siguiente', () => {
    const repo = crearRepo('c10-continuacion');
    git(['switch', '-c', 'feat/x'], repo);
    assertBloqueaComando(repo, 'git push origin \\\nmain', 'Este push apunta a main');
  });
});

// ---------------------------------------------------------------------------
// C11
// ---------------------------------------------------------------------------

describe('C11: falla abierto y en silencio', () => {
  test('entrada vacia o JSON roto', () => {
    assertPasa(ejecutarHook(''));
    assertPasa(ejecutarHook('{'));
    assertPasa(ejecutarHook('no es json'));
  });

  test('tool_name distinto de Bash', () => {
    const repo = crearRepo('c11-otra-herramienta');
    const r = ejecutarHook({
      tool_name: 'Read',
      cwd: repo,
      tool_input: { command: 'git commit -m x' },
    });
    assertPasa(r);
  });

  test('sin tool_input.command', () => {
    assertPasa(ejecutarHook({ tool_name: 'Bash', cwd: RAIZ, tool_input: {} }));
    assertPasa(ejecutarHook({ tool_name: 'Bash', cwd: RAIZ }));
  });

  test('cwd fuera de un repo o inexistente', () => {
    const fuera = fs.mkdtempSync(path.join(RAIZ, 'fuera-'));
    assertPasaComando(fuera, 'git commit -m x');
    assertPasaComando(fuera, 'git push --all');
    assertPasaComando(fuera, 'git push origin feat/x:main');
    assertPasaComando(path.join(RAIZ, 'no-existe'), 'git commit -m x');
  });

  test('git fuera del PATH falla abierto y rapido', () => {
    const repo = crearRepo('c11-sin-git');
    const inicio = Date.now();
    const resultado = ejecutarHook(entradaBash(repo, 'git commit -m x'), { sinPath: true });
    assertPasa(resultado);
    assert.ok(Date.now() - inicio < 5000, 'deberia terminar en menos de 5 s');
  });
});

// ---------------------------------------------------------------------------
// C12
// ---------------------------------------------------------------------------

describe('C12: siempre es deny, un solo objeto y el primer segmento', () => {
  test('nunca imprime allow ni ask y nombra el primer segmento bloqueado', () => {
    const repo = crearRepo('c12-main');
    const primero = assertBloqueado(
      ejecutarHook(entradaBash(repo, 'git commit -m a && git push --all')),
      PREFIJO_RAMA('main'),
    );
    assert.ok(primero.includes('git commit -m a'));
    assert.ok(!primero.includes('git push --all'));

    const segundo = assertBloqueado(
      ejecutarHook(entradaBash(repo, 'git push --all && git commit -m a')),
      'Este push apunta a main',
    );
    assert.ok(segundo.includes('git push --all'));
    assert.ok(!segundo.includes('git commit -m a'));

    const salida = ejecutarHook(entradaBash(repo, 'git commit -m a')).salida;
    assert.ok(!salida.includes('"allow"'));
    assert.ok(!salida.includes('"ask"'));
  });
});

// ---------------------------------------------------------------------------
// C13
// ---------------------------------------------------------------------------

describe('C13: interfaz del modulo', () => {
  test('evaluar devuelve null o { motivo } y respeta ejecutarGit', () => {
    assert.equal(typeof evaluar, 'function');

    const llamadas = [];
    const ejecutarGit = (args, cwd) => {
      llamadas.push({ args, cwd });
      return { codigo: 1, salida: '' };
    };
    for (const comando of ['git status', 'git log -5', 'git diff HEAD', 'npm test && git log']) {
      const resultado = evaluar(entradaBash('C:/repo', comando), { ejecutarGit });
      assert.equal(resultado, null);
    }
    assert.equal(llamadas.length, 0);
  });

  test('evaluar bloquea con un ejecutarGit propio', () => {
    const ejecutarGit = (args) => {
      if (args.includes('--show-toplevel')) return { codigo: 0, salida: 'C:/repo\n' };
      if (args.includes('--abbrev-ref')) return { codigo: 0, salida: 'main\n' };
      return { codigo: 1, salida: '' };
    };
    const resultado = evaluar(entradaBash('C:/repo', 'git commit -m x'), { ejecutarGit });
    assert.ok(resultado && typeof resultado.motivo === 'string');
    assert.ok(resultado.motivo.startsWith(PREFIJO_RAMA('main')));
  });

  test('evaluar deja pasar un HEAD separado', () => {
    const ejecutarGit = (args) => {
      if (args.includes('--show-toplevel')) return { codigo: 0, salida: 'C:/repo\n' };
      if (args.includes('--abbrev-ref')) return { codigo: 0, salida: 'HEAD\n' };
      return { codigo: 1, salida: '' };
    };
    assert.equal(evaluar(entradaBash('C:/repo', 'git commit -m x'), { ejecutarGit }), null);
  });

  test('importarlo no lee stdin ni termina el proceso', () => {
    const codigo = `import(${JSON.stringify(pathToFileURL(SCRIPT).href)}).then(() => { process.stdout.write('importado'); });`;
    const resultado = spawnSync(process.execPath, ['--input-type=module', '-e', codigo], {
      input: JSON.stringify(entradaBash('C:/repo', 'git commit -m x')),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 20000,
    });
    assert.equal(resultado.status, 0, resultado.stderr);
    assert.equal(resultado.stdout, 'importado');
  });
});

// ---------------------------------------------------------------------------
// C14
// ---------------------------------------------------------------------------

describe('C14: no hay forma de apagarlo', () => {
  test('ni variables de entorno ni texto en el comando lo desactivan', () => {
    const repo = crearRepo('c14-main');
    const conEntorno = ejecutarHook(entradaBash(repo, 'git commit -m x'), {
      env: {
        PROTEGER_MAIN: '0',
        SKIP_HOOK: '1',
        CLAUDE_HOOKS_DISABLED: '1',
      },
    });
    assertBloqueado(conEntorno, PREFIJO_RAMA('main'));

    for (const comando of [
      'PROTEGER_MAIN=0 git commit -m x',
      'git commit -m "PROTEGER_MAIN=0"',
      'git commit -m x # PROTEGER_MAIN=0',
    ]) {
      assertBloqueaComando(repo, comando, PREFIJO_RAMA('main'));
    }
  });
});

// ---------------------------------------------------------------------------
// C15
// ---------------------------------------------------------------------------

describe('C15: README', () => {
  test('documenta que bloquea, el bloque de settings y los limites', () => {
    const ruta = path.join(AQUI, 'README.md');
    const texto = fs.readFileSync(ruta, 'utf8');

    assert.ok(texto.includes('"PreToolUse"'));
    assert.ok(texto.includes('"matcher": "Bash|PowerShell"'));
    assert.ok(texto.includes('~/.claude/settings.json'));
    assert.ok(texto.includes('node \\"$HOME/.claude/skills/hooks/proteger-main.mjs\\"'));
    assert.ok(texto.includes('"timeout": 15'));
    assert.ok(texto.toLowerCase().includes('límites'));
    assert.ok(texto.includes('git update-ref'));
    assert.ok(!/\b(gpt|chatgpt|gemini|opus|sonnet|haiku|deepseek|codex|copilot|llama)\b/i.test(texto));
    assert.ok(!texto.includes('Claude Code'));
  });
});

describe('README del bloque h2: Bash y PowerShell', () => {
  test('registra las dos herramientas, explica por que y documenta los limites', () => {
    const ruta = path.join(AQUI, 'README.md');
    const texto = fs.readFileSync(ruta, 'utf8');

    assert.ok(texto.includes('"matcher": "Bash|PowerShell"'));
    assert.ok(texto.includes('"if": "Bash(git *)"'));
    assert.ok(texto.includes('"if": "PowerShell(git *)"'));
    assert.ok(texto.includes('powershell -c'));
    assert.ok(texto.includes('Invoke-Expression'));
    assert.ok(texto.includes('Start-Process'));
    assert.ok(texto.includes('cmd /c'));
    assert.ok(texto.includes('no se dispara'));
    assert.ok(texto.includes('cada una lleva su propio manejador'));
    assert.ok(!texto.includes('Claude Code'));
  });
});

// ---------------------------------------------------------------------------
// PowerShell
// ---------------------------------------------------------------------------

describe('PowerShell C1: en main se bloquean los comandos que crean commits', () => {
  test('bloquea la lista de C1 y deja pasar lo mismo que Bash', () => {
    const repo = crearRepo('ps-c1-main');
    git(['branch', 'feat'], repo);
    const sha = git(['rev-parse', 'HEAD'], repo).trim();

    for (const comando of comandosDeRama(sha)) {
      const motivo = assertBloqueaPowerShell(repo, comando, PREFIJO_RAMA('main'));
      assert.ok(motivo.includes(`Bloqueado: \`${comando}\``), motivo);
      assert.ok(motivo.includes('No busques otra forma de correrlo.'));
    }

    const enFeat = crearRepo('ps-c1-feat');
    git(['switch', '-c', 'feat/x'], enFeat);
    for (const comando of comandosDeRama(sha)) {
      assertPasaPowerShell(enFeat, comando);
    }
    assertBloqueaPowerShell(enFeat, 'git push origin feat/x:main', 'Este push apunta a main');
    assertPasaPowerShell(enFeat, 'git push -u origin feat/x');
    for (const comando of ['git merge --abort', 'git pull', 'git switch -c feat/x']) {
      assertPasaPowerShell(repo, comando);
    }
  });
});

describe('PowerShell C2: operador de llamada, ruta y .exe', () => {
  test('bloquea las formas de invocar git', () => {
    const repo = crearRepo('ps-c2');
    for (const comando of [
      '& git commit -m x',
      "& 'C:\\Program Files\\Git\\cmd\\git.exe' commit -m x",
      '& "git.exe" commit -m x',
      'git.exe commit -m x',
      'GIT commit -m x',
    ]) {
      assertBloqueaPowerShell(repo, comando, PREFIJO_RAMA('main'));
    }
  });
});

describe('PowerShell C3: los cambios de carpeta', () => {
  test('usa la rama del repo al que cambia, con todas las formas del comando', () => {
    const enMain = crearRepo('ps-c3-main');
    const enFeat = crearRepo('ps-c3-feat');
    git(['switch', '-c', 'feat/x'], enFeat);
    const conBarras = enMain.replace(/\\/g, '/');
    const variantes = [
      `Set-Location '${enMain}'; git commit -m x`,
      `Set-Location "${conBarras}"; git commit -m x`,
      `cd ${enMain}; git commit -m x`,
      `sl ${enMain}; git commit -m x`,
      `chdir ${enMain}; git commit -m x`,
      `Push-Location ${enMain}; git commit -m x`,
      `pushd ${enMain}; git commit -m x`,
      `Set-Location -Path ${enMain}; git commit -m x`,
      `Set-Location -LiteralPath '${enMain}'; git commit -m x`,
      `set-location ${enMain}; git commit -m x`,
      `PUSH-LOCATION ${enMain}; git commit -m x`,
    ];
    for (const comando of variantes) {
      assertBloqueaPowerShell(enFeat, comando, PREFIJO_RAMA('main'));
    }
    assertPasaPowerShell(enMain, `Set-Location '${enFeat}'; git commit -m x`);
  });

  test('resuelve rutas absolutas, relativas, con espacios y de la casa', () => {
    const relativo = crearRepo('ps-c3-relativo');
    assertBloqueaPowerShell(
      RAIZ,
      `cd ${path.basename(relativo)}; git commit -m x`,
      PREFIJO_RAMA('main'),
    );

    const conEspacios = crearRepo('ps c3 con espacios');
    assertBloqueaPowerShell(
      RAIZ,
      `Set-Location "${conEspacios.replace(/\\/g, '/')}"; git commit -m x`,
      PREFIJO_RAMA('main'),
    );

    const enCasa = crearRepo('ps-c3-casa', 'main', CASA);
    const relativaCasa = path.relative(CASA, enCasa).replace(/\\/g, '/');
    for (const inicio of ['~', '$HOME', '${HOME}']) {
      assertBloqueaPowerShell(
        CASA,
        `cd ${inicio}/${relativaCasa}; git commit -m x`,
        PREFIJO_RAMA('main'),
      );
    }
    for (const inicio of ['$env:USERPROFILE', '$env:HOME']) {
      assertBloqueaPowerShell(
        CASA,
        `cd ${inicio}/${relativaCasa}; git commit -m x`,
        PREFIJO_RAMA('main'),
      );
    }
    assertBloqueaPowerShell(
      CASA,
      'cd ${env:USERPROFILE}/' + relativaCasa + '; git commit -m x',
      PREFIJO_RAMA('main'),
    );
  });

  test('despues de una carpeta desconocida los segmentos siguientes pasan', () => {
    const repo = crearRepo('ps-c3-desconocida');
    for (const comando of [
      'Pop-Location; git commit -m x',
      'popd; git commit -m x',
      'cd -; git commit -m x',
      'cd; git commit -m x',
      'Set-Location; git commit -m x',
      'Set-Location -Path; git commit -m x',
      'Set-Location $env:TEMP; git commit -m x',
      'cd $OTRA; git commit -m x',
      'pushd; git commit -m x',
    ]) {
      assertPasaPowerShell(repo, comando);
    }
    assertBloqueaPowerShell(
      RAIZ,
      `popd; Set-Location '${repo}'; git commit -m x`,
      PREFIJO_RAMA('main'),
    );
  });
});

describe('PowerShell C4: la rama cambia dentro del comando, por repo', () => {
  test('simula el cambio de rama por repo y parte con los separadores', () => {
    const repo = crearRepo('ps-c4-main');
    assertPasaPowerShell(repo, 'git switch -c feat/x; git commit -m a');
    assertPasaPowerShell(repo, 'git switch -c feat/x\ngit commit -m a');

    const enFeat = crearRepo('ps-c4-feat');
    git(['switch', '-c', 'feat/x'], enFeat);
    assertBloqueaPowerShell(
      enFeat,
      'git switch main; git merge --no-ff feat/x',
      PREFIJO_RAMA('main'),
    );
    assertBloqueaPowerShell(
      enFeat,
      'git switch main\ngit merge --no-ff feat/x',
      PREFIJO_RAMA('main'),
    );

    const a = crearRepo('ps-c4-a');
    git(['switch', '-c', 'feat/x'], a);
    const b = crearRepo('ps-c4-b');
    assertBloqueaPowerShell(
      a,
      `Set-Location '${a}'; git switch -c f; Set-Location '${b}'; git commit -m a`,
      PREFIJO_RAMA('main'),
    );

    for (const comando of [
      'git status; git commit -m a',
      'git status\ngit commit -m a',
      'git status | git commit -m a',
      'git status && git commit -m a',
      'git status || git commit -m a',
      'git status & git commit -m a',
      'git commit -m a & git status',
    ]) {
      assertBloqueaPowerShell(repo, comando, PREFIJO_RAMA('main'));
    }
  });
});

describe('PowerShell C5: comillas, here-strings y comentarios', () => {
  test('lo que va entre comillas o en un comentario no se evalua', () => {
    const repo = crearRepo('ps-c5-feat');
    git(['switch', '-c', 'feat/x'], repo);
    const comandos = [
      'git commit -m "arregla; git push origin main"',
      "git commit -m 'a && git push origin main'",
      "git commit -m 'it''s; git push origin main'",
      'git commit -m "a`"; git push origin main"',
      'git commit -m "a`"; git push origin main',
      'git commit -m "a""b; git push origin main"',
      "git commit -m @'\narregla\ngit push origin main\n'@",
      'git commit -m @"\narregla\ngit push origin main\n"@',
      '# git push origin main',
      'git status # git push origin main',
      '<# git push origin main #>',
      'Write-Output "git commit"',
    ];
    for (const comando of comandos) {
      assertPasaPowerShell(repo, comando);
    }

    const enMain = crearRepo('ps-c5-main');
    assertBloqueaPowerShell(enMain, "git commit -m @'\nmensaje\n'@", PREFIJO_RAMA('main'));
    assertBloqueaPowerShell(enMain, 'git pu`sh origin main', 'Este push apunta a main');
    assertPasaPowerShell(enMain, 'git status # nota; git commit -m x');
    assertBloqueaPowerShell(repo, 'git push origin `\nmain', 'Este push apunta a main');
  });
});

describe('PowerShell C6: las redirecciones no son argumentos', () => {
  test('no confunde el destino de la redireccion con un refspec', () => {
    const repo = crearRepo('ps-c6-feat');
    git(['switch', '-c', 'feat/x'], repo);
    assertPasaPowerShell(repo, 'git push origin feat/x 2>&1 | Out-Null');
    assertPasaPowerShell(repo, 'git push origin feat/x > main');
    assertPasaPowerShell(repo, 'git push origin feat/x >> log.txt');
    assertPasaPowerShell(repo, 'git push origin feat/x *>&1');
    assertBloqueaPowerShell(repo, 'git push origin main *> log.txt', 'Este push apunta a main');
    assertBloqueaPowerShell(repo, 'git push origin main 2> log.txt', 'Este push apunta a main');
    const enMain = crearRepo('ps-c6-main');
    assertBloqueaPowerShell(enMain, 'git push origin 2> log.txt', 'Este push apunta a main');
    assertBloqueaPowerShell(enMain, 'git push origin *> log.txt', 'Este push apunta a main');
  });
});

describe('PowerShell C7: subexpresiones dentro de comillas dobles', () => {
  test('no parten el segmento', () => {
    const enMain = crearRepo('ps-c7-main');
    assertBloqueaPowerShell(
      enMain,
      'git commit -m "hoy $(Get-Date; git log)"',
      PREFIJO_RAMA('main'),
    );
    const enFeat = crearRepo('ps-c7-feat');
    git(['switch', '-c', 'feat/x'], enFeat);
    assertPasaPowerShell(enFeat, 'git commit -m "hoy $(Get-Date; git log)"');
  });
});

describe('PowerShell C9: solo consulta git cuando hace falta', () => {
  test('los comandos de lectura no llaman a ejecutarGit', () => {
    const llamadas = [];
    const ejecutarGit = (args) => {
      llamadas.push(args.join(' '));
      return { codigo: 1, salida: '' };
    };
    for (const comando of ['git status', 'Get-ChildItem; git log -5', 'git diff HEAD | Out-Null']) {
      assert.equal(evaluar(entradaPowerShell('C:/repo', comando), { ejecutarGit }), null);
    }
    assert.equal(llamadas.length, 0);
  });
});

describe('PowerShell C10: falla abierto y en silencio', () => {
  test('comillas o here-string sin cerrar y cwd inexistente', () => {
    const repo = crearRepo('ps-c10');
    for (const comando of [
      '',
      "git commit -m 'x",
      'git commit -m "x',
      "git commit -m @'\nmensaje",
      'git commit -m x <# comentario',
    ]) {
      assertPasaPowerShell(repo, comando);
    }
    assertPasaPowerShell(path.join(RAIZ, 'no-existe-ps'), 'git commit -m x');
  });
});

// ---------------------------------------------------------------------------
// Ajustes de Bash del bloque h2
// ---------------------------------------------------------------------------

describe('Bash C15: ajustes del bloque h2', () => {
  test('despues de una carpeta desconocida, un cd absoluto la vuelve a fijar', () => {
    const repo = crearRepo('h2-bash-cwd');
    assertBloqueaComando(repo, `popd && cd "${repo}" && git commit -m x`, PREFIJO_RAMA('main'));
    assertBloqueaComando(repo, `pushd && cd "${repo}" && git commit -m x`, PREFIJO_RAMA('main'));
  });

  test('el comentario apaga el resto de la linea', () => {
    const repo = crearRepo('h2-bash-comentario');
    assertPasaComando(repo, 'git status # nota; git commit -m x');
  });
});
