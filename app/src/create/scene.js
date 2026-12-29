// Create's 3D table (Three.js, bundled in src/vendor/three): the desk, the floating model, its holograms, the shelf of
// Marks behind it, and the camera. It knows nothing about the panel round it: createStage(THREE, host, hooks) gives an
// object to call, and tells hooks what it drew.
//
// It draws only while something is moving. The dust, scan lines and bobbing run for a few seconds after the last touch,
// slow to a stop, and then nothing is drawn at all until the next one (AMBIENT_MS). Frames are capped: 60 a second
// while something moves, 30 for the dust alone, less on battery.
//
// How the parts look is the view's business alone (LOOKS, setAppearance), the same for every part: a part's status never
// changes it. Blueprint is lines and holograms. Real life builds a second, finer mesh per shape the first time it is
// wanted, one draw call each: roughness, metalness and pattern are in the vertices, so a part needs one material.
import { shapeOf, realShapeOf, materialOf, seeThrough, partBox, joinBoxes, boxMid, boxSize, explodeLayout } from './shapes.js';

// solid: the real materials, line: the edges, holo: the hologram skin, face: lit screens, pick: a chosen part's solidity,
// studio: 0 the projector desk … 1 a lit table with shadows, the model standing on it
const LOOKS = {
  blueprint: { solid: 0, line: 1, holo: 1, face: 0.5, pick: 0, studio: 0 },
  real: { solid: 1, line: 0, holo: 0, face: 1, pick: 0, studio: 1 },
  xray: { solid: 0.17, line: 0.5, holo: 0.4, face: 0.55, pick: 1.3, studio: 0 },
};
const AMBIENT_MS = 7000;
const DEG = Math.PI / 180;
const MODEL_R = 1.7;      // the model is scaled so half its diagonal is this many units
const FLOAT_Y = 1.95;     // the height of its middle above the desk
const FOV = 36;
const HAZE = '#04070e';   // the dark behind the desk

const HOLO_VERT = `
varying vec3 vN; varying vec3 vV; varying float vY;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vec4 mv = viewMatrix * w;
  vY = w.y; vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const HOLO_FRAG = `
uniform vec3 uColor; uniform float uTime; uniform float uAlpha; uniform float uHot;
varying vec3 vN; varying vec3 vV; varying float vY;
void main() {
  float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.4);
  float lines = 0.72 + 0.28 * sin(vY * 95.0 - uTime * 2.6);
  float sweep = smoothstep(0.09, 0.0, abs(fract(vY * 0.22 - uTime * 0.11) - 0.5));
  float a = (0.035 + rim * 0.42 + sweep * 0.16 + uHot * 0.16) * lines * uAlpha;
  gl_FragColor = vec4(uColor * (1.0 + uHot * 0.5), a);
  #include <colorspace_fragment>
}`;
const DESK_VERT = `
varying vec2 vP;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const DESK_FRAG = `
uniform vec3 uColor; uniform float uCell; uniform float uTime; uniform float uAmb; uniform float uYaw; uniform float uStudio; uniform vec3 uHaze;
varying vec2 vP;
float grid(vec2 p, float cell) {
  vec2 q = p / cell; vec2 w = fwidth(q) * 1.2;
  vec2 g = abs(fract(q - 0.5) - 0.5) / max(w, vec2(1e-5));
  return (1.0 - min(min(g.x, g.y), 1.0)) * (1.0 - smoothstep(0.25, 0.9, max(w.x, w.y)));
}
void main() {
  float r = length(vP);
  float c = cos(uYaw), s = sin(uYaw);
  vec2 p = vec2(c * vP.x - s * vP.y, s * vP.x + c * vP.y);
  float fade = exp(-r * r * 0.022);
  float g = grid(p, uCell) * 0.12 + grid(p, uCell * 5.0) * 0.24;
  float pool = exp(-r * r * 0.32) * 0.2 + exp(-r * r * 0.05) * 0.045;
  float ring = smoothstep(0.35, 0.0, abs(r - mod(uTime * 0.9, 9.0))) * uAmb * 0.09 * fade;
  vec3 base = vec3(0.0035, 0.0052, 0.0105) * (0.6 + 0.6 * fade);
  vec3 drawn = base + uColor * (g * fade + pool + ring);
  vec3 table = mix(uHaze, vec3(0.115, 0.118, 0.126), exp(-r * r * 0.02)) + vec3(g * fade * 0.05);
  gl_FragColor = vec4(mix(drawn, table, uStudio), 1.0);
  #include <colorspace_fragment>
}`;
// Real life: one physically lit material for everything, told what each bit is made of by its vertices.
// vRM: roughness, metalness, pattern (1 wood, 2 circuit board); vRP: where on the part, in mm
const REAL_VERT = 'attribute vec3 rm; varying vec3 vRM; varying vec3 vRP;\n';
const REAL_FRAG = `varying vec3 vRM; varying vec3 vRP;
vec3 crSurface(vec3 c) {
  if (vRM.z > 1.5) {
    vec2 cell = floor(vRP.xz / 7.0);
    float way = step(0.5, fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453));
    float u = mix(vRP.x, vRP.z, way) / 1.4;
    float w = fwidth(u);
    float track = (1.0 - smoothstep(0.16, 0.18 + w, abs(fract(u) - 0.5))) * (1.0 - smoothstep(0.25, 0.7, w));
    return c * (1.0 + 0.4 * track);
  }
  if (vRM.z > 0.5) {
    float r = length(vRP.yz * vec2(1.0, 0.35)) + sin(vRP.x * 0.03) * 2.0;
    return c * (0.8 + 0.25 * (0.5 + 0.5 * sin(r * 1.7 + sin(vRP.x * 0.11) * 0.8)));
  }
  return c;
}
`;
function patchReal(shader) {
  shader.vertexShader = REAL_VERT + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vRM = rm; vRP = position;');
  shader.fragmentShader = REAL_FRAG + shader.fragmentShader
    .replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb = crSurface(diffuseColor.rgb);')
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor *= vRM.x;')
    .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor *= vRM.y;');
}
const BEAM_FRAG = `
uniform vec3 uColor; uniform float uTime; uniform float uAlpha; varying vec2 vUv;
void main() {
  float a = pow(1.0 - vUv.y, 1.7) * (0.82 + 0.18 * sin(vUv.y * 70.0 - uTime * 3.0)) * uAlpha;
  gl_FragColor = vec4(uColor, a);
  #include <colorspace_fragment>
}`;
const UV_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const DUST_VERT = `
attribute float seed; uniform float uTime; uniform float uSize; varying float vA;
void main() {
  vec3 p = position;
  p.x += sin(uTime * 0.13 + seed * 31.0) * 0.5; p.z += cos(uTime * 0.11 + seed * 17.0) * 0.5;
  p.y = mod(p.y + uTime * (0.02 + seed * 0.05), 5.5);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vA = (0.25 + 0.75 * fract(seed * 7.0)) * smoothstep(0.0, 0.8, p.y) * smoothstep(5.5, 4.4, p.y);
  gl_PointSize = uSize * (0.5 + fract(seed * 13.0)) / max(0.5, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const DUST_FRAG = `
