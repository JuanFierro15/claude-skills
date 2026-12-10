---
name: planificacion-por-etapas
description: "Usar en cualquier proyecto de Juan al empezar una tarea nueva, una etapa, un plan, una delegación (a OpenCode o a Claude Code) o un reporte: organiza todo en planificacion/ (fuera del repositorio) por etapas numeradas con PLAN.md, REPORTE.md, bloques/ y logs/, y mantiene el índice en planificacion/README.md. También para arrancar esa estructura en un proyecto que no la tiene."
---

# Planificación por etapas

Juan trabaja todos sus proyectos con la misma estructura: cada pedido es una etapa con su plan, las instrucciones de sus bloques, sus logs y su reporte, guardados en `planificacion/`, que nunca entra al repositorio. Así cualquier sesión (Claude Code, Claude web o Antigravity) puede retomar leyendo solo el índice y los reportes.

Si un archivo del proyecto (`CLAUDE.md`, `GEMINI.md`, `planificacion/README.md`) fija otra cosa, manda el proyecto. Por eso esos archivos no copian las reglas globales (modelos, cuotas, cómo se lanza un bloque): remiten al `CLAUDE.md` global y a las skills, y guardan solo lo propio del proyecto. Una copia queda vieja con el siguiente cambio global y, como manda el proyecto, gana la regla vieja.

Excepción: en un proyecto compartido, los documentos versionados pueden describir cómo trabaja un compañero (gestor-resmas, con Miguel). No se cambian para alinearlos con Juan. Lo que Claude lanza por Juan sigue las reglas globales, como dice la memoria de ese proyecto.

## Estructura

```
planificacion/
├── README.md               índice corto: estructura, tabla de etapas, comando del ciclo y lo propio del proyecto
├── INDICE-BLOQUES.md       una fila por bloque (se consulta solo cuando hace falta)
├── DESIGN_SYSTEM.md        (si el proyecto lo tiene)
├── comun/
│   ├── base.md             empieza con [MODO EJECUTOR]; contexto, stack, convenciones y reglas: va al inicio de toda instrucción de bloque
│   └── agy-permisos.json   comandos que agy puede correr en los bloques (si hace falta, ver paso 3)
├── etapas/
│   └── <n>-<nombre-corto>/ numeración cronológica: 1-fase-1, 2-ajustes, ...
│       ├── PLAN.md         plan (dice si está aprobado)
│       ├── PROMPT.md       prompt con el que se arrancó, si vino de Claude web
│       ├── REPORTE.md      reporte final
│       ├── revision/       capturas, antes/después, prototipos
│       ├── bloques/
│       │   └── <id>-<nombre>/
│       │       ├── tarea.md                 parte propia del bloque
│       │       ├── instruccion.md           base.md + tarea.md (o base + retoma + tarea)
│       │       ├── criterios.md             criterios de aceptación (ciclo verificado)
│       │       ├── ciclo.json               configuración del ciclo
│       │       ├── agy-permisos.json        solo si el bloque necesita una lista de agy propia
│       │       ├── verificacion.md          la genera el script del ciclo
│       │       ├── hallazgos-r<n>.md        los genera el script en cada corrección
│       │       ├── resultado.json           resultado del ciclo
│       │       ├── logs/                    salida de cada turno y de la prueba final
│       │       ├── retoma.md                solo si hubo que relanzar
│       │       ├── instruccion-intento1.md  primer intento conservado
│       │       └── resultado-intento1.json  su resultado, antes de relanzar
│       └── logs/           salida de gradle, builds y lo que no sea de un bloque
├── datos/                  SQL o archivos con datos reales (nunca al repositorio)
└── herramientas/           scripts de apoyo y su venv
```

En `.gitignore`: `planificacion/`, `.env` y `.env.*` (con `!.env.example`). Los archivos de los agentes (`CLAUDE.md`, `CLAUDE.local.md`, `GEMINI.md`, `AGENTS.md`, `.claude/`, `.mcp.json`) van en `.git/info/exclude`, que no se publica: así ningún archivo del repositorio, tampoco el `.gitignore`, nombra herramientas de IA. Si el proyecto versiona su `CLAUDE.md` para el equipo (como gestor-resmas), manda el proyecto.

## Flujo de una etapa

