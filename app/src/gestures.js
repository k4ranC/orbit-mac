// Hand gestures from hand landmarks. Pure logic: no camera, no DOM, no imports, so anything can use it (Hand controls
// in src/hands.js, a 3D panel) and tests/gestures.test.mjs can feed it made-up hands.
//
//   const g = new Gestures({ sensitivity: 1, dominant: 'right' });
//   const off = g.on('grabmove', (e) => …);
//   g.update({ t: ms, aspect: videoWidth / videoHeight, hands: [{ landmarks: [21 × {x, y, z}], label, score }] });
//
// Landmarks are MediaPipe's: 0–1 across the camera image, not mirrored. Every x, y sent out is 0–1 across the window,
// mirrored like a mirror (your right is the right), smoothed.
//
// Events (all carry { type, t, x, y }):
//   wake, sleep{reason}                an open hand was raised / the hand went away or was lowered
//   move                               the pointing hand moved
//   pinchstart                         then exactly one of: click | grabstart | pinchcancel{reason}
//   click                              a short pinch (x, y: where the hand was just before the fingers closed)
//   grabstart                          the pinch was held or moved; then grabmove{dx, dy}*, then one of:
//     grabend{reason}                  reason: open (let go) | two (the other hand joined) | lost | lowered | reset
//     throw{dir}                       a quick flick while holding: 'left' or 'right'
//   twostart, twomove{scale, rotate, dx, dy}*, twoend{reason}     both hands pinching; x, y is the middle.
//                                      scale: 1 at the start; rotate: radians, clockwise on screen (for 3D)
//   scrollstart, scroll{dx, dy}*, scrollend                       two fingers up
//   menustart                          thumb and middle finger pinched, the index clearly apart: then one of
//   rightclick | menucancel{reason}    a quick release (x, y as for click), or held too long, moved, index came in
//   palm                               an open hand held still: release or cancel
//   swipe{dir, fingers}                a quick sideways flick that stops: with two fingers up (fingers: 2), or, only when
//                                      opts.swipe is on, with the open hand (fingers: 5)
//   fist                               the open hand closed and held
//   call                               thumb and little finger out, the rest folded (a telephone), held
//   frame{hands, seen}                 after every update: what to draw

export const TUNE = {
  score: 0.5,          // a hand MediaPipe is less sure of than this is ignored
  minSize: 0.045,      // palm length as a share of the image height: smaller is someone far away
  lowY: 0.88,          // a palm lower than this in the image is resting; lower down when the control area reaches lower…
  lowMost: 0.96,       // …but never lower than this
  deskY: 0.7,          // below this a working hand also has to stand up: one on the keyboard or mouse points at the screen
  stand: 0.45,         // how much of the palm's length, measured in depth too, has to be upwards there
  upright: 0.35,       // how upright the hand must be (1 = fingers straight up, 0 = sideways)
  wakeMs: 220,         // an open, raised hand for this long wakes the controls
  settleMs: 150,       // …and pinches only count this long after that
  lowerMs: 350,        // lowered or turned away for this long: asleep
  graceMs: 300,        // a hand lost by the tracker for less than this carries on
  pinchOn: 0.3,        // thumb–index gap (in palm lengths) that closes a pinch…
  pinchOffBy: 1.45,    // …and it only opens again beyond pinchOn × this (hysteresis)
  pinchMs: 30,         // either must last this long, so one odd frame does nothing
  reach: 0.4,          // in a fist the index fingertip is on the palm: not a pinch
  menuReach: 0.55,     // pointing with one finger rests the thumb on the folded middle one: not a right click
  holdMs: 450,         // a pinch held this long is a grab…
  holdMove: 0.045,     // …or one that moved this far
  // thumb–middle pinch (right click). Its gap closes and reopens like the index pinch's (pinchOn, pinchOffBy)
  menuApart: 0.55,     // it only starts with thumb–index at least this far apart…
  menuKeep: 0.45,      // …and is dropped if the index comes nearer than this
  menuMs: 80,          // the fingers have to stay together this long…
  menuMax: 700,        // …and open again within this
  menuMove: 0.07,      // a hand that moved this far wasn't clicking
  aimBackMs: 90,       // a click lands where the hand was this long before the pinch
  poseMs: 100,         // two fingers up for this long starts scrolling
  palmMs: 700, palmStill: 0.022, palmMoved: 0.08,
  palmQuietMs: 1500,   // no still-palm this long after a right click (the hand that clicked is still there)
  flickSpeed: 3,       // window widths a second at the flick's fastest
  flickDist: 0.2, flickMs: 320, flickSettle: 0.4,
  steadyMs: 45,        // a pose has to last this long to count, and to stop counting: one odd frame changes nothing
  fistMs: 500, fistFrom: 900, // a fist held this long counts, if the hand was open this shortly before it closed
  callMs: 600, holdStill: 0.09,
  swipeDist: 0.3,      // an open hand's swipe goes further than a flick…
  swipeAfter: 300,     // …starts this long after waking…
  swipeAgain: 350, swipeBack: 1000, // …and then the next waits: longer the other way, as the hand is only coming back
  swipeLost: 90,       // a hand that left the picture mid-swipe is taken to have finished it
  // Someone leaning back: their hand looks small, and moves less of the picture. A hand that wakes looking smaller than
  // farSize gets a control area to match, round the place it was raised
  farSize: 0.12, farLeast: 0.4,
  // The part of the image that covers the window, at sensitivity 1: low and to the dominant hand's side (elbow on the
  // desk), so the hand stays off the face. offsetX is towards that side in the mirrored picture, from the middle.
  reachX: 0.42, reachY: 0.32, offsetX: 0.17, centreY: 0.68,
};

