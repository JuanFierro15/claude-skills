# Glosario del proyecto

El `GLOSARIO.md` de la raíz del repositorio del proyecto reúne los términos
propios de su dominio, para que Juan, sus compañeros y los agentes llamen
igual a lo mismo, y para que los nombres del código salgan de ahí. Se versiona
con el proyecto.

## Durante la entrevista

- Si Juan usa un término distinto al del glosario, decirlo en el momento: "El
  glosario define 'reserva' como X, pero parece que hablas de Y. ¿Cuál es?"
- Si un término es vago o tiene dos sentidos, proponer uno preciso: "¿'Usuario'
  es el organizador o el invitado? Son cosas distintas."
- Cada término resuelto se anota en el momento, con el formato de abajo, en
  la lista de términos que va en el resumen de la entrevista.
- Cuando Juan confirma, los términos pasan a una sección "Glosario" del
  `PLAN.md` de la etapa, y el `GLOSARIO.md` del repositorio se actualiza en el
  primer PR de la etapa, como cualquier otro cambio. Si no existe, ese PR lo
  crea. Mientras ese PR no esté en `main`, la `tarea.md` de cada bloque copia
  los términos que usa.
- Sin etapa, los términos quedan en el resumen y Juan decide si entran al
  glosario.

## Formato

```md
# Glosario de <proyecto>

<Una o dos frases: de qué trata el proyecto.>

## <Grupo, solo si hace falta>

**Reserva**:
<Qué es, en una o dos frases.>
_Evitar_: apartado, cupo

**Invitado**:
Persona que recibe una **Reserva** para un **Evento**.
_Evitar_: asistente, usuario
```

- Una palabra por concepto: si hay varias, se elige la mejor y las otras van
  en _Evitar_.
- Una o dos frases por término: qué es, no qué hace.
- Dentro de una definición, los otros términos del glosario van en negrita.
- Solo lo propio del proyecto. Lo general de programación (caché, sesión,
  error) queda fuera aunque el proyecto lo use mucho.
- Solo el significado: las tablas, funciones y rutas viven en el código.
- Subtítulos solo cuando aparecen grupos naturales.
