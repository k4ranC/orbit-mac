// Atlas's spoken announcements in his own Gemini voice: the same prebuilt voice his live conversation, the Huddle and
// the Settings preview use (Orus by default, src/personas.js; Settings → Live voice changes both), through Gemini's
// text-to-speech model with the Gemini key already in the keychain (the key stays in the main process, never logged).
// Only the sentence being spoken is sent, with a short style line; secretary.js decides which sentences may go (never
// one that looks like a secret) and falls back to the Edge voice, then the Mac voice, so nothing goes silent.
// gemini-keys.js picks the key: the free one, or the optional paid one while the free one is limited.
// A 429 or a refused key rests this engine for a while and the fallback speaks; secretary.js says so
// (gemini-fallback.js), with the reason and the rest period that synth puts on its errors (why, until).
// Short repeated phrases ("It is time.") are kept in a small cache beside the Edge one (assist/voice-cache).
const { voiceCache } = require('./voice-cache');
const keys = require('./gemini-keys');
const prices = require('./gemini-prices');
const fallback = require('./gemini-fallback');

// Google's TTS model on the free tier (Gemini API docs, December 2026: gemini-3.8-flash-lite-tts, the high-throughput
// replacement for gemini-3.1-flash-tts-preview, "Free of charge" on the free tier). Change it here if Google renames it.
const MODEL = 'gemini-3.8-flash-lite-tts';
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
// how he says it (a delivery, not a script: the docs keep accent and other fixed traits out of the style line)
const STYLE = 'calm, unhurried and formal; the quiet, composed courtesy of a discreet British private secretary';
const DEFAULT_VOICE = 'Orus';
const okVoice = (v) => (/^[A-Za-z][A-Za-z-]{1,30}$/.test(String(v || '').trim()) ? String(v).trim() : DEFAULT_VOICE);

// resting after a rate limit or a refusal, so a burst of reminders doesn't hammer Google (and isn't held up by it)
let restUntil = 0, restWhy = '';
const resting = () => Date.now() < restUntil;
function rest(ms) { restUntil = Math.max(restUntil, Date.now() + ms); }
function wake() { restUntil = 0; keys.unblock(); } // a Preview asked for it: try Google again now

// a WAV header for raw 16-bit mono PCM (if Google sends audio/l16 rather than a .wav)
function wav(pcm, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
// the audio in a reply: the Interactions API's model_output step (or, defensively, a generateContent-style part)
function audioOf(j) {
  for (const s of j?.steps || []) for (const c of s?.content || []) if (c?.type === 'audio' && c.data) return { data: c.data, mime: c.mime_type || c.mimeType || '' };
  if (j?.output_audio?.data) return { data: j.output_audio.data, mime: j.output_audio.mime_type || '' };
  for (const p of j?.candidates?.[0]?.content?.parts || []) if (p?.inlineData?.data) return { data: p.inlineData.data, mime: p.inlineData.mimeType || '' };
  return null;
}

const isWav = (buf) => buf.subarray(0, 4).toString('latin1') === 'RIFF';
const secondsOf = (buf, rate) => buf.length / ((isWav(buf) && buf.length > 44 && buf.readUInt32LE(28)) || rate * 2);

// One request for speech, on the key gemini-keys.js picks → { wav, tier }. When Google refuses it rejects with
// { status, body, handled }; other errors say what happened, never the key. area: what a paid request is booked under.
// onHeaders: called once Google has started to answer, or failed to.
async function speak({ text, voice = DEFAULT_VOICE, style = STYLE, signal, area = 'speech', onHeaders = () => {} }) {
  text = String(text);
  const chars = text.length + style.length;
  let out;
  try {
    out = await keys.request({
      model: MODEL, area, need: prices.speech(MODEL, chars, prices.guessSeconds(text)),
      attempt: (key) => fetch(ENDPOINT, {
        method: 'POST', signal,
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: MODEL,
          input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style }] }] }],
          response_format: { type: 'audio', mime_type: 'audio/wav' },
          generation_config: { speech_config: [{ voice: okVoice(voice) }] },
        }),
      }),
    });
  } catch (e) {
    if (e.limited || e.message === 'No Gemini API key') throw e;
    throw new Error(/Abort|Timeout/.test(e?.name || '') ? 'Gemini voice timed out' : 'Could not reach Google');
  } finally { onHeaders(); }
  if (!out.r.ok) throw Object.assign(new Error(`Gemini voice: Google answered ${out.r.status}`), { status: out.r.status, body: out.body, handled: out.handled, paid: out.tier === 'paid' });
  const a = audioOf(await out.r.json().catch(() => null));
  const buf = a ? Buffer.from(a.data, 'base64') : Buffer.alloc(0);
  if (!buf.length) throw new Error('No audio came back');
  const rate = +(/rate=(\d+)/i.exec(a.mime)?.[1] || 24000);
  out.settle(prices.speech(MODEL, chars, secondsOf(buf, rate)));
  return { wav: isWav(buf) ? buf : wav(buf, rate), tier: out.tier };
}

