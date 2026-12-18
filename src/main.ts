/// <reference types="vite/client" />
import './style.css';
import { createWorld, fork, step } from './sim/world.ts';
import { SCENARIOS } from './scenarios.ts';
import { createScene } from './render/scene.ts';
import { overlay, type Playback } from './ui/overlay.ts';
import type { MapData } from './sim/city.ts';
import type { CityMap } from './render/city.ts';

// Region: ?region=manhattan in the URL, else the last one picked, else the small town.
const REGIONS={millbrook:'Millbrook (fictional town)',manhattan:'Manhattan, New York'} as const;
type Region=keyof typeof REGIONS;
const stored=(()=>{ try { return localStorage.getItem('vivarium.region'); } catch { return null; } })();
const asked=new URLSearchParams(location.search).get('region') ?? stored;
const region:Region=asked && asked in REGIONS ? asked as Region : 'millbrook';
const root=document.querySelector<HTMLElement>('#app')!;
let sim:MapData|undefined, drawn:CityMap|undefined;
if (region==='manhattan') {
  const note=document.createElement('div');
  note.className='glass loading'; note.textContent='Loading Manhattan · 79,000 buildings from OpenStreetMap…';
  root.append(note);
  try {
    [sim,drawn]=await Promise.all([
      import('./sim/maps/manhattan.json').then(m=>m.default as unknown as MapData),
      fetch(import.meta.env.BASE_URL+'maps/manhattan/city.json').then(r=>{ if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<CityMap>; }),
    ]);
  } catch (e) {
    // a failed download mustn't strand the page on the loading note, or on every later visit: fall back to Millbrook
    console.error('Manhattan failed to load', e);
    sim=drawn=undefined;
    try { localStorage.setItem('vivarium.region','millbrook'); } catch { /* storage blocked */ }
    note.textContent='Couldn’t load Manhattan, so this is Millbrook. Pick Manhattan again to retry.';
    setTimeout(()=>note.remove(),6000);
  }
  await new Promise(r=>requestAnimationFrame(r));
  if (sim) note.remove();
}
if (sim) {
  const credit=document.createElement('div');
  credit.className='attribution';
  credit.innerHTML='Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors (ODbL) · NYC DCP';
  root.append(credit);
}
const w=createWorld(20261218,6000,sim);
const play:Playback={speed:1,last:1,rate:1,shadow:null,runs:[],schedule:SCENARIOS,compareAt:-1};
const view=createScene(root,w,s=>ui.select(s,true),drawn);
const ui=overlay(root,w,view,play);
const fired=new Set<number>();
function scenarios() {
  for (let i=0;i<SCENARIOS.length;i++) {
    const s=SCENARIOS[i];
    if (s.at>w.t || fired.has(i)) continue;
    if (s.compare!==false) { play.shadow=fork(w); play.compareAt=w.t; }
    s.run(w);
    fired.add(i); play.runs.push({index:i,at:w.t,name:s.name,icon:s.icon});
    view.sync();
  }
}
scenarios();
let last=performance.now(), pending=0, elapsed=0, advanced=0, rateStart=0, speed=play.speed;
document.addEventListener('visibilitychange',()=>{ last=performance.now(); });
function frame(now:number) {
  const realSeconds=Math.max(0,(now-last)/1000);
  const dt=Math.min(.25,realSeconds);
  last=now;
  if (speed!==play.speed) { speed=play.speed; elapsed=advanced=0; rateStart=pending; }
  elapsed+=realSeconds;
  pending+=(speed<=1/6 ? realSeconds : dt)*speed;
  const deadline=performance.now()+10;
  while (pending>=1) {
    view.beforeStep();
    step(w);
    if (play.shadow) step(play.shadow);
    scenarios();
    advanced++; pending--;
    if (performance.now()>=deadline) { pending%=1; break; }
  }
  if (elapsed>=2) {
    play.rate=(advanced+pending-rateStart)/elapsed;
    elapsed=advanced=0;
    rateStart=pending;
  }
  ui.moveCamera(dt);
  view.draw(pending,speed ? dt : 0);
  ui.refresh(now,w.t+pending);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
