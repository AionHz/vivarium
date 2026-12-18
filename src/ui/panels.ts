import type { Sample, WorldState, Person, FeedItem } from '../sim/types.ts';
import { NEEDS } from '../sim/types.ts';
import { VENUES } from '../sim/data.ts';
import { fmtTime, fmtDate } from '../sim/calendar.ts';
import { isOpen } from '../sim/brain.ts';
import { personThought } from '../sim/world.ts';
import { closest, romantic, type Selection } from '../render/actors.ts';
import { button, escape, svg, moodIcon, activityIcon, venueIcon } from './icons.ts';
import type { Run } from './timeline.ts';

const bar=(name:string,value:number,title:string)=>`<span class="gauge" title="${title} · ${Math.round(value*100)}%"><b>${name}</b><i><em style="width:${Math.max(0,Math.min(100,value*100))}%"></em></i></span>`;
const close=button('close','close','Close inspector');
const traits=['Openness','Conscientiousness','Extraversion','Agreeableness','Neuroticism'];
const personLink=(p:Person,icon:string,end='')=>`<button class="row" data-person="${p.id}"><span>${icon}</span><span>${escape(p.first+' '+p.last)}</span><small>${end}</small>${svg('arrow')}</button>`;
export function inspect(w:WorldState,selection:NonNullable<Selection>,follow:boolean) {
  if (selection.kind==='place') {
    const v=w.places[selection.id],place=VENUES[v.kind],open=isOpen(w,v,w.t);
    const occupants=w.people.filter(p=>p.alive && p.mode==='at' && p.placeId===v.id);
    return `<header>${venueIcon(v.kind)}<strong>${escape(v.name)}</strong>${close}</header>
      <div class="stats"><span>${escape(w.roads[v.seg].name)}</span><b class="${open?'up':'down'}">${open?'Open':'Closed'}</b></div>
      <div class="stats">${place.label} <span>${svg('group')} ${v.occ}</span></div>
      <div class="rep">${bar(svg('star'),v.rep,'Reputation')} ${Math.round(v.rep*100)}%</div>
      <div class="occupants">${occupants.map(p=>personLink(p,moodIcon(p.mood),activityIcon(p.activity))).join('')}</div>`;
  }
  const p=w.people[selection.id],job=p.job,work=job ? venueIcon(w.places[job.placeId].kind) : svg(p.school?'school':'home');
  return `<header><strong>${escape(p.first+' '+p.last)}</strong><small>${p.age}</small>
    <button data-action="follow" aria-label="Follow" aria-pressed="${follow}" title="Follow">${svg('follow')}</button>${close}</header>
    <div class="thought"><span title="Mood">${moodIcon(p.mood)}</span><span title="${p.activity}">${activityIcon(p.activity)}</span>${escape(personThought(w,p))}</div>
    <div class="stats"><span title="${escape(job?.role??(p.school?'Student':'No job'))}">${work} ${escape(job?.role??(p.school?'Student':'—'))}</span><b>$${Math.round(p.money).toLocaleString('en-US')}</b></div>
    <div class="meters">${NEEDS.map(key=>bar(svg(key),p.needs[key],key)).join('')}</div>
    <div class="meters traits">${(['O','C','E','A','N'] as const).map((k,i)=>bar(k,p.traits[k],traits[i])).join('')}</div>
    <div class="rels">${closest(p).map(([id,r])=>personLink(w.people[id],svg(romantic(r)?'heart':r.kin?'group':r.aff<0?'sad':'mood'),(r.aff>0?'+':'')+Math.round(r.aff*100))).join('')}</div>
    ${p.memories.slice(-3).reverse().map(m=>`<div class="memory" title="${fmtDate(m.t)} · ${fmtTime(m.t)}">${escape(m.icon)} ${escape(m.text)}</div>`).join('')}`;
}

export function feed(items:FeedItem[]) {
  return items.slice(-40).reverse().map(item=>{
    const attr=item.who!==undefined && item.who>=0 ? 'data-person="'+item.who+'"' : item.place!==undefined && item.place>=0 ? 'data-place="'+item.place+'"' : 'disabled';
    return `<button ${attr} class="row" title="${fmtDate(item.t)} · ${escape(item.text)}"><span>${escape(item.icon)}</span><span class="${item.tone>0?'up':item.tone<0?'down':''}">${escape(item.text)}</span><small>${fmtTime(item.t)}</small></button>`;
  }).join('') || '<div class="empty">—</div>';
}

type Series=[string,string,(s:Sample)=>number,boolean?];
const base:Series[]=[
  ['Mood','#63e4ba',s=>s.mood,true],['Stress','#ff907e',s=>s.stress],['Lonely','#c9adff',s=>s.lonely],
  ['Outside','#69cbff',s=>s.outside],['Awake','#ffd17d',s=>s.awake],['Sick','#ffa6cc',s=>s.sick],
];
export function pulse(w:WorldState,shadow:WorldState|null,runs:Run[],compareAt:number) {
  const samples=w.samples.slice(-145),n=samples.length;
  if (!n) return '<div class="empty">—</div>';
  const start=samples[0].t, end=Math.max(w.t,start+30);
  const x=(t:number)=>((t-start)/(end-start)*116+2).toFixed(1);
  const markers=runs.filter(r=>r.at>=start && r.at<=end);
  const ticks=markers.map(r=>`<path stroke="#ffffff52" stroke-width="1" d="M${x(r.at)} 0v23"/>`).join('');
  const reference=shadow?.samples.slice(-145).filter(s=>s.t>=start && s.t>=compareAt)??[];
  const series=base.slice();
  if (w.groups.length>1) series.push(['Affinity','#99dddb',s=>s.crossGroup,true]);
  for (const topic of w.topics) series.push([topic.name,'#f0c37f',s=>s.topics[topic.id]??0]);
  const icons=markers.length ? `<div class="plot marks"><span></span><div>${markers.map(r=>`<span title="${escape(r.name)} · ${fmtTime(r.at)}" style="left:${Number(x(r.at))/1.2}%">${svg('flag')}</span>`).join('')}</div></div>` : '';
  return icons+series.map(([label,color,value,signed],i)=>{
    const last=value(samples[n-1]);
    const values=[...samples.map(value),...reference.map(value)];
    const lo=Math.min(...values),hi=Math.max(...values);
    const scale=Math.max(.08,hi-lo);
    const y=(v:number)=>(11.5-(v-(hi+lo)/2)/scale*17).toFixed(1);
    const path=(a:Sample[])=>a.map((s,i)=>(i?'L':'M')+x(s.t)+' '+y(value(s))).join('');
    const number=Math.round(last*100);
    return `<div class="plot" style="color:${color}"><span title="${escape(label)}">${i>=series.length-w.topics.length?svg('topic'):''}${escape(label)}</span>
      <svg viewBox="0 0 120 23" preserveAspectRatio="none" aria-hidden="true">${ticks}
      ${reference.length?`<path stroke-dasharray="3 3" opacity=".74" d="${path(reference)}"/>`:''}
      <path d="${path(samples)}"/><circle cx="${x(samples[n-1].t)}" cy="${y(last)}" r="2" fill="currentColor" stroke="none"/></svg>
      <b>${signed && number>0?'+':''}${number}${signed?'':'%'}</b></div>`;
  }).join('');
}
