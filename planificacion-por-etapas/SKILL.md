---
name: planificacion-por-etapas
description: "Usar en cualquier proyecto de Juan al empezar una tarea nueva, una etapa, un plan, una delegación a agy o un reporte: organiza todo en planificacion/ (fuera del repositorio) por etapas numeradas con PLAN.md, REPORTE.md, bloques/ y logs/, y mantiene el índice en planificacion/README.md. También para arrancar esa estructura en un proyecto que no la tiene."
---

# Planificación por etapas

Juan trabaja todos sus proyectos con la misma estructura: cada pedido es una etapa con su plan, sus instrucciones para agy, sus logs y su reporte, guardados en `planificacion/`, que nunca entra al repositorio. Así cualquier sesión (Claude Code, Claude web o Antigravity) puede retomar leyendo solo el índice y los reportes.

Si un archivo del proyecto (`CLAUDE.md`, `GEMINI.md`, `planificacion/README.md`) fija otra cosa, manda el proyecto.

## Estructura

```
planificacion/
├── README.md               índice corto: estructura, tabla de etapas, cómo lanzar agy
├── INDICE-BLOQUES.md       una fila por bloque de agy (se consulta solo cuando hace falta)
├── DESIGN_SYSTEM.md        (si el proyecto lo tiene)
├── comun/
│   └── base.md             contexto, stack, convenciones y reglas: va al inicio de toda instrucción de agy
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
│       │       ├── verificacion.md          la genera el script del ciclo
│       │       ├── hallazgos-r<n>.md        los genera el script en cada corrección
│       │       ├── resultado.json           resultado del ciclo
│       │       ├── logs/                    salida de cada turno de agy y de la prueba final
│       │       ├── retoma.md                solo si hubo que relanzar
│       │       └── instruccion-intento1.md  primer intento conservado
│       └── logs/           salida de gradle, builds y lo que no sea de un bloque
├── datos/                  SQL o archivos con datos reales (nunca al repositorio)
└── herramientas/           scripts de apoyo y su venv
```

En `.gitignore`: `planificacion/`, `CLAUDE.md`, `CLAUDE.local.md`, `GEMINI.md`, `.claude/`, `.env` y `.env.*` (con `!.env.example`).

## Flujo de una etapa

1. **Al empezar la sesión**, leer `planificacion/README.md` y el `REPORTE.md` de la última etapa. Si una etapa quedó a medias, retomar desde el primer bloque sin terminar. No depender de marcas en los commits.
2. **Plan.** Crear `etapas/<n>-<nombre>/` y escribir `PLAN.md` antes de tocar código. Debe incluir:
   - qué se pidió y qué hay hoy (con rutas);
   - las decisiones, con su porqué;
   - los bloques, con quién los hace, sus rutas y las olas;
   - la verificación, con los criterios de aceptación de cada bloque (skill
     `ciclo-verificado`, sección 1);
   - los commits;
   - una sección "Por aprobar".

   **Rama propia:** antes del primer cambio, crear la rama de la etapa desde `main` (`feat/<nombre>` o `fix/<nombre>`) y anotarla en el plan. Nunca se escribe sobre `main`; la fusión la decide Juan. Si Juan pide trabajar directo sobre `main`, aconsejarle que no.

   **Verificación que intenta romper el código:** la sección de verificación lista, además del caso feliz, los casos que pueden fallar: valores límite, el segundo y el último elemento (no solo el primero), repetir la acción, fallos de red, datos de otro usuario y otro rol. Las pruebas unitarias, la revisión en la app y las pruebas manuales deben cubrirlos.

   Agregar la fila de la etapa al README marcada "en curso". Si un riesgo técnico puede tumbar el plan, hacer un prototipo en el scratchpad y dejar la evidencia en `revision/`. Esperar la aprobación.
3. **Bloques.** Por cada bloque delegado, escribir `tarea.md` autocontenida:
   - objetivo;
   - rutas permitidas y prohibidas;
   - la parte del plan con textos y firmas exactas;
   - las pruebas que hay que ajustar;
   - los criterios de aceptación del bloque.

   Armar `instruccion.md = comun/base.md + tarea.md` en UTF-8 sin BOM; debe empezar con `[MODO EJECUTOR]`. Escribir `criterios.md` y `ciclo.json` como dice la skill `ciclo-verificado` (sección 2) y agregar la fila del bloque a `INDICE-BLOQUES.md`.
