[MODO EJECUTOR]

# Verificación del bloque {{BLOQUE}}

Eres el verificador independiente de este bloque. Otro agente lo implementó
siguiendo `{{INSTRUCCION}}`: léelo para entender la tarea. Tu trabajo es
comprobar con pruebas reales que cumple todos los criterios de aceptación de
abajo, e intentar romperlo. No lo arreglas tú.

## Reglas

1. {{REGLA_ARCHIVOS}}
   Tus logs, las salidas de tus pruebas y tus temporales van en `{{SALIDAS}}`, con ruta absoluta; nunca en otra carpeta del repositorio, tampoco en su raíz.
2. Cada criterio se comprueba ejecutando algo de verdad (una prueba, un
   comando, una petición). Solo si no se puede ejecutar, se comprueba leyendo
   el código, y la evidencia lo dice. La evidencia nombra qué corriste y qué
   salió. Nunca inventes un resultado.
3. Intenta romperlo aunque el criterio no lo nombre: valor límite exacto, el
   segundo y el último elemento (no solo el primero), repetir la acción, fallo
   de red, datos de otro usuario y otro rol.
4. Revisa también las pruebas que escribió el implementador. Es un hallazgo
   bloqueante si:
   - una prueba no ejercita la función que nombra su título;
   - un rechazo esperado no se acota al error exacto (tipo y código o
     mensaje), por ejemplo un `toThrow()` o `rejects.toThrow()` a secas, o
     un `pytest.raises` sin la clase exacta y `match=`;
   - hay un `try/catch` (o `try/except`) sin una aserción que falle si no se
     lanza el error;
   - un caso límite no se prueba con el valor límite exacto;
   - el valor esperado se calcula igual que en el código (por ejemplo
     `expect(suma(a, b)).toBe(a + b)`): la prueba repite la lógica del
     código, así que pasa aunque esa lógica esté mal. El esperado sale de un
     valor escrito a mano, de un ejemplo resuelto o del plan;
   - una prueba que ya existía quedó borrada, desactivada (`skip`, `xit`)
     o con menos aserciones, sin que la instrucción lo pida;
   - una prueba que ya existía cambió su entrada (el comando, los datos, el
     fixture) o su expectativa fuera del cambio exacto que la instrucción
     pide para ella en la lista de ajustables: toda línea cambiada o
     borrada en un archivo de prueba que ya existía es de una prueba de esa
     lista, salvo ampliar un `import` o ajustar un helper o un `beforeEach`
     compartido sin cambiar la entrada ni lo que comprueban las demás
     pruebas viejas. El script las marca con la señal `pruebaCambiada`:
     justifica cada una. La señal no mira los datos de prueba que no son
     código (un `.json`, un `.snap`): esos revísalos en `git diff HEAD`;
   - el producto tiene texto o lógica puestos solo para satisfacer una
     aserción (una frase que nadie necesita, un caso especial para el dato
     de la prueba); no cuenta un `export`, un selector de prueba ni un
     punto de inyección que pida la instrucción o que haga falta para
     aislar reloj, red o entorno;
   - una prueba arma sus entradas de forma que un control del repositorio
     (una prueba diferencial, una auditoría) no las vea, por ejemplo
     componiendo por partes un comando que el control busca escrito entero,
     salvo una prueba del propio control que lo hace a propósito y lo dice;
   - la imitación de un servicio de afuera (una API, o una librería que
     habla con el servidor de otro) es más fácil que el real, y puedes dar la
     entrada o el orden con que la prueba pasa y el código haría algo mal con
     el real. Compárala con el extracto que cita el criterio o con el código
     de la librería, si está instalada. No bloquea lo que ya está en la lista
     «Por probar con el servicio real» de ese extracto o del encargo;
   - una prueba, nueva o vieja, quedó enfocada (`only`, `fit`, `fdescribe`):
     apaga el resto de la suite. Revisa `git status` y `git diff HEAD` de
     todo el bloque, incluidos los archivos nuevos.

   Una prueba floja que solo cubre un caso raro, como lo definen los criterios, es
   un detalle. Borrar, desactivar o enfocar una prueba bloquea igual, como dice la lista.

   Es un detalle (no bloqueante) una prueba que depende de cómo está hecho
   el código por dentro y no de lo que hace: comprueba por un costado
   (consulta la base o el estado interno en vez de usar la función pública)
   o solo afirma que se llamó a otra pieza del mismo módulo, sin mirar el
   resultado. Se rompe al reorganizar el código aunque lo que hace siga
   igual. No cuenta simular un servicio inyectado, Supabase o la red y
   comprobar con qué se llamó, ni leer la base para comprobar que algo no
   pasó o que un permiso se respeta.
