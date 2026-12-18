import { fmt as fmtFollowers } from '../sim/media.ts';
import type { Sample, WorldState, Person, FeedItem } from '../sim/types.ts';
import { COHORTS, cohortSeries } from '../sim/insight.ts';
import { VENUES } from '../sim/data.ts';
import { fmtTime, fmtDate } from '../sim/calendar.ts';
import { isOpen } from '../sim/brain.ts';
import { SITE_STAGES, siteStage } from '../sim/growth.ts';
import { button, escape, svg, moodIcon, activityIcon, activityLabel, venueIcon, feedIcon } from './icons.ts';
import type { Run } from './timeline.ts';

const bar=(name:string,value:number,title:string)=>`<span class="gauge" title="${title} · ${Math.round(value*100)}%"><b>${name}</b><i><em style="width:${Math.max(0,Math.min(100,value*100))}%"></em></i></span>`;
const close=button('close','close','Close inspector');
const personLink=(p:Person,icon:string,end='')=>`<button class="row" data-person="${p.id}"><span>${icon}</span><span>${escape(p.first+' '+p.last)}</span><small>${end}</small>${svg('arrow')}</button>`;
export function inspectPlace(w:WorldState,id:number) {
  const v=w.places[id];
  if (v.site) {
    const what=VENUES[v.site.kind].label, pct=Math.round(Math.min(1,(w.t-v.site.t0)/(v.site.t1-v.site.t0))*100);
    return `<header>${svg('building')}<strong>${escape(v.name)}</strong>${close}</header>
    <div class="stats"><span>${escape(what)} under construction · ${escape(w.roads[v.seg].name)}</span></div>
    <div class="rep">${bar(svg('building'),pct/100,'Progress')} ${SITE_STAGES[siteStage(v,w.t)]} · ${pct}%</div>
    <div class="place-count">Ready around ${fmtDate(v.site.t1)}</div>`;
  }
  const place=VENUES[v.kind], open=isOpen(w,v,w.t);
  const residence=v.kind==='house' || v.kind==='apartment';
  const occupants=w.people.filter(p=>p.alive && p.mode==='at' && p.placeId===v.id);
  const hours=!residence && place.open!==null;
  return `<header>${venueIcon(v.kind)}<strong>${escape(v.name)}</strong>${close}</header>
    <div class="stats"><span>${place.label} · ${escape(w.roads[v.seg].name)}</span>${hours ? `<b class="${open?'up':'down'}">${open?'Open':'Closed'}</b>` : ''}</div>
    ${residence || v.outdoor ? '' : `<div class="rep">${bar(svg('star'),v.rep,'Reputation')} ${Math.round(v.rep*100)}%</div>`}
    <div class="place-count">${svg('group')} ${occupants.length ? `${occupants.length} here` : 'No one here'}</div>
    <div class="occupants">${occupants.map(p=>personLink(p,moodIcon(p.mood),activityIcon(p.activity)+escape(activityLabel(p.activity)))).join('')}</div>`;
}

export function feed(items:FeedItem[]) {
  return items.slice(-40).reverse().map(item=>{
    const attr=item.who!==undefined && item.who>=0 ? 'data-person="'+item.who+'"' : item.place!==undefined && item.place>=0 ? 'data-place="'+item.place+'"' : 'disabled';
    return `<button ${attr} class="row" title="${fmtDate(item.t)} · ${escape(item.text)}"><span>${feedIcon(item.icon)}</span><span class="${item.tone>0?'up':item.tone<0?'down':''}">${escape(item.text)}</span><small>${fmtTime(item.t)}</small></button>`;
  }).join('') || '<div class="empty">No events yet</div>';
}

