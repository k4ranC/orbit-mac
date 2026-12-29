// Pictures drawn by Claude as SVG (a ```svg block in a chat). What a model writes is never trusted: the drawing is read
// here tag by tag and written out again from a short list of shapes and attributes, so scripts, event handlers,
// foreignObject, links, images, styles and anything that points outside the drawing never make it through. It is then
// shown as an <img> (src/rich.js), in which an SVG can't run or load anything either.
// Orbit is dark, so a drawing made in black ink for white paper is made readable too (readable below).
// Pure and import-free: the Mac, the phone and tests/drawing.test.mjs all use it.

export const MAX_KEPT = 7000;   // the longest drawing put in a chat by a live voice: a saved message keeps 8000 characters
const MAX_IN = 60000, MAX_TAGS = 1500, MAX_DEPTH = 40;
const INK = '#e6edff', PAPER = '#f3f6ff';

const TAGS = ['svg', 'g', 'defs', 'title', 'desc', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'marker', 'linearGradient', 'radialGradient', 'stop', 'clipPath'];
// (no use, pattern or mask: nested, they can make a small file enormously slow to draw)
const PAINT = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'fill-opacity', 'stroke-opacity', 'fill-rule', 'clip-rule', 'clip-path',
  'marker-start', 'marker-mid', 'marker-end', 'stop-color', 'stop-opacity', 'color', 'font-size', 'font-family', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'alignment-baseline', 'baseline-shift', 'letter-spacing', 'word-spacing', 'text-decoration', 'paint-order'];
const SHAPE = ['id', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'dx', 'dy', 'width', 'height', 'd', 'points', 'transform', 'offset', 'rotate', 'textLength', 'lengthAdjust', 'viewBox', 'preserveAspectRatio',
  'gradientUnits', 'gradientTransform', 'spreadMethod', 'markerWidth', 'markerHeight', 'markerUnits', 'refX', 'refY', 'orient', 'clipPathUnits'];
const byLower = (list) => new Map(list.map((n) => [n.toLowerCase(), n]));
const TAG = byLower(TAGS), ATTR = byLower([...PAINT, ...SHAPE]), PAINTS = new Set(PAINT);
const WORDS = new Set(['text', 'tspan', 'title', 'desc']);          // the only places words may be
const SOLID = new Set(['path', 'rect', 'circle', 'ellipse', 'polygon']);
const DRAWN = new Set([...SOLID, 'line', 'polyline', 'text']);
const UNSEEN = new Set(['defs', 'marker', 'clipPath', 'title', 'desc', 'linearGradient', 'radialGradient']);

