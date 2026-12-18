import type { Activity, Person, PlaceKind, WorldState } from '../sim/types.ts';

const face='M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M8.5 9h.2 M15.3 9h.2 ';
const paths = {
  energy:'M14 2 4 14h7l-1 8 10-12h-7z',
  hunger:'M4 3v6a3 3 0 0 0 6 0V3 M7 3v18 M19 21V3q-5 3-5 11h5',
  dining:'M17.5 12a5.5 5.5 0 1 1-11 0 5.5 5.5 0 1 1 11 0 M2 3v5a1.5 1.5 0 0 0 3 0V3 M3.5 9.5V21 M21.5 21V3q-2.5 2-2.5 8h2.5',
  fuel:'M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16 M2 21h14 M4 10h10 M14 9h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0V8l-3-3',
  social:'M4 17a9 8 0 1 1 5 3l-6 2z M8 11h.1 M12 11h.1 M16 11h.1',
  fun:'M18 9a6 7 0 1 1-12 0 6 7 0 1 1 12 0 M12 16q-3 2 0 3t0 3 M9 9q0-2 2-3',
  hygiene:'M12 2C10 6 5 11 5 15a7 7 0 0 0 14 0c0-4-5-9-7-13Z M9 15q0 2 2 3',
  heart:'M12 21 3.7 12a5.6 5.6 0 0 1 8.3-7.5A5.6 5.6 0 0 1 20.3 12Z',
  star:'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  happy:face+'M7 13h10q-1 5-5 5t-5-5Z', neutral:face+'M8 15h8',
  sad:face+'M8 17q4-5 8 0', upset:face+'M8 18q4-6 8 0 M17 11v2',
  flag:'M5 22V3q4-2 8 0t7 0v10q-3 2-7 0t-8 0',
  home:'M2 11 12 3l10 8 M5 9v12h5v-7h4v7h5V9',
  building:'M5 21V3h14v18 M3 21h18 M9 7h1m4 0h1 M9 11h1m4 0h1 M10 21v-6h4v6',
  work:'M3 7h18v13H3z M8 7V4h8v3 M3 12q9 4 18 0 M12 12v3',
  school:'M2 9l10-5 10 5-10 5z M6 11v6q6 5 12 0v-6 M22 9v7',
  church:'M12 2v8 M9 5h6 M3 21h18 M5 21v-7l7-5 7 5v7 M10 21v-5h4v5',
  health:'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
  civic:'M2 9 12 3l10 6z M6 12v6 M12 12v6 M18 12v6 M3 21h18',
  shop:'M4 8h16l1 13H3z M8 11V7a4 4 0 1 1 8 0v4',
  cafe:'M3 6h14v7a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6z M17 8h2a3 3 0 1 1 0 6h-2 M3 22h15',
  factory:'M3 21V10l6 4v-4l6 4 1-11h4l1 18z M7 17h1m4 0h1m4 0h1',
  tree:'M12 2 5 11h3l-5 7h18l-5-7h3z M12 18v4',
  book:'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  walk:'M16 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M5 13l3-4 5-1 3 4 4 1 M13 8l-3 7 5 3 1 4 M10 15l-2 5-4 1',
  farm:'M12 22V6 M12 14Q4 14 4 7q8 0 8 7 M12 19q8 0 8-7-8 0-8 7 M12 8q-5-3 0-7 5 4 0 7',
  logo:'M12 22V11 M12 15C5 15 2 10 2 5c6 0 10 3 10 10ZM12 11C12 5 16 2 22 2c0 5-3 9-10 9Z M5 20h14',
  group:'M2 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2 M12.5 6.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0 M16 3.5a3.5 3.5 0 0 1 0 6.6 M18 13a5 5 0 0 1 4 5v2',
  play:'M7 4l12 8-12 8z', pause:'M8 5v14M16 5v14', fast:'M4 6l8 6-8 6zM13 6l8 6-8 6z',
  activity:'M2 12h5l3-9 4 18 3-9h5',
  mood:face+'M8 14q4 5 8 0',
  topic:'M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0 M7 7a7 7 0 0 0 0 10 M17 7a7 7 0 0 1 0 10 M4 4a11 11 0 0 0 0 16 M20 4a11 11 0 0 1 0 16',
  close:'M6 6l12 12M6 18 18 6', down:'M6 9l6 6 6-6', plus:'M5 12h14M12 5v14', minus:'M5 12h14',
  fit:'M3 9V4h5 M16 4h5v5 M21 15v5h-5 M8 20H3v-5 M10 12h4 M12 10v4',
  follow:'M12 2v4 M12 18v4 M2 12h4 M18 12h4 M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0 M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  feed:'M8 5h13M8 12h13M8 19h13M3 5h.3M3 12h.3M3 19h.3',
  arrow:'M4 12h16 M14 6l6 6-6 6',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0 M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.4 1.4 M17.6 17.6 19 19 M5 19l1.4-1.4 M17.6 6.4 19 5',
  moon:'M20.6 14a9 9 0 0 1-11-11A9.2 9.2 0 1 0 20.6 14z',
  cloud:'M7 18h11a4 4 0 1 0-1-7 6 6 0 0 0-12-1 4.2 4.2 0 0 0 2 8z',
  rain:'M6 14a4 4 0 1 1 0-8 6 6 0 0 1 11 2 3.5 3.5 0 0 1 1 7 M9 14l-2 5 M14 14l-3 8 M18 18l-1 3',
  money:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M15 8.5q-1-1.5-3-1.5-3 0-3 2.5t3 2.5 3 2.5-3 2.5q-2 0-3-1.5 M12 5v2 M12 17v2',
  memory:'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5 M12 7v5l3 2',
  stress:'M2 12h4l2-5 3 10 3-12 3 10 2-3h3',
  fear:'M12 2 4 5v6c0 5 3.5 9 8 11 4.5-2 8-6 8-11V5z M12 8v5 M12 16.5v.1',
  temper:'M12 3a6 6 0 0 0-6 6c0 2.5 1.5 4 2 5.5V17h8v-2.5c.5-1.5 2-3 2-5.5a6 6 0 0 0-6-6 M9 21h6',
  gauge:'M3 18a9 9 0 1 1 18 0 M12 18l4-6 M6 18h.1 M18 18h.1',
  alert:'M12 3 2 20h20z M12 10v4 M12 17v.1',
  dot:'M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  snow:'M12 2v20 M3.34 7l17.32 10 M3.34 17 20.66 7 M9 4l3 3 3-3 M9 20l3-3 3 3 M4 11l4-1-1-4 M17 18l-1-4 4-1 M4 13l4 1-1 4 M17 6l-1 4 4 1',
};
export type Icon = keyof typeof paths;
export const svg=(key:Icon)=>`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
export const escape=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export const button=(action:string,key:Icon,title:string)=>`<button type="button" data-action="${action}" title="${title}" aria-label="${title}">${svg(key)}</button>`;

const venues:Record<PlaceKind,Icon>={
  house:'home',apartment:'building',school:'school',church:'church',clinic:'health',townhall:'civic',police:'star',
  grocery:'shop',cafe:'cafe',diner:'dining',restaurant:'dining',bar:'cafe',shop:'shop',salon:'shop',hardware:'shop',
  office:'work',factory:'factory',gym:'activity',library:'book',gas:'fuel',farm:'farm',daycare:'group',cinema:'star',park:'tree',
};
const activities:Record<Activity,Icon>={
  sleep:'moon',home:'home',work:'work',school:'school',eat:'hunger',eatout:'dining',socialize:'group',visit:'group',
  date:'heart',leisure:'fun',exercise:'activity',shop:'shop',worship:'church',walkdog:'walk',stroll:'walk',sick:'health',
  event:'flag',flee:'energy',shovel:'snow',play:'fun',clinic:'health',chat:'social',
};
export const venueIcon=(kind:PlaceKind)=>svg(venues[kind]);
export const activityIcon=(activity:Activity)=>svg(activities[activity]);
const activityNames:Record<Activity,string>={
  sleep:'Sleeping',home:'At home',work:'Working',school:'At school',eat:'Eating',eatout:'Eating out',
  socialize:'Socializing',visit:'Visiting',date:'On a date',leisure:'Relaxing',exercise:'Exercising',
  shop:'Shopping',worship:'At a service',walkdog:'Walking the dog',stroll:'Out for a walk',
  sick:'Feeling sick',event:'At an event',flee:'Fleeing',shovel:'Shoveling snow',play:'Playing',
  clinic:'Seeing a doctor',chat:'Chatting',
};
export const activityLabel=(activity:Activity)=>activityNames[activity];
export function personActivity(w:WorldState,p:Person) {
  const {path}=p, n=path.length;
  if (p.mode==='at' || (path[0]===path[n-2] && path[1]===path[n-1])) return activityLabel(p.activity);
  const motion=p.driving ? p.caregiver>=0 ? 'Riding' : 'Driving' : 'Walking';
  return `${motion} to ${w.places[p.placeId].name}`;
}
export const moodIcon=(m:number)=>svg(m>.55?'happy':m>.25?'mood':m>-.05?'neutral':m>-.35?'sad':'upset');
const feedIcons:Partial<Record<string,Icon>>={
  '😠':'upset','💔':'heart','💕':'heart','🌹':'heart','🎪':'flag','⭐':'star','🗳':'civic',
  '🌨':'snow','🌤':'sun','💡':'energy','🔌':'energy','🦠':'health','🗣':'social','🚨':'alert',
  '📉':'work','💸':'money','🤝':'work','🏗':'building','📦':'shop',
  '🎄':'star','🎆':'star','🤒':'health','🩺':'health','🚪':'work',
  '🏠':'home','🚚':'home','🦃':'star','🇺🇸':'flag',
  '🥊':'temper','🚔':'alert','🎥':'social','📈':'social','🤩':'star','🏭':'factory','🎖':'star','💵':'money',
};
export const feedIcon=(key:string)=>svg(feedIcons[key.replaceAll('\uFE0F','')] ?? 'feed');
