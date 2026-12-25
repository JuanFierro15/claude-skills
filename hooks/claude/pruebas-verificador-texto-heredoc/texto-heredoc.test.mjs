import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { procesar } from '../suite-en-github.mjs';

const MOTIVO_FUSION = 'Escribe la fusión sola y completa: gh pr merge <número> -R <dueño>/<repo> --merge. Si antes hay un push, va en otro comando.';
const MOTIVO_API = 'No uses gh api para fusionar. Usa gh pr merge <número> -R <dueño>/<repo> --merge cuando el CI esté en verde.';
const DENY_SUITE = 'GitHub Actions ya corre la suite completa en este PR. En el PC corre solo las pruebas de lo que cambió. Si es el mensaje de un commit, pásalo con git commit -F <archivo>.';

const carpeta = mkdtempSync(join(tmpdir(), 'verif-heredoc-'));
mkdirSync(join(carpeta, '.git'));
mkdirSync(join(carpeta, '.github', 'workflows'), { recursive: true });
writeFileSync(join(carpeta, 'package.json'), JSON.stringify({ scripts: { test: 'vitest' } }));
writeFileSync(join(carpeta, '.github', 'workflows', 'ci.yml'), 'on:\n  pull_request:\njobs:\n  a:\n    steps:\n      - run: npm test\n');
test.after(() => rmSync(carpeta, { recursive: true, force: true }));

function correr(command, { bucket = 'pass', tool = 'Bash' } = {}) {
  const llamadas = [];
  const ejecutarGh = (args) => {
    llamadas.push(args.join(' '));
    const valor = args[1] === 'view' ? { number: 22, state: 'OPEN', headRefOid: 'o', baseRefName: 'main' } : [{ name: 'pruebas', bucket, workflow: 'CI' }];
    return { status: 0, stdout: JSON.stringify(valor), stderr: '' };
  };
  const salida = procesar({ tool_name: tool, tool_input: { command }, cwd: carpeta }, { ejecutarGh, env: {} });
  const h = salida ? JSON.parse(salida).hookSpecificOutput : null;
  return { tipo: h?.permissionDecision ?? null, motivo: h?.permissionDecisionReason ?? null, salida, llamadas };
}
const nada = (c) => { const r = correr(c); assert.equal(r.salida, '', c); assert.deepEqual(r.llamadas, [], c); };
const rechaza = (c, motivo = MOTIVO_FUSION, o) => { const r = correr(c, o); assert.equal(r.tipo, 'deny', c); assert.equal(r.motivo, motivo, c); if (motivo !== DENY_SUITE) assert.deepEqual(r.llamadas, [], c); };

const TEXTOS = ['Se usa `gh pr merge 22 -R dueno/repo --merge`.', 'gh pr merge 22', '(gh pr merge 22)', 'a; gh pr merge 22', "bash -c 'gh pr merge 22'"];

test('C1: toda la matriz de la forma aceptada', () => {
  const destinos = ['a.md', 'a.txt', '"mi nota.md"', '"$HOME/n.txt"', '"${HOME}/n.md"', "'mi nota.md'", "'x.txt'", '../n/a.md'];
  for (const antes of ['', 'cd x && ', 'mkdir -p n; ', 'cd "a b" && mkdir n; ', 'ls\n', '\n\n'])
    for (const op of ['>', '>>', '> ', '>> '])
      for (const d of destinos)
        for (const m of ["<<'EOF'", '<<"EOF"', "<< 'EOF'"])
          for (const texto of TEXTOS) {
            nada(`${antes}cat ${op}${d} ${m}\n${texto}\nEOF`);
            nada(`${antes}cat ${m} ${op}${d}\nhola\n${texto}\nfin\nEOF\n`);
          }
});

