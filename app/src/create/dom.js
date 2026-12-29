// Small helpers for Create's panel: making elements (text is always text, never HTML) and its own dialogs.
export function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v; // only ever Orbit's own icons
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((x) => x != null && x !== false));
  return e;
}

// A dialog over the panel. Esc or a click outside closes it (null); Tab stays inside. Never pressed from mid-air.
export function dialog(host, { title, wide = false, body, buttons = [] }) {
  return new Promise((resolve) => {
    const was = document.activeElement;
    let done = false;
    const close = (v = null) => {
      if (done) return;
      done = true;
      veil.classList.add('out'); setTimeout(() => veil.remove(), 220);
      if (was?.isConnected) was.focus({ preventScroll: true });
      resolve(v);
    };
    const box = h('div', { class: `cr-dialog glass${wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h3', {}, title), body(close));
    if (buttons.length) box.append(h('div', { class: 'cr-dlg-btns' }, buttons.map((b) => h('button', { class: `btn ${b.kind || ''}`, onclick: () => { const v = b.value(); if (v !== undefined) close(v); } }, b.label))));
    const veil = h('div', { class: 'cr-veil', 'data-hand': 'never', onpointerdown: (e) => { if (e.target === veil) close(); } }, box);
    veil.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); return close(); }
      if (e.key === 'Enter' && e.target.matches('input') && buttons.length) { e.preventDefault(); return box.querySelector('.cr-dlg-btns .primary')?.click(); }
      if (e.key !== 'Tab') return;
      const all = [...box.querySelectorAll('button, input, textarea, select')].filter((x) => !x.disabled && x.offsetParent);
      const i = all.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); all.at(-1)?.focus(); } else if (!e.shiftKey && i === all.length - 1) { e.preventDefault(); all[0]?.focus(); }
    });
    host.append(veil);
    (box.querySelector('input, textarea') || box.querySelector('.cr-dlg-btns .btn') || box.querySelector('button'))?.focus();
  });
}
// fields: [{ key, label, value, long, placeholder, required }] → { key: text } or null
export function ask(host, { title, fields, ok = 'Save' }) {
  const inputs = {};
  return dialog(host, {
    title,
    body: () => h('div', { class: 'cr-fields' }, fields.map((f) => h('label', {}, h('span', {}, f.label), (inputs[f.key] = f.long ? h('textarea', { class: 'field', rows: 3, placeholder: f.placeholder, value: f.value || '' }) : h('input', { class: 'field', placeholder: f.placeholder, value: f.value || '' }))))),
    buttons: [{ label: 'Cancel', value: () => null }, { label: ok, kind: 'primary', value: () => {
      const miss = fields.find((f) => f.required && !inputs[f.key].value.trim());
      if (miss) { inputs[miss.key].focus(); inputs[miss.key].classList.add('cr-miss'); return undefined; }
      return Object.fromEntries(fields.map((f) => [f.key, inputs[f.key].value.trim()]));
    } }],
  });
}
export function confirmDelete(host, { title, text, ok = 'Delete' }) {
  return dialog(host, { title, body: () => h('p', { class: 'cr-dlg-text' }, text), buttons: [{ label: 'Keep it', value: () => null }, { label: ok, kind: 'danger', value: () => true }] });
}
