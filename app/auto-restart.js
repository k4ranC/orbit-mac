// Rebuilds and restarts Orbit by itself after a change that needs it. It waits until no background task is
// running or queued (chat replies and terminal commands don't hold it up), checks the syntax of every JS file, builds with scripts/rebuild.sh, waits again, then lets the script swap the app.
// The request is kept in a file and cleared before the swap, so one change can never restart Orbit twice. A failed
// syntax check or build is offered to the interface for an automatic fix (an improve_orbit task), then the rebuild
// is tried again: MAX_REPAIRS times at most. After that, or any other failure, nothing is tried again until Orbit's
// code is changed again.
// So that a click on Rebuild restarts Orbit at once, the update is also built ahead of time, in the background, once
// the source has stopped changing and no task is running (prepare). A rebuild of any kind uses it if the source is
// still the same; otherwise it builds first, as it would have. Preparing says nothing if it fails: the rebuild will.
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');

const MAX_REPAIRS = 2;
const QUIET = 3000; // no task for this long first, so one that follows straight on is seen
const LOG = '/tmp/orbit-rebuild.log';
const SKIP = new Set(['node_modules', 'dist', 'build', 'docs', 'systems', 'vendor', '.git', '.claude']); // not part of the app, or (src/vendor) not ours to check or mend
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function sourceFiles(root, dir = '') {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) return SKIP.has(e.name) ? [] : sourceFiles(root, rel);
    return /\.(js|mjs|cjs)$/.test(e.name) || rel === 'package.json' || rel === path.join('scripts', 'rebuild.sh') ? [rel] : [];
  });
}
const stamp = (root) => sourceFiles(root).map((f) => { const s = fs.statSync(path.join(root, f)); return `${f}:${s.mtimeMs}:${s.size}`; }).join('|');

// every file that goes into the app (as in scripts/quick-asar.mjs), so a prepared update is only used if it's current
const NOT_PACKED = new Set(['node_modules', 'dist', 'docs', 'systems', '.git', '.claude', 'logs', 'sessions', 'reports']);
const NOT_SOURCE = /^(\.DS_Store|.*\.log|__pycache__|source-path\.txt)$/; // written by a build or a run, not by a change
function appStamp(root, dir = '') {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).map((e) => {
    if ((!dir && NOT_PACKED.has(e.name)) || NOT_SOURCE.test(e.name)) return '';
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) return appStamp(root, rel);
    if (!e.isFile()) return '';
    const s = fs.statSync(path.join(root, rel));
    return `${rel}:${s.mtimeMs}:${s.size}|`;
  }).join('');
}

// node --check, one file at a time, with Electron's own Node (src/ files as modules)
function check(root, file) {
  const module = file.startsWith('src' + path.sep);
  return new Promise((resolve) => {
    const child = execFile(process.execPath, module ? ['--input-type=module', '--check'] : ['--check', path.join(root, file)],
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 30000 },
      (err, _out, errOut) => resolve(err ? String(errOut || err.message).trim().slice(0, 1500) : ''));
    child.stdin.on('error', () => {});
    child.stdin.end(module ? fs.readFileSync(path.join(root, file)) : '');
  });
}

// Checks every JS file, `lanes` at a time: { file, error } for the first one that fails, or null. A file that passed
// isn't checked again until it changes.
const passed = new Map(); // full path -> mtime and size
async function checkAll(root, lanes) {
  const files = sourceFiles(root).filter((f) => /js$/.test(f));
  let bad = null;
  await Promise.all(Array.from({ length: lanes }, async () => {
    while (files.length && !bad) {
      const file = files.shift(), full = path.join(root, file);
      const s = fs.statSync(full), key = `${s.mtimeMs}:${s.size}`;
      if (passed.get(full) === key) continue;
      const error = await check(root, file);
      if (error) bad ||= { file, error };
      else passed.set(full, key);
    }
  }));
  return bad;
}

