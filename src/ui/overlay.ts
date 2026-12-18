import type { Activity, WorldState } from '../sim/types.ts';
import { fmtDate, fmtTime, holiday, sun } from '../sim/calendar.ts';
import { ACTIVITY_COLOR } from '../sim/data.ts';
import { isVisible } from '../sim/world.ts';
import type { View } from '../render/scene.ts';
import { BOROUGHS, NYC_PEOPLE } from '../render/places.ts';
import type { Mode, Selection } from '../render/actors.ts';
import { activityLabel, svg, button, escape } from './icons.ts';
import { inspectPlace, pulse, feed, cohortLegend } from './panels.ts';
import { personPanel } from './person.ts';
import { COHORTS } from '../sim/insight.ts';
import { timeline, type Entry, type Run } from './timeline.ts';

const modes:Mode[]=['activity','mood','group','topic'];
const activityKeyNames:Partial<Record<Activity,string>>={home:'Home',school:'School',work:'Work',clinic:'Clinic'};
export const REAL_TIME=1/60;
const speeds=[
  [REAL_TIME,'Real time'],
  [1/6,'10× real time'],
  [1,'1 min / sec'],
  [10,'10 min / sec'],
  [60,'1 hour / sec'],
  [300,'5 hours / sec'],
] as const;
const keyRow=(label:string,color:number,count?:number)=>`<li><i style="--swatch:#${color.toString(16).padStart(6,'0')}"></i>
  <span>${escape(label)}</span>${count===undefined ? '' : `<b>${count}</b>`}</li>`;
