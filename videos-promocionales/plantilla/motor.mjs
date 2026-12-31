// Motor de los videos: junta mundos, subtítulos, sonidos y música, y escribe index.html.
// Cada video lleva su copia: así uno viejo se puede volver a armar igual aunque el motor cambie.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const r = (x) => +x.toFixed(3);
const limpia = (s) => s.normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
const seguro = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const falla = (texto) => { throw new Error(texto); };

// Cuánto tarda cada entrada: el mundo anterior sigue debajo hasta que termina.
const ENTRADAS = { corte: 0, barrido: 0.36, sube: 0.4, iris: 0.5, cierra: 0.6 };
const LADOS = ['derecha', 'izquierda'];
const SITIOS = ['arriba', 'medio', 'abajo'], TONOS = ['claro', 'oscuro'];
const NOVEDAD_MAX = 6; // segundos: más tiempo sin que entre nada nuevo se siente quieto
const LICENCIAS = /^(CC0|MIT|OFL|Pixabay|Propio|CC BY( \d\.\d)?)$/; // ni NC, ni ND, ni SA

const LARGA = { arriba: 17, medio: 17, abajo: 14 }; // letras de una palabra que caben a lo ancho de un renglón

const una = (que, valor, lista) => { if (!lista.includes(valor)) falla(`${que}: «${valor}» no está entre ${lista.filter(Boolean).join(', ')}`); };

// Dibuja la escena en cada cuadro que pide HyperFrames. Si falla, HyperFrames exporta igual y sale con 0: por eso la falla
// tapa todo de negro con su texto, y así revisar.mjs la rechaza por cuadros negros.
const guion = (datos, tramos) => `{let pinta=null,ult=0;const cae=e=>{console.error(e);pinta=()=>{};const d=document.createElement("div");d.id="fallo";d.style.cssText="position:absolute;inset:0;z-index:999;background:#000;color:#fff;font:36px sans-serif;padding:900px 80px 0";d.textContent="Falló la escena 3D: "+(e?.message??e);document.querySelector("#root").append(d)};
const cuadro=t=>{if(pinta&&${JSON.stringify(tramos)}.some(([a,b])=>t>=a-.1&&t<=b+.1))try{pinta(t)}catch(e){cae(e)}};
window.__hf=window.__hf||{};window.__hf.buildReady=(async()=>{pinta=await window.escena3d(document.querySelector("#escena"),${JSON.stringify(datos).replaceAll('<', '\\u003c')});cuadro(ult)})().catch(cae);
window.addEventListener("hf-seek",e=>{ult=e.detail.time;cuadro(ult)});}`;

