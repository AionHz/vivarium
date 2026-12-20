import * as T from 'three';

// Survey points below are from the NYC OSM extract used by scripts/map/manhattan.py.
// Coordinates in comments are latitude, longitude. Positions use the same local metres as the tiles.
const tau = 2 * Math.PI, { cos, sin } = Math;
const ivory = 0xfff1d4, chalk = 0xf5f0e5, blue = 0x167ac0, red = 0xd63531, gold = 0xffbd38;
const iron = 0x344552, glass = 0x416581, aqua = 0x1db8b1, plum = 0x9b3475;
const colours = [red, gold, aqua, blue, plum, 0xff7333];
const sides = [-1, 1];
type Point = [number, number, number];
const up = new T.Vector3(0, 1, 0);
const cube = new T.BoxGeometry(), cylinder = new T.CylinderGeometry(1, 1, 1, 12);
const cone = new T.ConeGeometry(1, 1, 8);
const stone = new T.MeshLambertMaterial(), bulbs = new T.MeshBasicMaterial();
const wedge = new T.CylinderGeometry(1, 1, 1, 3).rotateX(-Math.PI / 2).translate(0, -.25, 0).scale(1 / Math.sqrt(3), 2 / 3, 1);

function group(parent: T.Object3D, x: number, y: number, z: number, yaw = 0) {
  const g = new T.Group();
  g.position.set(x, y, z); g.rotation.y = yaw; parent.add(g);
  return g;
}

// One instanced draw per primitive per site, including all the timberwork and steel bracing.
class Kit {
  private batches = new Map<T.BufferGeometry | 'light', { matrix: T.Matrix4; colour: number }[]>();
  private add(shape: T.BufferGeometry | 'light', colour: number, x: number, y: number, z: number,
    w: number, h: number, d: number, q = new T.Quaternion()) {
    const matrix = new T.Matrix4().compose(new T.Vector3(x, y, z), q, new T.Vector3(w, h, d));
    if (!this.batches.has(shape)) this.batches.set(shape, []);
    this.batches.get(shape)!.push({ matrix, colour });
  }
  box(c: number, x: number, y: number, z: number, w: number, h: number, d: number, rx = 0, ry = 0, rz = 0) {
    this.add(cube, c, x, y, z, w, h, d, new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz)));
  }
  light(c: number, x: number, y: number, z: number, w: number, h = w, d = w) {
    this.add('light', c, x, y, z, w, h, d);
  }
  drum(c: number, x: number, y: number, z: number, r: number, h: number, pointed = false) {
    this.add(pointed ? cone : cylinder, c, x, y, z, r, h, r);
  }
  gable(c: number, y: number, z: number, w: number, h: number, d: number) {
    this.add(wedge, c, 0, y, z, w, h, d);
  }
  beam(c: number, a: Point, b: Point, w: number, d = w) {
    const delta = new T.Vector3(...b).sub(new T.Vector3(...a)), length = delta.length();
    this.add(cube, c, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2,
      w, length + .03, d, new T.Quaternion().setFromUnitVectors(up, delta.normalize()));
  }
  mount(parent: T.Object3D) {
    const colour = new T.Color();
    for (const [shape, parts] of this.batches) {
      const lit = shape === 'light';
      const mesh = new T.InstancedMesh(lit ? cube : shape, lit ? bulbs : stone, parts.length);
      parts.forEach(({ matrix, colour: c }, i) => { mesh.setMatrixAt(i, matrix); mesh.setColorAt(i, colour.setHex(c)); });
      mesh.castShadow = mesh.receiveShadow = !lit;
      parent.add(mesh);
    }
  }
}

// Preserve the original collision cells and neighbouring wings. Match spatially, never by array
// index (OSM imports reorder buildings). These include the mapped columns, steeple and roof parts.
export function replacesLandmark(b: number[], height: number) {
  const x = (b[0] + b[1]) / 2, z = (b[2] + b[3]) / 2;
  if (z > 20000) return (Math.abs(x - 93) < 1 && Math.abs(z - 20544) < 1) ||
    (Math.abs(x - 190) < 1 && Math.abs(z - 20534) < 1) || (Math.abs(x - 661) < 1 && Math.abs(z - 20318) < 1) ||
    (Math.abs(x - 507) < 1 && Math.abs(z - 20477.5) < 1) ||
    (Math.abs(x - 519) < 1 && Math.abs(z - 20481) < 1) || (Math.abs(x - 522.5) < 1 && Math.abs(z - 20468.5) < 1) ||
    (Math.abs(x - 281) < 1 && Math.abs(z - 20520) < 1) || (Math.abs(x - 536) < 1 && Math.abs(z - 20429) < 1);
  if (z > 12000) return (Math.abs(x + 7369) < 1 && Math.abs(z - 12636) < 1) ||
    (Math.abs(x + 7633) < 1 && Math.abs(z - 12833) < 1);
  if (x < -2367 || x > -2058 || z < 5515 || z > 6386) return false;
  return (x > -2280 && x < -2218 && z < 5576 && height <= 86) ||
    (x > -2115 && z > 5595 && z < 5657 && height <= 20) ||
    (Math.abs(x + 2168) < 2 && Math.abs(z - 5661) < 2 && height <= 45) ||
    (z > 6278 && (Math.abs(x + 2316) < 1 && Math.abs(z - 6329) < 1 || z > 6347 && x < -2266 && height <= 24));
}

type Animate = (dt: number) => void;
// OSM maps site boundaries, not track centrelines. These splines fit the surveyed envelopes.
// Local +Z runs toward the beach. Heights are rail levels, excluding signs and trains.
const cyclone: Point[] = [
  [-2,2,-46], [-2,2,-70], [-1,2,-77], [4,2,-80], [9.4,2,-75],
  [9.4,2,-65], [9.4,4,-57], [9.4,21,-20], [9.4,22.86,-13], [9.4,21,-9],
  [9.4,5,1], [9.4,1.6,9], [9.4,4,18], [9.4,19,58], [9.4,20,72],
  [6.7,20,79], [0,19.5,82], [-6.7,19,79], [-9.4,18.5,72], [-9.4,16,60],
  [-9.4,2,21], [-9.4,3,6], [-9.4,20,-56], [-9.4,21.3,-68],
  [-7,21,-74], [-2,20,-76], [3.5,19.5,-74], [5.7,19,-68],
  [5.7,3,-16.7], [5.7,2,-10.2], [5.7,12,8.5], [5.7,3,26.4], [5.7,12,42.7],
  [4,13,46.9], [0,13,48.5], [-4,12,46.9], [-5.7,11,42.7], [-5.7,2,25.7],
  [-5.7,10,7.1], [-5.7,2,-8.3], [-5.7,7,-18.6], [-5.7,4,-27.0], [-5.7,10,-35.9],
  [-2,10,-39.1], [2,9,-35.9], [2,2,-21.9], [2,6,-12.9], [2,2,-3.2], [2,7,7.1],
  [2,3,17.8], [2,6,29.9], [0,6,32.8], [-2,5,29.9], [-2,2,17.1], [-2,4,7.8], [-2,2,0.0],
];

