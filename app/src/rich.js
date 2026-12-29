// Rich chat text for revision: markdown (headings, lists, quotes, tables), LaTeX maths through KaTeX, highlighted
// code blocks with a copy button, Mermaid diagrams, pictures drawn as SVG, coloured text and highlights, and clickable file paths. Used by
// every chat bubble (msgEl) and, through src/markdown.js, by Codex, agent reports and the Settings preview.
// KaTeX and Mermaid are bundled locally in src/vendor (fetch them once with `npm run vendor`) and loaded only when
// a message needs them; if they're missing or a formula doesn't parse, the raw text stays. Code highlighting is
// built in here and needs nothing.
import { bridge } from './bridge.js';
import { findBareMath, repairTex } from './bare-math.js';

const VENDOR = new URL('./vendor/', import.meta.url).href;
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------------------------------------------------------------- lazy loading of the bundled libraries
const loads = {};
function loadScript(src) {
  return (loads[src] ||= new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => fail(new Error('missing ' + src));
    document.head.appendChild(s);
  }));
}
function loadCss(href) {
  if (document.querySelector(`link[href="${href}"]`)) return;
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l);
}
let katexState = 'idle'; // idle | loading | ready | missing
function needKatex() {
  if (katexState !== 'idle') return;
  katexState = 'loading';
  loadCss(VENDOR + 'katex/katex.min.css');
  loadScript(VENDOR + 'katex/katex.min.js')
    .then(() => { katexState = window.katex ? 'ready' : 'missing'; typesetAll(document); })
    .catch(() => { katexState = 'missing'; });
}
let mermaidState = 'idle';
let mermaidSeq = 0;
function needMermaid() {
  if (mermaidState !== 'idle') return;
  mermaidState = 'loading';
  loadScript(VENDOR + 'mermaid/mermaid.min.js')
    .then(() => {
      if (!window.mermaid) { mermaidState = 'missing'; return; }
      window.mermaid.initialize({ startOnLoad: false, theme: 'dark', securityLevel: 'strict', fontFamily: 'inherit' });
      mermaidState = 'ready'; diagramsAll(document);
    })
    .catch(() => { mermaidState = 'missing'; });
}

// ---------------------------------------------------------------- maths
const mathCache = new Map(); // "d|tex" -> html, so re-rendering a chat on every streamed word stays cheap
function typesetOne(el) {
  const tex = el.dataset.tex, display = el.dataset.display === '1';
  const key = (display ? 'd|' : 'i|') + tex;
  let html = mathCache.get(key);
  if (html === undefined) {
    try { html = window.katex.renderToString(tex, { displayMode: display, throwOnError: true, output: 'htmlAndMathml' }); }
    catch { html = null; }
    mathCache.set(key, html);
  }
  el.classList.add('done');
  if (html) el.innerHTML = html; else el.classList.add('math-err'); // a formula KaTeX can't parse keeps its raw text
}
function typesetAll(root) {
  const els = root.querySelectorAll('.math:not(.done)');
  if (!els.length) return;
  if (katexState === 'ready') els.forEach(typesetOne); else needKatex();
}

// $...$ inline maths, but not prices or shell variables: the opening $ isn't followed by a space, the closing $
// isn't preceded by a space or followed by a digit, and it stays on one line. A number alone ($7$, $3.14$) is maths
// too: two prices never pass those rules ("$5 and $10").
const NUMBERS = /^(?:\d+(?:\.\d+)?|\.\d+)(?:,\s?\d+(?:\.\d+)?)*$/;
function findInlineDollar(s, i) {
  if (s[i + 1] === undefined || /\s|\$/.test(s[i + 1])) return -1;
  for (let j = i + 1; j < s.length; j++) {
    const c = s[j];
    if (c === '\n') return -1;
    if (c === '\\') { j++; continue; }
    if (c === '$') {
      if (/\s/.test(s[j - 1]) || /\d/.test(s[j + 1] || '')) return -1;
      const body = s.slice(i + 1, j);
      if (/^[\d.,\s]+$/.test(body) && !NUMBERS.test(body)) return -1; // "$5,$" and similar
      return j;
    }
  }
  return -1;
}
const mathSpan = (tex, display, raw) => `<span class="math${display ? ' display' : ''}" data-display="${display ? 1 : 0}" data-tex="${esc(tex)}">${esc(raw)}</span>`;

