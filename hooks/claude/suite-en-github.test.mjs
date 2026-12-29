import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { procesar, normalizarSuite, carpetaDeSuite, LIMITE_LLAMADA_MS, LIMITE_TOTAL_MS } from './suite-en-github.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const MODULO = join(AQUI, 'suite-en-github.mjs');
const MOTIVO_FUSION = 'Escribe la fusión sola y completa: gh pr merge <número> -R <dueño>/<repo> --merge. Si antes hay un push, va en otro comando.';
const MOTIVO_API = 'No uses gh api para fusionar. Usa gh pr merge <número> -R <dueño>/<repo> --merge cuando el CI esté en verde.';
const ASK_VIEW = 'No se pudo consultar el PR con gh. Revisa el CI en GitHub antes de fusionar.';
const ASK_CHECKS = 'No se pudieron consultar los chequeos del PR. Revisa el CI en GitHub antes de fusionar.';
const ASK_LISTA = 'gh devolvió una lista de chequeos inesperada. Revisa el CI en GitHub antes de fusionar.';
const ASK_DATOS = 'gh devolvió una respuesta inesperada. Revisa el CI en GitHub antes de fusionar.';
const ASK_BUCKET = 'gh devolvió un estado de chequeo desconocido. Revisa el CI en GitHub antes de fusionar.';
const ASK_SIN_PASS = 'Ningún chequeo de GitHub Actions está en pass. Revisa el CI en GitHub antes de fusionar.';
const ASK_FLUJOS = 'No se pudieron consultar los flujos del PR con gh. Revisa el CI en GitHub antes de fusionar.';
const AVISO_SUITE = 'No se pudo revisar si GitHub ya corre la suite. El comando sigue.';
const AVISO_CHECKS = 'No se pudieron consultar los chequeos del PR. El comando sigue.';
const AVISO_LISTA = 'No se pudieron leer los chequeos del PR. El comando sigue.';
const AVISO_BUCKET = 'gh devolvió un estado de chequeo desconocido. El comando sigue.';
const AVISO_SIN_ACCIONES = 'El PR abierto no tiene chequeos de GitHub Actions. El comando sigue.';
const AVISO_OMITIDOS = 'Los chequeos de GitHub Actions están omitidos. El comando sigue.';
const DENY_SUITE = 'GitHub Actions ya corre la suite completa en este PR. En el PC corre solo las pruebas de lo que cambió. Si es el mensaje de un commit, pásalo con git commit -F <archivo>.';
const DENY_FLUJOS = 'Las corridas de GitHub Actions aún no han empezado. Espera a que aparezcan en gh pr checks antes de fusionar.';

const GH_FALSO = `import { readFileSync, appendFileSync } from 'node:fs';
const cfg = JSON.parse(readFileSync(process.env.FALSO_GH_CFG, 'utf8'));
const args = process.argv.slice(2);
appendFileSync(process.env.FALSO_GH_LOG, JSON.stringify(args) + '\\n');
let clave = 'otro';
if (args[0] === 'pr' && args[1] === 'view') clave = args.includes('-R') ? 'view' : 'viewSuite';
else if (args[0] === 'pr' && args[1] === 'checks') clave = args.includes('-R') ? 'checks' : 'checksSuite';
else if (args[0] === 'api') clave = 'api';
const r = cfg[clave] ?? { status: 0, stdout: '', stderr: '' };
if (r.dormir) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, r.dormir);
process.stdout.write(r.stdout ?? '');
process.stderr.write(r.stderr ?? '');
process.exitCode = r.status ?? 0;
`;

const ok = (valor, extra = {}) => ({ status: 0, stdout: JSON.stringify(valor), stderr: '', ...extra });
const error = (stderr, status = 1) => ({ status, stdout: '', stderr });
const PASAN = [
  { name: 'pruebas', bucket: 'pass', workflow: 'CI' },
  { name: 'lint', bucket: 'skipping', workflow: 'CI' },
];
const PR_ABIERTO = { number: 22, state: 'OPEN', headRefOid: 'oid1', baseRefName: 'desarrollo' };
const CFG_FUSION_OK = { view: ok(PR_ABIERTO), checks: ok(PASAN) };
const CFG_SUITE_OK = { viewSuite: ok({ number: 22, state: 'OPEN' }), checksSuite: ok([{ name: 'pruebas', bucket: 'pass', workflow: 'CI' }]) };

const FLUJO_TEST = `name: CI
on:
  pull_request:
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: npm test
`;
const FLUJO_SOLO_PUSH = `name: CI
on:
  push:
    branches: [main]
jobs:
  test:
    steps:
      - run: npm test
`;
const PAQUETE_PLAYWRIGHT = JSON.stringify({ scripts: { test: 'playwright test' } });

function crearEscenario(t, cfg, opciones = {}) {
  const base = mkdtempSync(join(tmpdir(), 'gancho-ci-'));
  const repo = join(base, 'repo');
  mkdirSync(repo, { recursive: true });
  if (opciones.esRepo) mkdirSync(join(repo, '.git'));
  for (const [ruta, contenido] of Object.entries(opciones.archivos ?? {})) {
    const destino = join(repo, ruta);
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, contenido, 'utf8');
  }
  const cfgRuta = join(base, 'cfg.json');
  writeFileSync(cfgRuta, JSON.stringify(cfg));
  const gh = join(base, 'gh-falso.mjs');
  writeFileSync(gh, GH_FALSO);
  const log = join(base, 'llamadas.jsonl');
  writeFileSync(log, '');
  const env = { ...process.env, GANCHO_GH: gh, FALSO_GH_CFG: cfgRuta, FALSO_GH_LOG: log };
  delete env.CICLO_TURNO;
  t.after(() => {
    try {
      rmSync(base, { recursive: true, force: true });
    } catch {
      // La carpeta temporal se intenta borrar; si Windows la retiene, no falla la prueba.
    }
  });
  const esc = {
    base,
    repo,
    gh,
    log,
    env,
    cfgRuta,
    llamadas() {
      return readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    },
    limpiarLog() {
      writeFileSync(log, '');
    },
    cambiarConfig(nueva) {
      writeFileSync(cfgRuta, JSON.stringify(nueva));
    },
    correr(comando, extra = {}) {
      const opcionesProcesar = extra.opciones ?? {};
      const envUsado = opcionesProcesar.env ?? env;
      return procesar({ tool_name: extra.tool ?? 'Bash', cwd: extra.cwd ?? repo, tool_input: { command: comando } }, { ...opcionesProcesar, env: envUsado });
    },
  };
  return esc;
}

function escenarioSuite(t, cfg = CFG_SUITE_OK, flujo = FLUJO_TEST, paquete = PAQUETE_PLAYWRIGHT) {
  return crearEscenario(t, cfg, {
    esRepo: true,
    archivos: {
      '.github/workflows/ci.yml': flujo,
      ...(paquete === null ? {} : { 'package.json': paquete }),
    },
  });
}

function decision(salida) {
  assert.ok(salida, 'se esperaba salida JSON');
  assert.equal(salida.trim().split('\n').length, 1, 'debe salir un solo JSON');
  const json = JSON.parse(salida);
  return json.hookSpecificOutput;
}

function ejecutarPrograma(esc, entrada, envExtra = {}) {
  return spawnSync(process.execPath, [MODULO], {
    input: entrada,
    encoding: 'utf8',
    env: { ...esc.env, ...envExtra },
    timeout: 10000,
    windowsHide: true,
  });
}

test('normalizarSuite unifica alias y quita opciones permitidas', () => {
  assert.equal(normalizarSuite('npm t', 'playwright test'), 'npm test');
  assert.equal(normalizarSuite('npm run test', 'playwright test'), 'npm test');
  assert.equal(normalizarSuite('npm   test   --   --reporter=line', 'playwright test'), 'npm test');
  assert.equal(normalizarSuite('npm test -- --reporter line --workers 2', 'playwright test'), 'npm test');
  assert.equal(normalizarSuite('npm test -- --workers=2 -j 2 -j4 -j=2 -j50% -s --silent', 'playwright test'), 'npm test');
  assert.equal(normalizarSuite('   ', 'playwright test'), '');
  assert.equal(normalizarSuite('npx playwright test', 'playwright test'), 'npm test');
  assert.equal(normalizarSuite('npx playwright test', null), 'playwright test');
  for (const [comando, guion] of [['node --test', 'node --test'], ['npx playwright test', 'npx playwright test'], ['npx vitest run', 'vitest'], ['npx vitest', 'vitest run'], ['jest', 'jest'], ['npx playwright test', 'playwright test --workers=2'], ['npm test', 'playwright test --workers=2']]) {
    assert.equal(normalizarSuite(comando, guion), 'npm test', comando);
  }
  assert.notEqual(normalizarSuite('jest tests/a', 'jest'), 'npm test');
  assert.equal(normalizarSuite('npm run test:servidor'), 'npm run test:servidor');
  assert.notEqual(normalizarSuite('npx playwright test -g "S18"', 'playwright test'), 'npm test');
  assert.notEqual(normalizarSuite('npm test -- tests/a.spec.ts', 'playwright test'), 'npm test');
  assert.notEqual(normalizarSuite('npm test -- --shard=1/3', 'playwright test'), 'npm test');
});

test('C1: fusiones con forma exacta y CI de Actions en verde no producen salida', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  const comandos = [
    'gh pr merge 22 -R dueno/repo --merge',
    'gh pr merge 22 --repo dueno/repo --squash --delete-branch',
    'gh pr merge 22 --repo=dueno/repo -m -s -r -d',
    'gh pr merge 22 -R dueno/repo --merge && echo otra',
    'gh pr merge 22 -R dueno/repo --merge; echo otra',
    'gh pr merge 22 -R dueno/repo --merge | cat',
    'gh pr merge 22 -R dueno/repo --merge 2>&1',
    'gh pr merge 22 -R dueno/repo --merge > salida.txt',
    'gh pr merge 22 -R dueno/repo --merge\necho otra',
  ];
  for (const comando of comandos) {
    esc.limpiarLog();
    const salida = esc.correr(comando);
    assert.equal(salida, '', `no debía decidir con: ${comando}`);
    const llamadas = esc.llamadas();
    assert.equal(llamadas.length, 2, `dos llamadas a gh con: ${comando}`);
    assert.deepEqual(llamadas[0], ['pr', 'view', '22', '-R', 'dueno/repo', '--json', 'number,state,headRefOid,baseRefName']);
    assert.deepEqual(llamadas[1], ['pr', 'checks', '22', '-R', 'dueno/repo', '--json', 'name,bucket,workflow']);
  }
});

test('C2: una fusión fuera de la forma exacta se deniega sin llamar a gh', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  const comandos = [
    'gh pr merge',
    'gh pr merge 22 -R dueno/repo --merge --auto',
    'gh pr merge 22 -R dueno/repo --admin',
    '(gh pr merge)',
    'gh pr merge 22',
    'gh pr merge $N -R dueno/repo --merge',
    'gh pr merge 22 -R $REPO --merge',
    'gh pr merge 22 -R dueno/repo --body "x"',
    'cd x && gh pr merge 22 -R dueno/repo --merge',
    'git push && gh pr merge 22 -R dueno/repo --merge',
    'bash -c "gh pr merge 22 -R dueno/repo --merge"',
    "bash -lc 'gh pr merge 22 -R dueno/repo --merge'",
    'powershell -Command "gh pr merge 22 -R dueno/repo --merge"',
    'node x/con-limite.mjs --minutos 5 -- gh pr merge 22 -R dueno/repo --merge',
    'gh pr merge 22 -R dueno/repo --merge && gh pr merge 23 -R dueno/repo --merge',
    'echo x | gh pr merge 22 -R dueno/repo --merge',
    'echo $(gh pr merge 22 -R dueno/repo --merge)',
    'echo `gh pr merge 22 -R dueno/repo --merge`',
    'gh -R dueno/repo pr merge 22 --merge',
    'gh pr -R dueno/repo merge 22',
    'gh --repo dueno/repo pr merge 22',
    'gh pr --repo dueno/repo merge 22',
    'gh --repo=dueno/repo pr merge 22',
    'gh pr --repo=dueno/repo merge 22',
    'gh --host=x pr merge 22 --merge',
    'gh pr --host=x merge 22',
    'gh -Rdueno/repo pr merge 22 --merge',
    'gh pr -Rdueno/repo merge 22 --merge',
    'GH_TOKEN=x gh pr merge 22 -R dueno/repo --merge',
    'gh.exe pr merge 22 -R dueno/repo --merge',
    'echo listo\ngh pr merge 22 -R dueno/repo --merge',
  ];
  for (const comando of comandos) {
    esc.limpiarLog();
    const salida = esc.correr(comando);
    const d = decision(salida);
    assert.equal(d.permissionDecision, 'deny', comando);
    assert.equal(d.permissionDecisionReason, MOTIVO_FUSION, comando);
    assert.equal(d.permissionDecisionReason.includes('gh pr merge <número> -R <dueño>/<repo> --merge'), true);
    assert.equal(esc.llamadas().length, 0, `no debía llamar a gh con: ${comando}`);
  }
});

