// The study and life desk, ported from Atlas: planner (grades, topics, goals, projects, trips, ideas),
// study sessions, side ventures, people, and staying in touch (cadences and follow-ups).
const data = require('./data');
const personal = require('./personal');
const revision = require('./revision');
const T = require('./time');

const low = (s) => String(s || '').trim().toLowerCase();
const today = () => T.day(new Date());

// ---------------------------------------------------------------- planner
const KINDS = ['grade', 'topic', 'goal', 'project', 'trip', 'idea'];
function planAdd({ kind, title, module = '', value = null, weight = 0, parent = '', area = '', date = '', note = '' }) {
  kind = low(kind);
  if (!KINDS.includes(kind)) throw new Error(`kind must be one of ${KINDS.join(', ')}`);
  if (!String(title || '').trim()) throw new Error('Give it a title');
  const x = { id: data.id(), kind, title: String(title).trim(), module: String(module).trim(), value: value === '' ? null : value, weight: +weight || 0, parent, area, date, note, done: false, added: T.fmt(new Date()) };
  data.update('planner', [], (l) => l.push(x));
  return x;
}
const findIn = (list, ref) => { const r = low(ref); return list.find((x) => x.id === r) || [...list].reverse().find((x) => r && low(x.title).includes(r)); };
function planList({ kind = '', module = '' } = {}) {
  const l = data.load('planner', []).filter((x) => (!kind || x.kind === low(kind)) && (!module || low(x.module).includes(low(module))));
  if (low(kind) === 'grade' || (!kind && l.some((x) => x.kind === 'grade'))) return { items: l, grades: grades() };
  return l.length ? l : 'Nothing on the planner there yet';
}
function planUpdate({ ref, title, value, weight, note, date, done }) {
  return data.update('planner', [], (l) => {
    const x = findIn(l, ref);
    if (!x) return 'Not found';
    for (const [k, v] of Object.entries({ title, value, weight, note, date, done })) if (v !== undefined && v !== null) x[k] = v;
    if (done !== undefined && done !== null) x.doneAt = done ? Date.now() : null; // for Atlas's evening review
    return x;
  });
}
const planRemove = (ref) => data.update('planner', [], (l) => { const x = findIn(l, ref); if (!x) return 'Not found'; data.trash('planner', x); l.splice(l.indexOf(x), 1); return { removed: x.title }; });
// per module: the weighted average of the marks so far (70 on a 10% piece is a 70 average, not a 7)
function grades() {
  const mods = {};
  for (const g of data.load('planner', []).filter((x) => x.kind === 'grade')) {
    const m = (mods[g.module || 'Unfiled'] ||= { points: 0, n: 0, weight: 0, marks: [] });
    const w = +g.weight || 0;
    m.marks.push({ id: g.id, title: g.title, mark: g.value, weight: w });
    m.points += (+g.value || 0) * (w || 1); m.n += w || 1; m.weight += w;
  }
  const out = Object.entries(mods).map(([module, m]) => ({ module, average: m.n ? +(m.points / m.n).toFixed(1) : null, marked_weight: Math.round(m.weight), marks: m.marks }));
  const avgs = out.filter((m) => m.average != null);
  return { modules: out, overall: avgs.length ? +(avgs.reduce((s, m) => s + m.average, 0) / avgs.length).toFixed(1) : null };
}
function capture({ text, kind = 'idea', module = '' }) {
  kind = low(kind) || 'idea';
  if (kind === 'note') return personal.addNote(module || 'General', text);
  return planAdd({ kind, title: text, module, value: kind === 'goal' ? 0 : null, note: kind === 'idea' ? text : '' });
}

