// Pruebas del verificador del bloque h2-proteger-main-powershell.
// Cada caso corre el hook real (node hooks/proteger-main.mjs) con repos git
// reales en una carpeta temporal, igual que el criterio lo pide.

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
const RAIZ = fs.mkdtempSync(path.join(os.tmpdir(), 'verificador-h2-'));
const CASA = fs.mkdtempSync(path.join(RAIZ, 'casa-'));

after(() => {
  fs.rmSync(RAIZ, { recursive: true, force: true });
});

const FRASE_FINAL = 'Si de verdad hace falta, lo corre una persona en su terminal.';
const FRASE_MEDIA = 'No busques otra forma de correrlo.';

function motivoRamaEsperado(rama, segmento) {
  return `Estás en ${rama}: crea una rama (feat/, fix/, docs/ o chore/) antes del cambio. Bloqueado: \`${segmento}\`. ${FRASE_MEDIA} ${FRASE_FINAL}`;
}

function motivoPushEsperado(destino, segmento) {
  return `Este push apunta a ${destino}: sube tu rama y abre un PR. Bloqueado: \`${segmento}\`. ${FRASE_MEDIA} ${FRASE_FINAL}`;
}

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

function ejecutarHook(toolName, cwd, command) {
  const entrada = JSON.stringify({
    session_id: 'sesion-verificador',
    cwd,
    hook_event_name: 'PreToolUse',
    tool_name: toolName,
    tool_input: { command },
  });
  const env = { ...process.env, HOME: CASA, USERPROFILE: CASA };
  const resultado = spawnSync(process.execPath, [SCRIPT], {
    input: entrada,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
    env,
  });
  return { codigo: resultado.status, salida: resultado.stdout ?? '', error: resultado.stderr ?? '' };
}

function assertPasa(resultado) {
  assert.equal(resultado.codigo, 0, `codigo: ${resultado.error}`);
  assert.equal(resultado.salida, '', `salia algo: ${resultado.salida}`);
}

