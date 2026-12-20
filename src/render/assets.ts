// Procedural low-poly asset kit. CONTRACT — keep these exports and signatures stable.
// Units: meters. Ground is y=0. Buildings face +Z (front door on the +Z side), centred on the origin.
import * as THREE from 'three';
import type { Place } from '../sim/types.ts';

export type BuildingKind =
  | 'house' | 'apartment' | 'school' | 'church' | 'clinic' | 'townhall' | 'police'
  | 'grocery' | 'cafe' | 'diner' | 'restaurant' | 'bar' | 'shop' | 'salon' | 'hardware'
  | 'office' | 'factory' | 'gym' | 'library' | 'gas' | 'farm' | 'daycare' | 'cinema';

export interface BuildingSpec {
  kind: BuildingKind;
  width: number;   // X extent (m)
  depth: number;   // Z extent (m)
  floors: number;  // ~3.2 m per floor
  color: number;   // wall colour
  roofColor: number;
  seed: number;    // deterministic variation
}

import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const cream = 0xffefd4, slate = 0x354759, red = 0xbd493f, gold = 0xffbd52;
const iron = 0x465660, timber = 0x87543d, silver = 0xb8c6c6, white = 0xffffff;
type Point = [number, number, number];
const signs = [-1, 1];
const front = (kind: Place['kind'], depth: number) => kind==='gas' ? -depth*.11 :
  depth/2 - (kind==='school' || kind==='daycare' ? 2 : 0);
const garageDoor = (kind: Place['kind'], width: number, seed: number) =>
  (kind==='house' || (kind==='farm' && !(seed&1))) && !!(seed&2) && width>=8;

// The simulation routes to the sidewalk. These are the matching model entrances.
export const buildingFacing = (p: Place) => p.kind==='farm' ? (p.roadPt.z>p.z ? 0 : Math.PI) : p.rot;
export function buildingEntrance(p: Place) {
  const facing=buildingFacing(p), forward=Math.cos(facing);
  const x=garageDoor(p.kind,p.w,p.seed) ? -p.w*.16 : 0;
  const z=front(p.kind,p.d)+.29;
  return {x:p.x+x*forward,z:p.z+z*forward};
}

// Bake transforms and flat normals once. Each batch becomes a single draw call.
class Batch {
  parts: THREE.BufferGeometry[] = [];
  add(shape: THREE.BufferGeometry, color: number, x: number, y: number, z: number) {
    const g = shape.index ? shape.toNonIndexed() : shape;
    g.deleteAttribute('uv');
    g.computeVertexNormals();
    this.parts.push(paint(g.translate(x, y, z), color));
  }
  box(c: number, x: number, y: number, z: number, w: number, h: number, d: number, rx=0, ry=0, rz=0) {
    this.add(new THREE.BoxGeometry(w,h,d).rotateX(rx).rotateY(ry).rotateZ(rz), c,x,y,z);
  }
  drum(c: number, x: number, y: number, z: number, top: number, base: number, h: number, n=8) {
    this.add(new THREE.CylinderGeometry(top,base,h,n),c,x,y,z);
  }
  oval(c: number, x: number, y: number, z: number, w: number, h: number, d: number) {
    this.add(new THREE.IcosahedronGeometry(1).scale(w/2,h/2,d/2),c,x,y,z);
  }
  rod(c: number, a: Point, b: Point, radius: number, tip=radius, n=5) {
    const v = new THREE.Vector3(...b).sub(new THREE.Vector3(...a));
    const shape = new THREE.CylinderGeometry(tip,radius,v.length(),n);
    shape.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),v.normalize()));
    this.add(shape,c,(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2);
  }
  finish() { return mergeGeometries(this.parts); }
}

