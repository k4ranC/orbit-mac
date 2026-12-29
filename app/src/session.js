// Puts this screen back the way it was: its panels (place, size, snapped, minimised, stacking), which one had the
// keyboard, and text not yet sent. It reports changes as they happen; the main process keeps them (session-store.js).
import { bridge } from './bridge.js';

// wm: what the window manager in app.js provides
export function initSession(wm) {
  const { wins } = wm;
  let key = null;          // this monitor's stable key
  let ready = false;       // nothing is saved until the last session is back (it would be overwritten)
  let frozen = false;      // Orbit is going away: the last save stands
  let last = '';
  let timer = null;
  const uid = () => Math.random().toString(36).slice(2, 10);
  const num = (v) => Math.round(parseFloat(v) || 0);
  const rectOf = (el) => ({ x: num(el.style.left), y: num(el.style.top), w: num(el.style.width), h: num(el.style.height) });
  const cmd = () => document.getElementById('cmdInput');

  const size = () => `${innerWidth}x${innerHeight}`;
  let held = []; // panels of a missing monitor that can't be shown here (that panel is already open)

  function describe(w) {
    w.uid ||= uid();
    w.screen ||= key;
    const geo = { rect: rectOf(w.el), snap: w.snap || null, maxed: w.maxed || null };
    // the place is remembered per screen size, so showing a panel on a smaller screen for a while (its monitor
    // unplugged) doesn't overwrite where it sits on its own
    const { [size()]: _old, ...others } = w.sizes || {};
    w.sizes = Object.fromEntries([...Object.entries(others).slice(-3), [size(), geo]]);
    return {
      uid: w.uid, screen: w.screen, appId: w.appId, ...geo, sizes: w.sizes,
      opts: w.instance?.reopenOpts || {}, state: w.instance?.getState?.() || null,
      minimized: w.minimized, z: num(w.el.style.zIndex),
      focused: w.el.classList.contains('focused'), typing: w.el.contains(document.activeElement),
    };
  }

  function save() {
    clearTimeout(timer); timer = null;
    if (!ready || frozen || !bridge.sessionSave) return;
    const snap = { panels: [...[...wins].map(describe), ...held], cmd: cmd().value, kb: document.activeElement === cmd() ? 'cmd' : '' };
    const text = JSON.stringify([key, snap]);
    if (text === last) return;
    last = text;
    bridge.sessionSave(snap);
  }
  const soon = () => { if (!timer) timer = setTimeout(save, 300); };
  ['input', 'pointerup', 'keyup', 'focusin'].forEach((t) => addEventListener(t, soon, true));
  setInterval(save, 1000); // catches what no event announces: animations, Claude's tools, a terminal's folder

  function put(p) {
    if (p.uid && [...wins].some((w) => w.uid === p.uid)) return null;
    const exact = p.sizes?.[size()];
    const geo = exact || p;
    const rect = exact ? exact.rect : !p.rect ? null : p.snap ? wm.snapRect(p.snap) : wm.clampRect(p.rect);
    const w = wm.reopen(p, rect);
    if (!w) { if (p.screen && p.screen !== key) held.push(p); return null; }
    w.uid = p.uid || uid();
    w.screen = p.screen || key;
    w.sizes = p.sizes;
    w.snap = geo.snap || null;
    w.maxed = geo.maxed || null;
    if (p.state) w.instance?.setState?.(p.state);
    if (p.minimized) wm.hide(w);
    return w;
  }
  // back to front, so the stacking comes out as it was
  const putAll = (panels) => {
    [...panels].sort((a, b) => (a.z || 0) - (b.z || 0)).forEach((p) => {
      try { put(p); } catch (e) { console.warn('[orbit] could not restore', p.appId, e); }
    });
    wm.placed?.();
  };

  let waiting = []; // panels handed over before this window finished restoring
  bridge.onSessionScreen?.((k, panels) => {
    if (ready) { save(); key = k; putAll(panels); save(); } else waiting.push(...panels);
  });
  bridge.onSessionRelease?.((screenKey) => {
    const given = [];
    if (ready) for (const w of [...wins]) {
      // a terminal with something running stays here until the next start, rather than being killed
      if (w.screen !== screenKey || screenKey === key || w.instance?.busy?.()) continue;
      given.push(describe(w));
      wm.drop(w);
    }
    if (ready) { given.push(...held.filter((p) => p.screen === screenKey)); held = held.filter((p) => p.screen !== screenKey); }
    return given;
  });

  let loaded = null;
  return {
    async load() {
      loaded = (await bridge.sessionLoad?.().catch(() => null)) || null;
      key = loaded?.key || null;
      return loaded;
    },
    // legacy: the panel names to open when there is no saved session yet
    restore(legacy = []) {
      const fromFile = loaded && !loaded.legacy;
      const panels = fromFile ? loaded.panels : legacy.map((appId) => ({ appId }));
      putAll(panels);
      putAll(waiting); waiting = [];
      if (fromFile && loaded.cmd) cmd().value = loaded.cmd;
      // panels focus their own inputs as they open, so the keyboard is settled after that
      setTimeout(() => {
        if (fromFile) {
          const rec = loaded.panels.find((p) => p.focused);
          const w = rec && [...wins].find((x) => x.uid === rec.uid);
          if (w) wm.focus(w);
          if (loaded.kb === 'cmd') cmd().focus();
          else if (w && rec.typing) w.instance?.onFocus?.();
          else document.activeElement?.blur?.();
        }
        ready = true;
        save();
        bridge.sessionRestored?.();
      }, 900);
    },
    // Orbit is about to reload or quit
    flush() {
      save();
      frozen = true;
      setTimeout(() => (frozen = false), 30000); // it didn't go after all
    },
  };
}
