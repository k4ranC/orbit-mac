// Where everything lives now there is no dock: six areas, each a planet, a branch or a part of the brain. No page here
// (tests/scene.test.mjs). They are in order of how much they matter: the scenes put the first ones in front (build.js).
// A panel that no area names goes into System, so a new one can always be reached.
export const AREAS = [
  { id: 'study', name: 'Study', color: '#5fb4ff', panels: ['starmap', 'night'] }, // and your modules
  { id: 'work', name: 'Work', color: '#ff9d6b', panels: ['tasks', 'terminal'] }, // and your other departments
  { id: 'talk', name: 'Talk', color: '#c79bff', panels: ['claude', 'huddle', 'memory'] },
  { id: 'make', name: 'Make', color: '#ff6fae', panels: ['create', 'lens'] },
  { id: 'apps', name: 'Apps', color: '#4fe39a', panels: ['launcher'] }, // and your Mac apps (sceneApps)
  { id: 'system', name: 'System', color: '#ffd36b', panels: ['settings', 'usage', 'evolve'] }, // and the System department
];
export const MAX_PINS = 10, MAX_FAVOURITES = 5, FLAT = 8; // a department with more agents than FLAT stays folded up

// Mac apps to show when few are pinned or have been opened yet, of the ones that are there
const USUAL = ['Safari', 'Google Chrome', 'Arc', 'Notes', 'Calendar', 'Mail', 'Messages', 'WhatsApp', 'Spotify', 'Music', 'Visual Studio Code', 'Notion', 'Discord', 'Photos', 'FaceTime', 'Microsoft Word', 'Finder', 'System Settings'];
// The apps in the scene: the pinned ones, or else the ones opened lately and the usual ones, by name so that they keep
// their places. all: every app on the Mac · pinned, recents: paths
export function sceneApps(all, pinned = [], recents = [], max = 8) {
  const at = new Map(all.map((a) => [a.path, a])), mine = pinned.map((p) => at.get(p)).filter(Boolean).slice(0, MAX_PINS);
  const more = [...recents.map((p) => at.get(p)), ...USUAL.map((n) => all.find((a) => a.name === n))].filter((a) => a && !mine.includes(a));
  return [...mine, ...[...new Set(more)].slice(0, Math.max(0, max - mine.length)).sort((a, b) => a.name.localeCompare(b.name))];
}

// which area a department belongs to, by its name (and the CourseSite sweeps by what they do)
export function areaOfDept(d) {
  if (/^system$/i.test(d.name)) return 'system';
  return /\b(modules?|universit\w*|uni|stud(y|ies)|courses?|revision|coursesite)\b/i.test(d.name) || d.agents.every((a) => a.action === 'coursesite') ? 'study' : 'work';
}
// a department's agents, those with a `group` folded into it
function inside(d) {
  const out = [], folds = new Map();
  for (const a of d.agents) {
    const it = { key: `agent:${a.name}`, agent: a, dept: d, name: a.name };
    if (!a.group) { out.push(it); continue; }
    let f = folds.get(a.group);
    if (!f) { f = { key: `group:${d.name}/${a.group}`, group: true, name: a.group, items: [] }; folds.set(a.group, f); out.push(f); }
    f.items.push(it);
  }
  return out;
}

