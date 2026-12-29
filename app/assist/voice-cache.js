// Speech ready to play, for both of Atlas's spoken engines (edge-tts.js, gemini-tts.js): short phrases he says again and
// again are kept in a small cache; anything longer goes to a temporary file, deleted after playing.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SHORT = 140;
// synth(text, voice) → the audio. ext: its file type. keep: the most phrases kept. name(text, voice): what makes two
// phrases the same. empty: a file no bigger than this holds no sound.
function voiceCache({ synth, ext, keep, name, empty = 0 }) {
  let dir = null;
  const key = (text, voice) => crypto.createHash('sha1').update(name(text, voice)).digest('hex').slice(0, 20);
  function prune() {
    try {
      const fl = fs.readdirSync(dir).filter((f) => f.endsWith(ext)).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
      fl.slice(keep).forEach(({ f }) => fs.rmSync(path.join(dir, f), { force: true }));
    } catch {}
  }
  // text → { file, temp } ready for afplay
  async function file(text, voice) {
    if (text.length <= SHORT && dir) {
      const f = path.join(dir, key(text, voice) + ext);
      try { const now = new Date(); fs.utimesSync(f, now, now); if (fs.statSync(f).size > empty) return { file: f, temp: false }; } catch {}
      const audio = await synth(text, voice);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(f + '.tmp', audio); fs.renameSync(f + '.tmp', f);
      prune();
      return { file: f, temp: false };
    }
    const audio = await synth(text, voice);
    const f = path.join(os.tmpdir(), `orbit-say-${process.pid}-${Date.now()}${ext}`);
    fs.writeFileSync(f, audio);
    return { file: f, temp: true };
  }
  return { init: (d) => { dir = d; }, file };
}

module.exports = { voiceCache };
