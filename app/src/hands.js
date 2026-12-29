// Hand controls: Orbit worked in mid-air through the Mac's camera, and, when another app is in front, that app's playing,
// pages, scrolling and volume (remote/index.js). Off until it is switched on (the top bar's hand, ⌃⌥H), and off again
// after a while with no hand raised. One screen's window has the camera at a time.
//   src/hand-tracker.js  the camera and the on-device model (worker)       src/gestures.js     landmarks → gestures
//   src/hand-safety.js   what a pinch may press                            src/hands-tutorial.js  the practice run
//   src/hand-smooth.js   movement filled in to the screen's own rate       remote/                what they do in other apps
// Here: switching on and off, the glow, and what each gesture does to Orbit.
//
// Another panel (a 3D one, say) can take the gestures made over it:
//   const release = claimHands(element, (e) => { … });   // the events of src/gestures.js, with px, py (and pdx, pdy) in pixels
// A pinch, two-hand hold or scroll that starts over the element is the panel's until it ends. For a click, return false
// to let Orbit press what is under it (only things src/hand-safety.js allows; mark buttons with data-hand="ok").
import { settings, speed } from './store.js';
import { bridge } from './bridge.js';
import { sound } from './sounds.js';
import { screens } from './screens.js';
import { showMenu, closeMenu, menuOpen } from './menu.js';
import { Gestures } from './gestures.js';
import { HandTracker } from './hand-tracker.js';
import { Follow, Smoother } from './hand-smooth.js';
import { mayPress, mayScroll } from './hand-safety.js';

const OFF_AFTER = 3 * 60e3; // the camera goes off after this long with no hand raised
const SCROLL_GAIN = 1.7;
const NEAR = [16, 32, 46];    // px: a pinch this close to a button is meant for it (nearest ring first)
const VOLUME_STEP = 0.05;     // of the window's height, for each of the Mac's 16 steps
const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
const ENDS = new Set(['click', 'rightclick', 'menucancel', 'pinchcancel', 'grabend', 'throw', 'twoend', 'scrollend']);

export const gestures = new Gestures();
let toast = () => {}, openSettings = () => {}, panels = null;
const S = {
  phase: 'off', run: 0,          // off | starting | on; run goes up at every start and stop
  front: true, away: false, remote: false, // Orbit is in front; another screen's window has the camera
  raisedAt: 0, claim: null, press: null, grab: null, size: null, scroll: null, tutorial: null,
  dismiss: false,                // this pinch only closed a menu
  slow: null,                    // a pinch on a button held past a click's length
  aimed: null,                   // the button the hand is on, or near
  volume: 0, flung: null,        // over another app: how far a held pinch has turned the volume; the speed of a scroll
};
const cue = (name) => { if (settings.get('handsSounds')) sound(name); };

// ---------------------------------------------------------------- panels that take the gestures over them
const claims = new Map();
export function claimHands(el, handler) { claims.set(el, handler); return () => { if (claims.get(el) === handler) claims.delete(el); if (S.claim === handler) S.claim = null; }; }
const claimOf = (el) => { if (el && !el.closest('.ctx-menu')) for (const [host, f] of claims) if (host.contains(el)) return f; return null; };

// ---------------------------------------------------------------- on and off
const tracker = new HandTracker({
  onHands: (f) => { gestures.update(f); if (document.hidden) smooth.settle(); }, // (a covered window draws nothing in between)
  onLost: (why) => stop({ unplugged: 'The camera was disconnected, so hand controls are off.', model: 'Hand tracking stopped working, so the camera is off. Switch it on again to retry.' }[why]),
  lowPower: () => document.body.classList.contains('low-power'),
});
const TROUBLE = {
  denied: 'macOS isn\'t letting Orbit use the camera. Click to open System Settings → Privacy & Security → Camera, turn on Orbit, then try again.',
  none: 'No camera was found on this Mac.',
  busy: 'The camera could not be opened. Another app may be using it.',
  model: 'The hand model couldn\'t load. It is fetched when Orbit rebuilds; to fetch it now, run "npm run vendor" in the Orbit folder.',
  other: 'The camera could not be opened.',
};