// Spinning mouse, w631706787. High switchbacks over a second, undulating circuit.
function mouseTrack(): Point[] {
  const path: Point[] = [[-8,1,-14],[-8,2,-18],[-1,3,-19],[5,3.5,-19],[7.9,4,-16],[7.9,13,16],[6,13,19]];
  for (let i = 0; i < 10; i++) {
    const s = i % 2 ? 1 : -1, z = 19 - i * 3.6, h = 13 - i * .34;
    path.push([s*3,h,z],[s*5.9,h-.1,z-1.8],[s*3,h-.3,z-3.6]);
  }
  path.push([0,9.6,-17],[-5,9,-16],[-8,8,-12],[-8,3,11],[-7,7,17],[-3,7,19],
    [4,7,18],[6,6,14],[6,2,-9],[4,6,-15],[0,6,-17],[-4,6,-14],
    [-4,2,10],[0,5,15],[3,4,12],[3,1,-8],[0,3,-12],[-1,2,-8],[-1,1,12],[-4,1,16],[-8,1,12]);
  return path;
}
function coaster(parent: T.Group, family = false): Animate {
  const kit = new Kit(), rail = family ? aqua : 0x9e2227, timber = family ? 0x384d70 : chalk;
  const path = family ? mouseTrack() : cyclone;
  const track = new T.CatmullRomCurve3(path.map(p => new T.Vector3(...p)), true);
  track.arcLengthDivisions = path.length * 30;
  const length = track.getLength(), n = Math.ceil(length / (family ? 1 : 1.45));
  const frames = Array.from({ length: n }, (_, i) => {
    const p = track.getPointAt(i / n), side = track.getTangentAt(i / n).cross(up).normalize();
    return (s: number, y = p.y): Point => [p.x + s * side.x, y, p.z + s * side.z];
  });
  for (let i = 0; i < n; i++) {
    const at = frames[i], next = frames[(i + 1) % n], h = at(0)[1];
    kit.beam(iron, at(-1.14, h - .18), at(1.14, h - .18), .21);
    for (const s of sides) {
      kit.beam(rail, at(.82 * s), next(.82 * s), .24);
      if (!family) kit.beam(timber, at(s, h - .49), next(s, next(0)[1] - .49), .29);
      if (i % 3) continue;
      const end = frames[(i + 3) % n], H = end(0)[1];
      kit.beam(timber, at(s * 1.55, 0), at(s, h - .23), family ? .16 : .24);
      if (!family) {
        for (let y = .6; y < Math.min(h, H) - 1; y += 4) {
          const top = Math.min(y + 4, h - .5, H - .5);
          kit.beam(timber, at(s * 1.3, y), end(s * 1.3, y), .17);
          kit.beam(timber, at(s * 1.3, y), end(s * 1.3, top), .17);
          kit.beam(timber, at(-s * 1.3, y), at(s * 1.3, top), .14);
        }
      }
      const [x, , z] = at(1.14 * s);
      kit.light(family ? gold : 0xff7b32, x, h + .06, z, .26);
    }
  }
  if (!family) {
    // Surf Avenue loading shed w248496353. Three four-row cars depart northbound.
    kit.box(0x97744f, 1, .88, -56, 9, 1.76, 27);
    kit.box(red, .5, 6.16, -56, 12.5, .48, 30);
    for (const x of [-5.5, 6.5]) {
      kit.box(ivory, x, 5.9, -56, .24, .48, 30);
      for (let z = -70; z <= -42; z += 7) kit.box(chalk, x, 3.2, z, .34, 6, .34);
    }
    // The top of the unlettered safety panel is 85 ft above grade, 10 ft above the rail.
    for (const x of [8.2, 10.6]) kit.box(chalk, x, 24.1, -13, .12, 3.4, .12);
    kit.box(red, 9.4, 25.55, -13, 2.55, .72, .2);
  }
  kit.mount(parent);
  // Uniform arc-length spacing keeps the couplers together on drops. +Z follows the rail.
  const car = new Kit();
  const carLength = family ? 2.37 : 4.7;
  car.box(family ? gold : red, 0, .58, 0, 1.8, .8, carLength);
  car.box(ivory, 0, .66, 0, 1.84, .16, carLength + .04);
  for (const z of family ? [-.78] : [-1.9, -.8, .3, 1.4]) car.box(iron, 0, 1.1, z, 1.56, .69, .33);
  for (const s of sides) car.box(iron, s * .77, .19, 0, .28, .34, carLength - .15);
  const template = new T.Group(); car.mount(template);
  const cars = Array.from({ length: family ? 1 : 3 }, () => {
    const g = template.clone(); parent.add(g); return g;
  });
  let distance = family ? 7 : 105;
  return dt => {
    const h = track.getPointAt(distance / length).y;
    const gravity = Math.sqrt(24 + 18 * Math.max(0, 22.86 - h));
    const brakes = T.MathUtils.smoothstep(length - distance, 16, 56);
    const speed = family ? 5 : distance < 94 ? 4 : 4 + brakes * (gravity - 4);
    distance = (distance + speed * dt) % length;
    cars.forEach((g, i) => {
      const t = ((distance + length - i * (carLength + .26)) % length) / length;
      const dir = track.getTangentAt(t);
      g.position.copy(track.getPointAt(t));
      g.rotation.set(-Math.asin(dir.y), Math.atan2(dir.x, dir.z), 0, 'YXZ');
    });
  };
}

