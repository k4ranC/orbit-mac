// The live voice (Lyra, or Atlas when he is picked: src/personas.js): speech-to-speech with Gemini Live, straight
// from Orbit (no laptop, no Python, no local models).
// This side holds the API key (macOS keychain) and the WebSocket to Google, so the key never reaches the interface
// and is never logged: the interface (src/lyra.js) does the microphone, the playback, the echo gate, pausing, the
// tools and the hand-off to Claude, and passes Gemini's messages through here. It also counts the free-tier usage.
const fs = require('fs');
const os = require('os');
const path = require('path');
const keychain = require('./keychain');
const data = require('./data');
const freeze = require('../freeze');
const keys = require('./gemini-keys');
const prices = require('./gemini-prices');
const fallback = require('./gemini-fallback');

const ENDPOINT = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const REST = 'https://generativelanguage.googleapis.com/v1beta/models/';
// Google's current Live model (Gemini API docs, December 2026): gemini-live-1, stable, on the free tier.
const DEFAULT_MODEL = 'gemini-live-1';
// Free-tier limits as Google's rate-limits page lists them (per project). A connection counts as a request.
const FREE = {
  'gemini-live-1': { rpm: 5, tpm: 65000, rpd: 20, concurrent: 5 },
  'gemini-4-live': { tpm: 65000 },
};

let E = null;                 // electron (main process): BrowserWindow, webContents, globalShortcut, systemPreferences
let H = null;                 // { windowForUse() }
// The open connections: id → { ws, owner, line }. A conversation has one line ('solo'); the Huddle has one per
// voice ('lyra' and 'atlas'), so two at once from the same window, and so does Atlas's visit to a conversation with
// Lyra (src/atlas-in.js: 'atlas' beside 'solo', 'phone-atlas' beside 'phone'). Another window's conversation is closed first.
const conns = new Map();
// (On the paid key it also has what it used and hasn't been counted yet: see meter.)
let conn = 0;
const MAX_LINES = 4; // two for the Mac (the Huddle, or Lyra and a visit from Atlas) and two for the phone
const forPhone = (line) => line.startsWith('phone');
let state = { on: false, phase: 'off', owner: null };
const minute = [];            // [time, tokens] over the last minute, for tokens per minute

const clean = keys.scrub; // never let a key out
const today = () => require('./time').day(new Date());

// ---------------------------------------------------------------- usage (assist/lyra-usage.json)
function usage(fn) {
  return data.update('lyra-usage', { days: {} }, (u) => {
    const d = (u.days[today()] ||= { connections: 0, sessions: 0, seconds: 0, tokens: 0 });
    const r = fn ? fn(d, u) : null;
    const keep = Object.keys(u.days).sort().slice(-31); // a month is plenty
    u.days = Object.fromEntries(keep.map((k) => [k, u.days[k]]));
    return r;
  });
}
function summary() {
  const model = data.prefs().lyraModel || DEFAULT_MODEL;
  const u = data.load('lyra-usage', { days: {} });
  const d = u.days[today()] || { connections: 0, sessions: 0, seconds: 0, tokens: 0 };
  const now = Date.now();
  while (minute.length && now - minute[0][0] > 60e3) minute.shift();
  const week = Object.entries(u.days).filter(([k]) => k >= require('./time').day(new Date(now - 6 * 864e5))).map(([, v]) => v);
  return {
    model, limits: FREE[model] || null,
    today: { ...d, minutes: Math.round(d.seconds / 6) / 10 },
    tokensThisMinute: minute.reduce((n, [, t]) => n + t, 0),
    week: { sessions: week.reduce((n, v) => n + v.sessions, 0), minutes: Math.round(week.reduce((n, v) => n + v.seconds, 0) / 6) / 10, tokens: week.reduce((n, v) => n + v.tokens, 0) },
  };
}

// ---------------------------------------------------------------- the connection
function send(wc, channel, ...args) { if (wc && !wc.isDestroyed()) wc.send(channel, ...args); }
function closeOne(id, code = 1000) { const c = conns.get(id); conns.delete(id); if (c) { leftover(c); try { c.ws.close(code); } catch {} paidLight(); } }
// every line, or those `which` picks
function closeWs(which = () => true) { for (const [id, c] of [...conns]) if (which(c)) closeOne(id); }

