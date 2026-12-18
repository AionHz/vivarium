import * as T from 'three';
import { DAY, dateOf, dayIndex, dow, isClosedHoliday, isDark } from '../sim/calendar.ts';
import { LANE } from '../sim/data.ts';
import { NX, NZ, ROAD_HALF, nodeId } from '../sim/town.ts';
import type { Place, PlaceKind, Vec2, WorldState } from '../sim/types.ts';
import { Crowd, followPolyline, vehiclePaint } from './actors.ts';
import { aircraftGeometry, boatGeometry, truckGeometry, type AircraftKind } from './assets.ts';

const deliveryOdds:Partial<Record<PlaceKind,number>>={
  grocery:.88, shop:.32, hardware:.48, restaurant:.62, diner:.54, cafe:.49,
};

function sample(seed:number,day:number,stream:number,slot:number,field=0) {
  let h=seed ^ Math.imul(day+1,0x9e3779b1) ^ Math.imul(stream,0x85ebca77) ^
    Math.imul(slot+1,0xc2b2ae3d) ^ Math.imul(field+1,0x27d4eb2f);
  h=Math.imul(h^(h>>>16),0x7feb352d);
  h=Math.imul(h^(h>>>15),0x846ca68b);
  return ((h^(h>>>16))>>>0)/2**32;
}

const distance=(a:Vec2,b:Vec2)=>Math.hypot(b.x-a.x,b.z-a.z);
const lerp=T.MathUtils.lerp;
const mix=(a:Vec2,b:Vec2,t:number)=>({x:lerp(a.x,b.x,t),z:lerp(a.z,b.z,t)});
type Pose=Vec2 & {heading:number};
type Leg={coords:number[]; start:number; end:number; length:number; ease:-1|0|1};
type Drive={legs:Leg[]; minutes:number};
type DeliveryDrive={approach:Drive; leave:Drive; stop:Pose};
type RoadPoint=Vec2 & {speed:number; ease?:-1|1};

function drive(points:RoadPoint[]):Drive {
  const legs:Leg[]=[];
  let minutes=0;
  for(let i=1;i<points.length;i++) {
    const a=points[i-1], b=points[i], length=distance(a,b);
    if(length<.001) continue;
    const end=minutes+length/Math.min(a.speed,b.speed);
    legs.push({coords:[a.x,a.z,b.x,b.z],start:minutes,end,length,ease:b.ease ?? 0});
    minutes=end;
  }
  return {legs,minutes};
}

function drivePose(route:Drive,t:number,pose:Pose) {
  let lo=0, hi=route.legs.length-1;
  while(lo<hi) {
    const mid=(lo+hi)>>>1;
    if(t<route.legs[mid].end) hi=mid;
    else lo=mid+1;
  }
  const leg=route.legs[lo], u=T.MathUtils.clamp((t-leg.start)/(leg.end-leg.start),0,1);
  const progress=leg.ease===1 ? u*u : leg.ease===-1 ? u*(2-u) : u;
  followPolyline(leg.coords,leg.length*progress,pose);
}

function lanePoints(nodes:Vec2[],speed:number,radius:number):RoadPoint[] {
  const normal=(a:Vec2,b:Vec2)=>{
    const len=distance(a,b);
    return {x:(a.z-b.z)/len,z:(b.x-a.x)/len};
  };
  const side=(p:Vec2,n:Vec2)=>({x:p.x+n.x*LANE,z:p.z+n.z*LANE});
  const first=side(nodes[0],normal(nodes[0],nodes[1]));
  const out:RoadPoint[]=[{...first,speed}];
  for(let i=1;i<nodes.length-1;i++) {
    const a=nodes[i-1], b=nodes[i], c=nodes[i+1], n=normal(a,b), m=normal(b,c);
    if(n.x===m.x && n.z===m.z) {
      out.push({...side(b,n),speed});
      continue;
    }
    const corner=side(side(b,n),m);
    const cut=Math.min(radius,distance(a,b)*.38,distance(b,c)*.38);
    const entry={x:corner.x-n.z*cut,z:corner.z+n.x*cut};
    const exit={x:corner.x+m.z*cut,z:corner.z-m.x*cut};
    const turnSpeed=radius>6 ? 245 : 210;
    out.push({...mix(entry,corner,-.8),speed:speed*.74},{...entry,speed:turnSpeed});
    for(let j=1;j<=8;j++) {
      const u=j/8;
      out.push({...mix(mix(entry,corner,u),mix(corner,exit,u),u),speed:turnSpeed});
    }
    out.push({...mix(exit,corner,-.8),speed:speed*.74});
  }
  out.push({...side(nodes.at(-1)!,normal(nodes.at(-2)!,nodes.at(-1)!)),speed});
  return out;
}

