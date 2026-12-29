// Gmail and Google Calendar over Google's REST APIs, with no libraries.
// Sign-in: the user makes an OAuth "Desktop app" client in Google Cloud Console and pastes its ID and secret into
// Settings → Accounts. "Sign in with Google" then opens the consent page in their browser; Google sends the code back
// to a one-off local address (127.0.0.1) and Orbit keeps the refresh token in the keychain.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const keychain = require('./keychain');
const T = require('./time');

const SCOPES = ['https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/calendar'];
let access = null; // { token, until }
let address = ''; // the signed-in Gmail address, once asked

// The "Desktop app" client JSON downloaded from Google Cloud Console, if the user put it here. It is only read,
// never deleted. Errors are fixed strings: a parse or keychain error could quote the secret.
const CLIENT_FILE = path.join(os.homedir(), '.orbit-secrets', 'google_client.json');
const hasClientFile = () => fs.existsSync(CLIENT_FILE);
async function importClientFile() {
  let c;
  try { c = JSON.parse(fs.readFileSync(CLIENT_FILE, 'utf8')).installed; } catch { throw new Error('Could not read ~/.orbit-secrets/google_client.json as JSON.'); }
  const id = c?.client_id, secret = c?.client_secret;
  if (typeof id !== 'string' || typeof secret !== 'string' || !id.trim() || !secret.trim()) throw new Error('google_client.json is not a "Desktop app" OAuth client.');
  try { await keychain.set('google.clientId', id.trim()); await keychain.set('google.clientSecret', secret.trim()); }
  catch { throw new Error('Could not save the Google client to the keychain.'); }
}

async function configured() { return !!(await keychain.get('google.refreshToken')); }

async function client() {
  const id = await keychain.get('google.clientId'), secret = await keychain.get('google.clientSecret');
  if (!id || !secret) throw new Error('Google is not set up: add the OAuth client ID and secret in Settings → Accounts, then sign in.');
  return { id, secret };
}

// The browser sign-in. Resolves once Google has redirected back (or after 5 minutes).
async function signIn(openUrl) {
  const { id, secret } = await client();
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const state = crypto.randomBytes(16).toString('hex');
  const { code, redirect } = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname !== '/') { res.writeHead(404); return res.end(); }
      const ok = u.searchParams.get('state') === state && u.searchParams.get('code');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<body style="font:16px -apple-system;background:#04050a;color:#e9f1ff;display:grid;place-items:center;height:90vh">${ok ? 'Signed in. You can close this tab and go back to Orbit.' : 'Sign-in did not finish: ' + (u.searchParams.get('error') || 'no code')}</body>`);
      clearTimeout(timer); server.close();
      ok ? resolve({ code: u.searchParams.get('code'), redirect }) : reject(new Error('Google sign-in was cancelled or failed: ' + (u.searchParams.get('error') || 'no code')));
    });
    let redirect = '';
    const timer = setTimeout(() => { server.close(); reject(new Error('Google sign-in timed out after 5 minutes')); }, 300000);
    server.listen(0, '127.0.0.1', () => {
      redirect = `http://127.0.0.1:${server.address().port}`;
      const q = new URLSearchParams({ client_id: id, redirect_uri: redirect, response_type: 'code', scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent', code_challenge: challenge, code_challenge_method: 'S256', state });
      openUrl('https://accounts.google.com/o/oauth2/v2/auth?' + q);
    });
  });
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier }) });
  const j = await r.json();
  if (!r.ok || !j.refresh_token) throw new Error('Google did not give Orbit a sign-in token: ' + (j.error_description || j.error || r.status));
  await keychain.set('google.refreshToken', j.refresh_token);
  address = '';
  access = { token: j.access_token, until: Date.now() + (j.expires_in - 60) * 1000 };
  return true;
}
async function signOut() { access = null; address = ''; await keychain.del('google.refreshToken'); }

async function token() {
  if (access && Date.now() < access.until) return access.token;
  const refresh = await keychain.get('google.refreshToken');
  if (!refresh) throw new Error('Google is not signed in: use "Sign in with Google" in Settings → Accounts.');
  const { id, secret } = await client();
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ refresh_token: refresh, client_id: id, client_secret: secret, grant_type: 'refresh_token' }) });
  const j = await r.json();
  if (!r.ok) throw new Error(`Google sign-in has expired or was revoked (${j.error || r.status}). Sign in again in Settings → Accounts.`);
  access = { token: j.access_token, until: Date.now() + (j.expires_in - 60) * 1000 };
  return access.token;
}

async function api(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { authorization: 'Bearer ' + (await token()), ...(opts.body ? { 'content-type': 'application/json' } : {}), ...opts.headers }, signal: AbortSignal.timeout(30000) });
  if (r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const why = j.error?.errors?.[0]?.reason, said = j.error?.message || r.status;
    throw new Error(`Google: ${said}${why && why !== said ? ` (${why})` : ''}`);
  }
  return j;
}

