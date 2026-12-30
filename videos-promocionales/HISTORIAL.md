# Videos promocionales: de dónde salió cada regla

Se lee al cambiar una regla, no al usar la skill.

## Línea base (30-12-2026)

Medido con `scripts/revisar.mjs`. «Propio 2» y «Propio 3» son promocionales de un producto
de Pharos que Juan aprobó.

| | Referencia que le gustó a Juan | Propio 2 | Muestra de colores (rechazada) | Muestra lenta (rechazada) | Propio 3 (el estilo) |
|---|---|---|---|---|---|
| Duración | 150 s | 41 s | 17,5 s | 26 s | 45 s |
| Racha quieta más larga | 1,1 s | 2,1 s, en el cierre | 0,3 s | cumplía | 2,1 s, en el cierre |
| Volumen | −14,3 LUFS | −16,4 LUFS | −14,6 LUFS | −15,8 LUFS | −15,7 LUFS |

Las dos muestras rechazadas cumplían todo lo que se mide: medir no dice si un video es bueno.
Falta saber si un video con este estilo atrae más clientes: hoy no hay ninguna medida.

## Cómo se llegó al estilo (30-12-2026)

1. **Muestra de colores:** personajes 3D, fondos planos con rayos, rebotes y confeti. Juan:
   «muy básico», «como un video para un niño de TikTok». Los sonidos sí le gustaron.
2. **Muestra lenta:** el producto real en cámara lenta, sin voz. «No está mal, pero muy soso.»
   Pidió fijarse en cómo la referencia ofrece el producto.
3. **Propio 3:** de la referencia se tomó la técnica: contar un problema y su solución,
   explicarlo con una ciudad en 3D, usar el celular en pantalla, acercarse a lo que se nombra
   y cambiar de fondo por capítulo. «Súper bien, ese es el estilo que estabas buscando.»

## Reglas

- **Skill propia en vez de comprar una** (decisión de Juan, 30-12-2026).
- **Un cierre que se mueve:** de comparar el propio 2 con la referencia, en la tabla de arriba.
- **Zona segura:** en el propio 2, el aviso de datos inventados, el botón de una escena y
  parte del precio quedaban debajo de los botones de TikTok, Reels o Shorts.
- **El renglón se ve completo desde el comienzo:** en el propio 2, cada palabra aparecía
  al decirse y las primeras quedaban sueltas y descentradas.
- **Límite de quieto, 1,5 s, y de volumen, −16 a −13 LUFS:** entre lo que da la
  referencia y lo que dio el propio 2. La racha que empieza en los últimos 6 s tiene su
  límite, 2,5 s: ahí se lee el teléfono, y los dos videos aprobados tienen 2,1 s. El pico, −1 dB, es el usual para redes.
- **Licencia obligatoria por material:** un video se aprobó con dos modelos 3D CC BY sin
  su crédito, y se supo después.
- **El motor se copia a cada video:** para que uno viejo se rearme igual.
- **Máximo 6 s sin nada nuevo, en el motor:** algo que solo gira o deriva engaña a la
  medición de rachas quietas. Primero fue «6 s con el mismo fondo», pero el video aprobado
  tiene 12 s de fondo claro lleno de acción. Un `hito` dice qué entra para poder buscarlo
  en la hoja. Lo encontró el ataque al diseño, igual que las licencias NC, los archivos que
  faltan, los tiempos fuera del video y el `index.html` viejo que quedaba al fallar.
- **La escena 3D que falla tapa todo de negro:** HyperFrames 0.10.82 exporta igual y sale con
  código 0 aunque la escena lance un error. En negro, `revisar.mjs` la rechaza. Probado con
  una falla al construir y otra al dibujar.
- **Nada de internet en la escena y todo modelo por `material()`:** si no, se salta el
  control de licencias.
- **La lista de frases, de corrido:** sueltas, tres sonaban a pregunta.
- **Los materiales no van en el repositorio:** pesan, y cada uno tiene su licencia.

## Descartado

- **Personajes, texturas, confeti y rebotes en el motor:** se quitaron con el estilo que los
  usaba. Los videos hechos antes llevan su copia y se siguen armando.

- **Programas de edición y servicios pagos:** no hicieron falta. Con HyperFrames y
  ffmpeg, uno de 45 s con 3D se exporta en menos de un minuto.
- **Buscar todo en Openverse:** el tope diario cortó la búsqueda a mitad de camino.