test('C3: textos, ayuda y órdenes parecidas no producen salida ni llaman a gh', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  const comandos = [
    'echo "gh pr merge 22"',
    'git commit -m "gh pr merge 22"',
    "grep 'gh pr merge' x",
    'gh pr merge --help',
    'gh pr merge -h',
    'gh pr view 22',
    'gh pr merged',
    'gh pr create --title "feat: add merge support" --body x',
    'gh pr comment 22 --body "listo para merge"',
    'gh pr create --fill --base main --head fix/merge',
    'gh pr edit 22 --title "fix merge"',
    'gh pr list --search merge',
    'gh pr checkout merge',
    'gh pr view 22 --json state,merge',
  ];
  for (const comando of comandos) {
    esc.limpiarLog();
    assert.equal(esc.correr(comando), '', comando);
    assert.equal(esc.llamadas().length, 0, comando);
  }
});

test('el texto que un heredoc guarda en un .md o .txt no se revisa', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  const comandos = [
    "cat > reporte.md <<'EOF'\nAl final se usa `gh pr merge 22 -R dueno/repo --merge`.\ngh pr merge 22\nEOF",
    'cat >> reporte.txt <<"EOF"\ngh pr merge 22\nEOF',
    "cat <<'EOF' > reporte.md\ngh pr merge 22\nEOF",
    'cat <<"FIN_2" >> reporte.txt\ngh pr merge 22\nFIN_2',
    "cat>reporte.md<<'EOF'\ngh pr merge 22\nEOF",
    "\t cat\t >>\t reporte.md\t <<\t 'EOF'\t \ngh pr merge 22\nEOF",
    '\tcat\t<<\t"EOF"\t>\treporte.md\t\ngh pr merge 22\nEOF',
    "cat > ~/notas-1/C:x/a.b_2.md <<'EOF'\ngh pr merge 22\nEOF",
    "cat > $HOME/a.md <<'EOF'\ngh pr merge 22\nEOF",
    "cat > ${HOME}/a.txt <<'EOF'\ngh pr merge 22\nEOF",
    'cat > "mis notas/a.md" <<\'EOF\'\ngh pr merge 22\nEOF',
    'cat > "$HOME/a.txt" <<\'EOF\'\ngh pr merge 22\nEOF',
    "cat > 'mis notas (1)/C#.md' <<'EOF'\ngh pr merge 22\nEOF",
    "cat <<'EOF' > 'a b.txt'\ngh pr merge 22\nEOF",
    "cd /tmp/x && cat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    "mkdir -p notas; cat > notas/a.md <<'EOF'\ngh pr merge 22\nEOF",
    'cd "$HOME/x y" && cat > a.md <<\'EOF\'\ngh pr merge 22\nEOF',
    "cd 'x y' && cat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    "cd $HOME && cd ${HOME} && cat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    "[ -f x ] && [[ -d y ]] && cat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    'echo "it\'s" \'"\' && cat > a.md <<\'EOF\'\ngh pr merge 22\nEOF',
    "cd notas\ncat > a.md <<'EOF'\ngh pr merge 22\nEOF\necho listo",
    "cat > a.md <<'EOF'\ntexto\nEOF\ncat >> b.txt <<'FIN'\ngh pr merge 22\nFIN",
  ];
  for (const comando of comandos) {
    esc.limpiarLog();
    assert.equal(esc.correr(comando), '', comando);
    assert.equal(esc.llamadas().length, 0, comando);
  }
});

test('el texto de gh api y de la suite en un heredoc no se revisa, lo que sigue sí', (t) => {
  const esc = escenarioSuite(t);
  for (const comando of [
    "cat > a.md <<'EOF'\ngh api -X PUT repos/dueno/repo/pulls/22/merge\nEOF",
    "cat > a.md <<'EOF'\nSe corre `npm test`.\nnpm test\nEOF",
  ]) {
    assert.equal(esc.correr(comando), '', comando);
    assert.equal(esc.llamadas().length, 0, comando);
  }
  const api = decision(esc.correr("cat > a.md <<'EOF'\ntexto\nEOF\ngh api -X PUT repos/dueno/repo/pulls/22/merge"));
  assert.equal(api.permissionDecision, 'deny');
  assert.equal(api.permissionDecisionReason, MOTIVO_API);
  assert.equal(esc.llamadas().length, 0);
  const suite = decision(esc.correr("cat > a.md <<'EOF'\ntexto\nEOF\nnpm test"));
  assert.equal(suite.permissionDecision, 'deny');
  assert.equal(suite.permissionDecisionReason, DENY_SUITE);
});

test('la marca de cierre de un heredoc de texto no cuenta como suite', (t) => {
  const esc = escenarioSuite(t, CFG_SUITE_OK, 'on:\n  pull_request:\n- run: pytest\n');
  assert.equal(esc.correr("cat > a.md <<'pytest'\ntexto\npytest"), '');
  assert.equal(esc.llamadas().length, 0);
  const d = decision(esc.correr('pytest'));
  assert.equal(d.permissionDecision, 'deny');
  assert.equal(d.permissionDecisionReason, DENY_SUITE);
});

test('un envoltorio en el cuerpo de un heredoc no oculta la suite que sigue', (t) => {
  const esc = escenarioSuite(t);
  for (const comando of [
    'cat > a.md <<\'EOF\'\n -c "\nit\'s\nEOF\nbash -c "npm test"',
    "cat > a.md <<'EOF'\n -c '\nsay \"hi\nEOF\nbash -c 'npm test'",
  ]) {
    const d = decision(esc.correr(comando));
    assert.equal(d.permissionDecision, 'deny', comando);
    assert.equal(d.permissionDecisionReason, DENY_SUITE, comando);
  }
});

test('mencionar un envoltorio no impide ignorar el texto de un heredoc', (t) => {
  const esc = escenarioSuite(t);
  for (const comando of [
    "grep -c hola notas\ncat > a.md <<'EOF'\nnpm test\nEOF",
    "grep -c\"x\" notas\ncat > a.md <<'EOF'\nnpm test\nEOF",
    "cat > a.md <<'EOF'\nbash -c 'npm test'\nEOF\necho listo",
    "cat > a.md <<'EOF'\nbash -c 'npm test'\nEOF\necho \"listo\"",
    "echo ' -c \"'\ncat > a.md <<'EOF'\nnpm test\nEOF",
    "cat > a.md <<'EOF'\nbash -c \"gh pr merge 22\"\nEOF\necho \"listo\"",
  ]) {
    assert.equal(esc.correr(comando), '', comando);
    assert.equal(esc.llamadas().length, 0, comando);
  }
});

test('un texto entre comillas que menciona la suite sigue pasando', (t) => {
  const esc = escenarioSuite(t);
  for (const comando of ['echo "a; npm test"', 'git commit -m "x && npm test"']) {
    assert.equal(esc.correr(comando), '', comando);
    assert.equal(esc.llamadas().length, 0, comando);
  }
});

test('una orden con un argumento de verdad entre comillas no es la suite completa', (t) => {
  const flujo = (orden) => `on:\n  pull_request:\n- run: ${orden}\n`;
  const paquete = (script) => JSON.stringify({ scripts: { test: script } });
  for (const [script, orden, comandos] of [
    ['vitest', 'npm test', ['npm test -- " "', 'npm test -- "\'"', 'vitest " "', 'npm test -- ";x"', 'npm test -- "<b>"', 'vitest "|"']],
    ['jest --testPathIgnorePatterns ""', 'npm test', ['jest --testPathIgnorePatterns " "']],
    [null, 'pytest', ['pytest ""']],
    ['vitest " "', 'vitest', ['npm test']],
    ['vitest', 'vitest " "', ['npm test']],
  ]) {
    const esc = escenarioSuite(t, CFG_SUITE_OK, flujo(orden), script === null ? null : paquete(script));
    for (const comando of comandos) {
      assert.equal(esc.correr(comando), '', `${script} | ${orden}: ${comando}`);
      assert.equal(esc.llamadas().length, 0, `${script} | ${orden}: ${comando}`);
    }
  }
});

test('una orden o un script de pruebas que acaba en comilla se sigue reconociendo', (t) => {
  const script = 'node --test "tests/*.mjs"';
  const conScript = escenarioSuite(t, CFG_SUITE_OK, FLUJO_TEST, JSON.stringify({ scripts: { test: script } }));
  const conFlujo = escenarioSuite(t, CFG_SUITE_OK, 'on:\n  pull_request:\n- run: npm run test:u -- -t "a"\n');
  for (const [esc, comando] of [
    [conScript, script],
    [conScript, `${script} --silent`],
    [conFlujo, 'npm run test:u -- -t "a"'],
    [conFlujo, 'npm run test:u -- -t "a" --silent'],
  ]) {
    const d = decision(esc.correr(comando));
    assert.equal(d.permissionDecision, 'deny', comando);
    assert.equal(d.permissionDecisionReason, DENY_SUITE, comando);
  }
});

test('un argumento vacío al final no impide reconocer la suite', (t) => {
  for (const vacio of ['""', "''"]) {
    for (const script of [`jest --testPathIgnorePatterns ${vacio}`, `jest -x ${vacio} ${vacio}`]) {
      const conScript = escenarioSuite(t, CFG_SUITE_OK, FLUJO_TEST, JSON.stringify({ scripts: { test: script } }));
      const conFlujo = escenarioSuite(t, CFG_SUITE_OK, `on:\n  pull_request:\n- run: ${script}\n`, JSON.stringify({ scripts: { test: script } }));
      for (const [esc, comando] of [[conScript, script], [conScript, `npx ${script}`], [conFlujo, 'npm test']]) {
        const d = decision(esc.correr(comando));
        assert.equal(d.permissionDecision, 'deny', `${script}: ${comando}`);
        assert.equal(d.permissionDecisionReason, DENY_SUITE, `${script}: ${comando}`);
      }
    }
    // Sin script: un lado pierde un adorno que va detrás del argumento vacío.
    const sinScript = escenarioSuite(t, CFG_SUITE_OK, `on:\n  pull_request:\n- run: npm test ${vacio} --reporter="x"\n`, null);
    const d = decision(sinScript.correr(`npm test ${vacio}`));
    assert.equal(d.permissionDecision, 'deny', vacio);
    assert.equal(d.permissionDecisionReason, DENY_SUITE, vacio);
  }
});

test('una prueba suelta dentro de un envoltorio sigue pasando', (t) => {
  const esc = escenarioSuite(t);
  for (const comando of [
    'bash -c "npm test -- tests/a.spec.ts"',
    'echo \' -c "\'\nbash -c "npm test -- tests/a.spec.ts"',
  ]) {
    assert.equal(esc.correr(comando), '', comando);
    assert.equal(esc.llamadas().length, 0, comando);
  }
});

test('miles de comillas detrás de la suite no demoran el gancho', (t) => {
  const esc = escenarioSuite(t);
  for (const [nombre, relleno] of Object.entries({
    'comillas dobles': '"'.repeat(120000),
    'comillas simples': "'".repeat(120000),
    'comillas alternadas': `"'`.repeat(60000),
    'espacios': ' '.repeat(120000),
    'comillas y espacios': `" ' `.repeat(30000),
    'pares completos': '"a"'.repeat(40000),
    'una comilla sin pareja al principio': `"${'a'.repeat(120000)}`,
  })) {
    const comando = `npm test ${relleno}x`;
    assert.ok(comando.length > 100000, nombre);
    const inicio = process.cpuUsage();
    assert.equal(esc.correr(comando), '', nombre);
    const { user, system } = process.cpuUsage(inicio);
    assert.ok(user + system < 1_000_000, `${nombre}: tardó ${(user + system) / 1000} ms de CPU`);
  }
});

