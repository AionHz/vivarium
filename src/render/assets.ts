// Procedural low-poly asset kit. CONTRACT — keep these exports and signatures stable.
// Units: meters. Ground is y=0. Buildings face +Z (front door on the +Z side), centred on the origin.
import * as THREE from 'three';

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

/** Group origin = footprint centre at ground. userData: { roofs: THREE.Mesh[], windowMaterial: THREE.MeshStandardMaterial } */
export function buildBuilding(spec: BuildingSpec): THREE.Group {
  const g = new THREE.Group();
  const h = Math.max(1, spec.floors) * 3.2;
  const wall = new THREE.Mesh(new THREE.BoxGeometry(spec.width, h, spec.depth), new THREE.MeshStandardMaterial({ color: spec.color }));
  wall.position.y = h / 2; wall.castShadow = true; wall.receiveShadow = true;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(spec.width + 0.6, 0.5, spec.depth + 0.6), new THREE.MeshStandardMaterial({ color: spec.roofColor }));
  roof.position.y = h + 0.25; roof.castShadow = true;
  const windowMaterial = new THREE.MeshStandardMaterial({ color: 0x223344, emissive: 0xffcf7a, emissiveIntensity: 0 });
  const win = new THREE.Mesh(new THREE.PlaneGeometry(spec.width * 0.6, 1.2), windowMaterial);
  win.position.set(0, h * 0.6, spec.depth / 2 + 0.02);
  g.add(wall, roof, win);
  g.userData = { roofs: [roof], windowMaterial };
  return g;
}

/** Vertex-coloured geometries meant for THREE.InstancedMesh (material: MeshStandardMaterial({ vertexColors: true })).
 *  Where noted, parts painted pure white (1,1,1) are tinted by the per-instance colour (setColorAt). */
export function treeGeometry(kind: 'pine' | 'bare'): THREE.BufferGeometry {
  const g = kind === 'pine' ? new THREE.ConeGeometry(2.2, 7, 7) : new THREE.CylinderGeometry(0.2, 0.35, 6, 6);
  g.translate(0, 3.5, 0); return paint(g, kind === 'pine' ? 0x2f5d3a : 0x5a4636);
}
/** Person ~1.75 m tall. body: torso+legs, torso painted white (tinted by shirt colour), legs dark. head: white (tinted by skin tone). */
export function personGeometry(): { body: THREE.BufferGeometry; head: THREE.BufferGeometry } {
  const body = new THREE.CapsuleGeometry(0.22, 1.0, 3, 8); body.translate(0, 0.72, 0);
  const head = new THREE.SphereGeometry(0.15, 8, 6); head.translate(0, 1.58, 0);
  return { body: paint(body, 0xffffff), head: paint(head, 0xffffff) };
}
/** Car ~4.4 m long along +Z. Body painted white (tinted per instance), glass/wheels dark. */
export function carGeometry(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1.8, 1.3, 4.4); g.translate(0, 0.65, 0); return paint(g, 0xffffff);
}
export type AnimalKind = 'dog' | 'cat' | 'deer' | 'bear' | 'squirrel' | 'bird' | 'horse' | 'cow';
/** Faces +Z. Naturally coloured (not tinted). Realistic sizes. */
export function animalGeometry(kind: AnimalKind): THREE.BufferGeometry {
  const s = { dog: 0.6, cat: 0.35, deer: 1.4, bear: 1.6, squirrel: 0.2, bird: 0.15, horse: 1.8, cow: 1.6 }[kind];
  const g = new THREE.BoxGeometry(s * 0.4, s * 0.5, s); g.translate(0, s * 0.45, 0); return paint(g, 0x8a6a4a);
}
/** Props for static scenery (merged + vertex coloured). */
export function propGeometry(kind: 'streetlight' | 'bench' | 'fence' | 'mailbox' | 'hydrant' | 'xmasTree' | 'playground' | 'fountain'): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(0.3, kind === 'streetlight' ? 5 : 0.8, 0.3); g.translate(0, kind === 'streetlight' ? 2.5 : 0.4, 0); return paint(g, 0x444444);
}

export function paint(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const c = new THREE.Color(hex); const n = g.attributes.position.count; const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3)); return g;
}
