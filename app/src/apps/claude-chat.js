// Claude panel: chat with Claude built into Orbit. It can act on Orbit (open apps, arrange windows, start agent
// tasks...) and its tool calls show as chips under each reply.
import { claude, onClaude, askClaude, stopClaude, newChat, historyChats, resumeChat } from '../claude.js';
import { bridge } from '../bridge.js';
import { settings } from '../store.js';
import { ICONS } from '../icons.js';
import { btn } from './btn.js';
import { renderRich } from '../rich.js';
import { attachTray, fileEl } from '../attach-ui.js';
import { persona, live } from '../personas.js';
import { clothesEl } from '../lens-link.js';

const IDEAS = ['What can you do?', 'Make Orbit pink', 'Open Spotify and Notes', 'What are my agents up to?'];

// one message bubble with its tool chips (agent chats use it too)
export function msgEl(m) {
  const wrap = document.createElement('div');
  wrap.className = `cmsg ${m.who}`;
  const bubble = document.createElement('div');
  // 'orbit': Orbit's own automatic message to Claude (a task finished, Orbit restarted), not something you said
  bubble.className = 'msg ' + (m.who === 'you' ? 'you' : m.who === 'atlas' ? 'you from-atlas' : m.who === 'agent' ? 'you from-agent' : m.who === 'orbit' ? 'note' : m.who === 'lyra' ? (m.post ? 'bot claude lyra-post' : 'note lyra') : 'bot claude') + (m.done ? '' : ' streaming');
  if (m.who === 'orbit' || (m.who === 'lyra' && !m.post)) bubble.textContent = m.text || '';
  // rich: the Markdown above plus tables, KaTeX maths, highlighted code, Mermaid diagrams and clickable paths
  else { bubble.classList.add('md'); renderRich(bubble, m.text, { done: m.done !== false }); }
  // a live voice's post or summary: in that voice's name and colour (older ones, saved before Atlas could talk, are Lyra's)
  if (m.who === 'lyra') { const p = persona(m.voice || 'lyra'); bubble.style.setProperty('--who', p.color); bubble.dataset.voice = p.id; if (m.post) { const b = document.createElement('span'); b.className = 'from-tag'; b.textContent = p.name; bubble.prepend(b); } }
  if (m.who === 'atlas') bubble.style.setProperty('--who', persona('atlas').color);
  if (m.who === 'atlas' || m.who === 'agent') { const b = document.createElement('span'); b.className = 'from-tag'; b.textContent = m.who === 'atlas' ? 'Atlas' : m.agent || 'Agent'; bubble.prepend(b); }
  if (m.files?.length) { const a = document.createElement('div'); a.className = 'atts'; m.files.forEach((f) => a.appendChild(fileEl(f))); wrap.appendChild(a); }
  wrap.appendChild(bubble);
  m.cards?.forEach((c) => wrap.appendChild(clothesEl(c))); // photos from the wardrobe (wardrobe_show)
  // which model answered (Auto picks one per message)
  if (m.who === 'claude' && m.model) { const l = document.createElement('div'); l.className = `cmodel ${m.model.toLowerCase()}`; l.textContent = m.model; wrap.appendChild(l); }
  if (m.tools?.length) {
    const t = document.createElement('div'); t.className = 'tools inline';
    m.tools.forEach((x) => { const c = document.createElement('div'); c.className = `tool-chip ${x.status}`; c.innerHTML = '<i></i><span></span>'; c.lastChild.textContent = x.label; t.appendChild(c); });
    wrap.insertBefore(t, bubble);
  }
  m._el = wrap;
  return wrap;
}