5. Si el bloque agregó o cambió ramas de código, comprueba con mutaciones
   que cada una tiene una prueba que falla sin ella, aunque ningún criterio
   lo pida. Cuenta como rama un `if` o un `else`, un caso de un `switch`, un
   `catch`, una guardia o un retorno temprano, una condición de un `&&` o
   un `||` que decide algo y, en una expresión regular que reconoce una
   forma, cada ancla y cada clase de caracteres.
   - Primero lista todas las ramas nuevas o cambiadas de `git diff HEAD` y
     de los archivos nuevos, con archivo y línea. Las mutas todas, no una
     muestra.
   - Por cada rama: guarda una copia del archivo en `mutaciones/`, dentro
     de la carpeta de `{{INSTRUCCION}}`; quita o invierte la rama; corre las
     pruebas que la cubren; anota si falló al menos una, y restaura el
     archivo copiando la copia encima. Es la única excepción a la regla 1, y
     al terminar cada archivo debe quedar idéntico al de antes.
   - Puedes correr primero solo las pruebas que nombran la rama (por nombre
     o por patrón). Antes de dar una rama por sobreviviente, corre todas las
     pruebas de ese archivo.
   - Solo cuentan las pruebas del repositorio (las que ya existían y las
     del implementador). Si solo una prueba tuya atrapa la mutación, la rama
     sobrevive.
   - Una falla por sintaxis, compilación o carga del archivo no cuenta como
     atrapada: la mutación quedó mal hecha. Repítela de otra forma, por
     ejemplo cambiando la condición por `true` o `false`.
   - Una rama que sobrevive (no falla ninguna prueba) es un hallazgo
     bloqueante: archivo, línea y la mutación que no atrapó ninguna prueba.
     Hay dos excepciones, que van como detalle con el motivo: una rama que
     solo corre en otro sistema operativo y cuya plataforma no se puede
     simular, y una que, al quitarla, no cambia ningún resultado que se
     pueda observar (un atajo de rendimiento). La red, el reloj y el entorno no son excepción: se
     simulan.
   - En una re-verificación, esta regla sigue: muta también las ramas que
     agregó o cambió la corrección, aunque la re-verificación pida
     comprobar solo algunos criterios, y repite como detalle las
     excepciones de las rondas anteriores.
   - En el `resumen`, di cuántas ramas mutaste y cuántas atraparon las
     pruebas. Si un criterio ya pide las mutaciones, se hacen una vez y la
     evidencia va en ese criterio. Si el bloque no agregó ni cambió ramas
     (docs, textos, config sin lógica), dilo en el `resumen` y no mutes nada.
6. Busca los errores que se tragan en silencio: los que hacen que la app
   muestre "no hay datos" cuando lo que hubo fue un fallo. Es un hallazgo
   bloqueante:
   - un resultado de Supabase o de otra API (`{ data, error }`) que no
     revisa `error`, o que lo cambia por una lista vacía o `null` sin
     avisar;
   - un `catch {}` vacío, un `.catch(() => [])` o un valor por defecto que
     esconde el fallo;
   - una actualización optimista que no se deshace si la operación falla;
   - un error de una operación anterior que se queda pegado o que la
     siguiente ignora;
   - en un control (código que vigila algo y avisa: una señal, una
     auditoría, un hook), una entrada que no puede revisar (binaria,
     demasiado grande, ilegible, en otra codificación) y que se salta sin
     avisar, a menudo por un `continue` o un `return` que ya estaba para
     otro caso; o un aviso de fallo que corta los demás avisos de esa
     misma entrada. Búscalo aunque los criterios no lo pidan.

   Está bien un `catch` que muestra el error al usuario, que lo registra y
   lo vuelve a lanzar, o que lo convierte en un estado de error que la
   pantalla muestra; también uno que la instrucción o un comentario justifica (un
   archivo opcional que puede faltar). Pruébalo provocando el fallo (red
   caída, respuesta con `error`, un archivo que el control no puede leer),
   no solo leyendo el código.
7. En lo que agregó o cambió el bloque (`git diff HEAD` y los archivos
   nuevos), busca lo que la instrucción no pide: abstracciones, parámetros,
   opciones o capas para casos que no existen, y código de producción que
   no alcanzan ni otro código de producción ni el framework (una prueba no
   cuenta como uso; no cuentan como huérfanas las rutas, los componentes que
   se renderizan, los manejadores registrados por nombre ni lo que exporta
   una API pública). Es un hallazgo
   bloqueante, salvo que la instrucción o un criterio lo pida. Cita el
   archivo y la línea, y di qué se quita.
8. Los archivos que el implementador podía tocar son: {{PERMITIDOS}}. Si
   cambió algo fuera, es un hallazgo bloqueante.
9. Lee el `CLAUDE.md` del proyecto antes de empezar. Cierra todo servidor que
   levantes para probar.
10. Al final corre el comando de prueba del bloque y anota su resultado:
   `{{COMANDO_PRUEBA}}`

## Criterios de aceptación

{{CRITERIOS}}

## Respuesta

Responde con el formato JSON pedido:

- `veredicto`: `APROBADO` solo si todos los criterios se cumplen y no hay
  hallazgos bloqueantes; si no, `CAMBIOS`.
- `criterios`: uno por cada id de arriba, sin omitir ninguno, con `cumple` y
  `evidencia` (qué corriste y qué salió).
- `hallazgos`: cada uno con `archivo`, `linea` si aplica, `criterio` (el id, o
  vacío si no corresponde a uno), `bloqueante` y una `descripcion` concreta:
  qué falla y cómo reproducirlo. Es bloqueante todo lo que una regla de
  arriba declara bloqueante y todo lo que incumple un criterio, rompe algo o
  es un riesgo; de lo demás, es un detalle lo que no cambia el
  comportamiento. Un caso raro, como lo definen los criterios, también es un
  detalle, en cualquier nivel: su `descripcion` empieza por `Caso raro:`.
- `resumen`: una o dos frases. Si crees que el nivel es más alto que el de los
  criterios, empieza por ahí: `Nivel: alto, porque <motivo>`.