// ---------------------------------------------------------------- code highlighting (no library needed)
const words = (s) => new Set(s.split(' '));
const C_KW = 'if else for while do switch case default break continue return goto sizeof typedef struct union enum static const extern volatile register inline restrict';
const LANGS = {
  c: { kw: words(C_KW), ty: words('int char float double long short unsigned signed void bool size_t FILE uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t'), lit: words('NULL true false'), line: '//', block: ['/*', '*/'], pre: true },
  cpp: { kw: words(C_KW + ' class public private protected virtual override final new delete this namespace using template typename try catch throw operator friend explicit constexpr auto nullptr noexcept static_cast dynamic_cast reinterpret_cast const_cast mutable co_await co_return'), ty: words('int char float double long short unsigned signed void bool size_t string vector map set unordered_map unordered_set pair queue stack deque array unique_ptr shared_ptr std cout cin endl'), lit: words('NULL nullptr true false'), line: '//', block: ['/*', '*/'], pre: true },
  java: { kw: words('abstract assert break case catch class continue default do else enum extends final finally for if implements import instanceof interface native new package private protected public return static strictfp super switch synchronized this throw throws transient try volatile while var record yield'), ty: words('int long short byte char float double boolean void String Integer Long Double Boolean Character Object List ArrayList Map HashMap Set HashSet Scanner System'), lit: words('null true false'), line: '//', block: ['/*', '*/'], deco: true },
  javascript: { kw: words('async await break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield interface type implements enum as'), ty: words('Array Object String Number Boolean Promise Map Set Math JSON console window document Date RegExp Error'), lit: words('null undefined true false NaN Infinity'), line: '//', block: ['/*', '*/'], tpl: true },
  python: { kw: words('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case'), ty: words('int float str bool list dict set tuple bytes object type range len print input open enumerate zip map filter sorted sum min max abs isinstance super self cls'), lit: words('None True False'), line: '#', triple: true, deco: true },
  bash: { kw: words('if then else elif fi for while until do done case esac in function return local export source alias unset readonly shift exit break continue select time'), ty: words('echo cd ls cat grep sed awk find mkdir rm cp mv chmod chown sudo git npm node python3 python pip curl tar make printf read test'), lit: words('true false'), line: '#', vars: true },
  json: { kw: words(''), ty: words(''), lit: words('null true false'), line: '', block: null },
};
const ALIAS = { 'c++': 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', h: 'c', js: 'javascript', jsx: 'javascript', ts: 'javascript', typescript: 'javascript', tsx: 'javascript', mjs: 'javascript', node: 'javascript', py: 'python', python3: 'python', sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash', terminal: 'bash' };
const langOf = (l) => { l = (l || '').toLowerCase(); return LANGS[ALIAS[l] || l] ? (ALIAS[l] || l) : null; };

