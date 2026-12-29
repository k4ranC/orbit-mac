// iCloud calendars over CalDAV, with no libraries. Sign-in: the Apple ID and an app-specific password
// (account.apple.com → Sign-In and Security → App-Specific Passwords), entered in Settings → Accounts and kept in the keychain.
const keychain = require('./keychain');
const T = require('./time');

const ROOT = 'https://caldav.icloud.com/';
let home = null; // { url, auth, at }
let calCache = null; // { at, list }

async function auth() {
  const id = await keychain.get('icloud.appleId'), pw = await keychain.get('icloud.appPassword');
  if (!id || !pw) throw new Error('iCloud is not set up: add your Apple ID and an app-specific password in Settings → Accounts.');
  return 'Basic ' + Buffer.from(`${id}:${pw.replace(/\s/g, '')}`).toString('base64');
}
async function configured() { return !!((await keychain.get('icloud.appleId')) && (await keychain.get('icloud.appPassword'))); }
function forget() { home = null; calCache = null; }

async function dav(method, url, body, depth, authz) {
  const r = await fetch(url, { method, headers: { authorization: authz || (await auth()), 'content-type': 'application/xml; charset=utf-8', ...(depth != null ? { depth: String(depth) } : {}) }, body, signal: AbortSignal.timeout(30000) });
  const text = await r.text();
  if (r.status === 401) throw new Error('iCloud refused the sign-in: check the Apple ID and app-specific password in Settings → Accounts.');
  if (!r.ok && r.status !== 207) throw new Error(`iCloud ${method} failed: ${r.status}`);
  return { text, url: r.url };
}
const unxml = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#13;/g, '\r').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&');
const tag = (name) => new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>)`, 'i');
const responses = (xml) => xml.match(/<(?:[\w-]+:)?response\b[\s\S]*?<\/(?:[\w-]+:)?response>/gi) || [];
const hrefIn = (s) => unxml((s.match(tag('href')) || [])[1] || '').trim();

async function calendarHome() {
  if (home && Date.now() - home.at < 3600e3) return home;
  const a = await auth();
  const p = await dav('PROPFIND', ROOT, '<d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>', 0, a);
  const principal = hrefIn((p.text.match(tag('current-user-principal')) || [])[1] || '');
  if (!principal) throw new Error('iCloud did not say where your calendars are');
  const pu = new URL(principal, p.url).href;
  const h = await dav('PROPFIND', pu, '<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-home-set/></d:prop></d:propfind>', 0, a);
  const hh = hrefIn((h.text.match(tag('calendar-home-set')) || [])[1] || '');
  if (!hh) throw new Error('iCloud did not give a calendar home');
  home = { url: new URL(hh, h.url).href, at: Date.now() };
  return home;
}

async function calendars() {
  if (calCache && Date.now() - calCache.at < 600e3) return calCache.list;
  const { url } = await calendarHome();
  const r = await dav('PROPFIND', url, '<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:displayname/><d:resourcetype/><c:supported-calendar-component-set/></d:prop></d:propfind>', 1);
  const list = [];
  for (const resp of responses(r.text)) {
    const type = (resp.match(tag('resourcetype')) || [])[0] || '';
    if (!/calendar/i.test(type.replace(/resourcetype/gi, ''))) continue;
    const comps = (resp.match(tag('supported-calendar-component-set')) || [])[0] || '';
    if (comps && !/VEVENT/.test(comps)) continue; // reminders lists are calendars too
    list.push({ name: unxml((resp.match(tag('displayname')) || [])[1] || '').trim() || 'Calendar', url: new URL(hrefIn(resp), url).href });
  }
  calCache = { at: Date.now(), list };
  return list;
}
const names = async () => (await calendars()).map((c) => c.name);

// ---- iCalendar
const utc = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
function zoneOffset(zone, ms) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return Date.UTC(+parts.year, parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - ms;
}
function icsDate(prop) {
  if (!prop) return null;
  const v = prop.value, zone = prop.params.TZID;
  let m = v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return { date: new Date(+m[1], m[2] - 1, +m[3]), allDay: true };
  m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return null;
  const wall = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  if (m[7]) return { date: new Date(wall), allDay: false };
  if (zone) { try { let t = wall - zoneOffset(zone, wall); t = wall - zoneOffset(zone, t); return { date: new Date(t), allDay: false }; } catch {} }
  return { date: new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]), allDay: false }; // floating time
}
const untext = (s) => String(s || '').replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
function vevents(ics) {
  const lines = String(ics).replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let cur = null, depth = 0;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = {}; depth = 0; continue; }
    if (!cur) continue;
    if (/^BEGIN:/.test(line)) { depth++; continue; } // a VALARM inside the event
    if (/^END:/.test(line)) { if (line === 'END:VEVENT' && depth === 0) { out.push(cur); cur = null; } else depth--; continue; }
    if (depth) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const [name, ...ps] = line.slice(0, i).split(';');
    const params = Object.fromEntries(ps.map((p) => { const [k, ...v] = p.split('='); return [k.toUpperCase(), v.join('=').replace(/^"|"$/g, '')]; }));
    cur[name.toUpperCase()] = { value: line.slice(i + 1), params };
  }
  return out;
}

function query(start, end, expand) {
  const s = utc(start), e = utc(end);
  return `<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data>${expand ? `<c:expand start="${s}" end="${e}"/>` : ''}</c:calendar-data></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${s}" end="${e}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
}
async function found(cal, start, end, expand) {
  const r = await dav('REPORT', cal.url, query(start, end, expand), 1);
  return responses(r.text).map((resp) => ({ href: new URL(hrefIn(resp), cal.url).href, ics: unxml((resp.match(tag('calendar-data')) || [])[1] || '') }));
}