// ---------------------------------------------------------------- Gmail
const GM = 'https://gmail.googleapis.com/gmail/v1/users/me';
const hdr = (m, n) => (m.payload?.headers || []).find((h) => h.name.toLowerCase() === n.toLowerCase())?.value || '';
const gmailAddress = async () => (address ||= (await api(`${GM}/profile`)).emailAddress || '');
// Gmail turns away too many requests at once from one person, so a few at a time, and again if it says so
async function patient(url, opts, tries = 4) {
  for (let i = 1; ; i++) {
    try { return await api(url, opts); } catch (e) {
      if (i >= tries || !/concurrent|rate.?limit|quota|429/i.test(e.message)) throw e;
      await new Promise((r) => setTimeout(r, 500 * i));
    }
  }
}
async function inTurns(items, f, width = 5) {
  const out = [];
  for (let i = 0; i < items.length; i += width) out.push(...(await Promise.all(items.slice(i, i + width).map(f))));
  return out;
}
async function gmailSearch(query = 'in:inbox is:unread', limit = 15) {
  const list = await api(`${GM}/messages?` + new URLSearchParams({ q: query, maxResults: String(Math.min(50, limit || 15)), ...(/\bin:trash\b/i.test(query) ? { includeSpamTrash: 'true' } : {}) }));
  return inTurns(list.messages || [], async ({ id }) => {
    const m = await patient(`${GM}/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Date`);
    return { account: 'gmail', id, from: hdr(m, 'From'), to: hdr(m, 'To'), cc: hdr(m, 'Cc'), subject: hdr(m, 'Subject'), date: hdr(m, 'Date'), snippet: m.snippet || '', unread: (m.labelIds || []).includes('UNREAD') };
  });
}
const b64 = (s) => Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
function bodyOf(p) {
  if (!p) return '';
  if ((p.mimeType || '').startsWith('text/plain') && p.body?.data) return b64(p.body.data);
  for (const part of p.parts || []) { const b = bodyOf(part); if (b) return b; }
  if ((p.mimeType || '').startsWith('text/html') && p.body?.data) return b64(p.body.data).replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ');
  return '';
}
async function gmailRead(id) {
  const m = await api(`${GM}/messages/${encodeURIComponent(id)}?format=full`);
  return { account: 'gmail', id, from: hdr(m, 'From'), to: hdr(m, 'To'), cc: hdr(m, 'Cc'), subject: hdr(m, 'Subject'), date: hdr(m, 'Date'), body: bodyOf(m.payload).trim().slice(0, 8000) };
}
// with its raw headers and Message-ID (replies.js)
async function gmailIncoming(id) {
  const m = await api(`${GM}/messages/${encodeURIComponent(id)}?format=full`);
  return { account: 'gmail', id, message_id: hdr(m, 'Message-ID'), headers: (m.payload?.headers || []).map((h) => `${h.name}: ${h.value}`).join('\n'), from: hdr(m, 'From'), subject: hdr(m, 'Subject'), date: hdr(m, 'Date'), body: bodyOf(m.payload).trim().slice(0, 8000) };
}
const modify = (id, body) => api(`${GM}/messages/${encodeURIComponent(id)}/modify`, { method: 'POST', body: JSON.stringify(body) });
const gmailMarkRead = (id) => modify(id, { removeLabelIds: ['UNREAD'] }).then(() => 'marked read');
// out of the inbox and marked read; still in All Mail, so nothing is lost
const gmailArchive = (id) => modify(id, { removeLabelIds: ['UNREAD', 'INBOX'] }).then(() => 'archived');
// Trash only: Orbit never calls Gmail's permanent delete. gmail.modify (already asked at sign-in) covers both.
const gmailTrash = (id) => patient(`${GM}/messages/${encodeURIComponent(id)}/trash`, { method: 'POST' });
async function gmailUntrash(id) {
  const m = await patient(`${GM}/messages/${encodeURIComponent(id)}/untrash`, { method: 'POST' });
  // untrash alone can leave it in All Mail only: put received mail back in the inbox
  if (!(m.labelIds || []).some((l) => l === 'SENT' || l === 'DRAFT')) await modify(id, { addLabelIds: ['INBOX'] });
}
const word = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
async function gmailSend({ to, cc, subject, body, from, from_name }) {
  const named = from_name ? [`From: ${/^[\x20-\x7e]*$/.test(from_name) ? `"${from_name}"` : word(from_name)} <${from}>`] : [];
  const lines = [...named, `To: ${to}`, ...(cc ? [`Cc: ${cc}`] : []), `Subject: ${word(String(subject || ''))}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(String(body || ''), 'utf8').toString('base64')];
  const raw = Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
  await api(`${GM}/messages/send`, { method: 'POST', body: JSON.stringify({ raw }) });
  return `Sent "${subject}" to ${to} from Gmail`;
}

// ---------------------------------------------------------------- Calendar
const CAL = 'https://www.googleapis.com/calendar/v3';
const calendarList = async () => (await api(`${CAL}/users/me/calendarList`)).items || [];
const calendarNames = async () => (await calendarList()).map((c) => c.summary).filter(Boolean);
const iso = (d) => d.toISOString();
async function events(start, end) {
  const out = [];
  const zone = T.tz();
  for (const cal of await calendarList()) {
    if (cal.selected === false) continue;
    const name = cal.summary || '';
    const r = await api(`${CAL}/calendars/${encodeURIComponent(cal.id)}/events?` + new URLSearchParams({ timeMin: iso(start), timeMax: iso(end), singleEvents: 'true', orderBy: 'startTime', timeZone: zone, maxResults: '100' }));
    for (const e of r.items || []) {
      const s = e.start || {}, en = e.end || {};
      out.push({ source: `google:${name}`, title: e.summary || '(no title)', start: (s.dateTime || s.date || '').slice(0, 16), end: (en.dateTime || en.date || '').slice(0, 16), all_day: !!s.date, location: e.location || '', attendees: (e.attendees || []).slice(0, 8).map((a) => a.email).join(', '), body: (e.description || '').slice(0, 500), link: e.hangoutLink || '' });
    }
  }
  return out;
}
async function calendarId(name) {
  if (!name) return 'primary';
  const c = (await calendarList()).find((x) => (x.summary || '').toLowerCase().includes(String(name).toLowerCase()));
  if (!c) throw new Error(`No Google calendar matching "${name}"`);
  return c.id;
}
async function createEvent({ title, start, end, location = '', description = '', calendar = '' }) {
  const zone = T.tz();
  const body = { summary: title, location, description, start: { dateTime: T.fmt(start) + ':00', timeZone: zone }, end: { dateTime: T.fmt(end) + ':00', timeZone: zone } };
  await api(`${CAL}/calendars/${encodeURIComponent(await calendarId(calendar))}/events`, { method: 'POST', body: JSON.stringify(body) });
  return `Created "${title}" on ${T.nice(start)} in Google Calendar`;
}
// Deleting is two steps: findEvents names exactly what matches, and deleteOne removes one of those, by id, once the
// user has allowed it. Only an owner or writer of a calendar can delete from it, whatever the sign-in allows.
const canWrite = (role) => role === 'owner' || role === 'writer';
async function findEvents(title, dayStart, calendar = '') {
  const found = [], problems = [];
  const dayEnd = new Date(dayStart.getTime() + 864e5);
  for (const cal of await calendarList()) {
    const name = cal.summary || '';
    if (calendar && !name.toLowerCase().includes(calendar.toLowerCase())) continue;
    let items = [];
    try { items = (await api(`${CAL}/calendars/${encodeURIComponent(cal.id)}/events?` + new URLSearchParams({ timeMin: iso(dayStart), timeMax: iso(dayEnd), singleEvents: 'true', timeZone: T.tz(), maxResults: '100' }))).items || []; }
    catch (e) { problems.push(`could not search Google ${name}: ${e.message}`); continue; }
    for (const ev of items) {
      if (!(ev.summary || '').toLowerCase().includes(title.toLowerCase())) continue;
      if (!canWrite(cal.accessRole)) {
        problems.push(`"${ev.summary}" (Google ${name}) can't be deleted: the calendar is read-only for this Google account (access: ${cal.accessRole || 'unknown'}), so only its owner or source can remove it`);
        continue;
      }
      const s = ev.start || {}, en = ev.end || {};
      found.push({ account: 'google', calendar: name, calendarId: cal.id, role: cal.accessRole, id: ev.id, title: ev.summary, start: (s.dateTime || s.date || '').slice(0, 16), end: (en.dateTime || en.date || '').slice(0, 16), all_day: !!s.date });
    }
  }
  return { found, problems };
}
async function deleteOne(ev) {
  try { await api(`${CAL}/calendars/${encodeURIComponent(ev.calendarId)}/events/${encodeURIComponent(ev.id)}`, { method: 'DELETE' }); }
  catch (e) { throw new Error(/forbidden|writer access/i.test(e.message) ? `${e.message}. This account's access to the calendar is "${ev.role}"` : e.message); }
}

module.exports = { hasClientFile, importClientFile, configured, signIn, signOut, gmailAddress, gmailSearch, gmailRead, gmailIncoming, gmailMarkRead, gmailArchive, gmailTrash, gmailUntrash, gmailSend, calendarNames, events, createEvent, findEvents, deleteOne };