test('C1: el texto en el primero, el segundo y el último de varios, con marcas iguales y distintas', () => {
  for (let k = 0; k < 4; k++) {
    for (const marca of [() => 'EOF', (i) => `FIN_${i}`]) {
      const partes = [0, 1, 2, 3].map((i) => `cat > n${i}.md <<'${marca(i)}'\n${i === k ? 'gh pr merge 22' : 'texto'}\n${marca(i)}`);
      nada(partes.join('\n'));
      nada(`${partes.join('\necho ok\n')}\necho listo`);
    }
  }
  nada("cat > a.md <<'EOF'\nEOF\ncat > b.md <<'EOF'\ngh pr merge 22\nEOF");
});

test('C2: gh api y suite dentro no; después sí', () => {
  nada("cat > a.md <<'EOF'\ngh api -X PUT repos/d/r/pulls/22/merge\nEOF");
  nada("cat > a.md <<'EOF'\n`gh api graphql -f query=mergePullRequest`\nEOF");
  nada("cat > a.md <<'EOF'\nnpm test\n`npm test`\nEOF");
  rechaza("cat > a.md <<'EOF'\nnpm test\nEOF\nnpm test", DENY_SUITE);
  rechaza("npm test && cat > a.md <<'EOF'\nx\nEOF", DENY_SUITE);
  rechaza("cat > a.md <<'EOF'\nx\nEOF\ngh api -X PUT repos/d/r/pulls/22/merge", MOTIVO_API);
  rechaza("cat > a.md <<'EOF'\nx\nEOF\ncat > b.md <<'EOF'\nx\nEOF\ngh api -X PUT repos/d/r/pulls/22/merge", MOTIVO_API);
});

test('C3 y C4: lo que casi cumple se rechaza', () => {
  const t = 'gh pr merge 22';
  for (const c of [
    `cat > a.md <<EOF\n${t}\nEOF`, `cat > a.md <<\\EOF\n${t}\nEOF`, `cat > a.md <<-'EOF'\n${t}\nEOF`, `cat > a.md <<<'EOF'\n${t}\nEOF`,
    `bash <<'EOF'\n${t}\nEOF`, `cat <<'EOF' | bash\n${t}\nEOF`, `cat <<'EOF' | tee a.md\n${t}\nEOF`, `cat <<'EOF'\n${t}\nEOF`,
    `cat > a.sh <<'EOF'\n${t}\nEOF`, `cat > a.md.sh <<'EOF'\n${t}\nEOF`, `cat > a.mdx <<'EOF'\n${t}\nEOF`, `cat > "a.sh" <<'EOF'\n${t}\nEOF`, `cat > 'a.mdx' <<'EOF'\n${t}\nEOF`,
    `cat > a.md <<'EOF' ; bash a.md\n${t}\nEOF`, `cat > a.md <<'EOF' &\n${t}\nEOF`, `cat > a.md b.sh <<'EOF'\n${t}\nEOF`, `cat > a.md <<'EOF' > b.sh\n${t}\nEOF`,
    `echo cat > a.md <<'EOF'\n${t}\nEOF`, `tac > a.md <<'EOF'\n${t}\nEOF`, `xcat > a.md <<'EOF'\n${t}\nEOF`, `cat -n > a.md <<'EOF'\n${t}\nEOF`,
    `# cat > a.md <<'EOF'\n${t}\nEOF`, `ls # x && cat > a.md <<'EOF'\n${t}\nEOF`,
    `echo "x\ncat > a.md <<'EOF'\n${t}\nEOF`, `echo 'x\ncat > a.md <<"EOF"\n${t}\nEOF`, `echo "x; cat > a.md <<'EOF'\n${t}\nEOF`, `echo 'x && cat > a.md <<"EOF"\n${t}\nEOF`,
    ...['\\', '#', '<', '(', '`'].flatMap((x) => [`echo ${x}\ncat > a.md <<'EOF'\n${t}\nEOF`, `echo "${x}"\ncat > a.md <<'EOF'\n${t}\nEOF`, `echo '${x}'\ncat > a.md <<'EOF'\n${t}\nEOF`, `echo ${x} && cat > a.md <<'EOF'\n${t}\nEOF`]),
    `cat > a.md <<'EOF'\n${t}`, `cat > a.md <<'EOF'\n${t}\n EOF`, `cat > a.md <<'EOF'\n${t}\nEOF `, `cat > a.md <<'EOF'\n${t}\n\tEOF`, `cat > a.md <<'EOF'\n${t}\nEOF\r`, `cat > a.md <<'EOF'\r\n${t}\r\nEOF\r`,
    `cat > a.md <<'EOF'\n${t}\neof`, `cat > a.md <<'EOF'\n${t}\nEOF2`, `cat > a.md <<'EOF-1'\n${t}\nEOF-1`, `cat > a.md <<"E F"\n${t}\nE F`,
    'gh pr comment 5 --body "Usa `gh pr merge 22 -R dueno/repo --merge`."',
    `git commit -m "$(cat <<'EOF'\n${t}\nEOF\n)"`,
  ]) rechaza(c);
});

