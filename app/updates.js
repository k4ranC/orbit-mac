// Keeps this copy of Orbit up to date. Every new version is published as plain files in a public GitHub repo, with a
// list of them and their checksums (latest.json). Only the files that changed are downloaded; the rest are copied from
// the version in use. A version is used only once every file in it matches its checksum, and start.js goes back to the
// last one that worked if it doesn't start. Nothing about this Mac or its user is sent: it only reads those files.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const RAW = 'https://raw.githubusercontent.com';
const FIRST = 20000, EVERY = 30 * 60e3;   // the first look after a start, then every half hour
const AWAY = 5 * 60;                      // seconds without the keyboard or mouse before it restarts by itself
const LIMITS = { files: 5000, file: 60e6 };

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const readJSON = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
// a plain path inside the version's own folder, and nothing else
const safe = (p) => typeof p === 'string' && p.length < 300 && /^[\w@][\w@.+-]*(\/[\w@][\w@.+-]*)*$/.test(p) && !p.split('/').includes('..');
function checkList(m) {
  if (!Number.isInteger(m?.build) || m.build < 1 || typeof m.shell !== 'string' || typeof m.tag !== 'string' || !/^build-\d+$/.test(m.tag) || !Array.isArray(m.files)) throw new Error('the list of files is not one Orbit understands');
  if (!m.files.length || m.files.length > LIMITS.files) throw new Error('the list of files has an odd length');
  for (const f of m.files) if (!safe(f?.path) || !/^[0-9a-f]{64}$/.test(f.sha256) || !(f.size >= 0 && f.size <= LIMITS.file)) throw new Error('the list of files has an odd entry');
  if (!['main.js', 'package.json', 'release.json', 'src/index.html'].every((p) => m.files.some((f) => f.path === p))) throw new Error('the list of files is not complete');
  return m;
}

