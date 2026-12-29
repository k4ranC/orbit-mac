// Apps: every app installed on the Mac with its real icon, searchable. It's read fresh from /Applications,
// so anything you install shows up by itself. Recent apps come first, and apps can be pinned to the scene.
import { bridge } from '../bridge.js';
import { settings, speed } from '../store.js';
import { showMenu } from '../menu.js';
import { sound } from '../sounds.js';

let cache = null;
let cachedAt = 0;
const changeSubs = new Set();
bridge.onAppsChanged(() => { cache = null; changeSubs.forEach((f) => f()); });
export const onAppsChanged = (f) => { changeSubs.add(f); return () => changeSubs.delete(f); };

export async function listApps(force) {
  if (!cache || force || Date.now() - cachedAt > 15000) { cache = await bridge.listApps(); cachedAt = Date.now(); }
  return cache;
}

export function score(name, q) {
  const n = name.toLowerCase();
  q = q.toLowerCase().trim();
  if (!q) return 1;
  if (n === q) return 100;
  if (n.startsWith(q)) return 80;
  if (n.split(/[\s.-]+/).some((w) => w.startsWith(q))) return 60;
  if (n.includes(q)) return 40;
  let i = 0; for (const c of n) if (c === q[i]) i++;
  return i === q.length ? 10 : 0; // letters in order, e.g. "vsc" -> Visual Studio Code
}

export function isPinned(app) { return settings.get('pinned').includes(app.path); }
export function togglePin(app, toast) {
  const pinned = settings.get('pinned');
  if (pinned.includes(app.path)) settings.set({ pinned: pinned.filter((p) => p !== app.path) });
  else {
    if (pinned.length >= 10) { toast?.('Up to 10 apps can be pinned.', 'Apps'); return; }
    settings.set({ pinned: [...pinned, app.path] });
    toast?.(`${app.name} pinned to Apps in the scene.`, 'Apps', 2200);
  }
}

export function appMenu(e, app, { toast } = {}) {
  e.preventDefault();
  showMenu(e.clientX, e.clientY, [
    { label: 'Open', hint: '↩', run: () => launch(app, { toast }), hand: true },
    { label: isPinned(app) ? 'Unpin' : 'Pin to the scene', run: () => togglePin(app, toast), hand: true },
    'sep',
    { label: 'Show in Finder', run: () => bridge.showInFinder(app.path), hand: true },
  ]);
}

