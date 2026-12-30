// Ejemplo de 17,5 s sin voz, con un negocio inventado: se cambia escena por escena.
// Con voz, los instantes salen de v.voz(tiempos, pausas) en vez de P(n).
import { crearVideo } from './motor.mjs';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
const carpeta = path.dirname(fileURLToPath(import.meta.url));
const P = (n) => n * 0.5; // 120 pulsos por minuto

const estilo = `
.celu{position:absolute;left:250px;top:575px;width:580px;height:800px;border-radius:76px;background:#0b0d10;padding:16px;box-shadow:0 40px 0 #0002}
.pantalla{position:relative;width:100%;height:100%;border-radius:62px;overflow:hidden;background:#efe7dc}
.barra{height:128px;background:#0b6b5c;color:#fff;font-weight:800;font-size:36px;padding:56px 34px 0}
.msj{position:absolute;max-width:500px;padding:18px 26px 20px;border-radius:28px;font-size:36px;font-weight:600;line-height:1.2;color:#1b1b1b;background:#fff;box-shadow:0 5px 0 #0001}
.msj.mio{background:#c9f5bd;right:22px}.msj.suyo{left:22px}
.globo{position:absolute;display:grid;place-items:center;border-radius:50%;background:#111;color:#ffd23f;font-weight:900}
.cosa{position:absolute}
.cartel{position:absolute;left:192px;width:696px;text-align:center;font-weight:900;text-transform:uppercase;letter-spacing:-.03em;line-height:1}
#m9 .boton{position:absolute;left:192px;width:696px;top:850px;height:150px;border-radius:75px;background:#1fa855;display:grid;place-items:center;font-weight:900;font-size:54px;box-shadow:0 14px 0 #14763b}
.sello{position:absolute;left:192px;width:696px;top:1150px;text-align:center;font-weight:700;font-size:30px;opacity:.85}
`;
const v = crearVideo({ titulo: 'Ejemplo: un negocio inventado', dura: 17.5, carpeta, materiales: path.resolve(carpeta, JSON.parse(fs.readFileSync(path.join(carpeta, 'materiales.json'), 'utf8'))), estilo });
const cosa = (id, emoji, x, y, w) => `<div class="cosa" id="${id}" style="left:${x}px;top:${y}px;width:${w}px;height:${w}px">${v.emoji(emoji)}</div>`;

// 1. El problema: los mensajes se amontonan
const quejas = ['Hola 👋', '¿Tienen cita hoy?', '¿Cuánto vale?', '¿Siguen ahí?', 'Bueno, voy a otro lado'];
v.mundo('m1', { de: 0, fondo: '#ff4b3e', textura: 'rayas', html: `<div class="celu" id="c1"><div class="pantalla"><div class="barra">Clientes</div>${quejas.map((q, i) => `<div class="msj suyo" id="q${i}" style="top:${150 + i * 108}px">${q}</div>`).join('')}</div></div>
<div class="globo" id="n27" style="left:680px;top:560px;width:230px;height:230px;font-size:104px">3</div>${cosa('susto', 'exploding_head', 650, 880, 270)}` });
v.subtitulo('¿CUÁNTOS MENSAJES *SIN_LEER?', { de: 0, a: P(5) - .02 });
quejas.forEach((_, i) => { const t = i < 2 ? 0 : P([.5, 1, 2][i - 2]); if (t) { v.anima(`salta("#q${i}",${t},{desde:.5,dura:.25});`); v.sonar('gota', t + .05, .5); } });
v.anima(`cuenta("#n27",3,27,${P(1)},1.3,"",false);tiembla("#c1",${P(3)},16);tiembla("#c1",${P(4)},22);late("#n27",${P(4)},1.25);salta("#susto",${P(3)},{giro:-8});brinca("#susto",${P(4)},50);`);
v.sonar('fallo', P(4), .5); v.sonar('pop', P(3), .5);

// 2. Tú, ocupado
v.mundo('m2', { de: P(5), entra: 'barrido', fondo: '#ffd23f', textura: 'puntos', html: `${cosa('cara', 'weary_face', 290, 640, 500)}${cosa('tj', 'scissors', 130, 560, 230)}${cosa('cf', 'hot_beverage', 720, 560, 230)}${cosa('rl', 'alarm_clock', 700, 1060, 250)}${cosa('jb', 'soap', 130, 1070, 230)}` });
v.subtitulo('Y TÚ CON LAS MANOS *OCUPADAS', { de: P(5) + .2, a: P(9) - .02, tono: 'oscuro' });
v.anima(`salta("#cara",${P(5) + .25});salta("#tj",${P(6)},{giro:-18});salta("#cf",${P(6) + .25},{giro:12});salta("#rl",${P(7)},{giro:10});salta("#jb",${P(7) + .25},{giro:-10});tiembla("#rl",${P(8)},20);tiembla("#cara",${P(8)},14);`);
v.sonar('barrido', P(5) + .18, .5); [6, 6.5, 7, 7.5].forEach((n) => v.sonar('cuerda', P(n) + .05, .6)); v.sonar('aviso', P(8), .3);

