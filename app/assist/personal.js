// Spoken reminders, timers and alarms; notes; daily habits; deadlines. Ported from Atlas (reminders.py, habits.py,
// student.py), kept in Orbit's own data folder. The scheduler (scheduler.js) fires what comes due.
const data = require('./data');
const T = require('./time');

// ---------------------------------------------------------------- reminders, timers, alarms
// mode 'say': said once (and shown); 'alarm': rings until answered in Orbit or it gives up
const REPEATS = { daily: 1, weekdays: 1, weekly: 7 };
function addReminder(text, when, { repeat = '', mode = 'say', kind = 'reminder' } = {}) {
  text = String(text || '').trim();
  if (!text) throw new Error('What should the reminder say?');
  if (repeat && !REPEATS[repeat]) throw new Error('repeat is "", "daily", "weekdays" or "weekly"');
  const item = { id: data.id(), text, when: when.getTime(), repeat: repeat || null, mode, kind, created: Date.now() };
  data.update('reminders', [], (list) => list.push(item));
  return item;
}
const listReminders = () => data.load('reminders', []).sort((a, b) => a.when - b.when).map((r) => ({ id: r.id, kind: r.kind, text: r.text, when: T.nice(new Date(r.when)), repeat: r.repeat || undefined }));
function cancelReminder(ref) {
  ref = String(ref || '').trim().toLowerCase();
  if (!ref) throw new Error('Pass the reminder id or the start of its text'); // an empty prefix would match every reminder
  return data.update('reminders', [], (list) => {
    const keep = list.filter((r) => r.id !== ref && !r.text.toLowerCase().startsWith(ref));
    const n = list.length - keep.length;
    list.filter((r) => !keep.includes(r)).forEach((r) => data.trash('reminders', r));
    list.splice(0, list.length, ...keep);
    return n ? `Cancelled ${n}` : 'No matching reminder';
  });
}
// countdowns only: reminders, alarms and study blocks are never touched here
function cancelTimer(ref) {
  ref = String(ref || '').trim().toLowerCase();
  return data.update('reminders', [], (list) => {
    const timers = list.filter((r) => r.kind === 'timer');
    if (!timers.length) return 'No timer is running';
    const hit = !ref ? (timers.length === 1 ? timers : []) : ref === 'all' ? timers : timers.filter((r) => r.id === ref || r.text.toLowerCase().startsWith(ref));
    if (!hit.length) return `Nothing cancelled. Timers running: ${timers.map((r) => `"${r.text}" at ${T.hm(new Date(r.when))} (id ${r.id})`).join(', ')}`;
    hit.forEach((r) => data.trash('reminders', r));
    list.splice(0, list.length, ...list.filter((r) => !hit.includes(r)));
    return `Cancelled ${hit.length} timer${hit.length === 1 ? '' : 's'}`;
  });
}
function nextTime(when, repeat, now) {
  const step = REPEATS[repeat];
  if (!step) return null;
  const d = new Date(when);
  while (d.getTime() <= now || (repeat === 'weekdays' && (d.getDay() === 0 || d.getDay() === 6))) d.setDate(d.getDate() + step);
  return d.getTime();
}
// reminders that are due, moved on (repeating) or removed
function popDue(now = Date.now()) {
  return data.update('reminders', [], (list) => {
    const due = [], keep = [];
    for (const r of list) {
      if (r.when > now) { keep.push(r); continue; }
      due.push({ ...r, late: now - r.when > 15 * 60e3 }); // Orbit was closed or the Mac asleep when it was due
      const n = nextTime(r.when, r.repeat, now);
      if (n) keep.push({ ...r, when: n });
    }
    list.splice(0, list.length, ...keep);
    return due;
  });
}

function setTimer({ minutes = 0, seconds = 0, label = '' }) {
  const total = (+minutes || 0) * 60 + (+seconds || 0);
  if (total <= 0) throw new Error('How long should the timer run?');
  const when = new Date(Date.now() + total * 1000);
  const r = addReminder(String(label || '').trim() || 'Your timer is up', when, { kind: 'timer' });
  const m = Math.floor(total / 60), s = Math.round(total % 60);
  return `Timer ${r.id} set for ${m ? `${m} min` : ''}${m && s ? ' ' : ''}${s ? `${s} sec` : ''} (goes off at ${T.hm(when)})`;
}
function setAlarm({ minutes = 0, at_time = '', label = '' }) {
  let when;
  if (at_time) {
    when = T.parse(at_time);
    if (/^\d{1,2}:\d{2}$/.test(String(at_time).trim()) && when <= new Date()) when.setDate(when.getDate() + 1); // "wake me at 7" after 7 means tomorrow
  } else if (+minutes > 0) when = new Date(Date.now() + minutes * 60e3);
  else throw new Error('When should the alarm go off? Give minutes or at_time.');
  if (when <= new Date()) throw new Error('That time has already passed');
  const r = addReminder(String(label || '').trim() || 'Time to wake up', when, { mode: 'alarm', kind: 'alarm' });
  return `Alarm ${r.id} set for ${T.nice(when)}. It keeps ringing until you stop it in Orbit.`;
}