1. **Al empezar la sesión**, leer `planificacion/README.md` y el `REPORTE.md` de la última etapa. Si una etapa quedó a medias, retomar desde el primer bloque sin terminar. No depender de marcas en los commits.
2. **Plan.** Si el pedido deja decisiones abiertas, primero se interroga a Juan (skill `interrogar`). Crear `etapas/<n>-<nombre>/` y escribir `PLAN.md` antes de tocar código. Debe incluir:
   - qué se pidió y qué hay hoy (con rutas);
   - las decisiones, con su porqué;
   - los bloques, con quién los hace, sus rutas y las olas;
   - la verificación, con los criterios de aceptación de cada bloque (skill
     `ciclo-verificado`, sección 1);
   - los PR en que se parte la etapa, uno por tema y chicos para que la revisión de cada uno salga barata, con los bloques y los commits de cada uno;
   - una sección "Por aprobar".

   **Una rama por PR:** antes del primer cambio, crear la rama de cada PR del plan desde `main` (`feat/<nombre>`, `fix/<nombre>`, `docs/<nombre>` o `chore/<nombre>`). Si un PR depende de otro, su rama sale de la del anterior. Anotarlas en el plan. Nunca se escribe sobre `main`. Cada PR se revisa apenas está listo y, con `APROBADO` de Carbon y sin bloqueantes, se fusiona sin preguntarle a Juan; si lo revisó Sonnet, la fusión espera a Juan (regla 4 de "Ramas, pruebas y servidores" del `CLAUDE.md` global). Si Juan pide trabajar directo sobre `main`, aconsejarle que no.

   **Gasto de Claude al empezar:** pedirle a Juan que corra `/usage` y anotar en `PLAN.md` lo que queda en `cachedUsageUtilization` de `~/.claude.json`. Es la única lectura guardada: la siguiente la pisa.

   **Verificación que intenta romper el código:** la sección de verificación lista, además del caso feliz, los casos que pueden fallar: valores límite, el segundo y el último elemento (no solo el primero), repetir la acción, fallos de red, datos de otro usuario y otro rol. Las pruebas unitarias, la revisión en la app y las pruebas manuales deben cubrirlos.

   **Escenario sin ventana en etapas de pantallas:** cada cambio de comportamiento que se ve en una pantalla lleva en la verificación del plan un escenario sin ventana (headless) que abre la pantalla real, llega a ella por la navegación real y lee su estado, con datos de prueba o con datos reales y toda escritura bloqueada. Es parte del plan, no algo opcional del cierre. Desde el 08-12-2026: en la etapa 40 de Convite, el envío no elegía la tanda más reciente porque la ruta no traía `mode`. Las pruebas unitarias fijaban `mode` a mano, y el error pasó por el implementador, el verificador, la revisión dirigida y el revisor del PR. Solo lo vio el escenario sin ventana.

   Agregar la fila de la etapa al README marcada "en curso". Si un riesgo técnico puede tumbar el plan, hacer un prototipo en el scratchpad y dejar la evidencia en `revision/`. Esperar la aprobación.
3. **Bloques.** Por cada bloque delegado, escribir `tarea.md` autocontenida:
   - objetivo;
   - rutas permitidas y prohibidas;
   - la parte del plan con textos y firmas exactas;
   - las pruebas que hay que ajustar;
   - los criterios de aceptación del bloque.

   Armar `instruccion.md = comun/base.md + tarea.md` en UTF-8 sin BOM. Empieza con `[MODO EJECUTOR]` porque `base.md` empieza así; el script rechaza la instrucción que no la tenga. Escribir `criterios.md` y `ciclo.json` como dice la skill `ciclo-verificado` (sección 2) y agregar la fila del bloque a `INDICE-BLOQUES.md`.

   **Permisos de agy:** si el implementador es agy y quien lanza no tiene `always-proceed` en su agy (Miguel, por ejemplo), el bloque necesita su lista de comandos permitidos (skill `ciclo-verificado`, "Permisos de agy"). La lista del proyecto va en `comun/agy-permisos.json` y cada `ciclo.json` la apunta con `"permisosAgy": "../../../../comun/agy-permisos.json"`. Si un bloque necesita comandos que los demás no usan, lleva su propio `agy-permisos.json` junto a `ciclo.json`. Antes de lanzar, revisar que la lista cubra `comandoPrueba` y los comandos que piden los criterios.