async function startHands({ practise = false, calibrate = false } = {}) {
  if (S.phase !== 'off') { if ((practise || calibrate) && S.phase === 'on') tutorial(practise ? '' : 'spot'); return; }
  const run = ++S.run;
  S.phase = 'starting'; draw();
  bridge.handsState?.(true); // the only one with the camera: another screen's goes off
  let why = '';
  try {
    const p = await bridge.handsCamera?.(); // macOS asks here, the first time
    if (run !== S.run) return;
    if (p && !p.ok) why = 'denied';
    else if (!(await tracker.start())) return;
  } catch (e) { why = e.why || 'other'; console.warn('[orbit] hand controls:', e.message); }
  if (run !== S.run) return;
  if (why) {
    stop(); sound('error');
    if (!S.front) bridge.handsAct?.({ do: 'note', text: 'The camera couldn\'t start. Open Orbit and try again.' });
    toast(TROUBLE[why] || TROUBLE.other, 'Hand controls', 9000, why === 'denied' ? () => bridge.handsCameraSettings?.() : undefined);
    return;
  }
  S.phase = 'on'; S.raisedAt = Date.now();
  layer().classList.add('on');
  reach();
  cue('open'); draw();
  if (S.away) return bridge.handsAct?.({ do: 'note', text: 'Camera on. Hold up an open hand.' });
  if (practise || !settings.get('handsTaught')) tutorial();
  else if (calibrate) tutorial('spot');
  else toast('The camera is on. Hold up an open hand to start.', 'Hand controls', 3200);
}
function stop(note) {
  if (S.phase === 'off') return;
  S.run++;
  S.phase = 'off';
  S.dismiss = false;
  tracker.stop();
  gestures.reset(); // lets go of whatever was held
  S.tutorial?.close(); S.tutorial = null;
  layer().classList.remove('on');
  clearGlow();
  bridge.handsState?.(false);
  draw();
  if (note) toast(note, 'Hand controls', 5000);
}
// how fast it is going, for Settings, and a word when the room is too dark for the camera to keep up
let dim = 0, told = 0;
function speedCheck() {
  const s = S.phase === 'on' ? tracker.speed : null;
  document.dispatchEvent(new CustomEvent('orbit:hands-speed', { detail: s }));
  dim = s && s.camera && s.camera < 22 ? dim + 1 : 0;
  if (dim >= 4 && told !== S.run) { // eight seconds of it, once each time the camera is on
    told = S.run;
    const text = `The camera is only giving ${s.camera} pictures a second, so hands will lag. More light in the room usually fixes it.`;
    if (S.away) bridge.handsAct?.({ do: 'note', text: `The camera is slow (${s.camera} a second). More light helps.` }); else if (S.front) toast(text, 'Hand controls', 8000);
  }
}
function toggle() {
  if (S.phase !== 'off') { stop(); cue('close'); }
  else if (S.remote) bridge.handsToggle?.('off');
  else startHands();
}
// Behind another app a hand never moves Orbit's panels, which can't be seen: it works that app instead, or, if that is
// switched off, nothing is looked at
const worksAway = () => !!settings.get('handsAway') && !!settings.get('handsTaught') && !!bridge.handsAct;
function reach() {
  const away = !S.front && worksAway();
  tracker.pause(!S.front && !away);
  // over other apps an open hand swipes instead of pointing, and has to be held up a little longer before it counts
  gestures.set({ swipe: away, wakeMs: away ? 380 : 0 });
  if (away !== S.away || !S.front) { gestures.reset(); clearGlow(); }
  S.away = away; S.raisedAt = Date.now();
}
function setFront(front) {
  if (S.front === front) return;
  S.front = front;
  if (S.phase !== 'on') return;
  reach(); draw();
}
const tellAway = () => bridge.handsAway?.({ on: worksAway(), accent: settings.get('accent') });
async function tutorial(only = '') {
  if (S.tutorial) return;
  const { startTutorial } = await import('./hands-tutorial.js');
  if (S.phase !== 'on' || S.tutorial) return;
  S.tutorial = startTutorial({ gestures, claimHands, cue, only, onClose: () => { S.tutorial = null; hover(null); } });
}