// 3. Silencio
v.mundo('m3', { de: P(9), entra: 'corte', fondo: '#101014', html: `${cosa('ojos', 'eyes', 390, 860, 300)}` });
v.subtitulo('¿Y SI RESPONDE *SOLO?', { de: P(9), a: P(12) - .02, sitio: 'medio' });
v.anima(`salta("#ojos",${P(10)},{desde:.2});tl.to("#ojos",{x:-26,duration:.1},${P(11)});tl.to("#ojos",{x:26,duration:.12},${P(11) + .22});`);
v.sonar('rasguno-2', P(9), .7); v.sonar('pop', P(10), .5);

// 4. La solución
const charla = [['suyo', '¿Tienen cita hoy?', 160], ['mio', '¡Sí! ¿A las 3:00 o a las 4:30?', 274], ['suyo', 'A las 3:00', 432], ['mio', '¡Cita lista! ✅', 546]];
v.mundo('m4', { de: P(12), entra: 'franjas', fondo: '#0a9486', textura: 'puntos', html: `<div class="celu" id="c4"><div class="pantalla"><div class="barra">Tu negocio</div>${charla.map(([c, t, y], i) => `<div class="msj ${c}" id="h${i}" style="top:${y}px">${t}</div>`).join('')}</div></div>${cosa('cohete', 'rocket', 620, 1170, 270)}` });
v.subtitulo('TU WHATSAPP *RESPONDE', { de: P(12) + .3, a: P(16) - .02 });
v.subtitulo('EN *SEGUNDOS', { de: P(16), a: P(19) - .02 });
v.anima(`de("#c4",{y:1300,rotation:9},{y:0,rotation:0,duration:.55,ease:"back.out(1.3)"},${P(12) + .2});`);
charla.forEach(([c], i) => { const t = P(13.5 + i); v.anima(`salta("#h${i}",${t},{desde:.6,dura:.26});`); v.sonar(c === 'mio' ? 'logro' : 'gota', t + .04, .5); });
v.anima(`late("#c4",${P(16.5)},1.05);de("#cohete",{x:-900,y:900,rotation:0},{x:0,y:0,rotation:0,duration:.5,ease:"back.out(1.4)"},${P(17)});tl.to("#cohete",{x:700,y:-1500,duration:.45,ease:"power3.in"},${P(18.2)});`);
v.sonar('barrido', P(12) + .25, .6); v.sonar('golpe-1', P(12) + .32, .35); v.sonar('sube-2', P(18.4), .5);

// 5 a 7. Tres mundos, uno por compás corto
[['m5', '#7b3ff2', 'sube', 'calendar', 'AGENDA *CITAS', 'claro', 'carta'], ['m6', '#ff8a1f', 'barrido', 'money_bag', 'DICE *PRECIOS', 'oscuro', 'monedas'], ['m7', '#1c2f7c', 'cae', 'sleeping_face', 'HASTA *DORMIDO', 'claro', 'baja-1']].forEach(([id, fondo, entra, emoji, texto, tono, son], i) => {
  const t = P(19 + i * 2);
  v.mundo(id, { de: t, entra, desde: i % 2 ? 'izquierda' : 'derecha', fondo, textura: 'rayos', html: cosa(`g${i}`, emoji, 240, 560, 600) });
  v.subtitulo(texto, { de: t + .16, a: t + 1 - .02, tono });
  v.anima(`salta("#g${i}",${t + .14},{giro:${i % 2 ? 6 : -6},dura:.36});brinca("#g${i}",${t + .5},90);`);
  v.sonar('barrido', t + .16, .45); v.sonar(son, t + .5, .7);
});

// 8. El premio
v.mundo('m8', { de: P(25), entra: 'iris', x: 540, y: 860, fondo: '#ffd23f', textura: 'rayos', html: `<div class="confeti" id="cf8"></div>${cosa('cool', 'smiling_face_with_sunglasses', 240, 560, 600)}` });
v.subtitulo('Y TÚ, A LO *TUYO', { de: P(25) + .3, a: P(29) - .02, tono: 'oscuro' });
v.anima(`golpea("#cool",${P(26)});confeti("#cf8",${P(26)},["#ff4b3e","#7b3ff2","#0fb5a2","#fff","#ff8a1f"],70);brinca("#cool",${P(27)},90);brinca("#cool",${P(28)},90);`);
v.sonar('golpe-2', P(26), .5); v.sonar('brillo', P(26) + .05, .5); v.sonar('campana', P(28), .3);

// 9. Cierre
v.mundo('m9', { de: P(29), entra: 'franjas', desde: 'izquierda', fondo: '#112f48', textura: 'rayos', html: `<div class="cartel" id="marca" style="top:420px;font-size:110px">Tu<br>negocio</div><div class="boton" id="btn">Escríbenos</div>${cosa('mano', 'bell', 750, 750, 180)}<div class="sello">Muestra con datos inventados</div>` });
v.anima(`salta("#marca",${P(29) + .3},{desde:.5});golpea("#btn",${P(31)});salta("#mano",${P(32)},{giro:10});brinca("#mano",${P(33)},70);late("#btn",${P(33)},1.07);late("#btn",${P(34)},1.07);`);
v.sonar('barrido', P(29) + .25, .6); v.sonar('golpe-1', P(31), .4); v.sonar('pop', P(32), .5); v.sonar('logro-2', P(33), .4);

// Música: para en seco en la pregunta y vuelve con la solución
v.musica('holizna/come.mp3', { desde: 3.545, a: P(9), volumen: .42, sale: .02 });
v.musica('holizna/come.mp3', { desde: 3.545 + P(12), de: P(12), volumen: .42, sale: .8 });
console.log(v.escribir());