test('lo que casi cumple la forma de un heredoc de texto se sigue rechazando', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  const comandos = [
    // La cabecera
    'cat > a.md <<EOF\ngh pr merge 22\nEOF',
    "bash <<'EOF'\ngh pr merge 22\nEOF",
    "cat <<'EOF' | bash\ngh pr merge 22\nEOF",
    "cat <<'EOF'\ngh pr merge 22\nEOF",
    "cat > a.sh <<'EOF'\ngh pr merge 22\nEOF",
    "cat > a.md.sh <<'EOF'\ngh pr merge 22\nEOF",
    "cat > a.mdx <<'EOF'\ngh pr merge 22\nEOF",
    "cat > xamd <<'EOF'\ngh pr merge 22\nEOF",
    'cat > "a.sh" "b.md" <<\'EOF\'\ngh pr merge 22\nEOF',
    "cat > 'a.sh' 'b.md' <<'EOF'\ngh pr merge 22\nEOF",
    'cat > "a.sh" <<\'EOF\'\ngh pr merge 22\nEOF',
    "cat > 'a.sh' <<'EOF'\ngh pr merge 22\nEOF",
    "cat > a b.md <<'EOF'\ngh pr merge 22\nEOF",
    "cat > .md <<'EOF'\ngh pr merge 22\nEOF",
    "cat > a.md <<'E F'\ngh pr merge 22\nE F",
    'cat > a.md <<"E-F"\ngh pr merge 22\nE-F',
    "bash > a.md <<'EOF'\ngh pr merge 22\nEOF",
    'cat > "`x`.md" <<\'EOF\'\ngh pr merge 22\nEOF',
    "cat > ${z-.md <<'EOF'\n}; gh pr merge 22\nEOF",
    'cat > "${z-.md" <<\'EOF\'\n"}"; gh pr merge 22\nEOF',
    "cat > a.md <<'EOF' && bash a.md\ngh pr merge 22\nEOF",
    "cat <<'EOF' > a.md | bash\ngh pr merge 22\nEOF",
    "echo cat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    "echo a | cat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    "echo a & cat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    "# cat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    "# antes; cat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    'echo "antes; cat > a.md <<\'EOF\'\ngh pr merge 22\nEOF',
    // El cierre
    "cat > a.md <<'EOF'\ngh pr merge 22",
    "cat > a.md <<'EOF'\ngh pr merge 22\n EOF",
    "cat > a.md <<'EOF'\ngh pr merge 22\nEOF ",
    "cat > a.md <<'EOF'\ngh pr merge 22\nEOF\r",
    // Un `\r`, que el bash de Git para Windows descarta, cierra antes de la otra `EOF`
    "cat > a.md <<'EOF'\ntexto\nEOF\r\ngh pr merge 22\nEOF",
    "cat > a.md <<'EOF'\ntexto\nE\rOF\ngh pr merge 22\nEOF",
    "cat > a.md <<'EOF'\ntexto\n\rEOF\ngh pr merge 22\nEOF",
    "cat > a.md <<'EOF'\ntexto\nEOF\r\ngh pr merge 22\ncat > b.md <<'EOF'\ntexto\nEOF",
    "declare -A a\na\r[\ncat > a.md <<\"EOF\"\n]=1; gh pr merge 22\nEOF",
    // Una línea anterior que cambia cómo se lee la siguiente
    'echo "\ncat > a.md <<\'EOF\'\ngh pr merge 22\nEOF',
    "echo '\ncat > a.md <<\"EOF\"\ngh pr merge 22\nEOF",
    'echo "a" "\ncat > a.md <<\'EOF\'\ngh pr merge 22\nEOF',
    "echo 'a' '\ncat > a.md <<\"EOF\"\ngh pr merge 22\nEOF",
    "echo a \\\ncat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    "echo a # b\ncat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    "sort < b\ncat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    "(cd x\ncat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    "echo `\ncat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    'echo "#"\ncat > a.md <<\'EOF\'\ngh pr merge 22\nEOF',
    "echo '#'\ncat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    "echo ${z-\ncat > a.md <<'EOF'\n}; gh pr merge 22\nEOF",
    'echo "${z-"\ncat > a.md <<\'EOF\'\n"}"; gh pr merge 22\nEOF',
    "echo ${z-}\ncat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    "echo $'\\'\ncat > a.md <<\"EOF\"\n'; gh pr merge 22\nEOF",
    "declare -A a\na[\ncat > a.md <<\"EOF\"\n]=1; gh pr merge 22\nEOF",
    "declare -A a_\na_[\ncat > a.md <<\"EOF\"\n]=1; gh pr merge 22\nEOF",
    "declare -A a1\na1[\ncat > a.md <<\"EOF\"\n]=1; gh pr merge 22\nEOF",
    // Desde la línea que no cumple no se quita nada más
    "cat > a.md <<'EOF'\ncat > b.md <<'FIN'\ngh pr merge 22\nFIN",
    "cat > a.md <<'EOF'\ntexto\nEOF\necho a # b\ncat > b.md <<'EOF'\ngh pr merge 22\nEOF",
    "cat > a.md <<'EOF'\ntexto\nEOF\necho a \\\ncat > b.md <<'EOF'\ngh pr merge 22\nEOF",
    "cat > a.md <<'EOF'\ntexto\nEOF\nsort < b\ncat > b.md <<'EOF'\ngh pr merge 22\nEOF",
    "cat > a.md <<'EOF'\ntexto\nEOF\n(cd x)\ncat > b.md <<'EOF'\ngh pr merge 22\nEOF",
    "cat > a.md <<'EOF'\ntexto\nEOF\necho \"\ncat > b.md <<'EOF'\ngh pr merge 22\nEOF",
    // La orden entre comillas invertidas que la terminal sí ejecuta
    'gh pr comment 5 --body "Se usa `gh pr merge 22 -R dueno/repo --merge`."',
  ];
  for (const comando of comandos) {
    esc.limpiarLog();
    const d = decision(esc.correr(comando));
    assert.equal(d.permissionDecision, 'deny', comando);
    assert.equal(d.permissionDecisionReason, MOTIVO_FUSION, comando);
    assert.equal(esc.llamadas().length, 0, comando);
  }
});

test('en PowerShell, que no tiene heredoc, no se quita ningún texto', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  const d = decision(esc.correr('echo ‘\ncat > a.md <<"EOF"\n’; gh pr merge 22\nEOF', { tool: 'PowerShell' }));
  assert.equal(d.permissionDecision, 'deny');
  assert.equal(d.permissionDecisionReason, MOTIVO_FUSION);
  assert.equal(esc.llamadas().length, 0);
});

test('lo que va fuera del cuerpo de un heredoc se revisa como siempre', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  for (const comando of [
    "cat > a.md <<'EOF'\ntexto\nEOF\ngh pr merge 22",
    "cat > a.md <<'EOF'\ntexto\nEOF\ncat > b.md <<'EOF'\ntexto\nEOF\ngh pr merge 22",
    "gh pr merge 22; cat > a.md <<'EOF'\ntexto\nEOF",
  ]) {
    const d = decision(esc.correr(comando));
    assert.equal(d.permissionDecision, 'deny', comando);
    assert.equal(d.permissionDecisionReason, MOTIVO_FUSION, comando);
    assert.equal(esc.llamadas().length, 0, comando);
  }
  const fusion = "gh pr merge 22 -R dueno/repo --merge\ncat > a.md <<'EOF'\ngh pr merge 22\nEOF";
  assert.equal(esc.correr(fusion), '');
  assert.equal(esc.llamadas().length, 2);
  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: ok([{ name: 'pruebas', bucket: 'fail', workflow: 'CI' }]) });
  const d = decision(esc.correr(fusion));
  assert.equal(d.permissionDecision, 'deny');
  assert.equal(d.permissionDecisionReason, 'Fallaron los chequeos: pruebas. Corrige y empuja antes de fusionar.');
});

test('una entrada muy larga que imita un heredoc no demora el gancho', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  const final = "\ncat > a.md <<'EOF'\ngh pr merge 22\nEOF";
  const rechazadas = {
    'cabeceras sin cierre': `${"cat > a.md <<'EOF'\n".repeat(6000)}gh pr merge 22`,
    'comillas dobles': `echo ${'""'.repeat(60000)} #${final}`,
    'comillas simples': `echo ${"''".repeat(60000)} #${final}`,
    'punto y coma': `${'a;'.repeat(60000)}#${final}`,
    '&& cat >': `x ${'&& cat > '.repeat(12000)}a.md <<'EOF' x\ngh pr merge 22\nEOF`,
    'destino sin comillas': `cat > ${'.md'.repeat(40000)} <<'EOF' x\ngh pr merge 22\nEOF`,
    'destino entre comillas': `cat > "${'.md'.repeat(40000)}" <<'EOF' x\ngh pr merge 22\nEOF`,
    'destino con variables': `cat > ${'$aaaaaaaa'.repeat(12000)} <<'EOF'\ngh pr merge 22\nEOF`,
    'heredocs completos y una fusión': `${"cat > a.md <<'EOF'\ntexto\nEOF\n".repeat(4000)}gh pr merge 22`,
  };
  const medir = (nombre, comando) => {
    assert.ok(comando.length > 100000, nombre);
    const inicio = Date.now();
    const salida = esc.correr(comando);
    assert.ok(Date.now() - inicio < 1000, `${nombre}: tardó ${Date.now() - inicio} ms`);
    return salida;
  };
  for (const [nombre, comando] of Object.entries(rechazadas)) {
    const d = decision(medir(nombre, comando));
    assert.equal(d.permissionDecision, 'deny', nombre);
    assert.equal(d.permissionDecisionReason, MOTIVO_FUSION, nombre);
  }
  assert.equal(medir('heredocs completos', "cat > a.md <<'EOF'\ngh pr merge 22\nEOF\n".repeat(4000)), '');
  assert.equal(esc.llamadas().length, 0);
});

test('C4: fallos, cancelaciones y pendientes se deniegan con sus nombres o con --watch', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  const comando = 'gh pr merge 22 -R dueno/repo --merge';

  esc.cambiarConfig({
    view: ok(PR_ABIERTO),
    checks: ok([
      { name: 'primero', bucket: 'pass', workflow: 'CI' },
      { name: 'segundo-malo', bucket: 'fail', workflow: 'CI' },
      { name: 'tercero', bucket: 'pass', workflow: 'CI' },
    ]),
  });
  let d = decision(esc.correr(comando));
  assert.equal(d.permissionDecision, 'deny');
  assert.equal(d.permissionDecisionReason, 'Fallaron los chequeos: segundo-malo. Corrige y empuja antes de fusionar.');

  esc.cambiarConfig({
    view: ok(PR_ABIERTO),
    checks: ok([
      { name: 'uno', bucket: 'pass', workflow: 'CI' },
      { name: 'dos', bucket: 'pass', workflow: 'CI' },
      { name: 'ultimo-malo', bucket: 'cancel', workflow: 'CI' },
    ]),
  });
  d = decision(esc.correr(comando));
  assert.equal(d.permissionDecision, 'deny');
  assert.equal(d.permissionDecisionReason, 'Fallaron los chequeos: ultimo-malo. Corrige y empuja antes de fusionar.');

  esc.cambiarConfig({
    view: ok(PR_ABIERTO),
    checks: ok([
      { name: 'uno', bucket: 'pass', workflow: 'CI' },
      { name: 'tardado', bucket: 'pending', workflow: 'CI' },
    ]),
  });
  d = decision(esc.correr(comando));
  assert.equal(d.permissionDecision, 'deny');
  assert.equal(d.permissionDecisionReason, 'El CI aún no termina. Espera con: gh pr checks 22 -R dueno/repo --watch');

  for (const [bucket, esperado] of [
    ['fail', 'Fallaron los chequeos: externo. Corrige y empuja antes de fusionar.'],
    ['cancel', 'Fallaron los chequeos: externo. Corrige y empuja antes de fusionar.'],
    ['pending', 'El CI aún no termina. Espera con: gh pr checks 22 -R dueno/repo --watch'],
  ]) {
    esc.cambiarConfig({
      view: ok(PR_ABIERTO),
      checks: ok([
        { name: 'acciones', bucket: 'pass', workflow: 'CI' },
        { name: 'externo', bucket, workflow: '' },
      ]),
    });
    d = decision(esc.correr(comando));
    assert.equal(d.permissionDecision, 'deny', bucket);
    assert.equal(d.permissionDecisionReason, esperado, bucket);
  }
});

