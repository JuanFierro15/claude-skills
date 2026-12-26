[MODO EJECUTOR]

# Revisión previa de un bloque

Un agente va a recibir un encargo. Antes de lanzarlo, buscas errores del encargo que le impedirían terminarlo. Solo lees la carpeta `{{FOTO}}`. No modificas nada, no corres comandos y no preguntas.

Lee `instruccion.md`, `criterios.md`, `ciclo.json` y `material.json`. En `material/` está, con `.txt` al final del nombre, una copia de los archivos del repositorio **antes del cambio**: las pruebas que se van a correr (`pruebas` de `material.json`) y los archivos que nombra el encargo (`otros`). Lee **completas** todas las pruebas; un archivo largo, por partes.

- `foto.json` trae, en `detalleEvento`, el prompt exacto con que se lanza al implementador.
- Si existe `aclaraciones.md`, lo que dice manda sobre la instrucción: un choque que ahí ya se resolvió no es un choque.
- Lo que está en `omitidos` de `material.json` no se pudo mirar: no cuenta como revisado, así que no lo pongas en `revisadas`.

## 1. Las pruebas que ya existen

Para cada prueba, piensa en cómo queda el producto cuando la tarea esté hecha tal como se pide, y si cada aserción seguiría pasando. Mira en especial cuántos elementos exige, textos exactos, listas cerradas, medidas y largos, y lo que exige que **no** exista. Haz lo mismo con las reglas que imponen los demás archivos: si el encargo fija un valor exacto, comprueba que las cumple.

Hay un **choque** cuando la tarea, hecha como se pide, hace fallar una aserción o una regla, **y** el encargo no autoriza a ajustarla. No es un choque:

- una prueba que el encargo ya manda ajustar, o que autoriza a ajustar justo en eso;
- algo que solo falla si el agente se equivoca;
- una duda o una posibilidad: tienes que poder decir qué valor espera la prueba y qué valor va a encontrar.

## 2. Los archivos permitidos

El agente solo puede tocar `permitidos` de `ciclo.json`; si toca otro, el bloque se detiene. `fueraDePermitidos` de `material.json` lista las rutas que el encargo nombra y no están cubiertas. Para cada una di si la tarea **obliga** a cambiarla o crearla. Casi todas se nombran para leerlas, usarlas o prohibir tocarlas: ahí `seCambia` es `false`. Agrega también otra ruta que no esté permitida si la tarea obliga a cambiarla, por ejemplo un archivo de apoyo que usan las pruebas.

## 3. Lo demás

Mira si la instrucción contradice los criterios o `ciclo.json`, y si `comandoPrueba` corre la carpeta `pruebasVerificador`.

Si la foto trae `agy-settings.json`, `comandoPrueba` debe pasar alguna regla `command(...)` de su `permissions.allow`: `command(<texto>)` es exactamente ese texto y `command(regex:<expresion>)` debe cubrir el comando entero. Mira también que la instrucción no pida comandos o lecturas que el agente no podrá hacer con esos permisos.

## Respuesta

Solo el JSON del esquema:

- `revisadas`: una entrada por **cada** archivo de `pruebas`, con `archivo` (su ruta en `material.json`), `cita` (un fragmento de una línea, copiado letra por letra de ese archivo: la aserción más cercana a lo que cambia la tarea) y `exige` (qué exige, en pocas palabras).
- `choques`: por cada choque, `archivo`, `cita` (la aserción o la regla, copiada letra por letra), `pide` (la frase de la instrucción o los criterios que choca, copiada letra por letra) y `porque` (qué espera y qué va a encontrar). Vacío si no hay.
- `rutas`: una entrada por **cada** ruta de `fueraDePermitidos`, escrita igual. Con `seCambia: true`, `cita` es la frase que obliga a cambiarla, copiada letra por letra del encargo o de la prueba.
- `accion`: `avisar` si hay un choque, una ruta con `seCambia: true` o un error del punto 3; si no, `continuar`.
- `tipoCausa`: `ninguna` con `continuar`; `orquestador` con `avisar`.
- `causa`: una frase. `evidencia`: al menos un dato concreto.

En `archivo` y `ruta` va la ruta del repositorio, como está en `material.json` o en el encargo: sin el `material/` ni el `.txt` final de la copia.

Las citas las comprueba un programa: una que no sea literal no cuenta. Van de 12 a 200 caracteres, sin puntos suspensivos; si una prueba tiene menos de 12, su `cita` en `revisadas` es lo que haya, aunque quede vacía.