function highlight(code, lang) {
  const L = LANGS[lang];
  if (!L) return esc(code); // pseudocode, text and anything unknown stay plain
  let out = '', i = 0, lineStart = true;
  const n = code.length;
  const tok = (cls, s) => { out += `<span class="hl-${cls}">${esc(s)}</span>`; };
  while (i < n) {
    const c = code[i], rest = code.slice(i, i + 3);
    if (c === '\n') { out += '\n'; i++; lineStart = true; continue; }
    if (/[ \t]/.test(c)) { out += c; i++; continue; }
    // comments
    if (L.line && code.startsWith(L.line, i) && !(lang === 'bash' && i > 0 && !/\s/.test(code[i - 1]))) {
      const e = code.indexOf('\n', i); const end = e < 0 ? n : e; tok('c', code.slice(i, end)); i = end; continue;
    }
    if (L.block && code.startsWith(L.block[0], i)) {
      const e = code.indexOf(L.block[1], i + 2); const end = e < 0 ? n : e + L.block[1].length; tok('c', code.slice(i, end)); i = end; continue;
    }
    // preprocessor / decorators
    if (L.pre && lineStart && c === '#') { const e = code.indexOf('\n', i); const end = e < 0 ? n : e; tok('p', code.slice(i, end)); i = end; continue; }
    if (L.deco && c === '@' && /[A-Za-z_]/.test(code[i + 1] || '')) { let j = i + 1; while (j < n && /[\w.]/.test(code[j])) j++; tok('p', code.slice(i, j)); i = j; lineStart = false; continue; }
    // strings
    if (L.triple && (rest === '"""' || rest === "'''")) {
      const e = code.indexOf(rest, i + 3); const end = e < 0 ? n : e + 3; tok('s', code.slice(i, end)); i = end; lineStart = false; continue;
    }
    if (c === '"' || c === "'" || (L.tpl && c === '`')) {
      // in bash, single quotes have no escapes and strings may span lines; elsewhere a string ends at the line
      const escapes = !(lang === 'bash' && c === "'"), multiline = c === '`' || lang === 'bash';
      let j = i + 1;
      while (j < n && code[j] !== c) {
        if (escapes && code[j] === '\\') { j += 2; continue; }
        if (code[j] === '\n' && !multiline) break;
        j++;
      }
      j = Math.min(code[j] === c ? j + 1 : j, n); tok('s', code.slice(i, j)); i = j; lineStart = false; continue;
    }
    // bash variables
    if (L.vars && c === '$') {
      let j = i + 1;
      if (code[j] === '{') { const e = code.indexOf('}', j); j = e < 0 ? n : e + 1; }
      else if (code[j] === '(') { tok('v', '$('); i += 2; lineStart = false; continue; }
      else while (j < n && /[\w@#?*!$-]/.test(code[j])) { j++; if (!/\w/.test(code[j - 1])) break; }
      tok('v', code.slice(i, j)); i = j; lineStart = false; continue;
    }
    // numbers
    if (/\d/.test(c) || (c === '.' && /\d/.test(code[i + 1] || ''))) {
      if (i > 0 && /[\w$]/.test(code[i - 1])) { out += esc(c); i++; continue; }
      const m = /^(0x[\da-fA-F_]+|0b[01_]+|\d[\d_]*\.?\d*(e[+-]?\d+)?|\.\d+(e[+-]?\d+)?)[uUlLfFnj]*/.exec(code.slice(i));
      const s = m ? m[0] : c; tok('n', s); i += s.length; lineStart = false; continue;
    }
    // words
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1; while (j < n && /[\w]/.test(code[j])) j++;
      const w = code.slice(i, j);
      let k = j; while (k < n && code[k] === ' ') k++;
      if (L.kw.has(w)) tok('k', w);
      else if (L.lit.has(w)) tok('l', w);
      else if (L.ty.has(w)) tok('t', w);
      else if (code[k] === '(' && lang !== 'bash') tok('f', w);
      else if (lang === 'json' && code[k] === ':') tok('a', w);
      else out += esc(w);
      i = j; lineStart = false; continue;
    }
    out += esc(c); i++; lineStart = false;
  }
  return out;
}

const MERMAID = /^(mermaid|mmd)$/i;
function codeBlock(code, lang) {
  const label = (lang || '').trim();
  if (MERMAID.test(label)) {
    return `<div class="mermaid-block" data-src="${esc(code)}"><pre class="mermaid-src"><code>${esc(code)}</code></pre></div>`;
  }
  if (/^svg$/i.test(label)) return `<div class="svg-block" data-src="${esc(code)}"><pre><code>${esc(code)}</code></pre></div>`; // (see "pictures" below)
  const l = langOf(label);
  return `<div class="codeblock"><div class="code-head"><span>${esc(label || 'code')}</span><button type="button" class="code-copy" title="Copy code">Copy</button></div><pre><code${l ? ` class="lang-${l}"` : ''}>${highlight(code, l)}</code></pre></div>`;
}

// ---------------------------------------------------------------- colours and highlights
// {color:red}text{/color}, {color:#ff8800}text{/color}, {bg:yellow}text{/bg} (or {highlight:…}…{/highlight}),
// [red]text[/red], [bg=green]text[/bg] and ==highlighted== text. Only these names or a plain #rgb / #rrggbb hex
// become a colour; anything else stays as the literal text. Runs on already-escaped text, so no HTML gets in.
const COLOURS = new Set(['red', 'orange', 'yellow', 'green', 'teal', 'cyan', 'blue', 'purple', 'pink', 'gray', 'grey', 'accent', 'muted']);
const HEX = /^#(?:[\da-f]{3}|[\da-f]{6})$/i;
function colourAttr(value, bg) {
  const v = value.trim().toLowerCase();
  if (COLOURS.has(v)) return ` class="${bg ? 'mk' : 'tc'}-${v === 'grey' ? 'gray' : v}"`;
  if (HEX.test(v)) return bg ? ` class="mk-custom" style="--mk:${v}"` : ` class="tc-custom" style="color:${v}"`;
  return null;
}
const COLOUR_NAMES = [...COLOURS].join('|');
const COLOUR_RULES = [
  [/\{(color|colour):\s*([#\w]+)\s*\}([\s\S]*?)\{\/\1\}/gi, (m, _, c, t) => colourSpan(m, c, t, false)],
  [/\{(bg|highlight|hl):\s*([#\w]+)\s*\}([\s\S]*?)\{\/\1\}/gi, (m, _, c, t) => colourSpan(m, c, t, true)],
  [/\[(bg|highlight|hl)=([#\w]+)\]([\s\S]*?)\[\/\1\]/gi, (m, _, c, t) => colourSpan(m, c, t, true)],
  [new RegExp(`\\[(${COLOUR_NAMES})\\]([\\s\\S]*?)\\[\\/\\1\\]`, 'gi'), (m, c, t) => colourSpan(m, c, t, false)],
  [/(^|[^=\w])==(?=[^\s=])([^\n]*?[^\s=])==(?![=\w])/g, (_, a, t) => `${a}<mark class="mk-yellow">${t}</mark>`],
];
function colourSpan(whole, c, text, bg) {
  const attr = colourAttr(c, bg);
  if (!attr || !text) return whole;
  return bg ? `<mark${attr}>${text}</mark>` : `<span${attr}>${text}</span>`;
}
function colours(s) {
  if (!/[{[=]/.test(s)) return s;
  // a few passes, so tags of different kinds can nest
  for (let k = 0; k < 4; k++) {
    const before = s;
    for (const [re, fn] of COLOUR_RULES) s = s.replace(re, fn);
    if (s === before) break;
  }
  return s;
}

// ---------------------------------------------------------------- inline markdown
function inline(text) {
  const src = repairTex(text), bare = new Map(findBareMath(src).map((m) => [m.start, m])); // (maths written with no $)
  const keep = [];
  const ph = (html) => `\u0000${keep.push(html) - 1}\u0000`;
  let s = '', i = 0;
  // pass 1: code spans, maths and escapes become placeholders so nothing inside them is touched
  while (i < src.length) {
    const c = src[i], b = bare.get(i);
    if (b) { s += ph(mathSpan(b.tex, false, src.slice(i, b.end))); i = b.end; continue; }
    if (c === '`') {
      let k = i; while (src[k] === '`') k++;
      const ticks = src.slice(i, k), e = src.indexOf(ticks, k);
      if (e > 0) { s += ph(`<code>${esc(src.slice(k, e).replace(/^ (.*) $/, '$1'))}</code>`); i = e + ticks.length; continue; }
      s += ticks; i = k; continue;
    }
    if (c === '\\') {
      const d = src[i + 1];
      if (d === '(' || d === '[') {
        const close = d === '(' ? '\\)' : '\\]', e = src.indexOf(close, i + 2);
        if (e > 0) { s += ph(mathSpan(src.slice(i + 2, e).trim(), d === '[', src.slice(i, e + 2))); i = e + 2; continue; }
      }
      if (d && /[\\`*_{}[\]()#+\-.!$|~<>]/.test(d)) { s += ph(esc(d)); i += 2; continue; }
    }
    if (c === '$') {
      if (src[i + 1] === '$') {
        const e = src.indexOf('$$', i + 2);
        if (e > i + 2) { s += ph(mathSpan(src.slice(i + 2, e).trim(), true, src.slice(i, e + 2))); i = e + 2; continue; }
        s += '$$'; i += 2; continue;
      }
      const e = (i === 0 || !/[\w$]/.test(src[i - 1])) ? findInlineDollar(src, i) : -1;
      if (e > 0) { s += ph(mathSpan(src.slice(i + 1, e), false, src.slice(i, e + 1))); i = e + 1; continue; }
    }
    s += c; i++;
  }
  // pass 2: everything else on escaped text
  s = esc(s)
    .replace(/!?\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, t, u) => ph(`<a class="md-link" href="#" data-href="${u}" title="${u}">${t}</a>`))
    .replace(/(^|[\s(])(https?:\/\/[^\s<)\]]+[^\s<)\].,;:!?'"])/g, (_, a, u) => a + ph(`<a class="md-link" href="#" data-href="${u}" title="${u}">${u}</a>`))
    .replace(/\*\*\*(?=\S)([^*]+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(?=\S)(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w])__(?=\S)(.+?)__(?!\w)/g, '$1<strong>$2</strong>')
    .replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_(?=[^\s_])([^_\n]+?)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(?=\S)(.+?)~~/g, '<del>$1</del>');
  s = colours(s);
  for (let k = 0; k < 3 && s.includes('\u0000'); k++) s = s.replace(/\u0000(\d+)\u0000/g, (_, n) => keep[+n]);
  return s;
}

// ---------------------------------------------------------------- block markdown
const FENCE = /^(\s*)(`{3,}|~{3,})\s*([\w+#.-]*)[^\n]*$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const LIST = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
const cells = (row) => {
  row = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  const out = []; let cur = '', code = false;
  for (let i = 0; i < row.length; i++) {
    const c = row[i];
    if (c === '\\' && row[i + 1] === '|') { cur += '|'; i++; continue; }
    if (c === '`') code = !code;
    if (c === '|' && !code) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  out.push(cur.trim());
  return out;
};

function blocks(lines) {
  let html = '', i = 0, para = [];
  const flush = () => { if (para.length) { html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; } };
  while (i < lines.length) {
    const line = lines[i], t = line.trim();
    let m;
    if (!t) { flush(); i++; continue; }
    // fenced code
    if ((m = FENCE.exec(line))) {
      flush();
      const fence = m[2], ind = m[1].length, body = [];
      i++;
      while (i < lines.length && !(lines[i].trim().startsWith(fence[0].repeat(fence.length)) && /^[`~]+$/.test(lines[i].trim()))) { body.push(lines[i].slice(Math.min(ind, lines[i].search(/\S|$/)))); i++; }
      i++;
      html += codeBlock(body.join('\n'), m[3]);
      continue;
    }
    // display maths on its own lines: $$ ... $$ or \[ ... \]
    if (t.startsWith('$$') || t.startsWith('\\[')) {
      const close = t.startsWith('$$') ? '$$' : '\\]';
      const first = t.slice(2);
      // "$$x$$ and more text" on one line is left to the paragraph's inline pass
      const midLine = first.includes(close) && !first.trimEnd().endsWith(close);
      if (!midLine) {
        const body = [first]; let j = i, ok = first.trimEnd().endsWith(close) && first.trim().length >= close.length;
        if (ok) body[0] = first.trimEnd().slice(0, -close.length);
        while (!ok && ++j < lines.length) {
          const l = lines[j];
          if (l.trimEnd().endsWith(close)) { body.push(l.trimEnd().slice(0, -close.length)); ok = true; } else body.push(l);
        }
        if (ok && !/^\s*$/.test(body.join(''))) {
          flush();
          const tex = repairTex(body.join('\n')).trim();
          html += `<div class="math-block">${mathSpan(tex, true, lines.slice(i, j + 1).join('\n'))}</div>`;
          i = j + 1; continue;
        }
      }
    }
    // headings, rules, quotes
    if ((m = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(t))) { flush(); html += `<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`; i++; continue; }
    if (/^([-*_])(\s*\1){2,}$/.test(t)) { flush(); html += '<hr>'; i++; continue; }
    if (t.startsWith('>')) {
      flush(); const q = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) q.push(lines[i++].trim().replace(/^>\s?/, ''));
      html += `<blockquote>${blocks(q)}</blockquote>`; continue;
    }
    // tables
    if (t.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes('|') && lines[i + 1].includes('-')) {
      flush();
      const head = cells(line), al = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : ''));
      const td = (tag, c, k) => `<${tag}${al[k] ? ` style="text-align:${al[k]}"` : ''}>${inline(c)}</${tag}>`;
      let tb = `<thead><tr>${head.map((c, k) => td('th', c, k)).join('')}</tr></thead><tbody>`;
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const r = cells(lines[i]); tb += `<tr>${head.map((_, k) => td('td', r[k] ?? '', k)).join('')}</tr>`; i++;
      }
      html += `<div class="table-wrap"><table>${tb}</tbody></table></div>`; continue;
    }
    // lists (nested by indentation)
    if ((m = LIST.exec(line))) {
      flush();
      const base = m[1].length, ordered = /\d/.test(m[2]);
      const items = [];
      while (i < lines.length) {
        const l = lines[i], lm = LIST.exec(l);
        if (lm && lm[1].length === base && /\d/.test(lm[2]) === ordered) { items.push({ start: parseInt(lm[2], 10), body: [lm[3]], gap: false }); i++; continue; }
        if (!l.trim()) {
          // a blank line continues the list only if the next line is still part of it
          const nx = lines[i + 1];
          if (nx !== undefined && (nx.search(/\S/) > base || (LIST.exec(nx)?.[1].length === base))) { items[items.length - 1].body.push(''); items[items.length - 1].gap = true; i++; continue; }
          break;
        }
        if (l.search(/\S/) > base || (!LIST.exec(l) && items.length && !FENCE.test(l) && l.search(/\S/) >= base && !/^\s*(#|>|\|)/.test(l))) {
          const ind = Math.min(l.search(/\S/), base + (ordered ? 3 : 2));
          items[items.length - 1].body.push(l.slice(ind)); i++; continue;
        }
        break;
      }
      const tag = ordered ? 'ol' : 'ul';
      const startAttr = ordered && items[0].start !== 1 ? ` start="${items[0].start}"` : '';
      html += `<${tag}${startAttr}>` + items.map((it) => {
        const inner = blocks(it.body);
        const tight = !it.gap && /^<p>(?:(?!<p>).)*<\/p>/s.test(inner) ? inner.replace(/^<p>((?:(?!<p>).)*?)<\/p>/s, '$1') : inner;
        return `<li>${tight}</li>`;
      }).join('') + `</${tag}>`;
      continue;
    }
    para.push(line.replace(/^\s+/, ''));
    i++;
  }
  flush();
  return html;
}

export function markdown(text) { return blocks(String(text || '').replace(/\r\n?/g, '\n').split('\n')); }

// ---------------------------------------------------------------- DOM passes: paths, maths, diagrams
// file paths like ~/Revision/visuals/cells.html, /Users/me/notes.md or Revision/visuals/cells.html
const PATH = /(^|[\s("'“‘`[])((?:~|\.{1,2})?\/?(?:[\w@.+-]+\/)+[\w@.+-]*\.[A-Za-z][\w]{0,7}|~\/[\w@.+\-/]+|\/(?:Users|Volumes|Applications|tmp|private|opt|etc)\/[\w@.+\-/]*)(?=$|[\s)"'”’`.,;:!?\]])/g;
const looksLikePath = (p) => !/^https?:/.test(p) && !/^\/\//.test(p) && p.length > 3 && (p.includes('/') && (/^[~/.]/.test(p) || /\.[A-Za-z]\w{0,7}$/.test(p)));
function linkPaths(root) {
  // inline code that is a path becomes clickable as it is
  root.querySelectorAll('code').forEach((c) => {
    if (c.closest('pre') || c.closest('.fpath')) return;
    const t = c.textContent.trim();
    if (!/\s/.test(t) && looksLikePath(t)) { c.classList.add('fpath'); c.dataset.path = t; c.title = 'Open ' + t; }
  });
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest('pre, code, a, .math, .katex, .mermaid-block, .fpath, .from-tag') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach((node) => {
    const s = node.nodeValue; if (!s.includes('/')) return;
    PATH.lastIndex = 0; let m, last = 0; const frag = document.createDocumentFragment(); let hit = false;
    while ((m = PATH.exec(s))) {
      const p = m[2].replace(/[.,;:]+$/, ''); if (!looksLikePath(p)) continue;
      const at = m.index + m[1].length;
      frag.append(s.slice(last, at));
      const a = document.createElement('a'); a.className = 'fpath'; a.href = '#'; a.dataset.path = p; a.title = 'Open ' + p; a.textContent = p;
      frag.append(a); last = at + p.length; hit = true;
    }
    if (!hit) return;
    frag.append(s.slice(last));
    node.replaceWith(frag);
  });
}

const svgCache = new Map();
function diagramOne(el) {
  const src = el.dataset.src;
  el.classList.add('done');
  const show = (svg) => { if (!svg) return; el.innerHTML = svg; el.classList.add('drawn'); };
  if (svgCache.has(src)) return show(svgCache.get(src));
  window.mermaid.render('orbit-mmd-' + (++mermaidSeq), src)
    .then(({ svg }) => { svgCache.set(src, svg); show(svg); })
    .catch(() => { svgCache.set(src, null); el.classList.add('mermaid-err'); document.querySelectorAll('[id^="dorbit-mmd-"]').forEach((x) => x.remove()); });
}
function diagramsAll(root) {
  const els = root.querySelectorAll('.mermaid-block:not(.done):not(.waiting)');
  if (!els.length) return;
  if (mermaidState === 'ready') els.forEach(diagramOne); else needMermaid();
}

// ---------------------------------------------------------------- pictures
// A ```svg block is a picture a model drew, so it is never trusted: src/drawing.js rebuilds it from a short list of
// shapes, and it is shown as an <img>, where nothing in an SVG can run or load anything. One that can't be used stays as
// its source. (Loaded on its own, so a phone whose Mac hasn't got the file yet still shows its chats.)
let drawing = null;
const drawingReady = import('./drawing.js').then((m) => { drawing = m; }).catch(() => {});
const drawnCache = new Map(); // source -> { url, title } or null
function pictureOne(el) {
  const src = el.dataset.src;
  if (!drawing || el.classList.contains('done')) return;
  el.classList.add('done');
  if (!drawnCache.has(src)) {
    if (drawnCache.size > 80) drawnCache.clear();
    const svg = drawing.cleanSvg(src);
    drawnCache.set(src, svg ? { url: drawing.svgUrl(svg), title: drawing.svgTitle(svg) } : null);
  }
  const p = drawnCache.get(src);
  if (!p) return;
  const source = [...el.childNodes], img = document.createElement('img');
  img.alt = p.title || 'Picture'; img.draggable = false;
  img.onerror = () => { drawnCache.set(src, null); el.classList.remove('drawn'); el.replaceChildren(...source); };
  img.src = p.url;
  el.classList.add('drawn');
  el.replaceChildren(img);
}
function picturesAll(root) {
  const els = [...root.querySelectorAll('.svg-block:not(.done):not(.waiting)')];
  if (!els.length) return;
  if (drawing) els.forEach(pictureOne); else drawingReady.then(() => els.forEach(pictureOne));
}

// ---------------------------------------------------------------- public
// Fill a bubble with rich content from markdown text. `done` false while streaming: diagrams wait for the end.
export function renderRich(el, text, { done = true, paths = true } = {}) {
  el.classList.add('rich');
  el.innerHTML = markdown(text);
  finish(el, done, paths);
  return el;
}
// The same, appended to what `el` already holds (src/markdown.js's renderMarkdown, for the other panels).
export function appendRich(el, text, { done = true, paths = true } = {}) {
  el.classList.add('rich');
  const box = document.createElement('div');
  box.innerHTML = markdown(text);
  finish(box, done, paths);
  el.append(...box.childNodes);
  return el;
}
// One line of text with maths, bold and the rest, for places that aren't a chat bubble (Board and phone cards).
export function renderLine(el, text) {
  const t = String(text ?? '');
  if (!/[$\\\f\t\r\x08]/.test(t)) { el.textContent = t; return el; }
  el.classList.add('md');
  el.innerHTML = inline(t);
  typesetAll(el);
  return el;
}
function finish(el, done, paths = true) {
  if (paths) linkPaths(el);
  typesetAll(el);
  // while a reply streams the diagram source shows as code (a picture's just says Drawing…); it's drawn once the reply is complete
  el.querySelectorAll('.mermaid-block, .svg-block').forEach((b) => b.classList.toggle('waiting', !done));
  if (done) { diagramsAll(el); picturesAll(el); }
}

// ---------------------------------------------------------------- clicks (copy, links, paths), installed once
// what a click must not open directly: apps (and anything inside one), scripts, Automator workflows, installers
const RUNS = /\.(app|command|sh|tool|scpt|terminal|workflow|pkg|dmg)(\/|$)/i;
function resolvePath(p, from) {
  if (/^[~/]/.test(p)) return p;
  const base = (from.closest('[data-base]')?.dataset.base || '~').replace(/\/+$/, '');
  return base + '/' + p.replace(/^\.\//, '');
}
document.addEventListener('click', (e) => {
  const copy = e.target.closest('.code-copy');
  if (copy) {
    e.preventDefault();
    const code = copy.closest('.codeblock')?.querySelector('pre code')?.textContent || '';
    navigator.clipboard.writeText(code).then(() => {
      copy.textContent = 'Copied'; copy.classList.add('ok');
      setTimeout(() => { copy.textContent = 'Copy'; copy.classList.remove('ok'); }, 1400);
    }).catch(() => {});
    return;
  }
  const a = e.target.closest('.rich a.md-link, .rich .fpath');
  if (!a) return;
  e.preventDefault();
  const href = a.dataset.href || a.dataset.path;
  if (!href) return;
  // web pages and mail open as they are; any other scheme (javascript:, ssh:, an app's own URL) never opens
  if (/^(https?|mailto):/i.test(href)) return bridge.openExternal(href);
  if (/^[a-z][\w+.-]*:/i.test(href) && !/^file:/i.test(href)) return;
  let path;
  try { path = resolvePath(decodeURI(href.replace(/^file:\/\//i, '')), a); } catch { return; }
  // a reply's link text can say anything, so one click must never run something: programs, scripts and installers
  // are shown in Finder instead of opened (anything else opens in its usual app, as a double-click in Finder would)
  if (RUNS.test(path)) {
    bridge.showInFinder?.(path);
    document.dispatchEvent(new CustomEvent('orbit:toast', { detail: { text: `Not opened: ${path.split('/').filter(Boolean).pop()} is a program or script, so it is shown in Finder instead. Open it there if you trust it.`, title: 'Link', ttl: 6000 } }));
    return;
  }
  bridge.openPath(path);
});
