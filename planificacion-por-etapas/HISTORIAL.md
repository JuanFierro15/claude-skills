# Planificación por etapas: de dónde salió cada regla

Se lee al cambiar una regla, no al usar la skill. Las reglas están en
[SKILL.md](SKILL.md); aquí, por qué son así. Al cambiar una regla, anotar aquí
la fecha, el motivo y la medición.

- **Escenario sin ventana en etapas de pantallas** (08-12-2026): en la etapa
  40 de Convite, el envío no elegía la tanda más reciente porque la ruta no
  traía `mode`. Las pruebas unitarias fijaban `mode` a mano, y el error pasó
  por el implementador, el verificador, la revisión dirigida y el revisor del
  PR. Solo lo vio el escenario sin ventana.
- **`Closes #N` en inglés** (09-12-2026): en el PR #15 de las skills,
  `Cierra #8` no cerró nada, y #8 y #16 hubo que cerrarlas a mano. La regla
  vive en el `CLAUDE.md` global.
- **Sin lectura de `/usage` al abrir y cerrar cada etapa** (decisión de Juan,
  10-12-2026): medía el porcentaje de la cuenta entera, mezclado con otras
  sesiones, y casi siempre quedó sin anotar (en el paso 4 faltaron el inicio
  y el cierre). El gasto por bloque lo da `--metricas` de `ciclo-verificado`.
- **Poda del 10-12-2026:** la revisión del PR, `Closes #N`, cómo se lanzan las
  pruebas y los detalles de lanzar el ciclo quedaron en un solo lugar (el
  `CLAUDE.md` global o la skill `ciclo-verificado`); aquí quedan punteros. No
  cambió ninguna regla, salvo quitar `/usage` y el paso 7, que ahora dice que una
  regla global se corrige solo donde vive (antes: en el `CLAUDE.md`, el
  `GEMINI.md` y la skill a la vez), con su fecha y su porqué en el historial.
- **`planificacion/` en su propio repo privado** (decisión de Juan,
  21-12-2026): solo existía en el PC de Juan, así que Miguel no tenía cómo
  saber el estado de sitios para ayudar. Sigue fuera del repositorio de
  código (datos reales, menciones a herramientas de IA, historial interno),
  pero va en un repo `<proyecto>-planificacion`, uno por proyecto. En sitios,
  la carpeta pesaba 123 MB y 2.708 archivos. Sin las salidas crudas de los
  agentes quedaron 419 archivos y 64 MB, casi todo capturas de revisión.
- **Sus PR sin revisor** (decisión de Juan, 21-12-2026): ver el historial de
  `ciclo-verificado`, "Revisión del PR".
- **Apartar antes de empezar** (decisión de Juan, 21-12-2026): la planificación
  solo se subía al cerrar algo, así que un trabajo empezado no se veía en
  `main` y dos personas podían hacer el mismo, o abrir dos etapas con el mismo
  número. Sale de una pregunta de Juan, antes de que pasara: no hay medición.
  El costo es un PR corto por cada inicio, sin revisor.
