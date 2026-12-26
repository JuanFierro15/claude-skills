// PID fijo para las pruebas de `elegirProcesosACerrar`, que nunca devuelve al
// proceso que la llama ni a su padre. Esas pruebas usan PID de ejemplo (500,
// 600, 700) y el sistema puede darle uno de ellos a quien las corre: entonces
// falta en el resultado (issue #118).

import { after, before } from 'node:test';

const FIJOS = { pid: 8_000_001, ppid: 8_000_002 };

/**
 * Fija `process.pid` y `process.ppid` en los tests del `describe` que la llama,
 * o en los del archivo si se llama fuera de uno, y los restaura al terminar.
 */
export function fijarPidPropio() {
  const previos = {};
  before(() => {
    for (const [clave, value] of Object.entries(FIJOS)) {
      previos[clave] = Object.getOwnPropertyDescriptor(process, clave);
      Object.defineProperty(process, clave, { ...previos[clave], value });
    }
  });
  after(() => Object.defineProperties(process, previos));
}
