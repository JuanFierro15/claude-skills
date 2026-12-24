---
name: sitios-cliente
description: "Usar al empezar, retomar o publicar el sitio o la landing de un cliente de Pharos Dev (o un sitio de muestra) creado desde `plantilla-sitios`: lleva el trabajo del brief a la demo publicada, dice qué avanza en paralelo, trae los bloques del ciclo ya definidos y la revisión del encargo antes de lanzarlo. No es para diseñar una interfaz suelta (eso es `impeccable`) ni para cambiar la plantilla."
---

# Sitios de clientes

Lleva un sitio desde el brief hasta la demo publicada con lo que se aprendió en
los tres pilotos. Dirige a otras skills y no repite sus reglas:

- `impeccable`: el diseño (`PRODUCT.md`, direcciones, revisión, `DESIGN.md`).
- `ciclo-verificado`: cada bloque delegado, el par de modelos y la revisión del PR.
- `planificacion-por-etapas`: dónde va cada archivo.

Si el `CLAUDE.md`, el proyecto o Juan dicen otra cosa, mandan ellos.

Anexos, que se leen al llegar a ese paso:

- [referencia/diseno.md](referencia/diseno.md): direcciones, fotos, portada y
  revisión de diseño.
- [referencia/bloques.md](referencia/bloques.md): los bloques, sus criterios y
  la revisión del encargo. **Se lee antes de lanzar cualquier ciclo.**
- [referencia/demo.md](referencia/demo.md): publicar la demo y comprobarla.
- [HISTORIAL.md](HISTORIAL.md): de dónde salió cada regla, con sus mediciones.
  Se lee al cambiar una regla.

## Los repositorios

Viven juntos en una carpeta `sitios/`:

| Carpeta | Para qué |
|---|---|
| `plantilla-sitios/` | De ahí sale cada sitio. Su `README.md` dice qué cambia cada cliente y cómo quitar el formulario |
| `portafolio-sitios/` | Las preguntas del brief, una ficha por sitio e ideas de diseño sin usar |
| `planificacion/` | Una etapa por cliente, con su plan, bloques, notas y reporte |
| `<cliente>/` | El repositorio privado del sitio |

## El orden

Lo que más demora un sitio es esperar: al cliente, a la elección del diseño y a
los bloques en fila. Por eso el paso 3 corre mientras se elige la dirección.

| Paso | Qué | Quién | Puede ir a la vez que |
|---|---|---|---|
| 1 | Brief completo y plan | orquestador | |
| 2 | Repositorio | orquestador | |
| 3 | Bloque de datos y buscadores | ciclo | paso 4 |
| 4 | Direcciones y elección | orquestador; elige el cliente | paso 3 |
| 5 | Portada y sistema visual | orquestador | |
| 6 | Secciones y pieza propia | ciclo | entre ellas, cada una en su worktree |
| 7 | Revisión de diseño y arreglos | otro modelo revisa | |
| 8 | Demo | orquestador; Juan inicia sesión | |
| 9 | Cierre y medición | orquestador | |

### 1. Brief completo y plan

- El brief sale de `portafolio-sitios/brief/preguntas.md`: el formulario y la
  llamada. No se empieza a diseñar sin el contacto principal del negocio.
- **Estas respuestas tienen que estar antes del paso 4.** Las que falten se
  preguntan juntas, en una sola ronda y con respuesta recomendada:
  1. ¿Fotografía o ilustración? ¿Hay fotos propias y sirven?
  2. ¿Lleva formulario o basta WhatsApp?
  3. ¿Cobra o vende a distancia (anticipos, transferencias, envíos)? Decide si
     va la política de reembolso.
  4. ¿Para quién es la página y qué tiene que creer en los primeros segundos?
  5. Lo que dijo que le gusta, ¿se quiere mostrar o solo que se sienta?
  6. ¿Quién aprueba el diseño y cuándo puede responder?
- Lo que el cliente no tenga (reseñas, cifras, fotos de su equipo) no se
  inventa: se consigue o se deja por fuera.
- El plan es corto: qué lleva la página, qué bloques de la tabla de
  [bloques.md](referencia/bloques.md) usa, los PR y lo que falta conseguir.

### 2. Repositorio

1. Mirar las issues y los PR abiertos de `plantilla-sitios`: lo que ya está
   arreglado ahí no se arregla otra vez en el sitio.
2. Crearlo y clonarlo en `sitios/`, como dice el README de la plantilla
   (`gh repo create <cliente> --private --template ...`), y correr `npm ci`.
3. `codegraph init` en la raíz. `.impeccable/review/` y las capturas de trabajo
   van en `.git/info/exclude`. Nunca `git add -A`: en un piloto metió 25
   capturas en un commit.
4. En un sitio de muestra, `SITIO_DE_MUESTRA` en `true`. En el de un cliente
   queda en `false`.
5. Si el repositorio es nuevo para el tablero, se agrega a `tablero.json`.

### 3. Datos y buscadores

El bloque `datos` de [bloques.md](referencia/bloques.md). No depende del diseño:
se lanza apenas exista el repositorio. Si el sitio no lleva formulario, se quita
en este mismo PR con la receta del README de la plantilla.

