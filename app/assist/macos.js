// This Mac's own apps and voice: speaking with `say`, Apple Reminders and Apple Mail through JavaScript for
// Automation. macOS asks once for permission to control Reminders and Mail.
const { execFile, spawn } = require('child_process');
const fs = require('fs');

// Run a JXA function body with JSON arguments passed on argv (never spliced into the script), get JSON back.
// running: a Set that holds the process while it runs, for a caller that may have to stop it
function jxa(body, args = [], timeout = 60000, running) {
  const script = `function run(argv) { const args = argv.map((a) => JSON.parse(a)); ${body} }`;
  return new Promise((resolve, reject) => {
    const p = execFile('osascript', ['-l', 'JavaScript', '-e', script, ...args.map((a) => JSON.stringify(a ?? null))], { timeout, maxBuffer: 2e7 }, (err, out, errOut) => {
      running?.delete(p);
      if (err) {
        const msg = String(errOut || err.message);
        if (/-1743|not allowed|Not authorized/i.test(msg)) return reject(new Error('macOS has not allowed Orbit to control that app. Allow it in System Settings → Privacy & Security → Automation, then try again.'));
        return reject(new Error(msg.replace(/^.*execution error: /, '').trim().slice(0, 300)));
      }
      const s = String(out).trim();
      try { resolve(s ? JSON.parse(s) : null); } catch { resolve(s); }
    });
    running?.add(p);
  });
}

// ---------------------------------------------------------------- speaking
// One thing is said at a time, in order. hush() stops what is being said now (an alarm answered).
let queue = Promise.resolve();
let current = null;
let hushes = 0; // counts hush() calls, so a sentence still being fetched from the Edge voice is dropped too
const clean = (text) => String(text || '').replace(/[*_`#>]/g, '').trim();
// runs a command as "what is being said now"; resolves with its exit code (0 = finished, not stopped)
function run(cmd, args, input) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args);
    current = p;
    p.on('close', (code) => { if (current === p) current = null; resolve(code); });
    p.on('error', () => { if (current === p) current = null; resolve(-1); });
    p.stdin.on('error', () => {}); // a process that failed to start must not crash Orbit with EPIPE
    if (input != null) p.stdin.end(input); // on stdin, so text starting with "-" is never read as an option
    else p.stdin.end();
  });
}
const macSay = (text, voice) => run('say', voice ? ['-v', voice] : [], text);
// by (Comet's sentences, comet/speaker.js): { alive(), start() }: not said at all once alive() is false; start() as it
// begins; and hushBy(by) stops it without touching a reminder or an alarm
let speaking = null;
const wanted = (by) => !by?.alive || by.alive();
async function spoken(by, f) {
  speaking = by || null;
  try { by?.start?.(); return await f(); } finally { speaking = null; }
}
function hushBy(by) { if (by && speaking === by) { try { current?.kill(); } catch {} } }
function say(text, voice = '', by = null) {
  text = clean(text);
  if (!text) return Promise.resolve();
  queue = queue.then(() => (wanted(by) ? spoken(by, () => macSay(text, voice)) : null)).then(() => {}, () => {});
  return queue;
}
// said in a downloaded voice instead: fetch(text) gives { file, temp } (an audio file for afplay). On any error, or if
// it is not there in time, the Mac voice says it instead, so nothing ever goes silent.
function sayFile(text, fetch, voice = '', by = null) {
  text = clean(text);
  if (!text) return Promise.resolve();
  queue = queue.then(async () => {
    const h = hushes;
    let f = null;
    try { f = await fetch(text); } catch { f = null; }
    if (h !== hushes || !wanted(by)) { if (f?.temp) fs.rm(f.file, { force: true }, () => {}); return; } // stopped while fetching
    if (!f) return spoken(by, () => macSay(text, voice));
    const code = await spoken(by, () => run('afplay', [f.file]));
    const failed = code !== 0 && h === hushes && wanted(by); // afplay failed (not stopped): the Mac voice says it
    if (failed) f.failed?.();
    if (f.temp || failed) fs.rm(f.file, { force: true }, () => {}); // a bad cached file is not kept
    if (failed) return macSay(text, voice);
  }).then(() => {}, () => {});
  return queue;
}
function hush() { hushes++; try { current?.kill(); } catch {} }
// a short chime for alarms, from the system sounds
function chime(name = 'Glass') { execFile('afplay', [`/System/Library/Sounds/${name}.aiff`], () => {}); }

// ---------------------------------------------------------------- Apple Reminders (synced with the iPhone)
function reminders(includeCompleted = false) {
  return jxa(`
    const R = Application('Reminders'); const out = [];
    for (const l of R.lists()) {
      const rs = args[0] ? l.reminders : l.reminders.whose({ completed: false });
      const n = rs.name(), d = rs.dueDate(), c = rs.completed(), ids = rs.id();
      for (let i = 0; i < n.length; i++) out.push({ list: l.name(), title: n[i], due: d[i] ? d[i].toISOString() : null, done: c[i], id: ids[i] });
    }
    return JSON.stringify(out);`, [!!includeCompleted]);
}
function addReminder(title, due, listName) {
  return jxa(`
    const R = Application('Reminders');
    let l = R.defaultList();
    if (args[2]) { const m = R.lists().find((x) => x.name().toLowerCase() === args[2].toLowerCase()); if (!m) throw new Error('No Reminders list called ' + args[2]); l = m; }
    const props = { name: args[0] }; if (args[1]) props.dueDate = new Date(args[1]);
    l.reminders.push(R.Reminder(props));
    return JSON.stringify('Added "' + args[0] + '" to ' + l.name() + ' in Reminders');`, [title, due ? due.toISOString() : null, listName || null]);
}
function completeReminder(titleOrId) {
  return jxa(`
    const R = Application('Reminders'); const q = args[0].toLowerCase();
    for (const l of R.lists()) for (const r of l.reminders.whose({ completed: false })()) {
      if (r.id() === args[0] || r.name().toLowerCase().includes(q)) { r.completed = true; return JSON.stringify('Ticked off "' + r.name() + '"'); }
    }
    return JSON.stringify('No open reminder matched');`, [String(titleOrId)]);
}

module.exports = { jxa, say, sayFile, hush, hushBy, chime, reminders, addReminder, completeReminder };
