// What is open, on which monitor, kept in session.json so a restart (or a quit and a later launch) puts it all back.
// Each Orbit window reports its own panels as they change; a panel remembers the monitor it belongs to, so while
// that monitor is away the main screen shows it, and it goes home when the monitor is back.
const fs = require('fs');

// Both files change far more often than they need writing: the task journal ~every 400 ms while a task streams, the
// layout on every focus change. So a write waits `delay` ms for the changes after it, goes out asynchronously (to
// its own temporary file, renamed over the real one), and flush() writes whatever is still waiting synchronously,
// for the app's quit. A sync flush outranks an async write still in flight: that one is dropped, not renamed over it.
const writers = [];
function debouncedWriter(file, delay, label, textOf) {
  let timer = null, busy = false, again = false, written = '', gen = 0, seq = 0;
  async function go() {
    timer = null;
    if (busy) { again = true; return; }
    const text = textOf();
    if (text === written) return;
    busy = true;
    const mine = gen;
    const tmp = `${file}.${process.pid}-${++seq}.tmp`;
    try {
      await fs.promises.writeFile(tmp, text);
      if (mine === gen) { fs.renameSync(tmp, file); written = text; } else fs.promises.unlink(tmp).catch(() => {});
    } catch (e) { console.warn(`[orbit] ${label}:`, e.message); fs.promises.unlink(tmp).catch(() => {}); }
    busy = false;
    if (again) { again = false; schedule(); }
  }
  function schedule() { if (!timer) timer = setTimeout(go, delay); }
  function flush() {
    clearTimeout(timer); timer = null;
    const text = textOf();
    if (text === written) return;
    gen++;
    try { fs.writeFileSync(file + '.tmp', text); fs.renameSync(file + '.tmp', file); written = text; } catch (e) { console.warn(`[orbit] ${label}:`, e.message); }
  }
  const w = { schedule, flush };
  writers.push(w);
  return w;
}
function flush() { for (const w of writers) w.flush(); }

// A second copy of the task list, in tasks.json. The windows keep theirs in localStorage, which every screen
// rewrites as a whole and Chromium only puts on disk later, so on its own it can lose tasks across a restart.
// `rev` is when the window running a task last saved it: an older copy never replaces a newer one.
function taskJournal(file, ipcMain) {
  let data = null;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  data = { tasks: [], dismissed: [], ...(data || {}) };
  const saver = debouncedWriter(file, 1500, 'tasks', () => JSON.stringify(data));
  ipcMain.on('tasks:load', (e) => { e.returnValue = data; });
  ipcMain.on('tasks:save', (_e, tasks, dismissed) => {
    const gone = new Set([...data.dismissed, ...(dismissed || [])]);
    const byId = new Map(data.tasks.map((t) => [t.id, t]));
    for (const t of tasks || []) {
      const old = byId.get(t.id);
      const newer = !old || (t.rev || 0) > (old.rev || 0) || ((t.rev || 0) === (old.rev || 0) && (t.status !== 'running' || old.status === 'running'));
      if (newer) byId.set(t.id, t);
    }
    const sorted = [...byId.values()].filter((t) => !gone.has(t.id)).sort((a, b) => b.startedAt - a.startedAt);
    data = { tasks: [...sorted.filter((t) => !t.command).slice(0, 30), ...sorted.filter((t) => t.command).slice(0, 20)], dismissed: [...gone].slice(-200) };
    saver.schedule();
  });
}

