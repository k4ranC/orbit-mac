// Which Gemini key a request uses. The free key (keychain gemini.apiKey) always goes first. The optional paid one
// (gemini.paidKey, from a Google project of its own with billing on) is used only while the free one is out of quota or
// rate limited, for as long as Google says, and only while this month's estimated spend is under the limit in Settings.
// Everything that asks Gemini comes through here: spoken announcements (gemini-tts.js), the live voice (lyra.js) and
// the film's voices (scripts/demo-video/speech.mjs). With no paid key saved, nothing here changes anything.
// The keys stay in the keychain; the record beside Orbit's other data has only times and amounts.
const fs = require('fs');
const path = require('path');
const keychain = require('./keychain');
const data = require('./data');
const prices = require('./gemini-prices');

// The film is made by a separate process, so it keeps its own record and neither can overwrite the other's.
const FILES = { orbit: 'gemini-paid', film: 'gemini-paid-film' };
let mine = 'orbit';
const as = (who) => { mine = who; };

const seen = new Set(); // keys met so far, so they can be taken out of any message
const scrub = (s) => { s = String(s || ''); for (const k of seen) s = s.split(k).join('•••'); return s; };

const month = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const money = (n) => (n > 0 && n < 0.01 ? 'under $0.01' : `$${n.toFixed(2)}`);
const clock = (t) => new Date(t).toLocaleString('en-GB', { ...(new Date(t).toDateString() === new Date().toDateString() ? {} : { weekday: 'short' }), hour: '2-digit', minute: '2-digit' });

// ---------------------------------------------------------------- the record: { free: { model: until }, months }
// (a damaged record throws, which stops paid use: forgetting what was spent would undo the limit)
function read(who) {
  let text;
  try { text = fs.readFileSync(path.join(data.dir(), `${FILES[who]}.json`), 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { free: {}, months: {} };
    throw e;
  }
  const r = JSON.parse(text);
  if (!r || typeof r !== 'object') throw new Error('Damaged record');
  return { free: r.free || {}, months: r.months || {} };
}
function change(fn, who = mine) {
  const r = read(who);
  fn(r);
  r.months = Object.fromEntries(Object.entries(r.months).sort().slice(-14));
  data.save(FILES[who], r);
}
// this month's estimate: { total, by: { live, speech, film } }
function spent() {
  const by = {};
  let total = 0;
  for (const who of Object.keys(FILES)) {
    for (const [area, usd] of Object.entries(read(who).months[month()] || {})) { by[area] = (by[area] || 0) + usd; total += usd; }
  }
  return { total, by };
}
function add(area, usd, m = month()) {
  change((r) => { const x = (r.months[m] ||= {}); x[area] = Math.max(0, (x[area] || 0) + usd); });
}
function limit() { const n = Number(data.prefs().geminiPaidLimit); return n > 0 ? n : 0; }

// ---------------------------------------------------------------- when Google says to come back
function midnightPacific(now = Date.now()) { // the daily allowance starts again then
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(now).map((x) => [x.type, +x.value]));
  return now + (86400 - p.hour * 3600 - p.minute * 60 - p.second) * 1000;
}
// from a Retry-After header, or the time in an error's text ("retryDelay": "34s", "retry in 1h2m3.5s"); with neither,
// the next daily reset for a daily limit, else a quarter of an hour
function retryAt(text = '', header = null, now = Date.now()) {
  let ms = 0;
  if (header) ms = /^\d+(\.\d+)?$/.test(header) ? +header * 1000 : Date.parse(header) - now;
  if (!(ms > 0)) {
    const delay = /"?retry_?Delay"?\s*[:=]\s*"?(\d+(?:\.\d+)?)s/i.exec(text);
    const words = /retry (?:in|after) (?:(\d+)h)?\s*(?:(\d+)m(?!s))?\s*(?:(\d+(?:\.\d+)?)\s*s)?/i.exec(text);
    if (delay) ms = +delay[1] * 1000;
    else if (words) ms = ((+words[1] || 0) * 3600 + (+words[2] || 0) * 60 + (+words[3] || 0)) * 1000;
  }
  if (ms > 0) return now + Math.min(Math.max(ms, 1000), 25 * 3600e3);
  return /per.?day|daily/i.test(text) ? midnightPacific(now) : now + 15 * 60e3;
}

// ---------------------------------------------------------------- choosing
let paidRest = 0, paidWhy = ''; // the paid key itself was refused or limited
// Google's limits are per model, so each model has its own time
function freeUntil(model) {
  let t = 0;
  for (const who of Object.keys(FILES)) { try { t = Math.max(t, read(who).free[model] || 0); } catch {} }
  return t;
}
const freeReady = (model) => Date.now() >= freeUntil(model);
function freeOut(model, until) {
  try { change((r) => { r.free[model] = until; }); } catch (e) { console.warn('[orbit] Gemini record:', e.message); }
}

