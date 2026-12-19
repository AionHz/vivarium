import * as T from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { ACTIVITY_COLOR } from '../sim/data.ts';
import { isVisible } from '../sim/world.ts';
import type { AnimalKind, Person, Rel, Vec2, WorldState } from '../sim/types.ts';
import { animalGeometry, buildingEntrance, carGeometry } from './assets.ts';
import { PeoplePool, lookForResident, lookForWalker, weatherKey, type PersonLook } from './people.ts';

export type Mode = 'activity' | 'mood' | 'group' | 'topic';
export type Selection = { kind:'person' | 'place'; id:number } | null;
export const romantic = (r:Rel) => r.dating || r.kin==='partner' || r.kin==='spouse' || r.rom>.5;
export function closest(p:Person, minFamiliarity=-Infinity) {
  const score = (r:Rel) => Math.abs(r.aff) + r.fam + (romantic(r) ? 1 : r.kin ? .35 : 0);
  return [...p.rels].filter(([,r])=>r.fam>minFamiliarity).sort((a,b) => score(b[1])-score(a[1])).slice(0,5);
}

const mat = new T.MeshLambertMaterial({vertexColors:true});
const model = new T.Object3D(), color = new T.Color();
const negative=new T.Color(0xff3552), positive=new T.Color(0x13ed92);
export const moodColor=(target:T.Color,mood:number)=>target.setHex(0xbfc7cf).lerp(mood<0 ? negative : positive,Math.min(1,Math.abs(mood)));
const paints=[0xc5c9cc,0x262d36,0x364c63,0xb94740,0x66776f,0xc6b89e,0x627d93,0xe4e4e0];
export const carColor=(id:number)=>paints[(Math.imul(id,1103515245)>>>16)%paints.length];

