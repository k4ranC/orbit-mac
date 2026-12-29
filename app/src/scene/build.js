// Makes the scenes: long lists of characters, each with a place, a direction and a colour, laid along surfaces the way
// text runs along a line. No page here (tests/scene.test.mjs); glyphs.js draws them.
//
// Every character belongs to a group. Groups are what moves (nav.js), so the lists themselves never change:
import { ringPlaces, ovalOf, allItems } from './areas.js';
export const G = { BACK: 0, HEAD: 1, GLOW: 2, AREA: 3, LINK: 9, FAV: 15, WORK: 20, ITEM: 25 }; // 6 areas, 6 links, 5 favourites, 5 work, then items
export const ITEMS = 90;     // room for this many panels, agents and pinned apps
export const GROUPS = G.ITEM + ITEMS;
// how a character is drawn: on a closed surface, on a sheet seen from both sides, facing you, along a line of the head, an eye
export const KIND = { SOLID: 0, SHEET: 1, FREE: 2, CAGE: 3, EYE: 4 };
const STRIDE = 16;
const PHI = Math.PI * (3 - Math.sqrt(5));

const sub = (a, b) => a.map((v, i) => v - b[i]), add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export function random(seed) { return () => ((seed = (seed * 16807) % 2147483647) / 2147483647); }

// smooth noise in space, 0 to 1
function noise(x, y, z) {
  const h = (i, j, k) => { const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s); };
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), f = (t) => t * t * (3 - 2 * t), u = f(x - i), v = f(y - j), w = f(z - k);
  const l = (a, b, t) => a + (b - a) * t;
  return l(l(l(h(i, j, k), h(i + 1, j, k), u), l(h(i, j + 1, k), h(i + 1, j + 1, k), u), v), l(l(h(i, j, k + 1), h(i + 1, j, k + 1), u), l(h(i, j + 1, k + 1), h(i + 1, j + 1, k + 1), u), v), w);
}