// One Euro filter (Casiez et al. 2012): steady when still, quick when moving
export class OneEuro {
  constructor(minCutoff = 1, beta = 0, dCutoff = 1) { this.min = minCutoff; this.beta = beta; this.d = dCutoff; this.reset(); }
  reset() { this.x = null; this.dx = 0; this.t = 0; }
  static alpha(cutoff, dt) { const r = 2 * Math.PI * cutoff * dt; return r / (r + 1); }
  filter(v, ms) {
    if (this.x === null) { this.x = v; this.t = ms; return v; }
    const dt = Math.max(1, ms - this.t) / 1000;
    this.t = ms;
    this.dx += OneEuro.alpha(this.d, dt) * ((v - this.x) / dt - this.dx);
    this.x += OneEuro.alpha(this.min + this.beta * Math.abs(this.dx), dt) * (v - this.x);
    return this.x;
  }
}

const NONE = { open: false, two: false, fist: false, call: false };
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));

// Where the middle of the window is in the mirrored camera picture (0–1). spot: the person's own comfortable position,
// { x, y, hand } as it was saved, mirrored over if the other hand is dominant now; null for the default.
export function controlCentre(spot, dominant = 'right', tune = TUNE) {
  const side = dominant === 'left' ? -1 : 1;
  if (!Number.isFinite(spot?.x) || !Number.isFinite(spot?.y)) return { x: 0.5 + side * tune.offsetX, y: tune.centreY };
  const x = spot.hand && spot.hand !== dominant ? 1 - spot.x : spot.x;
  return { x: clamp(x, 0.2, 0.8), y: clamp(spot.y, 0.45, 0.78) }; // the whole window stays inside the picture
}

