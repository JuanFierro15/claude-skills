// Prueba del verificador del bloque q3-diferencial-honesto: C2.
// Reproduce la extraccion de literales de la prueba diferencial
// (`pruebas-verificador-auditoria-sin-tachado/auditoria-sin-tachado.test.mjs`)
// y cuenta, por alcance, cuantos informes nuevos vienen de una cadena interna
// y cuantos informes quitados vienen de las opciones de `cmd`. Ademas prueba
// los limites de las dos reglas con casos propios.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { auditarAccesosOpencode } from '../ciclo.mjs';
import { auditarAccesosOpencode as auditarConMain } from '../pruebas/auditoria-main.mjs';
import { comandoSinOpcionesDeCmd, llevaCadenaInterna, llevaVariable } from '../pruebas-verificador-auditoria-sin-tachado/reglas-diferencial.mjs';

const DIR_AQUI = path.dirname(fileURLToPath(import.meta.url));
const DIR_SCRIPTS = path.resolve(DIR_AQUI, '..');

function evento(command, alcance) {
  return {
    type: 'tool_use',
    sessionID: 's',
    part: { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command, workdir: alcance.repo }, output: 'ok' } },
  };
}

const decodificarLiteral = (comillas, crudo) => {
  try {
    if (comillas === '"') return JSON.parse(`"${crudo}"`);
    return JSON.parse(`"${crudo.replace(/\\'/g, "'").replace(/"/g, '\\"')}"`);
  } catch {
    return crudo;
  }
};

// Copia fiel de la extraccion de literales de la prueba diferencial.
function literalesDe(texto) {
  const literales = [];
  let i = 0;
  while (i < texto.length) {
    const caracter = texto[i];
    if (caracter === '\\') {
      i += 2;
      continue;
    }
    if (caracter === '"' || caracter === "'") {
      let j = i + 1;
      let crudo = '';
      while (j < texto.length) {
        if (texto[j] === '\\') {
          crudo += texto[j] + (texto[j + 1] ?? '');
          j += 2;
          continue;
        }
        if (texto[j] === caracter) break;
        crudo += texto[j];
        j += 1;
      }
      literales.push(decodificarLiteral(caracter, crudo));
      i = j + 1;
      continue;
    }
    i += 1;
  }
  return literales;
}