test('C5: la fusión real se decide igual que sin el heredoc', () => {
  const real = 'gh pr merge 22 -R dueno/repo --merge';
  const texto = "cat > a.md <<'EOF'\nSe usa `gh pr merge 22`.\nEOF";
  rechaza(`${texto}\ngh pr merge 22`);
  rechaza(`${texto}\n${real}`);
  rechaza(`${texto}\n${texto}\n${real}`);
  rechaza(`${real}\n${texto}\ngh pr merge 23`);
  for (const bucket of ['pass', 'fail', 'pending', 'cancel', 'skipping']) {
    const sola = correr(real, { bucket }), con = correr(`${real}\n${texto}`, { bucket });
    assert.equal(con.salida, sola.salida, bucket);
    assert.deepEqual(con.llamadas, sola.llamadas, bucket);
    assert.equal(con.llamadas.length, 2, bucket);
  }
  assert.equal(correr(`${real}\n${texto}`).salida, '');
  assert.equal(correr(`${real}\n${texto}`, { bucket: 'fail' }).tipo, 'deny');
  assert.equal(correr(`${real}\n${texto}`, { bucket: 'fail' }).motivo, 'Fallaron los chequeos: pruebas. Corrige y empuja antes de fusionar.');
});

test('C7: desde la primera línea que no se entiende se revisa todo', () => {
  for (const raro of ['a # b', 'a \\', 'sort < b', '(cd x)', 'echo "', "echo '", 'echo `date`', "cat > c.sh <<'X'", 'a[0]=1', 'echo $(date)']) {
    rechaza(`cat > a.md <<'EOF'\ntexto\nEOF\n${raro}\ncat > b.md <<'EOF'\ngh pr merge 22\nEOF`);
    rechaza(`cat > a.md <<'EOF'\ntexto\nEOF\n${raro}\ncat > b.md <<'EOF'\nx\nEOF\ncat > c.md <<'EOF'\ngh pr merge 22\nEOF`);
    nada(`cat > a.md <<'EOF'\ngh pr merge 22\nEOF\n${raro}`);
  }
});

test('PowerShell se revisa entero', () => {
  rechaza("cat > a.md <<'EOF'\ngh pr merge 22\nEOF", MOTIVO_FUSION, { tool: 'PowerShell' });
});

// El bash de Git para Windows (5.3.15) cierra el heredoc también en `EOF\r`:
// lo que sigue se ejecuta, aunque después haya otra línea `EOF`.
test('C4 y C5: una orden después de un cierre con \\r se rechaza aunque después haya otro cierre', () => {
  for (const marca of ["'EOF'", '"EOF"']) {
    const orden = ['gh', 'pr', 'merge', '22'].join(' ');
    rechaza(`cat > a.md <<${marca}\ntexto\nEOF\r\n${orden}\nEOF`);
    rechaza(`cat > a.md <<${marca}\ntexto\nEOF\r\n${orden}\ncat > b.md <<'EOF'\nx\nEOF`);
  }
});
