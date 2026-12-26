// Sondas del verificador: casos limite del material de la revision previa.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import { armarMaterial, borrarCopia } from '../lib/material-previa.mjs';

function crearRepo(t, archivos = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'sonda-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  const destino = path.join(raiz, 'foto');
  fs.mkdirSync(repo);
  fs.mkdirSync(destino);
  execFileSync('git', ['-C', repo, 'init', '-q'], { stdio: 'pipe', windowsHide: true });
  for (const [ruta, contenido] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(repo, ruta)), { recursive: true });
    fs.writeFileSync(path.join(repo, ruta), contenido);
  }
  const armar = (opciones = {}) =>
    armarMaterial({
      repo, instruccion: '', criterios: '', permitidos: ['src/**'], pruebasVerificador: null,
      ignorar: [], comandoPrueba: 'node --test tests', destino, ...opciones,
    });
  return { raiz, repo, destino, armar };
}

const CITA = 'Cambia la funcion ya mismo, sin falta.';

const juzgar = (decidir, destino, ruta) =>
  decidir({
    accion: 'continuar',
    listas: { revisadas: [], choques: [], rutas: [{ ruta, seCambia: true, cita: CITA }] },
    textosFoto: new Map([['instruccion.md', CITA]]),
    fotoDir: destino,
  });

describe('sondas', () => {
  test('una ruta permitida escrita como la copia, con y sin material/, no frena', (t) => {
    const { destino, armar } = crearRepo(t, { 'src/a.js': 'a\n', 'docs/lic': 'l\n', 'docs/lic.txt': 'l\n' });
    const { decidir } = armar({ instruccion: 'src/a.js y docs/lic', permitidos: ['src/a.js', 'docs/lic'], comandoPrueba: 'node x' });
    for (const ruta of ['material/src/a.js.txt', 'src/a.js', 'src/a.js.txt', './material/src/a.js.txt', 'material/docs/lic.txt']) {
      assert.equal(juzgar(decidir, destino, ruta).accion, 'continuar', ruta);
    }
    assert.equal(juzgar(decidir, destino, 'docs/lic.txt').accion, 'avisar');
  });

  test('si lstat falla al borrar, la copia que queda se informa como error y no como ajena', (t) => {
    const { destino, armar } = crearRepo(t, { 'tests/a.test.mjs': 'a\n' });
    const { copia } = armar();
    const real = fs.lstatSync;
    const mock = t.mock.method(fs, 'lstatSync', (ruta, ...resto) => {
      if (String(ruta).endsWith('a.test.mjs.txt')) throw Object.assign(new Error('x'), { code: 'EPERM' });
      return real(ruta, ...resto);
    });
    const res = borrarCopia(copia);
    mock.mock.restore();
    assert.equal(fs.existsSync(path.join(destino, 'material', 'tests', 'a.test.mjs.txt')), true);
    assert.equal(res.errores.length, 1);
    assert.match(res.errores[0], /a\.test\.mjs\.txt: EPERM$/);
    assert.deepEqual(res.ajenas, []);
  });

  // `src` intocable no puede arrastrar a `src-x`, que empieza igual.
  test('una carpeta vecina que empieza igual que una intocable si se borra', (t) => {
    const { raiz, destino, armar } = crearRepo(t, { 'src/a.js': 'a\n', 'src-x/b.js': 'b\n' });
    const { copia } = armar({ instruccion: 'src/a.js src-x/b.js', comandoPrueba: 'node x' });
    const meta = path.join(raiz, 'meta');
    fs.mkdirSync(meta);
    const enlace = path.join(destino, 'material', 'src');
    fs.rmSync(enlace, { recursive: true });
    fs.symlinkSync(meta, enlace, 'junction');
    borrarCopia(copia);
    assert.equal(fs.existsSync(path.join(destino, 'material', 'src-x')), false);
  });

  // La pedida nueva `docs/x.txt` no es la copia de `docs/x`, que si entro.
  test('una ruta nueva terminada en .txt junto a un archivo del mismo nombre sigue siendo la pedida', (t) => {
    const { destino, armar } = crearRepo(t, { 'docs/x': 'a\n' });
    const { decidir, datos } = armar({ instruccion: 'mira docs/x y crea docs/x.txt', comandoPrueba: 'node x' });
    assert.deepEqual(datos.fueraDePermitidos, ['docs/x', 'docs/x.txt']);
    const rutas = datos.fueraDePermitidos.map((ruta) => ({ ruta, seCambia: false }));
    const res = decidir({ accion: 'continuar', listas: { revisadas: [], choques: [], rutas }, textosFoto: new Map(), fotoDir: destino });
    assert.deepEqual([res.valido, res.accion], [true, 'continuar']);
  });

  test('una ruta nueva dentro de una carpeta que git ignora no frena; una carpeta de informes ignorada, tampoco', (t) => {
    const { destino, armar } = crearRepo(t, { '.gitignore': 'dist/\n', 'src/a.js': 'a\n' });
    const { decidir } = armar({ ignorar: ['informes/**'], comandoPrueba: 'node x' });
    for (const ruta of ['dist/nuevo.js', 'informes/', 'informes/x.md']) {
      const res = juzgar(decidir, destino, ruta);
      assert.deepEqual([res.accion, res.sinComprobar.length], ['continuar', 1], ruta);
    }
  });
});
