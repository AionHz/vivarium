// Person panel: identity → why (mood parts + last decision) → life line → needs/traits → people.
// Built once per selection; sections update in place (4 per second) and only touch the DOM when their content changed.
import type { Activity, Person, WorldState } from '../sim/types.ts';
import { NEEDS } from '../sim/types.ts';
import { fmtDate, fmtTime } from '../sim/calendar.ts';
import { personThought } from '../sim/world.ts';
import { DOMAINS } from '../sim/progress.ts';
import { tenureYears } from '../sim/careers.ts';
import { fmt as fmtFollowers } from '../sim/media.ts';
import { HIST_EVERY, personHistory } from '../sim/insight.ts';
import { closest, romantic } from '../render/actors.ts';
import { activityIcon, button, escape, moodIcon, personActivity, svg, venueIcon, type Icon } from './icons.ts';

const PARTS: Record<string, [Icon, string]> = {
  temperament: ['temper', 'Temperament'], needs: ['gauge', 'Needs'], lowNeed: ['alert', 'Unmet need'], memories: ['memory', 'Memories'],
  stress: ['stress', 'Stress'], fear: ['fear', 'Fear'], illness: ['health', 'Illness'], money: ['money', 'Money'], belonging: ['group', 'Belonging'], limit: ['dot', 'Past the limit (mood stops at ±100)'],
};
const ORDER = Object.keys(PARTS);
const part = (k: string): [Icon, string] => PARTS[k] ?? ['dot', k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())];
const ACTS: Partial<Record<Activity, string>> = { eatout: 'eat out', walkdog: 'walk dog', home: 'stay home', socialize: 'go out', stroll: 'stroll', flee: 'flee', shovel: 'shovel snow' };
const act = (a: Activity) => ACTS[a] ?? a;
const signed = (v: number) => { const n = Math.round(v * 100); return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n); };
const traitNames = ['Openness', 'Conscientiousness', 'Extraversion', 'Agreeableness', 'Neuroticism'];
const bar = (name: string, value: number, title: string) => `<span class="gauge" title="${title} · ${Math.round(value * 100)}%"><b>${name}</b><i><em style="width:${Math.max(0, Math.min(100, value * 100))}%"></em></i></span>`;
const personLink = (p: Person, icon: string, end = '') => `<button class="row" data-person="${p.id}"><span>${icon}</span><span>${escape(p.first + ' ' + p.last)}</span><small>${end}</small>${svg('arrow')}</button>`;
const edge = (x: number) => x < 25 ? ' l' : x > 75 ? ' r' : '';
const LINES = [['mood', 'Mood'], ['stress', 'Stress'], ['social', 'Social'], ['money', 'Money']] as const;
type Line = typeof LINES[number][0];

const html = new WeakMap<Element, string>();
const set = (el: Element, s: string) => { if (html.get(el) !== s) { el.innerHTML = s; html.set(el, s); } };

