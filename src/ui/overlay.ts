import type { WorldState } from '../sim/types.ts';
import { fmtDate, fmtTime, sun } from '../sim/calendar.ts';
import type { View } from '../render/scene.ts';
import type { Mode, Selection } from '../render/actors.ts';
import { svg, button, escape } from './icons.ts';
import { inspectPlace, pulse, feed, cohortLegend } from './panels.ts';
import { personPanel } from './person.ts';
import { COHORTS } from '../sim/insight.ts';
import { timeline, type Entry, type Run } from './timeline.ts';

const modes:Mode[]=['activity','mood','group','topic'];
const speeds=[1,10,60,300];
export interface Playback { speed:number; last:number; rate:number; runs:Run[]; schedule:readonly Entry[]; shadow:WorldState|null; compareAt:number }
export function overlay(root:HTMLElement,w:WorldState,view:View,play:Playback) {
  const panel=(name:string,icon:'feed'|'activity',extra='')=>`<section class="glass dock" id="${name}"><button class="panel-title" data-action="${name}" aria-label="${name}" title="${name}">${svg(icon)}<span>${name}</span><small></small>${svg('down')}</button>${extra}<div class="rows"></div></section>`;
  const split=`<div class="cohort">${svg('group')}<select aria-label="Compare two groups"><option value="">None</option>${COHORTS.map(c=>`<option value="${c.key}">${escape(c.labels.join(' · '))}</option>`).join('')}</select><span class="legend"></span></div>`;
  root.insertAdjacentHTML('beforeend',`
    <div class="top"><div id="brand" class="glass"><span class="mark">${svg('logo')}</span><div><strong>Vivarium</strong><small>${escape(w.cityName)}</small></div>
      <button data-action="resident" title="Inspect a resident" aria-label="Inspect a resident">${svg('group')}<span></span></button></div>
    <div class="glass" id="clock">
      <div class="date"><strong></strong><small></small></div><div id="weather"></div><div class="pace">
      ${button('pause','pause','Pause · Space')}${speeds.map((n,i)=>`<button data-speed="${n}" title="${n} min / second">${i===0?svg('play'):i===3?svg('fast'):''}${n}×</button>`).join('')}</div></div>
    <div class="readouts"><aside id="rate" hidden></aside><div class="glass" id="timeline" hidden></div></div>
    <div class="glass" id="modes">${modes.map((m,i)=>button(m,m,['Activity','Mood · red to green','Group','Topic · green adopted, gold aware, gray unaware'][i])).join('')}<select aria-label="Topic" hidden></select></div></div>
    <div class="glass" id="navigation">${button('plus','plus','Zoom in')}${button('minus','minus','Zoom out')}${button('fit','fit','City overview')}</div>
    <section class="glass" id="inspector" hidden></section>
    ${panel('feed','feed')}${panel('pulse','activity',split)}`);
  const find=<E extends HTMLElement=HTMLElement>(selector:string)=>root.querySelector<E>(selector)!;
  const inspector=find('#inspector'), topics=find<HTMLSelectElement>('#modes select'), rate=find('#rate');
  const state=view.state, phone=matchMedia('(max-width: 760px)');
  const feedPanel=find('#feed'), pulsePanel=find('#pulse'), pause=find('button[data-action=pause]');
  function collapse(el:HTMLElement,closed:boolean) {
    el.classList.toggle('collapsed',closed);
    el.querySelector('button')!.setAttribute('aria-expanded',String(!closed));
  }
  function layout() {
    collapse(feedPanel,phone.matches); collapse(pulsePanel,phone.matches || !!state.selected);
  }
  layout(); phone.addEventListener('change',layout);
  const person=personPanel(inspector), cohortSelect=find<HTMLSelectElement>('#pulse select');
  let prevInspector='', shown='', restorePulse=false, cohort='', nextInspector=0;
  function drawInspector() {
    const s=state.selected;
    if (!s) return;
    const key=s.kind+s.id;
    if (s.kind==='place') {
      const html=inspectPlace(w,s.id);
      if (html!==prevInspector || shown!==key) { inspector.innerHTML=html; prevInspector=html; }
    } else {
      if (shown!==key) person.mount(phone.matches);
      person.update(w,w.people[s.id],state.follow);
    }
    shown=key;
  }
  inspector.addEventListener('click',e=>{ if (person.toggle(e)) drawInspector(); });
  cohortSelect.onchange=()=>{
    cohort=cohortSelect.value;
    find('#pulse .legend').innerHTML=cohortLegend(cohort);
    lastSample=undefined;
  };
  function select(s:Selection,jump=false) {
    if (s && !(s.kind==='person' ? w.people[s.id] : w.places[s.id])) return;
    if (s && !state.selected) restorePulse=!pulsePanel.classList.contains('collapsed');
    if (s) {
      collapse(pulsePanel,true);
      if (phone.matches) collapse(feedPanel,true);
    } else if (state.selected && restorePulse && !phone.matches) collapse(pulsePanel,false);
    state.selected=s; state.follow=false; shown='';
    inspector.hidden=!s;
    view.frameSelection();
    if (s && jump) view.focus(s);
    inspector.scrollTop=0;
    drawInspector();
  }
  function setSpeed(speed:number) {
    play.speed=speed; play.rate=speed; rate.hidden=true;
    if (speed) play.last=speed;
    pause.title=(speed?'Pause':'Resume')+' · Space';
    pause.innerHTML=svg(speed ? 'pause' : 'play');
    pause.setAttribute('aria-label',pause.title);
    pause.setAttribute('aria-pressed',String(!speed));
    for (const b of root.querySelectorAll<HTMLElement>('[data-speed]')) b.setAttribute('aria-pressed',String(Number(b.dataset.speed)===speed));
  }
  function chooseMode(mode:Mode) {
    state.mode=mode;
    topics.hidden=mode!=='topic';
    for (const b of root.querySelectorAll<HTMLElement>('#modes button')) b.setAttribute('aria-pressed',String(b.dataset.action===mode));
  }
  topics.onchange=()=>{ state.topic=Number(topics.value); };
  chooseMode('activity'); setSpeed(play.speed);
  root.addEventListener('click',e=>{
    const b=(e.target as Element).closest('button');
    if (!b) return;
    const {action,speed,person,place}=b.dataset;
    if (speed) setSpeed(Number(speed));
    if (person) select({kind:'person',id:Number(person)},true);
    if (place) select({kind:'place',id:Number(place)},true);
    if (modes.includes(action as Mode)) chooseMode(action as Mode);
    switch(action) {
      case 'pause': setSpeed(play.speed ? 0 : play.last); break;
      case 'close': select(null); break;
      case 'resident': {
        const start=Math.floor(Math.random()*w.people.length);
        const p=w.people[start]?.alive ? w.people[start] : w.people.find(x=>x.alive);
        if (p) select({kind:'person',id:p.id},true);
        break;
      }
      case 'follow':
        state.follow=!state.follow;
        if (state.follow && state.selected) view.focus(state.selected);
        drawInspector(); break;
      case 'fit': select(null); view.overview(); break;
      case 'plus': view.zoom(1.55); break;
      case 'minus': view.zoom(1/1.55); break;
      case 'feed': case 'pulse': {
        const el=action==='feed' ? feedPanel : pulsePanel;
        const opening=el.classList.contains('collapsed');
        if (opening && (action==='pulse' || phone.matches)) select(null);
        if (opening && phone.matches) collapse(el===feedPanel ? pulsePanel : feedPanel,true);
        collapse(el,!opening); break;
      }
    }
  });
  window.addEventListener('keydown',e=>{
    if (e.repeat) return;
    if (e.code==='Space' && !(e.target instanceof HTMLElement &&
      e.target.closest('button, select, summary, input, textarea, [contenteditable]'))) {
      e.preventDefault(); setSpeed(play.speed ? 0 : play.last);
    }
    if (e.key==='Escape') select(null);
  });
  let lastFeed:unknown, lastSample:unknown, lastRuns=-1, lastTopic=-1, lastCount=-1, lastTime=-1, next=0;
  function refresh(now:number) {
    if (now<next && lastRuns===play.runs.length) return;
    next=now+125;
    rate.hidden=!play.speed || play.rate>=play.speed*.89;
    if (!rate.hidden) rate.textContent=play.rate.toFixed(play.rate<10 ? 1 : 0)+'× actual';
    if (lastCount!==w.people.length) {
      find('#brand button span').textContent=w.people.length.toLocaleString('en-US');
      lastCount=w.people.length;
    }
    if (lastTopic!==w.topics.length) {
      topics.innerHTML=w.topics.map(tp=>`<option value="${tp.id}">${escape(tp.name)}</option>`).join('');
      topics.value=String(state.topic);
      find<HTMLButtonElement>('[data-action=topic]').disabled=!w.topics.length;
      lastTopic=w.topics.length;
    }
    if (lastTime!==w.t || lastRuns!==play.runs.length) {
      const ww=w.weather,c=Math.round(ww.tempC);
      const icon=ww.storm || ww.snow>.05 ? 'snow' : ww.rain>.05 ? 'rain' : ww.cloud>.65 ? 'cloud' : sun(w.t).elev<0 ? 'moon' : 'sun';
      find('.date strong').textContent=fmtTime(w.t);
      find('.date small').textContent=fmtDate(w.t);
      find('#weather').innerHTML=svg(icon)+`<div>${c}°C<small>${Math.round(ww.tempC*1.8+32)}°F</small></div>`;
      timeline(find('#timeline'),w.t,play.runs,play.schedule);
      lastTime=w.t;
    }
    if (now>=nextInspector) { // at most 4 inspector updates per second; sections only touch the DOM when they changed
      drawInspector(); nextInspector=now+250;
    }
    if (lastFeed!==w.feed.at(-1) || !find('#feed .rows').childElementCount) {
      find('#feed .rows').innerHTML=feed(w.feed);
      lastFeed=w.feed.at(-1);
    }
    if (lastSample!==w.samples.at(-1) || lastRuns!==play.runs.length) {
      find('#pulse .rows').innerHTML=pulse(w,play.shadow,play.runs,play.compareAt,cohort);
      const span=w.samples.length>1 ? Math.round((w.samples.at(-1)!.t-w.samples[Math.max(0,w.samples.length-145)].t)/60) : 0;
      find('#pulse small').textContent=span ? span+'h' : '';
      pulsePanel.title=play.shadow ? 'Solid · with scenario / dashed · without' : 'Population trends';
      lastSample=w.samples.at(-1); lastRuns=play.runs.length;
    }
  }
  refresh(0);
  return {select,refresh};
}
