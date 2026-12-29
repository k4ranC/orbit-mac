// Atlas, Orbit's chief of staff, speaks for everything Orbit says by itself: reminders, timers, alarms, deadline and
// exam countdowns, habit nudges, the morning brief, watch_for alerts, CourseSite sweeps and the wording of phone pushes.
// Who he is lives in src/personas.js (the interface); this is the main process's half: his wording, and the free
// voice that says it: his own Gemini voice, the same as his live one (gemini-tts.js), else Microsoft Edge's neural
// en-GB-RyanNeural (edge-tts.js), else the Mac's own British voice. Settings → Assistant → "Spoken by" can hand the
// speaking to Lyra or to a voice of your own instead: then the plain wording is used.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const data = require('./data');
const mac = require('./macos');
const T = require('./time');

const NAMES = { atlas: 'Atlas', lyra: 'Lyra', custom: 'Orbit' };
// The best free voice installed on this Mac for each (macOS's own; the Premium and Enhanced ones are free downloads in
// System Settings → Accessibility → Spoken Content). Daniel ships with every Mac, so Atlas always has a calm British man.
const PICKS = {
  atlas: ['Daniel (Premium)', 'Daniel (Enhanced)', 'Daniel', 'Oliver (Premium)', 'Jamie (Premium)', 'Oliver (Enhanced)', 'Jamie (Enhanced)', 'Oliver', 'Jamie', 'Arthur (Premium)', 'Arthur (Enhanced)', 'Arthur'],
  lyra: ['Serena (Premium)', 'Kate (Premium)', 'Ava (Premium)', 'Zoe (Premium)', 'Serena (Enhanced)', 'Kate (Enhanced)', 'Ava (Enhanced)', 'Zoe (Enhanced)', 'Samantha (Enhanced)', 'Serena', 'Kate', 'Moira', 'Karen', 'Samantha'],
};