// Streamed tokens arrive far faster than the screen redraws, so a reply being written is redrawn at most once a
// frame (every token used to re-render the whole reply). The log only follows it down if you were already within
// about 40px of the bottom: scrolled up to read something earlier, it stays where you are. Each block of the reply
// (a paragraph, a list, a code block) fades in once as it first appears, and keeps fading across redraws.
const FADE = 260; // ms, the same as .chunk-in in style.css
export function streamRedraw(log, rerender) {
  const pending = new Set();
  let frame = 0;
  const flush = () => {
    frame = 0;
    const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    let lost = false;
    const now = performance.now();
    for (const m of pending) {
      const old = m._el;
      if (!old || !log.contains(old)) { lost = true; continue; }
      const oldChips = old.querySelectorAll('.tool-chip').length;
      const fresh = msgEl(m);
      const bubble = fresh.querySelector('.msg');
      bubble.style.animation = 'none'; // the bubble rose in once already; no msgIn again
      // chips already shown stay still; only one that has just appeared rises in
      fresh.querySelectorAll('.tool-chip').forEach((c, i) => { if (i < oldChips) c.style.animation = 'none'; });
      // when each block was first seen, so its fade carries on (a negative delay) instead of restarting every frame
      const born = (m._born ||= []);
      [...bubble.children].forEach((c, i) => {
        const age = now - (born[i] ??= now);
        if (age < FADE) { c.classList.add('chunk-in'); c.style.animationDelay = `${-age}ms`; }
      });
      log.replaceChild(fresh, old);
    }
    pending.clear();
    if (lost) rerender();
    else if (follow) log.scrollTop = log.scrollHeight;
  };
  const queue = (m) => { pending.add(m); if (!frame) frame = requestAnimationFrame(flush); };
  queue.cancel = () => { if (frame) cancelAnimationFrame(frame); frame = 0; pending.clear(); };
  return queue;
}

