// Seeing the screen and pointing at things on it, with Electron alone (no Python, no models): a screenshot through
// desktopCapturer (macOS asks once for Screen Recording permission), and a see-through, click-through overlay window
// that draws a ring or a box for a few seconds. Wake word and speaker recognition were not ported: they need speech
// models that would have to be bundled.
let E = null;         // electron: { desktopCapturer, screen, BrowserWindow, systemPreferences, shell }
let resolveScreen = null;
const lastShot = new Map(); // display id -> { scale } of the last screenshot, so its pixel coordinates can be used
const overlays = new Map(); // display id -> overlay window

function init(electron, resolver) { E = electron; resolveScreen = resolver; }
function display(ref) {
  const s = resolveScreen?.(ref);
  if (!s) throw new Error(`There is no screen called "${ref}"`);
  return s.display;
}

// macOS's Screen Recording permission, asked for once; 'granted' is kept, so later shots skip the lookup
let mayCapture = false;
async function permitted() {
  if (mayCapture || process.platform !== 'darwin') return;
  if (E.systemPreferences.getMediaAccessStatus('screen') === 'granted') { mayCapture = true; return; }
  // asking for a source triggers macOS's prompt the first time; afterwards it has to be switched on by hand
  try { await E.desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }); } catch {}
  if (E.systemPreferences.getMediaAccessStatus('screen') === 'granted') { mayCapture = true; return; }
  E.shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
  throw new Error('Orbit needs Screen Recording permission. System Settings is open at that page: turn on Orbit, then restart Orbit and try again.');
}

const WIDTH = 1280; // default image width: sharp enough to aim by, and quicker to capture, send and read than 1400
let lastDisplay = null; // the screen of the last screenshot: where typing and keys are looked at afterwards
async function grab(d, max_width) {
  const w = Math.max(400, Math.min(2000, +max_width || WIDTH));
  const h = Math.round((w * d.size.height) / d.size.width);
  const sources = await E.desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: w, height: h }, fetchWindowIcons: false });
  const src = sources.find((s) => String(s.display_id) === String(d.id)) || (sources.length === 1 ? sources[0] : null);
  if (!src || src.thumbnail.isEmpty()) throw new Error('Could not capture that screen');
  return src.thumbnail;
}
// a coarse sample of the picture (one pixel in 16), to tell whether the screen is still changing
function sample(img) {
  const b = img.toBitmap(), out = new Uint8Array(Math.ceil(b.length / 64) * 3);
  for (let i = 0, j = 0; i + 2 < b.length; i += 64, j += 3) { out[j] = b[i]; out[j + 1] = b[i + 1]; out[j + 2] = b[i + 2]; }
  return out;
}
// more than 0.3% of the sampled pixels changed (a blinking caret or a small spinner stays under that)
function differs(a, b) {
  if (!a || !b || a.length !== b.length) return true;
  let n = 0;
  for (let i = 0; i < a.length; i += 3) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) n++;
  return n / (a.length / 3) > 0.003;
}
function keep(d, img) {
  const size = img.getSize();
  lastShot.set(d.id, { scale: size.width / d.size.width, img, sample: null });
  lastDisplay = d.id;
  return { __image: img.toJPEG(65).toString('base64'), mime: 'image/jpeg', size };
}

async function see({ screen = '', max_width } = {}) {
  await permitted();
  const d = display(screen);
  const { size, ...shot } = keep(d, await grab(d, max_width));
  return { ...shot, text: `Screenshot of the screen ${d.size.width}×${d.size.height} points, shown ${size.width}×${size.height} px. To point at something, pass x and y in this image's pixels to point_at or highlight_area, with the same screen.` };
}

// After a click, keys or typing (assist/hands.js): wait until the screen has settled, then hand back one
// screenshot, so no separate see_screen is needed. It waits on the screen itself, not a fixed delay: it stops once
// two shots in a row match (three for a page load) after the screen has changed from the shot before the step, or
// once quiet seconds have passed with no change at all, and never later than settle seconds.
async function after({ screen = '', id, max_width, settle = 1, quiet = 0.5, load = false } = {}) {
  await permitted();
  const d = (id != null && E.screen.getAllDisplays().find((x) => x.id === id)) || display(screen);
  const before = lastShot.get(d.id);
  const base = before?.img ? (before.sample ||= sample(before.img)) : null;
  const t0 = Date.now(), limit = Math.max(0, Math.min(15, +settle || 0)) * 1000, still = Math.min(limit, Math.max(0, +quiet || 0) * 1000);
  let img = null, prev = null, changed = !base, calm = 0;
  for (;;) {
    img = await grab(d, max_width);
    const s = sample(img), waited = Date.now() - t0;
    if (!changed && differs(s, base)) changed = true;
    calm = prev && !differs(s, prev) ? calm + 1 : 0;
    if ((calm >= (load ? 2 : 1) && (changed || waited >= still)) || waited >= limit) break;
    prev = s;
    await new Promise((r) => setTimeout(r, 40));
  }
  const ms = Date.now() - t0, { size, ...shot } = keep(d, img);
  return { ...shot, ms, text: `The screen afterwards (settled in ${(ms / 1000).toFixed(1)} s), ${size.width}×${size.height} px: aim the next step by this image's pixels.` };
}
const lastScreen = () => lastDisplay;
// Dive's controls list (screen_elements) gives places in the pixels of a picture as wide as the last one of that
// screen (WIDTH if none yet), without taking one: click and scroll then aim by them as by a screenshot.
function aimBy(d) {
  const prev = lastShot.get(d.id);
  const scale = prev?.scale || WIDTH / d.size.width;
  lastShot.set(d.id, { scale, img: prev?.img || null, sample: prev?.sample || null });
  lastDisplay = d.id;
  return scale;
}