test('C5: sin chequeos de Actions se consultan los flujos del commit del PR', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  const comando = 'gh pr merge 22 -R dueno/repo --merge';
  const conFuera = ok([{ name: 'externo', bucket: 'pass', workflow: '' }]);
  const flujoTexto = (texto) => ok({ data: { repository: { base: null, rama: { entries: [{ name: 'ci.yml', object: { text: texto } }] } } } });

  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: conFuera, api: flujoTexto('on:\n  pull_request:\n') });
  let d = decision(esc.correr(comando));
  assert.equal(d.permissionDecision, 'deny');
  assert.equal(d.permissionDecisionReason, DENY_FLUJOS);
  const llamadas = esc.llamadas();
  assert.equal(llamadas.length, 3);
  assert.equal(llamadas[2][0], 'api');
  assert.equal(llamadas[2][1], 'graphql');
  assert.ok(llamadas[2].some((a) => a.startsWith('query=') && a.includes('rama:object(expression:$rama)') && a.includes('base:object(expression:$base)')));
  assert.ok(llamadas[2].includes('dueno=dueno'));
  assert.ok(llamadas[2].includes('nombre=repo'));
  assert.ok(llamadas[2].includes('rama=oid1:.github/workflows'));
  assert.ok(llamadas[2].includes('base=desarrollo:.github/workflows'));

  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: conFuera, api: flujoTexto('# pull_request\non: push\n') });
  assert.equal(esc.correr(comando), '');
  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: conFuera, api: flujoTexto('on:\n  pull_request_target:\n') });
  const dTarget = decision(esc.correr(comando));
  assert.equal(dTarget.permissionDecision, 'deny');
  assert.equal(dTarget.permissionDecisionReason, DENY_FLUJOS);
  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: conFuera, api: ok({ data: { repository: { base: null, rama: { entries: [{ name: 'README.md', object: { text: 'pull_request' } }, { name: 1, object: { text: 'pull_request' } }, null] } } } }) });
  assert.equal(esc.correr(comando), '');
  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: conFuera, api: ok({ data: { repository: { base: null, rama: null } } }) });
  assert.equal(esc.correr(comando), '');
  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: conFuera, api: ok({ data: { repository: { base: null, rama: {} } } }) });
  d = decision(esc.correr(comando));
  assert.equal(d.permissionDecision, 'ask');
  assert.equal(d.permissionDecisionReason, ASK_DATOS);
  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: ok([]), api: ok({ data: { repository: { base: null, rama: { entries: [] } } } }) });
  assert.equal(esc.correr(comando), '');
  esc.cambiarConfig({ view: ok({ number: 22, state: 'OPEN' }), checks: conFuera, api: flujoTexto('on:\n  pull_request:\n') });
  d = decision(esc.correr(comando));
  assert.equal(d.permissionDecision, 'ask');
  assert.equal(d.permissionDecisionReason, ASK_DATOS);
  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: conFuera, api: flujoTexto(null) });
  d = decision(esc.correr(comando));
  assert.equal(d.permissionDecision, 'ask');
  assert.equal(d.permissionDecisionReason, ASK_DATOS);
});

test('sin GitHub Actions, un chequeo externo en rojo o en curso tampoco deja fusionar', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  for (const [bucket, motivo] of [['fail', /Fallaron los chequeos: vercel/], ['cancel', /vercel/], ['pending', /--watch/]]) {
    esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: ok([{ name: 'otro', bucket: 'pass', workflow: '' }, { name: 'vercel', bucket, workflow: '' }]) });
    const d = decision(esc.correr('gh pr merge 22 -R dueno/repo --merge'));
    assert.equal(d.permissionDecision, 'deny', bucket);
    assert.match(d.permissionDecisionReason, motivo);
  }
});

test('un comando muy largo no demora el gancho', (t) => {
  const esc = escenarioSuite(t);
  const inicio = Date.now();
  for (const comando of [
    `gh${' -R=a'.repeat(5000)} status`,
    `gh pr${' --repo=a'.repeat(5000)} view`,
    `VAR=${'a='.repeat(5000)} echo`,
    `echo ${'-c "x '.repeat(3001)}`,
    `npm test ${'--workers=2 '.repeat(5000)}x`,
  ]) assert.equal(esc.correr(comando), '', comando.slice(0, 30));
  assert.ok(Date.now() - inicio < 5000, `tardó ${Date.now() - inicio} ms`);
});

test('una fusión no depende de que la carpeta de la sesión exista', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  assert.equal(esc.correr('gh pr merge 22 -R dueno/repo --merge', { cwd: join(esc.base, 'no-existe') }), '');
  assert.equal(esc.llamadas().length, 2);
});

test('lee la suite de una línea del flujo con variables, otra orden o comentario', (t) => {
  const flujo = (linea) => FLUJO_TEST.replace('npm test', linea);
  for (const linea of ['npm test # todo', 'CI=true npm test', 'npm run build && npm test', '"npm test"']) {
    const esc = escenarioSuite(t, CFG_SUITE_OK, flujo(linea));
    assert.equal(decision(esc.correr('npm test')).permissionDecisionReason, DENY_SUITE, linea);
  }
  const vitest = escenarioSuite(t, CFG_SUITE_OK, flujo('vitest'), null);
  assert.equal(decision(vitest.correr('npx vitest run')).permissionDecisionReason, DENY_SUITE);
  const comentada = escenarioSuite(t, CFG_SUITE_OK, `# ejemplo: cd api && pytest\n${FLUJO_TEST}`);
  assert.equal(comentada.correr('pytest'), '');
  for (const disparador of ['push # pull_request', 'issue_comment\nx: github.event.pull_request', 'issue_comment\nx: pull_request.number']) {
    const esc = escenarioSuite(t, CFG_SUITE_OK, `on: ${disparador}\n  - run: npm test\n`);
    assert.equal(esc.correr('npm test'), '', disparador);
  }
});

test('una rama anterior al CI no se fusiona hasta tener corridas', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  const carpeta = (texto) => ({ entries: [{ name: 'otro.yml', object: { text: 'on: push' } }, { name: 'ci.yml', object: { text: texto } }] });
  const correr = (rama, base) => {
    esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: ok([]), api: ok({ data: { repository: { rama, base } } }) });
    return esc.correr('gh pr merge 22 -R dueno/repo --merge');
  };
  for (const enRama of [null, carpeta('on: push')]) {
    const d = decision(correr(enRama, carpeta('on: pull_request')));
    assert.equal(d.permissionDecision, 'deny');
    assert.match(d.permissionDecisionReason, /anterior al CI/);
  }
  assert.equal(correr(null, carpeta('on: push')), '');
  assert.equal(decision(correr(null, undefined)).permissionDecisionReason, ASK_DATOS);
  esc.cambiarConfig({ view: ok({ ...PR_ABIERTO, baseRefName: undefined }), checks: ok([]), api: ok({ data: { repository: { rama: null, base: null } } }) });
  assert.equal(decision(esc.correr('gh pr merge 22 -R dueno/repo --merge')).permissionDecisionReason, ASK_DATOS);
  assert.equal(decision(correr(null, carpeta(null))).permissionDecisionReason, ASK_DATOS);
});

test('C6: fallos, tiempos, JSON raro, buckets raros y todo skipping responden ask', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  const comando = 'gh pr merge 22 -R dueno/repo --merge';
  const esAsk = (motivo) => {
    const d = decision(esc.correr(comando));
    assert.equal(d.permissionDecision, 'ask');
    assert.equal(d.permissionDecisionReason, motivo);
  };

  esc.cambiarConfig({ view: error('fallo') });
  esAsk(ASK_VIEW);

  esc.cambiarConfig({ view: { status: 0, stdout: 'no es json', stderr: '' } });
  esAsk(ASK_DATOS);

  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: { status: 0, stdout: 'roto', stderr: '' } });
  esAsk(ASK_LISTA);

  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: { status: 0, stdout: '{}', stderr: '' } });
  esAsk(ASK_LISTA);

  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: { status: 0, stdout: '', stderr: '' } });
  esAsk(ASK_LISTA);

  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: ok([{ name: 'a', bucket: 'raro', workflow: 'CI' }]) });
  esAsk(ASK_BUCKET);

  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: ok([null]) });
  esAsk(ASK_BUCKET);

  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: ok(['texto']) });
  esAsk(ASK_BUCKET);

  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: ok([{ name: 'a', bucket: 'skipping', workflow: 'CI' }]) });
  esAsk(ASK_SIN_PASS);

  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: ok(PASAN, { dormir: 1500 }) });
  const inicioChecks = Date.now();
  const dChecks = decision(esc.correr(comando, { opciones: { limiteLlamadaMs: 400, limiteTotalMs: 2000 } }));
  assert.equal(dChecks.permissionDecision, 'ask');
  assert.equal(dChecks.permissionDecisionReason, ASK_CHECKS);
  assert.ok(Date.now() - inicioChecks < 1500);

  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: ok([{ name: 'externo', bucket: 'pass', workflow: '' }]), api: error('fallo') });
  esAsk(ASK_FLUJOS);

  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: ok([{ name: 'externo', bucket: 'pass', workflow: '' }]), api: { status: 0, stdout: 'roto', stderr: '' } });
  esAsk(ASK_DATOS);

  esc.cambiarConfig({ view: ok({ number: 22 }), checks: ok(PASAN) });
  esAsk(ASK_DATOS);

  esc.cambiarConfig({ view: ok({ number: 22, state: 'CLOSED', headRefOid: 'oid1' }), checks: ok(PASAN) });
  esc.limpiarLog();
  assert.equal(esc.correr(comando), '');
  assert.equal(esc.llamadas().length, 1);

  esc.cambiarConfig({ view: ok({ number: 22, state: 'MERGED', headRefOid: 'oid1' }), checks: ok(PASAN) });
  assert.equal(esc.correr(comando), '');

  esc.cambiarConfig(CFG_FUSION_OK);
  esc.limpiarLog();
  const opcionesNoExiste = { env: { ...esc.env, GANCHO_GH: join(esc.base, 'gh-inexistente') } };
  let d = decision(esc.correr(comando, { opciones: opcionesNoExiste }));
  assert.equal(d.permissionDecision, 'ask');
  assert.equal(d.permissionDecisionReason, ASK_VIEW);

  esc.cambiarConfig({ view: ok(PR_ABIERTO, { dormir: 500 }) });
  const inicio = Date.now();
  d = decision(esc.correr(comando, { opciones: { limiteLlamadaMs: 100, limiteTotalMs: 2000 } }));
  const transcurrido = Date.now() - inicio;
  assert.equal(d.permissionDecision, 'ask');
  assert.equal(d.permissionDecisionReason, ASK_VIEW);
  assert.ok(transcurrido < 1500, `tardó ${transcurrido} ms`);
});

test('C7: gh api para fusionar se deniega y pide gh pr merge', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  const comandos = [
    'gh api repos/dueno/repo/pulls/22/merge -X PUT',
    'gh api graphql -f query="mutation { mergePullRequest(input:{pullRequestId:\\"x\\"}) { pullRequest { id } } }"',
    'echo listo && gh api repos/dueno/repo/pulls/22/merge',
  ];
  for (const comando of comandos) {
    esc.limpiarLog();
    const d = decision(esc.correr(comando));
    assert.equal(d.permissionDecision, 'deny', comando);
    assert.equal(d.permissionDecisionReason, MOTIVO_API, comando);
    assert.equal(esc.llamadas().length, 0);
  }
  esc.limpiarLog();
  assert.equal(esc.correr('gh api repos/dueno/repo/pulls/22'), '');
  assert.equal(esc.llamadas().length, 0);
});

test('C8: la suite del CI con PR abierto y sin fallos se deniega', (t) => {
  const esc = escenarioSuite(t, {
    viewSuite: ok({ number: 22, state: 'OPEN' }),
    checksSuite: ok([
      { name: 'pruebas', bucket: 'pass', workflow: 'CI' },
      { name: 'lint', bucket: 'pending', workflow: 'CI' },
    ]),
  });
  esc.limpiarLog();
  const d = decision(esc.correr('npm test'));
  assert.equal(d.permissionDecision, 'deny');
  assert.equal(d.permissionDecisionReason, DENY_SUITE);
  const llamadas = esc.llamadas();
  assert.deepEqual(llamadas[0], ['pr', 'view', '--json', 'number,state']);
  assert.deepEqual(llamadas[1], ['pr', 'checks', '22', '--json', 'name,bucket,workflow']);

  esc.cambiarConfig({
    viewSuite: ok({ number: 22, state: 'OPEN' }),
    checksSuite: ok([{ name: 'pendiente', bucket: 'pending', workflow: 'CI' }]),
  });
  const d2 = decision(esc.correr('npm test'));
  assert.equal(d2.permissionDecision, 'deny');
  assert.equal(d2.permissionDecisionReason, DENY_SUITE);
});

