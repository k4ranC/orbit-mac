// The head: twelve points and thirty lines that never change, only where the points are. One angle opens and closes it,
// smoothly, from a cut gem (0) through the ball it rests as (REST) to a squarer cage (45): Buckminster Fuller's
// "jitterbug". Here too is the small one drawn in the command bar's orb. The big one is drawn by glyphs.js.
export const REST = (Math.atan(2 / (1 + Math.sqrt(5))) * 180) / Math.PI;
export function headPoints(angle) {
  const a = Math.sin((angle * Math.PI) / 180), b = Math.cos((angle * Math.PI) / 180);
  return [-1, 1].flatMap((s) => [-1, 1].flatMap((t) => [[0, s * a, t * b], [s * a, t * b, 0], [t * b, 0, s * a]]));
}
// the lines join the points that are closest together when it rests
export const HEAD_LINES = (() => {
  const p = headPoints(REST), d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), out = [];
  const min = Math.min(...p.slice(1).map((q) => d(p[0], q)));
  p.forEach((a, i) => p.forEach((b, j) => { if (j > i && d(a, b) < min * 1.01) out.push([i, j]); }));
  return out;
})();
// turned left or right (yaw), then up or down (pitch), in radians
export function turn([x, y, z], yaw, pitch) {
  const x1 = x * Math.cos(yaw) + z * Math.sin(yaw), z1 = -x * Math.sin(yaw) + z * Math.cos(yaw);
  return [x1, y * Math.cos(pitch) - z1 * Math.sin(pitch), y * Math.sin(pitch) + z1 * Math.cos(pitch)];
}
// h: { open, spin, yaw, pitch, blink 0–1 }; y goes up
export const headShape = (h) => headPoints(h.open).map((p) => turn(turn(p, h.spin, 0), h.yaw * 0.6, h.pitch * 0.6)).map(([x, y, z]) => [x, y * 1.1, z]);
export const headEyes = (h) => [-1, 1].map((s) => turn([s * 0.3, 0.05, 0.75], h.yaw, h.pitch));

const css = (c, a) => `rgba(${c.map((v) => v | 0).join()}, ${a.toFixed(3)})`;
export function drawSmallHead(g, x, y, r, c, h) {
  const p = headShape(h), near = (z) => 0.3 + 0.35 * (z + 1);
  const halo = g.createRadialGradient(x, y, 0, x, y, r * 1.7);
  halo.addColorStop(0, css(c, 0.42)); halo.addColorStop(1, css(c, 0));
  g.fillStyle = halo; g.fillRect(x - r * 1.7, y - r * 1.7, r * 3.4, r * 3.4);
  g.lineWidth = 0.8;
  for (const [i, j] of HEAD_LINES) {
    g.strokeStyle = css(c, 0.75 * near((p[i][2] + p[j][2]) / 2));
    g.beginPath(); g.moveTo(x + p[i][0] * r, y - p[i][1] * r); g.lineTo(x + p[j][0] * r, y - p[j][1] * r); g.stroke();
  }
  g.fillStyle = '#fff';
  for (const [ex, ey] of headEyes(h)) { g.beginPath(); g.ellipse(x + ex * r, y - ey * r, 1.6, Math.max(0.4, 1.6 * (1 - h.blink * 0.9)), 0, 0, 7); g.fill(); }
}