// here: the folder (or app.asar) of the version in use. fetcher and here are given only by the tests.
function init({ app, enabled, idle, busy, relaunch, notify, changed, openExternal, here = __dirname, fetcher = (...a) => fetch(...a), timers = true }) {
  const own = readJSON(path.join(here, 'release.json')) || {}; // build 0: made by hand (build.mjs), so any published one is newer
  const dir = path.join(app.getPath('userData'), 'updates'), file = path.join(dir, 'state.json');
  const state = () => ({ ready: 0, good: 0, bad: [], ...readJSON(file) });
  let phase = 'idle', next = 0, running = null; // idle, checking, ready, installer (needs a new Orbit.app)
  const set = (p) => { if (p !== phase) { phase = p; changed?.(); } };

  async function get(rel, kind) {
    const r = await fetcher(`${RAW}/${own.repo}/${rel}`, { cache: 'no-store', signal: AbortSignal.timeout(kind === 'json' ? 20000 : 300000) });
    if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${rel}`);
    return kind === 'json' ? r.json() : Buffer.from(await r.arrayBuffer());
  }

  async function download(m) {
    const part = path.join(dir, `${m.build}.part`), done = path.join(dir, String(m.build));
    const list = [...m.files];
    let fetched = 0;
    const lane = async () => {
      for (let f; (f = list.shift());) {
        const to = path.join(part, f.path), right = (b) => !!b && b.length === f.size && sha(b) === f.sha256;
        const local = (p) => { try { return fs.readFileSync(p); } catch { return null; } };
        if (!right(local(to))) {
          let data = local(path.join(here, f.path));
          if (!right(data)) { data = await get(`${m.tag}/app/${f.path}`, 'file'); fetched++; }
          if (!right(data)) throw new Error(`${f.path} did not arrive whole`);
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.writeFileSync(to, data);
        }
        fs.chmodSync(to, f.exec ? 0o755 : 0o644);
        await new Promise(setImmediate); // Orbit stays responsive meanwhile
      }
    };
    const lanes = await Promise.allSettled(Array.from({ length: 6 }, lane));
    const failed = lanes.find((l) => l.status === 'rejected');
    if (failed) throw failed.reason; // what did arrive is kept in .part for the next try
    // only what is in the list: something left in .part by an earlier try goes
    const wanted = new Set(m.files.map((f) => path.join(part, f.path)));
    const tidy = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) tidy(p); else if (!wanted.has(p)) fs.rmSync(p); } };
    tidy(part);
    fs.rmSync(done, { recursive: true, force: true });
    fs.renameSync(part, done);
    fs.writeFileSync(file + '.new', JSON.stringify({ ...state(), ready: m.build }));
    fs.renameSync(file + '.new', file);
    // the new one, the one in use and the last that worked stay
    const keep = new Set([m.build, own.build, state().good].map(String));
    for (const e of fs.readdirSync(dir)) if (/^\d+(\.part)?$/.test(e) && !keep.has(e)) fs.rmSync(path.join(dir, e), { recursive: true, force: true });
    return fetched;
  }

  async function look() {
    if (!own.repo || !Number.isInteger(own.build)) throw new Error('this copy was made without a place to update from');
    fs.mkdirSync(dir, { recursive: true });
    const m = checkList(await get('main/latest.json', 'json')), s = state();
    if (m.build <= own.build || s.bad.includes(m.build)) return 'current';
    if (m.shell !== own.shell) { set('installer'); return 'installer'; }
    if (s.ready !== m.build || !fs.existsSync(path.join(dir, String(m.build), 'release.json'))) { await download(m); next = m.build; } else next = m.build;
    set('ready');
    return 'ready';
  }
  // asked: from the menu, so it always says how it went
  function check(asked) {
    running ||= (async () => {
      const before = phase, had = next;
      if (phase === 'idle') set('checking');
      try {
        const r = await look();
        if (r === 'current') set('idle');
        if (r === 'installer' && (asked || before !== 'installer')) notify('There is a new version of Orbit that needs a new installer. Get it from the Orbit menu in the menu bar.');
        if (r === 'ready' && (asked || had !== next)) notify(enabled() ? 'A new version is ready. Orbit restarts into it when you are away from the Mac, or choose Restart to update in the menu bar.' : 'A new version is ready for the next time Orbit opens, or choose Restart to update in the menu bar.');
        if (r === 'current' && asked) notify('This is the newest version.');
        return r;
      } catch (e) {
        set(before === 'checking' ? 'idle' : before);
        console.warn('[orbit] update:', e.message);
        if (asked) notify(`Couldn't check for a new version: ${e.message}`);
        return 'failed';
      }
    })().finally(() => { running = null; });
    return running;
  }

  // nobody at the Mac, nothing running: a good moment
  let restarting = false;
  async function maybeRestart() {
    if (phase !== 'ready' || restarting || !enabled() || idle() < AWAY || (await busy())) return false;
    restarting = true;
    await relaunch();
    return true;
  }
  const restart = async () => {
    if (restarting) return;
    if ((await busy()) === 'task') return notify('A task is still running. Orbit updates once it has finished and you are away, or the next time it opens.');
    restarting = true;
    await relaunch();
  };

  function menuItem() {
    if (phase === 'ready') return { label: 'Restart to update', click: restart };
    if (phase === 'installer') return { label: 'Get the new installer…', click: () => openExternal(`https://github.com/${own.repo}/releases/latest`) };
    return { label: phase === 'checking' ? 'Checking for updates…' : `Check for updates (this is build ${own.build ?? '?'})`, enabled: phase !== 'checking', click: () => check(true) };
  }

  if (timers && app.isPackaged && own.repo) {
    setTimeout(() => check(false), FIRST);
    setInterval(() => check(false), EVERY);
    setInterval(() => maybeRestart().catch((e) => console.warn('[orbit] update:', e.message)), 60000);
  }
  return { check, maybeRestart, restart, menuItem, phase: () => phase };
}

module.exports = { init, checkList, safe };
