const initial = { yaw: .63, pitch: .48 };
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const landmarks = {
  rockfort:{point:[-5.8,6.7,-2.4], name:"Rockfort"},
  srirangam:{point:[4.65,6.1,-3.6], name:"Srirangam"},
  junction:{point:[2,2.0,3.3], name:"Trichy Junction"}
};
const seed = (x,z) => ((x*173 + z*137 + x*z*31) % 97 + 97) % 97;

export function mountCity(onDestination) {
  const canvas = document.getElementById("pixel-city");
  const ctx = canvas?.getContext("2d", { alpha:false });
  if (!ctx) return;
  const get = id => document.getElementById(id);
  const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const world = createCity();
  const picks = [...document.querySelectorAll("[data-city-spot]")];
  const light = get("city-light");
  const destination = get("city-destination");
  let {yaw,pitch} = initial;
  let target = {yaw,pitch};
  let picked = "rockfort";
  let night = false;
  let drag;
  let raf;
  let projected = {};
  let destinationPending = false;

  function schedule() {
    if (!raf) raf = requestAnimationFrame(paint);
  }

  function select(key) {
    picked = key;
    for (const button of picks) button.setAttribute("aria-pressed", String(button.dataset.citySpot === key));
    destination.setAttribute("aria-label","Set " + landmarks[key].name + " as destination");
    schedule();
  }
  for (const button of picks) button.addEventListener("click", () => select(button.dataset.citySpot));
  select(picked);

  function turn(nextYaw,nextPitch = target.pitch) {
    target = {yaw:nextYaw, pitch:clamp(nextPitch,.28,.78)};
    schedule();
  }
  get("city-left").addEventListener("click", () => turn(target.yaw - Math.PI / 5));
  get("city-right").addEventListener("click", () => turn(target.yaw + Math.PI / 5));
  get("city-reset").addEventListener("click", () => turn(initial.yaw + 2*Math.PI*Math.round((yaw-initial.yaw)/(2*Math.PI)),initial.pitch));
  light.addEventListener("click", () => {
    night = !night;
    light.textContent = night ? "☾ Night" : "☀ Day";
    light.setAttribute("aria-pressed",String(night));
    light.setAttribute("aria-label",night ? "Night lighting, switch to day" : "Day lighting, switch to night");
    schedule();
  });
  destination.addEventListener("click", async () => {
    if (destinationPending) return;
    destinationPending = true;
    destination.disabled = true;
    try { await onDestination(picked); }
    finally {
      destinationPending = false;
      destination.disabled = false;
    }
  });
  canvas.addEventListener("pointerdown",event => {
    if (event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drag = {id:event.pointerId,x:event.clientX,y:event.clientY,prevX:event.clientX,prevY:event.clientY,moved:false};
  });
  canvas.addEventListener("pointermove",event => {
    if (drag?.id !== event.pointerId) return;
    const {clientX:x,clientY:y} = event;
    if (!drag.moved && Math.hypot(x-drag.x,y-drag.y) < 4) return;
    drag.moved = true;
    turn(target.yaw + (x-drag.prevX)*.009, target.pitch + (y-drag.prevY)*.003);
    Object.assign(drag,{prevX:x,prevY:y});
  });
  canvas.addEventListener("pointerup", event => {
    if (drag?.id !== event.pointerId) return;
    if (!drag.moved) {
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX-rect.left)*canvas.width/rect.width;
      const y = (event.clientY-rect.top)*canvas.height/rect.height;
      const nearest = Object.entries(projected).map(([key,[a,b]]) => [key,Math.hypot(a-x,b-y)])
        .sort((a,b) => a[1]-b[1])[0];
      if (nearest && nearest[1] < 12) select(nearest[0]);
    }
    drag = null;
  });
  canvas.addEventListener("pointercancel", () => { drag = null; });
  canvas.addEventListener("keydown", event => {
    const operations = {
      ArrowLeft:() => turn(target.yaw-.25), ArrowRight:() => turn(target.yaw+.25),
      ArrowUp:() => turn(target.yaw,target.pitch+.08), ArrowDown:() => turn(target.yaw,target.pitch-.08),
      Home:() => get("city-reset").click()
    };
    if (!operations[event.key]) return;
    event.preventDefault();
    operations[event.key]();
  });
  new ResizeObserver(schedule).observe(canvas);
  lessMotion.addEventListener("change",schedule);

  function paint() {
    raf = undefined;
    const w = clamp(Math.round(canvas.clientWidth/2.7),132,340);
    const h = clamp(Math.round(canvas.clientHeight/2.7),74,160);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const delta = Math.abs(yaw-target.yaw) + Math.abs(pitch-target.pitch);
    const eased = !lessMotion.matches && delta > .004;
    yaw = eased ? yaw+(target.yaw-yaw)*.22 : target.yaw;
    pitch = eased ? pitch+(target.pitch-pitch)*.22 : target.pitch;
    drawSky(ctx,w,h,night);
    const c = Math.cos(yaw), s = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const scale = Math.min(w/28,h/(16.3+pitch*2.4));
    const ox = w*.51, oy = h*.60;
    function vertex([x,y,z]) {
      const across = x*c-z*s;
      const depth = x*s+z*c;
      return [ox+across*scale,oy+(depth*sp-y*cp)*scale,depth*cp+y*sp];
    }

    const base = toFaces(world.base, vertex, s, c, night);
    const faces = world.structure.flatMap(box => toFaces(box,vertex,s,c,night));
    base.sort(depthOrder).forEach(face => polygon(ctx,face.xy,face.fill));
    for (const [x,z,color] of world.tiles) {
      polygon(ctx,[[x,0,z],[x+1,0,z],[x+1,0,z+1],[x,0,z+1]].map(vertex),night ? tint(color,.55,12) : color);
    }
    for (const item of world.marks) {
      const {x,z,w,d,color,high} = item;
      polygon(ctx,[[x,high,z],[x+w,high,z],[x+w,high,z+d],[x,high,z+d]].map(vertex),night ? tint(color,.53,20) : color);
    }
    faces.sort(depthOrder).forEach(face => polygon(ctx,face.xy,face.fill));
    projected = Object.fromEntries(Object.entries(landmarks).map(([key,item])=>[key,vertex(item.point)]));
    for (const [key,[x,y]] of Object.entries(projected)) {
      marker(ctx,Math.round(x),Math.round(y),key === picked);
    }
    if (eased) schedule();
  }
  schedule();
}