// why a request failed, in Orbit's own words
function whyOf(e) {
  if (e.message === 'No Gemini API key') return 'no Gemini key is saved';
  if (e.limited) return e.message; // (Orbit's own, from gemini-keys.js)
  if (e.handled && (e.paid || keys.paidNo(MODEL))) return keys.paidNo(MODEL) || 'the paid Gemini key had a problem at Google';
  if (e.status === 429) return "Gemini's rate limit or free allowance is used up";
  if ([400, 401, 403, 404].includes(e.status)) return `Google refused the request (${e.status}): check the key in Settings → Voice`;
  if (e.status) return `Google had a problem (${e.status})`;
  if (/timed out/.test(e.message)) return 'Gemini took too long';
  if (/reach Google/.test(e.message)) return 'Google could not be reached';
  if (/No audio/.test(e.message)) return 'Google sent no audio';
  return 'Gemini had an error';
}

// text → a WAV Buffer (rejects on any error, while resting, or after `timeout` ms)
async function synth(text, voice = DEFAULT_VOICE, timeout = 9000) {
  if (resting()) throw Object.assign(new Error('Gemini voice is resting after a limit or error'), { why: restWhy, until: restUntil });
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeout);
  try {
    const out = await speak({ text, voice, signal: ac.signal, onHeaders: () => clearTimeout(timer) });
    fallback.ok('speech');
    return out.wav;
  } catch (e) {
    e.why = whyOf(e);
    // a missing key stays missing until one is saved; otherwise until the free key is due back, if that is known
    e.until = e.message === 'No Gemini API key' ? Infinity : e.handled || e.limited ? keys.freeUntil(MODEL) : 0;
    if (!e.status || e.handled) throw e; // (handled: gemini-keys.js remembers when to try again)
    let wait = 0;
    if (e.status === 429) { // Google says how long; else a quarter of an hour (the daily cap ends at midnight Pacific)
      const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(e.body);
      wait = m ? Math.min(Math.max(+m[1] * 1000, 30e3), 3600e3) : (/per.?day|PerDay|daily/i.test(e.body) ? 3600e3 : 15 * 60e3);
    } else if (e.status === 400 || e.status === 401 || e.status === 403 || e.status === 404) wait = 60 * 60e3; // key, model or tier: an hour
    else wait = 2 * 60e3;                                                                                    // Google's own hiccup
    rest(wait);
    restWhy = e.why; e.until = restUntil;
    throw e;
  }
}

// ---------------------------------------------------------------- cache (short phrases only, at most 40 files)
const { init, file } = voiceCache({ synth, ext: '.wav', keep: 40, empty: 44, name: (text, voice) => `gemini\n${MODEL}\n${okVoice(voice)}\n${STYLE}\n${text}` });

module.exports = { synth, speak, file, init, okVoice, resting, wake, MODEL, DEFAULT_VOICE, STYLE };
