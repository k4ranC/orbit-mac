// An agent's card: pressed in the scene, it opens beside the agent. Give it a task there, or open its chat, a terminal
// in its folder, or the folder. Here too are the CourseSite sweeps, started from the CourseSite agent's card.
import { settings, speed } from './store.js';
import { bridge } from './bridge.js';
import { onClaude, runningFor, startTask } from './claude.js';
import { renderMarkdown } from './markdown.js';
import { PERSONAS } from './personas.js';

const T = (n) => Math.max(1, n * speed());

// ------------------------------------------------------------ CourseSite sweeps
// "Run sweep" starts a task in ~/Desktop/CourseSite (main.js gives only runs there the coursesite_* tools); when it
// ends, the window that started it shows the report it wrote. This listens for the whole session, so the report
// still shows if Orbit reloaded in between.
const COURSE_SITE_FOLDER = '~/Desktop/CourseSite';
const SWEEP_PROMPT = 'Run a CourseSite sweep now. Follow the "A sweep" steps in CLAUDE.md in this folder: read last-sweep.json, look at the module folders, check every module on CourseSite with the coursesite_* tools, download new or updated files with coursesite_download, update last-sweep.json and write the dated report in reports/. Then reply with a short summary and the report\'s path.';
let ui = { toast: () => {}, openApp: null };
export const initAgentCards = (x) => { ui = x; };
onClaude(async (type, t) => {
  if (type !== 'task-finished' || !t || t.prompt !== SWEEP_PROMPT) return;
  const r = (await bridge.coursesiteReport?.(t.startedAt).catch(() => null)) || { ok: false };
  // Atlas tells you how it went, in his words and voice (assist/secretary.js), and the report shows under his name
  const said = await bridge.assistAnnounce?.({ kind: 'coursesite', status: t.status, summary: String(t.text || t.result || '').split('\n').map((l) => l.trim()).find(Boolean) || '' }).catch(() => null);
  showSweepReport(t, r, said?.by || 'Atlas');
});
function showSweepReport(t, r, by = 'Atlas') {
  document.querySelector('.coursesite-report')?.remove();
  const box = document.createElement('div');
  box.className = 'coursesite-report glass';
  box.innerHTML = `<div class="mr-head"><small></small><b></b></div><div class="mr-body md"></div><div class="mr-btns"></div>`;
  box.querySelector('small').textContent = by && by !== 'Orbit' ? `${by} · CourseSite sweep` : 'CourseSite sweep';
  const who = PERSONAS[String(by).toLowerCase()];
  if (who) box.style.setProperty('--who', who.color);
  const ok = t.status === 'done' && r.ok;
  box.querySelector('b').textContent = ok ? r.name.replace(/\.md$/i, '') : t.status === 'stopped' ? 'The sweep was stopped' : t.status === 'error' ? 'The sweep failed' : 'The sweep finished without a report';
  renderMarkdown(box.querySelector('.mr-body'), ok ? r.text : [t.error, t.result || t.text].filter(Boolean).join('\n\n') || 'Nothing was reported.');
  const btns = box.querySelector('.mr-btns');
  const close = () => { box.classList.add('out'); setTimeout(() => box.remove(), T(260)); removeEventListener('keydown', esc, true); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const add = (label, primary, fn) => { const b = document.createElement('button'); b.className = 'btn' + (primary ? ' primary' : ''); b.textContent = label; b.onclick = fn; btns.appendChild(b); };
  if (r.ok) add('Open file', false, () => bridge.openPath(r.path));
  add('Folder', false, () => bridge.openPath(COURSE_SITE_FOLDER));
  if (ui.openApp) add('Task', false, () => ui.openApp('tasks', { reuse: true, taskId: t.id }));
  add('Close', true, close);
  addEventListener('keydown', esc, true);
  document.body.appendChild(box);
}
async function runSweep(a, d) {
  const set = await bridge.coursesiteSetup?.().catch((e) => ({ ok: false, error: e.message }));
  if (set && !set.ok) return ui.toast(`Couldn't set up ${COURSE_SITE_FOLDER}: ${set.error}`, 'CourseSite', 7000);
  const t = startTask({ ...a, path: a.path || COURSE_SITE_FOLDER, color: d.color }, SWEEP_PROMPT);
  ui.toast('Sweep started. If CourseSite needs you to sign in, its window opens on your left screen. The report shows here when it is done.', 'CourseSite', 6000, () => ui.openApp?.('tasks', { reuse: true, taskId: t.id }));
  return t;
}

// ------------------------------------------------------------ the card
let card = null;
export function hideAgentCard() {
  if (!card) return;
  const c = card; card = null;
  removeEventListener('pointerdown', outside, true); removeEventListener('keydown', esc, true);
  c.animate([{ opacity: 1 }, { opacity: 0, scale: '.94' }], { duration: T(180), fill: 'forwards' }).finished.then(() => c.remove());
}
const outside = (e) => { if (!card?.contains(e.target)) hideAgentCard(); };
const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); hideAgentCard(); } };

