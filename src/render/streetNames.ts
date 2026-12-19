// Both views use the same decoded OSM ways. A tile owns only CPU data. The map uses one
// screen-sized canvas and the walker reuses a small atlas and two draw calls city-wide.
import * as T from 'three';
import { PLACES } from './places.ts';

type Road = { name: string; cls: number; width: number; bridge: boolean; pts: T.Vector2[] };
type Anchor = { x: number; z: number; dx: number; dz: number; priority: number; text: string; main: boolean };
type Cell = { anchors: Anchor[]; roads: Set<Road> };
const CELL = 400;
const key = (x: number, z: number) => x * 4096 + z;
const short: Record<string, string> = {
  North: 'N', South: 'S', East: 'E', West: 'W', Street: 'St', Avenue: 'Av', Road: 'Rd',
  Boulevard: 'Blvd', Parkway: 'Pkwy', Expressway: 'Expy', Highway: 'Hwy', Drive: 'Dr',
  Lane: 'Ln', Place: 'Pl', Terrace: 'Ter', Court: 'Ct', Square: 'Sq', Turnpike: 'Tpke',
};
export function streetText(name: string, blade = false) {
  // West Street and East Drive are proper names. Only shorten a directional prefix
  // when there is a street name between it and the suffix.
  const text = name.replace(/^(North|South|East|West)(?= \S+ )|\b\w+$/g, word => short[word] ?? word);
  return blade ? text.replace(/(\d)(st|nd|rd|th)\b/g, '$1').toUpperCase() : text;
}

// Keep straight runs together across the many OSM nodes at crossings and driveways.
// Rank in world space so moving the screen centre doesn't reshuffle neighbouring streets.
function indexRoads(roads: Road[]) {
  const cells = new Map<number, Cell>();
  const cell = (x: number, z: number) => {
    const k = key(Math.floor(x / CELL), Math.floor(z / CELL));
    let c = cells.get(k);
    if (!c) cells.set(k, c = { anchors: [], roads: new Set() });
    return c;
  };
  for (const r of roads) {
    if (!r.name || r.cls < 1 || r.cls > 4) continue;
    const pts = r.pts, text = streetText(r.name);
    const main = r.cls === 2 || r.cls === 3 || /\b(Broadway|Avenue|Boulevard|Parkway)\b/.test(r.name);
    if (!r.bridge && r.cls !== 3) for (const p of pts) cell(p.x, p.y).roads.add(r);
    let start = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[start], b = pts[i], next = pts[i+1];
      const dx = b.x-a.x, dz = b.y-a.y, len = Math.hypot(dx, dz);
      if (next && (len < 6 || dx*(next.x-b.x) + dz*(next.y-b.y) > .965*len*b.distanceTo(next))) continue;
      start = i;
      if (len < 18) continue;
      const count = Math.ceil(len / 130);
      for (let j = 0; j < count; j++) {
        const f = (j+.5)/count, x = a.x+dx*f, z = a.y+dz*f;
        const hash = (Math.imul(Math.round(x), 73856093) ^ Math.imul(Math.round(z), 19349663)) >>> 0;
        const priority = (main ? 4 : 0) + (r.cls === 2 || r.cls === 3 ? 1 : 0) + Math.min(1, len/100) + hash/4294967296;
        cell(x,z).anchors.push({ x, z, dx: dx/len, dz: dz/len, text, priority, main });
      }
    }
  }
  return cells;
}

function overlaps(boxes: number[], x: number, y: number, rx: number, ry: number) {
  for (let i = 0; i < boxes.length; i += 4)
    if (x-rx < boxes[i+2]+5 && x+rx > boxes[i]-5 && y-ry < boxes[i+3]+5 && y+ry > boxes[i+1]-5) return true;
  return false;
}

