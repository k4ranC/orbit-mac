// The interface's side of Orbit on the phone (docs/PHONE.md): answers what a paired phone asks about chats, tasks, Allow
// cards and the Board, and passes on what changes while a phone is listening. Runs in the main window; main.js only ever
// talks to that one. What may be asked at all is decided before it gets here (phone/api.js), and again by OPS below.
import { bridge } from './bridge.js';
import { settings } from './store.js';
import { claude, onClaude, agentChat, askAgent, stopAgent, newAgentChat, exactAgent, chatTitle, startTask, cancelTask, resumeInterrupted } from './claude.js';
import { cards, onBoard, removeCard } from './board.js';
import { onConfirms, phoneConfirms, answerFromPhone } from './confirm.js';
import { PHONE_CHAT, phonePermission } from './phone-rules.js';
import { voiceOps, initPhoneVoice } from './phone-voice.js';
import { allChats, searchChats, pastChat, pastTitle, pastWhere, limits, fileLimits, wholeChat, openPast, prunePast } from './chats.js';
import { isPast } from './chat-list.js';
import { withoutDrawings } from './drawing.js';

const KEEP = 60; // messages of a chat the phone gets
const CHATS_KEY = 'orbit.agent-chats.v1'; // src/claude.js
let watch = { on: false, chats: [], tasks: [] };

// agents the phone may talk to or give work: not Orbit itself (ask Claude, who shows an Allow card) and not Codex
const usable = (a) => a && !['self', 'codex'].includes(a.action);
// (an earlier chat counts once it has been carried on from the phone: src/chats.js)
const known = (name) => name === PHONE_CHAT || (isPast(name) ? !!agentChat(name).chat.length : usable(exactAgent(name)));
const titleOf = (name) => (name === PHONE_CHAT ? 'Claude' : chatTitle(name));
const need = (name) => { if (!known(name)) throw new Error('There is no such chat any more'); return agentChat(name); };

const shorten = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const toolRows = (list) => (list || []).slice(-40).map((t) => ({ label: shorten(t.label, 80), status: t.status }));
// a message as the phone gets it: no paths on this Mac, and wardrobe photos by id
const view = (m) => ({
  who: m.who, text: String(m.text || ''), done: m.done !== false, error: m.error || undefined, model: m.model || undefined, voice: m.voice, agent: m.agent,
  tools: toolRows(m.tools), files: m.files?.map((f) => ({ name: f.name, kind: f.kind })),
  cards: m.cards?.map((g) => ({ title: g.title, items: (g.items || []).map((i) => ({ id: i.id, name: i.name, sub: i.sub, photo: !!i.img })) })),
});
const taskRow = (t) => ({
  id: t.id, agent: t.agent, color: t.color, prompt: shorten(t.prompt, 240), status: t.status, waiting: !!t.waiting, command: !!t.command, self: !!t.self, model: t.model,
  startedAt: t.startedAt, endedAt: t.endedAt, cutOff: !!t.cutOff, step: t.status === 'running' ? shorten(t.tools?.[t.tools.length - 1]?.step || '', 90) : '', error: t.error ? shorten(t.error, 200) : '',
});
const findTask = (id) => { const t = claude.tasks.find((x) => x.id === id); if (!t) throw new Error('That task is no longer listed'); return t; };

