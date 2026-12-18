import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ROAD_HALF } from '../sim/town.ts';
import { siteFootprint, siteStage } from '../sim/growth.ts';
import { foliage } from '../sim/calendar.ts';
import { makeRng, rand } from '../sim/rng.ts';
import type { Place, Weather, WorldState } from '../sim/types.ts';
import { buildBuilding, buildingEntrance, buildingFacing, carGeometry, paint, propGeometry, treeGeometry } from './assets.ts';
import { carColor, contactShadows, Crowd, moodColor } from './actors.ts';
import { smoke } from './smoke.ts';

const snow = new T.Color(0xf2f7fc);
const vertex = new T.MeshLambertMaterial({ vertexColors: true });
const horizontal = () => new T.PlaneGeometry().rotateX(-Math.PI / 2);
const transform = new T.Object3D();
const tint = new T.Color();
type Prop = Parameters<typeof propGeometry>[0] | 'pine' | 'bare';
type Instance = [number, number, number, number, number, number, number, number];

// Batch the repeated landscape pieces by geometry, including all the road markings.
class Stamps {
  rows: Instance[] = [];
  add(x: number, z: number, w = 1, d = w, y = 0, color = 0xffffff, angle = 0, h = w) {
    this.rows.push([x, z, w, d, y, color, angle, h]);
  }
  // Partition dense foliage so the GPU can skip unseen districts at street scale.
  tiles() {
    const groups=new Map<string,Stamps>();
    for (const row of this.rows) {
      const key=Math.floor(row[0]/600)+','+Math.floor(row[1]/600);
      let tile=groups.get(key);
      if (!tile) groups.set(key,tile=new Stamps());
      tile.rows.push(row);
    }
    return groups.values();
  }
  bake(scene: T.Scene, geo: T.BufferGeometry, mat: T.Material, casts = false) {
    const mesh = new T.InstancedMesh(geo, mat, this.rows.length);
    this.rows.forEach(([x,z,w,d,y,c,a,h], i) => {
      transform.position.set(x, y, z);
      transform.rotation.y = a;
      transform.scale.set(w, h, d);
      transform.updateMatrix();
      mesh.setMatrixAt(i, transform.matrix);
      mesh.setColorAt(i, tint.setHex(c));
    });
    mesh.castShadow = casts;
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  }
}

// Trees bend downwind with height and sway in gusts; each tree's phase comes from where it stands.
function sway(material:T.MeshLambertMaterial) {
  material.onBeforeCompile=shader=>{
    shader.uniforms.swayClock=sky.clock; shader.uniforms.sway=sky.sway;
    shader.vertexShader='uniform float swayClock,sway;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      #ifdef USE_INSTANCING
        vec2 root=instanceMatrix[3].xz;
        vec3 downwind=transpose(mat3(instanceMatrix))*vec3(.93,0.,.37);
        downwind.y=0.; downwind=normalize(downwind);
      #else
        vec2 root=vec2(0.); vec3 downwind=vec3(.93,0.,.37);
      #endif
      float lift=max(transformed.y,0.)/7.;
      float gust=.55+.3*sin(swayClock*(1.1+sway)+root.x*.031+root.y*.017)+.15*sin(swayClock*2.9+root.x*.21-root.y*.13);
      transformed+=downwind*sway*lift*lift*gust;
    `);
  };
  return material;
}
const worldSurface=`
  #include <begin_vertex>
  vec4 surfacePosition=vec4(transformed,1.);
  #ifdef USE_INSTANCING
    surfacePosition=instanceMatrix*surfacePosition;
  #endif
  surface=(modelMatrix*surfacePosition).xz;
`;
// Live weather for the ground and trees, advanced every frame by town().weather(). Clock is real seconds.
const sky={clock:{value:0}, sway:{value:.2}, drift:{value:new T.Vector2()}, patchy:{value:0}, wetness:{value:0}};
// Ground materials share cloud shadows (patchy when the sky is part cloudy, in daylight) drifting downwind.
// Paved ones also darken while wet and dry out over a few sim hours after the rain stops.
function grain(material:T.MeshLambertMaterial, strength:number, paved=false) {
  material.onBeforeCompile=shader=>{
    shader.uniforms.grainStrength={value:strength};
    shader.uniforms.cloudDrift=sky.drift; shader.uniforms.patchy=sky.patchy;
    shader.uniforms.wetness=paved ? sky.wetness : {value:0};
    shader.vertexShader='varying vec2 surface;\n'+shader.vertexShader.replace('#include <begin_vertex>',worldSurface);
    shader.fragmentShader=`
      varying vec2 surface;
      uniform float grainStrength,patchy,wetness;
      uniform vec2 cloudDrift;
      float lump(vec2 p) {
        vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
        float a=fract(sin(dot(i,vec2(127.1,311.7)))*43758.5), b=fract(sin(dot(i+vec2(1,0),vec2(127.1,311.7)))*43758.5);
        float c=fract(sin(dot(i+vec2(0,1),vec2(127.1,311.7)))*43758.5), d=fract(sin(dot(i+vec2(1,1),vec2(127.1,311.7)))*43758.5);
        return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
      }
      float speck(vec2 p) {
        vec3 q=fract(vec3(p.xyx)*.1031);
        q+=dot(q,q.yzx+33.33);
        return fract((q.x+q.y)*q.z);
      }
    `+shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      float footprint=max(length(dFdx(surface)),length(dFdy(surface)));
      float detail=(speck(floor(surface*4.))-.5)*(1.-smoothstep(.07,.25,footprint));
      float drift=sin(surface.x*.47+surface.y*.24)*sin(surface.x*.28-surface.y*.59);
      diffuseColor.rgb*=1.+grainStrength*(detail+drift*.19*(1.-smoothstep(.35,1.4,footprint)));
      if(patchy>.001) {
        vec2 q=(surface-cloudDrift)/240.;
        float n=lump(q)*.65+lump(q*2.3+7.)*.35;
        diffuseColor.rgb*=1.-patchy*smoothstep(.48,.62,n);
      }
      diffuseColor.rgb*=1.-wetness*.3;
    `);
  };
  return material;
}

