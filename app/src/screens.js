// Orbit spans every display. Each screen runs this same interface in its own window; this module says which
// screen this window is, and lets it reach the others (through the main process).
import { bridge } from './bridge.js';

export const screens = {
  self: { id: 0, number: 1, name: 'main', where: 'main', primary: true },
  home: true,     // the main screen's window: it alone delivers Claude's queued notices and speaks for the whole of Orbit
  list: [],
  get multi() { return this.list.filter((s) => s.orbit).length > 1; },
};
const subs = new Set();
export const onScreens = (f) => { subs.add(f); return () => subs.delete(f); };

export async function refreshScreens() {
  try {
    const r = await bridge.screens();
    if (r) { screens.self = r.self || screens.self; screens.home = !!r.home; screens.list = r.list || []; }
  } catch {}
  subs.forEach((f) => f(screens));
  return screens;
}
bridge.onScreensChanged?.(refreshScreens);

// per-screen settings keys, so each screen remembers its own panels and their places
export const layoutKey = () => (screens.home ? 'layout' : `layout@${screens.self.id}`);
export const openKey = () => (screens.home ? 'open' : `open@${screens.self.id}`);
export const barKey = () => (screens.home ? 'bar' : `bar@${screens.self.id}`); // 'min' while its command bar is minimised
export const tilesKey = () => (screens.home ? 'tiles' : `tiles@${screens.self.id}`); // how its panels are tiled (src/tiling.js)

export const screenTitle = (s) => (s.primary ? 'Main screen' : `${s.name[0].toUpperCase()}${s.name.slice(1)} screen`);

// the screen in a direction from this one (for moving panels with the keyboard)
// (wrap: past the last one comes the first)
export function neighbour(dir, wrap = true) {
  const list = screens.list.filter((s) => s.orbit);
  if (list.length < 2) return null;
  const sorted = [...list].sort((a, b) => order(a) - order(b));
  const i = sorted.findIndex((s) => s.id === screens.self.id);
  const j = dir === 'left' ? i - 1 : i + 1;
  return wrap ? sorted[(j + sorted.length) % sorted.length] : sorted[j] || null;
}
const order = (s) => ({ left: -2, above: -1, main: 0, below: 1, right: 2 })[s.where] * 10 + s.number;
