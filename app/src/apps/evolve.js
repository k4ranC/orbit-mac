// Evolve: what Orbit thinks it should become or have access to, and why. It suggests; the user decides each one. The
// working out is in assist/evolve.js. Build it starts an ordinary change to Orbit, shown in Tasks, with Undo there.
import { bridge } from '../bridge.js';
import { ICONS } from '../icons.js';
import { el } from '../el.js';
import { btn } from './btn.js';
import { claude, onClaude } from '../claude.js';

const KIND = { add: 'New', access: 'Access', remove: 'Take out' };
const buildText = (i) => `${i.what}\n\n(Orbit's own suggestion "${i.title}", which the user pressed Build it on.${i.access ? ` It said it would need: ${i.access}. Add the place where the user allows or signs in to that; never take or switch on access yourself.` : ''} Don't loosen any approval.)`;

export function EvolveApp(body, { win, toast, openApp, selfEdit, askClaude }) {
  body.innerHTML = `<div class="evo"><div class="evo-top"><p>What Orbit thinks it should become, from what fell short lately. Nothing is built or allowed until you say so.</p><button class="btn primary">Think of some now</button></div>
    <div class="evo-list scroll" aria-live="polite"></div>
    <label class="evo-foot"><button class="toggle" role="switch"></button><small>Think once a week by itself: one short Claude run, at most three ideas</small></label></div>`;
  const list = body.querySelector('.evo-list'), go = body.querySelector('.btn.primary'), weekly = body.querySelector('.toggle');
  let V = null, gone = false, timer = 0, thinking = false;
  const run = async (name, args) => {
    if (!bridge.assistRun) throw new Error('Evolve lives in the Mac app.');
    const r = await bridge.assistRun(name, args || {});
    if (r.error) throw new Error(/Unknown tool/.test(r.error) ? 'Rebuild Orbit once to start Evolve: Settings → General → Rebuild.' : r.error);
    return r.result;
  };
  const note = (text) => list.replaceChildren(el('div', 'board-empty', text));

  async function load() {
    clearTimeout(timer);
    try {
      const v = JSON.parse(await run('evolve_view')); // (tools answer in text)
      if (gone) return;
      V = v; draw();
      if (V.thinking) timer = setTimeout(load, 3000);
    } catch (e) { if (!gone) { V = null; go.disabled = true; note(e.message); } }
  }
  const answer = async (i, a, task) => { try { await run('answer_upgrade', { which: i.id, answer: a, ...(task ? { task } : {}) }); } catch (e) { toast(e.message, 'Evolve', 6000); } load(); };

  function draw() {
    const busy = thinking || V.thinking;
    go.disabled = busy; go.textContent = busy ? 'Thinking…' : 'Think of some now';
    weekly.classList.toggle('on', V.weekly); weekly.setAttribute('aria-checked', V.weekly);
    const kids = [...V.ideas.map(card), ...V.building.map(building)];
    if (!kids.length) kids.push(el('div', 'board-empty', busy ? 'Claude is looking at what fell short. This takes about a minute.' : 'No suggestions waiting.'));
    kids.push(...fold('What fell short lately', short()), ...fold('Answered', V.past.map((i) => {
      const li = el('li', '', i.title), b = el('button', 'btn', 'Bring back');
      li.append(el('small', '', { built: 'Built', later: 'Not now', never: 'Never' }[i.status]));
      if (i.status !== 'built') { b.onclick = () => answer(i, 'new'); li.append(b); }
      return li;
    })));
    const open = [...list.querySelectorAll('details[open] summary')].map((s) => s.textContent), top = list.scrollTop;
    list.replaceChildren(...kids);
    for (const d of list.querySelectorAll('details')) d.open = open.includes(d.querySelector('summary').textContent);
    list.scrollTop = top;
  }
  function short() {
    const e = V.evidence, times = (n) => (n > 1 ? `${n} times` : 'once');
    const row = (what, small) => { const li = el('li', '', what); li.append(el('small', '', small)); return li; };
    return [...e.could_not_do.map((g) => row(g.what, `couldn't do, ${times(g.times)}`)), ...e.failed.map((g) => row(g.what, `failed ${times(g.times)}`)),
      ...e.not_allowed.map((g) => row(g.what, `you said no ${times(g.times)}`)), ...e.not_opened_for_two_weeks.map((p) => row(p, 'not opened for two weeks'))];
  }
  function fold(title, rows) {
    if (!rows.length) return [];
    const d = el('details', 'evo-fold'), ul = el('ul'); ul.append(...rows); d.append(el('summary', '', title), ul);
    return [d];
  }
  function card(i) {
    const c = el('article', 'evo-card'), h = el('h3', '', i.title), dl = el('dl'), acts = el('div', 'evo-acts');
    h.append(el('small', '', KIND[i.kind] || KIND.add));
    for (const [k, v] of [['Why', i.why], ['Needs', i.access || 'No new access'], ['Cost', i.cost], ['Risk', i.risk]]) if (v) dl.append(el('dt', '', k), el('dd', '', v));
    const b = (text, cls, f) => { const x = el('button', cls, text); x.onclick = () => { acts.querySelectorAll('button').forEach((y) => { y.disabled = true; }); f(); }; return x; };
    acts.append(i.kind === 'access'
      ? b('Set it up with Claude', 'btn primary', () => { askClaude(`Help me set this up, one step at a time. It's Orbit's own suggestion "${i.title}": ${i.what}${i.access ? ` It needs: ${i.access}` : ''} I do the signing in and allowing myself.`); answer(i, 'building'); })
      : b('Build it', 'btn primary', async () => { const t = await selfEdit(buildText(i)); if (t) answer(i, 'building', t.id); else draw(); }),
    b('Not now', 'btn', () => answer(i, 'later')), b('Never', 'btn', () => answer(i, 'never')));
    c.append(h, el('p', '', i.what), dl, acts);
    return c;
  }
  function building(i) {
    const t = i.task && claude.tasks.find((x) => x.id === i.task), c = el('article', 'evo-card evo-on'), acts = el('div', 'evo-acts');
    const b = (text, f) => { const x = el('button', 'btn', text); x.onclick = f; acts.append(x); };
    if (t) b('Open in Tasks', () => openApp('tasks', { reuse: true, taskId: t.id }));
    if (t?.status !== 'running') { b('It works', () => answer(i, 'built')); b('Put it back in the list', () => answer(i, 'new')); }
    c.append(el('h3', '', i.title), el('p', '', !t ? 'Being set up.' : t.status === 'running' ? (t.waiting ? 'Waiting for another change to finish.' : 'Claude is building it.') : t.status === 'done' ? 'Built. Try it, and undo it in Tasks if you don\'t like it.' : 'It stopped before it was finished.'), acts);
    return c;
  }
  go.onclick = async () => {
    thinking = true; if (V) draw();
    try { const t = JSON.parse(await run('evolve_think')); if (!t.length) toast('Nothing new worth suggesting right now.', 'Evolve', 5000); } catch (e) { toast(e.message, 'Evolve', 7000); }
    thinking = false; if (!gone) load();
  };
  weekly.onclick = async () => { await bridge.assistPrefs?.({ evolve: !V?.weekly }); load(); };
  btn(win.actions, ICONS.refresh, 'Refresh', load);
  const off = onClaude((type) => { if (type === 'task' && V?.building.length) draw(); });
  load();
  return { onFocus: load, unmount() { gone = true; clearTimeout(timer); off(); } };
}