// The long narrow orange coaster, w405891528. Station w405891529 is on the west
// return leg. The east leg heads north up the vertical lift and through a 30 m loop.
function thunderbolt(parent: T.Group) {
  const k = new Kit(), orange = 0xf77022;
  const path: Point[] = [
    [-3.8,2,110],[-3.8,2,122],[0,2,126],[3.8,2,122],[3.8,2,116],
    [3.8,6,110],[3.8,30,110],[3.8,34,108],[3.8,35,105],[3.8,34,102],
    [3.8,29,100],[3.8,12,100],[3.8,5,96],[3.8,2,87],[3.8,2,75],
    [3.8,4,67],[3.8,12,61],[3.8,24,63],[3.6,29,68],[3,30,72],
    [2,29,76],[1,24,81],[.6,12,83],[.6,4,77],[.6,2,66],
    [1,2,58],[3,6,48],[4,22,27],[4,25,18],[3,21,9],[2,4,-12],
    [3,3,-20],[4,13,-45],[1,16,-55],[3,11,-65],[4,3,-81],
    [4,4,-95],[4,15,-113],[2,21,-123],[-2,22,-126],[-4,20,-124],
    [-4,12,-119],[-4,4,-112],[-4,2,-106],[-4,10,-84],[-4,2,-60],
    [-4,7,-39],[-4,2,-20],[-4,3,-12],[-2,7,0],[-5,8,7],[-4,4,17],
    [-4,2,28],[-4,6,48],[-4,2,68],[-3.8,2,94],
  ];
  const track = new T.CatmullRomCurve3(path.map(p => new T.Vector3(...p)), true);
  track.arcLengthDivisions = 1800;
  const n = Math.ceil(track.getLength() / 1.3);
  // The loop stays in the vertical plane. Roll the cross ties with the two twists.
  const frames = Array.from({ length: n }, (_, i) => {
    const t = track.getUtoTmapping(i / n, 0), p = track.getPoint(t), u = t * path.length;
    const tangent = track.getTangent(t);
    const right = new T.Vector3(1, 0, 0).applyAxisAngle(up, Math.PI *
      (T.MathUtils.smoothstep(u, 37, 41) - T.MathUtils.smoothstep(u, 1, 3)));
    right.addScaledVector(tangent, -right.dot(tangent)).normalize().applyAxisAngle(tangent, tau *
      (T.MathUtils.smoothstep(u, 27, 29) + T.MathUtils.smoothstep(u, 48, 51)));
    return (s: number): Point => [p.x + s * right.x, p.y + s * right.y, p.z + s * right.z];
  });
  frames.forEach((at, i) => {
    const next = frames[(i + 1) % n];
    for (const s of sides) k.beam(orange, at(.68 * s), next(.68 * s), .24);
    k.beam(orange, at(-.83), at(.83), .24);
    if (i % 5 === 0) k.light(gold, ...at(0), .26);
  });
  // Place bents at the outside of the track, clear of the loop and vertical drop.
  for (const i of [5,7,9,11,14,17,21,24,26,27,28,29,31,32,33,34,36,37,38,40,42,44,46,49,51,54]) {
    const [x,y,z] = path[i], foot = Math.sign(x) * 6.5;
    k.beam(chalk, [foot,0,z], [foot,y,z], .58);
    k.beam(chalk, [foot,y,z], [x,y,z], .5);
    k.beam(chalk, [foot,0,z + (z < 0 ? 4 : -4)], [foot,y * .78,z], .4);
  }
  k.box(iron, -3.8, .87, 110, 7.3, 1.74, 15);
  k.box(orange, -3.8, 6, 110, 7.3, .4, 15);
  for (const s of sides) for (const t of sides) k.box(chalk, -3.8 + s * 3.3, 3, 110 + t * 7, .32, 6, .32);
  k.mount(parent);
}

function wheel(parent: T.Group): Animate {
  // OSM n4080306783 (40.574041,-73.979145). Eight rim cars and sixteen on sliding tracks.
  const frame = new Kit(), hub = group(parent, 0, 24.43, 0), rotor = group(hub, 0, 0, 0), steel = new Kit();
  for (const s of sides) {
    for (const t of sides) {
      frame.beam(0x13738d, [13 * t, 0, s * 5], [0, 24.43, s * 3.8], 1);
      frame.beam(chalk, [8 * t, 9, s * 4.55], [0, 4, s * 4.8], .44);
    }
    frame.beam(blue, [-13, 1, s * 5], [13, 1, s * 5], .8);
    const p = (i: number, r: number): Point => [r * cos(i * tau / 48), r * sin(i * tau / 48), s * 2.2];
    for (let i = 0; i < 48; i++) {
      steel.beam(red, p(i, 21), p(i + 1, 21), .39);
      steel.beam(ivory, p(i, 19.8), p(i + 1, 19.8), .22);
      steel.beam(ivory, p(i, 19.8), p(i + 1, 21), .16);
      steel.beam(blue, p(i, 11), p(i + 1, 11), .22);
      if (!(i % 2)) {
        steel.beam(chalk, p(i, 1), p(i, 20), .21);
        steel.beam(red, p(i, 11), p(i + 2, 19.8), .19);
        steel.beam(red, p(i, 11), p(i - 2, 19.8), .19);
        steel.beam(iron, p(i, 21), [p(i, 21)[0], p(i, 21)[1], 0], .22);
      }
      steel.light(colours[Math.floor(i / 6) % 6], ...p(i, 21), .58);
      steel.light(gold, ...p(i, 11), .37);
    }
  }
  frame.beam(red, [0, 24.43, -5], [0, 24.43, 5], 2.5);
  frame.mount(parent); steel.mount(rotor);
  // Composite hanging cabins share one dynamic instance buffer, independent of the rotating frame.
  const cabins = new T.InstancedMesh(cube, stone, 24 * 4), matrix = new T.Matrix4(), colour = new T.Color();
  cabins.boundingSphere = new T.Sphere(new T.Vector3(), 25);
  cabins.instanceMatrix.setUsage(T.DynamicDrawUsage);
  hub.add(cabins);
  const parts = [[-1.8, 2.8, 1, 3.4], [-.93, 2.55, .95, 3.18], [-.4, 2.9, .23, 3.48], [-.2, .3, .5, 3]];
  for (let i = 0; i < 24; i++) {
    const c = [ivory, red, blue][i % 3];
    [c, iron, c, gold].forEach((v, j) => cabins.setColorAt(i * 4 + j, colour.setHex(v)));
  }
  return dt => {
    rotor.rotation.z = (rotor.rotation.z + dt * tau / 105) % tau;
    for (let i = 0; i < 24; i++) {
      const a = rotor.rotation.z + i * tau / 24;
      const r = i % 3 ? 15 - 3.45 * sin(a) : 21;
      parts.forEach(([y, w, h, d], j) => cabins.setMatrixAt(i * 4 + j,
        matrix.makeScale(w, h, d).setPosition(r * cos(a), r * sin(a) + y, 0)));
    }
    cabins.instanceMatrix.needsUpdate = true;
  };
}

function parachute(parent: T.Group) {
  // OSM w248474742 (40.572977,-73.984396). The observation crown is wider than the splayed foot.
  const k = new Kit(), rust = 0xc63225;
  const p = (i: number, r: number, h: number): Point => [cos(i * tau / 12) * r, h, sin(i * tau / 12) * r];
  const tiers = [[8.5, 0], [7, 8], [5.2, 16], [4, 24], [3.7, 32], [3.7, 40], [3.7, 48], [3.7, 56], [4, 64], [9, 70], [13.72, 74], [13.72, 76]];
  for (let i = 0; i < 12; i++) {
    tiers.forEach(([r, y], j) => {
      k.beam(rust, p(i, r, y), p(i + 1, r, y), .36);
      if (y >= 70 || j % 2 === 0) k.light(j % 4 ? 0xff3728 : gold, ...p(i, r, y), .48);
      if (!j) return;
      const [R, Y] = tiers[j - 1];
      k.beam(rust, p(i, R, Y), p(i, r, y), .46);
      for (const s of sides) k.beam(rust, p(i, R, Y), p(i + s, r, y), .19);
    });
    k.beam(rust, p(i, 13.72, 76), [0, 76, 0], .23);
    k.beam(iron, p(i, 13.6, 74), p(i, 13.6, 70), .09);
    k.light(gold, ...p(i, 13.6, 70), .52);
  }
  k.drum(0x8e2b26, 0, 74.8, 0, 4, 2);
  k.mount(parent);
}