export function streetNames(scene: T.Scene, solid: (x: number, z: number) => boolean, areas: [string,number,number,string][]) {
  // District buttons are hidden on small screens. Use the same labels without touch targets there.
  const phoneAreas = areas.filter(([name]) => !PLACES.some(p => p.name === name));
  const tiles = new Map<string, ReturnType<typeof indexRoads>>();
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d')!;
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  const previous = new T.Matrix4(), matrix = new T.Matrix4(), centre = new T.Vector3();
  let dirty = true, street: ReturnType<typeof blades> | undefined;
  const nearby = (x: number, z: number, radius: number, visit: (cell: Cell) => void) => {
    for (let i = Math.floor((x-radius)/CELL); i <= (x+radius)/CELL; i++)
      for (let j = Math.floor((z-radius)/CELL); j <= (z+radius)/CELL; j++)
        for (const cells of tiles.values()) {
          const c = cells.get(key(i,j));
          if (c) visit(c);
        }
  };
  return {
    add(id: string, roads: Road[]) { tiles.set(id, indexRoads(roads)); dirty = true; },
    drop(id: string) { tiles.delete(id); dirty = true; },
    draw(camera: T.OrthographicCamera, eye: T.PerspectiveCamera | null, tags: HTMLElement, boxes: number[] = []) {
      if (eye) {
        street ??= blades(scene, solid);
        street.group.visible = true;
        const { x, z } = eye.position;
        if (dirty || Math.hypot(street.x-x, street.z-z) > 12) {
          const roads = new Set<Road>();
          nearby(x, z, 130, c => c.roads.forEach(r => roads.add(r)));
          street.update(x,z,roads);
          dirty = false;
        }
        return;
      }
      if (street?.group.visible) { street.group.visible = false; dirty = true; street.x = Infinity; }
      const zoom = camera.zoom, w = camera.right*2, h = camera.top*2, ratio = Math.min(devicePixelRatio, 2);
      if (zoom <= (w > 760 ? .23 : .11)) { if (!canvas.hidden) canvas.hidden = true; return; }
      if (canvas.hidden) canvas.hidden = false;
      if (!canvas.parentNode) tags.prepend(canvas);
      matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      if (canvas.width !== Math.round(w*ratio) || canvas.height !== Math.round(h*ratio)) {
        canvas.width = Math.round(w*ratio); canvas.height = Math.round(h*ratio); dirty = true;
      }
      if (!dirty && previous.equals(matrix)) return;
      previous.copy(matrix); dirty = false;
      ctx.setTransform(ratio,0,0,ratio,0,0);
      ctx.clearRect(0,0,w,h);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
      const m = matrix.elements, xx = m[0]*w/2, xz = m[8]*w/2, yx = -m[1]*h/2, yz = -m[9]*h/2;
      const ox = (1+m[12])*w/2, oy = (1-m[13])*h/2;
      const det = xx*yz-xz*yx;
      centre.set(((w/2-ox)*yz-(h/2-oy)*xz)/det, 0, ((h/2-oy)*xx-(w/2-ox)*yx)/det);
      // Lay out a margin as well. A label crossing the viewport edge should not move
      // the next instance a whole block while panning.
      const margin = Math.min(180, zoom*350, Math.min(w,h)*.23);
      const radius = (Math.hypot(w,h)/2+margin*1.42)*zoom/Math.abs(det);
      if (w <= 760 && w/zoom > 260) {
        ctx.globalAlpha = 1;
        ctx.font = 'bold 12px Arial, sans-serif';
        ctx.strokeStyle = '#142538d9'; ctx.lineWidth = 3;
        for (const [name,x,z,kind] of phoneAreas) {
          const sx = ox + xx*x + xz*z, sy = oy + yx*x + yz*z;
          if (sx < 0 || sx > w || sy < 130 || sy > h-70) continue;
          const half = ctx.measureText(name).width/2+6;
          if (sx < half || sx+half > w || overlaps(boxes,sx,sy,half,12)) continue;
          boxes.push(sx-half,sy-12,sx+half,sy+12);
          ctx.fillStyle = kind === 'park' ? '#bef6cf' : '#d5f2ff';
          ctx.strokeText(name,sx,sy); ctx.fillText(name,sx,sy);
        }
        if (zoom <= .23) return;
      }
      const candidates: Anchor[] = [];
      const minor = T.MathUtils.smoothstep(zoom, .53, .74), major = T.MathUtils.smoothstep(zoom, .23, .36);
      nearby(centre.x, centre.z, radius, c => {
        for (const a of c.anchors) {
          if (!a.main && !minor) continue;
          const x = ox + xx*a.x + xz*a.z, y = oy + yx*a.x + yz*a.z;
          if (x > -margin && x < w+margin && y > -margin && y < h+margin) candidates.push(a);
        }
      });
      candidates.sort((a,b) => b.priority-a.priority);
      const seen = new Map<string, Anchor[]>(), widths = new Map<string, number>();
      for (const a of candidates) {
        const same = seen.get(a.text);
        if (same?.some(p => (p.x-a.x)**2+(p.z-a.z)**2 < 420**2)) continue;
        const x = ox + xx*a.x + xz*a.z, y = oy + yx*a.x + yz*a.z;
        let dx = xx*a.dx + xz*a.dz, dy = yx*a.dx + yz*a.dz;
        if (dx < 0) { dx = -dx; dy = -dy; }
        const scale = Math.hypot(dx,dy), co = dx/scale, si = dy/scale;
        ctx.font = a.main ? 'bold 13px Arial, sans-serif' : '600 12px Arial, sans-serif';
        let width = widths.get(a.text);
        if (!width) { width = ctx.measureText(a.text).width/2+5; widths.set(a.text,width); }
        const rx = co*width + Math.abs(si)*10, ry = Math.abs(si)*width + co*10;
        if (overlaps(boxes,x,y,rx,ry)) continue;
        boxes.push(x-rx,y-ry,x+rx,y+ry);
        if (same) same.push(a); else seen.set(a.text,[a]);
        if (x < -rx || y < -ry || x > w+rx || y > h+ry) continue;
        ctx.setTransform(ratio*co,ratio*si,-ratio*si,ratio*co,x*ratio,y*ratio);
        ctx.globalAlpha = a.main ? major : minor;
        ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(22,34,47,.9)';
        ctx.fillStyle = a.main ? '#fff6d9' : '#f6f9fc';
        ctx.strokeText(a.text,0,0); ctx.fillText(a.text,0,0);
      }
    },
  };
}