let cache = null;
// the voices `say` knows on this Mac: [{ name, lang }]
function voices() {
  cache ||= new Promise((resolve) => execFile('say', ['-v', '?'], { timeout: 10000, maxBuffer: 4e6 }, (err, out) => {
    if (err) { cache = null; return resolve([]); }
    resolve(String(out).split('\n').map((l) => /^(.+?)\s+([a-z]{2,3}[_-][A-Za-z0-9]+)\s+#/.exec(l)).filter(Boolean).map((m) => ({ name: m[1].trim(), lang: m[2] })));
  }));
  return cache;
}
async function best(who) {
  const have = new Set((await voices()).map((v) => v.name));
  const pick = (PICKS[who] || []).find((n) => have.has(n));
  // Atlas is British: failing the list, any other en_GB voice, never an American one
  return pick || (who === 'atlas' ? (await voices()).find((v) => /^en[_-]GB$/i.test(v.lang))?.name : '') || '';
}

// who speaks Orbit's own announcements: 'atlas' (the default), 'lyra' or 'custom' (Settings → Assistant → Voice)
function speaker() { const s = data.prefs().sayAs; return NAMES[s] ? s : 'atlas'; }
const name = (who = speaker()) => NAMES[who];
async function voiceFor(who = speaker()) {
  const p = data.prefs();
  if (who === 'custom') return p.voice || '';
  return (who === 'atlas' ? p.atlasSayVoice : p.lyraSayVoice) || (await best(who)) || (who === 'atlas' ? '' : p.voice) || '';
}
// Atlas's own voice, one voice everywhere: by default his Gemini voice (gemini-tts.js), the same prebuilt voice as
// his live conversation and the Huddle (Settings → Live voice → Atlas; Orus by default, src/personas.js). The engine
// is Settings → Assistant → "Atlas speaks with" (prefs.atlasEngine): 'gemini' (default), 'edge' (Microsoft Edge's
// free neural voice, en-GB-RyanNeural, as the old Atlas had: edge-tts.js) or 'mac'. Only for Atlas (Lyra and a voice
// you pick stay on the Mac). The chain is Gemini → Edge → the British Mac voice, so reminders and alarms never go
// silent. Only the sentence being spoken is sent, and never one that looks like it holds a secret (a password, code
// or key): that one is said by the Mac voice.
const edge = require('./edge-tts');
const gem = require('./gemini-tts');
const fallback = require('./gemini-fallback'); // dropping from Gemini is said on screen and on the phone
const SECRETISH = /\b(passwords?|passcodes?|pin|api[ -]?keys?|tokens?|secrets?|one[- ]time code|verification code|otp|2fa|cvv|sort code|account number)\b|[A-Za-z0-9_\-+/=]{24,}|\d{6,}/i;
const sendOK = (text) => !SECRETISH.test(String(text));
const ENGINES = ['gemini', 'edge', 'mac'];
// the engine picked; before there was a picker, "Edge neural voice" off meant nothing leaves the Mac, and still does
function engine() {
  const p = data.prefs();
  return ENGINES.includes(p.atlasEngine) ? p.atlasEngine : p.edgeTts === false ? 'mac' : 'gemini';
}
const edgeVoice = () => edge.okVoice(data.prefs().edgeVoice);
// Atlas's Gemini voice: the one set for him under Live voice, else his default in src/personas.js (read from there,
// so the interface and this side never disagree)
let personaVoice = null;
function atlasDefault() {
  if (personaVoice) return personaVoice;
  try {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'personas.js'), 'utf8');
    personaVoice = /liveVoice:\s*'([A-Za-z-]+)'[^\n]*livePref:\s*'atlasLiveVoice'/.exec(src)?.[1] || gem.DEFAULT_VOICE;
  } catch { personaVoice = gem.DEFAULT_VOICE; }
  return personaVoice;
}
const geminiVoice = () => gem.okVoice(String(data.prefs().atlasLiveVoice || '').trim() || atlasDefault());
let cacheReady = false;
function caches() {
  if (!cacheReady && data.dir()) { const d = path.join(data.dir(), 'voice-cache'); edge.init(d); gem.init(d); cacheReady = true; }
}
function edgeFetch(voice) { return (text) => { caches(); return edge.file(text, voice); }; }
const NAMED = { edge: 'the Edge voice', mac: 'the Mac voice' };
const dropped = (to, why = 'Gemini had an error', until = 0) => fallback.fell('speech', { what: "Atlas's Gemini voice", to: NAMED[to], why, until });
// the chain for an engine: each step tried in turn; all failing → the Mac voice (mac.sayFile). used: who spoke it.
function chain(eng, { edgeName = edgeVoice(), gemName = geminiVoice(), used = null } = {}) {
  const steps = [];
  // (failed: mac.sayFile calls it if the sound won't play)
  if (eng === 'gemini') steps.push(['gemini', async (t) => { caches(); return { ...(await gem.file(t, gemName)), failed: () => dropped('mac', "its audio couldn't be played") }; }]);
  if (eng === 'gemini' || eng === 'edge') steps.push(['edge', edgeFetch(edgeName)]);
  return async (text) => {
    let lost = null; // why Gemini didn't say it
    for (const [n, f] of steps) {
      try {
        const r = await f(text);
        if (used) used.by = n;
        if (lost) dropped(n, lost.why, lost.until);
        return r;
      } catch (e) { if (n === 'gemini') lost = e; } // on to the next
    }
    if (used) used.by = 'mac';
    if (lost) dropped('mac', lost.why, lost.until);
    throw new Error('No neural voice');
  };
}
// says it in whichever voice is right for who (macVoice: the Mac voice, also the last fallback)
function speakAs(text, who, macVoice) {
  const eng = who === 'atlas' ? engine() : 'mac';
  if (eng !== 'mac' && sendOK(text)) return mac.sayFile(text, chain(eng), macVoice);
  return mac.say(text, macVoice);
}

