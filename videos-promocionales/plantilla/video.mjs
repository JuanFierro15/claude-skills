// Ejemplo de 19 s sin voz, con un negocio y una aplicación inventados: se cambia escena por escena.
// Con voz, los instantes salen de v.voz(tiempos, pausas) en vez de P(n).
import { crearVideo } from './motor.mjs';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
const carpeta = path.dirname(fileURLToPath(import.meta.url));
const P = (n) => n * 0.5; // 120 pulsos por minuto
const CLARO = 'radial-gradient(1100px 1100px at 50% 56%,#fffdf7 0%,#f3ecdd 60%,#e4dac5 100%)';

const estilo = `
.barra{height:250px;padding:92px 44px 0;background:var(--tinta);color:#fdfaf2;font-weight:800;font-size:44px;letter-spacing:-.02em}
.barra small{display:block;font-weight:500;font-size:26px;color:#c3d0d6;letter-spacing:0}
.fila{position:relative;height:150px;margin:0 32px;padding:36px 0 0 6px;border-bottom:2px solid #10242f1f;font-weight:700;font-size:32px}
.fila small{display:block;font-weight:500;font-size:24px;color:#5b6d76}
.fila b{position:absolute;right:0;top:42px;padding:14px 24px 16px;border-radius:34px;background:#178a45;color:#fff;font-size:26px}
.centro{position:absolute;left:192px;width:696px;text-align:center;color:var(--tinta)}
.boton{height:158px;border-radius:79px;background:#178a45;color:#fff;font-weight:800;font-size:60px;letter-spacing:-.02em;padding-top:40px;box-shadow:0 26px 50px #178a4555}
.nota{font-weight:500;font-size:25px;color:#5b6d76}
`;
const v = crearVideo({ titulo: 'Ejemplo: un negocio inventado', dura: 19, carpeta, materiales: path.resolve(carpeta, JSON.parse(fs.readFileSync(path.join(carpeta, 'materiales.json'), 'utf8'))), estilo });
const toque = P(21), regresan = toque + 0.25, cierre = P(29);
v.escena3d({ negocio: 'Tu negocio', apagan: P(5), vuelven: regresan + 0.1, corte: P(15) });

// 1. El problema, explicado en 3D: los caminos se apagan
v.mundo('m1', { de: 0, fondo: 'transparent', html: '<div class="velo"></div>' });
v.subtitulo('Tus clientes vienen *una_vez', { de: 0, a: P(5) - 0.1 });
v.subtitulo('y después se *olvidan.', { de: P(5) - 0.1, a: P(10) });
[0, 2, 4, 6].forEach((n) => v.sonar('interruptor', P(5) + n * 0.13, 0.3)); v.sonar('golpe-1', P(5) + 0.15, 0.4);

// 2. El producto en uso: la cámara llega, se acerca al dato que se nombra y un dedo toca
const filas = [['Laura', 40], ['Andrés', 46], ['Marta', 52]].map(([n, d]) => `<div class="fila">${n}<small>Vino hace ${d} días</small><b>Escribir</b></div>`).join('');
v.mundo('m2', { de: P(10), entra: 'iris', y: 800, fondo: CLARO, html: `<div class="plano">${v.aparato('celu', `<div class="barra">Sin volver<small>3 clientes</small></div>${filas}<i class="dedo" style="left:445px;top:319px"></i>`, { y: 450 })}</div>
<div class="eti" id="e1" style="left:192px;top:1150px">Quién dejó de venir</div><div class="centro nota" style="top:289px">Muestra con datos inventados</div>` });
v.subtitulo('Aquí ves *quién_falta', { de: P(10) + 0.4, a: P(17), tono: 'oscuro' });
v.subtitulo('y le escribes con *un_toque.', { de: P(17), a: regresan, tono: 'oscuro' });
v.anima(`de("#celu",{y:1500,rotationY:-52,rotationX:16},{y:0,rotationY:-20,rotationX:6,duration:1,ease:"expo.out"},${P(10) + 0.25});va("#celu",{rotationY:16,rotationX:2},${P(12.5)},2,"sine.inOut");brillo("#celu",${P(11.5)},2);
etiqueta("#e1",${P(13)},${P(17)});va("#celu",{scale:1.45,x:-120,y:330,rotationY:-4},${P(17)},.8);toca("#m2 .dedo",${toque});late("#m2 .fila b",${toque},.92);`);
v.hito(P(13), 'la etiqueta nombra la lista'); v.hito(P(17), 'se acerca al botón');
v.sonar('barrido', P(10) + 0.4, 0.45); v.sonar('clic', P(13), 0.4); v.sonar('barrido', P(17) + 0.3, 0.3); v.sonar('clic', toque, 0.7);

// 3. El resultado: del botón al barrio, y los caminos se encienden
v.mundo('m3', { de: regresan, entra: 'cierra', x: 674, y: 987, fondo: 'transparent', html: '<div class="velo"></div>' });
v.subtitulo('Y *regresan.', { de: regresan + 0.3, a: cierre });
v.sonar('barrido', regresan + 0.12, 0.4); v.sonar('ping', regresan + 0.75, 0.35); [1.3, 1.43, 1.56, 1.69, 1.82].forEach((d) => v.sonar('gota', regresan + d, 0.35)); v.sonar('brillo', regresan + 1.4, 0.3);

// 4. El cierre: qué es, un solo pedido y el producto girando
v.mundo('m4', { de: cierre, entra: 'iris', y: 760, fondo: CLARO, html: `<div class="centro" id="marca" style="top:360px;font-weight:800;font-size:112px;letter-spacing:-.05em">Tu negocio</div><div class="centro" id="que" style="top:510px;font-weight:600;font-size:43px;color:#4a606c">Lo que haces, en una línea</div>
<div class="centro boton" id="btn" style="top:640px">Escríbenos</div><div class="centro nota" id="nota" style="top:830px">Muestra con datos inventados</div><div class="plano">${v.aparato('fin', `<div class="barra">Volvieron<small>3 clientes</small></div>${['Laura', 'Andrés', 'Marta'].map((n) => `<div class="fila">${n}<small>Vino esta semana</small></div>`).join('')}`, { y: 960 })}</div>` });
v.anima(`sube("#marca",${cierre + 0.3});sube("#que",${cierre + 0.45});asienta("#btn",${P(31)});sube("#nota",${P(31)},16);late("#btn",${P(34)});late("#btn",${P(36)});
de("#fin",{y:1000,rotationY:-60},{y:0,rotationY:-32,duration:.9,ease:"expo.out",immediateRender:false},${cierre + 0.4});va("#fin",{rotationY:26},${cierre + 1.3},${19 - cierre - 1.3},"none");brillo("#fin",${P(33)},2);`);
v.sonar('barrido', cierre + 0.3, 0.45); v.sonar('golpe-2', P(31), 0.4); v.sonar('brillo', P(34), 0.25);

// Música: se corta cuando se apagan los caminos y vuelve con el producto, en el mismo punto donde iría
v.musica('holizna/come.mp3', { desde: 3.545, a: P(5), volumen: 0.46, sale: 0.06 });
v.musica('holizna/come.mp3', { desde: 3.545 + P(10), de: P(10), volumen: 0.46, sale: 1 });
console.log(v.escribir());
