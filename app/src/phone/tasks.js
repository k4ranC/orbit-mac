// Tasks: what the agents are doing on the Mac, how far each has got, and giving them something new.
import { h, icon, page, nav, card, btn, act, fail, form, none } from './ui.js';
import { get, watch } from './net.js';
import { ago, span } from './format.js';
import { row, list } from './today.js';
import { renderRich } from './rich.js';

const WORDS = { running: 'Running', done: 'Done', error: 'Failed', stopped: 'Stopped' };
const word = (t) => (t.waiting ? 'Waiting' : t.cutOff ? 'Interrupted' : WORDS[t.status] || t.status);
const took = (t) => (t.startedAt ? span((t.endedAt || Date.now()) - t.startedAt) : '');
const colour = (c) => h('i', { class: 'p-colour', css: { '--c': /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#6fe7ff' } });

async function startTask() {
  let agents;
  try { agents = (await get('chats')).groups.flatMap((g) => g.agents.map((a) => [a.name, `${a.name} (${g.name})`])); } catch (e) { return fail(e); }
  if (!agents.length) return;
  form('New task', [
    { key: 'agent', label: 'Who does it', options: agents, value: agents[0][0] },
    { key: 'task', label: 'What to do', type: 'area', rows: 6, need: true, caps: 'sentences', placeholder: 'It works on your Mac and shows up here' },
    { key: 'large', label: 'Size', options: [['', 'Normal'], ['true', 'Large: takes longer, uses the strongest model']], value: '' },
  ], 'Start on the Mac', async (v) => {
    const r = await act('start_task', v);
    if (!r) return false;
    setTimeout(() => openTask(r.id, v.agent), 330);
    return true;
  });
}

export function tasksPage() {
  const p = page({ title: 'Tasks', big: true, back: false, actions: [h('button', { class: 'p-ib accent', type: 'button', 'aria-label': 'New task', onclick: startTask }, icon('plus'))], refresh: () => p.load(() => get('tasks'), draw) });
  const one = (t) => row({
    lead: colour(t.color), title: t.prompt, sub: [t.agent, t.step || t.error].filter(Boolean).join(' · '),
    end: h('span', {}, h('span', { class: `p-state ${t.status}` }, word(t)), h('br'), t.status === 'running' ? took(t) : ago(t.endedAt || t.startedAt)), onclick: () => openTask(t.id, t.agent),
  });
  function draw(all) {
    const on = all.filter((t) => t.status === 'running'), rest = all.filter((t) => t.status !== 'running');
    p.title('Tasks', on.length ? `${on.length} running on your Mac` : '');
    if (!all.length) return p.set(none('No tasks yet. Give one of your agents something to do and follow it here.', btn('New task', startTask, 'main')));
    p.set(on.length > 0 && card('Running', list(on.map(one))), rest.length > 0 && card('Finished', list(rest.map(one))));
  }
  p.on = (type) => { if (type === 'tasks') p.refresh(); };
  return p;
}

export function openTask(id, agent) {
  const p = page({ title: agent || 'Task', refresh: () => p.load(() => get('task', { id }), draw) });
  let allSteps = false;
  function draw(t) {
    p.title(t.agent, [word(t), took(t), t.model].filter(Boolean).join(' · '));
    const steps = allSteps ? t.steps : t.steps.slice(-6), words = t.result || t.text;
    const says = words && h('div', { class: 'msg md bot' });
    if (says) renderRich(says, words, { done: t.status !== 'running', paths: false });
    const act2 = (op, say) => async () => { if (await act(op, { id }, { say })) p.refresh(); };
    p.set(
      card('Asked for', h('p', { class: 'p-text' }, t.prompt)),
      (t.status === 'running' || t.cutOff) && h('div', { class: 'p-row-btns' }, t.status === 'running' ? btn('Cancel this task', act2('cancel_task', 'Cancelled')) : btn('Carry on', act2('resume_task', 'Carrying on'), 'main')),
      t.steps.length > 0 && card(t.status === 'running' ? 'What it is doing' : 'What it did', h('div', { class: 'p-steps' }, steps.map((s) => h('div', { class: s.status || '' }, h('i'), h('span', {}, s.step, s.why && h('small', {}, s.why))))),
        t.steps.length > 6 && btn(allSteps ? 'Show the last few' : `Show all ${t.steps.length}`, () => { allSteps = !allSteps; draw(t); }, 'small')),
      t.error && card('What went wrong', h('p', { class: 'p-err p-text' }, t.error)),
      says && card(t.status === 'running' ? 'So far' : 'Result', says),
    );
  }
  p.show = () => watch({ task: id });
  p.hide = () => watch({});
  p.on = (type, d) => { if ((type === 'task' && d.id === id) || type === 'tasks') p.refresh(); };
  return nav.push(p);
}