async function events(start, end) {
  const out = [];
  const problems = [];
  for (const cal of await calendars()) {
    let items;
    try { items = await found(cal, start, end, true); } catch (e) { problems.push(`${cal.name}: ${e.message}`); continue; }
    for (const it of items) {
      for (const ev of vevents(it.ics)) {
        const s = icsDate(ev.DTSTART), en = icsDate(ev.DTEND);
        if (!s) continue;
        if (s.date >= end || (en ? en.date <= start : s.date < start)) continue; // an expanded series' other instances
        out.push({ source: `icloud:${cal.name}`, title: untext(ev.SUMMARY?.value) || '(no title)', start: s.allDay ? T.day(s.date) : T.fmt(s.date), end: en ? (en.allDay ? T.day(en.date) : T.fmt(en.date)) : '', all_day: s.allDay, location: untext(ev.LOCATION?.value), body: untext(ev.DESCRIPTION?.value).slice(0, 500) });
      }
    }
  }
  if (problems.length && !out.length && problems.length === (await calendars()).length) throw new Error('iCloud calendars could not be read: ' + problems[0]);
  return out;
}

const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
async function createEvent({ title, start, end, location = '', description = '', calendar = '' }) {
  const list = await calendars();
  if (!list.length) throw new Error('No iCloud calendars found');
  const cal = (calendar && (list.find((c) => c.name.toLowerCase() === calendar.toLowerCase()) || list.find((c) => c.name.toLowerCase().includes(calendar.toLowerCase())))) || list[0];
  const uid = `orbit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Orbit//EN', 'BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${utc(new Date())}`, `DTSTART:${utc(start)}`, `DTEND:${utc(end)}`, `SUMMARY:${esc(title)}`, ...(location ? [`LOCATION:${esc(location)}`] : []), ...(description ? [`DESCRIPTION:${esc(description)}`] : []), 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  const r = await fetch(new URL(uid + '.ics', cal.url.endsWith('/') ? cal.url : cal.url + '/').href, { method: 'PUT', headers: { authorization: await auth(), 'content-type': 'text/calendar; charset=utf-8', 'if-none-match': '*' }, body: ics, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`iCloud would not save the event (${r.status})`);
  return `Created "${title}" on ${T.nice(start)} in iCloud calendar ${cal.name}`;
}

// ---- Orbit's own events (the revision plan's, revision-calendar.js, and reminders, orbit-calendar.js): kept in calendars of their own, each marked in its
// description with "Plan ref: <key>". Only events with that mark are ever changed or deleted here.
const REF = /Plan ref: (\S+)/;
const fold = (line) => { const out = []; let cur = '', n = 0; for (const ch of line) { const b = Buffer.byteLength(ch); if (n + b > 73) { out.push(cur); cur = ' '; n = 1; } cur += ch; n += b; } out.push(cur); return out.join('\r\n'); };
const planIcs = ({ uid, key, title, description, start, end, alarm = 10 }, now = new Date()) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Orbit//EN', 'BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${utc(now)}`, `DTSTART:${utc(new Date(start))}`, `DTEND:${utc(new Date(end))}`, `SUMMARY:${esc(title)}`, `DESCRIPTION:${esc(`${description}\n\nPlan ref: ${key}`)}`,
  ...(alarm === null ? [] : ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Study time', `TRIGGER:-PT${alarm}M`, 'END:VALARM']), 'END:VEVENT', 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
function planEvent(ics, href) {
  const evs = vevents(ics), e = evs[0], text = untext(e?.DESCRIPTION?.value), key = text.match(REF)?.[1];
  if (evs.length !== 1 || !key || e.RRULE) return null;
  const s = icsDate(e.DTSTART), en = icsDate(e.DTEND);
  return s && en ? { href, key, uid: e.UID?.value, title: untext(e.SUMMARY?.value), description: text.replace(/\s*Plan ref: \S+\s*$/, ''), start: s.date.getTime(), end: en.date.getTime() } : null;
}
async function planCalendar(name) {
  let c = (await calendars()).find((x) => x.name === name);
  if (!c) { calCache = null; c = (await calendars()).find((x) => x.name === name); } // made since the list was read
  if (!c) throw new Error(`There is no iCloud calendar called ${name}`);
  return c;
}
async function planEvents(name, start, end) { const c = await planCalendar(name); return (await found(c, start, end, false)).map((x) => planEvent(x.ics, x.href)).filter(Boolean); }
async function planPut(name, ev, old) {
  const c = await planCalendar(name), uid = old?.uid || `orbit-plan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const href = old?.href || new URL(`${uid}.ics`, c.url.endsWith('/') ? c.url : c.url + '/').href;
  const r = await fetch(href, { method: 'PUT', headers: { authorization: await auth(), 'content-type': 'text/calendar; charset=utf-8', ...(old ? {} : { 'if-none-match': '*' }) }, body: planIcs({ ...ev, uid }), signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`iCloud would not save a study time (${r.status})`);
}
async function planDelete(old) {
  if (!old?.href || !old.key) throw new Error('Not one of the plan\'s events');
  const r = await fetch(old.href, { method: 'DELETE', headers: { authorization: await auth() }, signal: AbortSignal.timeout(30000) });
  if (!r.ok && r.status !== 404) throw new Error(`iCloud would not remove an old study time (${r.status})`);
}

// Deletes single events only: a repeating event is one item on the server, so deleting it would remove every
// occurrence. Those are reported instead, for the user to remove in the Calendar app. findEvents only looks;
// deleteOne removes one of what it found, once the user has allowed it.
async function findEvents(title, dayStart, calendar = '') {
  const matches = [], problems = [];
  const dayEnd = new Date(dayStart.getTime() + 864e5);
  for (const cal of await calendars()) {
    if (calendar && !cal.name.toLowerCase().includes(calendar.toLowerCase())) continue;
    let items;
    try { items = await found(cal, dayStart, dayEnd, false); } catch (e) { problems.push(`could not search iCloud ${cal.name}: ${e.message}`); continue; }
    for (const it of items) {
      const evs = vevents(it.ics);
      const summary = untext(evs[0]?.SUMMARY?.value);
      if (!summary.toLowerCase().includes(title.toLowerCase())) continue;
      if (evs.some((e) => e.RRULE) || evs.length > 1) { problems.push(`"${summary}" (iCloud ${cal.name}) repeats, so it was left alone: deleting it here would remove every occurrence. Remove that one day in the Calendar app.`); continue; }
      const s = icsDate(evs[0]?.DTSTART), en = icsDate(evs[0]?.DTEND);
      const when = (d) => (d ? (d.allDay ? T.day(d.date) : T.fmt(d.date)) : '');
      matches.push({ account: 'icloud', calendar: cal.name, href: it.href, title: summary, start: when(s), end: when(en), all_day: !!s?.allDay });
    }
  }
  return { found: matches, problems };
}
async function deleteOne(ev) {
  const r = await fetch(ev.href, { method: 'DELETE', headers: { authorization: await auth() }, signal: AbortSignal.timeout(30000) });
  if (!r.ok && r.status !== 404) throw new Error(`iCloud would not delete it (${r.status})`);
}

module.exports = { configured, forget, names, events, createEvent, findEvents, deleteOne, planEvents, planPut, planDelete, planIcs, planEvent };
