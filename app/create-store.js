// Create's projects on disk: plain JSON, one file per project, in Orbit's data folder
// (~/Library/Application Support/Orbit/create). The format is in docs/CREATE-FORMAT.md; what the fields mean is
// src/create/model.js's business, this only keeps them safely.
//   projects/<id>.json        one invention
//   images/<id>/<file>        its vision board's pictures (already shrunk by the panel)
//   state.json                { seeded }: the starter projects were added once, so deleting them sticks
// A file that can't be read is reported and never written over.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const MAX_PROJECT = 4e6, MAX_IMAGE = 4e6;
const ORPHAN_AFTER = 24 * 3600e3; // a picture no project mentions goes after a day (undo may still want it before)

function writeSafe(file, text) { // a crash half-way never leaves half a file
  fs.writeFileSync(file + '.tmp', text);
  fs.renameSync(file + '.tmp', file);
}
function imageType(b) {
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (b.length > 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  return null;
}

function createStore(dir) {
  const projects = path.join(dir, 'projects'), images = path.join(dir, 'images'), stateFile = path.join(dir, 'state.json');
  const ready = () => fs.mkdirSync(projects, { recursive: true });
  const checkId = (id) => { if (typeof id !== 'string' || !ID.test(id)) throw new Error('Not a project id'); return id; };
  const fileOf = (id) => path.join(projects, checkId(id) + '.json');
  const state = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) || {}; } catch { return {}; } };

  function read(id) {
    const f = fileOf(id);
    if (!fs.existsSync(f)) return null;
    const p = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('not a project');
    p.id = id; // the file name is what counts
    return p;
  }
  function load() {
    ready();
    const out = { projects: [], broken: [], seeded: !!state().seeded, dir, images: pathToFileURL(images).href };
    for (const f of fs.readdirSync(projects).sort()) {
      if (!f.endsWith('.json')) continue;
      const id = f.slice(0, -5);
      if (!ID.test(id)) { out.broken.push({ file: f, error: 'its name should be small letters, numbers and dashes' }); continue; }
      try { out.projects.push(read(id)); } catch (e) { out.broken.push({ file: f, error: e.message }); }
    }
    return out;
  }
  function write(id, project, rev) {
    const p = { ...project, id, rev, updatedAt: Date.now() };
    const text = JSON.stringify(p, null, 1);
    if (text.length > MAX_PROJECT) throw new Error('The project is too big to save');
    writeSafe(fileOf(id), text);
    return p;
  }
  // base: the rev this change was made on. If the file has moved on since (the other screen's Create, or an edit by
  // hand), nothing is written and what is there comes back. null: save regardless (Orbit is closing).
  function save(project, base) {
    ready();
    const id = checkId(project?.id);
    if (!Array.isArray(project.versions)) throw new Error('Not a Create project');
    let now;
    try { now = read(id); } catch (e) { throw new Error(`${id}.json can't be read, so it was left alone: ${e.message}`); }
    if (!now && base > 0) return { gone: true }; // deleted on the other screen: a late save doesn't bring it back
    const rev = now ? Number(now.rev) || 0 : 0;
    if (now && base !== null && base !== undefined && rev !== Number(base)) return { conflict: true, project: now };
    return { ok: true, project: write(id, project, Math.max(rev, Number(base) || 0) + 1) };
  }
  // the starter projects, once ever; a file already there is left alone
  function seed(list) {
    ready();
    if (state().seeded) return false;
    for (const p of list || []) if (!fs.existsSync(fileOf(p.id))) write(p.id, p, 1);
    writeSafe(stateFile, JSON.stringify({ ...state(), seeded: true }));
    return true;
  }
  function remove(id) {
    fs.rmSync(fileOf(id), { force: true });
    fs.rmSync(path.join(images, checkId(id)), { recursive: true, force: true });
  }
  function addImage(id, bytes) {
    const b = Buffer.from(bytes);
    const ext = imageType(b);
    if (!ext) throw new Error('That is not a picture Orbit can keep');
    if (b.length > MAX_IMAGE) throw new Error('The picture is too big');
    const to = path.join(images, checkId(id));
    fs.mkdirSync(to, { recursive: true });
    const file = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.${ext}`;
    fs.writeFileSync(path.join(to, file), b);
    return file;
  }
  // pictures whose card was deleted. A project that can't be read keeps all of its own.
  function sweep(now = Date.now()) {
    let gone = 0, ids = [];
    try { ids = fs.readdirSync(images); } catch { return 0; }
    for (const id of ids) {
      if (!ID.test(id)) continue;
      let text;
      try { text = JSON.stringify(read(id) || {}); } catch { continue; }
      const from = path.join(images, id);
      let files = [];
      try { files = fs.readdirSync(from); } catch { continue; }
      for (const f of files) {
        const full = path.join(from, f);
        if (text.includes(JSON.stringify(f)) || now - fs.statSync(full).mtimeMs < ORPHAN_AFTER) continue;
        fs.rmSync(full, { force: true }); gone++;
      }
    }
    return gone;
  }
  return { load, read, save, seed, remove, addImage, sweep };
}

// windows(): every Orbit window, so a second screen's Create follows what is changed in the first
function init({ ipcMain, userData, windows }) {
  const store = createStore(path.join(userData, 'create'));
  const tell = (from, msg) => windows().forEach((w) => { if (w.webContents !== from) w.webContents.send('create:changed', msg); });
  const guard = (f) => (e, ...a) => { try { return f(e, ...a); } catch (err) { return { error: String(err.message || err) }; } };
  let swept = false;
  ipcMain.handle('create:load', guard(() => {
    if (!swept) { swept = true; setTimeout(() => { try { store.sweep(); } catch (e) { console.warn('[orbit] create:', e.message); } }, 5000); }
    return store.load();
  }));
  ipcMain.handle('create:seed', guard((_e, list) => { store.seed(list); return store.load(); }));
  ipcMain.handle('create:save', guard((e, project, base) => {
    const r = store.save(project, base);
    if (r.ok) tell(e.sender, { id: r.project.id, project: r.project });
    return r.ok ? { ok: true, rev: r.project.rev } : r;
  }));
  ipcMain.handle('create:delete', guard((e, id) => { store.remove(id); tell(e.sender, { id, project: null }); return { ok: true }; }));
  ipcMain.handle('create:image', guard((_e, id, bytes) => ({ ok: true, file: store.addImage(id, bytes) })));
  return store;
}

module.exports = { init, createStore };
