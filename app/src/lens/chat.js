// Lens's chat with Claude: its own conversation (LENS_CHAT in src/claude.js), kept across restarts. Pictures reach it as
// ordinary attachments, so Claude reads them the way it reads any attached file.
import { onClaude, agentChat, askAgent, stopAgent, newAgentChat, LENS_CHAT } from '../claude.js';
import { msgEl, streamRedraw } from '../apps/claude-chat.js';
import { attachTray } from '../attach-ui.js';
import { h } from '../create/dom.js';

const IDEAS = ['Does this outfit work?', 'What should I wear tomorrow?', 'Check this proof', 'What is this?'];

// shots: { selected(): how many are picked, take(): attachments made from them }, the pictures under the preview
export function mountChat(host, { shots, onBusy }) {
  const chat = agentChat(LENS_CHAT);
  const log = h('div', { class: 'cchat-log scroll' });
  const input = h('input', { class: 'field', spellcheck: 'false' }), send = h('button', { class: 'btn primary', type: 'submit' }, 'Send');
  const spark = h('div', { class: 'cchat-spark' });
  const form = h('form', { class: 'cchat-input' }, spark, input, send);
  const box = h('div', { class: 'cchat' }, log, h('div', { class: 'cchat-foot' }, form));
  host.appendChild(box);
  const atts = attachTray(box, { input });
  let sending = false;

  function status() {
    const working = chat.busy || chat.remote, n = shots.selected();
    // while Claude writes, the button stops it, unless something new is ready to go
    const stop = chat.busy && !input.value.trim() && !atts.count() && !n;
    send.textContent = stop ? 'Stop' : n ? `Send · ${n} picture${n === 1 ? '' : 's'}` : 'Send';
    send.classList.toggle('primary', !stop);
    send.disabled = sending || !!chat.remote;
    input.placeholder = n > 1 ? 'Compare these…' : n ? 'Ask about this picture…' : 'Ask Claude, or capture something to show it…';
    spark.classList.toggle('on', !!working || sending);
    onBusy(!!working);
  }
  function render() {
    log.replaceChildren();
    if (!chat.chat.length) {
      const e = h('div', { class: 'cchat-empty stagger' }, h('div', { class: 'cchat-hero' }), h('div', { class: 'cchat-title' }, 'Show Claude something'),
        h('div', { class: 'empty' }, 'Capture an outfit, a page of work or an object, then press Send. Nothing leaves this Mac until you do.'),
        h('div', { class: 'ideas' }, IDEAS.map((q) => h('button', { type: 'button', class: 'btn', onclick: () => { input.value = q; input.focus(); status(); } }, q))));
      [...e.children].forEach((c, i) => c.style.setProperty('--i', i));
      log.appendChild(e);
    }
    chat.chat.forEach((m) => log.appendChild(msgEl(m)));
    log.scrollTop = log.scrollHeight;
    status();
  }
  const redraw = streamRedraw(log, render);
  const off = onClaude((type, x) => {
    if (type === 'agent-chat' && x === chat) render();
    if (type === 'agent-done' && x.chat === chat) status();
    if (type === 'agent-delta' && chat.chat.includes(x)) redraw(x); // at most once a frame (see streamRedraw)
  });
  function problem(text) { log.appendChild(msgEl({ who: 'orbit', text, done: true })); log.scrollTop = log.scrollHeight; }

  // send what is typed (or `text`), with the picked pictures and any attached files. pictures: false (a question from
  // the wardrobe) leaves those where they are.
  async function ask(text = input.value.trim(), { pictures = true } = {}) {
    const n = shots.selected();
    if (sending || chat.remote || atts.busy() || (!text && !n && !atts.count())) return;
    if (!pictures) return askAgent(LENS_CHAT, text);
    sending = true; status();
    try {
      const pics = await shots.take();
      const say = text || (pics.length > 1 ? 'Compare these.' : pics.length ? 'What do you think of this?' : '');
      if (say === input.value.trim() || !text) input.value = '';
      askAgent(LENS_CHAT, say, [...pics, ...atts.take()]);
    } catch (e) { problem(`Not sent: ${e.message}`); } finally { sending = false; status(); }
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    if (chat.busy && !input.value.trim() && !atts.count() && !shots.selected()) return stopAgent(LENS_CHAT);
    ask();
  };
  input.oninput = status;
  render();
  return {
    ask, status, problem,
    text: () => input.value.trim(), clearText: () => { input.value = ''; status(); },
    newChat: () => newAgentChat(LENS_CHAT), focus: () => input.focus(),
    getState: () => ({ draft: input.value, files: atts.ready() }), setState: (s) => { input.value = s.draft || ''; atts.set(s.files); status(); },
    unmount() { off(); redraw.cancel(); },
  };
}