// busy(): why Orbit can't restart right now ('' when it can). notify(kind, text): tell the interface.
// spawnScript: only the tests pass it.
function init({ app, sourceDir, file, enabled, busy, relaunch, notify, spawnScript = spawn }) {
  let state = {};
  try { state = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch {}
  const save = () => { try { fs.writeFileSync(file, JSON.stringify(state)); return true; } catch (e) { console.warn('[orbit] auto restart:', e.message); return false; } };
  // the app was built again since the change (by hand, say): nothing left to do
  try { if (state.needed && app.isPackaged && require('original-fs').statSync(app.getAppPath()).mtimeMs > state.at) { state = {}; save(); } } catch {}

  let running = false;
  let quietSince = 0;
  let told = false; // one "waiting" note per change
  let busySince = 0;

  async function quiet() {
    const why = await busy();
    if (why) {
      quietSince = 0;
      busySince ||= Date.now();
      // never wait unseen: after 10 minutes of tasks, say so once
      if (why === 'task' && !told && Date.now() - busySince > 10 * 60e3) { told = true; notify('waiting', 'Orbit restarts to apply its update once the tasks still running or queued finish.'); }
      return false;
    }
    busySince = 0;
    quietSince ||= Date.now();
    return Date.now() - quietSince >= QUIET;
  }

  // keeps the current app and has Claude told
  function giveUp(what, error, tries) {
    state = { needed: true, blocked: true, gaveUp: true, at: state.at || Date.now(), repairs: tries, failure: { id: `rebuild:${Date.now()}`, file: what, error, tries } };
    save();
    notify('failed');
  }

  // fixable: the syntax check or the build, which a change to Orbit's code can put right
  function fail(what, error, fixable) {
    const tries = state.repairs || 0;
    if (!fixable || tries >= MAX_REPAIRS) return giveUp(what, error, tries);
    state = { needed: true, blocked: true, at: state.at || Date.now(), repairs: tries, repair: { id: `rebuild:${Date.now()}`, file: what, error, attempt: tries + 1 } };
    if (!save()) return giveUp(what, error, tries); // the count must be kept, or it could try for ever
    notify('repair');
  }

  // installing needs nothing from the login shell's PATH, and reading the user's profile would only delay it
  const script = (mode, opts) => spawnScript('/bin/zsh', [mode === 'install' ? '-c' : '-lc', `./scripts/rebuild.sh ${mode}`], { cwd: sourceDir, stdio: 'ignore', env: { ...process.env, ORBIT_REBUILD_OK: '1' }, ...opts });
  const exit = (child) => new Promise((resolve) => { child.on('error', (e) => resolve(e.message)); child.on('exit', (code) => resolve(code)); });
  const logTail = () => { try { return fs.readFileSync(LOG, 'utf8').trim().split('\n').slice(-25).join('\n').slice(-2000); } catch { return ''; } };

  // The update built ahead of time: ready is the appStamp it was made from.
  let ready = '';
  let preparing = null;
  let seen = '', tried = ''; // the source at the last look, and as it was when last prepared
  async function prepare(now) {
    ready = '';
    try {
      if (await checkAll(sourceDir, 2)) return;
      if ((await exit(script('prepare'))) === 0 && appStamp(sourceDir) === now) ready = now;
    } catch (e) { console.warn('[orbit] preparing the update:', e.message); }
  }
  async function lookAhead() {
    if (!app.isPackaged || !sourceDir || running || preparing || state.repair) return;
    const now = appStamp(sourceDir);
    const settled = now === seen;
    seen = now;
    if (!settled || now === tried || (await busy()) || running) return;
    tried = now;
    preparing = prepare(now).finally(() => { preparing = null; });
  }

  // manual: the user clicked. accepted: they were warned about the tasks running then and went ahead, so it doesn't
  // hold the restart up (it is saved and resumed). Without that, a manual rebuild still waits after building (which
  // takes minutes) until whatever started meanwhile has finished, like an automatic one.
  async function run(manual, accepted = false) {
    if (running || !sourceDir) return;
    running = true;
    try {
      await preparing; // never two builds at once, and it may be the one needed
      const before = stamp(sourceDir);
      const now = app.isPackaged ? appStamp(sourceDir) : '';
      if (!ready || ready !== now) {
        const bad = await checkAll(sourceDir, 8);
        if (bad) return fail(bad.file, bad.error, true);
        if (app.isPackaged) {
          ready = '';
          const code = await exit(script('build'));
          if (code !== 0) return fail('the build (scripts/rebuild.sh)', logTail() || String(code), code !== 5);
          ready = tried = now; // kept if this restart is put off
        }
      }
      if (!manual) {
        // something may have started, or changed the code, while it was building
        quietSince = 0;
        while (!(await quiet())) {
          if (!enabled()) return;
          await sleep(3000);
        }
        if (stamp(sourceDir) !== before) return; // what was built is out of date: the next tick builds again
      } else if (!accepted && (await busy())) {
        notify('waiting', 'Orbit is rebuilt. It restarts once the tasks that started meanwhile have finished.');
        while (await busy()) await sleep(3000);
      }
      state = {};
      if (!save() && !manual) return; // without this it could restart again and again
      if (!app.isPackaged) return void (await relaunch());
      ready = ''; // used up, or no good if installing it fails
      const child = script('install', { detached: true });
      child.unref(); // it runs on after Orbit quits
      const code = await exit(child); // only comes back here if it failed before quitting Orbit
      if (code !== 0) fail('installing the new app (scripts/rebuild.sh)', logTail() || String(code));
    } catch (e) {
      fail('the rebuild', e.message);
    } finally {
      running = false;
      quietSince = 0;
    }
  }

  setInterval(() => lookAhead().catch((e) => console.warn('[orbit] preparing the update:', e.message)), 6000).unref?.();

  let ticking = false;
  setInterval(async () => {
    if (ticking || running || !state.needed || state.blocked || !(enabled() || state.retry)) { if (!state.needed) quietSince = 0; return; }
    ticking = true;
    // !enabled(): retrying, after its fix, a rebuild that was asked for by hand
    try { if (await quiet()) run(!enabled()); } finally { ticking = false; }
  }, 3000);

  return {
    // a change to Orbit landed (or was undone); rebuild: it touched parts outside src/
    changed(rebuild) {
      if (rebuild) state = { ...state, needed: true, at: Date.now() };
      else if (!state.blocked) return;
      state.blocked = false;
      if (state.gaveUp) { state.gaveUp = false; state.repairs = 0; } // new code: a new failure gets its own attempts
      told = false;
      quietSince = 0;
      busySince = 0;
      save();
    },
    // Claude was asked for a rebuild: like an automatic one it waits for the tasks, even with automatic restarts off.
    // Not again right after a restart: a reply cut off by it is resumed and could ask a second time, for ever.
    request(upFor = process.uptime()) {
      if (!sourceDir) return "Orbit's source folder wasn't found, so it can't rebuild itself.";
      if (upFor < 180) return "Not started: Orbit restarted less than 3 minutes ago. If this rebuild was asked for before that, it is done: tell the user. If they want another one now, Settings has a Rebuild button.";
      if (running) return 'Orbit is already rebuilding. It restarts by itself.';
      if (state.repair) return 'The last rebuild failed and Orbit is fixing it. It rebuilds by itself after that.';
      state = { needed: true, retry: true, at: Date.now() };
      told = false; quietSince = 0; busySince = 0;
      save();
      return 'Orbit rebuilds and restarts by itself in a moment, once no task is running or queued. This chat is kept. If it fails, the current app stays and you are told.';
    },
    rebuildNow: (accepted) => {
      if (state.gaveUp) { state.gaveUp = false; state.repairs = 0; }
      return run(true, accepted);
    },
    // the fix waiting to be made, or being made (it then has a taskId)
    repair: () => state.repair || null,
    repairStarted(id, taskId) {
      if (state.repair?.id !== id) return;
      state.repair.taskId = taskId;
      state.repairs = state.repair.attempt;
      save();
    },
    // the fix task ended: rebuild again, unless the user cancelled it
    repairDone(id, cancelled) {
      const r = state.repair;
      if (r?.id !== id) return;
      if (cancelled) return giveUp(r.file, r.error, r.attempt);
      delete state.repair;
      state.blocked = false;
      state.retry = true;
      quietSince = 0;
      save();
    },
    takeFailure() {
      const f = state.failure || null;
      if (f) { delete state.failure; save(); }
      return f;
    },
  };
}

module.exports = { init };
