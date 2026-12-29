// The camera looks 30 times a second and the screen draws 60 or 120: this fills in between, so nothing a hand moves
// goes in steps. Pure logic (no camera, no DOM, no imports; tests/hand-smooth.test.mjs).
//
//   Follow    a point that keeps up with the hand between looks, a little ahead of the last one to make up for the delay
//   Smoother  the gestures of src/gestures.js in, the same ones out: carrying, stretching and scrolling at the screen's
//             own rate, and a scroll that runs on after a flick. Everything else passes straight through, in order.

const LEAD = 55;       // ms: a moving hand is guessed to be up to this far ahead of the last look (camera + model + drawing)
const CATCH_UP = 24;   // ms: how quickly the drawn point closes the distance
const ahead = (age) => (age > 120 ? 0 : Math.min(LEAD, age + LEAD / 2));
const RUN_ON = 325;    // ms: how long a flicked scroll takes to die down
const RUN_FROM = 0.45; // windows a second: a slower scroll just stops
const REST = 0.02;

export class Follow {
  constructor() { this.x = null; }
  // where the hand was seen, at this time
  to(x, y, t) {
    if (this.x === null) Object.assign(this, { x, y, tx: x, ty: y, vx: 0, vy: 0, t });
    const dt = t - this.t;
    if (dt > 0) {
      const k = 0.6;
      this.vx += ((x - this.tx) / dt - this.vx) * k; this.vy += ((y - this.ty) / dt - this.vy) * k;
      if (dt > 150) this.vx = this.vy = 0; // it was away
    }
    Object.assign(this, { tx: x, ty: y, t });
  }
  // moved on by dt ms of drawing; age: ms since it was last seen
  step(dt, age = 0) {
    const lead = ahead(age), k = 1 - Math.exp(-dt / CATCH_UP);
    // a slow hand is being careful: no guessing
    const sure = Math.min(1, Math.hypot(this.vx, this.vy) / 0.0006);
    this.x += (this.tx + this.vx * lead * sure - this.x) * k;
    this.y += (this.ty + this.vy * lead * sure - this.y) * k;
    return this;
  }
}

const KEYS = { grabmove: ['x', 'y', 'dx', 'dy'], twomove: ['x', 'y', 'dx', 'dy', 'scale', 'rotate'] };

export class Smoother {
  // out(event): where the gestures go on to
  constructor(out) { this.out = out; this.now = null; this.goal = null; this.speeds = {}; this.age = 0; this.roll = null; this.end = null; }
  get busy() { return !!(this.goal || this.roll); }

  push(e) {
    const keys = KEYS[e.type];
    if (keys) {
      const was = this.goal?.type === e.type ? this.goal : null;
      if (!was) { this.now = { x: e.x - e.dx, y: e.y - e.dy, dx: 0, dy: 0, scale: 1, rotate: 0 }; this.speeds = {}; }
      const dt = was ? e.t - was.t : 0;
      if (dt > 0) for (const n of keys) this.speeds[n] = dt > 150 ? 0 : (this.speeds[n] || 0) * 0.4 + ((e[n] - was[n]) / dt) * 0.6;
      this.goal = e; this.age = 0;
      return;
    }
    if (e.type === 'move') { this.out(e); return; }
    if (e.type === 'scroll') {
      const r = (this.roll ??= { x: 0, y: 0, vx: 0, vy: 0, t: e.t - 33 });
      const dt = Math.max(8, e.t - r.t);
      r.x += e.dx; r.y += e.dy; r.t = e.t; r.e = e;
      r.vx += (e.dx / dt - r.vx) * 0.5; r.vy += (e.dy / dt - r.vy) * 0.5;
      return;
    }
    if (e.type === 'scrollend' && this.roll) { // runs on, and only then ends
      const r = this.roll, fast = Math.hypot(r.vx, r.vy) * 1000 > RUN_FROM && e.t - r.t < 200;
      if (fast) { r.x += r.vx * RUN_ON; r.y += r.vy * RUN_ON; }
      this.end = e;
      return;
    }
    this.settle();
    this.out(e);
  }
  // everything still on its way arrives now
  settle() {
    if (this.goal) { const g = this.goal; this.goal = null; this.out(g); }
    if (this.roll) { const e = this.end; this.roll = this.end = null; if (e) this.out(e); }
  }
  // one drawn frame, dt ms after the last
  step(dt) {
    if (this.goal) {
      const g = this.goal, k = 1 - Math.exp(-dt / CATCH_UP), e = { ...g };
      this.age += dt;
      const sure = Math.min(1, Math.hypot(this.speeds.x || 0, this.speeds.y || 0) / 0.0006), lead = ahead(this.age) * sure;
      for (const n of KEYS[g.type]) e[n] = this.now[n] += (g[n] + (this.speeds[n] || 0) * lead - this.now[n]) * k;
      this.out(e);
    }
    if (this.roll) {
      const r = this.roll, k = 1 - Math.exp(-dt / (this.end ? RUN_ON / 2.2 : CATCH_UP));
      const dx = r.x * k, dy = r.y * k;
      r.x -= dx; r.y -= dy;
      if (dx || dy) this.out({ ...r.e, dx, dy });
      if (this.end && Math.hypot(r.x, r.y) < REST / 20) { const e = this.end; this.roll = this.end = null; this.out(e); }
    }
  }
}