test('C9: la suite no produce salida con CI fallido, sin PR, PR cerrado o sin flujos de PR', (t) => {
  const esc = escenarioSuite(t);
  const comando = 'npm test';

  esc.cambiarConfig({ viewSuite: ok({ number: 22, state: 'OPEN' }), checksSuite: ok([{ name: 'a', bucket: 'fail', workflow: 'CI' }]) });
  assert.equal(esc.correr(comando), '');
  esc.cambiarConfig({ viewSuite: ok({ number: 22, state: 'OPEN' }), checksSuite: ok([{ name: 'a', bucket: 'cancel', workflow: 'CI' }]) });
  assert.equal(esc.correr(comando), '');

  esc.cambiarConfig({ viewSuite: error('no pull requests found for branch "feat"') });
  esc.limpiarLog();
  assert.equal(esc.correr(comando), '');
  assert.equal(esc.llamadas().length, 1);

  esc.cambiarConfig({ viewSuite: ok({ number: 22, state: 'CLOSED' }) });
  esc.limpiarLog();
  assert.equal(esc.correr(comando), '');
  assert.equal(esc.llamadas().length, 1);

  const sinPr = escenarioSuite(t, CFG_SUITE_OK, FLUJO_SOLO_PUSH);
  sinPr.limpiarLog();
  assert.equal(sinPr.correr(comando), '');
  assert.equal(sinPr.llamadas().length, 0);

  const sinCarpeta = crearEscenario(t, CFG_SUITE_OK, { esRepo: true, archivos: { 'package.json': PAQUETE_PLAYWRIGHT } });
  sinCarpeta.limpiarLog();
  assert.equal(sinCarpeta.correr(comando), '');
  assert.equal(sinCarpeta.llamadas().length, 0);
});

test('C10: reconoce las formas equivalentes de la suite del CI', (t) => {
  const esc = escenarioSuite(t);
  const comandos = [
    'npm test',
    'npm t',
    'npm run test',
    'npx playwright test',
    'npm test -- --reporter=line',
    'npm test -- --workers 2',
    'npm run check && npm test',
    'bash -c "npm run check && npm test"',
    'node x/con-limite.mjs --minutos 5 -- npm test',
    'node x/con-limite.mjs --turno suite,navegador --minutos 5 -- npm test',
    'echo listo; npm test',
    '(npm test)',
    'npm test 2>&1',
    'npm test;',
    'npm run test;echo x',
    'npm run test; echo x',
    '(npm run test)',
    'npm run test&& echo x',
    'npm run test|cat',
    'npm run test>log.txt',
    'echo listo\nnpm test',
    'if ($x) { npm test; echo 1 }',
    'VAR=1 npm test',
    'bash -c "npm run test"',
  ];
  for (const comando of comandos) {
    esc.limpiarLog();
    const d = decision(esc.correr(comando));
    assert.equal(d.permissionDecision, 'deny', comando);
    assert.equal(d.permissionDecisionReason, DENY_SUITE, comando);
    assert.equal(esc.llamadas().length, 2, comando);
  }

  const sub = join(esc.repo, 'sub');
  mkdirSync(sub, { recursive: true });
  esc.limpiarLog();
  const dSub = decision(esc.correr('npm test', { cwd: sub }));
  assert.equal(dSub.permissionDecision, 'deny');
  assert.equal(dSub.permissionDecisionReason, DENY_SUITE);
  assert.equal(esc.llamadas().length, 2);

  const flujoUnaLinea = 'on:\n  pull_request:\n- run: npm run test:servidor\n';
  const uno = escenarioSuite(t, CFG_SUITE_OK, flujoUnaLinea);
  for (const comando of ['npm run test:servidor', 'npm run test:servidor; echo x']) {
    const d = decision(uno.correr(comando));
    assert.equal(d.permissionDecision, 'deny', comando);
    assert.equal(d.permissionDecisionReason, DENY_SUITE, comando);
  }

  const flujoBloque = 'on:\n  pull_request:\n- run: |\n    npm run test:servidor\n';
  const dos = escenarioSuite(t, CFG_SUITE_OK, flujoBloque);
  const dDos = decision(dos.correr('npm run test:servidor'));
  assert.equal(dDos.permissionDecision, 'deny');
  assert.equal(dDos.permissionDecisionReason, DENY_SUITE);

  const flujoComillas = 'on:\n  pull_request:\n- run: "npm run test:comillas"\n';
  const tres = escenarioSuite(t, CFG_SUITE_OK, flujoComillas);
  const dTres = decision(tres.correr('npm run test:comillas'));
  assert.equal(dTres.permissionDecision, 'deny');
  assert.equal(dTres.permissionDecisionReason, DENY_SUITE);

  const flujoComillasSimples = "on:\n  pull_request:\n- run: 'npm run test:simples'\n";
  const cuatro = escenarioSuite(t, CFG_SUITE_OK, flujoComillasSimples);
  const dCuatro = decision(cuatro.correr('npm run test:simples'));
  assert.equal(dCuatro.permissionDecision, 'deny');
  assert.equal(dCuatro.permissionDecisionReason, DENY_SUITE);

  const flujoOtros = 'on:\n  pull_request:\n- run: npx vitest\n- run: npx jest\n- run: pytest\n- run: node --test\n';
  const cinco = escenarioSuite(t, CFG_SUITE_OK, flujoOtros);
  for (const comando of ['npx vitest', 'npx jest', 'pytest', 'node --test']) {
    cinco.limpiarLog();
    const d = decision(cinco.correr(comando));
    assert.equal(d.permissionDecision, 'deny', comando);
    assert.equal(d.permissionDecisionReason, DENY_SUITE, comando);
    assert.equal(cinco.llamadas().length, 2, comando);
  }
});

test('C11: lo que no es la suite no produce salida ni llama a gh', (t) => {
  const flujo = `on:
  pull_request:
- run: npm test
- run: npm run check
- run: npm run build
`;
  const esc = escenarioSuite(t, CFG_SUITE_OK, flujo);
  const comandos = [
    'npm test -- tests/a.spec.ts',
    'npx playwright test -g "S18"',
    'npm test -- --shard=1/3',
    'npm run check',
    'npm run build',
    'npm run test:otra',
    'echo "npm test"',
  ];
  for (const comando of comandos) {
    esc.limpiarLog();
    assert.equal(esc.correr(comando), '', comando);
    assert.equal(esc.llamadas().length, 0, comando);
  }

  const noYml = crearEscenario(t, CFG_SUITE_OK, {
    esRepo: true,
    archivos: { 'package.json': PAQUETE_PLAYWRIGHT, '.github/workflows/ci.txt': FLUJO_TEST },
  });
  noYml.limpiarLog();
  assert.equal(noYml.correr('npm test'), '');
  assert.equal(noYml.llamadas().length, 0);
});

test('C12: CICLO_TURNO=1 apaga solo la regla de la suite', (t) => {
  const esc = escenarioSuite(t, { ...CFG_SUITE_OK, ...CFG_FUSION_OK });
  const conTurno = (valor) => ({ ...esc.env, CICLO_TURNO: valor });

  esc.limpiarLog();
  assert.equal(esc.correr('npm test', { opciones: { env: conTurno('1') } }), '');
  assert.equal(esc.llamadas().length, 0);

  esc.limpiarLog();
  assert.equal(esc.correr('gh pr merge 22 -R dueno/repo --merge', { opciones: { env: conTurno('1') } }), '');
  assert.equal(esc.llamadas().length, 2);

  esc.limpiarLog();
  const d = decision(esc.correr('npm test', { opciones: { env: conTurno('0') } }));
  assert.equal(d.permissionDecision, 'deny');
  assert.equal(d.permissionDecisionReason, DENY_SUITE);
  assert.equal(esc.llamadas().length, 2);

  esc.limpiarLog();
  const dOtro = decision(esc.correr('npm test', { opciones: { env: conTurno('otro') } }));
  assert.equal(dOtro.permissionDecision, 'deny');
  assert.equal(dOtro.permissionDecisionReason, DENY_SUITE);
});

test('C13: si gh falla o el PR no tiene chequeos de Actions, avisa sin decidir', (t) => {
  const esc = escenarioSuite(t);
  const aviso = (salida, motivo) => {
    const d = decision(salida);
    assert.equal(d.additionalContext, motivo);
    assert.equal(d.permissionDecision, undefined);
    assert.equal(d.permissionDecisionReason, undefined);
  };

  esc.cambiarConfig({ viewSuite: error('falla de red') });
  aviso(esc.correr('npm test'), AVISO_SUITE);

  esc.cambiarConfig({ viewSuite: ok({ number: 22, state: 'OPEN' }), checksSuite: ok([]) });
  aviso(esc.correr('npm test'), AVISO_SIN_ACCIONES);

  esc.cambiarConfig({ viewSuite: ok({ number: 22, state: 'OPEN' }), checksSuite: error("no checks reported on the 'feat' branch") });
  aviso(esc.correr('npm test'), AVISO_SIN_ACCIONES);

  esc.cambiarConfig({ viewSuite: ok({ number: 22, state: 'OPEN' }), checksSuite: ok([{ name: 'externo', bucket: 'pass', workflow: '' }]) });
  aviso(esc.correr('npm test'), AVISO_SIN_ACCIONES);

  esc.cambiarConfig({ viewSuite: ok({ number: 22, state: 'OPEN' }), checksSuite: { status: 0, stdout: 'roto', stderr: '' } });
  aviso(esc.correr('npm test'), AVISO_LISTA);

  esc.cambiarConfig({ viewSuite: ok({ number: 22, state: 'OPEN' }), checksSuite: ok([{ name: 'a', bucket: 'raro', workflow: 'CI' }]) });
  aviso(esc.correr('npm test'), AVISO_BUCKET);

  esc.cambiarConfig({ viewSuite: { status: 0, stdout: 'roto', stderr: '' } });
  aviso(esc.correr('npm test'), AVISO_SUITE);

  esc.cambiarConfig({ viewSuite: ok({ state: 'OPEN' }) });
  aviso(esc.correr('npm test'), AVISO_SUITE);

  esc.cambiarConfig({ viewSuite: ok({ number: 22, state: 'OPEN' }), checksSuite: ok([{ name: 'a', bucket: 'skipping', workflow: 'CI' }]) });
  aviso(esc.correr('npm test'), AVISO_OMITIDOS);

  esc.cambiarConfig({ viewSuite: ok({ number: 22, state: 'OPEN' }), checksSuite: ok([{ name: 'a', bucket: 'pass', workflow: 'CI' }], { dormir: 1500 }) });
  aviso(esc.correr('npm test', { opciones: { limiteLlamadaMs: 400, limiteTotalMs: 2000 } }), AVISO_CHECKS);
});

