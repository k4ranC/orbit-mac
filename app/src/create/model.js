// Create's data: projects, their versions (Mark I, II, III…), parts, links between parts and the vision board. Pure
// logic (no DOM, no Three.js, no disk), so tests/create-model.test.mjs can run it. The format is documented in
// docs/CREATE-FORMAT.md; create-store.js keeps it on disk.
//
// Every change is a function of a project: edit(project, (p) => …) hands back a changed copy and leaves the old one
// alone, which is what makes undo simple (History).

export const FORMAT = 'orbit-create';
export const VERSION = 1;

export const STATUSES = [
  { id: 'idea', label: 'Idea', hint: 'Just a thought so far', weight: 0 },
  { id: 'buy', label: 'To buy', hint: 'Decided on, not bought yet', weight: 0 },
  { id: 'owned', label: 'Owned', hint: 'You have it', weight: 0.5 },
  { id: 'built', label: 'Built', hint: 'Fitted and working', weight: 1 },
];
export const LINK_KINDS = [
  { id: 'power', label: 'Power' }, { id: 'data', label: 'Data' }, { id: 'audio', label: 'Audio' }, { id: 'video', label: 'Video' },
  { id: 'signal', label: 'Signal' }, { id: 'mount', label: 'Fixed to' }, { id: 'wireless', label: 'Wireless' },
];
const STATUS_IDS = STATUSES.map((s) => s.id);
const KIND_IDS = LINK_KINDS.map((k) => k.id);

// what you already have, for the costs. It has nothing to do with how a part is drawn (that is the view: scene.js LOOKS)
export const isSolid = (status) => status === 'owned' || status === 'built';

const num = (v, def = 0) => (v !== null && v !== '' && Number.isFinite(+v) ? +v : def);
const str = (v, max = 4000) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
const vec = (v) => [0, 1, 2].map((i) => num(Array.isArray(v) ? v[i] : 0));
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const plain = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

export const makeId = (prefix = 'p') => prefix + Math.random().toString(36).slice(2, 9);
export const ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/; // a project's id is also its file name (create-store.js has the same rule)
export function slug(name, taken = []) {
  const base = str(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'project';
  const used = new Set(taken);
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  return id;
}

// 1 → I, 4 → IV: "Mark IV"
export function roman(n) {
  let left = Math.max(1, Math.round(num(n, 1))), out = '';
  for (const [v, r] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]) while (left >= v) { out += r; left -= v; }
  return out;
}

export function webUrl(u) {
  const s = str(u, 2000).trim();
  if (!s) return '';
  const full = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  try { const x = new URL(full); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : ''; } catch { return ''; }
}

