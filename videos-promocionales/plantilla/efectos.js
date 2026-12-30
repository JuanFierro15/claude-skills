// Efectos que usa todo video. Todo depende del tiempo de la línea: nada de azar ni de relojes.
const tl=gsap.timeline({paused:true});
const de=(s,a,b,t)=>tl.fromTo(s,a,{...b,immediateRender:b.immediateRender??true},t);
const azar=(i,k=1)=>{const x=Math.sin(i*127.1+k*311.7)*43758.5453;return x-Math.floor(x)};
// Entra con rebote y queda en su giro.
const salta=(s,t,{giro=0,desde=0,dura=.42}={})=>de(s,{opacity:0,scale:desde,rotation:giro-14},{opacity:1,scale:1,rotation:giro,duration:dura,ease:"back.out(2.2)"},t);
const sale=(s,t,a={})=>tl.to(s,{scale:.5,opacity:0,duration:.16,ease:"power2.in",...a},t);
// Cae desde muy grande y golpea: para un número, un sello o una palabra.
const golpea=(s,t,{giro=0}={})=>{de(s,{opacity:0,scale:3,rotation:giro+8},{opacity:1,scale:1,rotation:giro,duration:.16,ease:"power4.in"},t-.16);
 tl.to(s,{keyframes:[{scaleX:1.14,scaleY:.86,duration:.05},{scaleX:.96,scaleY:1.05,duration:.08},{scaleX:1,scaleY:1,duration:.1}]},t);};
// Gesto de personaje: se aplasta y se estira. No es un vaivén de adorno, va con un pulso o una palabra.
const brinca=(s,t,alto=60)=>tl.to(s,{keyframes:[{scaleX:1.12,scaleY:.85,y:"+=10",duration:.07},{scaleX:.94,scaleY:1.1,y:"-="+(alto+10),duration:.13,ease:"power2.out"},{scaleX:1,scaleY:1,y:"+="+alto,duration:.14,ease:"power2.in"},{scaleX:1.08,scaleY:.92,duration:.05},{scaleX:1,scaleY:1,duration:.08}]},t);
const tiembla=(s,t,f=14)=>tl.to(s,{keyframes:[{x:"-="+f,duration:.03},{x:"+="+2*f,duration:.04},{x:"-="+1.6*f,duration:.04},{x:"+="+f*.9,duration:.04},{x:"-="+f*.3,duration:.05}]},t);
const late=(s,t,m=1.08)=>tl.to(s,{keyframes:[{scale:m,duration:.06,ease:"power2.out"},{scale:1,duration:.2,ease:"power2.inOut"}]},t);
const cuenta=(s,a,b,t,dura=.7,antes="",miles=true)=>{const n={v:a},el=document.querySelector(s),pinta=()=>{const x=String(Math.round(n.v));el.textContent=antes+(miles?x.replace(/\B(?=(\d{3})+$)/g,"."):x)};tl.fromTo(n,{v:a},{v:b,duration:dura,ease:"power3.out",onUpdate:pinta},t);};
// Confeti: <div class="confeti"></div>; las piezas las crea aquí.
const confeti=(s,t,colores,n=60)=>{const caja=document.querySelector(s);for(let i=0;i<n;i++){const p=document.createElement("i"),lado=i%2?1:-1,g=14+azar(i)*20;
 p.style.cssText=`width:${g}px;height:${g*(1+azar(i,2))}px;background:${colores[i%colores.length]};border-radius:${i%3?4:50}px`;caja.appendChild(p);
 const x=lado*(-560+azar(i,3)*980),y=-700-azar(i,4)*620;
 tl.fromTo(p,{x:lado*560,y:300,rotation:0,rotationX:0,opacity:0},{x,y,rotation:lado*azar(i,5)*500,rotationX:azar(i,6)*900,opacity:1,duration:.55,ease:"power3.out"},t+azar(i,7)*.1);
 tl.to(p,{y:y+1500,x:x+lado*60,rotationX:"+=900",duration:1.7+azar(i,8)*.7,ease:"power1.in"},t+.6);}};
// Cambios de mundo. El de antes también se mueve, para que el corte tenga una causa.
const entra=(s,antes,tipo,t,desde,x,y)=>{const d=s+">.dentro",a=antes&&antes+">.dentro",sg=desde==="izquierda"?-1:1;
 if(tipo==="corte"){if(a)de(d,{scale:1.12},{scale:1,duration:.22,ease:"power3.out"},t);return}
 if(tipo==="barrido"){de(d,{x:1080*sg},{x:0,duration:.36,ease:"power3.inOut"},t);tl.to(a,{x:-1080*sg,duration:.36,ease:"power3.inOut"},t)}
 if(tipo==="sube"){de(d,{y:1920},{y:0,duration:.4,ease:"power3.inOut"},t);tl.to(a,{y:-1920,duration:.4,ease:"power3.inOut"},t)}
 if(tipo==="cae"){de(d,{y:-1920},{y:0,duration:.42,ease:"bounce.out"},t)}
 if(tipo==="iris")de(d,{clipPath:`circle(0px at ${x}px ${y}px)`},{clipPath:`circle(2100px at ${x}px ${y}px)`,duration:.4,ease:"power2.in"},t);
 if(tipo==="franjas"){document.querySelectorAll(s+">.franja").forEach((f,i)=>{de(f,{x:-1700*sg},{x:1700*sg,duration:.42,ease:"power2.inOut"},t+i*.04)});
  de(d,{clipPath:"inset(0 100% 0 0)"},{clipPath:"inset(0 0% 0 0)",duration:.3,ease:"power2.inOut"},t+.17);}};
// La textura gira o corre a velocidad constante mientras dura el mundo: evita que la imagen se congele.
const textura=(s,tipo,t,dura)=>{const f=s+">.dentro>.textura";
 if(tipo==="rayos")tl.fromTo(f,{rotation:0},{rotation:9*dura,duration:dura,ease:"none"},t);
 else tl.fromTo(f,{x:0,y:0},{x:-60*dura,y:tipo==="puntos"?-60*dura:0,duration:dura,ease:"none"},t);};
// Subtítulo: el renglón se ve completo desde el comienzo y la palabra que suena se agranda.
const renglon=(s,a,b,tiempos)=>{de(s+">.renglon",{opacity:0,scale:.75,y:24},{opacity:1,scale:1,y:0,duration:.16,ease:"back.out(2)"},a);
 if(tiempos)document.querySelectorAll(s+" .renglon>*").forEach((p,i)=>{const t=Math.max(a,tiempos[i]);tl.fromTo(p,{opacity:i?.55:1},{opacity:1,duration:.05,immediateRender:!!i},t);tl.to(p,{keyframes:[{scale:1.1,duration:.06},{scale:1,duration:.14}]},t)});
 tl.to(s+">.renglon",{opacity:0,scale:.92,duration:.07},b-.07);};