/** Group origin = footprint centre at ground. userData: { roofs: THREE.Mesh[], windowMaterial: THREE.MeshStandardMaterial, vents: [x,y,z][] (chimney and stack tops) } */
export function buildBuilding(spec: BuildingSpec): THREE.Group {
  const { width:w, depth:d, seed, kind:k } = spec;
  const barn = k==='farm' && !!(seed&1);
  const home = k==='house' || (k==='farm' && !barn);
  const civic = k==='townhall' || k==='library';
  const floors = Math.max(1,spec.floors);
  const h = floors*3.2, a=w/2, b=d/2;
  const solid = new Batch(), roofs = new Batch(), glass = new Batch();
  const box = solid.box.bind(solid);
  const roof = roofs.box.bind(roofs,white);
  const wall = barn ? 0xb84d40 : k==='clinic' ? 0xf5faf7 : k==='police' ? 0xc8d4d9 : spec.color;
  const facade = front(k,d);
  const depth = b+facade, mid = (facade-b)/2;
  const shopColors = { cafe:0x357967, diner:0xe45c49, restaurant:0x993643, bar:0xc764af,
    shop:0xe7a536, salon:0xb78bc6, hardware:0xd9692c, grocery:0x539556, cinema:0xb22339 };
  const accent = shopColors[k as keyof typeof shopColors];
  const chrome = k==='diner', dark = k==='bar';
  const baseColor = chrome ? silver : dark ? 0x3c394b : wall;
  const door = (x:number, z:number, width=1.5) => {
    box(cream,x,1.23,z+.04,width+.28,2.46,.16);
    box(home ? (seed&1 ? red : 0x376259) : slate,x,1.15,z+.14,width,2.3,.12);
    glass.box(white,x,1.58,z+.215,width*.73,.91,.04);
    box(gold,x+width*.32,1,z+.24,.1,.17,.1);
  };
  // Round the lunch counter's two end bays.
  if(chrome) {
    const r=Math.min(w*.19,d*.48);
    box(silver,0,h/2,0,w-2*r,h,d);
    box(silver,0,h/2,0,w,h-.01,d-2*r);
    for(const s of signs) for(const t of signs) {
      const x=s*(a-r), z=t*(b-r);
      solid.drum(silver,x,h/2,z,r,r,h,12);
      roofs.drum(white,x,h+.16,z,r+.2,r+.2,.3,12);
      solid.drum(red,x,h-.38,z,r+.06,r+.06,.2,12);
    }
    roof(0,h+.16,0,w-2*r,.32,d+.4);
    roof(0,h+.15,0,w+.4,.3,d-2*r);
  } else {
    box(baseColor,0,h/2,mid,w,h,depth);
    box(iron,0,.17,mid,w+.1,.34,depth+.1);
  }
  const vents:Point[]=[];
  const pitched = home || barn || k==='church' || civic;
  function gable(x:number,y:number,z:number,width:number,length:number,rise:number,color:number) {
    const shape = new THREE.Shape();
    shape.moveTo(-width/2,0); shape.lineTo(0,rise); shape.lineTo(width/2,0);
    solid.add(new THREE.ExtrudeGeometry(shape,{depth:length,bevelEnabled:false}),color,x,y,z-length/2);
    const angle=Math.atan2(rise,width/2);
    for(const s of signs) roof(x+s*width/4,y+rise/2+.08,z,Math.hypot(width/2,rise)+.55,.28,length+.54,0,0,-s*angle);
  }
  const rise = Math.min(5,a*(barn || k==='church' ? .88 : civic ? .32 : .44+(Math.abs(seed)%5)*.055));
  if(pitched) gable(0,h,mid,w,depth,rise,wall);
  else if(k==='factory') {
    for(let i=-1;i<=1;i++) {
      const x=i*w/3;
      roof(x,h+1.12,0,Math.hypot(w/3,2),.25,d+.32,0,0,Math.atan2(2,w/3));
      glass.box(white,x+w/6+.02,h+.98,0,.13,1.96,d);
      const wedge=new THREE.Shape();
      wedge.moveTo(-w/6,0); wedge.lineTo(w/6,2); wedge.lineTo(w/6,0);
      solid.add(new THREE.ExtrudeGeometry(wedge,{depth:d,bevelEnabled:false}),wall,x,h,-b);
    }
    for(const s of signs) {
      const x=s*w*.29;
      solid.drum(0xa65741,x,h+3,-b*.6,.55,.83,7);
      vents.push([x,h+6.6,-b*.6]);
      for(const y of [5,6]) solid.drum(cream,x,h+y,-b*.6,.64,.66,.4);
      solid.drum(iron,x,h+6.55,-b*.6,.64,.64,.16);
    }
  } else if(!chrome) {
    roof(0,h+.14,mid,w+.38,.28,depth+.38);
    box(cream,0,h-.12,mid,w+.24,.22,depth+.24);
    if(!['clinic','gas','police','daycare'].includes(k)) {
      for(const s of signs) {
        box(baseColor,s*a,h+.4,mid,.18,.42,depth+.2);
        box(baseColor,0,h+.4,mid+s*depth/2,w,.42,.18);
      }
      const x=(seed&1 ? 1:-1)*a*.55;
      box(silver,x,h+.63,-b*.5,2,.7,1.6);
      solid.drum(iron,x,h+1,-b*.5,.61,.61,.06);
      for(let j=-2;j<=2;j++) box(silver,x+j*.21,h+1.04,-b*.5,.06,.04,.88);
    }
  }

  // Flush panes save ten triangles per opening on the taller blocks.
  function pane(x:number,y:number,z:number,width:number,height:number,angle:number) {
    glass.add(new THREE.PlaneGeometry(width,height).rotateY(angle),white,x,y,z);
  }
  const garage = garageDoor(k,w,seed);
  const entry = garage ? -w*.16 : 0;
  if(!barn) door(entry,facade,home ? 1.05 : 1.65);
  // Recessed-looking window frames and sills. Limit the number of bays on large blocks.
  const nx=Math.min(8,Math.max(3,Math.floor(w/3))), nz=Math.min(6,Math.max(2,Math.floor(depth/3)));
  const office=k==='office', balcony=k==='apartment';
  for(let f=0; f<floors; f++) {
    const y=f*3.2+1.74, wh=office ? 2.81 : 1.56;
    for(let i=0;i<nx;i++) {
      const x=(i+.5)*w/nx-a, ww=w/nx*(office ? .9 : .57);
      if(!chrome) pane(x,y,-b-.04,ww,wh,Math.PI);
      if(barn || (f===0 && (accent || Math.abs(x-entry)<ww/2+1 || (garage && x>0)))) continue;
      pane(x,y,facade+.06,ww,wh,0);
      if(!office) box(cream,x,y-wh/2,facade+.1,ww+.24,.13,.29);
      if(balcony && f>0 && i%2===(seed&1)) {
        box(cream,x,y-1.42,facade+.52,ww+.8,.18,1.1);
        box(slate,x,y-.63,facade+1,ww+.76,.13,.12);
        for(const s of signs) box(slate,x+s*(ww/2+.32),y-1,facade+1,.1,.8,.1);
      }
    }
    if(!chrome) for(const s of signs) for(let i=0;i<nz;i++) {
      pane(s*(a+.04),y,(i+.5)*depth/nz-b,depth/nz*(office ? .89 : .54),wh,s*Math.PI/2);
    }
  }
  if(home) {
    const cx=-a*.62;
    box(0xa35948,cx,h+rise*.4,-b*.42,1.06,rise*1.25+.7,.93);
    box(cream,cx,h+rise*1.025+.35,-b*.42,1.23,.22,1.1);
    vents.push([cx,h+rise*1.025+.5,-b*.42]);
    const pw=seed&1 ? w*.47 : 2.6;
    box(timber,entry,.15,b+.78,pw,.3,1.7);
    for(const s of signs) box(cream,entry+s*(pw/2-.15),1.43,b+1.41,.16,2.8,.16);
    roof(entry,2.82,b+.82,pw+.35,.23,1.96,.15);
    if(garage) {
      box(cream,w*.31,1.3,b+.06,w*.32,2.6,.14);
      for(let i=1;i<=4;i++) box(silver,w*.31,i*.5,b+.14,w*.31,.045,.04);
    }
    if(seed&4) {
      const x=a*.59, y=h+rise*.45;
      box(wall,x,y,b*.67,2,1.65,1.7);
      gable(x,y+.82,b*.67,2,1.7,.72,wall);
      glass.box(white,x,y+.23,b*.67+.87,1,.89,.08);
    }
  }
  if(barn) {
    box(timber,0,1.55,b+.08,4,3.1,.16);
    for(const s of signs) {
      box(cream,0,1.55,b+.19,5,.17,.13,0,0,s*.64);
      box(cream,s*2,1.55,b+.18,.2,3.1,.14);
    }
    box(cream,0,3.12,b+.18,4.3,.22,.16);
    glass.box(white,0,h+rise*.46,b+.06,1.4,1.24,.14);
  }
  if(civic || k==='church') {
    const span=w*(civic ? .76 : .33), columns=civic ? 6 : 2;
    for(let i=0;i<columns;i++) solid.drum(cream,(i/(columns-1)-.5)*span,h/2,b+1,.24,.32,h);
    for(let i=0;i<3;i++) box(0xd7cbbb,0,.1+i*.18,b+.96-i*.14,span+2-i*.56,.2,1.92-i*.28);
    box(cream,0,h-.13,b+.81,span+1,.4,1.7);
    gable(0,h,b+.81,span+1,1.7,.92,cream);
    if(k!=='library') {
      const church=k==='church', y=h+rise+1.88, z=church ? b*.56 : 0;
      box(cream,0,y-1.78,z,3.12,3.56,3.12);
      box(slate,0,y,z,3.5,.24,3.5);
      if(church) {
        glass.box(white,0,y-1.11,z+1.59,.81,1.56,.08);
        roofs.drum(white,0,y+2.5,z,0,2.42,5,4);
        box(gold,0,y+5.48,z,.18,1.88,.18);
        box(gold,0,y+5.66,z,1.18,.17,.17);
      } else {
        solid.oval(0x558982,0,y+.35,z,4.5,3.8,4.5);
        solid.drum(gold,0,y+2.45,z,.06,.3,1.4);
        solid.rod(slate,[0,y-1.21,z+1.55],[0,y-1.21,z+1.68],.98,.98,12);
        solid.rod(cream,[0,y-1.21,z+1.68],[0,y-1.21,z+1.72],.82,.82,12);
        box(slate,0,y-.93,z+1.76,.1,.58,.07);
        box(slate,.22,y-1.21,z+1.76,.5,.11,.07);
      }
    }
  }
  if(accent) {
    const span=chrome ? w*.6 : w*.93;
    for(const s of signs) {
      glass.box(white,s*(span/4+.5),1.46,b+.07,span/2-1.13,2,.12);
      box(cream,s*(span/4+.5),1.46,b+.15,.11,2,.11);
    }
    const cinema=k==='cinema', length=cinema ? 2.6 : dark ? .46 : k==='hardware' ? 2 : 1.42;
    const stripes=['cafe','salon','restaurant'].includes(k) ? (k==='restaurant' ? 9 : 13) : 1;
    for(let i=0;i<stripes;i++) {
      const x=span*((i+.5)/stripes-.5), color=i%2 ? cream : accent;
      box(color,x,2.94,b+length/2,span/stripes,.2,length+.1,stripes>1 ? .32 : 0);
      box(color,x,2.67,b+length,span/stripes,k==='salon' ? .5 : .31,.14);
    }
    // Keep a strong silhouette and a ribbon of shop colour visible over the eaves.
    if(!chrome) {
      box(accent,0,h+.58,b-.38,w+.1,.24,.92);
      if(k==='grocery' || k==='hardware') {
        for(const s of signs) {
          box(cream,s*w*.21,h+.44,0,w*.26,.32,d*.28);
          for(let i=-1;i<=1;i++) box(0x7996a0,s*w*.21+i*w*.079,h+.63,0,w*.069,.08,d*.245);
        }
      }
    }
    if(chrome) {
      for(const s of signs) {
        const radius=Math.min(w*.19,d*.48);
        for(const t of signs) {
          const x=s*(a-radius), z=t*(b-radius);
          glass.add(new THREE.CylinderGeometry(radius+.025,radius+.025,1.49,5,1,true,
            (s>0 ? (t>0 ? 0 : 1) : (t>0 ? 3 : 2))*Math.PI/2,Math.PI/2),white,x,1.51,z);
        }
        pane(s*(a+.04),1.51,0,d-2*radius,1.49,s*Math.PI/2);
      }
    }
    if(cinema) {
      box(cream,0,3.61,b+1.29,span,1.24,2.58);
      box(accent,0,4.28,b+1.29,span+.2,.21,2.71);
      for(let i=-7;i<=7;i++) box(gold,i*span/16,2.9,b+2.7,.22,.22,.18);
      for(let i=-1;i<=1;i++) box(accent,i*.66,4.9,b+.24,.52,3.6-Math.abs(i),.65);
    } else if(k==='grocery') {
      for(const x of [a-3,a-1]) {
        for(const z of [b+.3,b+1.84]) box(iron,x,.5,z,.12,1,.12);
        box(silver,x,1,b+1.07,.16,.15,1.68);
      }
    } else if(dark || chrome || k==='shop') {
      box(accent,0,h+.55,b*.63,span*.43,.76,.35);
      box(cream,0,h+.56,b*.63+.19,span*.37,.12,.06);
      if(dark) box(accent,0,h-.42,0,w+.18,.2,d+.18);
    }
  }
  if(k==='clinic') {
    const size=Math.min(w,d)*.7;
    box(0xf5faf7,0,h+.3,0,size*1.15,.08,size*1.15);
    box(red,0,h+.4,0,size,.13,size*.31);
    box(red,0,h+.41,0,size*.31,.13,size);
  }
  if(k==='police') {
    box(0x23598e,0,2.78,0,w+.22,.45,d+.22);
    box(slate,0,h+.46,b*.52,4,.32,1.38);
    for(const s of signs) box(s<0 ? red : 0x408bff,s, h+.87,b*.52,1.8,.54,1.17);
  }
  if(k==='gas') {
    const z=b*.47;
    roof(0,4.29,z,w,.28,d*.49);
    box(red,0,4,z,w+.04,.39,d*.49+.06);
    for(const s of signs) box(red,0,4.45,z+s*d*.215,w,.08,d*.045);
    for(const s of signs) {
      const x=s*a*.56;
      box(cream,x,2,z,.44,4,.44);
      box(silver,x,.16,z,1.7,.32,2.5);
      box(red,x,1.04,z+.52,1.22,1.8,.58);
      box(slate,x,1.46,z+.83,.92,.57,.08);
    }
  }
  if(k==='daycare' || k==='school') {
    const school=k==='school';
    if(school) {
      const x=-a*.72;
      solid.drum(silver,x,4.5,b+.56,.075,.11,9);
      box(0xad4645,x+1.24,8.15,b+.56,2.5,1.42,.09);
      for(let i=0;i<3;i++) box(cream,x+1.24,7.7+i*.4,b+.56,2.51,.15,.11);
      box(slate,x+.51,8.45,b+.56,1.03,.85,.14);
      box(red,0,2.86,facade+.82,w*.35,.38,1.88);
    } else {
      const colors=[red,gold,0x5c9c8a,0x748bc1];
      for(let i=-9;i<=9;i++) if(Math.abs(i)>1) box(colors[Math.abs(i)%4],i*w/19,.53,b,.31,1.06,.15);
      for(const s of signs) box(cream,s*w*.29,.54,b-.11,w*.41,.18,.13);
      for(let i=-1;i<=1;i++) solid.oval(colors[i+1],i*1.69,h+.65,b*.26,1.92,1.83,1.92);
    }
  }
  if(k==='gym') {
    for(const s of signs) {
      box(slate,s*1.6,h+.62,0,.73,1.6,2.9);
      box(iron,s*2.16,h+.62,0,.4,1.4,2.1);
    }
    box(silver,0,h+.6,0,5.6,.49,.52);
    box(0xce6536,0,2.8,b+.5,w*.48,.32,1.26);
  }

  const g=new THREE.Group();
  const windowMaterial=new THREE.MeshStandardMaterial({color:0x416176,emissive:0xffcf7a,emissiveIntensity:0});
  const roofMesh=new THREE.Mesh(roofs.finish(),new THREE.MeshStandardMaterial({color:spec.roofColor}));
  const walls=new THREE.Mesh(solid.finish(),new THREE.MeshStandardMaterial({vertexColors:true}));
  const windows=new THREE.Mesh(glass.finish(),windowMaterial);
  // One occupancy draw per opening, including box and curved glass with many faces.
  windows.userData.paneSizes=glass.parts.map(part=>part.attributes.position.count);
  walls.castShadow=roofMesh.castShadow=true;
  walls.receiveShadow=roofMesh.receiveShadow=windows.receiveShadow=true;
  g.add(walls,roofMesh,windows);
  g.userData={roofs:[roofMesh],windowMaterial,vents};
  return g;
}