function roadNetwork(w:WorldState) {
  const n=w.nodes.length, county=n-1;
  const gates=[county,nodeId(NX,6),...[0,6,16,NX].flatMap(i=>[nodeId(i,0),nodeId(i,NZ)])];
  function chain(from:number,to:number) {
    const points=[w.nodes[from]];
    while(from!==to) {
      from=w.next[from*n+to];
      points.push(w.nodes[from]);
    }
    return points;
  }
  function path(stops:number[]) {
    const points=[w.nodes[stops[0]]];
    for(let i=1;i<stops.length;i++) points.push(...chain(stops[i-1],stops[i]).slice(1));
    return points;
  }
  const freightStops=[
    [county,nodeId(NX,6)],
    ...[0,6,16,NX].map(i=>[nodeId(i,0),nodeId(i,NZ)]),
    [county,nodeId(6,6),nodeId(6,NZ)],
    [county,nodeId(16,6),nodeId(16,0)],
    [nodeId(6,0),nodeId(6,6),nodeId(NX,6)],
  ];
  const freight=freightStops.map(stops=>{
    const nodes=path(stops);
    return [drive(lanePoints(nodes,735,8)),drive(lanePoints(nodes.slice().reverse(),735,8))];
  });

  function nearest(node:number,other:number) {
    // Enter and leave the block in the direction of traffic on the venue's side.
    // A gate whose shortest path doubles back through the delivery block is excluded.
    const len=distance(w.nodes[node],w.nodes[other]);
    let best=Infinity, gate=node;
    for(const id of gates) {
      const d=w.dist[id*n+node];
      if(d<best && d<w.dist[id*n+other]+len-.01) { best=d; gate=id; }
    }
    return gate;
  }
  function delivery(place:Place):DeliveryDrive {
    const road=w.roads[place.seg], side=Math.sign(place.door.z-place.roadPt.z);
    const [entry,exit]=side===Math.sign(w.nodes[road.b].x-w.nodes[road.a].x) ? [road.a,road.b] : [road.b,road.a];
    const low=Math.min(w.nodes[entry].x,w.nodes[exit].x), high=Math.max(w.nodes[entry].x,w.nodes[exit].x);
    const pull=12, z=place.roadPt.z;
    // Shop awnings project into the frontage, especially at the hardware store.
    const curb=place.kind==='hardware' ? 5.12 : 5.63;
    // The render town places one streetlight on each side of this road segment.
    const pole=low+(side>0 ? 16 : 62);
    let x=T.MathUtils.clamp(place.roadPt.x,low+pull+5,high-pull-5);
    if(Math.abs(x-pole)<14) {
      const before=pole-14, after=pole+14;
      x=before<low+pull+5 || (after<=high-pull-5 && x>=pole) ? after : before;
    }
    const approach=lanePoints([...chain(nearest(entry,exit),entry),{x:x-side*pull,z}],565,5);
    const leave=lanePoints([{x:x+side*pull,z},...chain(exit,nearest(exit,entry))],565,5);
    // Pull parallel to the facade, close to the receiving door.
    const pullIn:RoadPoint[]=[], pullOut:RoadPoint[]=[];
    for(let j=0;j<=8;j++) {
      const u=j/8, shift=u*u*(3-2*u);
      pullIn.push({x:x-side*pull*(1-u),z:z+side*lerp(LANE,curb,shift),
        speed:lerp(255,64,u),ease:j===8 ? -1 : undefined});
      pullOut.push({x:x+side*pull*u,z:z+side*lerp(curb,LANE,shift),
        speed:lerp(64,255,u),ease:j===1 ? 1 : undefined});
    }
    return {approach:drive([...approach,...pullIn]),leave:drive([...pullOut,...leave]),
      stop:{x,z:z+side*curb,heading:side*Math.PI/2}};
  }
  return {delivery,freight};
}