// The river runs along z; ripples drift downstream in real seconds so the water moves even while the sim is paused.
const flow={value:0};
function riverMaterial() {
  const material=new T.MeshStandardMaterial({roughness:.24,metalness:.12});
  material.onBeforeCompile=shader=>{
    shader.uniforms.flow=flow; shader.uniforms.sway=sky.sway;
    shader.vertexShader='varying vec2 surface;\n'+shader.vertexShader.replace('#include <begin_vertex>',worldSurface);
    shader.fragmentShader='varying vec2 surface;\nuniform float flow,sway;\n'+shader.fragmentShader.replace('#include <normal_fragment_maps>',`
      #include <normal_fragment_maps>
      float y=surface.y-flow*1.6;
      vec2 ripples=vec2(sin(y*.49+sin(surface.x*.11+flow*.3)),sin(y*1.03+surface.x*.35))+.45*vec2(sin(surface.x*.8+y*.23-flow*.9),sin(y*2.1-flow*1.7));
      // calm water lies nearly flat; wind roughens it
      normal=normalize(normal+vec3(ripples*(.022+.05*min(1.,sway)),0.));
    `).replace('#include <opaque_fragment>',`
      vec3 viewDirection=isOrthographic ? vec3(0.,0.,1.) : normalize(vViewPosition);
      float reflection=pow(1.-max(0.,dot(normal,viewDirection)),3.);
      outgoingLight+=diffuseColor.rgb*reflection*.18;
      #include <opaque_fragment>
    `);
  };
  return material;
}