export function ClaudeApp(body, { win, openApp }) {
  body.innerHTML = `
    <div class="cchat">
      <div class="cchat-log scroll"></div>
      <div class="cchat-foot">
        <form class="cchat-input"><div class="cchat-spark"></div><input class="field" placeholder="Ask Claude to do something in Orbit…" spellcheck="false"><button class="btn primary" type="submit">Send</button></form>
      </div>
    </div>`;
  const log = body.querySelector('.cchat-log');
  const form = body.querySelector('form');
  const input = form.querySelector('input.field');
  const sendBtn = form.querySelector('button[type="submit"]');
  const lyraBtn = btn(win.actions, ICONS.mic, '', () => document.dispatchEvent(new CustomEvent('orbit:lyra-continue', { detail: {} })));
  // in the name and colour of whoever the live voice is now
  const lyraTip = () => { lyraBtn.title = `Continue with ${live().name} (sends this chat’s recent messages to Google’s Gemini)`; lyraBtn.style.setProperty('--who', live().color); lyraBtn.classList.add('live-btn'); };
  lyraTip(); document.addEventListener('orbit:live-voice', lyraTip);
  const newBtn = btn(win.actions, ICONS.plus, 'New chat', () => { closeHistory(); newChat(); });
  const histBtn = btn(win.actions, ICONS.history, 'History', () => (hist ? closeHistory() : openHistory()));

  // ---- history: earlier Orbit chats, and Claude Code conversations from your projects
  let hist = null;
  const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };
  function closeHistory() {
    if (!hist) return;
    const h = hist; hist = null; histBtn.classList.remove('on');
    h.classList.add('out'); h.addEventListener('animationend', () => h.remove(), { once: true });
  }
  async function openHistory() {
    hist = document.createElement('div');
    hist.className = 'chist';
    hist.innerHTML = `<div class="chist-head"><input class="field" placeholder="Search your chats" spellcheck="false"><button class="btn web">claude.ai</button></div><div class="chist-list"><div class="chist-empty">Loading…</div></div>`;
    body.querySelector('.cchat').appendChild(hist);
    histBtn.classList.add('on');
    const h = hist, list = h.querySelector('.chist-list'), q = h.querySelector('input');
    h.querySelector('.web').onclick = () => { closeHistory(); openApp('claudeai', { reuse: true }); };
    const mine = historyChats();
    const ids = new Set(mine.map((c) => c.id));
    const all = await bridge.claudeSessions?.(80).catch(() => []) || [];
    if (hist !== h) return;
    const byId = new Map(all.map((s) => [s.id, s]));
    const chats = mine.map((c) => ({ ...c, at: byId.get(c.id)?.at || c.at, orbit: true }));
    const projects = all.filter((s) => !ids.has(s.id));
    const draw = () => {
      const f = q.value.trim().toLowerCase();
      const hit = (x) => !f || `${x.title} ${x.project || ''}`.toLowerCase().includes(f);
      list.innerHTML = '';
      let i = 0;
      const section = (title, items, row) => {
        const vis = items.filter(hit);
        if (!vis.length) return;
        const s = document.createElement('div'); s.className = 'chist-sec'; s.textContent = title; list.appendChild(s);
        vis.slice(0, 60).forEach((x) => list.appendChild(row(x, i++)));
      };
      const item = (x, n, sub, run) => {
        const b = document.createElement('button');
        b.className = 'chist-item'; b.style.setProperty('--i', Math.min(n, 20));
        b.innerHTML = '<b></b><small></small>' + (sub ? '<span class="proj"></span>' : '');
        b.querySelector('b').textContent = x.title; b.querySelector('small').textContent = ago(x.at);
        if (sub) b.querySelector('.proj').innerHTML = sub;
        b.onclick = run;
        return b;
      };
      const resume = async (id) => { closeHistory(); await resumeChat(id); setTimeout(() => input.focus(), 200); };
      section('Orbit chats', chats, (x, n) => item(x, n, '', () => resume(x.id)));
      section('Claude Code in your projects', projects, (x, n) => item(x, n, `<i>${esc(x.project || 'home')}</i> · ${x.messages} messages · opens ${x.orbit ? 'here' : 'in a terminal'}`, () => {
        // Orbit's own chats (a phone chat since cleared, say) are read and continued here, not in a terminal
        if (x.orbit) return resume(x.id);
        closeHistory();
        openApp('terminal', { cwd: x.cwd || '~', command: `${settings.get('claudeCommand') || 'claude'} --resume ${x.id}` });
      }));
      if (!list.children.length) list.innerHTML = `<div class="chist-empty">${f ? 'Nothing matches.' : 'No chats yet. Your conversations with Claude here and in Claude Code show up in this list.'}</div>`;
    };
    q.oninput = draw; draw();
    setTimeout(() => q.focus(), 150);
    q.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeHistory(); } };
  }
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  function render() {
    log.innerHTML = '';
    if (!claude.chat.length) {
      const e = document.createElement('div'); e.className = 'cchat-empty stagger';
      e.innerHTML = `<div class="cchat-hero"></div><div class="cchat-title">Claude, built into Orbit</div><div class="empty">Ask anything, or tell it what to do: it can open apps, arrange your windows, change the theme and give your agents tasks.</div><div class="ideas"></div>`;
      const ideas = e.querySelector('.ideas');
      IDEAS.forEach((q) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = q; b.onclick = () => askClaude(q); ideas.appendChild(b); });
      [...e.children].forEach((c, i) => c.style.setProperty('--i', i));
      log.appendChild(e);
    }
    claude.chat.forEach((m) => log.appendChild(msgEl(m)));
    log.scrollTop = log.scrollHeight;
  }
  const redraw = streamRedraw(log, render);
  function busy(b) { sendBtn.textContent = b ? 'Stop' : 'Send'; sendBtn.classList.toggle('primary', !b); body.querySelector('.cchat-spark').classList.toggle('on', b); win.setSub(b ? 'working…' : 'ready'); }

  const off = onClaude((type, m) => {
    if (type === 'chat') render();
    if (type === 'busy') busy(m);
    if (type === 'delta' || type === 'done') redraw(m);
  });
  // files waiting to be sent: the attach button, drag and drop, and paste
  const atts = attachTray(body.querySelector('.cchat'), { input, onDrop: closeHistory, blocked: () => !!hist });

  form.onsubmit = (e) => {
    e.preventDefault();
    const t = input.value.trim();
    if (claude.busy && !t && !atts.count()) return stopClaude();
    if (atts.busy() || (!t && !atts.count())) return;
    input.value = ''; askClaude(t, atts.take());
  };
  render(); busy(claude.busy);
  setTimeout(() => input.focus(), 300);
  return { onFocus: () => input.focus(), getState: () => ({ draft: input.value, files: atts.ready() }), setState: (s) => { input.value = s.draft || ''; atts.set(s.files); }, onOpenAgain: (o) => { if (o?.history) openHistory(); }, unmount() { off(); redraw.cancel(); document.removeEventListener('orbit:live-voice', lyraTip); [lyraBtn, newBtn, histBtn].forEach((b) => b.remove()); } };
}
