// Memory: the one shared memory Claude, Lyra and Atlas all read at the start and add to (assist/memory.js, a small
// capped file in Orbit's data folder). Read, add, edit and delete entries here. Passwords and secrets are refused.
import { bridge } from '../bridge.js';
import { ICONS } from '../icons.js';
import { PERSONAS } from '../personas.js';
import { el } from '../el.js';
import { btn } from './btn.js';

const ORDER = ['about', 'plans', 'decisions', 'log'];
const HINT = {
  about: 'Lasting facts about you: course, routines, people, preferences',
  plans: 'What you intend to do',
  decisions: 'What was decided, and why',
  log: 'What Claude, Lyra and Atlas have done (the oldest drop off)',
};
const who = (by) => PERSONAS[by] || { name: 'You', color: 'var(--accent)' };
const when = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function MemoryApp(body, { win, toast }) {
  body.innerHTML = `<div class="memory scroll">
    <p class="mem-note">One shared memory that Claude, Lyra and Atlas read at the start and add to, so none of them is out of date. It stays on this Mac and goes only to the model you are using, as part of what it is already sent (Claude, or Gemini for the live voice). Passwords and other secrets are never kept.</p>
    <div class="mem-sections"></div></div>`;
  const host = body.querySelector('.mem-sections');
  let editing = false, data = null, shownJson = '';
  btn(win.actions, ICONS.refresh, 'Refresh', () => load(true));

  async function load(force = false) { // force: draw even if nothing changed (to put back an entry being edited)
    if (!bridge.memoryAll) { host.replaceChildren(el('div', 'board-empty', 'The memory lives in the Mac app.')); return; }
    if (editing) return;
    const next = await bridge.memoryAll().catch(() => null);
    if (!next || editing) return; // (you may have started editing while it was being read)
    // drawn again only when something changed, so the sections don't animate in afresh every 15 seconds
    const json = JSON.stringify(next);
    if (!force && json === shownJson && host.children.length) return;
    data = next; shownJson = json;
    draw();
  }
  async function act(p, done) {
    const r = await p.catch((e) => ({ ok: false, error: e.message }));
    if (!r?.ok) toast(r?.error || 'That didn\'t work', 'Memory', 6000);
    else done?.(r);
    editing = false; load(true);
  }

  function entry(sec, e) {
    const row = el('div', 'mem-entry');
    const p = who(e.by);
    row.style.setProperty('--who', p.color);
    const text = el('div', 'mem-text', e.text);
    const meta = el('small', 'mem-meta', `${p.name} · ${when(e.at)}`);
    const acts = el('div', 'mem-acts');
    const edit = el('button', 'icon-btn', '✎'); edit.title = 'Edit';
    const del = el('button', 'icon-btn', '×'); del.title = 'Delete';
    del.onclick = () => act(bridge.memoryRemove(e.id));
    edit.onclick = () => {
      editing = true;
      const box = el('textarea', 'field mem-edit'); box.value = e.text; box.maxLength = 280; box.rows = 2;
      text.replaceWith(box); box.focus(); box.setSelectionRange(box.value.length, box.value.length);
      let done = false; // Enter, Escape or leaving the box: only the first counts
      const save = () => { if (done) return; done = true; const v = box.value.trim(); if (!v || v === e.text) { editing = false; return load(true); } act(bridge.memoryEdit(e.id, v)); };
      box.onkeydown = (ev) => {
        if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); save(); }
        if (ev.key === 'Escape') { ev.stopPropagation(); done = true; editing = false; load(true); }
      };
      box.onblur = save;
    };
    acts.append(edit, del);
    const left = el('div'); left.append(text, meta);
    row.append(left, acts);
    return row;
  }

  function section(k) {
    const s = data.sections[k];
    const box = el('section', 'mem-sec');
    const head = el('div', 'mem-head');
    const t = el('div'); t.append(el('b', '', s.title), el('small', '', HINT[k]));
    const count = el('span', 'mem-count', `${s.entries.length}/${s.cap}`);
    head.append(t, count);
    box.append(head);
    const list = el('div', 'mem-list');
    const items = k === 'log' ? [...s.entries].reverse() : s.entries; // the log newest first
    items.forEach((e) => list.append(entry(k, e)));
    if (!items.length) list.append(el('small', 'mem-empty', k === 'log' ? 'Nothing logged yet.' : 'Nothing yet.'));
    box.append(list);
    const add = el('input', 'field mem-add'); add.placeholder = k === 'log' ? 'Add a line to the log…' : `Add to ${s.title.toLowerCase()}…`; add.maxLength = 280;
    add.onfocus = () => { editing = true; };
    add.onblur = () => { if (!add.value.trim()) { editing = false; } };
    add.onkeydown = (ev) => {
      if (ev.key !== 'Enter' || !add.value.trim()) return;
      const v = add.value.trim(); add.value = '';
      act(bridge.memoryAdd(k, v, 'you'));
    };
    box.append(add);
    return box;
  }

  function draw() {
    host.replaceChildren(...ORDER.filter((k) => data.sections[k]).map(section));
    const n = ORDER.reduce((a, k) => a + (data.sections[k]?.entries.length || 0), 0);
    win.setSub(n ? `${n} entr${n === 1 ? 'y' : 'ies'}` : '');
  }

  load();
  // the others add to it as they go: look again now and then, and whenever Orbit comes back to the front
  const t = setInterval(load, 15000);
  const onFocus = () => load();
  addEventListener('focus', onFocus);
  return { unmount: () => { clearInterval(t); removeEventListener('focus', onFocus); } };
}
