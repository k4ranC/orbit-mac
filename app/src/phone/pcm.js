// Sound for the live voice (src/phone/voice.js, and src/lyra.js on the Mac): the microphone at the device's own rate
// (usually 48 kHz) down to the 16 kHz 16-bit PCM Gemini Live hears, and its 24 kHz voice back to numbers the speaker can
// play. Below that: the smaller coding for the line to the phone, the jitter buffer and player, the echo gate, and the
// numbers kept about a call. Checked by tests/phone-voice.test.mjs and tests/voice-sound.test.mjs. (All in this one file:
// a new one would have to be in phone/files.js too, which the phone only gets once Orbit has rebuilt.)
export const IN_RATE = 16000, OUT_RATE = 24000;

// Float32 samples at `rate` → Int16 at 16 kHz (each output sample the average of the input it covers), and how loud it was
export function down(input, rate) {
  const ratio = rate / IN_RATE, n = Math.floor(input.length / ratio), out = new Int16Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio), b = Math.max(a + 1, Math.floor((i + 1) * ratio));
    let v = 0;
    for (let j = a; j < b; j++) v += input[j];
    v = Math.max(-1, Math.min(1, v / (b - a)));
    sum += v * v;
    out[i] = v < 0 ? v * 32768 : v * 32767;
  }
  return { pcm: out, rms: Math.sqrt(sum / Math.max(1, n)) };
}

// several Int16Arrays as one
export function join(parts) {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export function toB64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
export function fromB64(b64) { const s = atob(b64), u8 = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i); return u8; }
export const bytesOf = (pcm) => new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
export function pcmOf(b64) { const u8 = fromB64(b64); return new Int16Array(u8.buffer, 0, u8.length >> 1); }
export function floats(pcm) {
  const f = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 32768;
  return f;
}
// base64 16-bit PCM → Float32 for an AudioBuffer
export const toFloat = (b64) => floats(pcmOf(b64));

// loudness in 50 ms pieces, for the echo gate: [{ t0, t1, v }] from `at` (seconds)
export function levels(f, at, rate = OUT_RATE) {
  const step = rate / 20, out = [];
  for (let i = 0; i < f.length; i += step) {
    let sum = 0, n = 0;
    for (let j = i; j < Math.min(f.length, i + step); j++, n++) sum += f[j] * f[j];
    out.push({ t0: at + i / rate, t1: at + (i + n) / rate, v: Math.sqrt(sum / Math.max(1, n)) });
  }
  return out;
}

// ---------------------------------------------------------------- a quarter of the size on the line
// IMA ADPCM: 4 bits a sample instead of 16, so their voice takes about 130 kbit/s in base64 rather than 510. Each piece
// starts with where the coder had got to (value, step, and whether the last half byte is empty), so it can be read alone.
const STEPS = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118,
  130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166,
  1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845,
  8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const MOVES = [-1, -1, -1, -1, 2, 4, 6, 8];
const within = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function advance(st, code) {
  const s = STEPS[st.i];
  const d = (s >> 3) + (code & 4 ? s : 0) + (code & 2 ? s >> 1 : 0) + (code & 1 ? s >> 2 : 0);
  st.v = within(code & 8 ? st.v - d : st.v + d, -32768, 32767);
  st.i = within(st.i + MOVES[code & 7], 0, STEPS.length - 1);
  return st.v;
}
// → a function: Int16Array → Uint8Array, carrying on from the piece before
export function packer() {
  const st = { v: 0, i: 0 };
  return (pcm) => {
    const out = new Uint8Array(4 + Math.ceil(pcm.length / 2));
    out[0] = st.v & 255; out[1] = (st.v >> 8) & 255; out[2] = st.i; out[3] = pcm.length & 1;
    for (let n = 0; n < pcm.length; n++) {
      const s = STEPS[st.i];
      let diff = pcm[n] - st.v, code = 0;
      if (diff < 0) { code = 8; diff = -diff; }
      if (diff >= s) { code |= 4; diff -= s; }
      if (diff >= (s >> 1)) { code |= 2; diff -= s >> 1; }
      if (diff >= (s >> 2)) code |= 1;
      advance(st, code);
      out[4 + (n >> 1)] |= n & 1 ? code << 4 : code;
    }
    return out;
  };
}
export function unpack(u8) {
  if (u8.length < 5) return new Int16Array(0);
  const st = { v: ((u8[0] | (u8[1] << 8)) << 16) >> 16, i: Math.min(STEPS.length - 1, u8[2]) };
  const out = new Int16Array((u8.length - 4) * 2 - (u8[3] & 1));
  for (let n = 0; n < out.length; n++) {
    const both = u8[4 + (n >> 1)];
    out[n] = advance(st, n & 1 ? both >> 4 : both & 15);
  }
  return out;
}