// what one hand's landmarks say, in units that don't depend on how far away it is
export function readHand(lm, aspect = 4 / 3) {
  const d = (a, b) => Math.hypot((lm[a].x - lm[b].x) * aspect, lm[a].y - lm[b].y, ((lm[a].z || 0) - (lm[b].z || 0)) * aspect);
  const size = Math.max(d(0, 9), d(5, 17) * 1.1, 1e-6);
  const out = (tip, pip) => d(tip, 0) > d(pip, 0) * 1.08;
  const fingers = [out(8, 6), out(12, 10), out(16, 14), out(20, 18)]; // index, middle, ring, little
  const flat = Math.hypot((lm[9].x - lm[0].x) * aspect, lm[9].y - lm[0].y) || 1e-6;
  const palm = [0, 5, 9, 13, 17];
  const gap = d(4, 8) / size, midGap = d(4, 12) / size;
  const reach = d(8, 5) / size, midReach = d(12, 9) / size; // small: that fingertip is folded onto the palm
  const thumbOut = d(4, 17) > d(3, 17) * 1.05 && d(4, 5) > size * 0.5;
  return {
    size, gap, midGap, fingers,
    reach, midReach,
    upright: (lm[0].y - lm[9].y) / flat,
    stand: (lm[0].y - lm[9].y) / Math.max(d(0, 9), 1e-6), // like upright, but small for a hand pointing at the camera
    cx: palm.reduce((s, i) => s + lm[i].x, 0) / 5,
    cy: palm.reduce((s, i) => s + lm[i].y, 0) / 5,
    open: fingers.every(Boolean) && gap > 0.5 && midGap > 0.5,
    two: fingers[0] && fingers[1] && !fingers[2] && !fingers[3] && gap > 0.5 && midGap > 0.5,
    fist: !fingers.some(Boolean) && !thumbOut && reach < 0.55 && midReach < 0.55, // not a thumb up, nor a pinch with the rest folded
    call: !fingers[0] && !fingers[1] && !fingers[2] && fingers[3] && thumbOut,
  };
}

// A flick in a run of { t, ux, uy }: one short, fast, mostly sideways burst that covered some ground and then stopped
// (or was let go of). A slow drag, or a long one, is not a flick, and neither is one stray frame.
export function findFlick(hist, { released = false, tune = TUNE, dist = tune.flickDist } = {}) {
  const v = [];
  for (let i = 1; i < hist.length; i++) {
    const dt = (hist[i].t - hist[i - 1].t) / 1000;
    if (dt > 0) v.push({ i, t: hist[i].t, v: (hist[i].ux - hist[i - 1].ux) / dt });
  }
  if (v.length < 2) return null;
  const now = hist[hist.length - 1].t;
  let p = -1;
  v.forEach((s, k) => { if (now - s.t <= 260 && (p < 0 || Math.abs(s.v) > Math.abs(v[p].v))) p = k; });
  if (p < 0 || Math.abs(v[p].v) < tune.flickSpeed) return null;
  if (!released && Math.abs(v[v.length - 1].v) > tune.flickSettle * Math.abs(v[p].v)) return null; // still going
  const part = (k) => k >= 0 && k < v.length && v[k].v * v[p].v > 0 && Math.abs(v[k].v) > 0.25 * Math.abs(v[p].v);
  let a = p, b = p;
  while (part(a - 1)) a--;
  while (part(b + 1)) b++;
  if (b - a < 1) return null;
  const from = hist[v[a].i - 1], to = hist[v[b].i];
  const dx = to.ux - from.ux, dy = to.uy - from.uy;
  if (to.t - from.t > tune.flickMs || Math.abs(dx) < dist || Math.abs(dy) > 0.7 * Math.abs(dx)) return null;
  return dx < 0 ? 'left' : 'right';
}

let nextId = 1;

export class Gestures {
  // sensitivity: 1 = a comfortable reach covers the window; higher = smaller movements
  // dominant: 'right' | 'left', the hand that points when both are up
  // swap: this camera's left and right labels are the wrong way round (found out in the tutorial)
  // pinchOn: the person's own pinch gap (from the tutorial); view: the window's width / height
  // spot: their comfortable position (see controlCentre), null for the default
  // swipe: an open hand can swipe (over other apps; in Orbit it points, and a quick point would look the same)
  // wakeMs: how long a hand has to be raised, if not the usual
  constructor(opts = {}) {
    this.opts = { sensitivity: 1, dominant: 'right', swap: false, pinchOn: TUNE.pinchOn, view: 1.6, spot: null, swipe: false, wakeMs: 0, ...opts };
    this.tune = { ...TUNE, ...(opts.tune || {}) };
    this.subs = new Map();
    this.tracks = [];
    this.primary = null;
    this.two = null;
    this.last = 0;
  }
  set(opts) {
    if ('swap' in opts && !!opts.swap !== !!this.opts.swap) this.tracks.forEach((h) => { h.label = { left: 'right', right: 'left' }[h.label] || h.label; });
    Object.assign(this.opts, opts);
  }
  on(type, fn) { // '*' hears everything but frame
    if (!this.subs.has(type)) this.subs.set(type, new Set());
    this.subs.get(type).add(fn);
    return () => this.subs.get(type).delete(fn);
  }
  emit(type, e) {
    const ev = { type, t: this.last, ...e };
    this.subs.get(type)?.forEach((f) => f(ev));
    if (type !== 'frame') this.subs.get('*')?.forEach((f) => f(ev));
  }
  // what is going on now ends, and every hand has to be raised again (paused, switched off)
  reset() {
    this.endAll('reset');
    this.tracks.forEach((h) => h.awake && this.emit('sleep', { ...this.at(h), reason: 'reset' }));
    this.tracks = []; this.primary = null;
  }