const depthOrder = (a,b) => a.depth - b.depth;

function rgb(color) {
  return [1,3,5].map(index => parseInt(color.slice(index,index+2),16));
}
const shades = new Map();
function tint(color,mul,bias = 0) {
  const key = color+":"+mul+":"+bias;
  if (shades.has(key)) return shades.get(key);
  const [r,g,b] = rgb(color).map(value => clamp(Math.round(value*mul+bias),0,255));
  const result = "rgb("+r+","+g+","+b+")";
  shades.set(key,result);
  return result;
}
function toFaces(box,vertex,s,c,night) {
  const {x,y,z,w,h,d,color,glow} = box;
  const pts = [
    [x,y,z],[x+w,y,z],[x+w,y,z+d],[x,y,z+d],
    [x,y+h,z],[x+w,y+h,z],[x+w,y+h,z+d],[x,y+h,z+d]
  ].map(vertex);
  const colorAt = value => night ? glow ? tint(color,1.03,15) : tint(color,value*.54,10) : tint(color,value);
  const faces = [[[4,5,6,7],colorAt(1.08)],
    s > 0 ? [[1,2,6,5],colorAt(.78)] : [[0,3,7,4],colorAt(.78)],
    c > 0 ? [[3,2,6,7],colorAt(.91)] : [[0,1,5,4],colorAt(.91)]];
  return faces.map(([indices,fill]) => {
    const xy = indices.map(index => pts[index]);
    return {xy,fill,depth:xy.reduce((sum,point)=>sum+point[2],0)/xy.length};
  });
}

function polygon(ctx,verts,color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  verts.forEach(([x,y],i) => {
    if (i) ctx.lineTo(Math.round(x),Math.round(y));
    else ctx.moveTo(Math.round(x),Math.round(y));
  });
  ctx.closePath();
  ctx.fill();
}

function marker(ctx,x,y,selected) {
  ctx.fillStyle = "#1c1b40";
  ctx.fillRect(x-4,y-7,8,8);
  ctx.fillRect(x-2,y+1,4,3);
  ctx.fillStyle = selected ? "#ffe68d" : "#f1a2e8";
  ctx.fillRect(x-3,y-6,6,6);
  ctx.fillRect(x-1,y,2,3);
  ctx.fillStyle = "#4f386d";
  ctx.fillRect(x-1,y-4,2,2);
}