// ---------------------------------------------------------------- playing it smoothly
// From one rate to another, carried on from piece to piece: converted one by one, every join could click
export function resampler(from, to) {
  if (from === to) return (f) => f;
  const by = from / to;
  let last = 0, pos = 0; // pos: the next sample's place, counted from `last`, which is the end of the piece before
  return (f) => {
    const out = new Float32Array(Math.max(0, Math.ceil((f.length - pos) / by)) + 1);
    let n = 0;
    for (; pos < f.length; pos += by) {
      const i = Math.floor(pos), a = i ? f[i - 1] : last;
      out[n++] = a + (f[i] - a) * (pos - i);
    }
    pos -= f.length;
    if (f.length) last = f[f.length - 1];
    return out.subarray(0, n);
  };
}

// The jitter buffer: when each piece of sound is to play. A little (`target` seconds) is held before a turn begins, so a
// late piece isn't heard as a gap. If the sound still runs out mid-sentence, more is held before going on, instead of
// stuttering piece by piece; turns without a gap bring that down again. Times are seconds on the player's own clock.
const LEAD = 0.05;    // between deciding to play and playing
const HOLD = 1.5;     // never held longer than this: what came may be all there is
const PAUSE = 1;      // a gap longer than this, in sound that wasn't late, is them pausing and not the line
const STALL = 2;      // how long after running dry mid-sentence they still count as speaking
const TAIL = 0.35;    // the same once their turn is over
export function jitterBuffer({ start = 0.2, min = 0.12, max = 1.2 } = {}) {
  let target = start, held = [], heldFor = 0, since = 0, next = 0;
  let filling = true, open = false, clean = true; // open: a turn is under way; clean: without a gap so far
  function take(now, all = false) {
    if (!held.length) return [];
    if (filling) {
      if (!all && heldFor < target && now - since < Math.min(HOLD, 2 * target)) return [];
      filling = false;
      next = Math.max(next, now + LEAD);
    }
    const out = held.map(({ item, dur }) => { const at = next; next += dur; return { item, at }; });
    held = []; heldFor = 0;
    return out;
  }
  return {
    take,
    // late: how many seconds late it came, if known. → what to play now, and the gap it ended, if there was one
    push(item, dur, now, late = null) {
      let gap = null;
      if (!filling && now > next) {
        filling = true;
        if (open) {
          const dry = now - next, paused = dry > PAUSE && !(late > 0.3);
          if (!paused) { clean = false; target = Math.min(max, Math.max(target * 1.5, target + dry)); }
          gap = { dry, late, paused, target };
        }
      }
      if (!held.length) since = now;
      held.push({ item, dur }); heldFor += dur; open = true;
      return { play: take(now), gap };
    },
    // the whole of this turn has come
    end(now) {
      if (open && clean) target = Math.max(min, target * 0.85);
      open = false; clean = true;
      return take(now, true);
    },
    stop() { held = []; heldFor = 0; next = 0; filling = true; open = false; clean = true; },
    holding: () => held.length > 0,
    left: (now) => Math.max(0, next - now) + heldFor, // seconds still to be heard
    playing: (now) => held.length > 0 || now < next + TAIL,
    speaking: (now) => held.length > 0 || now < next + (open ? STALL : TAIL), // (a gap mid-sentence isn't the end)
    get target() { return target; },
  };
}

// Plays 24 kHz sound through an AudioContext by that buffer. idle(): nothing is left to play; gap(g): it ran out mid-sentence
export function createPlayer(ctx, { limits, idle = () => {}, gap = () => {} } = {}) {
  const J = jitterBuffer(limits);
  let nodes = [], lv = [], convert = resampler(OUT_RATE, ctx.sampleRate), timer = null;
  function schedule(list) {
    for (const { item: f, at } of list) {
      const b = ctx.createBuffer(1, f.length, ctx.sampleRate), node = ctx.createBufferSource();
      b.getChannelData(0).set(f);
      node.buffer = b; node.connect(ctx.destination);
      node.onended = () => {
        if (!nodes.includes(node)) return; // stopped
        nodes = nodes.filter((x) => x !== node);
        if (!nodes.length && !J.holding()) idle();
      };
      node.start(at);
      nodes.push(node);
      lv.push(...levels(f, at, ctx.sampleRate));
    }
    if (J.holding()) timer ||= setTimeout(() => { timer = null; schedule(J.take(ctx.currentTime)); }, 40);
  }
  return {
    add(f, late) {
      const out = convert(f);
      if (!out.length) return;
      const r = J.push(out, out.length / ctx.sampleRate, ctx.currentTime, late);
      if (r.gap) gap(r.gap);
      schedule(r.play);
    },
    end() { schedule(J.end(ctx.currentTime)); },
    // you cut in, or said hold on: what was going to be played stops now
    stop() {
      clearTimeout(timer); timer = null;
      const ns = nodes;
      nodes = []; lv = []; J.stop(); convert = resampler(OUT_RATE, ctx.sampleRate);
      ns.forEach((n) => { try { n.stop(); } catch {} });
    },
    sounding: () => nodes.length > 0 || J.holding(),
    playing: () => J.playing(ctx.currentTime),
    speaking: () => J.speaking(ctx.currentTime),
    left: () => J.left(ctx.currentTime),
    // how loud it has been over the last half second: what the microphone is hearing of it now
    loudness() {
      const now = ctx.currentTime;
      lv = lv.filter((x) => x.t1 > now - 1);
      let v = 0;
      for (const x of lv) if (x.t1 > now - 0.5 && x.t0 <= now + 0.05) v = Math.max(v, x.v);
      return v;
    },
  };
}