4. **Lanzar el ciclo** en segundo plano, un proceso por bloque:

   ```
   node "$HOME/.claude/skills/ciclo-verificado/scripts/ciclo.mjs" <carpeta-del-bloque>
   ```

   - El script lanza al implementador y al verificador con `[MODO EJECUTOR]`, `--model` y `--mode accept-edits`. Nunca `--dangerously-skip-permissions` sin que Juan lo autorice.
   - Si hay que lanzar agy a mano (explorar, por ejemplo), el prompt corto va sin tildes ni comillas internas y apunta a un archivo UTF-8. Nunca pasar el contenido con `$(cat ...)` ni `$(Get-Content ... -Raw)`: PowerShell 5.1 parte el argumento en las comillas y daña las tildes.
   - El modelo lo dice el proyecto, si no el CLAUDE.md global.

   Ciclos de una misma ola en paralelo según la memoria libre (500 MB por agente; cada ciclo ocupa uno a la vez). Ciclos en paralelo sobre el mismo repositorio van cada uno en su worktree.
5. **Revisar el resultado del ciclo.** Leer `resultado.json` de cada bloque, no el diff de cada ronda (el script ya controla `HEAD`, los archivos permitidos y la prueba final):
   - `APROBADO`: anotar veredicto y correcciones en `INDICE-BLOQUES.md`; arreglar los `detalles` baratos.
   - `ESCALADO`: actuar según el `codigo` (skill `ciclo-verificado`, sección 5). Si `HEAD` cambió, parar y avisar.
6. **Cerrar.**
   - Fusionar los worktrees si los hubo y correr pruebas, lint y build del proyecto sobre el resultado.
   - Revisión dirigida (skill `ciclo-verificado`, sección 6): reportes de los ciclos, puntos donde se conectan los bloques, alto riesgo a fondo y lo que ningún criterio cubría. Probar en la app real cuando el cambio es visual.
   - Hacer los commits como diga el plan, sin trailers, y push.
   - Escribir `REPORTE.md`: commits, bloques con sus correcciones y escalados, ajustes del coordinador sobre el trabajo de agy, verificación con números, pendientes manuales y cambios en la forma de trabajar.
   - Cerrar la fila de la etapa en el README.
7. **Reglas que cambian en la sesión** (por ejemplo, cómo lanzar agy) se corrigen en `CLAUDE.md`, `GEMINI.md`, `comun/base.md` y el README a la vez, y se anotan en el reporte.

## Mantener el README corto

`README.md` se lee al empezar cada sesión, así que solo lleva la estructura, la tabla de etapas (una fila por etapa) y cómo lanzar agy. El detalle de cada bloque (contenido, commits, log) va en `INDICE-BLOQUES.md`, que se abre solo cuando hace falta ubicar un bloque. Si la tabla de etapas pasa de unas 40 filas, mover las más antiguas a `ETAPAS-ANTERIORES.md` y dejar una línea que lo diga.

## Arrancar la estructura en un proyecto nuevo

Crear `planificacion/README.md` (estructura, tabla de etapas vacía y el comando de lanzamiento), `planificacion/INDICE-BLOQUES.md` vacío, `comun/base.md` con el contexto y las reglas del proyecto, la primera etapa y las entradas de `.gitignore`. Ningún plan, prompt ni reporte va en la raíz del proyecto.

## Mantener `comun/base.md` vigente

`base.md` va al inicio de toda instrucción de agy, así que no debe tener nada desactualizado. Al abrir cada etapa, revisarlo contra `CLAUDE.md`. Debe:

- no nombrar documentos que ya no existan;
- no atarse a una fase concreta ("Eres el desarrollador de un bloque del proyecto", no "de la fase 1");
- remitir a "la parte del plan que va copiada en tu tarea" y no a un archivo de plan;
- repetir las trampas del stack que ya costaron tiempo, como imports o comandos que fallan.

Si cambia, anotarlo en el reporte de la etapa.

## Prototipo antes de aprobar

Si el resultado de una etapa depende de algo que no se sabe si va a funcionar, el plan no se presenta sin evidencia. Por ejemplo: procesar imágenes, un recorte o una composición visual, una librería nueva, un comportamiento del sistema o algo que ya falló en una etapa anterior.

Antes de pedir la aprobación:

- hacer un prototipo rápido en el scratchpad, sin tocar el repositorio;
- guardar el resultado en `revision/` de la etapa (antes y después, simulaciones a la anchura real de pantalla, pesos de archivo);
- citarlo en el plan.

Revisar en `REPORTE.md` de etapas anteriores si el mismo enfoque ya falló.