function landscape(scene: T.Scene, w: WorldState, pineTree:T.BufferGeometry, driveways:Map<number,number[]>) {
  const rng = makeRng(w.seed + 413), random = () => rand(rng);
  const grass = grain(new T.MeshLambertMaterial(),.15), field = grain(new T.MeshLambertMaterial(),.10);
  const floor = new T.Mesh(horizontal(), grass);
  floor.scale.set(12000, 1, 12000);
  floor.receiveShadow = true;
  scene.add(floor);
  const roads = new Stamps(), paths = new Stamps(), furrows = new Stamps(), lamps = new Stamps(), pools = new Stamps();
  const treeBank:[number,number][]=[];
  const rails=new Stamps(), banks=new Stamps(), water=new Stamps();
  const river=w.river, riverLength=river.z1-river.z0;
  const middle=(river.z0+river.z1)/2;
  water.add(river.x,middle,river.w,riverLength+5000,.029,0x4b8795);
  for (const side of [-1,1]) {
    banks.add(river.x+side*(river.w/2+1),middle,2,riverLength+5000,.036,0x9aa9a9);
    for (let z=river.z0;z<river.z1;z+=5+random()*9) {
      if (!w.roads.some(r=>r.bridge && Math.abs(w.nodes[r.a].z-z)<12))
        treeBank.push([river.x+side*(river.w/2+4+random()*6),z]);
    }
  }
  const props = new Map<Prop, Stamps>();
  function prop(kind: Prop, x: number, z: number, scale = 1, angle = 0) {
    let stamps = props.get(kind);
    if (!stamps) props.set(kind, stamps = new Stamps());
    stamps.add(x, z, scale, scale, .08, 0xffffff, angle);
  }
  function tree(x: number, z: number, size: number, pine = .65) {
    prop(random() < pine ? 'pine' : 'bare', x, z, size * (.72 + random() * .62), random() * 6.28);
  }
  const degree=new Uint16Array(w.nodes.length);
  for (const r of w.roads) { degree[r.a]++; degree[r.b]++; }
  for (const r of w.roads) {
    const a = w.nodes[r.a], b = w.nodes[r.b], dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz), angle = Math.atan2(-dz, dx);
    const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2;
    roads.add(x, z, len + 14, 14, .055, 0xbfc3c1, angle);
    roads.add(x, z, len + 10, 10, .09, 0x56606c, angle);
    if (r.bridge) {
      for (const side of [-1,1]) {
        rails.add(x,z+side*6.87,river.w+8,.34,.8,0xb5b6b4,0,.38);
        for (let k=-28;k<=28;k+=4) rails.add(x+k,z+side*6.87,.45,.45,.61,0x677b85,0,1);
      }
    }
    if (r.arterial || r.bridge) {
      for (const side of [-1,1]) roads.add(x-dz/len*.28*side,z+dx/len*.28*side,len-15,.19,.125,0xf7c96a,angle);
    } else for (let s = 13; s < len - 10; s += 8) {
      roads.add(a.x + dx*s/len, a.z + dz*s/len, 3.8, .23, .12, 0xf5d795, angle);
    }
    for (const [node,s] of [[r.a,9],[r.b,len-9]]) {
      if (degree[node]<2) continue;
      for (let k = -4; k <= 4; k++) {
        roads.add(a.x + (dx*s - dz*k)/len, a.z + (dz*s + dx*k)/len, 2.4, .55, .12, 0xcad2d3, angle);
      }
    }
    for (let s = 16; s < len; s += 46) {
      const side = s === 16 ? 1 : -1, lx = a.x + (dx*s - dz*side*5.6)/len, lz = a.z + (dz*s + dx*side*5.6)/len;
      const rot = angle + (side > 0 ? Math.PI : 0);
      prop('streetlight', lx, lz, 1, rot);
      lamps.add(lx + Math.sin(rot)*1.28, lz + Math.cos(rot)*1.28, .55, .85, 5.52, 0xffffff, rot, .22);
      pools.add(lx + Math.sin(rot)*2.6, lz + Math.cos(rot)*2.6, 18, 18, .18);
    }
  }
  const { woods, fields: f } = w;
  for (const [x,z] of treeBank) tree(x,z,1.2);
  const onLand=(x:number)=>Math.abs(x-river.x)>river.w/2+2;
  for (let i = 0; i < 1500; i++) {
    const x=woods.x+(random()-.5)*woods.w;
    if (onLand(x)) tree(x,woods.z+(random()-.5)*woods.d,1.8,.91);
  }
  const edge=w.nodes[0];
  for (let i=0;i<80;i++) {
    const x=(random()-.5)*3600, z=(random()-.5)*2400;
    if (Math.abs(x)<-edge.x+90 && Math.abs(z)<-edge.z+90 || !onLand(x) || Math.abs(x-f.x)<f.w/2+60 && Math.abs(z-f.z)<f.d/2+60) continue;
    for (let n=0;n<12;n++) {
      const tx=x+(random()-.5)*82;
      if (onLand(tx)) tree(tx,z+(random()-.5)*54,1.7,.87);
    }
  }
  for (let i=0;i<180;i++) {
    const x=(random()-.5)*woods.w;
    if (onLand(x)) tree(x,-edge.z+18+random()*58,1.32);
    tree(-edge.x+22+random()*48,(random()-.5)*-2*edge.z,1.48);
  }
  const farms=w.places.filter(p=>p.kind==='farm' && !p.vacantLot);
  const countyZ=farms[0]?.roadPt.z ?? f.z;
  for (const side of [-1,1]) for (const column of [-1,1]) {
    const x=f.x+column*f.w/4, half=f.w/4-3, far=f.d/2-10;
    const farm=farms.find(p=>Math.abs(p.x-x)<half && (p.z-countyZ)*side>0);
    const yard=farm ? farm.w/2+7 : 0;
    const behind=farm ? Math.abs(farm.z-countyZ)+farm.d/2+7 : 10;
    function strip(left:number,right:number,start:number,ridge=false) {
      if (right<=left) return;
      furrows.add((left+right)/2,countyZ+side*(start+far)/2,right-left,far-start,
        ridge?.021:.012,ridge?0xbdb29e:0xe3d7be);
    }
    // Leave bare ground from the roadside gate to just beyond the barn.
    if (farm) {
      strip(x-half,farm.x-yard,10);
      strip(farm.x-yard,farm.x+yard,behind);
      strip(farm.x+yard,x+half,10);
    } else strip(x-half,x+half,10);
    for (let n=-68;n<70;n+=4) {
      const stop=farm && Math.abs(x+n-farm.x)<yard+1 ? behind : 10;
      strip(x+n-.675,x+n+.675,stop,true);
    }
    for (let n=-70;n<=70;n+=2) {
      if (!farm || Math.abs(x+n-farm.x)>4) prop('fence',x+n,countyZ+side*10);
    }
  }
  for (const p of w.places) {
    if (p.vacantLot) continue;
    const dir = Math.cos(buildingFacing(p));
    if (p.kind === 'park') {
      paths.add(p.x, p.z, 4, p.d,.029);
      paths.add(p.x, p.z, p.w, 4,.029);
      paths.add(p.x, p.z, 17, 17,.032,0xf1e4d3, Math.PI/4);
      prop('fountain', p.x, p.z, 1.5);
      prop('playground', p.x+18,p.z-17,1.4);
      prop('xmasTree',p.x-12,p.z+10,1.65);
      for (const sign of [-1,1]) for (let n = -30; n <= 30; n+=10) {
        if (!n) continue;
        tree(p.x+n,p.z+sign*34,1.32);
        tree(p.x+sign*34,p.z+n,1.14);
        prop('bench',p.x+n,p.z+sign*3.5,1.15,sign>0 ? Math.PI : 0);
      }
    } else {
      const curb=p.roadPt.z-dir*ROAD_HALF;
      const entry=buildingEntrance(p);
      const len=(curb-entry.z)*dir;
      const garage=p.kind==='house' && !!(p.seed&2);
      if (len>0) paths.add(entry.x,curb-dir*len/2,p.kind==='house' ? 1.75 : 4,len,.035);
      // businesses, civic buildings and apartment blocks sit on paved lots (forecourt and parking to the curb), not lawn
      if (p.kind!=='house' && p.kind!=='farm') {
        const z0=Math.min(curb,p.z-p.d/2-4), z1=Math.max(curb,p.z+p.d/2+4);
        paths.add(p.x,(z0+z1)/2,p.w+8,z1-z0,.031,p.zone==='I' ? 0x9b9f9d : 0xb3b3ac);
        // a row of painted stalls where the forecourt is deep enough to park in
        const toCurb=Math.sign(curb-p.z), gap=Math.abs(curb-(p.z+toCurb*p.d/2));
        if (gap>11 && p.zone!=='D') for (let k=-p.w/2+2;k<=p.w/2-2;k+=3.2) {
          if (Math.abs(p.x+k-entry.x)<4) continue; // keep the walkway to the door clear
          paths.add(p.x+k,curb-toCurb*5.5,.16,5,.034,0xf2f2ee);
        }
      }
      if (p.kind==='house') {
        const side = garage ? dir : random() > .5 ? -1 : 1;
        const drive=garage ? len : 18;
        const driveX=p.x+side*(garage?p.w*.31:8.8), driveZ=curb-dir*drive/2;
        paths.add(driveX,driveZ,3.7,drive,.033,0xe3e2da);
        if (drive>5) driveways.set(p.id,[driveX,driveZ,buildingFacing(p)]);
        prop('mailbox',p.x-side*3,p.door.z-dir*1.7,1,p.rot);
        tree(p.x-side*9,p.z+dir*4,1.03,.42);
        tree(p.x+random()*14-7,p.z-dir*15,1.14);
        if (p.seed%3===0) for (let k = -5; k<=5; k++) prop('fence',p.x+k*2,p.door.z-dir*38);
      }
    }
  }
  for (let i=0; i<w.nodes.length-1; i++) {
    const n = w.nodes[i]; prop('hydrant', n.x+7.6,n.z+7.6);
  }
  const distantPine=sway(new T.MeshLambertMaterial()), distantBare=sway(new T.MeshLambertMaterial({color:0x817668}));
  const treeVertex=sway(new T.MeshLambertMaterial({vertexColors:true}));
  const detailed:T.InstancedMesh[]=[], simplified:T.InstancedMesh[]=[], canopies:T.InstancedMesh[]=[];
  // Summer canopy over the bare deciduous frame; season sets its colour and whether it shows (see update).
  const leaves=sway(new T.MeshLambertMaterial({color:0x5d7f3e,flatShading:true}));
  const canopy=mergeGeometries([
    new T.IcosahedronGeometry(2.5,0).scale(1,.78,1).translate(0,5.7,0),
    new T.IcosahedronGeometry(1.7,0).translate(1.2,6.9,-.4),
    new T.IcosahedronGeometry(1.6,0).translate(-1.1,6.6,.9),
  ])!;
  const shade=(m:T.InstancedMesh) => {                    // each crown turns a little differently in autumn
    const c=new T.Color();
    for (let i=0;i<m.count;i++) { const h=((i*2654435761)>>>0)/4294967296; m.setColorAt(i,c.setRGB(.86+h*.22,.8+((h*7)%1)*.3,.82+((h*13)%1)*.2)); }
    m.visible=false; canopies.push(m);
  };
  for (const [kind, stamps] of props) {
    if (kind==='pine' || kind==='bare') {
      const trees=kind==='pine' ? pineTree : treeGeometry(kind);
      for (const tile of stamps.tiles()) detailed.push(tile.bake(scene,trees,treeVertex,true));
      if (kind==='bare') for (const tile of stamps.tiles()) shade(tile.bake(scene,canopy,leaves,true));
      const pine=kind==='pine';
      const crown=pine ? new T.ConeGeometry(2.25,7.7,6).translate(0,4,0) : new T.ConeGeometry(1.45,6,4).translate(0,3.3,0);
      simplified.push(stamps.bake(scene,crown,pine ? distantPine : distantBare,true));
    } else {
      const geometry=propGeometry(kind);
      if (kind==='fence' || kind==='mailbox' || kind==='hydrant' || kind==='streetlight') {
        for (const tile of stamps.tiles()) detailed.push(tile.bake(scene,geometry,vertex,true));
      } else stamps.bake(scene,geometry,vertex,true);
    }
  }
  rails.bake(scene,new T.BoxGeometry(),new T.MeshLambertMaterial(),true);
  banks.bake(scene,horizontal(),new T.MeshLambertMaterial());
  const river3=water.bake(scene,horizontal(),riverMaterial());
  river3.onBeforeRender=()=>{ flow.value=performance.now()/1000%1e4; };
  paths.bake(scene, horizontal(), grain(new T.MeshLambertMaterial({color:0xc6c3b8}),.18,true));
  roads.bake(scene, horizontal(), grain(new T.MeshLambertMaterial(),.20,true));
  furrows.bake(scene,horizontal(),field);
  const light = new T.MeshBasicMaterial({color:0xffefd3});
  const bulbs = lamps.bake(scene,new T.BoxGeometry(),light);
  const halo = new T.ShaderMaterial({
    transparent:true, depthWrite:false, blending:T.AdditiveBlending,
    uniforms:{ power:{value:0} },
    vertexShader:'varying vec2 v; void main(){v=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}',
    fragmentShader:'varying vec2 v; uniform float power; void main(){float a=max(0.,1.-length(v));gl_FragColor=vec4(1.,.9,.74,a*a*power);}',
  });
  const glows=pools.bake(scene,horizontal(),halo);
  let lastCover=-1, lastNear:boolean|undefined, lastLeaf='';
  // after dark colour vision fades (rods), so lawns read grey-blue rather than green
  const nightGround=new T.Color(0x8e96a0), dormant=new T.Color(0xaba58b), lawn=new T.Color(0x8aa35c), soil=new T.Color(0x8c7656), sprout=new T.Color(0x7e9c4b), ripe=new T.Color(0xc9ab62), stubble=new T.Color(0xb9a779);
  const bareTwig=new T.Color(0x817668), summer=new T.Color(0x5d7f3e), spring=new T.Color(0x8fae55), fall=new T.Color(0xc77a2e), brown=new T.Color(0x8a6a45);
  return (cover:number, power:number, near:boolean, t:number, dark=0) => {
    const f=foliage(t), key=`${f.leaves.toFixed(2)}|${f.autumn.toFixed(2)}|${near}`;
    if (lastNear!==near || key!==lastLeaf) {
      for (const m of detailed) m.visible=near;
      for (const m of simplified) m.visible=!near;
      for (const m of canopies) m.visible=near && f.leaves>.3;
      // fresh light green while leafing out, then summer green, turning orange and browning as leaves fall
      leaves.color.copy(spring).lerp(summer,Math.max(0,Math.min(1,f.leaves*1.6-.6))).lerp(fall,f.autumn).lerp(brown,f.autumn*(1-f.leaves));
      distantBare.color.copy(bareTwig).lerp(leaves.color,f.leaves);
      lastNear=near; lastLeaf=key;
    }
    if (cover!==lastCover) {
      lastCover=cover;
      distantPine.color.setHex(0x386357).lerp(snow,cover*.36);
      tint.setHex(0x527a6a).lerp(snow,cover);
      const colors=pineTree.attributes.color;
      for (const i of pineTree.userData.caps) colors.setXYZ(i,tint.r,tint.g,tint.b);
      colors.needsUpdate=true;
    }
    // lawns and verges: dormant straw in winter, green through the growing season, dulling late in summer
    grass.color.copy(dormant).lerp(lawn,f.lawn*(1-f.ripe*.35)).lerp(snow,cover).lerp(nightGround,dark*.55);
    // fields: last year's stubble, spring-tilled soil, young corn, full green, drying gold, then harvested stubble
    field.color.copy(stubble).lerp(soil,f.till).lerp(sprout,f.crop).lerp(ripe,f.ripe).lerp(stubble,f.harvest).lerp(snow,cover).lerp(nightGround,dark*.55);
    bulbs.visible = power > .15 && near;
    glows.visible = power > .045;
    halo.uniforms.power.value = power * .59;
  };
}