/** Vertex-coloured geometries meant for THREE.InstancedMesh (material: MeshStandardMaterial({ vertexColors: true })).
 *  Where noted, parts painted pure white (1,1,1) are tinted by the per-instance colour (setColorAt). */
export function treeGeometry(kind: 'pine' | 'bare'): THREE.BufferGeometry {
  const p=new Batch();
  if(kind==='pine') {
    const snowCaps=new Set<THREE.BufferGeometry>();
    p.drum(timber,0,1.2,0,.16,.31,2.4,6);
    for(let i=0;i<4;i++) {
      const r=2.13-i*.36;
      p.drum([0x254b44,0x316354,0x417465,0x598673][i],0,2.57+i*1.26,0,0,r,3.12,9);
      p.drum(0x527a6a,0,2.98+i*1.26,0,0,r*.78,2.39,9);
      snowCaps.add(p.parts.at(-1)!);
    }
    const tree=p.finish();
    // Repaint only the snow-catching caps on the shared detailed tree template.
    const caps:number[]=[];
    let start=0;
    p.parts.forEach(part=>{
      const end=start+part.attributes.position.count;
      if(snowCaps.has(part)) for(let v=start;v<end;v++) caps.push(v);
      start=end;
    });
    tree.userData.caps=caps;
    return tree;
  } else {
    p.drum(0x685044,0,3.4,0,.07,.34,6.8,6);
    for(let i=0;i<7;i++) {
      const angle=i*2.4, x=Math.cos(angle), z=Math.sin(angle), y=2+i*.54, r=2.43-i*.19;
      const fork: Point=[x*r*.67,y+1.13,z*r*.67];
      p.rod(0x6d5547,[0,y,0],fork,.18,.11,4);
      p.rod(0x796457,fork,[x*r,y+2.6,z*r],.114,.024,4);
      p.rod(0x796457,fork,[x*r*.85-z*.74,y+2,z*r*.85+x*.74],.096,.018,4);
    }
  }
  return p.finish();
}

