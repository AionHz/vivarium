/// <reference types="vite/client" />
import './style.css';
import { createWorld, fork, step } from './sim/world.ts';
import { SCENARIOS } from './scenarios.ts';
import { createScene } from './render/scene.ts';
import { overlay, type Playback } from './ui/overlay.ts';

const root=document.querySelector<HTMLElement>('#app')!;
const w=createWorld(20261218);
const play:Playback={speed:1,last:1,rate:1,shadow:null,runs:[],schedule:SCENARIOS,compareAt:-1};
const view=createScene(root,w,s=>ui.select(s,true));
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
