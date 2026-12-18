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
    const half=Math.min(span*.89,Math.max(32,Math.hypot(width,height)/camera.zoom*.66/Math.cos(orbit.y)));
    const moved=Math.abs(focusPoint.x-key.target.position.x)+Math.abs(focusPoint.z-key.target.position.z);
    if (lastShadow>=0 && w.t-lastShadow<8 && moved<shadowExtent*.14 && Math.abs(half-shadowExtent)<shadowExtent*.12) return;
    shadowExtent=half;
    key.target.position.copy(focusPoint);
    key.position.copy(focusPoint).add(direction);
    const frustum=key.shadow.camera;
    Object.assign(frustum,{left:-half,right:half,top:half,bottom:-half});
    frustum.updateProjectionMatrix();
    key.shadow.normalBias=T.MathUtils.clamp(half/1050,.035,.24);
    renderer.shadowMap.needsUpdate=true;
    lastShadow=w.t;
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
  type TruckHit={kind:'truck'; name:string; detail:string};
  function hit(x:number,y:number,touch=false):Selection|TruckHit {
    pointer.set(x/width*2-1,1-y/height*2);
    ray.setFromCamera(pointer,camera);
    const hit=landscape.pick(ray.ray);
    const occlusion=hit && !hit.place.outdoor ? hit.distance : Infinity;
    const truck=vehicles.pick(ray.ray,occlusion);
    if (truck) return {kind:'truck',...truck};
    const id=crowd.pick(camera,pointer.x,pointer.y,ray.ray,occlusion,touch ? 16 : 11);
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
    if (!e.isPrimary) { multi=true; return; }
    startX=e.clientX; startY=e.clientY; multi=false;
  });
  canvas.addEventListener('pointerup',e=>{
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
      updateCamera(Math.min(.075,(now-lastFrame)/1000));
      lastFrame=now;
      const detailed=camera.zoom>(near ? .90 : 1.02);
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
      shadow();
      const radius=40+Math.hypot(width,height)/camera.zoom/(2*Math.cos(orbit.y));
      crowd.draw(alpha,1/camera.zoom,renderer.getPixelRatio(),state.mode,state.topic,state.selected,state.follow,focusPoint,radius);
      vehicles.draw(alpha);
      life?.draw(alpha,dt,focusPoint,radius); trains?.draw(dt,focusPoint,radius);
      real?.view(focusPoint.x,focusPoint.z,radius);
      if (state.follow && state.selected?.kind==='person') center(crowd.anchor(state.selected.id));
      else {
        const target=controls.target;
        const B=real?.extent ?? w.bounds;   // real maps: pan anywhere in the city, not just the simulated borough
        offset.set(T.MathUtils.clamp(target.x,B.minX,B.maxX)-target.x,0,T.MathUtils.clamp(target.z,B.minZ,B.maxZ)-target.z);
        target.add(offset); input.position.add(offset);
      }
      landscape.weather(w.weather,dt,w.t,daylight,camera.zoom*renderer.getPixelRatio());
      const burst=show(dt,camera.zoom*renderer.getPixelRatio());
      hemi.intensity=hemiBase+burst*.5*dark;
      weather(w.weather,dt,focusPoint,Math.max(width,height)/camera.zoom,renderer.getPixelRatio());
      renderer.render(scene,camera);
    },
  };
}
export type View = ReturnType<typeof createScene>;

// Real maps don't run the small town's through traffic (its gates, trains and river boats are Millbrook's).
const noTraffic:ReturnType<typeof traffic>={
  sync() {}, draw() {}, headlights() {}, pick:()=>null,
} as unknown as ReturnType<typeof traffic>;
