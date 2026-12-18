import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { animalGeometry, buildBuilding, carGeometry, personGeometry, propGeometry, treeGeometry, type BuildingKind } from './assets.ts';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1,1,1,-1,.1,600);
const controls = new OrbitControls(camera,renderer.domElement);
controls.maxPolarAngle = Math.PI * .48;
const sun = new THREE.DirectionalLight(0xffdeb3,2.2);
sun.position.set(-104,93,66);
sun.castShadow = true;
sun.shadow.mapSize.set(4096,4096);
Object.assign(sun.shadow.camera,{left:-120,right:120,top:115,bottom:-115,near:1,far:350});
sun.shadow.normalBias=.045;
scene.add(sun,new THREE.HemisphereLight(0xe1edff,0xb6b8cd,1.72));
const ground=new THREE.Mesh(new THREE.PlaneGeometry(2000,2000),new THREE.MeshStandardMaterial({color:0xd6e4ee}));
ground.rotation.x=-Math.PI/2;
ground.receiveShadow=true;
scene.add(ground);

const rows: BuildingKind[][] = [
  ['farm','church','townhall','school'],
  ['library','office','apartment','factory'],
  ['police','clinic','gym','daycare'],
  ['grocery','gas','hardware','cinema'],
  ['cafe','restaurant','bar','diner'],
  ['house','shop','salon'],
];
const colors=[0xc68062,0xcdb596,0x97b6b1,0xe6ba88,0x94a9ba,0xe6d6b9];
const roofs=[0x46566a,0x824c44,0x526e6a,0x665860];
rows.forEach((row,j)=>row.forEach((kind,i)=>{
  for(const variant of [0,1]) {
    const index=i*2+variant;
    const width=kind==='school' ? 21 : ['house','daycare','cafe','salon'].includes(kind) ? 11 : 16;
    const floors=kind==='office' || kind==='apartment' ? 3+variant :
      ['townhall','library','factory','church','school'].includes(kind) ? 2 : 1;
    const building=buildBuilding({ kind,width,depth:kind==='house' ? 9 : 13,floors,
      seed:variant ? 7 : 0,color:colors[(j+index)%6],roofColor:roofs[(j+index)%4] });
    building.position.set((index-3.5)*23,0,(j-2.5)*23);
    scene.add(building);
  }
}));

function display(geometry:THREE.BufferGeometry,x:number,z:number,tint=0xffffff) {
  const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({vertexColors:true,color:tint}));
  mesh.position.set(x,0,z);
  mesh.castShadow=mesh.receiveShadow=true;
  scene.add(mesh);
}
display(treeGeometry('pine'),-14,76);
display(treeGeometry('bare'),-9,76);
const {body,head}=personGeometry();
for(let i=0;i<3;i++) {
  display(body,i-3,82,[0xb64638,0x518fa6,0xe1a53f][i]);
  display(head,i-3,82,[0x985e45,0xf5c394,0xca8861][i]);
}
display(carGeometry(),-7,82,0xbe5145);
const animals=['dog','cat','deer','bear','squirrel','bird','horse','cow'] as const;
animals.forEach((kind,i)=>display(animalGeometry(kind),i*1.68-3,85));
const props=['streetlight','bench','fence','mailbox','hydrant','xmasTree','playground','fountain'] as const;
props.forEach((kind,i)=>display(propGeometry(kind),[-5,-2,1,3,4,8,13,19][i],76));

const views = {
  Town:[0,0,224,166], Civic:[-41,-46,108,61], Services:[46,-4,107,62],
  Shops:[-42,44,105,58], Street:[2,80,41,17], Wildlife:[3,84,15,7],
};
let current:keyof typeof views='Town';
function render() { renderer.render(scene,camera); }
function frame() {
  const [x,z,width,height]=views[current];
  const aspect=innerWidth/innerHeight, half=Math.max(height,width/aspect)/2;
  Object.assign(camera,{left:-half*aspect,right:half*aspect,top:half,bottom:-half,zoom:1});
  camera.updateProjectionMatrix();
  controls.target.set(x,current==='Wildlife' ? .9 : 2,z);
  camera.position.set(x+(current==='Town' ? 31 : 47),current==='Town' ? 178 : 123,z+149);
  controls.update();
  render();
}
for(const name of Object.keys(views) as (keyof typeof views)[]) {
  const button=document.createElement('button');
  button.textContent=name;
  button.onclick=()=>{
    current=name;
    document.querySelectorAll('button').forEach(b=>b.ariaPressed=String(b===button));
    frame();
  };
  button.ariaPressed=String(current===name);
  document.querySelector('nav')!.append(button);
}
controls.addEventListener('change',render);
function resize() { renderer.setSize(innerWidth,innerHeight); frame(); }
addEventListener('resize',resize);
resize();
