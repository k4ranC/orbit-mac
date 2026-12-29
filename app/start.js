// The first file of this copy of Orbit to run. New versions of Orbit's own code (updates.js) are kept in its data
// folder, and Orbit.app itself never changes, so macOS keeps the permissions given to it. This picks the newest version
// that works and starts it. A new version that crashes twice before its first window is up, or never shows one, is put
// aside for good and the last one that worked starts instead.
const { app, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

const readJSON = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const FIRST_WINDOW = 120000; // a new version has this long to show its first window

// this copy of Orbit keeps its data in a folder of its own (a folder given on the command line wins)
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'OrbitDesktop'));

const dir = path.join(app.getPath('userData'), 'updates'), file = path.join(dir, 'state.json');
const own = readJSON(path.join(__dirname, 'release.json')) || { build: 0, shell: '' };
const load = () => ({ ready: 0, good: 0, bad: [], starting: 0, tries: 0, ...readJSON(file) });
const save = (patch) => { try { fs.writeFileSync(file + '.new', JSON.stringify({ ...load(), ...patch })); fs.renameSync(file + '.new', file); return true; } catch { return false; } };

// newer than the version inside the app, made for this app, and not one that failed
function usable(build, s) {
  if (!build || build <= own.build || s.bad.includes(build)) return false;
  const r = readJSON(path.join(dir, String(build), 'release.json'));
  return !!r && r.build === build && r.shell === own.shell;
}
const putAside = (build) => { const s = load(); return save({ bad: [...new Set([...s.bad, build])].slice(-20), starting: 0, tries: 0, ready: s.ready === build ? 0 : s.ready }); };

function choose() {
  let s = load();
  if (s.starting && s.starting !== s.good && s.tries >= 2) { putAside(s.starting); s = load(); }
  return [s.ready, s.good].find((b) => usable(b, s)) || 0;
}

const build = app.isPackaged ? choose() : 0;
if (!build) require('./main.js');
else {
  const s = load(), proven = s.good === build;
  const again = () => { if (putAside(build)) app.relaunch(); app.exit(0); };
  // if this can't be written down, a version that fails couldn't be put aside either: use the one inside the app
  if (!proven && !save({ starting: build, tries: (s.starting === build ? s.tries : 0) + 1 })) require('./main.js');
  else {
    if (!proven) {
      const t = setTimeout(() => { console.warn(`[orbit] build ${build} did not show a window; going back`); again(); }, FIRST_WINDOW);
      ipcMain.once('orbit:booted', () => { clearTimeout(t); save({ good: build, starting: 0, tries: 0 }); });
      app.once('will-quit', () => { clearTimeout(t); if (load().starting === build) save({ starting: 0, tries: 0 }); }); // quit by hand is not a crash
    }
    try { require(path.join(dir, String(build), 'main.js')); } catch (e) {
      console.warn(`[orbit] build ${build} did not start:`, e);
      if (proven) putAside(build), app.relaunch(), app.exit(0); else again();
    }
  }
}
