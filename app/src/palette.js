// The command bar's live suggestions: Mac apps, Orbit panels, actions and agents as you type, with
// "Ask Claude" for everything else. Arrow keys pick, Enter runs, Tab completes, Escape closes.
import { settings } from './store.js';
import { ICONS } from './icons.js';
import { listApps, score, launch } from './apps/launcher.js';
import { sound } from './sounds.js';
import { bridge } from './bridge.js';

// What Apple's on-device model adds (assist/local-ai.js, free and offline), a moment after you stop typing:
//  - an instant answer to a short question, from what Orbit knows of your day (calendar and deadlines);
//  - "Ask <agent>" when the request looks like one of your agents' work (it only suggests: you pick).
const QUESTION = /^(?:what|when|who|where|which|how|why|is|are|am|do|does|did|can|could|should|will|would|define|convert|calculate|translate|spell|whats|what's|when's|who's|where's|how's|how many|how much)\b|\?\s*$/i;
const DOING = /^(?:please\s+)?(?:open|close|launch|quit|show|hide|snap|move|arrange|start|stop|play|pause|mute|set|turn|switch|search|google|find|go to|email|mail|text|call|remind|add|delete|remove|send)\b/i;
const PAUSE = 450;
let day = { at: 0, text: '' };
async function dayContext() {
  if (Date.now() - day.at < 5 * 60e3) return day.text;
  const [cal, dl] = await Promise.all([bridge.assistRun?.('get_calendar', { hours: 48 }).catch(() => null), bridge.assistRun?.('list_deadlines', { days: 21 }).catch(() => null)]);
  const brief = (r) => { const v = r?.ok === false ? '' : r?.result ?? r; return typeof v === 'string' ? v : JSON.stringify(v || ''); };
  day = { at: Date.now(), text: `Calendar, the next 48 hours: ${brief(cal).slice(0, 2500) || 'unknown'}\nOpen deadlines, the next 3 weeks: ${brief(dl).slice(0, 1500) || 'unknown'}` };
  return day.text;
}

export function initPalette({ bar, input, openApp, APPS, actions, askClaude, giveTask, askAgentChat, toast }) {
  const box = document.createElement('div');
  box.id = 'cmdSuggest';
  box.className = 'glass';
  document.body.appendChild(box);
  let items = [];
  let sel = 0;
  let seq = 0;

  const iconHtml = (it) => it.img ? `<img src="${it.img}" alt="">` : (ICONS[it.icon] || ICONS.spark);

  async function compute(q) {
    const raw = q.trim();
    const query = raw.replace(/^(open|launch|start|run)\s+/i, '');
    const out = [];
    const apps = await listApps().catch(() => []);
    if (!raw) {
      const byPath = new Map(apps.map((a) => [a.path, a]));
      settings.get('recents').slice(0, 4).map((p) => byPath.get(p)).filter(Boolean)
        .forEach((a) => out.push({ kind: 'App', title: a.name, img: a.icon, run: () => launch(a, { toast }) }));
      actions.filter((a) => a.featured).forEach((a) => out.push({ kind: 'Action', ...a }));
      return out;
    }
    const scored = [];
    for (const a of apps) { const s = score(a.name, query); if (s >= 40 || (s > 0 && query.length >= 3)) scored.push({ s: s + 2, kind: 'App', title: a.name, img: a.icon, run: () => launch(a, { toast }) }); }
    for (const [id, def] of Object.entries(APPS)) { const s = score(def.title, query); if (s >= 40) scored.push({ s: s + 1, kind: 'Orbit', title: def.title, icon: def.icon, run: () => openApp(id, { reuse: !def.multi }) }); }
    for (const a of actions) { const s = Math.max(score(a.title, query), ...(a.keywords || []).map((k) => score(k, query))); if (s >= 40) scored.push({ s, kind: 'Action', ...a }); }
    for (const d of settings.get('agents')) for (const ag of d.agents || []) {
      const s = score(ag.name, query);
      if (s >= 60 && !ag.action) scored.push({ s: s - 5, kind: 'Agent', title: `Claude in ${ag.name}`, icon: 'terminal', run: () => openApp('terminal', { cwd: ag.path, command: settings.get('terminalCommand'), label: ag.name }) });
    }
    scored.sort((x, y) => y.s - x.s);
    const top = scored.slice(0, 5);
    // "Website: fix the menu" gives that agent a background task
    const m = raw.match(/^([\w .-]{2,30}):\s*(.{3,})$/);
    if (m) {
      const ag = settings.get('agents').flatMap((d) => (d.agents || []).map((a) => ({ ...a, color: d.color }))).find((a) => score(a.name, m[1]) >= 60 && a.action !== 'atlas');
      if (ag) top.unshift({ s: 200, kind: 'Task', title: `Give ${ag.name} a task: ${m[2]}`, icon: 'tasks', run: () => giveTask(ag, m[2]) });
    }
    // Claude is always offered; ⌘Enter asks Claude
    const asks = [{ kind: 'Claude', hint: '⌘↩', title: `Ask Claude: “${raw}”`, icon: 'claude', run: () => askClaude(raw) }];
    if (top[0]?.kind === 'Task') return [top[0], ...asks, ...top.slice(1)];
    if (top.length && top[0].s >= 60 && raw.split(/\s+/).length <= 3) return [...top, ...asks];
    return [...asks, ...top];
  }

  function render() {
    box.innerHTML = '';
    items.forEach((it, i) => {
      const b = document.createElement('button');
      b.className = 'sug' + (it.answer ? ' answer' : '') + (i === sel ? ' sel' : '');
      b.style.setProperty('--i', i);
      b.innerHTML = `<span class="sug-ic">${iconHtml(it)}</span><span class="sug-t"></span><span class="sug-k"></span>`;
      b.querySelector('.sug-t').textContent = it.title;
      b.querySelector('.sug-k').textContent = it.hint || it.kind;
      b.onmousedown = (e) => e.preventDefault(); // keep focus in the input
      b.onclick = () => run(i);
      b.onmousemove = () => { if (sel !== i) { sel = i; mark(); } };
      box.appendChild(b);
    });
    box.classList.toggle('on', items.length > 0 && document.activeElement === input);
  }
  const mark = () => [...box.children].forEach((c, i) => c.classList.toggle('sel', i === sel));

  // `itemsFor`: the text the suggestions shown were worked out for. Typing starts a new lookup (listing the Mac's
  // apps takes a moment), so for a moment the list can be for what you had typed before
  let itemsFor = null;
  async function update() {
    const my = ++seq, q = input.value;
    const res = await compute(q);
    if (my !== seq) return;
    items = res; itemsFor = q; sel = 0; render();
    clearTimeout(extraT);
    if (bridge.localAsk && settings.get('localAI') !== false) extraT = setTimeout(() => extras(q, my), PAUSE);
  }
  // the on-device model's rows, added under the list once they're ready, if the box still says the same
  let extraT = null, avail = null;
  async function extras(q, my) {
    const raw = q.trim(), words = raw.split(/\s+/).filter(Boolean).length;
    if (words < 3 || raw.length > 300) return;
    avail ??= bridge.localStatus().then((s) => !!s?.available, () => false);
    if (!(await avail)) return;
    const still = () => my === seq && input.value === q;
    const add = (row, after) => {
      if (!still() || items.some((x) => x.kind === row.kind)) return;
      const at = Math.max(0, items.findIndex(after) + 1);
      items.splice(at, 0, row);
      if (sel >= at) sel++; // the one picked stays picked
      render();
    };
    // the answer first; only a request it can't answer is offered to an agent (a small model guesses agents loosely)
    if (QUESTION.test(raw) && !DOING.test(raw)) await (async () => {
      const name = settings.get('name') || 'the user';
      const r = await bridge.localAsk({ max: 120, prompt: raw,
        system: `You give ${name} an instant answer in Orbit's command bar, in one short sentence of British English (two at most). Local time: ${new Date().toString().slice(0, 24)}.\n${await dayContext()}\nUse only what is given here and general knowledge. If you can't answer reliably (it needs their mail, files, the web or news), reply with exactly: ASK CLAUDE` });
      const text = r?.ok ? r.text.replace(/\s+/g, ' ').trim() : '';
      if (!text || /ASK CLAUDE/i.test(text) || text.length > 400) return;
      add({ kind: 'Answer', hint: 'On this Mac', title: text, icon: 'spark', answer: true, run: () => { navigator.clipboard?.writeText(text).catch(() => {}); toast(`${text}\n\nCopied.`, 'Instant answer', 6000); } }, (x) => x.kind === 'Claude'); // under "Ask Claude", which Enter still runs
    })().catch(() => {});
    if (!still() || items.some((x) => x.kind === 'Answer')) return;
    const agents = settings.get('agents').flatMap((d) => (d.agents || []).filter((a) => a.path && !a.action).map((a) => ({ name: a.name, about: a.desc || d.name || '' })));
    if (askAgentChat && agents.length && !DOING.test(raw) && !items.some((x) => x.kind === 'Task')) await (async () => {
      const r = await bridge.localPick({ prompt: raw, options: [...agents.map((a) => a.name), 'none'],
        system: `Which of the user's helpers should get this request? Each helper is a Claude agent working in one folder:\n${agents.map((a) => `${a.name}: ${a.about}`).join('\n')}\nAnswer none when the request is general, about the Mac, mail, calendar, or anything none of them is for.` });
      const ag = r?.ok && agents.find((a) => a.name === r.text);
      if (!ag) return;
      add({ kind: 'Suggested', hint: 'Suggested agent', title: `Ask ${ag.name}: “${raw}”`, icon: 'terminal', run: () => askAgentChat(ag.name, raw) }, (x) => x.kind === 'Claude');
    })().catch(() => {});
  }
  // Enter as soon as you finish typing: wait for the suggestions for what is in the box now, so a stale one
  // (for half of a word, or an "Ask Claude" with the old text) never runs. `pick` chooses from the fresh list.
  async function runFresh(pick) {
    const q = input.value;
    for (let n = 0; itemsFor !== q && n < 3; n++) await update();
    if (input.value !== q || itemsFor !== q) return; // typed on meanwhile: that typing's own update takes over
    const i = pick();
    if (i >= 0) run(i);
  }

  function run(i) {
    const it = items[i];
    if (!it) return;
    input.value = '';
    hide();
    bar.classList.remove('sent'); void bar.offsetWidth; bar.classList.add('sent');
    if (it.kind !== 'App') sound('click');
    it.run();
    input.blur();
  }
  function hide() { box.classList.remove('on'); }

  input.addEventListener('input', update);
  input.addEventListener('focus', update);
  input.addEventListener('blur', () => setTimeout(hide, 80));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!items.length) return;
      sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; mark();
    } else if (e.key === 'Tab' && items[sel] && items[sel].kind !== 'Claude') {
      e.preventDefault(); input.value = items[sel].title.replace(/^Claude in /, ''); update();
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && input.value.trim()) {
      e.stopPropagation();
      e.preventDefault();
      runFresh(() => items.findIndex((it) => it.kind === 'Claude'));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!input.value.trim() && !items.length) return;
      // the list is up to date: the one picked with the arrow keys; otherwise the top one of the fresh list
      if (itemsFor === input.value) run(sel); else runFresh(() => 0);
    } else if (e.key === 'Escape') { if (input.value) { input.value = ''; update(); } else input.blur(); }
  });
}