function midway(scene: T.Scene): Animate {
  // OSM w355344544 swing carousel (40.574348,-73.978510).
  const swing = group(scene, 589.4, 0, 20391.6), chairs = new Kit();
  chairs.drum(blue, 0, 15, 0, 1.05, 30);
  chairs.drum(red, 0, 27, 0, 6.2, 1.3);
  chairs.drum(gold, 0, 29, 0, 6.3, 3, true);
  for (let i = 0; i < 16; i++) {
    const a = i * tau / 16, c = colours[i % 6];
    chairs.beam(iron, [6 * cos(a), 27, 6 * sin(a)], [11.9 * cos(a), 19, 11.9 * sin(a)], .095);
    chairs.box(c, 11.9 * cos(a), 18.8, 11.9 * sin(a), 1.3, .85, 1.2, 0, -a);
    chairs.light(ivory, 6.2 * cos(a), 27, 6.2 * sin(a), .48);
  }
  chairs.mount(swing);
  // OSM w230062419 (40.573067,-73.983242), open pavilion and little painted mounts.
  const pavilion = group(scene, 190.4, 0, 20533.8), horses = group(pavilion, 0, 0, 0), roof = new Kit(), ring = new Kit();
  roof.drum(red, 0, 9.4, 0, 15, 6, true);
  roof.drum(ivory, 0, 6.2, 0, 14.4, 1.2);
  roof.drum(gold, 0, 13, 0, 2, 3, true);
  ring.drum(0xb26836, 0, .5, 0, 12, .8);
  ring.drum(aqua, 0, 3, 0, 4, 6);
  for (let i = 0; i < 16; i++) {
    const a = i * tau / 16, x = 9 * cos(a), z = 9 * sin(a);
    roof.drum(red, x * 1.49, 3, z * 1.49, .26, 6);
    roof.beam(ivory, [0, 12.5, 0], [x * 1.65, 6.6, z * 1.65], .25);
    roof.light(gold, x * 1.6, 6.2, z * 1.6, .48);
    ring.drum(gold, x, 3.2, z, .09, 5.2);
    ring.box(i % 2 ? ivory : red, x, 2, z, .9, 1, 2, 0, -a);
    ring.box(ivory, x - .83 * sin(a), 2.7, z + .83 * cos(a), .65, 1, .7, 0, -a);
  }
  roof.mount(pavilion); ring.mount(horses);
  return dt => {
    swing.rotation.y += dt * .87; horses.rotation.y += dt * .33;
  };
}

// Smaller midway rides share the boardwalk's static batches. OSM node-only sites
// use manufacturer envelopes or conservative clearances (see docs/scale.md).
function fairground(k: Kit) {
  // Two compact coasters. The larger one stacks three circuits in a 31 x 12 m lot.
  for (const [x,z,rx,rz,h,laps] of [[563,20440.2,4.5,14,9,3],[541,20456.5,9,4,3.8,1]]) {
    const n = laps * 64;
    const rail = (i: number, offset: number): Point => {
      const a = tau*i/64, t = i/n, u = (rx+offset)*cos(a), v = (rz+offset)*sin(a);
      const y = t < .25 ? 4*t : (1-t)/.75 * (.86 + .14*cos(2*a - laps*Math.PI));
      return [x + u - .09*v, 1 + (h-1)*y, z + v + .09*u];
    };
    for (let i = 0; i < n; i++) {
      for (const s of sides) k.beam(laps > 1 ? red : aqua, rail(i,.58*s), rail(i+1,.58*s), .19);
      if (i % 3 === 0) k.beam(gold, rail(i,-.8), rail(i,.8), .18);
      if (i % 4 === 0) {
        const [a,b,c] = rail(i,.76);
        k.beam(blue, [a,0,c], [a,b,c], .19);
      }
    }
  }
  // Swinging ships and a rocking tug. Long axes follow the paths between rides.
  for (const [x,z,l,w,h] of [[610.5,20437.1,19,8,14],[595.6,20461.8,14,6,9],[609.7,20466.3,14.7,7.55,5.3]]) {
    for (const s of sides) {
      for (const t of sides) k.beam(blue, [x+s*w/2,0,z+t*l*.38], [x+s*w*.24,h,z], .35);
      k.beam(iron, [x,h,z], [x,2,z+s*l*.33], .24);
      k.box(gold, x, 2.1, z+s*l*.32, w*.47, 1.4, l*.32, -.42*s);
    }
    k.beam(red, [x-w*.3,h,z], [x+w*.3,h,z], .42);
    k.box(red, x, 1.35, z, w*.52, 1.55, l*.6);
  }
  // Suspended wheel beside the canopy, n8816101418.
  for (const s of sides) k.beam(blue, [329+s*7,0,20515], [329,10.5,20519], .92);
  for (let i = 0; i < 24; i++) {
    const a = tau*i/24, x = 329 + 9.4*cos(a), y = 10.5 + 9.4*sin(a);
    k.beam(aqua, [329,10.5,20519], [x,y,20519], .28);
    k.box(i % 2 ? red : gold, x, y, 20519, 1.4, 1.25, 1.5, 0, 0, a);
    k.light(ivory, x, y, 20519.8, .35);
  }
  // Site centre, diameter, height and number of arms. The last three replace
  // generic ten-metre building extrusions of round children's rides.
  for (const [x,z,d,h,n] of [
    [573.3,20483.8,14,7.4,8],[571.7,20458.3,10,3,6],[609.3,20452.4,9.4,5.6,6],
    [595,20414.6,14,6,8],[586.4,20433.3,8.1,6,8],[511.8,20503.8,7,3,6],
    [530.4,20494,9.4,5.2,6],[530.9,20480.7,9,3.2,6],[546.2,20473.1,13.5,4,7],
    [510.3,20445.7,10,3,6],[525.5,20443.4,9,4,6],[516.2,20457.2,9,3,6],
    [544,20362.8,15,5,10],[507.5,20477.7,9.5,3,6],[518.6,20481.5,9.5,4.2,6],[522.6,20468.5,11.3,5,8],
  ]) {
    k.drum(blue, x, .24, z, d/2, .45);
    k.drum(iron, x, h*.4, z, .6, h*.8);
    k.drum(gold, x, h*.87, z, d*.19, h*.26, true);
    for (let i = 0; i < n; i++) {
      const a = i*tau/n, u = x+(d/2-.95)*cos(a), v = z+(d/2-.95)*sin(a);
      const y = h*(i % 2 ? .32 : .44), c = colours[i%6];
      k.beam(ivory, [x,h*.68,z], [u,y,v], .14);
      k.box(c, u, y, v, 1.35, .84, 1.65, 0, -a);
      if (h > 5) {
        k.beam(iron, [u,y,v], [u,y+1.5,v], .09);
        k.drum(c, u, y+1.5, v, .89, .73, true);
      }
    }
  }
}