export interface Playback { speed:number; last:number; rate:number; runs:Run[]; schedule:readonly Entry[]; shadow:WorldState|null; compareAt:number }
export function overlay(root:HTMLElement,w:WorldState,view:View,play:Playback) {
  const panel=(name:string,icon:'feed'|'activity',extra='')=>`<section class="glass dock" id="${name}"><button class="panel-title" data-action="${name}" aria-label="${name}" title="${name}">${svg(icon)}<span>${name}</span><small></small>${svg('down')}</button>${extra}<div class="rows"></div></section>`;
  const split=`<div class="cohort">${svg('group')}<select aria-label="Compare two groups"><option value="">None</option>${COHORTS.map(c=>`<option value="${c.key}">${escape(c.labels.join(' · '))}</option>`).join('')}</select><span class="legend"></span></div>`;
  root.insertAdjacentHTML('beforeend',`
    <div class="top"><div id="brand" class="glass"><span class="mark">${svg('logo')}</span><div><strong>Vivarium</strong><select class="region" aria-label="Region">${(['millbrook','manhattan'] as const).map(k=>`<option value="${k}"${w.region===k?' selected':''}>${k==='millbrook'?'Millbrook':'Manhattan, NY'}</option>`).join('')}</select></div>
      <button data-action="resident" title="Inspect a resident" aria-label="Inspect a resident">${svg('group')}<span></span></button></div>
    <div class="glass" id="clock">
      <div class="date"><strong></strong><small></small><small class="holiday" hidden></small></div><div id="weather"></div><div class="pace">
      ${button('pause','pause','Pause · Space')}<select aria-label="Playback speed">${speeds.map(([n,label])=>`<option value="${n}">${label}</option>`).join('')}</select></div></div>
    <div class="readouts"><aside id="rate" hidden></aside><div class="glass" id="timeline" hidden></div></div>
    <div class="lenses">
      <div class="glass" id="modes">${modes.map((m,i)=>button(m,m,['Activity','Mood','Group','Topic'][i])).join('')}<select aria-label="Topic" hidden></select></div>
      <details class="glass" id="map-key"><summary><span>Activity key</span>${svg('down')}</summary><ul></ul></details>
    </div></div>
    <button class="glass" id="following" data-action="stop-follow" aria-keyshortcuts="Escape" hidden>
      ${svg('follow')}<span></span>${svg('close')}</button>
    <div class="glass" id="navigation">${button('plus','plus','Zoom in')}${button('minus','minus','Zoom out')}${button('walk','walk','Walk around (first person)')}${button('fit','fit','City overview')}</div>
    <div class="glass" id="drops" role="menu" aria-label="Where to walk" hidden><strong>Walk around</strong>
      <button role="menuitem" data-action="drop" data-drop="-1"><b>Right here</b><span>Where the map is centred</span></button>
      ${view.drops.map((d,i)=>`<button role="menuitem" data-action="drop" data-drop="${i}"><b>${escape(d.name)}</b><span>${escape(d.hint)}</span></button>`).join('')}</div>
    <section class="glass" id="inspector" hidden></section>
    ${panel('feed','feed')}${panel('pulse','activity',split)}`);
  const find=<E extends HTMLElement=HTMLElement>(selector:string)=>root.querySelector<E>(selector)!;
  const inspector=find('#inspector'), topics=find<HTMLSelectElement>('#modes select'), rate=find('#rate');
  const speedSelect=find<HTMLSelectElement>('.pace select'), followChip=find<HTMLButtonElement>('#following');
  const key=find<HTMLDetailsElement>('#map-key'), keyList=find('#map-key ul');
  const state=view.state, phone=matchMedia('(max-width: 760px)');
  const drops=find('#drops'), walkButton=find<HTMLButtonElement>('[data-action="walk"]');
  walkButton.setAttribute('aria-haspopup','menu');
  const dropMenu=(open:boolean)=>{
    drops.hidden=!open; walkButton.setAttribute('aria-expanded',String(open));
    if (open) drops.querySelector<HTMLButtonElement>('button')?.focus();
  };
  document.addEventListener('pointerdown',e=>{
    if (!drops.hidden && !(e.target as Element).closest('#drops,[data-action="walk"]')) dropMenu(false);
  });
  const feedPanel=find('#feed'), pulsePanel=find('#pulse'), pause=find('button[data-action=pause]');
  function collapse(el:HTMLElement,closed:boolean) {
    el.classList.toggle('collapsed',closed);
    el.querySelector('button')!.setAttribute('aria-expanded',String(!closed));
  }
  function layout() {
    collapse(feedPanel,phone.matches || !w.feed.length); collapse(pulsePanel,phone.matches || !!state.selected);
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
  function select(s:Selection,jump=false,follow=jump) {
    if (s && !(s.kind==='person' ? w.people[s.id] : w.places[s.id])) return;
    if (s && !state.selected) restorePulse=!pulsePanel.classList.contains('collapsed');
    if (s) {
      collapse(pulsePanel,true);
      if (phone.matches) collapse(feedPanel,true);
    } else if (state.selected && restorePulse && !phone.matches) collapse(pulsePanel,false);
    state.selected=s; state.follow=s?.kind==='person' && follow; shown='';
    inspector.hidden=!s;
    view.frameSelection();
    if (s && jump) view.focus(s);
    inspector.scrollTop=0;
    drawInspector(); updateFollow();
  }
  function updateFollow() {
    const p=state.follow && state.selected?.kind==='person' ? w.people[state.selected.id] : null;
    if (!p) {
      followChip.hidden=true;
      return;
    }
    const label=`Following ${p.first} ${p.last}`;
    followChip.hidden=false;
    const text=followChip.querySelector('span')!;
    if (text.textContent!==label) {
      text.textContent=label;
      followChip.setAttribute('aria-label',label+'. Stop following');
    }
  }
  function toggleFollow(active=!state.follow) {
    if (state.selected?.kind!=='person') return;
    state.follow=active;
    if (active) view.focus(state.selected);
    drawInspector(); updateFollow();
  }
  function setSpeed(speed:number) {
    play.speed=speed; play.rate=speed; rate.hidden=true;
    if (speed) play.last=speed;
    speedSelect.value=String(play.last);
    pause.title=(speed?'Pause':'Resume')+' · Space';
    pause.innerHTML=svg(speed ? 'pause' : 'play');
    pause.setAttribute('aria-label',pause.title);
    pause.setAttribute('aria-pressed',String(!speed));
  }
  speedSelect.onchange=()=>setSpeed(Number(speedSelect.value));
  let lastKey='';
  function drawKey() {
    if (!key.open) return;
    let rows:string;
    if (state.mode==='activity') {
      const counts=new Map<Activity,number>();
      for (const p of w.people) if (isVisible(w,p) && !(p.mode==='travel' && p.driving && p.caregiver>=0)) {
        counts.set(p.activity,(counts.get(p.activity)??0)+1);
      }
      rows=[...counts].sort((a,b)=>b[1]-a[1]).map(([a,n])=>keyRow(activityKeyNames[a]??activityLabel(a),ACTIVITY_COLOR[a],n)).join('')
        || '<li>No activity outside</li>';
    } else if (state.mode==='mood') {
      rows=keyRow('Low mood',0xff3552)+keyRow('Neutral',0xbfc7cf)+keyRow('High mood',0x13ed92);
    } else if (state.mode==='group') {
      rows=keyRow('No group',0xb6bcc1)+w.groups.filter(g=>g.id).map(g=>keyRow(g.name,g.color)).join('');
    } else rows=keyRow('Adopted',0x30ffac)+keyRow('Aware',0xffb750)+keyRow('Unaware',0x95a2b0);
    if (rows!==lastKey) { keyList.innerHTML=rows; lastKey=rows; }
  }
  key.addEventListener('toggle',drawKey);
  function chooseMode(mode:Mode) {
    state.mode=mode;
    topics.hidden=mode!=='topic';
    for (const b of root.querySelectorAll<HTMLElement>('#modes button')) b.setAttribute('aria-pressed',String(b.dataset.action===mode));
    find('#map-key summary span').textContent=mode[0].toUpperCase()+mode.slice(1)+' key';
    drawKey();
  }
  topics.onchange=()=>{ state.topic=Number(topics.value); };
  chooseMode('activity'); setSpeed(play.speed);
  root.querySelector<HTMLSelectElement>('#brand select.region')!.addEventListener('change',e=>{
    const region=(e.target as HTMLSelectElement).value;
    try { localStorage.setItem('vivarium.region',region); } catch { /* private mode: the URL still carries it */ }
    const url=new URL(location.href); url.searchParams.set('region',region); location.href=url.toString();
  });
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
      case 'follow': toggleFollow(); break;
      case 'stop-follow': toggleFollow(false); break;
      case 'fit': view.walk(false); select(null); view.overview(); break;
      case 'walk':
        if (view.walking) view.walk(false);
        else if (view.drops.length) dropMenu(drops.hidden!==false);   // real maps: choose where to start
        else view.walk(true);
        break;
      case 'drop': {
        const i=Number(b.dataset.drop);
        dropMenu(false); view.walk(true,view.drops[i]);
        break;
      }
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
  const held=new Set<string>();
  const directions=['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','a','d','w','s'];
  window.addEventListener('keydown',e=>{
    if (e.key==='Escape') {
      if (!drops.hidden) { dropMenu(false); walkButton.focus(); }
      else if (view.walking) view.walk(false);
      else if (state.follow) toggleFollow(false);
      else if (key.open) key.open=false;
      else select(null);
      return;
    }
    const target=e.target instanceof HTMLElement ? e.target : null;
    if (target?.closest('input, select, textarea, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
    const k=e.key.length===1 ? e.key.toLowerCase() : e.key;
    if (k==='Shift') held.add(k);
    if (directions.includes(k)) {
      e.preventDefault();
      held.add(k);
    } else if (!e.repeat && e.code==='Space' && !target?.closest('button, summary')) {
      e.preventDefault(); setSpeed(play.speed ? 0 : play.last);
    } else if (!e.repeat && k==='f') toggleFollow();
    else if (!e.repeat && (k==='+' || k==='=' || k==='-')) view.zoom(k==='-' ? 1/1.55 : 1.55);
  });
  window.addEventListener('keyup',e=>held.delete(e.key.length===1 ? e.key.toLowerCase() : e.key));
  window.addEventListener('blur',()=>held.clear());
  function moveCamera(dt:number) {
    if (!held.size) { if (view.walking) view.steer(0,0,false); return; }
    const x=Number(held.has('ArrowRight') || held.has('d'))-Number(held.has('ArrowLeft') || held.has('a'));
    const z=Number(held.has('ArrowDown') || held.has('s'))-Number(held.has('ArrowUp') || held.has('w'));
    if (view.walking) view.steer(x,z,held.has('Shift'));
    else if (x || z) view.pan(x*dt*475,z*dt*475);
  }
  let lastBorough=-1, lastFeed:unknown, lastSample:unknown, lastRuns=-1, lastTopic=-1, lastCount=-1, lastTime=-1, lastClock='', next=0;
  function refresh(now:number,time=w.t) {
    if (now<next && lastRuns===play.runs.length) return;
    next=now+125;
    rate.hidden=!play.speed || play.rate>=play.speed*.89;
    if (!rate.hidden) rate.textContent=(play.rate*60).toFixed(play.rate<1/6 ? 1 : 0)+'× real time';
    const borough=view.borough();
    if (lastCount!==w.people.length || lastBorough!==borough) {
      // real maps: the population of the borough you're looking at (2020 Census), all five in the tooltip
      const button=find('#brand button'), followed=w.people.length.toLocaleString('en-US'), n=(v:number)=>v.toLocaleString('en-US');
      const here=BOROUGHS[borough], both=(v:number)=>`<b>${n(v)}</b><u>${v>=1e6 ? (v/1e6).toFixed(2)+'M' : Math.round(v/1e3)+'K'}</u>`;   // phones show the short form
      button.querySelector('span')!.innerHTML=here ? `<i>${here.name} · </i>${both(here.people)}` : w.realPopulation ? both(NYC_PEOPLE) : followed;
      if (w.realPopulation) button.title=`New York City: ${n(NYC_PEOPLE)} residents (2020 Census)\n`
        +Object.values(BOROUGHS).map(b=>`${b.name}: ${n(b.people)}`).join('\n')
        +`\n${followed} Manhattan residents live full simulated lives; everyone else fills the streets and traffic at real densities. Inspect a resident`;
      lastCount=w.people.length; lastBorough=borough;
    }
    if (lastTopic!==w.topics.length) {
      topics.innerHTML=w.topics.map(tp=>`<option value="${tp.id}">${escape(tp.name)}</option>`).join('');
      topics.value=String(state.topic);
      find<HTMLButtonElement>('[data-action=topic]').disabled=!w.topics.length;
      lastTopic=w.topics.length;
    }
    const seconds=Math.floor(time*60+1e-6);
    const clock=(play.speed || play.last)===REAL_TIME
      ? fmtTime(Math.floor(seconds/60)).replace(' ',':'+String(seconds%60).padStart(2,'0')+' ')
      : fmtTime(Math.floor(time));
    if (clock!==lastClock) { find('.date strong').textContent=clock; lastClock=clock; }
    if (lastTime!==w.t || lastRuns!==play.runs.length) {
      const ww=w.weather,c=Math.round(ww.tempC);
      const icon=ww.storm || ww.snow>.05 ? 'snow' : ww.rain>.05 ? 'rain' : ww.cloud>.65 ? 'cloud' : sun(w.t).elev<0 ? 'moon' : 'sun';
      find('.date small').textContent=fmtDate(w.t);
      const day=holiday(w.t), label=find('.holiday');
      label.hidden=!day;
      if (day) label.textContent=day;
      find('#weather').innerHTML=svg(icon)+`<div>${c}°C<small>${Math.round(ww.tempC*1.8+32)}°F</small></div>`;
      timeline(find('#timeline'),w.t,play.runs,play.schedule);
      drawKey();
      lastTime=w.t;
    }
    if (now>=nextInspector) { // at most 4 inspector updates per second; sections only touch the DOM when they changed
      drawInspector(); updateFollow(); nextInspector=now+250;
    }
    if (lastFeed!==w.feed.at(-1) || !find('#feed .rows').childElementCount) {
      find('#feed .rows').innerHTML=feed(w.feed);
      find('#feed .panel-title small').textContent=w.feed.length ? String(Math.min(w.feed.length,40)) : '';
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
  return {select,refresh,moveCamera};
}