uniform vec3 uColor; varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5);
  gl_FragColor = vec4(mix(uColor, vec3(1.0), 0.35), smoothstep(0.5, 0.0, d) * vA * 0.5);
  #include <colorspace_fragment>
}`;
const LINK_VERT = 'attribute float along; varying float vT; void main() { vT = along; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const LINK_FRAG = `
uniform vec3 uColor; uniform float uTime; uniform float uAlpha; varying float vT;
void main() {
  float pulse = smoothstep(0.16, 0.0, abs(fract(vT - uTime * 0.45) - 0.5));
  gl_FragColor = vec4(uColor * (0.7 + pulse), (0.4 + pulse * 0.6) * uAlpha);
  #include <colorspace_fragment>
}`;

// ---------------------------------------------------------------- prims → meshes
// a plate whose edges are taken off a little, so they catch the light: r is the corner radius
function softPlate(T, [w, h, d], r, holes = [], n = 1) {
  const most = Math.min(w, d) / 2 - 0.01;
  let b = Math.max(0.1, Math.min(0.8, Math.min(w, h, d) * 0.12));
  const R = Math.min(most, Math.max(r, b * 1.3));
  b = Math.min(b, R * 0.75);
  const x = w / 2 - R, y = d / 2 - R, at = (cx, cy, rad, a) => new T.Vector2(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad), pts = [];
  [[x, -y], [x, y], [-x, y], [-x, -y]].forEach(([cx, cy], i) => { for (let k = 0; k <= n; k++) pts.push(at(cx, cy, R, (i - 1 + k / n) * Math.PI / 2)); });
  const sh = new T.Shape(pts);
  for (const [hx, hz, hr] of holes) sh.holes.push(new T.Path(Array.from({ length: 20 }, (_, i) => at(hx, -hz, hr, (-i / 20) * Math.PI * 2))));
  const g = new T.ExtrudeGeometry(sh, { depth: h - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: n > 1 ? 2 : 1 });
  g.rotateX(-Math.PI / 2).translate(0, b - h / 2, 0);
  return n > 1 ? smooth(g) : g;
}
// round corners shade as round: at each corner, the faces that nearly agree share a direction (bigger ones count more)
function smooth(g) {
  const p = g.attributes.position.array, nor = g.attributes.normal.array, faces = [], at = new Map();
  const key = (i) => `${Math.round(p[i] * 500)},${Math.round(p[i + 1] * 500)},${Math.round(p[i + 2] * 500)}`;
  for (let f = 0; f < p.length; f += 9) {
    const ax = p[f + 3] - p[f], ay = p[f + 4] - p[f + 1], az = p[f + 5] - p[f + 2], bx = p[f + 6] - p[f], by = p[f + 7] - p[f + 1], bz = p[f + 8] - p[f + 2];
    const n = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx], len = Math.hypot(...n);
    faces.push({ n, len });
    if (len > 1e-9) for (let v = 0; v < 9; v += 3) { const id = key(f + v); if (at.has(id)) at.get(id).push(faces.length - 1); else at.set(id, [faces.length - 1]); }
  }
  faces.forEach((me, i) => {
    if (me.len <= 1e-9) return;
    for (let v = 0; v < 9; v += 3) {
      const sum = [0, 0, 0];
      for (const j of at.get(key(i * 9 + v))) { const o = faces[j]; if (me.n[0] * o.n[0] + me.n[1] * o.n[1] + me.n[2] * o.n[2] > 0.8 * me.len * o.len) for (let a = 0; a < 3; a++) sum[a] += o.n[a]; }
      const len = Math.hypot(...sum) || 1;
      for (let a = 0; a < 3; a++) nor[i * 9 + v + a] = sum[a] / len;
    }
  });
  return g;
}
// fine: for Real life, with softened edges
function primGeometry(T, p, fine = false) {
  const list = [];
  const push = (g) => { list.push(g); return g; };
  // a turned profile, one ring per straight piece, so its corners stay sharp
  const turned = (pts, seg = 56, from = 0, arc = 360) => {
    for (let i = 1; i < pts.length; i++) {
      if (Math.abs(pts[i][0] - pts[i - 1][0]) < 1e-6 && Math.abs(pts[i][1] - pts[i - 1][1]) < 1e-6) continue;
      push(new T.LatheGeometry([pts[i - 1], pts[i]].map(([r, y]) => new T.Vector2(Math.max(0, r), y)), seg, from * DEG, arc * DEG));
    }
  };
  switch (p.g) {
    case 'box': push(fine && Math.min(...p.s) >= 1.2 ? softPlate(T, p.s, 0) : new T.BoxGeometry(...p.s)); break;
    case 'plate': {
      if (fine && Math.min(...p.s) >= 0.5) { push(softPlate(T, p.s, p.r || 0, p.holes, 6)); break; }
      const [w, h, d] = p.s, x = w / 2, y = d / 2, r = Math.max(0.01, Math.min(p.r || 0, x - 0.01, y - 0.01));
      const sh = new T.Shape();
      sh.moveTo(-x + r, -y); sh.lineTo(x - r, -y); sh.absarc(x - r, -y + r, r, -Math.PI / 2, 0, false);
      sh.lineTo(x, y - r); sh.absarc(x - r, y - r, r, 0, Math.PI / 2, false);
      sh.lineTo(-x + r, y); sh.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false);
      sh.lineTo(-x, -y + r); sh.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false);
      for (const [hx, hz, hr] of p.holes || []) { const o = new T.Path(); o.absarc(hx, -hz, hr, 0, Math.PI * 2, true); sh.holes.push(o); }
      push(new T.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false, curveSegments: 6 })).rotateX(-Math.PI / 2).translate(0, -h / 2, 0);
      break;
    }
    case 'cyl': {
      const r2 = p.r2 ?? p.r, y = p.h / 2, b = Math.min(0.8, Math.min(p.r, r2, y) * 0.16);
      if (fine && b > 0.1 && (p.seg || 32) > 12) turned([[0, -y], [p.r - b, -y], [p.r, b - y], [r2, y - b], [r2 - b, y], [0, y]], 48);
      else push(new T.CylinderGeometry(r2, p.r, p.h, p.seg || 32));
      break;
    }
    case 'tube': turned([[p.ri, -p.h / 2], [p.ro, -p.h / 2], [p.ro, p.h / 2], [p.ri, p.h / 2], [p.ri, -p.h / 2]], 56, p.from || 0, p.arc || 360); break;
    case 'lathe': turned(p.pts); break;
    case 'sph': push(new T.SphereGeometry(p.r, 28, p.half ? 10 : 18, 0, Math.PI * 2, 0, p.half ? Math.PI / 2 : Math.PI)).scale(1, p.sy || 1, 1); break;
    case 'tor': push(new T.TorusGeometry(p.r, p.t, 6, 56, (p.arc || 360) * DEG)).rotateX(Math.PI / 2); break;
    case 'wire': push(new T.TubeGeometry(new T.CatmullRomCurve3(p.pts.map((a) => new T.Vector3(...a))), 24, p.t, 6)); break;
    default: break;
  }
  const m = new T.Matrix4().compose(new T.Vector3(...p.p), new T.Quaternion().setFromEuler(new T.Euler(...(p.q || [0, 0, 0]).map((d) => d * DEG), 'XYZ')), new T.Vector3(1, 1, 1));
  return list.map((g) => { const flat = g.index ? g.toNonIndexed() : g; if (flat !== g) g.dispose(); return flat.applyMatrix4(m); });
}
// One geometry per part. fine (Real life) adds colours and what each bit is made of to the vertices, in three groups:
// 0 lit solids, 1 glowing bits, 2 see-through ones.
function mergePrims(T, prims, fine = false) {
  const out = { pos: [], nor: [], col: [], rm: [] }, groups = [];
  const kind = (p) => (p.glow ? 1 : p.clear ? 2 : 0);
  let total = 0;
  const fill = (n, v) => { const a = new Float32Array(n * 3); for (let i = 0; i < n; i++) a.set(v, i * 3); return a; };
  for (const pass of [0, 1, 2]) {
    const start = total;
    for (const p of prims) {
      if (p.g === 'face' || kind(p) !== pass) continue;
      const c = new T.Color(p.c);
      for (const g of primGeometry(T, p, fine)) {
        const n = g.attributes.position.count;
        out.pos.push(g.attributes.position.array); out.nor.push(g.attributes.normal.array);
        if (fine) { out.col.push(fill(n, [c.r, c.g, c.b])); out.rm.push(fill(n, p.m || [0.5, 0, 0])); }
        total += n;
        g.dispose();
      }
    }
    if (total > start) groups.push([start, total - start, pass]);
  }
  const join = (arrays) => { const a = new Float32Array(arrays.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of arrays) { a.set(x, o); o += x.length; } return new T.BufferAttribute(a, 3); };
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', join(out.pos)); geo.setAttribute('normal', join(out.nor));
  if (fine) { geo.setAttribute('color', join(out.col)); geo.setAttribute('rm', join(out.rm)); groups.forEach((g) => geo.addGroup(...g)); }
  geo.computeBoundingBox(); geo.computeBoundingSphere();
  return geo;
}
// What shiny things reflect: a grey room with a big soft lamp above and two at the sides. Drawn once, on the first visit
// to Real life or X-ray.
function makeRoom(T, renderer) {
  const room = new T.Scene(), cube = new T.BoxGeometry(1, 1, 1), used = [];
  const add = (light, size, at, tint = '#ffffff', side = T.DoubleSide) => {
    const m = new T.MeshBasicMaterial({ side, toneMapped: false }); m.color.set(tint).multiplyScalar(light); used.push(m);
    const box = new T.Mesh(cube, m); box.scale.set(...size); box.position.set(...at); room.add(box);
  };
  add(0.32, [20, 12, 20], [0, 2, 0], '#e8edf5', T.BackSide);
  add(5, [8, 0.1, 6], [1, 7.6, 1]);
  add(3.2, [0.1, 5, 7], [-9.5, 3, 1], '#dfeaff');
  add(2.4, [6, 4, 0.1], [4, 3, 9.5], '#fff0de');
  add(0.08, [20, 0.1, 20], [0, -3.8, 0]);
  const maker = new T.PMREMGenerator(renderer), target = maker.fromScene(room, 0.03);
  maker.dispose(); cube.dispose(); used.forEach((m) => m.dispose());
  return target;
}

// ---------------------------------------------------------------- the lit screens: drawn on a small canvas
// look: where the pointer is, -1 to 1; wide: 0 calm … 1 surprised
function drawFace(g, show, t, look, color, w, h) {
  g.fillStyle = '#02050b'; g.fillRect(0, 0, w, h);
  g.strokeStyle = g.fillStyle = color;
  if (show === 'eyes') {
    const beat = t % 5.2, blink = beat < 0.16 ? Math.abs(beat - 0.08) / 0.08 : 1;
    const lid = Math.max(0.06, blink), dx = look.x * w * 0.07 + Math.sin(t * 0.6) * w * 0.012, dy = -look.y * h * 0.06;
    g.shadowColor = color; g.shadowBlur = w * 0.09;
    for (const s of [-1, 1]) {
      const ex = w / 2 + s * w * 0.19 + dx, ey = h * 0.48 + dy, rw = w * 0.105, rh = h * 0.165 * lid * (1 + look.wide * 0.18);
      g.beginPath(); g.ellipse(ex, ey, rw, Math.max(2, rh), 0, 0, 7); g.fill();
      if (lid > 0.5) { g.save(); g.shadowBlur = 0; g.fillStyle = '#ffffff'; g.beginPath(); g.ellipse(ex + rw * 0.3 + look.x * rw * 0.2, ey - rh * 0.4, rw * 0.24, rw * 0.28, 0, 0, 7); g.fill(); g.restore(); }
    }
    g.lineWidth = w * 0.014; g.lineCap = 'round'; g.globalAlpha = 0.8;
    g.beginPath(); g.arc(w / 2 + dx * 0.8, h * 0.64 + dy, w * 0.06, 0.25 * Math.PI, 0.75 * Math.PI); g.stroke();
    g.globalAlpha = 1; g.shadowBlur = 0;
    return;
  }
  // a turning globe of light, seen from above, as the hologram's screen shows it
  const r = Math.min(w, h) * 0.32;
  g.shadowColor = color; g.shadowBlur = 14; g.lineWidth = 1.6;
  for (let i = 0; i < 5; i++) { g.globalAlpha = 0.35 + i * 0.1; g.beginPath(); g.ellipse(w / 2, h / 2, r * Math.abs(Math.cos(t * 0.5 + i * 0.63)) + 1, r, 0, 0, 7); g.stroke(); }
  g.globalAlpha = 1; g.beginPath(); g.arc(w / 2, h / 2, r * 0.22, 0, 7); g.fill();
  g.shadowBlur = 0;
}

const settle = (v, to, k, dt) => { const n = v + (to - v) * (1 - Math.exp(-k * dt)); return Math.abs(to - n) < 1e-4 ? to : n; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function createStage(T, host, hooks = {}) {
  const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap; // only Real life's lamp casts any
  renderer.shadowMap.autoUpdate = false; // drawn again only when something moved (frame)
  const canvas = renderer.domElement;
  canvas.className = 'cr-canvas';
  host.prepend(canvas);
  const scene = new T.Scene();
  const hazes = [new T.Color(HAZE), new T.Color().setRGB(0.013, 0.014, 0.017)]; // projector desk, lit table
  scene.background = hazes[0].clone();
  const camera = new T.PerspectiveCamera(FOV, 1, 0.1, 80);
  const opts = { accent: '#6fe7ff', accent2: '#a78bfa', reduce: false, saver: false };
  const uni = { uColor: { value: new T.Color(opts.accent) }, uTime: { value: 0 }, uAmb: { value: 0 } }; // shared by the shaders
  // toneMapped: false on all that glows, so switching to Real life (which has tone mapping) leaves their shaders alone
  const glowing = (o) => new T.ShaderMaterial({ transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, toneMapped: false, ...o });
  const glowLine = (color, opacity) => new T.LineBasicMaterial({ color, opacity, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false });

  // ---- light: the projector's, and Real life's lamp with its soft shadows. Only one set is on at a time
  const projector = new T.Group(), lamps = new T.Group(); lamps.visible = false; scene.add(projector, lamps);
  projector.add(new T.HemisphereLight('#bcd6ff', '#0b1020', 1.5));
  const key = new T.DirectionalLight('#ffffff', 2.4); key.position.set(3, 7, 5); projector.add(key);
  const rimLight = new T.DirectionalLight(opts.accent, 2.6); rimLight.position.set(-5, 3, -5); projector.add(rimLight);
  const under = new T.PointLight(opts.accent, 9, 9); under.position.set(0, 0.25, 0); projector.add(under);
  lamps.add(new T.HemisphereLight('#ffffff', '#6d6a66', 0.5));
  const sun = new T.DirectionalLight('#fff3e2', 2.3); sun.position.set(4, 10, 5); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024); sun.shadow.radius = 5; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.012;
  sun.shadow.camera.near = 0.5; sun.shadow.camera.far = 40;
  lamps.add(sun, sun.target);
  const shade = new T.Mesh(new T.PlaneGeometry(40, 40), new T.ShadowMaterial({ opacity: 0, toneMapped: false })); // what the shadows fall on
  shade.rotation.x = -Math.PI / 2; shade.position.y = 0.004; shade.receiveShadow = true; shade.visible = false; shade.renderOrder = -1; scene.add(shade);

  // ---- the desk, the projector ring, its beam and the dust
  const deskU = { uColor: uni.uColor, uTime: uni.uTime, uAmb: uni.uAmb, uCell: { value: 0.4 }, uYaw: { value: 0 }, uStudio: { value: 0 }, uHaze: { value: hazes[1] } };
  const desk = new T.Mesh(new T.PlaneGeometry(70, 70), new T.ShaderMaterial({ vertexShader: DESK_VERT, fragmentShader: DESK_FRAG, uniforms: deskU, toneMapped: false }));
  desk.rotation.x = -Math.PI / 2; scene.add(desk);
  const ring = new T.Group(); scene.add(ring);
  {
    const pts = [], circle = (r, n) => { for (let i = 0; i < n; i++) for (const k of [i, i + 1]) pts.push(Math.cos((k / n) * 2 * Math.PI) * r, 0, Math.sin((k / n) * 2 * Math.PI) * r); };
    circle(1.02, 96); circle(1.72, 128); circle(1.8, 128);
    for (let i = 0; i < 72; i++) { const a = i * 5 * DEG, r = i % 6 ? 1.88 : 1.99; pts.push(Math.cos(a) * 1.8, 0, Math.sin(a) * 1.8, Math.cos(a) * r, 0, Math.sin(a) * r); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
    ring.add(new T.LineSegments(g, glowLine(opts.accent, 0.55)));
    ring.position.y = 0.012;
  }
  const beamU = { uColor: uni.uColor, uTime: uni.uTime, uAlpha: { value: 0.16 } };
  const beam = new T.Mesh(new T.CylinderGeometry(2.1, 1.02, 1.9, 64, 1, true), glowing({ vertexShader: UV_VERT, fragmentShader: BEAM_FRAG, uniforms: beamU }));
  beam.position.y = 0.96; scene.add(beam);
  const dustU = { uColor: uni.uColor, uTime: uni.uTime, uSize: { value: 40 } };
  let dust;
  {
    const n = 240, pos = new Float32Array(n * 3), seed = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos.set([(Math.random() - 0.5) * 11, Math.random() * 5.5, (Math.random() - 0.5) * 9], i * 3); seed[i] = Math.random(); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('seed', new T.BufferAttribute(seed, 1));
    dust = new T.Points(g, glowing({ vertexShader: DUST_VERT, fragmentShader: DUST_FRAG, uniforms: dustU })); dust.frustumCulled = false; scene.add(dust);
  }

  // ---- the model: turned by hand (yaw), so the shelf stays behind it
  const turner = new T.Group(), model = new T.Group(); turner.add(model); scene.add(turner);
  const shelf = new T.Group(); shelf.position.set(0, 0, -4.3); scene.add(shelf);
  const linkU = { uColor: uni.uColor, uTime: uni.uTime, uAlpha: { value: 0 } };
  const LINK_STEPS = 18, LINK_MAX = 64;
  const linkGeo = new T.BufferGeometry();
  linkGeo.setAttribute('position', new T.BufferAttribute(new Float32Array(LINK_MAX * LINK_STEPS * 6), 3));
  linkGeo.setAttribute('along', new T.BufferAttribute(new Float32Array(LINK_MAX * LINK_STEPS * 2), 1));
  const linkLines = new T.LineSegments(linkGeo, glowing({ vertexShader: LINK_VERT, fragmentShader: LINK_FRAG, uniforms: linkU }));
  linkLines.frustumCulled = false; linkLines.visible = false; scene.add(linkLines);

  // ---- Real life's materials: one to a part (they fade apart), one more for the shelf
  let room = null; // what they reflect
  const hidden = new T.MeshBasicMaterial({ visible: false });
  function realMaterials() {
    room ||= makeRoom(T, renderer);
    const lit = (o) => {
      const m = new T.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, side: T.DoubleSide, forceSinglePass: true, transparent: true, envMap: room.texture, envMapIntensity: 0.75, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, ...o });
      m.onBeforeCompile = patchReal;
      return m;
    };
    return { lit: lit(), glow: new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide, forceSinglePass: true, transparent: true, toneMapped: false }), clear: lit({ depthWrite: false }) };
  }
  // two meshes of one geometry: see-through bits (group 2) throw no shadow
  function realMeshes(geo, m) {
    const solid = new T.Mesh(geo, [m.lit, m.glow, hidden]), clear = new T.Mesh(geo, [hidden, hidden, m.clear]);
    solid.castShadow = solid.receiveShadow = true;
    clear.visible = geo.groups.some((g) => g.materialIndex === 2);
    return { solid, clear };
  }

  // ---- shapes already made, by what they are (Marks and the shelf share them)
  const cache = new Map();
  const shapeKey = (s) => JSON.stringify(Object.entries(s || {}).filter(([k]) => k !== 'note').sort(([a], [b]) => (a < b ? -1 : 1)));
  function geometryOf(shape) {
    const k = shapeKey(shape);
    if (!cache.has(k)) {
      const prims = shapeOf(shape), solid = mergePrims(T, prims);
      cache.set(k, { solid, edges: new T.EdgesGeometry(solid, 36), faces: prims.filter((p) => p.g === 'face'), real: new Map() });
    }
    return cache.get(k);
  }
  // the same shape for Real life and X-ray, made the first time it is wanted; a part's name can say what it is made of
  function realGeometryOf(part) {
    const { real } = geometryOf(part.shape), made = materialOf(part);
    if (!real.has(made)) real.set(made, mergePrims(T, realShapeOf(part), true));
    return real.get(made);
  }
  const dropGeometry = (g) => { g.solid.dispose(); g.edges.dispose(); g.real.forEach((x) => x.dispose()); };
  function tidyCache(versions) {
    const used = new Set(versions.flatMap((v) => v.parts.map((p) => shapeKey(p.shape))));
    for (const [k, g] of cache) if (!used.has(k)) { dropGeometry(g); cache.delete(k); }
  }

  // ---------------------------------------------------------------- state
  const views = new Map(); // part id → what is drawn for it
  let hitList = [];
  let version = null, links = [];
  let mid = [0, 0, 0], k = 1, home = { r: 1, y: 0, stand: 1 }, far = { r: 1, y: 0 }; // sizes together and spread out
  let spread = {};
  let selected = null, hovered = null, pulling = null, exploding = 0; // 0 together … 1 spread, or part-way by hand
  let e = 0;                          // how far it has got
  const cam = { yaw: -0.55, pitch: 0.34, zoom: 1, tyaw: -0.55, tpitch: 0.34, tzoom: 1, shift: 0, tshift: 0, cover: 0, tcover: 0, fit: 1 };
  const size = { w: 0, h: 0 };
  const look = { x: 0, y: 0, tx: 0, ty: 0, wide: 0 };
  let view = 'blueprint', reach = 0;  // which of LOOKS; how much of the table the shadows cover
  const mode = { ...LOOKS.blueprint }; // and how far the change to it has got
  let raf = 0, last = 0, ambientUntil = 0, amb = 0, moving = false, dead = false, lost = false;

  // ---------------------------------------------------------------- drawing, only when needed
  function want() { if (!raf && !dead) raf = requestAnimationFrame(frame); }
  function wake() { ambientUntil = performance.now() + AMBIENT_MS; want(); } // the user is here: the dust drifts again
  const poke = () => { moving = true; want(); };
  function frame(now) {
    raf = 0;
    if (dead || lost || document.hidden || !size.w || !host.isConnected) return; // resize() or a touch starts it again
    const gap = 1000 / (moving || pulling ? (opts.saver ? 40 : 60) : opts.saver ? 20 : 30);
    if (now - last < gap - 3) { want(); return; }
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;
    // Real life has no dust or bobbing: with no lit screen and no connections on show, nothing would change between frames
    const still = view === 'real' && !selected && e < 0.6 && ![...views.values()].some((v) => v.faces.length);
    const ambient = now < ambientUntil && !opts.reduce && !still && document.hasFocus();
    amb = settle(amb, ambient ? 1 : 0, 1.8, dt);
    if (!ambient && amb < 0.01) amb = 0;
    const was = moving || !!pulling;
    moving = step(dt, now);
    if (was || moving) renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
    hooks.onFrame?.(e);
    if (moving || pulling || amb > 0) want();
  }

  // ---------------------------------------------------------------- the model
  function makeView(part, old) {
    const geo = geometryOf(part.shape), group = new T.Group(), see = seeThrough(part.shape);
    const v = {
      id: part.id, part, geo, group, see,
      home: [0, 0, 0], off: old ? [...old.off] : [0, 0, 0], vel: [0, 0, 0], apart: [0, 0, 0], wait: 0,
      made: materialOf(part), show: old ? old.show : 0, hot: 0, faces: [],
    };
    v.lineMat = glowLine(opts.accent, 0);
    v.lines = new T.LineSegments(geo.edges, v.lineMat);
    v.holoMat = glowing({ vertexShader: HOLO_VERT, fragmentShader: HOLO_FRAG, uniforms: { uColor: { value: new T.Color(opts.accent) }, uTime: uni.uTime, uAlpha: { value: 0 }, uHot: { value: 0 } } });
    v.holo = new T.Mesh(geo.solid, v.holoMat); v.holo.userData.part = part.id;
    for (const f of geo.faces) {
      const w = 256, h = f.s ? Math.max(32, Math.round((256 * f.s[1]) / f.s[0])) : 256;
      const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), tex = new T.CanvasTexture(c);
      tex.colorSpace = T.SRGBColorSpace;
      const mat = new T.MeshBasicMaterial({ map: tex, transparent: true, side: T.DoubleSide, forceSinglePass: true, toneMapped: false });
      const mesh = new T.Mesh(f.r ? new T.CircleGeometry(f.r, 48) : new T.PlaneGeometry(...f.s), mat);
      mesh.rotation.x = -Math.PI / 2; mesh.position.set(...f.p);
      group.add(mesh);
      v.faces.push({ mesh, mat, tex, g: c.getContext('2d'), w, h, show: f.show, at: -1 });
    }
    group.add(v.holo, v.lines);
    group.rotation.set(...part.rot.map((d) => d * DEG), 'XYZ');
    // where it belongs, drawn faintly while it is off
    v.ghostMat = glowLine(opts.accent, 0);
    v.ghost = new T.LineSegments(geo.edges, v.ghostMat); v.ghost.rotation.copy(group.rotation); v.ghost.visible = false;
    v.mid = geo.solid.boundingBox && !geo.solid.boundingBox.isEmpty() ? geo.solid.boundingBox.getCenter(new T.Vector3()) : new T.Vector3();
    v.span = Math.max(8, Math.max(...boxSize(partBox(part))));
    model.add(group, v.ghost);
    paint(v);
    return v;
  }
  function solidify(v) { // its Real life body, the first time a view needs it
    if (v.real) return;
    const mats = realMaterials();
    v.real = { mats, ...realMeshes(realGeometryOf(v.part), mats) };
    v.real.solid.visible = v.real.clear.visible = false;
    v.group.add(v.real.solid, v.real.clear);
  }
  function dropView(v) {
    model.remove(v.group, v.ghost);
    [v.lineMat, v.ghostMat, v.holoMat, ...Object.values(v.real?.mats || {})].forEach((m) => m.dispose());
    v.faces.forEach((f) => { f.tex.dispose(); f.mat.dispose(); f.mesh.geometry.dispose(); });
  }
  function paint(v) {
    v.lineMat.color.set(opts.accent); v.ghostMat.color.set(opts.accent2); v.holoMat.uniforms.uColor.value.set(opts.accent);
  }
  const cells = [1, 2, 5, 10, 20, 50, 100, 200];

  // Show a version. fresh: a different project or Mark: its parts fly in and assemble. Otherwise only what changed moves.
  function setVersion(v, { fresh = false, versions = [v] } = {}) {
    const old = new Map(views), boxes = v.parts.map(partBox), whole = joinBoxes(boxes), out = explodeLayout(v.parts);
    version = v; links = v.links; spread = out.offsets;
    const kWas = k;
    mid = boxMid(whole);
    k = MODEL_R / Math.max(6, Math.hypot(...boxSize(whole)) / 2);
    home = { r: MODEL_R, y: 0, stand: (boxSize(whole)[1] / 2) * k + 0.01 }; // stand: its middle's height when it is on the table
    far = { r: (Math.hypot(...boxSize(out.box)) / 2) * k, y: (boxMid(out.box)[1] - mid[1]) * k };
    model.scale.setScalar(k);
    if (!fresh && old.size && Math.abs(kWas - k) > 1e-6) cam.fit *= k / kWas; // the camera eases to the new size
    deskU.uCell.value = (cells.find((c) => c * k >= 0.16) || 500) * k;
    views.clear();
    v.parts.forEach((p, i) => {
      const was = old.get(p.id), keep = was && !fresh;
      const same = keep && was.geo === geometryOf(p.shape) && was.made === materialOf(p);
      let x;
      if (same) { x = was; old.delete(p.id); x.part = p; x.group.rotation.set(...p.rot.map((d) => d * DEG), 'XYZ'); x.ghost.rotation.copy(x.group.rotation); x.span = Math.max(8, Math.max(...boxSize(boxes[i]))); paint(x); } else x = makeView(p, keep ? was : null);
      x.home = p.pos.map((n, a) => n - mid[a]);
      x.apart = v.apart[p.id] ? [...v.apart[p.id]] : [0, 0, 0];
      if (fresh || !keep) {
        const o = spread[p.id] || [0, 0, 0], far1 = fresh ? 1.15 : 0;
        x.off = opts.reduce ? o.map((n, a) => n * exploding + x.apart[a]) : [o[0] * far1, o[1] * far1 + (30 / k) * 0.02, o[2] * far1];
        x.wait = performance.now() + (fresh ? i * 42 : 0);
      }
      views.set(p.id, x);
    });
    old.forEach(dropView);
    hitList = [...views.values()].map((x) => x.holo);
    if (!views.has(selected)) selected = null;
    if (!views.has(hovered)) hovered = null;
    if (pulling && !views.has(pulling.id)) pulling = null;
    setShelf(versions, v.id);
    tidyCache(versions);
    wake(); poke();
  }

  // ---------------------------------------------------------------- the shelf of Marks behind the desk
  const minis = [];
  const shelfMat = { board: new T.MeshStandardMaterial({ color: '#141b2b', roughness: 0.7, metalness: 0.3 }), real: null };
  const shelfLine = { on: glowLine(opts.accent, 0.75), off: glowLine(opts.accent, 0.2) };
  const shelfBox = new T.BoxGeometry(1, 1, 1), shelfEdges = new T.EdgesGeometry(shelfBox), padGeo = new T.CylinderGeometry(0.42, 0.46, 0.07, 48), padEdges = new T.EdgesGeometry(padGeo, 30);
  let shelved = [[], null];
  function setShelf(versions, current) {
    shelved = [versions, current];
    const real = view === 'real';
    if (real && !shelfMat.real) {
      shelfMat.real = realMaterials();
      shelfMat.real.lit.transparent = shelfMat.real.glow.transparent = false; shelfMat.real.clear.opacity = 0.3;
    }
    shelf.clear(); minis.length = 0; // geometry and materials are shared: nothing to free
    const list = versions.slice(-6), wide = Math.max(3.4, list.length * 1.35 + 0.5);
    const slab = new T.Mesh(shelfBox, shelfMat.board); slab.scale.set(wide, 0.07, 1.05); slab.position.y = 0.95;
    const edge = new T.LineSegments(shelfEdges, shelfLine.off); edge.scale.copy(slab.scale); edge.position.copy(slab.position);
    shelf.add(slab, edge);
    for (const s of [-1, 1]) { const leg = new T.Mesh(shelfBox, shelfMat.board); leg.scale.set(0.06, 0.92, 0.9); leg.position.set(s * (wide / 2 - 0.2), 0.46, 0); shelf.add(leg); }
    list.forEach((v, i) => {
      const x = (i - (list.length - 1) / 2) * 1.35, on = v.id === current, g = new T.Group();
      g.position.set(x, 1.02, 0);
      const pad = new T.Mesh(padGeo, shelfMat.board), rim = new T.LineSegments(padEdges, on ? shelfLine.on : shelfLine.off);
      g.add(pad, rim);
      const b = joinBoxes(v.parts.map(partBox)), m = boxMid(b), s = 0.42 / Math.max(6, Math.hypot(...boxSize(b)) / 2);
      const mini = new T.Group(); mini.scale.setScalar(s); mini.position.y = 0.1 + (boxSize(b)[1] / 2) * s; mini.rotation.y = -0.6;
      for (const p of v.parts) {
        const geo = geometryOf(p.shape), o = new T.Group();
        o.position.set(...p.pos.map((n, a) => n - m[a])); o.rotation.set(...p.rot.map((d) => d * DEG), 'XYZ');
        if (real) { const m = realMeshes(realGeometryOf(p), shelfMat.real); o.add(m.solid, m.clear); } else o.add(new T.LineSegments(geo.edges, on ? shelfLine.on : shelfLine.off));
        mini.add(o);
      }
      g.add(mini);
      const hit = new T.Mesh(shelfBox, hidden); hit.scale.set(1.2, 1.2, 1); hit.position.y = 0.5; hit.userData.mark = v.id;
      g.add(hit);
      shelf.add(g);
      minis.push({ id: v.id, hit, g });
    });
  }

  // ---------------------------------------------------------------- one step of everything that moves; true = still moving
  const tmp = new T.Vector3(), tmp2 = new T.Vector3();
  function step(dt, now) {
    let busy = false;
    const quick = opts.reduce;
    const ease = (v, to, rate) => { const n = quick ? to : settle(v, to, rate, dt); if (n !== to) busy = true; return n; };
    uni.uTime.value += dt * amb; uni.uAmb.value = amb;
    const t = uni.uTime.value;
    e = ease(e, exploding, 5);
    cam.yaw = ease(cam.yaw, cam.tyaw, 9); cam.pitch = ease(cam.pitch, cam.tpitch, 9); cam.zoom = ease(cam.zoom, cam.tzoom, 9); cam.shift = ease(cam.shift, cam.tshift, 6);
    cam.fit = ease(cam.fit, 1, 4);
    look.x = ease(look.x, look.tx, 8); look.y = ease(look.y, look.ty, 8); look.wide = ease(look.wide, pulling ? 1 : 0, 6);

    // where the camera is: far enough back for the model as spread as it is now
    const r = (home.r + (far.r - home.r) * e) * cam.fit, up = far.y * e;
    cam.cover = ease(cam.cover, cam.tcover, 6);
    const room = clamp((size.w - cam.cover) / Math.max(1, size.h), 0.45, 1);
    const d = clamp((r / Math.sin((FOV * DEG) / 2)) * 1.12 * cam.zoom / room, 1.2, 40);
    for (const key of Object.keys(mode)) mode[key] = ease(mode[key], LOOKS[view][key], 13);
    const lit = mode.studio, rest = FLOAT_Y + (home.stand - FLOAT_Y) * lit; // in Real life it stands on the table
    const y = rest + up;
    camera.position.set(0, y + Math.sin(cam.pitch) * d, Math.cos(cam.pitch) * d);
    camera.position.y = Math.max(0.15, camera.position.y);
    camera.lookAt(0, y - 0.12, 0);
    camera.setViewOffset(size.w, size.h, cam.shift, 0, size.w, size.h);
    camera.updateMatrixWorld();
    turner.rotation.y = cam.yaw; ring.rotation.y = cam.yaw; deskU.uYaw.value = cam.yaw;
    turner.position.y = rest + Math.sin(t * 0.9) * 0.035 * (1 - lit);
    beamU.uAlpha.value = 0.16 * (1 - e * 0.55) * (1 - lit);
    ring.children[0].material.opacity = 0.55 * (1 - lit);
    beam.visible = ring.visible = dust.visible = lit < 0.99;
    deskU.uStudio.value = lit; scene.background.lerpColors(hazes[0], hazes[1], lit);
    lamps.visible = shade.visible = lit > 0; projector.visible = !lamps.visible;
    renderer.toneMapping = lamps.visible ? T.NeutralToneMapping : T.NoToneMapping;
    if (lamps.visible) {
      shade.material.opacity = 0.55 * lit;
      const wide = Math.max(1.9, r * 1.12);
      if (Math.abs(wide - reach) > 0.002) { reach = wide; const c = sun.shadow.camera; c.left = c.bottom = -wide; c.right = c.top = wide; c.updateProjectionMatrix(); }
      sun.target.position.set(0, y, 0); sun.position.set(0.34, 0.84, 0.42).multiplyScalar(reach + 5).add(sun.target.position);
    }
    shelf.visible = e < 0.98; shelf.position.y = -e * 2.2; // it sinks away while the parts are spread out

    for (const v of views.values()) {
      // position: a spring with a little give, so parts settle rather than stop
      const o = spread[v.id] || [0, 0, 0], held = pulling?.id === v.id;
      for (let a = 0; a < 3; a++) {
        const to = o[a] * exploding + (held ? pulling.at[a] : v.apart[a]);
        if (quick) { v.off[a] = to; v.vel[a] = 0; continue; }
        if (now < v.wait) { busy = true; continue; }
        const hard = held ? 900 : 90, damp = held ? 60 : 14.5;
        for (let n = 0, h = dt / 3; n < 3; n++) { v.vel[a] += ((to - v.off[a]) * hard - v.vel[a] * damp) * h; v.off[a] += v.vel[a] * h; }
        if (Math.abs(to - v.off[a]) * k < 5e-4 && Math.abs(v.vel[a]) * k < 5e-3) { v.off[a] = to; v.vel[a] = 0; } else busy = true;
      }
      v.group.position.set(v.home[0] + v.off[0], v.home[1] + v.off[1], v.home[2] + v.off[2]);
      if (now >= v.wait || quick) v.show = ease(v.show, 1, 5);
      const sel = v.id === selected, hot = held ? 1 : sel ? 0.8 : v.id === hovered ? 0.45 : 0;
      v.hot = ease(v.hot, hot, 12);
      const quiet = selected && !sel && e < 0.5 ? 0.42 : 1; // the chosen part stands out from the rest
      v.quiet = ease(v.quiet ?? 1, quiet, 8);

      // how the view draws it: the same for every part but the chosen one
      const show = v.show, body = Math.min(1, Math.max(mode.solid, v.hot * mode.pick)), dim = v.quiet < 1 ? 0.35 + 0.65 * (v.quiet - 0.42) / 0.58 : 1;
      if (body > 0) solidify(v);
      if (v.real) {
        const { solid, clear, mats } = v.real, a = body * show * dim, soft = a < 0.985;
        solid.visible = a > 0.004; clear.visible = solid.visible && clear.geometry.groups.some((g) => g.materialIndex === 2);
        if (mats.lit.transparent !== soft) { mats.lit.transparent = soft; mats.lit.needsUpdate = true; }
        mats.lit.opacity = a; mats.lit.depthWrite = a > 0.6;
        mats.glow.opacity = Math.min(1, body * 3) * show * v.quiet * (v.see < 0.9 ? v.see : 1);
        mats.clear.opacity = a * 0.3;
        for (const m of [mats.lit, mats.clear]) m.emissive.set(opts.accent).multiplyScalar(v.hot * 0.16);
      }
      const skin = Math.max(mode.holo, v.hot * 0.5);
      v.holo.visible = skin > 0.004;
      v.holoMat.uniforms.uAlpha.value = show * v.quiet * skin;
      v.holoMat.uniforms.uHot.value = v.hot;
      v.lineMat.opacity = show * v.quiet * Math.min(1, 0.6 * mode.line + v.hot * (0.4 + 0.5 * lit));
      v.lineMat.blending = lit > 0.5 ? T.NormalBlending : T.AdditiveBlending; // added light can't be seen on white plastic
      v.lines.visible = v.lineMat.opacity > 0.004;
      for (const f of v.faces) {
        f.mat.opacity = show * v.quiet * mode.face;
        if (f.at < 0 || (amb > 0 && t - f.at > 0.06)) { f.at = t; drawFace(f.g, f.show, t, look, opts.accent, f.w, f.h); f.tex.needsUpdate = true; }
      }
      const off = held || v.apart.some(Boolean);
      v.ghostMat.opacity = ease(v.ghostMat.opacity, off ? 0.3 : 0, 8);
      v.ghost.visible = v.ghostMat.opacity > 0.01;
      if (v.ghost.visible) v.ghost.position.set(v.home[0] + o[0] * exploding, v.home[1] + o[1] * exploding, v.home[2] + o[2] * exploding);
    }
    turner.updateMatrixWorld(true);
    drawLinks(ease);
    return busy;
  }
  // glowing lines between a part and the ones it connects to (all of them, faintly, while spread out)
  function drawLinks(ease) {
    const mine = selected ? links.filter((l) => l.from === selected || l.to === selected) : e > 0.6 ? links : [];
    linkU.uAlpha.value = ease(linkU.uAlpha.value, mine.length ? (selected ? 1 : 0.3) : 0, 9);
    if (mine.length) linkLines.userData.list = mine;
    const list = (linkLines.userData.list || []).filter((l) => views.has(l.from) && views.has(l.to)).slice(0, LINK_MAX);
    linkLines.visible = linkU.uAlpha.value > 0.01 && list.length > 0;
    if (!linkLines.visible) return;
    const pos = linkGeo.attributes.position, along = linkGeo.attributes.along;
    let n = 0;
    for (const l of list) {
      const a = centre(views.get(l.from), new T.Vector3()), b = centre(views.get(l.to), new T.Vector3());
      const c = a.clone().lerp(b, 0.5); c.y += a.distanceTo(b) * 0.22 + 0.06;
      const at = (s) => [a, c, b].reduce((v, p, i) => v.addScaledVector(p, [(1 - s) ** 2, 2 * s * (1 - s), s * s][i]), new T.Vector3());
      let prev = at(0);
      for (let i = 1; i <= LINK_STEPS; i++) {
        const p = at(i / LINK_STEPS);
        pos.setXYZ(n, prev.x, prev.y, prev.z); along.setX(n++, (i - 1) / LINK_STEPS);
        pos.setXYZ(n, p.x, p.y, p.z); along.setX(n++, i / LINK_STEPS);
        prev = p;
      }
    }
    linkGeo.setDrawRange(0, n); pos.needsUpdate = true; along.needsUpdate = true;
  }
  const centre = (v, out) => v.group.localToWorld(out.copy(v.mid));

  // ---------------------------------------------------------------- pointing at things (window pixels)
  const caster = new T.Raycaster(), ndc = new T.Vector2();
  function aim(px, py) {
    const r = host.getBoundingClientRect();
    ndc.set(((px - r.left) / Math.max(1, r.width)) * 2 - 1, -((py - r.top) / Math.max(1, r.height)) * 2 + 1);
    caster.setFromCamera(ndc, camera);
  }
  // every part under a point, nearest first; with none, one whose middle is close by
  function pick(px, py, near = 16) {
    aim(px, py);
    const ids = [...new Set(caster.intersectObjects(hitList, false).map((h) => h.object.userData.part))];
    if (ids.length) return ids;
    const r = host.getBoundingClientRect();
    let best = null, bd = near;
    for (const v of views.values()) { const s = spot(v.id); const d = s ? Math.hypot(s.x + r.left - px, s.y + r.top - py) : Infinity; if (d < bd) { bd = d; best = v.id; } }
    return best ? [best] : [];
  }
  function pickMark(px, py) { if (e > 0.5) return null; aim(px, py); return caster.intersectObjects(minis.map((m) => m.hit), false)[0]?.object.userData.mark || null; }
  const toHost = (p) => { p.project(camera); return p.z < 1 ? { x: ((p.x + 1) / 2) * size.w, y: ((1 - p.y) / 2) * size.h } : null; };
  function spot(id) { const v = views.get(id); return v ? toHost(centre(v, new T.Vector3())) : null; }
  const markSpots = () => (e > 0.35 ? [] : minis.map((m) => ({ id: m.id, at: toHost(m.g.localToWorld(new T.Vector3(0, -0.12, 0.55))) })).filter((m) => m.at));

  // ---------------------------------------------------------------- pulling a part off, in the plane facing the camera
  const plane = new T.Plane(), hitAt = new T.Vector3();
  function startPull(id, px, py) {
    const v = views.get(id);
    if (!v) return false;
    aim(px, py);
    centre(v, tmp);
    plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(tmp2).negate(), tmp);
    if (!caster.ray.intersectPlane(plane, hitAt)) return false;
    pulling = { id, from: hitAt.clone(), start: [...v.apart], at: [...v.apart] };
    v.wait = 0;
    wake();
    return true;
  }
  function movePull(px, py) {
    if (!pulling) return;
    aim(px, py);
    if (!caster.ray.intersectPlane(plane, hitAt)) return;
    // from the room's directions to the model's own, in mm
    const d = hitAt.clone().sub(pulling.from).applyAxisAngle(new T.Vector3(0, 1, 0), -cam.yaw).divideScalar(k);
    pulling.at = [pulling.start[0] + d.x, pulling.start[1] + d.y, pulling.start[2] + d.z];
    wake();
  }
  const snapDist = (v) => Math.max(0.16 / k, Math.min(v.span * 0.35, 0.45 / k));
  const nearHome = () => { const v = pulling && views.get(pulling.id); return !!v && Math.hypot(...pulling.at) < snapDist(v); };
  // → { id, offset }: offset null = close enough to click back into place
  function endPull(cancel = false) {
    if (!pulling) return null;
    const p = pulling, v = views.get(p.id), back = nearHome();
    pulling = null;
    if (v) v.apart = cancel ? p.start : back ? [0, 0, 0] : p.at.map((n) => Math.round(n * 10) / 10);
    wake(); poke();
    return cancel || !v ? null : { id: p.id, offset: back ? null : [...v.apart] };
  }

  // ---------------------------------------------------------------- the panel's size, and coming and going
  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) { size.w = 0; return; }
    if (w === size.w && h === size.h && !resize.again) { want(); return; }
    resize.again = false;
    Object.assign(size, { w, h });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, opts.saver ? 1.25 : 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    dustU.uSize.value = 26 * renderer.getPixelRatio();
    poke();
  }
  const seen = new ResizeObserver(resize); seen.observe(host); // also fires when a minimised panel comes back
  const onVisible = () => { if (!document.hidden) poke(); };
  document.addEventListener('visibilitychange', onVisible);
  canvas.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); lost = true; });
  canvas.addEventListener('webglcontextrestored', () => {
    lost = false;
    if (room) { room = makeRoom(T, renderer); for (const m of [shelfMat.real, ...[...views.values()].map((v) => v.real?.mats)]) if (m) m.lit.envMap = m.clear.envMap = room.texture; } // it was only on the graphics card
    poke();
  });

  return {
    setVersion, wake, poke, resize, pick, pickMark, spot, markSpots, startPull, movePull, endPull, nearHome,
    get pulling() { return pulling?.id || null; },
    get exploded() { return exploding; },
    get mm() { return Math.round((deskU.uCell.value / k) * 10) / 10; }, // one small grid square
    get measure() { return version ? boxSize(joinBoxes(version.parts.map(partBox))).map(Math.round) : [0, 0, 0]; },
    // left out: put parts back in order, one after another
    explode(to, stagger = true) {
      const now = performance.now(), going = to > exploding ? 1 : -1;
      const order = [...views.values()].sort((a, b) => going * (b.home[1] - a.home[1]));
      exploding = clamp(to, 0, 1);
      if (stagger && !opts.reduce) order.forEach((v, i) => { v.wait = now + i * 22; });
      wake(); poke();
    },
    select(id) { selected = views.has(id) ? id : null; wake(); poke(); },
    hover(id) { if (id === hovered) return; hovered = id; poke(); },
    lookAt(px, py) { const r = host.getBoundingClientRect(); look.tx = clamp(((px - r.left) / Math.max(1, r.width)) * 2 - 1, -1, 1); look.ty = clamp(1 - ((py - r.top) / Math.max(1, r.height)) * 2, -1, 1); },
    orbit(dyaw, dpitch) { cam.tyaw += dyaw; cam.tpitch = clamp(cam.tpitch + dpitch, -0.12, 1.45); wake(); poke(); },
    zoom(by) { cam.tzoom = clamp(cam.tzoom * by, 0.35, 2.4); wake(); poke(); },
    get view() { return { yaw: cam.tyaw, pitch: cam.tpitch, zoom: cam.tzoom }; },
    setView({ yaw, pitch, zoom }) { if (Number.isFinite(yaw)) cam.tyaw = yaw; if (Number.isFinite(pitch)) cam.tpitch = clamp(pitch, -0.12, 1.45); if (Number.isFinite(zoom)) cam.tzoom = clamp(zoom, 0.35, 2.4); wake(); poke(); },
    resetView() { cam.yaw = Math.atan2(Math.sin(cam.yaw), Math.cos(cam.yaw)); cam.tyaw = -0.55; cam.tpitch = 0.34; cam.tzoom = 1; wake(); poke(); },
    // the lists either side cover some of the desk: the model moves to the middle of what is left
    setInsets(left, right) { cam.tshift = (right - left) / 2; cam.tcover = right + left; poke(); },
    // offsets in camera directions, for moving a part with the keys: right and up in mm
    nudge(id, right, up) {
      const v = views.get(id);
      if (!v) return null;
      const d = new T.Vector3(right, up, 0).applyAxisAngle(new T.Vector3(0, 1, 0), -cam.yaw);
      return [v.apart[0] + d.x, v.apart[1] + d.y, v.apart[2] + d.z].map((n) => Math.round(n * 10) / 10);
    },
    // which of LOOKS to draw every part in
    setAppearance(id) {
      const to = Object.hasOwn(LOOKS, id) ? id : 'blueprint';
      if (to === view) return;
      view = to;
      setShelf(...shelved);
      wake(); poke();
    },
    // someone is reaching for the switch: make the real shapes now, so the change itself is quick
    prepare() { if (!views.size || lost) return; views.forEach(solidify); },
    spanOf: (id) => views.get(id)?.span || 20,
    setLook(o) {
      const px = opts.saver;
      Object.assign(opts, o);
      uni.uColor.value.set(opts.accent);
      [rimLight, under].forEach((l) => l.color.set(opts.accent));
      ring.children[0].material.color.set(opts.accent); shelfLine.on.color.set(opts.accent); shelfLine.off.color.set(opts.accent);
      views.forEach((v) => { paint(v); v.faces.forEach((f) => { f.at = -1; }); });
      if (px !== opts.saver) {
        sun.shadow.mapSize.setScalar(opts.saver ? 512 : 1024); sun.shadow.map?.dispose(); sun.shadow.map = null;
        resize.again = true; resize();
      }
      poke();
    },
    dispose() {
      dead = true;
      cancelAnimationFrame(raf);
      seen.disconnect(); document.removeEventListener('visibilitychange', onVisible);
      views.forEach(dropView); views.clear();
      cache.forEach(dropGeometry); cache.clear();
      Object.values(shelfMat.real || {}).forEach((m) => m.dispose()); room?.dispose(); sun.dispose();
      scene.traverse((o) => { o.geometry?.dispose?.(); [].concat(o.material || []).forEach((m) => m.dispose?.()); });
      renderer.dispose(); renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
