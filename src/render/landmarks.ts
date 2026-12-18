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
    (Math.abs(x - 536) < 1 && Math.abs(z - 20429) < 1) || (Math.abs(x - 308) < 1 && Math.abs(z - 20521) < 1);
  if (z > 12000) return (Math.abs(x + 7369) < 1 && Math.abs(z - 12636) < 1) ||
    (Math.abs(x + 7633) < 1 && Math.abs(z - 12833) < 1);
  if (x < -2367 || x > -2058 || z < 5515 || z > 6386) return false;
  return (x > -2280 && x < -2218 && z < 5576 && height <= 86) ||
    (x > -2115 && z > 5595 && z < 5657 && height <= 20) ||
    (Math.abs(x + 2168) < 2 && Math.abs(z - 5661) < 2 && height <= 45) ||
    (z > 6278 && (Math.abs(x + 2316) < 1 && Math.abs(z - 6329) < 1 || z > 6347 && x < -2266 && height <= 24));
}

type Animate = (dt: number) => void;
function coaster(parent: T.Group, family = false): Animate {
  const kit = new Kit(), rail = family ? aqua : 0x9e2227, timber = family ? 0x384d70 : chalk;
  // OSM w405891521 (40.574499,-73.977717), 24 x 169 m, long axis 5.3° west of south.
  // The loading platform is at the Surf Avenue end. The second run folds inside the first.
  const path: Point[] = family ? [
    [6, 1, -12], [6, 5, 5], [6, 5, 14], [1, 4, 18], [-5, 2, 15], [-6, 1, 8], [-3, 3, 0],
    [-6, 1, -12], [-4, 1, -17], [2, 1, -18],
  ] : [
    [8, 2, -64], [8, 2, -43], [8, 4, -35], [8, 25, 5], [8, 26, 10], [8, 24, 14],
    [8, 6, 25], [8, 3, 32], [8, 6, 41], [8, 17, 61], [7, 18, 70], [0, 17, 77],
    [-7, 16, 72], [-8, 14, 63], [-8, 3, 40], [-8, 12, 18], [-8, 2, -5], [-8, 10, -28],
    [-8, 6, -48], [-8, 12, -66], [-3, 13, -72], [3, 12, -66], [3, 4, -45],
    [2, 9, -22], [2, 3, 2], [3, 10, 25], [3, 6, 43], [4, 9, 54], [0, 9, 60],
    [-4, 8, 54], [-3, 3, 35], [-2, 7, 13], [-3, 2, -12], [-3, 6, -35],
    [-3, 3, -57], [-3, 2, -72], [2, 2, -79], [8, 2, -74],
  ];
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
    kit.box(0x97744f, 6.2, .88, -56, 3.1, 1.76, 26);
    kit.box(red, 7.9, 6.2, -56, 5.7, .48, 27);
    for (const x of [5.18, 10.62]) kit.box(ivory, x, 5.9, -56, .24, .48, 27);
    for (const x of [5.45, 10]) for (let z = -68; z <= -44; z += 6) kit.box(chalk, x, 3.2, z, .34, 6, .34);
  }
  kit.mount(parent);
  // Uniform arc-length spacing keeps the couplers together on drops. +Z follows the rail.
  const car = new Kit();
  car.box(family ? gold : red, 0, .58, 0, 1.8, .8, 2.37);
  car.box(ivory, 0, .66, 0, 1.84, .16, 2.41);
  car.box(iron, 0, 1.1, -.78, 1.56, .69, .33);
  for (const s of sides) car.box(iron, s * .77, .19, 0, .28, .34, 2.22);
  const template = new T.Group(); car.mount(template);
  const cars = Array.from({ length: family ? 3 : 6 }, () => {
    const g = template.clone(); parent.add(g); return g;
  });
  let distance = family ? 7 : 105;
  return dt => {
    const h = track.getPointAt(distance / length).y;
    const gravity = Math.sqrt(24 + 18 * Math.max(0, 26 - h));
    const brakes = T.MathUtils.smoothstep(length - distance, 16, 56);
    const speed = family ? 5 : distance < 84 ? 4 : 4 + brakes * (gravity - 4);
    distance = (distance + speed * dt) % length;
    cars.forEach((g, i) => {
      const t = ((distance + length - i * 2.63) % length) / length;
      const dir = track.getTangentAt(t);
      g.position.copy(track.getPointAt(t));
      g.rotation.set(-Math.asin(dir.y), Math.atan2(dir.x, dir.z), 0, 'YXZ');
    });
  };
}