class Glyphs {
  constructor(seed = 7) { this.data = []; this.count = 0; this.rnd = random(seed); }
  // born: when it arrives as the scene grows, 0 first and 1 last
  put(group, p, u, n, ch, size, c, kind = KIND.SOLID, born = 0.5) {
    this.data.push(p[0], p[1], p[2], this.rnd(), u[0], u[1], u[2], size, n[0], n[1], n[2], ch.charCodeAt(0), Math.round(clamp(c[0]) * 255) + Math.round(clamp(c[1]) * 255) * 256 + Math.round(clamp(c[2]) * 255) * 65536, group, kind, born);
    this.count++;
  }
  free(group, p, ch, size, c, born) { this.put(group, p, [1, 0, 0], [0, 0, 1], ch, size, c, KIND.FREE, born); }
  // text wrapped round a ball in rows. bump(dir) → the distance from the middle, paint(dir, row 0–1) → a colour or null
  ball(group, text, r, size, { bump = () => 1, paint, born = () => 0.5, at = [0, 0, 0], stretch = [1, 1, 1], kind = KIND.SOLID, keep = () => true, warp = (p) => p }) {
    const rows = Math.max(5, Math.round((Math.PI * r * stretch[1]) / (size * 1.08)));
    const point = (la, lo) => { const d = [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)], b = bump(d) * r; return warp([d[0] * b * stretch[0], d[1] * b * stretch[1], d[2] * b * stretch[2]]); };
    let k = 0;
    for (let i = 0; i < rows; i++) {
      const la = Math.PI * ((i + 0.5) / rows - 0.5), n = Math.max(3, Math.round((2 * Math.PI * r * Math.cos(la) * Math.max(stretch[0], stretch[2])) / (size * 0.62)));
      for (let j = 0; j < n; j++) {
        const lo = (j / n) * 2 * Math.PI, d = [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
        const ch = text[k++ % text.length], c = paint(d, i / rows);
        if (!c || ch === ' ' || !keep(d)) continue;
        const p = point(la, lo), du = norm(sub(point(la, lo + 0.02), p)), dv = sub(point(la + 0.02, lo), p);
        this.put(group, add(at, p), du, norm(cross(du, dv)), ch, size, c, kind, born(d));
      }
    }
  }
  // text running along a bent tube, line beside line. path: points; radius(t)
  tube(group, text, path, radius, size, paint, born = (t) => t) {
    const len = [0];
    for (let i = 1; i < path.length; i++) len.push(len[i - 1] + Math.hypot(...sub(path[i], path[i - 1])));
    const total = len[len.length - 1], steps = Math.ceil(total / (size * 0.62)), lines = Math.max(3, Math.round((2 * Math.PI * radius(0.3)) / (size * 0.95)));
    let side = null, i = 0, k = 0;
    for (let s = 0; s < steps; s++) {
      const want = ((s + 0.5) / steps) * total;
      while (i < path.length - 2 && len[i + 1] < want) i++;
      const f = (want - len[i]) / (len[i + 1] - len[i] || 1), t = want / total, mid = mix(path[i], path[i + 1], f), dir = norm(sub(path[i + 1], path[i]));
      side = norm(side ? add(side, dir, -dot(side, dir)) : cross(dir, Math.abs(dir[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0]));
      const other = cross(dir, side), r = radius(t);
      for (let l = 0; l < lines; l++) {
        const a = (l / lines) * 2 * Math.PI, n = norm(add(side.map((v) => v * Math.cos(a)), other, Math.sin(a)));
        const ch = text[(s + l * 7) % text.length]; k++;
        if (ch !== ' ') this.put(group, add(mid, n, r), dir, n, ch, size * clamp(r / radius(0.3), 0.5, 1.15), paint(t, a), KIND.SOLID, born(t));
      }
    }
    return k;
  }
  // a leaf or petal: a curved sheet of text from `at`, pointing along dir
  leaf(group, text, at, dir, up, length, width, size, c, born) {
    const side = norm(cross(dir, up)), top = norm(cross(side, dir)), rows = Math.max(2, Math.round((width * 2) / size)), cols = Math.max(4, Math.round(length / (size * 0.62)));
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const t = (j + 0.5) / cols, v = (i + 0.5) / rows * 2 - 1, w = width * Math.sin(Math.PI * t ** 0.75) ** 0.8;
      if (w < size * 0.3) continue;
      const lift = 0.32 * length * Math.sin(t * 2.2) + Math.abs(v) * w * 0.55;
      const p = add(add(add(at, dir, t * length), side, v * w), top, lift), slope = norm(add(dir, top, 0.7 * Math.cos(t * 2.2)));
      this.put(group, p, slope, norm(cross(side, slope)), text[(i * 11 + j) % text.length].trim() || '.', size, mix(c, [1, 1, 1], 0.25 * (Math.abs(v) > 0.7 ? 1 : 0)), KIND.SHEET, born);
    }
  }
  done() { return { data: new Float32Array(this.data), count: this.count, stride: STRIDE }; }
}