  // ---- one frame
  update({ t, hands = [], aspect = 4 / 3 }) {
    if (t <= this.last) t = this.last + 1;
    if (this.last && t - this.last > 800) { this.last = t; this.reset(); } // the camera was away: start clean
    this.last = t;
    this.match(this.read(hands, aspect), t);
    for (const h of [...this.tracks]) {
      if (h.seen === t) continue;
      if (h === this.primary && t - h.seen >= this.tune.swipeLost) this.openSwipe(h, t, true);
      if (t - h.seen > this.tune.graceMs) this.drop(h, 'lost');
    }
    for (const h of this.tracks) if (h.seen === t) { this.pinch(h, t); this.wake(h, t); }
    this.pickPrimary();
    this.bothHands(t);
    const p = this.primary;
    if (p && p.seen === t && !this.two) this.oneHand(p, t);
    this.emit('frame', {
      seen: hands.length > 0, aspect,
      hands: this.tracks.filter((h) => h.seen === t).map((h) => ({ id: h.id, ...(h !== p || this.two ? this.wideAt(h) : this.at(h)), label: h.label, awake: h.awake, primary: h === p, pinched: h.pinched, gap: h.f.gap, menuPinch: !!h.menu, open: h.pose.open, twoFingers: h.pose.two, hold: h.hold && !h.hold.fired && h.hold.k > 0.15 ? { kind: h.hold.kind, k: h.hold.k } : null, raised: h.raised, holding: !!h.down?.grab || !!this.two, landmarks: h.lm, size: h.f.size, cx: h.f.cx, cy: h.f.cy })),
    });
  }

