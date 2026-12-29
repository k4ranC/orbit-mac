// Getting about Orbit without a dock. The background is a scene drawn in characters (build.js, glyphs.js): the head in the
// middle, six areas round it (areas.js), what you use most and what the AIs are doing close to the head. Press an area and
// the camera flies in to what is there; press that and it opens, out of the very place you pressed.
//
// This file moves things and names them. The names are real buttons laid over the drawing, so the keyboard, right-click
// menus, hand controls and VoiceOver all work on them.
import { settings, speed } from '../store.js';
import { bridge } from '../bridge.js';
import { claude, onClaude, busyChats, runningFor, LENS_CHAT } from '../claude.js';
import { waitingAsks } from '../confirm.js';
import { isFrozen } from '../freeze.js';
import { ICONS } from '../icons.js';
import { PERSONAS, HUDDLE } from '../personas.js';
import { screens, onScreens } from '../screens.js';
import { talkWith } from '../lyra.js';
import { showMenu } from '../menu.js';
import { sound } from '../sounds.js';
import { REST, HEAD_LINES, headShape, headEyes, drawSmallHead } from './head.js';
import { workList, STATE_WORD } from './work.js';
import { AREAS, areasFor, allItems, ringPlaces, ovalOf, moonPlaces, toggleFavourite, MAX_FAVOURITES } from './areas.js';
import { G, GROUPS, ITEMS, SCENES, makeScene } from './build.js';
import { knock, atRest } from './knock.js';
import { createGlyphs } from './glyphs.js';

const $ = (s) => document.querySelector(s);
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');
const still = () => document.body.classList.contains('reduce-motion') || REDUCED.matches;
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);
const FOCAL = 2.4;        // how long the lens is
const HEAD = 0.66;        // the head's size, in the scene
const COLOUR = { needs: '#ffc65c', failed: '#ff6b81', done: '#4ef0a5', queued: '#93a1b8', working: '#ffa877', frozen: '#bfe9ff' };

let api = {}; // from app.js: apps, openPanel, launch, pins, agentCard, openAgentChat, focusClaude, panelMenu, appMenu, toast, opened
let layer, canvas, gl, veil, crumbs, headBtn, og;
let areas = [], items = [], favs = [], places = [], scene = null;
let open = 0, peek = false;              // panels showing; panels hidden for a moment to see the scene
let at = { area: -1, group: null };      // where you are: an area, and a department inside Work
let work = { items: [], more: 0, needs: 0, tasks: 0, chats: 0 };
const nodes = new Map();                 // every button: key -> { el, kind, … , x, y, r (on screen), a }
const replies = [], seen = new Set();
let voice = { on: false, phase: 'off' };
const head = { open: REST, spin: 0, yaw: 0, pitch: 0, blink: 0, talk: 0, c: [0.44, 0.9, 1], x: 0, y: 0 };
const mouse = { x: innerWidth / 2, y: innerHeight / 2, at: -1e9, px: 0, py: 0, was: 0 }; // px, py: where it was a frame ago
const cam = { x: 0, y: 0, z: 0, dist: 14, yaw: 0, pitch: 0, dim: 1, up: 0.02 };
let t = 0, grown = 0, growTo = 1;
const groups = new Float32Array(GROUPS * 16);
const loose = new Map();  // item key -> its moon, as a thing that can be knocked away (knock.js)
const HAND = 13;          // how wide the pointer is to them, in pixels
const spread = new Map(); // item index -> how far out it is (0 beside its area, 1 on its ring)

export const peeking = () => peek;
const clear = () => open === 0 || peek;

