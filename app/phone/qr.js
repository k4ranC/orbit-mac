// A small QR code maker for the pairing address: byte mode, error correction M, versions 1 to 6 (up to 106 bytes).
// The address is always shown as text beside it too.

// per version: data codewords in each block, error-correction codewords per block, alignment pattern centre
const VERSIONS = [null,
  { blocks: [16], ec: 10, align: 0 }, { blocks: [28], ec: 16, align: 18 }, { blocks: [44], ec: 26, align: 22 },
  { blocks: [32, 32], ec: 18, align: 26 }, { blocks: [43, 43], ec: 24, align: 30 }, { blocks: [27, 27, 27, 27], ec: 16, align: 34 }];

// ---------------------------------------------------------------- Reed-Solomon over GF(256)
const EXP = new Array(512), LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = x & 128 ? (x << 1) ^ 0x11d : x << 1; }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function errorCodewords(data, n) {
  let gen = [1]; // the generator polynomial, highest power first
  for (let i = 0; i < n; i++) {
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((g, k) => { next[k] ^= g; next[k + 1] ^= mul(g, EXP[i]); });
    gen = next;
  }
  const rest = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = rest[i];
    if (f) gen.forEach((g, k) => { rest[i + k] ^= mul(g, f); });
  }
  return rest.slice(data.length);
}

// ---------------------------------------------------------------- the codewords, in the order they are drawn
function codewords(bytes, version) {
  const { blocks, ec } = VERSIONS[version], size = blocks.reduce((a, b) => a + b, 0);
  const bits = [];
  const put = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  put(4, 4); put(bytes.length, 8);
  bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, size * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < size; pad ^= 0xec ^ 0x11) data.push(pad);
  const parts = [];
  let at = 0;
  for (const n of blocks) { const d = data.slice(at, at + n); at += n; parts.push({ d, e: errorCodewords(d, ec) }); }
  const out = [];
  for (let i = 0; i < Math.max(...blocks); i++) for (const p of parts) if (i < p.d.length) out.push(p.d[i]);
  for (let i = 0; i < ec; i++) for (const p of parts) out.push(p.e[i]);
  return out;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];
// the 15 bits that say "correction M, this mask" (M is 00)
function formatBits(mask) {
  let rem = mask;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
  return ((mask << 10) | rem) ^ 0x5412;
}

function draw(words, version, mask) {
  const size = 17 + version * 4;
  const on = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, v) => { if (x >= 0 && y >= 0 && x < size && y < size) { on[y][x] = !!v; fixed[y][x] = true; } };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }
  }
  const a = VERSIONS[version].align;
  if (a) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(a + dx, a + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  // the format bits, twice
  const f = formatBits(mask), bit = (i) => (f >> i) & 1;
  for (let i = 0; i < 6; i++) set(8, i, bit(i));
  set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, 1);
  // the data, zigzagging up and down in pairs of columns
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - v : v;
      if (fixed[y][x]) continue;
      const b = i < words.length * 8 ? (words[i >> 3] >> (7 - (i & 7))) & 1 : 0;
      on[y][x] = !!b !== MASKS[mask](x, y);
      i++;
    }
  }
  return on;
}

// how hard a pattern would be to read: long runs, solid squares, finder look-alikes, too dark or too light
function penalty(m) {
  const n = m.length, lines = [...m, ...m.map((_, x) => m.map((row) => row[x]))];
  let score = 0, dark = 0;
  for (const line of lines) {
    const s = line.map((v) => (v ? '1' : '0')).join('');
    for (const run of s.match(/0{5,}|1{5,}/g) || []) score += run.length - 2;
    for (let i = 0; i + 11 <= n; i++) { const w = s.slice(i, i + 11); if (w === '10111010000' || w === '00001011101') score += 40; }
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (m[y][x]) dark++;
    if (x + 1 < n && y + 1 < n && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) score += 3;
  }
  return score + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}

// → rows of true (dark) and false, or null when the text is too long
function matrix(text) {
  const bytes = [...Buffer.from(String(text), 'utf8')];
  const version = VERSIONS.findIndex((v) => v && bytes.length + 2 <= v.blocks.reduce((a, b) => a + b, 0));
  if (version < 1) return null;
  const words = codewords(bytes, version);
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const m = draw(words, version, mask), score = penalty(m);
    if (!best || score < best.score) best = { m, score };
  }
  return best.m;
}

// a black-on-white SVG with the quiet border scanners need
function svg(text) {
  const m = matrix(text);
  if (!m) return '';
  const n = m.length + 8;
  const d = m.flatMap((row, y) => row.map((v, x) => (v ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="QR code"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path fill="#05070f" d="${d}"/></svg>`;
}

module.exports = { matrix, svg, errorCodewords, formatBits, codewords, MASKS, VERSIONS };
