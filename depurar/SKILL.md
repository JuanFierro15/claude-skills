---
name: depurar
description: "Usar para encontrar la causa de un bug, de una prueba que falla o de algo que se volvió lento, en cualquier proyecto de Juan: arma primero un comando que falla con ese bug, lo reduce, prueba hipótesis y entrega la causa con la prueba de regresión propuesta, en un worktree temporal que no toca el checkout."
---

# Depurar

Adaptada de la skill `diagnosing-bugs` de Matt Pocock
(github.com/mattpocock/skills, licencia MIT: ver [LICENCIA-ORIGEN.md](LICENCIA-ORIGEN.md)).

Busca la causa; el arreglo lo hace otro. Según el `CLAUDE.md` global, depura
Sonnet `high`; si se resiste, Opus, y si tampoco la encuentra, Fable 5.2
`high`. El arreglo va como bloque del ciclo verificado, salvo que cueste menos
hacerlo directamente. Esta skill entrega lo que ese bloque necesita.

## Dónde se trabaja

- Al empezar, anotar el `HEAD` del checkout del proyecto.
- Todo se hace en un worktree temporal sin rama, sacado de ese `HEAD`:
  `git worktree add --detach <repo>-worktrees/depurar-<bug> HEAD`, con las
  dependencias como dice "Worktrees para paralelizar" del `CLAUDE.md` global.
  Los archivos ignorados que la app necesita para arrancar (`.env`, la
  configuración local) se copian al worktree sin abrirlos. Ahí van los logs,
  las pruebas de paso y `git bisect`. El checkout del proyecto y sus cambios
  sin commit no se tocan.
- Si el bug solo aparece con cambios sin commit del checkout, se llevan al
  worktree con `git diff HEAD --binary` y `git apply`; los archivos nuevos
  sin seguimiento se copian aparte.
- Lo que se conserva (el comando rojo, scripts y capturas) va en
  `planificacion/etapas/<n>/revision/depurar-<bug>/`, de la etapa en curso;
  las copias de datos reales, en `planificacion/datos/`. Sin
  `planificacion/` o sin etapa, en el temporal del sistema.
- Los secretos van como `<REDACTADO>` en lo que se muestra y en lo que se
  guarda (las capturas, sin tokens ni cabeceras de autorización). Las claves
  se leen del entorno; `.env` no se abre.
- Con datos reales, toda escritura bloqueada, en cualquier forma de las de
  abajo.
- Los comandos largos van con `con-limite` ("Procesos colgados" del
  `CLAUDE.md` global).

## 1. Un comando que se pone rojo con este bug

Es el paso que decide todo. Con un comando que falla con este bug (que se
pone **rojo**), la causa aparece; sin él, leer código no alcanza. Dedicarle el
esfuerzo que haga falta.

Formas de armarlo, en este orden:

1. Una prueba que falla, en el nivel que llegue al bug (unitaria, de
   integración o e2e).
2. Un script con `curl` o `fetch` contra el servidor de desarrollo.
3. Un escenario sin ventana (Playwright) que navega la app real y revisa la
   pantalla, la consola o la red.
4. Una consulta o un RPC contra la base.
5. Repetir una captura: guardar en disco una petición o un evento real y
   pasarlo por el código aislado.
6. Un arnés mínimo: una parte del sistema, con lo demás simulado, que llama
   una sola función.
7. Comparar dos versiones o dos configuraciones con la misma entrada, o
   `git bisect run` si el bug apareció entre dos commits conocidos.

Después, afinarlo: más rápido (menos preparación, solo la prueba que importa),
más preciso (que afirme el síntoma exacto, no "no se cayó") y que dé siempre
lo mismo (fijar la hora, la semilla y la red).

Un bug intermitente se trabaja subiendo la tasa de fallo: repetirlo 100 veces,
en paralelo o con más carga. Uno que falla la mitad de las veces se puede
depurar; uno que falla el 1 %, todavía no.

Si no se puede armar, o si solo se reproduce a mano (en el celular), se
termina ahí con un reporte: lo que se intentó, y lo que hace falta de Juan
(acceso al entorno donde pasa, una captura como un log, un HAR o un video con
la hora, o los pasos numerados para reproducirlo y qué copiar de vuelta).
Antes, la misma limpieza de la sección 5. Con lo que traiga Juan se vuelve a
empezar.

**Listo cuando** hay un solo comando, ya corrido al menos una vez y con su
salida a la vista, que:

- se pone rojo con el síntoma exacto que se reportó, no con otro error
  cercano;
- da lo mismo en cada corrida (si es intermitente, falla con una tasa fija y
  alta);
- tarda segundos;
- corre sin que nadie haga clic.

Las hipótesis empiezan después de este paso.

## 2. Reproducir y reducir

Correr el comando y confirmar, más de una vez, que falla con el síntoma que
se reportó. Guardar el síntoma exacto (mensaje, salida o tiempo).

Después, reducir: quitar de a una las entradas, los pasos, los datos y la
configuración, y volver a correr tras cada corte. **Listo cuando** quitar
cualquier cosa que queda hace que pase.

## 3. Hipótesis

Escribir de 3 a 5 hipótesis, ordenadas, antes de probar ninguna. Cada una
dice qué predice: "Si la causa es X, cambiar Y hace que desaparezca." La que
no puede decir qué predice se precisa o se descarta.

Si Juan está en la conversación, mostrarle la lista antes de probar: a veces
sabe algo que la reordena. En `claude -p`, la lista va al reporte y se sigue.

## 4. Instrumentar

Cada prueba apunta a una predicción del paso 3 y cambia una sola cosa a la
vez. Primero el depurador o una consola (un punto de parada vale más que diez
logs); si no, logs en los bordes que separan una hipótesis de otra.

Si el bug es de lentitud: medir primero contra una línea base (tiempos,
perfilador, plan de la consulta) y después buscar dónde cambió.

## 5. Entregar

Antes de entregar:

- el comando rojo (y la prueba que lo forma, si vive en el repo) está copiado
  en la carpeta de `revision/`, con lo que hace falta para volver a correrlo;
- los servidores que se levantaron están cerrados;
- el worktree está quitado: primero el junction de las dependencias con
  `cmd //c rmdir`, después `git worktree remove --force`;
- el checkout del proyecto tiene el mismo `HEAD` que al empezar.

El reporte lleva:

- la causa, con la evidencia que la confirma (qué predijo la hipótesis y qué
  salió);
- el comando rojo, cómo volver a correrlo y el caso reducido;
- las hipótesis descartadas, con el motivo;
- la prueba de regresión propuesta, con datos inventados (ni datos reales ni
  rutas de esta máquina): en qué archivo, qué hace y por qué desde ahí llega
  al bug como pasa de verdad. Si no hay un lugar así (la única prueba posible
  es demasiado superficial para el bug), se dice: es un hallazgo sobre el
  diseño;
- el arreglo sugerido, sin aplicar.

Con eso, el orquestador arma el bloque del arreglo o, si cuesta menos, lo
hace directamente (`ciclo-verificado`, "Cuándo se usa"). La hipótesis que resultó cierta va en el texto del PR.