function init({ file, ipcMain, screen, app, windows, home }) {
  taskJournal(require('path').join(require('path').dirname(file), 'tasks.json'), ipcMain);
  let data = null;
  let had = false;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); had = true; } catch {}
  data = { displays: [], panels: [], screens: {}, focus: null, ...(data || {}) };
  data.panels.forEach((p) => (p.host = null)); // window ids from the last run mean nothing now
  let launchFocus = data.focus; // the screen that had the keyboard when Orbit last went away

  const saver = debouncedWriter(file, 500, 'session', () => JSON.stringify(data));
  const write = () => saver.schedule();

  // A monitor's key survives restarts and replugging: macOS can hand the same monitor a new display id, so it is
  // recognised by what it is (built-in, or its model name), and by id and position between two of the same model.
  const printOf = (d) => (d.internal ? 'internal' : d.label || 'display');
  // worked out once per arrangement of monitors (it was redone for every keyOf, so on every focus change and save);
  // any change to the monitors forgets it
  let keysCache = null;
  const forgetKeys = () => { keysCache = null; };
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(ev, forgetKeys);
  function displayKeys() {
    if (!keysCache) keysCache = workOutKeys();
    return keysCache;
  }
  function workOutKeys() {
    const all = screen.getAllDisplays();
    const map = new Map(); // display id -> key
    const used = new Set();
    const take = (d, r) => {
      map.set(d.id, r.key); used.add(r.key);
      Object.assign(r, { id: d.id, x: d.bounds.x, y: d.bounds.y });
      if (!r.ids.includes(d.id)) r.ids = [...r.ids, d.id].slice(-6);
    };
    for (const d of all) { const r = data.displays.find((x) => x.id === d.id && x.print === printOf(d) && !used.has(x.key)); if (r) take(d, r); }
    for (const d of all) {
      if (map.has(d.id)) continue;
      const far = (x) => Math.abs(x.x - d.bounds.x) + Math.abs(x.y - d.bounds.y);
      let r = data.displays.filter((x) => x.print === printOf(d) && !used.has(x.key)).sort((a, b) => far(a) - far(b))[0];
      if (!r) {
        let key = printOf(d);
        for (let n = 2; data.displays.some((x) => x.key === key); n++) key = `${printOf(d)}#${n}`;
        data.displays.push((r = { key, print: printOf(d), ids: [] }));
      }
      take(d, r);
    }
    return map;
  }
  // undefined while a window's monitor is unplugged (and Orbit hasn't removed the window yet)
  const keyOf = (w) => (w && !w.isDestroyed() ? displayKeys().get(w.orbitDisplay) : undefined);
  const winFor = (wc) => windows().find((w) => w.webContents === wc);
  const alive = (id) => windows().some((w) => w.webContents.id === id);
  const liveKeys = () => new Set(windows().map(keyOf).filter(Boolean));

  // ask the main screen to hand back the panels that belong to a monitor that has its own window again
  let asked = 0;
  function release(key) {
    const h = home();
    if (!h || h.isDestroyed() || h.webContents.isLoading() || !data.panels.some((p) => p.screen === key && p.host === h.webContents.id)) return Promise.resolve([]);
    const channel = `session:released:${++asked}`;
    return new Promise((resolve) => {
      const done = (_e, panels) => { clearTimeout(t); ipcMain.removeListener(channel, done); resolve(panels || []); };
      const t = setTimeout(done, 1500);
      ipcMain.on(channel, done);
      h.webContents.send('session:release', key, channel);
    });
  }

  ipcMain.handle('session:load', async (e) => {
    const w = winFor(e.sender);
    const key = keyOf(w);
    if (!key) return null;
    const isHome = w === home();
    if (!isHome) {
      const given = await release(key);
      const ids = new Set(given.map((p) => p.uid));
      data.panels = [...data.panels.filter((p) => !ids.has(p.uid)), ...given.map((p) => ({ ...p, host: null }))];
    }
    const live = liveKeys();
    const mine = data.panels.filter((p) => (p.screen === key || (isHome && !live.has(p.screen))) && (p.host === e.sender.id || !p.host || !alive(p.host)));
    mine.forEach((p) => (p.host = e.sender.id));
    const st = data.screens[key] || {};
    const aliases = (data.displays.find((d) => d.key === key)?.ids || []).map(String);
    write();
    // legacy: there is no session yet (the first start since this was added)
    return { key, aliases, legacy: !had && !data.screens[key], panels: mine, cmd: st.cmd || '', kb: st.kb || '' };
  });

  ipcMain.on('session:save', (e, snap) => {
    const key = keyOf(winFor(e.sender));
    // a snapshot without a list of panels (a renderer mid-reload, say) would throw below and lose nothing worth keeping
    if (!key || !snap || !Array.isArray(snap.panels)) return;
    const ids = new Set(snap.panels.map((p) => p.uid));
    data.panels = [...data.panels.filter((p) => p.host !== e.sender.id && !ids.has(p.uid)), ...snap.panels.map((p) => ({ ...p, screen: p.screen || key, host: e.sender.id }))];
    data.screens[key] = { cmd: snap.cmd, kb: snap.kb };
    write();
  });

  // at launch the screen that had the keyboard gets it back
  ipcMain.on('session:restored', (e) => {
    const w = winFor(e.sender);
    if (!w || !launchFocus || keyOf(w) !== launchFocus) return;
    launchFocus = null;
    if (w !== home()) { w.show(); w.focus(); w.webContents.focus(); }
  });
  app.on('browser-window-focus', (_e, w) => { const key = windows().includes(w) && keyOf(w); if (key) { data.focus = key; write(); } });

  return {
    // screens changed: the main screen takes over the panels of a window that went away, and learns its own monitor
    screensChanged() {
      forgetKeys(); // the screen events may reach main.js before the listener above: never use the old keys here
      const h = home();
      const key = keyOf(h);
      if (!key || h.webContents.isLoading()) return;
      const live = liveKeys();
      const orphans = data.panels.filter((p) => p.host && !alive(p.host) && (p.screen === key || !live.has(p.screen)));
      orphans.forEach((p) => (p.host = h.webContents.id));
      h.webContents.send('session:screen', key, orphans);
      write();
    },
  };
}

module.exports = { init, flush };