// ---------------------------------------------------------------- notes
function addNote(module, text) {
  text = String(text || '').trim();
  if (!text) throw new Error('The note is empty');
  const n = { id: data.id(), module: String(module || 'General').trim() || 'General', text, at: T.fmt(new Date()) };
  data.update('notes', [], (list) => list.push(n));
  return n;
}
function findNotes({ module = '', query = '', limit = 20 } = {}) {
  const mod = String(module).trim().toLowerCase();
  const words = String(query).toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  const rows = data.load('notes', []).filter((n) => (!mod || n.module.toLowerCase().includes(mod)) && (!words.length || words.some((w) => n.text.toLowerCase().includes(w))));
  return rows.reverse().slice(0, Math.max(1, +limit || 20));
}
function deleteNote(id) {
  return data.update('notes', [], (list) => { const i = list.findIndex((n) => n.id === String(id).trim().toLowerCase()); if (i < 0) return 'No note with that id'; data.trash('notes', list[i]); list.splice(i, 1); return 'Deleted'; });
}

// ---------------------------------------------------------------- habits
// Asked once a day: at a fixed "HH:MM", or at "wake" (the first time the Mac is woken or unlocked after 5 am,
// else the first time Orbit is in use after 11 am). "Later" asks once more in the evening (from 18:00).
const EVENING = 18;
const today = (d = new Date()) => T.day(d);
const findHabit = (list, name) => { name = String(name || '').trim().toLowerCase(); return list.find((h) => name && (h.name.toLowerCase().includes(name) || name.includes(h.name.toLowerCase()))); };
function addHabit({ name, text, at = 'wake' }) {
  if (!name || !text) throw new Error('A habit needs a short name and what it is');
  if (at !== 'wake' && !/^\d{1,2}:\d{2}$/.test(at)) throw new Error('at is "wake" or a 24-hour "HH:MM"');
  const h = { name: String(name).trim(), text: String(text).trim(), at, asked: today(), done: null, later: false, log: [] };
  data.update('habits', [], (list) => { const i = list.findIndex((x) => x.name.toLowerCase() === h.name.toLowerCase()); if (i >= 0) data.trash('habits', list.splice(i, 1)[0]); list.push(h); });
  return `Habit "${h.name}" set for ${at === 'wake' ? 'when you wake' : at} daily, starting tomorrow`;
}
function streak(h) {
  const days = new Set(h.log || []);
  const d = new Date();
  if (!days.has(today(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days.has(today(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
const listHabits = () => data.load('habits', []).map((h) => ({ name: h.name, what: h.text, when: h.at, done_today: h.done === today(), asking_again_tonight: !!h.later, streak: streak(h) }));
function habitDone(name) {
  return data.update('habits', [], (list) => {
    const h = findHabit(list, name);
    if (!h) return 'No such habit';
    h.done = today(); h.later = false;
    h.log = [...new Set([...(h.log || []), today()])].slice(-400);
    return `Marked "${h.name}" done for today (streak ${streak(h)})`;
  });
}
function habitLater(name) { return data.update('habits', [], (list) => { const h = findHabit(list, name); if (!h) return 'No such habit'; h.later = true; return `Will ask about "${h.name}" again this evening`; }); }
function removeHabit(name) { return data.update('habits', [], (list) => { const h = findHabit(list, name); if (!h) return 'No such habit'; data.trash('habits', h); list.splice(list.indexOf(h), 1); return 'Removed'; }); }
// habits to ask about now; woke: the time the Mac was first woken/unlocked today (or null)
function habitAsks(now = new Date(), woke = null, active = false) {
  return data.update('habits', [], (list) => {
    const out = [];
    for (const h of list) {
      const t = today(now);
      if (h.done === t) continue;
      if (h.asked !== t) {
        const ready = h.at === 'wake' ? (woke ? now - woke >= 10 * 60e3 : active && now.getHours() >= 11) : now >= T.parse(h.at);
        if (ready) { h.asked = t; h.askedAt = now.getTime(); h.later = false; out.push({ ...h, again: false }); }
      } else if (h.later && now.getHours() >= EVENING && h.reminded !== t) { h.later = false; h.reminded = t; out.push({ ...h, again: true }); }
      else if (!h.later && h.askedAt && now - h.askedAt > 3 * 3600e3 && h.reminded !== t && h.done !== t) h.later = true; // no answer: ask again tonight
    }
    return out;
  });
}

// ---------------------------------------------------------------- deadlines
const NUDGES = [['3d', 72], ['1d', 24], ['3h', 3]];
function viewDeadline(x) {
  if (!x.due) return { id: x.id, module: x.module, title: x.title, kind: x.kind, due: 'date TBC', when: x.done ? 'done' : 'date to be confirmed', done: !!x.done, weight: x.weight || 0 };
  const due = new Date(x.due), hours = (due - Date.now()) / 3600e3;
  return { id: x.id, module: x.module, title: x.title, kind: x.kind, due: T.nice(due), due_iso: T.fmt(due), when: x.done ? 'done' : hours < 0 ? `overdue by ${T.span(-hours)}` : `due in ${T.span(hours)}`, done: !!x.done, weight: x.weight || 0 };
}
function addDeadline({ module, title, due = '', kind = 'coursework', weight = 0 }) {
  if (!module || !title) throw new Error('A deadline needs a module and a title');
  const when = String(due || '').trim() ? T.parse(due, { endOfDay: true }) : null; // a date alone means the end of that day
  const hours = when ? (when - Date.now()) / 3600e3 : 1e9;
  const x = { id: data.id(), module: String(module).trim(), title: String(title).trim(), due: when ? when.getTime() : null, kind: String(kind || 'coursework').toLowerCase(), weight: +weight || 0, done: false, nudged: NUDGES.filter(([, h]) => hours <= h).map(([l]) => l), added: Date.now() };
  data.update('deadlines', [], (list) => list.push(x));
  return viewDeadline(x);
}
function listDeadlines({ days = 30, module = '', include_done = false } = {}) {
  const mod = String(module).trim().toLowerCase(), horizon = Date.now() + (+days || 30) * 864e5;
  return data.load('deadlines', []).filter((x) => (include_done || !x.done) && (!mod || x.module.toLowerCase().includes(mod)) && (!x.due || x.due <= horizon))
    .sort((a, b) => (a.due || 9e15) - (b.due || 9e15)).map(viewDeadline);
}
function findDeadline(list, ref) {
  ref = String(ref || '').trim().toLowerCase();
  const exact = list.find((x) => x.id === ref);
  if (exact) return exact;
  const words = ref.replace(/-/g, ' ').split(/\s+/).filter((w) => w.length > 2);
  let best = null, score = 0;
  for (const x of [...list].reverse()) {
    const hay = `${x.title} ${x.module}`.toLowerCase(), s = words.filter((w) => hay.includes(w)).length;
    if (s > score || (s === score && s && best?.done && !x.done)) { best = x; score = s; }
  }
  return score ? best : null;
}
function completeDeadline(ref, done = true) { return data.update('deadlines', [], (list) => { const x = findDeadline(list, ref); if (!x) return 'No deadline matched'; x.done = !!done; x.doneAt = done ? Date.now() : null; return viewDeadline(x); }); }
function removeDeadline(ref) { return data.update('deadlines', [], (list) => { const x = findDeadline(list, ref); if (!x) return 'No deadline matched'; data.trash('deadlines', x); list.splice(list.indexOf(x), 1); return { removed: viewDeadline(x) }; }); }
// nudges that have come due (only the tightest window is said), marked as said: [{ text, x, hours }] (x: the deadline,
// for Atlas's wording in secretary.js; text: the plain line)
function deadlineNudges(now = Date.now()) {
  return data.update('deadlines', [], (list) => {
    const out = [];
    for (const x of list) {
      if (x.done || !x.due) continue;
      const hours = (x.due - now) / 3600e3;
      if (hours < 0) continue;
      x.nudged = x.nudged || [];
      const tight = [...NUDGES].reverse().find(([, h]) => hours <= h);
      if (tight && !x.nudged.includes(tight[0])) {
        x.nudged.push(...NUDGES.filter(([l, h]) => h >= tight[1] && !x.nudged.includes(l)).map(([l]) => l));
        out.push({ text: `${x.title} for ${x.module} is due in ${T.span(hours)}.`, x: { title: x.title, module: x.module, kind: x.kind }, hours });
      }
    }
    return out;
  });
}

module.exports = { addReminder, listReminders, cancelReminder, cancelTimer, popDue, setTimer, setAlarm, addNote, findNotes, deleteNote, addHabit, listHabits, habitDone, habitLater, removeHabit, habitAsks, addDeadline, listDeadlines, completeDeadline, removeDeadline, deadlineNudges };
