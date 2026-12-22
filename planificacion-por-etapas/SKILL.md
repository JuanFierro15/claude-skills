---
name: planificacion-por-etapas
description: "Usar en cualquier proyecto de Juan al empezar una tarea nueva, una etapa, un plan, una delegación (a OpenCode o a Claude Code) o un reporte: organiza todo en planificacion/ (fuera del repositorio de código, en su propio repo privado) por etapas numeradas con PLAN.md, REPORTE.md, bloques/ y logs/, y mantiene el índice en planificacion/README.md. También para arrancar esa estructura en un proyecto que no la tiene."
---

# Planificación por etapas

Juan trabaja todos sus proyectos con la misma estructura: cada pedido es una etapa con su plan, las instrucciones de sus bloques, sus logs y su reporte, guardados en `planificacion/`, que nunca entra al repositorio de código: es su propio repo privado, para que los compañeros del proyecto sepan cómo va. Así cualquier sesión (Claude Code, Claude web o Antigravity), de Juan o de un compañero, puede retomar leyendo solo el índice y los reportes.

Si un archivo del proyecto (`CLAUDE.md`, `GEMINI.md`, `planificacion/README.md`) fija otra cosa, manda el proyecto. Por eso esos archivos no copian las reglas globales (modelos, cuotas, cómo se lanza un bloque): remiten al `CLAUDE.md` global y a las skills, y guardan solo lo propio del proyecto. Una copia queda vieja con el siguiente cambio global y, como manda el proyecto, gana la regla vieja.

Excepción: en un proyecto compartido, los documentos versionados pueden describir cómo trabaja un compañero (gestor-resmas, con Miguel). No se cambian para alinearlos con Juan. Lo que Claude lanza por Juan sigue las reglas globales, como dice la memoria de ese proyecto.

## Estructura

