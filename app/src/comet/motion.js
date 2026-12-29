// How Comet moves: plain numbers, no page, so tests/comet-motion.test.mjs can check it.

// Follows the pointer: a critically damped spring, exact for any frame length (so a dropped frame can't make it jump
// past). s: { x, y, vx, vy }, changed in place. It trails a moving pointer by up to 2 / stiffness seconds: at 120 that
// is around 10 ms, just enough to smooth out uneven reports. (It was 17, which trailed by 110 ms and felt like lag.)
export function follow(s, tx, ty, dt, stiffness = 120) {
  const w = stiffness, e = Math.exp(-w * dt);
  for (const [p, v, t] of [['x', 'vx', tx], ['y', 'vy', ty]]) {
    const d = s[p] - t, j = (s[v] + w * d) * dt;
    s[v] = (s[v] - w * j) * e;
    s[p] = t + (d + j) * e;
  }
  return s;
}
export const settled = (s, tx, ty) => Math.abs(s.x - tx) < 0.15 && Math.abs(s.y - ty) < 0.15 && Math.hypot(s.vx, s.vy) < 4;

// The trail goes by time, not frames, so it is as long at 120 Hz as at 60. past: [{ x, y, t }], newest first.
// → where it was at time t (the oldest known place for anything before that)
export function was(past, t) {
  for (let i = 1; i < past.length; i++) {
    const a = past[i], b = past[i - 1];
    if (a.t > t) continue;
    const k = b.t > a.t ? Math.min(1, (t - a.t) / (b.t - a.t)) : 1;
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  }
  return past[past.length - 1];
}

// A flight: a cubic curve that swings out to one side and arrives slowing down. Longer trips take longer, but only by
// the square root, so a trip across two screens still feels quick.
export function flight(from, to) {
  const dx = to.x - from.x, dy = to.y - from.y, d = Math.hypot(dx, dy);
  const ms = Math.max(320, Math.min(1100, 260 + 21 * Math.sqrt(d)));
  // the side that lifts it upwards; straight up or down, to the right
  const nx = d ? -dy / d : 0, ny = d ? dx / d : 0, side = ny > 0 || (ny === 0 && nx < 0) ? -1 : 1;
  const bow = Math.min(130, d * 0.22) * side;
  const a = { x: from.x + dx * 0.2 + nx * bow * 1.25, y: from.y + dy * 0.2 + ny * bow * 1.25 };
  const b = { x: from.x + dx * 0.78 + nx * bow * 0.75, y: from.y + dy * 0.78 + ny * bow * 0.75 };
  return { from, to, a, b, ms };
}
// where it is after a share (0 to 1) of the time
export function along(f, share) {
  const p = Math.max(0, Math.min(1, share));
  const t = p * p * p * (10 - 15 * p + 6 * p * p); // starts and stops with no jerk
  const u = 1 - t, k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  const at = (c) => k[0] * f.from[c] + k[1] * f.a[c] + k[2] * f.b[c] + k[3] * f.to[c];
  return { x: at('x'), y: at('y') };
}

// Where the words go beside the comet: to the right and below, or whichever other side has room. All in this
// screen's own points. Returns the offset from the comet.
export function beside(at, size, screen, gap = 20) {
  const x = at.x + gap + size.w + 8 <= screen.w ? gap : Math.max(-at.x + 8, -gap - size.w);
  let y = -10;
  if (at.y + y + size.h + 8 > screen.h) y = screen.h - 8 - size.h - at.y;
  if (at.y + y < 8) y = 8 - at.y;
  return { x, y };
}
// Where a reply's bubble stays, to be read: beside `anchor` (where the comet was, or is pointing), fully on the screen
// and clear of `avoid` (the thing pointed at). → { x, y, h }: its top left, and the most height it may have there.
const MARGIN = 8, TOP = 34, LEAST = 110; // TOP: clear of the menu bar
export function place(anchor, size, screen, avoid = null, gap = 20) {
  const fit = (v, a, b) => Math.max(a, Math.min(v, b));
  const maxX = screen.w - MARGIN - size.w, h = Math.min(size.h, screen.h - MARGIN - TOP);
  const fitX = (x) => fit(x, MARGIN, maxX);
  const right = anchor.x + gap, left = anchor.x - gap - size.w;
  const x = fitX(right <= maxX ? right : left), y = fit(anchor.y - 10, TOP, screen.h - MARGIN - h);
  const first = { x, y, h };
  if (!avoid) return first;
  const a = { x: avoid.x - 14, y: avoid.y - 14, w: avoid.w + 28, h: avoid.h + 28 };
  const under = Math.max(TOP, a.y + a.h), over = Math.min(h, a.y - TOP), below = Math.min(h, screen.h - MARGIN - under);
  const spots = [first, { x: fitX(left), y, h }, { x: a.x + a.w, y, h }, { x: a.x - size.w, y, h },
    { x, y: under, h: below }, { x, y: a.y - over, h: over }];
  const clear = (s) => s.h >= Math.min(h, LEAST) && s.x >= MARGIN && s.x <= maxX
    && (s.x + size.w <= a.x || s.x >= a.x + a.w || s.y + s.h <= a.y || s.y >= a.y + a.h);
  // the first with room for all of it, else the roomiest
  return spots.filter(clear).sort((p, q) => q.h - p.h)[0] || first;
}
// Where the comet parks while it points at a control: by its lower right corner, not over it
export function park(target, screen) {
  const r = target.rect || { x: target.x - 26, y: target.y - 26, w: 52, h: 52 };
  const x = r.x + r.w + 14, y = r.y + r.h + 10;
  return { x: x < screen.w - 12 ? x : Math.max(12, r.x - 14), y: y < screen.h - 12 ? y : Math.max(12, r.y - 12) };
}
