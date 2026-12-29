// Draws a scene (build.js) on the graphics card: every character is a small tile in space. The lists are sent once; after
// that a frame only sends where the groups are, so tens of thousands of characters cost the page almost nothing.
import { GROUPS } from './build.js';

const MONO = '"SF Mono", ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace';
// where each character is, for drawing it and for moving it
const PLACE = `precision highp float;
precision highp int;
layout(location=1) in vec4 a0; // place, seed
layout(location=2) in vec4 a1; // along the line of text, size
layout(location=3) in vec4 a2; // facing, character
layout(location=4) in vec4 a3; // colour, group, kind, when it arrives
uniform highp sampler2D groups; // four texels each: place + scale | turn | grow, light, heat, - | tint + how much
uniform vec3 head[12], eyes[2], target;
uniform vec4 view;    // sin and cos of the camera's yaw and pitch
uniform vec4 lens;    // focal length, aspect, distance, how far up the middle sits
uniform float t, grown, blink, fromHead, moving;
// what place() finds
int g, kind; float seed, size, ch, shine, loose, e, solid, a; vec4 G0, G2; vec3 p, u, n;
vec3 spin(vec4 q, vec3 v) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec3 look(vec3 p) { p = vec3(p.x * view.y + p.z * view.x, p.y, -p.x * view.x + p.z * view.y); return vec3(p.x, p.y * view.w - p.z * view.z, p.y * view.z + p.z * view.w); }
float hash(float n) { return fract(sin(n * 91.345) * 47453.5453); }
void place() {
  g = int(a3.y + .5); kind = int(a3.z + .5);
  seed = a0.w; size = a1.w; ch = a2.w; float born = a3.w;
  G0 = texelFetch(groups, ivec2(0, g), 0); vec4 Q = texelFetch(groups, ivec2(1, g), 0); G2 = texelFetch(groups, ivec2(2, g), 0);
  p = a0.xyz; u = a1.xyz; n = a2.xyz;
  solid = kind <= 1 ? 1. : 0.; a = 1.;
  shine = 1.;
  if (kind == 3) { // along a line of the head
    vec3 A = head[int(p.x + .5)], B = head[int(p.y + .5)];
    p = mix(A, B, mix(.03, .97, p.z)); u = normalize(B - A); n = normalize(vec3(p.x, p.y, p.z + 1.2));
    p += cross(n, u) * (u.x < 0. ? -1. : 1.) * (a1.x - .5) * size * .0; shine = .3 + .85 * smoothstep(-1., 1., p.z); shine *= a1.x > .5 ? .55 : 1.; p *= a1.x > .5 ? .955 : 1.;
    if (u.x < 0.) u = -u;
  }
  if (kind == 4) p = eyes[int(p.x + .5)];
  loose = 0.;
  if (kind <= 1 && seed < .03 * moving) { // a few come away, rise and fade
    float k = fract(t * .045 + seed * 917.); loose = 1.; solid = 0.;
    p += n * k * k * .75 + vec3(.12 * sin(k * 9. + seed * 400.), k * .45, 0.); a = (1. - k) * smoothstep(0., .06, k);
  }
  p = spin(Q, p * G0.w); if (kind <= 1) { u = spin(Q, u); n = spin(Q, n); }
  p += G0.xyz;
  // it gathers out of loose characters, in order
  e = clamp((grown * 1.4 - born) / .4, 0., 1.); e = 1. - pow(1. - e, 3.);
  if (g >= 9 && g < 15) { e *= smoothstep(born - .02, born + .1, G2.x * 1.1); a *= step(.001, e); }
  else p += (1. - e) * vec3((hash(seed) - .5) * 5., (hash(seed + 1.) - .7) * 5., (hash(seed + 2.) - .5) * 4.);
  a *= e;
  if (e < .98) solid = 0.;
}`;
const VERT = `#version 300 es
${PLACE}
layout(location=0) in vec2 corner;
layout(location=5) in vec3 off; // how far it is knocked from its place, as the camera sees it
out vec2 uv; out vec3 ink; out float solid01, faint;
void main() {
  place();
  vec3 c = mod(floor(vec3(a3.x) / vec3(1., 256., 65536.)), 256.) / 255.; vec4 T = texelFetch(groups, ivec2(3, g), 0);
  vec3 v = look(p - target);
  float out01 = smoothstep(0., .16, length(off)); // knocked off its place: it turns to face you, and tumbles
  float deep = lens.z - v.z;
  vec3 V = kind == 2 || kind == 4 || loose > 0. ? vec3(0., 0., 1.) : look(n);
  vec3 U = kind == 2 || kind == 4 || loose > 0. ? vec3(1., 0., 0.) : look(u);
  vec3 toEye = normalize(vec3(0., 0., lens.z) - v);
  if (kind != 2 && kind != 4 && out01 > 0.) { V = normalize(mix(V, vec3(0., 0., 1.), out01) + vec3(0., 0., 1e-3)); U = normalize(mix(U, vec3(1., 0., 0.), out01) + vec3(1e-3, 0., 0.)); U = normalize(U - V * dot(U, V)); }
  float facing = dot(V, toEye);
  bool gone = deep < .6 || a < .012 || G0.w < .004 || (kind == 0 && loose < .5 && out01 < .5 && facing < 0.);
  if (kind == 1 && facing < 0.) V = -V;
  // light from the head, and from where you are
  if (kind <= 1) {
    vec3 sun = normalize(look(-p) * step(.01, length(p)) + vec3(0., 0., 1.1));
    float lit = mix(max(0., dot(V, normalize(vec3(-.35, .6, .75)))), max(0., dot(V, sun)), fromHead);
    shine = .16 + 1.02 * lit + .3 * pow(1. - abs(dot(V, toEye)), 2.5);
  }
  if (kind == 2 && g < 1) shine = .75 + .35 * sin(t * (.6 + seed) + seed * 60.);
  shine *= G2.y;
  c = mix(c, T.rgb * max(c.r, max(c.g, c.b)), T.a);
  // something is working here: light runs through it
  float wave = pow(.5 + .5 * sin(t * 3.2 - (p.y * 2.6 + p.x * 1.7) + sin(seed * 6.) * .5), 5.);
  c = mix(c, vec3(1., .86, .7), G2.z * wave * .7); shine += G2.z * (.12 + 1.1 * wave);
  if (kind == 4) { c = mix(T.rgb, vec3(1.), .85); shine = 2.6; }
  if (moving > .5 && fract(t * .11 + seed * 53.) < .03 && kind != 4) ch = 33. + floor(hash(seed + floor(t * 9.)) * 90.); // now and then one flickers through others
  vec3 W = normalize(cross(V, U));
  vec2 q = vec2(corner.x * .62, corner.y) * size * (kind == 0 || kind == 1 || kind == 3 ? 1.06 : 1.) * (kind == 1 && G0.w < .9 || kind == 0 && G0.w < .9 ? G0.w : g >= 15 && kind != 4 ? G0.w : 1.);
  if (kind == 4) q = corner * size * G0.w * vec2(1., 1. - blink * .9);
  if (kind == 3) q *= G0.w;
  float turn = (off.x - off.y) * (seed - .5) * 14.; q = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * q; shine += .5 * out01 * shine;
  v += off + U * q.x + W * q.y;
  deep = lens.z - v.z;
  vec2 s = vec2(v.x / lens.y, v.y) * lens.x / deep; s.y += lens.w;
  gl_Position = gone ? vec4(2., 2., 2., 1.) : vec4(s * deep, ((kind == 4 ? deep - .7 * G0.w : deep) - 20.) / 20. * deep, deep);
  if (out01 > .02) solid = 0.;
  ink = c * shine; solid01 = solid; faint = a;
  float cell = ch - 32.;
  uv = (vec2(mod(cell, 16.), floor(cell / 16.)) + vec2(corner.x + .5, .5 - corner.y) * .97 + .015) / vec2(16., 6.);
}`;
// The pointer is a solid thing: moving through characters, it knocks some of them loose. Each has a place it is pulled
// back to and a speed, kept on the graphics card from one frame to the next.
const MOVE = `#version 300 es
${PLACE}
layout(location=5) in vec3 off;
layout(location=6) in vec3 vel;
uniform vec4 hit;   // where the pointer went in this frame, from and to (half the height of the screen is 1)
uniform vec3 push;  // seconds in this frame, is it touching, how wide it is
out vec3 off2; out vec3 vel2;
void main() {
  place();
  float dt = push.x;
  vec3 o = off, w = vel;
  w += (-11. * o - 4.4 * w) * dt; o += w * dt; // pulled home, a little past it, and still
  if (dot(o, o) + dot(w, w) < 1e-7) { o = vec3(0.); w = vec3(0.); }
  vec3 v = look(p - target) + o;
  float deep = lens.z - v.z;
  bool faces = kind != 0 || dot(look(n), normalize(vec3(0., 0., lens.z) - v)) > 0.;
  float grip = kind <= 1 ? step(hash(seed + 3.), .42) : 1.; // of the ones that make up a surface, only some come off
  if (push.y > .5 && g < 15 && kind != 4 && e > .98 && a > .05 && G0.w > .004 && deep > .6 && faces) {
    vec2 s = v.xy * lens.x / deep + vec2(0., lens.w), m = hit.zw - hit.xy, r = s - hit.xy;
    r -= m * clamp(dot(r, m) / max(dot(m, m), 1e-9), 0., 1.);
    float near = 1. - length(r) / push.z, speed = length(m) / dt;
    if (near > 0. && speed > .02) {
      vec3 to = vec3(m / dt * .5 + (normalize(r + 1e-5) * .4 + vec2(hash(seed + 5.), hash(seed + 7.)) * .7 - .35) * speed, speed * (.12 + .3 * hash(seed + 9.))) * deep / lens.x;
      to *= min(1., 3.6 * (.55 + .45 * hash(seed + 11.)) / length(to));
      w = mix(w, to, smoothstep(0., .5, near) * grip);
    }
  }
  off2 = o; vel2 = w;
}`;
const FRAG = `#version 300 es
precision mediump float;
uniform sampler2D atlas;
in vec2 uv; in vec3 ink; in float solid01, faint; out vec4 o;
void main() {
  float k = texture(atlas, uv).r;
  if (solid01 < .5) { k *= faint; if (k < .03) discard; o = vec4(ink * k, k); }
  else o = vec4(ink * (k + .035) + .004, 1.);
}`;
const NOTHING = `#version 300 es
precision lowp float; void main() {}`;
const QUAD = `#version 300 es
layout(location=0) in vec2 corner; out vec2 p; void main() { p = corner + .5; gl_Position = vec4(corner * 2., 0., 1.); }`;
const FINISH = `#version 300 es
precision highp float;
uniform sampler2D pic; uniform float dim; uniform vec3 back; in vec2 p; out vec4 o;
vec3 soft(float l) { vec2 e = exp2(l) * .75 / vec2(textureSize(pic, 0)); return (textureLod(pic, p + e, l).rgb + textureLod(pic, p - e, l).rgb + textureLod(pic, p + vec2(e.x, -e.y), l).rgb + textureLod(pic, p + vec2(-e.x, e.y), l).rgb) * .25; }
void main() {
  vec3 c = textureLod(pic, p, 0.).rgb * 1.28 + soft(2.) * .3 + soft(3.5) * .42 + soft(5.) * .6;
  vec2 q = p - .5; c += back * (1. - dot(q, q) * 2.6);
  float l = dot(c, vec3(.3, .55, .15)); c = max(vec3(0.), mix(vec3(l), c, 1. + .4 * smoothstep(.05, .25, l))); // the letters' white edges wash the colours out: give them back
  c = 1. - exp(-c * 1.95); // bright places glow rather than burn out
  o = vec4(c * dim, 1.);
}`;

