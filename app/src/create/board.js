// A project's vision board: notes, pictures and links pinned to a blueprint sheet. Drag a card by its top strip, or
// move the focused card with the arrow keys; pictures can be dropped, pasted or picked.
import { bridge } from '../bridge.js';
import { h, ask } from './dom.js';
import { addBoardItem, webUrl } from './model.js';

const TINTS = ['', '#ffc46b', '#7dffc0', '#ff8fb8', '#a78bfa'];

// store: Projects; id(): the project on show; toast, sound: the panel's
export function createBoard(host, { store, id, toast, sound }) {
  const sheet = h('div', { class: 'cr-sheet' });
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => { addPictures([...file.files]); file.value = ''; } });
  const scroller = h('div', { class: 'cr-sheet-scroll scroll', tabindex: '-1' }, sheet);
  host.append(
    h('div', { class: 'cr-board-bar' },
      h('button', { class: 'btn', onclick: () => addNote() }, '+ Note'),
      h('button', { class: 'btn', onclick: () => file.click() }, '+ Picture'),
      h('button', { class: 'btn', onclick: () => addLink() }, '+ Link'),
      h('span', { class: 'cr-hint' }, 'Drop or paste pictures and links here. Arrow keys move a card, Delete removes it, ⌘Z brings it back.')),
    scroller, file);
  const items = () => store.get(id())?.board.items || [];

  // somewhere free near the top left of what is on screen
  function spot(at) {
    if (at) { const r = sheet.getBoundingClientRect(); return { x: Math.max(0, at.x - r.left - 20), y: Math.max(0, at.y - r.top - 10) }; }
    let x = scroller.scrollLeft + 40, y = scroller.scrollTop + 40;
    while (items().some((i) => Math.abs(i.x - x) < 24 && Math.abs(i.y - y) < 24)) { x += 28; y += 28; }
    return { x, y };
  }
  function add(raw, at) {
    let made = null;
    store.change(id(), (p) => { made = addBoardItem(p, { ...raw, ...spot(at) }); return made ? true : false; });
    if (made) { sound('crSelect'); setTimeout(() => card(made.id)?.querySelector('textarea, .cr-pin-bar')?.focus(), 30); }
    return made;
  }
  const addNote = (text = '', at) => add({ type: 'note', text, w: 230 }, at);
  async function addLink() {
    const r = await ask(host.closest('.create'), { title: 'Add a link', ok: 'Add', fields: [{ key: 'url', label: 'Web address', placeholder: 'https://…', required: true }, { key: 'text', label: 'What is it?', placeholder: 'A nice hinge design' }] });
    if (r && !add({ type: 'link', url: r.url, text: r.text, w: 250 })) toast('That doesn\'t look like a web address.', 'Create', 3500);
  }
  async function addPictures(files, at) {
    const project = id();
    for (const f of files.filter((x) => x.type.startsWith('image/'))) {
      try {
        const pic = await store.picture(project, f);
        if (id() !== project) return; // another project was opened meanwhile
        add({ type: 'image', file: pic.file, ratio: pic.ratio, w: 280, text: '' }, at);
      } catch (e) { toast(e.message, 'Create', 5000); }
    }
  }
  const card = (iid) => sheet.querySelector(`[data-item="${CSS.escape(iid)}"]`);
  const change = (iid, fn, key) => store.change(id(), (p) => { const it = p.board.items.find((x) => x.id === iid); if (!it) return false; return fn(it, p); }, key);

  function draw(by) {
    const p = store.get(id());
    if (!p) return;
    const typing = sheet.contains(document.activeElement) ? document.activeElement : null;
    const typed = typing?.closest('[data-item]')?.dataset.item, inText = typing?.matches('textarea');
    if (by === 'here' && inText && sheet.querySelectorAll('[data-item]').length === p.board.items.length) return; // only its text changed
    // the card being typed in is left alone, so the cursor doesn't jump
    const keep = inText && p.board.items.find((i) => i.id === typed)?.text === typing.value ? card(typed) : null;
    sheet.replaceChildren(...p.board.items.map((it) => (keep && it.id === typed ? keep : make(it, p))));
    if (keep) typing.focus({ preventScroll: true });
    else if (typed) card(typed)?.querySelector(inText ? 'textarea' : '.cr-pin-bar')?.focus({ preventScroll: true });
    if (!p.board.items.length) sheet.append(h('div', { class: 'cr-sheet-empty' }, 'Nothing pinned yet. Add a note, drop a picture, or paste a link.'));
    sheet.style.width = `${Math.max(900, ...p.board.items.map((i) => i.x + i.w + 80))}px`;
    sheet.style.height = `${Math.max(560, ...p.board.items.map((i) => i.y + 420))}px`;
  }
  function make(it, p) {
    const bar = h('div', { class: 'cr-pin-bar', tabindex: '0', role: 'group', 'aria-label': `${it.type === 'image' ? 'Picture' : it.type === 'link' ? 'Link' : 'Note'}: ${it.text.slice(0, 60) || 'empty'}. Arrow keys move it, Delete removes it.` },
      h('span', {}, it.type === 'image' ? 'PICTURE' : it.type === 'link' ? 'LINK' : 'NOTE'),
      h('button', { class: 'cr-x', title: 'Change its colour', onclick: () => change(it.id, (x) => { x.tint = TINTS[(TINTS.indexOf(x.tint || '') + 1) % TINTS.length]; }) }, '◐'),
      h('button', { class: 'cr-x', title: 'Remove', onclick: () => remove(it.id) }, '×'));
    const el = h('div', { class: `cr-pin ${it.type}`, 'data-item': it.id }, bar);
    Object.assign(el.style, { left: `${it.x}px`, top: `${it.y}px`, width: `${it.w}px` });
    if (/^#[0-9a-f]{6}$/i.test(it.tint || '')) el.style.setProperty('--tint', it.tint);
    if (it.type === 'image') {
      const src = store.pictureUrl(p.id, it.file);
      el.append(src ? h('img', { src, alt: it.text || 'Picture', draggable: 'false', onerror: (e) => e.target.replaceWith(h('div', { class: 'cr-hint' }, 'This picture is missing.')) }) : h('div', { class: 'cr-hint' }, 'This picture is missing.'));
    }
    if (it.type === 'link') { let host1 = it.url; try { host1 = new URL(it.url).hostname.replace(/^www\./, ''); } catch {} el.append(h('button', { class: 'cr-link', title: it.url, onclick: () => bridge.openExternal(it.url) }, `${host1} ↗`)); }
    const text = h('textarea', { class: 'cr-pin-text', rows: 1, placeholder: it.type === 'note' ? 'Write something…' : 'Caption', value: it.text, 'aria-label': 'Text', oninput: () => { fit(); change(it.id, (x) => { x.text = text.value; }, `board:${it.id}`); } });
    const fit = () => { text.style.height = 'auto'; text.style.height = `${text.scrollHeight}px`; };
    const grip = h('i', { class: 'cr-pin-grip' });
    el.append(text, grip);
    requestAnimationFrame(fit);
    bar.addEventListener('pointerdown', (e) => { if (e.button === 0 && !e.target.closest('button')) drag(e, bar, it, el, false); });
    grip.addEventListener('pointerdown', (e) => { if (e.button === 0) drag(e, grip, it, el, true, fit); });
    bar.addEventListener('keydown', (e) => {
      if (e.target !== bar) return;
      const step = e.shiftKey ? 40 : 10, d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (d && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); change(it.id, (x) => { x.x = Math.max(0, x.x + d[0]); x.y = Math.max(0, x.y + d[1]); }, `move:${it.id}`); } else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(it.id); } else if (e.key === 'Enter') { e.preventDefault(); text.focus(); }
    });
    return el;
  }
  function remove(iid) { store.change(id(), (p) => { p.board.items = p.board.items.filter((x) => x.id !== iid); }); sound('crPull'); scroller.focus({ preventScroll: true }); }
  function drag(e, on, it, el, resize, fit) {
    e.preventDefault(); on.focus?.();
    const sx = e.clientX, sy = e.clientY, sl = scroller.scrollLeft, st = scroller.scrollTop;
    let to = null;
    on.setPointerCapture(e.pointerId);
    el.classList.add('held');
    const move = (ev) => {
      const dx = ev.clientX - sx + scroller.scrollLeft - sl, dy = ev.clientY - sy + scroller.scrollTop - st;
      if (!to && Math.hypot(dx, dy) < 3) return;
      to = resize ? { w: Math.max(120, Math.min(900, it.w + dx)) } : { x: Math.max(0, Math.round(it.x + dx)), y: Math.max(0, Math.round(it.y + dy)) };
      if (resize) { el.style.width = `${to.w}px`; fit(); } else { el.style.left = `${to.x}px`; el.style.top = `${to.y}px`; }
    };
    const end = () => {
      on.removeEventListener('pointermove', move); on.removeEventListener('pointerup', end); on.removeEventListener('pointercancel', end);
      el.classList.remove('held');
      if (!to) return;
      change(it.id, (x, p) => { Object.assign(x, to); if (!resize) { p.board.items = [...p.board.items.filter((y) => y !== x), x]; } }); // the last one moved is on top
      sound('crSnap');
    };
    on.addEventListener('pointermove', move); on.addEventListener('pointerup', end); on.addEventListener('pointercancel', end);
  }
  const linkIn = (t) => { const s = String(t || '').trim(); return /^https?:\/\/\S+$/i.test(s) ? webUrl(s) : ''; };
  host.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); host.classList.add('drop'); });
  host.addEventListener('dragleave', (e) => { if (!host.contains(e.relatedTarget)) host.classList.remove('drop'); });
  host.addEventListener('drop', (e) => {
    e.preventDefault(); e.stopPropagation(); host.classList.remove('drop');
    const at = { x: e.clientX, y: e.clientY }, files = [...e.dataTransfer.files];
    if (files.length) return void addPictures(files, at);
    const url = linkIn(e.dataTransfer.getData('text/uri-list').split('\n')[0]), text = e.dataTransfer.getData('text/plain');
    if (url) add({ type: 'link', url, w: 250 }, at); else if (text) addNote(text, at);
  });
  return {
    draw,
    // pasted anywhere on the board, unless into a text box
    paste(e) {
      if (e.target.closest?.('input, textarea')) return;
      const files = [...(e.clipboardData?.files || [])], text = e.clipboardData?.getData('text/plain') || '';
      if (files.length) { e.preventDefault(); addPictures(files); } else if (text.trim()) { e.preventDefault(); const url = linkIn(text); if (url) add({ type: 'link', url, w: 250 }); else addNote(text.trim()); }
    },
    focus: () => scroller.focus({ preventScroll: true }),
  };
}