// apps: APPS from app.js ({ id: { title, tabOf } }) · pins: sceneApps(…), [{ path, name, icon }] · depts: the agents setting
// → the areas with their items: { key, name, panel | app | agent | group (with items of its own) }, and `about`: a few of
// the names in it, the departments first
export function areasFor(apps, pins = [], depts = []) {
  const placed = new Set(AREAS.flatMap((a) => a.panels));
  const stray = Object.keys(apps).filter((id) => !placed.has(id) && !apps[id].tabOf && !apps[id].hidden);
  const panel = (id) => ({ key: id, panel: id, name: id === 'launcher' ? 'All apps' : apps[id].title });
  const filled = depts.filter((d) => d.agents?.length);
  return AREAS.map((a) => {
    const mine = filled.filter((d) => areaOfDept(d) === a.id), many = mine.reduce((n, d) => n + d.agents.length, 0) > FLAT;
    // Work keeps its departments; elsewhere the agents are straight there, unless there are many
    const names = [];
    const crew = mine.flatMap((d) => {
      const list = inside(d);
      if (many || (a.id === 'work' && mine.length > 1)) { names.push([d.name, 1]); return [{ key: `group:${d.name}`, group: true, name: d.name, items: list }]; }
      if (list.length === 1 || a.id === 'system') names.push(...list.map((x) => [x.name, 1])); else names.push([`${list.length} ${d.name}`, list.length]);
      return list;
    });
    const panels = [...a.panels, ...(a.id === 'system' ? stray : [])].filter((id) => apps[id]).map(panel);
    const apart = a.id === 'apps' ? pins.slice(0, MAX_PINS).map((p) => ({ key: `app:${p.path}`, app: p, name: p.name })) : [];
    names.push(...apart.map((x) => [x.name, 1]), ...panels.map((x) => [x.name, 1]));
    const items = [...(a.id === 'system' ? [...panels, ...crew] : [...crew, ...panels]), ...apart], more = items.length - names.slice(0, 3).reduce((n, x) => n + x[1], 0);
    return { ...a, items, about: names.slice(0, 3).map((x) => x[0]).join(' · ') + (more ? ` +${more}` : '') }; // about adds up to the number of items
  });
}
// everything in an area, what is inside its groups too, always in the same order (the order they are drawn in)
export const allItems = (area) => area.items.flatMap((it) => [it, ...(it.items ? allItems(it) : [])]);
// which area something the AIs are doing belongs to: where its agent is, or the panel it was started from ("Lens · Wardrobe").
// w: one of workList's. What belongs to nothing in the scene is a task, so Work's, or a chat, so Talk's
export function areaOfWork(areas, w) {
  if (w.self) return 'system'; // a change to Orbit itself
  if (w.kind === 'claude') return 'talk';
  const low = (s) => String(s || '').toLowerCase(), name = low(w.name), all = areas.flatMap((a) => allItems(a).map((x) => [a.id, x]));
  const hit = all.find(([, x]) => x.agent && low(x.agent.name) === name) || all.find(([, x]) => x.panel && low(x.name) === name.split(' · ')[0]) || (w.path && w.path !== '~' && all.find(([, x]) => x.agent?.path === w.path));
  return hit ? hit[0] : w.kind === 'chat' ? 'talk' : 'work';
}
export function toggleFavourite(list, key) {
  if (list.includes(key)) return list.filter((x) => x !== key);
  return [...list, key].slice(-MAX_FAVOURITES);
}
// the moons of an area seen from outside, one for each thing in it: spread over the top of it, clear of its name below
export function moonPlaces(n) {
  const step = n > 1 ? Math.min(0.5, 3.7 / (n - 1)) : 0;
  return Array.from({ length: n }, (_, i) => { const a = (i - (n - 1) / 2) * step; return [Math.sin(a), Math.cos(a)]; });
}
// the oval that n things round an area sit on, in its own size: its half width and half height
export const ringSize = (n) => (n > 6 ? [3.5, 2] : n > 3 ? [2.6, 1.7] : [2, 1.6]);
// the one oval of an area, wide enough for whatever is in it: its groups use the same line
export const ovalOf = (area) => ringSize(Math.max(area.items.length, ...allItems(area).map((x) => x.items?.length || 0)));
// n things on that oval, starting at the top and equally far apart along it
export function ringPlaces(n, [rx, ry] = ringSize(n)) {
  const steps = 720, len = [0], at = (k) => { const a = (k / steps) * 2 * Math.PI; return [Math.sin(a) * rx, Math.cos(a) * ry]; };
  for (let k = 1; k <= steps; k++) { const [x, y] = at(k), [u, v] = at(k - 1); len.push(len[k - 1] + Math.hypot(x - u, y - v)); }
  return Array.from({ length: n }, (_, i) => { const want = ((i / n + (n === 2 ? 0.25 : 0)) % 1) * len[steps]; return [...at(len.findIndex((l) => l >= want - 1e-9)), 0.35]; });
}