// ---------------------------------------------------------------- text and values
// what XML can't hold (the u flag makes the last range match only halves of a pair on their own)
const BAD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff\ud800-\udfff]/gu;
const NAMED = {
  lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: '\u00a0', deg: '°', times: '×', middot: '·', minus: '−', plusmn: '±', ndash: '–', mdash: '—', hellip: '…', bull: '•',
  larr: '←', rarr: '→', uarr: '↑', darr: '↓', le: '≤', ge: '≥', ne: '≠', asymp: '≈', infin: '∞', sum: '∑', int: '∫', radic: '√', sup2: '²', sup3: '³', frac12: '½',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', omega: 'ω', Delta: 'Δ', Sigma: 'Σ', Omega: 'Ω',
};
const point = (n, whole) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole);
const decode = (s) => s.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|([a-z][a-z\d]{1,9}));/gi, (m, hex, dec, name) => (hex ? point(parseInt(hex, 16), m) : dec ? point(+dec, m) : Object.hasOwn(NAMED, name) ? NAMED[name] : m)).replace(BAD, '');
const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// an attribute's value, or null when it is anything but plain numbers, words and colours, or a reference inside the drawing
function safeValue(raw) {
  const v = decode(raw).replace(/\s+/g, ' ').trim();
  if (/[\\<>{};@]|\/\*|var\(/i.test(v)) return null;
  if (/url|:|\/\//i.test(v.replace(/url\(\s*(["']?)#[\w.-]+\1\s*\)/gi, ''))) return null;
  return v;
}
function readAttrs(raw) {
  const out = {}, styles = [];
  for (const m of raw.matchAll(/(?:^|[\s"'/])([a-zA-Z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    const name = m[1].toLowerCase(), value = m[2] ?? m[3] ?? m[4];
    if (name === 'style') { styles.push(value); continue; }
    const as = ATTR.get(name), v = as && safeValue(value);
    if (as && v !== null) out[as] = v;
  }
  // style="fill: red" is kept as fill="red", one property at a time under the same rules (and wins, as in CSS)
  for (const s of styles) {
    for (const part of decode(s).split(';')) {
      const at = part.indexOf(':'), name = part.slice(0, at).trim().toLowerCase();
      if (at < 1 || !PAINTS.has(name)) continue;
      const v = safeValue(escape(part.slice(at + 1).replace(/!important/i, '')));
      if (v !== null) out[name] = v;
    }
  }
  return out;
}
// where the tag that starts at i ends, minding quotes; -1 when it never does
function tagEnd(s, i) {
  let quote = '';
  for (let k = i + 1; k < s.length; k++) {
    const c = s[k];
    if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c; else if (c === '>') return k;
  }
  return -1;
}

// ---------------------------------------------------------------- reading it
// → the drawing as a tree of { tag, attrs, kids }, or null when it isn't one, isn't finished or is far too big
function read(source) {
  const all = String(source || '');
  const from = all.search(/<svg[\s>]/i);
  if (from < 0 || all.length > MAX_IN) return null;
  const s = all.slice(from), stack = [];
  let root = null, tags = 0, i = 0;
  const say = (words) => { const top = stack[stack.length - 1]; if (top && WORDS.has(top.tag) && words) top.kids.push(words); };
  while (i < s.length) {
    if (s[i] !== '<') { const e = s.indexOf('<', i), end = e < 0 ? s.length : e; say(decode(s.slice(i, end))); i = end; continue; }
    if (s.startsWith('<!--', i)) { const e = s.indexOf('-->', i + 4); if (e < 0) return null; i = e + 3; continue; }
    if (s.startsWith('<![CDATA[', i)) { const e = s.indexOf(']]>', i); if (e < 0) return null; say(s.slice(i + 9, e).replace(BAD, '')); i = e + 3; continue; }
    if (s[i + 1] === '!' || s[i + 1] === '?') { const e = s.indexOf('>', i); if (e < 0) return null; i = e + 1; continue; }
    const m = /^<(\/?)([a-zA-Z][\w:.-]*)/.exec(s.slice(i, i + 80));
    if (!m) { say('<'); i++; continue; } // a bare < in a label
    const e = tagEnd(s, i);
    if (e < 0) return null;
    const name = m[2].toLowerCase(), raw = s.slice(i + m[0].length, e);
    i = e + 1;
    if (m[1]) {
      const at = stack.findLastIndex((n) => n.name === name);
      if (at >= 0) stack.length = at;
      if (root && !stack.length) return root;
      continue;
    }
    if (++tags > MAX_TAGS || stack.length >= MAX_DEPTH) return null;
    // a tag that isn't allowed is read, so its end is found, but it and everything in it is left out
    const tag = name === 'svg' && root ? null : TAG.get(name) || null;
    const node = { name, tag, attrs: tag ? readAttrs(raw) : {}, kids: [] };
    if (tag && root) stack[stack.length - 1].kids.push(node);
    root ||= node;
    if (raw.endsWith('/')) { if (node === root) return null; continue; }
    // what is inside a script or a style isn't markup
    if (name === 'script' || name === 'style') { const end = s.slice(i).search(new RegExp(`</${name}`, 'i')); if (end < 0) return null; i += end; }
    stack.push(node);
  }
  return null; // cut short
}

// ---------------------------------------------------------------- readable on dark glass
const GREYS = { black: 0, white: 1, gray: 0.216, grey: 0.216, darkgray: 0.397, darkgrey: 0.397, dimgray: 0.141, dimgrey: 0.141, darkslategray: 0.069, darkslategrey: 0.069, navy: 0.016, midnightblue: 0.021, darkblue: 0.019 };
// how light a colour is, 0 to 1; null when it can't be told (another name, a gradient)
function light(c) {
  c = String(c).trim().toLowerCase();
  if (Object.hasOwn(GREYS, c)) return GREYS[c];
  let rgb = null;
  const hex = /^#([\da-f]{3,8})$/.exec(c)?.[1], fn = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(c);
  if (hex && hex.length < 5) rgb = [0, 1, 2].map((k) => parseInt(hex[k] + hex[k], 16));
  else if (hex && hex.length > 5) rgb = [0, 2, 4].map((k) => parseInt(hex.slice(k, k + 2), 16));
  else if (fn) rgb = fn.slice(1, 4).map(Number);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => { v = Math.min(255, v) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const none = (c) => !c || /^(none|transparent)$/i.test(c);
const isDark = (c) => { const l = light(c); return l !== null && l < 0.1; };
const isLight = (c) => { const l = light(c); return l !== null && l > 0.4; };
// Dark ink on nothing would vanish here. With no light panels in the drawing the ink is turned light; with light panels
// (so it was drawn for white paper) it is given its paper; a drawing already made for a dark background is left alone.
function readable(root, w, h) {
  const seen = { darkText: [], plainText: [], darkLine: [], darkHead: [], lightInk: false, panel: false, paper: false };
  const walk = (n, was, hidden) => {
    const a = n.attrs, now = { fill: a.fill ?? was.fill, stroke: a.stroke ?? was.stroke, faint: Math.min(was.faint, +(a['fill-opacity'] ?? 1) || 0, +(a.opacity ?? 1) || 0) };
    const inMarker = hidden === 'marker' || n.tag === 'marker';
    if (inMarker && SOLID.has(n.tag) && !none(now.fill ?? 'black') && isDark(now.fill ?? 'black')) seen.darkHead.push(n);
    if (!hidden && !UNSEEN.has(n.tag)) {
      if (n.tag === 'text' || n.tag === 'tspan') {
        const ink = now.fill ?? 'black';
        if (isDark(ink)) { seen.darkText.push(n); if (now.fill === undefined) seen.plainText.push(n); } else if (isLight(ink)) seen.lightInk = true;
      } else if (DRAWN.has(n.tag)) {
        if (!none(now.stroke)) { if (isDark(now.stroke)) seen.darkLine.push(n); else if (isLight(now.stroke)) seen.lightInk = true; }
        if (SOLID.has(n.tag) && !none(now.fill) && now.faint >= 0.5 && (isLight(now.fill) || light(now.fill) === null)) {
          seen.panel = true;
          const size = (v, full) => (v === '100%' ? full : parseFloat(v) || 0);
          if (n.tag === 'rect' && isLight(now.fill) && size(a.width, w) >= w * 0.9 && size(a.height, h) >= h * 0.9) seen.paper = true;
        }
      }
    }
    const under = hidden || (UNSEEN.has(n.tag) ? n.tag : '');
    for (const k of n.kids) if (typeof k !== 'string') walk(k, now, inMarker ? 'marker' : under);
  };
  walk(root, { fill: undefined, stroke: undefined, faint: 1 }, '');
  if (seen.paper || !(seen.darkText.length || seen.darkLine.length)) return;
  if (!seen.panel) {
    seen.darkText.forEach((n) => { n.attrs.fill = INK; });
    if (!seen.lightInk) { // (else its dark lines are meant to be quiet)
      seen.darkLine.forEach((n) => { n.attrs.stroke = INK; });
      seen.darkHead.forEach((n) => { n.attrs.fill = INK; });
    }
  } else if (!seen.lightInk) {
    const [x, y] = root.attrs.viewBox.split(' ');
    root.kids.unshift({ tag: 'rect', attrs: { x, y, width: String(w), height: String(h), rx: String(Math.round(Math.min(w, h) * 0.03)), fill: PAPER, stroke: 'none' }, kids: [] });
  } else seen.plainText.forEach((n) => { n.attrs.fill = INK; }); // made for the dark, but these were given no colour at all
}

// ---------------------------------------------------------------- writing it out
const write = (n) => {
  const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${escape(v)}"`).join('');
  const inside = n.kids.map((k) => (typeof k === 'string' ? escape(k.replace(/\s+/g, ' ')) : write(k))).join('');
  return inside ? `<${n.tag}${attrs}>${inside}</${n.tag}>` : `<${n.tag}${attrs}/>`;
};
const hasShape = (n) => DRAWN.has(n.tag) || (!UNSEEN.has(n.tag) && n.kids.some((k) => typeof k !== 'string' && hasShape(k)));

// a model's SVG → one that is safe to show, or '' when there is no whole drawing in it
export function cleanSvg(source) {
  const root = read(source);
  if (!root || !root.kids.some((k) => typeof k !== 'string' && hasShape(k))) return '';
  const a = root.attrs;
  let box = String(a.viewBox || '').split(/[\s,]+/).map(Number);
  if (box.length !== 4 || !box.every(Number.isFinite)) box = [0, 0, parseFloat(a.width), parseFloat(a.height)];
  const [x, y, w, h] = box;
  if (!(w > 0 && h > 0 && w < 1e6 && h < 1e6)) return '';
  for (const k of ['id', 'x', 'y', 'transform', 'clip-path', 'opacity']) delete a[k];
  // its size as an image: the page scales it, so only the shape matters, within reason
  const k = Math.min(1, 1600 / Math.max(w, h));
  root.attrs = { color: INK, 'font-family': 'system-ui, sans-serif', ...a, viewBox: `${x} ${y} ${w} ${h}`, width: String(Math.max(1, Math.round(w * k))), height: String(Math.max(1, Math.round(h * k))) };
  readable(root, w, h);
  return write(root).replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
}
export const svgUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
export const svgTitle = (svg) => decode(/<title[^>]*>([^<]*)<\/title>/i.exec(String(svg || ''))?.[1] || '').replace(/\s+/g, ' ').trim().slice(0, 200);

// ---------------------------------------------------------------- drawings inside messages
const BLOCK = /^([ \t]*)(`{3,}|~{3,})[ \t]*svg\b[^\n]*\n([\s\S]*?)(?:\n[ \t]*\2[ \t]*(?![^\n])|(?![\s\S]))/gim;
// a message as words, for a model or a one-line preview: each drawing as what it shows, not its source
export const withoutDrawings = (text) => { text = String(text || ''); return /svg/i.test(text) ? text.replace(BLOCK, (_, pad, fence, body) => { const t = svgTitle(body); return `${pad}[a picture${t ? `: ${t}` : ''}]`; }) : text; };
// the last n characters of a message, never starting half way through a drawing
export function tail(text, n) {
  text = String(text || '');
  if (text.length <= n) return text;
  const at = text.length - n;
  for (const m of text.matchAll(BLOCK)) {
    const end = m.index + m[0].length;
    if (m.index < at && end > at) return text.slice(end).trimStart() || withoutDrawings(m[0]);
  }
  return text.slice(at);
}
// what Claude answered when asked for a picture → the block to put in a chat, or '' when it can't be used
export function drawn(answer) {
  const text = String(answer || '');
  const mermaid = /^[ \t]*```[ \t]*(?:mermaid|mmd)[^\n]*\n([\s\S]*?)\n[ \t]*```/im.exec(text)?.[1].trim();
  if (mermaid && !/<svg[\s>]/i.test(text)) return mermaid.length <= MAX_KEPT ? `\`\`\`mermaid\n${mermaid}\n\`\`\`` : '';
  const svg = cleanSvg(text);
  return svg && svg.length <= MAX_KEPT ? `\`\`\`svg\n${svg}\n\`\`\`` : '';
}