// Surveyed outlines that the streamed tiles omit or flatten. Keep the deck close to
// grade like the boardwalk so the ground-level camera can still see over the rails.
function paving(scene: T.Scene, ring: [number, number][], y: number, colour: number) {
  const shape = new T.Shape(ring.map(([x,z]) => new T.Vector2(x, -z)));
  const mesh = new T.Mesh(new T.ShapeGeometry(shape).rotateX(-Math.PI / 2), new T.MeshLambertMaterial({ color: colour }));
  mesh.receiveShadow = true; mesh.position.y = y; scene.add(mesh);
}

function waterfront(scene: T.Scene, k: Kit) {
  // Steeplechase Pier, w671962063, including the fishing platforms and the crosspiece.
  const deck: [number, number][] = [
    [122.5,20589],[141,20702.2],[144,20701.7],[156.1,20773.2],[150,20774.2],
    [153.5,20797.3],[159.8,20796.4],[169.5,20856.7],[140.1,20861.6],[141,20868.8],
    [170.6,20863.8],[180.7,20923.9],[188.1,20922.6],[177.5,20863.3],[207.2,20858.2],
    [205.8,20851.1],[176.1,20856.3],[132.2,20587.5],
  ];
  paving(scene, deck, .25, 0xb2a18e);
  for (let i = 1; i < deck.length; i++) {
    const [x,z] = deck[i-1], [X,Z] = deck[i], length = Math.hypot(X-x, Z-z);
    k.beam(0x93897d, [x,-.03,z], [X,-.03,Z], .53);
    for (const y of [.8,1.35]) k.beam(iron, [x,y,z], [X,y,Z], .1);
    const n = Math.ceil(length / 3);
    for (let j = 0; j < n; j++) {
      const a = x+(X-x)*j/n, b = z+(Z-z)*j/n;
      k.box(iron, a, .8, b, .11, 1.1, .11);
      if (j % 3 === 0) k.box(0x887f74, a, -1.9, b, .45, 3.8, .45);
    }
  }
  // Ballpark. Retain the mapped L-shaped grandstand, trace the pitch (w266063816).
  paving(scene, [[105,20467],[102,20444],[79,20375],[80,20365],[87,20356],[97,20351],
    [192,20356],[203,20439],[190,20454],[169,20470]], .085, 0x679557);
  const base = 27.43, angle = .127;
  const field = (u: number, v: number, y: number): Point =>
    [99 + u*cos(angle) + v*sin(angle), y, 20368 - u*sin(angle) + v*cos(angle)];
  for (const [u,v] of [[96,0],[0,99]]) k.beam(chalk, field(0,0,.14), field(u,v,.14), .15);
  for (const x of [0,base]) for (const z of [0,base]) {
    if (!x) k.box(0xbb8050, ...field(base/2,z,.11), base, .04, 2.4, 0, angle);
    if (!z) k.box(0xbb8050, ...field(x,base/2,.11), 2.4, .04, base, 0, angle);
    k.box(ivory, ...field(x,z,.18), .5, .1, .5, 0, angle);
  }
  k.drum(0xbb8050, ...field(13,13,.18), 2.74, .17);
}