// ------------------------------------------------------------------ what every scene has
const CODE = 'const orbit = head.look(you); for (const area of areas) area.float(t * 0.4); if (needs(you)) glow(amber); ';
const INK = '01{}[]()<>+=*/;:.%&#$@!?abcdefxyz';
function stars(b, n, spread, c = [0.75, 0.82, 1]) {
  for (let i = 0; i < n; i++) {
    const a = b.rnd() * 6.283, r = 3 + spread * Math.sqrt(b.rnd());
    b.free(G.BACK, [Math.cos(a) * r, Math.sin(a) * r * 0.75, -3 - b.rnd() * 7], b.rnd() < 0.55 ? '.' : INK[Math.floor(b.rnd() * INK.length)], 0.05 + b.rnd() * 0.05, c.map((v) => v * (0.12 + 0.5 * b.rnd() ** 3)), b.rnd());
  }
}
// the head's lines are text too; its colour comes from its group, so these are white
function theHead(b, lines, glow = 900) {
  for (const [i, j] of lines) for (let k = 0; k < 17; k++) for (let row = 0; row < 2; row++) b.put(G.HEAD, [i, j, (k + 0.5) / 17], [row, 0, 0], [0, 0, 1], CODE[(k + row * 17 + i * 5 + j * 3) % CODE.length].trim() || '-', 0.075, [1, 1, 1], KIND.CAGE, 0.1);
  for (const e of [0, 1]) b.put(G.HEAD, [e, 0, 0], [1, 0, 0], [0, 0, 1], '\x7f', 0.2, [1, 1, 1], KIND.EYE, 0.2);
  for (let i = 0; i < glow; i++) { // what rises off it
    const y = 1 - (2 * (i + 0.5)) / glow, r = Math.sqrt(1 - y * y), n = [Math.cos(i * PHI) * r, y, Math.sin(i * PHI) * r];
    b.put(G.GLOW, n.map((v) => v * (1.06 + 0.5 * b.rnd() ** 2)), [1, 0, 0], n, INK[i % INK.length], 0.045 + 0.03 * b.rnd(), [1, 1, 1].map((v) => v * (0.25 + 0.5 * b.rnd())), KIND.FREE, b.rnd() * 0.4);
  }
}
const label = (area) => `${area.items.map((x) => x.name.toLowerCase().replace(/\s+/g, '_')).join('() ')}() `.replace(/[^\x20-\x7e]/g, '') || 'orbit() ';
// the small things: favourites, work and items. body(b, group, text, colour, i) draws one, about 1 across
function smallOnes(b, areas, favs, body) {
  favs.forEach((f, i) => body(b, G.FAV + i, `${f.name.toLowerCase()} `, hex(f.color), i));
  for (let i = 0; i < 5; i++) b.ball(G.WORK + i, 'working() ', 1, 0.3, { paint: () => [1, 1, 1], bump: (d) => 0.8 + 0.3 * noise(d[0] * 3 + i, d[1] * 3, d[2] * 3), born: () => 0.8 });
  let k = 0;
  for (const a of areas) for (const it of allItems(a)) { if (k < ITEMS) body(b, G.ITEM + k, `${it.name.toLowerCase()} `.replace(/[^\x20-\x7e]/g, '') || 'app ', hex(a.color), k); k++; }
}