test('si no se puede leer package.json o un flujo de trabajo, avisa con additionalContext', (t) => {
  const avisoLectura = (esc, comando, motivo) => {
    esc.limpiarLog();
    const d = decision(esc.correr(comando));
    assert.equal(d.additionalContext, motivo);
    assert.equal(d.permissionDecision, undefined);
    assert.equal(d.permissionDecisionReason, undefined);
    assert.equal(esc.llamadas().length, 0);
  };

  const roto = escenarioSuite(t, CFG_SUITE_OK, FLUJO_TEST, '{roto');
  avisoLectura(roto, 'npx playwright test', 'No se pudo revisar la suite: no se pudo leer package.json. El comando sigue.');

  const conBom = escenarioSuite(t, CFG_SUITE_OK, FLUJO_TEST, `\uFEFF${PAQUETE_PLAYWRIGHT}`);
  const dBom = decision(conBom.correr('npx playwright test'));
  assert.equal(dBom.permissionDecision, 'deny');
  assert.equal(dBom.permissionDecisionReason, DENY_SUITE);

  const carpeta = crearEscenario(t, CFG_SUITE_OK, { esRepo: true, archivos: { 'package.json': PAQUETE_PLAYWRIGHT } });
  mkdirSync(join(carpeta.repo, '.github', 'workflows', 'ci.yml'), { recursive: true });
  avisoLectura(carpeta, 'npm test', 'No se pudo revisar la suite: no se pudo leer .github/workflows/ci.yml. El comando sigue.');

  const dirArchivo = crearEscenario(t, CFG_SUITE_OK, {
    esRepo: true,
    archivos: { 'package.json': PAQUETE_PLAYWRIGHT, '.github/workflows': 'no es carpeta' },
  });
  avisoLectura(dirArchivo, 'npm test', 'No se pudo revisar la suite: no se pudo leer .github/workflows. El comando sigue.');

  const utf16 = crearEscenario(t, CFG_SUITE_OK, { esRepo: true, archivos: { 'package.json': PAQUETE_PLAYWRIGHT } });
  mkdirSync(join(utf16.repo, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(utf16.repo, '.github', 'workflows', 'ci.yml'), Buffer.from(`\uFEFF${FLUJO_TEST}`, 'utf16le'));
  avisoLectura(utf16, 'npm test', 'No se pudo revisar la suite: no se pudo leer .github/workflows/ci.yml. El comando sigue.');

  const binario = crearEscenario(t, CFG_SUITE_OK, { esRepo: true, archivos: { 'package.json': PAQUETE_PLAYWRIGHT } });
  mkdirSync(join(binario.repo, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(binario.repo, '.github', 'workflows', 'ci.yml'), Buffer.from('on:\n  pull_request:\n\u0000'));
  avisoLectura(binario, 'npm test', 'No se pudo revisar la suite: no se pudo leer .github/workflows/ci.yml. El comando sigue.');

  const utf16be = crearEscenario(t, CFG_SUITE_OK, { esRepo: true, archivos: { 'package.json': PAQUETE_PLAYWRIGHT } });
  mkdirSync(join(utf16be.repo, '.github', 'workflows'), { recursive: true });
  const le = Buffer.from(`\uFEFF${FLUJO_TEST}`, 'utf16le');
  const be = Buffer.alloc(le.length);
  for (let i = 0; i < le.length; i += 2) {
    be[i] = le[i + 1];
    be[i + 1] = le[i];
  }
  writeFileSync(join(utf16be.repo, '.github', 'workflows', 'ci.yml'), be);
  avisoLectura(utf16be, 'npm test', 'No se pudo revisar la suite: no se pudo leer .github/workflows/ci.yml. El comando sigue.');

  const sinPaquete = escenarioSuite(t, CFG_SUITE_OK, FLUJO_TEST, null);
  const dSinPaquete = decision(sinPaquete.correr('npm test'));
  assert.equal(dSinPaquete.permissionDecision, 'deny');
  assert.equal(dSinPaquete.permissionDecisionReason, DENY_SUITE);

  const sinScript = escenarioSuite(t, CFG_SUITE_OK, FLUJO_TEST, '{}');
  const dSinScript = decision(sinScript.correr('npm test'));
  assert.equal(dSinScript.permissionDecision, 'deny');
  assert.equal(dSinScript.permissionDecisionReason, DENY_SUITE);

  roto.limpiarLog();
  assert.equal(roto.correr('ls -la'), '');
  assert.equal(roto.llamadas().length, 0);

  const mixto = escenarioSuite(t, CFG_SUITE_OK, FLUJO_TEST);
  mkdirSync(join(mixto.repo, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(mixto.repo, '.github', 'workflows', 'otro.yml'), Buffer.from(`\uFEFF${FLUJO_TEST}`, 'utf16le'));
  mixto.limpiarLog();
  const dMixto = decision(mixto.correr('npm test'));
  assert.equal(dMixto.permissionDecision, 'deny');
  assert.equal(dMixto.permissionDecisionReason, DENY_SUITE);
  assert.equal(mixto.llamadas().length, 2);

  const rotoConSuite = escenarioSuite(t, CFG_SUITE_OK, FLUJO_TEST, '{roto');
  rotoConSuite.limpiarLog();
  const dRotoSuite = decision(rotoConSuite.correr('npm test'));
  assert.equal(dRotoSuite.permissionDecision, 'deny');
  assert.equal(dRotoSuite.permissionDecisionReason, DENY_SUITE);
  assert.equal(rotoConSuite.llamadas().length, 2);
});

test('C14: siempre sale con código 0 y sin stderr ante entradas inválidas', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  const entradas = [
    '',
    '{roto',
    JSON.stringify({ tool_name: 'Bash', cwd: esc.repo }),
    JSON.stringify({ tool_name: 'Bash', cwd: esc.repo, tool_input: {} }),
    JSON.stringify({ tool_name: 'Bash', cwd: esc.repo, tool_input: { command: 42 } }),
    JSON.stringify({ tool_name: 'Bash', cwd: esc.repo, tool_input: { command: '' } }),
    JSON.stringify({ tool_name: 'Read', cwd: esc.repo, tool_input: { command: 'gh pr merge 22 -R dueno/repo --merge' } }),
    JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'echo hola' } }),
    JSON.stringify({ tool_name: 'Bash', cwd: join(esc.base, 'no-existe'), tool_input: { command: 'echo hola' } }),
  ];
  for (const entrada of entradas) {
    const r = ejecutarPrograma(esc, entrada);
    assert.equal(r.status, 0, `código con entrada: ${entrada}`);
    assert.equal(r.stderr, '', `stderr con entrada: ${entrada}`);
    assert.equal(r.stdout, '', `salida con entrada: ${entrada}`);
  }
  assert.equal(esc.llamadas().length, 0);

  const r = ejecutarPrograma(esc, JSON.stringify({ tool_name: 'PowerShell', cwd: esc.repo, tool_input: { command: 'gh pr merge 22 -R dueno/repo --merge' } }));
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, '');
  assert.equal(esc.llamadas().length, 2);
});

test('C15: sin fusión ni suite no lanza procesos y una sola salida respeta la prioridad', (t) => {
  const esc = escenarioSuite(t, {
    viewSuite: ok({ number: 22, state: 'OPEN' }),
    checksSuite: ok([{ name: 'a', bucket: 'pending', workflow: 'CI' }]),
    view: error('fallo'),
  });
  esc.limpiarLog();
  assert.equal(esc.correr('ls -la'), '');
  assert.equal(esc.llamadas().length, 0);

  esc.limpiarLog();
  const salidaDeny = esc.correr('gh pr merge 22 -R dueno/repo --merge && npm test');
  assert.equal(decision(salidaDeny).permissionDecision, 'deny');
  assert.equal(decision(salidaDeny).permissionDecisionReason, DENY_SUITE);
  assert.equal(salidaDeny.trim().split('\n').length, 1);

  esc.cambiarConfig({
    viewSuite: ok({ number: 22, state: 'OPEN' }),
    checksSuite: ok([]),
    view: error('fallo'),
  });
  esc.limpiarLog();
  const salidaAsk = esc.correr('gh pr merge 22 -R dueno/repo --merge && npm test');
  assert.equal(decision(salidaAsk).permissionDecision, 'ask');
  assert.equal(decision(salidaAsk).permissionDecisionReason, ASK_VIEW);
  assert.equal(salidaAsk.trim().split('\n').length, 1);
});

test('C16: límites por llamada y total inyectables, sin esperas largas', (t) => {
  assert.equal(LIMITE_LLAMADA_MS, 15000);
  assert.equal(LIMITE_TOTAL_MS, 40000);

  const esc = escenarioSuite(t, CFG_FUSION_OK);
  const comando = 'gh pr merge 22 -R dueno/repo --merge';

  esc.cambiarConfig({ view: ok(PR_ABIERTO, { dormir: 500 }) });
  const inicio = Date.now();
  const d = decision(esc.correr(comando, { opciones: { limiteLlamadaMs: 100, limiteTotalMs: 1000 } }));
  assert.equal(d.permissionDecision, 'ask');
  assert.equal(d.permissionDecisionReason, ASK_VIEW);
  assert.ok(Date.now() - inicio < 1500);

  esc.cambiarConfig({ view: ok(PR_ABIERTO), checks: ok(PASAN, { dormir: 1500 }) });
  const inicio2 = Date.now();
  const d2 = decision(esc.correr(comando, { opciones: { limiteLlamadaMs: 400, limiteTotalMs: 2000 } }));
  assert.equal(d2.permissionDecision, 'ask');
  assert.equal(d2.permissionDecisionReason, ASK_CHECKS);
  assert.ok(Date.now() - inicio2 < 1500);

  let tiempo = 0;
  const limites = [];
  const salida = procesar(
    { tool_name: 'Bash', cwd: esc.repo, tool_input: { command: comando } },
    {
      env: esc.env,
      ahora: () => tiempo,
      ejecutarGh: (args, cwd, limite) => {
        limites.push(limite);
        if (args[1] === 'view') {
          tiempo = 30000;
          return ok(PR_ABIERTO);
        }
        return ok(PASAN);
      },
    },
  );
  assert.equal(salida, '');
  assert.deepEqual(limites, [15000, 10000]);

  const d3 = decision(esc.correr(comando, { opciones: { env: esc.env, ejecutarGh: () => { throw new Error('x'); } } }));
  assert.equal(d3.permissionDecision, 'ask');
  assert.equal(d3.permissionDecisionReason, ASK_VIEW);

  let llamadas = 0;
  let relojAgotado = 0;
  const d4 = decision(procesar(
    { tool_name: 'Bash', cwd: esc.repo, tool_input: { command: comando } },
    {
      env: esc.env,
      ahora: () => { const valor = relojAgotado; relojAgotado = 50000; return valor; },
      ejecutarGh: () => { llamadas++; return ok(PASAN); },
    },
  ));
  assert.equal(d4.permissionDecision, 'ask');
  assert.equal(d4.permissionDecisionReason, ASK_VIEW);
  assert.equal(llamadas, 0);

  let tiempoTotal = 0;
  let totalLlamadas = 0;
  const d5 = decision(procesar(
    { tool_name: 'Bash', cwd: esc.repo, tool_input: { command: comando } },
    { env: esc.env, ahora: () => tiempoTotal, ejecutarGh: () => { tiempoTotal = 40000; totalLlamadas++; return ok(PR_ABIERTO); } },
  ));
  assert.equal(d5.permissionDecision, 'ask');
  assert.equal(d5.permissionDecisionReason, ASK_VIEW);
  assert.equal(totalLlamadas, 1);
});

test('un cd al principio cambia la carpeta donde se busca la suite', (t) => {
  const esc = escenarioSuite(t);
  const fuera = join(esc.base, 'fuera');
  mkdirSync(fuera);
  const ruta = esc.repo.replaceAll('\\', '/');
  for (const comando of [`cd "${ruta}" && npm test`, `cd '${ruta}'; npm test`, `cd "${ruta}"\nnpm test`, 'cd ../repo && npm test']) {
    esc.limpiarLog();
    assert.equal(decision(esc.correr(comando, { cwd: fuera })).permissionDecisionReason, DENY_SUITE, comando);
  }
  // Al revés: la sesión está en el repo y el comando corre en una carpeta sin repo.
  esc.limpiarLog();
  assert.equal(esc.correr('cd ../fuera && npm test'), '');
  assert.equal(esc.llamadas().length, 0);
});

test('carpetaDeSuite entiende las rutas de Git Bash y de la carpeta del usuario', () => {
  const base = resolve('/base');
  assert.equal(carpetaDeSuite('cd /c/x/y && npm test', base, 'win32'), resolve(base, 'c:/x/y'));
  assert.equal(carpetaDeSuite('cd /c/x/y && npm test', base, 'linux'), resolve('/c/x/y'));
  assert.equal(carpetaDeSuite('cd /c && npm test', base, 'win32'), resolve(base, 'c:/'));
  assert.equal(carpetaDeSuite('cd ~/x && npm test', base), resolve(homedir(), 'x'));
  assert.equal(carpetaDeSuite('cd ~\\x; npm test', base), resolve(`${homedir()}\\x`));
  assert.equal(carpetaDeSuite('cd "$HOME/x" && npm test', base), resolve(homedir(), 'x'));
  assert.equal(carpetaDeSuite('cd ${HOME}/x && npm test', base), resolve(homedir(), 'x'));
  assert.equal(carpetaDeSuite("cd '~/x' && npm test", base), resolve(base, '~/x'));
  assert.equal(carpetaDeSuite('cd "$REPO" && npm test', base), base);
  assert.equal(carpetaDeSuite('npm test', base), base);
  assert.equal(carpetaDeSuite('cd x && npm test', undefined), undefined);
});

test('error inesperado al responder: ask si había fusión y silencio si no', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  const pre = join(esc.base, 'romper.mjs');
  writeFileSync(pre, `const o = JSON.stringify; let n = 0; JSON.stringify = (...a) => { if (a[0]?.hookSpecificOutput && n++ === 0) throw new Error('roto'); return o(...a); };\n`);
  const correrRoto = (entrada) => spawnSync(process.execPath, ['--import', pathToFileURL(pre).href, MODULO], {
    input: JSON.stringify(entrada),
    encoding: 'utf8',
    env: esc.env,
    timeout: 10000,
    windowsHide: true,
  });

  const r = correrRoto({ tool_name: 'Bash', cwd: esc.repo, tool_input: { command: 'gh pr merge 22' } });
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
  const d = decision(r.stdout);
  assert.equal(d.permissionDecision, 'ask');
  assert.equal(d.permissionDecisionReason, 'No se pudo revisar el comando antes de fusionar. Revisa el CI en GitHub y vuelve a intentarlo.');

  const api = correrRoto({ tool_name: 'Bash', cwd: esc.repo, tool_input: { command: 'gh api -X PUT repos/dueno/repo/pulls/22/merge' } });
  assert.equal(decision(api.stdout).permissionDecision, 'ask');

  const suite = escenarioSuite(t);
  esc.env = suite.env;
  const r2 = correrRoto({ tool_name: 'Bash', cwd: suite.repo, tool_input: { command: 'npm test' } });
  assert.equal(r2.status, 0);
  assert.equal(r2.stderr, '');
  assert.equal(r2.stdout, '');
});