// Comet's voice (comet/speaker.js), out of the same engines. pick: 'quick' (the Edge voice Atlas falls back to: the
// first word comes soonest), 'atlas' (his engine and its whole chain), 'lyra' or 'mac' (their Mac voices). With Atlas set
// to "Mac voice only", nothing Comet says leaves the Mac either. → { macVoice, fetch }: fetch(text) as sayFile wants it,
// or null for the Mac voice alone; a sentence that may hold a secret is refused, so the Mac voice says it.
async function forComet(pick) {
  const mine = pick === 'atlas' ? engine() : pick === 'quick' && engine() !== 'mac' ? 'edge' : 'mac';
  const say = mine === 'mac' ? null : chain(mine);
  return {
    macVoice: await voiceFor(pick === 'lyra' ? 'lyra' : 'atlas'),
    // comet/speaker.js gave up waiting for this voice
    slow: () => { if (mine === 'gemini') fallback.fell('comet', { what: "Comet's Gemini voice", to: 'the Mac voice', why: 'Gemini took too long' }); },
    fetch: say && ((text) => (sendOK(text) ? say(text) : Promise.reject(new Error('Kept on this Mac')))),
  };
}

// said out loud (when Settings → Assistant → Speak out loud is on); resolves once it has been said
async function say(text, who = speaker()) {
  if (data.prefs().speak === false) return;
  return speakAs(text, who, await voiceFor(who));
}
// a sample, for Settings (said even with Speak out loud off: it was asked for). who 'engine': Atlas's line through
// his engine's chain; 'edge': in an Edge voice (voice: its name); otherwise in the Mac voice
const LINES = {
  atlas: 'Good morning. Three things today, the first at ten. I shall keep an eye on the rest.',
  lyra: "Hey, it's Lyra. This is how I'll sound when I remind you of things.",
  custom: 'This is the voice Orbit uses for reminders and nudges.',
};
async function sample(who = speaker(), voice = '') {
  // who 'engine': Atlas's line through the very chain his announcements take (voice: the engine to try, else the
  // one picked); it says plainly when a step fell back, so a silent failure isn't mistaken for his own voice
  if (who === 'engine') {
    const eng = ENGINES.includes(voice) ? voice : engine();
    if (eng === 'gemini') gem.wake(); // asked for: try Google now even if it is resting after an error
    const used = { by: '' };
    const macV = await voiceFor('atlas');
    if (eng === 'mac') { await mac.say(LINES.atlas, macV); return { ok: true, voice: macV || 'the Mac voice', by: 'mac' }; }
    await mac.sayFile(LINES.atlas, chain(eng, { used }), macV);
    // (none: stopped before it was fetched)
    if (!used.by || used.by === eng) return { ok: true, voice: eng === 'gemini' ? geminiVoice() : edgeVoice(), by: used.by };
    const why = eng === 'gemini' ? `Gemini's voice wasn't available (no key, the free tier's limit for now, or no connection)` : `Couldn't reach Microsoft's voice service`;
    return { ok: false, by: used.by, error: `${why}, so ${used.by === 'edge' ? 'the Edge voice' : 'the Mac voice'} said it. Atlas falls back the same way for reminders and alarms.` };
  }
  if (who === 'edge') {
    const name = edge.okVoice(voice || data.prefs().edgeVoice);
    let ok = true;
    // the preview says plainly when it fell back, so a silent failure isn't mistaken for the Edge voice
    await mac.sayFile(LINES.atlas, async (t) => { try { return await edgeFetch(name)(t); } catch (e) { ok = false; throw e; } }, await voiceFor('atlas'));
    return ok ? { ok: true, voice: name } : { ok: false, error: `Couldn't reach Microsoft's voice service, so the Mac voice said it. Atlas uses the Mac voice whenever that happens.` };
  }
  const v = voice || (await voiceFor(who));
  const line = LINES[who] || 'Hello.';
  mac.say(line, v); // the Mac voice row's preview: always the Mac voice (the Edge row has its own)
  return { ok: true, voice: v || 'the system voice' };
}

// ---------------------------------------------------------------- his wording
const A = () => speaker() === 'atlas';
const end = (s) => (/[.!?…]$/.test(String(s).trim()) ? String(s).trim() : `${String(s).trim()}.`);
const lower = (s) => String(s).replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()); // "Call Mum" → "call Mum"
const morning = () => new Date().getHours() < 12;