### 4. Direcciones y elección

[diseno.md](referencia/diseno.md), "Direcciones". Lo que no se negocia: se
muestran **con fotos y acabado casi final**, nunca como dibujo plano, y se dice
qué va a cambiar al construirlas. Al elegir se abre la ficha del portafolio,
antes de construir.

### 5. Portada y sistema visual

La construye el orquestador, no el ciclo: colores, letras, componentes base y la
primera pantalla. **El cliente ve la portada construida antes de lanzar las
secciones.** Cambiar de dirección después cuesta la portada, la ficha y los
encargos.

### 6. Secciones y pieza propia

Los bloques `secciones` y `pieza` de [bloques.md](referencia/bloques.md). El
orquestador escribe la composición en la tarea: el ciclo cumple el contrato,
pero no compone. Antes de lanzar cada uno se hace la
[revisión del encargo](referencia/bloques.md#revisión-del-encargo).

### 7. Revisión de diseño y arreglos

[diseno.md](referencia/diseno.md), "Revisión de diseño". Una sola ronda, con la
página completa. El orquestador hace los arreglos chicos directamente.

### 8. Demo

[demo.md](referencia/demo.md). La demo se puede publicar desde el paso 5 para
que el cliente vea el avance: cada fusión a `main` la actualiza.

### 9. Cierre y medición

- `DESIGN.md` con `impeccable document`, la ficha al día y el reporte.
- Las medidas de abajo.
- Lo que hubo que cambiar de la plantilla va como issue de `plantilla-sitios`,
  no solo en las notas.

## Qué se revisa a fondo y qué más ligero

El tiempo de verificación va a lo que le puede costar algo al cliente. El PR se
revisa completo siempre.

| | A fondo | Más ligero |
|---|---|---|
| Qué | formulario, servidor, consentimientos, textos legales, precios, horario, enlaces y mensajes de WhatsApp, cualquier cálculo | secciones que solo muestran textos y fotos |
| Verificador | effort del bloque normal | `medium` |
| Tamaños de pantalla | los que pida el criterio, con sus límites | 360, 768 y 1440 px, y el celular acostado (844×390) |
| Capturas a más tamaños | | las hace la revisión de diseño, una sola vez |

- **Lo ligero no salta reglas del verificador:** sigue quitando cada rama nueva
  para ver si una prueba lo nota. Se ahorra porque una sección ligera **no trae
  lógica**: los cálculos y los formatos van en `src/lib/`, en el bloque `datos` o
  en `pieza`. Si una sección necesita un cálculo, va a fondo.
- El effort de quien implementa no se baja.
- En un sitio de muestra, un detalle visual que casi no se nota se resuelve sin
  consultarlo o se deja pasar. Eso no aplica al código, a los datos ni a los
  textos legales.

## Reglas de todos los sitios

- **Nada inventado:** ni reseñas, cifras, clientes o fotos presentadas como el
  local, el equipo o los trabajos. Una imagen generada o de banco lleva su aviso.
- **Nada que no se pueda cumplir:** "sin fila", "respondemos ya", un puesto en
  Google. Un turno o una reserva quedan apartados cuando el negocio confirma.
- **Cada dato, una sola vez,** en `src/lib/`. Un precio escrito en un componente
  es un error.
- **`h1`:** el servicio principal y la ciudad, en 10 palabras o menos y sin
  metáforas. La frase de marca va debajo, como texto.
- **Marca:** se respetan el logo y los colores del cliente. Rediseñarla es otro
  servicio.
- **Sin parecerse a otro cliente:** en un mismo rubro valen las reglas de fuentes
  y primera pantalla del README de `portafolio-sitios`.
- **Textos legales:** los aprueban el cliente y quien hace la revisión jurídica.
  El orquestador los adapta, pero no decide lo jurídico.

## Del sitio de demo al final

No es parte de la demo. Antes de publicar el sitio de un cliente tienen que
estar: el visto bueno del cliente, los textos legales aprobados y sin marcas
(`npm run build:final` lo exige) y, si lleva formulario, el contrato con el
cliente sobre el tratamiento de los datos. Se sigue `docs/publicar.md` del sitio;
si su copia de la plantilla es anterior a ese archivo, se toma de
`plantilla-sitios`.

**Un segundo sitio en la misma cuenta de hosting espera** a que la plantilla
tenga el control que impide subir el paquete de un cliente en la carpeta de otro
(issue 34 de `plantilla-sitios`).

## Qué se mide

En `notas.md` de la etapa, el mismo día: después no se puede reconstruir.

- Inicio y fin de cada paso, y aparte las esperas (al cliente, por cuota).
- Cada bloque: minutos, correcciones y, si se detuvo, por qué.
- Preguntas que sobraron o faltaron en el brief.
- Qué hubo que cambiar de la plantilla.

En el reporte, una tabla contra la barbería (sección "Línea base" de
[HISTORIAL.md](HISTORIAL.md)). Si una regla de esta skill no ahorró nada o
estorbó, se cambia ahí mismo, con su motivo.