test('el programa completo funciona lanzado directamente con entrada JSON', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  const r = ejecutarPrograma(esc, JSON.stringify({ tool_name: 'Bash', cwd: esc.repo, tool_input: { command: 'gh pr merge 22 -R dueno/repo --merge' } }));
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, '');
  assert.equal(esc.llamadas().length, 2);

  esc.limpiarLog();
  const r2 = ejecutarPrograma(esc, JSON.stringify({ tool_name: 'Bash', cwd: esc.repo, tool_input: { command: 'gh pr merge 22 --merge' } }));
  assert.equal(r2.status, 0);
  assert.equal(r2.stderr, '');
  const d2 = decision(r2.stdout);
  assert.equal(d2.permissionDecision, 'deny');
  assert.equal(d2.permissionDecisionReason, MOTIVO_FUSION);
  assert.equal(esc.llamadas().length, 0);
});

// Con un gh en memoria, para revisar muchos comandos sin lanzar procesos.
function decidirSuite(esc, comando, tool = 'Bash') {
  let llamadas = 0;
  const ejecutarGh = (args) => { llamadas++; return args[1] === 'view' ? CFG_SUITE_OK.viewSuite : CFG_SUITE_OK.checksSuite; };
  return { salida: esc.correr(comando, { tool, opciones: { ejecutarGh } }), llamadas };
}
function seRechaza(esc, comandos, tool) {
  for (const comando of comandos) {
    const d = decision(decidirSuite(esc, comando, tool).salida);
    assert.equal(d.permissionDecision, 'deny', comando);
    assert.equal(d.permissionDecisionReason, DENY_SUITE, comando);
  }
}
function pasa(esc, comandos, tool) {
  for (const comando of comandos) assert.deepEqual(decidirSuite(esc, comando, tool), { salida: '', llamadas: 0 }, comando);
}

test('un texto que parece un envoltorio abierto no esconde la suite que sigue', (t) => {
  const esc = escenarioSuite(t);
  for (const op of ['-c', '-lc', '-Command']) {
    seRechaza(esc, [
      `echo ' ${op} "'\nbash ${op} "npm test"`,
      `echo " ${op} '"; bash ${op} 'npm test'`,
      `echo ' ${op} "' ' ${op} "'; bash ${op} "npm test"`,
      `echo ' ${op} "'; echo " ${op} '"; echo ' ${op} "'; bash ${op} "npm test"`,
    ]);
  }
  seRechaza(esc, [`grep -n ' -c "' a.md; bash -c "npm test"`, `echo ' -c "'; bash -c \t "npm test"`]);
});

test('lo que rompieron los arreglos anteriores de los envoltorios', (t) => {
  const esc = escenarioSuite(t);
  pasa(esc, ['npm test -- " "', 'echo "a; npm test"']);
  const conScript = escenarioSuite(t, CFG_SUITE_OK, FLUJO_TEST, JSON.stringify({ scripts: { test: 'node --test "tests/*.mjs"' } }));
  seRechaza(conScript, [`bash -c 'echo " -c "; node --test "tests/*.mjs"'`]);
});

test('la suite de un envoltorio se reconoce en cualquier nivel', (t) => {
  const esc = escenarioSuite(t);
  seRechaza(esc, [
    'bash -c "npm test"',
    "bash -lc 'npm test'",
    'powershell -Command "npm test"',
    'cd x && bash -c "cd y; npm test"',
    'echo "$(bash -c "npm test")"',
    "x=$(bash -c 'npm test')",
    'echo `bash -c "npm test"`',
    "echo \"`bash -c 'npm test'`\"",
    'bash -c "ls"; bash -c "npm test"',
    "bash <<'EOF'\nbash -c \"npm test\"\nEOF",
    'bash <<EOF\nbash -c "npm test"\nEOF',
    "ssh h 'bash -c \"npm test\"'",
    "echo $'bash -c \"npm test\"'",
    '# bash -c "npm test"',
    // Dentro de otro: el límite es el del envoltorio de adentro
    `bash -c "cd x; bash -c 'cd y; npm test'; ls"`,
    'ssh h "cd x && bash -c \\"cd y && npm test\\""',
    `ssh h "bash -c 'cd $(pwd) && npm test'"`,
    // Lo que sigue al de adentro llega hasta el final del de afuera
    `bash -c "bash -c 'ls'; npm test"`,
    `bash -c "echo $(bash -c 'cd y; npm test'); ls"`,
  ]);
});

test('una comilla sin pareja no esconde la suite que sigue', (t) => {
  const esc = escenarioSuite(t);
  for (const q of ['"', "'"]) {
    const suite = `bash -c ${q}npm test${q}`;
    seRechaza(esc, [
      `# don${q}t\n${suite}`,
      `ls # don${q}t\n${suite}`,
      `cat <<'EOF'\ndon${q}t\nEOF\n${suite}`,
      `cat <<EOF\ndon${q}t\nEOF\n${suite}`,
      `cat <<\\EOF\ndon${q}t\nEOF\n${suite}`,
      `cat <<-EOF\n\tdon${q}t\n\tEOF\n${suite}`,
      `cat <<-EOF\n\tdon${q}t\nEOF\n${suite}`,
      `cat <<A <<B\ndon${q}t\nA\ndon${q}t\nB\n${suite}`,
      `cat <<EOF\r\ndon${q}t\r\nEOF\r\n${suite}`,
      `echo don\\${q}t; ${suite}`,
      `${suite}; echo don${q}t`,
      `${suite} ${q}`,
    ]);
  }
  seRechaza(esc, [
    'echo "a \\" -c \\" b"; bash -c "npm test"',
    `echo "a \\\\"; bash -c "npm test"`,
    `echo don"t; bash -c 'npm test'`,
    `echo $(echo don"t); bash -c 'npm test'`,
    `echo don't; bash -c "npm test"`,
    `echo a#'b; c'; bash -c 'npm test'`,
    `echo $'don\\'t'; bash -c 'npm test'`,
    `cat <<<'EOF'\nEOF'; bash -c "npm test"\nEOF`,
    `echo a#'b\nc'; bash -c 'npm test'`,
    `echo "$(echo a\\ #b)"; bash -c "npm test"`,
    `echo "$(echo a \\\n# it's\n)"; bash -c 'npm test'`,
    `cat <<<EOF\necho "\nEOF\n"; bash -c "npm test"`,
    "echo `echo it's`; bash -c 'npm test'",
    'echo ` ; bash -c "npm test"',
  ]);
});

test('una comilla dentro de una sustitución o de su texto no esconde la suite', (t) => {
  const esc = escenarioSuite(t);
  seRechaza(esc, [
    `echo "it's $(bash -c 'npm test')"`,
    "echo \"it's `bash -c 'npm test'`\"",
    `echo "$( (echo a); echo "it's")"; bash -c 'npm test'`,
    `ssh h "echo 'a $(ls "it's") b'; bash -c 'npm test'"`,
    "ssh h \"echo 'a `ls \\\"it's\\\"` b'; bash -c 'npm test'\"",
    `echo "\${x:-"it's"}"; bash -c 'npm test'`,
    "echo \"`echo \\\"it's\\\"; bash -c 'npm test'`\"",
    "echo `echo \\`; bash -c 'npm test'; echo \\``",
    `ssh h "echo \\"it's\\"; bash -c 'npm test'"`,
    `git commit -m "$(cat <<'EOF'\nit's\nEOF\n)"; bash -c 'npm test'`,
    "cat <<EOF\nit's `bash -c 'npm test'`\nEOF",
    "cat <<EOF\nit's $(bash -c 'npm test')\nEOF",
    // El cuerpo sin cierre también se ejecuta
    "cat <<EOF\nit's $(bash -c 'npm test')",
    `cat <<EOF\n$(\nbash -c "npm test"\nEOF`,
    `echo "$(echo $((1<<2))\n)"; bash -c "npm test"`,
    // En `${...}` no hay comentarios ni heredocs, pero sí en su `$(...)`
    `line='a #b'; echo "\${line%% #*}"; bash -c "npm test"`,
    `echo "\${x:-a # b}"; bash -c "npm test"`,
    `echo \${x%% #*}"\nlisto"; bash -c "npm test"`,
    `echo "\${x:-$(ls # it's\n)}"; bash -c 'npm test'`,
    `echo "\${x:-{}"; bash -c "npm test"`,
    `echo "\${x//<<E /}"\necho "\nE\n"; bash -c "npm test"`,
    // El `)` de un patrón de `case` no cierra la sustitución
    `x="$(case $a in b) echo "it's";; esac)"; bash -c 'npm test'`,
    `x="$(case $a in (b) echo "it's";; esac)"; bash -c "npm test"`,
    `x="$(if true; then case $a in\nb) echo;;\nc) echo "it's";;\nesac; fi)"; bash -c 'npm test'`,
    `x="$( (case a in a) echo;; esac); echo "it's")"; bash -c 'npm test'`,
    `x="$(echo case a in b)"; bash -c "npm test"`,
    `x="$(case $a in b) echo;; esac)"; bash -c "npm test"`,
    `x="$(case a in a) echo esac.; echo "it's";; esac)"; bash -c 'npm test'`,
    // El `)` puede ir en la línea que cierra el heredoc
    `x="$(cat <<EOF\nit's\nEOF )"; bash -c 'npm test'`,
    `x="$(cat <<EOF\nit's\nEOF)"; bash -c 'npm test'`,
    `x="$(cat <<-EOF\n\tit's\n\tEOF)"; bash -c 'npm test'`,
  ]);
  // Quitar el cuerpo de un heredoc de texto no deja su marca abierta
  seRechaza(esc, [`cat > a.md <<'EOF'\nx\nEOF\ngit commit -m "$(cat <<'EOF'\nx\nEOF\n)"; bash -c "npm test"`]);
  // Dentro de comillas simples `$(` es solo texto
  seRechaza(esc, [`echo '$('; bash -c "npm test"`]);
});

// Una suite que la expresión regular no ve: solo la encuentra el recorrido, si llega a
// ella sabiendo bien qué comillas están abiertas.
// La comilla suelta de antes se prueba igual a la de la suite y distinta: con una de las
// dos, leerla mal puede dar el mismo resultado.
const PAREJAS = [['"', '"'], ['"', "'"], ["'", '"'], ["'", "'"]];
const suiteEscondida = (q, lanza = 'bash -c') => `${q === '"' ? `echo ' -c "'` : `echo " -c '"`}; ${lanza} ${q}npm test${q}`;

test('una suite escondida se encuentra después de cada forma de Bash', (t) => {
  const esc = escenarioSuite(t);
  for (const [q, deSuite] of PAREJAS) {
    const suite = suiteEscondida(deSuite);
    seRechaza(esc, [
      `# don${q}t\n${suite}`,
      `ls # don${q}t\n${suite}`,
      `cat <<'EOF'\ndon${q}t\nEOF\n${suite}`,
      `cat <<"EOF"\ndon${q}t\nEOF\n${suite}`,
      `cat <<EOF\ndon${q}t\nEOF\n${suite}`,
      `cat << \\EOF\ndon${q}t\nEOF\n${suite}`,
      `cat <<-EOF\n\tdon${q}t\n\tEOF\n${suite}`,
      `cat <<EOF\n\tEOF\ndon${q}t\nEOF\n${suite}`,
      `cat <<A <<B\ndon${q}t\nA\ndon${q}t\nB\n${suite}`,
      `echo don\\${q}t; ${suite}`,
      `${suite}; echo don${q}t`,
      `${suite} ${q}`,
      `echo "a \\""; ${suite}`,
      `echo "a \\\\"; ${suite}`,
      `echo a#${q}b\nc${q}; ${suite}`,
      `echo "$( (echo a); echo "it's")"; ${suite}`,
      `git commit -m "$(cat <<'EOF'\ndon${q}t\nEOF\n)"; ${suite}`,
      `echo \`echo it's\`; ${suite}`,
      `echo \` ; ${suite}`,
      // Quitar el cuerpo de un heredoc de texto no deja su marca abierta
      `cat > a.md <<'EOF'\nx\nEOF\ngit commit -m "$(cat <<'EOF'\nx\nEOF\n)"; ${suite}`,
      `bash <<EOF\n${suite}\nEOF`,
      `cat <<EOF\n${suite}`,
      `echo "it's $(${suite})"`,
      `echo "it's \`${suite}\`"`,
    ]);
  }
  seRechaza(esc, [
    // La comilla sin pareja va entre el texto que engaña y la suite
    `echo " -c '"; echo don"t; bash -c 'npm test'`,
    `echo " -c '"; echo $(echo don"t); bash -c 'npm test'`,
    `echo ' -c "'; echo don't; bash -c "npm test"`,
    // Lo de adentro de `$(...)` y de los acentos graves no es parte del texto de afuera
    `ssh h "echo 'a $(ls "it's") b'; echo \\" -c '\\"; bash -c 'npm test'"`,
    "ssh h \"echo 'a `ls \\\"it's\\\"` b'; echo ' -c \\\"'; bash -c \\\"cd y; npm test\\\"\"",
  ]);
});