export function personPanel(root: HTMLElement) {
  const on = new Set<Line>(['mood']);
  let els: Record<'id' | 'decide' | 'dbar' | 'chart' | 'pins' | 'keys' | 'needs' | 'people', HTMLElement> | null = null;
  const segs = new Map<string, HTMLElement>();
  let goal: HTMLElement, now: HTMLElement;

  function mount(phone: boolean) {
    const fold = (key: string, icon: Icon, label: string) =>
      `<details class="fold"${phone ? '' : ' open'}><summary>${svg(icon)}${label}${svg('down')}</summary><div data-s="${key}"></div></details>`;
    root.innerHTML = `<div data-s="id"></div>
      <div class="why"><div class="why-bar">${svg('sad')}<div class="dbar" data-s="dbar"><span class="zero"></span><span class="goal tip"></span><span class="now"></span></div>${svg('happy')}</div>
        <div class="decide" data-s="decide"></div></div>
      <div class="life"><div class="keys" data-s="keys"></div><div class="chart"><svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true" data-s="chart"></svg><div class="pins" data-s="pins"></div></div></div>
      ${fold('needs', 'gauge', 'Needs')}${fold('people', 'group', 'People')}`;
    const q = (k: string) => root.querySelector<HTMLElement>(`[data-s=${k}]`)!;
    els = { id: q('id'), decide: q('decide'), dbar: q('dbar'), chart: q('chart'), pins: q('pins'), keys: q('keys'), needs: q('needs'), people: q('people') };
    goal = els.dbar.querySelector('.goal')!; now = els.dbar.querySelector('.now')!;
    segs.clear();
  }

  function why(w: WorldState, p: Person) {
    const parts = p.why?.mood ?? {};
    const keys = Object.keys(parts).sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));
    let pos = 0, neg = 0, target = 0;
    for (const k of keys) { const v = parts[k]; if (v > 0) pos += v; else neg -= v; target += v; }
    const D = Math.max(1, pos, neg);
    let up = 0, down = 0;
    for (const k of keys) {
      let el = segs.get(k);
      const v = parts[k], [icon, label] = part(k);
      if (!el) {
        el = document.createElement('i');
        el.className = 'seg tip'; el.tabIndex = 0; el.dataset.shade = String(Math.max(0, ORDER.indexOf(k)) % 4);
        el.innerHTML = svg(icon);
        els!.dbar.insertBefore(el, goal); segs.set(k, el);
      }
      const width = Math.abs(v) / D * 50;
      el.hidden = width < .4;
      if (el.hidden) continue;
      const left = v > 0 ? 50 + up / D * 50 : 50 - (down + Math.abs(v)) / D * 50;
      if (v > 0) up += v; else down -= v;
      el.style.left = left.toFixed(2) + '%'; el.style.width = width.toFixed(2) + '%';
      el.classList.toggle('neg', v < 0); el.classList.toggle('wide', width >= 9);
      el.dataset.tip = `${label} ${signed(v)}`;
      const side = edge(left + width / 2);
      el.classList.toggle('l', side === ' l'); el.classList.toggle('r', side === ' r');
    }
    for (const [k, el] of segs) if (!(k in parts)) el.hidden = true;
    const clampX = (v: number) => (50 + Math.max(-1, Math.min(1, v)) / D * 50).toFixed(2) + '%';
    goal.style.left = clampX(target); now.style.left = clampX(p.mood);
    goal.dataset.tip = `Heading to ${signed(Math.max(-1, Math.min(1, target)))}`;
    now.title = `Mood ${signed(p.mood)}`;

    const y = p.why;
    let d = '';
    if (y) {
      const when = y.t >= 0 ? `<small>${fmtTime(y.t)}</small>` : '';
      if (y.kind === 'duty') d = `<span class="tag">Duty</span><span class="act">${activityIcon(y.act)}${escape(act(y.act))}</span>${when}`;
      else d = `<span class="tag">Choice</span>${y.options.map((o) => {
        const pct = Math.round(o.p * 100), place = w.places[o.place];
        return `<span class="chip tip${o.act === y.act ? ' on' : ''}" tabindex="0" data-tip="${escape(act(o.act))}${place ? ' · ' + escape(place.name) : ''}">${activityIcon(o.act)}${pct < 1 ? '<1' : pct}%</span>`;
      }).join('')}${when}`;
    }
    set(els!.decide, d);
  }

  function life(w: WorldState, p: Person) {
    const h = personHistory(w, p);
    let i0 = h.mood.findIndex((v) => !Number.isNaN(v));
    const t1 = (h.t.at(-1) ?? w.t) + HIST_EVERY;
    if (i0 < 0) i0 = h.t.length;
    const t0 = Math.min(h.t[i0] ?? w.t, w.t - 60);
    const ts = [...h.t.slice(i0), w.t];
    const val: Record<Line, number[]> = {
      mood: [...h.mood.slice(i0), p.mood], stress: [...h.stress.slice(i0), p.stress],
      social: [...h.social.slice(i0), p.needs.social], money: [...h.money.slice(i0), p.money],
    };
    const x = (t: number) => (t - t0) / (t1 - t0) * 100;
    const finite = val.money.filter(Number.isFinite);
    const mlo = Math.min(...finite), mhi = Math.max(...finite), mspan = mhi - mlo;
    const y: Record<Line, (v: number) => number> = {
      mood: (v) => 20 - v * 18, stress: (v) => 38 - v * 36, social: (v) => 38 - v * 36,
      money: (v) => mspan < 1 ? 20 : 36 - (v - mlo) / mspan * 32,
    };
    const path = (k: Line) => {
      let s = '', pen = false;
      ts.forEach((t, i) => {
        const v = val[k][i];
        if (!Number.isFinite(v)) { pen = false; return; }
        s += (pen ? 'L' : 'M') + x(t).toFixed(1) + ' ' + y[k](v).toFixed(1); pen = true;
      });
      return s;
    };
    let days = '';
    for (let t = Math.ceil(t0 / 1440) * 1440; t < t1; t += 1440) days += `M${x(t).toFixed(1)} 0V40`;
    set(els!.chart, `<path class="day" d="${days}"/><path class="base" d="M0 20H100"/>${LINES.filter(([k]) => k !== 'mood' && on.has(k)).map(([k]) => `<path class="ln ${k}" d="${path(k)}"/>`).join('')}<path class="ln mood" d="${path('mood')}"/>`);
    set(els!.pins, p.memories.filter((m) => Math.abs(m.v) >= .3 && m.t >= t0).map((m) => {
      const left = x(m.t);
      return `<i class="pin tip${m.v > 0 ? '' : ' neg'}${edge(left)}" tabindex="0" style="left:${left.toFixed(1)}%" data-tip="${escape(m.text)} · ${fmtDate(m.t)}"></i>`;
    }).join(''));
    const days1 = Math.max(0, (w.t - t0) / 1440);
    set(els!.keys, LINES.map(([k, label]) => k === 'mood'
      ? `<span class="key mood"><i></i>${label}</span>`
      : `<button class="key ${k}" data-life="${k}" aria-pressed="${on.has(k)}"${k === 'money' && finite.length ? ` title="$${Math.round(mlo).toLocaleString('en-US')} – $${Math.round(mhi).toLocaleString('en-US')}"` : ''}><i></i>${label}</button>`).join('')
      + `<small>${days1 >= 1 ? days1.toFixed(days1 < 10 ? 1 : 0) + 'd' : Math.round(days1 * 24) + 'h'}</small>`);
  }

  function update(w: WorldState, p: Person, follow: boolean) {
    if (!els) return;
    const job = p.job, work = job ? venueIcon(w.places[job.placeId].kind) : svg(p.school ? 'school' : 'home');
    const activity=personActivity(w,p);
    const thought=personThought(w,p).replace(/\s+(?:\p{Extended_Pictographic}|\uFE0F|\u200D)+$/u,'');
    const followLabel=follow ? 'Stop following · F' : 'Follow · F';
    set(els.id, `<header><strong>${escape(p.first + ' ' + p.last)}</strong><small>${p.age}</small>
      <button data-action="follow" aria-label="${followLabel}" aria-pressed="${follow}" title="${followLabel}">${svg('follow')}</button>${button('close', 'close', 'Close inspector')}</header>
      <div class="current-activity">${activityIcon(p.activity)}<strong>${escape(activity)}</strong></div>
      ${thought && thought.toLowerCase()!==activity.toLowerCase() ? `<div class="thought">${moodIcon(p.mood)}${escape(thought)}</div>` : ''}
      <div class="stats"><span title="${escape(job?.role ?? (p.school ? 'Student' : 'No job'))}">${work} ${escape(job?.role ?? (p.school ? 'Student' : '—'))}</span><b>$${Math.round(p.money).toLocaleString('en-US')}</b></div>${extras(w, p)}`);
    why(w, p);
    life(w, p);
    set(els.needs, `<div class="meters">${NEEDS.map((key) => bar(svg(key), p.needs[key], key)).join('')}</div>
      <div class="meters traits">${(['O', 'C', 'E', 'A', 'N'] as const).map((k, i) => bar(k, p.traits[k], traitNames[i])).join('')}</div>`);
    set(els.people, `<div class="rels">${closest(p).map(([id, r]) => personLink(w.people[id], svg(romantic(r) ? 'heart' : r.kin ? 'group' : r.aff < 0 ? 'sad' : 'mood'), (r.aff > 0 ? '+' : '') + Math.round(r.aff * 100))).join('')}</div>
      ${p.memories.slice(-3).reverse().map((m) => `<div class="memory${m.v < 0 ? ' neg' : ''}" title="${fmtDate(m.t)} · ${fmtTime(m.t)}"><i></i>${escape(m.text)}</div>`).join('')}`);
  }

  function toggle(e: Event) {
    const b = (e.target as Element).closest<HTMLElement>('[data-life]');
    if (!b) return false;
    const k = b.dataset.life as Line;
    if (on.has(k)) on.delete(k); else on.add(k);
    return true;
  }
  return { mount, update, toggle };
}

/** What else they are: an inventor at work on something, a creator with an audience. */
function extras(w: WorldState, p: Person) {
  const project = w.progress?.projects.find((x) => x.who === p.id), creator = w.media?.creators.get(p.id);
  const made = w.progress?.tech.filter((t) => t.by === p.id) ?? [];
  const rows: string[] = [];
  if (p.job) { const y = tenureYears(w, p); rows.push(`${svg('work')} ${y < 1 ? 'Under a year' : `${Math.floor(y)} year${y >= 2 ? 's' : ''}`} in this job · $${p.job.wage.toFixed(2)}/h`); }
  if (project) rows.push(`${svg('energy')} Inventing: ${escape(DOMAINS[project.domain].toLowerCase())} · ${Math.min(99, Math.round(project.done / project.need * 100))}%`);
  if (made.length) rows.push(`${svg('star')} Invented ${made.map((t) => escape(t.name)).join(', ')}`);
  if (creator) rows.push(`${svg('social')} ${escape(creator.handle)} · ${fmtFollowers(creator.followers)} followers · ${escape(creator.niche)}`);
  return rows.map((row) => `<div class="place-count">${row}</div>`).join('');
}
