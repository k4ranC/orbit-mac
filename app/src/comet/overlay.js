// One screen's see-through layer: the comet, its trail and words, and what it draws. The main process
// (comet/index.js) says what to show, with places given on the whole desktop; this page takes away its own screen's
// corner. A flight to another screen is sent to every page, and each shows the part that crosses it.
// Frames are asked for only while something is moving: at rest nothing here runs at all.
import { follow, settled, was, flight, along, beside, park, place as bubbleSpot } from './motion.js';

const $ = (s) => document.querySelector(s);
const body = document.body, comet = $('#comet'), words = $('#words'), marks = $('#marks'), labels = $('#labels'), trail = $('#trail');
const REST = { x: 21, y: 19 }; // where it sits from the pointer
const DOTS = 8, GAP = 26; // the trail's dots, and how many ms apart they are
const dots = Array.from({ length: DOTS }, () => trail.appendChild(document.createElement('i')));
const lit = dots.map(() => false); // which can be seen: the others aren't touched

let origin = { x: 0, y: 0 }, size = 1, calm = false;
const pointer = { x: -500, y: -500 };
const at = { x: -500, y: -500, vx: 0, vy: 0 }; // where the comet is
let past = [];        // where it has just been and when, newest first, for the trail
let trip = null;      // the flight it is on: { path, start }
let away = null;      // where it stays when it isn't by the pointer
let box = { w: 0, h: 0 }; // the words' size, measured only when they change
let held = false;     // the words are a reply: they stay put, to be read and scrolled
let anchor = null, avoid = null, spot = null; // beside what, clear of what, and so where
let told = '';        // the last bubble the main process was told about
const scroller = $('#words .text');
let frame = 0, last = 0;
let dozed = false, dozing = 0; // faded out, and so no frames at all
const FADE = 450; // ms, a little longer than the fade out in comet.css

const here = (p) => ({ x: p.x - origin.x, y: p.y - origin.y });
let view = { w: innerWidth, h: innerHeight }; // kept: asking in the middle of a frame can make the page lay itself out
const screenSize = () => view;
addEventListener('resize', () => { view = { w: innerWidth, h: innerHeight }; layout(); });
const target = () => away || { x: pointer.x + REST.x * size, y: pointer.y + REST.y * size };

function wake() { if (!frame && !dozed) { last = 0; frame = requestAnimationFrame(tick); } }
function tick(now) {
  const dt = last ? Math.min(0.05, Math.max(0.001, (now - last) / 1000)) : 1 / 60; // (the first frame moves it too)
  last = now;
  let resting = false;
  const t = target();
  if (trip) {
    const share = calm ? 1 : (now - trip.start) / trip.path.ms;
    // on the way back the pointer may be moving: it lands where that is now
    Object.assign(at, along({ ...trip.path, to: t }, share), { vx: 0, vy: 0 });
    if (share >= 1) trip = null;
  } else {
    if (calm) Object.assign(at, { x: t.x, y: t.y, vx: 0, vy: 0 }); else follow(at, t.x, t.y, dt);
    if (settled(at, t.x, t.y)) { Object.assign(at, { x: t.x, y: t.y, vx: 0, vy: 0 }); resting = true; }
  }
  past.unshift({ x: at.x, y: at.y, t: now });
  while (past.length > 2 && past[past.length - 2].t <= now - DOTS * GAP) past.pop();
  // it stops once the trail has caught up as well
  const caught = past.every((p) => Math.hypot(p.x - at.x, p.y - at.y) < 0.5);
  frame = resting && (caught || calm) ? 0 : requestAnimationFrame(tick);
  if (!frame) past = [];
  draw();
}
// faded right out: put where it belongs, and stop
function doze() {
  cancelAnimationFrame(frame);
  frame = 0; dozed = true; trip = null; past = [];
  Object.assign(at, target(), { vx: 0, vy: 0 });
  draw();
}
function draw() {
  comet.style.transform = `translate3d(${at.x}px, ${at.y}px, 0)`;
  dots.forEach((d, i) => {
    const p = past.length ? was(past, past[0].t - (i + 1) * GAP) : at, gone = Math.hypot(p.x - at.x, p.y - at.y);
    const o = frame && !calm && gone > 0.5 ? Math.min(1, gone / 14) * 0.7 * (1 - i / DOTS) : 0;
    if (!o && !lit[i]) return;
    lit[i] = o > 0;
    d.style.opacity = o;
    d.style.transform = `translate3d(${p.x}px, ${p.y}px, 0) scale(${size * (1.25 - i / DOTS)})`;
  });
  const flying = !!frame && !!past.length && Math.hypot(past[past.length - 1].x - at.x, past[past.length - 1].y - at.y) > 10;
  if (body.classList.contains('moving') !== flying) body.classList.toggle('moving', flying);
  if (body.classList.contains('words') && !held) {
    const o = beside(at, box, screenSize(), 16 + 6 * size);
    words.style.transform = `translate3d(${Math.round(at.x + o.x)}px, ${Math.round(at.y + o.y)}px, 0)`;
  }
}