const pareceEntrada = (texto) =>
  typeof texto === 'string' &&
  texto.length > 0 &&
  texto.length <= 300 &&
  !/=>|function |assert\.|describe\(|test\(|console\.|require\(|import |node:/.test(texto);

const ARCHIVOS_DE_PRUEBA = [
  'ciclo.test.mjs',
  'pruebas-verificador-auditoria-clasificada/auditoria-clasificada.test.mjs',
  'pruebas-verificador-auditoria-clasificada/romper.test.mjs',
  'pruebas-verificador-auditoria-main-intacta/auditoria-main-intacta.test.mjs',
];

function comandosDePruebas() {
  const vistos = new Set();
  const comandos = [];
  for (const relativo of ARCHIVOS_DE_PRUEBA) {
    const texto = fs.readFileSync(path.join(DIR_SCRIPTS, relativo), 'utf8');
    for (const literal of literalesDe(texto)) {
      if (!pareceEntrada(literal)) continue;
      if (vistos.has(literal)) continue;
      vistos.add(literal);
      comandos.push(literal);
      if (comandos.length >= 2500) return comandos;
    }
  }
  return comandos;
}

const ALCANCES = [
  { repo: 'C:/trabajo/repo', bloqueDir: 'C:/trabajo/bloques/b', temporales: [] },
  { repo: 'C:/Users/ana/Mis Proyectos/app', bloqueDir: 'C:/Users/ana/plan/Mis Bloques/b1', temporales: [] },
  { repo: 'C:/Users/ana/Mis Proyectos/app', bloqueDir: 'C:/Users/ana/plan/Mis Bloques/b1', temporales: ['C:/Users/ana/AppData/Local/Temp'] },
];

test('C2: hay un informe nuevo por cadena interna y uno quitado por el /c de cmd, de los literales', () => {
  const comandos = comandosDePruebas();
  assert.ok(comandos.length > 1500, `extrajo ${comandos.length} literales`);
  const resumen = [];
  let alcanceConLasDos = false;
  for (const [indice, alcance] of ALCANCES.entries()) {
    const porCadena = [];
    const porCmd = [];
    for (const command of comandos) {
      const nueva = auditarAccesosOpencode([evento(command, alcance)], alcance);
      const vieja = auditarConMain([evento(command, alcance)], alcance);
      if (nueva.length > 0 && vieja.length === 0 && !llevaVariable(command) && llevaCadenaInterna(command)) {
        porCadena.push(command);
      }
      if (nueva.length === 0 && vieja.length > 0) {
        const sinOpciones = comandoSinOpcionesDeCmd(command);
        const mainSinOpciones = auditarConMain([evento(sinOpciones, alcance)], alcance);
        if (sinOpciones !== command && mainSinOpciones.length === 0) porCmd.push(command);
      }
    }
    resumen.push(`alcance ${indice}: ${porCadena.length} por cadena, ${porCmd.length} por cmd`);
    console.log(`C2 alcance ${indice}: cadena=${JSON.stringify(porCadena.slice(0, 5))} cmd=${JSON.stringify(porCmd.slice(0, 5))}`);
    if (porCadena.length > 0 && porCmd.length > 0) alcanceConLasDos = true;
  }
  console.log(`C2 literales=${comandos.length} ${resumen.join(' | ')}`);
  assert.ok(alcanceConLasDos, 'ningun alcance deja ver las dos excepciones');
});

test('limites de las reglas del diferencial', () => {
  // La regla de cadena exige la opcion y algo detras.
  assert.equal(llevaCadenaInterna('cat a.txt'), false);
  assert.equal(llevaCadenaInterna('bash -c'), false);
  assert.equal(llevaCadenaInterna('bash -c ""'), false);
  assert.equal(llevaCadenaInterna('bash -c "ls"'), true);
  assert.equal(llevaCadenaInterna('sh -c \'cat ../../x\''), true);
  assert.equal(llevaCadenaInterna('zsh -c "cat ../../x"'), true);
  assert.equal(llevaCadenaInterna('dash -c "cat ../../x"'), true);
  assert.equal(llevaCadenaInterna('bash -lc "cat ../../x"'), true);
  assert.equal(llevaCadenaInterna('timeout 5 bash -c "ls"'), true);
  assert.equal(llevaCadenaInterna('powershell -command "Get-Content ../../x"'), true);
  assert.equal(llevaCadenaInterna('pwsh -Com "Get-Content ../../x"'), true);
  assert.equal(llevaCadenaInterna('cmd /c dir'), true);
  assert.equal(llevaCadenaInterna('cmd //k dir'), true);
  assert.equal(llevaCadenaInterna('cmd /d /c dir'), true);
  assert.equal(llevaCadenaInterna('cmd /d dir'), false);
  assert.equal(llevaCadenaInterna('bash --rcfile iniciar.sh -c "ls"'), true);
  // `--rcfile` no cuenta como opcion de cadena por si sola.
  assert.equal(llevaCadenaInterna('bash --rcfile iniciar.sh'), false);
  assert.equal(llevaCadenaInterna('python -c "open(\'../../x\')"'), false);
  // La variable por separado.
  assert.equal(llevaVariable('mkdir $DEST'), true);
  assert.equal(llevaVariable('cat a.txt'), false);
  // El quitar de opciones de `cmd`: solo cuando `cmd` abre el segmento.
  assert.equal(comandoSinOpcionesDeCmd('cp -r src/cmd /c'), 'cp -r src/cmd /c');
  assert.equal(comandoSinOpcionesDeCmd('src/cmd /c dir'), 'src/cmd /c dir');
  assert.equal(comandoSinOpcionesDeCmd('"src/mi cmd" /c dir'), '"src/mi cmd" /c dir');
  assert.equal(comandoSinOpcionesDeCmd('cmd /c dir'), 'cmd dir');
  assert.equal(comandoSinOpcionesDeCmd('CMD.EXE /C dir'), 'CMD.EXE dir');
  assert.equal(comandoSinOpcionesDeCmd('C:/Windows/System32/cmd.exe /c dir'), 'C:/Windows/System32/cmd.exe dir');
  assert.equal(comandoSinOpcionesDeCmd('cmd /d /q /s /c "type src\\a.txt"'), 'cmd "type src\\a.txt"');
  assert.equal(comandoSinOpcionesDeCmd('echo x; cmd /c dir'), 'echo x;cmd dir');
  assert.equal(comandoSinOpcionesDeCmd('echo x && cmd /k dir'), 'echo x &&cmd dir');
  assert.equal(comandoSinOpcionesDeCmd('echo hola\ncmd /c dir'), 'echo hola\ncmd dir');
  assert.equal(comandoSinOpcionesDeCmd('cmd /c'), 'cmd');
});