// ---------------------------------------------------------------- the top bar's button: lit whenever the camera is on
function draw() {
  const chip = document.getElementById('handsChip');
  if (!chip) return;
  const on = S.phase !== 'off' || S.remote, busy = S.phase === 'starting'; // lit while starting too: the camera opens first
  chip.classList.toggle('live', on); chip.classList.toggle('starting', busy);
  chip.classList.toggle('paused', S.phase === 'on' && !S.front && !S.away);
  chip.querySelector('.chip-label').textContent = busy ? 'Camera…' : S.remote ? 'Camera on · other screen' : !on ? '' : S.front || S.away ? 'Camera on' : 'Camera on · paused';
  chip.title = on ? 'Hand controls are on and the camera is in use (on this Mac only; nothing is saved or sent). Click or ⌃⌥H to turn it off.'
    : 'Hand controls: work Orbit, and videos, slides and music in other apps, from across the desk. Click or ⌃⌥H.';
}
function chipMenu(e) {
  e.preventDefault();
  const r = e.currentTarget.getBoundingClientRect(), on = S.phase !== 'off' || S.remote;
  showMenu(r.left, r.bottom + 6, [
    { label: on ? 'Turn off the camera' : 'Turn on hand controls', hint: '⌃⌥H', run: toggle, hand: true },
    { label: `${settings.get('handsAway') ? 'Don\'t work' : 'Work'} over other apps`, run: () => settings.set({ handsAway: !settings.get('handsAway') }), hand: true },
    { label: 'Practise the gestures', run: () => startHands({ practise: true }), hand: true },
    { label: settings.get('handsSounds') ? 'Mute hand sounds' : 'Unmute hand sounds', run: () => settings.set({ handsSounds: !settings.get('handsSounds') }), hand: true },
    'sep', { label: 'Hand control settings…', run: () => openSettings(), hand: true },
  ]);
}

