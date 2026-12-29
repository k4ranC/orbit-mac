// Says when Gemini falls back to something else: the Edge or Mac voice, the other key, a basic live setup.
// assist/index.js shows each notice in Orbit and pushes it to the phone (onTell); nothing here speaks.
// Once per episode for each kind: again only after Gemini has worked again (ok) or the rest period has passed.
// The words are Orbit's own: never a key, the sentence being spoken, or anything Google sent back.
const HOLD = 15 * 60e3; // when nothing says how long the trouble lasts

const open = new Map(); // kind → quiet until
let tell = () => {};

// until: when the rest period ends, if one is known (Infinity: not until it works again)
function fell(kind, { what, to, why, until = 0 }) {
  const now = Date.now();
  if (now < (open.get(kind) || 0)) return;
  open.set(kind, until > now ? until : now + HOLD);
  try { tell(`${what} fell back to ${to}: ${String(why).replace(/\.+$/, '')}.`); } catch (e) { console.warn('[orbit] Gemini notice:', e.message); }
}

module.exports = { fell, ok: (kind) => { open.delete(kind); }, reset: () => open.clear(), onTell: (f) => { tell = f; }, HOLD };
