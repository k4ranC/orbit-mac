// Flight recorder: what every AI in Orbit did, when, and what it was asked, from flight.js in the main process.
import { bridge } from '../bridge.js';
import { ICONS } from '../icons.js';
import { el } from '../el.js';
import { btn } from './btn.js';
import { toggleFreeze } from '../freeze.js';

const STATUS = { running: 'Working', done: 'Done', failed: 'Failed', stopped: 'Stopped', cut: 'Cut off', allowed: 'Allowed', refused: 'Not allowed' };
const clock = (at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const dayName = (d) => {
  const today = new Date().toLocaleDateString('en-CA');
  return d === today ? 'Today' : new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
};
const lasted = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; };

export function FlightApp(body, { win, openApp }) {
  body.innerHTML = `<div class="flight">
    <div class="flight-bar"><select class="field" aria-label="Day"></select><select class="field" aria-label="Who"></select><input class="field" type="search" placeholder="Find" aria-label="Find in the record"></div>
    <div class="flight-list scroll"></div>
    <small class="flight-foot">Kept on this Mac for 14 days. Labels only: never the text of an email or a file.</small></div>`;
  const [days, whos] = body.querySelectorAll('select'), find = body.querySelector('input'), list = body.querySelector('.flight-list');
  const open = new Set();
  let D = null, gone = false, asked = 0, day = ''; // day: '' follows the newest
  btn(win.actions, ICONS.freeze, 'Freeze or thaw every AI (⌃⌥F)', toggleFreeze);

  async function load() {
    if (!bridge.flightRead) return note('The flight recorder lives in the Mac app. If this is the Mac, rebuild Orbit once: Settings → General → Rebuild.');
    const turn = ++asked, r = await bridge.flightRead(day).catch((e) => ({ error: e.message }));
    if (gone || turn !== asked) return;
    if (r.error) return note(/No handler/.test(r.error) ? 'Rebuild Orbit once to start the flight recorder: Settings → General → Rebuild.' : r.error);
    D = r;
    options(days, (r.days.length ? r.days : [r.day]).map((d) => [d, dayName(d)]), r.day);
    options(whos, [['', 'Everyone'], ...[...new Set(r.items.map((i) => i.who))].sort().map((w) => [w, w])], whos.value);
    draw();
  }
  function options(select, all, value) {
    select.replaceChildren(...all.map(([v, t]) => { const o = el('option', '', t); o.value = v; return o; }));
    select.value = all.some(([v]) => v === value) ? value : all[0][0];
  }
  const note = (text) => list.replaceChildren(el('div', 'board-empty', text));
  const words = (i) => [i.who, i.why, i.what, i.detail, ...(i.steps || []).flatMap((s) => [s.what, s.detail])].join(' ').toLowerCase();

  function draw() {
    const q = find.value.trim().toLowerCase();
    const show = D.items.filter((i) => (!whos.value || i.who === whos.value) && (!q || words(i).includes(q)));
    if (!show.length) return note(D.items.length ? 'Nothing matches.' : 'Nothing recorded yet. Ask Claude, Lyra or Atlas for something and it shows up here.');
    const top = list.scrollTop, on = list.contains(document.activeElement) ? document.activeElement.dataset.id : '';
    list.replaceChildren(...show.slice(0, 400).map(row));
    if (show.length > 400) list.append(el('small', 'flight-more', `The newest 400 of ${show.length} are shown. Use Find for older ones.`));
    list.scrollTop = top;
    if (on) list.querySelector(`[data-id="${CSS.escape(on)}"]`)?.focus();
  }
  function row(i) {
    const steps = i.steps || [], box = el('article', `flight-row ${i.status}`);
    const head = el(steps.length ? 'button' : 'div', 'flight-head');
    const main = el('span', 'flight-main');
    main.append(el('b', '', i.run ? i.why || 'Carried on by itself' : i.what));
    const under = [i.who, i.run ? '' : i.detail, steps.length ? `${steps.length} step${steps.length === 1 ? '' : 's'}` : '', i.took > 999 ? lasted(i.took) : '', i.error].filter(Boolean).join(' · ');
    main.append(el('small', '', under));
    head.append(el('time', '', clock(i.at)), main, el('span', 'flight-status', STATUS[i.status] || ''));
    box.append(head);
    if (steps.length) {
      const ul = el('ul');
      ul.append(...steps.map((s) => { const li = el('li', s.status === 'failed' ? 'failed' : ''); li.append(el('time', '', clock(s.at)), el('span', '', s.detail ? `${s.what}: ${s.detail}` : s.what)); if (s.status === 'failed') li.append(el('small', '', 'Failed')); return li; }));
      const set = () => { ul.hidden = !open.has(i.id); head.setAttribute('aria-expanded', !ul.hidden); };
      head.dataset.id = i.id;
      head.onclick = () => { open.has(i.id) ? open.delete(i.id) : open.add(i.id); set(); };
      set();
      box.append(ul);
    }
    // the one thing here that can be put back: a change to Orbit's own code
    if (i.self && i.status === 'done') { const b = el('button', 'btn flight-undo', 'Undo it in Tasks'); b.onclick = () => openApp('tasks', { reuse: true }); box.append(b); }
    return box;
  }
  days.onchange = () => { day = days.selectedIndex === 0 ? '' : days.value; load(); };
  whos.onchange = find.oninput = () => D && draw();
  watchers.add(load);
  bridge.onFlight && !watching && (watching = true, bridge.onFlight(() => watchers.forEach((f) => f())));
  load();
  return { onFocus: () => find.focus({ preventScroll: true }), unmount() { gone = true; watchers.delete(load); } };
}
const watchers = new Set(); // the open panels; the bridge's listener is added once
let watching = false;
