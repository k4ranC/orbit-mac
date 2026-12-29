// Confirm prompts. Something an agent asked Claude to change waits here until the user allows it: nothing an agent
// says counts as their approval. Kept in storage, so a reload doesn't lose a question.
import { screens } from './screens.js';
import { sound } from './sounds.js';
import { bridge } from './bridge.js';
import { isFrozen, refuse } from './freeze.js';

const KEY = 'orbit.confirms.v1';
const STALE = 6 * 3600e3;
// a drafted reply to an email (assist/replies.js): it waits until it is answered, however long that takes
const isReply = (x) => x.tool === 'send_reply';
// and a note of a study chat for the revision plan (assist/study-notes.js), which waits the same way
const isStudy = (x) => x.tool === 'log_study';
const isKept = (x) => isReply(x) || isStudy(x);
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]').filter((x) => isKept(x) ||Date.now() - x.at < STALE); } catch { return []; } };
const write = (list) => localStorage.setItem(KEY, JSON.stringify(list));
const cards = new Map(); // id -> element
let run = null, refused = null;

const WHAT = {
  improve_orbit: (a) => ['change Orbit', a.request],
  rebuild_orbit: () => ['rebuild and restart Orbit', ''],
  start_agent_task: (a) => [/^orbit$/i.test(String(a.agent).trim()) ? 'change Orbit' : `start a task for ${a.agent}`, a.task],
  add_agent: (a) => ['add an agent', `${a.name} (${a.folder}) in ${a.department || 'Other'}`],
  remove_agent: (a) => ['remove an agent', String(a.name)],
  set_theme: (a) => ['change the theme', [a.accent && `Accent ${a.accent}`, a.scene && `Scene ${a.scene}`].filter(Boolean).join(', ')],
  // an email Claude wrote: the body can be edited here before Allow sends it
  send_email: (a) => [`${a.send_at ? 'schedule' : 'send'} an email from ${a.from || (a.account === 'gmail' ? 'Gmail' : a.account)}`, `${a.send_at ? `Send at: ${a.send_when}\nOrbit sends it then, without asking again, if the Mac is on.\n` : a.replaces ? `This was due ${a.missed_when} and was not sent. Send sends it now.\n` : ''}From: ${a.from_name ? `${a.from_name} <${a.from}>` : a.from} (${a.account === 'gmail' ? 'Gmail' : a.account})\nTo: ${a.to}${a.cc ? `\nCc: ${a.cc}` : ''}\nSubject: ${a.subject || '(none)'}`],
};
export const needsConfirm = (tool) => Object.hasOwn(WHAT, tool);
// how other questions read: clicking and typing in another app (assist.js holds back the ones that send, buy or delete)
const SHOW = {
  log_study: (a) => ['add a study chat to your revision plan', a.text],
  send_reply: ({ draft: d, cautions }) => ['send a reply', `${(cautions || []).map((c) => `Check first: ${c}\n`).join('')}From: ${d.from_name ? `${d.from_name} <${d.from}>` : d.from}\nTo: ${d.to}\nSubject: ${d.subject}`],
  wardrobe_delete: (a) => ['delete something from your wardrobe', `${a.name || a.item || ''}\nThe item and its photo are deleted for good.`],
  delete_calendar_event: ({ events, text }) => [`delete ${events.length === 1 ? 'a calendar event' : `${events.length} calendar events`}`, text],
  delete_mail: (a) => { const n = [].concat(a.ids || []).length; return [`move ${n} email${n === 1 ? '' : 's'} to Trash`, `${a.what ? a.what + '\n' : ''}They can be restored from Trash.`]; },
  open_terminal: (a) => ['run a command on your Mac', `${a.command || ''}${a.folder ? `\nIn: ${a.folder}` : ''}`], // all of it, never cut short
  click: (a) => ['click in another app', a.what || `At ${a.x}, ${a.y}`],
  type_text: (a) => ['type in another app', `${a.what ? a.what + '\n' : ''}Text: ${String(a.text || '').slice(0, 400)}${a.enter ? '\n…then press Return' : ''}`],
  press_keys: (a) => ['press keys in another app', `${a.what ? a.what + '\n' : ''}Keys: ${a.keys}`],
};
// any other tool (a delete Lyra asked for, say): its name and arguments in plain words
const plain = (tool, a) => [String(tool).replace(/_/g, ' '), Object.entries(a || {}).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join('\n').slice(0, 600)];

