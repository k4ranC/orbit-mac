// Orbit shell: boot sequence, window manager, command bar, toasts and shortcuts.
import { settings, applyTheme, speed } from './store.js';
import { upsertAgent } from './agent-list.js';
import { ICONS } from './icons.js';
import { bridge } from './bridge.js';
import { initAgentCards, showAgentCard } from './agent-card.js';
import { UsageApp } from './apps/usage.js';
import { TerminalApp } from './apps/terminal.js';
import { SettingsApp } from './apps/settings.js';
import { LauncherApp, listApps, launch, togglePin, isPinned, onAppsChanged } from './apps/launcher.js';
import { sound } from './sounds.js';
import { showMenu } from './menu.js';
import { initPalette } from './palette.js';
import { ClaudeApp } from './apps/claude-chat.js';
import { AgentChatApp } from './apps/agent-chat.js';
import { TasksApp } from './apps/tasks.js';
import { CodexApp } from './apps/codex.js';
import { ClaudeWebApp } from './apps/claude-web.js';
import { claude, onClaude, askClaude as askClaudeRaw, askAgent, startTask, findAgent, registerTools, startSelfEdit, needsRebuild, autoRestart, prepareRestart, restoreAfterRestart, runningWork, isPhoneRun, voiceBy, liveVoice, inbox, tellClaude, deliverNext, inboxWaiting, taskNotice, selfEditNotice, exactAgent, runTool, runCommand, LENS_CHAT, chatTitle, RUNS_ON } from './claude.js';
import { initLensLink } from './lens-link.js';
import { initComet } from './comet-link.js';
import { initPhone, phoneNotice } from './phone-link.js';
import { PHONE_CHAT, phonePermission } from './phone-rules.js';
import { LensApp } from './apps/lens.js';
import { initConfirms } from './confirm.js';
import { initAssist, confirmed as assistConfirmed } from './assist.js';
import { initBoard } from './board.js';
import { initLyra, liveKit } from './lyra.js';
import { initChats } from './chats.js';
import { personaIn } from './personas.js';
import { initSession } from './session.js';
import { initTiles } from './tiling.js';
import { BoardApp } from './apps/board.js';
import { MemoryApp } from './apps/memory.js';
import { StarMapApp } from './apps/star-map.js';
import { NightApp } from './apps/night.js';
import { FlightApp } from './apps/flight.js';
import { EvolveApp } from './apps/evolve.js';
import { initFreeze, toggleFreeze } from './freeze.js';
import { HuddleApp } from './apps/huddle.js';
import { CreateApp } from './apps/create.js';
import { initHuddle } from './huddle.js';
import { stepArea, sceneLook, sceneOver, initScene, rebuildScene, deskChanged, marks, togglePeek, peeking, panelSeen, originOf, sceneKey, goArea, colourOf, flyInto, decode } from './scene/nav.js';
import { sceneApps } from './scene/areas.js';
import { screens, refreshScreens, onScreens, layoutKey, openKey, barKey, tilesKey, neighbour, screenTitle } from './screens.js';

const $ = (s, r = document) => r.querySelector(s);
const SPRING = getComputedStyle(document.documentElement).getPropertyValue('--spring').trim() || 'cubic-bezier(.16,1,.3,1)';
const ms = (n) => Math.max(1, n * speed());
// Reduce motion: Orbit's own setting or the Mac's (System Settings → Accessibility → Display)
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');
const calm = () => document.body.classList.contains('reduce-motion') || REDUCED.matches;
// while any window is being carried, stretched or animated to a new place, the scene behind holds still (body.win-moving,
// read in scene/nav.js): the frames are better spent on the window
let moving = 0;
const moveStart = () => document.body.classList.toggle('win-moving', ++moving > 0);
const moveEnd = () => { moving = Math.max(0, moving - 1); document.body.classList.toggle('win-moving', moving > 0); };

export const APPS = {
  launcher: { title: 'Apps', icon: 'apps', size: [760, 560], create: LauncherApp },
  claude: { title: 'Claude', icon: 'claude', size: [520, 680], create: ClaudeApp, tabs: { claude: 'Chat', board: 'Board', claudeai: 'claude.ai' } },
  board: { title: 'Board', icon: 'board', create: BoardApp, tabOf: 'claude' }, // the cards Claude puts up
  claudeai: { title: 'Claude.ai', icon: 'web', create: ClaudeWebApp, tabOf: 'claude' },
  tasks: { title: 'Tasks', icon: 'tasks', size: [760, 560], create: TasksApp, tabs: { tasks: 'Tasks', flight: 'Activity' } },
  flight: { title: 'Flight recorder', icon: 'flight', create: FlightApp, tabOf: 'tasks' }, // what every AI did, and why (flight.js)
  terminal: { title: 'Terminal', icon: 'terminal', size: [720, 460], create: TerminalApp, multi: true },
  usage: { title: 'Usage', icon: 'usage', size: [780, 560], create: UsageApp },
  memory: { title: 'Memory', icon: 'memory', size: [560, 660], create: MemoryApp }, // the shared memory of Claude, Lyra and Atlas
  huddle: { title: 'Huddle', icon: 'huddle', size: [720, 620], create: HuddleApp }, // a call with Lyra and Atlas together (src/huddle.js)
  create: { title: 'Create', icon: 'create', size: [1240, 800], create: CreateApp }, // the 3D workshop for inventions (src/create)
  lens: { title: 'Lens', icon: 'lens', size: [1160, 740], create: LensApp }, // the camera beside a chat with Claude, and the wardrobe (src/lens)
  starmap: { title: 'Star map', icon: 'starmap', size: [1120, 760], create: StarMapApp }, // the revision plan as exams and topics that fade (assist/star-map.js)
  night: { title: 'Night shift', icon: 'night', size: [820, 720], create: NightApp }, // the next day's study pack, written overnight (assist/night.js)
  evolve: { title: 'Evolve', icon: 'evolve', size: [720, 720], create: EvolveApp }, // what Orbit thinks it should become (assist/evolve.js)
  codex: { title: 'Codex', icon: 'terminal', size: [520, 640], create: CodexApp, hidden: true, agent: 'Codex' }, // opened from its agent
  settings: { title: 'Settings', icon: 'settings', size: [560, 640], create: SettingsApp },
};

// One chat panel per agent ('chat:<name>'), added when first needed. Not enumerable, so it stays out of the scene
// (which has the agents themselves) and the command bar.
function appDef(id) {
  if (!APPS[id] && String(id).startsWith('chat:')) {
    const agent = String(id).slice(5);
    if (exactAgent(agent) && exactAgent(agent).action !== 'codex') Object.defineProperty(APPS, id, { value: { title: agent, icon: 'claude', size: [480, 640], create: AgentChatApp, agent } });
  }
  return APPS[id];
}

// ------------------------------------------------------------------ toasts
export function toast(text, title = 'Orbit', ttl = 4200, onClick) {
  const el = document.createElement('div');
  el.className = 'toast glass' + (onClick ? ' clickable' : '');
  sound('toast');
  let gone = false;
  const dismiss = () => { if (gone) return; gone = true; el.classList.add('out'); el.addEventListener('animationend', () => el.remove(), { once: true }); };
  el.onclick = () => { onClick?.(); dismiss(); };
  el._dismiss = dismiss;
  el.innerHTML = `<small></small><div></div><i class="toast-life"></i>`;
  el.querySelector('small').textContent = title;
  // from Claude, Atlas or Lyra: it wears their colour
  const who = personaIn(title);
  if (who) { el.classList.add('who'); el.style.setProperty('--who', who.color); }
  el.querySelector('div').textContent = text;
  $('#toasts').appendChild(el);
  // hovering keeps a toast up; clicking it dismisses it (or runs its action). The thin line along its bottom is the
  // time it has left: it stops while you hover, then runs out over the last 1.5 s when you move away
  let timer = setTimeout(dismiss, ttl);
  const life = el.querySelector('.toast-life');
  const timed = ttl < 60000 && !calm(); // one that stays up for ages (an alarm) has no countdown to show
  if (!timed) life.remove();
  let bar = timed ? life.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: ttl, fill: 'forwards' }) : null;
  el.onmouseenter = () => { clearTimeout(timer); bar?.pause(); };
  el.onmouseleave = () => {
    timer = setTimeout(dismiss, 1500);
    if (!bar) return;
    const left = 1 - (bar.effect.getComputedTiming().progress ?? 0);
    bar.cancel();
    bar = life.animate([{ transform: `scaleX(${left})` }, { transform: 'scaleX(0)' }], { duration: 1500, fill: 'forwards' });
  };
  const all = $('#toasts').children;
  if (all.length > 4) [...all].find((t) => !t.classList.contains('alarm'))?._dismiss?.(); // a ringing alarm stays
  return el;
}

// ------------------------------------------------------------------ ripple on every pressable thing
document.addEventListener('pointerdown', (e) => {
  const t = e.target.closest('.btn, .chip, .icon-btn, .seg button, .swatch, .win-tabs button');
  if (!t) return;
  const r = t.getBoundingClientRect();
  const size = Math.max(r.width, r.height) * 2.4;
  const rip = document.createElement('span');
  rip.className = 'ripple';
  Object.assign(rip.style, { width: size + 'px', height: size + 'px', left: e.clientX - r.left + 'px', top: e.clientY - r.top + 'px' });
  if (getComputedStyle(t).position === 'static') t.style.position = 'relative';
  t.appendChild(rip);
  rip.addEventListener('animationend', () => rip.remove(), { once: true });
  sound('click');
});

// ------------------------------------------------------------------ window manager
let zTop = 20;
let winSeq = 0;
const wins = new Set();

// where a panel flies out of and back into: its own place in the scene
const originFor = (appId) => originOf(appId);

function defaultRect(appId) {
  const [w, h] = APPS[appId].size;
  const W = innerWidth, H = innerHeight;
  const presets = {
    usage: { x: W - w - 40, y: 80 },
    settings: { x: Math.round(W / 2 - w / 2), y: Math.round(H / 2 - h / 2) },
    launcher: { x: Math.round(W / 2 - w / 2), y: Math.round(H / 2 - h / 2) - 20 },
    claude: { x: W - w - 40, y: 76 },
    tasks: { x: Math.round(W / 2 - w / 2), y: Math.round(H / 2 - h / 2) },
  };
  const p = presets[appId] || { x: Math.round(W / 2 - w / 2) + (winSeq % 5) * 28, y: Math.round(H / 2 - h / 2) + (winSeq % 5) * 28 };
  return clampRect({ x: p.x, y: p.y, w, h });
}

const EDGE = 12;   // panels keep this far from the sides
let barSpace = 84; // kept free at the bottom for the command bar; less while it is hidden (wireBarOrb)
function clampRect(r) {
  const W = innerWidth, H = innerHeight;
  const w = Math.min(r.w, W - 2 * EDGE), h = Math.min(r.h, H - 66 - barSpace);
  return { w, h, x: Math.max(EDGE, Math.min(r.x, W - w - EDGE)), y: Math.max(66, Math.min(r.y, H - h - barSpace)) };
}

