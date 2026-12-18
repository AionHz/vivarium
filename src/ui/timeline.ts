import { fmtDate, fmtTime } from '../sim/calendar.ts';
import { escape, svg } from './icons.ts';

export interface Entry { at:number; name:string; icon:string }
export interface Run extends Entry { index:number }
export function timeline(el:HTMLElement,t:number,runs:Run[],schedule:readonly Entry[]) {
  el.hidden=!schedule.length;
  if (el.hidden) return;
  const items=schedule.map((s,index)=>({...s,index})).sort((a,b)=>a.at-b.at);
  const first=items.findIndex(s=>s.at>t);
  const start=first<0 ? Math.max(0,items.length-4) : Math.max(0,first-2);
  el.innerHTML=items.slice(start,start+4).map(s=>{
    const past=runs.some(r=>r.index===s.index);
    const date=fmtDate(s.at), time=fmtTime(s.at);
    return `<span class="${past?'past':''}" title="${escape(s.name)} · ${date} · ${time}">${svg('flag')} <small>${date===fmtDate(t)?time:date}</small></span>`;
  }).join('');
}