// by: who asked, when it isn't the user typing to Claude (an agent's name goes in agent instead): 'Lyra'
// held: where the keyboard focus was before asking (assist/hands.js), handed back with Allow
// job: the live voice's job it is for (src/voice-threads.js), which goes on once it is allowed
// phone: the request was typed on the phone, so its Allow can be pressed there as well (src/phone-link.js)
export function askConfirm({ agent, by, tool, args, held, phone, job }) {
  const list = read();
  const same = JSON.stringify([agent, tool, args]);
  const waiting = list.find((x) => JSON.stringify([x.agent, x.tool, x.args]) === same);
  if (waiting) {
    if (held) waiting.held = held;
    if (phone) waiting.phone = true;
    if (job) waiting.job = job;
    if (held || phone || job) { write(list); told(); }
    return true;
  }
  if (list.filter((x) => !isKept(x)).length >= 5) return false;
  list.push({ id: `c${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, screen: screens.self.id, at: Date.now(), agent, by, tool, args, held, phone: phone || undefined, job });
  write(list); draw(); told(); sound('toast');
  return true;
}
// ---- drafted replies. The main process keeps them; the cards here follow it: one for each draft waiting (the oldest
// three), and none for one that was answered or redrafted. A new draft is a new card, so an old Allow never fits it.
let onReply = () => {};
export function onReplyAnswer(f) { onReply = f; }
export function syncReplies(waiting) {
  const key = (r) => `${r.id}/${r.rev}`, want = new Map(waiting.slice(0, 3).map((r) => [key(r), r]));
  const had = read(), next = had.filter((x) => !isReply(x) || want.delete(key(x.args)));
  for (const r of want.values()) next.push({ id: `c${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, screen: screens.self.id, at: Date.now(), agent: null, tool: 'send_reply', args: r, phone: true });
  if (next.length === had.length && !want.size) return;
  write(next); draw(); told();
  if (want.size) sound('toast');
}
// ---- notes of study chats, kept by the main process like the replies: a card for the oldest one waiting
let onStudy = () => {};
export function onStudyAnswer(f) { onStudy = f; }
export function syncStudy(waiting) {
  const want = new Map(waiting.slice(0, 1).map((n) => [n.id, n]));
  const had = read(), next = had.filter((x) => !isStudy(x) || want.delete(x.args.id));
  for (const n of want.values()) next.push({ id: `c${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, screen: screens.self.id, at: Date.now(), agent: null, tool: 'log_study', args: n, phone: true });
  if (next.length === had.length && !want.size) return;
  write(next); draw(); told();
  if (want.size) sound('toast');
}
// ---- the phone's side: only the questions its own requests raised (and drafted replies), in the same words as here
let told = () => {};
export function onConfirms(f) { told = f; }
const wording = (item) => (WHAT[item.tool] || SHOW[item.tool] || ((a) => plain(item.tool, a)))(item.args || {});
const said = (item) => wording(item).filter(Boolean).join(': ');
const heading = (item, verb) => (isStudy(item) ? 'Log this study chat to your revision plan?' : isReply(item) ? `Send this reply to ${item.args.incoming.from}?` : item.agent ? `The ${item.agent} agent wants Claude to ${verb}` : item.by ? `${item.by} asked Claude to ${verb}` : `Claude wants to ${verb}`);
export const phoneConfirms = () => read().filter((x) => x.phone).map((x) => {
  const [verb, detail] = wording(x);
  // their message comes last, so nothing written in it can pass for a part of the card
  if (isReply(x)) return { id: x.id, title: heading(x), detail: `${detail}\n\n${x.args.draft.body}`, theirs: theirs(x), yes: 'Allow', change: true };
  return { id: x.id, title: heading(x, verb), detail: `${detail || ''}${x.tool === 'send_email' ? `\n\n${x.args?.body || ''}` : ''}`, yes: isStudy(x) ? 'Log it' : x.tool === 'send_email' ? (x.args?.send_at ? 'Schedule' : 'Send') : 'Allow' };
});
export function answerFromPhone(id, yes, change) {
  const item = read().find((x) => x.id === id && x.phone);
  if (!item) return false; // answered on the Mac already, or never the phone's to answer
  if (change && !isReply(item)) return false;
  answer(item, yes, null, change);
  return true;
}
const theirs = (item) => { const m = item.args.incoming, at = new Date(m.date); return `From: ${m.from}\n${Number.isNaN(+at) ? '' : `Date: ${at.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}\n`}Subject: ${m.subject || '(none)'}\n\n${m.body || '(no text)'}`; };
function answer(item, yes, edited, change) {
  const list = read();
  const now = list.find((x) => x.id === item.id);
  if (!now) return draw();
  if (yes && isFrozen()) return void refuse(); // the card stays, to be answered once thawed
  write(list.filter((x) => x.id !== item.id));
  draw(); told();
  bridge.flightStep?.({ who: 'You', tool: now.tool, args: isReply(now) ? now.args.draft : now.args, status: yes ? 'allowed' : 'refused' });
  if (isStudy(now)) return void onStudy(now.args.id, yes);
  if (isReply(now)) return void onReply(now.args, change ? 'change' : yes ? 'allow' : 'no', change);
  if (yes) run?.(item.tool, edited != null ? { ...item.args, body: edited } : item.args, now.held, !!now.phone, now.by, now.job && { ...now.job, what: said(now) });
  else if (now.job) refused?.(now.job, said(now));
}
// each question shows on the screen it was asked on (the main screen takes those of a screen that is gone)
const mine = (x) => String(x.screen) === String(screens.self.id) || (screens.home && !screens.list.some((s) => s.orbit && String(s.id) === String(x.screen)));
// the questions waiting, for the scene (scene/nav.js); 'orbit:asks' says when they change
export const waitingAsks = () => read().filter(mine).map((x) => ({ id: x.id, who: x.agent || x.by || 'Claude', text: heading(x, wording(x)[0]) }));
function draw() {
  document.dispatchEvent(new CustomEvent('orbit:asks'));
  let host = document.getElementById('confirms');
  if (!host) { host = document.body.appendChild(document.createElement('div')); host.id = 'confirms'; }
  const show = read().filter(mine);
  const ids = new Set(show.map((x) => x.id));
  for (const [id, el] of cards) if (!ids.has(id)) { cards.delete(id); el.classList.add('out'); el.addEventListener('animationend', () => el.remove(), { once: true }); }
  for (const item of show) {
    if (cards.has(item.id)) continue;
    const [verb, detail] = wording(item);
    const el = document.createElement('div');
    el.className = 'confirm glass';
    el.innerHTML = '<small>Needs your OK</small><b></b><div class="confirm-text scroll"></div><div class="confirm-btns"><button class="btn no">Don’t allow</button><button class="btn primary yes">Allow</button></div>';
    el.querySelector('b').textContent = heading(item, verb);
    el.querySelector('.confirm-text').textContent = detail || '';
    let body = null;
    if (isReply(item)) drawReply(el, item);
    if (isStudy(item)) { el.querySelector('.no').textContent = 'Discard'; el.querySelector('.yes').textContent = 'Log it'; }
    if (item.tool === 'send_email') {
      body = document.createElement('textarea');
      body.className = 'field confirm-edit';
      body.value = item.args?.body || '';
      el.querySelector('.confirm-btns').before(body);
      el.querySelector('.yes').textContent = item.args?.send_at ? 'Schedule' : 'Send';
    }
    el.querySelector('.no').onclick = () => answer(item, false);
    // only a real press of the mouse or keyboard: never a click made by code, such as a hand gesture's (src/hands.js)
    el.querySelector('.yes').onclick = (e) => e.isTrusted && answer(item, true, body ? body.value : null);
    cards.set(item.id, el);
    host.appendChild(el);
  }
}
// the rest of a drafted reply's card: the draft, their message, and Ask for changes. Its heading folds it away, so one
// that is being thought about isn't in the way; only one is open at a time
function drawReply(el, item) {
  const div = (cls, text) => { const d = document.createElement('div'); d.className = cls; d.textContent = text; return d; };
  const btns = el.querySelector('.confirm-btns'), open = () => [...cards.values()].filter((c) => c !== el && c.classList.contains('reply') && !c.classList.contains('folded'));
  el.classList.add('reply');
  if (open().length) el.classList.add('folded');
  btns.before(div('confirm-text confirm-draft scroll', item.args.draft.body), div('confirm-label', 'Their message'), div('confirm-text confirm-theirs scroll', theirs(item)));
  const head = el.querySelector('b');
  head.title = 'Click to fold or unfold';
  head.onclick = () => { if (!el.classList.toggle('folded')) open().forEach((c) => c.classList.add('folded')); };
  const ask = document.createElement('button');
  ask.className = 'btn'; ask.textContent = 'Ask for changes';
  let words = null;
  ask.onclick = () => {
    if (!words) {
      words = document.createElement('textarea');
      words.className = 'field confirm-ask'; words.maxLength = 1000; words.placeholder = 'What should change? You get a new draft to allow.';
      btns.before(words); ask.textContent = 'Redraft';
    } else if (words.value.trim()) return answer(item, false, null, words.value.trim());
    words.focus();
  };
  btns.querySelector('.yes').before(ask);
}
export function initConfirms(runTool, onRefused) {
  run = runTool; refused = onRefused;
  addEventListener('storage', (e) => { if (e.key === KEY) { draw(); told(); } });
  draw();
}