// ---------------------------------------------------------------- reading what is on disk
// Each of these keeps fields it doesn't know (...raw): something a later Orbit adds, or a note added by hand to the
// file, survives being opened and saved here.
export function cleanPart(raw, taken = new Set()) {
  let id = str(raw.id, 40).trim();
  if (!id || taken.has(id)) id = makeId();
  taken.add(id);
  const cost = raw.cost === null || raw.cost === undefined || raw.cost === '' ? null : Math.max(0, num(raw.cost));
  return {
    ...raw, id,
    name: str(raw.name, 80).trim() || 'Part',
    shape: { ...plain(raw.shape), type: str(plain(raw.shape).type, 40) || 'box' },
    pos: vec(raw.pos), rot: vec(raw.rot),
    does: str(raw.does), notes: str(raw.notes),
    cost, qty: Math.max(1, Math.min(999, Math.round(num(raw.qty, 1)))),
    buy: list(raw.buy).map((b) => ({ ...b, label: str(b.label, 80), url: webUrl(b.url) })).filter((b) => b.label || b.url),
    status: STATUS_IDS.includes(raw.status) ? raw.status : 'idea',
  };
}
function cleanVersion(raw, i, takenIds) {
  let id = str(raw.id, 40).trim();
  if (!id || takenIds.has(id)) id = makeId('mk');
  takenIds.add(id);
  const ids = new Set();
  const parts = list(raw.parts).map((p) => cleanPart(p, ids));
  const linkIds = new Set();
  const links = list(raw.links).filter((l) => ids.has(l.from) && ids.has(l.to) && l.from !== l.to).map((l) => {
    let lid = str(l.id, 40);
    if (!lid || linkIds.has(lid)) lid = makeId('l');
    linkIds.add(lid);
    return { ...l, id: lid, kind: KIND_IDS.includes(l.kind) ? l.kind : 'signal', how: str(l.how, 400) };
  });
  const apart = {};
  for (const [k, v] of Object.entries(plain(raw.apart))) if (ids.has(k) && Array.isArray(v) && vec(v).some(Boolean)) apart[k] = vec(v);
  return { ...raw, id, mark: Math.max(1, Math.round(num(raw.mark, i + 1))), note: str(raw.note, 400), parts, links, apart };
}
export function cleanProject(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Not a Create project');
  if (raw.format && raw.format !== FORMAT) throw new Error('Not a Create project');
  if (num(raw.v, 1) > VERSION) throw new Error('Made by a newer version of Orbit');
  const id = str(raw.id, 60);
  if (!ID_RE.test(id)) throw new Error('A project needs an id of small letters, numbers and dashes');
  const ids = new Set();
  const versions = (list(raw.versions).length ? list(raw.versions) : [{ id: 'mk1', mark: 1 }]).map((v, i) => cleanVersion(v, i, ids));
  const board = plain(raw.board), itemIds = new Set();
  const items = list(board.items).filter((x) => ['note', 'image', 'link'].includes(x.type)).map((x) => {
    let iid = str(x.id, 40);
    if (!iid || itemIds.has(iid)) iid = makeId('b');
    itemIds.add(iid);
    return { ...x, id: iid, x: Math.max(0, num(x.x)), y: Math.max(0, num(x.y)), w: Math.max(120, Math.min(900, num(x.w, 220))), text: str(x.text), ...(x.type === 'link' ? { url: webUrl(x.url) } : {}) };
  });
  return {
    ...raw, format: FORMAT, v: VERSION, id,
    name: str(raw.name, 80).trim() || 'Untitled', about: str(raw.about, 600),
    currency: str(raw.currency, 3) || 'GBP', order: num(raw.order),
    current: versions.some((v) => v.id === raw.current) ? raw.current : versions[versions.length - 1].id,
    versions, board: { ...board, items },
  };
}

// ---------------------------------------------------------------- reading a project
export const versionOf = (p, id = p.current) => p.versions.find((v) => v.id === id) || p.versions[0];
export const partOf = (v, id) => v.parts.find((x) => x.id === id) || null;
export const linksOf = (v, id) => v.links.filter((l) => l.from === id || l.to === id);

// how far along a version is, and what it costs (every cost is an estimate; null = not known)
export function stats(v) {
  const s = { parts: v.parts.length, idea: 0, buy: 0, owned: 0, built: 0, cost: 0, spent: 0, left: 0, unknown: 0, progress: 0 };
  let done = 0;
  for (const p of v.parts) {
    s[p.status]++;
    done += STATUSES.find((x) => x.id === p.status).weight;
    if (p.cost === null) { s.unknown++; continue; }
    const c = p.cost * p.qty;
    s.cost += c;
    if (isSolid(p.status)) s.spent += c; else s.left += c;
  }
  for (const k of ['cost', 'spent', 'left']) s[k] = Math.round(s[k] * 100) / 100;
  s.progress = v.parts.length ? done / v.parts.length : 0;
  return s;
}
export function money(n, currency = 'GBP') {
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(n); } catch { return `${currency} ${n.toFixed(whole ? 0 : 2)}`; }
}

// ---------------------------------------------------------------- changing a project
export function edit(project, fn) { const p = structuredClone(project); fn(p, versionOf(p)); return p; }

