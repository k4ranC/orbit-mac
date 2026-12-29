// A one-on-one chat with an agent: Claude Code running in that agent's folder. One panel per agent, each with its
// own conversation.
import { onClaude, agentChat, askAgent, stopAgent, newAgentChat, exactAgent } from '../claude.js';
import { ICONS } from '../icons.js';
import { btn } from './btn.js';
import { msgEl, streamRedraw } from './claude-chat.js';
import { attachTray } from '../attach-ui.js';
import { live } from '../personas.js';

export function AgentChatApp(body, { win }) {
  const name = win.appId.slice('chat:'.length);
  const chat = agentChat(name);
  body.innerHTML = `
    <div class="cchat">
      <div class="cchat-log scroll"></div>
      <div class="cchat-foot">
        <form class="cchat-input"><div class="cchat-spark"></div><input class="field" spellcheck="false"><button class="btn primary" type="submit">Send</button></form>
      </div>
    </div>`;
  const log = body.querySelector('.cchat-log');
  const form = body.querySelector('form');
  const input = form.querySelector('input.field');
  const sendBtn = form.querySelector('button[type="submit"]');
  input.placeholder = `Message ${name}…`;
  const atts = attachTray(body.querySelector('.cchat'), { input });
  // relative file paths in replies (Revision/visuals/…) open from the agent's own folder
  if (exactAgent(name)?.path) log.dataset.base = exactAgent(name).path;
  const lyraBtn = btn(win.actions, ICONS.mic, '', () => document.dispatchEvent(new CustomEvent('orbit:lyra-continue', { detail: { agent: name } })));
  // in the name and colour of whoever the live voice is now
  const lyraTip = () => { lyraBtn.title = `Continue with ${live().name} (sends this chat’s recent messages and rules to Google’s Gemini)`; lyraBtn.style.setProperty('--who', live().color); lyraBtn.classList.add('live-btn'); };
  lyraTip(); document.addEventListener('orbit:live-voice', lyraTip);
  const newBtn = btn(win.actions, ICONS.plus, 'New chat', () => newAgentChat(name));

  function status() {
    const working = chat.busy || chat.remote;
    sendBtn.textContent = chat.busy ? 'Stop' : 'Send';
    sendBtn.classList.toggle('primary', !chat.busy);
    sendBtn.disabled = !!chat.remote;
    body.querySelector('.cchat-spark').classList.toggle('on', !!working);
    win.setSub(working ? 'working…' : 'ready');
  }
  function render() {
    log.innerHTML = '';
    if (!chat.chat.length) {
      const e = document.createElement('div'); e.className = 'cchat-empty stagger';
      e.innerHTML = `<div class="cchat-hero"></div><div class="cchat-title"></div><div class="empty"></div>`;
      e.querySelector('.cchat-title').textContent = name;
      e.querySelector('.empty').textContent = `A one-on-one chat with Claude Code in ${exactAgent(name)?.path || 'this agent’s folder'}.`;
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
  form.onsubmit = (e) => {
    e.preventDefault();
    if (chat.busy && !input.value.trim() && !atts.count()) return stopAgent(name);
    const t = input.value.trim(); if ((!t && !atts.count()) || atts.busy() || chat.remote) return;
    if (!exactAgent(name)) { input.value = ''; log.appendChild(msgEl({ who: 'orbit', text: `There is no agent called ${name} any more.`, done: true })); return; }
    input.value = ''; askAgent(name, t, atts.take());
  };
  render();
  setTimeout(() => input.focus(), 300);
  return { onFocus: () => input.focus(), getState: () => ({ draft: input.value, files: atts.ready() }), setState: (s) => { input.value = s.draft || ''; atts.set(s.files); }, unmount() { off(); redraw.cancel(); document.removeEventListener('orbit:live-voice', lyraTip); newBtn.remove(); lyraBtn.remove(); } };
}
