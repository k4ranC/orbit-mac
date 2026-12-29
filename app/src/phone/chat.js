// Chat with Claude and the module agents. The chats live in Orbit on the Mac (src/phone-link.js): this shows them, adds
// what streams in, and sends messages and files.
import { h, icon, page, nav, card, btn, act, menu, toast, fail, none } from './ui.js';
import { get, upload, watch } from './net.js';
import { ago, addDelta } from './format.js';
import { row, list } from './today.js';
import { renderRich } from './rich.js';

const drafts = new Map(); // chat → { text, files }: kept while moving between chats

// ---------------------------------------------------------------- the list
const KINDS = [['', 'All'], ['claude', 'Claude'], ['agent', 'Modules & agents'], ['voice', 'Lyra & Atlas'], ['other', 'Other projects']];
const LEAD = { claude: 'spark', agent: 'book', voice: 'phone', other: 'chat' };
export function chatsPage() {
  const p = page({ title: 'Chat', big: true, back: false, refresh: () => Promise.all([p.load(() => get('chats'), draw), find()]) });
  // ---- every chat on the Mac, newest first. Opening one only reads it; writing in it carries it on.
  let kind = '', limit = 40, turn = 0, timer = null;
  const q = h('input', { class: 'p-field', type: 'search', placeholder: 'Search all chats', 'aria-label': 'Search all chats', enterkeyhint: 'search', autocomplete: 'off' });
  const chips = h('div', { class: 'p-quick' }, KINDS.map(([k, label]) => h('button', { class: `p-chip${k ? '' : ' on'}`, type: 'button', 'aria-pressed': String(!k), onclick: (e) => {
    kind = k; limit = 40;
    for (const c of chips.children) { const on = c === e.currentTarget; c.classList.toggle('on', on); c.setAttribute('aria-pressed', String(on)); }
    find();
  } }, label)));
  const found = h('div', { 'aria-live': 'polite' }, h('p', { class: 'p-small' }, 'Looking…'));
  const all = card('All chats', q, chips, found);
  async function find() {
    const mine = ++turn, query = q.value.trim();
    if (query) found.style.opacity = '.5';
    try {
      const d = await get('all_chats', { query, kind, limit });
      if (mine !== turn) return;
      found.replaceChildren(...[
        d.rows.length ? list(d.rows.map((r) => row({ lead: icon(LEAD[r.kind] || 'chat'), title: r.title, sub: r.busy ? 'Answering…' : [r.where, r.last].filter(Boolean).join(' · '), end: r.at ? ago(r.at) : '', onclick: () => openChat(r.name, r.title) })))
          : h('p', { class: 'p-small' }, query ? 'No chat has all of those words.' : 'No chats here yet.'),
        d.partial && h('p', { class: 'p-small' }, 'Older chats were not searched: it was taking too long. More words narrow it down.'),
        d.more && limit < 200 && btn('Show more', () => { limit = Math.min(200, limit + 60); return find(); }, 'wide small'),
      ].filter(Boolean));
    } catch (e) { if (mine === turn) found.replaceChildren(h('p', { class: 'p-small' }, e.message)); }
    if (mine === turn) found.style.opacity = '';
  }
  q.addEventListener('input', () => { clearTimeout(timer); limit = 40; timer = setTimeout(find, 450); });
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(timer); q.blur(); find(); } });
  // ---- Claude and the agents, to start from
  const one = (c, color) => row({
    lead: color ? h('i', { class: 'p-colour', css: { '--c': color } }) : icon('spark'), title: c.title && c.title !== c.name && color ? `${c.name}: ${c.title}` : color ? c.name : 'Claude',
    sub: c.busy ? 'Answering…' : c.last || c.desc || 'Ask about your day, mail, work, or anything else', end: c.at ? ago(c.at) : '', onclick: () => openChat(c.name, color ? c.name : 'Claude'),
  });
  function draw(d) {
    const typing = document.activeElement === q; // drawing again must not take the keyboard away
    p.set(card('', list([one(d.claude)])), all, d.groups.map((g) => card(g.name, list(g.agents.map((a) => one(a, /^#[0-9a-f]{3,8}$/i.test(g.color) ? g.color : '#6fe7ff'))))));
    if (typing) q.focus({ preventScroll: true });
  }
  p.on = (type) => { if (type === 'done') p.refresh(); };
  return p;
}

// ---------------------------------------------------------------- one message
const photo = (id, on, alt) => (on && /^w-[a-z0-9]+$/.test(id) ? h('img', { src: `/api/photo/${id}`, alt, loading: 'lazy' }) : h('div', { class: 'p-nophoto' }, icon('shirt')));
export { photo };
function fill(el, m) {
  el.className = 'p-m';
  if (m.who === 'you' || m.who === 'agent') {
    el.replaceChildren(...[
      m.files?.length && h('div', { class: 'p-files' }, m.files.map((f) => h('span', { class: 'p-file' }, icon('clip'), h('span', {}, f.name)))),
      m.text && h('div', { class: 'msg you' }, m.who === 'agent' && h('span', { class: 'from-tag' }, m.agent || 'Agent'), m.text),
    ].filter(Boolean));
    return;
  }
  if (m.who === 'note') { el.replaceChildren(h('div', { class: 'msg note' }, m.text)); return; }
  const running = m.tools.find((t) => t.status === 'running'), kids = [];
  // what Lyra or Atlas said in a live conversation, or wrote into this chat
  if (m.who === 'lyra') kids.push(h('div', { class: 'msg bot' }, h('span', { class: 'from-tag' }, m.voice === 'atlas' ? 'Atlas' : 'Lyra')));
  if (m.tools.length) {
    const n = m.tools.length;
    const steps = h('div', { class: 'p-steps', hidden: !el.open }, m.tools.map((t) => h('div', { class: t.status }, h('i'), h('span', {}, t.label))));
    const b = h('button', { class: `p-tools${running ? ' run' : ''}`, type: 'button', 'aria-expanded': String(!!el.open), onclick: () => { el.open = !el.open; steps.hidden = !el.open; b.setAttribute('aria-expanded', String(el.open)); } }, h('i'), running ? running.label : `${n} step${n === 1 ? '' : 's'}`);
    kids.push(b, steps);
  }
  if (m.text) { const t = h('div', { class: 'msg md bot' }); renderRich(t, m.text, { done: m.done, paths: false }); kids.push(t); }
  if (!m.done && !m.text && !running) kids.push(h('div', { class: 'p-dots', role: 'img', 'aria-label': 'Thinking' }, h('i'), h('i'), h('i')));
  for (const g of m.cards || []) kids.push(h('div', {}, g.title && h('p', { class: 'p-small' }, g.title), h('div', { class: 'p-looks' }, g.items.map((i) => h('div', { class: 'p-look' }, photo(i.id, i.photo, i.name), h('div', {}, i.name), i.sub && h('div', { class: 'p-small' }, i.sub))))));
  if (m.error) kids.push(h('p', { class: 'p-err' }, m.error));
  el.replaceChildren(...kids);
}

const STARTERS = ['Plan the rest of my day', 'What is due this week?', 'Triage my inbox'];

// ---------------------------------------------------------------- one chat
export function openChat(name, title) {
  if (nav.top()?.chat === name) return nav.top();
  const more = h('button', { class: 'p-ib', type: 'button', 'aria-label': 'New chat' }, icon('plus'));
  const p = page({ title, actions: [more], cls: 'p-chat', refresh: load });
  p.full = true; p.chat = name;
  const msgs = h('div', { class: 'p-msgs', role: 'log' });
  // the rest of a long chat, fetched a part at a time above the latest messages
  const older = h('div', { class: 'p-msgs p-older' });
  let had = 0, at = null, moreOlder = false; // messages fetched, and where the latest ones started when they were
  const earlier = btn('Earlier messages', async () => {
    try {
      const d = await get('chat_earlier', { name, have: had }), from = p.scroll.scrollHeight - p.scroll.scrollTop;
      had += d.msgs.length; moreOlder = d.more; stick = false;
      older.prepend(...d.msgs.map((m) => { const el = h('div', { class: 'p-m' }); fill(el, m); return el; }));
      if (!d.msgs.length) toast('That is the start of this chat.', '', 2200);
      earlier.hidden = !moreOlder;
      p.scroll.scrollTop = p.scroll.scrollHeight - from; // what was being read stays where it was
    } catch (e) { fail(e); }
  }, 'wide small');
  earlier.hidden = true;
  const about = h('p', { class: 'p-small', hidden: true });
  p.set(about, earlier, older, msgs);
  let chat = null;             // as the Mac last sent it, with what streamed in since
  const shown = new Map();      // absolute index → { el, sig }
  const draft = drafts.get(name) || { text: '', files: [] };
  drafts.set(name, draft);

  // ---- drawing: a message is only drawn again when it changed
  let stick = true;
  const low = () => p.scroll.scrollHeight - p.scroll.scrollTop - p.scroll.clientHeight < 90;
  const down = h('button', { class: 'p-ib glass p-down', type: 'button', 'aria-label': 'To the newest message', onclick: () => { stick = true; bottom(true); } }, icon('left'));
  const bottom = (smooth) => p.scroll.scrollTo({ top: p.scroll.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  p.scroll.addEventListener('scroll', () => { stick = low(); down.classList.toggle('on', !stick); }, { passive: true });
  function draw() {
    if (!chat) return;
    const last = chat.base + chat.msgs.length;
    for (const [i, s] of shown) if (i < chat.base || i >= last) { s.el.remove(); shown.delete(i); }
    msgs.querySelector('.p-none')?.remove();
    const fresh = shown.size > 0;
    chat.msgs.forEach((m, k) => {
      const i = chat.base + k, sig = JSON.stringify(m);
      let s = shown.get(i);
      if (!s) { s = { el: h('div', { class: 'p-m' }), sig: '' }; shown.set(i, s); }
      if (s.sig !== sig) { const isNew = !s.sig; s.sig = sig; fill(s.el, m); if (isNew && fresh) s.el.classList.add('new'); }
      if (msgs.children[k] !== s.el) msgs.insertBefore(s.el, msgs.children[k] || null);
    });
    if (!chat.msgs.length) msgs.append(none(name === 'orbit:phone' ? 'Ask Claude about your day, mail or work. Anything that sends or deletes asks you first.' : `Ask ${title} anything about its work.`,
      name === 'orbit:phone' && h('div', { class: 'p-row-btns' }, STARTERS.map((t) => h('button', { class: 'p-chip', type: 'button', onclick: () => { say.value = t; grow(); send(); } }, t)))));
    // the latest messages start somewhere else now (more were written): the older part is fetched again when wanted
    const start = `${chat.past}:${chat.base}:${chat.more}`;
    if (start !== at) { at = start; had = 0; older.replaceChildren(); moreOlder = !!chat.more; }
    earlier.hidden = !moreOlder;
    more.hidden = !!chat.past; // an earlier chat stays as it is
    about.hidden = !chat.note; about.textContent = chat.note || '';
    p.title(title, chat.remote ? 'Answering on another screen of your Mac' : chat.busy ? 'Answering…' : chat.where || '');
    buttons();
    if (stick) bottom();
  }
  let timer = null; // a long reply isn't drawn for every few letters
  const soon = () => { if (!timer) timer = setTimeout(() => { timer = null; draw(); }, 120); };

  let turn = 0;
  async function load() {
    const mine = ++turn;
    try { const c = await get('chat', { name }); if (mine !== turn) return; chat = c; draw(); } catch (e) {
      if (mine !== turn) return;
      if (chat) fail(e); else msgs.replaceChildren(none(e.message, btn('Try again', load)));
    }
  }
  p.on = (type, d) => {
    if (d?.chat !== name || !chat) return;
    if (type === 'chat') return void load();
    if (type !== 'delta') return;
    const k = d.i - chat.base, m = chat.msgs[k];
    if (k < 0 || k > chat.msgs.length) return void load();
    const text = addDelta(m && m.who === d.msg.who ? m.text : '', d.from, d.text);
    if (text == null) return void load(); // a piece was missed
    chat.msgs[k] = { ...d.msg, text };
    chat.busy = d.busy;
    soon();
  };
  p.show = () => watch({ chat: name });
  p.hide = () => { watch({}); draft.text = say.value; };
  p.fit = () => { if (stick) bottom(); };

  // ---- writing
  const files = h('div', { class: 'p-files' });
  const say = h('textarea', { class: 'p-say', rows: '1', placeholder: name.startsWith('orbit:past:') ? 'Carry this chat on' : `Message ${title}`, 'aria-label': `Message ${title}`, value: draft.text });
  const pick = h('input', { type: 'file', multiple: true, hidden: true });
  const go = h('button', { class: 'p-ib p-send', type: 'button' }, icon('send'));
  let sending = false;
  const grow = () => { say.style.height = 'auto'; say.style.height = `${Math.min(150, say.scrollHeight)}px`; if (stick) bottom(); buttons(); };
  function buttons() {
    const busy = !!chat?.busy;
    if (go.classList.contains('stop') !== busy || !go.getAttribute('aria-label')) {
      go.classList.toggle('stop', busy); go.replaceChildren(icon(busy ? 'stop' : 'send')); go.setAttribute('aria-label', busy ? 'Stop' : 'Send');
    }
    go.disabled = busy ? false : sending || !!chat?.remote || !chat || draft.files.some((f) => !f.id) || (!say.value.trim() && !draft.files.length);
  }
  function drawFiles() {
    files.hidden = !draft.files.length;
    files.replaceChildren(...draft.files.map((f) => h('span', { class: `p-file${f.id ? '' : ' up'}` }, icon('clip'), h('span', {}, f.id ? f.name : `Adding ${f.name}`),
      h('button', { type: 'button', 'aria-label': `Remove ${f.name}`, onclick: () => { draft.files = draft.files.filter((x) => x !== f); drawFiles(); } }, '×'))));
    buttons();
  }
  pick.onchange = async () => {
    const chosen = [...pick.files].slice(0, 8 - draft.files.length);
    if (pick.files.length > chosen.length) toast('Up to eight files in a message.', '', 2600);
    pick.value = '';
    const rows = chosen.map((file) => ({ file, name: file.name || 'Photo', id: '' }));
    draft.files.push(...rows); drawFiles();
    for (const r of rows) { // one at a time
      if (!draft.files.includes(r)) continue;
      try {
        if (r.file.size > 30e6) throw new Error(`${r.name} is too large: the limit is 30 MB.`);
        const u = await upload(r.file);
        r.id = u.id; r.name = u.name; r.file = null;
      } catch (e) { draft.files = draft.files.filter((x) => x !== r); fail(e); }
      drawFiles();
    }
  };
  async function send() {
    const text = say.value.trim(), ids = draft.files.map((f) => f.id);
    if (sending || !chat || chat.busy || (!text && !ids.length) || ids.some((x) => !x)) return;
    sending = true; buttons();
    try {
      await get('send', { name, text, files: ids });
      say.value = ''; draft.text = ''; draft.files = []; drawFiles(); grow();
      stick = true;
      await load();
    } catch (e) { fail(e); } // what was written stays, to send again
    sending = false; buttons();
  }
  go.onclick = () => { if (chat?.busy) act('stop', { name }); else send(); };
  // keeps the keyboard up when sending
  go.addEventListener('mousedown', (e) => e.preventDefault());
  say.addEventListener('input', grow);
  say.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } });
  more.onclick = async () => { if (chat?.msgs.length && await menu('Start a new chat?', [{ value: 'yes', label: 'New chat', sub: 'The messages here are cleared, on your Mac as well', icon: 'plus' }])) { if (await act('new_chat', { name })) { shown.forEach((s) => s.el.remove()); shown.clear(); load(); } } };
  p.el.append(down, h('div', { class: 'p-composer' }, files, h('div', { class: 'p-box glass' }, h('button', { class: 'p-ib', type: 'button', 'aria-label': 'Add photos or files', onclick: () => pick.click() }, icon('clip')), say, go), pick));
  drawFiles();
  nav.push(p);
  requestAnimationFrame(grow);
  return p;
}