/** Person ~1.75 m tall. body: torso+legs, torso painted white (tinted by shirt colour), legs dark. head: white (tinted by skin tone). */
export function personGeometry(): { body: THREE.BufferGeometry; head: THREE.BufferGeometry } {
  const p=new Batch();
  for(const s of signs) {
    p.box(slate,s*.115,.42,0,.18,.72,.23);
    p.box(iron,s*.115,.08,.044,.2,.16,.32);
    p.box(white,s*.284,1.1,0,.14,.56,.23,0,0,s*.14);
  }
  p.drum(white,0,1.055,0,.243,.286,.69,8);
  p.drum(white,0,1.39,0,.22,.24,.13,8);
  const head=new Batch();
  head.add(new THREE.IcosahedronGeometry(.188,1).scale(.94,1.06,.94),white,0,1.56,0);
  return {body:p.finish(),head:head.finish()};
}

/** Car ~4.4 m long along +Z. Body painted white (tinted per instance), glass/wheels dark. A taxi adds the lit roof sign. */
export function carGeometry(taxi=false): THREE.BufferGeometry {
  const p=new Batch();
  const lenses=new Set<THREE.BufferGeometry>();
  if(taxi) {
    p.box(0x2a2a2a,0,1.76,-.18,.9,.08,.3);
    p.box(cream,0,1.92,-.18,.86,.26,.24);
    lenses.add(p.parts.at(-1)!);
  }
  p.box(white,0,.66,0,1.82,.66,4.4);
  p.box(iron,0,.36,0,1.84,.15,4.25);
  const cabin=new THREE.CylinderGeometry(1,1.37,.68,4).rotateY(Math.PI/4).scale(.91,1,1.39);
  p.add(cabin,0x384e5c,0,1.3,-.18);
  p.box(white,0,1.65,-.18,1.37,.11,2.06);
  for(const s of signs) {
    p.box(silver,0,.47,s*2.2,1.83,.16,.09);
    p.box(white,s*.76,1.29,-.23,.13,.73,.13,0,0,s*.3);
    for(const t of signs) {
      p.box(t>0 ? cream : red,s*.62,.8,t*2.21,.49,.2,.05);
      lenses.add(p.parts.at(-1)!);
      p.rod(0x25292e,[s*.72,.35,t*1.41],[s*.98,.35,t*1.41],.35,.35,8);
      p.rod(silver,[s*.98,.35,t*1.41],[s*1,.35,t*1.41],.18,.18,6);
    }
  }
  return litVehicle(p,lenses);
}

