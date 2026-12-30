# Videos promocionales: de dónde salió cada regla

Se lee al cambiar una regla, no al usar la skill.

## Línea base (30-12-2026)

Medido con `scripts/revisar.mjs`. «Propio» es el segundo promocional de un producto de
Pharos, que Juan aprobó; «muestra», el primero hecho con este motor.

| | Referencia que le gustó a Juan | Propio | Muestra |
|---|---|---|---|
| Duración | 150 s | 41 s | 17,5 s |
| Racha quieta más larga | 1,1 s | 2,1 s, en el cierre | 0,3 s |
| Volumen | −14,3 LUFS | −16,4 LUFS | −14,6 LUFS |
| Fondos | cambia cada 2 a 5 s | uno solo en 33 s | 9 |
| Sonidos distintos | no se contó | 6 | más de 20 |

Falta saber si la muestra le gusta a Juan y si un video con este ritmo atrae más
clientes: hoy no hay ninguna medida de eso.

## Reglas

- **Skill propia en vez de comprar una** (decisión de Juan, 30-12-2026).
- **Un mundo por idea y un cierre que se mueve:** de comparar el propio con la
  referencia, en la tabla de arriba.
- **Zona segura:** en el propio, el aviso de datos inventados, el botón de una escena y
  parte del precio quedaban debajo de los botones de TikTok, Reels o Shorts.
- **El renglón se ve completo desde el comienzo:** en el propio, cada palabra aparecía
  al decirse y las primeras quedaban sueltas y descentradas.
- **Límite de quieto, 1,5 s, y de volumen, −16 a −13 LUFS:** entre lo que da la
  referencia y lo que dio el propio. El pico, −1 dB, es el usual para redes.
- **Licencia obligatoria por material:** un video se aprobó con dos modelos 3D CC BY sin
  su crédito, y se supo después.
- **El motor se copia a cada video:** para que uno viejo se rearme igual.
- **Máximo 6 s por mundo, en el motor:** un fondo que gira engaña a la medición de rachas
  quietas. Lo encontró el ataque al diseño, igual que las licencias NC, los archivos que
  faltan, los tiempos fuera del video y el `index.html` viejo que quedaba al fallar.
- **La lista de frases, de corrido:** sueltas, tres sonaban a pregunta.
- **Los materiales no van en el repositorio:** pesan, y cada uno tiene su licencia.

## Descartado

- **Programas de edición y servicios pagos:** no hicieron falta. Con HyperFrames y
  ffmpeg, un video de 17 s se exporta en menos de un minuto.
- **Buscar todo en Openverse:** el tope diario cortó la búsqueda a mitad de camino.
