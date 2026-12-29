// Create's projects in this window: loaded once, changed through here, saved by themselves a moment later, undone from
// here. The files are create-store.js's; the rules are model.js's. A second screen's Create is kept in step.
import { bridge } from '../bridge.js';
import { cleanProject, edit, History, newProject } from './model.js';
import { starters } from './starters.js';

const SAVE_MS = 600, RETRY_MS = 6000;

export class Projects {
  constructor({ onChange, onNote }) {
    this.onChange = onChange; // (what: 'list' | 'project', id, by: 'here' | 'undo' | 'elsewhere')
    this.onNote = onNote;     // (text) something the user should know
    this.list = []; this.broken = []; this.images = ''; this.dir = '';
    this.revs = new Map(); this.hist = new Map(); this.dirty = new Set();
    this.timer = 0; this.saving = null; this.failed = false;
    this.kept = !!bridge.createLoad; // false: a preview, or Orbit hasn't restarted since Create was added
    live.add(this); listen();
  }
  async load() {
    if (!this.kept) { this.list = starters(); return; }
    let r = await bridge.createLoad();
    if (!r?.error && !r.seeded) r = await bridge.createSeed(starters());
    if (r?.error) throw new Error(r.error);
    Object.assign(this, { broken: r.broken, images: r.images, dir: r.dir, list: [] });
    for (const raw of r.projects) {
      try { this.list.push(cleanProject(raw)); this.revs.set(raw.id, raw.rev || 0); } catch (e) { this.broken.push({ file: `${raw.id}.json`, error: e.message }); }
    }
    this.sort();
  }
  sort() { this.list.sort((a, b) => a.order - b.order || (a.name < b.name ? -1 : 1)); }
  get(id) { return this.list.find((p) => p.id === id) || null; }
  history(id) { if (!this.hist.has(id)) this.hist.set(id, new History()); return this.hist.get(id); }
  put(p) { const i = this.list.findIndex((x) => x.id === p.id); if (i < 0) this.list.push(p); else this.list[i] = p; }

  // fn(project, its current version) changes a copy. key: changes with the same key in a row undo as one.
  // Returning false from fn means nothing changed.
  change(id, fn, key = null) {
    const before = this.get(id);
    if (!before) return null;
    let out;
    const next = edit(before, (p, v) => { out = fn(p, v); });
    if (out === false) return null;
    this.history(id).record(before, key);
    this.put(next); this.touch(id);
    this.onChange('project', id, 'here');
    return out ?? true;
  }
  undo(id) { return this.step(id, 'undo'); }
  redo(id) { return this.step(id, 'redo'); }
  step(id, way) {
    const now = this.get(id), p = now && this.history(id)[way](now);
    if (!p) return false;
    this.put(p); this.touch(id);
    this.onChange('project', id, 'undo');
    return true;
  }
  add({ name, about }) {
    const taken = [...this.list.map((p) => p.id), ...this.broken.map((b) => b.file.replace(/\.json$/, ''))];
    const p = newProject({ name, about }, taken);
    p.order = Math.max(-1, ...this.list.map((x) => x.order)) + 1;
    this.list.push(p); this.revs.set(p.id, 0); this.touch(p.id);
    this.onChange('list', p.id, 'here');
    return p;
  }
  async remove(id) {
    this.dirty.delete(id);
    if (this.saving) await this.saving; // a save under way would bring it back
    if (this.kept) { const r = await bridge.createDelete(id); if (r?.error) throw new Error(r.error); }
    this.dirty.delete(id);
    this.forget(id);
    this.onChange('list', id, 'here');
  }
  forget(id) { this.list = this.list.filter((p) => p.id !== id); this.revs.delete(id); this.hist.delete(id); this.dirty.delete(id); }

  // ---- saving: a moment after the last change, one at a time
  touch(id) { this.dirty.add(id); clearTimeout(this.timer); this.timer = setTimeout(() => this.save(), SAVE_MS); }
  save() {
    clearTimeout(this.timer);
    if (!this.kept) { this.dirty.clear(); return Promise.resolve(); }
    this.saving ||= this.saveAll().finally(() => { this.saving = null; if (this.dirty.size) this.timer = setTimeout(() => this.save(), this.failed ? RETRY_MS : SAVE_MS); });
    return this.saving;
  }
  async saveAll() {
    while (this.dirty.size) {
      const id = this.dirty.values().next().value, p = this.get(id);
      this.dirty.delete(id);
      if (!p) continue;
      const r = await bridge.createSave(p, this.revs.get(id) || 0).catch((e) => ({ error: e.message }));
      if (r.ok) { this.revs.set(id, r.rev); this.failed = false; } else if (r.gone) { this.forget(id); this.onChange('list', id, 'elsewhere'); } else if (r.conflict) {
        this.take(r.project);
        this.onNote(`${p.name} was changed somewhere else at the same time, so that version is shown. Undo brings yours back.`, p);
      } else {
        this.dirty.add(id);
        if (!this.failed) this.onNote(`${p.name} couldn't be saved (${r.error}). Orbit keeps trying.`);
        this.failed = true;
        return;
      }
    }
  }
  // the file as it is now, from the other screen or changed by hand; what was here stays one undo away
  take(raw) {
    let p;
    try { p = cleanProject(raw); } catch { return; }
    const had = this.get(p.id);
    if (had) this.history(p.id).record(had);
    this.put(p); this.revs.set(p.id, raw.rev || 0); this.dirty.delete(p.id);
    if (!had) this.sort();
    this.onChange(had ? 'project' : 'list', p.id, 'elsewhere');
  }
  changedElsewhere({ id, project }) {
    if (!project) { if (this.get(id)) { this.forget(id); this.onChange('list', id, 'elsewhere'); } return; }
    if (!this.dirty.has(id) && (project.rev || 0) > (this.revs.get(id) || 0)) this.take(project);
  }
  // Orbit is reloading or quitting: no time to wait for answers
  flushNow() {
    if (!this.kept) return;
    for (const id of this.dirty) { const p = this.get(id); if (p) bridge.createSave(p, null).catch(() => {}); }
    this.dirty.clear();
  }
  async close() { await this.save(); live.delete(this); }

  // ---- pictures for the vision board: shrunk here, so the folder stays small
  async picture(id, blob) {
    if (!this.kept) throw new Error('Pictures can be added once Orbit has restarted.');
    const bmp = await createImageBitmap(blob).catch(() => { throw new Error('That file isn\'t a picture Orbit can read.'); });
    const s = Math.min(1, 1400 / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    c.getContext('2d').drawImage(bmp, 0, 0, w, h); bmp.close();
    const out = await new Promise((ok) => c.toBlob(ok, 'image/webp', 0.84));
    if (!out) throw new Error('The picture couldn\'t be prepared.');
    const r = await bridge.createImage(id, new Uint8Array(await out.arrayBuffer()));
    if (r.error) throw new Error(r.error);
    return { file: r.file, ratio: h / w };
  }
  pictureUrl(id, file) { return /^[a-z0-9]+\.(webp|png|jpg)$/.test(file || '') && this.images ? `${this.images}/${id}/${file}` : ''; }
}

// one set of listeners for the window, however often the panel is opened and closed
const live = new Set();
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  bridge.onCreateChanged?.((m) => live.forEach((p) => p.changedElsewhere(m)));
  bridge.onPrepareRestart?.(() => live.forEach((p) => p.flushNow()));
  addEventListener('beforeunload', () => live.forEach((p) => p.flushNow()));
}
