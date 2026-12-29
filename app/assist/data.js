// Orbit's own assistant data (reminders, notes, habits, deadlines, preferences...): small JSON files in Orbit's
// user-data folder (~/Library/Application Support/Orbit/assist). Never credentials: those are in the keychain.
const fs = require('fs');
const path = require('path');

let DIR = null;
function init(dir) { DIR = dir; fs.mkdirSync(DIR, { recursive: true }); }
const file = (name) => path.join(DIR, name + '.json');

function load(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return structuredClone(fallback); }
}
function save(name, value) {
  const f = file(name), tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1));
  fs.renameSync(tmp, f); // a crash mid-write never leaves half a file
}
// read, change, write back in one go
function update(name, fallback, fn) { const v = load(name, fallback); const r = fn(v); save(name, v); return r; }

// ---- preferences (non-secret), edited in Settings → Assistant
const PREF_DEFAULTS = {
  voice: '',                 // a macOS `say` voice for sayAs 'custom'; '' = the system voice
  speak: true,               // say reminders, timers, alarms and nudges out loud
  sayAs: 'atlas',            // who speaks them (secretary.js): 'atlas' (his wording), 'lyra' or 'custom' (plain wording)
  atlasSayVoice: '',         // Atlas's Mac voice; '' = the best free male voice installed (Daniel at least)
  lyraSayVoice: '',          // Lyra's Mac voice; '' = the best free female voice installed
  atlasEngine: '',           // what says Atlas's announcements (secretary.js): 'gemini' (his live Gemini voice,
                             // gemini-tts.js), 'edge' or 'mac'; '' = 'gemini', or 'mac' if edgeTts was turned off.
                             // Gemini falls back to Edge, then the Mac voice; only the sentence spoken is sent
  edgeTts: true,             // the old on/off for the Edge voice, kept only so "off" (nothing leaves the Mac) carries over
  edgeVoice: '',             // the Edge voice (edge-tts.js); '' = en-GB-RyanNeural, the old Atlas's
  city: '',             // for the weather when no place is given
  universityAccount: '',     // the university account's name in Apple Mail (Mail → Settings → Accounts)
  senderNames: {}, // the name an email from each address goes out under
  checks: false,             // scheduled checks (morning brief, watch_for): off by default, so they don't double up with Atlas
  warden: 'off',             // while studying: 'off', 'nudge' (says so) or 'lock' (hides the app), for what is on wardenList (warden.js)
  wardenList: 'YouTube, Instagram, TikTok, Netflix, Reddit, X, Discord, Steam', // apps, and sites as their window titles name them
  night: true,               // each night Claude writes the next day's study pack from the revision plan (night.js)
  nightFiles: true,          // it may read the module's own folder on the Desktop (never graded coursework)
  evolve: false,             // its suggestions are changes to Orbit's code, which this copy can't make (evolve.js)
  studyNotes: true,          // after a live study chat, draft a note for the revision plan to confirm (study-notes.js)
  gardener: true,            // once a night Claude files the day's facts, decisions and corrections in the Obsidian vault (gardener.js)
  gardenerAt: '03:00',       // files the day before; a Mac asleep or off then does it when next on
  replyDrafts: false,        // draft a reply to each new email to replyAddress and ask before sending it (replies.js); not tied to checks
  replyAddress: '',          // the address whose mail gets drafted replies
  replyFolder: '',           // the folder with replies-and-follow-up.md and email-templates.md, which the drafts follow
  briefAt: '08:00',
  // Atlas's time spine (planning.js), part of scheduled checks: the day's plan, reviews and early warnings
  studyTargetMin: 120,       // study minutes planned a day (more with an exam within a week, less on a packed day); 0 = none
  evening: true,             // the evening review
  reviewAt: '21:00',
  weekly: true,              // the weekly review
  weeklyDay: 0,              // 0 = Sunday … 6 = Saturday
  weeklyAt: '18:00',
  warnings: true,            // early warnings as they come up (overdue, clashes, bunched deadlines, people)
  alarmGiveUpMin: 10,
  // Lyra (live voice, Gemini Live): Settings → Lyra
  lyraModel: 'gemini-live-1',// Google's current Live model; change it here if Google renames it
  lyraVoice: '',             // Lyra's Gemini voice; '' = hers in src/personas.js (Aoede), or another prebuilt one
  atlasLiveVoice: '',        // Atlas's Gemini voice when he is the live voice; '' = his in src/personas.js (Orus)
  lyraIdle: 120,             // seconds of nobody talking before the conversation ends itself
  lyraBarge: 0.03,           // how loud you must be to cut in over her on speakers (headphones need no more than talking)
  geminiPaidLimit: 5,        // US dollars a month the paid Gemini key may cost, by Orbit's estimate (gemini-keys.js); 0 = never use it
  // Comet (comet/index.js), the companion beside the pointer: Settings → Comet
  comet: false,              // off until switched on, since it needs its own permissions
  cometKey: 'Control+Alt+Space', // held to talk, tapped to type; with Shift it dictates (comet/logic.js hotkey)
  cometVoice: 'quick',       // 'quick' (Edge, soonest), 'atlas' (his engine), 'lyra' or 'mac' (Mac voices): secretary.js forComet
  cometVoiceReplies: false,  // also say the answer aloud; off: a text bubble only
  cometSize: 1,
  cometBlock: '1Password, Bitwarden, Keychain Access, Passwords', // apps it never looks at or types in
  diveSpeed: 'balanced',     // Dive (comet/dive.js, ⌃⌥D): 'fast', 'balanced' or 'careful'
};
function prefs() {
  const p = load('prefs', {});
  // Atlas's default voice was Charon, now Orus: a saved 'Charon' was the old default, so it becomes '' (= Orus)
  if (/^\s*charon\s*$/i.test(p.atlasLiveVoice || '')) { p.atlasLiveVoice = ''; save('prefs', p); }
  // the gardener's default was 21:30, now 03:00: a saved '21:30' was the old default, unless chosen since (setPrefs)
  if (p.gardenerAt === '21:30' && !p.gardenerAtChosen) { delete p.gardenerAt; save('prefs', p); }
  return { ...PREF_DEFAULTS, ...p };
}
function setPrefs(patch = {}) {
  const cur = load('prefs', {});
  for (const k of Object.keys(PREF_DEFAULTS)) if (k in patch) cur[k] = patch[k];
  if ('gardenerAt' in patch) cur.gardenerAtChosen = true;
  save('prefs', cur);
  return prefs();
}

// What is deleted from the data above is kept here, one line each, so nothing is lost for good: deleted.jsonl beside
// the other files. Only ever added to. Written before the deletion is saved, so a failure here keeps the item.
function trash(from, item) {
  if (item !== undefined) fs.appendFileSync(path.join(DIR, 'deleted.jsonl'), JSON.stringify({ at: new Date().toISOString(), from, item }) + '\n', { mode: 0o600 });
}

const id = () => Math.random().toString(36).slice(2, 8);

const dir = () => DIR;

module.exports = { init, dir, load, save, update, prefs, setPrefs, id, trash };