function wheel(parent: T.Group): Animate {
  // OSM n4080306783 (40.574041,-73.979145). Eight rim cars and sixteen on sliding tracks.
  const frame = new Kit(), hub = group(parent, 0, 24, 0), rotor = group(hub, 0, 0, 0), steel = new Kit();
  for (const s of sides) {
    for (const t of sides) {
      frame.beam(0x13738d, [13 * t, 0, s * 5], [0, 24, s * 3.8], 1);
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
  frame.beam(red, [0, 24, -5], [0, 24, 5], 2.5);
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
  const tiers = [[9, 0], [7, 8], [5.2, 16], [4, 24], [3.7, 32], [3.7, 40], [3.7, 48], [3.7, 56], [4, 64], [9, 70], [15, 74], [15, 76]];
  for (let i = 0; i < 12; i++) {
    tiers.forEach(([r, y], j) => {
      k.beam(rust, p(i, r, y), p(i + 1, r, y), .36);
      if (y >= 70 || j % 2 === 0) k.light(j % 4 ? 0xff3728 : gold, ...p(i, r, y), .48);
      if (!j) return;
      const [R, Y] = tiers[j - 1];
      k.beam(rust, p(i, R, Y), p(i, r, y), .46);
      for (const s of sides) k.beam(rust, p(i, R, Y), p(i + s, r, y), .19);
    });
    k.beam(rust, p(i, 15, 76), [0, 76, 0], .23);
    k.beam(iron, p(i, 14.8, 74), p(i, 14.8, 70), .09);
    k.light(gold, ...p(i, 14.8, 70), .52);
  }
  k.drum(0x8e2b26, 0, 74.8, 0, 4, 2);
  k.mount(parent);
}

function midway(scene: T.Scene): Animate {
  // OSM w355344544 swing carousel (40.574348,-73.978510).
  const swing = group(scene, 589.4, 0, 20391.6), chairs = new Kit();
  chairs.drum(blue, 0, 7, 0, 1.05, 14);
  chairs.drum(red, 0, 14, 0, 6.2, 1.3);
  chairs.drum(gold, 0, 16, 0, 6.3, 3, true);
  for (let i = 0; i < 16; i++) {
    const a = i * tau / 16, c = colours[i % 6];
    chairs.beam(iron, [6 * cos(a), 14, 6 * sin(a)], [10 * cos(a), 6, 10 * sin(a)], .095);
    chairs.box(c, 10 * cos(a), 5.8, 10 * sin(a), 1.3, .85, 1.2, 0, -a);
    chairs.light(ivory, 6.2 * cos(a), 14, 6.2 * sin(a), .48);
  }
  chairs.mount(swing);
  // W 15th & boardwalk. OSM w1483353317 canopy (40.573181,-73.981846), beside n8816101418.
  const drop = group(scene, 308, 0, 20521), lift = group(drop, 0, 0, 0), tower = new Kit(), seats = new Kit();
  tower.drum(blue, 0, 20, 0, 1.48, 40);
  tower.drum(gold, 0, 40.5, 0, 2.35, 2.4);
  seats.drum(red, 0, 0, 0, 4, 1.1);
  for (let i = 0; i < 12; i++) {
    const a = i * tau / 12;
    tower.light(i % 2 ? blue : aqua, 1.48 * cos(a), 20, 1.48 * sin(a), .24, 39, .24);
    seats.box(gold, 3.6 * cos(a), .9, 3.6 * sin(a), .98, 1.3, 1.25, 0, -a);
  }
  tower.mount(drop); seats.mount(lift);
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
  let t = 0;
  return dt => {
    t = (t + dt) % 18;
    lift.position.y = 2 + 32 * (t < 11 ? T.MathUtils.smoothstep(t, 0, 10) : 1 - T.MathUtils.smoothstep(t, 11, 13.7));
    swing.rotation.y += dt * .87; horses.rotation.y += dt * .33;
  };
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
  for (let i = 0; i < coast.length; i++) {
    const [x, z, water] = coast[i];
    vertices.push(x, .19, z - 9, x, .19, z + 9, x, .078, z + 8, x, .078, water - 8, x, .076, water);
    uv.push(x, -9, x, 9, x, 10, x, 11, x, 12);
    if (!i) continue;
    for (const j of [0, 2, 3]) {
      const n = (i - 1) * 5 + j;
      index.push(n, n + 1, n + 5, n + 5, n + 1, n + 6);
    }
    const [X, Z] = coast[i - 1], yaw = Math.atan2(Z - z, x - X);
    const count = Math.ceil((x - X) / 34);
    for (let j = 0; j < count; j++) {
      const a = X + (x - X) * j / count, b = Z + (z - Z) * j / count + 7;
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
      if (vDeck.y > 9.5) {
        diffuseColor.rgb = mix(vec3(.84,.69,.44),vec3(.55,.42,.27),smoothstep(11.,12.,vDeck.y));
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
  const k = new Kit(), width = exchange ? 40 : 28, cols = exchange ? 6 : 8;
  const base = exchange ? 8 : 3, top = exchange ? 25 : 14, rise = exchange ? 5.8 : 4;
  const limestone = 0xe1d5bd, shadow = 0xb7ac98, bronze = 0x4f594f, depth = exchange ? 38 : 42;
  // Local z=0 is the mapped kerbside face of the portico. Retain the taller exchange annex.
  k.box(limestone, 0, top / 2, -5 - depth / 2, width - 1, top, depth);
  k.box(shadow, 0, base / 2, -(depth + 5) / 2, width, base, depth + 5);
  k.box(chalk, 0, base, -2, width + .4, .65, 5.6);
  for (let i = 0; i < (exchange ? 3 : 13); i++) {
    k.box(i % 2 ? 0xded3c2 : limestone, 0, .14 + i * .223, 1.9 - .34 * i, width - 1, .24, 5.7);
  }
  for (let i = 0; i < cols; i++) {
    const x = (i / (cols - 1) - .5) * (width - 5), r = exchange ? 1.08 : .78;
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
    // A low-relief allegorical group beneath the cornice.
    for (let i = -5; i <= 5; i++) {
      const h = (5.4 - Math.abs(i)) * .66, x = i * 3;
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
    k.drum(0x64796d, 0, 20.5, -26, 8.6, 2.1);
    k.drum(0x658b80, 0, 22.5, -26, 8.8, 2.9, true);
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
  k.box(gold, 0, 84.5, 0, .3, 3.6, .3); k.box(gold, 0, 85, 0, 2, .3, .3);
  k.mount(parent);
}

function district(scene: T.Scene) {
  // OSM w278053530 (40.707025,-74.011210), Broad Street edge, south of the tall annex.
  temple(group(scene, -2153.5, 0, 5682, 1.12), true);
  // OSM w109337830 (40.707327,-74.010248), Wall Street edge between Nassau and William.
  temple(group(scene, -2103.4, 0, 5648.8, -.636), false);
  // OSM w278039453 (40.708055,-74.012215). Align the tower with the Wall Street vista.
  church(group(scene, -2227.5, 0, 5562.8, 1.01));
}

// A glazed concourse with two rows of curtain wall panes, a deep roof and a clerestory.
function terminal(parent: T.Group, width: number, depth: number, manhattan: boolean) {
  const k = new Kit(), steel = 0xa2b0b1, roof = 0x81959a, h = manhattan ? 19 : 15;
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
  terminal(whitehall, 88, 80, true);
  for (const s of [-1, 0, 1]) slip(group(whitehall, s * 32 - 2, 0, 9, s * .14), 60);
}

export function landmarks(scene: T.Scene) {
  boardwalk(scene);
  district(scene);
  harbour(scene);
  parachute(group(scene, 93.1, 0, 20543.8));
  const train = coaster(group(scene, 656.3, 0, 20374.8, -.093));
  // Family coaster, OSM w631706787 (40.574847,-73.978662).
  const small = coaster(group(scene, 578, 0, 20336.2, -.09), true);
  const spin = wheel(group(scene, 535.9, 0, 20425.7, .14)), rides = midway(scene);
  return {
    update(power: number, dt: number) {
      bulbs.color.setScalar(.68 + 3.2 * power);
      train(dt); small(dt); spin(dt); rides(dt);
    },
  };
}