test('una suite escondida se encuentra después de cada forma de PowerShell', (t) => {
  const esc = escenarioSuite(t);
  for (const [q, deSuite] of PAREJAS) {
    const suite = suiteEscondida(deSuite, 'pwsh -Command');
    seRechaza(esc, [
      `cd .; cd "C:\\dir\\"; ${suite}`,
      `Write-Host 'it''s -Command "'; ${suite}`,
      `Write-Host "a "" -Command "" b"; ${suite}`,
      `Write-Host "a \`""; ${suite}`,
      `Write-Host don\`${q}t; ${suite}`,
      `$x = @'\ndon${q}t\n'@; ${suite}`,
      `$x = @'\n'@; ${suite}`,
      `$x = @"\r\ndon${q}t\r\n"@\r\n${suite}`,
      `# don${q}t\n${suite}`,
      `Write-Host "it's $(${suite})"`,
    ], 'PowerShell');
  }
});

test('cada paso del recorrido cambia lo que se encuentra', (t) => {
  const esc = escenarioSuite(t);
  seRechaza(esc, [
    // Lo que va después de un envoltorio ya cerrado no tiene su límite
    'bash -c "ls"; npm test',
    // Un escape dentro de los acentos graves no los cierra, y vale por una letra
    "x=`echo a \\` it's`; echo ' -c \"'; bash -c \"npm test\"",
    // `\"` solo vale por `"` si los acentos graves están dentro de comillas dobles
    "x=`echo \\\" \" -c '\"; bash -c 'npm test'`",
    "x=\"`echo \\\" -c '\\\"; bash -c 'npm test'`\"",
    // Un acento grave sin pareja no se lleva lo que sigue
    "echo \" -c '\"; echo \"a`b\"; bash -c \"cd '.'; npm test\"",
    // En Bash no hay here-strings de PowerShell
    "echo ' -c \"'; echo @'\n'; bash -c \"cd '.'; npm test\"",
    // La línea que cierra un heredoc no es parte del siguiente
    "echo ' -c \"'; cat <<xB <<B\nxB\n'\nB\nbash -c \"cd '.'; npm test\"",
  ]);
  seRechaza(esc, [
    // Una comilla doblada vale por una letra
    "pwsh -Command 'Write-Host '' -c \"''; pwsh -Command \"npm test\"'",
    // En PowerShell no hay heredocs
    "echo ' -c \"'; x <<E\n'\nE\n'; pwsh -Command \"cd '.'; npm test\"",
  ], 'PowerShell');
});

test('los acentos graves de un $(...) entre comillas dobles se leen como fuera de ellas', (t) => {
  const esc = escenarioSuite(t);
  seRechaza(esc, ["x=\"$(echo `echo \\\" \" -c '\"; bash -c 'npm test'`)\""]);
  // Los otros escapes se quitan en los dos sitios
  seRechaza(esc, [
    "x=`echo \\\\'; echo ' -c \"'; bash -c \"npm test\"`",
    "x=\"`echo \\\\'; echo ' -c \\\"'; bash -c \\\"npm test\\\"`\"",
    "x=`echo \"\\$(echo \"it's\")\"; echo ' -c \"'; bash -c \"npm test\"`",
    "x=\"`echo \\\"\\$(echo \\\"it's\\\")\\\"; echo ' -c \\\"'; bash -c \\\"npm test\\\"`\"",
  ]);
});

test('la suite que va de primera en un envoltorio con las comillas escapadas se rechaza', (t) => {
  const esc = escenarioSuite(t);
  seRechaza(esc, [
    'bash -c "bash -c \\"npm test\\""',
    'ssh h "bash -lc \\"npm test\\""',
    'bash -c "bash -c \\"bash -c \\\\\\"npm test\\\\\\"\\""',
    'bash -c "bash -c \\"npm test\\"; ls"',
    'bash -c "ls; bash -c \\"npm test\\""',
    // El comienzo nuevo no va al final: el límite de lo que sigue es el suyo
    'bash -c "bash -c \\"ls\\"; npm test"; bash -c "npm test"',
  ]);
  seRechaza(esc, [
    'pwsh -Command "pwsh -Command ""npm test"""',
    "pwsh -Command 'pwsh -Command ''npm test'''",
  ], 'PowerShell');
  pasa(esc, ['bash -c "bash -c \\"npm test -- tests/a.spec.ts\\""', 'bash -c "bash -c \\"ls\\""']);
  pasa(esc, ['pwsh -Command "pwsh -Command ""npm test -- tests/a.spec.ts"""'], 'PowerShell');
});

test('una fusión dentro de un envoltorio con las comillas escapadas se decide como antes', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  pasa(esc, ['bash -c "bash -c \\"gh pr merge 22\\""', 'bash -c "bash -c \\"gh api repos/a/b/pulls/22/merge\\""']);
});

test('el tope de anidamiento es de 20 niveles', (t) => {
  const esc = escenarioSuite(t);
  const anidada = (niveles) => {
    const marcas = Array.from({ length: niveles }, (_, i) => `E${i + 1}`);
    return [...marcas.map((marca) => `bash <<'${marca}'`), suiteEscondida('"'), ...marcas.reverse()].join('\n');
  };
  seRechaza(esc, [anidada(20)]);
  pasa(esc, [anidada(21)]);
});

test('la herramienta PowerShell se lee con sus reglas', (t) => {
  const esc = escenarioSuite(t);
  seRechaza(esc, [
    // El primer `cd` deja la sesión en el repositorio: `C:\dir` no lo es
    'cd .; cd "C:\\dir\\"; powershell -Command "npm test"',
    `Write-Host 'it''s -Command "'; powershell -Command 'npm test'`,
    'Write-Host "a "" -Command "" b"; pwsh -Command "npm test"',
    'Write-Host "a `" -Command `" b"; pwsh -Command "npm test"',
    "Write-Host don`'t; pwsh -Command 'npm test'",
    `$x = @'\nit's\n'@; pwsh -Command 'npm test'`,
    `$x = @'\n'@; pwsh -Command 'npm test'`,
    `$x = @"\r\na " b\r\n"@\r\npwsh -Command "npm test"`,
    `$x = @"\nit's $(pwsh -Command 'npm test')\n"@`,
    `# it's\npwsh -Command 'npm test'`,
    `if ($x) {# it's\npwsh -Command 'npm test' }`,
    `<# it's #> pwsh -Command 'npm test'`,
    `Write-Host "it's $(pwsh -Command 'npm test')"`,
    `Write-Host “don't”; pwsh -Command 'npm test'`,
    `Write-Host ‘a"b’; pwsh -Command "npm test"`,
    'pwsh -Command "pwsh -Command ""cd x; npm test"""',
    "pwsh -Command 'cd ''x''; npm test'",
    `cmd --% /c echo it's\npwsh -Command 'npm test'`,
    `cmd --% /c "a|it's" | pwsh -Command 'npm test'`,
    `cmd --% it's && pwsh -Command 'npm test'`,
    `cmd --% /c bash -c "cd x; npm test" y`,
    `Write-Host a--% 'b\nc'; pwsh -Command 'npm test'`,
  ], 'PowerShell');
  // `-Command` se lee como PowerShell aunque lo lance Bash
  seRechaza(esc, [`powershell -Command 'cd "C:\\dir\\"; powershell -Command "npm test"'`]);
  pasa(esc, ['Write-Host "a; npm test"', 'npm test -- " "', 'pwsh -Command "npm test -- tests/a.spec.ts"'], 'PowerShell');
});

test('lo que no es la suite sigue pasando con un texto que parece un envoltorio', (t) => {
  const esc = escenarioSuite(t);
  const sueltas = ['bash -c "npm test -- tests/a.spec.ts"', 'echo "npm test"', 'git commit -m "x && npm test"', `npm test -- '"'`, 'echo -c"a; npm test"'];
  pasa(esc, sueltas);
  pasa(esc, [`bash -c 'npm test -- "a b"'`]);
  pasa(esc, sueltas.map((comando) => `echo ' -c "'; ${comando}`));
  seRechaza(esc, ['grep -c "npm test" a.md']);
  // Un envoltorio escrito en un mensaje se rechaza de más: el motivo dice cómo evitarlo
  seRechaza(esc, ['git commit -m "Ejemplo: bash -c \\"cd x && npm test\\""']);
  pasa(esc, ['git commit -F mensaje.txt']);
});

test('una entrada muy larga con comillas o sustituciones no demora el gancho', (t) => {
  const esc = escenarioSuite(t);
  const repetidas = ['"', "'", `"'`, '$(', '"$(', '`', ' -c "', ' -c "x"', '<<E', '<<E\n', '\\"', '(', '()', '"${', '"$(\'"`', "$'", '#', "<<E\n'", '<<E\n$(', '"a$(b)"', ';', '$(<<E\n', 'bash -c \\"', 'bash -c "\\"'];
  const entradas = repetidas.map((s) => [s, s.repeat(Math.ceil(110000 / s.length))]);
  entradas.push(['anidadas', '"$('.repeat(22000) + ')"'.repeat(22000)]);
  entradas.push(['envoltorios anidados', 'bash -c "$('.repeat(9000) + ')"'.repeat(9000)]);
  entradas.push(['marcas distintas', Array.from({ length: 14000 }, (_, i) => `<<a${i}\n`).join('')]);
  entradas.push(["@'", "@'\n".repeat(37000), 'PowerShell'], ['""', '""'.repeat(55000), 'PowerShell']);
  // Lo que no cierra se relee: no puede multiplicarse por cada nivel
  let relecturas = 'x'.repeat(100000), cuerpos = relecturas;
  for (let k = 0; k < 18; k++) {
    if (k < 6) relecturas = `${'"$('.repeat(20)}\n<<'A${k}'\n${relecturas}\nA${k}\n`;
    cuerpos = `$( <<A${k}\n${cuerpos}\nA${k}\n`;
  }
  entradas.push(['relecturas', relecturas], ['cuerpos sin cerrar', `<<E\n${cuerpos}E`]);
  for (const [nombre, comando, tool] of entradas) {
    assert.ok(comando.length > 100000, nombre);
    const inicio = process.cpuUsage();
    assert.equal(decidirSuite(esc, comando, tool).salida, '', nombre);
    const { user, system } = process.cpuUsage(inicio);
    assert.ok(user + system < 1_000_000, `${nombre}: tardó ${(user + system) / 1000} ms de CPU`);
  }
});

test('al llegar al tope de anidamiento se conservan los envoltorios encontrados', (t) => {
  const esc = escenarioSuite(t);
  const suite = suiteEscondida('"');
  seRechaza(esc, [
    `${suite}; ${'"$('.repeat(30000)}`,
    `${'"$('.repeat(30000)}; ${suite}`,
    `${suite}; ${'<<E\n'.repeat(30000)}`,
    `${'"$('.repeat(30000)}${')"'.repeat(30000)}; ${suite}`,
  ]);
});

test('una fusión con un espacio raro antes se sigue rechazando', (t) => {
  const esc = crearEscenario(t, CFG_FUSION_OK);
  for (const comando of ['\u00a0gh pr merge 22 -R a/b --merge', 'ls;\vgh pr merge 22']) {
    assert.equal(decision(esc.correr(comando)).permissionDecisionReason, MOTIVO_FUSION, comando);
  }
  assert.equal(esc.llamadas().length, 0);
});