// ---- the free key and the paid one (gemini-keys.js)
// With the first two close codes the interface connects again, and gets whichever key is right; the others end the call
// (FROZEN: the user froze Orbit).
const TO_PAID = 4290, TO_FREE = 4291, NO_MORE = 4292, FROZEN = 4293;
const QUOTA = /RESOURCE_EXHAUSTED|\b429\b|quota|rate.?limit/i;
const START = 0.02;           // dollars that must be left this month for a paid conversation to begin
const BACK_AFTER = 60e3;      // a conversation stays on the paid key at least this long, so it doesn't hop about
const PAID = 'paid:';         // a session belongs to the key it was made with: a paid one's resumption handle says so
const isPaid = () => [...conns.values()].some((c) => c.paid);
function shout() { for (const w of E.BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('lyra:state', state); }
function paidLight() { if (state.on && !!state.paid !== isPaid()) { state = { ...state, paid: isPaid() }; shout(); } }
// ends a connection, telling the interface why
function handOver(id, code, reason = '') {
  const c = conns.get(id);
  if (!c) return;
  c.told = true;
  closeOne(id);
  send(c.owner, 'lyra:closed', id, code, reason);
}
function leavePaid(id, c, why) { keys.freeReady(c.model) ? handOver(id, TO_FREE) : handOver(id, NO_MORE, why); }
// Gemini falling back during a call (gemini-fallback.js)
const fellBack = (kind, to, why, until) => fallback.fell(kind, { what: 'The live voice', to, why, until });
// A full setup (src/lyra.js, setup) that closes before it is ready is tried again without the optional parts.
const refused = new Map(); // line → when its full setup didn't go through
function ready(c) {
  if (c.paid) fellBack('live-key', 'your paid Gemini key', "the free key's allowance is used up", keys.freeUntil(c.model));
  else fallback.ok('live-key');
  if (c.full) { refused.delete(c.line); return fallback.ok('live-setup'); }
  if (Date.now() - (refused.get(c.line) || 0) < 60e3) fellBack('live-setup', 'a basic setup (without proactive listening or long-conversation memory)', "the full one didn't go through");
  refused.delete(c.line);
}
function charge(usd) { try { keys.add('live', usd); return true; } catch { return false; } }
// What a paid connection costs, added up as Google reports it. It ends once another turn like this one would pass the
// limit, or if the cost can't be written down.
function meter(id, c, msg) {
  const sc = msg.serverContent;
  for (const p of sc?.modelTurn?.parts || []) if (p.inlineData?.data) c.out += p.inlineData.data.length * 0.75 / 48000;
  for (const f of msg.toolCall?.functionCalls || []) c.tools.add(f.id);
  for (const i of msg.toolCallCancellation?.ids || []) c.tools.delete(i);
  if (sc?.modelTurn || sc?.inputTranscription) c.turnOver = c.billed = false;
  if (sc?.turnComplete) c.turnOver = true;
  if (!msg.usageMetadata) return;
  c.billed = true;
  c.in = c.out = 0;
  const usd = prices.live(c.model, msg.usageMetadata) || 0;
  if (!charge(usd)) {
    const why = "Orbit can't write its record of paid Gemini spending";
    if (keys.freeReady(c.model)) fellBack('live-paid', 'the free Gemini key', why);
    return leavePaid(id, c, why);
  }
  const why = keys.paidNo(c.model, usd);
  if (!why) return;
  for (const [i, o] of [...conns]) if (o.paid) leavePaid(i, o, why);
  keys.tellFull(c.model);
}
// sound Google hadn't reported on when the connection ended
function leftover(c) {
  if (!c.paid || !(c.in + c.out > 0)) return;
  charge(prices.liveSound(c.model, c.in, c.out) || 0);
  c.in = c.out = 0;
}
// the paid key was changed or removed, or its limit lowered: a conversation on it stops using it if it must
async function recheck() {
  if (!isPaid()) return;
  const gone = !(await keys.paidKey());
  for (const [id, c] of [...conns]) {
    const why = !c.paid ? '' : gone ? 'The paid Gemini key was removed' : keys.paidNo(c.model);
    if (why) leavePaid(id, c, why);
  }
}
// Google closed a connection, giving `reason`: whether the other key can take over → [code, reason]
async function closedBy(c, code, reason) {
  if (!c.paid) {
    if (!QUOTA.test(reason) || !(await keys.paidKey())) return [code, reason]; // as without a paid key
    keys.freeOut(c.model, keys.retryAt(reason));
    const why = keys.paidNo(c.model, START);
    if (why) keys.tellFull(c.model);
    return why ? [NO_MORE, why] : [TO_PAID, ''];
  }
  const status = QUOTA.test(reason) ? 429 : /credit|billing|api.?key|unauthori|permission|denied/i.test(reason) ? 403 : 0;
  if (!status) return [code, reason];
  keys.paidRefused(status, reason);
  if (!keys.freeReady(c.model)) return [NO_MORE, keys.paidNo(c.model)];
  fellBack('live-paid', 'the free Gemini key', keys.paidNo(c.model) || 'Google turned the paid key down');
  return [TO_FREE, ''];
}
function paidNote() {
  let sum = '';
  try { sum = ` Estimated this month: ${keys.money(keys.spent().total)} of ${keys.money(keys.limit())}.`; } catch {}
  return `Gemini's free allowance is used up, so this is on your paid key until the free one is back.${sum}`;
}

async function connect(e, setup = {}, line = 'solo') {
  if (typeof WebSocket !== 'function') return { ok: false, error: 'This Electron has no WebSocket' };
  const model = String(data.prefs().lyraModel || DEFAULT_MODEL).replace(/^models\//, '').trim();
  if (!/^[a-z0-9][a-z0-9.\-]*$/i.test(model)) return { ok: false, error: `"${model}" is not a model name` };
  const k = await keys.pick(model, START);
  if (k.none) return { ok: false, error: 'No Gemini API key yet: add one in Settings → Live voice.' };
  if (k.why) return { ok: false, error: `Gemini's free allowance is used up for now. ${k.why}.` };
  if (freeze.on()) return { ok: false, error: `${freeze.WHY}.` }; // (after the last wait, so none slips through)
  const paid = k.tier === 'paid', handle = setup.sessionResumption?.handle;
  const fresh = !!handle && handle.startsWith(PAID) !== paid; // the session to resume belongs to the other key
  if (handle) setup = { ...setup, sessionResumption: fresh ? {} : { handle: paid ? handle.slice(PAID.length) : handle } };
  line = /^(solo|lyra|atlas|phone|phone-atlas)$/.test(String(line)) ? String(line) : 'solo';
  const owner = e.sender;
  // a reconnect replaces its own line; one window at a time. The phone's conversation ('phone', run by the main window
  // for the iPhone: src/phone-voice.js) is apart: it and a conversation on the Mac don't end each other.
  closeWs((c) => forPhone(line) === forPhone(c.line) && (c.owner !== owner || c.line === line));
  if (conns.size >= MAX_LINES) return { ok: false, error: 'Too many live connections are open' };
  const id = ++conn;
  watchOwner(owner);
  const w = new WebSocket(`${ENDPOINT}?key=${encodeURIComponent(k.key)}`);
  w.binaryType = 'arraybuffer';
  const c = { ws: w, owner, line, model, paid, in: 0, out: 0, tools: new Set(), turnOver: false, billed: false, since: Date.now(), told: false, full: !!setup.proactivity, ready: false };
  conns.set(id, c);
  paidLight();
  const mine = () => conns.get(id)?.ws === w;
  const dec = new TextDecoder();
  w.onopen = () => {
    if (!mine()) return;
    w.send(JSON.stringify({ setup: { ...setup, model: `models/${model}` } }));
    if (!paid) usage((d) => { d.connections++; }); // (these count what the free tier has left)
  };
  w.onmessage = (m) => {
    if (!mine()) return;
    let msg;
    try { msg = JSON.parse(typeof m.data === 'string' ? m.data : dec.decode(m.data)); } catch { return; }
    const t = msg.usageMetadata?.totalTokenCount;
    if (t && !paid) { minute.push([Date.now(), t]); usage((d) => { d.tokens += t; }); }
    const u = msg.sessionResumptionUpdate;
    if (paid && u?.newHandle) u.newHandle = PAID + u.newHandle;
    send(owner, 'lyra:msg', id, msg);
    if (msg.setupComplete) { c.ready = true; ready(c); }
    if (!paid) return;
    meter(id, c, msg);
    // the free allowance is back: carry on there, between turns
    if (mine() && c.turnOver && c.billed && !c.tools.size && Date.now() - c.since > BACK_AFTER && keys.freeReady(model)) handOver(id, TO_FREE);
  };
  w.onerror = () => {}; // the close that follows says why
  w.onclose = async (ev) => {
    const was = mine();
    if (was) { conns.delete(id); leftover(c); paidLight(); }
    if (c.told) return;
    let code = ev.code, reason = clean(ev.reason);
    if (was) [code, reason] = await closedBy(c, code, reason);
    if (was && c.full && !c.ready && code < 4000 && !QUOTA.test(reason) && !/api.?key|unauthori|permission|denied/i.test(reason)) refused.set(c.line, Date.now());
    send(owner, 'lyra:closed', id, code, clean(reason).slice(0, 300));
  };
  return { ok: true, id, model, fresh, paid, note: paid ? paidNote() : '' };
}

// a free check of the key and the model: reading the model's details costs no allowance
async function test(which = 'gemini.apiKey') {
  await keys.paidKey(); // (from here on neither key can show in an error)
  const k = await keychain.get(which);
  if (!k) return { ok: false, error: 'No key saved yet.' };
  const model = String(data.prefs().lyraModel || DEFAULT_MODEL).replace(/^models\//, '');
  try {
    const r = await fetch(REST + encodeURIComponent(model), { headers: { 'x-goog-api-key': k } });
    if (r.ok) { const j = await r.json(); return { ok: true, text: `Key works. ${j.displayName || model} is available.` }; }
    if (r.status === 400 || r.status === 401 || r.status === 403) return { ok: false, error: 'Google refused the key. Check it in AI Studio → API keys.' };
    if (r.status === 404) return { ok: false, error: `The key works, but Google has no model "${model}". Check the model name.` };
    return { ok: false, error: `Google answered ${r.status}.` };
  } catch (e) { return { ok: false, error: 'Could not reach Google: ' + clean(e.message) }; }
}

// ---------------------------------------------------------------- a chat's tutor rules, for continuing it by voice
// The CLAUDE.md files Claude Code would read for an agent's folder (it and those above it, up to the home folder),
// with the Markdown files they @import. Read only; nothing outside the home folder.
const RULES_CAP = 16000;
function instructions(_e, folder) {
  const home = fs.realpathSync(os.homedir());
  const expand = (p) => (p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);
  const inHome = (p) => p === home || p.startsWith(home + path.sep);
  let dir;
  try { dir = fs.realpathSync(expand(String(folder || ''))); } catch { return null; }
  if (!inHome(dir) || dir === home) return null;
  const seen = new Set(), parts = [];
  const read = (file, depth) => {
    let real, text;
    try {
      real = fs.realpathSync(file);
      if (!inHome(real) || !/\.md$/i.test(real) || seen.has(real)) return;
      text = fs.readFileSync(real, 'utf8').slice(0, 100000);
    } catch { return; }
    seen.add(real);
    parts.push(`# ${path.relative(home, real)}\n${text.trim()}`);
    if (depth) for (const m of text.matchAll(/(?:^|\s)@([^\s`]+\.md)\b/gi)) read(path.resolve(path.dirname(real), expand(m[1])), depth - 1);
  };
  // the agent's own folder first, so a long parent file can't push its rules out
  for (let d = dir; d !== home && inHome(d); d = path.dirname(d)) for (const n of ['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md']) read(path.join(d, n), 2);
  const all = parts.join('\n\n');
  return { text: all.slice(0, RULES_CAP), truncated: all.length > RULES_CAP };
}

// ---------------------------------------------------------------- switching on and off
// mode: 'toggle' (start; resume if paused; else end) or 'end'
function toggle(from, mode = 'toggle') {
  // a running conversation is handled by whichever window owns it; otherwise it starts on the screen the click came
  // from, or for the shortcut the screen Orbit is in use on
  const ownerWc = state.on && state.owner != null ? E.webContents.fromId(state.owner) : null;
  if (ownerWc && !ownerWc.isDestroyed()) return send(ownerWc, 'lyra:toggle', mode);
  if (state.on) setState(null, { on: false }); // its window went away mid-conversation
  if (mode === 'end') return;
  send(from || H.windowForUse?.()?.webContents, 'lyra:toggle', mode);
}

// the owner says how it is going; every screen's status light follows
function setState(sender, s = {}) {
  const was = state.on;
  // who: which live voice is speaking (lyra or atlas, or huddle for both), so every screen's chip wears their name and colour
  // guest: Atlas, answering for a moment in Lyra's conversation
  state = { on: !!s.on, guest: s.on && s.guest === 'atlas' ? 'atlas' : null, phase: String(s.phase || (s.on ? 'listening' : 'off')), owner: s.on && sender ? sender.id : null, who: ['lyra', 'atlas', 'huddle'].includes(s.who) ? s.who : null, paid: !!s.on && isPaid() };
  if (!was && state.on) usage((d) => { d.sessions++; });
  if (s.seconds > 0) usage((d) => { d.seconds += Math.round(s.seconds); });
  if (!state.on) closeWs((c) => !forPhone(c.line) &&(!sender || c.owner === sender)); // (the phone's ends by itself)
  shout();
}

// A window that goes away (closed, or its renderer crashed or was killed) ends its conversation and closes its
// sockets, the phone's line included: nothing is left to hear them. Watched once per webContents (it used to be
// once per 'on' report, so a long call piled up listeners), and a crash counts as well as a close.
function watchOwner(wc) {
  if (!wc || wc.orbitLyraWatched) return;
  wc.orbitLyraWatched = true;
  const sid = wc.id; // read now: a destroyed webContents can't be asked
  const gone = () => {
    if (state.owner === sid) setState(null, { on: false });
    closeWs((c) => c.owner === wc);
  };
  wc.once('destroyed', gone);
  wc.on?.('render-process-gone', gone); // (the tests' stand-in for a window has no on)
}

function init({ ipcMain, windowForUse }) {
  E = require('electron'); H = { windowForUse };
  ipcMain.handle('lyra:connect', connect);
  ipcMain.on('lyra:send', (e, id, msg) => {
    const c = conns.get(id);
    if (!c || c.owner !== e.sender || c.ws.readyState !== 1) return;
    if (c.paid) {
      const sound = msg?.realtimeInput?.audio?.data;
      if (sound) c.in += sound.length * 0.75 / 32000;
      for (const f of msg?.toolResponse?.functionResponses || []) c.tools.delete(f.id);
    }
    try { c.ws.send(JSON.stringify(msg)); } catch {}
  });
  ipcMain.on('lyra:close', (e, id) => { if (conns.get(id)?.owner === e.sender) closeOne(id); });
  // the Huddle's cut in: from its panel on any screen, or ⌃⌥K from any app, to the window running the call
  const cut = () => { const w = state.on && state.owner != null ? E.webContents.fromId(state.owner) : null; if (w && !w.isDestroyed()) send(w, 'lyra:cut'); };
  ipcMain.on('lyra:cut', cut);
  ipcMain.handle('lyra:instructions', instructions);
  ipcMain.handle('lyra:usage', () => summary());
  ipcMain.on('lyra:toggle', (e, mode) => toggle(e.sender, mode === 'end' ? 'end' : 'toggle'));
  ipcMain.handle('lyra:mic', async () => {
    if (process.platform !== 'darwin') return true;
    if (E.systemPreferences.getMediaAccessStatus('microphone') === 'granted') return true;
    try { return await E.systemPreferences.askForMediaAccess('microphone'); } catch { return false; }
  });
  ipcMain.on('lyra:state', (e, s) => {
    if (s?.on) watchOwner(e.sender);
    setState(e.sender, s || {});
  });
  ipcMain.handle('lyra:get-state', () => state);
  if (!E.globalShortcut.register('Control+Alt+L', () => toggle(null))) console.warn('[orbit] could not register ⌃⌥L for Lyra');
  if (!E.globalShortcut.register('Control+Alt+K', cut)) console.warn('[orbit] could not register ⌃⌥K for the Huddle');
}

function stop() { closeWs(); }
// a freeze: every conversation ends, the Huddle's and the phone's too
function freezeAll() { for (const id of [...conns.keys()]) handOver(id, FROZEN); }

module.exports = { init, stop, freezeAll, test, recheck, isPaid, isOn: () => state.on, DEFAULT_MODEL };
