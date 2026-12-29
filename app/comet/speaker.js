// Comet's speech: whole sentences, in Orbit's own voices (assist/secretary.js), through the same queue as Atlas's
// reminders (assist/macos.js) so two voices never talk at once. Each sentence is fetched as soon as Claude has written
// it, while the one before is still being said, so there is no gap between them. Never a Gemini Live session.
const fs = require('fs');

const PATIENCE = { quick: 2500, atlas: 7000 }; // a voice slower than this is given up on, and the Mac voice says it
const REST = 60e3;

// secretary: assist/secretary.js; mac: assist/macos.js
function create({ secretary, mac }) {
  let voice = null;       // { name, ready }: ready resolves to { pick, macVoice, fetch }
  let resting = 0;        // the voice didn't answer in time: straight to the Mac voice until then
  const saying = new Set();

  // (the promise is kept, so sentences said while it is still being worked out stay in order)
  function pick(name) {
    if (voice?.name !== name) voice = { name, ready: secretary.forComet(name).then((v) => ({ pick: name, ...v })) };
    return voice.ready;
  }
  // the engine or a voice was changed in Settings
  function forget() { voice = null; }

  function fetched(v, text) {
    return new Promise((resolve, reject) => {
      let late = false;
      const timer = setTimeout(() => { late = true; resting = Date.now() + REST; v.slow?.(); reject(new Error('Too slow')); }, PATIENCE[v.pick] || 4000);
      v.fetch(text).then((f) => {
        clearTimeout(timer);
        if (late) { if (f?.temp) fs.rm(f.file, { force: true }, () => {}); return; }
        resolve(f);
      }, (e) => { clearTimeout(timer); reject(e); });
    });
  }
  // alive(): false once this answer has been interrupted. onStart(): it is being heard now. Resolves when it is over.
  async function say(text, { name = 'quick', alive, onStart }) {
    const v = await pick(name);
    if (!alive()) return;
    const by = { alive, start: onStart };
    saying.add(by);
    try {
      if (!v.fetch || Date.now() < resting) return await mac.say(text, v.macVoice, by);
      const file = fetched(v, text);
      file.catch(() => {}); // the queue looks at it later
      return await mac.sayFile(text, () => file, v.macVoice, by);
    } finally { saying.delete(by); }
  }
  // stops what Comet is saying now (what is queued is already not alive)
  function stop() { saying.forEach((by) => mac.hushBy(by)); }
  return { say, stop, forget, ready: (name) => pick(name).catch(() => {}) };
}

module.exports = { create };