// a: the agent, d: its department, at: { x, y } on the screen, beside which it opens
export function showAgentCard(a, d, at) {
  hideAgentCard();
  card = document.createElement('div');
  card.className = 'agent-card glass';
  card.dataset.agent = a.name;
  card.style.setProperty('--who', d.color);
  card.innerHTML = '<div class="label"></div><h4></h4><p class="ac-desc"></p><form class="task-form"><textarea class="field" rows="2"></textarea><button class="btn primary" type="submit"></button></form><div class="row"></div>';
  card.querySelector('.label').textContent = d.name;
  card.querySelector('h4').textContent = a.name;
  card.querySelector('.ac-desc').textContent = a.desc || '';
  card.querySelector('h4').title = a.path || '';
  const form = card.querySelector('form'), ta = form.querySelector('textarea'), row = card.querySelector('.row');
  const add = (label, primary, fn) => { const b = document.createElement('button'); b.className = 'btn' + (primary ? ' primary' : ''); b.textContent = label; b.onclick = fn; row.appendChild(b); return b; };
  const then = (fn) => () => { hideAgentCard(); fn(); };
  const chat = then(() => document.dispatchEvent(new CustomEvent('orbit:agent-chat', { detail: a.name })));
  if (a.action === 'codex') { form.remove(); add('Open Codex', true, chat); } // it runs only on what is typed in its own panel
  else {
    const self = a.action === 'self';
    ta.placeholder = self ? 'Change something about Orbit…' : `Give ${a.name} a task…`;
    form.querySelector('button').textContent = self ? 'Change Orbit' : 'Start task';
    form.onsubmit = (e) => {
      e.preventDefault();
      const task = ta.value.trim();
      if (!task) return ta.focus();
      hideAgentCard();
      if (self) return void document.dispatchEvent(new CustomEvent('orbit:self-edit', { detail: task }));
      const t = startTask({ ...a, color: d.color }, task);
      ui.toast(`${a.name} is on it.`, 'Tasks', 2600, () => ui.openApp('tasks', { reuse: true, taskId: t.id }));
    };
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
    if (a.action === 'coursesite') {
      bridge.coursesiteSetup?.(); // the folder is made on first use
      const busy = runningFor(a.name) > 0;
      const b = add(busy ? 'Sweeping…' : 'Run sweep', true, then(() => runSweep(a, d)));
      b.disabled = busy;
    }
    add('Open chat', false, chat);
    add('Claude here', false, then(() => ui.openApp('terminal', { cwd: a.path, command: settings.get('terminalCommand'), label: a.name })));
    add('Shell', false, then(() => ui.openApp('terminal', { cwd: a.path, label: a.name })));
    add('Folder', false, then(() => { bridge.openPath(a.path); if (bridge.demo) ui.toast('Opens the folder in Finder in the Mac app.'); }));
  }
  document.body.appendChild(card);
  const w = card.offsetWidth, h = card.offsetHeight, right = at.x + 46 + w < innerWidth - 12;
  const x = right ? at.x + 46 : Math.max(12, at.x - 46 - w), y = Math.max(66, Math.min(innerHeight - h - 90, at.y - h / 2));
  Object.assign(card.style, { left: `${x}px`, top: `${y}px`, transformOrigin: `${at.x - x}px ${at.y - y}px` });
  card.animate([{ opacity: 0, scale: '.3' }, { opacity: 1, offset: 0.5 }, { opacity: 1, scale: '1' }], { duration: T(420), easing: 'cubic-bezier(.16,1,.3,1)' });
  addEventListener('pointerdown', outside, true); addEventListener('keydown', esc, true);
  if (a.action !== 'codex') setTimeout(() => card && ta.focus({ preventScroll: true }), T(200));
}
