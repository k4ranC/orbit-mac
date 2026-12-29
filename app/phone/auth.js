// Pairing and devices. A phone is let in once with a code shown on the Mac, and then has its own long random token.
// The Mac keeps only a SHA-256 of each token, so the file is no use to anyone who reads it.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const CODE_LIFE = 10 * 60e3;  // a code works for ten minutes, once
const CODE_TRIES = 5;         // wrong guesses before it is thrown away
const WINDOW = 10 * 60e3;     // failed attempts are counted over this long…
const PER_ADDRESS = 10;       // …per address…
const OVERALL = 30;           // …and altogether, whatever addresses they come from
const MAX_DEVICES = 12;
const SEEN_EVERY = 5 * 60e3;  // how often "last used" is written to disk

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const same = (a, b) => { const x = Buffer.from(sha(a)), y = Buffer.from(sha(b)); return crypto.timingSafeEqual(x, y); };
const label = (s) => String(s || '').replace(/[^\p{L}\p{N} .,'’()+-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Phone';

function createAuth({ file, now = Date.now } = {}) {
  let state = { on: true, https: true, awake: false, devices: [] };
  let pairing = null;   // { code, until, tries }
  let fails = [];       // { key, at }
  let trouble = '';

  // A file that can't be read lets nobody in and turns the server off, rather than guessing.
  if (file && fs.existsSync(file)) {
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!d || !Array.isArray(d.devices)) throw new Error('not a list');
      state = { on: d.on !== false, https: d.https !== false, awake: d.awake === true, devices: d.devices.filter((x) => x && typeof x.id === 'string' && /^[a-f0-9]{64}$/.test(x.hash)) };
    } catch {
      trouble = 'The list of paired phones could not be read, so the phone app was turned off. Turn it on again and pair your phone again.';
      state.on = false;
      try { fs.renameSync(file, file + '.bad'); } catch {}
    }
  }
  function save() {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(state, null, 1), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  }

  const recent = () => (fails = fails.filter((f) => now() - f.at < WINDOW));
  const limited = (key) => { const l = recent(); return l.length >= OVERALL || l.filter((f) => f.key === key).length >= PER_ADDRESS; };
  const live = () => { if (pairing && now() >= pairing.until) pairing = null; return pairing; };

  return {
    // ---- settings kept in the same file
    get: () => ({ on: state.on, https: state.https, awake: state.awake, trouble }),
    set(patch = {}) {
      for (const k of ['on', 'https', 'awake']) if (typeof patch[k] === 'boolean') state[k] = patch[k];
      if (state.on) trouble = '';
      if (!state.on) pairing = null;
      save();
    },

    // ---- pairing: only Settings on the Mac can start it
    startPairing() {
      pairing = { code: String(crypto.randomInt(0, 1e8)).padStart(8, '0'), until: now() + CODE_LIFE, tries: 0 };
      return { code: pairing.code, until: pairing.until };
    },
    stopPairing() { pairing = null; },
    pairing: () => { const p = live(); return p ? { code: p.code, until: p.until } : null; },

    // → { ok, token, device } or { ok: false, status, error }. key: whose attempts these are (the sender's address)
    pair(code, name, key = '') {
      if (limited(key)) return { ok: false, status: 429, error: 'Too many wrong codes. Wait ten minutes, then get a new code in Orbit on your Mac.' };
      const p = live(), said = String(code ?? '').replace(/[\s-]/g, '');
      if (!p || !/^\d{8}$/.test(said) || !same(said, p.code)) {
        fails.push({ key, at: now() });
        if (p && ++p.tries >= CODE_TRIES) pairing = null;
        // the same words whether or not a code is showing, so a guess learns nothing
        return { ok: false, status: 403, error: 'That code is wrong or has run out. Get a new one in Orbit on your Mac: Settings → Phone.' };
      }
      if (state.devices.length >= MAX_DEVICES) return { ok: false, status: 409, error: 'Too many phones are paired. Remove one in Settings → Phone on your Mac.' };
      pairing = null; // once only
      const id = crypto.randomBytes(6).toString('hex'), secret = crypto.randomBytes(32).toString('base64url');
      const device = { id, name: label(name), hash: sha(secret), addedAt: now(), seenAt: now() };
      state.devices.push(device);
      try { save(); } catch (e) { state.devices.pop(); return { ok: false, status: 500, error: 'Orbit could not save the pairing: ' + e.message }; }
      return { ok: true, token: `${id}.${secret}`, device: { id, name: device.name } };
    },

    // the device a token belongs to, or null
    check(token) {
      const m = /^([a-f0-9]{12})\.([A-Za-z0-9_-]{43})$/.exec(String(token || ''));
      const d = m && state.devices.find((x) => x.id === m[1]);
      if (!d || !crypto.timingSafeEqual(Buffer.from(sha(m[2]), 'hex'), Buffer.from(d.hash, 'hex'))) return null;
      if (now() - d.seenAt > SEEN_EVERY) { d.seenAt = now(); try { save(); } catch {} }
      return { id: d.id, name: d.name };
    },
    devices: () => state.devices.map(({ id, name, addedAt, seenAt }) => ({ id, name, addedAt, seenAt })),
    has: (id) => state.devices.some((d) => d.id === id),
    revoke(id) {
      const before = state.devices.length;
      state.devices = state.devices.filter((d) => d.id !== id);
      if (state.devices.length !== before) save();
      return state.devices.length !== before;
    },
  };
}

// a plain allowance of requests per address, for the few things that answer without a pairing
function limiter(max, per, now = Date.now) {
  const seen = new Map(); // key -> { n, at }
  return (key) => {
    const t = now();
    if (seen.size > 500) for (const [k, v] of seen) if (t - v.at > per) seen.delete(k);
    const s = seen.get(key);
    if (!s || t - s.at > per) { seen.set(key, { n: 1, at: t }); return true; }
    return ++s.n <= max;
  };
}

module.exports = { createAuth, limiter, label, CODE_LIFE, CODE_TRIES };
