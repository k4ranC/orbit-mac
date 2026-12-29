// The phone app's building blocks: elements, pages that slide over each other, sheets, Allow cards and toasts.
// Everything from the Mac goes in as text (h() never makes HTML of it); chat replies go through src/rich.js.
import { call, allow } from './net.js';
import { ICONS } from './icons.js';

// h('button', { class: 'x', onclick }, 'text', child…)
export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'icon') e.innerHTML = v; // only ever one of the drawings below or in icons.js
    else if (k === 'css') for (const [p, x] of Object.entries(v)) e.style.setProperty(p, x);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(5)) if (k != null && k !== false && k !== '') e.append(k);
  return e;
}
const line = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const I = {
  ...ICONS,
  today: line('<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>'),
  chat: line('<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 4v-4A2.5 2.5 0 0 1 4 13.5z"/>'),
  mail: line('<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="m4.5 7.5 7.5 6 7.5-6"/>'),
  more: line('<circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/>'),
  left: line('<path d="M14.5 5.5 8 12l6.5 6.5"/>'), right: line('<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>'),
  send: line('<path d="M12 19V5.5M6 11l6-6 6 6"/>'), stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2.5" fill="currentColor"/></svg>',
  clip: line('<path d="m19 11-7.2 7.2a4.4 4.4 0 0 1-6.2-6.2l7.6-7.6a3 3 0 0 1 4.2 4.2L10 16a1.5 1.5 0 0 1-2.1-2.1L14.5 7"/>'),
  calendar: line('<rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10h16M8 3.5v4M16 3.5v4"/>'),
  flag: line('<path d="M6 20.5V4.5M6 5h11l-2.2 3.7L17 12.5H6"/>'), bell: line('<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5L19 18H5zM10 20.5h4"/>'),
  timer: line('<circle cx="12" cy="13.5" r="7"/><path d="M12 13.5V9.8M9.5 3.5h5"/>'), note: line('<path d="M6 4h8.5L19 8.5V20H6z"/><path d="M9 12h7M9 15.5h5"/>'),
  shirt: line('<path d="M8.5 4 4 6.5 5.5 11 8 10v10h8V10l2.5 1L20 6.5 15.5 4a3.5 3.5 0 0 1-7 0z"/>'),
  rocket: line('<path d="M12 15.5 8.5 12C10 7.500 13 4.500 19.500 4.500c0 6.500-3 9.500-7.500 11z"/><path d="M8.500 12H5l2-3.500M12 15.500V19l3.500-2M5.500 18.500l2-2"/>'),
  chart: line('<path d="M5 19V11M12 19V5M19 19v-6"/>'), book: line('<path d="M5 5.500C7.500 4.500 10 4.700 12 6c2-1.300 4.500-1.500 7-.5V18c-2.500-1-5-.8-7 .5-2-1.300-4.500-1.500-7-.5zM12 6v12.500"/>'),
  phone: line('<rect x="7" y="3" width="10" height="18" rx="2.500"/><path d="M11 18h2"/>'), trash: line('<path d="M5 7h14M9.500 7V4.500h5V7M7 7l.8 12.500h8.400L17 7"/>'),
  check: line('<path d="m5 12.500 4.500 4.500L19 7.500"/>'), bolt: line('<path d="M13 3.500 6 13.500h5l-1 7 7-10h-5z"/>'),
  share: line('<path d="M12 14V4M8.500 7 12 3.500 15.500 7M7 10.500H5.500V20h13v-9.500H17"/>'),
};
export const icon = (name, cls = '') => h('span', { class: `p-i ${cls}`, icon: I[name] || '' });

// ---------------------------------------------------------------- toasts
export function toast(text, title = '', ms = 3600, go) {
  const host = document.getElementById('toasts');
  const t = h('button', { class: 'p-toast glass', type: 'button' }, title && h('b', {}, title), h('span', {}, String(text).slice(0, 300)));
  const away = () => { t.classList.add('out'); setTimeout(() => t.remove(), 260); };
  const timer = setTimeout(away, ms);
  t.onclick = () => { clearTimeout(timer); away(); go?.(); };
  while (host.children.length > 2) host.firstChild.remove();
  host.append(t);
}
export const fail = (e) => toast(e?.message || e, 'Orbit', 5200);

