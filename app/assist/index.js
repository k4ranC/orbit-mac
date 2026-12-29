// Orbit's own assistant functions (ported from Atlas): wires the tools, the scheduler and the Settings panel's
// account controls into the main process. main.js calls init() once the app is ready.
const os = require('os');
const path = require('path');
const data = require('./data');
const keychain = require('./keychain');
const tools = require('./tools');
const scheduler = require('./scheduler');
const google = require('./google');
const icloud = require('./icloud');
const mail = require('./mail');
const outbox = require('./outbox');
const phone = require('./phone');
const secretary = require('./secretary');
const geminiKeys = require('./gemini-keys');
const geminiFallback = require('./gemini-fallback');
const { createReplies } = require('./replies');
const { createDrafter } = require('./drafter');

// a Gemini key, or the paid one's monthly limit, was changed in Settings
function geminiChanged(which) {
  geminiKeys.changed(which);
  geminiFallback.reset();
  require('./gemini-tts').wake();
  require('./lyra').recheck().catch(() => {});
}

let replies = null;
let H = null; // hooks from main.js: { notice(payload), openExternal(url) }

async function run(name, args = {}) {
  const t = tools.byName.get(name);
  if (!t || !t.run) throw new Error(`Unknown tool ${name}`);
  scheduler.noteActive();
  const out = await t.run(args || {});
  if (out && (out.__image || out.__images)) return out; // a screenshot: scripts/orbit-mcp.js hands it to Claude as an image
  return typeof out === 'string' ? out : JSON.stringify(out, null, 1);
}