```
planificacion/
├── README.md               índice corto: estructura, tabla de etapas, comando del ciclo, cómo clonar su repo y lo propio del proyecto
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

En el `.gitignore` del repo de código: `planificacion/` (si la carpeta vive dentro del repo), `.env` y `.env.*` (con `!.env.example`). Los archivos de los agentes (`CLAUDE.md`, `CLAUDE.local.md`, `GEMINI.md`, `AGENTS.md`, `.claude/`, `.mcp.json`) van en `.git/info/exclude`, que no se publica: así ningún archivo del repositorio, tampoco el `.gitignore`, nombra herramientas de IA. Si el proyecto versiona su `CLAUDE.md` para el equipo (como gestor-resmas), manda el proyecto.

## El repo de la planificación

`planificacion/` es un repo privado aparte, uno por proyecto: `<proyecto>-planificacion` (por ejemplo, `sitios-planificacion`). Si el proyecto tiene varios repos de código que comparten una `planificacion/` (como sitios: la plantilla, el portafolio y un repo por cliente), es un solo repo de planificación, y cada cliente o tema nuevo es una etapa más, no un repo nuevo.

- **Quién lo ve:** se invita, con permiso de escritura, a los compañeros que trabajan en el proyecto, y a nadie más.
- **Dónde se clona:** con el nombre `planificacion`, en el mismo lugar donde la busca el proyecto (dentro del repo de código, donde el `.gitignore` la deja fuera, o junto a los repos de código). Las rutas del ciclo dependen de eso.
- **Qué no se sube:** su `.gitignore` deja fuera las salidas crudas de los agentes (`logs/`, toda subcarpeta dentro de un bloque, `*.log`, `*.orig`), `datos/`, `herramientas/`, `.env` y `.env.*`. De cada bloque quedan todos sus archivos de arriba, los que lista la estructura (`tarea.md`, `criterios.md`, `resultado.json`, los del intento anterior, etc.). Su `.gitattributes` fija LF y marca las imágenes como binarias.
- **Cómo se sincroniza:** `git pull` al empezar la sesión (paso 1 del flujo). Los cambios van en rama y PR, que se fusiona sin revisor después de buscar secretos (excepción de `ciclo-verificado`, `referencia/revision-pr.md`), y se suben al apartar un trabajo (punto siguiente) y al cerrar algo (un plan aprobado, un bloque terminado, un reporte), no en cada edición.
- **Apartar antes de empezar** (si en el proyecto trabaja más de una persona): lo que no está en `main` el compañero no lo ve, y puede empezar lo mismo. Antes de escribir el plan de una etapa o de preparar los bloques de un PR del plan:
  1. Hacer `git pull` y mirar la tabla de etapas e `INDICE-BLOQUES.md`. Si ya está en curso a nombre de quien trabaja, se retoma sin apartarlo otra vez. Si lo tiene otro, no se empieza: se le avisa a quien pidió el trabajo y se propone otra etapa u otro PR del plan.
  2. Anotar la fila con el estado `en curso (<nombre>)`: la de la etapa en el README, o las de los bloques de ese PR en `INDICE-BLOQUES.md`. Subir solo eso, en su rama y PR, y fusionarlo enseguida. El número de la etapa queda apartado con esa fila. El nombre en la etapa es de quien escribe el plan: los demás pueden tomar otros PR de ese plan cuando esté aprobado, apartando sus bloques.
  3. Empezar cuando ese PR esté fusionado. Si sale con conflicto, alguien subió otra fila antes: se trae `main` a la rama y se lee. Si apartó lo mismo, el trabajo queda para quien fusionó primero. Si es otra cosa, quedan las dos filas y, si el número de etapa se repite, la que llega después toma el siguiente.

  Si se abandona lo apartado, se sube la fila sin el nombre, con el estado en que quedó.
- **Antes de la primera carga,** después de `git add` y antes del commit, buscar con `git grep --cached` llaves, tokens, contraseñas y archivos de configuración con datos reales en lo que se va a subir (`git grep` solo mira archivos rastreados: antes de `git add` no encuentra nada, y `--cached` mira justo lo que va a entrar).

## Flujo de una etapa

1. **Al empezar la sesión**, hacer `git pull` en `planificacion/` y leer `planificacion/README.md` y el `REPORTE.md` de la última etapa. Si una etapa quedó a medias, mirar sus bloques en `INDICE-BLOQUES.md` y retomar desde el primero sin terminar que no tenga en curso otra persona. No depender de marcas en los commits.
2. **Plan.** Si el pedido deja decisiones abiertas, primero se interroga a Juan (skill `interrogar`). Apartar la etapa ("Apartar antes de empezar", arriba), crear `etapas/<n>-<nombre>/` y escribir `PLAN.md` antes de tocar código. Debe incluir:
   - qué se pidió y qué hay hoy (con rutas);
   - las decisiones, con su porqué;
   - los bloques, con quién los hace, sus rutas y las olas;
   - la verificación, con los criterios de aceptación de cada bloque (skill
     `ciclo-verificado`, sección 1);
   - los PR en que se parte la etapa, uno por tema y chicos para que la revisión de cada uno salga barata, con los bloques y los commits de cada uno;
   - una sección "Por aprobar".

   **Una rama por PR:** antes del primer cambio, crear la rama de cada PR del plan desde `main` (reglas 1 y 5 de "Ramas, pruebas y servidores" del `CLAUDE.md` global). Si un PR depende de otro, su rama sale de la del anterior. Anotarlas en el plan. Nunca se escribe sobre `main`; si Juan pide trabajar directo sobre `main`, aconsejarle que no. Cada PR se revisa y se fusiona según la regla 4.

   **Verificación que intenta romper el código:** la sección de verificación lista, además del caso feliz, los casos de la regla 2 de "Ramas, pruebas y servidores" (valores límite, el segundo y el último elemento, repetir la acción, fallos de red, datos de otro usuario y otro rol), y las pruebas unitarias, la revisión en la app y las pruebas manuales los cubren.

   **Escenario sin ventana en etapas de pantallas:** cada cambio de comportamiento que se ve en una pantalla lleva en la verificación del plan un escenario sin ventana (headless) que abre la pantalla real, llega a ella por la navegación real y lee su estado, con datos de prueba o con datos reales y toda escritura bloqueada. Es parte del plan, no algo opcional del cierre: atrapa lo que las pruebas unitarias fijan a mano y la ruta real no trae.

   Si la etapa no se apartó (se trabaja solo), agregar su fila al README marcada "en curso". Si un riesgo técnico puede tumbar el plan, hacer un prototipo en el scratchpad y dejar la evidencia en `revision/`. Esperar la aprobación.
3. **Bloques.** Apartar los bloques del PR que se va a trabajar ("Apartar antes de empezar", arriba). Por cada bloque delegado, escribir `tarea.md` autocontenida:
   - objetivo;
   - rutas permitidas y prohibidas;
   - la parte del plan con textos y firmas exactas;
   - las pruebas que hay que ajustar;
   - los criterios de aceptación del bloque.

   Armar `instruccion.md = comun/base.md + tarea.md` en UTF-8 sin BOM. Empieza con `[MODO EJECUTOR]` porque `base.md` empieza así; el script rechaza la instrucción que no la tenga. Escribir `criterios.md` y `ciclo.json` como dice la skill `ciclo-verificado` (sección 2) y agregar la fila del bloque a `INDICE-BLOQUES.md`, si no quedó puesta al apartarlo.

   **Permisos de agy:** si el implementador es agy y quien lanza no tiene `always-proceed` en su agy (Miguel, por ejemplo), el bloque necesita su lista de comandos permitidos en `comun/agy-permisos.json` (skill `ciclo-verificado`, `referencia/agy.md`).
4. **Lanzar el ciclo** como dice la skill `ciclo-verificado` (sección 3): en segundo plano, un proceso por bloque, con `con-limite`. Los ciclos de una misma ola van en paralelo según la memoria libre, y sobre el mismo repositorio cada uno en su worktree.
5. **Revisar el resultado del ciclo.** Leer `resultado.json` de cada bloque, no el diff de cada ronda, y actuar como dice la skill `ciclo-verificado` (sección 5). Antes de relanzar un bloque, guardar su `resultado.json` como `resultado-intento<N>.json` (1 la primera vez, 2 la segunda): el ciclo nuevo lo pisa, y con él el consumo del intento.
6. **Cerrar.**
   - Fusionar los worktrees si los hubo y correr pruebas, lint y build del proyecto sobre el resultado, como dice "Ejecutar pruebas" del `CLAUDE.md` global. Sin `~/.claude/herramientas/procesos` (`con-limite`), las pruebas se lanzan directo.
   - Leer los `resultado.json` de los ciclos (skill `ciclo-verificado`, sección 6, paso 2); el orquestador no repite la revisión de cada bloque. El encargo del revisor del PR lleva lo que pide el paso 4 de esa sección. Probar en la app real cuando el cambio es visual.
   - Hacer los commits como diga el plan, sin trailers ni atribución a IA, y push de cada rama, con su PR. Si el PR resuelve una issue, lleva `Closes #N` ("Reglas generales" del `CLAUDE.md` global).
   - El texto del PR termina con una sección "Riesgo al fusionar": si se deshace con un revert o no (una migración, un cambio en datos guardados o en un contrato que otros ya usan no se deshacen solos) y qué toca (el radio de impacto que da `codegraph_explore` de lo que cambió; sin índice, los llamadores con `grep`).
   - Escribir `REPORTE.md`: commits, bloques con sus correcciones y escalados, ajustes del coordinador sobre el trabajo delegado, verificación con números, pendientes manuales y cambios en la forma de trabajar. Antes de las métricas va una sección "Escapes": cada error que pasó el ciclo y encontró alguien después (la revisión sin ventana, el revisor del PR o Juan), con quién lo encontró, el tipo y la regla que lo cubre; si no hubo, se dice. Cada escape se copia el mismo día en `~/.claude/referencias/escapes-del-ciclo.md` (skill `ciclo-verificado`, "Métricas y escapes"). Cierra con una sección "Métricas del ciclo", para comparar etapas y decidir ajustes al flujo:
     - por bloque: la tabla, el resumen y la tabla por modelo que escribe `node "$HOME/.claude/skills/ciclo-verificado/scripts/ciclo.mjs" --metricas planificacion/etapas/<NN-nombre>/bloques` (quién implementó cada intento, las rondas con las de los intentos anteriores, los intentos, los tokens, el costo y la duración; un bloque relanzado suma sus `resultado-intento<N>.json`). Un bloque que escaló y resolvió el coordinador se anota debajo de la tabla, con lo que hizo;
     - por PR: las rondas de revisión, quién revisó (Neon, Carbon, Sonnet u Opus) y lo que gastó cada una. Con Neon o Carbon, lo que gastó de la semanal y del límite de 5 h de Gemini: `agy usage` solo da el valor del momento, así que en cada ronda se anota antes y después en `revision/<neon|carbon>-pr<n>-r<k>.txt`. Con Sonnet u Opus, el `total_cost_usd` de su JSON, que se guarda en `revision/<sonnet|opus>-pr<n>-r<k>.json`. Si un PR se revisa después de escribir el reporte, esta parte se completa cuando se revisa.
   - Cerrar la fila de la etapa en el README.
