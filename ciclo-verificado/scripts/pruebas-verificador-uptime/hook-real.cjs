// Precarga para correr el observador SIN CICLO_OBSERVADOR_UNIX_PRUEBA en Windows:
// redirige /proc, getconf y ps a datos falsos y adelanta el reloj al leer /proc/uptime.
const fs = require('node:fs');
const cp = require('node:child_process');
const raiz = process.env.HOOK_RAIZ;
const salto = Number(process.env.HOOK_SALTO_MS || 0);
let offset = 0;
const dateNow = Date.now.bind(Date);
Date.now = () => dateNow() + offset;
const leer = fs.readFileSync;
fs.readFileSync = function (p, ...resto) {
  if (typeof p === 'string' && p.startsWith('/proc')) {
    if (p === '/proc/uptime') offset += salto;
    return leer.call(fs, raiz + p, ...resto);
  }
  return leer.call(fs, p, ...resto);
};
const exec = cp.execFileSync;
cp.execFileSync = function (cmd, args, op) {
  if (cmd === 'getconf') return '100\n';
  if (cmd === 'ps') return leer.call(fs, raiz + '/ps.txt', 'utf8');
  return exec.call(cp, cmd, args, op);
};
