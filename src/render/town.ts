import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { isOpen } from '../sim/brain.ts';
import { ROAD_HALF } from '../sim/town.ts';
import { makeRng, rand } from '../sim/rng.ts';
import type { Place, WorldState } from '../sim/types.ts';
import { buildBuilding, carGeometry, paint, propGeometry, treeGeometry } from './assets.ts';
import { carColor, contactShadows, Crowd, moodColor } from './actors.ts';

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

// The farm records use lot orientation. The models face +Z towards their road.
const facing=(p:Place)=>p.kind==='farm' ? (p.roadPt.z>p.z ? 0 : Math.PI) : p.rot;

const worldSurface=`
  #include <begin_vertex>
  vec4 surfacePosition=vec4(transformed,1.);
  #ifdef USE_INSTANCING
    surfacePosition=instanceMatrix*surfacePosition;
  #endif
  surface=(modelMatrix*surfacePosition).xz;
`;
function grain(material:T.MeshLambertMaterial, strength:number) {
  material.onBeforeCompile=shader=>{
    shader.uniforms.grainStrength={value:strength};
    shader.vertexShader='varying vec2 surface;\n'+shader.vertexShader.replace('#include <begin_vertex>',worldSurface);
    shader.fragmentShader=`
      varying vec2 surface;
      uniform float grainStrength;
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
    `);
  };
  return material;
}