// ------------------------------------------------------------------ from app.js
export function deskChanged(count) {
  if (count === open) return;
  if (count > open) at = { area: -1, group: null }; // something opened: the scene steps back to the whole view behind it
  open = count; settle();
}
export function togglePeek(want = !peek) {
  if (want === peek || (want && !open)) return;
  peek = want;
  if (peek) document.activeElement?.blur?.(); // so nothing typed goes into a panel that can't be seen
  sound(peek ? 'close' : 'open');
  if (!peek) at = { area: -1, group: null };
  settle();
}
// into an area by its number (from the keyboard); with panels open, they step aside first
export function goArea(i) {
  if (!areas[i]) return false;
  if (open && !peek) togglePeek(true);
  if (at.area === i) enter(-1); else visit(i);
  return true;
}
// to the area beside this one, round and round (hand controls)
export function stepArea(dir) {
  if (!clear() || !areas.length) return false;
  enter(at.area < 0 ? (dir > 0 ? 0 : areas.length - 1) : (at.area + dir + areas.length) % areas.length);
  return true;
}
// a hand in mid-air is a pointer too: the head looks at it, and what it is over lights up
// a hand is up: the camera's tracking shares the graphics chip, so the scene takes less of it
let handy = false;
export function handUp(on) { handy = !!on; if (layer) wake(); }
export function sceneLook(x, y) { mouse.x = x; mouse.y = y; mouse.at = performance.now(); if (!raf && !still()) wake(); }
export function sceneOver(el) { for (const n of nodes.values()) if (n.byHand || n.el === el) { n.on = n.byHand = n.el === el; if (n.on) wake(); } }
// a plain key while the scene is what you see. True when it meant something
export function sceneKey(e) {
  if (!clear()) return false;
  if (e.key === 'Escape' || e.key === 'Backspace' || e.key === '0') { if (at.area >= 0) back(); else if (peek && e.key === 'Escape') togglePeek(false); else return false; return true; }
  const n = +(/^[1-9]$/.exec(e.key)?.[0] || 0);
  if (!n) return false;
  if (at.area < 0) return goArea(n - 1);
  const it = shownItems()[n - 1];
  if (it) press(it);
  return true;
}
// where a panel flies out of and back into
export function originOf(appId) {
  if (!layer) return { x: innerWidth / 2, y: innerHeight - 47 };
  const chat = String(appId).startsWith('chat:') ? `agent:${appId.slice(5)}` : api.apps[appId]?.tabOf || appId;
  const it = items.find((x) => x.key === chat), n = it && nodes.get(it.key);
  if (n && n.a > 0.3) return { x: n.x, y: n.y };
  const f = nodes.get(`fav:${chat}`);
  if (f && f.a > 0.3) return { x: f.x, y: f.y };
  const area = it && nodes.get(`area:${it.in}`);
  return area?.x ? { x: area.x, y: area.y } : { x: head.x, y: head.y };
}
// the colour of the area a panel belongs to: the panel wears it
export function colourOf(appId) {
  if (String(appId).startsWith('chat:')) { const it = items.find((x) => x.key === `agent:${appId.slice(5)}`); if (it) return it.color; }
  const id = String(appId).startsWith('chat:') || appId === 'codex' ? 'work' : AREAS.find((a) => a.panels.includes(api.apps?.[appId]?.tabOf || appId))?.id || 'system';
  return AREAS.find((a) => a.id === id).color;
}
// characters fly out of a panel's place in the scene and settle into its frame as it opens
export function flyInto(from, rect, colour) {
  if (still() || !layer) return;
  const cv = document.createElement('canvas'), g = cv.getContext('2d'), n = 150, chars = '01{}[]()<>+=*/;:#$&abcdefxyz';
  cv.className = 'fly'; cv.width = innerWidth; cv.height = innerHeight;
  document.body.appendChild(cv);
  const around = 2 * (rect.width + rect.height), bits = Array.from({ length: n }, (_, i) => {
    let d = ((i + Math.random()) / n) * around, x = rect.left, y = rect.top; // a point on the frame
    if (d < rect.width) x += d; else if ((d -= rect.width) < rect.height) { x = rect.right; y += d; } else if ((d -= rect.height) < rect.width) { x = rect.right - d; y = rect.bottom; } else y = rect.bottom - (d - rect.width);
    const a = Math.random() * 6.283, out = 40 + Math.random() * 150;
    return { x, y, mx: from.x + Math.cos(a) * out, my: from.y + Math.sin(a) * out, ch: chars[i % chars.length], late: Math.random() * 0.3, s: 9 + Math.random() * 6 };
  });
  const start = performance.now(), dur = 780 * speed();
  const step = (now) => {
    const k = (now - start) / dur;
    if (k >= 1) return cv.remove();
    g.clearRect(0, 0, cv.width, cv.height); g.fillStyle = colour; g.textAlign = 'center';
    for (const b of bits) {
      const u = Math.max(0, Math.min(1, (k - b.late * 0.6) / 0.7)), e = 1 - (1 - u) ** 3, q = 1 - e;
      g.globalAlpha = Math.min(1, u * 6) * (1 - Math.max(0, u - 0.7) / 0.3); g.font = `600 ${b.s}px ui-monospace, Menlo, monospace`;
      g.fillText(Math.random() < 0.06 ? chars[(Math.random() * chars.length) | 0] : b.ch, q * q * from.x + 2 * q * e * b.mx + e * e * b.x, q * q * from.y + 2 * q * e * b.my + e * e * b.y);
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// a title that sorts itself out of loose characters
export function decode(el) {
  const text = el.textContent, start = performance.now(), dur = 420 * speed();
  if (still() || !text) return;
  const step = (now) => {
    const k = (now - start) / dur;
    if (k >= 1 || !el.isConnected) { el.textContent = text; return; }
    el.textContent = [...text].map((c, i) => (c === ' ' || i / text.length < k ? c : '01{}<>+=/#$&'[(Math.random() * 12) | 0])).join('');
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// a panel came to the front: what it shows has been read
export function panelSeen(appId) {
  if (!layer) return;
  if (appId === 'claude') read(''); else if (String(appId).startsWith('chat:')) read(appId.slice(5)); else return;
  readWork();
}

// ------------------------------------------------------------------ going in and out
const shownItems = () => (at.area < 0 ? [] : at.group ? at.group.items : areas[at.area].items);
function enter(i, group = null) {
  at = { area: i, group };
  sound(i < 0 ? 'close' : 'open');
  settle();
  if (i >= 0) setTimeout(() => { if (document.activeElement === document.body) nodes.get(shownItems()[0]?.key)?.el.focus({ preventScroll: true, focusVisible: false }); }, 60);
}
// into an area; one with a single thing in it opens that instead of showing it alone
function visit(i) { const only = areas[i].items; if (only.length === 1) press(only[0], nodes.get(`area:${areas[i].id}`)); else enter(i); }
function back() { at.group ? enter(at.area, at.group.up) : enter(-1); }
function press(it, from = nodes.get(it.key)) {
  if (it.group) return it.items.length === 1 ? press(it.items[0], from) : enter(at.area, it);
  sound('click');
  if (it.panel) return api.openPanel(it.panel);
  if (it.app) return api.launch(it.app);
  if (it.agent) { const n = from; api.agentCard(it.agent, { ...it.dept, color: it.color }, n ? { x: n.x, y: n.y } : { x: innerWidth / 2, y: innerHeight / 2 }); }
}
function menuFor(it, e) {
  e.preventDefault();
  const list = favourites(), has = list.includes(it.key);
  const own = it.panel ? api.panelMenu(it.panel) : it.app ? api.appMenu(it.app) : it.agent ? [{ label: 'Open chat', run: () => api.openAgentChat(it.agent.name), hand: true }] : [];
  showMenu(e.clientX, e.clientY, [...own, ...(it.group ? [] : [...(own.length ? ['sep'] : []), { label: has ? 'Take away from the centre' : 'Keep by the centre', run: () => settings.set({ favourites: toggleFavourite(list, it.key) }), hand: true }])]);
}
const favourites = () => settings.get('favourites') || [];

function settle() {
  if (!layer) return;
  const c = clear();
  if (!open) peek = false;
  const b = document.body.classList;
  b.toggle('desk-clear', c); b.toggle('desk-peek', peek); b.toggle('in-area', c && at.area >= 0);
  drawCrumbs();
  for (const n of nodes.values()) n.el.tabIndex = visible(n) ? 0 : -1;
  wake();
}
function drawCrumbs() {
  crumbs.replaceChildren();
  if (!clear() || at.area < 0) return;
  const add = (text, run) => { const b = document.createElement(run ? 'button' : 'b'); b.textContent = text; if (run) b.onclick = run; crumbs.append(b); };
  add('Orbit', () => enter(-1));
  const trail = []; for (let g = at.group; g; g = g.up) trail.unshift(g);
  add(areas[at.area].name, trail.length ? () => enter(at.area) : null);
  trail.forEach((g, i) => add(g.name, i < trail.length - 1 ? () => enter(at.area, g) : null));
}

// ------------------------------------------------------------------ the scene and its buttons
function node(key, cls, make) {
  let n = nodes.get(key);
  if (!n) { const el = document.createElement('button'); el.type = 'button'; el.className = `scene-node ${cls}`; n = { key, el, a: 0, x: 0, y: 0, r: 0, hover: 0, on: false }; el.onmouseenter = () => { n.on = true; wake(); }; el.onmouseleave = () => { n.on = false; }; veil.appendChild(el); nodes.set(key, n); }
  n.keep = true;
  make(n);
  return n;
}
let building = 0;
export async function rebuildScene({ grow = false } = {}) {
  if (!layer) return;
  const mine = ++building, pins = await api.pins().catch(() => []);
  if (mine !== building) return;
  const inArea = areas[at.area]?.id, inGroup = at.group?.key;
  areas = areasFor(api.apps, pins, settings.get('agents') || []);
  const link = (list, up) => list.forEach((x) => { x.up = up; if (x.items) link(x.items, x); }); // the group each is in, if any
  areas.forEach((a) => link(a.items, null));
  items = areas.flatMap((a) => allItems(a).map((x) => Object.assign(x, { in: a.id, color: a.color }))).slice(0, ITEMS);
  favs = favourites().map((k) => items.find((x) => x.key === k)).filter(Boolean).slice(0, MAX_FAVOURITES);
  at.area = areas.findIndex((a) => a.id === inArea); at.group = (inGroup && items.find((x) => x.key === inGroup)) || null;
  scene = makeScene(settings.get('scene'), areas, favs, HEAD_LINES); places = scene.places;
  gl.load(scene);
  if (grow && !still()) { grown = 0; } else if (grow) grown = 1;
  nodes.forEach((n) => (n.keep = false));
  areas.forEach((a, i) => node(`area:${a.id}`, 'area', (n) => {
    Object.assign(n, { kind: 'area', i });
    n.el.innerHTML = '<span><b></b><kbd></kbd><small></small></span>'; n.el.querySelector('b').textContent = a.name; n.el.querySelector('small').textContent = a.about; n.el.querySelector('kbd').textContent = a.items.length; n.el.title = `Press ${i + 1}`;
    n.el.classList.toggle('inside', settings.get('scene') === 'brain'); n.el.classList.toggle('busy-back', settings.get('scene') !== 'solar'); n.el.style.setProperty('--c', a.color); n.el.setAttribute('aria-label', `${a.name}, ${a.items.length} inside: ${a.about}`);
    n.el.onclick = () => visit(i);
  }));
  const fill = (n, it) => {
    n.el.innerHTML = `<i>${it.app ? '<img alt="">' : it.panel ? ICONS[api.apps[it.panel].icon] || '' : ''}</i><span></span>`;
    if (it.app) n.el.querySelector('img').src = it.app.icon || '';
    n.el.querySelector('span').textContent = it.name + (it.items?.length > 1 ? ` · ${it.items.length}` : '');
    n.el.style.setProperty('--c', it.color); n.el.classList.toggle('mac', !!it.app);
    n.el.onclick = () => press(it); n.el.oncontextmenu = (e) => menuFor(it, e);
  };
  items.forEach((it, i) => node(it.key, 'item', (n) => { Object.assign(n, { kind: 'item', i, item: it }); fill(n, it); }));
  favs.forEach((it, i) => node(`fav:${it.key}`, 'fav', (n) => { Object.assign(n, { kind: 'fav', i, item: it }); fill(n, it); }));
  for (const [k, n] of nodes) if (!n.keep && n.kind !== 'work') { n.el.remove(); nodes.delete(k); }
  readWork(); marks(); settle();
}
const visible = (n) => { if (!clear()) return false; if (n.kind === 'item') return shownItems().includes(n.item); return at.area < 0; };
// what is open already has a light by its name
export function marks() {
  for (const n of nodes.values()) if (n.item) n.el.classList.toggle('live', n.item.panel ? api.opened(n.item.panel) : n.item.agent || n.item.group ? (n.item.items ? allItems(n.item) : [n.item]).filter((x) => x.agent).some((x) => api.opened(`chat:${x.agent.name}`) || runningFor(x.agent.name) > 0) : false);
}

// ------------------------------------------------------------------ what is being worked on
function readWork() {
  if (!layer) return;
  work = workList({ tasks: claude.tasks, chats: busyChats(), busy: claude.busy, replies, asks: waitingAsks(), seen });
  const ids = new Set(work.items.map((x) => `work:${x.id}`));
  for (const n of nodes.values()) if (n.kind === 'work' && !ids.has(n.key)) n.gone = true;
  const taken = new Set([...nodes.values()].filter((n) => n.kind === 'work' && !n.gone).map((n) => n.i));
  work.items.forEach((item, slot) => node(`work:${item.id}`, 'work', (n) => {
    if (n.kind !== 'work' || n.gone) { n.i = [0, 1, 2, 3, 4].find((k) => !taken.has(k)) ?? 0; taken.add(n.i); }
    Object.assign(n, { kind: 'work', slot, work: item, gone: false });
    if (!n.el.firstChild) n.el.innerHTML = '<span></span><em></em><small></small>';
    n.el.querySelector('span').textContent = item.name;
    n.el.querySelector('em').textContent = STATE_WORD[item.state];
    n.el.querySelector('small').textContent = String(item.detail || '').replace(/\s+/g, ' ').slice(0, 90);
    n.el.style.setProperty('--c', COLOUR[item.state]);
    n.el.setAttribute('aria-label', `${item.name}: ${STATE_WORD[item.state]}`);
    n.el.onclick = () => openWork(item);
  }));
  headBtn.querySelector('span').textContent = headline();
  marks(); wake();
}
function headline() {
  if (isFrozen()) return 'Frozen';
  if (voice.on) return `${voice.who === 'huddle' ? HUDDLE.name : PERSONAS[voice.who]?.name || 'Lyra'} · ${{ speaking: 'speaking', listening: 'listening', working: 'working', paused: 'paused', connecting: 'connecting' }[voice.phase] || 'on'}`;
  return work.more ? `and ${work.more} more in Tasks` : '';
}
function openWork(item) {
  if (item.kind === 'ask') return void $('#confirms .confirm')?.animate([{ scale: '1' }, { scale: '1.04' }, { scale: '1' }], { duration: 420, easing: 'ease-out' }); // its card is on the screen already
  if (item.state === 'done' || item.state === 'failed') seen.add(item.id);
  if (item.kind === 'task') api.openPanel('tasks', { taskId: item.ref });
  else if (item.kind === 'claude') { read(''); api.focusClaude(); } else { read(item.ref); api.openAgentChat(item.ref); }
  readWork();
}
function read(name) { for (let i = replies.length - 1; i >= 0; i--) if (replies[i].name === name) replies.splice(i, 1); }
function finished(name, text) { read(name); replies.push({ name, text: String(text || '').slice(0, 200), at: Date.now() }); }

// ------------------------------------------------------------------ the head
function mood() {
  if (isFrozen()) return { c: COLOUR.frozen, open: REST, spin: 0, talk: 0 };
  if (work.needs) return { c: COLOUR.needs, open: 41, spin: 0.25, talk: 0 };
  if (voice.on) return { c: voice.who === 'huddle' ? HUDDLE.color : PERSONAS[voice.who]?.color || PERSONAS.lyra.color, open: voice.phase === 'working' ? null : REST, spin: 0.3, talk: voice.phase === 'speaking' ? 1 : 0 };
  if (work.tasks + work.chats) return { c: PERSONAS.claude.color, open: null, spin: 0.55, talk: 0 };
  return { c: settings.get('accent'), open: REST + 3.5 * Math.sin(t * 0.5), spin: 0.16, talk: 0 };
}
let nextBlink = 3, blinkAt = -1;
function moveHead(dt) {
  const m = mood(), frozen = isFrozen(), calm = still();
  if (calm) return void Object.assign(head, { c: rgb(m.c), open: m.open ?? 38, talk: 0, yaw: 0, pitch: 0, blink: frozen ? 0.8 : 0 });
  head.open += ((m.open ?? 26 + 24 * Math.sin(t * 1.5)) + m.talk * 5 * Math.sin(t * 13) * Math.sin(t * 3.1) - head.open) * ease(dt, m.talk ? 14 : 4); // working: it opens and closes all the way
  head.spin += m.spin * dt;
  head.talk += (m.talk - head.talk) * ease(dt, 6);
  head.c = mix(head.c, rgb(m.c), ease(dt, 4));
  // it looks at what needs you, else at the pointer, else about the room
  const ask = [...nodes.values()].find((n) => n.kind === 'work' && !n.gone && n.work.state === 'needs');
  let lx = 0.55 * Math.sin(t * 0.37), ly = 0.28 * Math.sin(t * 0.23 + 1);
  if (ask && clear() && ask.x) { lx = (ask.x - head.x) / 260; ly = (head.y - ask.y) / 260; }
  else if (performance.now() - mouse.at < 5000) { lx = (mouse.x - head.x) / 520; ly = (head.y - mouse.y) / 420; }
  if (frozen) lx = ly = 0;
  const lim = (v) => Math.max(-0.62, Math.min(0.62, v));
  head.yaw += (lim(lx) - head.yaw) * ease(dt, 5); head.pitch += (lim(-ly) - head.pitch) * ease(dt, 5);
  if (t > nextBlink) { blinkAt = t; nextBlink = t + 2.5 + Math.random() * 4.5; }
  const b = (t - blinkAt) / 0.2;
  head.blink = frozen ? 0.8 : b >= 0 && b < 1 ? Math.sin(b * Math.PI) : 0;
}

// ------------------------------------------------------------------ frames
const heroes = new WeakMap();
let raf = 0, last = 0, since = 0;
function wake() { since = performance.now(); if (!raf && layer) raf = requestAnimationFrame(frame); }
function pace(now) { // frames a second
  const b = document.body.classList, moving = now - since < 1600 || grown < 1;
  if (b.contains('hiding') || b.contains('win-moving')) return 0;           // the frames go to the window being moved
  if (still()) return moving ? 30 : 0;
  if (handy) return clear() ? 30 : 6;
  if (!clear()) return moving ? 60 : b.contains('low-power') ? 0.5 : document.querySelector('.cchat-hero') ? 24 : 12; // behind panels it only breathes
  return moving || now - mouse.at < 3000 ? 60 : b.contains('low-power') ? 15 : 30;
}
function frame(now) {
  raf = 0;
  const fps = pace(now);
  if (fps || now - since < 100) raf = requestAnimationFrame(frame);
  if (fps && now - last < 1000 / fps - 3) return;
  const dt = Math.min(0.25, (now - last) / 1000 || 0.016);
  last = now;
  if (!isFrozen() && !still()) t += dt;
  if (grown < growTo && !document.body.classList.contains('booting')) grown = Math.min(growTo, grown + dt / 3.4);
  if (still()) grown = 1;
  moveHead(dt);
  if (scene) draw(dt);
  const c = head.c.map((v) => v * 255);
  og.setTransform(2, 0, 0, 2, 0, 0); og.clearRect(0, 0, 50, 50);
  drawSmallHead(og, 25, 25, 14, c, head);
  for (const el of document.getElementsByClassName('cchat-hero')) { // the head again, in a chat with nothing in it yet
    if (!el.offsetParent) continue;
    let g = heroes.get(el);
    if (!g) { const cv = document.createElement('canvas'); cv.width = cv.height = 256; el.replaceChildren(cv); heroes.set(el, (g = cv.getContext('2d'))); g.scale(2, 2); }
    g.clearRect(0, 0, 128, 128);
    drawSmallHead(g, 64, 64, 36, c, head);
  }
}

const put = (g, x, y, z, s, spinY = 0, tipX = 0, glow = 1, heat = 0, tint = null, amount = 0, growTo01 = 1) => {
  const o = g * 16, a = Math.sin(spinY / 2), b = Math.cos(spinY / 2), c = Math.sin(tipX / 2), d = Math.cos(tipX / 2);
  groups.set([x, y, z, s, c * b, d * a, -c * a, d * b, growTo01, glow, heat, 0, tint?.[0] || 0, tint?.[1] || 0, tint?.[2] || 0, amount], o);
};
// a place in the scene → on the screen, and how many pixels one unit is there
function project(x, y, z) {
  const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw), sp = Math.sin(cam.pitch), cp = Math.cos(cam.pitch);
  const px = x - cam.x, py = y - cam.y, pz = z - cam.z, X = px * cy + pz * sy, Z = -px * sy + pz * cy, Y = py * cp - Z * sp, D = cam.dist - (py * sp + Z * cp);
  const k = (FOCAL / D) * (innerHeight / 2);
  return { x: innerWidth / 2 + X * k, y: innerHeight / 2 * (1 - cam.up) - Y * k, k, near: D > 0.6 };
}
// the part of the screen the scene has to itself: under the top bar, or under an Allow card, and above the command bar
function room() {
  const card = work.needs ? $('#confirms')?.getBoundingClientRect().bottom || 0 : 0, top = Math.max(56, Math.min(card + 6, innerHeight * 0.45)), h = innerHeight - 84 - top;
  return { up: 1 - (2 * (top + h / 2)) / innerHeight, smaller: (innerHeight - 140) / h };
}

function draw(dt) {
  const calm = still(), c = clear(), W = innerWidth, H = innerHeight, aspect = W / H, inside = c && at.area >= 0;
  const go = calm ? 1 : ease(dt, 4.2);
  // ---- the camera
  const wide = { x: 0, y: 0, z: 0, dist: Math.max(FOCAL * 3.55, (FOCAL * 6.6) / aspect) };
  let to = wide;
  if (inside) {
    const p = places[at.area], ring = ringPlaces(shownItems().length, ovalOf(areas[at.area])), ry = Math.max(1.6, ...ring.map((q) => Math.abs(q[1]))) * p.size + 0.55, rx = Math.max(1.6, ...ring.map((q) => Math.abs(q[0]))) * p.size + 0.7;
    to = { x: p.at[0], y: p.at[1], z: p.at[2], dist: Math.max((FOCAL * ry) / 0.74, (FOCAL * rx) / (aspect * 0.86)) };
  }
  const space = room(); to.up = space.up; to.dist = Math.max(to.dist * (inside ? space.smaller : Math.min(space.smaller, 1.25)), to.dist);
  for (const k of ['x', 'y', 'z', 'dist', 'up']) cam[k] += (to[k] - cam[k]) * go;
  const mx = calm ? 0 : (mouse.x / W - 0.5), my = calm ? 0 : (mouse.y / H - 0.5);
  cam.yaw += ((calm ? 0 : -mx * 0.16 + 0.035 * Math.sin(t * 0.21)) - cam.yaw) * ease(dt, 3);
  cam.pitch += ((calm ? 0 : -my * 0.1 + 0.02 * Math.sin(t * 0.17)) - cam.pitch) * ease(dt, 3);
  cam.dim += ((c ? 1 : 0.42) - cam.dim) * ease(dt, 5);
  // the way the pointer went since the last frame; one that has only just come back has not gone anywhere
  const here = performance.now(), fresh = here - mouse.was > 250 || Math.hypot(mouse.x - mouse.px, mouse.y - mouse.py) > 350, from = fresh ? [mouse.x, mouse.y] : [mouse.px, mouse.py], path = Math.hypot(mouse.x - from[0], mouse.y - from[1]);
  const touching = c && !calm && grown >= 1 && path > 0.3; mouse.px = mouse.x; mouse.py = mouse.y; mouse.was = here;

  // ---- the groups
  const fade = inside ? 0.3 : 1;
  put(G.BACK, 0, 0, 0, 1, 0, 0, inside ? 0.55 : 1);
  head.glow = (head.glow ?? 1) + (fade - (head.glow ?? 1)) * go;
  const lift = calm ? 0 : 0.045 * Math.sin(t * 0.7);
  const big = settings.get('scene') === 'brain' ? HEAD * Math.max(0, Math.min(1, (head.glow - 0.3) / 0.7)) : HEAD; // in the brain the areas are close to it, so it makes room for what an area holds
  if (screens.home) { put(G.HEAD, 0, lift, 0, big, 0, 0, 1.25 * head.glow, 0, head.c, 1); put(G.GLOW, 0, lift, 0, big * (1.12 + 0.03 * Math.sin(t * 0.9) + 0.16 * head.talk * (0.6 + 0.4 * Math.sin(t * 9))), t * 0.07, 0, (0.55 + 0.7 * head.talk) * head.glow, 0, head.c, 1); }
  else { put(G.HEAD, 0, 0, 0, 0); put(G.GLOW, 0, 0, 0, HEAD, t * 0.07, 0, 0.7, 0, head.c, 1); } // one head for the whole of Orbit: on the other screens, only its light
  const hs = project(0, lift, 0); head.x = hs.x; head.y = hs.y;
  headBtn.hidden = !c || inside || !screens.home;
  headBtn.style.translate = `${hs.x.toFixed(1)}px ${hs.y.toFixed(1)}px`; headBtn.style.setProperty('--r', (HEAD * hs.k).toFixed(0) + 'px');

  const solar = scene.places === places && settings.get('scene') === 'solar', tree = settings.get('scene') === 'tree';
  const heat = { work: work.tasks ? 1 : 0, talk: work.chats || voice.on ? 1 : 0 };
  const show = (n, p, r) => { // a button over its drawing
    const want = visible(n) && !n.gone && grown > 0.72 ? 1 : 0;
    n.a += (want - n.a) * (calm ? 1 : ease(dt, want ? 6 : 12));
    n.hover += ((n.on && want ? 1 : 0) - n.hover) * (calm ? 1 : ease(dt, 10));
    n.x = p.x; n.y = p.y; n.r = r;
    const vis = n.a > 0.02 && p.near;
    if (n.shown !== vis) { n.shown = vis; n.el.hidden = !vis; }
    if (vis) { n.el.style.translate = `${p.x.toFixed(1)}px ${p.y.toFixed(1)}px`; n.el.style.opacity = n.a.toFixed(2); n.el.style.setProperty('--r', Math.max(15, r).toFixed(0) + 'px'); }
  };
  const areaAt = areas.map((a, i) => {
    const p = places[i], n = nodes.get(`area:${a.id}`), s = i * 1.9;
    const sway = calm ? [0, 0] : solar ? [0.07 * Math.sin(t * 0.24 + s), 0.05 * Math.cos(t * 0.31 + s)] : tree ? [0.05 * Math.sin(t * 0.55 + p.at[0]), 0.03 * Math.sin(t * 0.8 + s)] : [0.02 * Math.sin(t * 0.5 + s), 0.02 * Math.cos(t * 0.4 + s)];
    const chosen = inside && at.area === i, q = [p.at[0] + sway[0], p.at[1] + sway[1], p.at[2]];
    if (!solar && !tree) q[2] += (n?.hover || 0) * 0.25;
    p.lit = (p.lit ?? 1) + ((inside ? (chosen ? 1 : 0.13) : 1) - (p.lit ?? 1)) * go;
    p.heat = (p.heat || 0) + ((heat[a.id] || 0) - (p.heat || 0)) * ease(dt, 2);
    p.out = (p.out || 0) + ((chosen && (solar || !at.group) ? 1 : 0) - (p.out || 0)) * (calm ? 1 : ease(dt, chosen ? 2.6 : 7));
    const size = (chosen ? 0.86 : 1) * (1 + 0.07 * (n?.hover || 0)); p.big = (p.big ?? 1) + (size - (p.big ?? 1)) * (calm ? 1 : ease(dt, 7));
    put(G.AREA + i, ...q, p.big, solar ? t * (0.1 + 0.02 * i) : 0.05 * Math.sin(t * 0.4 + s) + (tree ? 0.08 * Math.sin(t * 0.3 + s) : 0), solar ? 0.3 : 0, p.lit * (1 + 0.35 * (n?.hover || 0)), p.heat);
    put(G.LINK + i, ...q, p.size, 0, 0, 0.9 * p.lit, 0, null, 0, p.out);
    if (n) { const e = project(...q); show(n, e, (settings.get('scene') === 'brain' ? 0.62 : p.size * (tree ? 1.05 : 1)) * e.k); }
    return q;
  });

  // ---- panels, agents and apps: close by their area, or out on its ring once you are there
  const ringOf = new Map(), moons = areas.map((a) => moonPlaces(a.items.length)), brainy = !solar && !tree;
  areas.forEach((a, i) => { const lay = (list) => ringPlaces(list.length, ovalOf(a)).forEach((p, k) => { ringOf.set(list[k].key, { p, i, k, n: list.length }); if (list[k].items) lay(list[k].items); }); lay(a.items); });
  const laid = items.map((it, k) => {
    const n = nodes.get(it.key), r = ringOf.get(it.key); if (!n || !r) return null;
    const q = areaAt[r.i], size = places[r.i].size, mine = c && at.area === r.i && shownItems().includes(it);
    const was = spread.get(it.key) || 0, now = was + ((mine ? 1 : 0) - was) * (calm ? 1 : ease(dt, mine ? 3.4 - Math.min(2, r.k * 0.16) : 6)); spread.set(it.key, now);
    // from outside, each thing in an area is one small moon of it (a blossom): as many as the number by its name
    const wave = calm ? 0 : 0.07 * Math.sin(t * 0.5 + r.i * 2 + r.k * 0.7), [mx0, my0] = moons[r.i][r.k] || [0, 0], R = size * (solar ? 1.33 + wave * 0.4 : 1.08), turn = wave;
    const near = [(mx0 * Math.cos(turn) + my0 * Math.sin(turn)) * R * (tree ? 1.1 : 1), (my0 * Math.cos(turn) - mx0 * Math.sin(turn)) * R * (tree ? 0.85 : 1), tree ? 0.45 * size : 0.1];
    const small = it.up || brainy || (inside && at.area === r.i) ? 0 : (tree ? 0.14 : 0.1) * size; // on the brain they would be lost in the folds
    const bob = calm ? 0 : 0.03, far = [r.p[0] * size + bob * Math.sin(t * 0.7 + k * 2), r.p[1] * size + bob * Math.cos(t * 0.6 + k), r.p[2] * size + (solar ? 0 : 0.8 * size)];
    if (!loose.has(it.key)) loose.set(it.key, { x: 0, y: 0, r: 0, ox: 0, oy: 0, vx: 0, vy: 0 });
    return { it, k, n, r, q, size, small, near, far, e: now * now * (3 - 2 * now), body: Object.assign(loose.get(it.key), { x: near[0], y: near[1], r: small }) };
  });
  // the moons the pointer runs into fly off, and come back
  areas.forEach((a, i) => {
    const mine = laid.filter((x) => x && x.r.i === i && x.small && x.e < 0.02);
    if (!mine.length || calm) return void laid.forEach((x) => { if (x?.r.i === i) x.body.ox = x.body.oy = x.body.vx = x.body.vy = 0; });
    if (!touching && mine.every((x) => atRest(x.body))) return;
    const e = project(...areaAt[i]), px = (v) => (v - e.x) / e.k, py = (v) => (e.y - v) / e.k;
    knock(mine.map((x) => x.body), solar ? { x: 0, y: 0, r: places[i].size } : null, touching ? { x0: px(from[0]), y0: py(from[1]), x1: px(mouse.x), y1: py(mouse.y), r: HAND / e.k } : null, dt);
  });
  laid.forEach((x) => {
    if (!x) return;
    const { it, k, n, r, q, size, small, near, far, e, body } = x, off = [body.ox, body.oy, 0.4 * Math.hypot(body.ox, body.oy)];
    const p = q.map((v, d) => v + (near[d] + off[d]) * (1 - e) + far[d] * e), s = small * (1 - e) + (it.app ? 0.0 : 0.21) * size * 1.25 * e * (1 + 0.22 * n.hover);
    put(G.ITEM + k, ...p, s, tree ? 0.5 * Math.sin(t * 0.6 + k) : t * 0.35 + k + body.ox * 4, 0.2 - body.oy * 4, (inside && at.area !== r.i ? 0.12 : 1) * (1 + 0.4 * n.hover), it.agent && runningFor(it.agent.name) ? 1 : 0);
    const pr = project(...p); show(n, pr, 0.27 * size * pr.k);
  });
  for (let k = items.length; k < ITEMS; k++) put(G.ITEM + k, 0, 0, 0, 0);

  // ---- close to the head: favourites below it, work above and beside it
  const near = (g, n, angle, wide01, tint, amount, hot) => {
    if (!n) return put(g, 0, 0, 0, 0);
    const x = Math.sin(angle) * (settings.get('scene') === 'brain' ? 1.36 : 1.95) * wide01, y = Math.cos(angle) * (settings.get('scene') === 'brain' ? 1.2 : 1.5) * wide01 + lift * 0.6, z = 0.5;
    put(g, x, y, z, 0.13 * n.a * (1 + 0.25 * n.hover) * (hot === 2 && !calm ? 1 + 0.15 * Math.sin(t * 4) : 1), tree && !tint ? 0.5 * Math.sin(t * 0.5 + g) : t * 0.5 + g, 0.2, 1.1 + 0.4 * n.hover, hot === 1 ? 0.8 : 0, tint, amount);
    const p = project(x, y, z); show(n, p, 0.14 * p.k);
  };
  for (let i = 0; i < MAX_FAVOURITES; i++) { const n = favs[i] && nodes.get(`fav:${favs[i].key}`); near(G.FAV + i, n, Math.PI - (i - (favs.length - 1) / 2) * 0.5 + (calm ? 0 : 0.02 * Math.sin(t * 0.4 + i)), 1.0, null, 0, 0); }
  const used = new Set();
  for (const [key, n] of nodes) {
    if (n.kind !== 'work') continue;
    if (n.gone && n.a < 0.03) { n.el.remove(); nodes.delete(key); continue; }
    const count = work.items.length, want = (n.slot - (count - 1) / 2) * (settings.get('scene') === 'brain' ? 0.62 : 0.72);
    n.angle = n.angle == null || calm ? want : n.angle + (want - n.angle) * ease(dt, 3);
    used.add(n.i);
    near(G.WORK + n.i, n, n.angle + (calm ? 0 : 0.03 * Math.sin(t * 0.3 + n.i)), 1, rgb(COLOUR[n.work.state]), 1, n.work.state === 'working' ? 1 : n.work.state === 'needs' ? 2 : 0);
  }
  for (let i = 0; i < 5; i++) if (!used.has(i)) put(G.WORK + i, 0, 0, 0, 0);

  const dpr = Math.min(handy ? 1 : 2, devicePixelRatio || 1);
  gl.resize(Math.round(W * dpr), Math.round(H * dpr));
  const base = settings.get('scene') === 'tree' ? [0.004, 0.012, 0.012] : [0.006, 0.008, 0.018];
  gl.draw({ groups, head: headShape(head).flat(), eyes: headEyes(head).flat(), blink: head.blink, target: [cam.x, cam.y, cam.z], yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist, focal: FOCAL, up: cam.up,
    hit: !calm && here - mouse.at < 4000 ? { from: [(from[0] - W / 2) / (H / 2), 1 - from[1] / (H / 2)], to: [(mouse.x - W / 2) / (H / 2), 1 - mouse.y / (H / 2)], on: touching, wide: (HAND * 1.7) / (H / 2), dt: Math.min(dt, 0.05) } : null, t, grown, moving: calm ? 0 : 1, dim: cam.dim, back: base });
}

// ------------------------------------------------------------------ wiring
export function initScene(opts) {
  api = opts;
  layer = document.createElement('div');
  layer.id = 'scene';
  layer.innerHTML = '<canvas aria-hidden="true"></canvas>';
  $('#wallpaper').after(layer);
  veil = document.createElement('div');
  veil.id = 'sceneNodes';
  veil.innerHTML = '<nav class="crumbs" aria-label="Where you are"></nav><button class="scene-head" type="button" aria-label="Open Claude" title="Claude (⌘J). Right-click to talk to Lyra or Atlas"><span aria-live="polite"></span></button>';
  $('#desktop').before(veil);
  crumbs = veil.querySelector('.crumbs'); headBtn = veil.querySelector('.scene-head');
  canvas = layer.querySelector('canvas');
  gl = createGlyphs(canvas) || { load() {}, resize() {}, draw() {} }; // without a graphics card the buttons are still there, over black
  const orb = document.createElement('canvas'); orb.width = orb.height = 100; $('#cmdOrb').appendChild(orb); og = orb.getContext('2d');

  headBtn.onclick = () => { sound('click'); api.focusClaude(); };
  const headMenu = (e) => { e.preventDefault(); showMenu(e.clientX, e.clientY, menu()); };
  headBtn.oncontextmenu = headMenu; $('#cmdOrb').addEventListener('contextmenu', headMenu);
  // a click on empty space goes back out
  $('#desktop').addEventListener('click', (e) => { if (e.target.id === 'desktop' && at.area >= 0 && clear()) back(); });
  addEventListener('resize', wake);
  onScreens(wake);
  addEventListener('pointermove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; mouse.at = performance.now(); if (!raf && !still()) wake(); }, { passive: true });
  document.addEventListener('visibilitychange', () => !document.hidden && wake());
  new MutationObserver(wake).observe(document.body, { attributes: true, attributeFilter: ['class'] }); // shown again, frozen, on battery, calmer
  REDUCED.addEventListener?.('change', wake);
  onClaude((type, x) => {
    if (type === 'done' && x?.text && api.frontApp() !== 'claude') finished('', x.text);
    else if (type === 'agent-done' && x.msg.text && !x.chat.name.startsWith('orbit:') && x.chat.name !== LENS_CHAT && api.frontApp() !== `chat:${x.chat.name}`) finished(x.chat.name, x.msg.text);
    if (['tasks', 'task', 'task-finished', 'busy', 'done', 'agent-chat', 'agent-done'].includes(type)) readWork();
  });
  document.addEventListener('orbit:asks', readWork);
  const heard = (s) => { voice = s || voice; readWork(); };
  bridge.onLyraState?.(heard);
  bridge.lyraGetState?.().then(heard).catch(() => {});
  bridge.onFreeze?.(() => setTimeout(readWork));
  setInterval(readWork, 60000); // finished work leaves after half an hour
  settings.subscribe((p) => {
    if ('scene' in p) { settle(); rebuildScene({ grow: true }); }
    else if (['agents', 'pinned', 'favourites'].some((k) => k in p) || (p.recents && !items.some((x) => x.app?.path === p.recents[0]))) rebuildScene();
    else if ('accent' in p || 'reduceMotion' in p) wake();
  });
  settle();
  return rebuildScene({ grow: true });
}
function menu() {
  return [
    { label: 'Open Claude', hint: '⌘J', run: () => api.focusClaude() },
    { label: 'Talk to Lyra', run: () => talkWith('lyra') }, { label: 'Talk to Atlas', run: () => talkWith('atlas') },
    { label: 'Open the Huddle', run: () => api.openPanel('huddle') },
    'sep', ...SCENES.map((s) => ({ label: `${s.name}${settings.get('scene') === s.id ? '  ✓' : ''}`, run: () => settings.set({ scene: s.id }) })),
    'sep', ...(open ? [{ label: peek ? 'Bring my panels back' : 'See the scene', hint: '⌘⇧D', run: () => togglePeek() }] : []), { label: 'Hide or show the command bar', run: () => api.toggleBar() },
  ];
}
export { AREAS, SCENES };