4. **Lanzar el ciclo** en segundo plano, un proceso por bloque:

   ```
   node "$HOME/.claude/herramientas/procesos/con-limite.mjs" --minutos 240 --etiqueta "ciclo <id>" --log <carpeta-del-bloque>/salida.log -- node "$HOME/.claude/skills/ciclo-verificado/scripts/ciclo.mjs" <carpeta-del-bloque>
   ```

   Sin `~/.claude/herramientas/procesos` (`con-limite`), el ciclo y las pruebas se lanzan directo (skill `ciclo-verificado`, sección 3).

   - El script lanza al implementador y al verificador con `[MODO EJECUTOR]` y el modelo fijado: OpenCode con `--auto` (y el `AGENTS.md` de ejecutor), Claude Code con `--permission-mode auto` y agy con `--mode accept-edits`. Nunca `--dangerously-skip-permissions` sin que Juan lo autorice.
   - Los modelos y el reparto de cuota los fija el `CLAUDE.md` global. `ciclo.json` siempre lleva `respaldo`: el script elige el par según el cupo de NaN (el respaldo, si a un modelo le queda menos del margen). Quien no tiene NaN usa el par de agy con Sonnet ("Sin NaN" en la skill `ciclo-verificado`).
   - Si hay que lanzar agy a mano fuera del ciclo (revisar un PR, por ejemplo), el prompt corto va sin tildes ni comillas internas y apunta a un archivo UTF-8. Nunca pasar el contenido con `$(cat ...)` ni `$(Get-Content ... -Raw)`: PowerShell 5.1 parte el argumento en las comillas y daña las tildes.

   Ciclos de una misma ola en paralelo según la memoria libre (500 MB por agente; cada ciclo ocupa uno a la vez). Ciclos en paralelo sobre el mismo repositorio van cada uno en su worktree.
5. **Revisar el resultado del ciclo.** Leer `resultado.json` de cada bloque, no el diff de cada ronda (el script ya controla `HEAD`, los archivos permitidos y la prueba final):
   - `APROBADO`: anotar veredicto y correcciones en `INDICE-BLOQUES.md`; arreglar los `detalles` baratos.
   - `ESCALADO`: actuar según el `codigo` (skill `ciclo-verificado`, sección 5). Si `HEAD` cambió, parar y avisar. Antes de relanzar un bloque, guardar su `resultado.json` como `resultado-intento<N>.json` (1 la primera vez, 2 la segunda): el ciclo nuevo lo pisa, y con él el consumo del intento.
