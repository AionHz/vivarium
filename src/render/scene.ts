import * as T from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { activityIcon, escape } from '../ui/icons.ts';
import { sun } from '../sim/calendar.ts';
import type { WorldState, Vec2 } from '../sim/types.ts';
import { actors, type Mode, type Selection } from './actors.ts';
import { town } from './town.ts';

function precipitation(scene:T.Scene) {
  const max=5400;
  const snow=new T.BufferGeometry(), rain=new T.BufferGeometry();
  const flakes=new T.BufferAttribute(new Float32Array(max*3),3);
  const drops=new T.BufferAttribute(new Float32Array(max*6),3);
  snow.setAttribute('position',flakes); rain.setAttribute('position',drops);
  const points=new T.Points(snow,new T.PointsMaterial({size:2,sizeAttenuation:false,transparent:true,opacity:.75,depthWrite:false}));
  const lines=new T.LineSegments(rain,new T.LineBasicMaterial({color:0xb0cfea,transparent:true,opacity:.55,depthWrite:false}));
  points.frustumCulled=lines.frustumCulled=false;
  scene.add(points,lines);
  const seed=new Float32Array(max*3);
  for (let i=0;i<seed.length;i++) seed[i]=Math.random();
  return (w:WorldState, seconds:number, target:T.Vector3, span:number) => {
    const ww=w.weather;
    points.visible=ww.snow>.05; lines.visible=ww.rain>.05;
    if (!points.visible && !lines.visible) return;
    const n=Math.floor(max*ww.snow), m=Math.floor(max*ww.rain);
    const size=span*1.45, h=Math.min(85,span*.37);
    for (let i=0;i<Math.max(n,m);i++) {
      const x=target.x+((seed[i*3]+ww.wind*seconds*4/size)%1-.5)*size;
      const z=target.z+(seed[i*3+1]-.5)*size;
      const y=seed[i*3+2]*h;
      if (i<n) flakes.setXYZ(i,x+Math.sin(i+seconds),h-(y+seconds*2.4)%h,z);
      if (i<m) {
        const top=h-(y+seconds*21)%h;
        drops.setXYZ(2*i,x,top,z); drops.setXYZ(2*i+1,x+.35,top-2,z);
      }
    }
    snow.setDrawRange(0,n); rain.setDrawRange(0,2*m);
    flakes.needsUpdate=drops.needsUpdate=true;
  };
}

