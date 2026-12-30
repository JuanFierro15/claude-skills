// La escena 3D del ejemplo: un barrio de noche. Los caminos de los clientes se apagan y después vuelven a encenderse.
// Cada cuadro sale solo del segundo que se pide: nada de relojes, de azar sin semilla ni de guardar el cuadro anterior.
// Recibe lo que se le pasa a escena3d(): negocio (el letrero), apagan (segundo), vuelven (segundo) y corte (segundo en que cambia la cámara).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const azar = (i, k = 1) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };
const lim = (x) => Math.min(1, Math.max(0, x));
const suave = (x) => { x = lim(x); return x * x * x * (x * (6 * x - 15) + 10); };
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const NOCHE = 0x060d12, ORO = 0xf2a22e, LUZ = 0xe8a850;
const CUADRA = 13; // de una esquina a la otra
const CASAS = [[-2, 1], [2, 2], [-3, -2], [1, -3], [3, 1], [-1, 3], [-4, 0]]; // manzanas de los clientes; el negocio está en 0, 0

const mate = (color, roughness = 0.85) => new THREE.MeshStandardMaterial({ color, roughness });
const plano = (color) => new THREE.MeshBasicMaterial({ color });

// Muchas piezas iguales en una sola llamada a la tarjeta gráfica.
function varios(escena, geometria, material, lista, coloca, sombra = true) {
  const m = new THREE.InstancedMesh(geometria, material, lista.length);
  lista.forEach((d, i) => { const o = new THREE.Object3D(); coloca(o, d); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
  m.castShadow = sombra; m.receiveShadow = true; escena.add(m);
}

function ciudad(s, techo) {
  const cajas = [], techos = [], ventanas = [], manzanas = [], arboles = [], rayas = [];
  for (let i = -8; i <= 8; i++) for (let j = -9; j <= 7; j++) {
    const n = (i + 30) * 71 + (j + 30) * 13, x = i * CUADRA, z = j * CUADRA;
    manzanas.push([x, z]);
    for (let k = -2; k <= 2; k++) rayas.push([x + k * 2.6, z + CUADRA / 2, 0], [x + CUADRA / 2, z + k * 2.6, 1]);
    if ((!i && !j) || CASAS.some(([a, b]) => a === i && b === j)) continue;
    if (azar(n, 2) < 0.1) { for (let k = 0; k < 7; k++) arboles.push([x + (azar(n + k, 4) - 0.5) * 7.5, z + (azar(n + k, 6) - 0.5) * 7.5, 1 + azar(n + k, 8) * 0.7]); continue; }
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const m = n + a * 3 + b * 7, w = 3.5 + azar(m, 16) * 0.6, d = 3.5 + azar(m, 18) * 0.5, h = 2.1 + azar(m, 20) * 1.7, cx = x + a * 2.35, cz = z + b * 2.35;
      cajas.push([cx, h / 2, cz, w, h, d]);
      if (azar(m, 22) > 0.35) techos.push([cx, h, cz, w, d]);
      for (const [lado, k] of [[-0.8, 24], [0.8, 26]]) if (azar(m, k) > 0.5) ventanas.push([cx + lado, h * 0.55, cz + d / 2 + 0.03]);
    }
  }
  varios(s, new RoundedBoxGeometry(CUADRA - 3, 0.3, CUADRA - 3, 2, 0.14), mate(0x22333d), manzanas, (o, d) => o.position.set(d[0], 0.15, d[1]));
  varios(s, new THREE.BoxGeometry(1.1, 0.02, 0.12), plano(0x3c5360), rayas, (o, d) => { o.position.set(d[0], 0.02, d[1]); o.rotation.y = d[2] * Math.PI / 2; }, false);
  varios(s, new THREE.BoxGeometry(1, 1, 1), mate(0x35505e), cajas, (o, d) => { o.position.set(d[0], d[1] + 0.3, d[2]); o.scale.set(d[3], d[4], d[5]); });
  varios(s, techo, mate(0x27404c), techos, (o, d) => { o.position.set(d[0], d[1] + 0.95, d[2]); o.scale.set(d[3] * 1.06, 1.3, d[4] * 1.06); });
  varios(s, new THREE.PlaneGeometry(0.75, 0.7), plano(0x9a7440), ventanas, (o, d) => o.position.set(d[0], d[1] + 0.3, d[2]), false);
  varios(s, new THREE.IcosahedronGeometry(1, 2), mate(0x24483f), arboles, (o, d) => { o.position.set(d[0], 1.5 * d[2], d[1]); o.scale.setScalar(d[2]); });
}

function local(s, nombre) {
  const caja = (w, h, d, material, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; s.add(o); return o; };
  caja(8.2, 4.6, 6.4, mate(0xd9cdb4), 0, 2.6, 0); caja(8.7, 0.5, 6.9, mate(0x9c2d22), 0, 5.1, 0);
  caja(5.2, 2.2, 0.1, plano(0xe0a04c), -1, 1.7, 3.22); caja(1.3, 2.7, 0.1, plano(0xe8b468), 2.9, 1.65, 3.22);
  for (let k = 0; k < 9; k++) caja(0.92, 0.12, 1.9, mate(k % 2 ? 0xf2e8d2 : 0xb23326), -3.7 + k * 0.92, 3.5, 4.05).rotation.x = 0.42;
  const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 1100; c.height = 260;
  g.fillStyle = '#0d1c25'; g.beginPath(); g.roundRect(0, 0, 1100, 260, 50); g.fill();
  g.lineWidth = 12; g.strokeStyle = '#f0bd62'; g.beginPath(); g.roundRect(10, 10, 1080, 240, 42); g.stroke();
  g.fillStyle = '#ffe3ad'; g.font = '800 128px Montserrat'; g.textAlign = 'center'; g.fillText(nombre, 550, 175, 980);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const letrero = new THREE.Mesh(new THREE.PlaneGeometry(10.6, 2.5), new THREE.MeshBasicMaterial({ map: t, transparent: true })); letrero.position.set(0, 7.9, 1.6); s.add(letrero);
  const calor = new THREE.PointLight(0xffb45e, 90, 34, 1.8); calor.position.set(0, 4, 7.5); s.add(calor);
  return calor;
}

// Una casa y su camino al negocio, siempre por las calles.
function cliente(s, techo, [i, j], n) {
  const x = i * CUADRA, z = j * CUADRA, lado = Math.sign(x), luz = plano(LUZ), pon = (o, a, b, c) => { o.position.set(a, b, c); s.add(o); return o; };
  const casa = pon(new THREE.Mesh(new THREE.BoxGeometry(5.6, 3.1, 5.2), mate(0x86a0ab)), x, 1.85, z), tejado = pon(new THREE.Mesh(techo, mate(0x3b5a69)), x, 4.35, z);
  tejado.scale.set(6.1, 1.9, 5.7); casa.castShadow = casa.receiveShadow = tejado.castShadow = true;
  for (const a of [-1.7, 1.7]) pon(new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.15), luz), x + a, 2.05, z + 2.63);
  pon(new THREE.Mesh(new THREE.PlaneGeometry(1, 1.9), luz), x, 1.27, z + 2.63);
  const foco = pon(new THREE.PointLight(0xffb765, 60, 18, 1.8), x, 2.6, z + 5);
  const cx = lado * CUADRA / 2, cz = z + CUADRA / 2;
  const puntos = [V(0, 0, 4.6), V(0, 0, CUADRA / 2), V(cx, 0, CUADRA / 2), V(cx, 0, cz), V(x, 0, cz), V(x, 0, z + 3.4)].filter((p, k, a) => !k || p.distanceTo(a[k - 1]) > 0.05);
  const camino = new THREE.CurvePath(); for (let k = 1; k < puntos.length; k++) camino.add(new THREE.LineCurve3(puntos[k - 1], puntos[k]));
  const TRAMOS = 260, LADOS = 6, tubo = (r, color) => { const o = pon(new THREE.Mesh(new THREE.TubeGeometry(camino, TRAMOS, r, LADOS), plano(color)), 0, 0.36, 0); o.scale.y = 0.35; return o; };
  tubo(0.16, 0x3d5561); const oro = tubo(0.3, ORO);
  const viajeros = [0, 1].map(() => pon(new THREE.Mesh(new THREE.SphereGeometry(0.62, 20, 14), plano(0xffd27a)), 0, 0, 0));
  return {
    n, largo: camino.getLength(),
    // «vida» prende la casa; «hasta» es cuánto del camino se ve encendido, contado desde el negocio.
    pinta(vida, hasta) {
      oro.geometry.setDrawRange(0, Math.round(lim(hasta) * TRAMOS) * LADOS * 6); oro.visible = hasta > 0.002;
      luz.color.setHex(0x2a3a44).lerp(new THREE.Color(LUZ), vida); foco.intensity = 60 * vida;
    },
    viaja(k, u, ver) { const o = viajeros[k]; o.visible = ver && u > 0.03 && u < 0.985; if (o.visible) { camino.getPointAt(u, o.position); o.position.y = 0.95; } },
  };
}