function drawSky(ctx,w,h,night) {
  const fill = (color,x,y,width,height) => {
    ctx.fillStyle=color;
    ctx.fillRect(Math.round(x),Math.round(y),Math.ceil(width),Math.ceil(height));
  };
  const bands = night ? ["#292650","#3d3265","#594373","#744b7c"] : ["#9599f4","#b4a9f3","#d3b6f0","#eac5eb"];
  bands.forEach((color,i) => fill(color,0,i*h/4,w,h/4+1));
  if (night) {
    for (let i=0;i<23;i++) {
      const x = ((i*43+17)%w);
      const y = (i*11+8) % Math.max(1,Math.floor(h*.58));
      const size = i%7 === 0 ? 2 : 1;
      fill(i%3 ? "#f7d4fe" : "#c1befc",x,y,size,size);
    }
  }
  const sx=w*.76, sy=h*.21, r=night?8:12;
  for (let dy=-r;dy<=r;dy++) {
    const span=Math.round(Math.sqrt(r*r-dy*dy));
    const shift=dy+2;
    const cut=night && Math.abs(shift)<=r ? 4-Math.floor(Math.sqrt(r*r-shift*shift)) : span+1;
    const width=Math.max(0,Math.min(span+1,cut)+span);
    if(width) fill(night ? "#f4dbff" : dy>4 ? "#ffca9a" : "#ffe2a8",sx-span,sy+dy,width,1);
  }
  const clouds = [[.16,.28,20],[.38,.16,13],[.88,.37,17],[.08,.47,16],[.66,.37,12]];
  for (const [x,y,len] of clouds) {
    fill(night?"#5a4877":"#e6d2ff",w*x,h*y,len,2);
    fill(night?"#624d83":"#f8e2fc",w*x+3,h*y-2,len-7,2);
    fill(night?"#634e82":"#e5cef6",w*x+4,h*y+2,len-4,1);
  }
  const hill = night ? "#8173ae" : "#c0a6e1";
  for (let x=0;x<w;x+=4) {
    const top = Math.round(h*.61 + Math.sin(x*.1)*2 + Math.sin(x*.08)*3);
    fill(hill,x,top,4,h-top);
  }
}