const OPS = {
  chats() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(CHATS_KEY) || '{}') || {}; } catch {}
    const row = (name, more) => { const s = saved[name], last = s?.chat?.[s.chat.length - 1]; return { name, title: chatTitle(name), at: s?.at || 0, last: shorten(withoutDrawings(last?.text), 90), busy: !!s?.pending, ...more }; };
    const groups = (settings.get('agents') || []).map((d) => ({ name: d.name, color: d.color, agents: (d.agents || []).filter(usable).map((a) => row(a.name, { desc: a.desc || '' })) })).filter((g) => g.agents.length);
    return { claude: row(PHONE_CHAT, { title: 'Claude' }), groups };
  },
  // every chat on the Mac, newest first: open ones, earlier ones and live conversations (src/chats.js)
  async all_chats({ query, kind, limit }) {
    const n = Math.max(1, Math.min(200, limit || 40)), said = String(query || '').trim();
    const { rows, partial } = said ? await searchChats(said, { kind, limit: n + 1 }) : { rows: await allChats({ kind, limit: n + 1 }), partial: false };
    return { rows: rows.slice(0, n).map(({ name, title, where, kind: k, at, last, busy }) => ({ name, title: shorten(title, 120), where, kind: k, at, last: shorten(last, 160), busy })), more: rows.length > n, partial };
  },
  // more: there may be messages before these (chat_earlier). An earlier chat is only read here: opening it changes nothing.
  async chat({ name }) {
    let c;
    if (isPast(name)) {
      const p = await pastChat(name);
      if (p.file) {
        const all = p.file.messages, msgs = all.slice(-KEEP);
        return { name, title: pastTitle(p.file), where: pastWhere(p.file), note: fileLimits(p.file), past: true, busy: false, remote: false, base: all.length - msgs.length, more: all.length > KEEP, msgs: msgs.map(view) };
      }
      c = p.chat;
    } else c = need(name);
    const msgs = c.chat.slice(-KEEP);
    return { name, title: titleOf(name), where: c.past?.where, note: c.past ? limits(c.past.kind) : '', past: !!c.past, busy: !!c.busy, remote: !!c.remote, base: c.chat.length - msgs.length, more: c.chat.length >= (c.past ? 30 : KEEP), msgs: msgs.map(view) };
  },
  // the messages before the ones on show. have: how many of those the phone already has
  async chat_earlier({ name, have }) {
    const file = isPast(name) ? (await pastChat(name)).file : (need(name), null);
    const whole = file ? file.messages : await wholeChat(name);
    const shown = Math.min(KEEP, file ? whole.length : agentChat(name).chat.length);
    const end = Math.max(0, whole.length - shown - Math.max(0, Math.round(have) || 0)), start = Math.max(0, end - KEEP);
    return { msgs: whole.slice(start, end).map(view), more: start > 0 };
  },
  async send({ name, text, files }) {
    if (isPast(name)) await openPast(name);
    const c = need(name);
    if (c.remote) throw new Error('This chat is answering on another screen of your Mac. Wait for it to finish.');
    askAgent(name, String(text || '').trim(), files || [], true);
    if (isPast(name)) prunePast();
    return 'Sent';
  },
  stop({ name }) { need(name); stopAgent(name); return 'Stopping'; },
  new_chat({ name }) {
    if (isPast(name)) throw new Error('An earlier chat stays as it is. Start a new one from the Chat tab.');
    need(name); newAgentChat(name); return 'New chat';
  },
  tasks: () => claude.tasks.slice(0, 30).map(taskRow),
  task({ id }) {
    const t = findTask(id);
    return { ...taskRow(t), prompt: shorten(t.prompt, 6000), text: String(t.text || '').slice(-12000), result: String(t.result || '').slice(-8000), error: String(t.error || '').slice(0, 2000),
      steps: (t.tools || []).slice(-80).map((x) => ({ step: shorten(x.step || x.label, 120), status: x.status, why: x.why ? shorten(x.why, 160) : '' })) };
  },
  start_task({ agent, task, large }) {
    const a = exactAgent(agent);
    if (!usable(a)) throw new Error('Pick one of your agents');
    const t = startTask(a, String(task).trim(), { big: !!large, phone: true, permissionMode: phonePermission(settings.get('agentPermission') || 'acceptEdits') });
    return { id: t.id };
  },
  cancel_task({ id }) { cancelTask(findTask(id)); return 'Cancelled'; },
  resume_task({ id }) { resumeInterrupted(findTask(id)); return 'Resumed'; },
  confirms: () => phoneConfirms(),
  // change: words asking for a different draft (a drafted reply's card only), which is never an Allow
  confirm({ id, yes, change }) { if (!answerFromPhone(id, yes === true && !change, change)) throw new Error('That was already answered'); return change ? 'Redrafting' : yes ? 'Allowed' : 'Not allowed'; },
  board: () => cards().sort((a, b) => b.at - a.at),
  remove_card({ id }) { removeCard(id === 'all' ? '' : id); return 'Removed'; }, // one at a time
  ...voiceOps, // Lyra's or Atlas's live voice from the phone (src/phone-voice.js)
};

