// Changes to the agents setting (departments, each with its agents). No DOM or storage in here.
export const COURSE_SITE_FOLDER = '~/Desktop/CourseSite';

// Department colours: far apart from each other and bright enough for the dark glass.
// cyan, orange, pink, green, violet, yellow, red, blue, white, tan
const PALETTE = ['#22d3ee', '#ff8a1f', '#ff4fc3', '#4ade4a', '#9d6bff', '#ffe94d', '#ff4d4d', '#3f74ff', '#f4f6fa', '#b98b62'];
// colours Orbit used to hand out, some too alike: a department still wearing one is given a new one
const RETIRED = ['#6fe7ff', '#a78bfa', '#ff6ad5', '#4ef0a5', '#ffb547', '#ff5f7a', '#cfe3ff', '#7aa2ff'];

// how different two colours look (distance in OKLab)
function lab(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const nearest = (hex, used) => Math.min(Infinity, ...used.map((u) => Math.hypot(...lab(hex).map((v, i) => v - lab(u)[i]))));
function hsl(h, s, l) {
  const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); };
  return `#${f(0)}${f(8)}${f(4)}`;
}
// the next unused colour; past the palette, the bright hue least like the ones taken
function unused(used) {
  const free = PALETTE.find((c) => !used.includes(c));
  if (free) return free;
  const more = [0.55, 0.68, 0.82].flatMap((l) => Array.from({ length: 36 }, (_, i) => hsl(i * 10, 0.9, l)));
  return more.reduce((best, c) => (nearest(c, used) > nearest(best, used) ? c : best));
}

// Give every department its own colour. It is saved on the department, so renames and restarts keep it.
// Returns the same array when there is nothing to change.
export function colorDepts(agents) {
  const used = [];
  const out = new Array(agents.length);
  const own = (d) => String(d.color || '').toLowerCase();
  const keep = (d, i) => { out[i] = d; used.push(own(d)); };
  // palette colours are claimed first, then colours picked by hand that are unlike those
  agents.forEach((d, i) => { if (PALETTE.includes(own(d)) && !used.includes(own(d))) keep(d, i); });
  agents.forEach((d, i) => { if (!out[i] && /^#[0-9a-f]{6}$/.test(own(d)) && !RETIRED.includes(own(d)) && nearest(own(d), used) > 0.09) keep(d, i); });
  agents.forEach((d, i) => { if (!out[i]) { const color = unused(used); out[i] = { ...d, color }; used.push(color); } });
  return out.every((d, i) => d === agents[i]) ? agents : out;
}

// the same folder however it was written: ~ or /Users/x, trailing slash, any case (as macOS sees it)
const folderKey = (p) => String(p || '').trim().replace(/^\/users\/[^/]+(?=\/|$)/i, '~').replace(/\/+$/, '').toLowerCase();
const inCourseSite = (a) => folderKey(a.path) === folderKey(COURSE_SITE_FOLDER);
const isCourseSite = (a) => a.action === 'coursesite' || inCourseSite(a);

// Keep exactly one CourseSite agent: the one wired to "Run sweep" (failing that, the first, which gets wired).
// Returns the same array when there is nothing to change.
export function oneCourseSite(agents) {
  const found = agents.flatMap((d) => (d.agents || []).filter(isCourseSite));
  const keep = found.find((a) => a.action === 'coursesite' && inCourseSite(a)) || found.find((a) => a.action === 'coursesite') || found[0];
  if (!keep || (found.length === 1 && keep.action === 'coursesite')) return agents;
  return agents.flatMap((d) => {
    const list = (d.agents || []).filter((a) => a === keep || !isCourseSite(a)).map((a) => (a === keep ? { ...a, action: 'coursesite' } : a));
    return !list.length && d.agents?.length ? [] : [{ ...d, agents: list }];
  });
}

// The first grouping inside Projects. An agent's optional `group` puts it under that node in the department's graph.
const PROJECT_GROUPS = {};

// Run once (store.js). An agent that already has a group keeps it. Returns the same array when nothing changes.
export function groupProjects(agents) {
  const groupOf = (name) => Object.keys(PROJECT_GROUPS).find((g) => PROJECT_GROUPS[g].some((n) => n.toLowerCase() === String(name).toLowerCase()));
  let changed = false;
  const out = agents.map((d) => (String(d.name).toLowerCase() !== 'projects' ? d : { ...d, agents: (d.agents || []).map((a) => {
    const group = a.group === undefined && groupOf(a.name);
    if (!group) return a;
    changed = true;
    return { ...a, group };
  }) }));
  return changed ? out : agents;
}

// Add an agent, or update the one with that name (or the CourseSite agent, for its folder) where it is.
export function upsertAgent(agents, { name, path, desc, department }) {
  const next = structuredClone(agents);
  const same = (a) => a.name.toLowerCase() === name.toLowerCase() || (inCourseSite({ path }) && isCourseSite(a));
  const found = next.flatMap((d) => (d.agents || []).filter(same));
  const old = found.find((a) => a.action) || found[0];
  const agent = { ...old, name, path, desc: desc || old?.desc || '' };
  if (inCourseSite(agent)) agent.action = 'coursesite';
  else if (agent.action === 'coursesite') delete agent.action;

  let dept = next.find((d) => d.name.toLowerCase() === department.toLowerCase());
  if (!dept) {
    dept = { name: department, agents: [] };
    const sys = next.findIndex((d) => d.name === 'System');
    next.splice(sys < 0 ? next.length : sys, 0, dept);
  }
  const at = (dept.agents || []).indexOf(old);
  if (at < 0) delete agent.group; // a group belongs to its department: moving out leaves it behind
  next.forEach((d) => (d.agents = (d.agents || []).filter((a) => !same(a))));
  dept.agents.splice(at < 0 ? dept.agents.length : at, 0, agent);
  return { agents: colorDepts(next.filter((d) => d.agents.length)), department: dept.name, updated: !!old };
}
