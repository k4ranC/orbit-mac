// Every calendar in one place: Google and iCloud. Calendars can be hidden from ordinary reads ("stop looking at X")
// and still be read by naming them. A source that fails is reported, so a broken sign-in never reads as a free day.
const google = require('./google');
const icloud = require('./icloud');
const data = require('./data');
const T = require('./time');

const SOURCES = { google, icloud };
const OWN = 'Orbit'; // the iCloud calendar for what Orbit adds, unless another is named (its reminders too: orbit-calendar.js)
const hidden = () => data.load('calendar-prefs', { hidden: [] }).hidden || [];
const calName = (src) => (src.includes(':') ? src.split(':').slice(1).join(':') : src);
const isHidden = (src) => hidden().some((h) => calName(src).toLowerCase().includes(h));

async function upcoming(start, end, only = '') {
  only = String(only || '').trim().toLowerCase();
  const out = [], down = [];
  await Promise.all(Object.entries(SOURCES).map(async ([name, src]) => {
    if (!(await src.configured())) return;
    try { out.push(...(await src.events(start, end))); }
    catch (e) { down.push({ source: name === 'google' ? 'Google' : 'iCloud', reason: e.message.slice(0, 160) }); }
  }));
  const seen = new Set(), events = [];
  for (const e of out.sort((a, b) => a.start.localeCompare(b.start))) {
    if (only ? !calName(e.source).toLowerCase().includes(only) : isHidden(e.source)) continue;
    const key = e.title.trim().toLowerCase() + '|' + e.start; // the same meeting synced into two calendars
    if (seen.has(key)) continue;
    seen.add(key); events.push(e);
  }
  return { events, down };
}

async function listAll() {
  const out = [];
  let any = false;
  for (const [name, src] of Object.entries(SOURCES)) {
    if (!(await src.configured())) continue;
    any = true;
    try { for (const n of name === 'google' ? await src.calendarNames() : await src.names()) out.push({ account: name, name: n, hidden: isHidden(`${name}:${n}`) }); }
    catch (e) { out.push({ account: name, error: e.message }); }
  }
  if (!any) return 'No calendars are connected yet. Sign in to Google and/or add iCloud in Settings → Accounts.';
  return out;
}

function setHidden(name, hide) {
  name = String(name || '').trim().toLowerCase();
  if (!name) throw new Error('Which calendar?');
  return data.update('calendar-prefs', { hidden: [] }, (p) => { p.hidden = (p.hidden || []).filter((x) => x !== name); if (hide) p.hidden.push(name); return { hidden_now: p.hidden }; });
}

async function get({ start, end, hours = 24, calendar = '' } = {}) {
  const s = start ? T.parse(start) : new Date();
  const e = end ? T.parse(end, { endOfDay: true }) : new Date(s.getTime() + (+hours || 24) * 3600e3);
  const { events, down } = await upcoming(s, e, calendar);
  if (!(await google.configured()) && !(await icloud.configured())) return 'No calendars are connected yet. Sign in to Google and/or add iCloud in Settings → Accounts.';
  if (down.length) return { events, unavailable: down, warning: 'Some calendars could not be read, so events on them are missing. Tell the user this instead of saying their diary is clear.' };
  return events.length ? events : 'No events in that window.';
}

async function create({ title, start, end, location, description, calendar, account }) {
  if (!title || !start) throw new Error('An event needs a title and a start time');
  const s = T.parse(start), e = end ? T.parse(end) : new Date(s.getTime() + 3600e3);
  if (e <= s) throw new Error('The end must be after the start');
  let acct = String(account || '').toLowerCase();
  const name = String(calendar || '').trim().toLowerCase();
  if (acct !== 'google' && (!name || name === OWN.toLowerCase()) && (await icloud.configured())) {
    const own = (await icloud.names().catch(() => [])).find((n) => n === OWN);
    if (own) { acct = 'icloud'; calendar = own; }
  }
  if (!acct) acct = (await google.configured()) ? 'google' : (await icloud.configured()) ? 'icloud' : '';
  const src = SOURCES[acct];
  if (!src) throw new Error('No calendar account to add it to: connect Google or iCloud in Settings → Accounts (account is "google" or "icloud").');
  return src.createEvent({ title, start: s, end: e, location, description, calendar });
}

// An event as the Allow card shows it: title, date, time, calendar.
function describe(e) {
  const date = e.start ? new Date(e.start.length === 10 ? `${e.start}T00:00` : e.start).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'No date';
  const time = e.all_day ? 'all day' : `${e.start.slice(11, 16)}${e.end ? `–${e.end.slice(11, 16)}` : ''}`;
  return `• ${e.title}\n   ${date}, ${time} · ${e.calendar} (${e.account === 'google' ? 'Google' : 'iCloud'})`;
}

// Looks only, never deletes: what a deletion would remove, for the user to be shown first.
async function find({ title, day, calendar = '' } = {}) {
  if (!String(title || '').trim() || !day) throw new Error('Give the event title and the day (YYYY-MM-DD)');
  const d = T.parse(String(day).slice(0, 10));
  const events = [], problems = [];
  for (const [, src] of Object.entries(SOURCES)) {
    if (!(await src.configured())) continue;
    try { const r = await src.findEvents(title, d, calendar); events.push(...r.found); problems.push(...r.problems); }
    catch (e) { problems.push(e.message); }
  }
  return { events, problems, text: [...events.map(describe), ...problems.map((p) => `Not included: ${p}`), "This can't be undone."].join('\n') };
}

// Deletes exactly the events find() returned. Only an Allow button leads here.
async function remove(events) {
  const removed = [], problems = [];
  for (const e of events || []) {
    const where = `${e.account === 'google' ? 'Google' : 'iCloud'} ${e.calendar}`;
    try { await SOURCES[e.account].deleteOne(e); removed.push(`${e.title} (${where})`); }
    catch (err) { problems.push(`could not delete "${e.title}" from ${where}: ${err.message}`); }
  }
  return { deleted: removed, ...(problems.length ? { problems } : {}) };
}

module.exports = { OWN, upcoming, listAll, setHidden, get, create, find, remove };
