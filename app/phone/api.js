// What a paired phone may ask Orbit for: the operations listed here, with only the arguments listed here. Everything
// else is refused. Three kinds:
//   run   done at once: reading, and adding or ticking off the user's own things
//   ask   deletes or sends: the first call only answers with a card saying exactly what would happen. It is done when
//         the phone comes back with that card's id and "Allow" (allow(), below), using what the Mac kept, not what the
//         phone says the second time
//   page  answered by the interface in Orbit's main window, which owns chats, tasks, cards and the Board
//         (src/phone-link.js, which has its own list too)
// There is no terminal, no screen, no clicking or typing, no files, no settings and no keys here, on purpose. (What Lyra and
// Atlas may do on the Mac for someone on the phone goes through Claude, held to src/phone-rules.js.)
const crypto = require('crypto');
const { day } = require('../assist/time');

const text = (max = 300, need = false) => ({ is: 'text', max, need });
const TEXT = text(300, true), OPT = text(300), LONG = text(8000, true), ID = text(80, true);
const NUM = { is: 'num' }, YES = { is: 'bool' };
const ASK_LIFE = 5 * 60e3, MAX_ASKS = 10;

// arguments as declared, and nothing more
function clean(spec, given) {
  const out = {}, a = given && typeof given === 'object' && !Array.isArray(given) ? given : {};
  for (const [k, s] of Object.entries(spec)) {
    let v = Object.hasOwn(a, k) ? a[k] : undefined;
    if (s.is === 'list') { v = Array.isArray(v) ? v.slice(0, s.max).map((x) => String(x).slice(0, 80)) : undefined; if (v) out[k] = v; continue; }
    if (v == null || v === '' || typeof v === 'object') { if (s.need) throw new Error(`Missing: ${k.replace(/_/g, ' ')}`); continue; }
    if (s.is === 'num') { v = +v; if (!Number.isFinite(v)) throw new Error(`${k.replace(/_/g, ' ')} must be a number`); } else if (s.is === 'bool') v = v === true || v === 'true';
    else {
      v = String(v);
      if (v.length > s.max) throw new Error(`${k.replace(/_/g, ' ')} is too long`);
      if (s.need && !v.trim()) throw new Error(`Missing: ${k.replace(/_/g, ' ')}`);
    }
    out[k] = v;
  }
  return out;
}