// ---------------------------------------------------------------- sheets (from the bottom; drag down or tap outside to close)
// build(close) → the sheet's content. Resolves to what close() was given, or undefined.
export function sheet(title, build, { firm = false } = {}) {
  return new Promise((resolve) => {
    let gone = false;
    const from = document.activeElement;
    const close = (value) => {
      if (gone) return;
      gone = true;
      panel.style.transform = ''; back.classList.remove('in');
      document.activeElement?.blur?.();
      setTimeout(() => { back.remove(); from?.isConnected && from.focus?.({ preventScroll: true }); }, 300);
      resolve(value);
    };
    const grip = h('div', { class: 'p-grip' });
    const body = h('div', { class: 'p-sheet-body' });
    const head = h('div', { class: 'p-sheet-head' }, grip, title && h('h2', {}, title));
    const panel = h('div', { class: 'p-sheet glass', role: 'dialog', 'aria-modal': 'true', 'aria-label': title || 'Orbit' }, head, body);
    const back = h('div', { class: 'p-back', onclick: (e) => { if (e.target === back && !firm) close(); } }, panel);
    back.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    let y0 = null, dy = 0, t0 = 0;
    head.addEventListener('touchstart', (e) => { y0 = e.touches[0].clientY; dy = 0; t0 = Date.now(); panel.style.transition = 'none'; }, { passive: true });
    head.addEventListener('touchmove', (e) => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); panel.style.transform = `translateY(${dy}px)`; }, { passive: true });
    const drop = () => { if (y0 == null) return; y0 = null; panel.style.transition = ''; if (!firm && (dy > 110 || (dy > 30 && dy / (Date.now() - t0) > 0.6))) close(); else panel.style.transform = ''; };
    head.addEventListener('touchend', drop); head.addEventListener('touchcancel', drop);
    document.getElementById('sheets').append(back);
    body.append(...[build(close)].flat().filter(Boolean));
    void panel.offsetWidth; // so it slides in
    back.classList.add('in');
  });
}

// The Allow card. Nothing is deleted or sent without a press of its button. → true, false, or { change: words }
// theirs: the email a drafted reply answers. change: it has "Ask for changes", for another draft.
export function allowSheet({ title, detail, yes, theirs, change }) {
  const ask = (close) => {
    const box = h('div', { class: 'p-sheet-ask' });
    const words = h('textarea', { class: 'p-field', rows: '3', maxlength: '1000', placeholder: 'What should change? You get a new draft to allow.', 'aria-label': 'What should change', autocapitalize: 'sentences' });
    const go = h('button', { class: 'p-btn wide', type: 'button', onclick: () => (words.value.trim() ? close({ change: words.value.trim() }) : words.focus()) }, 'Redraft');
    box.append(h('button', { class: 'p-btn wide', type: 'button', onclick: () => { box.replaceChildren(words, go); words.focus(); } }, 'Ask for changes'));
    return box;
  };
  return sheet('', (close) => [
    h('div', { class: 'p-allow' }, h('small', {}, 'Needs your OK'), h('h2', {}, title), detail && h('div', { class: 'p-allow-text' }, detail),
      theirs && h('small', {}, 'Their message'), theirs && h('div', { class: 'p-allow-text' }, theirs)),
    change && ask(close),
    h('div', { class: 'p-two' }, h('button', { class: 'p-btn', type: 'button', onclick: () => close(false) }, 'Don’t allow'), h('button', { class: `p-btn main${/delete|cancel/i.test(yes) ? ' bad' : ''}`, type: 'button', onclick: () => close(true) }, yes || 'Allow')),
  ], { firm: true }).then((v) => (v?.change ? v : v === true));
}
// Does one operation; anything that deletes or sends comes back as a question first. → its result, or null if not done.
export async function act(op, args, { say } = {}) {
  try {
    const d = await call(op, args);
    let out = d.result;
    if (d.ask) {
      const yes = await allowSheet(d.ask);
      out = await allow(d.ask.id, yes);
      if (!yes) return null;
    }
    if (say) toast(say === true ? (typeof out === 'string' ? out : 'Done') : say, '', 2600);
    return out ?? 'Done';
  } catch (e) { fail(e); return null; }
}
// a button that shows it is working and can't be pressed twice
export function btn(label, onclick, cls = '') {
  const b = h('button', { class: `p-btn ${cls}`, type: 'button' }, label);
  b.onclick = async () => { if (b.disabled) return; b.disabled = true; b.classList.add('busy'); try { await onclick(b); } finally { b.disabled = false; b.classList.remove('busy'); } };
  return b;
}