  read(hands, aspect) {
    const out = [];
    for (const x of hands) {
      if (x?.landmarks?.length !== 21 || (x.score ?? 1) < this.tune.score) continue;
      const f = readHand(x.landmarks, aspect);
      if (f.size < this.tune.minSize) continue;
      if (out.some((o) => Math.hypot(o.f.cx - f.cx, o.f.cy - f.cy) < f.size * 0.35)) continue; // the same hand found twice
      const l = String(x.label || '').toLowerCase();
      const label = l === 'left' || l === 'right' ? (this.opts.swap ? (l === 'left' ? 'right' : 'left') : l) : '';
      out.push({ f, label, lm: x.landmarks });
    }
    return out.slice(0, 2);
  }
  // the same hand from frame to frame is the nearest one, whatever order and label the tracker gives it
  match(seen, t) {
    const pairs = [];
    for (const s of seen) for (const h of this.tracks) pairs.push({ s, h, d: Math.hypot(s.f.cx - h.f.cx, s.f.cy - h.f.cy) });
    pairs.sort((a, b) => a.d - b.d);
    const done = new Set();
    for (const { s, h, d } of pairs) {
      if (d > 0.35 || done.has(s) || done.has(h)) continue;
      done.add(s); done.add(h);
      this.place(h, s, t);
    }
    for (const s of seen) {
      if (done.has(s) || this.tracks.length >= 2) continue;
      const h = { id: nextId++, fx: new OneEuro(0.9, 12), fy: new OneEuro(0.9, 12), hist: [], awake: false, pinched: false, spent: false, down: null, menu: null, menuFrom: null, menuSpent: false, scroll: null, palmAt: null, pose: { ...NONE }, turning: {}, area: null, hold: null, openAt: -1e9, swiped: null };
      this.tracks.push(h);
      this.place(h, s, t);
    }
  }
  place(h, s, t) {
    const T = this.tune, k = this.opts.sensitivity;
    Object.assign(h, { f: s.f, lm: s.lm, seen: t });
    this.steady(h, t);
    h.wide = h.wide == null ? s.f.size : h.wide + 0.2 * (s.f.size - h.wide); // how big it looks, without the jitter
    if (s.label) h.label = h.awake && h.label ? h.label : s.label; // it can flicker: the label it woke with stays
    const c = this.areaOf(h);
    h.ux = (1 - s.f.cx - c.x) * k / (T.reachX * c.s) + 0.5;
    h.uy = (s.f.cy - c.y) * k / (T.reachY * c.s) + 0.5;
    h.x = clamp(h.fx.filter(h.ux, t)); h.y = clamp(h.fy.filter(h.uy, t));
    h.hist.push({ t, ux: h.ux, uy: h.uy, x: h.x, y: h.y });
    while (h.hist.length > 2 && t - h.hist[0].t > 1000) h.hist.shift();
  }
  // a pose changes only once the new one has lasted: a finger that flickers for a frame doesn't restart a wait or a scroll
  steady(h, t) {
    for (const k in NONE) {
      if (h.f[k] === h.pose[k]) { delete h.turning[k]; continue; }
      h.turning[k] ??= t;
      if (t - h.turning[k] < this.tune.steadyMs && h.wide != null) continue;
      h.pose[k] = h.f[k]; delete h.turning[k];
    }
    if (h.pose.open) h.openAt = t;
  }
  // the part of the picture this hand moves about in: the usual one, or for someone further away a smaller one
  areaOf(h) { return h.area || { ...this.centre(), s: 1 }; }
  centre() { return controlCentre(this.opts.spot, this.opts.dominant, this.tune); }
  lowY(h) {
    const T = this.tune;
    if (h?.area) return clamp(h.area.y + (T.reachY * h.area.s) / 2 / this.opts.sensitivity + 0.06, 0, T.lowMost);
    return clamp(this.centre().y + T.reachY / 2 / this.opts.sensitivity + 0.1, T.lowY, T.lowMost);
  }
  at(h) { return { x: h.x, y: h.y }; }
  // Two hands can't both be on one side: between them the window's middle is the picture's middle, and neither is
  // held at the window's edge (the filtered position without the clamp or the offset).
  wide(h) { const c = this.areaOf(h); return { x: h.fx.x + (c.x - 0.5) * this.opts.sensitivity / (this.tune.reachX * c.s), y: h.fy.x }; }
  wideAt(h) { const p = this.wide(h); return { x: clamp(p.x), y: clamp(p.y) }; }
  was(h, t) { let r = h.hist[0]; for (const p of h.hist) if (p.t <= t) r = p; return r; }

  // closes below one gap, opens above a wider one, and either has to last
  pinch(h, t) {
    const T = this.tune, on = this.opts.pinchOn, { gap, reach } = h.f;
    const want = h.pinched ? gap < on * T.pinchOffBy : gap < on && reach > T.reach && !h.f.fist;
    if (want === h.pinched) { h.turn = null; return; }
    h.turn ??= t;
    if (t - h.turn < T.pinchMs) return;
    h.pinched = want; h.turn = null;
    if (!want) h.spent = false; // open again: the next pinch counts
  }
  wake(h, t) {
    const T = this.tune;
    const low = this.lowY(h);
    h.raised = h.f.cy < low && h.f.upright > T.upright && (h.f.cy < T.deskY || h.f.stand > T.stand);
    if (!h.awake) {
      if (h.pinched) h.spent = true; // a pinch from before waking never counts
      if (h.f.midGap < this.opts.pinchOn) h.menuSpent = true;
      if (!h.raised || !h.pose.open) { h.wakeAt = null; return; }
      h.wakeAt ??= t;
      if (t - h.wakeAt < (this.opts.wakeMs || T.wakeMs)) return;
      Object.assign(h, { awake: true, wokeAt: t, spent: false, badAt: null, hold: null, swiped: null });
      if (h.wide < T.farSize) { // leaning back
        h.area = { x: 1 - h.f.cx, y: h.f.cy, s: Math.max(T.farLeast, h.wide / T.farSize) };
        h.fx.reset(); h.fy.reset(); h.hist = [];
        this.place(h, { f: h.f, lm: h.lm, label: '' }, t);
      }
      this.emit('wake', { ...this.at(h), label: h.label });
      return;
    }
    // while carrying something the hand may tilt as it likes; only putting it down counts
    const fine = h.down?.grab || this.two ? h.f.cy < low + 0.03 : h.raised;
    if (fine) { h.badAt = null; return; }
    h.badAt ??= t;
    if (t - h.badAt >= T.lowerMs) this.sleep(h, 'lowered');
  }
  sleep(h, reason) {
    this.end(h, reason);
    if (h.awake) this.emit('sleep', { ...this.at(h), reason });
    Object.assign(h, { awake: false, wakeAt: null, badAt: null, palmAt: null, hold: null, area: null });
    if (this.primary === h) this.primary = null;
  }
  drop(h, reason) { this.sleep(h, reason); this.tracks = this.tracks.filter((x) => x !== h); }