// ---------------------------------------------------------------- study sessions
// Two kinds. Untimed, the usual one: the user studies a whole topic however long it takes, so it only counts up, quietly,
// for the reviews: { module, start, open: true, seen (the last sign of studying) }. Timed, only when they ask for a timer:
// focus blocks with breaks, each end announced.
const STUDY = { active: null, log: [] };
const QUIET = 3 * 3600e3; // an untimed session with no sign of studying for this long was forgotten: it ended at the last sign
// when block i starts, in minutes from the start: a longer break (long, if set) follows every second block
const blockAt = (s, i) => i * (s.focus + s.brk) + (s.long ? Math.floor(i / 2) * (s.long - s.brk) : 0);
const focusDone = (s, mins) => { let t = 0; for (let i = 0; i < s.blocks; i++) { const st = blockAt(s, i); t += Math.max(0, Math.min(mins, st + s.focus) - st); } return t; };
const plannedEnd = (s) => s.start + (blockAt(s, s.blocks - 1) + s.focus) * 60e3;
const studied = (s, now) => Math.round(s.open ? Math.max(0, now - s.start) / 60e3 : focusDone(s, (now - s.start) / 60e3)); // minutes
function finish(d, end, complete) {
  const s = d.active, mins = studied(s, end);
  if (mins > 0) d.log.push({ module: s.module, date: T.day(new Date(s.start)), minutes: mins, complete });
  d.log = d.log.slice(-2000);
  d.active = null;
  return { module: s.module, minutes: mins, complete };
}
function settle(d) {
  const s = d.active;
  if (!s) return;
  if (s.open) { if (Date.now() - s.seen >= QUIET) finish(d, s.seen, true); } else if (Date.now() >= plannedEnd(s)) finish(d, plannedEnd(s), true);
}
// whatever is running is logged, and its announcements are called off
function endNow(d) { (d.active.reminders || []).forEach((id) => personal.cancelReminder(id)); return finish(d, Date.now(), !!d.active.open); }
// no timer unless timer or minutes say so (blocks alone don't). A timer with no minutes given has the revision plan's
// rhythm for a module in it (revision.js), else 25 minutes
function studyStart({ module, timer, minutes, break_minutes, long_break, blocks }) {
  if (timer !== true && !(+minutes > 0)) {
    const name = String(module || 'General study').trim(), chat = revision.moduleOf(name); // whose chat goes with it (src/voice-cards.js)
    return data.update('study', STUDY, (d) => {
      settle(d);
      if (d.active) endNow(d);
      d.active = { module: name, start: Date.now(), open: true, seen: Date.now() };
      return { module: name, ...(chat ? { chat } : {}), timer: false };
    });
  }
  const own = minutes ? null : revision.rhythm(module);
  minutes ??= own?.minutes ?? 25; break_minutes ??= own?.break_minutes ?? 5; long_break ??= own?.long_break ?? 0; blocks ??= own?.blocks ?? 1;
  const focus = Math.max(1, +minutes || 25), brk = Math.max(0, +break_minutes || 0), n = Math.max(1, Math.min(12, Math.round(+blocks || 1)));
  const mod = String(module || 'General study').trim(), long = +long_break > brk ? +long_break : 0, shape = { focus, brk, long };
  return data.update('study', STUDY, (d) => {
    settle(d);
    if (d.active) endNow(d);
    const start = Date.now(), ids = [];
    for (let i = 0; i < n; i++) {
      const end = new Date(start + (blockAt(shape, i) + focus) * 60e3), last = i === n - 1, rest = long && i % 2 ? long : brk;
      const text = n === 1 ? `Your ${focus} minutes on ${mod} are up. Well done.` : last ? `That's all ${n} blocks of ${mod} done. Well done.` : `Block ${i + 1} of ${n} on ${mod} is done. Take a ${rest} minute break${rest === long ? ': stand up, get some water, have a walk' : ''}.`;
      ids.push(personal.addReminder(text, end, { kind: 'study' }).id);
      if (!last && rest) ids.push(personal.addReminder(`Break over. Back to ${mod}, block ${i + 2} of ${n}.`, new Date(end.getTime() + rest * 60e3), { kind: 'study' }).id);
    }
    d.active = { module: mod, start, focus, brk, ...(long ? { long } : {}), blocks: n, reminders: ids };
    const chat = revision.moduleOf(mod); // whose chat goes with it (src/voice-cards.js)
    return { module: mod, ...(chat ? { chat } : {}), blocks: n, focus_minutes: focus, ...(n > 1 ? { break_minutes: brk } : {}), ...(long && n > 2 ? { long_break: long } : {}), ends: T.hm(new Date(plannedEnd(d.active))) };
  });
}
function studyStop() {
  return data.update('study', STUDY, (d) => { settle(d); return d.active ? endNow(d) : 'No study session is running'; });
}
// a sign that they are still studying (tools.js, as the revision tools are used). done: they finished or left a topic, and
// a break of any length follows, so an untimed session is logged there: { module, minutes }, or null. A timer runs on
function studySign(done = false) {
  if (!data.load('study', STUDY).active?.open) return null;
  return data.update('study', STUDY, (d) => { settle(d); if (!d.active) return null; if (done) return endNow(d); d.active.seen = Date.now(); return null; });
}
// the studying going on now, or null in a break or with no session (warden.js): { module, left (minutes; null untimed) }
function focus(now = Date.now()) {
  const s = data.load('study', STUDY).active;
  if (!s) return null;
  if (s.open) return now - s.seen < QUIET ? { module: s.module, left: null } : null;
  const mins = (now - s.start) / 60e3;
  for (let i = 0; i < s.blocks; i++) { const st = blockAt(s, i); if (mins >= st && mins < st + s.focus) return { module: s.module, left: Math.ceil(st + s.focus - mins) }; }
  return null;
}
// what was studied, with the session still running as its last line
function rowsOf(d) {
  const s = d.active, mins = s ? studied(s, Date.now()) : 0;
  return mins > 0 ? [...d.log, { module: s.module, date: T.day(new Date(s.start)), minutes: mins, complete: false }] : d.log;
}
const studyLog = () => data.update('study', STUDY, (d) => { settle(d); return rowsOf(d); });
const minutesOn = (d, day) => rowsOf(d).filter((e) => e.date === day).reduce((s, e) => s + e.minutes, 0);
function studyStatus() {
  return data.update('study', STUDY, (d) => {
    settle(d);
    const s = d.active;
    if (!s) return { active: false, today_minutes: minutesOn(d, today()) };
    const chat = revision.moduleOf(s.module);
    const so = { active: true, module: s.module, ...(chat ? { chat } : {}), timer: !s.open, started: T.hm(new Date(s.start)), focus_minutes_so_far: studied(s, Date.now()) };
    if (s.open) return { ...so, today_minutes: minutesOn(d, today()) };
    return { ...so, ends: T.hm(new Date(plannedEnd(s))), minutes_left: Math.max(0, Math.round((plannedEnd(s) - Date.now()) / 60e3)), today_minutes: minutesOn(d, today()) };
  });
}
function studySummary({ days = 7 } = {}) {
  return data.update('study', STUDY, (d) => {
    settle(d);
    const since = T.addDays(-(Math.max(1, +days || 7) - 1)), rows = rowsOf(d).filter((e) => e.date >= since), byModule = {}, byDay = {};
    for (const e of rows) { byModule[e.module] = (byModule[e.module] || 0) + e.minutes; byDay[e.date] = (byDay[e.date] || 0) + e.minutes; }
    return { days: +days || 7, total_minutes: Object.values(byModule).reduce((a, b) => a + b, 0), by_module: byModule, by_day: byDay, sessions: rows.length, today_minutes: byDay[today()] || 0 };
  });
}