// A sheet with fields. fields: [{ key, label, type, value, options, placeholder, need }]. send(values) → truthy closes it.
export function form(title, fields, yes, send) {
  return sheet(title, (close) => {
    const els = {};
    const row = (f) => {
      const id = `f-${f.key}`;
      const el = f.options ? h('select', { id, class: 'p-field' }, f.options.map(([v, name]) => h('option', { value: v, selected: v === f.value }, name)))
        : f.type === 'area' ? h('textarea', { id, class: 'p-field', rows: f.rows || 4, placeholder: f.placeholder })
          : h('input', { id, class: 'p-field', type: f.type || 'text', placeholder: f.placeholder, inputmode: f.mode, autocomplete: 'off', autocapitalize: f.caps, step: f.step, min: f.min, max: f.max });
      if (!f.options && f.value != null) el.value = f.value;
      els[f.key] = el;
      return h('label', { class: 'p-row-field', for: id }, h('span', {}, f.label), el);
    };
    const go = h('button', { class: 'p-btn main wide', type: 'submit' }, yes);
    const f = h('form', { class: 'p-form', novalidate: true }, fields.map(row), go);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(Object.entries(els).map(([k, el]) => [k, el.value.trim()]));
      const miss = fields.find((x) => x.need && !v[x.key]);
      if (miss) { els[miss.key].focus(); return toast(`Fill in: ${miss.label.toLowerCase()}`, '', 2200); }
      go.disabled = true; go.classList.add('busy');
      try { if (await send(v)) close(v); } finally { go.disabled = false; go.classList.remove('busy'); }
    };
    return f;
  });
}
// a list of things to pick from. → the picked value
export const menu = (title, items) => sheet(title, (close) => h('div', { class: 'p-list flat' }, items.filter(Boolean).map((i) => h('button', { class: `p-item${i.bad ? ' bad' : ''}`, type: 'button', onclick: () => close(i.value) }, i.icon && icon(i.icon), h('span', { class: 'p-item-main' }, h('b', {}, i.label), i.sub && h('small', {}, i.sub))))));