function litVehicle(p:Batch,lenses:Set<THREE.BufferGeometry>) {
  for(const part of p.parts) {
    const emission=lenses.has(part) ? part.attributes.color.clone() :
      new THREE.BufferAttribute(new Float32Array(part.attributes.position.count*3),3);
    part.setAttribute('lampColor',emission);
  }
  return p.finish();
}

/** Trucks face +Z. Lengths are 7.4 m for the box truck and 17.4 m for the semi. */
export function truckGeometry(semi:boolean):THREE.BufferGeometry {
  const p=new Batch(), lenses=new Set<THREE.BufferGeometry>();
  const front=semi ? 8.7 : 3.7, length=2*front;
  const cargo=semi ? 13.3 : 4.8, cab=semi ? 3.28 : 2.2;
  const roof=semi ? 3.99 : 3.43;
  const cargoZ=-front+cargo/2, cabZ=front-cab/2;
  p.box(0x373d41,0,.68,0,1.72,.31,length-.3);
  p.box(semi ? 0xd0d4d8 : 0xece8dd,0,(roof+1.08)/2,cargoZ,2.46,roof-1.08,cargo);
  p.box(0xb6bec2,0,1.16,cargoZ,2.5,.16,cargo+.03);
  p.box(semi ? 0x8a4941 : 0xdbdbd4,0,1.52,cabZ,2.25,1.55,cab);
  p.box(0x3b515f,0,2.37,cabZ+.02,2.15,.66,cab-.09);
  p.box(semi ? 0x8a4941 : 0xdbdbd4,0,2.74,cabZ-.07,2.25,.13,cab-.03);
  if(semi) p.box(0x8a4941,0,2.94,cabZ-1.05,2.23,.45,1.17);
  p.box(0x44525c,0,1.53,front+.008,1.15,.57,.04);
  p.box(silver,0,.85,front,2.28,.22,.13);
  p.box(silver,0,.87,-front,2.38,.13,.13);
  p.box(0xa5aaac,0,2.17,-front-.01,.037,1.95,.025);
  const axles=semi ? [front-.82,front-3.7,front-4.88,-front+1.25,-front+2.45] : [front-.84,-front+1.14];
  for(const side of signs) {
    for(const z of axles) {
      p.rod(0x25292d,[side*.89,.49,z],[side*1.24,.49,z],.49,.49,8);
      p.rod(0x69747b,[side*1.24,.49,z],[side*1.26,.49,z],.22,.22,6);
    }
    p.box(cream,side*.84,1.17,front+.03,.39,.24,.06);
    lenses.add(p.parts.at(-1)!);
    p.box(red,side*1.02,1.04,-front-.05,.26,.19,.06);
    lenses.add(p.parts.at(-1)!);
    p.box(0x636f76,side*1.2,2.28,front-.43,.18,.28,.21);
  }
  return litVehicle(p,lenses);
}

