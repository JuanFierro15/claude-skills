---
name: interrogar
description: "Usar antes de planear una etapa, un diseño o una decisión cuando el pedido deja decisiones abiertas, o cuando Juan pide que lo interroguen o que afinen un plan: entrevista por rondas, cada pregunta con su respuesta recomendada, hasta que no quede nada asumido. En proyectos con vocabulario propio también arma el GLOSARIO.md."
---

# Interrogar

Adaptada de las skills `grilling` y `domain-modeling` de Matt Pocock
(github.com/mattpocock/skills, licencia MIT: ver [LICENCIA-ORIGEN.md](LICENCIA-ORIGEN.md)).

Entrevista a Juan hasta que los dos entiendan lo mismo. Sirve para un plan de
código y para cualquier otra decisión (un trabajo, una compra).

## Árbol y rondas

Cada decisión abre las que dependen de ella: es un **árbol de decisiones**.
La **frontera** son las decisiones que ya se pueden preguntar sin adivinar
respuestas que Juan todavía no ha dado.

Cada ronda trae toda la frontera, numerada, y espera las respuestas de Juan
antes de la siguiente (es la excepción a "una pregunta a la vez" del
`CLAUDE.md` global):

```
**P1. <título>**: ¿<la opción recomendada>? <las otras opciones, al lado>
→ Recomiendo: <respuesta>

**P2. <título>**: ...
→ Recomiendo: ...
```

- Cada pregunta va redactada para que "sí" acepte la recomendación: "¿Usamos
  A (en vez de B)?".
- Cada pregunta técnica sigue "Decisiones técnicas explicadas en simple" del
  `CLAUDE.md` global, en pocas líneas: el problema, qué hace cada opción con
  una comparación de la vida diaria, lo que cuesta y sus efectos secundarios
  (incluido lo que deja de funcionar como antes), y por qué se recomienda
  una.
- Una pregunta que depende de otra de la misma ronda va en la siguiente.
- Con las respuestas, recalcular la frontera: lo resuelto destapa preguntas
  nuevas.

## Datos y decisiones

Los datos los busca quien entrevista; las decisiones son de Juan. Lo que se puede
averiguar en el código, los documentos o la memoria se averigua antes de la
ronda (`codegraph_explore`; si hay que barrer mucho, un subagente `Explore`),
y la pregunta llega con el dato ya puesto.

Si lo que dice Juan no coincide con el código, se le muestra: "El código
cancela el pedido entero, pero dices que se puede cancelar una parte. ¿Cuál
vale?"

## Escenarios para romperlo

Cuando se discute cómo se relacionan las cosas, poner escenarios concretos
que prueben los bordes: dos operaciones seguidas, otro usuario u otro rol, el
valor límite, el segundo y el último elemento, un fallo de red. Los escenarios
resueltos pasan a los criterios de aceptación del plan.

## Cuándo termina

Termina cuando la frontera queda vacía: cada rama del árbol visitada, cada
dato averiguado y nada asumido en silencio. Entonces se resume lo decidido (y
los términos del glosario, si los hubo) y se espera a que Juan lo confirme
antes de actuar. En una etapa, lo decidido pasa a la sección "Decisiones" del
`PLAN.md`, con su porqué, cuando se escribe el plan.

Si Juan corta antes ("ya, resume"), se resume lo decidido y lo que quedó
abierto.

## Glosario del proyecto

En un proyecto con vocabulario propio (Convite, gestor-resmas), leer
[GLOSARIO.md](GLOSARIO.md) antes de la primera ronda y seguirlo durante la
entrevista.
