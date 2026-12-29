// Files attached to a chat (Claude, the agent chats and Codex): the chips, and the attach button, drag and drop, and
// paste that collect them before sending. attachments.js (main process) stores them.
import { bridge } from './bridge.js';
import { ICONS } from './icons.js';

const MAX_FILES = 10;

const fileUrl = (p) => 'file://' + String(p).split('/').map(encodeURIComponent).join('/');
const EXT = (name) => (/\.([^.]{1,5})$/.exec(name)?.[1] || 'file').toUpperCase();

// one attachment: a thumbnail for an image, a named chip otherwise. `remove` adds the × (before sending)
export function fileEl(f, remove) {
  const c = document.createElement('div');
  c.className = `att ${f.kind}${f.busy ? ' busy' : ''}`;
  c.title = f.name;
  const addX = () => {
    if (!remove) return;
    const x = document.createElement('button'); x.type = 'button'; x.className = 'att-x'; x.textContent = '×'; x.title = 'Remove';
    x.onclick = (e) => { e.stopPropagation(); remove(); };
    c.appendChild(x);
  };
  const label = () => { c.classList.remove('image'); c.innerHTML = '<i></i><span></span>'; c.firstChild.textContent = f.busy ? '' : EXT(f.name); c.lastChild.textContent = f.name; };
  if (f.kind === 'image' && f.path) {
    const img = document.createElement('img'); img.src = fileUrl(f.path); img.alt = f.name; img.draggable = false;
    img.onerror = () => { label(); addX(); c.title = `${f.name} (the stored copy was cleared to save space)`; };
    c.appendChild(img);
  } else label();
  addX();
  if (!remove && f.path) c.onclick = () => bridge.showInFinder?.(f.path);
  return c;
}

// `chat`: the panel's .cchat element, holding .cchat-foot > form.cchat-input > input.field. The tray, the + button
// and the drop target are added to it. `onDrop` runs before dropped files are added; `blocked()` turns paste off.
export function attachTray(chat, { input, onDrop, blocked = () => false }) {
  const foot = chat.querySelector('.cchat-foot');
  const tray = document.createElement('div'); tray.className = 'att-tray atts'; tray.hidden = true;
  foot.prepend(tray);
  const addBtn = document.createElement('button');
  addBtn.className = 'btn att-add'; addBtn.type = 'button'; addBtn.title = 'Attach files (or drop or paste them)'; addBtn.innerHTML = ICONS.plus;
  const picker = document.createElement('input'); picker.type = 'file'; picker.multiple = true; picker.hidden = true;
  input.before(addBtn, picker);
  const overlay = document.createElement('div'); overlay.className = 'att-drop'; overlay.textContent = 'Drop to attach';
  chat.appendChild(overlay);

  let pending = [];
  function draw() {
    tray.innerHTML = '';
    tray.hidden = !pending.length;
    pending.forEach((f) => tray.appendChild(fileEl(f, () => {
      pending = pending.filter((x) => x !== f);
      if (f.id) bridge.attachRemove(f.id); else f.removed = true;
      draw(); input.focus();
    })));
  }
  function showError(text) {
    const n = document.createElement('div'); n.className = 'att-error'; n.textContent = text;
    foot.prepend(n);
    setTimeout(() => n.remove(), 6000);
  }
  function attach(files) {
    if (!bridge.attachAdd) return;
    const room = Math.max(0, MAX_FILES - pending.length);
    if (files.length > room) showError(`Up to ${MAX_FILES} files a message.`);
    for (const file of files.slice(0, room)) {
      // a pasted screenshot has no file on disk: its bytes are sent instead
      const path = bridge.pathForFile(file);
      const name = path || file.name !== 'image.png' ? file.name : `pasted-${new Date().toTimeString().slice(0, 8).replace(/:/g, '.')}.png`;
      const item = { name, kind: 'file', busy: true };
      pending.push(item);
      (async () => bridge.attachAdd(path ? { path } : { name, data: await file.arrayBuffer() }))()
        .catch((e) => ({ ok: false, error: e.message }))
        .then((r) => {
          if (item.removed) { if (r.ok) bridge.attachRemove(r.id); return; }
          if (r.ok) Object.assign(item, r, { busy: false });
          else { pending = pending.filter((x) => x !== item); showError(`${name}: ${r.error}`); }
          draw();
        });
    }
    draw(); input.focus();
  }
  if (!bridge.attachAdd) addBtn.hidden = true;
  addBtn.onclick = () => picker.click();
  picker.onchange = () => { attach([...picker.files]); picker.value = ''; };
  const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
  chat.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = foot.hidden ? 'none' : 'copy'; chat.classList.toggle('drop', !foot.hidden); });
  chat.addEventListener('dragleave', (e) => { if (!chat.contains(e.relatedTarget)) chat.classList.remove('drop'); });
  chat.addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); chat.classList.remove('drop'); if (foot.hidden) return; onDrop?.(); attach([...e.dataTransfer.files]); });
  chat.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (!files.length || foot.hidden || blocked()) return; // text pastes as usual
    // text copied from Office and the like also carries a picture of itself: keep the text
    if (e.clipboardData.types.includes('text/plain') && !files.some((f) => bridge.pathForFile?.(f))) return;
    e.preventDefault(); attach(files);
  });

  return {
    count: () => pending.length,
    busy: () => pending.some((f) => f.busy),
    ready: () => pending.filter((f) => !f.busy),
    set(files) { pending = files || []; draw(); },
    take() { const files = pending; pending = []; draw(); return files; },
  };
}