// Most US low-slope commercial roofs are grey or white membrane, not the dark shingle colours pitched roofs use.
// Dark flat roofs become weathered grey; deliberate brand colours (diner, gas canopy, daycare) stay.
const membrane=new T.Color(0xb4b8b9), roofTint=new T.Color();
const PITCHED=new Set(['house','farm','church','townhall','library']), BRANDED=new Set(['diner','gas','daycare']);
function flatRoof(p:{kind:string;roofColor:number;seed:number}) {
  if (PITCHED.has(p.kind) || BRANDED.has(p.kind)) return p.roofColor;
  roofTint.setHex(p.roofColor);
  if (roofTint.getHSL({h:0,s:0,l:0}).l>.38) return p.roofColor;
  return roofTint.lerp(membrane,.55+(p.seed%5)*.06).getHex();
}

export function town(scene:T.Scene, w: WorldState) {
  const pineTree=treeGeometry('pine');
  const driveways=new Map<number,number[]>();
  const terrain = landscape(scene,w,pineTree,driveways);
  const windows = new T.MeshStandardMaterial({color:0x39596e,emissive:0xffb568,roughness:.22,metalness:.1,vertexColors:true});
  const walls=new T.MeshLambertMaterial({vertexColors:true});
  const roofs=new T.MeshLambertMaterial({vertexColors:true});
  const amount={value:0}, powerUniform={value:0}, moodLens={value:false};
  const mapWidth=256, mapSize={value:new T.Vector2(mapWidth,1)};
  const structureState={value:new T.DataTexture(new Uint8Array(mapWidth*4),mapWidth,1)};
  const low={value:moodColor(new T.Color(),-1)}, middle={value:moodColor(new T.Color(),0)}, high={value:moodColor(new T.Color(),1)};
  let awake=new Uint16Array(mapWidth), indoors=new Uint16Array(mapWidth), mood=new Float32Array(mapWidth);
  let drivewayOwners=new Int32Array(mapWidth);
  const placeGLSL=`
    attribute vec2 placePane;
    uniform sampler2D structureState;
    uniform vec2 structureStateSize;
    vec4 readPlace() {
      float id=placePane.x;
      vec2 texel=vec2(mod(id,structureStateSize.x),floor(id/structureStateSize.x));
      return texture2D(structureState,(texel+.5)/structureStateSize);
    }
  `;
  function placeUniforms(shader:Parameters<T.Material['onBeforeCompile']>[0]) {
    shader.uniforms.structureState=structureState;
    shader.uniforms.structureStateSize=mapSize;
  }
  windows.onBeforeCompile=shader=>{
    placeUniforms(shader);
    shader.uniforms.windowPower=powerUniform;
    shader.vertexShader=placeGLSL+`uniform float windowPower; varying float litPane;\n`+
      shader.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        litPane=0.;
        if(windowPower>.025) {
          float occupied=readPlace().r;
          if(occupied>0.) litPane=smoothstep(placePane.y-.035,placePane.y+.035,occupied)*windowPower;
        }
      `);
    shader.fragmentShader='varying float litPane;\n'+shader.fragmentShader.replace('#include <emissivemap_fragment>',`
      #include <emissivemap_fragment>
      totalEmissiveRadiance*=litPane;
    `);
  };
  function buildingShader(shader:Parameters<T.Material['onBeforeCompile']>[0], roof:boolean) {
    placeUniforms(shader);
    shader.uniforms.moodLens=moodLens;
    shader.uniforms.moodLow=low;
    shader.uniforms.moodMid=middle;
    shader.uniforms.moodHigh=high;
    shader.uniforms.cover = amount;
    shader.vertexShader=placeGLSL+`uniform bool moodLens; varying vec2 placeMood;\n`+
      shader.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        placeMood=moodLens ? readPlace().gb : vec2(0.);
      `);
    shader.fragmentShader=`
      uniform vec3 moodLow,moodMid,moodHigh;
      uniform float cover;
      varying vec2 placeMood;
    `+shader.fragmentShader.replace('#include <opaque_fragment>',`
      if(placeMood.y>.5) {
        float mood=placeMood.x*2.-1.;
        vec3 lens=mix(moodMid,mood<0. ? moodLow : moodHigh,abs(mood));
        outgoingLight=outgoingLight*.32+lens*(.31+min(.66,dot(outgoingLight,vec3(.19,.64,.17)))*.59);
      }
      #include <opaque_fragment>
    `);
    if (roof) shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\ndiffuseColor.rgb=mix(diffuseColor.rgb,vec3(.93,.97,1.),cover);');
  }
  walls.onBeforeCompile=shader=>buildingShader(shader,false);
  roofs.onBeforeCompile=shader=>buildingShader(shader,true);
  const parkingCap=Math.max(256,driveways.size); // every driveway can show its car at night
  const parked=new Crowd(scene,carGeometry(),parkingCap);
  const parkedContact=contactShadows(scene,parkingCap);
  parkedContact.mesh.renderOrder=-1;
  let parking:Place[]=[];
  const parkedOwners=new Map<number,number>();
  const built = new Set<number>();
  // Share templates for recurring residential styles. Bake static geometry by district
  // so zoomed-in views can cull most of the city without one draw call per house.
  const kit=new Map<string,T.Group>();
  const plumes=smoke(scene);
  const initialParks=new Set(w.places.filter(p=>!p.vacantLot && p.kind==='park').map(p=>p.id));
  function sync() {
    const height=2**Math.ceil(Math.log2(Math.max(1,w.places.length/mapWidth)));
    if (height>mapSize.value.y) {
      structureState.value.dispose();
      structureState.value=new T.DataTexture(new Uint8Array(mapWidth*height*4),mapWidth,height);
      mapSize.value.y=height;
      awake=new Uint16Array(mapWidth*height);
      indoors=new Uint16Array(mapWidth*height);
      mood=new Float32Array(mapWidth*height);
      drivewayOwners=new Int32Array(mapWidth*height);
    }
    parking=w.places.filter(p=>driveways.has(p.id))
      .sort((a,b)=>a.seed-b.seed);
    parkedOwners.clear();
    const cells=new Map<string,T.BufferGeometry[][]>();
    for (const p of w.places) {
      if (p.vacantLot || built.has(p.id)) continue;
      built.add(p.id);
      if (p.kind==='park') {
        if (!initialParks.has(p.id)) {
          const trees=new Stamps(),benches=new Stamps();
          for (const side of [-1,1]) {
            trees.add(p.x+side*p.w*.35,p.z-p.d*.3);
            trees.add(p.x+side*p.w*.35,p.z+p.d*.3);
            benches.add(p.x+side*3,p.z);
          }
          trees.bake(scene,pineTree,vertex,true);
          benches.bake(scene,propGeometry('bench'),vertex,true);
        }
        continue;
      }
      const cell=Math.floor(p.x/400)+','+Math.floor(p.z/400);
      let parts=cells.get(cell);
      if (!parts) cells.set(cell,parts=[[],[],[]]);
      const home=p.kind==='house', floors=p.floors;
      const width=home ? 12 : p.w, depth=home ? 11 : p.d;
      const key=[p.kind,width,depth,floors,p.color,p.seed%4].join('/');
      let group=kit.get(key);
      if (!group) {
        group=buildBuilding({...p,width,depth,floors,kind:p.kind});
        kit.set(key,group);
      }
      for (const part of group.children as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>[]) {
        const g=part.geometry.clone().scale(p.w/width,1,p.d/depth).rotateY(buildingFacing(p)).translate(p.x,0,p.z);
        const panes=new Float32Array(g.attributes.position.count*2);
        for (let j=0;j<panes.length;j+=2) panes[j]=p.id;
        g.setAttribute('placePane',new T.BufferAttribute(panes,2));
        if (part.material===group.userData.windowMaterial) {
          // A stable threshold keeps individual rooms from flickering between ticks.
          const rng=makeRng(p.seed);
          let start=0;
          for (const size of part.userData.paneSizes) {
            const rank=rand(rng);
            const threshold=start===0 ? .025 : .095+rank*.89;
            for (let j=start;j<start+size;j++) panes[j*2+1]=threshold;
            start+=size;
          }
          parts[1].push(g);
        }
        else if (group.userData.roofs.includes(part)) parts[2].push(paint(g,flatRoof(p)));
        else parts[0].push(g);
      }
      for (const [x,y,z] of group.userData.vents as number[][]) {
        const v=new T.Vector3(x*p.w/width,y,z*p.d/depth).applyAxisAngle(T.Object3D.DEFAULT_UP,buildingFacing(p));
        plumes.vents.push({x:p.x+v.x,y:v.y,z:p.z+v.z,place:p.id,plant:p.kind==='factory'});
      }
    }
    drawSites();
    plumes.rebuild();
    for (const parts of cells.values()) {
      for (const [i,material] of [walls,windows,roofs].entries()) {
        if (!parts[i].length) continue;
        const mesh=new T.Mesh(mergeGeometries(parts[i]),material);
        mesh.castShadow=material!==windows; mesh.receiveShadow=true;
        scene.add(mesh);
        for (const g of parts[i]) g.dispose();
      }
    }
  }
  // Construction sites: dirt and foundation, then a timber frame, then a wrapped shell; cranes on apartment builds.
  const siteMaterial=new T.MeshLambertMaterial({vertexColors:true});
  let siteMesh:T.Mesh|undefined;
  function drawSites() {
    if (siteMesh) { scene.remove(siteMesh); siteMesh.geometry.dispose(); siteMesh=undefined; }
    const parts:T.BufferGeometry[]=[];
    const box=(x:number,y:number,z:number,sx:number,sy:number,sz:number,c:number)=>parts.push(paint(new T.BoxGeometry(sx,sy,sz).translate(x,y+sy/2,z),c));
    for (const p of w.places) {
      if (!p.site) continue;
      const f=siteFootprint(p), stage=siteStage(p,w.t), floors=f.floors, H=floors*3;
      box(f.x,0,f.z,f.w+6,.06,f.d+6,0x6f5e4c);                       // graded dirt
      box(f.x,0,f.z,f.w,.45,f.d,0x9d9b95);                            // foundation
      if (stage===0) { box(f.x+f.w/2+1.5,0,f.z,1.8,1.3,3.6,0xb5562a); continue; } // dumpster
      if (stage===1) {
        const wood=0xd3b27c;
        for (let k=0;k<floors;k++) {
          const y=.45+k*3;
          for (const [ax,az,len,alongX] of [[f.x,f.z-f.d/2,f.w,true],[f.x,f.z+f.d/2,f.w,true],[f.x-f.w/2,f.z,f.d,false],[f.x+f.w/2,f.z,f.d,false]] as [number,number,number,boolean][]) {
            const n=Math.max(2,Math.round(len/1.6));
            for (let s=0;s<=n;s++) { const o=-len/2+len*s/n; box(alongX?ax+o:ax,y,alongX?az:az+o,.16,2.75,.16,wood); }
            box(ax,y+2.75,az,alongX?len:.18,.18,alongX?.18:len,wood);
          }
          box(f.x,y+2.93,f.z,f.w,.08,f.d,0xb89462);                    // floor/ceiling deck
        }
      } else {
        box(f.x,.45,f.z,f.w,H-.2,f.d,0xe8ebee);                         // house wrap
        box(f.x,.25+H,f.z,f.w+.6,.35,f.d+.6,0xb38b57);                  // roof sheathing
      }
      if (p.site.kind==='apartment') {                                  // tower crane
        const cx=f.x+f.w/2+3, top=H+14;
        box(cx,0,f.z,1.4,top,1.4,0xe0b21b);
        box(cx-8,top,f.z,30,.9,.9,0xe0b21b);
        box(cx+7,top-1.6,f.z,3,1.6,2,0x8a8f96);                         // counterweight
      }
    }
    if (!parts.length) return;
    siteMesh=new T.Mesh(mergeGeometries(parts),siteMaterial);
    siteMesh.castShadow=siteMesh.receiveShadow=true;
    scene.add(siteMesh);
    for (const g of parts) g.dispose();
  }
  sync();
  function residents() {
    awake.fill(0); indoors.fill(0); mood.fill(0); drivewayOwners.fill(-1);
    for (const p of w.people) {
      if (!p.alive || p.mode!=='at') continue;
      if (p.hasCar && p.placeId===p.home && p.age>=17 && drivewayOwners[p.home]===-1) {
        drivewayOwners[p.home]=p.id;
      }
      if (p.activity==='shovel') continue;
      if (p.activity!=='sleep') awake[p.placeId]++;
      indoors[p.placeId]++;
      mood[p.placeId]+=p.mood;
    }
    const data=structureState.value.image.data as Uint8Array;
    for (const p of w.places) {
      const index=p.id*4, home=p.kind==='house' || p.kind==='apartment';
      const target=home ? Math.max(3,p.units*1.55) : Math.max(5,p.capacity*.45);
      const activity=home ? awake[p.id]/target*.86 : Math.sqrt(awake[p.id]/target)*.84;
      data[index]=awake[p.id] ? Math.min(1,Math.max(.065,activity))*255 : 0;
      data[index+1]=(1+T.MathUtils.clamp(mood[p.id]/Math.max(1,indoors[p.id]),-1,1))*127.5;
      data[index+2]=indoors[p.id]>0 ? 255 : 0;
    }
    structureState.value.needsUpdate=true;
    // Homes run the heat when someone is in and it's cold out (more smoke the colder); plants vent while staffed.
    const cold=T.MathUtils.clamp((13-w.weather.tempC)/18,0,1);
    plumes.update(v=>v.plant ? (awake[v.place] ? .45+.55*Math.min(1,Math.sqrt(awake[v.place]/20)) : 0) :
      indoors[v.place] && cold>0 ? .25+.75*cold : 0);
    const changed=parking.some(p=>parkedOwners.get(p.id)!==drivewayOwners[p.id]);
    if (changed) parkCars();
  }
  function parkCars() {
    parked.mesh.count=parkedContact.mesh.count=0;
    for (const p of parking) {
      const owner=drivewayOwners[p.id];
      parkedOwners.set(p.id,owner);
      if (owner===-1 || parked.mesh.count>=parkingCap) continue;
      const [x,z,rot]=driveways.get(p.id)!;
      parked.put(x,.037,z,rot,1,carColor(owner));
      parkedContact.put(x,.046,z,rot,2.65,undefined,5.25);
    }
    parked.flush();
    parkedContact.flush();
  }
  let lastWeatherT=-1;
  return {
    sync,
    residents,
    mood(enabled:boolean) { moodLens.value=enabled; },
    weather(weather:Weather, dt:number, t:number, day:number, pixels:number) {
      sky.clock.value=(sky.clock.value+dt)%1e4;
      plumes.frame(dt,weather.wind,pixels,.3+.7*day);
      // calm air barely stirs the crowns; a storm bends them about a metre at the top
      sky.sway.value+=(weather.wind*weather.wind*1.25-sky.sway.value)*Math.min(1,dt*.8);
      sky.drift.value.x+=dt*(6+weather.wind*28); sky.drift.value.y+=dt*(2+weather.wind*10);
      const target=4*weather.cloud*(1-weather.cloud)*.26*day;
      sky.patchy.value+=(target-sky.patchy.value)*Math.min(1,dt*.5);
      // wet roads: soak in about 20 sim minutes of rain, dry over about 3 hours
      const step=lastWeatherT<0 ? 1e9 : Math.max(0,t-lastWeatherT); lastWeatherT=t;
      const wet=Math.min(1,weather.rain*3), rate=wet>sky.wetness.value ? 20 : 180;
      sky.wetness.value+=(wet-sky.wetness.value)*(1-Math.exp(-step/rate));
    },
    update(depth:number, power:number,near:boolean,t:number,dark=0) {
      const cover = 1 - Math.exp(-depth / 3.8);
      terrain(cover, power,near,t,dark);
      amount.value = cover * .8;
      powerUniform.value=power;
      windows.emissiveIntensity=1.8;
      parked.mesh.visible=near;
      parkedContact.mesh.visible=near;
    },
    pick(ray:T.Ray) {
      const box = new T.Box3(), hit = new T.Vector3();
      let best:Place | undefined, distance=Infinity;
      for (const p of w.places) {
        if (p.vacantLot && !p.site) continue;
        if (p.site) {                                                    // bounds follow what is drawn at this stage
          const f=siteFootprint(p), stage=siteStage(p,w.t), crane=stage>0 && p.site.kind==='apartment';
          box.min.set(f.x-f.w/2-3,0,f.z-f.d/2-3);
          box.max.set(f.x+f.w/2+(stage===0 ? 2.4 : crane ? 3.7 : 3),stage===0 ? 1.4 : crane ? f.floors*3+14 : f.h,f.z+f.d/2+3);
        } else {
          const h = p.outdoor ? .2 : p.floors*3.2 + 1.8;
          box.min.set(p.x-p.w/2,0,p.z-p.d/2); box.max.set(p.x+p.w/2,h,p.z+p.d/2);
        }
        if (ray.intersectBox(box,hit)) {
          const depth=ray.origin.distanceTo(hit);
          if (depth<distance) { best=p; distance=depth; }
        }
      }
      return best && {place:best,distance};
    },
  };
}
