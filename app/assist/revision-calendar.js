// The revision plan's study times in the user's calendar (iCloud, a calendar of its own: s.calendar in revision.js).
// After every change to the plan the calendar is brought into line, only from now on: what has begun stays as it was. An
// event the user dragged to another time keeps the time they gave it. Nothing else in the calendar is touched.
const data = require('./data');
const revision = require('./revision');

const STATE = { sent: {}, pins: {}, dirty: true, error: '', at: 0 };
const NAME = 'revision-calendar', RETRY = 10 * 60e3;
const flat = (x) => String(x || '').replace(/\s+/g, ' ').trim();
let cloud = null;
const icloud = () => cloud || require('./icloud');

async function sync(now = new Date()) {
  const s = revision.load();
  if (!s?.topics?.length || !s.calendar) return { put: 0, removed: 0 };
  const st = data.load(NAME, STATE), t = now.getTime(), want = revision.wanted(now);
  const last = Math.max(t, ...s.exams.map((e) => e.at), ...want.map((w) => w.end)) + 2 * 864e5;
  const there = await icloud().planEvents(s.calendar, new Date(t - 2 * 864e5), new Date(last));
  const by = new Map(), old = [];
  for (const e of there) { if (by.has(e.key)) old.push(e); else by.set(e.key, e); }
  const sent = {}, pins = {};
  let put = 0, removed = 0;
  try {
    for (const w of want) {
      const e = by.get(w.key), was = st.sent[w.key];
      if (e) by.delete(w.key);
      if (e && e.start <= t) { sent[w.key] = { start: e.start, end: e.end }; continue; } // begun
      if (e && was && (e.start !== was.start || e.end !== was.end)) pins[w.key] = { start: e.start, end: e.end }; // they moved it
      else if (st.pins[w.key]) pins[w.key] = st.pins[w.key];
      const x = { ...w, ...(pins[w.key] || {}) };
      if (!e && x.start <= t) continue; // that time has gone
      if (!e || e.start !== x.start || e.end !== x.end || flat(e.title) !== flat(x.title) || flat(e.description) !== flat(x.description)) { await icloud().planPut(s.calendar, x, e); put++; }
      sent[w.key] = { start: x.start, end: x.end };
    }
    for (const e of [...by.values(), ...old]) if (e.start > t) { await icloud().planDelete(e); removed++; }
  } finally {
    data.update(NAME, STATE, (d) => { d.sent = { ...d.sent, ...sent }; d.pins = { ...d.pins, ...pins }; for (const k of Object.keys(d.sent)) if (d.sent[k].end < t - 7 * 864e5) { delete d.sent[k]; delete d.pins[k]; } });
  }
  return { put, removed };
}

let busy = null, tried = 0, version = 0;
// day: its times were set again on purpose, so where its events had been dragged to no longer counts
const mark = (day) => { version++; tried = 0; data.update(NAME, STATE, (d) => { d.dirty = true; for (const k of Object.keys({ ...d.sent, ...d.pins })) if ([].concat(day || []).includes(k.split('/')[0])) { delete d.sent[k]; delete d.pins[k]; } }); };
async function run(now = new Date()) {
  const v = version;
  tried = Date.now();
  try {
    const r = await sync(now);
    data.update(NAME, STATE, (d) => { d.dirty = v !== version; d.error = ''; d.at = Date.now(); });
    return r;
  } catch (e) {
    data.update(NAME, STATE, (d) => { d.error = String(e.message || e).slice(0, 200); });
    console.warn('[orbit] revision calendar:', e.message);
    return null;
  }
}
function tick(now = new Date()) {
  if (!revision.has()) return;
  try { revision.rollover(now); } catch (e) { console.warn('[orbit] revision plan:', e.message); }
  if (busy || !data.load(NAME, STATE).dirty || Date.now() - tried < RETRY) return;
  busy = run(now).finally(() => { busy = null; });
}
// for the tools' answers: a calendar that couldn't be updated is said, never hidden
const trouble = () => { const d = data.load(NAME, STATE); return d.error ? `The calendar could not be updated (${d.error}). It is tried again every ten minutes.` : ''; };
function start(scheduler) { revision.onChange(mark); scheduler.extra.push(tick); }

module.exports = { start, sync, tick, trouble, use: (c) => { cloud = c; } };