// ---------------------------------------------------------------- ventures
const STAGES = ['spec', 'build', 'preview', 'test', 'publish'], STATUSES = ['idea', 'building', 'testing', 'live', 'paused', 'stopped'];
function ventureAdd({ name, summary = '', folder = '', status = 'idea', stage = 'spec', next_action = '', url = '' }) {
  if (!String(name || '').trim()) throw new Error('A venture needs a name');
  const v = { id: data.id(), name: String(name).trim(), summary, folder, status: STATUSES.includes(status) ? status : 'idea', stage: STAGES.includes(stage) ? stage : 'spec', next_action, url, metrics: { asked: 0, tried: 0, trial: 0, would_pay: 0 }, added: T.day(new Date()) };
  data.update('ventures', [], (l) => l.push(v));
  return v;
}
const ventureList = () => { const l = data.load('ventures', []); return l.length ? l : 'No ventures yet'; };
function ventureUpdate({ ref, status, stage, next_action, asked, tried, trial, would_pay }) {
  return data.update('ventures', [], (l) => {
    const r = low(ref), v = l.find((x) => x.id === r || low(x.name).includes(r));
    if (!r || !v) return 'Not found';
    if (STATUSES.includes(status)) v.status = status;
    if (STAGES.includes(stage)) v.stage = stage;
    if (next_action != null && next_action !== '') v.next_action = next_action;
    for (const [k, n] of Object.entries({ asked, tried, trial, would_pay })) if (n != null && n !== '') v.metrics[k] = +n;
    return v;
  });
}