export type AircraftKind='jet'|'turboprop'|'cessna';
export function aircraftGeometry(kind:AircraftKind):THREE.BufferGeometry {
  const p=new Batch(), lenses=new Set<THREE.BufferGeometry>();
  const jet=kind==='jet', small=kind==='cessna';
  const [length,span,radius]=jet ? [31,28,1.38] : small ? [8.3,11,.61] : [26,27,1.32];
  const wingY=jet ? -.35 : radius*.79, wingZ=length*.03;
  p.rod(0xe8edf0,[0,0,-length*.32],[0,0,length*.37],radius,radius,10);
  p.rod(0xe8edf0,[0,0,-length*.49],[0,0,-length*.32],.16,radius,8);
  p.oval(0xe8edf0,0,0,length*.365,radius*2,radius*2,length*.27);
  p.box(0x394c60,0,radius*.62,length*.408,radius*1.51,.2,length*.085,.30);
  const tailHeight=small ? 1.6 : jet ? 4.1 : 3.1;
  p.box(0x437188,0,tailHeight*.51,-length*.37,.22,tailHeight,length*.15,-.32);
  p.box(0xd4dfe2,0,jet ? tailHeight*.78 : .42,-length*.42,span*.31,.21,length*.105);
  for(const side of signs) {
    const sweep=jet ? -side*.29 : -side*.065;
    p.box(0xe3eaeb,side*span*.25,wingY,wingZ-(jet ? 1.7 : .18),span*.52,
      small ? .15 : .34,length*(jet ? .137 : .146),0,sweep);
    if(!small) {
      const engineX=side*span*(jet ? .20 : .16), engineY=wingY-.67;
      p.rod(0xd0dce0,[engineX,engineY,wingZ-1.8],[engineX,engineY,wingZ+1.4],.64,.79,8);
      p.rod(0x333e45,[engineX,engineY,wingZ+1.4],[engineX,engineY,wingZ+1.47],.55,.55,8);
      if(!jet) p.box(0x465660,engineX,engineY,wingZ+1.57,.18,3.35,.13,0,0,side*.6);
      p.box(0x526778,side*radius*.98,radius*.16,length*.035,.13,.29,length*.49);
    } else {
      p.box(0x40586a,side*.53,.25,.88,.2,.49,1.48);
      p.rod(0xcdd6d6,[side*.41,-.43,-.21],[side*3.35,wingY,.06],.065,.065,5);
    }
    const light=small ? 1.2 : 1.9;
    p.oval(side>0 ? 0xff3340 : 0x40ffa4,side*span*.485,wingY,wingZ-(jet ? 3.6 : .18),light,light,light);
    lenses.add(p.parts.at(-1)!);
  }
  if(small) p.box(0x465660,0,0,length*.50,1.85,.12,.1,0,0,.6);
  p.oval(white,0,.22,-length*.51,1.25,1.25,1.25);
  lenses.add(p.parts.at(-1)!);
  return litVehicle(p,lenses);
}

/** A 40-foot (12.2 m) city bus along +Z: white with a blue band, dark glass, lit sign over the windscreen. Tinted per instance. */
export function busGeometry():THREE.BufferGeometry {
  const p=new Batch(), lenses=new Set<THREE.BufferGeometry>();
  p.box(white,0,1.75,0,2.55,2.6,12.1);
  p.box(0x2c3a46,0,2.2,0,2.58,1.05,11.2);
  p.box(0x2b62b0,0,1.32,0,2.6,.32,12.13);
  p.box(0x2c3a46,0,2.05,6.05,2.3,1.5,.04);
  p.box(0xf4b03a,0,2.95,6.06,1.7,.22,.04);
  lenses.add(p.parts.at(-1)!);
  p.box(0xc9cdd0,0,3.15,-1.5,2.2,.3,4.2);
  for(const side of signs) {
    for(const z of [3.9,-3.6]) p.rod(0x25292d,[side*1.0,.5,z],[side*1.3,.5,z],.5,.5,8);
    p.box(cream,side*.95,.8,6.07,.3,.2,.05); lenses.add(p.parts.at(-1)!);
    p.box(red,side*1.1,.9,-6.07,.2,.4,.05); lenses.add(p.parts.at(-1)!);
  }
  return litVehicle(p,lenses);
}

/** The Staten Island Ferry's double-ended orange boats (310 × 70 ft, Molinari class): origin at the waterline, ends along ±Z. */
export function ferryGeometry():THREE.BufferGeometry {
  const p=new Batch(), lenses=new Set<THREE.BufferGeometry>();
  const hull=new THREE.Shape().moveTo(0,-47.244).lineTo(-6.5,-41).lineTo(-10.668,-28).lineTo(-10.668,28).lineTo(-6.5,41).lineTo(0,47.244)
    .lineTo(6.5,41).lineTo(10.668,28).lineTo(10.668,-28).lineTo(6.5,-41).closePath();
  p.add(new THREE.ExtrudeGeometry(hull,{depth:7.216,bevelEnabled:false}).rotateX(-Math.PI/2),0xe8622a,0,-4.216,0);
  p.box(0x3b3f44,0,3.05,0,21.336,.3,70);
  for(const [y,w,l] of [[4.6,18.6,66],[8,17,58],[11.1,14,44]] as const) {
    p.box(0xe8622a,0,y,0,w,3,l);
    p.box(0x3a4a55,0,y+.25,0,w+.06,1.1,l*.94);
    lenses.add(p.parts.at(-1)!);
  }
  p.box(0xf2efe6,0,13.6,0,9,2,12);
  for(const z of [-5,5]) p.box(0x3a4a55,0,13.8,z*1.21,9.06,.9,.06);
  p.drum(0xf2efe6,0,16.4,0,1.1,1.4,3.6,10);
  p.drum(0x1f2328,0,18.4,0,1.15,1.15,.5,10);
  return litVehicle(p,lenses);
}

/** A rooftop water tank: a cedar barrel on a steel stand with a conical cap, about 3.6 m across and 8 m tall overall. */
export function waterTowerGeometry():THREE.BufferGeometry {
  const p=new Batch();
  for(const [x,z] of [[-1.3,-1.3],[1.3,-1.3],[-1.3,1.3],[1.3,1.3]]) p.rod(0x3d3a37,[x,0,z],[x*.85,3,z*.85],.12,.12,4);
  p.box(0x3d3a37,0,2.95,0,3.3,.2,3.3);
  p.drum(0x8a6a4d,0,4.9,0,1.75,1.85,3.8,12);
  for(const y of [3.5,4.7,5.9]) p.drum(0x4a4540,0,y,0,1.88,1.88,.08,12);
  p.add(new THREE.ConeGeometry(2.05,1.6,12),0x5a5550,0,7.6,0);
  return p.finish();
}