type Arm = { name: string; dx: number; dz: number; half: number };
type Junction = { x: number; z: number; a: Arm; b?: Arm; distance: number };

// Join shared nodes *after* collecting nearby ways, including those across a tile or core boundary.
function intersections(x: number, z: number, roads: Set<Road>) {
  const nodes = new Map<number,Junction>();
  for (const r of roads) for (let i = 0; i < r.pts.length; i++) {
    const p = r.pts[i], distance = (p.x-x)**2+(p.y-z)**2;
    if (distance > 130**2) continue;
    const k = Math.round(p.x)*100000 + Math.round(p.y), node = nodes.get(k);
    if (node?.a.name === r.name || node?.b) continue;
    let lo = i, hi = i;
    while (lo > 0 && p.distanceToSquared(r.pts[lo]) < 64) lo--;
    while (hi+1 < r.pts.length && p.distanceToSquared(r.pts[hi]) < 64) hi++;
    const start = r.pts[lo], end = r.pts[hi], len = start.distanceTo(end);
    if (!len) continue;
    const arm = { name: r.name, dx: (end.x-start.x)/len, dz: (end.y-start.y)/len, half: r.width/2 };
    if (!node) nodes.set(k, { x: p.x, z: p.y, a: arm, distance });
    else if (Math.abs(node.a.dx*arm.dz-node.a.dz*arm.dx) > .6) node.b = arm;
  }
  return [...nodes.values()].filter(n => n.b).sort((a,b) => a.distance-b.distance).slice(0,24);
}