// ------------------------------------------------------------------ the solar system
// Areas stay at their own place on their orbit, so you learn where each is; they only sway (nav.js).
const TILT = 0.5; // the orbits lie back this much: how tall they look beside how wide
// The first two are the large ones in front, the last two the small ones at the back.
const PLANETS = [[5.2, 217, 0.73], [5.15, 323, 0.73], [4.05, 167, 0.5], [4.0, 13, 0.48], [5.1, 129, 0.4], [5.05, 51, 0.38]]; // orbit, where on it, size
function solar(b, areas, favs, lines) {
  stars(b, 2600, 13);
  theHead(b, lines, 1500);
  PLANETS.forEach(([r], i) => { // the orbits: a character at a time, brighter towards the front
    const n = Math.round(r * 62), c = hex(areas[i].color);
    for (let k = 0; k < n; k++) { const a = (k / n) * 2 * Math.PI, z = Math.sin(a); if (k % 9 > 6) continue; b.free(G.BACK, [Math.cos(a) * r, z * r * TILT, -z * r * 0.45], '-.:'[k % 3], 0.045, mix([0.5, 0.6, 0.8], c, 0.6).map((v) => v * (0.3 - 0.13 * z)), 0.2 + 0.4 * (k / n)); }
  });
  const ringed = (g, r, c, text) => { for (let line = 0; line < 7; line++) { const R = r * (1.42 + line * 0.11), n = Math.round((2 * Math.PI * R) / 0.042); if (line === 3) continue; for (let k = 0; k < n; k++) { const a = (k / n) * 2 * Math.PI, ch = text[(k + line * 5) % text.length]; if (ch !== ' ') b.put(g, [Math.cos(a) * R, Math.sin(a) * R * 0.28, Math.sin(a) * R * 0.95], [-Math.sin(a), Math.cos(a) * 0.28, Math.cos(a) * 0.95], [0, 0.95, -0.28], ch, 0.062, c.map((v) => v * (0.9 - 0.08 * line)), KIND.SHEET, 0.6 + 0.3 * (k / n)); } } };
  areas.forEach((a, i) => {
    const r = PLANETS[i][2], c = hex(a.color), pale = mix(c, [1, 1, 1], 0.38), deep = c.map((v) => v * (i ? 0.34 : 0.5)), text = label(a);
    const skin = [
      (d) => mix(deep, pale, clamp(0.5 + 0.5 * Math.sin(d[1] * 11 + 2.2 * noise(d[0] * 3, d[1] * 2, d[2] * 3)))),                       // soft bands
      (d) => { const n = noise(d[0] * 5, d[1] * 5, d[2] * 5); return n < 0.33 ? deep : mix(c, pale, clamp(n * 1.8 - 0.9)); },             // craters
      (d) => { const n = noise(d[0] * 2.4 + 4, d[1] * 2.4, d[2] * 2.4) * 0.65 + noise(d[0] * 7, d[1] * 7, d[2] * 7) * 0.35; return n > 0.53 ? pale : n > 0.47 ? c : deep; }, // seas and land
      (d) => mix(deep, pale, clamp(0.5 + 0.55 * Math.sin(Math.atan2(d[2], d[0]) * 3 + d[1] * 8))),                                       // a swirl
      (d) => { const n = noise(d[0] * 3 + 9, d[1] * 3, d[2] * 3); return Math.abs(d[1]) > 0.86 ? [0.9, 1, 0.96] : n > 0.5 ? c : deep; },   // land with pale poles
      (d) => mix(c.map((v) => v * 0.45), pale, clamp(0.5 + 0.5 * Math.sin(d[1] * 17))),                                                    // fine bands
    ][i];
    b.ball(G.AREA + i, text, r, 0.062, { paint: skin, born: (d) => 0.35 + 0.1 * i + 0.1 * (d[1] + 1) });
    if (a.id === 'talk' || a.id === 'system') ringed(G.AREA + i, r, pale, text);
    orbitLink(b, i, a);
  });
  smallOnes(b, areas, favs, (x, g, text, c, i) => x.ball(g, text, 1, 0.24, { paint: (d) => (noise(d[0] * 2.6 + i, d[1] * 2.6, d[2] * 2.6) > 0.5 ? mix(c, [1, 1, 1], 0.5) : c.map((v) => v * 0.55)), born: () => 0.85 }));
  return PLANETS.map(([r, deg, size]) => { const a = (deg * Math.PI) / 180; return { at: [Math.cos(a) * r, Math.sin(a) * r * TILT, -Math.sin(a) * r * 0.45], size }; });
}
// inside an area of the solar system, its moons share a path
function orbitLink(b, i, area) {
  if (!area.items.length) return;
  const [rx, ry] = ovalOf(area), n = Math.round((rx + ry) * 40), c = hex(area.color);
  for (let k = 0; k < n; k++) { const a = (k / n) * 2 * Math.PI; if (k % 7 < 5) b.free(G.LINK + i, [Math.sin(a) * rx, Math.cos(a) * ry, 0.35], '-~.'[k % 3], 0.06, c.map((v) => v * 0.6), k / n); }
}