6. **Cerrar.**
   - Fusionar los worktrees si los hubo y correr pruebas, lint y build del proyecto sobre el resultado. Las pruebas se lanzan con `con-limite` y la salida a un log, y Haiku lee el log y devuelve solo las fallas (regla "Ejecutar pruebas" del `CLAUDE.md` global).
   - Revisión dirigida (skill `ciclo-verificado`, sección 6): reportes de los ciclos, puntos donde se conectan los bloques, alto riesgo a fondo y lo que ningún criterio cubría. Probar en la app real cuando el cambio es visual.
   - Hacer los commits como diga el plan, sin trailers, y push de cada rama, con su PR. Si el PR resuelve una issue, su texto lleva una línea `Closes #N` por issue, en inglés aunque el resto vaya en español: GitHub no reconoce `Cierra #N` (en el PR #15 de las skills, #8 y #16 hubo que cerrarlas a mano). Después de fusionar, confirmar con `gh issue view <n>` que quedó cerrada.
   - El texto del PR termina con una sección "Riesgo al fusionar": si se deshace con un revert o no (una migración, un cambio en datos guardados o en un contrato que otros ya usan no se deshacen solos) y qué toca (el radio de impacto que da `codegraph_explore` de lo que cambió; sin índice, los llamadores con `grep`).
   - Escribir `REPORTE.md`: commits, bloques con sus correcciones y escalados, ajustes del coordinador sobre el trabajo delegado, verificación con números, pendientes manuales y cambios en la forma de trabajar. Antes de las métricas va una sección "Escapes": cada error que pasó el ciclo y encontró alguien después (la revisión dirigida, la revisión sin ventana, el revisor del PR o Juan), con quién lo encontró, el tipo y la regla que lo cubre; si no hubo, se dice. Cada escape se copia el mismo día en `~/.claude/referencias/escapes-del-ciclo.md` (skill `ciclo-verificado`, "Métricas y escapes"). Cierra con una sección "Métricas del ciclo", para comparar etapas y decidir ajustes al flujo:
     - por bloque: la tabla, el resumen y la tabla por modelo que escribe `node "$HOME/.claude/skills/ciclo-verificado/scripts/ciclo.mjs" --metricas planificacion/etapas/<NN-nombre>/bloques` (el par, las rondas, los intentos, los tokens, el costo y la duración; un bloque relanzado suma sus `resultado-intento<N>.json`). Un bloque que escaló y resolvió el coordinador se anota debajo de la tabla, con lo que hizo;
     - por PR: las rondas de revisión, quién revisó (Carbon o Sonnet) y lo que gastó cada una. Con Carbon, lo que gastó de la semanal y del límite de 5 h de Gemini: `agy usage` solo da el valor del momento, así que en cada ronda se anota antes y después en `revision/carbon-pr<n>-r<k>.txt`. Con Sonnet, el `total_cost_usd` de su JSON, que se guarda en `revision/sonnet-pr<n>-r<k>.json`. Si un PR se revisa después de escribir el reporte, esta parte se completa cuando se revisa;
     - por etapa: el gasto de Claude. Al cerrar, pedirle a Juan que corra `/usage` y anotar `cachedUsageUtilization` junto a la lectura del inicio, en `PLAN.md`. Si falta alguna de las dos, se anota que falta.
   - Cerrar la fila de la etapa en el README.
7. **Reglas que cambian en la sesión:**
   - Si son del proyecto, se corrigen en su `CLAUDE.md`, `GEMINI.md`, `comun/base.md` y README a la vez, y se anotan en el reporte.
   - Si son globales (modelos, cuotas, cómo se lanza un bloque), se corrigen solo en el `CLAUDE.md` global, el `GEMINI.md` global y la skill. Los archivos del proyecto no se tocan, porque solo remiten a ellas.
   - Las reglas de calidad sí se copian en `comun/base.md`, porque los compañeros no tienen el `CLAUDE.md` global.

## Mantener el README corto

`README.md` se lee al empezar cada sesión, así que solo lleva la estructura, la tabla de etapas (una fila por etapa), el comando del ciclo y lo propio del proyecto (por ejemplo, Engram o el formato de los PR). No lleva modelos, cuotas ni comandos de agy: esos están en el `CLAUDE.md` global. El detalle de cada bloque (contenido, commits, log) va en `INDICE-BLOQUES.md`, que se abre solo cuando hace falta ubicar un bloque. Si la tabla de etapas pasa de unas 40 filas, mover las más antiguas a `ETAPAS-ANTERIORES.md` y dejar una línea que lo diga.

## Arrancar la estructura en un proyecto nuevo

Crear `planificacion/README.md` (estructura, tabla de etapas vacía y el comando del ciclo), `planificacion/INDICE-BLOQUES.md` vacío, `comun/base.md` (empieza con `[MODO EJECUTOR]`) con el contexto y las reglas del proyecto, la primera etapa, las entradas de `.gitignore` y las de `.git/info/exclude`. Ningún plan, prompt ni reporte va en la raíz del proyecto.

## Mantener `comun/base.md` vigente

`base.md` va al inicio de toda instrucción de bloque, así que no debe tener nada desactualizado. Al abrir cada etapa, revisarlo contra `CLAUDE.md`. Debe:

- empezar con la línea `[MODO EJECUTOR]`;
- no copiar reglas globales de delegación (modelos, cuotas, comandos de agy);
- no nombrar documentos que ya no existan;
- no atarse a una fase concreta ("Eres el desarrollador de un bloque del proyecto", no "de la fase 1");
- remitir a "la parte del plan que va copiada en tu tarea" y no a un archivo de plan;
- decir qué pruebas corre el implementador: solo las de sus archivos, no la suite completa (skill `ciclo-verificado`, sección 2), y con cuántos procesos corre la suite si es pesada;
- repetir las trampas del stack que ya costaron tiempo, como imports o comandos que fallan;
- si el proyecto tiene `GLOSARIO.md`, pedir que los nombres del código y los textos usen sus términos (skill `interrogar`).

Si cambia, anotarlo en el reporte de la etapa.

## Prototipo antes de aprobar

Si el resultado de una etapa depende de algo que no se sabe si va a funcionar, el plan no se presenta sin evidencia. Por ejemplo: procesar imágenes, un recorte o una composición visual, una librería nueva, un comportamiento del sistema o algo que ya falló en una etapa anterior.

Antes de pedir la aprobación:

- hacer un prototipo rápido en el scratchpad, sin tocar el repositorio;
- guardar el resultado en `revision/` de la etapa (antes y después, simulaciones a la anchura real de pantalla, pesos de archivo);
- citarlo en el plan.

Revisar en `REPORTE.md` de etapas anteriores si el mismo enfoque ya falló.
