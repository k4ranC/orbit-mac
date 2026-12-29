// Microsoft Edge's free neural voices ("Read aloud"), the voice the old Atlas spoke with (en-GB-RyanNeural through
// the edge-tts Python library). This is the same protocol in a few lines of Node: no package, no venv, no key, no
// cost. Only the sentence being spoken is sent (no account, no cookie, nothing else from Orbit). It gives back an MP3
// file; secretary.js plays it with afplay and falls back to the Mac's own voice on any error, so nothing goes silent.
// Short repeated phrases ("It is time.") are kept in a small cache in Orbit's data folder (assist/voice-cache).
const crypto = require('crypto');
const { voiceCache } = require('./voice-cache');

const TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4'; // Edge's public "trusted client" token, the same in every copy of Edge
const CHROMIUM = '143.0.3650.75';                 // the Edge version the service expects (edge-tts keeps this current)
const URL = 'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1';
const FORMAT = 'audio-24khz-48kbitrate-mono-mp3';

// the voices offered in Settings (any other Edge voice name works too)
const VOICES = [
  ['en-GB-RyanNeural', 'Ryan · British man (the old Atlas)'],
  ['en-GB-ThomasNeural', 'Thomas · British man'],
  ['en-GB-SoniaNeural', 'Sonia · British woman'],
  ['en-GB-LibbyNeural', 'Libby · British woman'],
  ['en-IE-ConnorNeural', 'Connor · Irish man'],
  ['en-AU-WilliamNeural', 'William · Australian man'],
  ['en-US-ChristopherNeural', 'Christopher · American man'],
  ['en-US-GuyNeural', 'Guy · American man'],
];
const DEFAULT = 'en-GB-RyanNeural';
const okVoice = (v) => (/^[a-z]{2,3}-[A-Za-z]{2,4}-[A-Za-z]+Neural$/.test(String(v || '')) ? String(v) : DEFAULT);

// Sec-MS-GEC: a hash of the token and the time (in 5-minute steps, Windows file-time), which the service now requires
function gec() {
  let t = Math.floor(Date.now() / 1000) + 11644473600;
  t -= t % 300;
  const ticks = BigInt(t) * 10000000n; // exact: a Number this big would print rounded digits
  return crypto.createHash('sha256').update(`${ticks}${TOKEN}`, 'ascii').digest('hex').toUpperCase();
}
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const stamp = () => new Date().toUTCString().replace('GMT', 'GMT+0000 (Coordinated Universal Time)');

// text → an MP3 Buffer (rejects on any error or after `timeout` ms)
function synth(text, voice = DEFAULT, timeout = 8000) { // short, so an alarm offline isn't held up long
  return new Promise((resolve, reject) => {
    if (typeof WebSocket !== 'function') return reject(new Error('No WebSocket in this Node'));
    const id = crypto.randomUUID().replace(/-/g, '');
    const major = CHROMIUM.split('.')[0];
    let ws, done = false;
    const chunks = [];
    const finish = (err) => {
      if (done) return; done = true; clearTimeout(timer);
      try { ws?.close(); } catch {}
      if (err) reject(err); else if (!chunks.length) reject(new Error('No audio came back')); else resolve(Buffer.concat(chunks));
    };
    const timer = setTimeout(() => finish(new Error('Edge voice timed out')), timeout);
    try {
      ws = new WebSocket(`${URL}?TrustedClientToken=${TOKEN}&Sec-MS-GEC=${gec()}&Sec-MS-GEC-Version=1-${CHROMIUM}&ConnectionId=${id}`, {
        headers: {
          Pragma: 'no-cache', 'Cache-Control': 'no-cache',
          Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
          'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36 Edg/${major}.0.0.0`,
          'Accept-Language': 'en-US,en;q=0.9',
          Cookie: `muid=${crypto.randomBytes(16).toString('hex').toUpperCase()};`, // a fresh random one each time, as Edge sends
        },
      });
    } catch (err) { return finish(err); }
    ws.binaryType = 'arraybuffer';
    ws.onerror = (e) => finish(new Error(e?.message || 'Edge voice connection failed'));
    ws.onclose = () => finish(chunks.length ? null : new Error('Edge voice closed early'));
    ws.onopen = () => {
      ws.send(`X-Timestamp:${stamp()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n`
        + `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"${FORMAT}"}}}}\r\n`);
      ws.send(`X-RequestId:${id}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${stamp()}Z\r\nPath:ssml\r\n\r\n`
        + `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='${okVoice(voice)}'>`
        + `<prosody pitch='+0Hz' rate='+0%' volume='+0%'>${xml(text)}</prosody></voice></speak>`);
    };
    ws.onmessage = (m) => {
      if (typeof m.data === 'string') { if (/Path:turn\.end/.test(m.data)) finish(); return; }
      const b = Buffer.from(m.data);
      if (b.length < 2) return;
      const n = b.readUInt16BE(0), head = b.subarray(2, 2 + n).toString();
      if (/Path:audio/.test(head) && b.length > 2 + n) chunks.push(b.subarray(2 + n));
    };
  });
}

// ---------------------------------------------------------------- cache (short phrases only, at most ~60 files)
const { init, file } = voiceCache({ synth, ext: '.mp3', keep: 60, name: (text, voice) => `${okVoice(voice)}\n${text}` });

module.exports = { synth, file, init, VOICES, DEFAULT, okVoice };