export async function launch(app, { toast, fromEl } = {}) {
  sound('launch');
  if (fromEl) {
    const r = fromEl.getBoundingClientRect();
    const ghost = fromEl.cloneNode(true);
    Object.assign(ghost.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', margin: 0, zIndex: 200, pointerEvents: 'none' });
    document.body.appendChild(ghost);
    ghost.animate([{ transform: 'scale(1)', opacity: 1, filter: 'blur(0)' }, { transform: 'scale(2.2)', opacity: 0, filter: 'blur(6px)' }], { duration: 520 * speed(), easing: 'cubic-bezier(.16,1,.3,1)' }).finished.then(() => ghost.remove());
    const ring = document.createElement('div');
    ring.className = 'launch-ring';
    Object.assign(ring.style, { left: r.left + r.width / 2 + 'px', top: r.top + r.height / 2 + 'px' });
    document.body.appendChild(ring);
    ring.addEventListener('animationend', () => ring.remove(), { once: true });
  }
  settings.set({ recents: [app.path, ...settings.get('recents').filter((p) => p !== app.path)].slice(0, 8) });
  const res = await bridge.launchApp(app.path, { keepOnDesktop: settings.get('keepAppsOnDesktop') });
  if (!res.ok) { toast?.(bridge.demo ? `Opens ${app.name} on your Mac.` : `Couldn't open ${app.name}.`, 'Apps'); if (!bridge.demo) sound('error'); }}

export function LauncherApp(body, { win, toast }) {
  body.innerHTML = `
    <div class="launcher">
      <div class="launch-search stagger"><input class="field" placeholder="Search apps" spellcheck="false"></div>
      <div class="launch-grid scroll"></div>
    </div>`;
  const input = body.querySelector('input');
  const grid = body.querySelector('.launch-grid');
  let apps = [];
  let shown = [];
  let tiles = [];
  let sel = 0;

  function tile(a, i, animate) {
    const b = document.createElement('button');
    b.className = 'app-tile';
    if (animate) b.style.setProperty('--d', Math.min(i, 40) * 14 + 'ms'); else b.style.animation = 'none';
    b.innerHTML = `<div class="app-icon"></div><span></span>`;
    const ic = b.querySelector('.app-icon');
    if (a.icon) { const img = new Image(); img.src = a.icon; img.alt = ''; img.decoding = 'async'; img.onerror = () => { img.remove(); ic.textContent = a.name[0]; }; ic.appendChild(img); } else ic.textContent = a.name[0];
    if (isPinned(a)) b.classList.add('pinned');
    b.querySelector('span').textContent = a.name;
    b.title = a.name;
    b.onclick = () => launch(a, { toast, fromEl: ic });
    b.oncontextmenu = (e) => appMenu(e, a, { toast });
    return b;
  }
  function header(text) { const h = document.createElement('div'); h.className = 'launch-head label'; h.textContent = text; return h; }

  function render(animate) {
    const q = input.value.trim();
    grid.innerHTML = '';
    tiles = [];
    const listed = apps.filter((a) => !a.system); // macOS's own tools turn up by searching
    if (!q) {
      const byPath = new Map(apps.map((a) => [a.path, a]));
      const recent = settings.get('recents').map((p) => byPath.get(p)).filter(Boolean).slice(0, 7);
      shown = [...recent, ...listed];
      let i = 0;
      if (recent.length) { grid.appendChild(header('Recent')); recent.forEach((a) => { const t = tile(a, i++, animate); tiles.push(t); grid.appendChild(t); }); grid.appendChild(header('All apps')); }
      listed.forEach((a) => { const t = tile(a, i++, animate); tiles.push(t); grid.appendChild(t); });
    } else {
      shown = apps.map((a) => ({ a, s: score(a.name, q) })).filter((x) => x.s > 0).sort((x, y) => y.s - x.s || x.a.name.localeCompare(y.a.name)).map((x) => x.a);
      shown.forEach((a, i) => { const t = tile(a, i, animate); tiles.push(t); grid.appendChild(t); });
    }
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    tiles.forEach((t, i) => t.classList.toggle('sel', !!q && i === sel));
    if (!shown.length) grid.innerHTML = `<div class="empty" style="padding:20px">${apps.length ? 'No app matches that.' : 'Loading your apps…'}</div>`;
    win.setSub(`${listed.length} apps`);
  }

  async function load(force) {
    apps = await listApps(force);
    render(true);
  }

  input.addEventListener('input', () => { sel = 0; render(false); });
  input.addEventListener('keydown', (e) => {
    const cols = Math.max(1, Math.floor(grid.clientWidth / 100));
    const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
    if (move) {
      e.preventDefault();
      sel = Math.max(0, Math.min(shown.length - 1, sel + move));
      tiles.forEach((c, i) => c.classList.toggle('sel', i === sel));
      tiles[sel]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    if (e.key === 'Enter' && shown[sel]) launch(shown[sel], { toast, fromEl: tiles[sel]?.querySelector('.app-icon') });
    if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; render(false); }
  });

  setTimeout(() => input.focus(), 300);
  load();
  const offChange = onAppsChanged(() => load(true));
  const offPins = settings.subscribe((p) => { if ('pinned' in p) tiles.forEach((t, i) => t.classList.toggle('pinned', isPinned(shown[i]))); });
  return {
    unmount: () => { offChange(); offPins(); },
    onFocus: () => input.focus(),
    getState: () => ({ q: input.value }),
    setState: (s) => { input.value = s.q || ''; render(false); },
    onOpenAgain: () => { input.value = ''; load(true); setTimeout(() => input.focus(), 50); },
  };
}