type Series=[string,string,(s:Sample)=>number,boolean?];
const base:Series[]=[
  ['Mood','#63e4ba',s=>s.mood,true],['Stress','#ff907e',s=>s.stress],['Lonely','#c9adff',s=>s.lonely],
  ['Outside','#69cbff',s=>s.outside],['Awake','#ffd17d',s=>s.awake],['Sick','#ffa6cc',s=>s.sick],
];
const num=(v:number,signed?:boolean)=>{ if (!Number.isFinite(v)) return '—'; const n=Math.round(v*100); return (signed && n>0?'+':'')+n+(signed?'':'%'); };
/** Legend for a population split: solid A, dashed B, and a "rule" badge when the difference is wired in by rule. */
export function cohortLegend(key:string) {
  const c=COHORTS.find(x=>x.key===key);
  if (!c) return '';
  return `<span class="lg"><i></i>${escape(c.labels[0])}</span><span class="lg dash"><i></i>${escape(c.labels[1])}</span>`
    +(c.builtIn?`<span class="rule tip below r wrap" tabindex="0" data-tip="${escape(c.builtIn)}">rule</span>`:'');
}
export function pulse(w:WorldState,shadow:WorldState|null,runs:Run[],compareAt:number,cohort='') {
  const samples=w.samples.slice(-145),n=samples.length;
  if (!n) return '<div class="empty">—</div>';
  const start=samples[0].t, end=Math.max(w.t,start+30);
  const x=(t:number)=>((t-start)/(end-start)*116+2).toFixed(1);
  const markers=runs.filter(r=>r.at>=start && r.at<=end);
  const ticks=markers.map(r=>`<path stroke="#ffffff52" stroke-width="1" d="M${x(r.at)} 0v23"/>`).join('');
  const reference=shadow?.samples.slice(-145).filter(s=>s.t>=start && s.t>=compareAt)??[];
  const series=base.slice();
  if (w.groups.length>1) series.push(['Affinity','#99dddb',s=>s.crossGroup,true]);
  const shown=w.topics.slice(-6); // the latest few; the town keeps adding products and places as it grows
  for (const topic of shown) series.push([topic.name,'#f0c37f',s=>s.topics[topic.id]??0]);
  const split=COHORTS.some(c=>c.key===cohort);
  const icons=markers.length ? `<div class="plot marks"><span></span><div>${markers.map(r=>`<span title="${escape(r.name)} · ${fmtTime(r.at)}" style="left:${Number(x(r.at))/1.2}%">${svg('flag')}</span>`).join('')}</div></div>` : '';
  return icons+series.map(([label,color,value,signed],i)=>{
    // lines: [times, values, dashed]; a split replaces the scenario comparison on the two charts it covers
    let lines:[number[],number[],boolean][];
    if (split && (label==='Mood' || label==='Lonely')) {
      const c=cohortSeries(w,cohort,label==='Mood'?'mood':'lonely'), from=c.t.findIndex(t=>t>=start);
      const k=from<0 ? c.t.length : from;
      lines=[[c.t.slice(k),c.a.slice(k),false],[c.t.slice(k),c.b.slice(k),true]];
    } else {
      lines=[[samples.map(s=>s.t),samples.map(value),false]];
      if (reference.length) lines.push([reference.map(s=>s.t),reference.map(value),true]);
    }
    const values=lines.flatMap(l=>l[1]).filter(Number.isFinite);
    const lo=values.length?Math.min(...values):0,hi=values.length?Math.max(...values):0;
    const scale=Math.max(.08,hi-lo);
    const y=(v:number)=>(11.5-(v-(hi+lo)/2)/scale*17).toFixed(1);
    const path=([ts,vs]:[number[],number[],boolean])=>{
      let d='',pen=false;
      ts.forEach((t,j)=>{ const v=vs[j]; if (!Number.isFinite(v)) { pen=false; return; } d+=(pen?'L':'M')+x(t)+' '+y(v); pen=true; });
      return d;
    };
    const main=lines[0], last=main[1].at(-1)??NaN;
    const dashed=lines.slice(1).map(l=>`<path stroke-dasharray="3 3" opacity=".74" d="${path(l)}"/>`).join('');
    const dot=Number.isFinite(last)?`<circle cx="${x(main[0].at(-1)!)}" cy="${y(last)}" r="2" fill="currentColor" stroke="none"/>`:'';
    const readout=split && lines.length>1 && (label==='Mood' || label==='Lonely') ? `${num(last,signed)}<small>${num(lines[1][1].at(-1)??NaN,signed)}</small>` : num(last,signed);
    return `<div class="plot" style="color:${color}"><span title="${escape(label)}">${i>=series.length-shown.length?svg('topic'):''}${escape(label)}</span>
      <svg viewBox="0 0 120 23" preserveAspectRatio="none" aria-hidden="true">${ticks}
      ${dashed}<path d="${path(main)}"/>${dot}</svg>
      <b>${readout}</b></div>`;
  }).join('')+progressBlock(w);
}

/** Inventions, firms, fights and creators: the slow-moving story of the town, as a short ledger under the charts. */
function progressBlock(w:WorldState) {
  const s=w.progress, m=w.media; if (!s) return '';
  const inventions=s.tech.filter(t=>t.gen>0);
  const line=(icon:string,text:string)=>`<div class="place-count">${icon} ${text}</div>`;
  const latest=inventions.slice(-3).reverse().map(t=>{
    const tp=w.topics[t.topic]; let n=0; for (const p of w.people) if (tp.adopted[p.id]) n++;
    const who=w.people[t.by];
    return line(svg('energy'),`${escape(t.name)} · ${escape(who?`${who.first} ${who.last}`:'')} · ${n} use it${t.firm>=0?' · company':''}`);
  }).join('');
  const top=m ? [...m.creators.values()].sort((a,b)=>b.followers-a.followers)[0] : undefined;
  return `<div class="ledger"><div class="stats"><span>Progress</span></div>
    ${line(svg('energy'),`${inventions.length} inventions · ${s.patents} patents · ${s.firms} companies · ${s.projects.length} projects under way · ${s.tries} tried`)}
    ${latest}
    ${line(svg('temper'),`${w.counters.fights} fights (${w.counters.reported} reported) · ${w.counters.args} arguments`)}
    ${top ? line(svg('social'),`${m!.creators.size} creators · biggest ${escape(top.handle)} (${fmtFollowers(top.followers)}, ${escape(top.niche)}) · ${m!.viral} viral posts`) : ''}</div>`;
}
