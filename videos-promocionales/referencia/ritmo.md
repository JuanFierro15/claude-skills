# Ritmo: cómo se cuenta y qué lo hace dinámico

Anexo de [../SKILL.md](../SKILL.md). El estilo es el del video que Juan aprobó; los
números salen de medirlo a él y a su referencia ([../HISTORIAL.md](../HISTORIAL.md)).

## El estilo

**Profesional: el producto real es el protagonista.** Paleta sobria (noche azulada, crema
y un color de la marca), movimientos de cámara suaves y una sola letra, en frases normales.

- **No va:** personajes ni emojis en grande, colores planos chillones, rayos o puntos que
  giran, confeti, rebotes, temblores ni textos en mayúscula sostenida. Parece un video
  para niños y no vende.
- **Tampoco soso:** un celular bonito girando en cámara lenta no dice nada. Si una escena
  no explica algo, sobra.

## La historia

De 15 a 45 segundos. Una idea por video.

| Parte | Cuánto | Qué hace |
|---|---|---|
| Gancho | 0 a 3 s | Una pregunta o una situación que la persona reconoce, ya en pantalla en el primer cuadro. Sin logo ni saludo |
| Lo que le cuesta | 2 a 4 s | El mismo problema visto desde arriba, en 3D: aquí se entiende por qué importa |
| Así se usa | 10 a 15 s | El producto en el celular, de principio a fin: alguien toca, algo pasa. Lo que hace el cliente y lo que hace el negocio |
| Lo que gana | 5 a 10 s | El premio, o los datos que el dueño ve, uno por uno |
| Se resuelve | 3 a 4 s | La misma escena 3D del problema, ahora al revés: lo que se apagó se enciende |
| Cierre | 5 a 9 s | Nombre, precio si va, un solo pedido y el producto moviéndose despacio |

Se habla como el cliente, no como folleto: frases de hasta 8 palabras por pantalla.

## Las siete reglas

1. **El 3D explica, no adorna.** Muestra lo que la cámara no puede grabar: los clientes que
   dejan de volver, el camino de un pedido, el dinero que se pierde. Se elige una imagen
   que sirva para el problema y para la solución, y se repite cambiada.
2. **El celular se usa.** Un dedo toca, algo se escribe, la pantalla cambia. Nunca una
   captura quieta más de 2 s.
3. **La cámara va a lo que se nombra.** Cuando la voz o el texto dicen un dato, se acerca a
   ese dato (`va` con `scale`), lo enmarca (`foco`) o le pone nombre (`etiqueta`). En la
   palabra, no después.
4. **Cambia de fondo por capítulo.** Oscuro para el problema, claro para el uso, oscuro para
   el premio. Dentro de un capítulo el fondo puede seguir hasta 12 s si algo nuevo entra a
   cada rato.
5. **Cada corte tiene una causa.** El celular se acerca hasta llenar la pantalla, o el botón
   que se toca se abre y deja ver la ciudad (`cierra`). El corte seco queda para el pulso.
6. **Un sonido por acción, discreto y distinto.** Se usan familias (`carta`, `gota`), que
   turnan sus tomas. El silencio de la música antes de la solución hace que esta pegue.
7. **El cierre también se mueve.** Es donde más se congela un video: el producto gira
   despacio, una luz recorre el fondo y el botón late una vez.

## Recetas

| Para | Cómo |
|---|---|
| Algo que se pierde o se acumula | Objetos reales en 3D que caen sobre un montón (tarjetas, papeles, facturas) y la cámara que sube |
| Clientes que se van y vuelven | El barrio de `escena3d.mjs`: caminos que se apagan y después se encienden |
| Varios negocios | Sus pantallas como edificios de la misma ciudad, y la cámara de uno a otro en cada palabra |
| Presentar el celular | Entra desde abajo girado y se endereza: `de` con `rotationY` y `expo.out`, después `va` lento |
| Dos personas | Dos aparatos: uno muestra y el otro lee. Después la cámara se queda con el que actúa |
| Un dato del panel | `va` hasta el doble de tamaño, `foco` en la cifra y `etiqueta` con el nombre completo |
| Un toque que tiene efecto | `toca`, clic y `cierra` desde el botón hacia la escena 3D |
| Precio | `asienta` en la palabra que lo dice, con un golpe suave |

Entradas de un mundo: `corte`, `barrido`, `sube`, `iris` y `cierra`.

## La escena 3D

- Un objeto protagonista por escena, y lo demás más oscuro. Una luz cálida donde se mira y
  una fría de borde.
- Materiales mates y niebla del color del fondo: los bordes de la ciudad no se ven. El
  resplandor, poco y solo en lo más brillante.
- Los movimientos de cámara van de un punto a otro con entrada y salida suaves, y en 2 a 4 s.
- Un texto encima de la escena lleva detrás un `velo`.
- Se exporta un borrador de la escena sola antes de armar el video: es lo que más se corrige.

## Qué no hacer

- Más de dos cosas moviéndose a la vez con un texto nuevo por leer.
- Un texto que se ve menos de 0,5 s más 0,3 s por palabra. El motor solo frena lo que de
  ninguna forma se alcanza a leer (0,2 s por palabra).
- Una etiqueta o un acercamiento que tape el dato, el código o el subtítulo.
- Subtítulos de tres renglones.
- Alargar para que quepa todo: lo que no cabe es otro video.