/** Open 6 m runabout. Origin at the waterline, bow along +Z. */
export function boatGeometry():THREE.BufferGeometry {
  const p=new Batch();
  const hull=new THREE.Shape().moveTo(0,-3.15).lineTo(-.96,-1.65).lineTo(-1.13,.35)
    .lineTo(-1.04,2.83).lineTo(1.04,2.83).lineTo(1.13,.35).lineTo(.96,-1.65).closePath();
  p.add(new THREE.ExtrudeGeometry(hull,{depth:.47,bevelEnabled:false}).rotateX(-Math.PI/2),0xe8e5dd,0,-.09,0);
  p.box(0x417784,0,.37,-.69,1.76,.09,3.5);
  for(const z of [-1.41,.58]) p.box(0xcdb18c,0,.56,z,1.58,.31,.45);
  p.box(0x547783,0,.72,1.05,1.75,.43,.08,-.24);
  p.box(0x354759,0,.38,-2.96,.56,.76,.34);
  return p.finish();
}

export type AnimalKind = 'dog' | 'cat' | 'deer' | 'bear' | 'squirrel' | 'bird' | 'horse' | 'cow';
/** Faces +Z. Naturally coloured (not tinted). Realistic sizes. */
export function animalGeometry(kind: AnimalKind): THREE.BufferGeometry {
  // Dimensions in metres: shoulder height, barrel width and length, head size, coat.
  const [h,w,l,r,c]={
    dog:[.54,.29,.69,.27,0xbb7543], cat:[.27,.15,.4,.17,0x7e8084],
    deer:[1.02,.45,1.19,.32,0xb17a51], bear:[1.05,.86,1.76,.61,0x543c33],
    squirrel:[.14,.1,.21,.098,0xb85d2c], bird:[.12,.1,.16,.088,0x45546b],
    horse:[1.55,.68,1.82,.48,0x885035], cow:[1.35,.82,1.63,.54,0xede5d4],
  }[kind];
  const p=new Batch(), bird=kind==='bird', deer=kind==='deer', horse=kind==='horse';
  const bear=kind==='bear', cow=kind==='cow', small=kind==='squirrel';
  const tall=horse || deer, coat=horse || cow ? 0x483833 : c;
  const y=h-w*.31, headY=h+r*(tall ? 1.09 : bear ? .07 : .36), z=l*.53+r*.31;
  p.oval(c,0,y,0,w,w*1.17,l*1.23);
  p.rod(c,[0,y,l*.32],[0,headY,z],w*.46,r*.38,6);
  p.oval(c,0,headY,z,r,r,r*1.14);
  p.oval(bird ? gold : cow ? 0xd09384 : bear ? 0xa9846b : coat,0,headY-r*.16,z+r*.5,r*.62,r*.5,r*(tall ? 1.15 : .58));
  for(const s of signs) {
    for(const t of bird ? [0] : signs) {
      const x=s*w*.27, foot=t*l*.32;
      p.rod(coat,[x,0,foot],[x,y,foot],w*(bear ? .18 : .092),w*.17,5);
    }
    p.add(new THREE.OctahedronGeometry(r*.068),0x241f21,s*r*.31,headY+r*.095,z+r*.35);
    if(bird) p.oval(slate,s*w*.42,y,-l*.1,w*.44,w*.66,l);
    else if(bear) p.oval(c,s*r*.34,headY+r*.37,z,r*.37,r*.38,r*.24);
    else p.drum(coat,s*r*.3,headY+r*.46,z,0,r*.19,r*.48,4);
    if(deer) {
      const fork: Point=[s*.21,headY+.33,z-.12];
      p.rod(cream,[s*.08,headY+.1,z],fork,.04,.03);
      p.rod(cream,fork,[s*.29,headY+.55,z-.13],.031,.01);
      p.rod(cream,fork,[s*.14,headY+.5,z],.026,.01);
    }
    if(cow) {
      p.oval(coat,s*.29,y+.07,s*.28,.34,.64,.7);
      p.rod(cream,[s*.15,headY+.14,z],[s*.4,headY+.22,z],.09,.018);
    }
  }
  if(small) {
    p.oval(c,0,h,-.14,.13,.25,.13);
    p.oval(c,0,h+.102,-.093,.13,.13,.18);
  } else if(!bear) {
    const end: Point=[0,tall || cow ? h*.27 : bird ? h : h*1.49,-l*(bird ? .96 : .69)];
    p.rod(coat,[0,y+w*.19,-l*.43],end,w*.124,w*(horse ? .2 : .058));
    if(kind==='cat') p.rod(coat,end,[0,h*1.78,-l*.62],.014,.011);
    if(horse) p.rod(coat,[0,h,l*.22],[0,headY+.17,z-.12],.15,.092);
  }
  return p.finish();
}