// image pixels from the last screenshot of that screen → points on the screen
function toPoints(d, x, y) { const s = lastShot.get(d.id)?.scale || 1; return [Math.round(x / s), Math.round(y / s)]; }
// for clicking (assist/hands.js): a pixel of the last screenshot of that screen → a point on the whole desktop, as
// macOS's mouse events want it. Without a screenshot of that screen there is nothing to aim by.
function toGlobal({ screen = '', x, y }) {
  const d = display(screen);
  if (!lastShot.has(d.id)) throw new Error('Look first: call see_screen for that screen, then give x and y in its pixels');
  const [px, py] = toPoints(d, +x, +y);
  if (!(px >= 0 && py >= 0 && px <= d.size.width && py <= d.size.height)) throw new Error('That point is off the screen');
  return { x: d.bounds.x + px, y: d.bounds.y + py };
}

const PAGE = (spec) => `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent;overflow:hidden}
.ring{position:absolute;border:4px solid ${spec.colour};border-radius:50%;box-shadow:0 0 24px ${spec.colour};animation:p 1.2s ease-in-out infinite}
.box{position:absolute;border:3px solid ${spec.colour};border-radius:10px;box-shadow:0 0 0 9999px rgba(0,0,0,.28),0 0 24px ${spec.colour}}
.tag{position:absolute;font:600 15px -apple-system,sans-serif;color:#04050a;background:${spec.colour};padding:5px 10px;border-radius:8px;white-space:nowrap}
@keyframes p{50%{transform:scale(1.18);opacity:.7}}</style><body><script>
const s=${JSON.stringify(spec).replace(/</g, '\\u003c')};const b=document.body,el=(c,st,t)=>{const e=document.createElement('div');e.className=c;Object.assign(e.style,st);if(t)e.textContent=t;b.appendChild(e);};
if(s.kind==='ring'){el('ring',{left:s.x-34+'px',top:s.y-34+'px',width:'68px',height:'68px'});if(s.label)el('tag',{left:s.x+44+'px',top:s.y-16+'px'},s.label);}
else{el('box',{left:s.x+'px',top:s.y+'px',width:s.w+'px',height:s.h+'px'});if(s.label)el('tag',{left:s.x+'px',top:Math.max(4,s.y-38)+'px'},s.label);}
</script>`;
const COLOURS = { teal: '#6fe7ff', red: '#ff5f7a', yellow: '#ffd25f', green: '#4ef0a5', violet: '#a78bfa' };

// Comet (comet/index.js), while it is on: guide(display, spec, seconds) flies there and draws it. False: it is busy.
let guide = null;
function setGuide(f) { guide = f; }

function draw(d, spec, seconds) {
  stop(d.id);
  if (guide?.(d, spec, Math.max(2, Math.min(60, +seconds || 12)))) return;
  const b = d.bounds;
  const w = new E.BrowserWindow({ x: b.x, y: b.y, width: b.width, height: b.height, transparent: true, frame: false, focusable: false, hasShadow: false, skipTaskbar: true, resizable: false, movable: false, show: false, alwaysOnTop: true, enableLargerThanScreen: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  w.setIgnoreMouseEvents(true);
  w.setAlwaysOnTop(true, 'screen-saver');
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(PAGE(spec)));
  w.once('ready-to-show', () => w.showInactive());
  const t = setTimeout(() => stop(d.id), Math.max(2, Math.min(60, +seconds || 12)) * 1000);
  overlays.set(d.id, { w, t });
}
function stop(id) {
  const ids = id == null ? [...overlays.keys()] : [id];
  for (const k of ids) { const o = overlays.get(k); if (!o) continue; clearTimeout(o.t); if (!o.w.isDestroyed()) o.w.destroy(); overlays.delete(k); }
  return 'Stopped pointing';
}

function pointAt({ x, y, label = '', seconds = 12, colour = 'teal', screen = '' }) {
  if (x == null || y == null) throw new Error('Pass x and y (pixels in the last see_screen image)');
  const d = display(screen), [px, py] = toPoints(d, +x, +y);
  draw(d, { kind: 'ring', x: px, y: py, label: String(label).slice(0, 60), colour: COLOURS[colour] || COLOURS.teal }, seconds);
  return `Pointing at ${px},${py} on that screen for ${Math.round(+seconds || 12)} seconds`;
}
function highlight({ x, y, width, height, label = '', seconds = 12, colour = 'yellow', screen = '' }) {
  if (!(+width > 0 && +height > 0)) throw new Error('Pass x, y, width and height (pixels in the last see_screen image)');
  const d = display(screen), [px, py] = toPoints(d, +x, +y), [pw, ph] = toPoints(d, +width, +height);
  draw(d, { kind: 'box', x: px, y: py, w: pw, h: ph, label: String(label).slice(0, 60), colour: COLOURS[colour] || COLOURS.yellow }, seconds);
  return `Highlighted that area for ${Math.round(+seconds || 12)} seconds`;
}

module.exports = { init, see, after, lastScreen, aimBy, display, pointAt, highlight, toGlobal, setGuide, stop: () => { guide?.stop(); return stop(); } };