function boardwalk(scene: T.Scene) {
  // Riegelmann Boardwalk, W 37th (40.572345,-74.002316) to Brighton 15th (40.575389,-73.955188).
  // Simplified OSM ways 1017775702, 230060363, 1017775704/3/5, 5677513.
  // Each section is [east, deck centre, ocean edge from city.land], excluding the projecting groynes.
  const coast = [
    [-1418,20614,20765],[-1250,20669,20818],[-1134,20686,20820],[-880,20715,20836],
    [-710,20697,20829],[-594,20699,20823],[-414,20680,20799],[-263,20632,20797],
    [26,20592,20735],[151,20572,20718],[282,20552,20704],[428,20530,20682],
    [622,20503,20668],[772,20482,20652],[880,20466,20640],[1097,20434,20588],
    [1177,20419,20582],[1417,20361,20531],[1510,20333,20519],[1677,20341,20494],
    [1827,20332,20478],[1985,20314,20460],[2176,20301,20439],[2236,20296,20438],[2556,20276,20389],
  ];
  const k = new Kit(), vertices: number[] = [], uv: number[] = [], index: number[] = [];
  waterfront(scene, k);
  fairground(k);
  // 80 ft, narrowing to 50 ft east of Coney Island Avenue. Sections are at
  // constant easting, so correct for slope to get the width normal to the shore.
  const halfWidth = (x: number) => x < 2176 ? 12.192 : 7.62;
  for (let i = 0; i < coast.length; i++) {
    const [x, z, water] = coast[i];
    const [ax,az] = coast[Math.max(0, i-1)], [bx,bz] = coast[Math.min(i+1, coast.length-1)];
    const half = halfWidth(x) * Math.hypot(1, (bz-az)/(bx-ax));
    vertices.push(x, .19, z - half, x, .19, z + half, x, .078, z + half - 1, x, .078, water - 8, x, .076, water);
    uv.push(x, -half, x, half, x, 14, x, 15, x, 16);
    if (!i) continue;
    for (const j of [0, 2, 3]) {
      const n = (i - 1) * 5 + j;
      index.push(n, n + 1, n + 5, n + 5, n + 1, n + 6);
    }
    const [X, Z] = coast[i - 1], yaw = Math.atan2(Z - z, x - X);
    const count = Math.ceil((x - X) / 34);
    for (let j = 0; j < count; j++) {
      const a = X + (x - X) * j / count, b = Z + (z - Z) * j / count + halfWidth(a) - 2;
      k.box(iron, a, 2.5, b, .16, 5, .16);
      k.box(iron, a, 4.85, b, 2.2, .14, .17, 0, yaw);
      for (const s of sides) k.light(ivory, a + s * cos(yaw), 5.2, b - s * sin(yaw), .48, .68, .48);
      k.box(0x885539, a + 3, .67, b, 3, .19, .65, 0, yaw);
      for (const s of sides) k.box(iron, a + 3 + s, .39, b - s * sin(yaw), .15, .55, .6, 0, yaw);
    }
  }
  const surface = new T.BufferGeometry();
  surface.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  surface.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  surface.setIndex(index); surface.computeVertexNormals();
  const decking = new T.MeshLambertMaterial();
  decking.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec2 vDeck;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvDeck=uv;');
    shader.fragmentShader = 'varying vec2 vDeck;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      if (vDeck.y > 13.5) {
        diffuseColor.rgb = mix(vec3(.84,.69,.44),vec3(.55,.42,.27),smoothstep(15.,16.,vDeck.y));
      } else {
        float plank = (vDeck.x + abs(vDeck.y)) * 3.5;
        float grain = fract(sin(floor(plank)*.912)*123.4);
        float detail = 1.-smoothstep(.15,.95,fwidth(plank));
        float joint = 1.-smoothstep(.01,.07,abs(fract(plank)-.5));
        diffuseColor.rgb = vec3(.49,.315,.19)*(1.+detail*(.24*(grain-.5)-.55*joint));
      }`);
  };
  const mesh = new T.Mesh(surface, decking); mesh.receiveShadow = true; scene.add(mesh);
  // Boardwalk counters on the seaward walls of OSM w405891524, n4080306997, n4080306996,
  // w248496458 and w248496447 (40.573178,-73.981131 east to 40.573480,-73.978384).
  for (const [x, z, c] of [[369, 20527, aqua], [450, 20516, red], [471, 20513, gold], [557, 20500, plum], [600, 20493, red]]) {
    const yaw = .14;
    k.box(c, x, 1.7, z + .8, 9.5, 3.4, 2.5, 0, yaw);
    k.box(iron, x + .2, 2, z + 2, 8.6, 1.65, .25, 0, yaw);
    k.box(ivory, x + .34, 1.12, z + 2.4, 9.3, .2, 1.2, 0, yaw);
    for (let i = -6; i <= 6; i++) {
      const a = x + .26 + i * .76, b = z + 2.35 - i * .107;
      k.box(i % 2 ? c : ivory, a, 3.4, b, .79, .18, 2.75, .26, yaw);
      k.box(i % 2 ? c : ivory, a + .19, 2.9, b + 1.3, .79, .39, .13, 0, yaw);
      k.light(gold, a + .2, 2.72, b + 1.3, .13);
    }
  }
  k.mount(scene);
}

function temple(parent: T.Group, exchange: boolean) {
  const k = new Kit(), width = exchange ? 40 : 26.2, cols = exchange ? 6 : 8;
  const base = exchange ? 8 : 3, top = exchange ? 23.85 : 12, rise = exchange ? 4.2 : 4.3;
  const limestone = 0xe1d5bd, shadow = 0xb7ac98, bronze = 0x4f594f, depth = exchange ? 38 : 49;
  // Local z=0 is the mapped kerbside face of the portico. Retain the taller exchange annex.
  k.box(limestone, 0, top / 2, -5 - depth / 2, width - 1, top, depth);
  k.box(shadow, 0, base / 2, -(depth + 5) / 2, width, base, depth + 5);
  k.box(chalk, 0, base, -2, width + .4, .65, 5.6);
  for (let i = 0; i < (exchange ? 3 : 13); i++) {
    k.box(i % 2 ? 0xded3c2 : limestone, 0, .14 + i * .223, 1.9 - .34 * i, width - 1, .24, 5.7);
  }
  for (let i = 0; i < cols; i++) {
    const x = (i / (cols - 1) - .5) * (width - 5), r = exchange ? .84 : .78;
    k.box(chalk, x, base + .4, -1.4, r * 2.8, .7, r * 2.8);
    k.drum(limestone, x, base + .88, -1.4, r * 1.26, .42);
    k.drum(chalk, x, (top + base) / 2, -1.4, r, top - base - .58);
    k.drum(limestone, x, top - .77, -1.4, r * 1.28, .62);
    k.box(chalk, x, top - .26, -1.4, r * 2.97, .56, r * 2.97);
    if (exchange) {
      for (const s of sides) {
        k.beam(ivory, [x + s * .65, top - 2.3, -.9], [x + s * 1.29, top - .75, -.42], .47);
        k.drum(chalk, x + s * 1.12, top - .85, -.44, .42, .7);
      }
    }
    if (i === cols - 1) continue;
    const bay = (width - 5) / (cols - 1), centre = x + bay / 2;
    k.box(exchange ? glass : bronze, centre, (top + base) / 2, -4.9, bay * .79, top - base - 2, .32);
    k.light(0xffce80, centre, top - 2, -4.7, bay * .65, .75, .13);
    if (exchange) {
      k.box(bronze, centre, 3.55, .04, 4.85, 6, .36);
      k.light(0xe8bc7a, centre, 5.57, .25, 4.26, 1.3, .12);
      k.box(iron, centre, 2.7, .27, .19, 4.4, .2);
      k.box(chalk, centre, 6.99, .22, 5.75, .65, .7);
    }
  }
  for (const s of sides) {
    for (let z = -9; z >= -depth - 3; z -= 5) {
      k.box(glass, s * (width / 2 - .49), base + 4.2, z, .2, 5.6, 2.25);
      k.box(ivory, s * (width / 2 - .43), base + 7.2, z, .32, .4, 2.85);
    }
  }
  k.box(limestone, 0, top + 1, -depth / 2 - 2, width + .25, 2.3, depth + 6);
  k.box(chalk, 0, top + 2.3, -depth / 2 - 2, width + 1.5, .62, depth + 7);
  k.gable(shadow, top + 2.6 + rise / 2, -depth / 2 - 2, width + .6, rise, depth + 6);
  for (const s of sides) k.beam(chalk, [s * (width / 2 + 1), top + 2.6, 1.5], [0, top + 2.6 + rise, 1.5], .76);
  if (exchange) {
    // The temple front is much lower than the roof of the trading block behind it.
    k.box(limestone, 0, 34, -27, 36, 20, 30);
    k.box(shadow, 0, 44, -27, 36.6, 1.2, 30.6);
    k.box(limestone, 0, 46, -27, 31, 3.1, 25);
    for (const y of [32,36,40]) for (let i = -4; i <= 4; i++)
      k.box(glass, i*3.7, y, -11.9, 2.2, 2.6, .28);
    // A low-relief allegorical group beneath the cornice.
    for (let i = -5; i <= 5; i++) {
      const h = (5.4 - Math.abs(i)) * .56, x = i * 3;
      k.drum(chalk, x, top + 2.68 + h / 2, 1.17, .68, h);
      k.drum(ivory, x, top + 2.9 + h, 1.17, .44, .65);
      k.beam(chalk, [x - 1.3, top + 2.66 + h * .46, 1.17], [x + .44, top + 2.66 + h * .84, 1.17], .53);
    }
    // Thirteen sewn stripes and staggered rows in the canton. No lettering.
    for (let j = 0; j < 13; j++) k.box(j % 2 ? chalk : 0xc32735, 0, 21.95 - j * .88, .44, 22, .89, .13);
    k.box(0x203e79, -6.6, 19.31, .55, 8.8, 6.16, .13);
    for (let j = 0; j < 9; j++) for (let i = 0; i < 6 - j % 2; i++)
      k.box(chalk, -10.25 + (i + j % 2 / 2) * 1.46, 21.92 - j * .65, .65, .28, .27, .07);
  } else {
    k.drum(0x64796d, 0, 19, -28, 8.6, 2.1);
    k.drum(0x658b80, 0, 21.2, -28, 8.8, 2.9, true);
    // Small bronze figure on the central plinth above the steps.
    k.box(shadow, 0, 2.4, 3.4, 3.1, 4.6, 2.55);
    k.drum(0x4f776b, 0, 6.13, 3.4, .7, 3);
    k.drum(0x4f776b, 0, 7.93, 3.4, .38, .73);
    k.beam(0x4f776b, [0, 7, 3.4], [1.42, 6.4, 4], .42);
  }
  k.mount(parent);
}

function church(parent: T.Group) {
  const k = new Kit(), brown = 0x90573f, trim = 0xb88362, slate = 0x475d61, dark = 0x51362b;
  k.box(brown, 0, 9, -29, 26, 18, 48);
  k.box(brown, 0, 16, -29, 14, 12, 48);
  k.gable(slate, 25.5, -29, 15, 7, 49);
  k.box(brown, 0, 8, -42, 36, 16, 18);
  k.box(brown, 0, 21, 0, 12, 42, 12);
  for (const s of sides) {
    k.box(slate, s * 10.1, 19, -29, 7.5, .6, 49, 0, 0, -s * .45);
    for (let z = -9; z >= -49; z -= 5.5) {
      const x = s * (z < -33 ? 18 : 13);
      k.box(trim, x, 8.3, z - 2, 1.58, 16.6, 1.1);
      k.drum(trim, x, 17.8, z - 2, .91, 3, true);
      k.box(dark, x, 8.6, z, .23, 8.5, 2.54);
      for (const t of sides) {
        k.light(0xb87e49, x + s * .15, 8.5, z + t * .57, .16, 7.3, .69);
        k.beam(trim, [x, 12.6, z + 1.45 * t], [x, 15.1, z], .31);
      }
    }
    for (const t of sides) {
      const x = s * 5.82, z = t * 5.82;
      k.box(trim, x, 21.7, z, 1.72, 43.4, 1.72);
      k.drum(brown, x, 46.45, z, 1.37, 7.3, true);
      for (const y of [33, 37, 41]) k.box(trim, x, y, z, 2.23, .63, 2.23);
    }
    for (const x of [-2, 0, 2]) {
      k.box(dark, x, 35, s * 6.04, 1.37, 7, .3);
      k.box(dark, s * 6.04, 35, x, .3, 7, 1.37);
    }
    for (const y of [10, 23]) {
      k.beam(trim, [s * 3.8, y, 6.28], [0, y + 5, 6.28], .64);
      k.box(trim, s * 3.82, y - 4.8, 6.26, .65, 10, .77);
    }
  }
  k.box(dark, 0, 5, 6.14, 6.7, 10, .4);
  k.box(glass, 0, 18, 6.14, 6.7, 9.2, .4);
  for (let i = -2; i <= 2; i++) k.light(0xe79e55, i * 1.23, 18, 6.41, .61, 8 - Math.abs(i), .13);
  for (const y of [15, 29, 40, 42]) k.box(trim, 0, y, 0, 13.8, .75, 13.8);
  k.drum(brown, 0, 44, 0, 6.9, 4);
  k.drum(0x8b5845, 0, 64.5, 0, 6.9, 38, true);
  for (let i = 0; i < 8; i++) k.beam(trim, [6.9 * cos(tau * i / 8), 45, 6.9 * sin(tau * i / 8)], [0, 83.5, 0], .32);
  k.box(gold, 0, 84.3, 0, .3, 2.7, .3); k.box(gold, 0, 84.7, 0, 2, .3, .3);
  k.mount(parent);
}

function district(scene: T.Scene) {
  // Evacuation Day Plaza, w823201418, the pedestrian island north of Bowling Green.
  paving(scene, [[-2381.1,5855.9],[-2355.8,5815.2],[-2352.8,5812.3],[-2351.1,5813.4],
    [-2353,5837.3],[-2351,5870.8],[-2354.4,5855.1],[-2358.4,5848.8],[-2363.8,5846],[-2369.1,5846.5],[-2375.4,5850.4]], .17, 0xbfb5a5);
  // OSM w278053530 (40.707025,-74.011210), Broad Street edge, south of the tall annex.
  temple(group(scene, -2153.5, 0, 5682, 1.114), true);
  // OSM w109337830 (40.707327,-74.010248), Wall Street edge between Nassau and William.
  temple(group(scene, -2103.4, 0, 5648.8, -.636), false);
  // OSM w278039453 (40.708055,-74.012215). Align the tower with the Wall Street vista.
  church(group(scene, -2227.4, 0, 5562.8, 1.025));
}

// A glazed concourse with two rows of curtain wall panes, a deep roof and a clerestory.
function terminal(parent: T.Group, width: number, depth: number, manhattan: boolean) {
  const k = new Kit(), steel = 0xa2b0b1, roof = 0x81959a, h = manhattan ? 14 : 13.7;
  k.box(iron, 0, .9, -depth / 2, width, 2, depth);
  k.box(glass, 0, h / 2, -depth / 2, width - .6, h - .35, depth - 1);
  for (const s of sides) {
    const z = s > 0 ? 0 : -depth;
    for (let i = 0; i < width / 4; i++) {
      const x = -width / 2 + i * 4 + 2;
      k.box(steel, x - 2, h / 2, z, .23, h, .94);
      if (i % 4 !== 0) k.light(i % 5 ? 0x90b6c2 : 0xfec477, x, h * .7, z, 3.7, h * .37, .22);
      if (i % 3 === 1) k.box(iron, x, 3.3, z, 3.8, 6.3, .7);
    }
    for (let y = 3.5; y < h; y += 3.5) k.box(steel, 0, y, z + s * .22, width, .23, .55);
    k.box(steel, 0, 6.7, z + s * 1.4, width + 1, .52, 4.8);
    k.box(0xe7692b, 0, 6.5, z + s * 3.8, width, .65, .25);
    k.box(roof, s * width / 2, h / 2, -depth / 2, .95, h, depth);
    for (let i = 0; i < depth - 4; i += 4)
      k.box(glass, s * (width / 2 + .5), h * .58, -i - 3, .12, h * .61, 3.66);
  }
  k.box(roof, 0, h, -depth / 2, width + 4, 1.14, depth + 8);
  k.box(steel, 0, h + .7, -depth / 2, width + 5, .44, depth + 9);
  // Whitehall's 75-foot entry hall rises above the lower roof facing the slips.
  if (manhattan) {
    k.box(glass, 0, 11.3, -depth, 40, 22.6, 16);
    k.box(steel, 0, 22.61, -depth, 41, .5, 17);
    for (let x = -20; x <= 20; x += 4) k.box(steel, x, 11.3, -depth-8, .26, 22.6, .36);
  }
  for (let i = -1; i <= 1; i++) {
    const x = i * width * .29;
    k.box(glass, x, h + 2, -depth / 2, width * .22, 2.9, depth * .84);
    k.box(roof, x, h + 4, -depth / 2, width * .23, .53, depth * .91, -.02);
    for (const s of sides) {
      const z = s > 0 ? 3 : -depth - 3;
      k.box(iron, x, 4, z, 11, 5, 1.6);
      k.box(steel, x, 6.4, z + s * 1.65, 12, .48, 4);
      k.light(ivory, x, 5.84, z + s, 10.8, .36, .22);
      for (const offset of [-5, -2.5, 0, 2.5, 5]) k.box(steel, x + offset, 3, z + s, .19, 6, .24);
    }
  }
  k.mount(parent);
}

function slip(parent: T.Group, length: number) {
  const k = new Kit(), wood = 0x76553c;
  k.box(iron, 0, 1.45, -9, 23, 4.3, 19);
  k.box(glass, 0, 7, -9, 19, 7.4, 18);
  k.box(0xb8c5c8, 0, 11, -9, 21, .74, 21);
  for (const s of sides) {
    k.box(wood, s * 14, 1, length * .5, 2.3, 3, length);
    k.box(0xd1b08a, s * 14, 2.6, length * .5, 2.5, .34, length);
    for (let i = 0; i <= length; i += 6) {
      k.box(0x543f32, 14 * s, 1.1, i, 2.9, 6.2, 1.44);
      k.box(ivory, 14 * s, 4.15, i, 2.95, .29, 1.46);
    }
    k.box(iron, s * 12, 6, 0, 1.7, 14, 2.2);
    k.light(s > 0 ? red : aqua, s * 14, 4.9, length, .88);
    k.beam(iron, [s * 12, 12, 0], [s * 12, 3, 12], .58);
  }
  k.box(0xe46927, 0, 11.9, 0, 25, 1, 1.42);
  k.mount(parent);
}

function boroughHall(parent: T.Group) {
  const k = new Kit(), brick = 0xad785a, trim = 0xe6d8b9, copper = 0x5b9287;
  k.box(brick, 0, 11, -5, 57, 22, 22);
  for (const s of sides) {
    k.box(brick, 23 * s, 11, 0, 12, 22, 28);
    for (const y of [1, 6, 19, 22]) k.box(trim, 23 * s, y, 0, 13, .66, 29);
    k.box(copper, 23 * s, 23.55, 0, 12.2, 2.7, 28.2);
  }
  for (const y of [1, 6, 19, 22]) k.box(trim, 0, y, -5, 59, .72, 23.5);
  for (let i = -7; i <= 7; i++) {
    const x = i * 3.65, front = Math.abs(x) > 17 ? 14.1 : 6.1;
    for (const y of [3.7, 9.4, 14.9, 20.4]) {
      k.box(glass, x, y, front, 1.73, y > 19 ? 1.7 : 3.5, .28);
      if (y < 19) k.box(trim, x, y + 1.84, front, 2.3, .39, .63);
    }
    if (Math.abs(i) < 5) k.drum(trim, x + 1.6, 12.5, 6.7, .48, 12.9);
  }
  k.box(copper, 0, 23.5, -5, 34, 2.9, 22);
  k.box(brick, 0, 26, 0, 10.5, 12, 10.5);
  for (const y of [26, 32, 34]) k.box(trim, 0, y, 0, 11.6, .75, 11.6);
  for (const s of sides) {
    for (let i = -8; i <= 8; i++) {
      const h = 2 * Math.sqrt(4.8 - i * i / 16);
      k.light(ivory, i / 4, 29, s * 5.35, .26, h, .23);
      k.light(ivory, s * 5.35, 29, i / 4, .23, h, .26);
    }
    k.beam(iron, [0, 29, s * 5.54], [1.4, 30, s * 5.54], .22);
    k.beam(iron, [0, 29, s * 5.54], [-.7, 30, s * 5.54], .22);
    k.beam(iron, [s * 5.54, 29, 0], [s * 5.54, 30, 1.4], .22);
    k.beam(iron, [s * 5.54, 29, 0], [s * 5.54, 30, -.7], .22);
  }
  k.drum(copper, 0, 37, 0, 6.7, 6, true);
  k.drum(trim, 0, 40, 0, 2.45, 3);
  k.drum(copper, 0, 43, 0, 3.2, 4, true);
  k.drum(gold, 0, 46, 0, .18, 3);
  k.mount(parent);
}

function harbour(scene: T.Scene) {
  // St George, w241853804 (40.644195,-74.072886). The slips fan out from the waiting hall.
  const concourse = group(scene, -7341, 0, 12623, 2.15);
  terminal(group(concourse, -10, 0, 0), 180, 56, false);
  // OSM ferry stops n9346909345/47, n3458200087 (40.644105,-74.071831), n9346909349.
  for (const [x, z, yaw] of [[-7354,12563,2.49],[-7304,12602,2.16],[-7280,12646,1.98],[-7264,12691,1.81]]) {
    const dock = group(scene, x, 0, z, yaw);
    const link = new Kit();
    link.box(iron, 0, 1.2, -25, 21, 5.6, 49);
    link.box(glass, 0, 7, -25, 17.5, 6, 49);
    link.box(0xa4b7bc, 0, 10.6, -25, 19.5, 1, 49);
    link.mount(dock); slip(dock, 60);
  }
  // OSM w241853809 (40.642423,-74.076022), facade towards the harbour.
  boroughHall(group(scene, -7633, 0, 12833, 2.11));
  // Whitehall, w38868195 (40.700996,-74.012969). Centre slip at n701654214 (40.700549,-74.013025).
  const whitehall = group(scene, -2317, 0, 6375, .14);
  terminal(whitehall, 92, 87, true);
  for (const s of [-1, 0, 1]) slip(group(whitehall, s * 32 - 4.5, 0, 4, s * .14), 60);
}

export function landmarks(scene: T.Scene) {
  boardwalk(scene);
  district(scene);
  harbour(scene);
  parachute(group(scene, 93.1, 0, 20543.8));
  thunderbolt(group(scene, 270.4, 0, 20410, .132));
  const train = coaster(group(scene, 656.3, 0, 20374.8, -.093));
  // Family coaster, OSM w631706787 (40.574847,-73.978662).
  const small = coaster(group(scene, 576.6, 0, 20336.2, -.101), true);
  const spin = wheel(group(scene, 535.9, 0, 20425.7, -.098)), rides = midway(scene);
  return {
    update(power: number, dt: number) {
      bulbs.color.setScalar(.68 + 3.2 * power);
      train(dt); small(dt); spin(dt); rides(dt);
    },
  };
}
