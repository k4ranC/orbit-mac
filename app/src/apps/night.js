// Night shift: the next day's study pack, written by Claude overnight from the revision plan (assist/night.js). Each
// topic opens to its idea, steps, worked example and slips. The questions are kept for saying out loud with Lyra or Atlas.
import { bridge } from '../bridge.js';
import { ICONS } from '../icons.js';
import { el } from '../el.js';
import { btn } from './btn.js';
import { talkAbout } from '../lyra.js';
import { live } from '../personas.js';
import { userName } from '../store.js';

const clock = (at) => new Date(at).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });

export function NightApp(body, { win, toast }) {
  body.innerHTML = `<div class="nite"><div class="evo-top"><p></p><button class="btn primary">Make it now</button></div>
    <div class="nite-list scroll" aria-live="polite"></div>
    <div class="evo-foot"><button class="toggle" role="switch" aria-label="Make it every night"></button><small>Every night, while Orbit is open</small>
      <span class="nite-files"><button class="toggle" role="switch" aria-label="Read my module files"></button><small></small></span></div></div>`;
  const list = body.querySelector('.nite-list'), head = body.querySelector('.evo-top p'), go = body.querySelector('.btn.primary'), [on, files] = body.querySelectorAll('.toggle'), said = body.querySelector('.nite-files small');
  const open = new Set();
  let V = null, gone = false, timer = 0, making = false;
  const run = async (name) => {
    if (!bridge.assistRun) throw new Error('Night shift lives in the Mac app.');
    const r = await bridge.assistRun(name, {});
    if (r.error) throw new Error(/Unknown tool/.test(r.error) ? 'Rebuild Orbit once to start Night shift: Settings → General → Rebuild.' : r.error);
    return JSON.parse(r.result); // (tools answer in text)
  };
  async function load() {
    clearTimeout(timer);
    try {
      const v = await run('night_view');
      if (gone) return;
      V = v; draw();
      if (V.working) timer = setTimeout(load, 4000);
    } catch (e) { if (!gone) { V = null; go.disabled = true; list.replaceChildren(el('div', 'board-empty', e.message)); } }
  }
  function draw() {
    const busy = making || V.working, left = V.topics.filter((t) => !t.pack).length;
    go.hidden = !V.topics.length || (!left && !busy); go.disabled = busy; go.textContent = busy ? 'Writing…' : 'Make it now';
    head.textContent = `For ${new Date(V.day + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}. ${busy ? 'Claude is writing it. This takes a few minutes.' : V.error && left ? `Some of it couldn't be written: ${V.error}` : 'Written by Claude, so check a number before you rely on it.'}`;
    on.classList.toggle('on', V.on); on.setAttribute('aria-checked', V.on);
    files.classList.toggle('on', V.files); files.setAttribute('aria-checked', V.files);
    said.textContent = V.no_files.length ? `No files it can read in Desktop/${V.no_files.join(' or Desktop/')}` : 'Reads the day\'s module folders on your Desktop, never graded coursework';
    const top = list.scrollTop;
    list.replaceChildren(...(V.topics.length ? V.topics.map(row) : [el('div', 'board-empty', V.plan ? 'Nothing is planned for that day.' : 'There is no revision plan yet. Ask Claude or Lyra to make one, with your exams and topics.')]));
    list.scrollTop = top;
  }
  function row(t) {
    const d = el('details', `nite-topic${t.pack ? '' : ' none'}`), s = el('summary', '', t.topic);
    s.append(el('small', '', t.pack ? t.module : `${t.module} · not written yet`)); d.append(s);
    if (!t.pack) { s.onclick = (e) => e.preventDefault(); return d; }
    const p = t.pack, part = (title, ...kids) => { const x = el('section'); x.append(el('h4', '', title), ...kids); d.append(x); };
    const lines = (tag, l) => { const x = el(tag); x.append(...l.map((i) => el('li', '', i))); return x; };
    part('The idea', el('p', '', p.idea));
    if (p.steps.length) part('How to do it', lines('ol', p.steps));
    if (p.example.question) {
      const w = el('details', 'nite-work'); w.append(el('summary', '', 'Show the working'), lines('ol', p.example.working), el('p', 'nite-answer', p.example.answer));
      part('Try this', el('p', '', p.example.question), w);
    }
    if (p.slips.length) part('Easy to slip on', lines('ul', p.slips));
    const b = el('button', 'btn primary', `Learn it with ${live().name}`);
    b.onclick = () => talkAbout(`${userName()} pressed "Learn it" on "${t.topic}" (${t.module}) in Night shift. Call study_pack with that topic and revision_today for the rules, then teach it in small steps, starting with one sentence on what it is for. Finish with the pack's questions, one at a time. Log it with revision_log when it is done.`);
    d.append(b, el('small', 'nite-from', `${p.from ? `From: ${p.from}. ` : ''}Written ${clock(p.at)}.`));
    d.open = open.has(t.id);
    d.ontoggle = () => (d.open ? open.add(t.id) : open.delete(t.id));
    return d;
  }
  go.onclick = async () => {
    making = true; draw();
    try { await run('night_make'); } catch (e) { toast(e.message, 'Night shift', 7000); }
    making = false; if (!gone) load();
  };
  const set = async (patch) => { await bridge.assistPrefs?.(patch); load(); };
  on.onclick = () => V && set({ night: !V.on });
  files.onclick = () => V && set({ nightFiles: !V.files });
  btn(win.actions, ICONS.refresh, 'Refresh', load);
  load();
  return { onFocus: load, unmount() { gone = true; clearTimeout(timer); } };
}