// ---------------------------------------------------------------- pages
// { el, body, set(...children), load(f) }. refresh: pulled down past the top, coming back to it, and after a change.
export function page({ title, sub, actions = [], back = true, refresh, cls = '', big = false }) {
  const name = h('h1', {}, title), under = h('small', { hidden: !sub }, sub || '');
  const right = h('div', { class: 'p-acts' }, actions);
  const head = h('header', { class: 'p-head' }, back ? h('button', { class: 'p-ib', type: 'button', 'aria-label': 'Back', onclick: () => nav.back() }, icon('left')) : null, h('div', { class: 'p-name' }, name, under), right);
  const spin = h('div', { class: 'p-spin' });
  const body = h('div', { class: 'p-body' });
  const scroll = h('div', { class: 'p-scroll' }, spin, body);
  const el = h('section', { class: `p-page ${big ? 'big' : ''} ${cls}` }, head, scroll);
  const p = { el, body, scroll, head, refresh, show: () => {}, hide: () => {} };
  p.title = (t, s) => { name.textContent = t; if (s != null) { under.textContent = s; under.hidden = !s; } };
  p.set = (...kids) => { const y = scroll.scrollTop; body.replaceChildren(...kids.flat(5).filter((k) => k != null && k !== false)); scroll.scrollTop = y; };
  // shows "loading" only the first time; later the old content stays until the new is there
  let turn = 0;
  p.load = async (read, draw) => {
    const mine = ++turn;
    if (!body.childElementCount) p.set(h('div', { class: 'p-wait' }, h('i'), h('i'), h('i')));
    try { const d = await read(); if (mine === turn) draw(d); } catch (e) {
      if (mine !== turn) return;
      if (body.querySelector('.p-wait')) p.set(h('div', { class: 'p-none' }, h('p', {}, e.message), btn('Try again', () => p.refresh?.()))); else fail(e);
    }
  };
  if (refresh) {
    let pulled = false;
    scroll.addEventListener('scroll', () => { pulled = scroll.scrollTop < -64; spin.classList.toggle('ready', pulled); }, { passive: true });
    scroll.addEventListener('touchend', async () => { if (!pulled) return; pulled = false; spin.classList.add('on'); try { await p.refresh(true); } finally { setTimeout(() => spin.classList.remove('on', 'ready'), 350); } });
  }
  return p;
}
export const none = (text, ...more) => h('div', { class: 'p-none' }, h('p', {}, text), more);
export const card = (title, ...kids) => h('section', { class: 'p-card glass' }, title && h('h3', {}, title), kids);

// Tabs at the bottom, and pages pushed over them. Each push is a step in the browser's history, so the edge swipe and
// Safari's back button both work.
const stack = [];
let host = null, roots = {}, bar = null, tab = '', home = null, onTab = () => {};
const top = () => stack[stack.length - 1] || home;
export const nav = {
  init(o) {
    ({ host, roots, bar } = o); onTab = o.onTab || onTab;
    history.replaceState({ n: 0 }, '');
    addEventListener('popstate', (e) => {
      const n = Math.max(0, +e.state?.n || 0);
      if (n >= stack.length) return void (n > stack.length && history.replaceState({ n: stack.length }, ''));
      const gone = stack.splice(n);
      const last = gone.pop();
      for (const p of gone) { p.hide(); p.el.remove(); } // the ones between are gone at once
      last.hide();
      document.activeElement?.blur?.();
      const now = top();
      now.el.classList.remove('under');
      if (e.hasUAVisualTransition) last.el.remove(); // the edge swipe already moved it
      else { last.el.classList.add('leaving'); setTimeout(() => last.el.remove(), 340); }
      bar.classList.toggle('away', !!stack.some((p) => p.full));
      now.show(); now.refresh?.();
    });
  },
  get tab() { return tab; },
  top,
  async go(name) {
    if (!roots[name]) return;
    if (stack.length) { const n = stack.length; await new Promise((ok) => { addEventListener('popstate', () => setTimeout(ok, 0), { once: true }); history.go(-n); setTimeout(ok, 700); }); }
    if (name === tab) return void home.scroll.scrollTo({ top: 0, behavior: 'smooth' });
    home?.hide(); if (home) home.el.hidden = true;
    tab = name;
    home = roots[name].page ||= roots[name].make();
    if (!home.el.isConnected) host.append(home.el);
    home.el.hidden = false;
    home.el.classList.remove('fresh'); void home.el.offsetWidth; home.el.classList.add('fresh');
    onTab(name);
    home.show(); home.refresh?.();
  },
  push(p) {
    const below = top();
    below.hide();
    stack.push(p);
    history.pushState({ n: stack.length }, '');
    p.el.classList.add('over', 'entering');
    p.el.classList.toggle('full', !!p.full); // no bar under it
    host.append(p.el);
    void p.el.offsetWidth;
    p.el.classList.remove('entering');
    below.el.classList.add('under');
    bar.classList.toggle('away', stack.some((x) => x.full));
    p.show(); p.refresh?.();
    return p;
  },
  back() { if (stack.length) history.back(); },
};
