import * as T from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { activityIcon, activityLabel, escape, personActivity, venueIcon } from '../ui/icons.ts';
import { sun } from '../sim/calendar.ts';
import { personThought } from '../sim/world.ts';
import type { WorldState, Vec2 } from '../sim/types.ts';
import { actors, type Mode, type Selection } from './actors.ts';
import { town } from './town.ts';
import { city, type CityMap } from './city.ts';
import { transit } from './transit.ts';
import { streetLife } from './streets.ts';
import { PLACES, DROPS, type Drop } from './places.ts';
import { traffic } from './traffic.ts';
import { precipitation } from './weather.ts';
import { fireworks } from './fireworks.ts';

export function createScene(root:HTMLElement,w:WorldState,onPick:(s:Selection)=>void,map?:CityMap) {
  const {minX,maxX,minZ,maxZ}=w.bounds;
  const span=Math.max(maxX-minX,maxZ-minZ);
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-1,1,1,-1,1,span*4);
  const input=camera.clone();
  const renderer=new T.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
  const canvas=renderer.domElement;
  canvas.setAttribute('aria-label',w.cityName+' · drag to pan, right-drag to rotate, scroll to zoom');
  root.append(canvas);
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.06;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  renderer.shadowMap.autoUpdate=false;
  const controls=new MapControls(input,canvas);
  controls.maxPolarAngle=1.22; controls.minPolarAngle=.16;
  controls.zoomToCursor=true;
  controls.screenSpacePanning=false;
  // Direct controls set the goal. The rendered camera follows it with a critically
  // damped spring, including while simulation playback is paused.
  const focusPoint=new T.Vector3(), focusVelocity=new T.Vector3();
  const orbit=new T.Vector3(), orbitVelocity=new T.Vector3(), orbitGoal=new T.Vector3();
  const delta=new T.Vector3(), change=new T.Vector3(), spherical=new T.Spherical();
  let lastFrame=performance.now();
  function spring(value:T.Vector3,velocity:T.Vector3,goal:T.Vector3,dt:number) {
    const frequency=18, decay=Math.exp(-frequency*dt);
    delta.copy(value).sub(goal);
    change.copy(velocity).addScaledVector(delta,frequency).multiplyScalar(dt);
    value.copy(goal).addScaledVector(delta.add(change),decay);
    velocity.addScaledVector(change,-frequency).multiplyScalar(decay);
  }
  const real=map ? city(scene,w,map) : undefined, life=real && streetLife(scene,w,real.streets), trains=real && transit(scene,w,real.transit);
  const landscape=real ?? town(scene,w), crowd=actors(scene,w), vehicles=map ? noTraffic : traffic(scene,w), weather=precipitation(scene), show=fireworks(scene,w);
  const hemi=new T.HemisphereLight(0xd7eaff,0x9d8f85), key=new T.DirectionalLight();
  key.castShadow=true; key.shadow.mapSize.set(2048,2048);
  Object.assign(key.shadow.camera,{near:10,far:span*3});
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.bias=-.00018;
  scene.add(hemi,key,key.target);
  const sky=new T.Color(), haze=new T.Fog(0xffffff,span*1.47,span*2.27);
  scene.background=sky; scene.fog=haze;
  const peach=new T.Color(0xe7a090), blue=new T.Color(0xb7d3eb), noon=new T.Color(0xffe9c6);
  const moon=new T.Color(0x9bb9ff), warm=new T.Color(0xffa86b), ambient=new T.Color(0xd9ebff), groundDay=new T.Color(0xaf9e8c);
  const direction=new T.Vector3();
  let lastTime=-1, lastShadow=-1, places=w.places.length, builds=w.counters.builds, sites=w.counters.sites, near=false;
  let shadowExtent=0, lights=0, dark=0, daylight=1, hemiBase=1;
  function illuminate() {
    const s=sun(w.t), day=T.MathUtils.smoothstep(s.elev,-9,14);
    const dusk=Math.exp(-Math.pow((s.elev-1.5)/7,2)), cloud=w.weather.cloud;
    const darkness=1-T.MathUtils.smoothstep(s.elev,-5,4.5);
    crowd.headlights(darkness);
    vehicles.headlights(darkness);
    life?.headlights(darkness); trains?.lights(darkness);
    lights=w.outage ? 0 : darkness; dark=darkness; daylight=day;
    sky.setHex(0x29364f).lerp(blue,day).lerp(peach,dusk*.48);
    haze.color.copy(sky);
    key.color.copy(moon).lerp(noon,day).lerp(warm,dusk*.82);
    key.intensity=(.11+2.27*day+dusk*.58)*(1-cloud*.55);
    hemi.color.setHex(0xa7bbdf).lerp(ambient,day);
    hemi.groundColor.setHex(0x8592a8).lerp(groundDay,day);
    hemi.intensity=hemiBase=.83+day*(.74+cloud*.38);
    direction.set(Math.sin(s.az),Math.max(.24,Math.tan(s.elev*Math.PI/180)),Math.cos(s.az)).multiplyScalar(span*1.05);
  }
  function shadow() {
    const at=walk.on ? eye.position : focusPoint;
    const half=walk.on ? 140 : Math.min(span*.89,Math.max(32,Math.hypot(width,height)/camera.zoom*.66/Math.cos(orbit.y)));
    const moved=Math.abs(at.x-key.target.position.x)+Math.abs(at.z-key.target.position.z);
    if (lastShadow>=0 && w.t-lastShadow<8 && moved<shadowExtent*.14 && Math.abs(half-shadowExtent)<shadowExtent*.12) return;
    shadowExtent=half;
    key.target.position.set(at.x,0,at.z);
    key.position.copy(key.target.position).add(direction);
    const frustum=key.shadow.camera;
    Object.assign(frustum,{left:-half,right:half,top:half,bottom:-half});
    frustum.updateProjectionMatrix();
    // NYC shadow depth spans tens of kilometres. A fixed depth bias detached
    // shadows by metres at eye level. Tie it to a fraction of one shadow texel.
    if (real) key.shadow.bias=-Math.min(.00018,half*.00035/(frustum.far-frustum.near));
    key.shadow.normalBias=T.MathUtils.clamp(half/1050,.035,.24);
    renderer.shadowMap.needsUpdate=true;
    lastShadow=w.t;
  }
  // ---- walk mode: a first-person view at eye height; look and wander, nothing to win (WASD/arrows or the
  // on-screen stick to move, Shift to hurry, drag to look). Buildings and water stop you; the sim keeps running.
  const eye=new T.PerspectiveCamera(70,1,.25,3000);
  eye.rotation.order='YXZ';
  const streetView=new T.Frustum(), clip=new T.Matrix4(), bounds=new T.Box3(), corner=new T.Vector3();
  // The bounding spheres of Manhattan-wide instances reach well into Brooklyn. Test the actual
  // static bounds as well, so street views there don't pay for every rooftop tank and shop sign.
  const cityBatches=real ? scene.children.flatMap(mesh=>
    mesh instanceof T.InstancedMesh && mesh.frustumCulled && mesh.instanceMatrix.usage===T.StaticDrawUsage
      && mesh.boundingSphere && mesh.boundingSphere.radius>1500
      ? [{mesh,box:new T.Box3().setFromObject(mesh).expandByScalar(150)}] : []) : [];
  const walk={on:false,x:0,z:0,yaw:0,pitch:0,mx:0,mz:0,run:false,fogNear:0,fogFar:0,zoom:1,settle:null as Drop|null};
  // Walk collisions use the last drawn positions of residents on either map and both NYC sidewalk crowds.
  const personAt=(x:number,z:number,from?:Vec2)=>crowd.personAt(x,z,from)
    || !!life?.personAt(x,z,from) || !!real?.walkers.personAt(x,z,from);
  const obstacle=(x:number,z:number)=>real ? real.solid(x,z) || !!life?.carAt(x,z) || real.traffic.carAt(x,z)
    : x<minX || x>maxX || z<minZ || z>maxZ;
  const solid=(x:number,z:number)=>personAt(x,z) || obstacle(x,z);
  const stick=document.createElement('div');
  stick.className='walk-stick'; stick.hidden=true; stick.innerHTML='<span></span>';
  stick.setAttribute('aria-label','Move: drag the stick');
  const hint=document.createElement('div');
  hint.className='glass walk-hint'; hint.hidden=true;
  root.append(stick,hint);
  let stickId=-1, stickX=0, stickY=0, lookId=-1, lookX=0, lookY=0;
  stick.addEventListener('pointerdown',e=>{ e.stopPropagation(); stickId=e.pointerId; stick.setPointerCapture(e.pointerId); const b=stick.getBoundingClientRect(); stickX=b.left+b.width/2; stickY=b.top+b.height/2; });
  stick.addEventListener('pointermove',e=>{
    if (e.pointerId!==stickId) return;
    const dx=e.clientX-stickX, dy=e.clientY-stickY, L=Math.hypot(dx,dy), k=Math.min(1,L/48)/(L||1);
    walk.mx=dx*k; walk.mz=dy*k; walk.run=L>60;
    stick.querySelector('span')!.style.transform=`translate(${walk.mx*30}px,${walk.mz*30}px)`;
  });
  const release=(e:PointerEvent)=>{ if (e.pointerId!==stickId) return; stickId=-1; walk.mx=walk.mz=0; walk.run=false; stick.querySelector('span')!.style.transform=''; };
  stick.addEventListener('pointerup',release); stick.addEventListener('pointercancel',release);
  /** The nearest spot to (x, z) that isn't inside a building or in the water, searched outward in rings. */
  function freeSpot(x:number,z:number) {
    for (let r=0;r<=400;r+=3) for (let k=0,n=Math.max(1,Math.round(r*1.2));k<n;k++) {
      const a=k/n*Math.PI*2, px=x+Math.cos(a)*r, pz=z+Math.sin(a)*r;
      if (!solid(px,pz) && !solid(px+1.2,pz) && !solid(px-1.2,pz) && !solid(px,pz+1.2) && !solid(px,pz-1.2)) return [px,pz];
    }
    return [x,z];
  }
  /** Lands a drop-zone walker once the buildings there have loaded, so the free-spot search can see them. */
  function land() {
    const d=walk.settle!;
    if (real && !real.ready(d.x,d.z)) return;
    [walk.x,walk.z]=freeSpot(d.x,d.z);
    if (d.shore) {                              // out to the water's edge, toward the view
      const L=Math.hypot(d.faceX-walk.x,d.faceZ-walk.z)||1, ux=(d.faceX-walk.x)/L, uz=(d.faceZ-walk.z)/L;
      let o=0; while (o<800 && real?.land(walk.x+ux*(o+6),walk.z+uz*(o+6))) o+=2;
      [walk.x,walk.z]=freeSpot(walk.x+ux*o,walk.z+uz*o);
    }
    walk.yaw=Math.atan2(-(d.faceX-walk.x),-(d.faceZ-walk.z));   // forward is (−sin yaw, −cos yaw)
    outlook(d.shore);
    walk.settle=null;
  }
  /** Street-level haze; at a waterfront the view opens up across the water to the far shore's skyline. */
  function outlook(wide:boolean) {
    haze.near=wide ? 2500 : 260; haze.far=wide ? 24000 : 1500;   // wide: a clear day across the harbour (St. George to the Battery is 8 km)
    eye.far=wide ? 20000 : haze.far; eye.updateProjectionMatrix();
  }
  function streetLanding() {
    // start on the nearest street, at the kerb, looking along it
    let bd=Infinity, sx=focusPoint.x, sz=focusPoint.z, yaw=orbit.z;
    for (const r of w.roads) {
      const A=w.nodes[r.a], B=w.nodes[r.b], dx=B.x-A.x, dz=B.z-A.z, L2=dx*dx+dz*dz||1;
      const t=T.MathUtils.clamp(((focusPoint.x-A.x)*dx+(focusPoint.z-A.z)*dz)/L2,0,1), px=A.x+dx*t, pz=A.z+dz*t;
      const d=Math.hypot(px-focusPoint.x,pz-focusPoint.z);
      if (d<bd) {
        // walk out from the middle of the street to the building line, then step back onto the sidewalk
        const L=Math.sqrt(L2), nx=-dz/L, nz=dx/L;
        let o=4; while (o<30 && !solid(px+nx*o,pz+nz*o)) o+=.5;
        o=o<30 ? Math.max(4,o-2) : 7;
        bd=d; sx=px+nx*o; sz=pz+nz*o; yaw=Math.atan2(-dx,-dz);
      }
    }
    // outer boroughs: the nearest street from the map tiles, on its sidewalk, looking along it
    const st=bd>=300 ? real?.walkers.street(focusPoint.x,focusPoint.z) : undefined;
    if (st) { sx=st.x; sz=st.z; yaw=st.yaw; }
    [walk.x,walk.z]=freeSpot(bd<300 || st ? sx : focusPoint.x,bd<300 || st ? sz : focusPoint.z);
    // A snapped sidewalk can end directly at a wall. Face along the open side
    // of the street, or look for a clear bearing if both ends are blocked.
    const blocked=(a:number)=>{
      if (!real) return false;
      const dx=Math.sin(a), dz=Math.cos(a);
      for (let d=.5;d<=8;d+=.5) if (real.solid(walk.x-dx*d,walk.z-dz*d)) return true;
      return false;
    };
    if (blocked(yaw)) yaw+=Math.PI;
    if ((bd>=300 && !st) || blocked(yaw)) {
      let far=-1;
      for (let k=0;k<24;k++) {
        const a=k/24*Math.PI*2, fx=-Math.sin(a), fz=-Math.cos(a);
        let o=2; while (o<160 && !solid(walk.x+fx*o,walk.z+fz*o)) o+=2;
        if (o>far) { far=o; yaw=a; }
      }
    }
    walk.yaw=yaw; walk.pitch=-.03;
    waitingForStreet=false;
  }
  let waitingForStreet=false;
  function setWalk(on:boolean,to?:Drop) {
    if (on && walk.on && to) { waitingForStreet=false; walk.x=to.x; walk.z=to.z; walk.settle=to; return; }
    if (on===walk.on) return;
    walk.on=on; controls.enabled=!on; hideTip();
    const touch=matchMedia('(pointer: coarse)').matches;
    stick.hidden=!on || !touch; hint.hidden=!on;
    root.classList.toggle('walking',on);
    document.querySelector('[data-action="walk"]')?.setAttribute('aria-pressed',String(on));
    if (on && to) { walk.x=to.x; walk.z=to.z; walk.settle=to; walk.pitch=-.03; }
    else if (on) {
      // Wait for collisions and the nearest sidewalk, just as for named walk drops.
      walk.x=focusPoint.x; walk.z=focusPoint.z;
      waitingForStreet=!!real && !real.ready(walk.x,walk.z);
      if (!waitingForStreet) streetLanding();
    }
    if (on) {
      walk.zoom=input.zoom; walk.fogNear=haze.near; walk.fogFar=haze.far; outlook(false);
      hint.innerHTML=touch ? '<strong>Walking</strong><span>Left stick to move · drag to look · tap people to meet them</span><button data-action="walk-exit">Exit</button>'
        : '<strong>Walking</strong><span>WASD or arrows to move · Shift to hurry · drag to look · Esc to exit</span><button data-action="walk-exit">Exit</button>';
    } else {
      walk.settle=null; waitingForStreet=false;
      haze.near=walk.fogNear; haze.far=walk.fogFar;
      center({x:walk.x,z:walk.z}); input.zoom=walk.zoom; input.updateProjectionMatrix();
    }
    lastShadow=-1;
  }
  hint.addEventListener('click',e=>{ if ((e.target as Element).closest('[data-action="walk-exit"]')) setWalk(false); });
  /** Moves the walker; walls stop each axis on its own so you slide along a facade instead of sticking to it. */
  function stroll(dt:number) {
    const speed=walk.run ? 7 : 2.4, s=Math.sin(walk.yaw), c=Math.cos(walk.yaw);
    const dx=(walk.mx*c+walk.mz*s)*speed*dt, dz=(-walk.mx*s+walk.mz*c)*speed*dt;
    // People use a combined body radius, so probe the centre even on diagonal steps.
    const R=.45, blocked=(x:number,z:number)=>personAt(x,z,walk)
      || obstacle(x+Math.sign(dx)*R,z) || obstacle(x,z+Math.sign(dz)*R);
    if (dx && !blocked(walk.x+dx,walk.z)) walk.x+=dx;
    if (dz && !blocked(walk.x,walk.z+dz)) walk.z+=dz;
    eye.position.set(walk.x,1.62,walk.z);
    eye.rotation.set(walk.pitch,walk.yaw,0);
    eye.updateMatrixWorld();
    streetView.setFromProjectionMatrix(clip.multiplyMatrices(eye.projectionMatrix,eye.matrixWorldInverse));
    bounds.makeEmpty().expandByPoint(eye.position);
    for (let i=0;i<4;i++) bounds.expandByPoint(corner.set(i&1 ? 1 : -1,i&2 ? 1 : -1,1).unproject(eye));
  }
  const offset=new T.Vector3(), ray=new T.Raycaster(), pointer=new T.Vector2();
  let width=0,height=0,fit=1,portrait=false;
  const phone=matchMedia('(max-width: 760px)');
  function frameSelection() {
    for (const lens of [camera,input]) {
      // Place the subject in the exposed map beside or above the inspector.
      if (state.selected) lens.setViewOffset(width,height,phone.matches ? 0 : Math.min(width*.12,142),
        phone.matches ? height*.19 : 0,width,height);
      else if (lens.view?.enabled) lens.clearViewOffset();
    }
  }
  function resize() {
    const original=input.zoom/fit;
    const wasPortrait=portrait;
    width=innerWidth; height=innerHeight;
    portrait=height>width*1.25;
    renderer.setPixelRatio(Math.min(devicePixelRatio,1.75)); renderer.setSize(width,height);
    for (const lens of [camera,input]) Object.assign(lens,{left:-width/2,right:width/2,top:height/2,bottom:-height/2});
    const previous=fit;
    fit=portrait ? Math.min(width/((maxZ-minZ)*.79),height/(span*.86)) :
      Math.min(width/(span*.89),height/((maxZ-minZ)*.70));
    controls.minZoom=fit*(real ? .3 : .57); controls.maxZoom=height/22;
    input.zoom=T.MathUtils.clamp(fit*original,controls.minZoom,controls.maxZoom);
    orbit.x+=Math.log(fit/previous);
    camera.zoom=Math.exp(orbit.x);
    camera.updateProjectionMatrix();
    input.updateProjectionMatrix();
    eye.aspect=width/height; eye.updateProjectionMatrix();
    frameSelection();
    if (portrait!==wasPortrait && Math.abs(original-1)<.01) overview(true);
    lastShadow=-1;
  }
  function overview(instant=false) {
    controls.target.set(0,0,0);
    if (portrait) input.position.set(span*.78,span*1.32,span*.05);
    else input.position.set(span*.48,span*.93,span*1.12);
    input.zoom=fit; input.updateProjectionMatrix(); controls.update();
    if (instant) updateCamera(0,true);
  }
  function updateCamera(dt:number,instant=false) {
    const radius=offset.copy(input.position).sub(controls.target).length();
    const pitch=controls.getPolarAngle()-.20*T.MathUtils.smoothstep(input.zoom/fit,2,7.5);
    const azimuth=controls.getAzimuthalAngle();
    const angle=azimuth+Math.round((orbit.z-azimuth)/(2*Math.PI))*2*Math.PI;
    orbitGoal.set(Math.log(input.zoom),Math.max(.16,pitch),angle);
    if (instant) {
      focusPoint.copy(controls.target); orbit.copy(orbitGoal);
      focusVelocity.setScalar(0); orbitVelocity.setScalar(0);
    } else {
      spring(focusPoint,focusVelocity,controls.target,dt);
      spring(orbit,orbitVelocity,orbitGoal,dt);
    }
    camera.zoom=Math.exp(orbit.x);
    camera.position.setFromSpherical(spherical.set(radius,orbit.y,orbit.z)).add(focusPoint);
    camera.lookAt(focusPoint);
    camera.updateProjectionMatrix();
  }
  function center(pos:Vec2) {
    offset.set(pos.x,0,pos.z).sub(controls.target); input.position.add(offset); controls.target.add(offset);
  }
  const state={mode:'activity' as Mode, topic:0, selected:null as Selection, follow:false};
  resize(); overview(true); window.addEventListener('resize',resize);
  const tip=document.createElement('div');
  tip.className='glass tooltip'; tip.hidden=true; root.append(tip);
  // ---- place names on the map: the drop zones always, boroughs from afar, landmarks, and neighbourhoods up close
  const tags=document.createElement('div'); tags.className='place-tags';
  type Tag={el:HTMLButtonElement; x:number; z:number; tier:number; w:number; h:number};
  const tagList:Tag[]=[], spot=new T.Vector3();
  function flyTo(x:number,z:number,metres:number) {
    state.follow=false; center({x,z});
    input.zoom=T.MathUtils.clamp(Math.min(width,height)/metres,controls.minZoom,controls.maxZoom);
    input.updateProjectionMatrix();
  }
  if (real && map) {
    canvas.after(tags);
    const add=(name:string,x:number,z:number,tier:number,metres:number,kind:string)=>{
      const el=document.createElement('button');
      el.className='place-tag '+kind; el.textContent=name; el.hidden=true; el.title='Go to '+name;
      el.addEventListener('click',()=>flyTo(x,z,metres));
      tags.append(el); tagList.push({el,x,z,tier,w:0,h:0});
    };
    for (const p of PLACES) add(p.name,p.x,p.z,p.star ? 0 : p.kind==='borough' ? 1 : 2,p.view,p.star ? 'star' : p.kind);
    const named=new Set(PLACES.map(p=>p.name.toLowerCase()));
    for (const [name,x,z] of map.labels) if (!named.has(name.toLowerCase())) add(name,x,z,3,1800,'hood');
    tagList.sort((a,b)=>a.tier-b.tier);       // earlier tags win when two would overlap
  }
  /** Puts each place name over its spot, hiding the ones that don't fit this zoom or would cover a more important one. */
  function placeTags() {
    tags.hidden=walk.on;
    if (walk.on || !tagList.length) return;
    const metres=Math.min(width,height)/camera.zoom, boxes:number[]=[];
    for (const t of tagList) {
      let show=metres>260 && (t.tier===0 || (t.tier===1 ? metres>7000 : t.tier===2 ? metres<40000 : metres<9000 && !phone.matches));
      if (show) {
        spot.set(t.x,0,t.z).project(camera);
        let sx=(spot.x+1)/2*width, sy=(1-spot.y)/2*height, away='';
        if (!t.w) { t.el.hidden=false; t.w=t.el.offsetWidth+(t.tier===0 ? 16 : 0); t.h=t.el.offsetHeight; }
        const inside=sx>=t.w/2+4 && sx<=width-t.w/2-4 && sy>=t.h/2+4 && sy<=height-t.h/2-4;
        if (!inside && t.tier===0) {
          // a drop zone off the screen: keep it at the edge, pointing the way
          const a=Math.atan2(sy-height/2,sx-width/2);
          away='→↘↓↙←↖↑↗'[(Math.round(a/(Math.PI/4))+8)%8];
          const top=phone.matches ? 150 : 118, bottom=phone.matches ? 90 : 64, left=phone.matches ? 12 : 70;
          sx=T.MathUtils.clamp(sx,t.w/2+left,width-t.w/2-12); sy=T.MathUtils.clamp(sy,t.h/2+top,height-t.h/2-bottom);
        }
        if (t.el.dataset.away!==away) t.el.dataset.away=away;
        if (!inside && !away) show=false;
        else {
          const x0=sx-t.w/2;
          let y0=sy-t.h/2;
          const clash=()=>{
            for (let i=0;i<boxes.length;i+=4) if (x0<boxes[i+2]+6 && x0+t.w+6>boxes[i] && y0<boxes[i+3]+3 && y0+t.h+3>boxes[i+1]) return true;
            return false;
          };
          // edge pointers stack instead of hiding each other
          if (away) for (let k=0;k<4 && clash();k++) y0+=(sy>height/2 ? -1 : 1)*(t.h+6);
          if (clash()) show=false;
          if (show) { boxes.push(x0,y0,x0+t.w,y0+t.h); t.el.style.transform=`translate(${x0.toFixed(1)}px,${y0.toFixed(1)}px)`; }
        }
      }
      if (t.el.hidden===show) t.el.hidden=!show;
    }
    return boxes;
  }
  type TruckHit={kind:'truck'; name:string; detail:string};
  function hit(x:number,y:number,touch=false):Selection|TruckHit {
    pointer.set(x/width*2-1,1-y/height*2);
    ray.setFromCamera(pointer,walk.on ? eye : camera);
    const hit=landscape.pick(ray.ray);
    const occlusion=hit && !hit.place.outdoor ? hit.distance : Infinity;
    const truck=vehicles.pick(ray.ray,occlusion);
    if (truck) return {kind:'truck',...truck};
    const id=crowd.pick(walk.on ? eye : camera,pointer.x,pointer.y,ray.ray,occlusion,touch ? 16 : 11);
    if (id!==-1) return {kind:'person',id};
    return hit ? {kind:'place',id:hit.place.id} : null;
  }
  let startX=0,startY=0, multi=false, hoverTimer=0;
  function hideTip() { clearTimeout(hoverTimer); tip.hidden=true; }
  function showTip(x:number,y:number) {
    tip.hidden=false;
    tip.style.left=Math.min(width-tip.offsetWidth-8,x+12)+'px';
    tip.style.top=Math.max(6,Math.min(height-tip.offsetHeight-8,y-tip.offsetHeight-8))+'px';
  }
  function showTruck(truck:TruckHit,x:number,y:number) {
    tip.innerHTML=`<div><strong>${escape(truck.name)}</strong><span>${escape(truck.detail)}</span></div>`;
    showTip(x,y);
  }
  canvas.addEventListener('pointerleave',hideTip);
  canvas.addEventListener('wheel',hideTip,{passive:true});
  canvas.addEventListener('pointermove',e=>{
    if (walk.on && e.pointerId===lookId) {
      const k=(e.pointerType==='touch' ? 2.4 : 1.7)/height;
      walk.yaw+=(e.clientX-lookX)*k*1.4; walk.pitch=T.MathUtils.clamp(walk.pitch+(e.clientY-lookY)*k*1.4,-1.2,1.2);
      lookX=e.clientX; lookY=e.clientY;
    }
    hideTip();
    if (e.buttons && Math.hypot(startX-e.clientX,startY-e.clientY)>5) state.follow=false;
    if (e.buttons || e.pointerType!=='mouse') return;
    hoverTimer=window.setTimeout(()=>{
      const s=hit(e.clientX,e.clientY);
      if (!s) return;
      if (s.kind==='truck') { showTruck(s,e.clientX,e.clientY); return; }
      if (s.kind==='person') {
        const p=w.people[s.id];
        const activity=personActivity(w,p), thought=personThought(w,p);
        const detail=thought.toLowerCase()===activityLabel(p.activity).toLowerCase() ? '' : thought;
        tip.innerHTML=activityIcon(p.activity)+`<div><strong>${escape(p.first+' '+p.last)}</strong>
          <span>${escape(activity)}</span>${detail ? `<small>${escape(detail)}</small>` : ''}</div>`;
      } else {
        const place=w.places[s.id];
        let present=0;
        for (const p of w.people) if (p.alive && p.mode==='at' && p.placeId===s.id) present++;
        tip.innerHTML=venueIcon(place.kind)+`<div><strong>${escape(place.name)}</strong><span>${present} here</span></div>`;
      }
      showTip(e.clientX,e.clientY);
    },280);
  });
  canvas.addEventListener('pointerdown',e=>{
    hideTip();
    if (walk.on && lookId<0) { lookId=e.pointerId; lookX=e.clientX; lookY=e.clientY; }
    if (!e.isPrimary) { multi=true; return; }
    startX=e.clientX; startY=e.clientY; multi=false;
  });
  const endLook=(e:PointerEvent)=>{ if (e.pointerId===lookId) lookId=-1; };
  canvas.addEventListener('pointercancel',endLook);
  canvas.addEventListener('pointerup',e=>{
    endLook(e);
    if (multi || e.button!==0 || Math.hypot(startX-e.clientX,startY-e.clientY)>5) return;
    const s=hit(e.clientX,e.clientY,e.pointerType==='touch');
    if (s?.kind==='truck') showTruck(s,e.clientX,e.clientY);
    else onPick(s);
  });
  function sync() {
    landscape.sync(); vehicles.sync(); places=w.places.length; builds=w.counters.builds; sites=w.counters.sites;
    lastTime=lastShadow=-1;
  }
  return {
    state, sync, frameSelection, beforeStep:crowd.beforeStep,
    overview,
    get walking() { return walk.on; },
    /** where "walk around" can drop you (real maps only) */
    drops:real ? DROPS : [],
    /** the borough under the view (or the walker), 0 off land or on the small-town map */
    borough() { const p=walk.on ? walk : focusPoint; return real ? real.borough(p.x,p.z) : 0; },
    walk:setWalk,
    /** keyboard movement: x right, z back, each −1…1 */
    steer(x:number,z:number,run:boolean) { if (stickId<0) { walk.mx=x; walk.mz=z; walk.run=run; } },
    zoom(factor:number) {
      input.zoom=T.MathUtils.clamp(input.zoom*factor,controls.minZoom,controls.maxZoom);
      input.updateProjectionMatrix();
    },
    pan(x:number,z:number) {
      state.follow=false;
      const angle=controls.getAzimuthalAngle(), s=Math.sin(angle), c=Math.cos(angle);
      const target=controls.target;
      center({x:target.x+(x*c+z*s)/input.zoom,z:target.z+(-x*s+z*c)/input.zoom});
    },
    focus(s:NonNullable<Selection>) {
      const target=s.kind==='person' ? crowd.anchor(s.id) : w.places[s.id];
      center(target);
      input.zoom=Math.max(input.zoom,height/115);
      if (phone.matches && 'w' in target) {
        const available=Math.min(width*.88,height*.31);
        input.zoom=Math.min(input.zoom,available/Math.hypot(target.w,target.d));
      }
      input.zoom=T.MathUtils.clamp(input.zoom,controls.minZoom,controls.maxZoom);
      input.updateProjectionMatrix();
    },
    draw(alpha:number,dt:number) {
      if (places!==w.places.length || builds!==w.counters.builds || sites!==w.counters.sites) sync();
      controls.update();
      const now=performance.now();
      const frame=Math.min(.075,(now-lastFrame)/1000);
      if (!walk.on) updateCamera(frame);
      lastFrame=now;
      const detailed=walk.on || camera.zoom>(near ? .90 : 1.02);
      const stepped=lastTime!==w.t, lodChanged=near!==detailed;
      near=detailed;
      if (stepped) {
        illuminate();
        landscape.residents();
        lastTime=w.t;
      }
      if (stepped || lodChanged) landscape.update(w.weather.snowDepth,lights,near,w.t,dark);
      if (lodChanged) lastShadow=-1;
      landscape.mood(state.mode==='mood');
      // Streaming hook. Keep the last complete frame while loading a cold walk landing.
      if (walk.on && real && (waitingForStreet || walk.settle) && !real.ready(walk.x,walk.z)) {
        real.view(walk.x,walk.z,1500);
        lastShadow=-1;
        return;
      }
      if (walk.on) {
        if (waitingForStreet) streetLanding();
        if (walk.settle) land();
        stroll(frame);
      }
      shadow();
      const around=walk.on ? eye.position : focusPoint;
      const radius=walk.on ? 480 : 40+Math.hypot(width,height)/camera.zoom/(2*Math.cos(orbit.y));
      crowd.draw(alpha,walk.on ? .02 : 1/camera.zoom,renderer.getPixelRatio(),state.mode,state.topic,state.selected,state.follow && !walk.on,around,radius);
      vehicles.draw(alpha);
      life?.draw(alpha,dt,around,radius,walk.on ? streetView : undefined); trains?.draw(dt,around,walk.on ? 1500 : radius);
      real?.traffic.draw(dt,around,radius); real?.walkers.draw(dt,around,radius);   // the outer boroughs' streets, streamed with the tiles
      // Streaming hook. A newly published tile must also appear in the cached shadow map.
      if (real?.view(around.x,around.z,walk.on ? 1500 : radius,walk.on ? undefined : camera))
        renderer.shadowMap.needsUpdate=true;
      if (walk.on) { /* the walker moves the view, not the map camera */ }
      else if (state.follow && state.selected?.kind==='person') center(crowd.anchor(state.selected.id));
      else {
        const target=controls.target;
        const B=real?.extent ?? w.bounds;   // real maps: pan anywhere in the city, not just the simulated borough
        offset.set(T.MathUtils.clamp(target.x,B.minX,B.maxX)-target.x,0,T.MathUtils.clamp(target.z,B.minZ,B.maxZ)-target.z);
        target.add(offset); input.position.add(offset);
      }
      landscape.weather(w.weather,dt,w.t,daylight,camera.zoom*renderer.getPixelRatio());
      const burst=show(dt,camera.zoom*renderer.getPixelRatio());
      hemi.intensity=hemiBase+burst*.5*dark;
      weather(w.weather,dt,around,walk.on ? 90 : Math.max(width,height)/camera.zoom,renderer.getPixelRatio());
      real?.labels.draw(camera,walk.on ? eye : null,tags,placeTags());  // street names share place-tag collision boxes
      for (const {mesh,box} of cityBatches) mesh.visible=!walk.on || bounds.intersectsBox(box);
      renderer.render(scene,walk.on ? eye : camera);
    },
  };
}
export type View = ReturnType<typeof createScene>;

// Real maps don't run the small town's through traffic (its gates, trains and river boats are Millbrook's).
const noTraffic:ReturnType<typeof traffic>={
  sync() {}, draw() {}, headlights() {}, pick:()=>null,
} as unknown as ReturnType<typeof traffic>;