  // whoever is busy keeps pointing; otherwise the dominant hand
  pickPrimary() {
    const up = this.tracks.filter((h) => h.awake);
    const p = this.primary;
    if (p && up.includes(p) && (p.down || p.menu || p.scroll || this.two)) return;
    this.primary = up.find((h) => h.label === this.opts.dominant) || (up.includes(p) ? p : up[0]) || null;
    if (p && p !== this.primary) this.end(p, 'reset');
  }

  // ---- both hands pinching: stretch, turn, carry
  bothHands(t) {
    const pair = this.tracks.filter((h) => h.awake && h.pinched && !h.spent && t - h.wokeAt >= this.tune.settleMs);
    const mid = ([a, b]) => { const p = this.wide(a), q = this.wide(b); return { x: clamp((p.x + q.x) / 2), y: clamp((p.y + q.y) / 2) }; };
    const span = (two) => { const [a, b] = two.map((h) => this.wide(h)); return [Math.max(0.02, Math.hypot((b.x - a.x) * this.opts.view, b.y - a.y)), Math.atan2(b.y - a.y, (b.x - a.x) * this.opts.view)]; };
    if (!this.two) {
      if (pair.length < 2) return;
      pair.sort((a, b) => a.x - b.x);
      pair.forEach((h) => this.end(h, 'two'));
      const [d, a] = span(pair), m = mid(pair);
      this.two = { pair, d, a, m };
      this.emit('twostart', { ...m, a: this.wideAt(pair[0]), b: this.wideAt(pair[1]) });
      return;
    }
    const held = this.two.pair;
    if (held.some((h) => !h.pinched)) { this.endTwo('open'); return; }
    if (held.some((h) => h.seen !== t)) return; // within the grace time
    const [d, a] = span(held), m = mid(held);
    let rotate = a - this.two.a;
    if (rotate > Math.PI) rotate -= 2 * Math.PI; else if (rotate < -Math.PI) rotate += 2 * Math.PI;
    this.emit('twomove', { ...m, scale: d / this.two.d, rotate, dx: m.x - this.two.m.x, dy: m.y - this.two.m.y });
  }
  endTwo(reason) {
    if (!this.two) return;
    const { pair } = this.two;
    this.two = null;
    pair.forEach((h) => { h.spent = h.pinched; }); // the hand still closed does nothing until it opens
    const [p, q] = pair.map((h) => this.wideAt(h));
    this.emit('twoend', { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, reason });
  }

