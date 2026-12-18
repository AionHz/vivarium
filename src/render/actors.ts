import * as T from 'three';
import { ACTIVITY_COLOR } from '../sim/data.ts';
import { isVisible } from '../sim/world.ts';
import type { AnimalKind, Person, Rel, Vec2, WorldState } from '../sim/types.ts';
import { animalGeometry, carGeometry, personGeometry } from './assets.ts';

export type Mode = 'activity' | 'mood' | 'group' | 'topic';
export type Selection = { kind:'person' | 'place'; id:number } | null;
export const romantic = (r:Rel) => r.dating || r.kin==='partner' || r.kin==='spouse' || r.rom>.5;
export function closest(p:Person) {
  const score = (r:Rel) => Math.abs(r.aff) + r.fam + (romantic(r) ? 1 : r.kin ? .35 : 0);
  return [...p.rels].sort((a,b) => score(b[1])-score(a[1])).slice(0,5);
}

const mat = new T.MeshLambertMaterial({vertexColors:true});
const model = new T.Object3D(), color = new T.Color();
class Crowd {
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
  put(x:number, y:number, z:number, angle:number, scale:number, hex?:number) {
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
    model.position.set(x,y,z); model.rotation.y=angle; model.scale.setScalar(scale); model.updateMatrix();
    this.mesh.setMatrixAt(i,model.matrix);
    if (hex!==undefined) this.mesh.setColorAt(i,color.setHex(hex));
    this.mesh.count++;
  }
  flush() {
    this.mesh.instanceMatrix.needsUpdate=true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate=true;
  }
}

interface Pose extends Vec2 { fromX:number; fromZ:number; visible:boolean; driving:boolean; drawn:boolean; path?:number[]; start:number; end:number; heading:number }
function capture(list:Vec2[], poses:Pose[]) {
  for (let i=0;i<list.length;i++) {
    const p=list[i];
    const pos=poses[i] ??= {x:p.x,z:p.z,fromX:0,fromZ:0,visible:false,driving:false,drawn:false,start:0,end:0,heading:0};
    pos.fromX=p.x; pos.fromZ=p.z;
  }
}
function move(pos:Pose, p:Vec2, alpha:number) {
  pos.x=pos.fromX+(p.x-pos.fromX)*alpha;
  pos.z=pos.fromZ+(p.z-pos.fromZ)*alpha;
}

// A driver can traverse several blocks in a single simulation minute. Interpolate
// by distance along the previous route, including the final leg before arrival.
function travel(pos:Pose,p:Person,alpha:number) {
  const path=pos.path;
  pos.heading=p.heading;
  if (!path || path.length<4 || alpha>=1 || (p.mode==='travel' && p.path!==path)) {
    move(pos,p,alpha); return;
  }
  const end=p.mode==='travel' ? p.pathPos : pos.end;
  let remaining=pos.start+(end-pos.start)*alpha;
  for (let i=0;i+3<path.length;i+=2) {
    const x=path[i],z=path[i+1], dx=path[i+2]-x,dz=path[i+3]-z;
    const len=Math.sqrt(dx*dx+dz*dz);
    if (len>0 && remaining<=len) {
      pos.x=x+dx*remaining/len; pos.z=z+dz*remaining/len;
      pos.heading=Math.atan2(dx,dz);
      return;
    }
    remaining-=len;
  }
  move(pos,p,alpha);
}