// ---------------------------------------------------------------- what changes, while a phone is listening
const send = (ev) => { if (watch.on) bridge.phoneEvent(ev); };
// at most one event per key in each stretch of time, the last always sent
const due = new Map();
function soon(key, ms, f) { if (watch.on && !due.has(key)) due.set(key, setTimeout(() => { due.delete(key); f(); }, ms)); }

const sent = new Map(); // chat → { msg, len }: how much of the reply being written has gone out
function delta(name, msg) {
  const c = agentChat(name), i = c.chat.indexOf(msg);
  if (i < 0) return;
  const s = sent.get(name), from = s?.msg === msg ? Math.min(s.len, msg.text.length) : 0;
  sent.set(name, { msg, len: msg.text.length });
  const { text, ...rest } = view(msg);
  send({ type: 'delta', chat: name, i, from, text: text.slice(from), msg: rest, busy: !!c.busy });
}
function onChange(type, x) {
  if (!watch.on) return;
  if (type === 'agent-chat' && watch.chats.includes(x.name)) soon(`chat:${x.name}`, 250, () => send({ type: 'chat', chat: x.name }));
  if (type === 'agent-delta') { const name = watch.chats.find((n) => agentChat(n).chat.includes(x)); if (name) soon(`delta:${name}`, 110, () => { const c = agentChat(name); delta(name, c.chat.includes(x) ? x : c.chat[c.chat.length - 1]); }); }
  if (type === 'agent-done' && known(x.chat.name)) {
    send({ type: 'done', chat: x.chat.name, title: titleOf(x.chat.name), text: shorten(withoutDrawings(x.msg.text), 160) });
    // the reply's end: its last words must not wait behind the timer above
    if (watch.chats.includes(x.chat.name)) { delta(x.chat.name, x.msg); soon(`chat:${x.chat.name}`, 400, () => send({ type: 'chat', chat: x.chat.name })); }
  }
  if (type === 'tasks') soon('tasks', 700, () => send({ type: 'tasks' }));
  if (type === 'task') {
    if (watch.tasks.includes(x.id)) soon(`task:${x.id}`, 900, () => send({ type: 'task', id: x.id }));
    soon('tasks', 2500, () => send({ type: 'tasks' }));
  }
  if (type === 'task-finished') send({ type: 'notice', kind: 'task', title: x.status === 'done' ? 'Task done' : x.status === 'error' ? 'Task failed' : 'Task stopped', text: `${x.agent}: ${shorten(x.prompt, 120)}` });
}
// what an allowed step came to (src/app.js), for the phone that allowed it
export const phoneNotice = (text, title = 'Orbit') => send({ type: 'notice', kind: 'allowed', title, text: shorten(text, 400) });

export function initPhone() {
  if (!bridge.onPhoneAsk) return; // the browser preview, or Orbit not rebuilt yet
  bridge.onPhoneAsk(async (id, op, args) => {
    let out;
    try { if (!Object.hasOwn(OPS, op)) throw new Error('Not something the phone can do'); out = { result: await OPS[op](args || {}) }; } catch (e) { out = { error: String(e.message || e) }; }
    bridge.phoneAnswer(id, out);
  });
  bridge.onPhoneWatch((w) => { watch = { on: !!w.on, chats: w.chats || [], tasks: w.tasks || [] }; });
  try { initPhoneVoice(); } catch (e) { console.warn('[orbit] phone voice:', e); }
  onClaude(onChange);
  onConfirms(() => soon('confirms', 60, () => send({ type: 'confirms' })));
  onBoard(() => soon('board', 300, () => send({ type: 'board' })));
  bridge.phoneHello();
}