function place(el, r) { Object.assign(el.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' }); }
function rectOf(el) { return { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }; }

function saveLayout(w) {
  if (APPS[w.appId].multi || tiles.isTile(w)) return; // a tile isn't where the panel itself was put
  settings.set({ [layoutKey()]: { ...(settings.get(layoutKey()) || {}), [w.appId]: rectOf(w.el) } });
}
function saveOpen() {
  settings.set({ [openKey()]: [...new Set([...wins].filter((w) => !w.minimized).map((w) => w.appId))] });
}

function refreshScene() {
  deskChanged([...wins].filter((w) => !w.minimized).length); // it steps back behind panels, and comes forward when none are left
  marks();
}

export function focusWin(w) {
  togglePeek(false); // panels put aside come back with it
  wins.forEach((o) => { o.el.classList.toggle('focused', o === w); o.el.classList.toggle('inactive', o !== w); });
  w.el.style.zIndex = ++zTop;
  tiles.focused(w);
  refreshScene();
  panelSeen(w.tab === 'claude' || !w.tab ? w.appId : w.tab);
  w.instance?.onFocus?.();
}

// restore: opening it again from the last session, at exactly this place (rect may be null: use the usual one)
export function openApp(appId, opts = {}, restore = null) {
  let def = appDef(appId);
  if (!def) return null;
  const tab = def.tabOf ? appId : null; // it lives in another panel, as a tab
  if (tab) { appId = def.tabOf; def = APPS[appId]; }
  if (!restore && (!def.multi || opts.reuse)) {
    const existing = [...wins].reverse().find((w) => w.appId === appId);
    if (existing) {
      existing.show?.(tab || appId, opts);
      if (existing.minimized) restoreWin(existing); else { focusWin(existing); pulse(existing); }
      existing.instance?.onOpenAgain?.(opts);
      return existing;
    }
  }
  if (!restore) bridge.evolveOpened?.(tab || appId);
  winSeq++;
  const el = document.createElement('section');
  el.className = 'win glass';
  el.dataset.app = appId;
  el.innerHTML = `
    <div class="win-bar">
      <div class="win-lights"><button class="win-light close" title="Close"></button><button class="win-light min" title="Minimise"></button><button class="win-light max" title="Fill"></button></div>
      <div class="win-title">${ICONS[def.icon]}<b></b><span class="win-sub"></span></div>
      <div class="win-actions"></div>
    </div>
    <div class="win-body"></div>
    <div class="win-sheen"></div>
    <div class="win-resize"></div>`;
  el.querySelector('.win-title b').textContent = def.title;
  const colour = colourOf(appId);
  el.style.setProperty('--accent', colour);
  el.style.setProperty('--accent-rgb', [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16)).join(', '));
  const saved = !def.multi && (settings.get(layoutKey()) || {})[appId];
  place(el, restore?.rect || clampRect(saved || defaultRect(appId)));
  $('#desktop').appendChild(el);

  const w = { appId, el, minimized: false, maxed: null, body: el.querySelector('.win-body') };
  w.setSub = (t) => { el.querySelector('.win-sub').textContent = t ? ' · ' + t : ''; };
  w.actions = el.querySelector('.win-actions');
  wins.add(w);
  if (!restore) tiles.sync(w); // (the last session's are tiled together, once they are all back)
  const create = (d, body, win) => d.create(body, { win, opts, openApp, toast, rebuildOrbit, selfEdit, askClaude, close: () => closeWin(w) });
  if (def.tabs) tabbed(w, def, create, tab); else w.instance = create(def, w.body, w);
  // a panel that knows how big its content is opens at least that big (as far as this screen allows),
  // even if a smaller size was saved
  w.fit = () => {
    const need = w.instance?.fitSize?.();
    if (!need || w.maxed) return;
    const now = rectOf(el);
    place(el, clampRect({ ...now, w: Math.max(now.w, need.w), h: Math.max(now.h, need.h) }));
    w.instance.onFitted?.();
  };
  if (!restore?.rect) w.fit();
  focusWin(w);
  animateIn(w);
  wireWindow(w);
  saveOpen();
  if (!restore) sound('open');
  return w;
}

function animateIn(w) {
  const { el } = w;
  const o = originFor(w.appId);
  const r = el.getBoundingClientRect();
  const dx = o.x - (r.left + r.width / 2), dy = o.y - (r.top + r.height / 2);
  flyInto(o, r, el.style.getPropertyValue('--accent'));
  el.querySelectorAll('.win-title b, .win-tabs button').forEach(decode);
  el.classList.remove('opening'); void el.offsetWidth; el.classList.add('opening');
  setTimeout(() => el.classList.remove('opening'), ms(1200));
  // 1) the empty glass frame flies out of its place in the scene, 2) the content rises in (the .stagger children)
  w.body.style.opacity = '0';
  // transform and opacity only (no blur filter), so the whole flight runs on the compositor
  el.animate([
    { transform: `translate(${dx}px, ${dy}px) scale(.12)`, opacity: 0 },
    { opacity: 1, offset: 0.35 },
    { transform: 'none', opacity: 1 },
  ], { duration: ms(720), easing: SPRING });
  w.body.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: ms(420), delay: ms(220), easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' })
    .finished.then(() => (w.body.style.opacity = ''));
  setTimeout(() => (w.body.style.opacity = ''), ms(230));
}

function animateTo(w, scale = 0.12) {
  const o = originFor(w.appId);
  const r = w.el.getBoundingClientRect();
  const dx = o.x - (r.left + r.width / 2), dy = o.y - (r.top + r.height / 2);
  return w.el.animate([
    { transform: 'none', opacity: 1 },
    { opacity: 1, offset: 0.4 },
    { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0 },
  ], { duration: ms(420), easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' }).finished;
}

function pulse(w) {
  w.el.animate([{ scale: '1' }, { scale: '1.025' }, { scale: '1' }], { duration: ms(420), easing: 'ease-out' });
}

const closedStack = [];
export function reopenClosed() {
  const c = closedStack.pop();
  if (!c) return toast('Nothing to reopen.', 'Orbit', 1800);
  const w = openApp(c.appId, c.opts);
  if (w && tiles.isTile(w)) w.maxed = c.rect || w.maxed;
  else if (w && c.rect) { place(w.el, clampRect(c.rect)); w.fit(); }
}

export async function closeWin(w) {
  if (!wins.has(w)) return;
  wins.delete(w);
  closedStack.push({ appId: w.appId, opts: w.instance?.reopenOpts || {}, rect: tiles.isTile(w) ? w.maxed : rectOf(w.el) });
  if (closedStack.length > 10) closedStack.shift();
  sound('close');
  refreshScene();
  tiles.sync();
  w.instance?.unmount?.();
  await animateTo(w, 0.2);
  w.el.remove();
  focusNext();
  saveOpen();
}

// a panel has gone: the one that was under it comes to the front
function focusNext() {
  const next = [...wins].filter((o) => !o.minimized && !o.away).sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0];
  if (next) focusWin(next);
  return next;
}

async function minimizeWin(w) {
  if (w.minimized) return;
  sound('close');
  w.minimized = true;
  w.el.classList.remove('focused');
  tiles.sync();
  await animateTo(w);
  w.el.style.display = 'none';
  // the topmost window still showing comes to the front, as when one is closed
  if (!focusNext()) refreshScene();
  saveOpen();
}

function restoreWin(w) {
  w.minimized = false;
  w.el.getAnimations().forEach((a) => a.cancel());
  w.el.style.display = '';
  tiles.sync(w);
  focusWin(w);
  animateIn(w);
  saveOpen();
}

// A panel with tabs: its parts are panels of their own (their create in APPS), each made the first time it is looked at and
// kept as it was after that. w.instance stands for whichever is showing.
function tabbed(w, def, create, first) {
  const pages = new Map(), row = document.createElement('div');
  row.className = 'win-tabs'; row.setAttribute('role', 'tablist');
  w.el.querySelector('.win-title b').replaceWith(row);
  const saved = {}; // the state of tabs not opened yet, from the last session
  const page = (id) => {
    let p = pages.get(id);
    if (p) return p;
    const body = document.createElement('div'), actions = document.createElement('div');
    body.className = 'win-page'; actions.className = 'win-page-actions';
    w.body.appendChild(body); w.actions.appendChild(actions);
    p = { body, actions, sub: '' };
    pages.set(id, p);
    const win = Object.create(w, { body: { value: body }, actions: { value: actions }, setSub: { value: (t) => { p.sub = t; if (w.tab === id) w.setSub(t); } } });
    p.instance = create(APPS[id], body, win) || {};
    if (saved[id]) { p.instance.setState?.(saved[id]); delete saved[id]; }
    return p;
  };
  w.show = (id) => {
    if (!def.tabs[id] || w.tab === id) return;
    const order = Object.keys(def.tabs), dir = Math.sign(order.indexOf(id) - order.indexOf(w.tab)) || 1, moved = !!w.tab;
    w.tab = id;
    const p = page(id);
    pages.forEach((q) => { q.body.hidden = q.actions.hidden = q !== p; });
    w.setSub(p.sub);
    row.querySelectorAll('button').forEach((b) => { const on = b.dataset.tab === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    if (!moved) return;
    p.body.animate([{ opacity: 0, transform: `translateX(${dir * 26}px)` }, { opacity: 1, transform: 'none' }], { duration: ms(420), easing: 'cubic-bezier(.16,1,.3,1)' });
    p.instance.onResize?.();
  };
  for (const [id, name] of Object.entries(def.tabs)) {
    const b = document.createElement('button');
    Object.assign(b, { type: 'button', textContent: name, onclick: () => { w.show(id); w.instance.onFocus?.(); } });
    b.dataset.tab = id; b.dataset.hand = 'ok'; b.setAttribute('role', 'tab');
    row.appendChild(b);
  }
  const now = () => pages.get(w.tab)?.instance;
  w.instance = {
    get reopenOpts() { return now()?.reopenOpts || {}; },
    onFocus: () => now()?.onFocus?.(), onResize: () => now()?.onResize?.(), onOpenAgain: (o) => now()?.onOpenAgain?.(o),
    fitSize: () => now()?.fitSize?.(), onFitted: () => now()?.onFitted?.(), busy: () => [...pages.values()].some((p) => p.instance.busy?.()),
    getState: () => ({ tab: w.tab, pages: { ...saved, ...Object.fromEntries([...pages].map(([id, p]) => [id, p.instance.getState?.()]).filter(([, s]) => s)) } }),
    setState(s) {
      const all = s.pages || { [w.appId]: s }; // (saved before it had tabs)
      for (const [id, x] of Object.entries(all)) { if (pages.has(id)) pages.get(id).instance.setState?.(x); else if (def.tabs[id]) saved[id] = x; }
      if (s.tab) w.show(s.tab);
    },
    unmount: () => pages.forEach((p) => p.instance.unmount?.()),
  };
  page(w.appId); // its main part is always there
  w.show(first || w.appId);
}

const AREA = () => ({ x: EDGE, y: 66, w: innerWidth - 2 * EDGE, h: innerHeight - 66 - barSpace });
function snapRect(kind) {
  const A = AREA(), g = 10, half = Math.floor((A.w - g) / 2);
  return {
    fill: A,
    left: { x: A.x, y: A.y, w: half, h: A.h },
    right: { x: A.x + half + g, y: A.y, w: A.w - half - g, h: A.h },
  }[kind];
}
// snap a window to an edge (or fill); the size before snapping comes back on restore or when dragged away
function snapWin(w, kind) {
  if (tiles.isTile(w)) { if (kind === 'left' || kind === 'right') tiles.edge(w, kind); else tiles.full(w, kind === 'fill'); sound('snap'); return; }
  if (kind === 'restore') { w.snap = null; if (w.maxed) { const to = w.maxed; w.maxed = null; animateRect(w, to, true); } return; }
  w.snap = kind;
  if (!w.maxed) w.maxed = rectOf(w.el);
  animateRect(w, snapRect(kind));
  sound('snap');
}

// send a panel to another screen: it slides off this edge and opens there (a terminal starts again in its folder)
export async function moveToScreen(w, ref) {
  if (!w || !wins.has(w)) return { error: 'No such panel' };
  const r = await bridge.screenTool(ref, 'open_panel', { panel: w.tab || w.appId, opts: w.instance?.reopenOpts || {}, fresh: !!APPS[w.appId].multi, arriving: true });
  if (r.local) return { result: 'It is already on this screen' };
  if (r.error) { toast(r.error, 'Orbit', 4000); sound('error'); return r; }
  const dest = screens.list.find((s) => s.number === r.screen?.number);
  const dir = dest?.where === 'left' ? -1 : dest?.where === 'main' ? (screens.self.where === 'left' ? 1 : -1) : 1;
  wins.delete(w); refreshScene(); tiles.sync(); w.instance?.unmount?.(); sound('snap');
  await w.el.animate([{ transform: 'none', opacity: 1 }, { transform: `translateX(${dir * innerWidth * 0.6}px) scale(.9)`, opacity: 0 }], { duration: ms(380), easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' }).finished;
  w.el.remove();
  focusNext();
  saveOpen();
  return { result: `Moved ${APPS[w.appId].title} to the ${r.screen?.name || 'other'} screen` };
}

// Moving or resizing a window smoothly (snap, fill, arrange), the FLIP way: it is laid out once at its final place
// and size, then a transform makes it look as it was and animates to none. Only transform changes on the way, so the
// content isn't laid out again every frame, and the panel hears onResize once, at the end.
function animateRect(w, to, save) {
  const { el } = w;
  // already on its way somewhere: start from where it is seen now
  const flying = el.getAnimations().filter((a) => a.id === 'rect');
  let from = rectOf(el);
  if (flying.length) { const v = el.getBoundingClientRect(), d = $('#desktop').getBoundingClientRect(); from = { x: v.left - d.left, y: v.top - d.top, w: v.width, h: v.height }; flying.forEach((a) => a.cancel()); }
  place(el, to);
  const sx = from.w / (to.w || 1), sy = from.h / (to.h || 1);
  const a = el.animate([
    { transformOrigin: '0 0', transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${sx}, ${sy})` },
    { transformOrigin: '0 0', transform: 'none' },
  ], { duration: ms(560), easing: SPRING, id: 'rect' });
  moveStart();
  return a.finished.then(() => true, () => false).then((done) => {
    moveEnd();
    if (!done || !wins.has(w)) return; // cancelled by the next move, which finishes the job
    w.instance?.onResize?.();
    if (typeof save === 'function') save(); else if (save) saveLayout(w);
  });
}

// lay every visible window out in a tidy grid (tiled ones: even shares)
export function arrangeAll() {
  if (tiles.on()) { tiles.balance(); sound('snap'); return; }
  const vis = [...wins].filter((w) => !w.minimized);
  if (!vis.length) return;
  togglePeek(false);
  const A = AREA(), g = 14;
  const cols = Math.ceil(Math.sqrt(vis.length)), rows = Math.ceil(vis.length / cols);
  const cw = (A.w - g * (cols - 1)) / cols, ch = (A.h - g * (rows - 1)) / rows;
  vis.forEach((w, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    w.maxed = null; w.snap = null;
    setTimeout(() => animateRect(w, { x: Math.round(A.x + c * (cw + g)), y: Math.round(A.y + r * (ch + g)), w: Math.round(cw), h: Math.round(ch) }, true), i * 50);
  });
  sound('snap');
}

function toggleMax(w) {
  if (tiles.isTile(w)) { tiles.full(w); sound('snap'); return; }
  const from = rectOf(w.el);
  let to;
  if (w.maxed) { to = w.maxed; w.maxed = null; w.snap = null; } else { w.maxed = from; to = AREA(); w.snap = 'fill'; }
  animateRect(w, to, () => { if (!w.maxed) saveLayout(w); });
}

let snapEl = null;
function showSnap(kind, r = kind && snapRect(kind)) {
  if (!snapEl) { snapEl = document.createElement('div'); snapEl.id = 'snapPreview'; $('#desktop').appendChild(snapEl); }
  if (!r) { snapEl.classList.remove('on'); return; }
  place(snapEl, r);
  snapEl.style.zIndex = zTop + 1;
  snapEl.classList.add('on');
}

function wireWindow(w) {
  const { el } = w;
  el.addEventListener('pointerdown', () => { if (!el.classList.contains('focused')) focusWin(w); }, true);
  el.querySelector('.win-light.close').onclick = () => closeWin(w);
  el.querySelector('.win-light.min').onclick = () => minimizeWin(w);
  el.querySelector('.win-light.max').onclick = () => toggleMax(w);
  el.querySelector('.win-bar').addEventListener('dblclick', (e) => { if (!e.target.closest('button')) toggleMax(w); });
  el.querySelector('.win-bar').addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const others = screens.list.filter((s) => s.orbit && s.id !== screens.self.id);
    const safe = w.appId !== 'terminal'; // moving or closing a terminal ends what runs in it: the mouse for that
    showMenu(e.clientX, e.clientY, [
      ...others.map((s) => ({ label: `Move to ${screenTitle(s).toLowerCase()}`, hint: others.length === 1 ? '⌃⌥⌘→' : '', run: () => moveToScreen(w, s.number), hand: safe })),
      ...(others.length ? ['sep'] : []),
      { label: 'Snap left', hint: '⌃⌥←', run: () => snapWin(w, 'left'), hand: true }, { label: 'Snap right', hint: '⌃⌥→', run: () => snapWin(w, 'right'), hand: true },
      { label: (tiles.isTile(w) ? tiles.isFull(w) : w.maxed) ? 'Restore size' : 'Fill the screen', run: () => toggleMax(w), hand: true },
      'sep', { label: 'Minimise', hint: '⌘M', run: () => minimizeWin(w), hand: true }, { label: 'Close', hint: '⌘W', run: () => closeWin(w), hand: safe },
    ]);
  });

  // drag by the title bar: the window lifts slightly while held and settles with a spring when dropped
  el.querySelector('.win-bar').addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button, input')) return;
    const sx = e.clientX, sy = e.clientY, r0 = rectOf(el);
    let moved = false;
    const bar = e.currentTarget;
    bar.setPointerCapture(e.pointerId);
    let snap = null;
    // while carried, the window moves by `translate` only (no layout each frame); left and top are set once, on
    // the drop. It leans a little (at most 1.5°) into fast sideways movement and straightens as it slows.
    let base = null, at = null, vx = 0, lastX = sx, lastT = performance.now(), tilt = 0, raf = 0;
    const lean = () => {
      vx *= 0.86;
      tilt += (Math.max(-1.5, Math.min(1.5, vx * 0.9)) - tilt) * 0.25;
      el.style.rotate = Math.abs(tilt) < 0.02 ? '' : `${tilt.toFixed(3)}deg`;
      raf = requestAnimationFrame(lean);
    };
    const move = (ev) => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      if (!moved) {
        moved = true; if (!tiles.isTile(w)) w.snap = null; el.classList.add('dragging'); moveStart(); el.animate([{ scale: '1' }, { scale: '1.012' }], { duration: ms(220), easing: SPRING, fill: 'forwards' });
        el.getAnimations().filter((a) => a.id === 'rect').forEach((a) => a.finish());
        base = { x: el.offsetLeft, y: el.offsetTop };
        if (!calm()) raf = requestAnimationFrame(lean);
        if (w.maxed && !tiles.isTile(w)) {
          // dragging a snapped window away gives it its old size back, under the pointer
          const old = w.maxed; w.maxed = null;
          const fx = (sx - r0.x) / r0.w;
          r0.x = sx - old.w * fx; r0.w = old.w; r0.h = old.h;
          el.style.width = old.w + 'px'; el.style.height = old.h + 'px';
          w.instance?.onResize?.();
        }
      }
      at = dragPos(r0, dx, dy);
      el.style.translate = `${at.x - base.x}px ${at.y - base.y}px`;
      const now = performance.now();
      vx = vx * 0.6 + ((ev.clientX - lastX) / Math.max(1, now - lastT)) * 0.4; // px per ms
      lastX = ev.clientX; lastT = now;
      const kind = ev.clientX < 14 ? 'left' : ev.clientX > innerWidth - 14 ? 'right' : ev.clientY < 60 ? 'fill' : null;
      if (tiles.isTile(w) && !kind) { snap = null; showSnap(null, tiles.at(ev.clientX, ev.clientY, w)?.rect); } // let go here to change places
      else if (kind !== snap) { snap = kind; showSnap(kind); }
    };
    const up = (ev) => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      bar.removeEventListener('pointercancel', up);
      if (!moved) return;
      moved = false; // pointerup and pointercancel can both come
      cancelAnimationFrame(raf);
      el.classList.remove('dragging');
      el.getAnimations().forEach((a) => a.cancel());
      // commit: the place it was carried to becomes its real left/top
      el.style.translate = '';
      if (at) { el.style.left = at.x + 'px'; el.style.top = at.y + 'px'; }
      el.style.rotate = '';
      el.animate([{ scale: '1.012', rotate: `${tilt}deg` }, { scale: '1', rotate: '0deg' }], { duration: ms(520), easing: SPRING });
      moveEnd();
      showSnap(null);
      if (tiles.isTile(w)) { if (snap) snapWin(w, snap); else tiles.drop(w, ev.clientX, ev.clientY); }
      else if (snap) { w.maxed = { x: r0.x, y: r0.y, w: r0.w, h: r0.h }; snapWin(w, snap); }
      else saveLayout(w);
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
  });

  el.querySelector('.win-resize').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY, r0 = rectOf(el);
    const h = e.currentTarget;
    h.setPointerCapture(e.pointerId);
    el.classList.add('resizing');
    moveStart();
    const move = (ev) => {
      el.style.width = Math.max(300, r0.w + ev.clientX - sx) + 'px';
      el.style.height = Math.max(200, r0.h + ev.clientY - sy) + 'px';
      w.instance?.onResize?.();
    };
    // let go, cancelled (the system took the pointer) or capture lost: the stretch ends once, whichever comes first
    const ends = ['pointerup', 'pointercancel', 'lostpointercapture'];
    const up = () => {
      h.removeEventListener('pointermove', move); ends.forEach((t) => h.removeEventListener(t, up));
      el.classList.remove('resizing'); moveEnd();
      w.maxed = null; w.snap = null; saveLayout(w);
    };
    h.addEventListener('pointermove', move);
    ends.forEach((t) => h.addEventListener(t, up));
  });
}

// a panel held at r0 and carried dx, dy: part of its title bar always stays on screen
const dragPos = (r0, dx, dy) => ({ x: Math.max(-r0.w + 120, Math.min(innerWidth - 120, r0.x + dx)), y: Math.max(56, Math.min(innerHeight - 60, r0.y + dy)) });
function dragTo(el, r0, dx, dy) {
  const p = dragPos(r0, dx, dy);
  el.style.left = p.x + 'px';
  el.style.top = p.y + 'px';
}
let toggleHands = () => toast('Hand controls couldn\'t load.', 'Hand controls', 4000); // set once they have (boot)
// Hand controls (src/hands.js) hold, carry, stretch and throw panels through this. Any of them may have been closed
// from the keyboard while it was held.
const handPanels = {
  at: (el) => [...wins].find((w) => !w.minimized && w.el.contains(el)) || null,
  focus: (w) => { if (wins.has(w) && !w.el.classList.contains('focused')) focusWin(w); },
  // a snapped panel gets its old size back under the hand, as with the mouse
  lift(w, px) {
    if (!wins.has(w)) return null;
    let r = rectOf(w.el);
    if (!tiles.isTile(w)) w.snap = null;
    if (w.maxed && !tiles.isTile(w)) {
      const old = w.maxed; w.maxed = null;
      r = { x: px - old.w * ((px - r.x) / r.w), y: r.y, w: old.w, h: old.h };
      place(w.el, r);
      w.instance?.onResize?.();
    }
    w.el.classList.add('dragging', 'hand-held');
    return r;
  },
  drag: (w, r0, dx, dy) => { if (wins.has(w)) dragTo(w.el, r0, dx, dy); },
  drop(w) {
    w.el.classList.remove('dragging', 'hand-held');
    if (!wins.has(w)) return;
    if (tiles.isTile(w)) { const r = rectOf(w.el); tiles.drop(w, r.x + r.w / 2, r.y + r.h / 2); } else saveLayout(w);
  },
  hold(w) { w.el.classList.add('dragging', 'hand-held'); return rectOf(w.el); },
  // two fingers flicked sideways: the next panel (dir 1) or the one before, or, with none showing, the scene's areas
  step(dir) {
    const list = [...wins].filter((w) => !w.minimized);
    if (!list.length || peeking()) return stepArea(dir);
    if (list.length < 2) return false;
    const w = list[(list.indexOf(focusedWin()) + dir + list.length) % list.length];
    focusWin(w); pulse(w);
    return true;
  },
  // a closed hand: out of an area, or the panels aside, or, if they were, back
  aside() { if (!sceneKey({ key: 'Escape' })) togglePeek(true); },
  point: sceneLook, over: sceneOver,
  // stretched about its middle, which follows the hands
  stretch(w, r0, scale, dx, dy) {
    if (!wins.has(w)) return;
    const width = Math.max(300, Math.min(innerWidth - 2 * EDGE, r0.w * scale)), height = Math.max(200, Math.min(innerHeight - 66 - barSpace, r0.h * scale));
    const x = r0.x + (r0.w - width) / 2 + dx, y = r0.y + (r0.h - height) / 2 + dy;
    place(w.el, { w: width, h: height, x: Math.max(-width + 120, Math.min(innerWidth - 120, x)), y: Math.max(56, Math.min(innerHeight - 60, y)) });
    w.instance?.onResize?.();
  },
  settle(w) { w.el.classList.remove('dragging', 'hand-held'); if (!wins.has(w)) return; if (tiles.isTile(w)) return tiles.sync(); w.maxed = null; w.snap = null; saveLayout(w); },
  // to the screen on that side; else that half of this one. A terminal only snaps: on another screen it would start
  // again, ending what runs in it
  throwTo(w, dir, r0) {
    w.el.classList.remove('dragging', 'hand-held');
    if (!wins.has(w)) return;
    const to = APPS[w.appId].multi ? null : neighbour(dir, false);
    if (to) return void moveToScreen(w, to.number).then((r) => { if (r?.error && wins.has(w)) animateRect(w, clampRect(r0), true); });
    if (!tiles.isTile(w)) w.maxed = r0;
    snapWin(w, dir);
  },
};

// Tiling (src/tiling.js): while it is on, the panels share the screen without overlapping
const tiles = initTiles({
  wins, settings, place, rectOf, animateRect, clampRect, area: AREA, key: tilesKey, toast: (text) => toast(text, 'Tiling', 1800),
  // w, or else the panel used last, gets the keyboard. In an empty space nothing has it
  refocus(w) { if (w) focusWin(w); else if (!focusNext()) { document.activeElement?.blur?.(); refreshScene(); } },
});

// none while the panels are put aside: ⌘W and the like never act on one that can't be seen
export function focusedWin() { return peeking() ? undefined : [...wins].find((w) => w.el.classList.contains('focused')); }

// ------------------------------------------------------------------ the focused window's sheen
// A faint light on the front window's glass that follows the pointer (.win-sheen, a radial gradient at --mx/--my).
// Set on that one small element, not the window, so nothing inside it has its style worked out again; once a frame
// at most, and only while the pointer is over or near the window.
{
  let px = 0, py = 0, raf = 0, lit = null;
  const draw = () => {
    raf = 0;
    const w = calm() ? null : document.querySelector('#desktop > .win.focused');
    const sheen = w?.querySelector(':scope > .win-sheen');
    if (lit && lit !== sheen) lit.classList.remove('on');
    lit = sheen;
    if (!sheen) return;
    const r = w.getBoundingClientRect(), m = 60;
    const near = px > r.left - m && px < r.right + m && py > r.top - m && py < r.bottom + m;
    sheen.classList.toggle('on', near);
    if (near) { sheen.style.setProperty('--mx', `${Math.round(px - r.left)}px`); sheen.style.setProperty('--my', `${Math.round(py - r.top)}px`); }
  };
  addEventListener('pointermove', (e) => { px = e.clientX; py = e.clientY; if (!raf) raf = requestAnimationFrame(draw); }, { passive: true });
}

// ------------------------------------------------------------------ command bar
// Claude is one panel across all screens: if the panel is already open on another screen, what you
// type here goes to that panel (and that screen comes forward) instead of opening a second one here.
async function panelElsewhere(appId, { minimized = false } = {}) {
  if ([...wins].some((w) => w.appId === appId)) return null;
  if (!screens.multi) return null;
  for (const s of screens.list) {
    if (!s.orbit || s.id === screens.self.id) continue;
    const r = await bridge.screenTool(s.number, 'get_status', { reveal: false }).catch(() => null);
    try { const st = JSON.parse(r.result); if (st.openPanels.includes(appId) || (minimized && st.minimizedPanels?.includes(appId))) return s; } catch {}
  }
  return null;
}
// ⌘K / ⌘J: there is one Claude panel. If it is open on any screen (even minimised), that screen comes forward with the
// keyboard in Claude's input box; a new panel opens here only when there is none anywhere.
async function focusClaude() {
  if (document.activeElement?.tagName === 'WEBVIEW') document.activeElement.blur();
  if ([...wins].some((w) => w.appId === 'claude')) { openApp('claude', { reuse: true }); return; }
  const there = await panelElsewhere('claude', { minimized: true }).catch(() => null);
  if (there) {
    const r = await bridge.screenTool(there.number, 'open_panel', { panel: 'claude', focus: true }).catch((e) => ({ error: e.message }));
    if (!r?.error) return;
  }
  openApp('claude', { reuse: true });
}
// an agent's chat is one panel across all screens, like Claude's: an open one is focused where it is, and a new
// one opens on this screen (where the user clicked or pressed the key)
async function openAgentChat(name) {
  const id = exactAgent(name)?.action === 'codex' ? 'codex' : `chat:${name}`;
  if (!appDef(id)) return;
  if (![...wins].some((w) => w.appId === id)) {
    const there = await panelElsewhere(id, { minimized: true }).catch(() => null);
    if (there) {
      const r = await bridge.screenTool(there.number, 'open_panel', { panel: id, focus: true }).catch((e) => ({ error: e.message }));
      if (!r?.error) return there;
    }
  }
  openApp(id, { reuse: true })?.instance?.onFocus?.();
}
async function askClaude(text) {
  const there = await panelElsewhere('claude');
  if (there) {
    const r = await bridge.screenTool(there.number, 'ask_claude', { text });
    if (!r.error) { toast(`Sent to Claude on your ${there.name} screen.`, 'Claude', 2200); return; }
  }
  askClaudeRaw(text); openApp('claude', { reuse: true });
}
async function selfEdit(request, big, repair, phone, voice) { // voice: the live voice it was asked for through
  try {
    const t = await startSelfEdit(request, big, repair, phone, voice);
    toast('Claude is changing Orbit. It reloads by itself when done.', 'Orbit', 4000, () => openApp('tasks', { reuse: true, taskId: t.id }));
    return t;
  } catch (e) { toast(e.message, 'Orbit', 7000); sound('error'); }
}
function giveTask(agent, task, big, phone, voice) {
  if (agent.action === 'self') return selfEdit(task, big, false, phone, voice);
  // Codex never runs in the background or on a routed request: only on what is typed into its own panel
  if (agent.action === 'codex') { openAgentChat(agent.name); toast('Codex only runs on what you type in its panel.', 'Codex', 4000); return null; }
  const t = startTask(agent, task, { big, phone, voice, permissionMode: phone ? phonePermission(settings.get('agentPermission') || 'acceptEdits') : undefined });
  toast(`${agent.name} is on it.`, 'Tasks', 2600, () => openApp('tasks', { reuse: true, taskId: t.id }));
  return t;
}

const ACTIONS = [
  { title: 'See the scene, or bring panels back', icon: 'spark', hint: '⌘⇧D', keywords: ['desktop', 'hide panels', 'show desktop', 'home', 'clear'], run: () => togglePeek() },
  { title: 'Arrange windows', icon: 'spark', hint: '⌘⇧A', keywords: ['tile', 'tidy', 'grid'], featured: true, run: () => arrangeAll() },
  { title: 'Tile panels', icon: 'spark', hint: '⌃⌥T', keywords: ['tiling', 'tiles', 'window manager', 'side by side', 'split'], run: () => tiles.toggle() },
  { title: 'Keyboard shortcuts', icon: 'spark', hint: '⌘/', keywords: ['help', 'keys', 'hotkeys'], featured: true, run: () => toggleCheatSheet(true) },
  { title: 'New terminal', icon: 'terminal', hint: '⌘T', keywords: ['shell', 'claude code'], run: () => openApp('terminal') },
  { title: 'Reopen closed window', icon: 'refresh', hint: '⌘⇧T', keywords: ['undo close'], run: () => reopenClosed() },
  { title: 'Set up Orbit', icon: 'spark', keywords: ['welcome', 'setup', 'accounts', 'permissions', 'name'], run: () => openWelcome() },
  { title: 'Close all windows', icon: 'spark', keywords: ['clear', 'clean'], run: () => [...wins].forEach(closeWin) },
  { title: 'Toggle UI sounds', icon: 'spark', keywords: ['sound', 'mute', 'audio'], run: () => { settings.set({ sounds: !settings.get('sounds') }); toast(`Sounds ${settings.get('sounds') ? 'on' : 'off'}.`, 'Orbit', 1800); } },
  { title: 'Switch Orbit mode', icon: 'spark', keywords: ['desktop', 'full screen', 'fullscreen'], run: async () => { const c = await bridge.getConfig(); const n = await bridge.setConfig({ mode: c.mode === 'desktop' ? 'fullscreen' : 'desktop' }); toast(n.mode === 'desktop' ? 'Orbit is now your desktop.' : 'Orbit is now full screen.', 'Orbit', 2500); } },
  { title: 'Move window to the other screen', icon: 'spark', hint: '⌃⌥⌘→', keywords: ['screen', 'monitor', 'display', 'send'], run: () => { const w = focusedWin(), to = neighbour('right'); if (!to) return toast('Orbit is only on one screen right now.', 'Orbit', 2500); if (w) moveToScreen(w, to.number); } },
  { title: 'Orbit on every screen', icon: 'spark', keywords: ['screens', 'monitors', 'displays', 'multiple'], run: async () => { const c = await bridge.getConfig(); const n = await bridge.setConfig({ screens: c.screens === 'all' ? 'main' : 'all' }); toast(n.screens === 'all' ? 'Orbit now spans every screen.' : 'Orbit is now only on the main screen.', 'Orbit', 2500); } },
  { title: 'Claude history', icon: 'history', keywords: ['chats', 'past', 'resume', 'conversations', 'sessions'], run: () => openApp('claude', { reuse: true, history: true }) },
  { title: 'Freeze or thaw every AI', icon: 'freeze', hint: '⌃⌥F', keywords: ['stop', 'panic', 'kill switch', 'thaw', 'unfreeze', 'microphone', 'camera'], run: () => toggleFreeze() },
  { title: 'Hand controls', icon: 'hand', hint: '⌃⌥H', keywords: ['camera', 'gestures', 'webcam', 'air', 'hologram'], run: () => toggleHands() },
  { title: 'Comet settings', icon: 'spark', hint: '⌃⌥Space', keywords: ['comet', 'cursor', 'pointer', 'companion', 'dictate', 'walk through'], run: () => openApp('settings', { reuse: true, section: 'comet' }) },
  { title: 'Quit Orbit', icon: 'power', keywords: ['exit', 'close orbit'], run: () => bridge.quit() },
];

function wireCommandBar() {
  const bar = $('#commandBar'), input = $('#cmdInput');
  input.addEventListener('focus', () => bar.classList.add('focus'));
  input.addEventListener('blur', () => bar.classList.remove('focus'));
  initPalette({ bar, input, openApp, APPS, actions: ACTIONS, askClaude, giveTask, askAgentChat: (name, text) => { askAgent(name, text); openAgentChat(name); }, toast });
  const ph = () => (input.placeholder = `Search, or ask Claude, ${settings.get('name') || 'friend'}`);
  ph(); settings.subscribe((p) => 'name' in p && ph());
}

// The orb is the head, small: a press puts the panels aside so the scene can be seen, and brings them back. Its menu can
// tuck the bar away into the corner; each screen remembers its own.
function wireBarOrb() {
  const bar = $('#commandBar'), input = $('#cmdInput'), orb = $('#cmdOrb');
  let min = null;
  const sync = () => {
    const to = settings.get(barKey()) === 'min';
    if (to === min) return;
    const first = min === null; // as it was left, without the animation
    min = to;
    if (first) bar.style.transition = 'none';
    if (min) input.blur();
    bar.classList.toggle('min', min);
    document.body.classList.toggle('bar-min', min); // hides the suggestions
    barSpace = min ? 12 : 84;
    tiles.sync();
    if (first) { void bar.offsetWidth; bar.style.transition = ''; }
  };
  sync();
  settings.subscribe(sync);
  onScreens(sync);
  orb.onclick = () => { if (min) { sound('open'); return settings.set({ [barKey()]: '' }); } togglePeek(); };
}

// ------------------------------------------------------------------ shortcut cheat sheet
const SHORTCUTS = [
  ['⌥Space', 'Bring Orbit forward / send it back'], ['⌘K / ⌘J', 'Claude (⌘K works from any app)'], ['⌃⌥L', 'Talk to Lyra or Atlas (whoever you last talked to): start, carry on after "hold on", or end (from any app); also ends a Huddle'], ['⌃⌥K', 'Cut in on a Huddle (from any app)'], ['⌃⌥F', 'Freeze: stop every AI, camera and microphone in Orbit; again to thaw (from any app)'], ['⌃⌥H', 'Hand controls: the camera on or off (from any app)'], ['Thumb + middle pinch', 'Hand controls: right click (first finger held clear)'],['⌃⌥Space', 'Comet, once it\'s on in Settings: hold and ask, tap to type, with ⇧ to dictate; Esc stops it (from any app)'], ['⌘O', 'Apps'],
  ['⌘T', 'New terminal'], ['⌘W', 'Close window'], ['⌘M', 'Minimise window'], ['⌘⇧T', 'Reopen closed window'],
  ['⌘⇧A', 'Arrange windows'], ['⌃⌥← / →', 'Snap window left / right'], ['⌃⌥↑', 'Fill the screen'], ['⌃⌥↓', 'Restore size'], ['⌃⌥⌘← / →', 'Move window to the next screen'],
  ['⌃⌥T', 'Tiling: panels share the screen without overlapping; again to turn it off'], ['Tiling: ⌃⌥ arrows', 'Go to the panel that way; with ⇧, change places with it'], ['Tiling: ⌃⌥Enter', 'One panel full, or back'], ['Tiling: ⌃⌥− / =', 'Narrower / wider; with ⇧, shorter / taller'], ['Tiling: ⌃⌥R', 'Side by side, or one above the other'], ['Tiling: ⌃⌥1–3', 'Three spaces; with ⇧, send the panel there'],
  ['1 to 6', 'Go to that part of the scene, then to what is in it; 0 or Esc goes back'], ['⌘1–6', 'The same, from anywhere'], ['⌘⇧D', 'Put your panels aside to see the scene, or bring them back'], ['⌘Enter', 'Ask Claude from the command bar'], ['Agent: task', 'In the command bar, gives that agent a task'], ['⌘,', 'Settings'], ['⌘= / ⌘−', 'Terminal text size'], ['Click the head', 'Claude'], ['Click the small head', 'See the scene, or bring your panels back'], ['Right-click', 'Menus on everything in the scene, the head included'],
];
let sheet = null;
function toggleCheatSheet(force) {
  if (sheet && force !== true) { const s = sheet; sheet = null; s.classList.add('out'); setTimeout(() => s.remove(), 250); return; }
  if (sheet) return;
  sheet = document.createElement('div');
  sheet.id = 'cheatSheet';
  sheet.innerHTML = `<div class="cheat glass"><div class="label">Keyboard shortcuts</div><div class="cheat-grid"></div><div class="cheat-foot">Press Esc to close</div></div>`;
  const g = sheet.querySelector('.cheat-grid');
  SHORTCUTS.forEach(([k, d], i) => { const r = document.createElement('div'); r.className = 'cheat-row'; r.style.setProperty('--i', i); r.innerHTML = '<kbd></kbd><span></span>'; r.firstChild.textContent = k; r.lastChild.textContent = d; g.appendChild(r); });
  sheet.onclick = (e) => { if (e.target === sheet) toggleCheatSheet(); };
  document.body.appendChild(sheet);
  sound('open');
}

// ------------------------------------------------------------------ top bar
function wireTopbar() {
  document.querySelectorAll('[data-icon]').forEach((b) => (b.innerHTML = ICONS[b.dataset.icon]));
  document.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => openApp(b.dataset.open, { reuse: true })));
  const tick = () => {
    const d = new Date();
    $('#clockTime').textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: !settings.get('clock24') });
    $('#clockDate').textContent = d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  };
  tick(); setInterval(tick, 1000);
}

// ------------------------------------------------------------------ which screen is this
function wireScreenChip() {
  const chip = $('#screenChip');
  if (!chip) return;
  const upd = () => {
    chip.hidden = !screens.multi;
    chip.querySelector('.chip-label').textContent = screenTitle(screens.self).replace(' screen', '');
    chip.title = `${screenTitle(screens.self)}${screens.self.label ? ' · ' + screens.self.label : ''}`;
  };
  upd(); onScreens(upd);
  chip.onclick = (e) => {
    const r = chip.getBoundingClientRect();
    const w = focusedWin();
    const others = screens.list.filter((s) => s.orbit && s.id !== screens.self.id);
    showMenu(r.left, r.bottom + 6, [
      ...(w ? others.map((s) => ({ label: `Send ${APPS[w.appId].title} to ${screenTitle(s).toLowerCase()}`, run: () => moveToScreen(w, s.number) })) : []),
      ...(w && others.length ? ['sep'] : []),
      { label: 'Arrange this screen', hint: '⌘⇧A', run: arrangeAll },
      ...others.map((s) => ({ label: `Arrange ${screenTitle(s).toLowerCase()}`, run: () => bridge.screenTool(s.number, 'arrange_windows', {}) })),
    ]);
  };
}

// ------------------------------------------------------------------ shortcuts
const IS_MAC = /Mac/i.test(navigator.platform || navigator.userAgent);
function wireKeys() {
  // capture phase, so shortcuts still work while a terminal has focus; on the Mac only ⌘ counts, so
  // Ctrl-keys keep their usual meaning inside terminals
  addEventListener('keydown', (e) => {
    const mod = IS_MAC ? e.metaKey : e.ctrlKey;
    const k = e.key.toLowerCase();
    const typing = /input|textarea/i.test(document.activeElement?.tagName) || document.activeElement?.closest?.('.xterm');
    if (e.key === 'Escape' && sheet) { toggleCheatSheet(); return; }
    if (!typing && !mod && !e.ctrlKey && !e.altKey && !document.querySelector('.ctx-menu, .agent-card') && sceneKey(e)) { e.preventDefault(); return; }
    if (mod && e.shiftKey && k === 'd') { e.preventDefault(); togglePeek(); return; }
    if (e.ctrlKey && e.altKey && e.metaKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const w = focusedWin(), to = neighbour(e.key === 'ArrowLeft' ? 'left' : 'right');
      if (w && to) { e.preventDefault(); moveToScreen(w, to.number); }
      return;
    }
    if (e.ctrlKey && e.altKey && !e.metaKey) {
      // main.js takes ⌃⌥H system-wide; this is for when another app already has it (⌥ changes e.key, so by position)
      if (e.code === 'KeyF' && !e.repeat) { e.preventDefault(); toggleFreeze(); return; } // likewise
      if (e.code === 'KeyH' && !e.repeat) { e.preventDefault(); toggleHands(); return; }
      if (e.code === 'KeyT' && !e.repeat) { e.preventDefault(); tiles.toggle(); return; }
      if (tiles.on()) { if (tiles.key(e)) { e.preventDefault(); e.stopPropagation(); } return; }
      const w = focusedWin();
      const kind = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'fill', Enter: 'fill', ArrowDown: 'restore' }[e.key];
      if (w && kind) { e.preventDefault(); snapWin(w, kind); }
      return;
    }
    if ((mod && (e.key === '/' || e.key === '?')) || (!typing && e.key === '?')) { e.preventDefault(); toggleCheatSheet(); return; }
    if (mod && e.shiftKey && k === 't') { e.preventDefault(); reopenClosed(); return; }
    if (mod && e.shiftKey && k === 'a') { e.preventDefault(); arrangeAll(); return; }
    if (mod && k === 'm') { e.preventDefault(); const w = focusedWin(); if (w) minimizeWin(w); return; }
    if (mod && (k === 'k' || k === 'j')) { e.preventDefault(); focusClaude(); }
    else if (mod && e.key.toLowerCase() === 'w') { e.preventDefault(); const w = focusedWin(); if (w) closeWin(w); }
    else if (mod && e.key === ',') { e.preventDefault(); openApp('settings', { reuse: true }); }
    else if (mod && e.key.toLowerCase() === 't' && !e.shiftKey) { e.preventDefault(); openApp('terminal'); }
    else if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); openApp('launcher', { reuse: true }); }
    else if (mod && /^[1-9]$/.test(e.key)) {
      if (goArea(+e.key - 1)) e.preventDefault();
    }
  }, true);
}

// ------------------------------------------------------------------ Claude: notifications + the tools it can use
// Reloading or restarting Orbit pauses whatever is running (it is saved and picks up again afterwards), so it
// never happens behind the user's back: with work running, Orbit says so and waits for a click.
function restartOrbit(kind = 'reload', { force, except } = {}) {
  const all = runningWork(except);
  const w = kind === 'rebuild' ? { count: all.tasks.length, text: all.taskText } : all; // a rebuild only warns about tasks
  if (w.count && !force) {
    toast(`${w.text[0].toUpperCase()}${w.text.slice(1)}. ${kind === 'rebuild' ? 'Restarting' : 'Reloading'} Orbit pauses ${w.count === 1 ? 'it' : 'them'}; ${w.count === 1 ? 'it picks' : 'they pick'} up again afterwards. Click to ${kind === 'rebuild' ? 'rebuild and restart' : 'reload'} anyway.`, 'Orbit', 12000, () => restartOrbit(kind, { force: true }));
    return false;
  }
  inbox.hold = true;
  kind === 'rebuild' ? bridge.rebuild(!!force && w.count > 0) : bridge.reload();
  if (kind === 'rebuild') inbox.hold = false; // unless it was built ahead, the build comes first; Orbit keeps working until it quits
  return true;
}
// Settings' Rebuild button and the command bar
function rebuildOrbit() {
  if (bridge.demo) return toast('This works in the Mac app.', 'Orbit');
  if (restartOrbit('rebuild')) toast('Rebuilding Orbit. It closes and reopens by itself, and your chats are kept.', 'Orbit', 9000);
}
let reloadWhenIdle = null; // an Orbit change waiting for running work to finish before it reloads
function checkPendingReload() {
  if (!reloadWhenIdle || runningWork().count) return;
  reloadWhenIdle = null; inbox.hold = true;
  toast('Everything finished. Reloading Orbit to apply the update…', 'Orbit updated', 2500);
  setTimeout(() => bridge.reload(), 1800);
}
// Orbit's automatic messages to Claude go to the screen whose Claude panel is open (else the main screen)
async function claudeLivesHere() {
  if ([...wins].some((w) => w.appId === 'claude')) return true;
  if (await panelElsewhere('claude').catch(() => null)) return false;
  return screens.home;
}
let delivering = false;
async function deliverInbox() {
  if (delivering || !inboxWaiting() || claude.busy || inbox.hold) return;
  delivering = true;
  try { if (await claudeLivesHere()) deliverNext(); } finally { delivering = false; }
}

function wireClaude() {
  onClaude((type, t) => {
    if (type === 'agent-done' && (t.chat.name === PHONE_CHAT || t.chat.name.startsWith('orbit:past:'))) checkPendingReload(); // read on the phone: no toast here
    else if (type === 'agent-done') {
      const lens = t.chat.name === LENS_CHAT, id = lens ? 'lens' : `chat:${t.chat.name}`;
      if (focusedWin()?.appId !== id && t.msg.text) toast(t.msg.text.slice(0, 200), chatTitle(t.chat.name), 6000, () => (lens ? openApp('lens', { reuse: true }) : openAgentChat(t.chat.name)));
      checkPendingReload();
    }
    if (type === 'agent-asked') toast(`The ${t} agent asked Claude for help.`, 'Orbit', 3500, focusClaude);
    if (type === 'self-updated') {
      const others = runningWork(t.id);
      const undo = 'It can be undone in the Tasks panel.';
      if (!t.files?.length) {
        toast('Claude looked but made no changes to Orbit.', 'Orbit', 5000, () => openApp('tasks', { reuse: true, taskId: t.id }));
        tellClaude(selfEditNotice(t, 'No files changed, so Orbit did not reload.'));
      } else if (needsRebuild(t.files) && t.repair) {
        toast('Automatic fix made. Orbit tries the rebuild again once no task is running.', 'Orbit updated', 6000, () => openApp('tasks', { reuse: true, taskId: t.id }));
        tellClaude(selfEditNotice(t, `This was Orbit's automatic fix for a failed rebuild. Orbit tries the rebuild again by itself once no task is running. ${undo}`));
      } else if (needsRebuild(t.files) && autoRestart.on) {
        toast('Orbit was updated. It rebuilds and restarts by itself once no task is running or queued.', 'Orbit updated', 6000, () => openApp('tasks', { reuse: true, taskId: t.id }));
        tellClaude(selfEditNotice(t, `It changed parts that need a rebuild. Orbit rebuilds and restarts by itself once no background task is running or queued (chat replies and terminal commands don't delay it); the user doesn't need to do anything. ${undo}`));
      } else if (needsRebuild(t.files)) {
        toast(`Orbit was updated, including parts that need a restart.${others.tasks.length ? ` Note: ${others.taskText}; restarting pauses ${others.tasks.length === 1 ? 'it' : 'them'} until Orbit is back.` : ''} Click to rebuild and restart.`, 'Orbit updated', 15000, () => restartOrbit('rebuild')); // warns again if tasks are running by then
        tellClaude(selfEditNotice(t, `It changed parts that need a rebuild and restart to take effect. Orbit showed ${settings.get('name') || 'the user'} a "click to rebuild and restart" notice${others.tasks.length ? ` and warned them that ${others.taskText}` : ''}; nothing restarts until they choose to. ${undo}`));
      } else if (others.count) {
        reloadWhenIdle = t.id;
        toast(`Orbit was updated, but ${others.text}. Orbit reloads once ${others.count === 1 ? 'it finishes' : 'they finish'}. Click to reload now: running work pauses and picks up again afterwards.`, 'Orbit updated', 15000, () => { reloadWhenIdle = null; restartOrbit('reload', { force: true }); });
        tellClaude(selfEditNotice(t, `Orbit has not reloaded yet because ${others.text}; it reloads by itself once that work is done (the user can also reload now). ${undo}`));
      } else {
        // the message waits in the inbox and reaches Claude after the reload
        tellClaude(selfEditNotice(t, `Orbit reloaded itself to apply it (your conversation was kept). ${undo}`));
        inbox.hold = true;
        toast('Orbit was updated. Reloading…', 'Orbit updated', 2500); setTimeout(() => bridge.reload(), 1800);
      }
    }
    // asked for out loud: Lyra or Atlas says how it went too (a change to Orbit once it is committed, just above)
    if (t?.voice && (type === 'self-updated' || (type === 'task-finished' && t.status !== 'stopped' && !(t.self && t.status === 'done')))) liveKit.work.taskOver(t, { reloading: inbox.hold });
    if (type === 'task-finished' && t.self && t.status === 'error') tellClaude(selfEditNotice(t));
    else if (type === 'task-finished' && !t.self && (t.status === 'done' || t.status === 'error')) tellClaude(taskNotice(t));
    if (type === 'task-finished' || type === 'tasks' || (type === 'busy' && !t)) checkPendingReload();
    if (type === 'inbox' || (type === 'busy' && !t)) setTimeout(deliverInbox, 600);
    if (type === 'task-finished' && t.self && t.status === 'done') return;
    if (type === 'task-finished') {
      if (t.status === 'done') toast(`${t.agent} finished: ${(t.text || t.result || '').split('\n').filter(Boolean).pop()?.slice(0, 160) || t.prompt}`, 'Task done', 8000, () => openApp('tasks', { reuse: true, taskId: t.id }));
      else if (t.status === 'error') { toast(`${t.agent} hit a problem. Click to see why.`, 'Task failed', 8000, () => openApp('tasks', { reuse: true, taskId: t.id })); sound('error'); }
    }
    if (type === 'done' && focusedWin()?.appId !== 'claude' && t.text) toast(t.text.slice(0, 200), 'Claude', 6000, () => openApp('claude', { reuse: true }));
  });
  // self-repair: a failed syntax check or build gets one fix task at a time (auto-restart.js allows two), started
  // by the main screen once no other task is running, and the rebuild is tried again when it ends
  let repairing = false;
  const repairRebuild = async () => {
    if (repairing || !screens.home) return;
    repairing = true;
    try {
      const r = await bridge.rebuildRepair?.();
      if (!r) return;
      if (r.taskId) {
        const t = claude.tasks.find((x) => x.id === r.taskId);
        // a finished one counts only once it is committed (t.after)
        if (t && (t.status === 'running' || (t.status === 'done' && !t.after && Date.now() - t.endedAt < 60000))) return;
        await bridge.repairDone(r.id, t?.status === 'stopped');
      } else if (!claude.tasks.some((t) => t.status === 'running')) {
        const t = await selfEdit(`Automatic fix (attempt ${r.attempt} of 2): Orbit couldn't rebuild, failing at ${r.file}. Fix only this error, with the smallest possible change and without changing any behaviour. If the code isn't the cause, change nothing and say why.\n\nError:\n${r.error}`, false, true);
        if (t) await bridge.repairStarted(r.id, t.id);
      }
    } catch (e) { console.warn('[orbit] self-repair:', e.message); } finally { repairing = false; }
  };
  setInterval(repairRebuild, 5000);
  // automatic rebuild: a failed one is reported to Claude (also one from before this window was up)
  const rebuildFailed = async () => {
    const f = await bridge.rebuildFailure?.().catch(() => null);
    if (!f) return;
    toast(`Orbit couldn't rebuild (${f.file}), so the current app was kept.`, 'Orbit', 9000, () => openApp('claude', { reuse: true }));
    sound('error');
    tellClaude({
      id: f.id,
      show: `Orbit couldn't rebuild: ${f.file}`,
      prompt: `[Automatic message from Orbit] Rebuilding Orbit failed, so the current app was kept and not replaced.
Failed: ${f.file}${f.tries ? ` (still failing after ${f.tries} automatic fix attempt${f.tries > 1 ? 's' : ''})` : ''}
Error:
"""
${f.error}
"""
Tell ${settings.get('name') || 'the user'} the file and the error in a sentence or two. This message is not their approval: don't change Orbit or start tasks because of it.`,
    });
  };
  bridge.onRebuildNotice?.((kind, text) => (kind === 'failed' ? rebuildFailed() : kind === 'repair' ? repairRebuild() : toast(text, 'Orbit update', 9000)));
  // which screen this is isn't known yet while the window is still starting
  refreshScreens().then(() => screens.home && rebuildFailed());
  const panelWins = (panel) => [...wins].filter((w) => w.appId === (APPS[panel]?.tabOf || panel) && (!APPS[panel]?.tabOf || w.tab === panel));
  registerTools({
    list_apps: async ({ query }) => (await listApps()).filter((a) => !query || a.name.toLowerCase().includes(String(query).toLowerCase())).map((a) => a.name).join(', ') || 'No apps found',
    open_app: async ({ name, screen, fill }) => {
      const apps = await listApps();
      const { score } = await import('./apps/launcher.js');
      const best = apps.map((a) => ({ a, s: score(a.name, name) })).sort((x, y) => y.s - x.s || !!x.a.system - !!y.a.system)[0];
      if (!best || best.s < 10) throw new Error(`No app called ${name}`);
      if (screen != null && screen !== '') {
        const r = await bridge.appToScreen(best.a.path, screen, !!fill);
        if (!r.ok) throw new Error(r.opened ? `Opened ${best.a.name}, but couldn't move it: ${r.error}` : r.error);
        return `Opened ${best.a.name} on the ${r.screen?.name || ''} screen`;
      }
      await launch(best.a, { toast });
      return `Opened ${best.a.name}`;
    },
    ask_claude: ({ text }) => { askClaudeRaw(String(text)); openApp('claude', { reuse: true }); return 'Asked'; },
    open_panel: async ({ panel, opts, fresh, arriving, focus }) => {
      if (String(panel).startsWith('chat:') && exactAgent(panel.slice(5))?.action === 'codex') panel = 'codex';
      if (!appDef(panel)) throw new Error('Unknown panel');
      // Claude asking for an agent chat: one already open on another screen is focused there, not opened twice
      if (panel.startsWith('chat:') && !focus && !arriving) {
        const there = await openAgentChat(panel.slice('chat:'.length));
        return there ? `It was already open on the ${there.name} screen; brought it forward` : `Opened ${APPS[panel].title}`;
      }
      const w = openApp(panel, { ...(opts || {}), reuse: !fresh });
      if (focus && w) setTimeout(() => wins.has(w) && w.instance?.onFocus?.(), 60);
      if (arriving) sound('snap');
      return `Opened ${APPS[panel].title}`;
    },
    list_screens: async () => {
      await refreshScreens();
      const rows = [];
      for (const s of screens.list) {
        let panels = '';
        if (s.id === screens.self.id) panels = [...wins].filter((w) => !w.minimized).map((w) => w.appId).join(', ');
        else if (s.orbit) { const r = await bridge.screenTool(s.number, 'get_status', { reveal: false }); try { panels = JSON.parse(r.result).openPanels.join(', '); } catch {} }
        rows.push(`${s.number}. ${s.name}${s.label ? ` (${s.label})` : ''}, ${s.width}×${s.height}${s.id === screens.self.id ? ', the user is here' : ''}${s.orbit ? '' : ', Orbit is off on this screen'}: ${panels || 'no panels open'}`);
      }
      return rows.join('\n');
    },
    move_panel: async ({ panel, to, from }) => {
      if (from != null && from !== '') {
        const r = await bridge.screenTool(from, 'move_panel', { panel, to: /^\d+$/.test(String(to)) ? to : String(to), reveal: false });
        if (!r.local) { if (r.error) throw new Error(r.error); return r.result; }
      }
      const w = panelWins(panel)[0];
      if (!w) throw new Error(`${APPS[panel]?.title || panel} isn't open on this screen; pass from`);
      const r = await moveToScreen(w, to);
      if (r.error) throw new Error(r.error);
      return r.result;
    },
    close_panel: ({ panel }) => { const list = panel === 'all' ? [...wins] : panelWins(panel); list.forEach(closeWin); return `Closed ${list.length}`; },
    arrange_windows: () => { arrangeAll(); return 'Arranged'; },
    snap_panel: ({ panel, position }) => { const w = panelWins(panel)[0] || openApp(panel, { reuse: true }); setTimeout(() => snapWin(w, position), 300); return 'Snapped'; },
    open_terminal: ({ folder, command, background, timeout }) => {
      if (background) { if (!command) throw new Error('A background run needs a command'); return runCommand({ command: String(command), folder, timeout }); }
      openApp('terminal', { cwd: folder, command });
      return 'Opened a terminal';
    },
    list_agents: () => settings.get('agents').map((d) => `${d.name}: ${(d.agents || []).map((a) => `${a.name} (${a.path})`).join(', ')}`).join('\n'),
    improve_orbit: async ({ request, large, phone, voice }, runId) => { const t = await selfEdit(String(request), large === true, false, !!phone || isPhoneRun(runId), liveVoice(voiceBy(runId) || voice)); return t ? `Started changing Orbit${t.model ? ` (on ${t.model})` : ''}; it reloads when done` : 'Could not start'; },
    rebuild_orbit: () => { if (!bridge.requestRebuild) throw new Error('Rebuilding works once Orbit has been updated and restarted.'); return bridge.requestRebuild(); },
    // phone: allowed on the phone, so it never skips permissions, whatever Settings says
    start_agent_task: ({ agent, task, large, phone, voice }, runId) => { phone = !!phone || isPhoneRun(runId); const a = findAgent(agent); if (!a) throw new Error(`No agent called ${agent}`); if (a.action === 'codex') throw new Error('Codex only runs on what the user types in its panel; it takes no tasks'); const t = giveTask(a, task, large === true, phone, liveVoice(voiceBy(runId) || voice)); return `Started a task for ${a.name}${t?.model ? ` (on ${t.model})` : ''}`; },
    add_agent: ({ name, folder, department, description }) => {
      const n = String(name).trim(), dept = String(department || 'Other').trim();
      if (!n || !folder) throw new Error('An agent needs a name and a folder');
      const r = upsertAgent(settings.get('agents'), { name: n, path: String(folder), desc: String(description || ''), department: dept });
      settings.set({ agents: r.agents });
      return `${r.updated ? 'Updated' : 'Added'} ${n} ${r.updated ? 'in' : 'to'} ${r.department}`;
    },
    remove_agent: ({ name }) => {
      const n = String(name).toLowerCase();
      const agents = structuredClone(settings.get('agents'));
      let found = false;
      // the removed entry is kept (with its department), so it can be put back
      const gone = agents.flatMap((d) => (d.agents || []).filter((a) => a.name.toLowerCase() === n && a.action !== 'self').map((a) => ({ at: Date.now(), department: d.name, agent: a })));
      if (gone.length) localStorage.setItem('orbit.deleted-agents.v1', JSON.stringify([...JSON.parse(localStorage.getItem('orbit.deleted-agents.v1') || '[]'), ...gone]));
      agents.forEach((d) => { const before = (d.agents || []).length; d.agents = (d.agents || []).filter((a) => a.name.toLowerCase() !== n || a.action === 'self'); found ||= d.agents.length !== before; });
      if (!found) throw new Error(`No agent called ${name}`);
      settings.set({ agents: agents.filter((d) => d.agents.length) });
      return `Removed ${name}`;
    },
    list_agent_tasks: () => claude.tasks.slice(0, 10).map((t) => `${t.agent} [${t.status}]: ${t.prompt}${t.status !== 'running' ? ' → ' + String(t.text || t.error || '').slice(-200) : ''}`).join('\n') || 'No tasks yet',
    set_theme: ({ accent, scene }) => { const p = {}; if (/^#[0-9a-f]{6}$/i.test(accent || '')) p.accent = accent; if (['solar', 'tree', 'brain'].includes(scene)) p.scene = scene; settings.set(p); return 'Theme updated'; },
    notify: ({ text }) => { toast(String(text), 'Claude'); return 'Shown'; },
    get_status: () => JSON.stringify({ time: new Date().toString(), screen: screens.self.name, screens: screens.list.length, openPanels: [...wins].filter((w) => !w.minimized).map((w) => w.appId), minimizedPanels: [...wins].filter((w) => w.minimized).map((w) => w.appId), runningTasks: claude.tasks.filter((t) => t.status === 'running').map((t) => `${t.agent}: ${t.prompt}`) }),
  });
}

// ------------------------------------------------------------------ the last session
// a terminal comes back in its folder; only Claude Code is started in it again, never some other command
function reopen(p, rect) {
  let def = appDef(p.appId);
  if (def?.tabOf) { p = { ...p, appId: def.tabOf, state: { tab: p.appId, pages: p.state ? { [p.appId]: p.state } : {} } }; def = APPS[p.appId]; } // it was a panel of its own
  if (!def || (!def.multi && [...wins].some((w) => w.appId === p.appId))) return null;
  const opts = { ...(p.opts || {}), restoring: true };
  const claudeCode = [settings.get('claudeCommand'), settings.get('terminalCommand'), 'claude'].filter(Boolean);
  if (p.appId === 'terminal' && opts.command && !claudeCode.some((c) => opts.command === c || opts.command.startsWith(c + ' --resume '))) delete opts.command;
  return openApp(p.appId, opts, { rect });
}
// minimised as it was, without the animation
function hideNow(w) {
  w.minimized = true;
  w.el.classList.remove('focused');
  w.el.style.display = 'none';
  tiles.sync();
  refreshScene();
  saveOpen();
}
// gone to another screen's window
function dropWin(w) {
  wins.delete(w); w.instance?.unmount?.(); w.el.remove(); refreshScene(); tiles.sync();
  focusNext();
  saveOpen();
}

// ------------------------------------------------------------------ boot
function replayIntro() {
  document.body.classList.remove('booted', 'hiding');
  void document.body.offsetWidth;
  document.body.classList.add('booted');
}

// asks for a name and helps with the accounts (welcome.js); also in the command bar as "Set up Orbit"
const openWelcome = () => import('./welcome.js').then((m) => m.showWelcome({ openApp, toast, shortcuts: () => toggleCheatSheet(true) })).catch((e) => console.warn('[orbit] welcome:', e));

async function boot() {
  applyTheme();
  wireTopbar();
  wireCommandBar();
  wireKeys();
  bridge.onHideRequest(() => { document.body.classList.add('hiding'); setTimeout(() => bridge.hide(), 260); });
  bridge.onShown(replayIntro);
  wireClaude();
  initAgentCards({ toast, openApp });
  initFreeze({ toast }); // before anything here that opens a camera or a microphone
  initAssist({ toast, openApp }).catch((e) => console.warn('[orbit] assistant tools:', e));
  initBoard({ openApp });
  initChats(); // list_chats, search_chats and read_chat (src/chats.js)
  initLensLink({ openApp }); // the wardrobe's photo cards, and Claude's one look through Lens's camera
  initHuddle({ toast, openPanel: () => openApp('huddle', { reuse: true }) }); // before Lyra, so the mic buttons find it
  initLyra({ toast, openSettings: () => openApp('settings', { reuse: true, section: 'live' }), claudeScreen: async () => ([...wins].some((w) => w.appId === 'claude') ? screens.self.id : (await panelElsewhere('claude', { minimized: true }).catch(() => null))?.id ?? null),
    frontChat: () => [...wins].filter((w) => !w.minimized && w.appId.startsWith('chat:')).sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0]?.appId.slice(5) || '' });
  // loaded apart from the rest: if hand controls can't load, Orbit still starts
  import('./hands.js').then((m) => {
    m.initHands({ toast, panels: handPanels, openSettings: () => openApp('settings', { reuse: true, section: 'hands' }) });
    toggleHands = m.toggleHands;
  }).catch((e) => console.warn('[orbit] hand controls:', e));
  try { initComet({ toast }); } catch (e) { console.warn('[orbit] comet:', e); } // the companion beside the pointer (comet/index.js)
  try { initPhone(); } catch (e) { console.warn('[orbit] phone:', e); } // Orbit on the phone (phone/index.js)
  document.addEventListener('orbit:self-edit', (e) => selfEdit(e.detail));
  // a toast from a module that can't import this one (rich.js, about a link it would not open)
  document.addEventListener('orbit:toast', (e) => { const d = e.detail || {}; if (d.text) toast(String(d.text), d.title || 'Orbit', d.ttl || 4200); });
  document.addEventListener('orbit:focus-claude', focusClaude);
  document.addEventListener('orbit:agent-chat', (e) => openAgentChat(e.detail));
  bridge.onUiFallback(() => toast('Your edited interface failed to start, so Orbit is running its last built version. Undo the last change in Tasks, or ask Claude to fix it.', 'Orbit', 15000, () => openApp('tasks', { reuse: true })));
  // Orbit itself is an agent, so Claude can be asked to change it
  await refreshScreens();
  document.body.dataset.screen = screens.self.where;
  wireScreenChip();
  initScene({
    apps: APPS, toast, focusClaude, openAgentChat, launch: (a) => launch(a, { toast }), agentCard: showAgentCard,
    openPanel: (id, opts) => openApp(id, { reuse: true, ...opts }), opened: (id) => [...wins].some((w) => w.appId === id), frontApp: () => { const w = focusedWin(); return w?.tab || w?.appId; },
    pins: async () => { // the scene doesn't wait long for the Mac's apps: they join it when they are read
      let late = false;
      const all = listApps().then((l) => { if (late) rebuildScene(); return l; }, () => []);
      const list = await Promise.race([all, new Promise((r) => setTimeout(() => { late = true; r([]); }, 800))]);
      return sceneApps(list, settings.get('pinned'), settings.get('recents'));
    },
    toggleBar: () => settings.set({ [barKey()]: settings.get(barKey()) === 'min' ? '' : 'min' }),
    panelMenu(id) {
      const mine = [...wins].filter((w) => w.appId === id);
      return [{ label: mine.length ? 'Show' : 'Open', run: () => openApp(id, { reuse: true }), hand: true }, ...Object.entries(APPS[id].tabs || {}).slice(1).map(([t, name]) => ({ label: `Open ${name}`, run: () => openApp(t, { reuse: true }), hand: true })),
        ...(APPS[id].multi ? [{ label: 'New window', run: () => openApp(id), hand: true }] : []),
        ...(mine.length ? [{ label: mine.length > 1 ? `Close ${mine.length} windows` : 'Close', run: () => mine.forEach(closeWin), hand: id !== 'terminal' }] : [])];
    },
    appMenu: (a) => [{ label: `Open ${a.name}`, run: () => launch(a, { toast }), hand: true }, { label: isPinned(a) ? 'Unpin' : 'Pin to the scene', run: () => togglePin(a, toast), hand: true }, { label: 'Show in Finder', run: () => bridge.showInFinder(a.path), hand: true }],
  }).catch((e) => console.warn('[orbit] scene:', e));
  onAppsChanged(() => rebuildScene());
  wireBarOrb(); // once it is known which screen this is
  // a change to Orbit that couldn't be pushed to its GitHub repo
  const pushFailed = (text) => text && toast(text, 'GitHub', 9000);
  bridge.onPushNotice?.(pushFailed);
  if (screens.home) setTimeout(() => bridge.pushNotice?.().then(pushFailed), 2000);
  bridge.selfInfo().then((info) => {
    if (!screens.home) return;
    const ag = settings.get('agents');
    const has = ag.some((d) => (d.agents || []).some((a) => a.action === 'self'));
    if (!has && info.sourceDir) settings.set({ agents: [...ag, { name: 'System', color: '#ffb547', agents: [{ name: 'Orbit', path: info.sourceDir, desc: 'Orbit itself', action: 'self' }] }] });
    // the Codex agent, in System; added only once too
    if (!settings.get('codexSeeded')) {
      const list = structuredClone(settings.get('agents'));
      if (!list.some((d) => (d.agents || []).some((a) => a.action === 'codex' || a.name === 'Codex'))) {
        let sys = list.find((d) => d.name === 'System');
        if (!sys) list.push((sys = { name: 'System', color: '#ffb547', agents: [] }));
        sys.agents.push({ name: 'Codex', path: '', desc: 'OpenAI’s coding agent', action: 'codex' });
      }
      settings.set({ agents: list, codexSeeded: true });
    }
  });
  bridge.onOpenApp((id) => APPS[id] && openApp(id, { reuse: !APPS[id].multi }));
  bridge.onFocusClaude?.(focusClaude);
  bridge.onAction((name) => ({ shortcuts: () => toggleCheatSheet(true), arrange: arrangeAll, reload: () => restartOrbit('reload'), rebuild: rebuildOrbit })[name]?.());
  // before a reload or quit: save the conversation and running tasks; once up again, pick them back up and pass
  // on any results that arrived for Claude (a moment later, once every screen's panels are open)
  const session = initSession({ wins, reopen, snapRect, clampRect, focus: focusWin, hide: hideNow, drop: dropWin, placed: tiles.start });
  bridge.onPrepareRestart?.(() => { session.flush(); prepareRestart(); });
  addEventListener('beforeunload', session.flush);
  const last = await session.load();
  restoreAfterRestart(undefined, last?.aliases);
  // phone: the question came from a request typed on the phone, so it also hears what came of it
  // by: the live voice that asked, which is told when the task finishes
  // job: the voice's job the card was for, which is given what came of it and goes on (src/voice-threads.js)
  initConfirms(async (tool, args, held, phone, by, job) => {
    const say = phone ? (text, title, ...rest) => { phoneNotice(text, title); return toast(text, title, ...rest); } : toast;
    let outcome;
    try {
      let told = 'Done';
      if (await assistConfirmed(tool, args, (text, ...rest) => { told = text; return say(text, ...rest); }, held)) return void (job && await liveKit.work.carryOn(job, { result: told }));
      const r = await runTool(tool, ['start_agent_task', 'improve_orbit'].includes(tool) ? { ...args, phone: phone || undefined, voice: liveVoice(by) } : args);
      outcome = { result: typeof r === 'string' ? r : JSON.stringify(r ?? 'Done') };
      if (phone && !job) phoneNotice(typeof r === 'string' ? r : 'Done');
    } catch (e) { say(e.message, 'Orbit', 7000); outcome = { error: e.message }; }
    if (!job || RUNS_ON.has(tool)) return void (phone && job && outcome.result && phoneNotice(outcome.result));
    const done = await liveKit.work.carryOn(job, outcome);
    if (!done || done.status === 'stopped') return;
    if (phone) phoneNotice(done.result, `${by} · Claude`);
    else if (!liveKit.onCall()) toast(done.result, `${by} · Claude`, 12000); // (on a call they are told out loud)
  }, (job, what) => liveKit.work.refused(job, what));
  setTimeout(deliverInbox, 3500);
  // battery saver: a calmer scene and lighter glass while on battery
  const power = (onBattery) => document.body.classList.toggle('low-power', !!onBattery && settings.get('batterySaver'));
  let onBatt = false;
  bridge.onPower((b) => { onBatt = b; power(b); });
  settings.subscribe((p) => { if ('batterySaver' in p) power(onBatt); });
  // keep windows on screen when the display changes
  addEventListener('resize', () => { clearTimeout(boot.rt); boot.rt = setTimeout(() => tiles.on() ? tiles.sync() : wins.forEach((w) => { if (w.minimized) return; const r = rectOf(w.el), c = w.snap ? snapRect(w.snap) : clampRect(r); if (c.x !== r.x || c.y !== r.y || c.w !== r.w || c.h !== r.h) animateRect(w, c); }), 300); });
  bridge.onStepBack(() => { document.body.classList.add('stepping-back'); setTimeout(() => document.body.classList.remove('stepping-back'), 400); });

  await new Promise((r) => setTimeout(r, settings.get('reduceMotion') ? 0 : 950));
  document.body.classList.remove('booting');
  document.body.classList.add('booted');
  setTimeout(() => $('#boot').remove(), 900);

  // only what was open before comes back: no default panels
  const saved = settings.get(openKey());
  const first = screens.home && saved == null && last?.legacy !== false;
  session.restore((saved || []).filter((id) => appDef(id) && !APPS[id].multi));
  bridge.booted();
  if (!screens.home && saved == null) { settings.set({ [openKey()]: [] }); setTimeout(() => toast(`Orbit is on this screen too. Send a window here with ⌃⌥⌘ and an arrow, or ask Claude to put something on your ${screens.self.name} screen.`, screenTitle(screens.self), 7000), 1200); }
  if (screens.home && !settings.get('welcomed')) setTimeout(openWelcome, first ? 900 : 400);
}

boot();
