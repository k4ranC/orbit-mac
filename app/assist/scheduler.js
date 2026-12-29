// Fires what comes due while Orbit is open and the Mac awake: spoken reminders, timers, alarms, habit nudges and
// deadline nudges. (Scheduled checks such as the morning brief are separate and off by default.)
const personal = require('./personal');
const data = require('./data');
const mac = require('./macos');
const atlas = require('./secretary'); // Atlas's wording and voice (or whoever Settings → Assistant picks to speak)

let hooks = { notice: () => {}, phone: async () => false };
let timer = null;
let woke = null;     // first wake/unlock of the Mac today, after 5 am
let active = false;  // Orbit has been used today
let ringing = null;  // { id, text, started, rings, stop }
const extra = [];    // other checks that run on the same tick (registered by later features)

function say(text) { atlas.say(text).catch(() => {}); }
// shown (labelled with who is speaking) and said
function notice(p, line) { hooks.notice({ ...p, by: atlas.name(), text: line }); say(line); }

function ring(r) {
  if (ringing) ringing.stop(true);
  const giveUp = Math.max(1, +data.prefs().alarmGiveUpMin || 10) * 60e3;
  const a = { id: r.id, text: r.text, started: Date.now(), rings: 0, stopped: false };
  a.stop = () => {
    if (a.stopped) return; a.stopped = true; clearTimeout(a.t); mac.hush();
    if (ringing === a) ringing = null;
    hooks.notice({ kind: 'alarm-off', id: a.id });
  };
  const first = atlas.alarm(a.text);
  const next = async () => {
    if (a.stopped) return;
    if (Date.now() - a.started > giveUp) { a.stop(true); say(atlas.gaveUp()); return; }
    a.rings++;
    mac.chime('Glass');
    await atlas.say(a.rings === 1 || a.rings % 4 === 0 ? first : atlas.nag(a.rings - 2)).catch(() => {});
    if (!a.stopped) a.t = setTimeout(next, a.rings < 8 ? 1500 : 8000);
  };
  ringing = a;
  hooks.notice({ kind: 'alarm', id: a.id, title: 'Alarm', text: a.text, by: atlas.name() });
  hooks.phone(first, atlas.pushTitle('Alarm'), true).catch(() => {});
  next();
}
function stopAlarm() { if (!ringing) return 'No alarm is ringing'; ringing.stop(); return 'Alarm stopped'; }

// one bad reminder or habit must not throw out of the timer (and skip everything after it): logged, and the next
// tick tries again
function tick() {
  try { tickOnce(); } catch (e) { console.error('[orbit] scheduler tick:', e); }
}
function tickOnce() {
  const now = new Date();
  for (const r of personal.popDue(now.getTime())) {
    if (r.mode === 'alarm') { if (!r.late || Date.now() - r.when < 30 * 60e3) ring(r); else hooks.notice({ kind: 'reminder', title: 'Missed alarm', by: atlas.name(), text: `${r.text} (was set for ${new Date(r.when).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})` }); continue; }
    const what = r.kind === 'timer' ? 'Timer' : 'Reminder', line = atlas.reminder(r);
    notice({ kind: 'reminder', title: what }, line);
    if (!r.late) hooks.phone(line, atlas.pushTitle(what), false).catch(() => {});
  }
  for (const d of personal.deadlineNudges(now.getTime())) {
    const exam = /exam|test/i.test(d.x.kind || '');
    notice({ kind: 'reminder', title: exam ? 'Exam countdown' : 'Deadline' }, atlas.deadline(d.x, d.hours));
  }
  for (const h of personal.habitAsks(now, woke, active)) notice({ kind: 'habit', title: 'Habit', habit: h.name }, atlas.habit(h));
  for (const f of extra) { try { f(now); } catch (e) { console.warn('[orbit] scheduled check:', e.message); } }
}

function noteWake() {
  const now = new Date();
  if (now.getHours() >= 5 && (!woke || woke.toDateString() !== now.toDateString())) woke = now;
  setTimeout(tick, 3000);
}
function noteActive() { active = true; }

function start(h) {
  hooks = { ...hooks, ...h };
  clearInterval(timer);
  timer = setInterval(tick, 20000);
  setTimeout(tick, 5000);
  // a new day: forget yesterday's wake-up
  setInterval(() => { if (woke && woke.toDateString() !== new Date().toDateString()) { woke = null; active = false; } }, 600e3);
}
function stop() { clearInterval(timer); if (ringing) ringing.stop(true); }

module.exports = { start, stop, tick, stopAlarm, noteWake, noteActive, say, extra };
