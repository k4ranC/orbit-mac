// Lens's arithmetic: cropping, straightening a page, and noticing a hand held still or a thumbs-up. Pure logic with no
// imports, camera or DOM, so tests/lens-vision.test.mjs can run it.

// the part of a w × h picture that a zoom shows (from the middle), in whole pixels
export function zoomRect(w, h, zoom = 1) {
  const z = Math.max(1, zoom), cw = Math.round(w / z), ch = Math.round(h / z);
  return { x: Math.round((w - cw) / 2), y: Math.round((h - ch) / 2), w: cw, h: ch };
}
// w × h made to fit a longest side, never made bigger
export function fit(w, h, side) {
  const k = Math.min(1, side / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

// ---------------------------------------------------------------- a page's four corners → a straight page
// quad: [top left, top right, bottom right, bottom left], each { x, y }
const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export function quadSize(q, side = 2000) {
  const w = Math.max(far(q[0], q[1]), far(q[3], q[2])), h = Math.max(far(q[0], q[3]), far(q[1], q[2]));
  return fit(Math.max(1, w), Math.max(1, h), side);
}
// corners that make a proper four-sided shape: turning the same way at each, and not tiny
export function goodQuad(q) {
  let sign = 0, area = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const turn = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (!turn || (sign && Math.sign(turn) !== sign)) return false;
    sign = Math.sign(turn);
    area += a.x * b.y - b.x * a.y;
  }
  return sign > 0 && Math.abs(area) / 2 > 400;
}
// (u, v) from 0 to 1 across the straight page → the point in the photo (a projective map: Heckbert 1989)
export function quadMap([p0, p1, p2, p3]) {
  const sx = p0.x - p1.x + p2.x - p3.x, sy = p0.y - p1.y + p2.y - p3.y;
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dy1 = p1.y - p2.y, dy2 = p3.y - p2.y;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
  const a = p1.x - p0.x + g * p1.x, b = p3.x - p0.x + h * p3.x, d = p1.y - p0.y + g * p1.y, e = p3.y - p0.y + h * p3.y;
  return (u, v) => { const k = g * u + h * v + 1; return { x: (a * u + b * v + p0.x) / k, y: (d * u + e * v + p0.y) / k }; };
}
// src: { data (RGBA), width, height } → the page's pixels, w × h, blended between neighbours
export function straighten(src, quad, w, h) {
  const { data, width: sw, height: sh } = src, out = new Uint8ClampedArray(w * h * 4), at = quadMap(quad);
  for (let j = 0, o = 0; j < h; j++) {
    for (let i = 0; i < w; i++, o += 4) {
      const p = at((i + 0.5) / w, (j + 0.5) / h);
      const x = Math.min(sw - 1, Math.max(0, p.x - 0.5)), y = Math.min(sh - 1, Math.max(0, p.y - 0.5));
      const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1), fx = x - x0, fy = y - y0;
      const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, d = (y1 * sw + x1) * 4;
      for (let k = 0; k < 3; k++) {
        out[o + k] = (data[a + k] * (1 - fx) + data[b + k] * fx) * (1 - fy) + (data[c + k] * (1 - fx) + data[d + k] * fx) * fy;
      }
      out[o + 3] = 255;
    }
  }
  return out;
}

// ---------------------------------------------------------------- hands-free
// how different two small pictures are: the mean change per colour value, 0 to 255
export function difference(a, b) {
  if (!a || !b || a.length !== b.length) return 255;
  let sum = 0, n = 0;
  for (let i = 0; i < a.length; i += 4) { sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += 3; }
  return n ? sum / n : 255;
}

// a fist with the thumb pointing up. lm: MediaPipe's 21 points of one hand; aspect: the picture's width / height
export function thumbUp(lm, aspect = 4 / 3) {
  if (lm?.length !== 21) return false;
  const d = (a, b) => Math.hypot((lm[a].x - lm[b].x) * aspect, lm[a].y - lm[b].y);
  const size = Math.max(d(0, 9), d(5, 17), 1e-6);
  const curled = [[8, 6], [12, 10], [16, 14], [20, 18]].every(([tip, joint]) => d(tip, 0) < d(joint, 0) * 1.05);
  const rise = lm[2].y - lm[4].y, side = Math.abs(lm[4].x - lm[2].x) * aspect;
  const top = [5, 6, 8, 9, 10, 12, 14, 18].every((i) => lm[4].y < lm[i].y);
  return curled && top && rise > size * 0.4 && rise > side * 1.2 && lm[4].y < lm[3].y;
}

export const HANDS_FREE = {
  still: 2.2, moved: 6,   // the difference() that counts as still, and as moving
  stillMs: 1500,          // still for this long, with a hand in the picture
  handMs: 1500,           // a hand seen this recently counts as in the picture
  thumbMs: 600,           // a thumbs-up held this long
  gapMs: 300,             // …and one missed for less than this carries on
  restMs: 4000,           // nothing for this long after a capture
};
// Says when to take a picture. Holding still counts once per pose: something has to move before it counts again, and a
// hand has to be in the picture, so an empty room or a still chair never sets it off.
export class HandsFree {
  constructor(tune = {}) { this.tune = { ...HANDS_FREE, ...tune }; this.reset(); }
  reset() { this.armed = false; this.stillAt = null; this.handAt = -1e9; this.thumbAt = null; this.thumbSeen = -1e9; this.thumbDone = false; this.rest = -1e9; }
  // a hand (or none) seen at t
  hand(t, { seen, thumb }) {
    if (seen) this.handAt = t;
    if (thumb) { this.thumbAt ??= t; this.thumbSeen = t; } else if (t - this.thumbSeen > this.tune.gapMs) { this.thumbAt = null; this.thumbDone = false; }
    if (thumb && !this.thumbDone && t - this.thumbAt >= this.tune.thumbMs && t >= this.rest) { this.thumbDone = true; return this.fire(t, 'thumb'); }
    return null;
  }
  // how much the picture changed since the last look
  motion(t, diff) {
    const T = this.tune;
    if (diff > T.moved) { this.armed = true; this.stillAt = null; return null; }
    if (diff > T.still) { this.stillAt = null; return null; }
    this.stillAt ??= t;
    if (this.armed && t >= this.rest && t - this.stillAt >= T.stillMs && t - this.handAt <= T.handMs) return this.fire(t, 'still');
    return null;
  }
  fire(t, why) { this.armed = false; this.stillAt = null; this.rest = t + this.tune.restMs; return why; }
}