export function contactShadows(scene:T.Scene, capacity:number) {
  const material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    vertexShader:`varying vec2 disc;
      void main() {
        disc=uv*2.-1.;
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader:`varying vec2 disc;
      void main() {
        float shadow=1.-smoothstep(.12,1.,dot(disc,disc));
        gl_FragColor=vec4(.035,.052,.075,shadow*.34);
      }`,
  });
  return new Crowd(scene,new T.PlaneGeometry().rotateX(-Math.PI/2),capacity,material);
}

export class Crowd {
  mesh: T.InstancedMesh;
  private scene:T.Scene;
  constructor(scene:T.Scene, geometry:T.BufferGeometry, capacity:number, material:T.Material=mat) {
    this.scene=scene;
    this.mesh = new T.InstancedMesh(geometry,material,capacity);
    this.mesh.frustumCulled=false;
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    scene.add(this.mesh);
    this.mesh.count=0;
  }
  put(x:number, y:number, z:number, angle:number, scale:number, hex?:number, depth=scale) {
    const m=this.mesh, i=m.count;
    if (i===m.instanceMatrix.count) {
      const next=new Crowd(this.scene,m.geometry,i*2,m.material as T.Material);
      next.mesh.instanceMatrix.array.set(m.instanceMatrix.array);
      if (m.instanceColor) {
        next.mesh.setColorAt(0,color);
        next.mesh.instanceColor!.array.set(m.instanceColor.array);
      }
      next.mesh.count=i; this.mesh=next.mesh;
      this.scene.remove(m); m.dispose();
    }
    model.position.set(x,y,z); model.rotation.y=angle; model.scale.set(scale,scale,depth); model.updateMatrix();
    this.mesh.setMatrixAt(i,model.matrix);
    if (hex!==undefined) this.mesh.setColorAt(i,color.setHex(hex));
    this.mesh.count++;
  }
  flush() {
    const {count,instanceMatrix,instanceColor}=this.mesh;
    if (!count) return;
    for (const attribute of [instanceMatrix,instanceColor]) if (attribute) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0,count*attribute.itemSize);
      attribute.needsUpdate=true;
    }
  }
}

// Both street systems use the same wardrobe, gait, close-up shadows and collision footprints.
export type Walker = {
  s0:number; v:number; side:number; seen:number; shown?:boolean;
  seed:number; look?:PersonLook; lookKey?:number;
};

export function sidewalkCrowd(scene:T.Scene,w:WorldState,capacity:number) {
  const people=new PeoplePool(scene,capacity), shadows=contactShadows(scene,128);
  let key=0, close=false, x=0, z=0;
  return {
    begin(focus:Vec2,radius:number) {
      people.begin(); shadows.mesh.count=0;
      x=focus.x; z=focus.z; close=radius<=520;
      key=weatherKey(w.weather,w.t);
    },
    put(p:Walker,point:{x:number;y:number;z:number},heading:number,distance:number) {
      if (p.lookKey!==key || !p.look) {
        p.look=lookForWalker(p.seed,key);
        p.lookKey=key;
      }
      const look=p.look, d2=(point.x-x)**2+(point.z-z)**2;
      const phase=distance*4.7/look.sy+(p.seed&1023)*.01;
      people.put(point.x,point.y,point.z,heading,look,phase,look.pace,d2,close);
      if (close && d2<2500) shadows.put(point.x,point.y+.03,point.z,heading,look.sx*1.15,undefined,look.sz*1.15);
    },
    flush() { people.flush(); shadows.flush(); },
    personAt:(x:number,z:number,from?:Vec2)=>people.personAt(x,z,from),
  };
}

interface Pose extends Vec2 {
  fromX:number; fromZ:number; visible:boolean; driving:boolean; drawn:boolean;
  fromPlace:number; rider:boolean; path?:number[]; start:number; end:number; heading:number;
  look?:PersonLook; lookTick?:number;
  carPath?:number[]; laneStart:number; laneEnd:number; markerY:number;
}
function capture(list:Vec2[], poses:Pose[]) {
  for (let i=0;i<list.length;i++) {
    const p=list[i];
    const pos=poses[i] ??= {x:p.x,z:p.z,fromX:0,fromZ:0,visible:false,driving:false,drawn:false,
      fromPlace:-1,rider:false,start:0,end:0,heading:0,laneStart:0,laneEnd:0,markerY:0};
    pos.fromX=p.x; pos.fromZ=p.z;
  }
}
function move(pos:Pose, p:Vec2, alpha:number) {
  pos.x=pos.fromX+(p.x-pos.fromX)*alpha;
  pos.z=pos.fromZ+(p.z-pos.fromZ)*alpha;
}

function walkBetween(pos:Pose, fromX:number, fromZ:number, toX:number, toZ:number, alpha:number) {
  const dx=toX-fromX, dz=toZ-fromZ;
  pos.x=fromX+dx*alpha; pos.z=fromZ+dz*alpha;
  pos.heading=Math.atan2(dx,dz);
}

// Follow the polyline through corners even when a car covers several blocks per tick.
export function followPolyline(path:number[], remaining:number, pos:Vec2 & {heading:number}) {
  for (let i=0;i+3<path.length;i+=2) {
    const x=path[i],z=path[i+1], dx=path[i+2]-x,dz=path[i+3]-z;
    const len=Math.sqrt(dx*dx+dz*dz);
    if (len>0 && (remaining<len || i+4===path.length)) {
      const fraction=Math.min(1,remaining/len);
      pos.x=x+dx*fraction; pos.z=z+dz*fraction;
      pos.heading=Math.atan2(dx,dz);
      return true;
    }
    remaining-=len;
  }
  return false;
}

function travel(pos:Pose,p:Person,alpha:number,driving:boolean) {
  const path=p.mode==='travel' ? p.path : pos.path;
  pos.heading=p.heading;
  if (!path || path.length<4) {
    move(pos,p,alpha); return;
  }
  const start=path===pos.path ? pos.start : 0;
  const end=p.mode==='travel' ? p.pathPos : pos.end;
  let remaining=start+(end-start)*alpha;
  if (driving && path.length>=6) {
    if (pos.carPath!==path) {
      const n=path.length, length=p.mode==='travel' ? p.pathLen : pos.end;
      pos.carPath=path;
      // The route also includes footway links from each address to the road.
      // A car joins or leaves the scene in the lane, while its driver uses the address.
      pos.laneStart=pos.fromPlace>=0 ? Math.hypot(path[2]-path[0],path[3]-path[1]) : 0;
      pos.laneEnd=Math.max(pos.laneStart,length-Math.hypot(path[n-2]-path[n-4],path[n-1]-path[n-3]));
    }
    const a=T.MathUtils.clamp(start,pos.laneStart,pos.laneEnd);
    const b=T.MathUtils.clamp(end,pos.laneStart,pos.laneEnd);
    remaining=a+(b-a)*alpha;
  }
  if (!followPolyline(path,remaining,pos)) move(pos,p,alpha);
}

export function vehiclePaint() {
  const material=new T.MeshLambertMaterial({vertexColors:true,emissive:0xffffff,emissiveIntensity:0});
  material.onBeforeCompile=shader=>{
    shader.vertexShader='attribute vec3 lampColor; varying vec3 vLamp;\n'+
      shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvLamp=lampColor;');
    shader.fragmentShader='varying vec3 vLamp;\n'+shader.fragmentShader.replace('#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vLamp;');
  };
  return material;
}

export function actors(scene:T.Scene,w:WorldState) {
  const capacity=Math.max(w.people.length,320);
  const people=new PeoplePool(scene,Math.max(256,Math.min(capacity,2048)));
  const contact=contactShadows(scene,capacity);
  const carPaint=vehiclePaint();
  const cars=new Crowd(scene,carGeometry(),capacity,carPaint);
  const wildlife=new Map<AnimalKind,Crowd>();
  const poses:Pose[]=[], animals:Pose[]=[];
  const rings=[.83,.94,.98].map(inner=>new T.RingGeometry(inner,1,96).rotateX(-Math.PI/2));
  const ring=new T.Mesh(rings[0],
    new T.MeshBasicMaterial({color:0x70ffd1,depthTest:false,transparent:true}));
  ring.renderOrder=5;
  const corners=new T.LineSegments(new T.BufferGeometry(),new T.LineBasicMaterial({color:0x70ffd1}));
  const cornerPositions=new Float32Array(48);
  corners.geometry.setAttribute('position',new T.BufferAttribute(cornerPositions,3));
  corners.frustumCulled=false;
  const segments=16;
  const links=Array.from({length:5},()=>{
    const points=new Float32Array(segments*6);
    const geometry=new LineSegmentsGeometry().setPositions(points);
    const material=new LineMaterial({depthTest:false,depthWrite:false,transparent:true,opacity:.86});
    const arc=new LineSegments2(geometry,material);
    arc.frustumCulled=false; arc.renderOrder=4;
    scene.add(arc);
    return {points,arc,material};
  });
  const affection=new T.Color(), affectionLow=new T.Color(0xe84f60), affectionHigh=new T.Color(0x2cdeb0);
  const romanceLow=new T.Color(0xa45adc), romanceHigh=new T.Color(0xff86b9);
  scene.add(ring,corners);
  const dots=new T.BufferGeometry();
  const dotMat=new T.ShaderMaterial({
    transparent:true,depthWrite:false,vertexColors:true,uniforms:{size:{value:8},opacity:{value:1}},
    vertexShader:'varying vec3 c; uniform float size; void main(){ c=color; gl_PointSize=size; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader:`varying vec3 c; uniform float opacity; void main(){
      float d=length(gl_PointCoord-.5);
      gl_FragColor=vec4(mix(c,vec3(.02,.03,.05),smoothstep(.29,.39,d)),opacity*(1.-smoothstep(.4,.5,d)));
      #include <colorspace_fragment>
    }`,
  });
  const markers=new T.Points(dots,dotMat); markers.frustumCulled=false;
  const lamps=new T.BufferGeometry(), lampMat=new T.ShaderMaterial({
    transparent:true,depthWrite:false,blending:T.AdditiveBlending,vertexColors:true,
    uniforms:{power:{value:0},size:{value:4}},
    vertexShader:`varying vec3 lamp; uniform float size;
      void main(){ lamp=color; gl_PointSize=size; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader:`varying vec3 lamp; uniform float power;
      void main(){
        float glow=1.-smoothstep(.05,.5,length(gl_PointCoord-.5));
        gl_FragColor=vec4(lamp,power*glow*glow);
      }`,
  });
  const lampPoints=new T.Points(lamps,lampMat); lampPoints.frustumCulled=false;
  lampPoints.renderOrder=1;
  const whiteLamp=new T.Color(0xfff0cf), redLamp=new T.Color(0xff3442);
  scene.add(markers,lampPoints);
  function beforeStep() {
    capture(w.people,poses); capture(w.animals,animals);
    for (let i=0;i<w.people.length;i++) {
      const p=w.people[i], pos=poses[i];
      pos.visible=isVisible(w,p); pos.driving=p.mode==='travel' && p.driving;
      pos.fromPlace=p.mode==='at' ? p.placeId : -1;
      pos.path=p.mode==='travel' ? p.path : undefined;
      pos.start=p.pathPos; pos.end=p.pathLen;
    }
  }
  beforeStep();
  let lastId=-1, lastTick=-1, friends:[number,Rel][]=[], darkness=0;
  const screen=new T.Vector3();
  // Invisible residents have sidewalk coordinates for routing. Anchor overlays and
  // the follow camera at their building until they reappear on the street.
  function anchor(id:number) {
    const pose=poses[id], p=w.people[id];
    const carrier=p.caregiver>=0 ? p.caregiver : p.escort ?? -1;
    if (pose.rider && poses[carrier]) return poses[carrier];
    return !pose.drawn && p.mode==='at' && !isVisible(w,p) ? w.places[p.placeId] : pose;
  }
  function animate(pos:Pose,p:Person,driving:boolean,alpha:number) {
    if (!driving && pos.fromPlace>=0 && p.mode==='travel' && p.path.length>=2 && p.pathPos===0) {
      const place=w.places[pos.fromPlace];
      const from=pos.visible ? {x:pos.fromX,z:pos.fromZ} : buildingEntrance(place);
      walkBetween(pos,from.x,from.z,p.path[0],p.path[1],alpha);
    } else if (!driving && p.mode==='at' && pos.path?.length && pos.visible) {
      // Finish the sidewalk route, then cover the last stretch to the actual doorway.
      const sidewalkShare=.76;
      if (alpha<sidewalkShare) travel(pos,p,alpha/sidewalkShare,false);
      else {
        const place=w.places[p.placeId], end=place.outdoor ? p : buildingEntrance(place);
        const n=pos.path.length;
        walkBetween(pos,pos.path[n-2],pos.path[n-1],end.x,end.z,(alpha-sidewalkShare)/(1-sidewalkShare));
      }
    } else travel(pos,p,alpha,driving);
  }
  return {
    beforeStep, anchor,
    personAt:(x:number,z:number,from?:Vec2)=>people.personAt(x,z,from),
    headlights(power:number) { darkness=power; carPaint.emissiveIntensity=power*2.4; },
    draw(alpha:number, mpp:number, dpr:number, mode:Mode, topicId:number, selected:Selection, following:boolean, center:Vec2, radius:number) {
      if (poses.length<w.people.length || animals.length<w.animals.length) beforeStep();
      if (!dots.attributes.position || dots.attributes.position.count<w.people.length) {
        dots.dispose();
        const size=Math.max(512,w.people.length*2);
        dots.setAttribute('position',new T.BufferAttribute(new Float32Array(size*3),3));
        dots.setAttribute('color',new T.BufferAttribute(new Float32Array(size*3),3));
        lamps.dispose();
        lamps.setAttribute('position',new T.BufferAttribute(new Float32Array(size*6),3));
        lamps.setAttribute('color',new T.BufferAttribute(new Float32Array(size*6),3));
      }
      let count=0, lit=0;
      const topic=w.topics[topicId];
      const markerScale=T.MathUtils.smoothstep(mpp,.16,.80);
      const markerFade=T.MathUtils.lerp(mode==='activity' ? .72 : .98,1,markerScale);
      const lampPower=darkness*T.MathUtils.smoothstep(mpp,.18,.95);
      people.begin(); cars.mesh.count=contact.mesh.count=0;
      for (let i=0;i<w.people.length;i++) {
        const p=w.people[i], pos=poses[i];
        pos.markerY=0;
        pos.drawn=isVisible(w,p) || (pos.visible && alpha<1 && p.alive);
        const driving=p.mode==='travel' ? p.driving : pos.driving && alpha<1;
        pos.rider=pos.drawn && driving && (p.caregiver>=0 || (p.escort!==undefined && p.age<12)); // toddlers and escorted children ride in the parent's car
        if (!pos.drawn || pos.rider) continue;
        animate(pos,p,driving,alpha);
        if (Math.abs(pos.x-center.x)>radius || Math.abs(pos.z-center.z)>radius) continue;
        if (driving) {
          if (mpp<=2.4) cars.put(pos.x,.09,pos.z,pos.heading,1,carColor(p.id));
          if (mpp<=.95) contact.put(pos.x,.15,pos.z,pos.heading,2.65,undefined,5.25);
          if (lampPower>.04) for (const end of [1,-1]) {
            const lamp=end===1 ? whiteLamp : redLamp;
            lamps.attributes.position.setXYZ(lit,pos.x+2.23*end*Math.sin(pos.heading),1,pos.z+2.23*end*Math.cos(pos.heading));
            lamps.attributes.color.setXYZ(lit,lamp.r,lamp.g,lamp.b);
            lit++;
          }
        } else if (mpp<=1.55) {
          if (!pos.look || pos.lookTick!==w.t) {
            pos.look=lookForResident(p,w); pos.lookTick=w.t;
          }
          const look=pos.look;
          const stride=Math.hypot(p.x-pos.x,p.z-pos.z);
          const distMoved=Math.abs(p.x-pos.fromX)+Math.abs(p.z-pos.fromZ);
          const moving=(p.mode==='travel' || Boolean(pos.path)) && distMoved>.005;
          const walkDist=p.mode==='travel' ? Math.max(0,p.pathPos-stride) : pos.path ? pos.start+stride : 0;
          const phase=moving ? walkDist*4.7+p.id*.81 : 0;
          const amp=moving ? look.pace : 0;
          const distSq=(pos.x-center.x)**2+(pos.z-center.z)**2;
          people.put(pos.x,.12,pos.z,pos.heading,look,phase,amp,distSq,mpp<=.65);
          if (mpp<=.95) contact.put(pos.x,.15,pos.z,pos.heading,look.sx*1.15,undefined,look.sz*1.15);
        }
        if (mode==='mood') moodColor(color,p.mood);
        else if (mode==='group') color.setHex(p.group ? w.groups[p.group]?.color ?? 0xb6bcc1 : 0xb6bcc1);
        else if (mode==='topic') color.setHex(topic?.adopted[i] ? 0x30ffac : topic?.aware[i] ? 0xffb750 : 0x95a2b0);
        else color.setHex(ACTIVITY_COLOR[p.activity]);
        const headHeight=driving ? 1.85 : (pos.look?.sy ?? (p.age<5 ? .59 : p.age<13 ? .78 : 1))*1.85;
        pos.markerY=headHeight + Math.min(4,mpp*2.6);
        dots.attributes.position.setXYZ(count,pos.x,pos.markerY,pos.z);
        dots.attributes.color.setXYZ(count,color.r,color.g,color.b);
        count++;
      }
      people.flush(); cars.flush(); contact.flush();
      dots.setDrawRange(0,count);
      markers.visible=count>0;
      if (count) uploadPoints(dots,count);
      const markerSize=T.MathUtils.lerp(6.5,8.5,markerScale);
      dotMat.uniforms.size.value=dpr*T.MathUtils.lerp(markerSize,5.8,T.MathUtils.smoothstep(mpp,.9,2.1));
      dotMat.uniforms.opacity.value=markerFade;
      lamps.setDrawRange(0,lit);
      lampPoints.visible=lit>0;
      if (lit) uploadPoints(lamps,lit);
      lampMat.uniforms.power.value=lampPower*.96;
      lampMat.uniforms.size.value=dpr*4.6;
      for (const batch of wildlife.values()) batch.mesh.count=0;
      if (mpp<=1.55) for (let i=0;i<w.animals.length;i++) {
        const a=w.animals[i], pos=animals[i];
        if (a.state==='gone' || a.state==='inside') continue;
        move(pos,a,alpha);
        if (Math.abs(pos.x-center.x)>radius || Math.abs(pos.z-center.z)>radius) continue;
        let batch=wildlife.get(a.kind);
        if (!batch) wildlife.set(a.kind,batch=new Crowd(scene,animalGeometry(a.kind),64));
        batch.put(pos.x,a.kind==='bird' ? 11+3*Math.sin(i+w.t*.1+alpha*.1) : .12,pos.z,a.heading,1);
      }
      for (const batch of wildlife.values()) batch.flush();
      ring.visible=corners.visible=false;
      for (const {arc} of links) arc.visible=false;
      if (!selected) return;
      const person=selected.kind==='person';
      const target=person ? anchor(selected.id) : w.places[selected.id];
      if ('w' in target) {
        const x=target.w/2+Math.max(1,mpp*2), z=target.d/2+Math.max(1,mpp*2);
        const edge=Math.min(x,z)*.48;
        let n=0;
        for (const sx of [-1,1]) for (const sz of [-1,1]) {
          cornerPositions.set([sx*x,.25,sz*(z-edge),sx*x,.25,sz*z,
            sx*x,.25,sz*z,sx*(x-edge),.25,sz*z],n);
          n+=12;
        }
        corners.geometry.attributes.position.needsUpdate=true;
        corners.position.set(target.x,0,target.z);
        corners.rotation.y=target.rot;
        corners.visible=true;
      } else {
        ring.visible=true;
        ring.position.set(target.x,.22,target.z);
        const size=Math.max(mpp*10,2), pixels=size/mpp;
        ring.geometry=rings[pixels>90 ? 2 : pixels>30 ? 1 : 0];
        ring.scale.setScalar(size);
      }
      if (!person || (following && mode!=='group')) return;
      if (lastId!==selected.id || lastTick!==w.t) {
        friends=closest(w.people[selected.id],.25); lastId=selected.id; lastTick=w.t;
      }
      for (let i=0;i<friends.length;i++) {
        const [id,r]=friends[i], pos=anchor(id), {arc,points,material}=links[i];
        const dx=pos.x-target.x,dz=pos.z-target.z,length=Math.hypot(dx,dz);
        if (length<1) continue;
        const romance=romantic(r), lift=Math.min(220,length*(romance ? .31 : .22));
        material.color.copy(affection.copy(romance ? romanceLow : affectionLow)
          .lerp(romance ? romanceHigh : affectionHigh,T.MathUtils.clamp(.5+r.aff*.5,0,1)));
        material.linewidth=1.05+2.7*T.MathUtils.clamp(r.fam,0,1);
        for (let j=0;j<=segments;j++) {
          const t=j/segments, rise=Math.sin(Math.PI*t), n=j*6;
          const x=target.x+t*dx-dz*.075*rise, y=.65+lift*rise, z=target.z+t*dz+dx*.075*rise;
          if (j>0) { points[n-3]=x; points[n-2]=y; points[n-1]=z; }
          if (j<segments) { points[n]=x; points[n+1]=y; points[n+2]=z; }
        }
        arc.geometry.attributes.instanceStart.needsUpdate=true;
        arc.visible=true;
      }
    },
    pick(camera:T.Camera, x:number, y:number, ray:T.Ray, occlusion:number, radius:number) {
      let distance=radius, id=-1;
      for (let i=0;i<poses.length;i++) {
        const p=poses[i];
        if (!p.drawn || p.rider) continue;
        for (let j=0;j<(p.markerY ? 2 : 1);j++) {
          screen.set(p.x,j===0 ? 1 : p.markerY,p.z);
          const depth=screen.sub(ray.origin).dot(ray.direction);
          if (depth>occlusion) continue;
          screen.add(ray.origin).project(camera);
          const d=Math.hypot((screen.x-x)*innerWidth/2,(screen.y-y)*innerHeight/2);
          if (d<distance) { id=i; distance=d; }
        }
      }
      return id;
    },
  };
}

function uploadPoints(geometry:T.BufferGeometry,count:number) {
  for (const name of ['position','color']) {
    const attribute=geometry.getAttribute(name) as T.BufferAttribute;
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0,count*attribute.itemSize);
    attribute.needsUpdate=true;
  }
}