function createCity() {
  const structure = [];
  const tiles = [];
  const marks = [];
  const box = (x,y,z,w,h,d,color,glow = false) => structure.push({x,y,z,w,h,d,color,glow});
  const base = {x:-11,y:-1.35,z:-6,w:22,h:1.35,d:12,color:"#7c70a9"};
  const grass=["#a7d491","#b1da9e","#a1cc87","#b8dc91","#a2d39b"];
  const water=["#69acd5","#71b8e2","#7ac7e8","#74bae9"];
  for (let x=-11;x<11;x++) {
    for (let z=-6;z<6;z++) {
      const n = seed(x,z);
      const river = Math.round(x*.15);
      const creek = [river,river+1].includes(z);
      const road = z===3 || x===0;
      const color = creek ? water[n%water.length] : road ? "#a7a0ca" :
        z === river+2 || z===river-1 ? "#d8d5a8" : grass[n%grass.length];
      tiles.push([x,z,color]);
      if (creek && n%5===0) marks.push({x:x+.24,z:z+.49,w:.55,d:.09,high:.02,color:"#abebf4"});
      if (road && !creek && n%3===0) marks.push({x:x+.14,z:z+.43,w:.49,d:.12,high:.02,color:"#e8ddf5"});
    }
  }
  box(-.5,.03,-1.4,1.03,.15,3.85,"#d9b38d");
  for (const z of [-.95,.2,1.32,2.15]) {
    for (const x of [-.54,.53]) box(x,.15,z,.12,.32,.12,"#7771a8");
  }
  box(-.52,.39,-1.26,.1,.08,3.67,"#a08ac6");
  box(.55,.39,-1.26,.1,.08,3.67,"#a08ac6");

  function tree(x,z,size=1) {
    box(x-.1,0,z-.1,.2,.71*size,.2,"#a57875");
    box(x-.34*size,.48*size,z-.3*size,.68*size,.48*size,.6*size,"#5eaa88");
    box(x-.25*size,.89*size,z-.23*size,.5*size,.37*size,.44*size,"#77bd8e");
  }
  function home(x,z,n) {
    const width=.63 + (n%4)*.13;
    const height=.55 + (n%5)*.14;
    const depth = .59+(n%3)*.15;
    const paint=["#fbb7b5","#f8d2a4","#d3bbf4","#a9dce7","#ffc2d7"];
    box(x,0,z,width,height,depth,paint[n%paint.length]);
    box(x-.07,height,z-.06,width+.14,.16,depth+.12,["#a166a9","#b278a6","#786ba7","#776fae"][n%4]);
    box(x+.13,.29,z+depth-.02,.15,.22,.045,"#ffeac2",true);
    if(n%4===0) box(x+.28,height+.15,z+.19,.23,.18,.24,"#ce99c9");
  }
  for (let x=-10;x<=10;x++) for(let z=-5;z<=5;z++) {
    const n=seed(x,z);
    const river=Math.round(x*.15);
    if (z===3 || Math.abs(z-river)<1.7 || x===0 ||
      (x>=-9 && x<=-3 && z<0) || (x>=2 && x<=7 && z<-1) || (x>=0 && x<=5 && z>=3)) continue;
    if (n%7 < 2 || (Math.abs(x)>8 && n%3===0)) tree(x+.22,z+.27,.65+n%4*.19);
    else if(n%3===0 || (z>1 && n%5<3)) home(x+.07,z+.09,n);
  }
  tree(-8.9,-3.2,1.18); tree(-4.0,-4.7,1.05); tree(7.6,-3.9,1.07); tree(2.1,-4.9,.9);
  // Rockfort rises from a stepped granite hill.
  box(-9.0,0,-4.9,6.9,.55,3.5,"#8581a8");
  box(-8.4,.32,-4.49,5.85,.69,3.3,"#988bb0");
  box(-7.9,.9,-4.15,4.65,.72,2.94,"#a78baa");
  box(-7.3,1.5,-3.92,3.65,.77,2.70,"#b591ad");
  box(-7.21,2.15,-3.66,2.75,.86,2.27,"#bd92ae");
  box(-6.9,2.9,-3.43,2.05,.99,1.82,"#c6a0b1");
  box(-6.57,3.7,-3.1,1.46,.37,1.21,"#edbbc0");
  box(-6.4,4.06,-3.03,1.18,.64,1.06,"#f7cbab");
  box(-6.51,4.69,-3.14,1.4,.19,1.28,"#aa608e");
  box(-6.2,4.87,-2.89,.76,.35,.75,"#f7c99b");
  box(-5.98,5.2,-2.65,.29,.29,.29,"#ffe1a0",true);
  for (let i=0;i<8;i++) box(-3.7-i*.22,.19+i*.21,-1.12-i*.02,.48,.18,.87+i*.06,"#cda6b6");
  // A tiered gopuram and its entrance court.
  box(2.0,.02,-5.5,5.55,.22,3.75,"#e4c3a9");
  box(2.56,.24,-4.96,4.34,.39,2.98,"#f6cbaf");
  box(3.21,.63,-4.74,2.98,1.05,2.03,"#e6a79e");
  const tiers=["#ffca91","#eeb4cf","#b9a6ef","#f4b799","#cba7e8","#ffe0a3"];
  for(let i=0;i<6;i++){
    const width=3.17-i*.43, depth=2.19-i*.27;
    const x=4.7-width/2, z=-3.68-depth/2, y=1.66+i*.49;
    box(x,y,z,width,.22,depth,tiers[i]);
    box(x+.10,y+.22,z+.1,width-.20,.28,depth-.2,tiers[(i+1)%tiers.length]);
    for(let j=0;j<3;j++) box(x+.22+j*(width-.44)/3,y+.26,z+depth-.08,.12,.20,.1,"#ffe3bc",true);
  }
  box(4.59,4.58,-3.8,.27,.36,.25,"#ffe5aa",true);
  // Trichy Junction and the small train below it.
  box(.6,.04,3.43,4.65,.18,1.63,"#d6c6d1");
  box(.86,.20,3.69,4.13,.77,1.33,"#eed2b3");
  box(.74,.96,3.59,4.36,.23,1.55,"#a96eab");
  box(2.38,1.12,4.03,.68,.56,.56,"#d6a7ca");
  for(let i=0;i<7;i++) box(1.03+i*.52,.44,4.96,.26,.31,.06,"#fff0bb",true);
  for(const z of [5.15,5.62]) {
    box(-3.8,0,z,11,.075,.075,"#71688c");
    for(let i=0;i<14;i++) box(-3.6+i*.78,0,z-.08,.18,.055,.23,"#b799a4");
  }
  for(let i=0;i<4;i++){
    const x=-2.36+i*1.28;
    box(x,.1,5.13,1.1,.46,.51,i===0?"#9675c7":"#8acbc9");
    box(x+.08,.54,5.14,.95,.11,.49,"#e2b6ea");
    for(let j=0;j<3;j++) box(x+.13+j*.27,.33,5.61,.13,.13,.05,"#fff2ba",true);
  }
  return {base,tiles,marks,structure};
}