export function crearVideo({ titulo, dura, carpeta, materiales, estilo = '' }) {
  // Si algo falla a la mitad, que no quede el video anterior listo para exportar.
  for (const f of ['index.html', 'CREDITOS.md']) fs.rmSync(path.join(carpeta, f), { force: true });
  if (!Number.isFinite(dura) || dura <= 0) falla('falta la duración del video (dura), en segundos');
  const leer = (nombre) => JSON.parse(fs.readFileSync(path.join(materiales, nombre), 'utf8'));
  const SONIDOS = leer('sonidos.json'), CREDITOS = leer('creditos.json');
  const mundos = [], subs = [], golpes = [], audios = [], encima = [], js = [], hitos = [], usados = new Set(), turno = {};
  let escena = null;

  // Todo instante va dentro del video; «hasta» también puede ser el final.
  const instante = (que, t) => { if (!Number.isFinite(t) || t < 0 || t >= dura) falla(`${que}: el segundo ${t} no está dentro del video (0 a ${dura})`); return t; };
  const tramo = (que, de, a) => { instante(que, de); if (!Number.isFinite(a) || a <= de || a > dura) falla(`${que}: no puede ir de ${de} a ${a} en un video de ${dura} s`); };

  // Copia un material al video. Exige su licencia: una entrada vale para ese archivo o, si termina en /, para la carpeta.
  function material(ruta) {
    if (/(^|[\\/])\.\.([\\/]|$)/.test(ruta)) falla(`«${ruta}»: la ruta va sin «..», porque tomaría la licencia de otra carpeta`);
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

  // three no se puede cargar suelto en la página: esbuild lo junta con la escena en un solo archivo.
  function empaqueta() {
    const entrada = path.join(carpeta, 'escena3d.mjs'), salida = path.join(carpeta, 'assets', 'escena3d.js');
    if (!fs.existsSync(entrada)) falla('falta escena3d.mjs en la carpeta del video');
    const codigo = fs.readFileSync(entrada, 'utf8');
    const reloj = /\b(Math\.random|requestAnimationFrame|setAnimationLoop|setTimeout|setInterval|performance\.now|Date\.now|new Date|new (THREE\.)?(Clock|Timer))\b/.exec(codigo);
    if (reloj) falla(`escena3d.mjs usa ${reloj[0]}: cada cuadro sale solo del segundo que se pide, porque se exportan en desorden`);
    if (/["'`](https?:)?\/\//.test(codigo)) falla('escena3d.mjs carga algo de internet: va en materiales, con su licencia, y pasa por material()');
    fs.rmSync(salida, { force: true });
    createRequire(entrada)('esbuild').buildSync({ entryPoints: [entrada], outfile: salida, bundle: true, minify: true, format: 'iife', logLevel: 'silent' });
  }

  return {
    // Un celular o una tableta con grosor, para girarlo en 3D. «pantalla» es HTML: capturas, un video o la pantalla dibujada.
    // Se mueve con va('#id', { rotationY, scale, x, y }, ...). «capas» es el grosor.
    aparato: (id, pantalla, { x = 255, y = 520, ancho = 570, alto = 1234, radio = 82, capas = 13 } = {}) => `<div class="aparato" id="${id}" style="left:${x}px;top:${y}px;width:${ancho}px;height:${alto}px;border-radius:${radio}px">${
      Array.from({ length: capas }, (_, i) => `<div class="canto" style="transform:translateZ(${-(capas - 1 - i) * 2}px)"></div>`).join('')
    }<div class="frente"></div><div class="pantalla" style="border-radius:${radio - 15}px">${pantalla}<div class="reflejo"></div></div></div>`,

    // Copia un material de la carpeta de materiales, con su licencia, y devuelve su ruta. Todo modelo o textura de la
    // escena 3D pasa por aquí y le llega en «datos»: así su crédito sale en CREDITOS.md.
    material,

    // La escena de escena3d.mjs, debajo de todos los mundos: se ve en los de fondo «transparent». «datos» le llega tal cual.
    escena3d(datos = {}) { if (escena) falla('escena3d: ya está puesta'); escena = { datos }; },

    // La voz manda el tiempo. «frases» es tiempos.json. Devuelve I (inicio de una frase), X (su fin) y W (segundo de una palabra).
    voz(frases, pausas, inicio = 0) {
      if (pausas.length !== frases.length) falla(`hay ${frases.length} frases y ${pausas.length} pausas`);
      const mala = pausas.findIndex((p) => !(p >= 0)); if (mala >= 0) falla(`la pausa ${mala + 1} es ${pausas[mala]}: van en segundos, desde 0`);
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
    // «desde» es para barrido; «x» y «y», el centro de iris y de cierra. Con fondo «transparent» se ve la escena 3D.
    mundo(id, { de, fondo, entra = 'corte', desde = 'derecha', x = 540, y = 760, html = '' }) {
      const que = `mundo «${id}»`;
      instante(que, de); una(que, entra, Object.keys(ENTRADAS)); una(que, desde, LADOS);
      if (mundos.some((m) => m.id === id)) falla(`${que}: está repetido`);
      if (!mundos.length && de !== 0) falla('el primer mundo empieza en 0: el primer cuadro es la portada');
      if (mundos.length && de <= mundos.at(-1).de) falla(`${que}: no empieza después del anterior`);
      if (typeof fondo !== 'string' || !fondo.trim()) falla(`${que}: falta el fondo; para ver la escena 3D es «transparent»`);
      const ve = fondo === 'transparent';
      if (!mundos.length && entra !== 'corte') falla(`${que}: el primero no tiene de dónde entrar, va con corte`);
      if (entra === 'cierra' && (!ve || mundos.at(-1).ve)) falla(`${que}: «cierra» va de un mundo con fondo a uno transparente`);
      if (entra === 'iris' && ve) falla(`${que}: a un mundo transparente se entra con cierra, no con iris`);
      mundos.push({ id, de, fondo, ve, entra, desde, x, y, html });
    },

    // Algo nuevo entra en el segundo t y se dice qué es («se acerca al precio»). Los mundos y los subtítulos ya cuentan.
    // Una cámara que solo deriva no es un hito. escribir() los devuelve, para buscarlos en la hoja de cuadros.
    hito(t, que) { instante('hito', t); if (typeof que !== 'string' || !que.trim()) falla(`hito del segundo ${t}: falta decir qué entra`); hitos.push([r(t), que]); },

    // Un renglón. *palabra va en el color de la marca y *dos_palabras van juntas.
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
    musica(archivo, { desde = 0, de = 0, a = dura, volumen = 0.2, niveles, sale = 0.6 } = {}) {
      tramo(`música «${archivo}»`, de, a);
      niveles?.forEach(([t]) => { if (!(t >= de && t <= a)) falla(`música «${archivo}»: el nivel del segundo ${t} queda por fuera`); });
      const curva = niveles ? ` data-automation='${JSON.stringify({ version: 1, lanes: [{ target: 'volume', points: niveles.map(([t, n]) => ({ t: r(t - de), v: n })) }] })}'` : '';
      const n = audios.length;
      audios.push(`<audio id="musica-${n}" src="${material(`musica/${archivo}`)}" data-start="${r(de)}" data-duration="${r(a - de)}" data-media-start="${r(desde)}" data-volume="${volumen}" data-fade-in="0.03" data-fade-out="${sale}" data-track-index="${20 + (n % 2)}"${curva}></audio>`);
    },

    // Código de la línea de tiempo, con las funciones de efectos.js.
    anima: (codigo) => { js.push(codigo); },
    // HTML por encima de todos los mundos y debajo de los subtítulos: lo que sigue en pantalla al cambiar de mundo.
    encima: (pieza) => { encima.push(pieza); },

    escribir() {
      if (!mundos.length) falla('el video no tiene mundos');
      const nuevo = [...mundos.map((m) => m.de), ...subs.map((s) => s.de), ...hitos.map(([t]) => t), dura].sort((a, b) => a - b);
      nuevo.forEach((t, i) => { if (i && r(t - nuevo[i - 1]) > NOVEDAD_MAX) falla(`del segundo ${r(nuevo[i - 1])} al ${r(t)} no entra nada nuevo (máximo ${NOVEDAD_MAX} s): cambia algo, y si ya cambia, dilo con hito(segundo, qué)`); });
      const tramos = [];
      const capas = mundos.map((m, i) => {
        const sig = mundos[i + 1], fin = sig ? Math.min(dura, sig.de + ENTRADAS[sig.entra]) : dura;
        if (m.ve) tramos.push([r(m.de), r(fin)]);
        return `<div id="${m.id}" class="clip mundo" data-start="${r(m.de)}" data-duration="${r(fin - m.de)}" data-track-index="1" style="z-index:${i + 1}"><div class="dentro" style="background:${seguro(m.fondo)}">${m.html}</div></div>`;
      });
      const mueve = mundos.map((m, i) => {
        const args = [`#${m.id}`, i ? `#${mundos[i - 1].id}` : null, m.entra, r(m.de), m.desde, m.x, m.y].map((x) => JSON.stringify(x));
        return `entra(${args});`;
      });
      if (tramos.length && !escena) falla('hay un mundo transparente y falta escena3d()');
      if (escena && !tramos.length) falla('escena3d() no se ve: ningún mundo tiene fondo «transparent»');
      if (escena) empaqueta();
      const renglones = subs.map((s, i) => {
        const palabras = s.palabras.map((p) => (p.startsWith('*') ? `<b>${seguro(p.slice(1)).replaceAll('_', '&nbsp;')}</b>` : `<span>${seguro(p)}</span>`));
        const larga = Math.max(...s.palabras.map((p) => p.replace(/^\*/, '').length)); // una palabra larga achica el renglón
        return `<div id="sub${i}" class="clip sub sub-${s.sitio} sub-${s.tono}" data-start="${r(s.de)}" data-duration="${r(s.a - s.de)}" data-track-index="3"><div class="renglon"${larga > LARGA[s.sitio] ? ` style="font-size:${Math.floor((62 * LARGA[s.sitio]) / larga)}px"` : ''}>${palabras.join(' ')}</div></div>`;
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
<script src="assets/gsap.min.js"></script>${escena ? '\n<script src="assets/escena3d.js"></script>' : ''}
<style>
${propio('./estilo.css')}
${estilo}</style></head><body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${dura}" data-width="1080" data-height="1920">
${escena ? '<canvas id="escena" width="1080" height="1920"></canvas>\n' : ''}${capas.join('\n')}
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
${escena ? guion(escena.datos, tramos) : ''}
window.__timelines=window.__timelines||{};window.__timelines["main"]=tl;
</script></body></html>
`;
      const faltan = [...new Set(pagina.replaceAll('&quot;', '"').match(/(?<=["'(])assets\/[^"')]+/g))].filter((a) => !fs.existsSync(path.join(carpeta, a)));
      if (faltan.length) falla(`faltan archivos: ${faltan.join(', ')}`);
      const lista = [...usados].map((c) => ({ ...c, obligatorio: c.licencia.startsWith('CC BY') }));
      fs.writeFileSync(path.join(carpeta, 'CREDITOS.md'), `# Créditos de «${titulo}»\n\n${lista.map((c) => `- ${c.obligatorio ? '**Obligatorio al publicar:** ' : ''}${c.texto} (${c.licencia}) ${c.enlace}`).join('\n')}\n`);
      fs.writeFileSync(path.join(carpeta, 'index.html'), pagina);
      return { dura, mundos: mundos.length, subtitulos: subs.length, sonidos: golpes.length, hitos, obligatorios: lista.filter((c) => c.obligatorio).map((c) => c.texto) };
    },
  };
}
