// Talking to Orbit on the Mac. The phone's token is in a cookie that scripts can't read, so nothing secret passes here.
const subs = new Set();
// what happens, as it happens: 'online' (true/false), 'unpaired', and every event the Mac sends (see phone/server.js)
export const onLive = (f) => { subs.add(f); return () => subs.delete(f); };
const tell = (type, data) => [...subs].forEach((f) => { try { f(type, data); } catch (e) { console.error(e); } });

export const live = { online: false, client: '' };
function setOnline(on) { if (live.online !== on) { live.online = on; tell('online', on); } }

async function ask(path, { body, raw, headers, timeout = 45000 } = {}) {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), timeout);
  let r;
  try {
    r = await fetch(path, body === undefined && !raw ? { signal: stop.signal, cache: 'no-store' }
      : { method: 'POST', signal: stop.signal, cache: 'no-store', headers: { 'x-orbit': '1', 'content-type': raw ? 'application/octet-stream' : 'application/json', ...headers }, body: raw || JSON.stringify(body) });
  } catch { throw Object.assign(new Error('Can’t reach your Mac. Is it awake, and is Tailscale on?'), { offline: true }); } finally { clearTimeout(t); }
  let d = {};
  try { d = await r.json(); } catch {}
  if (r.status === 401 && d.unpaired) { tell('unpaired'); throw new Error('This phone is not paired any more'); }
  if (!r.ok) throw new Error(d.error || `Orbit answered ${r.status}`);
  return d;
}
export const session = () => ask('/api/session', { timeout: 12000 });
export const pair = (code, name) => ask('/api/pair', { body: { code, name }, timeout: 15000 });
export const signOut = () => ask('/api/signout', { body: {} });

// one operation (phone/api.js). → { result } or, for something that deletes or sends, { ask }
export async function call(op, args) {
  const d = await ask('/api/do', { body: { op, args: args || {} }, timeout: 100000 }); // Mail on the Mac can be slow
  if (d.error) throw new Error(d.error);
  return d;
}
export const get = async (op, args) => (await call(op, args)).result;
export async function allow(id, yes) {
  const d = await ask('/api/allow', { body: { id, yes }, timeout: 100000 });
  if (d.error) throw new Error(d.error);
  return d.result;
}
export const upload = (file) => ask('/api/upload', { raw: file, headers: { 'x-file-name': encodeURIComponent(file.name || 'photo.jpg') }, timeout: 170000 });

// ---------------------------------------------------------------- live events, only while the app is on screen
let es = null, retry = null, wait = 1000, wanted = { chat: '', task: '' };
function open() {
  clearTimeout(retry);
  if (es || document.hidden) return;
  es = new EventSource('/api/events');
  heard = Date.now();
  es.onmessage = (m) => {
    heard = Date.now();
    let ev; try { ev = JSON.parse(m.data); } catch { return; }
    if (ev.type === 'beat') return;
    if (ev.type === 'hello') { live.client = ev.client; wait = 1000; setOnline(true); sendWatch(); return tell('hello'); }
    tell(ev.type, ev);
  };
  es.onerror = lost;
}
function lost() {
  close();
  setOnline(false);
  clearTimeout(retry);
  // was the phone removed on the Mac, or is the Mac just asleep?
  retry = setTimeout(async () => { try { const s = await session(); if (!s.paired) return tell('unpaired'); } catch {} open(); }, wait);
  wait = Math.min(wait * 1.7, 20000);
}
// a Mac that goes to sleep doesn't hang up, it goes quiet: it says something every 25 seconds, so a minute is too long
let heard = 0;
setInterval(() => { if (es && !document.hidden && Date.now() - heard > 60e3) lost(); }, 5000);
function close() { es?.close(); es = null; live.client = ''; }
const sendWatch = () => { if (live.client) call('watch', { client: live.client, ...wanted }).catch(() => {}); };
// which chat or task is on screen, so the Mac sends that one only
export function watch(what) { wanted = { chat: '', task: '', ...what }; sendWatch(); }
export function start() { wait = 1000; open(); }
export function stop() { clearTimeout(retry); close(); live.online = false; }
let started = false;
export function startLive() {
  start();
  if (started) return;
  started = true;
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else start(); });
  addEventListener('online', start);
  addEventListener('pageshow', (e) => { if (e.persisted) { close(); start(); } });
}