function blades(scene: T.Scene, solid: (x: number, z: number) => boolean) {
  const group = new T.Group();
  scene.add(group);
  const poles = new T.InstancedMesh(new T.CylinderGeometry(.018,.055,3.48,8),
    new T.MeshLambertMaterial({ color: 0x738182 }), 96);
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d')!;
  const cols = 4, rows = 16, w = 384, h = 80;
  canvas.width = w*cols; canvas.height = h*rows;
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace; texture.anisotropy = 8;
  const cells = new Map<string, number>();
  // At most 48 names per pass, so each cell used this pass stays in the 64-entry LRU.
  function cell(name: string) {
    let slot = cells.get(name);
    if (slot === undefined) {
      slot = cells.size;
      if (slot === cols*rows) {
        const [oldest, index] = cells.entries().next().value!;
        cells.delete(oldest); slot = index;
      }
      const x = slot%cols*w, y = Math.floor(slot/cols)*h;
      g.fillStyle = '#00613e'; g.fillRect(x,y,w,h);
      g.strokeStyle = '#edf9f3'; g.lineWidth = 3;
      g.beginPath(); g.roundRect(x+6,y+5,w-12,h-10,8); g.stroke();
      g.font = 'bold 66px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.save(); g.translate(x+w/2,y+h*.54);
      g.scale((w-42)/g.measureText(name).width,1);
      g.fillStyle = '#fff'; g.fillText(name,0,0);
      g.restore();
      texture.needsUpdate = true;
    } else cells.delete(name);
    cells.set(name,slot);
    return slot;
  }
  const board = new T.BoxGeometry(), uv = board.getAttribute('uv');
  // The box's front and back each have upright UVs. Only sample green trim on its thin edges.
  for (let i = 0; i < 16; i++) uv.setXY(i,.005,.5);
  const offsets = new T.InstancedBufferAttribute(new Float32Array(192*2),2);
  board.setAttribute('atlasOffset', offsets);
  const paint = new T.MeshBasicMaterial({ map: texture, toneMapped: false });
  paint.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec2 atlasOffset;\n' + shader.vertexShader.replace('#include <uv_vertex>',
      `#include <uv_vertex>
       vMapUv = (atlasOffset + uv) / vec2(${cols}.0, ${rows}.0);`);
  };
  const signs = new T.InstancedMesh(board,paint,192), mat = new T.Matrix4(), size = new T.Vector3();
  group.add(poles,signs);
  signs.frustumCulled = poles.frustumCulled = false;
  function sign(x: number, y: number, z: number, arm: Arm) {
    const text = streetText(arm.name,true), slot = cell(text);
    mat.makeRotationY(-Math.atan2(arm.dz,arm.dx));
    mat.scale(size.set(T.MathUtils.clamp(.235*text.length+.45,1.55,3.6),.48,.072)).setPosition(x,y,z);
    offsets.setXY(signs.count,slot%cols,rows-1-Math.floor(slot/cols));
    signs.setMatrixAt(signs.count++,mat);
  }
  return {
    group, x: Infinity, z: Infinity,
    update(x: number, z: number, roads: Set<Road>) {
      this.x = x; this.z = z;
      poles.count = signs.count = 0;
      const placed: number[] = [];
      for (const node of intersections(x,z,roads)) {
        const a = node.a, b = node.b!, det = a.dx*b.dz-a.dz*b.dx;
        // Intersection of the two offset curb lines, even on skewed grids.
        for (const i of [-1,1]) for (const j of [-1,1]) {
          const u = i*(a.half+.8)/det, v = j*(b.half+.8)/det;
          const px = node.x + u*b.dx - v*a.dx, pz = node.z + u*b.dz - v*a.dz;
          if (solid(px,pz)) continue;
          let duplicate = false;
          for (let k = 0; k < placed.length; k += 2)
            if ((px-placed[k])**2+(pz-placed[k+1])**2 < 5**2) { duplicate = true; break; }
          if (duplicate) continue;
          placed.push(px,pz);
          poles.setMatrixAt(poles.count++,mat.makeTranslation(px,1.74,pz));
          sign(px,3.26,pz,a); sign(px,2.73,pz,b);
        }
      }
      offsets.needsUpdate = poles.instanceMatrix.needsUpdate = signs.instanceMatrix.needsUpdate = true;
    },
  };
}