function riverMaterial() {
  const material=new T.MeshStandardMaterial({roughness:.24,metalness:.12});
  material.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec2 surface;\n'+shader.vertexShader.replace('#include <begin_vertex>',worldSurface);
    shader.fragmentShader='varying vec2 surface;\n'+shader.fragmentShader.replace('#include <normal_fragment_maps>',`
      #include <normal_fragment_maps>
      vec2 ripples=vec2(sin(surface.y*.49+sin(surface.x*.11)),sin(surface.y*1.03+surface.x*.35));
      normal=normalize(normal+vec3(ripples*.052,0.));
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
  water.add(river.x,middle,river.w,riverLength+5000,.029,0x4a92ac);
  for (const side of [-1,1]) {
    banks.add(river.x+side*(river.w/2+1),middle,2,riverLength+5000,.036,0x9aa9a9);
    for (let z=river.z0;z<river.z1;z+=5+random()*9) {
      if (!w.roads.some(r=>r.bridge && Math.abs(w.nodes[r.a].z-z)<12))
        treeBank.push([river.x+side*(river.w/2+4+random()*6),z]);
    }
  }
  for (let i=0;i<350;i++) water.add(river.x+(random()-.5)*river.w,middle+(random()-.5)*riverLength,1+random()*2,4+random()*14,.032,random()>.5?0x539bb2:0x438ba7);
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
    const dir = Math.cos(facing(p));
    if (p.kind === 'park') {
      paths.add(p.x, p.z, 4, p.d,.029);
      paths.add(p.x, p.z, p.w, 4,.029);
      paths.add(p.x, p.z, 17, 17,.029,0xf1e4d3, Math.PI/4);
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
      const inset=p.kind==='school' || p.kind==='daycare' ? 2 : 0;
      const len=(curb-p.z)*dir-p.d/2+inset;
      const garage=p.kind==='house' && !!(p.seed&2);
      const entry=garage ? p.x-dir*p.w*.16 : p.x;
      if (len>0) paths.add(entry,curb-dir*len/2,p.kind==='house' ? 1.75 : 4,len,.035);
      if (p.kind==='house') {
        const side = garage ? dir : random() > .5 ? -1 : 1;
        const drive=garage ? len : 18;
        const driveX=p.x+side*(garage?p.w*.31:8.8), driveZ=curb-dir*drive/2;
        paths.add(driveX,driveZ,3.7,drive,.033,0xe3e2da);
        if (drive>5) driveways.set(p.id,[driveX,driveZ,facing(p)]);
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
  const distantPine=new T.MeshLambertMaterial();
  const detailed:T.InstancedMesh[]=[], simplified:T.InstancedMesh[]=[];
  for (const [kind, stamps] of props) {
    if (kind==='pine' || kind==='bare') {
      const trees=kind==='pine' ? pineTree : treeGeometry(kind);
      for (const tile of stamps.tiles()) detailed.push(tile.bake(scene,trees,vertex,true));
      const pine=kind==='pine';
      const crown=pine ? new T.ConeGeometry(2.25,7.7,6).translate(0,4,0) : new T.ConeGeometry(1.45,6,4).translate(0,3.3,0);
      simplified.push(stamps.bake(scene,crown,pine ? distantPine : new T.MeshLambertMaterial({color:0x817668}),true));
    } else {
      const geometry=propGeometry(kind);
      if (kind==='fence' || kind==='mailbox' || kind==='hydrant' || kind==='streetlight') {
        for (const tile of stamps.tiles()) detailed.push(tile.bake(scene,geometry,vertex,true));
      } else stamps.bake(scene,geometry,vertex,true);
    }
  }
  rails.bake(scene,new T.BoxGeometry(),new T.MeshLambertMaterial(),true);
  banks.bake(scene,horizontal(),new T.MeshLambertMaterial());
  water.bake(scene,horizontal(),riverMaterial());
  paths.bake(scene, horizontal(), grain(new T.MeshLambertMaterial({color:0xc6c3b8}),.18));
  roads.bake(scene, horizontal(), grain(new T.MeshLambertMaterial(),.20));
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
  let lastCover=-1, lastNear:boolean|undefined;
  return (cover:number, power:number, near:boolean) => {
    if (lastNear!==near) {
      for (const m of detailed) m.visible=near;
      for (const m of simplified) m.visible=!near;
      lastNear=near;
    }
    if (cover!==lastCover) {
      lastCover=cover;
      distantPine.color.setHex(0x386357).lerp(snow,cover*.36);
      tint.setHex(0x527a6a).lerp(snow,cover);
      const colors=pineTree.attributes.color;
      for (const i of pineTree.userData.caps) colors.setXYZ(i,tint.r,tint.g,tint.b);
      colors.needsUpdate=true;
    }
    grass.color.setHex(0xaba58b).lerp(snow,cover);
    field.color.setHex(0xb9a779).lerp(snow,cover);
    bulbs.visible = power > .15 && near;
    glows.visible = power > .045;
    halo.uniforms.power.value = power * .59;
  };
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
          litPane=smoothstep(placePane.y-.035,placePane.y+.035,occupied)*windowPower;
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
  const parkingCap=256;
  const parked=new Crowd(scene,carGeometry(),parkingCap);
  const parkedContact=contactShadows(scene,parkingCap);
  parkedContact.mesh.renderOrder=-1;
  let parking:Place[]=[];
  const parkingCounts=new Map<number,number>();
  const built = new Set<number>();
  // Share templates for recurring residential styles. Bake static geometry by district
  // so zoomed-in views can cull most of the city without one draw call per house.
  const kit=new Map<string,T.Group>();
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
    }
    parking=w.places.filter(p=>!p.vacantLot && !p.outdoor && (p.kind!=='house' || driveways.has(p.id)))
      .sort((a,b)=>a.seed-b.seed);
    parkingCounts.clear();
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
        const g=part.geometry.clone().scale(p.w/width,1,p.d/depth).rotateY(facing(p)).translate(p.x,0,p.z);
        const panes=new Float32Array(g.attributes.position.count*2);
        for (let j=0;j<panes.length;j+=2) panes[j]=p.id;
        g.setAttribute('placePane',new T.BufferAttribute(panes,2));
        if (part.material===group.userData.windowMaterial) {
          // A stable threshold keeps individual rooms from flickering between ticks.
          const rng=makeRng(p.seed);
          let start=0;
          for (const size of part.userData.paneSizes) {
            const threshold=.035+rand(rng)*.95;
            for (let j=start;j<start+size;j++) panes[j*2+1]=threshold;
            start+=size;
          }
          parts[1].push(g);
        }
        else if (group.userData.roofs.includes(part)) parts[2].push(paint(g,p.roofColor));
        else parts[0].push(g);
      }
    }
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
  sync();
  function residents() {
    awake.fill(0); indoors.fill(0); mood.fill(0);
    for (const p of w.people) {
      if (!p.alive || p.mode!=='at' || p.activity==='shovel') continue;
      if (p.activity!=='sleep') awake[p.placeId]++;
      indoors[p.placeId]++;
      mood[p.placeId]+=p.mood;
    }
    const data=structureState.value.image.data as Uint8Array;
    for (const p of w.places) {
      const index=p.id*4, home=p.kind==='house' || p.kind==='apartment';
      const target=home ? Math.max(3,p.units*1.55) : Math.max(5,p.capacity*.45);
      const activity=home ? .035+awake[p.id]/target*.82 :
        isOpen(w,p,w.t) ? Math.sqrt(p.occ/target)*.84 : Math.min(.19,p.occ/target*.55);
      data[index]=p.occ>0 ? Math.min(1,activity)*255 : 0;
      data[index+1]=(1+T.MathUtils.clamp(mood[p.id]/Math.max(1,indoors[p.id]),-1,1))*127.5;
      data[index+2]=indoors[p.id]>0 ? 255 : 0;
    }
    structureState.value.needsUpdate=true;
    const changed=parking.some(p=>parkingCounts.get(p.id)!==parkingCount(p));
    if (changed) parkCars();
  }
  function parkingCount(p:Place) {
    if (p.kind==='house') return p.occ>=2 ? 1 : 0;
    return Math.min(3,Math.floor((p.occ+1)/4));
  }
  function parkCars() {
    parked.mesh.count=parkedContact.mesh.count=0;
    for (const p of parking) {
      const count=parkingCount(p);
      parkingCounts.set(p.id,count);
      if (!count || parked.mesh.count>=parkingCap) continue;
      const driveway=driveways.get(p.id);
      const rot=facing(p), forward=Math.cos(rot), curb=(p.roadPt.z-p.z)*forward-ROAD_HALF;
      for (let i=0;i<count && parked.mesh.count<parkingCap;i++) {
        const x=driveway?.[0] ?? p.x+(p.seed&1 ? 1 : -1)*(p.w*.5+2.4);
        const z=driveway?.[1] ?? p.z+forward*(Math.min(p.d*.39,curb-4)-i*5.1);
        parked.put(x,.12,z,rot,1,carColor(p.seed+i));
        parkedContact.put(x,.15,z,rot,2.65,undefined,5.25);
      }
    }
    parked.flush();
    parkedContact.flush();
  }
  return {
    sync,
    residents,
    mood(enabled:boolean) { moodLens.value=enabled; },
    update(depth:number, power:number,near:boolean) {
      const cover = 1 - Math.exp(-depth / 3.8);
      terrain(cover, power,near);
      amount.value = cover * .8;
      powerUniform.value=power;
      windows.emissiveIntensity=2.15;
      parkedContact.mesh.visible=near;
    },
    pick(ray:T.Ray) {
      const box = new T.Box3(), hit = new T.Vector3();
      let best:Place | undefined, distance=Infinity;
      for (const p of w.places) {
        if (p.vacantLot) continue;
        const h = p.outdoor || p.vacantLot ? .2 : p.floors*3.2 + 1.8;
        const x=p.w/2,z=p.d/2;
        box.min.set(p.x-x,0,p.z-z); box.max.set(p.x+x,h,p.z+z);
        if (ray.intersectBox(box,hit) && ray.origin.distanceTo(hit)<distance) {
          best=p; distance=ray.origin.distanceTo(hit);
        }
      }
      return best;
    },
  };
}