function motivoDe(resultado) {
  assert.equal(resultado.codigo, 0, `codigo: ${resultado.error}`);
  const texto = resultado.salida.trim();
  assert.ok(texto.length > 0, 'tenia que bloquear y no imprimio nada');
  assert.equal(texto.split('\n').length, 1, 'debe imprimir un solo objeto JSON');
  const objeto = JSON.parse(texto);
  const salida = objeto.hookSpecificOutput;
  assert.equal(objeto.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(salida.permissionDecision, 'deny');
  return salida.permissionDecisionReason;
}

function bloqueaCon(toolName, cwd, comando, esperado) {
  const motivo = motivoDe(ejecutarHook(toolName, cwd, comando));
  assert.equal(motivo, esperado, `motivo inesperado para: ${comando}`);
}

function pasa(toolName, cwd, comando) {
  assertPasa(ejecutarHook(toolName, cwd, comando));
}

// ---------------------------------------------------------------------------
// C1
// ---------------------------------------------------------------------------

describe('C1: PowerShell bloquea y pasa lo mismo que Bash', () => {
  const comandos = [
    'git commit -m x',
    'git merge feat',
    'git cherry-pick 1234567',
    'git revert 1234567',
    'git am x.patch',
    'git rebase feat',
  ];

  test('en main bloquea los seis con el motivo exacto y no cambia el repo', () => {
    const repo = crearRepo('v-c1-main');
    git(['branch', 'feat'], repo);
    const sha = git(['rev-parse', 'HEAD'], repo).trim();
    const antes = git(['status', '--porcelain'], repo) + git(['rev-parse', 'HEAD'], repo);
    for (const comando of comandos) {
      const lleno = comando.replace('1234567', sha);
      bloqueaCon('PowerShell', repo, lleno, motivoRamaEsperado('main', lleno));
    }
    assert.equal(antes, git(['status', '--porcelain'], repo) + git(['rev-parse', 'HEAD'], repo));
  });

  test('desde feat/x bloquea el push a main y pasa lo demas', () => {
    const repo = crearRepo('v-c1-feat');
    git(['switch', '-c', 'feat/x'], repo);
    bloqueaCon('PowerShell', repo, 'git push origin feat/x:main', motivoPushEsperado('main', 'git push origin feat/x:main'));
    for (const comando of comandos) {
      pasa('PowerShell', repo, comando);
    }
    pasa('PowerShell', repo, 'git push -u origin feat/x');
    pasa('PowerShell', repo, 'git push origin feat/x');
  });

  test('en main pasan merge --abort, pull y switch -c', () => {
    const repo = crearRepo('v-c1-pasan');
    for (const comando of ['git merge --abort', 'git pull', 'git switch -c feat/x']) {
      pasa('PowerShell', repo, comando);
    }
  });
});

// ---------------------------------------------------------------------------
// C2
// ---------------------------------------------------------------------------

describe('C2: formas de llamar a git en PowerShell', () => {
  test('bloquea las cinco formas en main', () => {
    const repo = crearRepo('v-c2');
    for (const comando of [
      '& git commit -m x',
      "& 'C:\\Program Files\\Git\\cmd\\git.exe' commit -m x",
      '& "git.exe" commit -m x',
      'git.exe commit -m x',
      'GIT commit -m x',
    ]) {
      bloqueaCon('PowerShell', repo, comando, motivoRamaEsperado('main', comando));
    }
  });

  test('limites: call operator pegado, con espacios y doble', () => {
    const repo = crearRepo('v-c2-limites');
    bloqueaCon('PowerShell', repo, '&git commit -m x', motivoRamaEsperado('main', '&git commit -m x'));
    bloqueaCon('PowerShell', repo, '&  git.exe commit -m x', motivoRamaEsperado('main', '&  git.exe commit -m x'));
    bloqueaCon('PowerShell', repo, '& git.exe commit -m x; & git.exe commit -m y', motivoRamaEsperado('main', '& git.exe commit -m x'));
  });
});

// ---------------------------------------------------------------------------
// C3
// ---------------------------------------------------------------------------

describe('C3: cambios de carpeta de PowerShell', () => {
  test('usa la rama del repo de la ruta, en todas las formas', () => {
    const enMain = crearRepo('v-c3-main');
    const enFeat = crearRepo('v-c3-feat');
    git(['switch', '-c', 'feat/x'], enFeat);
    const conBarras = enMain.replace(/\\/g, '/');
    for (const cambio of ['Set-Location', 'cd', 'sl', 'chdir', 'Push-Location', 'pushd']) {
      for (const forma of [
        `${cambio} '${enMain}'`,
        `${cambio} "${conBarras}"`,
        `${cambio.toLowerCase()} ${enMain}`,
        `${cambio} -Path ${enMain}`,
        `${cambio} -LiteralPath '${enMain}'`,
      ]) {
        bloqueaCon('PowerShell', enFeat, `${forma}; git commit -m x`, motivoRamaEsperado('main', 'git commit -m x'));
      }
    }
    pasa('PowerShell', enMain, `Set-Location '${enFeat}'; git commit -m x`);
  });

  test('ruta relativa y rutas de la casa', () => {
    const enCasa = crearRepo('v-c3-casa', 'main', CASA);
    const relativa = path.relative(CASA, enCasa).replace(/\\/g, '/');
    const relativaNombre = path.basename(enCasa);
    for (const inicio of ['~', '$HOME', '$env:USERPROFILE', '$env:HOME', '${env:USERPROFILE}']) {
      bloqueaCon(
        'PowerShell',
        CASA,
        `cd ${inicio}/${relativa}; git commit -m x`,
        motivoRamaEsperado('main', 'git commit -m x'),
      );
    }
    bloqueaCon('PowerShell', CASA, `Set-Location '${relativa}'; git commit -m x`, motivoRamaEsperado('main', 'git commit -m x'));
    const bajoRaiz = crearRepo('v-c3-relativo-bajo-raiz');
    bloqueaCon('PowerShell', RAIZ, `cd ${path.basename(bajoRaiz)}; git commit -m x`, motivoRamaEsperado('main', 'git commit -m x'));
  });

  test('despues de una carpeta desconocida los segmentos pasan', () => {
    const repo = crearRepo('v-c3-desconocida');
    for (const cambio of ['Pop-Location', 'popd', 'cd -', 'cd', 'Set-Location $repo']) {
      pasa('PowerShell', repo, `${cambio}; git commit -m x`);
    }
  });

  test('no usa la rama del cwd cuando el comando cambio a otro repo', () => {
    const enFeat = crearRepo('v-c3-feat-otro');
    git(['switch', '-c', 'feat/x'], enFeat);
    const enMain = crearRepo('v-c3-main-otro');
    bloqueaCon('PowerShell', enFeat, `Set-Location '${enMain}'; git commit -m x`, motivoRamaEsperado('main', 'git commit -m x'));
    pasa('PowerShell', enMain, `Set-Location '${enFeat}'; git commit -m x`);
    bloqueaCon('PowerShell', enFeat, `git status; Set-Location '${enMain}'; git commit -m x`, motivoRamaEsperado('main', 'git commit -m x'));
  });
});

// ---------------------------------------------------------------------------
// C4
// ---------------------------------------------------------------------------

describe('C4: la rama cambia dentro del comando, por repo', () => {
  test('desde main, switch -c antes del commit lo deja pasar (todos los separadores)', () => {
    const repo = crearRepo('v-c4-main');
    for (const separador of [';', '\n', '|', '&&', '||']) {
      pasa('PowerShell', repo, `git switch -c feat/x ${separador} git commit -m a`);
    }
  });

  test('desde feat/x, volver a main antes del merge lo bloquea', () => {
    const repo = crearRepo('v-c4-feat');
    git(['switch', '-c', 'feat/x'], repo);
    bloqueaCon('PowerShell', repo, 'git switch main; git merge --no-ff feat/x', motivoRamaEsperado('main', 'git merge --no-ff feat/x'));
  });

  test('el repo A en feat/x y el B en main', () => {
    const a = crearRepo('v-c4-a');
    git(['switch', '-c', 'feat/x'], a);
    const b = crearRepo('v-c4-b');
    bloqueaCon(
      'PowerShell',
      a,
      `Set-Location '${a}'; git switch -c f; Set-Location '${b}'; git commit -m a`,
      motivoRamaEsperado('main', 'git commit -m a'),
    );
  });
});

// ---------------------------------------------------------------------------
// C5
// ---------------------------------------------------------------------------

describe('C5: comillas, escapes, here-strings y comentarios', () => {
  test('desde feat/x pasan todos los casos de la lista', () => {
    const repo = crearRepo('v-c5-feat');
    git(['switch', '-c', 'feat/x'], repo);
    for (const comando of [
      'git commit -m "arregla; git push origin main"',
      "git commit -m 'a && git push origin main'",
      "git commit -m 'it''s; git push origin main'",
      'git commit -m "a`"; git push origin main"',
      'git commit -m @\'\narregla\ngit push origin main\n\'@',
      'git commit -m @"\narregla\ngit push origin main\n"@',
      '# git push origin main',
      '<# git push origin main #>',
      'Write-Output "git commit"',
    ]) {
      pasa('PowerShell', repo, comando);
    }
  });

  test('en main se bloquea el commit con here-string', () => {
    const repo = crearRepo('v-c5-main');
    bloqueaCon(
      'PowerShell',
      repo,
      "git commit -m @'\nmensaje\n'@",
      motivoRamaEsperado('main', "git commit -m @'\nmensaje\n'@"),
    );
  });

  test('una linea que termina en acento grave sigue en la siguiente', () => {
    const repo = crearRepo('v-c5-continuacion');
    git(['switch', '-c', 'feat/x'], repo);
    bloqueaCon('PowerShell', repo, 'git push origin `\nmain', motivoPushEsperado('main', 'git push origin `\nmain'));
  });
});

// ---------------------------------------------------------------------------
// C6
// ---------------------------------------------------------------------------

describe('C6: redirecciones', () => {
  test('desde feat/x pasan las redirecciones que no apuntan a main', () => {
    const repo = crearRepo('v-c6-feat');
    git(['switch', '-c', 'feat/x'], repo);
    pasa('PowerShell', repo, 'git push origin feat/x 2>&1 | Out-Null');
    pasa('PowerShell', repo, 'git push origin feat/x > main');
  });

  test('el push a main con *>&1 se bloquea', () => {
    const repo = crearRepo('v-c6-main');
    bloqueaCon('PowerShell', repo, 'git push origin main *> log.txt', motivoPushEsperado('main', 'git push origin main *> log.txt'));
  });
});

// ---------------------------------------------------------------------------
// C7
// ---------------------------------------------------------------------------

describe('C7: subexpresion dentro de comillas dobles', () => {
  test('no parte el segmento', () => {
    const enMain = crearRepo('v-c7-main');
    bloqueaCon('PowerShell', enMain, 'git commit -m "hoy $(Get-Date; git log)"', motivoRamaEsperado('main', 'git commit -m "hoy $(Get-Date; git log)"'));
    const enFeat = crearRepo('v-c7-feat');
    git(['switch', '-c', 'feat/x'], enFeat);
    pasa('PowerShell', enFeat, 'git commit -m "hoy $(Get-Date; git log)"');
  });
});

// ---------------------------------------------------------------------------
// C8
// ---------------------------------------------------------------------------

describe('C8: Bash no cambia; otra herramienta pasa', () => {
  test('un tool_name distinto de Bash y PowerShell pasa', () => {
    const repo = crearRepo('v-c8-otra');
    pasa('Read', repo, 'git commit -m x');
    pasa('Grep', repo, 'git push origin main');
  });

  test('Bash sigue bloqueando lo de siempre', () => {
    const repo = crearRepo('v-c8-bash');
    bloqueaCon('Bash', repo, 'git commit -m x', motivoRamaEsperado('main', 'git commit -m x'));
    git(['switch', '-c', 'feat/x'], repo);
    pasa('Bash', repo, 'git commit -m x');
  });
});

// ---------------------------------------------------------------------------
// C9
// ---------------------------------------------------------------------------

describe('C9: los comandos de lectura no llaman a ejecutarGit', () => {
  test('cero llamadas con PowerShell', () => {
    const llamadas = [];
    const ejecutarGit = (args, cwd) => {
      llamadas.push([args.join(' '), cwd]);
      return { codigo: 1, salida: '' };
    };
    for (const comando of ['git status', 'Get-ChildItem; git log -5', 'git diff HEAD | Out-Null']) {
      assert.equal(evaluar({ tool_name: 'PowerShell', cwd: 'C:/repo', tool_input: { command: comando } }, { ejecutarGit }), null);
    }
    assert.deepEqual(llamadas, []);
  });
});

// ---------------------------------------------------------------------------
// C10
// ---------------------------------------------------------------------------

describe('C10: falla abierto y en silencio', () => {
  test('comando vacio, sin cerrar y cwd inexistente pasan sin salida', () => {
    const repo = crearRepo('v-c10');
    for (const comando of ['', '   ', "git commit -m 'x", 'git commit -m "x', "git commit -m @'\nmensaje", 'git commit -m x <# sin cerrar']) {
      pasa('PowerShell', repo, comando);
    }
    pasa('PowerShell', path.join(RAIZ, 'no-existe'), 'git commit -m x');
  });
});

// ---------------------------------------------------------------------------
// C14
// ---------------------------------------------------------------------------

describe('C14: los motivos exactos en Bash y PowerShell', () => {
  test('rama y push con las dos herramientas', () => {
    for (const herramienta of ['Bash', 'PowerShell']) {
      const repoRama = crearRepo(`v-c14-rama-${herramienta}`);
      bloqueaCon(herramienta, repoRama, 'git commit -m x', motivoRamaEsperado('main', 'git commit -m x'));
      bloqueaCon(herramienta, repoRama, 'git push origin main', motivoPushEsperado('main', 'git push origin main'));
      const repoMaster = crearRepo(`v-c14-master-${herramienta}`, 'master');
      bloqueaCon(herramienta, repoMaster, 'git commit -m x', motivoRamaEsperado('master', 'git commit -m x'));
    }
  });
});

// ---------------------------------------------------------------------------
// C15
// ---------------------------------------------------------------------------

describe('C15: ajustes de Bash del bloque', () => {
  test('popd y pushd sin ruta, seguidos de cd absoluto, bloquean', () => {
    const repo = crearRepo('v-c15-cwd');
    bloqueaCon('Bash', repo, `popd && cd "${repo}" && git commit -m x`, motivoRamaEsperado('main', 'git commit -m x'));
    bloqueaCon('Bash', repo, `pushd && cd "${repo}" && git commit -m x`, motivoRamaEsperado('main', 'git commit -m x'));
  });

  test('el comentario apaga el resto de la linea', () => {
    const repo = crearRepo('v-c15-comentario');
    pasa('Bash', repo, 'git status # nota; git commit -m x');
  });
});