/** Props for static scenery (merged + vertex coloured). */
export function propGeometry(kind: 'streetlight' | 'bench' | 'fence' | 'mailbox' | 'hydrant' | 'xmasTree' | 'playground' | 'fountain'): THREE.BufferGeometry {
  const p=new Batch(), box=p.box.bind(p);
  switch(kind) {
    case 'streetlight':
      p.drum(iron,0,2.65,0,.064,.112,5.3);
      p.drum(iron,0,.34,0,.15,.24,.68);
      p.rod(iron,[0,5.21,0],[0,5.61,1.15],.083);
      box(iron,0,5.62,1.28,.51,.18,.94);
      box(0xd7dedf,0,5.47,1.28,.43,.14,.79);
      break;
    case 'bench':
      for(const s of signs) {
        box(iron,s*.72,.24,0,.12,.48,.54);
        box(iron,s*.72,.68,-.24,.1,.71,.09);
      }
      for(let i=-1;i<=1;i++) box(timber,0,.5,i*.2,1.98,.08,.17);
      for(const y of [.76,.96]) box(timber,0,y,-.19,1.98,.16,.08);
      break;
    case 'fence':
      for(const s of signs) box(timber,s*.93,.61,0,.14,1.22,.14);
      for(const y of [.38,.91]) box(0xb88d65,0,y,0,1.91,.16,.09);
      break;
    case 'mailbox':
      box(timber,0,.56,0,.13,1.12,.13);
      box(0x3e6284,0,1.21,0,.39,.31,.61);
      p.rod(0x3e6284,[0,1.36,-.3],[0,1.36,.3],.194,.194,10);
      box(red,.22,1.49,0,.04,.41,.05);
      box(red,.22,1.66,.08,.05,.13,.21);
      break;
    case 'hydrant':
      p.drum(red,0,.42,0,.16,.19,.84);
      p.drum(red,0,.92,0,.06,.23,.21);
      p.rod(red,[-.29,.56,0],[.29,.56,0],.105);
      p.drum(gold,0,.78,0,.2,.2,.09);
      break;
    case 'xmasTree':
      p.drum(timber,0,.5,0,.24,.34,1);
      for(let i=0;i<3;i++) {
        const r=2.06-i*.39;
        p.drum(0x286148,0,1.94+i*1.16,0,0,r,2.94,10);
        for(let j=0;j<8;j++) {
          const angle=j*Math.PI/4+i;
          p.add(new THREE.OctahedronGeometry(.18),j%2 ? red : gold,Math.cos(angle)*r*.84,.86+i*1.16,Math.sin(angle)*r*.84);
        }
      }
      for(let i=0;i<4;i++) box(gold,0,5.81,0,.16,1,.16,0,0,i*Math.PI/4);
      break;
    case 'playground':
      for(const s of signs) {
        for(const t of signs) p.rod(0x427786,[s*1.85,0,t*1.25],[s*1.85,2.77,0],.087);
        for(const t of signs) box(iron,s*.81+t*.31,1.63,0,.044,2.21,.044);
        box(red,s*.81,.53,0,.73,.1,.42);
      }
      box(gold,0,2.78,0,4.12,.21,.21);
      break;
    case 'fountain':
      p.drum(silver,0,.27,0,2.3,2.04,.54,16);
      p.drum(0x87c5cf,0,.54,0,2.08,2.08,.054,16);
      p.drum(cream,0,1,0,.31,.6,1);
      p.drum(silver,0,1.58,0,1.22,.43,.41,12);
      p.drum(0x87c5cf,0,1.79,0,1.09,1.09,.04,12);
      p.drum(cream,0,2.05,0,.14,.26,.51);
      p.oval(gold,0,2.42,0,.48,.48,.48);
  }
  return p.finish();
}

export function paint(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const c = new THREE.Color(hex); const n = g.attributes.position.count; const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3)); return g;
}

/** A New York subway car (R142/R160-style stainless steel, ~18 m) or, with `rail`, a Metro-North M8 coach (~26 m).
 *  Faces +Z, origin at the rail head. The window band is a lens: it glows with the cabin lights at night. */
export function trainCarGeometry(rail=false):THREE.BufferGeometry {
  const p=new Batch(), lenses=new Set<THREE.BufferGeometry>();
  const L=rail ? 25.9 : 18.3, W=rail ? 3.2 : 3.05, H=rail ? 4.1 : 3.7;
  p.box(0xb9bec4,0,.55+H/2,0,W,H,L-.3);                       // stainless body
  p.box(0x2c3138,0,.4,0,W-.5,.5,L-3);                         // underframe
  p.box(0xe9ecef,0,H+.6,0,W-.6,.2,L-1.2);                    // roof
  p.box(0xfff2d4,0,.55+H*.62,0,W+.04,H*.28,L-2.4);            // window band (lit cabin)
  lenses.add(p.parts.at(-1)!);
  p.box(rail ? 0x1d4f91 : 0x6e7378,0,.55+H*.33,0,W+.05,.22,L-.6);   // M8 blue stripe; subway: grey belt line
  for(const side of signs) for(const z of [-L/2+3,L/2-3]) p.box(0x1d2125,side*(W/2-.4),.35,z,.4,.6,2.4);   // trucks
  for(const z of [-L/3,0,L/3]) for(const side of signs) p.box(0x7a8087,side*(W/2+.03),.55+H*.42,z,.04,H*.75,1.3);   // doors
  return litVehicle(p,lenses);
}

/** A subway stair entrance: a dark green iron railing around the stairwell with the two green globe lamps
 *  ("this entrance is open all the time"). Faces +Z (the stairs go down toward -Z), origin at the top step. */
export function subwayEntranceGeometry():THREE.BufferGeometry {
  const p=new Batch(), lenses=new Set<THREE.BufferGeometry>();
  const rail=0x2b4433;
  for(const side of signs) {
    p.box(rail,side*.95,.55,-2.1,.08,1.1,4.6);                 // side railings
    p.box(rail,side*.95,1.08,-2.1,.12,.06,4.6);
    p.rod(rail,[side*1.05,0,.1],[side*1.05,2.6,.1],.07,.07,6);   // lamp posts
    p.add(new THREE.SphereGeometry(.24,10,6),0x47d16a,side*1.05,2.78,.1);
    lenses.add(p.parts.at(-1)!);
  }
  p.box(rail,0,.55,-4.4,1.98,1.1,.08);                          // back railing
  p.box(0x2a2a2c,0,.03,-2.1,1.8,.06,4.4);                       // the stairwell's dark mouth
  return litVehicle(p,lenses);
}