type Freight={kind:'semi'; start:number; end:number; route:Drive};
type Delivery={kind:'delivery'; start:number; end:number; arrived:number; depart:number;
  place:Place; trip:DeliveryDrive};
type Flight={kind:AircraftKind; start:number; end:number; heading:number; altitude:number; offset:number; speed:number};
type Boat={kind:'boat'; start:number; end:number; x:number; z:number; speed:number};
type Trip=Freight|Delivery|Flight|Boat;

function airplanePaint(night:{value:number}) {
  const paint=vehiclePaint(), lightShader=paint.onBeforeCompile;
  paint.fog=false;
  paint.onBeforeCompile=(shader,renderer)=>{
    lightShader(shader,renderer);
    shader.uniforms.trafficNight=night;
    shader.fragmentShader='uniform float trafficNight;\n'+shader.fragmentShader.replace('#include <emissivemap_fragment>',`
      #include <emissivemap_fragment>
      bool lens = dot(vLamp,vec3(1.)) > 0.;
      if ((trafficNight > .5) != lens) discard;
    `);
  };
  return paint;
}

function riverPaint(bridges:number[]) {
  const paint=new T.MeshLambertMaterial({vertexColors:true});
  paint.onBeforeCompile=shader=>{
    shader.uniforms.bridgeRows={value:bridges};
    shader.vertexShader='varying float riverZ;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      riverZ=(modelMatrix * instanceMatrix * vec4(position,1.)).z;
    `);
    shader.fragmentShader=`varying float riverZ; uniform float bridgeRows[${bridges.length}];\n`+
      shader.fragmentShader.replace('#include <clipping_planes_fragment>',`
        #include <clipping_planes_fragment>
        for(int i=0;i<${bridges.length};i++) {
          if(abs(riverZ-bridgeRows[i])<${ROAD_HALF.toFixed(1)}) discard;
        }
      `);
  };
  return paint;
}

export function traffic(scene:T.Scene,w:WorldState) {
  const road=roadNetwork(w);
  const truckPaint=vehiclePaint(), night={value:0}, aircraftPaint=airplanePaint(night);
  aircraftPaint.emissiveIntensity=3;
  const bridgeRows=w.roads.filter(r=>r.bridge).map(r=>w.nodes[r.a].z);
  const batches={
    delivery:new Crowd(scene,truckGeometry(false),24,truckPaint),
    semi:new Crowd(scene,truckGeometry(true),6,truckPaint),
    jet:new Crowd(scene,aircraftGeometry('jet'),3,aircraftPaint),
    turboprop:new Crowd(scene,aircraftGeometry('turboprop'),3,aircraftPaint),
    cessna:new Crowd(scene,aircraftGeometry('cessna'),2,aircraftPaint),
    boat:new Crowd(scene,boatGeometry(),6,riverPaint(bridgeRows)),
  };
  const groups=Object.values(batches);
  for(const [kind,batch] of Object.entries(batches)) batch.mesh.name=kind;
  const truckHits: {name:string; detail:string}[][]=[[],[]];
  const truckBatches=[batches.delivery,batches.semi];
  // Three's raycaster bounds an InstancedMesh once. Use static town bounds so
  // the bounds still include trucks after their per-frame instance transforms move.
  const {minX,maxX,minZ,maxZ}=w.bounds;
  for(const {mesh} of truckBatches) {
    mesh.boundingSphere=new T.Sphere(new T.Vector3((minX+maxX)/2,0,(minZ+maxZ)/2),
      Math.hypot(maxX-minX,maxZ-minZ)/2+15);
  }
  const ray=new T.Raycaster(), hits:T.Intersection[]=[];
  const deliveryRoutes=new Map<Place,Delivery['trip']>();
  const span=Math.max(maxX-minX,maxZ-minZ);
  const flightHalf=span*.82;
  const river=w.river, riverCentre=(river.z0+river.z1)/2;
  const pose:Pose={x:0,z:0,heading:0};
  let days:Trip[][]=[], active:Trip[]=[], day=Infinity, tick=Infinity, dark=false, fair=false, vfr=false;

  function schedule(d:number):Trip[] {
    const dayStart=d*DAY, weekday=dow(dayStart)>0 && dow(dayStart)<6;
    const r=(stream:number,slot:number,field=0)=>sample(w.seed,d,stream,slot,field);
    const trips:Trip[]=[];
    if(!isClosedHoliday(dayStart)) for(const place of w.places) {
      const odds=deliveryOdds[place.kind];
      if(place.vacantLot || !odds || r(1,place.id)>odds*(weekday ? 1 : .34)) continue;
      let trip=deliveryRoutes.get(place);
      if(!trip) {
        trip=road.delivery(place);
        deliveryRoutes.set(place,trip);
      }
      const arrived=dayStart+246+r(1,place.id,1)*330;
      const depart=arrived+6+r(1,place.id,2)*(place.kind==='grocery' ? 14 : 7);
      trips.push({kind:'delivery',place,trip,arrived,depart,start:arrived-trip.approach.minutes,end:depart+trip.leave.minutes});
    }

    for(let hour=0;hour<24;hour++) {
      const perHour=hour>=6 && hour<22 ? 3 : 1;
      for(let slot=0;slot<perHour;slot++) {
        const key=hour*3+slot, window=60/perHour;
        const routes=road.freight;
        const corridor=r(2,key,1)<.57 ? 0 : 1+Math.floor(r(2,key,2)*(routes.length-1));
        const route=routes[corridor][r(2,key,3)<.5 ? 0 : 1];
        const start=dayStart+hour*60+slot*window+window*(.14+.72*r(2,key));
        trips.push({kind:'semi',start,end:start+route.minutes,route});
      }
    }

    function flight(kind:AircraftKind,slot:number,start:number) {
      const small=kind==='cessna';
      const heading=r(3,slot,3)<.5 ? .92 : 4.29;
      const speed=(kind==='jet' ? 7750 : small ? 3050 : 5740)*(.94+.12*r(3,slot,4));
      const altitude=small ? 480+r(3,slot,5)*190 : 760+r(3,slot,5)*370;
      const offset=(r(3,slot,6)-.5)*span*.13;
      trips.push({kind,start,end:start+2*flightHalf/speed,heading,altitude,offset,speed});
    }
    for(let hour=6;hour<23;hour++) {
      const count=1+Math.floor(r(3,hour*4)*3), window=60/count;
      for(let slot=0;slot<count;slot++) {
        const key=hour*4+slot, start=dayStart+hour*60+window*(slot+.14+.72*r(3,key,1));
        flight(r(3,key,2)<.66 ? 'jet' : 'turboprop',key,start);
      }
    }
    if(r(3,100)<.64) {
      const start=dayStart+10*60+r(3,100,1)*7*60;
      flight('cessna',100,start);
    }

    const month=dateOf(dayStart).getMonth();
    if(month>=3 && month<=9) {
      const count=weekday ? (r(4,0)<.37 ? 1 : 0) : 2+Math.floor(r(4,0)*3);
      const speedRange=weekday ? [215,390] : [190,410];
      const length=river.z1-river.z0+50;
      for(let i=0;i<count;i++) {
        const sign=r(4,i,1)<.5 ? 1 : -1;
        const speed=sign*lerp(speedRange[0],speedRange[1],r(4,i,2));
        const slot=weekday ? r(4,i,3) : (i+.12+.76*r(4,i,3))/count;
        const start=dayStart+60*(12+slot*5);
        const x=river.x-sign*river.w*(.11+.16*r(4,i,4));
        trips.push({kind:'boat',start,end:start+length/Math.abs(speed),x,z:riverCentre-sign*length/2,speed});
      }
    }
    return trips;
  }

  return {
    sync() {
      day=tick=Infinity;
      deliveryRoutes.clear();
    },
    headlights(darkness:number) { truckPaint.emissiveIntensity=darkness*2.4; },
    draw(alpha:number) {
      const t=w.t+alpha, currentDay=dayIndex(t);
      if(day!==currentDay) {
        days=[day===currentDay-1 ? days[1] : schedule(currentDay-1),schedule(currentDay)];
        day=currentDay;
        tick=Infinity;
      }
      if(tick!==w.t) {
        tick=w.t;
        active=days.flatMap(trips=>trips.filter(trip=>trip.start<w.t+1 && trip.end>w.t));
        const weather=w.weather;
        dark=isDark(w.t);
        night.value=dark ? 1 : 0;
        fair=!weather.storm && weather.rain<.08 && weather.snow<.03;
        vfr=fair && weather.cloud<.72;
      }
      for(const batch of groups) batch.mesh.count=0;
      for(const labels of truckHits) labels.length=0;
      for(const trip of active) {
        if(t<trip.start || t>=trip.end) continue;
        const elapsed=t-trip.start;
        switch(trip.kind) {
          case 'semi':
            drivePose(trip.route,elapsed,pose);
            batches.semi.put(pose.x,.091,pose.z,pose.heading,1);
            truckHits[1].push({name:'Freight truck',detail:'Passing through Millbrook'});
            break;
          case 'delivery': {
            const p=trip.place;
            if(p.builtT>trip.start || p.closedUntil>trip.arrived || p.vacantLot) break;
            const parked=t>=trip.arrived && t<trip.depart;
            if(parked) Object.assign(pose,trip.trip.stop);
            else if(t<trip.arrived) drivePose(trip.trip.approach,elapsed,pose);
            else drivePose(trip.trip.leave,t-trip.depart,pose);
            batches.delivery.put(pose.x,.091,pose.z,pose.heading,1);
            truckHits[0].push({name:'Delivery truck',detail:(parked ? 'Unloading at ' : t<trip.arrived ? 'On the way to ' : 'Leaving ')+p.name});
            break;
          }
          case 'boat': {
            if(!fair || dark || w.weather.tempC<12 || w.weather.cloud>.8 || w.weather.wind>.49) break;
            const z=trip.z+trip.speed*elapsed;
            batches.boat.put(trip.x,.031,z,trip.speed>0 ? 0 : Math.PI,1);
            break;
          }
          default: {
            if(trip.kind==='cessna' && (!vfr || dark)) break;
            const along=trip.speed*elapsed-flightHalf, s=Math.sin(trip.heading), c=Math.cos(trip.heading);
            batches[trip.kind].put(s*along+c*trip.offset,trip.altitude,c*along-s*trip.offset,trip.heading,1);
          }
        }
      }
      for(let i=0;i<groups.length;i++) groups[i].flush();
    },
    pick(from:T.Ray,maxDistance:number) {
      ray.ray.copy(from);
      ray.far=maxDistance;
      let best:{name:string; detail:string}|undefined;
      for(let i=0;i<truckBatches.length;i++) {
        const {mesh}=truckBatches[i];
        if(!mesh.count) continue;
        hits.length=0;
        ray.intersectObject(mesh,false,hits);
        const hit=hits[0];
        if(hit?.instanceId===undefined) continue;
        best=truckHits[i][hit.instanceId];
        ray.far=hit.distance;
      }
      return best;
    },
  };
}