export function actors(scene:T.Scene,w:WorldState) {
  const capacity=Math.max(w.people.length,320);
  const geo=personGeometry(), body=new Crowd(scene,geo.body,capacity), head=new Crowd(scene,geo.head,capacity);
  const carPaint=new T.MeshLambertMaterial({vertexColors:true,emissive:0xffffff,emissiveIntensity:0});
  carPaint.onBeforeCompile=shader=>{
    shader.vertexShader='attribute vec3 lampColor; varying vec3 vLamp;\n'+
      shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvLamp=lampColor;');
    shader.fragmentShader='varying vec3 vLamp;\n'+shader.fragmentShader.replace('#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vLamp;');
  };
  const cars=new Crowd(scene,carGeometry(),capacity,carPaint);
  const wildlife=new Map<AnimalKind,Crowd>();
  const poses:Pose[]=[], animals:Pose[]=[];
  const rings=[.83,.94,.98].map(inner=>new T.RingGeometry(inner,1,96).rotateX(-Math.PI/2));
  const ring=new T.Mesh(rings[0],
    new T.MeshBasicMaterial({color:0x70ffd1,depthTest:false,transparent:true}));
  ring.renderOrder=5;
  const lines=new T.BufferGeometry(), coords=new T.BufferAttribute(new Float32Array(30),3);
  const colors=new T.BufferAttribute(new Float32Array(30),3);
  lines.setAttribute('position',coords); lines.setAttribute('color',colors);
  const links=new T.LineSegments(lines,new T.LineBasicMaterial({vertexColors:true,depthTest:false,transparent:true,opacity:.92}));
  links.frustumCulled=false; links.renderOrder=4;
  scene.add(ring,links);
  const dots=new T.BufferGeometry();
  const dotMat=new T.ShaderMaterial({
    transparent:true,depthWrite:false,vertexColors:true,uniforms:{size:{value:8}},
    vertexShader:'varying vec3 c; uniform float size; void main(){ c=color; gl_PointSize=size; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader:`varying vec3 c; void main(){
      float d=length(gl_PointCoord-.5);
      gl_FragColor=vec4(mix(c,vec3(.02,.03,.05),smoothstep(.29,.39,d)),1.-smoothstep(.4,.5,d));
      #include <colorspace_fragment>
    }`,
  });
  const markers=new T.Points(dots,dotMat); markers.frustumCulled=false;
  scene.add(markers);
  function beforeStep() {
    capture(w.people,poses); capture(w.animals,animals);
    for (let i=0;i<w.people.length;i++) {
      const p=w.people[i], pos=poses[i];
      pos.visible=isVisible(w,p); pos.driving=p.mode==='travel' && p.driving;
      pos.path=p.mode==='travel' ? p.path : undefined;
      pos.start=p.pathPos; pos.end=p.pathLen;
    }
  }
  beforeStep();
  let lastId=-1, lastTick=-1, friends:[number,Rel][]=[];
  const negative=new T.Color(0xff3552), positive=new T.Color(0x13ed92);
  const screen=new T.Vector3();
  // Invisible residents have sidewalk coordinates for routing. Anchor overlays and
  // the follow camera at their building until they reappear on the street.
  function anchor(id:number) {
    const pose=poses[id], p=w.people[id];
    return !pose.drawn && p.mode==='at' && !isVisible(w,p) ? w.places[p.placeId] : pose;
  }
  return {
    beforeStep, anchor,
    headlights(power:number) { carPaint.emissiveIntensity=power*1.6; },
    draw(alpha:number, mpp:number, dpr:number, mode:Mode, topicId:number, selected:Selection, center:Vec2, radius:number) {
      if (poses.length<w.people.length || animals.length<w.animals.length) beforeStep();
      if (!dots.attributes.position || dots.attributes.position.count<w.people.length) {
        dots.dispose();
        const size=Math.max(512,w.people.length*2);
        dots.setAttribute('position',new T.BufferAttribute(new Float32Array(size*3),3));
        dots.setAttribute('color',new T.BufferAttribute(new Float32Array(size*3),3));
      }
      let count=0;
      const topic=w.topics[topicId];
      body.mesh.count=head.mesh.count=cars.mesh.count=0;
      for (let i=0;i<w.people.length;i++) {
        const p=w.people[i], pos=poses[i];
        travel(pos,p,alpha);
        pos.drawn=isVisible(w,p) || (pos.visible && alpha<1 && p.alive);
        if (!pos.drawn || Math.abs(pos.x-center.x)>radius || Math.abs(pos.z-center.z)>radius) continue;
        const driving=(p.mode==='travel' && p.driving) || (pos.driving && alpha<1);
        if (mpp<=1.55 && driving) cars.put(pos.x,.12,pos.z,pos.heading,1,p.shirt);
        else if (mpp<=1.55) {
          const size=p.age<5 ? .59 : p.age<13 ? .78 : 1;
          body.put(pos.x,.12,pos.z,pos.heading,size,p.shirt);
          head.put(pos.x,.12,pos.z,pos.heading,size,p.skin);
        }
        if (mode==='mood') color.setHex(0xbfc7cf).lerp(p.mood<0 ? negative : positive,Math.abs(p.mood));
        else if (mode==='group') color.setHex(p.group ? w.groups[p.group]?.color ?? 0xb6bcc1 : 0xb6bcc1);
        else if (mode==='topic') color.setHex(topic?.adopted[i] ? 0x30ffac : topic?.aware[i] ? 0xffb750 : 0x95a2b0);
        else color.setHex(ACTIVITY_COLOR[p.activity]);
        dots.attributes.position.setXYZ(count,pos.x,2.45 + mpp*4,pos.z);
        dots.attributes.color.setXYZ(count,color.r,color.g,color.b);
        count++;
      }
      body.flush(); head.flush(); cars.flush();
      dots.setDrawRange(0,count);
      dots.attributes.position.needsUpdate=dots.attributes.color.needsUpdate=true;
      dotMat.uniforms.size.value=dpr*(mpp>1.55 ? 5.5 : mpp>.9 ? 8 : 10);
      for (const batch of wildlife.values()) batch.mesh.count=0;
      if (mpp<=1.55) for (let i=0;i<w.animals.length;i++) {
        const a=w.animals[i], pos=animals[i];
        if (a.state==='gone') continue;
        move(pos,a,alpha);
        if (Math.abs(pos.x-center.x)>radius || Math.abs(pos.z-center.z)>radius) continue;
        let batch=wildlife.get(a.kind);
        if (!batch) wildlife.set(a.kind,batch=new Crowd(scene,animalGeometry(a.kind),64));
        batch.put(pos.x,a.kind==='bird' ? 11+3*Math.sin(i+w.t*.1+alpha*.1) : .12,pos.z,a.heading,1);
      }
      for (const batch of wildlife.values()) batch.flush();
      ring.visible=!!selected; links.visible=selected?.kind==='person';
      if (!selected) return;
      const person=selected.kind==='person';
      const target=person ? anchor(selected.id) : w.places[selected.id];
      ring.position.set(target.x,.22,target.z);
      const size='w' in target ? Math.max(mpp*12,Math.hypot(target.w,target.d)/2) : Math.max(mpp*10,2);
      const pixels=size/mpp;
      ring.geometry=rings[pixels>90 ? 2 : pixels>30 ? 1 : 0];
      ring.scale.setScalar(size);
      if (!person) return;
      if (lastId!==selected.id || lastTick!==w.t) {
        friends=closest(w.people[selected.id]); lastId=selected.id; lastTick=w.t;
      }
      let n=0;
      for (let i=0;i<friends.length;i++) {
        const pair=friends[i], r=pair[1], pos=anchor(pair[0]);
        if (pos===target) continue;
        color.setHex(romantic(r) ? 0xff609b : r.aff<0 ? 0xff4a54 : 0x18e08b);
        coords.setXYZ(n,target.x,.22,target.z); coords.setXYZ(n+1,pos.x,.22,pos.z);
        colors.setXYZ(n,color.r,color.g,color.b); colors.setXYZ(n+1,color.r,color.g,color.b); n+=2;
      }
      lines.setDrawRange(0,n); coords.needsUpdate=colors.needsUpdate=true;
    },
    pick(camera:T.Camera, x:number, y:number, mpp:number) {
      let distance=11, id=-1;
      for (let i=0;i<poses.length;i++) {
        const p=poses[i];
        if (!p.drawn) continue;
        for (const h of [1,2.45+mpp*4]) {
          screen.set(p.x,h,p.z).project(camera);
          const d=Math.hypot((screen.x-x)*innerWidth/2,(screen.y-y)*innerHeight/2);
          if (d<distance) { id=i; distance=d; }
        }
      }
      return id;
    },
  };
}