function init({ ipcMain, userData, notice, openExternal, powerMonitor, electron, screenFor, windowForUse, prefsChanged, runner, usageLog, planLimits, chats, uncover, recover }) {
  H = { notice, openExternal };
  require('./screen').init(electron, screenFor);
  require('./hands').init(electron, { uncover, recover }); // click, type and scroll in other apps (Accessibility); uncover: Orbit full screen steps aside
  data.init(path.join(userData, 'assist'));
  require('./lyra').init({ ipcMain, windowForUse }); // live voice: the Gemini key and connection stay in this process
  // Gemini falling back (to another voice, key or setup) is said in Orbit and pushed to the phone, never spoken; and
  // the paid key's state and estimated cost are there for Settings and Usage
  const geminiSays = (text) => {
    H.notice({ kind: 'info', by: 'Orbit', title: 'Gemini', text });
    phone.push(text, 'Orbit: Gemini').catch((e) => console.warn('[orbit] Gemini push:', e.message));
  };
  geminiKeys.onUse(geminiSays);
  geminiFallback.onTell(geminiSays);
  ipcMain.handle('gemini:status', () => geminiKeys.status(require('./lyra').isPaid()));
  const hooks = { notice: (p) => H.notice(p), phone: (text, title, urgent) => phone.push(text, title, urgent) };
  scheduler.start(hooks);
  outbox.init({ file: path.join(userData, 'assist', 'outbox.json'), mail, notice: hooks.notice, push: hooks.phone });
  powerMonitor?.on('resume', () => outbox.outbox().wake());
  require('./revision-calendar').start(scheduler); // the exam revision plan: a new day, and its study times in the calendar
  require('./orbit-calendar').start(scheduler); // reminders, shown in the "Orbit" calendar
  require('./checks').start(hooks, scheduler); // the morning brief and watch_for: only when switched on in Settings
  // drafted replies to mail for you@example.com (replies.js): written by a Claude run with no tools, sent only from their Allow card
  let hello = {}; // the claude command and the user's name, from the interface's own settings (src/comet-link.js)
  ipcMain.on('comet:hello', (_e, h) => { hello = h || {}; });
  const command = () => String(hello.command || 'claude');
  const replyTo = String(data.prefs().replyAddress || '').trim(); // a changed address counts from the next start
  replies = createReplies({
    file: path.join(userData, 'assist', 'replies.json'), address: replyTo, dir: require('../expand-home')(data.prefs().replyFolder),
    mail, notice: hooks.notice, push: hooks.phone, on: () => !!replyTo && data.prefs().replyDrafts, user: () => String(hello.name || 'The user').slice(0, 40),
    write: createDrafter({ open: runner.open, stop: runner.stop, cwd: path.join(userData, 'assist'), command, used: () => usageLog.track({ kind: 'claude', command: command() }), note: planLimits.note }),
  });
  try { replies.recover(); } catch (e) { console.warn('[orbit] replies:', e.message); }
  scheduler.extra.push(() => { replies.tick(); });
  // Evolve's suggestions: a Claude run with no tools, like the drafts
  const evolve = require('./evolve');
  evolve.init({ notice: hooks.notice, ready: () => !!hello.command, think: createDrafter({ open: runner.open, stop: runner.stop, cwd: path.join(userData, 'assist'), command, used: () => usageLog.track({ kind: 'claude', command: command() }), note: planLimits.note }) });
  scheduler.extra.push(() => { evolve.tick(tools.evolveKnows()); });
  // Warden: its line is said only when no live conversation is on, so nothing talks over Lyra or Atlas
  require('./warden').init({ start: process.platform === 'darwin', notice: hooks.notice, say: (t) => { if (!require('./lyra').isOn()) require('./secretary').say(t).catch(() => {}); } });
  // Night shift: tomorrow's study pack, written by a Claude run that can only read the module files
  const night = require('./night');
  night.init({ notice: hooks.notice, ready: () => !!hello.command, write: createDrafter({ open: runner.open, start: runner.start, stop: runner.stop, cwd: path.join(userData, 'assist'), command, used: () => usageLog.track({ kind: 'claude', command: command() }), note: planLimits.note, limit: 15 * 60e3 }) });
  scheduler.extra.push((now) => { night.tick(now); });
  // study chats: a note for the revision plan once one has ended, logged only from its card
  const study = require('./study-notes');
  study.init({ dir: path.join(userData, 'voice-chats'), notice: hooks.notice, ready: () => !!hello.command && !require('../freeze').on(), busy: () => require('./lyra').isOn(), think: createDrafter({ open: runner.open, stop: runner.stop, cwd: path.join(userData, 'assist'), command, used: () => usageLog.track({ kind: 'claude', command: command() }), note: planLimits.note }) });
  scheduler.extra.push(() => { study.tick().catch((e) => console.warn('[orbit] study note:', e.message)); });
  // the vault gardener: a quick Claude run with no tools reads the day and answers in words; gardener.js does the writing
  const gardener = require('./gardener');
  gardener.init({
    own: userData, notice: hooks.notice, ready: () => !!hello.command && !require('../freeze').on(), user: () => String(hello.name || 'the user').slice(0, 40),
    chats: async (from, to) => (chats ? chats().since(from, to) : []),
    write: createDrafter({ open: runner.open, stop: runner.stop, cwd: path.join(userData, 'assist'), command, used: () => usageLog.track({ kind: 'claude', command: command() }), note: planLimits.note, limit: 5 * 60e3, model: 'claude-haiku-5-5' }),
  });
  scheduler.extra.push((now) => { gardener.tick(now); });
  ipcMain.on('evolve:opened', (_e, panel) => { try { evolve.opened(panel); } catch (e) { console.warn('[orbit] evolve:', e.message); } });
  powerMonitor?.on('resume', scheduler.noteWake);
  powerMonitor?.on('unlock-screen', scheduler.noteWake);

  ipcMain.handle('assist:tool-info', () => ({ names: tools.names(), sensitive: tools.SENSITIVE, confirm: tools.CONFIRM, renderer: tools.RENDERER, schemas: tools.schemas() }));
  // an email Claude wrote: checked here, shown to the user, and sent only from the confirm card's Allow button
  ipcMain.handle('assist:mail-draft', async (_e, d) => { try { return { ok: true, draft: await mail.draft(d || {}) }; } catch (e) { return { ok: false, error: e.message }; } });
  // with a send time it is kept and sent then (outbox.js); "replaces" is a missed one's card
  ipcMain.handle('assist:send-mail', async (_e, d = {}) => {
    try {
      if (d.replaces) return { ok: true, text: await outbox.outbox().sendMissed(d) };
      if (!d.send_at) return { ok: true, text: await mail.send(d) };
      const x = outbox.outbox().schedule(d);
      return { ok: true, text: `Scheduled for ${x.send_when}: “${x.subject || '(no subject)'}” to ${x.to}` };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  const attempt = (f) => { try { return { ok: true, result: f() }; } catch (e) { return { ok: false, error: e.message }; } };
  ipcMain.handle('assist:outbox', () => attempt(() => outbox.outbox().list()));
  ipcMain.handle('assist:outbox-cancel', (_e, id) => attempt(() => outbox.outbox().cancel(id)));
  ipcMain.handle('assist:outbox-unasked', () => attempt(() => outbox.outbox().unasked()));
  ipcMain.handle('assist:outbox-asked', (_e, id) => attempt(() => outbox.outbox().asked(id)));
  // the drafted replies' cards. what: 'allow', 'no' or 'change' (with words), from the card's own buttons; card: what it showed
  ipcMain.handle('assist:replies', () => attempt(() => replies.waiting()));
  ipcMain.handle('assist:replies-status', () => attempt(() => replies.status()));
  ipcMain.handle('assist:reply-answer', async (_e, what, card, words) => {
    try {
      if (what === 'allow') return { ok: true, text: await replies.allow(card) };
      if (what === 'no') return { ok: true, text: replies.decline(card) };
      if (what === 'change') return { ok: true, text: replies.change(card, words) };
      throw new Error('Not an answer');
    } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('assist:study', () => attempt(() => require('./study-notes').waiting()));
  ipcMain.handle('assist:study-answer', (_e, id, yes) => attempt(() => require('./study-notes').answer(String(id), yes === true)));
  // deleting calendar events: looked up and shown first; delete is called only from an Allow button
  ipcMain.handle('assist:calendar-find', async (_e, args) => { try { return { ok: true, result: await require('./calendar').find(args || {}) }; } catch (e) { return { ok: false, error: e.message }; } });
  ipcMain.handle('assist:calendar-delete', async (_e, events) => { try { return { ok: true, result: await require('./calendar').remove(events) }; } catch (e) { return { ok: false, error: e.message }; } });
  // the keyboard focus, noted before an Allow prompt takes it (assist/hands.js)
  ipcMain.handle('assist:hold', async (_e, name) => {
    try { return { id: await require('./hands').hold(name) }; } catch (e) { return { error: String(e.message || e) }; }
  });
  // held: that note's id, for an Allowed step: the focus goes back first, and if it can't the step is not done
  ipcMain.handle('assist:run', async (_e, name, args, held) => {
    try {
      if (held !== undefined) await require('./hands').restore(held, ['type_text', 'press_keys', 'do_steps'].includes(name));
      return { result: await run(name, args) };
    } catch (e) { return { error: String(e.message || e) }; }
  });
  // clicking and typing: whether this is the final step that pays, sends, posts or deletes (then the interface asks
  // the user first). For do_steps: the first such step, { index, tool, args }, or false
  ipcMain.handle('assist:risky', (_e, name, args) => require('./hands').risky(name, args || {}));
  ipcMain.handle('assist:prefs', (_e, patch) => {
    if (!patch) return data.prefs();
    const p = data.setPrefs(patch);
    if ('geminiPaidLimit' in patch) geminiChanged('limit');
    try { prefsChanged?.(patch); } catch (e) { console.warn('[orbit] settings:', e.message); }
    return p;
  });
  // credentials go straight to the keychain; the panel only ever learns whether each one is set
  ipcMain.handle('assist:secrets', () => keychain.status());
  ipcMain.handle('assist:set-secret', async (_e, key, value) => {
    try {
      // the same key twice would share one project's limits, so the second would be no use
      if (key === 'gemini.paidKey' && value && value === (await keychain.get('gemini.apiKey'))) throw new Error('That is the free key again. The paid key has to come from a separate Google project with billing on.');
      await keychain.set(key, value);
      if (key.startsWith('icloud.')) icloud.forget();
      if (key.startsWith('gemini.')) geminiChanged(key);
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('assist:google-client-file', () => google.hasClientFile());
  ipcMain.handle('assist:google-import-client', async () => {
    try { await google.importClientFile(); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('assist:google-sign-in', async () => {
    try { await google.signIn((url) => H.openExternal(url)); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('assist:google-sign-out', async () => { await google.signOut(); return { ok: true }; });
  // a real read, so a mistyped password shows up while the user is still in Settings
  ipcMain.handle('assist:test', async (_e, what) => {
    try {
      if (what === 'google') { const n = await google.calendarNames(); return { ok: true, text: `Signed in: ${n.length} calendar${n.length === 1 ? '' : 's'}` }; }
      if (what === 'icloud') { icloud.forget(); const n = await icloud.names(); return { ok: true, text: `Signed in: ${n.length} calendar${n.length === 1 ? '' : 's'}` }; }
      if (what === 'phone') return (await phone.push('Test from Orbit', 'Orbit')) ? { ok: true, text: 'Sent a test push: check your phone.' } : { ok: false, error: 'No ntfy topic saved yet.' };
      if (what === 'lyra') return await require('./lyra').test();
      if (what === 'paid') return await require('./lyra').test('gemini.paidKey');
      if (what === 'mail') { const a = await mail.accounts(); return { ok: true, text: typeof a === 'string' ? a : 'Accounts: ' + a.map((x) => x.account || x.error).join(', ') }; }
      return { ok: false, error: 'Nothing to test' };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('assist:stop-alarm', () => scheduler.stopAlarm());
  // Atlas's voice (secretary.js): the Mac voices to pick from, a sample for Settings, and something the interface
  // has to announce (a CourseSite sweep that finished), worded by him, said and shown where Orbit is in use
  ipcMain.handle('assist:voices', async () => ({ voices: await secretary.voices(), atlas: await secretary.best('atlas'), lyra: await secretary.best('lyra'), speaker: secretary.speaker(), edge: secretary.edgeVoices(), edgeDefault: secretary.edgeDefault, engine: secretary.engine(), geminiVoice: secretary.geminiVoice(), geminiModel: secretary.geminiModel }));
  ipcMain.handle('assist:say-sample', (_e, who, voice) => secretary.sample(['atlas', 'lyra', 'custom', 'edge', 'engine'].includes(who) ? who : undefined, String(voice || '')));
  ipcMain.handle('assist:announce', (_e, a = {}) => {
    if (a.kind !== 'coursesite') return { ok: false };
    const text = secretary.sweep(String(a.status || ''), String(a.summary || ''));
    secretary.say(text).catch(() => {});
    if (a.push) phone.push(text, secretary.pushTitle('CourseSite'), false).catch(() => {});
    return { ok: true, text, by: secretary.name() };
  });
  // the shared memory (memory.js): the Memory view reads, adds, edits and deletes; the live voice reads it at the start
  // of a conversation (only into the setup sent to the model already in use). Passwords and secrets are refused.
  const memory = require('./memory');
  const memTry = (f) => { try { return { ok: true, ...f() }; } catch (err) { return { ok: false, error: err.message }; } };
  ipcMain.handle('memory:all', () => memory.all());
  ipcMain.handle('memory:context', (_e, user) => memory.context(String(user || 'the user')));
  ipcMain.handle('memory:add', (_e, section, text, by) => memTry(() => ({ entry: memory.add(section, text, ['you', 'lyra', 'atlas', 'claude'].includes(by) ? by : 'you') })));
  ipcMain.handle('memory:edit', (_e, id, text) => memTry(() => ({ entry: memory.edit(String(id), text) })));
  ipcMain.handle('memory:remove', (_e, id) => memTry(() => memory.remove(String(id))));
  ipcMain.handle('assist:habit',(_e, name, done) => tools.byName.get(done ? 'habit_done' : 'habit_later').run({ name }));
  // Lyra cancels countdowns without a confirm card: timers only, never a reminder or an alarm
  ipcMain.handle('lyra:cancel-timer', (_e, which) => require('./personal').cancelTimer(which));
  ipcMain.on('assist:active', () => scheduler.noteActive());
}

module.exports = { init, run, names: tools.names, stop: () => { scheduler.stop(); outbox.stop(); require('./screen').stop(); require('./lyra').stop(); } };