// ---------------------------------------------------------------- words
function say({ head, text, hold }) {
  if (head != null) $('#words small').textContent = head;
  const p = $('#words p');
  if (text != null) {
    const carriesOn = !!p.textContent && text.startsWith(p.textContent);
    p.textContent = text;
    if (hold && !held) anchor = { ...target() };
    held = !!hold;
    if (!held) { anchor = null; avoid = null; }
    if (!held || !carriesOn) scroller.scrollTop = 0;
  }
  const said = !!p.textContent;
  body.classList.toggle('said', said);
  body.classList.toggle('held', held);
  body.classList.toggle('words', said || !!$('#words small').textContent);
  layout();
}
// its size, and for a reply its place: capped to the room there is, and scrolled from there on
function layout() {
  const was = scroller.scrollTop;
  scroller.style.maxHeight = '';
  box = { w: words.offsetWidth, h: words.offsetHeight };
  spot = null;
  if (held && anchor) {
    spot = bubbleSpot(anchor, box, screenSize(), avoid);
    if (spot.h < box.h) {
      scroller.style.maxHeight = `${Math.max(40, spot.h - (box.h - scroller.offsetHeight))}px`;
      box.h = words.offsetHeight;
    }
    words.style.transform = `translate3d(${Math.round(spot.x)}px, ${Math.round(spot.y)}px, 0)`;
  }
  scroller.scrollTop = was;
  tell();
  draw();
}
// where the reply is, so the main process can give this layer the mouse while the pointer is over it
function tell() {
  const rect = spot && { x: Math.round(spot.x), y: Math.round(spot.y), width: box.w, height: box.h };
  const s = rect ? JSON.stringify(rect) : '';
  if (s !== told) { told = s; window.comet.bubble(rect); }
}
// the layer has the mouse only while it is over the bubble: seen anywhere else, it is given back
addEventListener('mousemove', (e) => {
  told = '';
  if (words.contains(e.target)) tell(); else window.comet.bubble(null);
});

// ---------------------------------------------------------------- marks
const NS = 'http://www.w3.org/2000/svg';
function mark(tag, attrs, unsure) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.setAttribute('class', unsure ? 'unsure' : 'mark');
  if (!unsure) el.setAttribute('pathLength', 1); // so any shape draws itself from start to end
  marks.appendChild(el);
}
function label(text, x, y) {
  if (!text) return;
  const b = labels.appendChild(document.createElement('b'));
  b.textContent = text;
  const s = screenSize(), w = b.offsetWidth, h = b.offsetHeight;
  b.style.transform = `translate(${Math.round(Math.max(8, Math.min(x, s.w - w - 8)))}px, ${Math.round(Math.max(8, Math.min(y, s.h - h - 8)))}px)`;
}
function clearMarks() {
  for (const el of [...marks.children, ...labels.children]) { el.classList.add('out'); setTimeout(() => el.remove(), 260); }
}
// d: { shape, x, y, rect, to, label, sure }
function drawMark(d) {
  const r = d.rect && { ...here(d.rect), w: d.rect.w, h: d.rect.h }, c = here(d), above = (y) => (y > 44 ? y - 36 : null);
  if (d.shape === 'arrow') {
    const to = here(d.to), a = Math.atan2(to.y - c.y, to.x - c.x), wing = (k) => `L${to.x - 15 * Math.cos(a + k)} ${to.y - 15 * Math.sin(a + k)}`;
    mark('path', { d: `M${c.x} ${c.y} L${to.x} ${to.y} ${wing(0.5)} M${to.x} ${to.y} ${wing(-0.5)}` });
    return label(d.label, c.x + 10, c.y + 10);
  }
  if (!r || d.shape === 'point' && !d.sure) { // not sure which control it is: the area round it
    mark('circle', { cx: c.x, cy: c.y, r: 52 }, true);
    return label(d.label, c.x - 40, above(c.y - 52) ?? c.y + 62);
  }
  if (d.shape === 'underline') {
    const y = r.y + r.h + 4;
    mark('path', { d: `M${r.x} ${y} Q${r.x + r.w / 2} ${y + 5} ${r.x + r.w} ${y - 1}` });
    return label(d.label, r.x, y + 12);
  }
  const pad = d.shape === 'circle' ? 10 : 6;
  if (d.shape === 'circle') mark('ellipse', { cx: r.x + r.w / 2, cy: r.y + r.h / 2, rx: r.w / 2 + pad, ry: r.h / 2 + pad }, d.sure === false);
  else mark('rect', { x: r.x - pad, y: r.y - pad, width: r.w + pad * 2, height: r.h + pad * 2, rx: 10 }, d.sure === false);
  label(d.label, r.x, above(r.y - pad) ?? r.y + r.h + pad + 10);
}