// ---------------------------------------------------------------- the phone's echo gate
// While they speak, the speaker reaches the microphone: silence is sent instead, unless you are clearly louder than that
// echo, and than a steady noise around you (a shower, a fan, a car), for a fifth of a second. Then you go through, with
// the moment before it, for two seconds. The echo is learned as it goes (on headphones it falls to almost none); the
// noise is the quietest it has been in the last four seconds, as talking has pauses and running water hasn't.
export function echoGate(echo = 1) {
  let hot = 0, openUntil = 0, before = [], heard = [];
  const noise = () => (heard.length && heard[heard.length - 1].t - heard[0].t > 1.5 ? Math.min(...heard.map((x) => x.v)) : 0);
  return {
    // one block from the microphone → the blocks to send. speaking: whether they are; played: how loud that has been
    hear(pcm, rms, now, speaking, played) {
      heard.push({ t: now, v: rms });
      while (now - heard[0].t > 4) heard.shift();
      if (!speaking) { hot = 0; before = []; return [pcm]; }
      const n = noise(), loud = rms > Math.max(0.03, 1.8 * n, n + 2.5 * echo * played), was = now < openUntil;
      hot = loud ? hot + pcm.length / IN_RATE : 0;
      if (hot >= 0.2) openUntil = now + 2;
      if (was) return [pcm];
      if (hot >= 0.2) { const out = [...before, pcm]; before = []; return out; }
      if (played > 0.01) echo = within(echo + 0.05 * (Math.max(0, rms - n) / played - echo), 0.02, 4);
      before.push(pcm); if (before.length > 4) before.shift();
      return [new Int16Array(pcm.length)];
    },
    open: (now) => now < openUntil,
    noise,
    get echo() { return echo; },
  };
}

// ---------------------------------------------------------------- how a call went, in numbers (docs/PHONE.md)
// For finding out afterwards why one was choppy. Nothing that was said is in it. Times in milliseconds
const ms = (s) => Math.round(s * 1000);
export function callNotes(began) {
  const n = { pieces: 0, gaps: 0, gapMs: 0, pauses: 0, late: 0, latestMs: 0, cuts: 0, micLost: 0, sendMs: 0, bufferMs: 0, rate: 0 };
  let events = [], best = Infinity;
  const note = (now, e) => { events = [...events, { at: Math.round((now - began) / 1000), ...e }].slice(-40); };
  return {
    n,
    // a piece came at `now`, sent by the Mac at `sent` (each on its own clock) → seconds later than the quickest one took
    arrived(now, sent) {
      n.pieces++;
      if (!Number.isFinite(sent)) return null;
      best = Math.min(best, now - sent);
      const late = now - sent - best;
      if (late > 200) n.late++;
      n.latestMs = Math.max(n.latestMs, Math.round(late));
      return late / 1000;
    },
    gap(now, g) {
      if (g.paused) { n.pauses++; return; }
      n.gaps++; n.gapMs += ms(g.dry); n.bufferMs = Math.max(n.bufferMs, ms(g.target));
      note(now, { k: 'gap', dryMs: ms(g.dry), lateMs: g.late == null ? -1 : ms(g.late), bufferMs: ms(g.target) });
    },
    // Gemini took something it heard as you cutting in: noise rather than you, if mic is close to noise
    cut(now, { left, mic, noise, open }) {
      n.cuts++;
      note(now, { k: 'cut', leftMs: ms(left), mic: +mic.toFixed(3), noise: +noise.toFixed(3), open: open ? 1 : 0 });
    },
    sent(took) { n.sendMs = Math.max(n.sendMs, Math.round(took)); },
    all: () => ({ ...n, events }),
  };
}
