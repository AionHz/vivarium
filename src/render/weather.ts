import * as T from 'three';
import type { Weather } from '../sim/types.ts';

export function precipitation(scene:T.Scene) {
  const capacity=5400;
  const uniforms={
    center:{value:new T.Vector2()}, area:{value:1}, height:{value:1},
    clock:{value:0}, drift:{value:0}, pixelRatio:{value:1},
  };
  const flakeSeeds=new Float32Array(capacity*4), dropSeeds=new Float32Array(capacity*8);
  for (let i=0;i<capacity;i++) {
    const x=Math.random(), y=Math.random(), z=Math.random();
    flakeSeeds.set([x,y,z,i%2],i*4);
    dropSeeds.set([x,y,z,0,x,y,z,1],i*8);
  }
  function geometry(seeds:Float32Array) {
    const result=new T.BufferGeometry();
    result.setAttribute('seed',new T.BufferAttribute(seeds,4));
    // Positions set the draw count. The shader wraps the seed volume around the camera.
    result.setAttribute('position',new T.BufferAttribute(new Float32Array(seeds.length/4*3),3));
    return result;
  }
  const snow=geometry(flakeSeeds), rain=geometry(dropSeeds);
  const weatherVertex=`
    attribute vec4 seed;
    uniform vec2 center;
    uniform float area,height,clock,drift,pixelRatio;
    vec3 fall(float speed,float wind) {
      vec2 offset=vec2(drift*wind,drift*wind*.32);
      vec2 xz=center+(fract(vec2(seed.x,seed.z)+(offset-center)/area)-.5)*area;
      return vec3(xz.x,fract(seed.y-clock*speed/height)*height,xz.y);
    }
  `;
  const flakes=new T.Points(snow,new T.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,
    vertexShader:weatherVertex+`
      varying float layer, phase;
      void main() {
        layer=seed.w;
        vec3 p=fall(mix(1.65,3.2,layer),mix(.6,1.,layer));
        phase=p.y/height;
        p.x+=sin(seed.y*61.+clock*(1.+layer))*mix(.42,1.05,layer);
        p.z+=cos(seed.x*46.+clock*.9)*.62;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        gl_PointSize=pixelRatio*mix(1.65,3.7,layer)*mix(.7,1.25,seed.z);
      }
    `,
    fragmentShader:`
      varying float layer,phase;
      void main() {
        float flake=1.-smoothstep(.05,.5,length(gl_PointCoord-.5));
        float fade=smoothstep(0.,.055,phase)*(1.-smoothstep(.92,1.,phase));
        gl_FragColor=vec4(.76,.88,1.,flake*fade*mix(.44,.76,layer));
        #include <colorspace_fragment>
      }
    `,
  }));
  const drops=new T.LineSegments(rain,new T.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,
    vertexShader:weatherVertex+`
      void main() {
        vec3 p=fall(21.,.86)+seed.w*vec3(.45,-1.6,.13);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }
    `,
    fragmentShader:'void main(){ gl_FragColor=vec4(.64,.77,.9,.42); }',
  }));
  flakes.frustumCulled=drops.frustumCulled=false;
  scene.add(flakes,drops);
  let snowCount=-1,rainCount=-1;
  return (weather:Weather,dt:number,target:T.Vector3,span:number,dpr:number) => {
    uniforms.clock.value+=dt;
    uniforms.drift.value+=weather.wind*dt*4;
    uniforms.center.value.set(target.x,target.z);
    uniforms.area.value=span*1.55;
    uniforms.height.value=Math.min(94,span*.38);
    uniforms.pixelRatio.value=dpr;
    const n=Math.floor(capacity*weather.snow), m=Math.floor(capacity*weather.rain);
    if (snowCount!==n) {
      snowCount=n;
      flakes.visible=n>capacity*.04;
      snow.setDrawRange(0,n);
    }
    if (rainCount!==m) {
      rainCount=m;
      drops.visible=m>capacity*.05;
      rain.setDrawRange(0,2*m);
    }
  };
}