// what a reminder, timer or alarm says (r: the reminder; late: it was due while the Mac was asleep)
function reminder(r) {
  const plain = r.late ? `Earlier reminder: ${r.text}` : r.text;
  if (!A()) return plain;
  if (r.kind === 'timer') return r.text === 'Your timer is up' ? 'Your timer is up.' : `Time's up: ${end(lower(r.text))}`;
  return r.late ? `This one was due earlier: ${end(lower(r.text))}` : `A reminder: ${end(lower(r.text))}`;
}
// an alarm's first ring (and every fourth)
function alarm(text) {
  if (!A()) return text;
  return text === 'Time to wake up' ? (morning() ? 'Good morning. Time to get up.' : 'Your alarm.') : `${morning() ? 'Good morning. ' : ''}${end(text)}`;
}
const NAGS = {
  plain: ['Are you awake?', 'Time to get up.', 'Still waiting on you.', 'Stop the alarm in Orbit when you are up.'],
  atlas: ['It is time.', 'Still waiting on you.', "Do get up. The day won't run itself.", 'Stop the alarm in Orbit when you are up.'],
};
const nag = (i) => (A() ? NAGS.atlas : NAGS.plain)[i % 4];
const gaveUp = () => (A() ? "I'll stop the alarm there." : "I'll stop the alarm there.");
// a deadline or exam coming up (x: the deadline, hours: how long until it is due)
function deadline(x, hours) {
  const plain = `${x.title} for ${x.module} is due in ${T.span(hours)}.`;
  if (!A()) return plain;
  if (/exam|test/i.test(x.kind || '')) return hours <= 3 ? `Your ${x.module} ${x.kind} is in ${T.span(hours)}. Good luck.` : `A countdown: your ${x.module} ${x.kind}, ${x.title}, is in ${T.span(hours)}.`;
  return hours <= 3 ? `${x.title} for ${x.module} is due in ${T.span(hours)}. Time to wrap it up.` : `${x.title} for ${x.module} is due in ${T.span(hours)}.`;
}
function habit(h) {
  if (!A()) return h.again ? `Did you get to ${h.text} today?` : `Have you done ${h.text} yet?`;
  return h.again ? `One more check on ${h.text} today. Did it happen?` : `A quick check: have you done ${h.text} yet?`;
}
const briefOpen = () => (A() ? 'Good morning.' : 'Good morning.');
const briefClose = () => (A() ? ' That is all for now.' : '');
function watched(kind, text, own) {
  if (own) return own; // the words they gave the rule, as they are
  if (!A()) return kind === 'mail' ? `New email: ${text}` : `New in your calendar: ${text}`;
  return kind === 'mail' ? `New mail: ${end(text)}` : `New in your calendar: ${end(text)}`;
}
// a CourseSite sweep that finished (status: done | error | stopped; summary: its first line)
function sweep(status, summary = '') {
  const s = String(summary || '').replace(/[*_`#>\[\]]/g, '').trim().slice(0, 240);
  if (!A()) return status === 'done' ? `The CourseSite sweep is done.${s ? ` ${end(s)}` : ''}` : `The CourseSite sweep ${status === 'stopped' ? 'was stopped' : 'ran into a problem'}.`;
  if (status === 'done') return `The CourseSite sweep is done.${s ? ` ${end(s)}` : ''} The report is on screen.`;
  return status === 'stopped' ? 'The CourseSite sweep was stopped.' : 'The CourseSite sweep ran into a problem. The details are on screen.';
}
// a phone push's title: who it is from, and what (ntfy titles are plain ASCII)
const pushTitle = (what) => `${name()}: ${what}`;

module.exports = { voices, best, edgeVoices: () => edge.VOICES, edgeDefault: edge.DEFAULT, engine, geminiVoice, geminiModel: gem.MODEL, speaker, name, voiceFor, forComet, say, sample, reminder, alarm, nag, gaveUp, deadline, habit, briefOpen, briefClose, watched, sweep, pushTitle };
