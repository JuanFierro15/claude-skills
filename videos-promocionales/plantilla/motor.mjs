// Motor de los videos: junta mundos, subtítulos, sonidos y música, y escribe index.html.
// Cada video lleva su copia: así uno viejo se puede volver a armar igual aunque el motor cambie.
import fs from 'node:fs';
import path from 'node:path';

const r = (x) => +x.toFixed(3);
const limpia = (s) => s.normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
const seguro = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const falla = (texto) => { throw new Error(texto); };

// Cuánto tarda cada entrada: el mundo anterior sigue debajo hasta que termina.
const ENTRADAS = { corte: 0, barrido: 0.36, sube: 0.4, cae: 0.42, iris: 0.4, franjas: 0.5 };
const TEXTURAS = ['', 'rayos', 'puntos', 'rayas'], LADOS = ['derecha', 'izquierda'];
const SITIOS = ['arriba', 'medio', 'abajo'], TONOS = ['claro', 'oscuro'];
const MUNDO_MAX = 6; // segundos: más tiempo con el mismo fondo se siente quieto
const LICENCIAS = /^(CC0|MIT|OFL|Pixabay|Propio|CC BY( \d\.\d)?)$/; // ni NC, ni ND, ni SA

const una = (que, valor, lista) => { if (!lista.includes(valor)) falla(`${que}: «${valor}» no está entre ${lista.filter(Boolean).join(', ')}`); };

