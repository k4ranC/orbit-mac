// Orbit's reminders in the user's iCloud calendar "Orbit" (calendar.js OWN), so they show on every device. One way:
// Orbit's own list (personal.js) is what counts and still says them. Timers, alarms and study breaks are left out. A
// repeating reminder shows its next time. What has passed stays as it was, and only events marked as a reminder's are
// ever changed or deleted.
const data = require('./data');
const { OWN } = require('./calendar');

const NAME = 'orbit-calendar', STATE = { sent: null, error: '' }, RETRY = 10 * 60e3, LENGTH = 15 * 60e3;
let cloud = null;
const icloud = () => cloud || require('./icloud');

const wanted = (now) => data.load('reminders', []).filter((r) => r.kind === 'reminder' && r.when > now.getTime())
  .map((r) => ({ key: `reminder/${r.id}@${r.when}`, title: r.text, description: `A reminder from Orbit${r.repeat ? ` (${r.repeat})` : ''}. To change or cancel it, tell Orbit.`, start: r.when, end: r.when + LENGTH, alarm: null }));

async function sync(now = new Date()) {
  const want = wanted(now), t = now.getTime();
  const there = (await icloud().planEvents(OWN, new Date(t), new Date(Math.max(t, ...want.map((w) => w.end)) + 400 * 864e5))).filter((e) => e.key.startsWith('reminder/'));
  let put = 0, removed = 0;
  for (const w of want) if (!there.some((e) => e.key === w.key)) { await icloud().planPut(OWN, w); put++; }
  for (const e of there) if (e.start > t && !want.some((w) => w.key === e.key)) { await icloud().planDelete(e); removed++; }
  return { put, removed };
}

let busy = null, tried = 0;
function tick(now = new Date()) {
  const keys = wanted(now).map((w) => w.key).sort().join(' '), st = data.load(NAME, STATE);
  if (busy || keys === (st.sent ?? '') || (st.error && Date.now() - tried < RETRY)) return busy;
  tried = Date.now();
  busy = icloud().configured().then((on) => on && sync(now))
    .then((r) => { if (r) data.update(NAME, STATE, (d) => { d.sent = keys; d.error = ''; }); else data.update(NAME, STATE, (d) => { d.error = 'iCloud is not connected'; }); })
    .catch((e) => { data.update(NAME, STATE, (d) => { d.error = String(e.message || e).slice(0, 200); }); console.warn('[orbit] reminders in the calendar:', e.message); })
    .finally(() => { busy = null; });
  return busy;
}
const start = (scheduler) => scheduler.extra.push(tick);

module.exports = { start, sync, tick, use: (c) => { cloud = c; } };
