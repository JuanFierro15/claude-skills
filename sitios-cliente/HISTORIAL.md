# Sitios de clientes: de dónde salió cada regla

Se lee al cambiar una regla, no al usar la skill. Los pilotos fueron tres, en
diciembre de 2026: la landing de la agencia (1), una barbería (2) y un
restaurante (3); los dos últimos, con negocios ficticios.

## Línea base

Con esto se compara cada sitio nuevo.

| | Barbería (2) | Restaurante (3) |
|---|---|---|
| Reloj, de principio a fin | unas 14 h, con pausas | no se anotó |
| Esperando la elección del diseño | 1 h 38 min | no se anotó |
| Pausas por límite de uso | más de 4 h | no se anotó |
| Bloques del ciclo | 4 | 4 |
| Minutos de máquina de los bloques aprobados | 328 (69, 110, 79 y 70) | más de 327 (41, 61, 89 y 136): la primera corrida del segundo se cortó por memoria y no tiene medida |
| Bloques con una corrección | 3 de 4 | 3 de 4 |
| Detenidos por archivos no permitidos | 1 | 2 |
| Costo del ciclo, equivalente en API | 21,62 USD | no se anotó |
| Revisión de diseño, antes de los arreglos | 7 en celular y 8 en computador | 7,5 |

No se sabe todavía cuánto ahorra la skill: falta el primer sitio hecho con ella.

## Reglas

- **Preguntar "¿fotografía o ilustración?" antes de dibujar, y mostrar bocetos
  con fotos** (24-12-2026): en el piloto 2 se eligió una dirección dibujada
  creyendo que el acabado sería otro, y se descartó con la portada ya construida.
  Costó 31 min de trabajo, más la espera.
- **Mostrar también las direcciones descartadas:** en el piloto 1 ganó una de
  ellas.
- **El bloque de datos corre mientras se elige el diseño:** en el piloto 2, B1
  corrió así y no hubo que rehacer nada al cambiar de dirección. En ese piloto los
  datos para buscadores fueron un bloque aparte, al final (70 min, más una
  corrida detenida y otra cortada por la cuota), aunque no dependían del diseño: ahora van en `datos`. Va en su propio worktree porque
  el script atribuye al agente todo archivo que cambie durante su turno.
- **Lo que se toma de un piloto va como referencia en la carpeta del bloque**
  (24-12-2026): copiado al repositorio y con commit, sus pruebas pasarían a ser
  viejas e intocables, el verificador no lo miraría y pisaría archivos de la
  plantilla.
- **Revisión del encargo:** los tres bloques detenidos por archivos fuera de la
  lista fueron por un ayudante nuevo (`tests/apoyo/copia.ts`, `src/lib/texto.ts`)
  y por una página de `pruebas/` que usaba una propiedad cambiada. Además, tres de
  los cuatro encargos del piloto 2 chocaban con una prueba, una regla del build o
  la lista de permitidos. La revisión previa del supervisor no vio ninguno de los
  tres (issue 101): por eso esta lista la hace el orquestador.
- **Quién toca qué archivo de pruebas:** en los pilotos se permitió `tests/**` para
  no quedarse cortos. Eso deja sin control del script las pruebas viejas; ahora se
  permiten `tests/apoyo/**`, las propias y las ajustables.
- **Verificación más ligera en las secciones sin lógica** (decisión de Juan,
  24-12-2026): el verificador tomó entre 45 y 75 min por bloque en el piloto 2; en
  las secciones, 48 fueron de mutaciones en la primera ronda. Ese bloque mezclaba
  secciones con dos funciones de horario. No se tocó la regla de mutaciones del
  verificador ni se quitaron tamaños de pantalla: se le quita la lógica al bloque.
- **La portada la construye el orquestador** (decisión de Juan, 18-12-2026): los
  modelos más chicos hacen páginas genéricas, que se notan hechas por un modelo. En
  el piloto 1, el ciclo cumplió los
  textos y precios, pero dejó los planes en una columna angosta. El ciclo cumple
  el contrato, no compone.
- **La demo, con la dirección directa del panel:** el panel nuevo de Cloudflare
  esconde Pages. Los pasos se usaron en los tres sitios.
- **Buscar datos de otro negocio en la demo:** el formulario del piloto 3 mostraba
  como ejemplo el teléfono de la agencia, que venía de la plantilla.
- **Medir el mismo día:** el piloto 1 terminó sin total de horas y del piloto 3 no
  hay tiempos por paso. No se pueden reconstruir.

## Sin probar todavía

- El bloque `datos` en un worktree mientras se dibujan las direcciones: en el
  piloto 2 corrieron a la vez en el mismo checkout y no se sabe si alcanzaron a chocar.
- El verificador en `medium` para las secciones: si el revisor del PR encuentra
  algo que ese verificador debió ver, se anota aquí y se vuelve a `high`.
