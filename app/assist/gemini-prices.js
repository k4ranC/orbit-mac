// Google's published prices for the paid Gemini key, in US dollars per million tokens: THE one place to change them.
// Read from ai.google.dev/gemini-api/docs/pricing (and cloud.google.com/text-to-speech/pricing) on the date below.
// Each model has a list of prices, each from a date on; the newest one that has begun is used. A model that isn't here
// never uses the paid key, because its cost couldn't be counted against the monthly limit.
const CHECKED = '2026-12-21';
const LIVE = [{ from: '2026-01-01', in: { text: 0.75, audio: 3, image: 1 }, out: { text: 4.5, audio: 12 } }];
const PRICES = {
  'gemini-3.8-flash-lite-tts': [
    { from: '2026-01-01', in: { text: 0.5 }, out: { audio: 6 } },
    { from: '2027-01-01', in: { text: 1 }, out: { audio: 12 } },
  ],
  'gemini-live-1': LIVE,
  'gemini-4-live': LIVE,
};
const AUDIO_TOKENS = { in: 32, out: 25 }; // tokens for a second of sound (in: rounded up)

const priceOf = (model, at = Date.now()) => (PRICES[model] || []).filter((p) => Date.parse(p.from) <= at).at(-1) || null;

// tokens: { in: { text, audio, image }, out: {...} } → dollars, or null when the model has no price here. A kind of
// token with no price of its own counts at the dearest one.
function cost(model, tokens, at) {
  const p = priceOf(model, at);
  if (!p) return null;
  let usd = 0;
  for (const side of ['in', 'out']) {
    const dearest = Math.max(...Object.values(p[side]));
    for (const [kind, n] of Object.entries(tokens[side] || {})) usd += (n || 0) * (p[side][kind] ?? dearest);
  }
  return usd / 1e6;
}

// speech: the text sent and the seconds that came back (or, before asking, a generous guess at them)
const speech = (model, chars, seconds, at) => cost(model, { in: { text: Math.ceil(chars / 3) + 60 }, out: { audio: Math.ceil(seconds * AUDIO_TOKENS.out) } }, at);
const guessSeconds = (text) => 2 + String(text).length / 11 + 2.5 * (String(text).split('\n\n').length - 1);

// A Live usageMetadata → tokens by kind. Google counts the whole conversation so far again on every turn, so every one
// of these is added up. Tokens it doesn't itemise count as sound, the dearest; cached ones get no discount here.
function liveTokens(u = {}) {
  const side = (details, total) => {
    const t = {};
    let named = 0;
    for (const d of details || []) {
      const m = String(d.modality || '').toLowerCase(), n = d.tokenCount || 0;
      const kind = m === 'video' ? 'image' : m === 'text' || m === 'image' ? m : 'audio';
      t[kind] = (t[kind] || 0) + n;
      named += n;
    }
    if (total > named) t.audio = (t.audio || 0) + total - named;
    return t;
  };
  const input = side(u.promptTokensDetails, u.promptTokenCount || 0);
  for (const [kind, n] of Object.entries(side(u.toolUsePromptTokensDetails, u.toolUsePromptTokenCount || 0))) input[kind] = (input[kind] || 0) + n;
  const out = side(u.responseTokensDetails, u.responseTokenCount || 0);
  out.text = (out.text || 0) + (u.thoughtsTokenCount || 0);
  return { in: input, out };
}
const live = (model, usage, at) => cost(model, liveTokens(usage), at);
// sound with no usage reported for it (a connection that dropped): seconds in and out
const liveSound = (model, inSeconds, outSeconds, at) => cost(model, { in: { audio: inSeconds * AUDIO_TOKENS.in }, out: { audio: outSeconds * AUDIO_TOKENS.out } }, at);

module.exports = { CHECKED, PRICES, priceOf, cost, speech, guessSeconds, live, liveTokens, liveSound };
