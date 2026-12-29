// The flight recorder: what every AI in Orbit did, when, and what it was asked. One file of JSON lines a day in Orbit's
// own data folder, readable only by this user, kept for KEEP days and never sent anywhere.
// Two kinds of entry: a run (one request and all it led to) and a step (one tool). A step names its run if it has one.
// A line with an id seen before changes that entry (how it ended). It keeps short labels only: never what a tool gave
// back, never the text of an email or a file, and nothing that looks like a password or a key.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { day: dayOf } = require('./assist/time');
const { secret } = require('./assist/memory');

const KEEP = 14, MOST = 5000; // days kept; entries shown for one day
let dir = null, seq = 0, onChange = () => {}, pruned = '';
const open = new Map(); // id of a run still going -> the day whose file it is in

function init(folder, changed) {
  dir = folder; onChange = changed || onChange;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}
const files = () => { try { return fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort(); } catch { return []; } };
function prune(today) {
  if (pruned === today) return;
  pruned = today;
  const old = dayOf(new Date(Date.now() - KEEP * 864e5));
  for (const f of files()) if (f.slice(0, 10) < old) fs.rmSync(path.join(dir, f), { force: true });
}
// a recorder that can't write never stops the work it records
function put(day, entry) {
  if (!dir) return;
  try {
    prune(dayOf(new Date()));
    fs.appendFileSync(path.join(dir, day + '.jsonl'), JSON.stringify(entry) + '\n', { mode: 0o600 });
    onChange();
  } catch (e) { console.warn('[orbit] flight recorder:', e.message); }
}
function add(entry) {
  const id = `f${Date.now().toString(36)}${(++seq).toString(36)}${crypto.randomBytes(2).toString('hex')}`;
  put(dayOf(new Date()), { id, at: Date.now(), ...entry });
  return id;
}

const short = (v, n = 120) => {
  const t = String(v ?? '').replace(/\s+/g, ' ').trim();
  return secret(t) ? '[hidden]' : t.length > n ? t.slice(0, n - 1) + '…' : t;
};

// ---------------------------------------------------------------- what a tool call is called here
const base = (p) => path.basename(String(p || ''));
const host = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
const OWN = {
  Bash: (a) => ['Ran a command', a.command], Read: (a) => ['Read a file', base(a.file_path)], Write: (a) => ['Wrote a file', base(a.file_path)],
  Edit: (a) => ['Edited a file', base(a.file_path)], MultiEdit: (a) => ['Edited a file', base(a.file_path)], NotebookEdit: (a) => ['Edited a notebook', base(a.notebook_path)],
  Glob: (a) => ['Looked for files', a.pattern], Grep: (a) => ['Searched files', a.pattern], WebSearch: (a) => ['Searched the web', a.query], WebFetch: (a) => ['Read a web page', host(a.url)],
  Task: (a) => ['Started a helper', a.description], Agent: (a) => ['Started a helper', a.description], TodoWrite: () => ['Updated its to-do list', ''],
  run_command: (a) => ['Ran a command', a.command], open_url: (a) => ['Opened a web page', host(a.url)],
  type_text: (a) => ['Typed in another app', a.what], press_keys: (a) => ['Pressed keys in another app', a.keys], // never the words typed
};
// the only arguments of any other tool that are written down
const TELLS = ['title', 'name', 'to', 'subject', 'panel', 'agent', 'module', 'what', 'query', 'date', 'when', 'start'];
function label(name, args) {
  const a = args && typeof args === 'object' ? args : {}, tool = String(name || '').replace(/^mcp__orbit__/, '');
  const [what, detail] = Object.hasOwn(OWN, tool) ? OWN[tool](a)
    : [short(tool.replace(/^mcp__/, '').replace(/_+/g, ' '), 60).replace(/^./, (c) => c.toUpperCase()), TELLS.filter((k) => ['string', 'number'].includes(typeof a[k]) && a[k] !== '').slice(0, 2).map((k) => a[k]).join(' · ')];
  return { what, ...(detail ? { detail: short(detail) } : {}) };
}