export function crearVideo({ titulo, dura, carpeta, materiales, estilo = '' }) {
  // Si algo falla a la mitad, que no quede el video anterior listo para exportar.
  for (const f of ['index.html', 'CREDITOS.md']) fs.rmSync(path.join(carpeta, f), { force: true });
  if (!Number.isFinite(dura) || dura <= 0) falla('falta la duración del video (dura), en segundos');
  const leer = (nombre) => JSON.parse(fs.readFileSync(path.join(materiales, nombre), 'utf8'));
  const SONIDOS = leer('sonidos.json'), CREDITOS = leer('creditos.json');
  const mundos = [], subs = [], golpes = [], audios = [], encima = [], js = [], usados = new Set(), turno = {};

  // Todo instante va dentro del video; «hasta» también puede ser el final.
  const instante = (que, t) => { if (!Number.isFinite(t) || t < 0 || t >= dura) falla(`${que}: el segundo ${t} no está dentro del video (0 a ${dura})`); return t; };
  const tramo = (que, de, a) => { instante(que, de); if (!Number.isFinite(a) || a <= de || a > dura) falla(`${que}: no puede ir de ${de} a ${a} en un video de ${dura} s`); };

  // Copia un material al video. Exige su licencia: una entrada vale para ese archivo o, si termina en /, para la carpeta.
  function material(ruta) {
    const credito = CREDITOS.filter((c) => c.ruta === ruta || (c.ruta.endsWith('/') && ruta.startsWith(c.ruta)))
      .sort((a, b) => b.ruta.length - a.ruta.length)[0] ?? falla(`«${ruta}» no tiene licencia en creditos.json`);
    if (!LICENCIAS.test(credito.licencia)) falla(`«${ruta}»: la licencia «${credito.licencia}» no sirve para un video comercial`);
    const origen = path.join(materiales, ruta), destino = path.join(carpeta, 'assets', ruta);
    if (!fs.existsSync(origen)) falla(`no existe el material «${ruta}»`);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.copyFileSync(origen, destino);
    usados.add(credito);
    return `assets/${ruta}`;
  }

  return {
    emoji: (nombre) => `<img class="emoji" src="${material(`emoji/${nombre}.png`)}" alt="">`,

    // La voz manda el tiempo. «frases» es tiempos.json. Devuelve I (inicio de una frase), X (su fin) y W (segundo de una palabra).
    voz(frases, pausas, inicio = 0) {
      if (pausas.length !== frases.length) falla(`hay ${frases.length} frases y ${pausas.length} pausas`);
      let t = inicio;
      const f = frases.map((x, i) => {
        const ini = t + pausas[i]; t = ini + x.dura; tramo(`frase ${x.nombre}`, ini, t);
        audios.push(`<audio id="voz-${x.nombre}" src="assets/voz/${x.nombre}.wav" data-start="${r(ini)}" data-duration="${x.dura}" data-volume="1" data-track-index="10"></audio>`);
        return { ...x, ini, fin: t };
      });
      const de = (n) => f[n - 1] ?? falla(`no hay frase ${n}`);
      return {
        I: (n) => de(n).ini,
        X: (n) => de(n).fin,
        // Primero la palabra exacta; si no está, la que empieza así.
        W(n, k) {
          const p = de(n).palabras, b = typeof k === 'string' && limpia(k);
          const una = b === false ? p[k] : p.find((x) => limpia(x[0]) === b) ?? p.find((x) => limpia(x[0]).startsWith(b));
          return de(n).ini + (una ?? falla(`frase ${n}: no está «${k}»`))[1];
        },
      };
    },

    // Un mundo es una escena a pantalla completa con su propio fondo. Dura hasta que entra el siguiente.
    // «desde» es para barrido y franjas; «x» y «y», el centro de iris.
    mundo(id, { de, fondo, textura = '', entra = 'corte', desde = 'derecha', x = 540, y = 760, html = '' }) {
      const que = `mundo «${id}»`;
      instante(que, de); una(que, entra, Object.keys(ENTRADAS)); una(que, textura, TEXTURAS); una(que, desde, LADOS);
      if (mundos.some((m) => m.id === id)) falla(`${que}: está repetido`);
      if (!mundos.length && de !== 0) falla('el primer mundo empieza en 0: el primer cuadro es la portada');
      if (mundos.length && de <= mundos.at(-1).de) falla(`${que}: no empieza después del anterior`);
      mundos.push({ id, de, fondo, textura, entra, desde, x, y, html });
    },

    // Un renglón. *PALABRA va resaltada y *DOS_PALABRAS van juntas en la misma marca.
    // «tiempos» trae el segundo de cada palabra, para seguir la voz.
    subtitulo(texto, { de, a, tiempos, sitio = 'arriba', tono = 'claro' }) {
      const que = `«${texto}»`, palabras = texto.trim().split(/\s+/);
      tramo(que, de, a); una(que, sitio, SITIOS); una(que, tono, TONOS);
      const minimo = Math.max(0.5, 0.2 * palabras.length);
      if (a - de < minimo - 0.03) falla(`${que}: ${r(a - de)} s no alcanzan para leerlo (mínimo ${r(minimo)})`);
      if (tiempos && tiempos.length !== palabras.length) falla(`${que}: ${palabras.length} palabras y ${tiempos.length} tiempos`);
      tiempos?.forEach((t) => instante(que, t));
      if (subs.some((s) => s.sitio === sitio && de < s.a && a > s.de)) falla(`${que} se monta sobre otro subtítulo`);
      subs.push({ palabras, de, a, tiempos, sitio, tono });
    },

    // El golpe del sonido cae en el segundo «en». Con una familia («carta»), se turnan sus tomas.
    // Si no cabe antes del comienzo del video, se recorta; no se corre.
    sonar(nombre, en, volumen = 0.5) {
      instante(`sonido «${nombre}»`, en);
      const tomas = SONIDOS[nombre] ? [nombre] : Object.keys(SONIDOS).filter((k) => k.replace(/-\d+$/, '') === nombre);
      if (!tomas.length) falla(`no existe el sonido «${nombre}»`);
      turno[nombre] = (turno[nombre] ?? -1) + 1;
      const toma = tomas[turno[nombre] % tomas.length], s = SONIDOS[toma];
      const salto = Math.max(0, s.golpe - en), inicio = Math.max(0, en - s.golpe);
      golpes.push({ src: material(`sonidos/${toma}.wav`), inicio, salto, largo: Math.min(s.dura - salto, dura - inicio), volumen });
    },

    // «desde» es el segundo del tema. «niveles» sube o baja el volumen: [[segundo del video, volumen], ...].
    musica(archivo, { desde = 0, de = 0, a = dura, volumen = 0.2, niveles, sale = 0.6 }) {
      tramo(`música «${archivo}»`, de, a);
      niveles?.forEach(([t]) => { if (!(t >= de && t <= a)) falla(`música «${archivo}»: el nivel del segundo ${t} queda por fuera`); });
      const curva = niveles ? ` data-automation='${JSON.stringify({ version: 1, lanes: [{ target: 'volume', points: niveles.map(([t, n]) => ({ t: r(t - de), v: n })) }] })}'` : '';
      const n = audios.length;
      audios.push(`<audio id="musica-${n}" src="${material(`musica/${archivo}`)}" data-start="${r(de)}" data-duration="${r(a - de)}" data-media-start="${r(desde)}" data-volume="${volumen}" data-fade-in="0.03" data-fade-out="${sale}" data-track-index="${20 + (n % 2)}"${curva}></audio>`);
    },

    // Código de la línea de tiempo, con las funciones de efectos.js.
    anima: (codigo) => { js.push(codigo); },
    // HTML por encima de todos los mundos.
    encima: (pieza) => { encima.push(pieza); },

    escribir() {
      if (!mundos.length) falla('el video no tiene mundos');
      const capas = mundos.map((m, i) => {
        const sig = mundos[i + 1], largo = (sig?.de ?? dura) - m.de;
        if (largo > MUNDO_MAX) falla(`mundo «${m.id}»: ${r(largo)} s con el mismo fondo (máximo ${MUNDO_MAX}); pártelo en dos`);
        const fin = sig ? Math.min(dura, sig.de + ENTRADAS[sig.entra]) : dura;
        const franjas = m.entra === 'franjas' ? '<i class="franja"></i>'.repeat(3) : '';
        const textura = m.textura ? `<div class="textura ${m.textura}"></div>` : '';
        return `<div id="${m.id}" class="clip mundo" data-start="${r(m.de)}" data-duration="${r(fin - m.de)}" data-track-index="1" style="z-index:${i + 1}">${franjas}<div class="dentro" style="background:${seguro(m.fondo)}">${textura}${m.html}</div></div>`;
      });
      const mueve = mundos.map((m, i) => {
        const args = [`#${m.id}`, i ? `#${mundos[i - 1].id}` : null, m.entra, r(m.de), m.desde, m.x, m.y].map((x) => JSON.stringify(x));
        const largo = Math.min(dura, (mundos[i + 1]?.de ?? dura) + 0.5) - m.de;
        return `entra(${args});${m.textura ? `textura("#${m.id}","${m.textura}",${r(m.de)},${r(largo)});` : ''}`;
      });
      const renglones = subs.map((s, i) => {
        const palabras = s.palabras.map((p) => (p.startsWith('*') ? `<b>${seguro(p.slice(1)).replaceAll('_', '&nbsp;')}</b>` : `<span>${seguro(p)}</span>`));
        const larga = Math.max(...s.palabras.map((p) => p.replace(/^\*/, '').length)); // una palabra larga achica el renglón
        return `<div id="sub${i}" class="clip sub sub-${s.sitio} sub-${s.tono}" data-start="${r(s.de)}" data-duration="${r(s.a - s.de)}" data-track-index="3"><div class="renglon"${larga > 11 ? ` style="font-size:${Math.floor((78 * 11) / larga)}px"` : ''}>${palabras.join(' ')}</div></div>`;
      });
      const lee = subs.map((s, i) => `renglon("#sub${i}",${r(s.de)},${r(s.a)},${JSON.stringify(s.tiempos?.map(r) ?? null)});`);
      const libre = [];
      const sonidos = [...golpes].sort((a, b) => a.inicio - b.inicio).map((g, i) => {
        let c = libre.findIndex((f) => f <= g.inicio); if (c < 0) c = libre.length;
        libre[c] = g.inicio + g.largo;
        return `<audio id="son${i}" src="${g.src}" data-start="${r(g.inicio)}" data-duration="${r(g.largo)}" data-media-start="${r(g.salto)}" data-volume="${g.volumen}" data-track-index="${30 + c}"></audio>`;
      });
      const propio = (nombre) => fs.readFileSync(new URL(nombre, import.meta.url), 'utf8');
      const pagina = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>${seguro(titulo)}</title>
<!-- Lo escribe video.mjs: los cambios se hacen allá. -->
<script src="assets/gsap.min.js"></script>
<style>
${propio('./estilo.css')}
${estilo}</style></head><body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${dura}" data-width="1080" data-height="1920">
${capas.join('\n')}
<div id="encima">${encima.join('\n')}</div>
${renglones.join('\n')}
${audios.join('\n')}
${sonidos.join('\n')}
</div>
<script>
${propio('./efectos.js')}
${mueve.join('\n')}
${js.join('\n')}
${lee.join('\n')}
window.__timelines=window.__timelines||{};window.__timelines["main"]=tl;
</script></body></html>
`;
      const faltan = [...new Set(pagina.match(/(?<=["'(])assets\/[^"')]+/g))].filter((a) => !fs.existsSync(path.join(carpeta, a)));
      if (faltan.length) falla(`faltan archivos: ${faltan.join(', ')}`);
      const lista = [...usados].map((c) => ({ ...c, obligatorio: c.licencia.startsWith('CC BY') }));
      fs.writeFileSync(path.join(carpeta, 'CREDITOS.md'), `# Créditos de «${titulo}»\n\n${lista.map((c) => `- ${c.obligatorio ? '**Obligatorio al publicar:** ' : ''}${c.texto} (${c.licencia}) ${c.enlace}`).join('\n')}\n`);
      fs.writeFileSync(path.join(carpeta, 'index.html'), pagina);
      return { dura, mundos: mundos.length, subtitulos: subs.length, sonidos: golpes.length, obligatorios: lista.filter((c) => c.obligatorio).map((c) => c.texto) };
    },
  };
}
