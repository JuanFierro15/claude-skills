// Efectos que usa todo video. Todo depende del tiempo de la línea: nada de azar ni de relojes.
const tl=gsap.timeline({paused:true});
// Pone el estado «a» y lo lleva a «b» en el segundo t. Si la pieza ya se movió antes, b lleva immediateRender:false.
const de=(s,a,b,t)=>tl.fromTo(s,a,{...b,immediateRender:b.immediateRender??true},t);
// Lleva una pieza desde donde esté: es la cámara. Acercarse es subir scale y centrar con x, y.
const va=(s,a,t,dura,ease="power3.inOut")=>tl.to(s,{...a,duration:dura,ease},t);
// Entrada sobria: sube un poco y aparece.
const sube=(s,t,y=40)=>de(s,{opacity:0,y},{opacity:1,y:0,duration:.6,ease:"power3.out"},t);
// Etiqueta que nombra lo que se está viendo, entre los segundos a y b.
const etiqueta=(s,a,b)=>{de(s,{opacity:0,y:34,scale:.94},{opacity:1,y:0,scale:1,duration:.4,ease:"power3.out"},a);tl.to(s,{opacity:0,y:-16,duration:.22,ease:"power2.in"},b-.22);};
// Una cifra que cae en su sitio: para el precio.
const asienta=(s,t)=>de(s,{opacity:0,scale:1.35},{opacity:1,scale:1,duration:.22,ease:"power4.in"},t-.22);
const late=(s,t,m=1.05)=>tl.to(s,{keyframes:[{scale:m,duration:.06,ease:"power2.out"},{scale:1,duration:.2,ease:"power2.inOut"}]},t);
// Un dedo toca en el segundo t: <i class="dedo"></i>, centrado donde se toca. El sonido y lo que pasa van en el mismo t.
const toca=(s,t)=>{de(s,{opacity:0,scale:1.9},{opacity:.9,scale:1,duration:.2,ease:"power2.in"},t-.2);tl.to(s,{opacity:0,scale:2.2,duration:.4,ease:"power2.out"},t+.06);};
// Una luz que cruza la pantalla de un aparato.
const brillo=(s,t,dura=1.6)=>tl.fromTo(s+" .reflejo",{xPercent:0},{xPercent:210,duration:dura,ease:"sine.inOut",immediateRender:false},t);
const cuenta=(s,a,b,t,dura=.7,antes="",miles=true)=>{const n={v:a},el=document.querySelector(s),pinta=()=>{const x=String(Math.round(n.v));el.textContent=antes+(miles?x.replace(/\B(?=(\d{3})+$)/g,"."):x)};tl.fromTo(n,{v:a},{v:b,duration:dura,ease:"power3.out",onUpdate:pinta},t);};
// Cambios de mundo. El de antes también se mueve, para que el corte tenga una causa.
const entra=(s,antes,tipo,t,desde,x,y)=>{const d=s+">.dentro",a=antes&&antes+">.dentro",sg=desde==="izquierda"?-1:1,aro=(r)=>({clipPath:`circle(${r}px at ${x}px ${y}px)`});
 if(tipo==="barrido"){de(d,{x:1080*sg},{x:0,duration:.36,ease:"power3.inOut"},t);tl.to(a,{x:-1080*sg,duration:.36,ease:"power3.inOut"},t)}
 if(tipo==="sube"){de(d,{y:1920},{y:0,duration:.4,ease:"power3.inOut"},t);tl.to(a,{y:-1920,duration:.4,ease:"power3.inOut"},t)}
 if(tipo==="iris")de(d,aro(0),{...aro(2100),duration:.5,ease:"power2.in"},t);
 if(tipo==="cierra")de(a,aro(2100),{...aro(0),duration:.6,ease:"power3.out",immediateRender:false},t);};
// Subtítulo: el renglón se ve completo desde el comienzo y se aclara al ritmo de la voz.
const renglon=(s,a,b,tiempos)=>{de(s+">.renglon",{opacity:0,y:18},{opacity:1,y:0,duration:.2,ease:"power3.out"},a);
 if(tiempos)document.querySelectorAll(s+" .renglon>*").forEach((p,i)=>tl.fromTo(p,{opacity:i?.5:1},{opacity:1,duration:.1,immediateRender:!!i},Math.max(a,tiempos[i])));
 tl.to(s+">.renglon",{opacity:0,duration:.1},b-.1);};