// ---------------------------------------------------------------- what the main process says
const PHASES = ['idle', 'listening', 'thinking', 'speaking', 'pointing', 'waiting', 'typing'];
let drawing = 0, leaving = 0;
// a page already showing the comet knows exactly where it is; the others go by what the main process reckons
const place = (p) => (body.classList.contains('here') ? { x: at.x, y: at.y } : here(p));
const act = {
  look({ bounds, accent, accent2, size: s, calm: c }) {
    const old = origin;
    origin = { x: bounds.x, y: bounds.y };
    for (const p of [pointer, at, ...past]) { p.x += old.x - origin.x; p.y += old.y - origin.y; }
    size = s; calm = c;
    const css = document.documentElement.style;
    css.setProperty('--accent', accent); css.setProperty('--accent-2', accent2); css.setProperty('--size', s);
    body.classList.toggle('calm', c);
    layout();
    wake();
  },
  pointer(m) {
    const p = here(m);
    if (!body.classList.contains('here')) { // it has just come onto this screen: from that side
      const s = screenSize();
      Object.assign(at, { x: Math.max(-40, Math.min(s.w + 40, p.x)), y: Math.max(-40, Math.min(s.h + 40, p.y)), vx: 0, vy: 0 });
      past = [];
    }
    Object.assign(pointer, p);
    body.classList.add('here');
    if (!away && !trip) wake();
  },
  leave() { body.classList.remove('here'); },
  rest({ on }) {
    clearTimeout(dozing);
    body.classList.toggle('resting', on);
    if (on) dozing = setTimeout(doze, FADE);
    else { dozed = false; wake(); }
  },
  phase({ phase }) { for (const p of PHASES) body.classList.toggle(p, p === phase); if (phase !== 'listening') comet.style.removeProperty('--level'); },
  level({ v }) { comet.style.setProperty('--level', v.toFixed(2)); },
  say,
  // to a place it stays at, with something drawn there
  fly(d) {
    const from = place(d.from), r = d.rect && { ...here(d.rect), w: d.rect.w, h: d.rect.h };
    const stop = d.shape === 'arrow' ? here(d) : park({ ...here(d), rect: r }, { w: d.screen.width + d.screen.x - origin.x, h: d.screen.height + d.screen.y - origin.y });
    body.classList.add('here');
    past = [];
    Object.assign(at, from, { vx: 0, vy: 0 });
    away = stop;
    trip = { path: flight(from, stop), start: performance.now() };
    // the reply moves beside it, leaving what is pointed at in the clear
    if (d.shape === 'arrow') {
      const a = here(d), b = here(d.to);
      avoid = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
    } else avoid = r || { x: here(d).x - 52, y: here(d).y - 52, w: 104, h: 104 };
    if (held) { anchor = { ...stop }; layout(); }
    wake();
    clearTimeout(drawing); clearTimeout(leaving);
    if (d.here) drawing = setTimeout(() => drawMark(d), calm ? 0 : trip.path.ms * 0.8);
  },
  // back to the pointer. stay: the pointer is on this screen, so this is the page that keeps showing it
  home({ from, to, stay }) {
    clearTimeout(leaving);
    if (!away && !trip) { if (!stay) act.leave(); return; }
    const start = place(from);
    away = null;
    Object.assign(pointer, here(to));
    Object.assign(at, start, { vx: 0, vy: 0 });
    trip = { path: flight(start, target()), start: performance.now() };
    if (!stay) leaving = setTimeout(act.leave, calm ? 0 : trip.path.ms);
    wake();
  },
  clear() { clearTimeout(drawing); clearMarks(); },
  looking() { const l = $('#looking'); l.classList.remove('on'); void l.offsetWidth; l.classList.add('on'); },
  watching({ text }) { $('#watching').classList.toggle('on', !!text); if (text) $('#watching span').textContent = text; },
};
window.comet.on((m) => act[m.t]?.(m));
window.comet.ready();