// ---------------------------------------------------------------- the glow: a small hand under each cursor
const hands = new Map(); // hand id → { el, g, at: Follow, seen }
let raf = 0;
function layer() {
  let l = document.getElementById('hands');
  if (!l) {
    l = document.body.appendChild(document.createElement('div'));
    l.id = 'hands';
    l.innerHTML = '<div class="hand-target"><span></span></div>';
  }
  return l;
}
function cursor(id) {
  let h = hands.get(id);
  if (h) return h;
  const el = document.createElement('div');
  el.className = 'hand-cur';
  el.innerHTML = '<canvas width="320" height="320"></canvas><i class="hand-ring"></i><i class="hand-wait"></i><i class="hand-dot"></i>';
  layer().appendChild(el);
  h = { el, g: el.querySelector('canvas').getContext('2d'), at: new Follow(), seen: 0 };
  hands.set(id, h);
  return h;
}
// while a hand is up the scene draws less, as it shares the graphics chip with the hand model (src/scene/nav.js)
let up = false;
function raised(on) { if (on === up) return; up = on; import('./scene/nav.js').then((m) => m.handUp?.(up)).catch(() => {}); }
function clearGlow() { raised(false); hands.forEach((h) => h.el.remove()); hands.clear(); hover(null); }
function skeleton(h, hand, aspect) {
  const g = h.g, k = 72 / hand.size; // the canvas is at 2×: a palm is 36 px on screen whatever the distance
  const at = (i) => { const p = hand.landmarks[i]; return [160 - (p.x - hand.cx) * aspect * k, 160 + (p.y - hand.cy) * k]; };
  g.clearRect(0, 0, 320, 320);
  g.strokeStyle = g.fillStyle = settings.get('accent');
  g.lineWidth = 2.5; g.lineCap = 'round'; g.globalAlpha = 0.5;
  g.beginPath();
  for (const [a, b] of BONES) { g.moveTo(...at(a)); g.lineTo(...at(b)); }
  g.stroke();
  g.globalAlpha = 0.95;
  for (const i of [4, 8, 12, 16, 20]) { g.beginPath(); g.arc(...at(i), 4.5, 0, 7); g.fill(); }
}
function onFrame({ t, hands: list, aspect }) {
  if (S.away) { if (list.some((h) => h.awake)) S.raisedAt = Date.now(); return; }
  const ids = new Set();
  for (const hand of list) {
    if (!hand.awake && !hand.raised) continue; // a resting hand isn't drawn either
    if (hand.awake) S.raisedAt = Date.now();
    ids.add(hand.id);
    const h = cursor(hand.id);
    h.at.to(hand.x, hand.y, t); h.seen = performance.now();
    h.el.classList.toggle('waiting', !!hand.hold);
    if (hand.hold) h.el.style.setProperty('--k', hand.hold.k.toFixed(2));
    h.el.classList.toggle('awake', hand.awake);
    h.el.classList.toggle('second', hand.awake && !hand.primary);
    h.el.classList.toggle('pinched', hand.awake && hand.pinched);
    h.el.classList.toggle('menuing', hand.awake && hand.menuPinch);
    h.el.classList.toggle('holding', hand.holding);
    h.el.classList.toggle('scrolling', hand.awake && hand.twoFingers);
    skeleton(h, hand, aspect);
  }
  for (const [id, h] of hands) if (!ids.has(id)) { hands.delete(id); h.el.classList.add('gone'); setTimeout(() => h.el.remove(), 260); }
  raised(ids.size > 0);
  go();
}
// the camera is slower than the screen: the glow, and whatever a hand carries, stretches or scrolls, glide between its
// frames (src/hand-smooth.js)
let drawn = 0;
function go() { if (!raf && (hands.size || smooth.busy)) { drawn = 0; raf = requestAnimationFrame(glide); } }
function glide(now) {
  raf = 0;
  const dt = drawn ? Math.min(60, now - drawn) : 16, t = performance.now();
  drawn = now;
  for (const h of hands.values()) {
    const p = h.at.step(dt, t - h.seen);
    h.el.style.transform = `translate(${(p.x * innerWidth).toFixed(1)}px, ${(p.y * innerHeight).toFixed(1)}px)`;
  }
  smooth.step(dt);
  if (hands.size || smooth.busy) raf = requestAnimationFrame(glide);
}
// a ring that opens out from a point: a press, a drop, a palm
function burst(x, y, kind = '') {
  const b = document.createElement('i');
  b.className = `hand-burst ${kind}`;
  Object.assign(b.style, { left: `${x}px`, top: `${y}px` });
  layer().appendChild(b);
  b.addEventListener('animationend', () => b.remove(), { once: true });
}
// the box round what a pinch would press (amber: that needs the mouse) or the title bar it would hold
function hover(el, kind = '', note = '') {
  const box = layer().querySelector('.hand-target');
  if (!el?.isConnected) { box.classList.remove('on'); return; }
  const r = el.getBoundingClientRect();
  Object.assign(box.style, { left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px` });
  box.className = `hand-target on ${kind}`;
  box.firstChild.textContent = note;
}

// ---------------------------------------------------------------- what each gesture does
const at = (x, y) => document.elementFromPoint(Math.max(0, Math.min(innerWidth - 1, x)), Math.max(0, Math.min(innerHeight - 1, y)));
const under = (e) => at(e.px, e.py);
// What a pinch here is meant for: the thing right under the hand, or, over nothing that can be pressed, the closest
// button. Only buttons a hand may press draw it in. The one it is already on is kept a little longer, so it doesn't
// flicker at the edge.
function meant(e) {
  const el = under(e), here = mayPress(el);
  if (here || barAt(el) || el?.closest('.ctx-menu')) return here;
  const last = S.aimed;
  if (last?.el.isConnected && distance(last.el, e) < NEAR.at(-1) + 10) return last;
  for (const r of NEAR) for (let i = 0; i < 8; i++) {
    const v = mayPress(at(e.px + r * Math.cos(i * 0.785), e.py + r * Math.sin(i * 0.785)));
    if (v?.act === 'click') return v;
  }
  return null;
}
function distance(el, e) { const r = el.getBoundingClientRect(); return Math.hypot(Math.max(r.left - e.px, 0, e.px - r.right), Math.max(r.top - e.py, 0, e.py - r.bottom)); }
// the title bar under a point, unless it is on one of its buttons
function barAt(el) {
  const bar = el?.closest?.('.win-bar');
  const win = bar && !el.closest('button, input') ? panels.at(el) : null;
  return win ? { bar, win } : null;
}
function aim(e) {
  const el = under(e), b = barAt(el);
  panels.point?.(e.px, e.py);
  if (b) { S.aimed = null; panels.over?.(null); return hover(b.bar, 'bar'); }
  const v = meant(e);
  S.aimed = v?.act === 'click' ? v : null;
  panels.over?.(S.aimed?.el || null);
  hover(v?.el || null, v?.act === 'deny' ? 'deny' : '');
}
function press(e) {
  const was = S.press, v = was && was.el.isConnected && was.act === 'click' && distance(was.el, e) <= NEAR.at(-1) + 10 && mayPress(was.el)?.el === was.el && !covered(was.el) ? was : mayPress(under(e));
  S.press = null;
  if (!v) return burst(e.px, e.py, 'soft');
  if (v.el !== was?.el || v.act !== was.act || v.el.disabled) return; // something else slid under the hand meanwhile
  const win = panels.at(v.el);
  if (win) panels.focus(win);
  if (v.act === 'deny') { hover(v.el, 'deny shake', 'Use the mouse for this'); cue('handNo'); return; }
  burst(e.px, e.py); cue('click');
  if (v.act === 'focus') return v.el.focus();
  v.el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1, clientX: e.px, clientY: e.py }));
}
// something else (a menu, a card) has come up over it meanwhile
function covered(el) { const r = el.getBoundingClientRect(), top = at(r.left + r.width / 2, r.top + r.height / 2); return !!top && !el.contains(top) && !top.contains(el); }
// the menu a mouse's right click would open there. Orbit's menus only come from its own contextmenu listeners; web
// pages, terminals and confirm cards are left alone.
function rightClick(e) {
  const el = under(e);
  if (!el || el.closest('.ctx-menu')) return;
  closeMenu();
  if (el.closest('#confirms, .confirm, webview, iframe, .xterm')) return burst(e.px, e.py, 'soft');
  const win = panels.at(el);
  if (win) panels.focus(win);
  burst(e.px, e.py); cue('click');
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, view: window, button: 2, clientX: e.px, clientY: e.py }));
}
// an open palm over a menu (or right beside it) is someone choosing from it
function overMenu(e) {
  const m = menuOpen() && [...document.querySelectorAll('.ctx-menu')].at(-1);
  if (!m) return false;
  const r = m.getBoundingClientRect(), pad = 40;
  return e.px >= r.left - pad && e.px <= r.right + pad && e.py >= r.top - pad && e.py <= r.bottom + pad;
}
function scroller(el) {
  if (!mayScroll(el)) return null;
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    const o = getComputedStyle(n);
    if ((/auto|scroll/.test(o.overflowY) && n.scrollHeight > n.clientHeight + 1) || (/auto|scroll/.test(o.overflowX) && n.scrollWidth > n.clientWidth + 1)) return n;
  }
  return null;
}
const DO = {
  wake: (e) => { burst(e.px, e.py, 'soft'); cue('handTick'); },
  sleep: () => { S.aimed = null; panels.over?.(null); hover(null); },
  move: aim,
  pinchstart(e) {
    const el = under(e);
    S.press = meant(e);
    S.grab = barAt(el);
  },
  click(e) { const g = S.grab; S.grab = null; if (g) { panels.focus(g.win); S.press = null; } else press(e); },
  pinchcancel() { S.grab = null; S.press = null; },
  menustart: aim,
  rightclick: rightClick,
  grabstart(e) {
    if (!S.grab) { S.slow = S.press && { t: e.t }; return; } // on a button it may still be a click, only a slow one
    S.press = null;
    hover(null);
    panels.focus(S.grab.win);
    S.grab.from = panels.lift(S.grab.win, e.px, e.py);
    if (!S.grab.from) { S.grab = null; return; }
    cue('handGrab');
  },
  grabmove(e) {
    if (S.slow && Math.hypot(e.pdx, e.pdy) > 60) S.slow = S.press = null; // it went somewhere: not a click
    if (S.grab?.from) panels.drag(S.grab.win, S.grab.from, e.pdx, e.pdy);
  },
  grabend(e) {
    const g = S.grab, slow = S.slow; S.grab = S.slow = null;
    if (slow && e.reason === 'open' && e.t - slow.t < 1200) return press(e);
    S.press = null;
    if (!g?.from) return;
    panels.drop(g.win);
    burst(e.px, e.py, 'soft'); cue('handDrop');
  },
  throw(e) {
    const g = S.grab; S.grab = S.slow = S.press = null;
    if (!g?.from) return;
    streak(g.win.el, e.dir); cue('handThrow');
    panels.throwTo(g.win, e.dir, g.from);
  },
  // the panel under the hands' middle, or under either hand
  twostart(e) {
    const spots = [e, { px: e.a.x * innerWidth, py: e.a.y * innerHeight }, { px: e.b.x * innerWidth, py: e.b.y * innerHeight }];
    const win = spots.map((s) => panels.at(under(s))).find(Boolean);
    if (!win) return;
    panels.focus(win); hover(null);
    S.size = { win, from: panels.hold(win) };
    cue('handGrab');
  },
  twomove(e) { if (S.size) panels.stretch(S.size.win, S.size.from, e.scale, e.pdx, e.pdy); },
  twoend() { if (!S.size) return; panels.settle(S.size.win); S.size = null; cue('handDrop'); },
  scrollstart(e) { hover(null); S.scroll = scroller(under(e)); },
  scroll(e) { S.scroll?.scrollBy({ left: -e.pdx * SCROLL_GAIN, top: -e.pdy * SCROLL_GAIN, behavior: 'instant' }); }, // like a touch screen
  scrollend() { S.scroll = null; },
  // two fingers flicked sideways, unless they are over something that scrolls that way: the next panel, or the next area
  swipe(e) { if (S.scroll && S.scroll.scrollWidth > S.scroll.clientWidth + 1) return; if (panels.step?.(e.dir === 'left' ? 1 : -1)) cue('handThrow'); },
  // a closed hand: out of the way (panels aside, or back out of an area), and the same again brings them back
  fist(e) { closeMenu(); hover(null); burst(e.px, e.py, 'palm'); panels.aside?.(); },
  // the telephone: starts talking to whoever you last talked to, or hangs up
  call(e) { burst(e.px, e.py, 'palm'); cue('handGrab'); bridge.lyraToggle?.('toggle'); },
  palm(e) { if (!overMenu(e)) closeMenu();document.getElementById('cmdInput')?.blur(); hover(null); burst(e.px, e.py, 'palm'); cue('handTick'); },
};
function streak(el, dir) {
  const r = el.getBoundingClientRect(), s = document.createElement('i');
  s.className = `hand-streak ${dir}`;
  Object.assign(s.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  layer().appendChild(s);
  s.animate([{ opacity: 0.9, transform: 'none' }, { opacity: 0, transform: `translateX(${dir === 'left' ? -40 : 40}vw) scaleY(.7)` }], { duration: Math.max(1, 480 * speed()), easing: 'cubic-bezier(.16,1,.3,1)' }).finished.then(() => s.remove(), () => s.remove());
}
// over another app: only the name of the gesture goes out, and remote/rules.js decides what that app gets
async function away(e) {
  const act = (g) => bridge.handsAct?.(g);
  switch (e.type) {
    case 'wake': return act({ do: 'ready' });
    case 'swipe': return act({ do: 'swipe', dir: e.dir });
    case 'click': return act({ do: 'tap' });
    case 'fist': return act({ do: 'mute' });
    case 'grabstart': S.volume = 0; return;
    case 'grabmove': { // up is louder
      const to = Math.trunc(-e.dy / VOLUME_STEP);
      if (to !== S.volume) { act({ do: 'volume', dir: to > S.volume ? 'up' : 'down' }); S.volume += Math.sign(to - S.volume); }
      return;
    }
    case 'scrollstart': S.flung = { x: 0, y: 0, t: e.t }; return;
    case 'scroll': {
      const g = SCROLL_GAIN * screen.height, f = S.flung ||= { x: 0, y: 0, t: e.t - 33 }, dt = Math.max(8, e.t - f.t);
      f.x += (e.dx / dt - f.x) * 0.5; f.y += (e.dy / dt - f.y) * 0.5; f.t = e.t;
      return act({ do: 'scroll', dx: e.dx * g, dy: e.dy * g });
    }
    case 'scrollend': { // a flick runs on
      const f = S.flung; S.flung = null;
      if (f && e.t - f.t < 200 && Math.hypot(f.x, f.y) > 0.00045) act({ do: 'scroll', dx: f.x * 325 * SCROLL_GAIN * screen.height, dy: f.y * 325 * SCROLL_GAIN * screen.height, glide: true });
      return;
    }
    case 'call': {
      const on = (await bridge.lyraGetState?.().catch(() => null))?.on;
      act({ do: 'note', icon: 'voice', text: on ? 'Hanging up' : 'Calling. Make the same sign to hang up.' });
      return bridge.lyraToggle?.('toggle');
    }
    default:
  }
}
const smooth = new Smoother((e) => onGesture(e));
function onGesture(ev) {
  const e = { ...ev, px: ev.x * innerWidth, py: ev.y * innerHeight };
  if ('dx' in ev) { e.pdx = ev.dx * innerWidth; e.pdy = ev.dy * innerHeight; }
  // like a mouse, a pinch away from an open menu closes it; here that is all it does
  if (ev.type === 'pinchstart' && menuOpen() && !under(e)?.closest('.ctx-menu')) {
    closeMenu(); hover(null);
    S.dismiss = true; S.press = null; S.grab = null; S.claim = null;
    return;
  }
  if (S.dismiss && ['click', 'grabstart', 'grabmove', 'grabend', 'throw', 'pinchcancel'].includes(ev.type)) {
    if (ev.type !== 'grabstart' && ev.type !== 'grabmove') S.dismiss = false;
    return;
  }
  if (ev.type === 'pinchstart' || ev.type === 'menustart' || ev.type === 'twostart' || ev.type === 'scrollstart') S.claim = claimOf(under(e));
  const f = ev.type === 'fist' || ev.type === 'call' || ev.type === 'swipe' ? (S.tutorial ? claimOf(under(e)) : null) : ev.type === 'move' || ev.type === 'palm' ? claimOf(under(e)) : ev.type === 'wake' || ev.type === 'sleep' ? null : S.claim;
  if (ENDS.has(ev.type)) S.claim = null;
  if (f) {
    let mine;
    try { mine = f(e); } catch (x) { console.warn('[orbit] hand gesture:', x); }
    if (ev.type === 'pinchstart') { S.press = mayPress(under(e)); S.grab = null; }
    if (ev.type === 'move') { const v = mayPress(under(e)); hover(v?.act === 'click' ? v.el : null); }
    if (ev.type === 'click' && mine === false) press(e);
    if (ev.type === 'rightclick' && mine === false) rightClick(e);
    return;
  }
  DO[ev.type]?.(e);
}

// ---------------------------------------------------------------- start-up
const tuning = (p) => { if (p && ('handsAway' in p || 'handsTaught' in p) && S.phase === 'on') { reach(); draw(); } tellAway(); gestures.set({ sensitivity: +settings.get('handsSensitivity') || 1, dominant: settings.get('handsDominant') === 'left' ? 'left' : 'right', swap: !!settings.get('handsSwap'), pinchOn: +settings.get('handsPinch') || 0.3, spot: settings.get('handsSpot') || null, view: innerWidth / Math.max(1, innerHeight) }); };

// o.panels: how app.js lets panels be found, held, moved, stretched and thrown
export function initHands(o) {
  ({ toast, openSettings, panels } = o);
  tuning();
  settings.subscribe(tuning);
  addEventListener('resize', () => tuning());
  gestures.on('*', (e) => {
    if (S.away) return void away(e);
    if (settings.get('reduceMotion') || document.hidden) onGesture(e); else { smooth.push(e); go(); }
  });
  bridge.onHandsTrouble?.((text) => { bridge.handsAct?.({ do: 'note', text: `The camera is slow (${s.camera} a second). More light helps.` }); toast(text, 'Hand controls', 9000); });
  gestures.on('frame', onFrame);
  const chip = document.getElementById('handsChip');
  if (chip) { chip.onclick = toggle; chip.oncontextmenu = chipMenu; }
  bridge.onHandsToggle?.((mode) => {
    if (mode !== 'off') toggle();
    else if (S.phase !== 'off') stop();
    else bridge.handsState?.(false); // this page was reloaded or crashed since: it hasn't got the camera
  });
  const others = (s) => { S.remote = !!s?.on && String(s.screen) !== String(screens.self.id); draw(); };
  bridge.onHandsState?.(others);
  if (bridge.onFront) { bridge.onFront(setFront); bridge.handsNow?.().then((s) => { others(s); setFront(s.front); }).catch(() => {}); }
  else { addEventListener('focus', () => setFront(true)); addEventListener('blur', () => setFront(false)); }
  addEventListener('beforeunload', () => stop());
  document.addEventListener('orbit:hands-practise', () => startHands({ practise: true }));
  setInterval(speedCheck, 2000);
  document.addEventListener('orbit:hands-calibrate', () => startHands({ calibrate: true }));
  setInterval(() => { if (S.phase === 'on' && Date.now() - S.raisedAt > (S.away ? Math.max(5, +settings.get('handsAwayMins') || 60) * 60e3 : OFF_AFTER)) stop('No hand raised for a while, so the camera is off.'); }, 5000);
  draw();
}
export const toggleHands = toggle;