  // ---- one hand: point, click, grab, throw, scroll, hold still
  oneHand(h, t) {
    const T = this.tune;
    if (this.menuPinch(h, t)) { h.palmAt = null; return; }
    if (h.pinched && !h.spent && !h.down && t - h.wokeAt >= T.settleMs) {
      this.endScroll(h);
      const aim = this.was(h, t - T.aimBackMs);
      h.down = { t, x: aim.x, y: aim.y, sx: h.x, sy: h.y, grab: false };
      this.emit('pinchstart', { x: aim.x, y: aim.y });
    }
    // a hand closing into a fist looks like a pinch on the way
    if (h.down && !h.down.grab && h.pinched && h.pose.fist) { this.end(h, 'fist'); h.pinched = false; h.spent = false; }
    const d = h.down;
    if (d && h.pinched) {
      if (!d.grab && (t - d.t >= T.holdMs || Math.hypot(h.x - d.sx, h.y - d.sy) > T.holdMove)) {
        d.grab = true;
        this.emit('grabstart', { x: d.x, y: d.y });
      }
      if (d.grab) {
        this.emit('grabmove', { ...this.at(h), dx: h.x - d.sx, dy: h.y - d.sy });
        this.flick(h, false);
      }
    } else if (d) {
      if (!d.grab) { h.down = null; this.emit('click', { x: d.x, y: d.y }); }
      else if (!this.flick(h, true)) { h.down = null; this.emit('grabend', { ...this.at(h), reason: 'open' }); }
    }
    if (h.pinched) { h.palmAt = null; h.hold = null; return; }
    this.emit('move', this.at(h));
    if (this.holding(h, t)) { h.palmAt = null; return; }
    if (this.openSwipe(h, t)) { h.palmAt = null; return; }
    this.scrolling(h, t);
    this.stillPalm(h, t);
  }
  // a fist or a telephone, held still: once each time it is made. True while one is being made
  holding(h, t) {
    const T = this.tune, kind = h.pose.call ? 'call' : h.pose.fist ? 'fist' : null;
    if (!kind) { h.hold = null; return false; }
    if (h.hold?.kind !== kind) {
      // a hand that was never properly open is only resting, or already holding something of its own
      h.hold = { kind, t, x: h.x, y: h.y, k: 0, fired: t - h.wokeAt < T.settleMs || (kind === 'fist' && t - h.openAt > T.fistFrom) };
      this.endScroll(h);
    }
    const o = h.hold;
    if (o.fired) return true;
    if (Math.hypot(h.x - o.x, h.y - o.y) > T.holdStill) Object.assign(o, { t, x: h.x, y: h.y }); // moving: wait again
    o.k = Math.min(1, (t - o.t) / (kind === 'fist' ? T.fistMs : T.callMs));
    if (o.k >= 1) { o.fired = true; this.emit(kind, this.at(h)); }
    return true;
  }
  // the open hand waved to one side. gone: it isn't in the picture just now
  openSwipe(h, t, gone = false) {
    const T = this.tune;
    if (!this.opts.swipe || !h.awake || h.down || h.menu || h.scroll?.on || this.two || h.pinched || t - h.openAt > 400) return false;
    const from = Math.max(h.wokeAt + T.swipeAfter, h.swiped ? h.swiped.t : 0);
    const dir = findFlick(h.hist.filter((p) => p.t >= from), { released: gone, tune: T, dist: T.swipeDist });
    return dir ? this.swiped(h, t, dir, 5) : false;
  }
  swiped(h, t, dir, fingers) {
    const T = this.tune, was = h.swiped;
    if (was && t - was.at < (was.dir === dir ? T.swipeAgain : T.swipeBack)) { was.t = t; return false; } // only coming back
    h.swiped = { t, at: t, dir };
    this.emit('swipe', { ...this.at(h), dir, fingers });
    return true;
  }
  // thumb and middle finger, quickly: right click. True while one is going on (nothing else is then)
  menuPinch(h, t) {
    const T = this.tune, on = this.opts.pinchOn, { gap, midGap, midReach } = h.f;
    const opened = midGap >= on * T.pinchOffBy;
    const m = h.menu;
    if (!m) {
      if (opened) h.menuSpent = false;
      // hysteresis as for the index pinch: once the fingers have closed (menuFrom set), a gap wobbling just above
      // pinchOn doesn't start the count again; only one opened beyond pinchOn × pinchOffBy does
      const closed = midGap < (h.menuFrom != null ? on * T.pinchOffBy : on);
      const starts = !h.menuSpent && !h.down && !h.pinched && t - h.wokeAt >= T.settleMs && closed && midReach > (h.f.fingers[2] ? T.reach : T.menuReach) && gap > T.menuApart;
      if (!starts) { h.menuFrom = null; return false; }
      h.menuFrom ??= t;
      if (t - h.menuFrom < T.menuMs) return false;
      this.endScroll(h);
      const aim = this.was(h, h.menuFrom - T.aimBackMs);
      h.menu = { t: h.menuFrom, x: aim.x, y: aim.y, sx: h.x, sy: h.y, open: null };
      h.menuFrom = null;
      this.emit('menustart', { x: aim.x, y: aim.y });
      return true;
    }
    const why = gap < T.menuKeep ? 'index' : Math.hypot(h.x - m.sx, h.y - m.sy) > T.menuMove ? 'moved' : (m.open ?? t) - m.t > T.menuMax ? 'held' : '';
    if (why) { this.endMenu(h, why); return false; }
    if (!opened) { m.open = null; return true; }
    m.open ??= t;
    if (t - m.open < T.pinchMs) return true; // one odd frame isn't letting go
    h.menu = null;
    // the open hand staying there must not close the menu that just opened: no still-palm for a moment.
    // (Marking palmAt as fired here did nothing: oneHand clears palmAt whenever menuPinch returns true.)
    h.palmQuiet = t + T.palmQuietMs;
    this.emit('rightclick', { x: m.x, y: m.y });
    return true;
  }
  endMenu(h, reason) {
    if (!h.menu) return;
    h.menu = null; h.menuSpent = true; // nothing more until thumb and middle finger part
    this.emit('menucancel', { ...this.at(h), reason });
  }
  flick(h, released) {
    const from = h.down.t;
    const dir = findFlick(h.hist.filter((p) => p.t >= from), { released, tune: this.tune });
    if (!dir) return false;
    h.down = null; h.spent = h.pinched;
    this.emit('throw', { ...this.at(h), dir });
    return true;
  }
  scrolling(h, t) {
    if (h.scroll?.on) {
      const dir = findFlick(h.hist.filter((p) => p.t >= Math.max(h.scroll.t, h.swiped?.t || 0)), { tune: this.tune });
      if (dir && this.swiped(h, t, dir, 2)) { h.scroll.x = h.x; h.scroll.y = h.y; return; }
      if (h.pose.two) {
        h.scroll.off = null;
        const dx = h.x - h.scroll.x, dy = h.y - h.scroll.y;
        h.scroll.x = h.x; h.scroll.y = h.y;
        if (dx || dy) this.emit('scroll', { ...this.at(h), dx, dy });
        return;
      }
      h.scroll.off ??= t;
      if (t - h.scroll.off >= this.tune.poseMs) this.endScroll(h);
      return;
    }
    if (!h.pose.two) { h.scroll = null; return; }
    h.scroll ??= { since: t };
    if (t - h.scroll.since < this.tune.poseMs) return;
    h.scroll = { on: true, t, x: h.x, y: h.y };
    this.emit('scrollstart', this.at(h));
  }
  endScroll(h) { const on = h.scroll?.on; h.scroll = null; if (on) this.emit('scrollend', this.at(h)); }
  stillPalm(h, t) {
    const T = this.tune;
    if (!h.pose.open || h.scroll?.on) { h.palmAt = null; return; }
    // just after a right click: the hand that clicked counts as having held still already, so it has to move away
    // before a still palm can close the menu it opened
    if (t < (h.palmQuiet || 0)) { h.palmAt = { t, x: h.x, y: h.y, fired: true }; return; }
    if (h.palmAt?.fired) { if (Math.hypot(h.x - h.palmAt.x, h.y - h.palmAt.y) > T.palmMoved) h.palmAt = null; return; }
    if (!h.palmAt || Math.hypot(h.x - h.palmAt.x, h.y - h.palmAt.y) > T.palmStill) { h.palmAt = { t, x: h.x, y: h.y }; return; }
    if (t - h.palmAt.t < T.palmMs) return;
    h.palmAt.fired = true;
    this.emit('palm', this.at(h));
  }

  // whatever this hand was doing ends (its pinch does nothing more until it opens)
  end(h, reason) {
    if (this.two?.pair.includes(h)) this.endTwo(reason);
    const d = h.down;
    h.down = null;
    if (d) this.emit(d.grab ? 'grabend' : 'pinchcancel', { ...this.at(h), reason });
    if (h.pinched && reason !== 'two') h.spent = true;
    this.endMenu(h, reason);
    h.menuFrom = null;
    this.endScroll(h);
  }
  endAll(reason) { this.tracks.forEach((h) => this.end(h, reason)); }
}
