// Tasks: background Claude Code jobs your agents are working on, with live progress.
import { claude, onClaude, cancelTask, dismissTask, clearFinished, undoSelfEdit, needsRebuild, autoRestart, runningWork, resumeInterrupted } from '../claude.js';
import { bridge } from '../bridge.js';
import { settings } from '../store.js';
import { btn } from './btn.js';
import { ICONS } from '../icons.js';

const STATUS = { queued: 'Queued', running: 'Running', done: 'Done', error: 'Failed', stopped: 'Stopped' };
const undoneNotApplied = new Set(); // undone while other work was running, so Orbit hasn't reloaded yet
const RECENT = 4; // steps a running card shows while collapsed

const stateOf = (t) => (t.status === 'running' && !t.live && !t.tools?.length ? 'queued' : t.status);
function elapsed(t) {
  const end = t.status === 'running' ? Date.now() : t.endedAt || t.beat;
  if (!end) return '';
  const s = Math.max(0, Math.round((end - t.startedAt) / 1000)), two = (n) => String(n).padStart(2, '0');
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${two(s % 60)}s` : `${Math.floor(s / 3600)}h ${two(Math.floor(s / 60) % 60)}m`;
}
// a few words naming the job: the first sentence of the request
function title(prompt) {
  const line = String(prompt || '').trim().split('\n')[0];
  const first = line.split(/(?<=[.!?:])\s|\s1\)\s/)[0].replace(/[.:]$/, '').trim() || line;
  return first.length > 60 ? first.slice(0, 60).replace(/\s+\S*$/, '') + '…' : first;
}
// no stacks of blank lines or runs of spaces (code blocks and indentation are left alone)
const tidy = (text) => String(text || '').split(/(```[\s\S]*?(?:```|$))/).map((part, i) => (i % 2 ? part
  : part.replace(/[ \t]+$/gm, '').replace(/(\S)[ \t]{2,}/g, '$1 ').replace(/\n{3,}/g, '\n\n'))).join('').trim();
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; }; // unchanged text keeps a selection

export function TasksApp(body, { win, openApp, opts }) {
  body.innerHTML = `<div class="tasks scroll"></div>`;
  const list = body.firstChild;
  const cards = new Map(); // task id -> card element
  const sorted = () => [...claude.tasks].sort((a, b) => (b.status === 'running') - (a.status === 'running') || b.startedAt - a.startedAt);
  const open = new Set([opts.taskId || sorted()[0]?.id]);
  const clearBtn = btn(win.actions, ICONS.trash, 'Clear finished tasks', () => clearFinished()); // a bin: it removes them, it doesn't refresh

  function makeCard(t) {
    const c = document.createElement('article');
    c.innerHTML = `<button class="thead"><i class="tdot"></i><span class="tname"><b></b><small></small></span><span class="tstatus"></span><span class="ttime"></span><span class="tchev">›</span></button>
      <div class="terr"></div><ol class="tsteps scroll"></ol>
      <div class="tmore"><h5>Request</h5><div class="treq scroll"></div><h5 class="tres-h"></h5><div class="tres"></div>
        <details><summary>All notes from the agent</summary><div class="tnotes"></div></details><div class="task-files"></div><div class="task-actions"></div></div>`;
    c.style.setProperty('--c', t.color || 'var(--accent)');
    c.querySelector('.thead').onclick = () => { if (!open.delete(t.id)) open.add(t.id); const cur = claude.tasks.find((x) => x.id === t.id); if (cur) update(c, cur); };
    return c;
  }

  function renderSteps(ol, t, isOpen) {
    const running = t.status === 'running';
    const rows = (t.tools || []).map((x) => {
      const state = x.denied ? 'denied' : x.status === 'running' && !running ? 'error' : x.status;
      return { state, text: x.step || x.label, note: x.denied ? `Denied${x.why ? ': ' + x.why : ''}` : state === 'error' ? `Failed${x.why ? ': ' + x.why : ''}` : '' };
    });
    // between tool calls the agent is thinking or writing
    if (running && !t.command && !rows.some((r) => r.state === 'running')) rows.push({ state: 'running', text: t.waiting ? 'Queued: starts when the change to Orbit before it has finished' : stateOf(t) === 'queued' ? 'Waiting for Claude Code to start' : 'Thinking', note: '' });
    let shown = isOpen ? rows : running ? rows.slice(-RECENT) : [];
    if (shown.length && shown.length < rows.length) shown = [{ state: 'more', text: `${rows.length - shown.length} earlier steps`, note: '' }, ...shown];
    const follow = ol.scrollHeight - ol.scrollTop - ol.clientHeight < 30;
    let changed = ol.children.length !== shown.length;
    while (ol.children.length > shown.length) ol.lastChild.remove();
    shown.forEach((r, i) => {
      let li = ol.children[i];
      if (!li) { li = document.createElement('li'); li.innerHTML = '<i></i><div><span></span><small></small></div>'; ol.appendChild(li); }
      const span = li.querySelector('span');
      if (span.textContent !== r.text || li.className !== r.state) changed = true;
      li.className = r.state;
      setText(span, r.text); setText(li.querySelector('small'), r.note);
    });
    ol.hidden = !shown.length;
    if (changed && follow) ol.scrollTop = ol.scrollHeight;
  }

  function alertLine(c, text) { const d = document.createElement('div'); d.className = 'talert'; d.textContent = text; c.querySelector('.task-actions').after(d); }

  // restarting pauses running work (it picks up again afterwards): with work running, the first click warns
  function restart(c, t, b) {
    const all = runningWork();
    const w = needsRebuild(t.files) ? { count: all.tasks.length, text: all.taskText } : all; // a rebuild only warns about tasks
    if (w.count && !b.dataset.armed) { b.dataset.armed = '1'; alertLine(c, `${w.text[0].toUpperCase()}${w.text.slice(1)}. Restarting pauses ${w.count === 1 ? 'it' : 'them'} until Orbit is back. Click again to go ahead.`); return; }
    if (needsRebuild(t.files)) bridge.rebuild(w.count > 0); else bridge.reload(); // past the warning: the user went ahead
  }

  function renderActions(c, t) {
    const sig = [t.status, t.session, t.after, t.undone, t.files?.length, undoneNotApplied.has(t.id), autoRestart.on, t.cutOff].join('|');
    const byItself = autoRestart.on && needsRebuild(t.files); // no button: Orbit does it
    const acts = c.querySelector('.task-actions');
    if (acts.dataset.sig === sig) return;
    acts.dataset.sig = sig;
    acts.innerHTML = '';
    c.querySelectorAll('.talert').forEach((e) => e.remove());
    const add = (label, primary, fn) => { const b = document.createElement('button'); b.className = 'btn' + (primary ? ' primary' : ''); b.textContent = label; b.onclick = fn; acts.appendChild(b); return b; };
    if (t.status === 'running') add('Cancel', false, () => cancelTask(t));
    else add('Dismiss', false, () => dismissTask(t));
    if (t.cutOff && t.status === 'stopped') add('Resume', true, () => resumeInterrupted(t));
    if (t.session) add('Continue in terminal', t.status !== 'running', () => openApp('terminal', { cwd: t.path, command: `${settings.get('claudeCommand') || 'claude'} --resume ${t.session}`, label: t.agent }));
    add('Open folder', false, () => window.orbit?.openPath(t.path));
    if (t.self && t.after && !t.undone) {
      if (t.files?.length && !byItself) { const b = add(needsRebuild(t.files) ? 'Rebuild & restart' : 'Reload Orbit', true, () => restart(c, t, b)); }
      add('Undo this change', false, async () => {
        const r = await undoSelfEdit(t);
        if (!r.ok) return alertLine(c, r.err || 'Could not undo (a later change touched the same lines).');
        if (autoRestart.on && needsRebuild(t.files)) alertLine(c, 'Undone. Orbit rebuilds and restarts by itself once no task is running or queued.');
        else if (runningWork().count) { undoneNotApplied.add(t.id); update(c, t); restart(c, t, c.querySelector('.apply-undo')); }
        else restart(c, t, document.createElement('button'));
      });
    }
    if (t.undone) add('Undone', false, () => {});
    if (t.undone && undoneNotApplied.has(t.id) && !byItself) { const b = add(needsRebuild(t.files) ? 'Rebuild & restart to apply' : 'Reload to apply', true, () => restart(c, t, b)); b.classList.add('apply-undo'); }
  }

  function update(c, t) {
    const state = stateOf(t), isOpen = open.has(t.id);
    c.className = `tcard ${state}` + (isOpen ? ' open' : '');
    c.querySelector('.thead').setAttribute('aria-expanded', isOpen);
    setText(c.querySelector('.tname b'), t.command ? String(t.prompt).split('\n')[0].slice(0, 60) : title(t.prompt));
    setText(c.querySelector('.tmore h5'), t.command ? 'Command' : 'Request');
    const denied = (t.tools || []).filter((x) => x.denied).length;
    const failed = (t.tools || []).filter((x) => x.status === 'error' && !x.denied).length;
    setText(c.querySelector('.tname small'), [t.repair ? 'Automatic fix' : t.agent, denied && `${denied} step${denied > 1 ? 's' : ''} denied`, failed && `${failed} step${failed > 1 ? 's' : ''} failed`].filter(Boolean).join(' · '));
    setText(c.querySelector('.tstatus'), t.cutOff && state === 'stopped' ? 'Interrupted' : STATUS[state]);
    setText(c.querySelector('.ttime'), elapsed(t));
    const err = c.querySelector('.terr');
    setText(err, t.error ? tidy(t.error) : '');
    err.hidden = !t.error;
    renderSteps(c.querySelector('.tsteps'), t, isOpen);
    const more = c.querySelector('.tmore');
    more.hidden = !isOpen;
    if (!isOpen) return;
    setText(more.querySelector('.treq'), t.command ? t.prompt : tidy(t.prompt));
    const running = t.status === 'running';
    const notes = tidy(t.text);
    const result = running ? notes.split('\n\n').pop() : t.command ? t.result || '' : tidy(t.result) || notes; // output as it came
    more.querySelector('.tres').classList.toggle('out', !!t.command);
    setText(more.querySelector('.tres-h'), running ? 'Latest note' : t.command ? 'Output' : t.status === 'done' ? 'Final result' : 'Last output');
    setText(more.querySelector('.tres'), result);
    more.querySelector('.tres-h').hidden = more.querySelector('.tres').hidden = !result;
    setText(more.querySelector('.tnotes'), notes);
    more.querySelector('details').hidden = !notes || notes === result;
    const files = more.querySelector('.task-files');
    setText(files, t.files?.length ? 'Changed: ' + t.files.join(', ') : '');
    files.hidden = !t.files?.length;
    renderActions(c, t);
  }

  function render() {
    const tasks = sorted();
    win.setSub(`${tasks.filter((t) => t.status === 'running').length} running`);
    const ids = new Set(tasks.map((t) => t.id));
    for (const [id, c] of cards) if (!ids.has(id)) { c.remove(); cards.delete(id); }
    if (!tasks.length) {
      list.innerHTML = '<div class="empty" style="padding:16px">No tasks yet. Open Agents, pick an agent and give it a job, or type "Website: fix the menu" in ⌘K.</div>';
      return;
    }
    list.querySelector(':scope > .empty')?.remove();
    tasks.forEach((t, i) => {
      let c = cards.get(t.id);
      if (!c) cards.set(t.id, (c = makeCard(t)));
      if (list.children[i] !== c) list.insertBefore(c, list.children[i] || null); // moved only when the order changes
      update(c, t);
    });
  }
  const reveal = (id) => cards.get(id)?.scrollIntoView({ block: 'nearest' });

  const off = onClaude((type, t) => {
    if (type === 'tasks' || type === 'task-finished') render();
    else if (type === 'task' && cards.has(t.id)) update(cards.get(t.id), t);
  });
  const tick = setInterval(() => { for (const t of claude.tasks) if (t.status === 'running' && cards.has(t.id)) setText(cards.get(t.id).querySelector('.ttime'), elapsed(t)); }, 1000);
  render(); reveal(opts.taskId);
  return { reopenOpts: {}, getState: () => ({ open: [...open] }), setState: (s) => { open.clear(); (s.open || []).forEach((id) => open.add(id)); render(); }, onOpenAgain: (o) => { if (o.taskId) { open.add(o.taskId); render(); reveal(o.taskId); } }, unmount() { off(); clearInterval(tick); clearBtn.remove(); } };
}