export function newProject({ name, about = '' }, taken = []) {
  return cleanProject({ id: slug(name, taken), name, about, createdAt: Date.now(), versions: [{ id: 'mk1', mark: 1, createdAt: Date.now(), parts: [] }], board: { items: [] } });
}
export function addPart(v, raw) { const p = cleanPart(raw, new Set(v.parts.map((x) => x.id))); v.parts.push(p); return p; }
export function removePart(v, id) {
  v.parts = v.parts.filter((p) => p.id !== id);
  v.links = v.links.filter((l) => l.from !== id && l.to !== id);
  delete v.apart[id];
}
export function duplicatePart(v, id, shift = [15, 0, 0]) {
  const src = partOf(v, id);
  if (!src) return null;
  const copy = structuredClone(src);
  delete copy.id;
  copy.name = `${src.name} copy`.slice(0, 80);
  copy.pos = src.pos.map((n, i) => n + shift[i]);
  copy.status = 'idea'; // a second one hasn't been bought just because the first has
  return addPart(v, copy);
}
export function addLink(v, { from, to, kind = 'signal', how = '' }) {
  if (from === to || !partOf(v, from) || !partOf(v, to)) return null;
  const l = { id: makeId('l'), from, to, kind: KIND_IDS.includes(kind) ? kind : 'signal', how: str(how, 400) };
  v.links.push(l);
  return l;
}
export function removeLink(v, id) { v.links = v.links.filter((l) => l.id !== id); }

// taking a part off (where it was left, in mm from its place), and putting it back
export function pullPart(v, id, offset) { if (partOf(v, id)) { const o = vec(offset); if (o.some(Boolean)) v.apart[id] = o; else delete v.apart[id]; } }
export function snapPart(v, id) { delete v.apart[id]; }
export function snapAll(v) { v.apart = {}; }

// A new Mark copied from another, to change freely. Part ids stay the same across Marks, so a later step can say what
// changed between them.
export function duplicateVersion(p, fromId = p.current) {
  const v = structuredClone(versionOf(p, fromId));
  v.mark = Math.max(...p.versions.map((x) => x.mark)) + 1;
  v.id = `mk${v.mark}`;
  while (p.versions.some((x) => x.id === v.id)) v.id = makeId('mk');
  v.note = ''; v.apart = {}; v.createdAt = Date.now(); v.from = fromId;
  p.versions.push(v);
  p.current = v.id;
  return v;
}
export function removeVersion(p, id) {
  if (p.versions.length < 2) throw new Error('A project keeps at least one Mark');
  const i = p.versions.findIndex((v) => v.id === id);
  if (i < 0) return;
  p.versions.splice(i, 1);
  if (p.current === id) p.current = p.versions[Math.max(0, i - 1)].id;
}

export function addBoardItem(p, raw) {
  const it = { x: 40, y: 40, w: 220, text: '', ...raw, id: makeId('b') };
  if (it.type === 'link') { it.url = webUrl(it.url); if (!it.url) return null; }
  p.board.items.push(it);
  return it;
}

// ---------------------------------------------------------------- undo
// Holds the project as it was before each change. Changes with the same key close together (typing in one box, one
// slider) count as one.
export class History {
  constructor(cap = 80, joinMs = 1500) { this.cap = cap; this.joinMs = joinMs; this.past = []; this.future = []; this.key = null; this.at = 0; }
  record(before, key = null, now = Date.now()) {
    this.future = [];
    const same = key && key === this.key && now - this.at < this.joinMs && this.past.length;
    this.key = key; this.at = now;
    if (same) return;
    this.past.push(before);
    if (this.past.length > this.cap) this.past.shift();
  }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  undo(current) { if (!this.past.length) return null; this.future.push(current); this.key = null; return this.past.pop(); }
  redo(current) { if (!this.future.length) return null; this.past.push(current); this.key = null; return this.future.pop(); }
}