export function createScene(root:HTMLElement,w:WorldState,onPick:(s:Selection)=>void) {
  const {minX,maxX,minZ,maxZ}=w.bounds;
  const span=Math.max(maxX-minX,maxZ-minZ);
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-1,1,1,-1,1,span*4);
  const renderer=new T.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
  const canvas=renderer.domElement;
  canvas.setAttribute('aria-label',w.cityName+' · drag to pan, right-drag to rotate, scroll to zoom');
  root.append(canvas);
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  renderer.shadowMap.autoUpdate=false;
  const controls=new MapControls(camera,canvas);
  controls.maxPolarAngle=1.22; controls.minPolarAngle=.16;
  controls.enableDamping=true; controls.dampingFactor=.14; controls.zoomToCursor=true;
  controls.screenSpacePanning=false;
  const landscape=town(scene,w), crowd=actors(scene,w), weather=precipitation(scene);
  const hemi=new T.HemisphereLight(0xf2f8ff,0x9d8f85), key=new T.DirectionalLight();
  key.castShadow=true; key.shadow.mapSize.set(2048,2048);
  Object.assign(key.shadow.camera,{left:-span/2,right:span/2,top:span/2,bottom:-span/2,near:10,far:span*2.5});
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias=.23; key.shadow.bias=-.00025;
  scene.add(hemi,key);
  const sky=new T.Color(), haze=new T.Fog(0xffffff,span*1.47,span*2.27);
  scene.background=sky; scene.fog=haze;
  const peach=new T.Color(0xf5b09b), blue=new T.Color(0xbddaf0), noon=new T.Color(0xfff1d6);
  const moon=new T.Color(0x8daeff), warm=new T.Color(0xffaa68), ambient=new T.Color(0xe6f2ff);
  let lastTime=-1, lastShadow=-1, places=w.places.length, builds=w.counters.builds, near=false;
  function illuminate() {
    const s=sun(w.t), day=T.MathUtils.smoothstep(s.elev,-9,14);
    const dusk=Math.exp(-Math.pow(s.elev/7,2)), cloud=w.weather.cloud;
    const darkness=1-T.MathUtils.smoothstep(s.elev,-5,5);
    crowd.headlights(darkness);
    const lights=w.outage ? 0 : darkness;
    sky.setHex(0x1b2948).lerp(blue,day).lerp(peach,dusk*.68);
    haze.color.copy(sky);
    key.color.copy(moon).lerp(noon,day).lerp(warm,dusk*.9);
    key.intensity=(.48+1.73*day+dusk*.55)*(1-cloud*.45);
    hemi.color.setHex(0x849cd6).lerp(ambient,day);
    hemi.intensity=.62+day*1.23;
    landscape.update(w.weather.snowDepth,lights,near);
    if (lastShadow<0 || w.t-lastShadow>=8) {
      key.position.set(span*1.05*Math.sin(s.az),span*1.05*Math.max(.28,Math.tan(s.elev*Math.PI/180)),span*1.05*Math.cos(s.az));
      renderer.shadowMap.needsUpdate=true; lastShadow=w.t;
    }
    lastTime=w.t;
  }
  const offset=new T.Vector3(), ray=new T.Raycaster(), pointer=new T.Vector2();
  let width=0,height=0,fit=1,portrait=false;
  const phone=matchMedia('(max-width: 760px)');
  // The phone inspector covers the lower part of the map. Keep the focus point
  // in the visible strip between the header and the inspector, including follow.
  function frameSelection() {
    if (phone.matches && state.selected) camera.setViewOffset(width,height,0,height*.19,width,height);
    else if (camera.view?.enabled) camera.clearViewOffset();
  }
  function resize() {
    const original=camera.zoom/fit;
    const wasPortrait=portrait;
    width=innerWidth; height=innerHeight;
    portrait=height>width*1.25;
    renderer.setPixelRatio(Math.min(devicePixelRatio,1.75)); renderer.setSize(width,height);
    Object.assign(camera,{left:-width/2,right:width/2,top:height/2,bottom:-height/2});
    fit=portrait ? Math.min(width/((maxZ-minZ)*.79),height/(span*.86)) :
      Math.min(width/(span*.89),height/((maxZ-minZ)*.70));
    controls.minZoom=fit*.57; controls.maxZoom=height/22;
    camera.zoom=fit*original; camera.updateProjectionMatrix();
    frameSelection();
    if (portrait!==wasPortrait && Math.abs(original-1)<.01) overview();
  }
  function overview() {
    controls.target.set(0,0,0);
    if (portrait) camera.position.set(span*.78,span*1.32,span*.05);
    else camera.position.set(span*.48,span*.93,span*1.12);
    camera.zoom=fit; camera.updateProjectionMatrix(); controls.update();
  }
  function center(pos:Vec2) {
    offset.set(pos.x,0,pos.z).sub(controls.target); camera.position.add(offset); controls.target.add(offset);
  }
  const state={mode:'activity' as Mode, topic:0, selected:null as Selection, follow:false};
  resize(); overview(); window.addEventListener('resize',resize);
  const tip=document.createElement('div');
  tip.className='glass tooltip'; tip.hidden=true; root.append(tip);
  function hit(x:number,y:number):Selection {
    pointer.set(x/width*2-1,1-y/height*2);
    const id=crowd.pick(camera,pointer.x,pointer.y,1/camera.zoom);
    if (id!==-1) return {kind:'person',id};
    ray.setFromCamera(pointer,camera);
    const place=landscape.pick(ray.ray);
    return place ? {kind:'place',id:place.id} : null;
  }
  let startX=0,startY=0, multi=false, hoverTimer=0;
  function hideTip() { clearTimeout(hoverTimer); tip.hidden=true; }
  canvas.addEventListener('pointerleave',hideTip);
  canvas.addEventListener('wheel',hideTip,{passive:true});
  canvas.addEventListener('pointermove',e=>{
    hideTip();
    if (e.buttons || e.pointerType!=='mouse') return;
    hoverTimer=window.setTimeout(()=>{
      const s=hit(e.clientX,e.clientY);
      if (!s) return;
      if (s.kind==='person') {
        const p=w.people[s.id];
        tip.innerHTML=activityIcon(p.activity)+escape(p.first+' '+p.last);
      } else tip.textContent=w.places[s.id].name;
      tip.hidden=false;
      tip.style.left=Math.min(width-tip.offsetWidth-8,e.clientX+12)+'px';
      tip.style.top=Math.max(6,e.clientY-35)+'px';
    },280);
  });
  canvas.addEventListener('pointerdown',e=>{
    hideTip();
    if (!e.isPrimary) { multi=true; return; }
    startX=e.clientX; startY=e.clientY; multi=false;
  });
  canvas.addEventListener('pointerup',e=>{
    if (multi || e.button!==0 || Math.hypot(startX-e.clientX,startY-e.clientY)>5) return;
    onPick(hit(e.clientX,e.clientY));
  });
  let seconds=0;
  function sync() {
    landscape.sync(); places=w.places.length; builds=w.counters.builds;
    lastTime=lastShadow=-1;
  }
  return {
    state, sync, frameSelection, beforeStep:crowd.beforeStep,
    overview,
    zoom(factor:number) {
      camera.zoom=T.MathUtils.clamp(camera.zoom*factor,controls.minZoom,controls.maxZoom);
      camera.updateProjectionMatrix();
    },
    focus(s:NonNullable<Selection>) {
      const target=s.kind==='person' ? crowd.anchor(s.id) : w.places[s.id];
      center(target);
      camera.zoom=Math.max(camera.zoom,height/115);
      if (phone.matches && 'w' in target) {
        const available=Math.min(width*.88,height*.31);
        camera.zoom=Math.min(camera.zoom,available/Math.hypot(target.w,target.d));
      }
      camera.updateProjectionMatrix();
    },
    draw(alpha:number,dt:number) {
      if (places!==w.places.length || builds!==w.counters.builds) sync();
      if (near!==(camera.zoom>.96)) { near=!near; lastTime=lastShadow=-1; }
      if (lastTime!==w.t) illuminate();
      const radius=state.follow ? Infinity : 40+Math.hypot(width,height)/camera.zoom/(2*Math.cos(controls.getPolarAngle()));
      crowd.draw(alpha,1/camera.zoom,renderer.getPixelRatio(),state.mode,state.topic,state.selected,controls.target,radius);
      controls.update();
      if (state.follow && state.selected?.kind==='person') center(crowd.anchor(state.selected.id));
      else {
        const target=controls.target;
        offset.set(T.MathUtils.clamp(target.x,minX,maxX)-target.x,0,T.MathUtils.clamp(target.z,minZ,maxZ)-target.z);
        target.add(offset); camera.position.add(offset);
      }
      seconds+=dt;
      weather(w,seconds,controls.target,Math.max(width,height)/camera.zoom);
      renderer.render(scene,camera);
    },
  };
}
export type View = ReturnType<typeof createScene>;
