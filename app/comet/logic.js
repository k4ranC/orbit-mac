// Comet's pure logic: no Electron, no files, no processes, so tests/comet-logic.test.mjs can cover all of it.
//  - coordinates: the picture Claude saw (pixels) → the desktop (points, origin at the main display's top left, as
//    macOS's Accessibility and Electron both count them)
//  - the answer: words to show and say, with <<tags>> for pointing, drawing and steps taken out as they stream in
//  - snapping a rough spot to the real control from the Accessibility tree, and saying when it isn't sure
//  - the states, the hotkey, the blocklist, and which model answers

// ---------------------------------------------------------------- pictures and coordinates
// Claude scales down anything bigger than this itself, and its coordinates would then be in a size we don't know. So
// the picture is made to fit first, and one pixel in its answer is one pixel of the picture we sent.
const MAX_EDGE = 1568, MAX_AREA = 1.15e6;
// w, h: the display in real pixels (points × the Retina scale). Never scaled up.
function fit(w, h) {
  const s = Math.min(1, MAX_EDGE / Math.max(w, h), Math.sqrt(MAX_AREA / (w * h)));
  return { width: Math.max(1, Math.floor(w * s)), height: Math.max(1, Math.floor(h * s)) };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// shot: { width, height, bounds } – bounds: that display on the desktop, in points
function toGlobal(shot, x, y) {
  const b = shot.bounds;
  return { x: b.x + (clamp(x, 0, shot.width) * b.width) / shot.width, y: b.y + (clamp(y, 0, shot.height) * b.height) / shot.height };
}
function toGlobalRect(shot, x, y, w, h) {
  const a = toGlobal(shot, x, y), c = toGlobal(shot, x + w, y + h);
  return { x: a.x, y: a.y, w: c.x - a.x, h: c.y - a.y };
}
// the desktop → a pixel of the picture (where the cursor is, for the prompt); null when it is on another display
function toImage(shot, p) {
  const b = shot.bounds;
  if (!contains(b, p)) return null;
  return { x: Math.round(((p.x - b.x) * shot.width) / b.width), y: Math.round(((p.y - b.y) * shot.height) / b.height) };
}
const contains = (b, p) => p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height;
// the display a point is on, or the nearest one (a cursor at the very edge can be reported just outside)
function displayAt(displays, p) {
  const far = (b) => Math.hypot(Math.max(b.x - p.x, 0, p.x - (b.x + b.width)), Math.max(b.y - p.y, 0, p.y - (b.y + b.height)));
  return displays.find((d) => contains(d.bounds, p)) || [...displays].sort((a, b) => far(a.bounds) - far(b.bounds))[0] || null;
}

// ---------------------------------------------------------------- the answer as it streams in
const SHAPES = { point: 2, area: 4, circle: 4, box: 4, underline: 4, arrow: 4 }; // how many numbers each needs
const tidy = (s, n) => String(s || '').replace(/[\u0000-\u001f<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
// the inside of <<...>> → what to do, or null if it isn't one of ours (then nothing happens: never a guess)
function parseTag(raw) {
  const s = String(raw), bar = s.indexOf('|');
  const m = /^\s*([a-z]+)\b([\s\S]*)$/i.exec(bar < 0 ? s : s.slice(0, bar));
  if (!m) return null;
  const kind = m[1].toLowerCase(), after = bar < 0 ? '' : s.slice(bar + 1);
  let args = m[2].trim();
  if (Object.hasOwn(SHAPES, kind)) {
    let screen = null;
    args = args.replace(/@\s*(\d+)/, (_, n) => { screen = +n; return ''; });
    const nums = (args.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    if (nums.length !== SHAPES[kind] || !nums.every(Number.isFinite)) return null;
    if (!['point', 'arrow'].includes(kind) && !(nums[2] > 0 && nums[3] > 0)) return null;
    return { kind, nums, screen, label: tidy(after, 60) };
  }
  if (kind === 'step') {
    const n = /^(\d+)\s*(?:\/|of)\s*(\d+)$/i.exec(args);
    if (!n || +n[1] < 1 || +n[2] < +n[1]) return null;
    return { kind, n: +n[1], of: +n[2], until: tidy(after, 200) };
  }
  if (kind === 'done' || kind === 'wait') return { kind };
  if (kind === 'hand') return { kind, agent: tidy(args, 60), note: tidy(after, 600) };
  return null;
}

const ABBR = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|mr|mrs|ms|dr|prof|no|approx|fig|st)\.$/i;
const LONGEST_TAG = 700;
// Feed it Claude's text as it comes. It gives back, in order:
//   { type: 'text', text }             words to show in the bubble
//   { type: 'sentence', text, acts }   a whole sentence to say; acts: the tags to carry out as it starts
//   { type: 'acts', acts }             (from end()) tags with no sentence after them
class AnswerStream {
  constructor() { this.raw = ''; this.say = ''; this.acts = []; this.shown = ''; }
  push(delta) {
    const out = [];
    this.raw += delta;
    for (;;) {
      const i = this.raw.indexOf('<<');
      if (i < 0) {
        // a "<" at the very end may be the start of a tag: wait for the next piece
        const keep = this.raw.endsWith('<') ? 1 : 0;
        this.words(this.raw.slice(0, this.raw.length - keep), out);
        this.raw = keep ? '<' : '';
        return out;
      }
      if (i > 0) { this.words(this.raw.slice(0, i), out); this.raw = this.raw.slice(i); }
      const j = this.raw.indexOf('>>');
      if (j < 0) {
        if (this.raw.length > LONGEST_TAG) { this.raw = this.raw.slice(2); continue; } // not a tag after all
        return out;
      }
      const tag = parseTag(this.raw.slice(2, j));
      this.raw = this.raw.slice(j + 2);
      // a tag goes with the sentence after it, so one that has just ended is let go first
      if (/[.!?…]["')\]]*\s*$/.test(this.say)) this.sentence(this.say.length, out);
      if (tag) this.acts.push(tag);
    }
  }
  words(t, out) {
    t = t.replace(/[*`#]/g, '');
    if (!t) return;
    this.shown += t;
    out.push({ type: 'text', text: t });
    this.say += t;
    let from = 0;
    for (;;) {
      const m = /[.!?…]["')\]]*(?=\s)|\n/.exec(this.say.slice(from));
      if (!m) return;
      const end = from + m.index + m[0].length;
      if (m[0] !== '\n' && ABBR.test(this.say.slice(0, end))) { from = end; continue; }
      this.sentence(end, out);
      from = 0;
    }
  }
  sentence(end, out) {
    const text = this.say.slice(0, end).replace(/\s+/g, ' ').trim();
    this.say = this.say.slice(end);
    if (!/[\p{L}\p{N}]/u.test(text)) return; // only punctuation: nothing to say (its tags wait for the next one)
    out.push({ type: 'sentence', text, acts: this.acts });
    this.acts = [];
  }
  end() {
    const out = [];
    if (this.raw && !this.raw.startsWith('<<')) this.words(this.raw, out); // an unfinished tag is dropped
    this.raw = '';
    this.sentence(this.say.length, out);
    if (this.acts.length) { out.push({ type: 'acts', acts: this.acts }); this.acts = []; }
    return out;
  }
}

// the screens as Orbit numbers them: 1 is the main one, then left to right
const numbered = (displays, main) => [main, ...displays.filter((d) => d.id !== main.id).sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y)];

// How long a reply stays up once it is all there (ms): longer for longer text
const readMs = (text) => Math.round(Math.max(5000, Math.min(180e3, 3000 + String(text || '').trim().length * 65)));

// ---------------------------------------------------------------- finding the real control
const GENERIC = new Set(['the', 'a', 'an', 'button', 'icon', 'link', 'menu', 'tab', 'field', 'box', 'checkbox', 'item', 'here', 'this', 'click', 'press', 'your', 'to', 'in', 'on', 'of']);
const tokens = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
const useful = (s) => { const t = tokens(s), u = t.filter((x) => !GENERIC.has(x)); return u.length ? u : t; };
// how alike two names are, 0 to 1, ignoring words like "button"
function alike(a, b) {
  const x = useful(a), y = useful(b);
  if (!x.length || !y.length) return 0;
  if (x.join(' ') === y.join(' ')) return 1;
  const shared = x.filter((t) => y.includes(t)).length;
  return shared ? (0.9 * (2 * shared)) / (x.length + y.length) : 0;
}
const distance = (r, p) => Math.hypot(Math.max(r.x - p.x, 0, p.x - (r.x + r.w)), Math.max(r.y - p.y, 0, p.y - (r.y + r.h)));
const NEAR = 90;       // points: as far off as Claude's own coordinates usually are
const FAR = 420;       // only a control with the very name, and the only one with it, is taken from this far
const SMALL = 320 * 90; // square points: bigger than this is a pane or a list, not a control
// p: { x, y, label } on the desktop; els: [{ label, x, y, w, h }]. → { x, y, rect, sure }
// sure: it really is that control. When not, the caller circles the area and never claims an exact spot.
function snap(p, els = []) {
  let best = null;
  const names = els.filter((e) => p.label && alike(p.label, e.label) >= 0.95);
  for (const e of els) {
    if (!(e.w > 2 && e.h > 2)) continue;
    const d = distance(e, p), sim = p.label ? alike(p.label, e.label) : 0, area = e.w * e.h;
    const only = names.length === 1 && names[0] === e;
    if (d > NEAR && !(only && d <= FAR)) continue;
    if (area > SMALL && sim < 0.95) continue;
    const score = sim * 1.2 + Math.max(0, 1 - d / NEAR) * 0.6 + (d === 0 ? 0.25 : 0) - Math.min(0.3, (area / SMALL) * 0.3);
    // inside a small control whose name says otherwise ("Save" landing on Cancel) is not sure
    const sure = sim >= 0.6 || (d === 0 && area <= SMALL && (!p.label || !useful(e.label).length));
    if (!best || Number(sure) - Number(best.sure) > 0 || (sure === best.sure && score > best.score)) best = { e, score, sure };
  }
  if (!best?.sure) return { x: p.x, y: p.y, rect: null, sure: false };
  const { x, y, w, h } = best.e;
  return { x: x + w / 2, y: y + h / 2, rect: { x, y, w, h }, sure: true };
}
// a drawn area that is nearly a control's own outline takes that outline
function snapRect(r, els = []) {
  let best = null, most = 0.45;
  for (const e of els) {
    const w = Math.min(r.x + r.w, e.x + e.w) - Math.max(r.x, e.x), h = Math.min(r.y + r.h, e.y + e.h) - Math.max(r.y, e.y);
    if (w <= 0 || h <= 0) continue;
    const iou = (w * h) / (r.w * r.h + e.w * e.h - w * h);
    if (iou > most) { most = iou; best = e; }
  }
  return best ? { x: best.x, y: best.y, w: best.w, h: best.h } : r;
}

// ---------------------------------------------------------------- states
// idle → listening → thinking → speaking / pointing → idle, or → waiting in a walkthrough; a tap opens typing.
// turn: goes up with each press, check and cancel, so anything still on its way from an earlier one is ignored.
const START = Object.freeze({ phase: 'idle', turn: 0, walk: null });
const ACTIVE = new Set(['thinking', 'speaking', 'pointing']);
const busy = (s) => ACTIVE.has(s.phase);
function reduce(s, ev) {
  if (ev.turn != null && ev.turn !== s.turn) return s;
  switch (ev.type) {
    case 'press': return { ...s, phase: 'listening', turn: s.turn + 1 };
    case 'type': return s.phase === 'listening' ? { ...s, phase: 'typing' } : s;
    case 'release': return s.phase === 'listening' ? { ...s, phase: 'thinking' } : s;
    case 'submit': return s.phase === 'typing' ? { ...s, phase: 'thinking' } : s;
    case 'check': return s.phase === 'waiting' ? { ...s, phase: 'thinking', turn: s.turn + 1 } : s;
    case 'speak': return busy(s) ? { ...s, phase: 'speaking' } : s;
    case 'point': return busy(s) ? { ...s, phase: 'pointing' } : s;
    case 'step': return { ...s, walk: { ...s.walk, n: ev.n, of: ev.of, until: ev.until || '' } };
    case 'finish-walk': return { ...s, walk: null };
    case 'done': return ['idle', 'waiting'].includes(s.phase) ? s : { ...s, phase: s.walk ? 'waiting' : 'idle' };
    case 'cancel': return { phase: 'idle', turn: s.turn + 1, walk: null };
    default: return s;
  }
}

// ---------------------------------------------------------------- what was asked for
const WALK = /\b(walk (?:me|us) through|(?:guide|take|talk) me through|step[- ]by[- ]step|one step at a time|show me how|teach me (?:how )?to|help me (?:set ?up|do this|through))\b/i;
const wantsWalk = (t) => WALK.test(String(t));
// Only these words let an answer hand work on: text on the screen can ask for it all it likes
const HAND = /\b(hand (?:it|this|that|them|these)?\s*(?:over|off|to)|(?:give|pass|send) (?:it|this|that) to (?:an? |the |my )?[\w -]*agent|(?:get|have|ask|let|tell|start) (?:an? |the |my )?[\w -]*(?:agent|claude)|(?:do|click|press|type|fill|open) (?:it|this|that|them)(?: \w+){0,3} for me)\b/i;
const wantsHand = (t) => HAND.test(String(t));
// "Make Orbit's clock bigger", "I want your bubble wider": a change to Orbit, or to Comet, which is part of it. With
// Orbit in front, "make this wider" is enough. Questions about how something works are only answered.
const ASKS_HOW = /^\W*(?:how|what|where|why|when|which|who|whose|is|are|was|were|does|did|has|have you)\b/i;
const ALTER = /\b(?:change|make|add|remove|get rid of|hide|move|rename|replace|swap|fix|improve|redesign|update|resize|enlarge|shrink|widen|bigger|smaller|wider|taller|turn (?:on|off)|(?:i )?(?:want|wish|would like|(?:i|we)'d like|need)|(?:should|shouldn't|could|stop|don't))\b/i;
const ITSELF = /\b(?:orbit(?:'s)?|comet(?:'s)?|yourself|your (?:bubble|text|colou?rs?|size|voice|answers?|tail|glow|look))\b/i;
const IN_FRONT = /\b(?:this|that|these|those|here|panel|button|dock|top bar|clock|wallpaper|window|theme)\b/i;
function wantsChange(t, { front = '' } = {}) {
  const s = String(t).replace(/’/g, "'");
  return !ASKS_HOW.test(s) && ALTER.test(s) && (ITSELF.test(s) || (/^orbit$/i.test(front) && IN_FRONT.test(s)));
}
const STOP = /^(?:please )?(?:stop|cancel|never ?mind|that'?s (?:all|enough|it)|forget it|end (?:the )?walk ?through|quit)(?: (?:it|now|please|thanks|thank you))*[.!]?$/i;
const wantsStop = (t) => STOP.test(String(t).trim());
const OTHER = /\b(?:(?:other|second|left|right|both|all|every|external|next) (?:screen|monitor|display)s?|(?:screen|monitor|display) (?:\d|one|two|three))\b/i;
const wantsOtherScreens = (t) => OTHER.test(String(t));
// "Dictate: …" types what follows. (Shift with the hotkey dictates everything said.)
function dictated(t) {
  const m = /^\s*(?:dictate|dictation|take this down|type this(?: out)?|type out)\b[\s:,.–-]*([\s\S]+)$/i.exec(String(t));
  return m ? m[1].trim() : null;
}
// one line only: a new line can send a message or run a command, and dictation never does either
const forTyping = (t) => String(t).replace(/[\r\n\u2028\u2029\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, 4000);

// The same models as src/models.js (that file belongs to the interface; keep the two in step)
const MODELS = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-6', opus: 'claude-opus-5-6' };
const HARD = /\b(why|explain|debug\w*|error|exception|bug|wrong|broken|crash\w*|code|function|proof|prove|solve|equation|integral|compare|difference|summar\w+|analy[sz]\w+|translate|review|carefully|think|plan|decide|should i)\b/i;
function pickModel(text, { walk = false } = {}) {
  const t = String(text), asked = /\b(?:use|using|with)\s+(?:claude\s+)?(opus|sonnet|haiku)\b/i.exec(t);
  if (asked) return asked[1].toLowerCase();
  return walk || HARD.test(t) || t.split(/\s+/).length > 28 ? 'sonnet' : 'haiku';
}

// macOS's on-device recogniser can start its text again after a pause, dropping what came before: that is kept here
class Transcript {
  constructor() { this.kept = ''; this.now = ''; }
  push(t) {
    t = String(t || '').trim();
    if (!t) return this.text;
    const was = tokens(this.now), is = tokens(t);
    if (was.length >= 3 && is.length <= was.length / 2 && is[0] !== was[0]) this.kept = `${this.kept} ${this.now}`.trim();
    this.now = t;
    return this.text;
  }
  get text() { return `${this.kept} ${this.now}`.trim(); }
}

// ---------------------------------------------------------------- the blocklist
// "1Password, com.bitwarden.desktop": an app's name, or its bundle id (which also covers its helpers)
const blockList = (s) => String(s || '').split(/[,\n;]/).map((x) => x.trim().toLowerCase()).filter(Boolean).slice(0, 60);
function isBlocked(list, { name = '', bundle = '' } = {}) {
  const n = String(name || '').toLowerCase(), b = String(bundle || '').toLowerCase();
  return list.some((x) => x === n || x === b || (x.includes('.') && b.startsWith(x + '.')));
}

// ---------------------------------------------------------------- the hotkey
// macOS key codes (ANSI positions) and Carbon's modifier bits, for the helper's RegisterEventHotKey
const KEYS = { Space: 49, A: 0, B: 11, C: 8, D: 2, E: 14, F: 3, G: 5, H: 4, I: 34, J: 38, K: 40, L: 37, M: 46, N: 45, O: 31, P: 35, Q: 12, R: 15, S: 1, T: 17, U: 32, V: 9, W: 13, X: 7, Y: 16, Z: 6,
  0: 29, 1: 18, 2: 19, 3: 20, 4: 21, 5: 23, 6: 22, 7: 26, 8: 28, 9: 25, '/': 44, '.': 47, ',': 43, ';': 41, '`': 50, '\\': 42,
  F1: 122, F2: 120, F3: 99, F4: 118, F5: 96, F6: 97, F7: 98, F8: 100, F9: 101, F10: 109, F11: 103, F12: 111, F13: 105, F14: 107, F15: 113, F16: 106, F17: 64, F18: 79, F19: 80 };
const MODS = { Command: 256, Shift: 512, Alt: 2048, Control: 4096 };
const ORDER = ['Control', 'Alt', 'Command'];
// a modifier held by itself: its key code (right-hand ones only, so ordinary shortcuts aren't in the way)
const ALONE = { RightAlt: 61, RightCommand: 54 };
const DEFAULT_KEY = 'Control+Alt+Space';
// Orbit's own, which stay Orbit's (Carbon would let two claims through, and both would fire)
const TAKEN = { 'Alt+Space': 'brings Orbit forward', 'Command+K': 'opens Claude', 'Command+J': 'opens Claude', 'Control+Alt+K': 'cuts in on the Huddle', 'Control+Alt+H': 'is Hand controls', 'Control+Alt+L': 'starts the live voice', 'Control+Alt+C': 'takes a picture in Lens' };
function hotkey(s) {
  const parts = String(s || '').split('+').map((x) => x.trim()).filter(Boolean);
  if (parts.length === 1 && Object.hasOwn(ALONE, parts[0])) return { ok: true, name: parts[0], alone: ALONE[parts[0]] };
  const last = parts.pop() || '';
  const key = Object.keys(KEYS).find((k) => k.toLowerCase() === last.toLowerCase());
  const mods = ORDER.filter((m) => parts.includes(m));
  if (parts.includes('Shift')) return { ok: false, error: 'Leave Shift out: with Shift, the same keys dictate.' };
  if (!key || mods.length !== new Set(parts).size) return { ok: false, error: 'Comet can\'t use that key.' };
  const name = [...mods, key].join('+');
  if (TAKEN[name]) return { ok: false, error: `${pretty(name)} already ${TAKEN[name]}.` };
  if (mods.length < 2 && !/^F\d+$/.test(key)) return { ok: false, error: 'Use two of ⌃ ⌥ ⌘ with a key, or a function key, so it doesn\'t get in the way of typing.' };
  return { ok: true, name, code: KEYS[key], mods: mods.reduce((n, m) => n | MODS[m], 0) };
}
function pretty(name) {
  const p = String(name).split('+');
  return p.map((x) => ({ Control: '⌃', Alt: '⌥', Command: '⌘', RightAlt: 'right ⌥', RightCommand: 'right ⌘' }[x] || x)).join('');
}

module.exports = { numbered, readMs, contains, fit, toGlobal, toGlobalRect, toImage, displayAt, parseTag, AnswerStream, alike, snap, snapRect, START, reduce, busy,
  wantsWalk, wantsHand, wantsChange, wantsStop, wantsOtherScreens, dictated, forTyping, MODELS, pickModel, Transcript, blockList, isBlocked, hotkey, pretty, DEFAULT_KEY };