function drawAtlas() { // the printable characters, 16 across, and a soft disc in the last cell for the eyes
  const w = 40, h = 64, c = document.createElement('canvas');
  c.width = w * 16; c.height = h * 6;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#fff'; g.font = `700 ${h * 0.86}px ${MONO}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let i = 1; i < 95; i++) g.fillText(String.fromCharCode(32 + i), ((i % 16) + 0.5) * w, (Math.floor(i / 16) + 0.52) * h, w * 0.96);
  g.save(); g.translate(15.5 * w, 5.5 * h); g.scale(w / 2, h / 2);
  const r = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  r.addColorStop(0, '#fff'); r.addColorStop(0.3, '#fff'); r.addColorStop(0.42, '#777'); r.addColorStop(1, '#000');
  g.fillStyle = r; g.fillRect(-1, -1, 2, 2); g.restore();
  return c;
}

// → null when there is no WebGL
export function createGlyphs(canvas) {
  let gl, scene, prog, fin, mover, vaos, moves, quad, buf, states, tf, now = 0, fbo, pic, depth, table, W = 0, H = 0, count = 0; // states: where the knocked ones are, last frame and this one
  const names = (p) => new Proxy({}, { get: (t, k) => (k in t ? t[k] : (t[k] = gl.getUniformLocation(p, k))) });
  let U, F, M;
  function program(vs, fs, keep) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) console.warn('[orbit] scene:', gl.getShaderInfoLog(s)); gl.attachShader(p, s); }
    if (keep) gl.transformFeedbackVaryings(p, keep, gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(p);
    return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
  }
  const texture = (min, mag) => { const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, min], [gl.TEXTURE_MAG_FILTER, mag], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return x; };
  let atlas;
  function build() {
    gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'low-power' });
    if (!gl) return false;
    prog = program(VERT, FRAG); fin = program(QUAD, FINISH); mover = program(MOVE, NOTHING, ['off2', 'vel2']);
    if (!prog || !fin || !mover) return false;
    U = names(prog); F = names(fin); M = names(mover);
    atlas = texture(gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawAtlas()); gl.generateMipmap(gl.TEXTURE_2D);
    table = texture(gl.NEAREST, gl.NEAREST);
    quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW);
    buf = gl.createBuffer(); states = [gl.createBuffer(), gl.createBuffer()]; tf = gl.createTransformFeedback();
    const reads = (state, each, last) => { // each: one character per tile when drawing, one per point when moving
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      if (each) { gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); }
      const read = (at, n, stride, from) => { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, n, gl.FLOAT, false, stride, from); gl.vertexAttribDivisor(at, each); };
      gl.bindBuffer(gl.ARRAY_BUFFER, buf); for (let i = 0; i < 4; i++) read(1 + i, 4, 64, i * 16);
      gl.bindBuffer(gl.ARRAY_BUFFER, state); for (let i = 5; i <= last; i++) read(i, 3, 24, (i - 5) * 12);
      return vao;
    };
    vaos = states.map((x) => reads(x, 1, 5)); moves = states.map((x) => reads(x, 0, 6));
    gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    fbo = null; W = H = 0;
    return true;
  }
  function load(s) {
    scene = s; count = s.count;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, s.data, gl.STATIC_DRAW);
    for (const x of states) { gl.bindBuffer(gl.ARRAY_BUFFER, x); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(count * 6), gl.DYNAMIC_COPY); } // all in their places
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }
  function resize(w, h) {
    if (w === W && h === H) return;
    W = canvas.width = w; H = canvas.height = h;
    if (fbo) { gl.deleteFramebuffer(fbo); gl.deleteTexture(pic); gl.deleteRenderbuffer(depth); }
    pic = texture(gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR);
    gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGBA8, w, h);
    depth = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, pic, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
  }
  // f: { groups: Float32Array(GROUPS * 16), head, eyes, blink, target, yaw, pitch, dist, focal, up, hit: null, or { from: [x, y], to, on, wide, dt } while anything may be moving, t, grown, moving, dim, back }
  function draw(f) {
    if (!count || gl.isContextLost()) return;
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, table); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, GROUPS, 0, gl.RGBA, gl.FLOAT, f.groups);
    const same = (u) => { // what both programs need to know where things are
      gl.uniform1i(u.groups, 1); gl.uniform3fv(u.head, f.head); gl.uniform3fv(u.eyes, f.eyes); gl.uniform3fv(u.target, f.target);
      gl.uniform4f(u.view, Math.sin(f.yaw), Math.cos(f.yaw), Math.sin(f.pitch), Math.cos(f.pitch)); gl.uniform4f(u.lens, f.focal, W / H, f.dist, f.up);
      gl.uniform1f(u.t, f.t); gl.uniform1f(u.grown, f.grown); gl.uniform1f(u.moving, f.moving);
    };
    if (f.hit) {
      gl.useProgram(mover); same(M);
      gl.uniform4f(M.hit, ...f.hit.from, ...f.hit.to); gl.uniform3f(M.push, f.hit.dt, f.hit.on ? 1 : 0, f.hit.wide);
      gl.bindVertexArray(moves[now]); gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, tf); gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, states[1 - now]);
      gl.enable(gl.RASTERIZER_DISCARD); gl.beginTransformFeedback(gl.POINTS); gl.drawArrays(gl.POINTS, 0, count); gl.endTransformFeedback(); gl.disable(gl.RASTERIZER_DISCARD);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null); gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      now = 1 - now;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 1); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(prog); gl.bindVertexArray(vaos[now]); same(U);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, atlas); gl.uniform1i(U.atlas, 0);
    gl.uniform1f(U.blink, f.blink); gl.uniform1f(U.fromHead, scene.light);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    gl.useProgram(fin); gl.bindTexture(gl.TEXTURE_2D, pic); gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1i(F.pic, 0); gl.uniform1f(F.dim, f.dim); gl.uniform3fv(F.back, f.back);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  if (!build()) return null;
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => { const w = W, h = H; if (build()) { load(scene); resize(w, h); } });
  return { load, resize, draw };
}