// ---------------------------------------------------------------- recording
// one tool used on its own: { who, tool, args, status: 'done' | 'failed' | 'allowed' | 'refused', error }
const step = ({ who, tool, args, status = 'done', error }) => add({ who: short(who, 40), ...label(tool, args), status, ...(error ? { error: short(error) } : {}) });
// Orbit's own events (frozen, thawed, a scheduled email sent)
const note = (who, what, detail = '') => add({ who, what, ...(detail ? { detail: short(detail) } : {}), status: 'done' });

// one request, for as long as it is worked on. who: which AI. why: the request, in the user's words
function run({ who, why, self }) {
  const day = dayOf(new Date()), at = Date.now(), steps = new Map();
  const id = add({ run: true, who: short(who, 40), why: short(why, 240), ...(self ? { self: true } : {}) });
  open.set(id, day);
  const mine = (sid, entry) => put(day, { id: sid, ...entry });
  const r = {
    id,
    step(key, name, args) { r.said(key, label(name, args)); },
    said(key, words) {
      if (steps.has(key)) return;
      const sid = `${id}-${steps.size + 1}`;
      steps.set(key, sid);
      mine(sid, { at: Date.now(), in: id, who: short(who, 40), what: short(words.what, 80), ...(words.detail ? { detail: short(words.detail) } : {}) });
    },
    failed(key, error = '') { if (steps.has(key)) mine(steps.get(key), { status: 'failed', ...(error ? { error: short(error) } : {}) }); },
    end(status = 'done', error = '') { if (open.delete(id)) mine(id, { status, took: Date.now() - at, ...(error ? { error: short(error, 200) } : {}) }); },
  };
  return r;
}
// follows one Claude Code run by the events it streams (claude-runner.js)
function follow(info) {
  const r = run(info);
  let bad = '', finished = false;
  return (msg) => {
    if (msg.type === 'exit') {
      if (finished) return r.end(bad ? 'failed' : 'done', bad);
      const failed = !msg.frozen && (msg.error || msg.code > 0);
      return r.end(failed ? 'failed' : 'stopped', failed ? msg.error : '');
    }
    const ev = msg.ev || {}, parts = Array.isArray(ev.message?.content) ? ev.message.content : [];
    if (ev.type === 'assistant') for (const b of parts) if (b.type === 'tool_use') r.step(b.id, b.name, b.input);
    // why it failed can hold what a file or a page said, so only that it did is kept
    if (ev.type === 'user') for (const b of parts) if (b.type === 'tool_result' && b.is_error) r.failed(b.tool_use_id);
    if (ev.type === 'result') { finished = true; if (ev.is_error) bad = String(ev.result || 'Claude hit an error'); }
  };
}

// ---------------------------------------------------------------- reading
// → { day, days, items }: the newest first, each run with its steps
function read(day) {
  const days = files().map((f) => f.slice(0, 10)).reverse();
  day = days.includes(day) ? day : days[0] || dayOf(new Date());
  const all = new Map();
  let text = ''; try { text = fs.readFileSync(path.join(dir, day + '.jsonl'), 'utf8'); } catch {}
  for (const l of text.split('\n')) {
    if (!l) continue;
    let e; try { e = JSON.parse(l); } catch { continue; } // half a line, from a crash
    all.set(e.id, { ...all.get(e.id), ...e });
  }
  const items = [];
  for (const e of all.values()) {
    if (e.run) { e.steps = []; e.status ||= open.has(e.id) ? 'running' : 'cut'; } // cut: Orbit closed before it ended
    if (e.in) all.get(e.in)?.steps?.push(e); else items.push(e);
  }
  return { day, days, items: items.reverse().sort((a, b) => b.at - a.at).slice(0, MOST) };
}

module.exports = { init, step, note, run, follow, read, label, KEEP };