// ---------------------------------------------------------------- people and staying in touch
function rememberPerson({ name, relation = '', notes = '' }) {
  name = String(name || '').trim();
  if (!name) throw new Error('Who?');
  return data.update('people', {}, (db) => {
    const k = low(name), who = db[k] || { name, added: today(), cadence: null, last: null, nudged: null, follow_ups: [] };
    if (relation.trim()) who.relation = relation.trim();
    if (notes.trim()) who.notes = who.notes && !who.notes.includes(notes.trim()) ? `${who.notes}; ${notes.trim()}` : notes.trim();
    who.updated = today();
    db[k] = who;
    return `${who.name}: ${who.relation || 'noted'}`;
  });
}
const listPeople = () => { const l = Object.values(data.load('people', {})).map((p) => ({ name: p.name, relation: p.relation, notes: p.notes, keep_in_touch_days: p.cadence || undefined, last_contact: p.last || undefined })); return l.length ? l : 'No one on file yet'; };
const forgetPerson = (name) => data.update('people', {}, (db) => { if (!db[low(name)]) return `No one called "${name}" on file`; data.trash('people', db[low(name)]); delete db[low(name)]; return 'Forgotten'; });
const person = (db, name) => { const k = low(name); return (db[k] ||= { name: String(name).trim(), added: today(), cadence: null, last: null, nudged: null, follow_ups: [] }); };
const daysSince = (d) => (d ? Math.floor((Date.now() - new Date(d + 'T00:00').getTime()) / 864e5) : null);
function keepInTouch({ name, every_days = 21 }) {
  if (!String(name || '').trim()) throw new Error('Who?');
  return data.update('people', {}, (db) => { const p = person(db, name); p.cadence = Math.max(1, Math.round(+every_days || 21)); p.last ||= today(); return `Watching ${p.name}, every ${p.cadence} days`; });
}
const logContact = ({ name, how = '' }) => data.update('people', {}, (db) => { const p = person(db, name); p.last = today(); p.nudged = null; if (how) p.how = String(how).slice(0, 60); return `Noted: last spoke to ${p.name} today`; });
function remindAbout({ name, what, when = '' }) {
  if (!String(name || '').trim() || !String(what || '').trim()) throw new Error('Need a person and what to ask or tell them');
  return data.update('people', {}, (db) => { person(db, name).follow_ups.push({ id: data.id(), text: String(what).trim(), due: when ? String(when).slice(0, 10) : null, added: today(), done: false }); return `Noted${when ? ' for ' + String(when).slice(0, 10) : ''}`; });
}
function followUps({ name = '' } = {}) {
  const out = [];
  for (const p of Object.values(data.load('people', {}))) { if (name && !low(p.name).includes(low(name))) continue; for (const f of p.follow_ups || []) if (!f.done) out.push({ id: f.id, name: p.name, text: f.text, due: f.due }); }
  return out.length ? out : 'Nothing outstanding';
}
function followUpDone({ which }) {
  const q = low(which);
  if (!q) throw new Error('Which one?');
  return data.update('people', {}, (db) => {
    for (const p of Object.values(db)) for (const f of p.follow_ups || []) {
      if (f.done || !(q === f.id || low(f.text).includes(q) || low(p.name).includes(q))) continue;
      f.done = true; f.done_on = today(); p.last = today(); p.nudged = null; // asking them is contact too
      return `Done: ${f.text}`;
    }
    return 'Nothing matching that is outstanding';
  });
}
function networkStatus() {
  const l = Object.values(data.load('people', {})).filter((p) => p.cadence || (p.follow_ups || []).some((f) => !f.done)).map((p) => ({ name: p.name, every_days: p.cadence, last_contact: p.last, days_since: daysSince(p.last), overdue: !!(p.cadence && daysSince(p.last) >= p.cadence), open_follow_ups: (p.follow_ups || []).filter((f) => !f.done).length }));
  return l.length ? l.sort((a, b) => (b.days_since || 0) - (a.days_since || 0)) : 'No relationships watched yet';
}
const stopWatching = (name) => data.update('people', {}, (db) => { const p = db[low(name)]; if (!p?.cadence) return 'Was not watching them'; p.cadence = null; return 'No longer watching'; });
// for the morning brief: who is overdue and which follow-ups are ready (each raised at most every 3 days / once a day)
function peopleBrief() {
  return data.update('people', {}, (db) => {
    const overdue = [], ready = [], t = today();
    for (const p of Object.values(db)) {
      const ds = daysSince(p.last);
      if (p.cadence && ds != null && ds >= p.cadence && (!p.nudged || daysSince(p.nudged) >= 3)) { p.nudged = t; overdue.push(`${p.name} (${ds} days)`); }
      for (const f of p.follow_ups || []) if (!f.done && f.raised !== t && (!f.due || f.due <= t)) { f.raised = t; ready.push(`${p.name}: ${f.text}`); }
    }
    return { overdue, follow_ups: ready };
  });
}

module.exports = { planAdd, planList, planUpdate, planRemove, capture, studyStart, studyStop, studySign, studyLog, focus, studyStatus, studySummary, ventureAdd, ventureList, ventureUpdate, rememberPerson, listPeople, forgetPerson, keepInTouch, logContact, remindAbout, followUps, followUpDone, networkStatus, stopWatching, peopleBrief };
