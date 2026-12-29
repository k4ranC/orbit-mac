// Comet's windows: one see-through layer over each screen, on every Space and above full-screen apps. They can't have
// the keyboard, and take the mouse only while it is over a reply's bubble (to scroll it). The one other exception is the
// small box for a typed question, which opens only when asked for; it is a panel, so the app in front stays in front.
const path = require('path');
const { displayAt, contains } = require('./logic');

const REST = { x: 21, y: 19 }; // as in src/comet/overlay.js: where it sits from the pointer

// E: electron; dir(): the folder of Orbit's interface; onAsked(text): the typed question, '' when the box is closed
// onHeld(): a reply's bubble has appeared or gone; onHover(over): the pointer is over it, or has left
// onShow(): words or pointing may have come or gone
function create({ E, ipcMain, dir, onAsked, onHeld = () => {}, onHover = () => {}, onShow = () => {} }) {
  const pages = new Map(); // display id -> { win, ready, queue }
  let look = { accent: '#6fe7ff', accent2: '#a78bfa', size: 1, calm: false };
  let pointer = { x: 0, y: 0 }, on = null; // where the pointer is, and the display showing the comet
  let away = null;      // { x, y, display }: it is pointing at something, not beside the pointer
  let shown = { head: '', text: '', hold: false }, phase = 'idle', watching = '';
  let box = null, open = false;
  let resting = false;  // faded out (comet/rest.js)
  let heldOn = null;    // a reply stays on one screen (the display showing it) while the comet follows the pointer
  let bubble = null;    // { id, x, y, width, height }: where that reply is, on the desktop
  let catching = null;  // the display whose layer is taking the mouse

  const PAGE = { preload: path.join(__dirname, 'page-preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false };
  const displays = () => E.screen.getAllDisplays();
  let known = null; // the same list, kept until the screens change: move() needs it over a hundred times a second
  function send(id, m) {
    const p = pages.get(id);
    if (!p || p.win.isDestroyed()) return;
    if (p.ready) p.win.webContents.send('comet:page', m); else if (p.queue.length < 50) p.queue.push(m);
  }
  const all = (m) => { for (const id of pages.keys()) send(id, m); };
  const lookFor = (d) => ({ t: 'look', bounds: d.bounds, ...look });

  function layer(d) {
    const b = d.bounds;
    const win = new E.BrowserWindow({
      x: b.x, y: b.y, width: b.width, height: b.height, title: 'Orbit Comet',
      type: 'panel', transparent: true, backgroundColor: '#00000000', frame: false, hasShadow: false, roundedCorners: false, show: false,
      focusable: false, acceptFirstMouse: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, enableLargerThanScreen: true,
      webPreferences: PAGE,
    });
    const p = { win, ready: false, queue: [] };
    pages.set(d.id, p);
    float(win);
    win.setIgnoreMouseEvents(true);
    win.setBounds(b); // macOS keeps new windows below the menu bar: put it back over the whole screen
    // a page that crashed is made again
    win.webContents.on('render-process-gone', () => { if (pages.get(d.id) === p) { pages.delete(d.id); win.destroy(); setTimeout(sync, 1000); } });
    win.loadFile(path.join(dir(), 'comet', 'overlay.html')).catch((e) => console.warn('[orbit] comet:', e.message));
  }
  // skipTransformProcessType: without it macOS would turn Orbit into an app with no Dock icon for as long as Comet is on
  function float(win) {
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  }
  function sync() {
    if (!running) return;
    const list = known = displays();
    for (const [id, p] of [...pages]) if (!list.some((d) => d.id === id)) { pages.delete(id); if (!p.win.isDestroyed()) p.win.destroy(); }
    for (const d of list) {
      const p = pages.get(d.id);
      if (!p) layer(d);
      else { p.win.setBounds(d.bounds); send(d.id, lookFor(d)); }
    }
    if (!pages.has(on)) { on = null; away = null; }
    if (heldOn != null && !pages.has(heldOn)) { heldOn = null; bubble = null; hit(); if (on != null) moveWords(on); }
    if (!away) move(E.screen.getCursorScreenPoint());
  }
  let running = false, timer = null;
  const later = () => { known = null; clearTimeout(timer); timer = setTimeout(sync, 500); };
  function start() {
    if (running) return;
    running = true;
    E.screen.on('display-added', later); E.screen.on('display-removed', later); E.screen.on('display-metrics-changed', later);
    sync();
  }
  function stop() {
    running = false;
    clearTimeout(timer);
    E.screen.off('display-added', later); E.screen.off('display-removed', later); E.screen.off('display-metrics-changed', later);
    closeAsk();
    if (box && !box.win.isDestroyed()) box.win.destroy();
    box = null;
    for (const p of pages.values()) if (!p.win.isDestroyed()) p.win.destroy();
    pages.clear();
    on = null; away = null; phase = 'idle'; watching = ''; resting = false;
    heldOn = null; bubble = null; hit();
    const was = shown.hold;
    shown = { head: '', text: '', hold: false };
    if (was) onHeld();
  }
  ipcMain.on('comet:page-ready', (e) => {
    if (box?.win.webContents === e.sender) { box.ready = true; if (open) showBox(); return; }
    for (const [id, p] of pages) {
      if (p.win.webContents !== e.sender) continue;
      const d = displays().find((x) => x.id === id);
      if (!d) return;
      p.ready = true;
      p.win.showInactive(); // never takes the keyboard
      send(id, lookFor(d));
      send(id, { t: 'phase', phase });
      send(id, { t: 'rest', on: resting });
      p.queue.splice(0).forEach((m) => send(id, m));
      if (id === on && !away) send(id, { t: 'pointer', ...pointer });
    }
  });

  // ---- the mouse over a reply: its layer takes it then, and at no other time
  function hit() {
    const id = bubble && contains(bubble, pointer) ? bubble.id : null;
    if (id === catching) return;
    const was = pages.get(catching), now = pages.get(id), before = catching != null;
    if (was && !was.win.isDestroyed()) was.win.setIgnoreMouseEvents(true);
    if (now && !now.win.isDestroyed()) now.win.setIgnoreMouseEvents(false);
    catching = id;
    if (before !== (id != null)) onHover(id != null);
  }
  // r: the bubble in that page's own points, or null when there is none
  ipcMain.on('comet:bubble', (e, r) => {
    for (const [id, p] of pages) {
      if (p.win.webContents !== e.sender) continue;
      const d = displays().find((x) => x.id === id);
      if (r && d && id === heldOn) bubble = { id, x: d.bounds.x + r.x, y: d.bounds.y + r.y, width: r.width, height: r.height };
      else if (bubble?.id === id) bubble = null;
      hit();
    }
  });

  // ---- where the comet is
  function move(p) {
    pointer = { x: p.x, y: p.y };
    hit();
    if (away) return; // it comes back when it has finished pointing
    const d = displayAt(known ||= displays(), p);
    if (!d) return;
    if (d.id !== on) {
      if (on != null) send(on, { t: 'leave' });
      shift(d.id);
      send(on, { t: 'pointer', ...pointer });
    } else send(on, { t: 'pointer', ...pointer });
  }
  const reckoned = () => away || { x: pointer.x + REST.x * look.size, y: pointer.y + REST.y * look.size };
  // words that aren't a reply go with the comet
  function shift(to) {
    if (to === on) return;
    if (!shown.hold && on != null) send(on, { t: 'say', head: '', text: '' });
    on = to;
    if (!shown.hold) send(on, { t: 'say', ...shown });
  }
  // a reply moves only to be beside something on another screen
  function moveWords(to) {
    if (!shown.hold || to === heldOn) return;
    if (heldOn != null) send(heldOn, { t: 'say', head: '', text: '' });
    bubble = null; hit();
    heldOn = to;
    send(to, { t: 'say', ...shown });
  }
  // m: { shape, x, y, rect, to, label, sure }, all on the desktop
  function fly(m) {
    const d = displayAt(displays(), m);
    if (!d) return;
    for (const id of pages.keys()) send(id, { t: 'fly', ...m, from: reckoned(), screen: d.bounds, here: id === d.id });
    away = { x: m.x, y: m.y, display: d.id };
    shift(d.id);
    moveWords(d.id);
    onShow();
  }
  function home() {
    all({ t: 'clear' });
    if (!away) return;
    const d = displayAt(displays(), pointer), from = reckoned();
    away = null;
    for (const id of pages.keys()) send(id, { t: 'home', from, to: pointer, stay: id === d?.id });
    if (d) shift(d.id);
    move(pointer);
    onShow();
  }

  // ---- what it shows
  // head, text: replaced. hold, with a text: it is a reply, which stays where it is instead of following the pointer
  function say(s) {
    const was = shown.hold;
    if (s.head != null) shown.head = s.head;
    if (s.text != null) Object.assign(shown, { text: s.text, hold: !!s.hold && !!s.text });
    if (shown.hold && !was) heldOn = on;
    if (was && !shown.hold) {
      if (heldOn != null && heldOn !== on) send(heldOn, { t: 'say', head: '', text: '' });
      heldOn = null; bubble = null; hit();
    }
    const to = shown.hold ? heldOn : on;
    if (to != null) send(to, s.text != null ? { t: 'say', ...s, hold: shown.hold } : { t: 'say', ...s });
    if (was !== shown.hold) onHeld();
    onShow();
  }
  function rest(yes) { if (yes !== resting) { resting = yes; all({ t: 'rest', on: resting }); } }
  function setPhase(p) { if (p !== phase) { phase = p; all({ t: 'phase', phase }); } }
  function setLook(l) { look = { ...look, ...l }; for (const d of displays()) send(d.id, lookFor(d)); }
  function watch(text) { if (text !== watching) { watching = text; if (!text) all({ t: 'watching', text: '' }); else { all({ t: 'watching', text: '' }); send(on, { t: 'watching', text }); } } }

  // ---- the box for a typed question
  const W = 400, H = 66;
  function ask() {
    open = true;
    if (box && !box.win.isDestroyed()) { if (box.ready) showBox(); return; }
    const win = new E.BrowserWindow({ width: W, height: H, title: 'Ask Comet', type: 'panel', transparent: true, backgroundColor: '#00000000', frame: false, hasShadow: false, show: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, webPreferences: PAGE });
    box = { win, ready: false };
    float(win);
    win.on('blur', () => { if (open) done(''); });
    win.loadFile(path.join(dir(), 'comet', 'ask.html')).catch((e) => console.warn('[orbit] comet:', e.message));
  }
  function showBox() {
    const a = displayAt(displays(), pointer).workArea, r = reckoned();
    box.win.setBounds({ x: Math.round(Math.max(a.x, Math.min(r.x + 6, a.x + a.width - W))), y: Math.round(Math.max(a.y, Math.min(r.y - 10, a.y + a.height - H))), width: W, height: H });
    box.win.show(); // a panel: it gets the keyboard, but Orbit doesn't come to the front
    box.win.webContents.focus();
    box.win.webContents.send('comet:page', { t: 'open', accent: look.accent, accent2: look.accent2 });
  }
  function closeAsk() { open = false; if (box && !box.win.isDestroyed()) box.win.hide(); }
  function done(text) { if (!open) return; closeAsk(); onAsked(text); }
  ipcMain.on('comet:asked', (e, text) => { if (box?.win.webContents === e.sender) done(String(text || '').trim().slice(0, 2000)); });

  // the overlay windows' ids as macOS knows them, so the helper leaves them out of the pictures
  const ids = () => [...[...pages.values()].map((p) => p.win), box?.win].filter((w) => w && !w.isDestroyed()).map((w) => +w.getMediaSourceId().split(':')[1] || 0).filter(Boolean);

  return { start, stop, move, fly, home, say, rest, showing: () => !!(shown.head || shown.text || away), held: () => shown.hold, phase: setPhase, look: setLook, watch, level: (v) => on != null && send(on, { t: 'level', v }), looking: (id) => send(id, { t: 'looking' }), ask, closeAsk, ids, pointer: () => pointer, away: () => !!away };
}

module.exports = { create };