7. **Reglas que cambian en la sesión:**
   - Si son del proyecto, se corrigen en su `CLAUDE.md`, `GEMINI.md`, `comun/base.md` y README a la vez, y se anotan en el reporte.
   - Si son globales (modelos, cuotas, cómo se lanza un bloque), se corrigen solo en el lugar donde vive la regla: el `CLAUDE.md` global o la skill que la tiene, y el `GEMINI.md` global si también la tiene. Los archivos del proyecto no se tocan, porque solo remiten a ellas. La fecha y el porqué van al historial (`~/.claude/referencias/` o el `HISTORIAL.md` de la skill).
   - Las reglas de calidad sí se copian en `comun/base.md`, porque los compañeros no tienen el `CLAUDE.md` global.

## Mantener el README corto

`README.md` se lee al empezar cada sesión, así que solo lleva la estructura, la tabla de etapas (una fila por etapa), el comando del ciclo, cómo clonar y sincronizar su repo, y lo propio del proyecto (por ejemplo, Engram o el formato de los PR). No lleva modelos, cuotas ni comandos de agy: esos están en el `CLAUDE.md` global. El detalle de cada bloque (contenido, commits, log) va en `INDICE-BLOQUES.md`, que se abre solo cuando hace falta ubicar, apartar o retomar un bloque. Si la tabla de etapas pasa de unas 40 filas, mover las más antiguas a `ETAPAS-ANTERIORES.md` y dejar una línea que lo diga.

## Arrancar la estructura en un proyecto nuevo

Crear `planificacion/README.md` (estructura, tabla de etapas vacía y el comando del ciclo), `planificacion/INDICE-BLOQUES.md` vacío, `comun/base.md` (empieza con `[MODO EJECUTOR]`) con el contexto y las reglas del proyecto, la primera etapa, las entradas de `.gitignore` y las de `.git/info/exclude`. Después, crear el repo de la planificación (sección "El repo de la planificación"), con su `.gitignore`, su `.gitattributes` y la sección del README que dice cómo clonarlo, e invitar a los compañeros del proyecto. Ningún plan, prompt ni reporte va en la raíz del proyecto.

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
