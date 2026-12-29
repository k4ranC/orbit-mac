// How each voice conversation from the phone went, in numbers, for finding out afterwards why one was choppy
// (docs/PHONE.md): one line of JSON a call in Orbit's data folder, the newest KEEP of them. Never what was said.
const fs = require('fs');

const KEEP = 100, EVENTS = 40;
const COUNTS = ['pieces', 'gaps', 'gapMs', 'pauses', 'late', 'latestMs', 'cuts', 'micLost', 'sendMs', 'bufferMs', 'rate'];
const DETAILS = ['at', 'dryMs', 'lateMs', 'bufferMs', 'leftMs', 'mic', 'noise', 'open'];
const numbers = (from, names) => Object.fromEntries(names.filter((k) => Number.isFinite(from[k])).map((k) => [k, from[k]]));

// what the phone sent, cut down to the numbers above (src/phone/pcm.js, callNotes)
function clean(s) {
  if (!s || typeof s !== 'object') return null;
  const events = (Array.isArray(s.events) ? s.events : []).slice(-EVENTS).filter((e) => e && (e.k === 'gap' || e.k === 'cut'));
  return { ...numbers(s, COUNTS), events: events.map((e) => ({ k: e.k, ...numbers(e, DETAILS) })) };
}
async function add(file, entry) {
  let lines = [];
  try { lines = (await fs.promises.readFile(file, 'utf8')).split('\n').filter(Boolean); } catch {}
  await fs.promises.writeFile(file, `${[...lines, JSON.stringify(entry)].slice(-KEEP).join('\n')}\n`, { mode: 0o600 });
}

module.exports = { clean, add, KEEP };
