# Diseño: direcciones, fotos, portada y revisión

El método es el de `impeccable` (`reference/new-work.md`). Aquí va solo lo
propio de los sitios de clientes.

## Antes de dibujar

1. `impeccable init` con las respuestas del brief: escribe `PRODUCT.md`. Las
   preguntas que ya contestó el paso 1 no se repiten.
2. Buscar las fichas del mismo rubro, también las que están en un PR abierto, con
   los comandos del README de `portafolio-sitios`.
3. Mirar `portafolio-sitios/ideas/`: hay direcciones completas sin usar. Una idea
   que sirva se adapta y cuenta como una de las candidatas.
4. Escribir en una línea cada una: a quién le habla la página, qué tiene que
   creer y qué debe hacer.

## Direcciones

- **Fotografía por defecto y acabado de alto nivel.** La ilustración plana se
  propone solo si el cliente la pidió.
- Cada dirección es una página de verdad: letra, fotos, precios y horario del
  cliente, con captura de la portada y de la página completa a 1440 y 390 px. Un
  boceto dibujado hace elegir algo distinto de lo que se va a entregar.
- Se presentan con: una línea por dirección, la recomendada y por qué, el costo o
  el riesgo de cada una, qué fotos hay que conseguir y qué va a cambiar al
  construirla.
- Se muestran también las que `impeccable` descartó, con su imagen: en un piloto
  ganó una de esas.
- **Quién elige:** con un cliente, Juan y Miguel escogen 2 y el cliente elige
  entre esas 2. En un sitio de muestra eligen ellos.
- Se comprueba antes de enviarlas que ninguna se desborde a 390, 768 y 1440 px.
- **Al elegir,** se repite la búsqueda de fichas del rubro (otro cliente pudo elegir
  mientras tanto) y la ficha "en diseño" se fusiona en `portafolio-sitios` antes de
  construir. Las que no se eligieron y valen la pena pasan a `ideas/`.

## Fotos

Orden: las del cliente, después un banco gratuito, después generadas.

- **Del cliente:** con el permiso de quienes salen; de menores, el de sus papás.
- **De banco:** se lee la licencia de cada una y se anotan su página y su autoría.
  No se usa la foto de un negocio que existe como si fuera el local del cliente.
- **Generadas:** solo ambientes, texturas y fondos. Las genera Juan o Miguel en la
  app de Gemini con los prompts que escribe el orquestador, porque no hay
  generador propio. Así salieron bien:
  - un solo archivo de prompts con una tabla: nombre del archivo, para qué,
    proporción, ancho mínimo y qué imagen se adjunta;
  - todas en la misma conversación, y desde la segunda se adjunta la primera
    terminada, para que parezcan del mismo lugar;
  - cada prompt dice dónde queda el espacio libre para el texto y qué no puede
    salir (personas, letras, marcas);
  - antes de escribirlo se mide dónde caen los textos en la pantalla;
  - para una pieza con fondo transparente se pide sobre magenta plano y el fondo
    se quita después: la app no entrega transparencia;
  - se revisan con zoom, buscando letras, marcas y manos.
- El trabajo sigue con fotos provisionales mientras llegan las finales.
- Todo aviso sobre una foto lleva fondo propio: sobre una textura no se lee.

## Portada y sistema visual

- La construye el orquestador: `tokens.css`, fuentes, componentes base, la primera
  pantalla y el contrato de la dirección en `.impeccable/surfaces/`.
- Revisar a 320×640, 360×640, 390×844, 844×390, 768×1024, 1024×768, 1366×768 y
  1440×900, y con la letra del navegador al doble. A 360×640 se tienen que ver el `h1`, el botón y el aviso de muestra, si lo lleva.
- El contraste de un texto sobre una foto se mide con los píxeles que tiene
  detrás: la revisión automática no lo ve.
- Las letras del sitio se cargan desde el sitio. El CI corre en Linux, con otra
  letra de respaldo, y ahí puede desbordarse lo que en Windows cabe.
- El orquestador reemplaza los íconos y la imagen al compartir (1200×630), que el
  bloque `datos` dejó provisionales, por los finales.

## Revisión de diseño

Una sesión limpia, de un modelo distinto del que construyó, sin los resultados
de los bloques. Solo lectura, salvo su carpeta de capturas. El encargo dice:

1. **Contexto:** quién ve la página y qué debe lograr; `PRODUCT.md`, el contrato de
   la dirección y las referencias `critique` y `audit` de `impeccable`.
2. **Cómo mirarla:** `dist/` ya compilado; la primera pantalla a 360×640, 390×844,
   768×1024, 1366×768, 1440×900 y 1920×1080, y la página completa por partes y a
   tamaño real, no reducida. También el cursor, el foco, la pieza propia con otras
   opciones, la 404 y una página legal.
3. **Qué evaluar:** primera impresión, fidelidad al contrato, jerarquía y aire,
   letras, fotos y sus recortes, textos, el camino a la acción principal y si la
   404 y lo legal parecen del mismo sitio.
4. **Qué no es un hallazgo:** otra dirección, otra paleta u otras letras, y las
   decisiones del cliente. Se le dan escritas: un revisor que no las conocía
   propuso deshacer dos.
5. **Respuesta:** una frase, una nota de 0 a 10 para celular y otra para
   computador, máximo 15 hallazgos con gravedad, lugar, por qué daña y arreglo
   concreto, y lo que no hay que tocar.

El orquestador comprueba cada hallazgo en la página. Una captura de página
completa no carga las imágenes diferidas y puede hacer ver un falso error: antes
se baja hasta el final y se espera cada imagen.
