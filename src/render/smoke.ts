import * as T from 'three';

// Chimney smoke and factory steam. Each vent sends up a short loop of puffs that rise, grow, fade and lean downwind.
// Strength comes from the simulation (see town.ts residents): homes heat when someone is in and it is cold out;
// plants vent while people are working there. Clock is real seconds, so it keeps drifting while the sim is paused.
export interface Vent { x: number; y: number; z: number; place: number; plant: boolean }

const PUFFS = { home: 6, plant: 16 };

export function smoke(scene: T.Scene) {
  const uniforms = {
    clock: { value: 0 }, wind: { value: .3 }, pixels: { value: 1 }, light: { value: 1 },
    drift: { value: new T.Vector2(.93, .37).normalize() },
  };
  const material = new T.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false,
    vertexShader: `
      attribute vec4 puff;
      attribute float strength;
      uniform float clock, wind, pixels;
      uniform vec2 drift;
      varying float alpha, steam;
      void main() {
        bool plant=puff.y>.5;
        float age=fract(clock*(plant ? .1 : .15)+puff.x);
        vec3 p=position;
        // stronger wind flattens the plume and carries it further
        p.y+=age*(plant ? 22. : 7.)*(1.-wind*.5);
        p.xz+=drift*age*(2.+wind*14.)*(plant ? 1.7 : 1.);
        p.x+=sin(puff.z*40.+clock*.7+age*5.)*age*.9;
        p.z+=cos(puff.w*40.+clock*.6+age*4.)*age*.9;
        float radius=plant ? mix(1.3,6.,age) : mix(.5,2.6,age);
        alpha=strength*smoothstep(0.,.08,age)*pow(1.-age,plant ? 2. : 1.3)*(plant ? .6 : .62);
        steam=puff.y;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        gl_PointSize=strength>0. ? radius*2.*pixels : 0.;
      }
    `,
    fragmentShader: `
      uniform float light;
      varying float alpha, steam;
      void main() {
        float a=alpha*(1.-smoothstep(.18,.5,length(gl_PointCoord-.5)));
        if(a<.01) discard;
        vec3 c=mix(vec3(.55,.56,.6),vec3(.96,.97,.98),steam)*mix(.3,1.,light);
        gl_FragColor=vec4(c,a);
        #include <colorspace_fragment>
      }
    `,
  });
  let points: T.Points | undefined;
  let strength = new T.BufferAttribute(new Float32Array(0), 1);
  let first: number[] = [];                     // first point index of each vent
  const vents: Vent[] = [];
  let built = 0;
  let level = (_: Vent) => 0;
  function apply() {
    const values = strength.array as Float32Array;
    vents.forEach((v, k) => values.fill(level(v), first[k], first[k] + (v.plant ? PUFFS.plant : PUFFS.home)));
    strength.needsUpdate = true;
  }

  function rebuild() {
    if (built === vents.length) return;
    built = vents.length;
    const count = vents.reduce((n, v) => n + (v.plant ? PUFFS.plant : PUFFS.home), 0);
    const position = new Float32Array(count * 3), puff = new Float32Array(count * 4);
    first = [];
    let i = 0;
    for (const v of vents) {
      first.push(i);
      const n = v.plant ? PUFFS.plant : PUFFS.home, phase = (v.place * 0.618034) % 1;
      for (let j = 0; j < n; j++, i++) {
        position.set([v.x, v.y, v.z], i * 3);
        const h = ((i * 2654435761) >>> 0) / 4294967296;
        puff.set([(phase + j / n) % 1, v.plant ? 1 : 0, h, (h * 7.13) % 1], i * 4);
      }
    }
    strength = new T.BufferAttribute(new Float32Array(count), 1);
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(position, 3));
    geometry.setAttribute('puff', new T.BufferAttribute(puff, 4));
    geometry.setAttribute('strength', strength);
    if (points) { scene.remove(points); points.geometry.dispose(); }
    points = new T.Points(geometry, material);
    points.frustumCulled = false;
    scene.add(points);
    apply();
  }

  return {
    vents,
    rebuild,
    /** Sets each vent's output from 0 (off) to 1. */
    update(output: (v: Vent) => number) { level = output; apply(); },
    frame(dt: number, wind: number, pixels: number, light: number) {
      uniforms.clock.value = (uniforms.clock.value + dt) % 1e4;
      uniforms.wind.value = wind;
      uniforms.pixels.value = pixels;
      uniforms.light.value = light;
      if (points) points.visible = pixels > 1;    // sub-pixel puffs at the county view are just noise
    },
  };
}
