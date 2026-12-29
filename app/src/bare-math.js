// A safety net for maths written without $ (src/rich.js): a model sometimes writes "Loss = -\ln(0.75) \approx 0.288"
// bare, above all a live voice writing a card. Only a run of text holding a LaTeX command from the list below is
// taken as maths; code, existing maths, links, file paths and ordinary words are left alone. Pure, so
// tests/bare-math.test.mjs can run it.

const words = (s) => new Set(s.split(' '));
// commands that mean something on their own
const SYMBOLS = words(`ln log exp sin cos tan tanh max min arg argmax argmin lim approx neq leq geq le ge equiv propto sim times cdot div pm mp ast circ
  sum prod int partial nabla infty alpha beta gamma delta epsilon varepsilon zeta eta theta lambda mu nu xi pi rho sigma tau phi varphi chi psi omega
  Gamma Delta Theta Lambda Sigma Phi Psi Omega to rightarrow leftarrow Rightarrow Leftarrow implies iff mapsto in notin subset subseteq cup cap
  forall exists ldots cdots dots mid lfloor rfloor lceil rceil langle rangle top ell`.split(/\s+/).join(' '));
// commands that are only maths when given their {…}
const WITH_ARGS = words('frac dfrac tfrac sqrt hat bar vec tilde dot text textbf mathbf mathbb mathcal mathrm operatorname boldsymbol overline underline binom');
// these only shape the maths around them
const SHAPING = words('left right big Big bigg Bigg quad qquad');
const known = (w) => SYMBOLS.has(w) || WITH_ARGS.has(w) || SHAPING.has(w);

// A model that under-escapes a tool call's JSON turns \frac into a form feed + "rac", \times into a tab + "imes".
export const repairTex = (s) => String(s)
  .replace(/\f(?=rac(?![a-z])|orall(?![a-z]))/g, '\\f')
  .replace(/\x08(?=(?:eta|ar|inom|oldsymbol)(?![a-z]))/g, '\\b')
  .replace(/\t(?=(?:imes|heta|au|ext(?=\{)|extbf(?=\{)|ilde(?=\{))(?![a-z]))/g, '\\t')
  .replace(/\r(?=(?:ho|ightarrow|angle|ight(?=[)\]|.]))(?![a-z]))/g, '\\r');

// what is never looked into: code spans, maths that has its delimiters, link targets and web addresses
const PROTECTED = /(`+)[\s\S]*?\1|\$\$[\s\S]*?\$\$|\$(?!\s)(?:\\.|[^$\\\n])*\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\]\([^)\n]*\)|https?:\/\/\S+/g;

// the closing brace that matches the one at i, or -1
function braceEnd(s, i) {
  for (let j = i, depth = 0; j < s.length; j++) {
    if (s[j] === '\\') j++;
    else if (s[j] === '{') depth++;
    else if (s[j] === '}' && !--depth) return j;
  }
  return -1;
}

// → [{ t: 'space'|'cmd'|'atom'|'word'|'other', start, end }]
function tokens(s) {
  const out = [];
  const re = /(\s+)|(\\{1,2})([A-Za-z]+)|(\d+(?:\.\d+)?)|([A-Za-z]+)|(\\[,;:!{}%|])|([=+\-*/<>|^_()[\]'·×÷≈≤≥≠±−%])|([\s\S])/y;
  for (let m; re.lastIndex < s.length;) {
    const start = re.lastIndex;
    if (s[start] === '{') {
      const e = braceEnd(s, start);
      if (e > 0) { out.push({ t: 'atom', start, end: e + 1, brace: true }); re.lastIndex = e + 1; continue; }
    }
    m = re.exec(s);
    const t = { start, end: re.lastIndex, t: 'atom' };
    if (m[1]) t.t = 'space';
    else if (m[3]) { t.t = known(m[3]) ? 'cmd' : 'other'; t.name = m[3]; }
    else if (m[5]) t.t = m[5].length === 1 || /^d[a-zA-Z]$/.test(m[5]) && !/^(do)$/i.test(m[5]) || /[_^]/.test(s[t.end] || '') ? 'atom' : 'word';
    else if (m[8]) t.t = 'other';
    out.push(t);
  }
  return out;
}

const RELATION = /^(=|≈|≤|≥|≠|<|>|\\{1,2}(approx|neq|leq|geq|le|ge|equiv|propto|sim))$/;

// → [{ start, end, tex }]: the stretches of `src` that are LaTeX with no delimiters round it
export function findBareMath(src) {
  if (!src.includes('\\')) return [];
  const masked = src.replace(PROTECTED, (m) => '\u0001'.repeat(m.length));
  // a word holding a backslash that isn't a command we know is a Windows path, a regex or an escape: not maths
  const s = masked.replace(/\S+/g, (w) => ([...w.matchAll(/\\+([A-Za-z]+)/g)].some((m) => !known(m[1])) || /(^|[^A-Za-z])[A-Za-z]:\\|\/[\w.-]+\//.test(w) ? '\u0001'.repeat(w.length) : w));
  const toks = tokens(s), found = [];
  const text = (t) => s.slice(t.start, t.end);
  const isMath = (t) => t && (t.t === 'cmd' || t.t === 'atom' || t.t === 'space' && !text(t).includes('\n'));
  for (let i = 0; i < toks.length; i++) {
    if (!isMath(toks[i])) continue;
    let a = i, b = i;
    while (isMath(toks[b + 1])) b++;
    i = b;
    // trim what belongs to the sentence round it
    // step: which way the rest of the run lies. "a \sigma function" has an article; in "a = \alpha" it is a variable
    const spare = (k, step) => {
      const t = toks[k];
      if (t.t === 'space') return true;
      const beyond = toks[k + 2 * step];
      return /^[aAI]$/.test(text(t)) && toks[k + step]?.t === 'space' && !(beyond && /^([=+\-*/<>≈≤≥≠]|\\{1,2}(approx|neq|leq|geq|le|ge|equiv|propto|sim|times|cdot))$/.test(text(beyond)));
    };
    while (a <= b && (spare(a, 1) || /^[)\]\-]$/.test(text(toks[a])) && toks[a + 1]?.t === 'space')) a++;
    while (b >= a && (spare(b, -1) || /^[(\[\-]$/.test(text(toks[b])))) b--;
    const cmds = toks.slice(a, b + 1).filter((t) => t.t === 'cmd');
    const real = cmds.some((t) => SYMBOLS.has(t.name) || WITH_ARGS.has(t.name) && toks[toks.indexOf(t) + 1]?.brace);
    if (!real) continue;
    let start = toks[a].start, label = '';
    // "Loss = …": the word being defined belongs to the formula
    if (RELATION.test(text(toks[a])) && toks[a - 1]?.t === 'space' && toks[a - 2]?.t === 'word') { label = `\\text{${text(toks[a - 2])}} `; start = toks[a - 2].start; }
    let end = toks[b].end;
    // brackets that don't match belong to the sentence
    const count = (c) => src.slice(start, end).split(c).length - 1;
    while (src[end - 1] === ')' && count(')') > count('(')) end--;
    while (src[start] === '(' && count('(') > count(')')) start++;
    const body = src.slice(label ? toks[a].start : start, end).trim();
    const tex = label + body.replace(/\\\\(?=[A-Za-z])/g, '\\').replace(/(?<!\\)%/g, '\\%').replace(/≈/g, '\\approx ');
    found.push({ start, end, tex });
  }
  return found;
}