// deps: tool(name, args) runs one of assist/tools.js; load(name, fallback) reads the assistant's data;
//   memory: assist/memory.js; mail: assist/mail.js; outbox(): assist/outbox.js; wardrobe: { load, get, remove, photoFile }; attachments;
//   page(op, args) asks the main window; changed(): something the desktop shows changed
function createApi(deps, now = Date.now) {
  const { tool, calendar: calendarOps, load, memory, mail, outbox, wardrobe, attachments, page, readFile } = deps;
  const asks = new Map(); // id → { device, op, args, at }
  const cache = new Map();
  // slow, rarely changing answers (weather, calendars) are kept a while, so opening the app is light on the Mac
  async function kept(key, ms, f) {
    const had = cache.get(key);
    if (had && now() - had.at < ms) return had.value;
    const value = f(); // the promise itself is kept, so two phones asking together share one read
    cache.set(key, { at: now(), value });
    if (cache.size > 60) cache.delete(cache.keys().next().value);
    try { return await value; } catch (e) { if (cache.get(key)?.value === value) cache.delete(key); throw e; }
  }
  const forget = (...starts) => { for (const k of [...cache.keys()]) if (starts.some((s) => k.startsWith(s))) cache.delete(k); };
  const list = (v) => (Array.isArray(v) ? v : []); // the tools answer in words when there is nothing
  const said = (v) => (typeof v === 'string' ? v : '');
  // one slow or broken part (a calendar that is offline) never holds up the rest of a screen
  const part = (f, ms = 15000) => {
    let t;
    return Promise.race([Promise.resolve().then(f), new Promise((_, no) => { t = setTimeout(() => no(new Error('That is taking too long')), ms); })])
      .then((data) => ({ data }), (e) => ({ error: String(e.message || e).slice(0, 200) })).finally(() => clearTimeout(t));
  };

  const calendar = (a) => kept(`cal:${JSON.stringify(a)}`, 120e3, async () => {
    const r = await tool('get_calendar', a);
    return Array.isArray(r) ? { events: r } : typeof r === 'string' ? { events: [], note: r } : { events: list(r.events), warning: r.unavailable ? `Couldn't read: ${list(r.unavailable).map((x) => (typeof x === 'string' ? x : x?.name || x?.account || 'a calendar')).join(', ')}` : '' };
  });
  const weather = () => kept('weather', 600e3, () => tool('get_weather', {}));
  // straight from the data, for the exact time (the tool gives it in words)
  const reminders = () => load('reminders', []).filter((r) => r.kind !== 'study').sort((a, b) => a.when - b.when).map((r) => ({ id: r.id, kind: r.kind || 'reminder', text: r.text, at: r.when, repeat: r.repeat || '' }));
  const deadlines = async (a) => list(await tool('list_deadlines', a));
  const find = async (rows, id, what) => { const x = list(await rows).find((r) => r.id === id); if (!x) throw new Error(`${what} is already gone`); return x; };

  const RUN = {
    // ---- everything the first screen shows, in one answer
    // Freeze (freeze.js): the user's own button, both ways
    frozen: [{}, () => ({ on: deps.freeze.on() })],
    freeze: [{ on: { is: 'bool', need: true } }, (a) => { deps.freeze.set(a.on); return a.on ? 'Every AI is stopped' : 'Thawed'; }],

    today: [{}, async () => {
      const d = day(new Date(now()));
      const [plan, cal, sky, due, study, habits, warn] = await Promise.all([
        part(() => tool('day_plan', {})), part(() => calendar({ start: `${d}T00:00`, end: `${d}T23:59` })), part(weather),
        part(() => deadlines({ days: 14 })), part(() => tool('study_status', {})), part(async () => list(await tool('list_habits', {}))),
        part(() => kept('warn', 300e3, async () => list(await tool('early_warnings', {})))),
      ]);
      return { date: d, now: now(), plan, calendar: cal, weather: sky, deadlines: due, study, habits, warnings: warn, reminders: { data: reminders() } };
    }],
    calendar: [{ start: text(20, true), end: text(20, true) }, (a) => calendar(a)],
    add_event: [{ title: TEXT, start: text(20, true), end: text(20), location: OPT, description: text(2000) }, async (a) => { const r = await tool('create_event', a); forget('cal:', 'warn'); return r; }],
    weather: [{}, weather],

    reminders: [{}, () => ({ items: reminders(), now: now() })],
    add_reminder: [{ text: TEXT, when: text(20, true), repeat: text(10) }, (a) => tool('set_reminder', a)],
    set_timer: [{ minutes: NUM, seconds: NUM, label: OPT }, (a) => tool('set_timer', a)],
    set_alarm: [{ minutes: NUM, at_time: text(20), label: OPT }, (a) => tool('set_alarm', a)],
    stop_alarm: [{}, () => tool('stop_alarm', {})],
    apple_reminders: [{}, async () => list(await tool('apple_reminders', {})).map((r) => ({ id: r.id, title: r.title, due: r.due, list: r.list }))],
    add_apple_reminder: [{ title: TEXT, due: text(20) }, (a) => tool('add_apple_reminder', a)],
    complete_apple_reminder: [{ which: text(200, true) }, (a) => tool('complete_apple_reminder', a)],

    deadlines: [{ days: NUM, include_done: YES }, (a) => deadlines({ days: 120, ...a })],
    add_deadline: [{ module: TEXT, title: TEXT, due: text(20), kind: text(30), weight: NUM }, async (a) => { const r = await tool('add_deadline', a); forget('warn'); return r; }],
    complete_deadline: [{ which: ID, done: YES }, async (a) => { const r = await tool('complete_deadline', a); forget('warn'); return r; }],

    habits: [{}, async () => list(await tool('list_habits', {}))],
    habit_done: [{ name: TEXT }, (a) => tool('habit_done', a)],

    notes: [{ query: OPT, module: OPT }, async (a) => list(await tool('find_notes', { ...a, limit: 80 }))],
    add_note: [{ module: OPT, text: LONG }, (a) => tool('add_note', a)],
    capture: [{ text: text(2000, true), kind: text(10), module: OPT }, (a) => tool('capture', a)],

    planner: [{}, async () => { const r = await tool('plan_list', {}); return Array.isArray(r) ? { items: r } : typeof r === 'string' ? { items: [] } : { items: list(r.items), grades: r.grades }; }],
    add_plan: [{ kind: text(10, true), title: TEXT, module: OPT, value: NUM, weight: NUM, date: text(20), note: text(2000) }, (a) => tool('plan_add', a)],
    update_plan: [{ ref: ID, value: NUM, note: text(2000), done: YES }, (a) => tool('plan_update', a)],

    ventures: [{}, async () => list(await tool('venture_list', {})).map(({ folder, ...v }) => v)], // no paths on this Mac
    add_venture: [{ name: TEXT, summary: text(1000), next_action: OPT }, (a) => tool('venture_add', a)],
    update_venture: [{ ref: ID, status: text(20), stage: text(20), next_action: OPT }, (a) => tool('venture_update', a)],

    study: [{}, async () => ({ status: await tool('study_status', {}), week: await tool('study_summary', { days: 7 }) })],
    start_study: [{ module: TEXT, minutes: NUM, break_minutes: NUM, blocks: NUM }, (a) => tool('start_study', a)],
    stop_study: [{}, () => tool('stop_study', {})],

    follow_ups: [{}, async () => list(await tool('follow_ups', {}))],
    follow_up_done: [{ which: ID }, (a) => tool('follow_up_done', a)],
    log_contact: [{ name: TEXT }, (a) => tool('log_contact', a)],

    memory: [{}, () => memory.all()],
    add_memory: [{ section: text(20, true), text: text(500, true) }, (a) => { memory.add(a.section, a.text, 'you'); return 'Added'; }],
    edit_memory: [{ id: ID, text: text(500, true) }, (a) => { memory.edit(a.id, a.text); return 'Saved'; }],

    mail_accounts: [{}, () => kept('accounts', 600e3, async () => list(await tool('mail_accounts', {})).filter((a) => a.account).map((a) => ({ account: a.account, university: !!a.university })))],
    mail: [{ account: text(100), query: text(200), unread_only: YES, days: NUM, in_trash: YES }, async (a) => {
      const r = await tool('search_mail', { ...a, days: Math.min(60, a.days || 14), limit: 30 });
      return Array.isArray(r) ? { messages: r } : typeof r === 'string' ? { messages: [], note: r } : { messages: list(r.messages), warning: list(r.problems).join('. ') };
    }],
    read_mail: [{ id: text(500, true) }, (a) => tool('read_mail', a)],
    mark_mail_read: [{ id: text(500, true) }, (a) => tool('mark_mail_read', a)],
    archive_mail: [{ id: text(500, true) }, (a) => tool('archive_mail', a)],
    restore_mail: [{ id: text(500, true) }, (a) => tool('restore_mail', { ids: [a.id] })],

    scheduled_mail: [{}, () => outbox().list()],

    wardrobe: [{}, () => { const w = wardrobe.load(); return { items: w.items.map(({ id, name, category, colour, occasions, seasons, notes, photo, worn }) => ({ id, name, category, colour, occasions, seasons, notes, photo: !!photo, worn: (worn || []).slice(-1)[0] || '' })), outfits: w.outfits.map(({ id, name, items, notes }) => ({ id, name, items, notes })) }; }],
    wore: [{ items: { is: 'list', max: 12 }, outfit: text(40) }, async (a) => tool('wardrobe_worn', a)],
  };

  // → { title, detail, yes } for the card; the last function does it. Each looks the thing up first, so the card
  // names what is really there, and does it by exact id.
  const note = (id) => find(load('notes', []), id, 'That note');
  const ASK = {
    // even from its own Delete button: the phone asks first (the email goes to Trash, so it can be put back)
    delete_mail: [{ id: text(500, true) }, async () => ({ title: 'Move this email to Trash?', detail: 'It goes to Trash, so you can put it back from there.', yes: 'Move to Trash' }), (a) => tool('delete_mail', { ids: [a.id] })],
    delete_note: [{ id: ID }, async (a) => { const n = await note(a.id); return { title: 'Delete this note?', detail: `${n.module}: ${n.text.slice(0, 400)}`, yes: 'Delete' }; }, async (a) => { await note(a.id); return tool('delete_note', a); }],
    cancel_reminder: [{ which: ID }, async (a) => { const r = await find(reminders(), a.which, 'That'); return { title: `Cancel this ${r.kind}?`, detail: `${r.text}\n${new Date(r.at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`, yes: 'Cancel it' }; },
      async (a) => { await find(reminders(), a.which, 'That'); return tool('cancel_reminder', a); }],
    remove_deadline: [{ which: ID }, async (a) => { const x = await find(deadlines({ days: 3650, include_done: true }), a.which, 'That deadline'); return { title: 'Delete this deadline?', detail: `${x.module}: ${x.title}\n${x.due}`, yes: 'Delete' }; },
      async (a) => { await find(deadlines({ days: 3650, include_done: true }), a.which, 'That deadline'); forget('warn'); return tool('remove_deadline', a); }],
    delete_event: [{ title: TEXT, day: text(10, true), calendar: text(100) }, async (a) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(a.day)) throw new Error('Which day?');
      const r = await calendarOps.find(a);
      if (!r.events.length) throw new Error(r.problems.join('. ') || 'Nothing matched that title on that day.');
      return { title: 'Delete from your calendar?', detail: r.text, yes: 'Allow', args: { events: r.events } };
    }, async (a) => {
      const r = await calendarOps.remove(a.events);
      forget('cal:', 'warn');
      return r.problems ? `${r.deleted.length} deleted. ${r.problems.join('. ')}` : `Deleted ${r.deleted.length}`;
    }],
    remove_plan: [{ ref: ID }, async (a) => { const x = await find(load('planner', []), a.ref, 'That'); return { title: `Delete this ${x.kind}?`, detail: x.title, yes: 'Delete' }; }, async (a) => { await find(load('planner', []), a.ref, 'That'); return tool('plan_remove', a); }],
    remove_memory: [{ id: ID }, async (a) => { const x = await find(Object.values(memory.all().sections).flatMap((s) => s.entries), a.id, 'That entry'); return { title: 'Delete this from the shared memory?', detail: x.text, yes: 'Delete' }; },
      async (a) => { await find(Object.values(memory.all().sections).flatMap((s) => s.entries), a.id, 'That entry'); return memory.remove(a.id); }],
    delete_clothes: [{ id: ID }, async (a) => { const x = await find(wardrobe.load().items, a.id, 'That item'); return { title: 'Delete from your wardrobe?', detail: `${x.name}\nThe item and its photo are deleted for good.`, yes: 'Delete' }; }, async (a) => `${wardrobe.remove(a.id).name} was deleted`],
    cancel_scheduled: [{ id: ID }, async (a) => { const x = outbox().get(a.id); return { title: 'Cancel this scheduled email?', detail: `${x.subject || '(no subject)'}\nTo: ${x.to}\n${x.send_when}`, yes: 'Cancel it' }; }, async (a) => outbox().cancel(a.id)],
    // the draft is checked and settled now (the account included); what the card shows is what is sent
    send_mail: [{ account: text(100), to: text(1000, true), cc: text(1000), subject: text(500), body: text(50000, true) }, async (a) => {
      const d = await mail.draft(a);
      return { title: `Send this email from ${d.from}?`, detail: `From: ${d.from_name ? `${d.from_name} <${d.from}>` : d.from} (${d.account === 'gmail' ? 'Gmail' : d.account})\nTo: ${d.to}${d.cc ? `\nCc: ${d.cc}` : ''}\nSubject: ${d.subject || '(none)'}\n\n${d.body}`, yes: 'Send', args: d };
    }, (a) => mail.send(a)],
  };

  // the ones the main window answers, and what each may be given
  const PAGE = {
    // (all_chats, chat and chat_earlier only read, whichever chat it is: src/chats.js)
    chats: {}, all_chats: { query: text(200), kind: text(10), limit: NUM }, chat: { name: text(120, true) }, chat_earlier: { name: text(120, true), have: NUM }, send: { name: text(120, true), text: text(20000), files: { is: 'list', max: 8 } },
    stop: { name: text(120, true) }, new_chat: { name: text(120, true) },
    tasks: {}, task: { id: ID }, start_task: { agent: text(120, true), task: LONG, large: YES }, cancel_task: { id: ID }, resume_task: { id: ID },
    confirms: {}, confirm: { id: ID, yes: YES, change: text(1000) }, board: {}, remove_card: { id: ID },
  };
  // files uploaded by each phone: a chat message may only carry those
  const uploads = new Map(); // attachment id → { device, info }

  async function run(device, op, given) {
    try {
      if (Object.hasOwn(RUN, op)) { const [spec, f] = RUN[op]; return { result: (await f(clean(spec, given))) ?? 'Done' }; }
      if (Object.hasOwn(ASK, op)) {
        const [spec, card] = ASK[op];
        const args = clean(spec, given), { title, detail, yes, args: settled } = await card(args);
        for (const [k, v] of asks) if (now() - v.at > ASK_LIFE) asks.delete(k);
        while (asks.size >= MAX_ASKS) asks.delete(asks.keys().next().value);
        const id = crypto.randomBytes(12).toString('hex');
        asks.set(id, { device: device.id, op, args: settled || args, at: now() });
        return { ask: { id, title, detail, yes } };
      }
      if (Object.hasOwn(PAGE, op)) {
        const args = clean(PAGE[op], given);
        if (op === 'send') {
          const ids = args.files || [];
          args.files = ids.map((id) => uploads.get(id)).filter((u) => u?.device === device.id).map((u) => u.info);
          if (args.files.length !== ids.length) throw new Error('An attached file is no longer there: add it again');
          if (!args.files.length && !String(args.text || '').trim()) throw new Error('Nothing to send');
          ids.forEach((id) => uploads.delete(id));
        }
        const r = await page(op, args);
        if (r?.error) throw new Error(r.error);
        return { result: r?.result ?? 'Done' };
      }
      return { error: 'That is not something the phone can do' };
    } catch (e) { return { error: String(e.message || e).split('\n')[0].slice(0, 300) }; }
  }
  // the answer to a card: once, by the phone that was asked, within five minutes
  async function allow(device, id, yes) {
    const a = asks.get(id);
    if (!a || a.device !== device.id || now() - a.at > ASK_LIFE) return { error: 'That question has run out. Try again.' };
    asks.delete(id);
    if (!yes) return { result: 'Left as it was' };
    try { const r = await ASK[a.op][2](a.args); return { result: said(r) || 'Done' }; } catch (e) { return { error: String(e.message || e).split('\n')[0].slice(0, 300) }; }
  }
  async function upload(device, name, data) {
    const r = await attachments.add({ name, data });
    if (!r.ok) return r;
    for (const k of [...uploads.keys()].slice(0, -40)) uploads.delete(k);
    uploads.set(r.id, { device: device.id, info: r });
    return { ok: true, id: r.id, name: r.name, kind: r.kind }; // not where it is on the Mac
  }
  async function photo(id) {
    try { const it = wardrobe.get(id); return it.id === id && it.photo ? await readFile(wardrobe.photoFile(id)) : null; } catch { return null; }
  }
  return { run, allow, upload, photo, ops: { run: Object.keys(RUN), ask: Object.keys(ASK), page: Object.keys(PAGE) } };
}

module.exports = { createApi, clean };