window.escena3d = async (canvas, { negocio, apagan, vuelven, corte }) => {
  await document.fonts.load('800 128px Montserrat');
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }); r.setPixelRatio(1); r.setSize(1080, 1920, false);
  r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.15;
  const s = new THREE.Scene(); s.background = new THREE.Color(NOCHE); s.fog = new THREE.Fog(NOCHE, 62, 165);
  s.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture; s.environmentIntensity = 0.13;
  s.add(new THREE.HemisphereLight(0x7fb0c8, 0x0b1216, 0.85));
  const luna = new THREE.DirectionalLight(0xa9d2ea, 1.9); luna.position.set(-46, 62, 30); luna.castShadow = true; luna.shadow.mapSize.set(4096, 4096);
  Object.assign(luna.shadow.camera, { left: -95, right: 95, top: 95, bottom: -95, far: 230 }); luna.shadow.bias = -0.0006; luna.shadow.normalBias = 0.05; s.add(luna);
  const calle = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), mate(0x15222a, 0.6)); calle.rotation.x = -Math.PI / 2; calle.receiveShadow = true; s.add(calle);
  const techo = new THREE.CylinderGeometry(0.001, 0.72, 1, 4, 1); techo.rotateY(Math.PI / 4);
  ciudad(s, techo); const calor = local(s, negocio), clientes = CASAS.map((c, n) => cliente(s, techo, c, n));

  const cam = new THREE.PerspectiveCamera(35, 1080 / 1920, 0.5, 400);
  const vuela = ([a, ma], [b, mb], u) => { cam.position.lerpVectors(a, b, u); cam.lookAt(V().lerpVectors(ma, mb, u)); };
  const salida = new EffectComposer(r, new THREE.WebGLRenderTarget(1080, 1920, { type: THREE.HalfFloatType, samples: 4 }));
  salida.addPass(new RenderPass(s, cam)); salida.addPass(new UnrealBloomPass(new THREE.Vector2(540, 960), 0.3, 0.55, 0.82)); salida.addPass(new OutputPass());

  return (t) => {
    if (t < corte) { // venían y dejan de volver
      for (const c of clientes) {
        const cae = apagan + c.n * 0.13, q = 1 - suave((t - cae) / 0.55); c.pinta(q, q);
        for (const k of [0, 1]) c.viaja(k, 1 - ((t * 13 / c.largo + k * 0.5 + c.n * 0.17) % 1), t < cae);
      }
      calor.intensity = 95 - 70 * suave(t - apagan);
      vuela([V(17, 33, 58), V(0, 1, -4)], [V(-7, 44, 63), V(-1.5, 0, -4)], suave(0.05 + 0.9 * t / corte));
    } else { // les escribes: el aviso va del negocio a cada casa, y regresan
      for (const c of clientes) {
        const sale = vuelven + (c.n ? 0.6 + c.n * 0.13 : 0), llega = sale + 0.5, q = suave((t - sale) / 0.6);
        c.pinta(suave((t - llega) / 0.25), q); c.viaja(0, q, q < 1); c.viaja(1, 1 - ((Math.max(0, t - llega) * 24 / c.largo) % 1), t > llega);
      }
      calor.intensity = 35 + 70 * suave(t - vuelven - 0.9);
      vuela([V(-40, 27, 60), V(-11, 8, 9)], [V(-6, 43, 64), V(0, 0, -2)], suave((t - vuelven) / 2.6));
    }
    salida.render();
  };
};