// ------------------------------------------------------------------ the tree
const bend = (pts, n = 40) => { // a smooth line through the points
  const out = [];
  for (let s = 0; s < pts.length - 1; s++) for (let k = 0; k < n; k++) {
    const t = k / n, q = (i) => pts[clamp(i, 0, pts.length - 1)], [a, p1, p2, d] = [q(s - 1), q(s), q(s + 1), q(s + 2)];
    out.push(p1.map((_, i) => 0.5 * (2 * p1[i] + (p2[i] - a[i]) * t + (2 * a[i] - 5 * p1[i] + 4 * p2[i] - d[i]) * t * t + (3 * p1[i] - a[i] - 3 * p2[i] + d[i]) * t ** 3)));
  }
  return [...out, pts[pts.length - 1]];
};
const CROWNS = [[-2.75, 1.62, 0.5, 0.95], [2.8, 1.58, 0.4, 0.95], [-4.4, 0.2, -0.3, 0.78], [4.45, 0.15, -0.2, 0.76], [-3.05, -1.15, 0.4, 0.62], [3.1, -1.18, 0.4, 0.62]]; // place and size
function tree(b, areas, favs, lines) {
  stars(b, 1500, 13, [0.7, 0.95, 0.85]);
  theHead(b, lines, 700);
  const wood = [0.62, 0.42, 0.26], bark = 'root -> trunk -> branch -> leaf; grow(); ';
  const brown = (t, a) => mix(wood, [0.95, 0.72, 0.45], 0.35 + 0.35 * Math.sin(a * 5 + t * 40));
  // the trunk divides below the head and holds it like a lantern
  const foot = [0, -3.1, 0], fork = [0, -1.75, 0];
  b.tube(G.BACK, bark, bend([foot, [0.08, -2.5, 0.05], fork]), (t) => 0.42 - 0.17 * t + 0.25 * (1 - t) ** 6, 0.075, brown, (t) => t * 0.2);
  for (let k = 0; k < 9; k++) { const a = (k / 9) * 6.283 + 0.3, far = 1.2 + 0.7 * b.rnd(); b.tube(G.BACK, bark, bend([[0, -2.95, 0], [Math.cos(a) * far * 0.45, -3.1, Math.sin(a) * far * 0.35], [Math.cos(a) * far, -3.34 - 0.1 * b.rnd(), Math.sin(a) * far * 0.6]], 16), (t) => 0.13 * (1 - t) + 0.015, 0.06, brown, (t) => t * 0.12); }
  CROWNS.forEach(([x, y, z, r], i) => {
    const s = Math.sign(x), high = y > 1, a = areas[i], c = hex(a.color), text = label(a), low = y < 0;
    const elbow = high ? [s * 1.25, -0.35, 0.1] : low ? [s * 1.3, -1.62, 0.35] : [s * 2.1, -0.82, -0.1];
    b.tube(G.BACK, bark, bend([[0, -1.95, 0], [s * 0.45, -1.5, 0.05], elbow, [x * 0.93, y - r * 0.42, z], [x, y, z]]), (t) => 0.2 * (1 - t) ** 0.8 + 0.035, 0.066, brown, (t) => 0.15 + t * 0.3);
    // the crown: leaves standing on a cloud of a ball, each a small sheet of the area's own words
    const n = Math.round(150 * r);
    for (let k = 0; k < n; k++) {
      const yy = 1 - (2 * (k + 0.5)) / n, q = Math.sqrt(1 - yy * yy), d = [Math.cos(k * PHI) * q, yy, Math.sin(k * PHI) * q];
      const R = r * (0.62 + 0.36 * noise(d[0] * 2 + i * 5, d[1] * 2, d[2] * 2) + 0.12 * b.rnd()), p = [d[0] * R * 1.18, d[1] * R * 0.8, d[2] * R * 0.9];
      const dir = norm([d[0] + (b.rnd() - 0.5) * 0.9, d[1] * 0.5 - 0.25 + (b.rnd() - 0.5) * 0.7, d[2] + (b.rnd() - 0.5) * 0.9]);
      b.leaf(G.AREA + i, text, p, dir, [0, 1, 0.2], 0.3 + 0.14 * b.rnd(), 0.085 + 0.03 * b.rnd(), 0.058, mix(c.map((v) => v * 0.42), mix(c, [1, 1, 1], 0.2), clamp(0.5 + 0.5 * d[1] + 0.35 * (b.rnd() - 0.3))), 0.45 + 0.35 * b.rnd());
    }
    // twigs that grow out to its panels when you come close
    ringPlaces(a.items.length, ovalOf(a)).forEach((p, k) => b.tube(G.LINK + i, 'grow(); ', bend([[0, 0, 0.2], [p[0] * 0.45 + 0.12 * (k % 2 ? 1 : -1), p[1] * 0.55, 0.45], p], 20), (t) => 0.06 * (1 - t) + 0.018, 0.075, (t, q) => mix(brown(t, q), c, 0.25 + t * 0.5)));
  });
  // blossom: five petals round a bright middle
  smallOnes(b, areas, favs, (x, g, text, c, i) => {
    for (let ring = 0; ring < 2; ring++) for (let k = 0; k < 5 + ring; k++) {
      const a = (k / (5 + ring)) * 6.283 + ring * 0.6 + i, up = ring ? 0.75 : 0.25;
      x.leaf(g, text, [0, 0, 0], norm([Math.cos(a), Math.sin(a), up]), [0, 0, 1], ring ? 0.75 : 1.15, ring ? 0.3 : 0.42, 0.21, mix(c, [1, 1, 1], ring ? 0.45 : 0.08), 0.85);
    }
    for (let k = 0; k < 16; k++) x.free(g, [Math.cos(k * PHI) * 0.05 * Math.sqrt(k), Math.sin(k * PHI) * 0.05 * Math.sqrt(k), 0.55], '*', 0.2, [1, 0.92, 0.6], 0.9);
  });
  return CROWNS.map(([x, y, z, size]) => ({ at: [x, y, z], size }));
}

