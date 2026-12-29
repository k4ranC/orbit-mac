// The pointer as a solid thing among the moons: it knocks them away, they bounce off their planet and each other, and are
// pulled back to where they belong. No page here (tests/scene.test.mjs). The characters do the same on the graphics card
// (glyphs.js). Lengths are the scene's own; a body is { x, y, r (its place and size), ox, oy (how far off it is), vx, vy }.
const PULL = 13, DRAG = 3.4, FASTEST = 6.5, BOUNCE = 0.45;
export const atRest = (b) => !b.ox && !b.oy && !b.vx && !b.vy;
const limit = (b) => { const v = Math.hypot(b.vx, b.vy); if (v > FASTEST) { b.vx *= FASTEST / v; b.vy *= FASTEST / v; } };

// one frame. planet: { x, y, r } · hand: { x0, y0, x1, y1, r } where the pointer went in it, or null when it isn't touching
export function knock(bodies, planet, hand, dt) {
  if (!hand && bodies.every(atRest)) return;
  const far = hand ? Math.hypot(hand.x1 - hand.x0, hand.y1 - hand.y0) : 0;
  const steps = Math.min(24, Math.max(Math.ceil(dt / 0.008), Math.ceil(far / 0.06))), h = dt / steps; // small ones, so nothing is jumped over
  const hvx = hand ? (hand.x1 - hand.x0) / dt : 0, hvy = hand ? (hand.y1 - hand.y0) / dt : 0;
  for (let s = 1; s <= steps; s++) {
    for (const b of bodies) {
      b.vx += (-PULL * b.ox - DRAG * b.vx) * h; b.vy += (-PULL * b.oy - DRAG * b.vy) * h;
      b.ox += b.vx * h; b.oy += b.vy * h;
      if (hand && far > 0) { // a still pointer is not in the way: things come home past it
        const k = s / steps, dx = b.x + b.ox - (hand.x0 + (hand.x1 - hand.x0) * k), dy = b.y + b.oy - (hand.y0 + (hand.y1 - hand.y0) * k), d = Math.hypot(dx, dy), reach = b.r + hand.r;
        if (d < reach) {
          const nx = d > 1e-6 ? dx / d : 0, ny = d > 1e-6 ? dy / d : 1, into = (hvx - b.vx) * nx + (hvy - b.vy) * ny;
          if (into > 0) { b.vx += nx * into * (1 + BOUNCE); b.vy += ny * into * (1 + BOUNCE); }
          b.ox += nx * (reach - d) * 0.5; b.oy += ny * (reach - d) * 0.5; // eased out of the way rather than jumping
          limit(b);
        }
      }
      if (planet) {
        const dx = b.x + b.ox - planet.x, dy = b.y + b.oy - planet.y, d = Math.hypot(dx, dy) || 1e-6, reach = Math.min(planet.r + b.r, Math.hypot(b.x - planet.x, b.y - planet.y)); // its own place is never inside
        if (d < reach) { const nx = dx / d, ny = dy / d, into = b.vx * nx + b.vy * ny; if (into < 0) { b.vx -= nx * into * (1 + BOUNCE); b.vy -= ny * into * (1 + BOUNCE); } b.ox += nx * (reach - d); b.oy += ny * (reach - d); }
      }
    }
    for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) { // each other
      const a = bodies[i], b = bodies[j];
      if (atRest(a) && atRest(b)) continue;
      const dx = b.x + b.ox - a.x - a.ox, dy = b.y + b.oy - a.y - a.oy, d = Math.hypot(dx, dy) || 1e-6;
      if (d >= Math.min(a.r + b.r, Math.hypot(b.x - a.x, b.y - a.y))) continue;
      const nx = dx / d, ny = dy / d, into = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
      if (into > 0) { const k = into * (1 + BOUNCE) * 0.5; a.vx -= nx * k; a.vy -= ny * k; b.vx += nx * k; b.vy += ny * k; }
    }
  }
  for (const b of bodies) if (Math.hypot(b.ox, b.oy) < 5e-4 && Math.hypot(b.vx, b.vy) < 5e-3) b.ox = b.oy = b.vx = b.vy = 0;
}