async function paidKey() { // null too when it is only the free key again: that would share its limits
  const free = await keychain.get('gemini.apiKey'), paid = await keychain.get('gemini.paidKey');
  for (const k of [free, paid]) if (k) seen.add(k);
  return free && paid && paid !== free ? paid : null;
}
// may the paid key be used now for something costing about `need`? → '' or why not
function paidNo(model, need = 0) {
  if (!prices.priceOf(model)) return `Orbit has no price for ${model}, so it stays on the free key`;
  if (Date.now() < paidRest) return paidWhy;
  try {
    const { total } = spent();
    return total >= limit() || total + need > limit() ? `This month's limit for the paid Gemini key (${money(limit())}) is reached` : '';
  } catch { return "Orbit can't read its record of paid Gemini spending, so the paid key is off"; }
}
// → { key, tier: 'free' | 'paid', fallback: whether a paid key is saved }, or { none } (no free key), or { why }
async function pick(model, need = 0) {
  const paid = await paidKey(), free = await keychain.get('gemini.apiKey');
  if (!free) return { none: true };
  if (!paid || freeReady(model)) return { key: free, tier: 'free', fallback: !!paid };
  const why = paidNo(model, need);
  return why ? { why } : { key: paid, tier: 'paid', fallback: true };
}

// said once for each time the free key runs out, and once a month when the limit is reached
let onUse = () => {}, toldUntil = 0, toldFull = '';
function tell(model) {
  if (Date.now() < toldUntil) return;
  toldUntil = freeUntil(model);
  onUse(`Gemini's free allowance is used up, so speech is on your paid key until ${clock(toldUntil)}. Estimated so far this month: ${money(spent().total)} of ${money(limit())}.`);
}
function tellFull(model) {
  if (toldFull === month() || !/limit for the paid/.test(paidNo(model, 0.005))) return;
  toldFull = month();
  onUse(`The paid Gemini key has reached its monthly limit (${money(limit())}, by Orbit's estimate), so Orbit has stopped using it. The free voices carry on.`);
}

// One web request to Gemini: on the free key, then on the paid one only if Google answers 429 (or did so earlier).
// attempt(key) → a fetch Response. need: about what it would cost on the paid key.
// → { r, body, tier, handled, settle }: body is the text of a failed answer; handled: how long to wait is remembered
// here; settle(usd) puts the real estimate in place of `need`.
async function request({ model, need, area, attempt }) {
  const k = await pick(model, need), settle = () => {};
  if (k.none) throw new Error('No Gemini API key');
  if (k.why) throw Object.assign(new Error(k.why), { limited: true });
  let key = k.key;
  if (k.tier === 'free') {
    const r = await attempt(key);
    if (r.ok) return { r, tier: 'free', settle };
    const body = await r.text().catch(() => '');
    if (r.status !== 429 || !k.fallback) return { r, body, tier: 'free', settle };
    freeOut(model, retryAt(body, r.headers.get('retry-after')));
    key = await paidKey();
    if (!key || paidNo(model, need)) { tellFull(model); return { r, body, tier: 'free', handled: true, settle }; }
  }
  // counted before it is sent, so nothing slips past the limit; put right by settle, taken back if it wasn't served
  const m = month();
  add(area, need, m);
  let r;
  try { r = await attempt(key); } catch (e) {
    if (!/Abort|Timeout/.test(e?.name || '')) add(area, -need, m); // (one given up on may still be charged for)
    throw e;
  }
  if (r.ok) {
    tell(model);
    return { r, tier: 'paid', settle: (usd) => { add(area, usd - need, m); tellFull(model); } };
  }
  add(area, -need, m);
  const body = await r.text().catch(() => '');
  paidRefused(r.status, body, r.headers.get('retry-after'));
  return { r, body, tier: 'paid', handled: true, settle };
}
// Google turned the paid key down: leave it alone for a while
function paidRefused(status, text = '', header = null) {
  const [until, why] = status === 429 ? [retryAt(text, header), 'Google is limiting the paid Gemini key for now too']
    : status === 402 ? [Date.now() + 3600e3, 'The paid Gemini key has no credit left']
      : status >= 400 && status < 500 ? [Date.now() + 3600e3, 'Google refused the paid Gemini key: check it in Settings → Voice']
        : [Date.now() + 2 * 60e3, 'The paid Gemini key had a problem at Google'];
  paidRest = Math.max(paidRest, until); paidWhy = why;
}

// a key or the limit was changed in Settings: whatever was known about the old one no longer holds
function changed(which) {
  paidRest = 0; toldUntil = 0; toldFull = '';
  if (which !== 'gemini.apiKey') return;
  for (const who of Object.keys(FILES)) { try { if (Object.keys(read(who).free).length) change((r) => { r.free = {}; }, who); } catch {} }
}

// for Settings and the Usage page (never a key)
async function status(liveOnPaid = false) {
  const out = { saved: !!(await paidKey()), limit: limit(), checked: prices.CHECKED, spent: null, by: {}, state: 'none', until: 0, why: '' };
  try { const s = spent(); out.spent = s.total; out.by = s.by; } catch {}
  if (!out.saved) return out;
  for (const who of Object.keys(FILES)) { try { for (const t of Object.values(read(who).free)) if (t > Date.now()) out.until = Math.max(out.until, t); } catch {} }
  out.why = paidNo('gemini-live-1');
  out.state = liveOnPaid ? 'using' : out.why ? 'stopped' : out.until ? 'standing-in' : 'ready';
  return out;
}

module.exports = { as, pick, request, paidKey, paidNo, freeUntil, freeReady, freeOut, paidRefused, retryAt, midnightPacific, add, spent, limit, month, money, scrub, changed, status, tellFull, onUse: (f) => { onUse = f; }, unblock: () => { paidRest = 0; } };
