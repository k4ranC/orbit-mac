// Scheduled emails ("approve now, send later"). Only the Allow button of a confirm card puts one here (schedule()), as
// the exact message and time that card showed; nothing edits it afterwards, so any change is a new email with a new
// Allow. Orbit sends it unattended while it is open and the Mac awake.
// At most once, across restarts and even two Orbits: before sending, a claim file is created that can only be created
// once, and "sending" is written to disk. One cut off in that state is never sent again: the user is told to check.
// More than two hours late (Mac off or asleep): not sent, the user is asked.
const fs = require('fs');
const path = require('path');
const { writeJson } = require('./safe-file');
const freeze = require('../freeze');

const LATE = 2 * 3600e3;
const GIVE_UP = 15 * 60e3; // how long a check that fails (offline, say) is tried again, before anything was sent
const EVERY = 20e3;
const FIELDS = ['account', 'from', 'from_name', 'to', 'cc', 'subject', 'body'];
const nice = (ms) => new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const named = (m) => `“${m.subject || '(no subject)'}” to ${m.to}`;

// mail: { verify(msg): throws if it can't go from that address, sends nothing; deliver(msg): sends exactly msg }
function createOutbox({ file, mail, notice = () => {}, push = async () => false, now = Date.now }) {
  const claims = file + '.claims';
  let timer = null, later = null, busy = false;

  function load() {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    // an unreadable file is left as it is (never overwritten) and nothing is sent from it
    const list = JSON.parse(text);
    if (!Array.isArray(list)) throw new Error('The scheduled email file is damaged');
    return list;
  }
  const save = (list) => writeJson(file, list);
  const find = (id) => load().find((x) => x.id === id);
  function set(id, patch) {
    const list = load(), x = list.find((i) => i.id === id);
    if (!x) return null;
    Object.assign(x, patch);
    save(list);
    return x;
  }
  function claim(id) {
    fs.mkdirSync(claims, { recursive: true });
    try { fs.closeSync(fs.openSync(path.join(claims, id), 'wx')); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; }
  }
  const claimed = (id) => fs.existsSync(path.join(claims, id));

  // shown in Orbit and pushed to the phone
  function tell(text, { bad = false, missed } = {}) {
    try { notice({ kind: 'mail', by: 'Orbit', title: 'Scheduled email', text, ...(missed ? { missed } : {}) }); } catch (e) { console.warn('[orbit] outbox:', e.message); }
    Promise.resolve().then(() => push(text, 'Orbit mail', bad)).catch((e) => console.warn('[orbit] outbox push:', e.message));
  }
  // a missed one as its "send it now?" card gets it
  const card = (x) => ({ ...x.msg, replaces: x.id, missed_when: nice(x.send_at) });

  const view = (x) => ({ id: x.id, status: x.status, send_at: x.send_at, send_when: nice(x.send_at), ...x.msg, ...(x.error ? { error: x.error } : {}), ...(x.done_at ? { done_at: x.done_at } : {}) });
  // what is waiting or needs the user, and what finished in the last week
  const list = () => load().filter((x) => ['scheduled', 'sending', 'missed'].includes(x.status) || now() - (x.done_at || 0) < 7 * 86400e3).sort((a, b) => a.send_at - b.send_at).map(view);
  function get(id) {
    const x = find(String(id));
    if (!x) throw new Error('No scheduled email with that id');
    return view(x);
  }

  function schedule(d = {}) {
    const at = d.send_at;
    if (!Number.isFinite(at)) throw new Error('No send time, so nothing was scheduled');
    if (at <= now()) throw new Error(`${nice(at)} has already passed, so nothing was scheduled or sent`);
    const msg = Object.fromEntries(FIELDS.map((k) => [k, String(d[k] ?? '')]));
    if (!msg.account || !msg.from || !msg.to.trim() || !msg.body.trim()) throw new Error('An email needs where it goes from, who it goes to and what it says');
    const all = load();
    // the same card allowed twice is one email
    const same = all.find((x) => x.status === 'scheduled' && x.send_at === at && FIELDS.every((k) => x.msg[k] === msg[k]));
    if (same) return view(same);
    const x = { id: `m${now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, status: 'scheduled', send_at: at, created: now(), msg };
    all.push(x);
    save(all);
    return view(x);
  }

  function cancel(id) {
    const x = find(String(id));
    if (!x) throw new Error('No scheduled email with that id');
    if (!['scheduled', 'missed'].includes(x.status) || claimed(x.id)) throw new Error(x.status === 'cancelled' ? 'That one is already cancelled' : `Too late to cancel: it is ${x.status === 'sent' ? 'already sent' : x.status === 'scheduled' ? 'being sent' : x.status}`);
    set(x.id, { status: 'cancelled', done_at: now() });
    return `Cancelled ${named(x.msg)} (was due ${nice(x.send_at)}). It will not be sent.`;
  }

  // the claim is taken and "sending" is on disk before anything leaves; whatever happens next, it is not tried again
  async function deliver(id, msg) {
    if (!claim(id)) throw new Error('That email has already been sent or tried');
    set(id, { status: 'sending', msg });
    try {
      const text = await mail.deliver(msg);
      set(id, { status: 'sent', done_at: now(), error: undefined });
      return text;
    } catch (e) {
      set(id, { status: 'failed', done_at: now(), error: String(e.message || e) });
      throw e;
    }
  }

  async function one(id) {
    let x = find(id);
    if (!x || x.status !== 'scheduled' || x.send_at > now() || claimed(x.id)) return;
    if (now() - x.send_at > LATE) {
      set(id, { status: 'missed' });
      tell(`Not sent: ${named(x.msg)} was due ${nice(x.send_at)}, and the Mac was off or asleep (or Orbit closed) for more than two hours. Send it now? Orbit is asking; nothing goes unless you press Send.`, { bad: true, missed: card(x) });
      return;
    }
    try { await mail.verify(x.msg); } catch (e) {
      const since = x.failing || now();
      if (now() - since < GIVE_UP) { set(id, { failing: since, error: String(e.message || e) }); return; }
      set(id, { status: 'failed', done_at: now(), error: String(e.message || e) });
      tell(`Not sent: ${named(x.msg)}. ${e.message}. Nothing was sent, and it won't be tried again.`, { bad: true });
      return;
    }
    x = find(id); // cancelled while that was being checked?
    if (!x || x.status !== 'scheduled') return;
    try {
      await deliver(id, x.msg);
      tell(`Sent ${named(x.msg)} from ${x.msg.from} (scheduled for ${nice(x.send_at)}).`);
    } catch (e) {
      tell(`Failed: ${named(x.msg)}. ${e.message}. It won't be tried again: check the Sent folder before sending it yourself.`, { bad: true });
    }
  }

  async function tick() {
    if (busy || freeze.on()) return; // frozen: nothing is sent; one that gets two hours late asks first (LATE)
    busy = true;
    try { for (const x of load()) if (x.status === 'scheduled' && x.send_at <= now()) await one(x.id); }
    catch (e) { console.warn('[orbit] outbox:', e.message); }
    finally { busy = false; }
  }

  // at the start: one cut off while sending may or may not have gone
  function recover() {
    for (const x of load()) {
      if (x.status !== 'sending' && !(x.status === 'scheduled' && claimed(x.id))) continue;
      set(x.id, { status: 'unknown', done_at: now() });
      tell(`Orbit stopped while sending ${named(x.msg)}, so it may or may not have gone. Check the Sent folder; it won't be sent again by itself.`, { bad: true });
    }
  }

  // the Send button on a missed one's card: what that card showed, and only while it is still waiting
  async function sendMissed(d) {
    const x = find(String(d.replaces));
    if (!x || x.status !== 'missed') throw new Error('That email is no longer waiting (sent or cancelled already), so nothing was sent');
    const msg = Object.fromEntries(FIELDS.map((k) => [k, String(d[k] ?? '')]));
    if (!msg.to.trim() || !msg.body.trim()) throw new Error('An email needs who it goes to and what it says');
    await mail.verify(msg);
    if (find(x.id)?.status !== 'missed') throw new Error('That email is no longer waiting, so nothing was sent');
    return deliver(x.id, msg);
  }
  // missed ones whose card has not been put up yet
  const unasked = () => load().filter((x) => x.status === 'missed' && !x.asked).map(card);
  const asked = (id) => { set(String(id), { asked: true }); };

  const soon = (ms = 30000) => { clearTimeout(later); later = setTimeout(tick, ms); later.unref?.(); };
  function start() {
    try { recover(); } catch (e) { console.warn('[orbit] outbox:', e.message); tell(`Scheduled emails can't be read, so none will be sent: ${e.message}`, { bad: true }); }
    timer = setInterval(tick, EVERY);
    timer.unref?.();
    soon(); // not at once: the windows and the network need a moment
  }
  // after sleep the first look waits for the network, and the regular one with it
  const wake = () => { clearInterval(timer); timer = setInterval(tick, 60000); timer.unref?.(); soon(); };
  const stop = () => { clearInterval(timer); clearTimeout(later); };

  return { schedule, list, get, cancel, sendMissed, unasked, asked, tick, recover, start, wake, stop };
}

let current = null;
function init(deps) { current = createOutbox(deps); current.start(); return current; }
const outbox = () => { if (!current) throw new Error('Scheduled email is not running yet'); return current; };

module.exports = { createOutbox, init, outbox, stop: () => current?.stop(), LATE, GIVE_UP };