// ------------------------------------------------------------------ the brain
// Seen from the side, cut down the middle, looking left: the folded outside goes round in an arch with the head in the
// hollow under it, the temporal lobe runs along the bottom, the small striped brain and the stem are at the lower back.
// Shapes here are how deep inside its outline a point is; above 0 is inside.
const oval = (x, y, cx, cy, rx, ry, turn = 0) => { const c = Math.cos(turn), s = Math.sin(turn), X = ((x - cx) * c + (y - cy) * s) / rx, Y = (-(x - cx) * s + (y - cy) * c) / ry, l = Math.hypot(X, Y); return (1 - l) * (l * Math.min(rx, ry) + (1 - l) * Math.min(rx, ry)); };
const HOLLOW = (x, y) => oval(x, y, 0, 0.05, 1.9, 1.6);
const ARCH = (x, y) => Math.min(oval(x, y, 0.05, 0.62, 4.05, 2.45, -0.05), -HOLLOW(x, y), y + 1.45 + 0.1 * Math.sin(x * 2));
const TEMPLE = (x, y) => Math.min(oval(x, y, -1.02, -1.62, 2.62, 1.02, 0.1), -HOLLOW(x, y));
const SMALL = (x, y) => oval(x, y, 2.4, -1.78, 1.36, 0.84, 0.16);
// where each area is, in the order of the areas: the front, the back of the top, the temple, the top, the back, the small one
const LOBE_AT = [[-3.02, 0.7], [1.95, 2.02], [-1.15, -1.98], [-0.62, 2.36], [3.05, 0.42], [2.45, -1.82]];
function brain(b, areas, favs, lines) {
  stars(b, 1300, 13, [0.8, 0.8, 1]);
  theHead(b, lines, 700);
  // winding folds, as fat as they are far apart: 0 in a groove, 1 on a ridge
  const fold = (x, y) => { const w = 2.1 * noise(x * 0.95 + 3, y * 0.95, 1.7) + 0.7 * noise(x * 2.1 + 9, y * 2.1, 5.2); return Math.abs(Math.sin(w * 8 + 0.6 * x)); };
  const lobe = (x, y) => { // which area of the arch
    const wander = 0.34 * (noise(x * 1.6 + 5, y * 1.6, 8) - 0.5) + 0.1 * Math.sin(y * 5 + x * 3), a = x + wander - 0.22 * (Math.max(y, 0.6) - 2);
    return a < -1.5 ? 0 : a < 0.5 ? 3 : y + wander * 1.3 > 1.02 + 0.12 * (x - 3) ? 1 : 4;
  };
  const size = 0.056, dx = size * 0.62, dy = size * 1.02, texts = areas.map(label), colours = areas.map((a) => hex(a.color)), k = areas.map(() => 0);
  // a rounded relief: how far it stands out towards you at a point
  const relief = (shape, bumps, thick) => (x, y) => { const d = shape(x, y); if (d <= 0) return null; const u = Math.min(1, d / 0.55); return thick * Math.sqrt(1 - (1 - u) ** 2) + bumps(x, y) * Math.min(1, d * 5); };
  const lay = (up, which, paint, step = 0.012) => {
    for (let y = -3.4; y < 3.4; y += dy) for (let x = -4.4; x < 4.4; x += dx) {
      const z = up(x, y); if (z == null) continue;
      const i = which(x, y), c = paint(x, y, i); if (i < 0) continue;
      const ch = texts[i][k[i]++ % texts[i].length]; if (ch === ' ') continue;
      const X = up(x + step, y) ?? z - step * 2, Y = up(x, y + step) ?? z - step * 2, u = norm([step, 0, X - z]), n = norm([z - X, z - Y, step]), m = LOBE_AT[i];
      b.put(G.AREA + i, [x - m[0], y - m[1], z], u, n, ch, size, c, KIND.SOLID, 0.2 + 0.06 * i + 0.12 * (x + 4) / 8);
    }
  };
  const tissue = (x, y, i) => { const f = fold(x, y), c = colours[i], pale = mix(c, [1, 1, 1], 0.32); return f < 0.26 ? c.map((v) => v * 0.05) : mix(c.map((v) => v * 0.28), pale, clamp((f - 0.26) * 1.55)); };
  // a dark line where two lobes meet
  const edge = (x, y, i) => lobe(x + 0.05, y) !== i || lobe(x, y + 0.05) !== i;
  lay(relief(ARCH, (x, y) => 0.2 * Math.min(1, fold(x, y) * 1.5), 0.7), (x, y) => (TEMPLE(x, y) > 0 ? -1 : lobe(x, y)), (x, y, i) => (i < 0 ? null : edge(x, y, i) ? [0.01, 0.01, 0.02] : tissue(x, y, i)));
  lay(relief(TEMPLE, (x, y) => 0.2 * Math.min(1, fold(x, y) * 1.5), 0.85), () => 2, (x, y, i) => (TEMPLE(x, y) < 0.05 ? [0.01, 0.01, 0.02] : tissue(x, y, i)));
  const leaf = (x, y) => Math.abs(Math.sin((y + 1.78 - 0.16 * (x - 2.4) + 0.11 * (x - 2.4) ** 2 * Math.sign(y + 1.78)) * 15)); // the small one is in fine, curved leaves
  lay(relief(SMALL, (x, y) => 0.1 * leaf(x, y), 0.6), () => 5, (x, y, i) => mix(colours[i].map((v) => v * 0.1), mix(colours[i], [1, 1, 1], 0.25), clamp(leaf(x, y) * 1.25 - 0.2)));
  // the bridge between the halves, cut through: a pale arch along the hollow; and the stem
  const arc = Array.from({ length: 25 }, (_, q) => { const a = Math.PI * (1.08 - 1.2 * (q / 24)); return [Math.cos(a) * 1.82, 0.05 + Math.sin(a) * 1.52, 0.12]; });
  b.tube(G.BACK, 'corpus callosum ', arc, (t) => 0.11 + 0.05 * Math.cos(t * 6.28) ** 2, 0.056, (t, a) => [0.62, 0.64, 0.86].map((v) => v * (0.5 + 0.3 * Math.sin(a))), (t) => 0.3 + t * 0.2);
  b.tube(G.BACK, 'stem ', bend([[1.2, -1.4, -0.4], [1.22, -2.1, -0.25], [1.3, -2.75, -0.2], [1.6, -3.45, -0.3]], 14), (t) => 0.36 - 0.14 * t + 0.07 * Math.sin(t * 5), 0.06, (t, a) => [0.42, 0.44, 0.64].map((v) => v * (0.55 + 0.35 * Math.sin(a * 3)) * (1 - t * 0.5)), (t) => 0.3 + t * 0.2);
  areas.forEach((a, i) => ringPlaces(a.items.length, ovalOf(a)).forEach((p, q) => { // nerves out to its panels
    const line = bend([[0, 0, 0.7], [p[0] * 0.4, p[1] * 0.6 + 0.2 * (q % 2 ? 1 : -1), 1.15], [p[0] * 0.75, p[1] * 0.8, 1.1], [p[0], p[1], p[2] + 0.8]], 18);
    b.tube(G.LINK + i, 'signal ', line, (t) => 0.035 + 0.02 * Math.sin(t * 25) ** 2, 0.07, (t) => mix(colours[i], [1, 1, 1], 0.2 + 0.4 * t));
  }));
  const places = LOBE_AT.map(([x, y]) => ({ at: [x, y, 0], size: 0.9 }));
  // a nerve cell: a small round body with arms
  smallOnes(b, areas, favs, (x, g, text, c, i) => {
    x.ball(g, text, 0.62, 0.2, { paint: (d) => mix(c, [1, 1, 1], 0.25 + 0.4 * noise(d[0] * 4 + i, d[1] * 4, d[2] * 4)), born: () => 0.85 });
    for (let k = 0; k < 7; k++) { const a = (k / 7) * 6.283 + i, z = 0.35 * Math.sin(k * 2.4 + i), far = 1.05 + 0.3 * x.rnd(); x.tube(g, text, bend([[0, 0, 0], [Math.cos(a) * 0.65, Math.sin(a) * 0.65, z], [Math.cos(a + 0.3) * far, Math.sin(a + 0.3) * far, z * 1.6]], 8), (t) => 0.1 * (1 - t) + 0.02, 0.17, (t) => mix(c, [1, 1, 1], 0.2 * t), () => 0.9); }
  });
  return places;
}

export const SCENES = [
  { id: 'solar', name: 'Solar system', about: 'Six planets round the head', art: '  .  -o-  .\n o  ( @ )  O\n  \'  -.-  \'', make: solar, light: 1 }, // light: how much it falls from the head rather than from you
  { id: 'tree', name: 'Tree', about: 'Branches that grow out', art: ' &%&  &%&\n%&\\| @ |/&%\n    \\|/', make: tree, light: 0.45 },
  { id: 'brain', name: 'Brain', about: 'Side on, lit by thought', art: '  ({~}{~})\n({~( @ )~})\n ({~~~)|(=)', make: brain, light: 0.25 },
];
// areas: areasFor(…) · favs: [{ name, color }] · lines: HEAD_LINES → { data, count, stride, places: [{ at, size }], light }
export function makeScene(id, areas, favs, lines) {
  const s = SCENES.find((x) => x.id === id) || SCENES[0], b = new Glyphs();
  const places = s.make(b, areas, favs, lines);
  return { ...b.done(), places, light: s.light };
}
