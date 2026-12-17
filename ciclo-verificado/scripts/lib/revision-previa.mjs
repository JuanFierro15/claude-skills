// Revision previa por codigo: lo que se puede comprobar de un bloque antes del
// primer turno, sin ningun modelo.

import { resolverComandoMotor } from './motores.mjs';

// Resuelve el comando de cada motor del par como lo hace el turno. Devuelve el
// escalado del primero cuya ruta no existe (implementador antes que verificador),
// o null. No lanza ningun proceso.
export function revisarRutasMotores(cfg) {
  for (const rol of [cfg.implementador, cfg.verificador]) {
    const resuelto = resolverComandoMotor(rol.motor, []);
    if (!resuelto.ok) {
      return {
        codigo: `${rol.motor.toUpperCase()}_NO_DISPONIBLE`,
        motivo: `no se pudo ejecutar ${rol.motor}: ${resuelto.motivo}`,
      };
    }
  }
  return null;
}
