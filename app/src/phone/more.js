// More: everything that doesn't need a tab of its own.
import { h, icon, page, nav, card, btn, act, sheet, form, menu, toast, fail, none } from './ui.js';
import { get, signOut } from './net.js';
import { parse, dayKey, addDays, dayName, dateLine, ago, span } from './format.js';
import { add, row, list, tickRow, eventRow, deadlineRow, reminderRow, ticking, meter, weatherCard } from './today.js';
import { photo } from './chat.js';

const done = async (p) => { const r = await p; if (r != null) nav.top()?.refresh?.(); return r != null; };
const plus = (label, f) => h('button', { class: 'p-ib accent', type: 'button', 'aria-label': label, onclick: f }, icon('plus'));
// a page that reads one thing and draws it
function simple(title, op, args, draw, actions = []) {
  const p = page({ title, actions, refresh: () => p.load(() => get(op, args), (d) => draw(d, p)) });
  return p;
}
const cap = (s) => String(s || '').replace(/^./, (c) => c.toUpperCase());

// ---------------------------------------------------------------- calendar
function calendarPage() {
  let day = new Date();
  const p = page({ title: 'Calendar', actions: [plus('New event', () => add.event(dayKey(day)))], refresh: () => p.load(() => get('calendar', { start: `${dayKey(day)}T00:00`, end: `${dayKey(day)}T23:59` }), draw) });
  const box = h('div', { class: 'p-body' });
  function strip() {
    const mon = addDays(day, -((day.getDay() + 6) % 7)), today = dayKey(new Date());
    return h('div', { class: 'p-week' }, [0, 1, 2, 3, 4, 5, 6].map((i) => { const d = addDays(mon, i), k = dayKey(d); return h('button', { type: 'button', class: `${k === dayKey(day) ? 'on' : ''}${k === today ? ' now' : ''}`, 'aria-label': dateLine(d), onclick: () => go(d) }, 'MTWTFSS'[i], h('b', {}, String(d.getDate()))); }));
  }
  const step = (n, name, ic) => h('button', { class: 'p-ib', type: 'button', 'aria-label': name, onclick: () => go(addDays(day, n)) }, icon(ic));
  const top = () => h('div', {}, h('div', { class: 'p-hero' }, step(-7, 'The week before', 'left'), h('button', { class: 'p-chip', type: 'button', onclick: () => go(new Date()) }, dateLine(day)), step(7, 'The week after', 'right')), strip());
  function go(d) { day = d; p.set(top(), box); box.replaceChildren(h('div', { class: 'p-wait' }, h('i'))); p.refresh(); }
  function draw(d) {
    box.replaceChildren(...[d.warning && h('p', { class: 'p-warn' }, d.warning), d.events.length ? card(dayName(day), list(d.events.map(eventRow))) : none('Nothing on this day.')].filter(Boolean));
    if (!box.isConnected) p.set(top(), box);
  }
  p.set(top(), box); box.append(h('div', { class: 'p-wait' }, h('i')));
  return p;
}

// ---------------------------------------------------------------- deadlines, reminders, notes
const deadlinesPage = () => simple('Deadlines', 'deadlines', { days: 365 }, (d, p) => p.set(d.length ? card('', list(d.map(deadlineRow))) : none('No deadlines.', btn('Add one', add.deadline, 'main'))), [plus('New deadline', add.deadline)]);

function remindersPage() {
  const p = page({ title: 'Reminders and timers', actions: [plus('Add', async () => { const w = await menu('Add', [{ value: 'timer', label: 'Timer', icon: 'timer' }, { value: 'reminder', label: 'Reminder', icon: 'bell' }, { value: 'alarm', label: 'Alarm', icon: 'bell' }, { value: 'apple', label: 'Apple Reminder', sub: 'In the Reminders app on all your devices', icon: 'check' }]); if (w === 'apple') apple(); else if (w) add[w](); })], refresh: () => p.load(() => get('reminders'), draw) });
  const box = h('div', { class: 'p-body' });
  const apple = () => form('Apple Reminder', [{ key: 'title', label: 'To do', need: true, caps: 'sentences' }, { key: 'due', label: 'Due (optional)', type: 'datetime-local' }], 'Add', async (v) => { const ok = (await act('add_apple_reminder', v, { say: 'Added' })) != null; if (ok) readApple(); return ok; });
  const readApple = async () => {
    try { const l = await get('apple_reminders'); box.replaceChildren(card('Apple Reminders', l.length ? list(l.slice(0, 60).map((r) => tickRow({ title: r.title, sub: [r.list, r.due ? (parse(r.due) ? dayName(parse(r.due)) : r.due) : ''].filter(Boolean).join(' · '), tick: async (on) => { const x = on ? await act('complete_apple_reminder', { which: r.id }) : null; if (x != null) setTimeout(readApple, 500); return x; } }))) : h('p', { class: 'p-small' }, 'Nothing open.'))); } catch (e) { box.replaceChildren(card('Apple Reminders', h('p', { class: 'p-small' }, e.message), btn('Try again', readApple, 'small'))); }
  };
  ticking(p);
  function draw(d) { p.set(d.items.length ? card('Set in Orbit', list(d.items.map(reminderRow))) : card('Set in Orbit', h('p', { class: 'p-small' }, 'No reminders, timers or alarms.')), box); }
  box.append(btn('Show Apple Reminders', readApple, 'wide')); // these are read through the Reminders app on the Mac, so only when asked
  return p;
}

function notesPage() {
  let q = '';
  const p = page({ title: 'Notes', actions: [plus('New note', add.note)], refresh: () => p.load(() => get('notes', { query: q }), draw) });
  const box = h('div', { class: 'p-body' }), s = h('input', { class: 'p-field', type: 'search', placeholder: 'Search notes', 'aria-label': 'Search notes' });
  let t = null;
  s.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { q = s.value.trim(); p.refresh(); }, 300); });
  const open = (n) => sheet(n.module, (close) => [h('p', { class: 'p-text' }, n.text), btn('Delete…', async () => { if (await done(act('delete_note', { id: n.id }, { say: true }))) close(); }, 'wide')]);
  p.set(s, box);
  function draw(l) { box.replaceChildren(l.length ? card('', list(l.map((n) => row({ title: n.text.slice(0, 200), sub: n.module, onclick: () => open(n) })))) : none(q ? 'No notes match that.' : 'No notes yet.')); }
  return p;
}

// emails approved to go later (the Mac sends them): read one, or cancel it
const MAIL_STATE = { scheduled: 'Waiting', sending: 'Sending', sent: 'Sent', missed: 'Missed, not sent', failed: 'Failed', unknown: 'May not have sent', cancelled: 'Cancelled' };
function scheduledPage() {
  const p = simple('Scheduled mail', 'scheduled_mail', {}, draw);
  const open = (m) => sheet(m.subject || '(no subject)', (close) => [
    h('p', { class: 'p-small p-text' }, `${MAIL_STATE[m.status] || m.status} · ${m.send_when}\nFrom ${m.from_name ? `${m.from_name} <${m.from}>` : m.from}\nTo ${m.to}${m.cc ? `\nCc ${m.cc}` : ''}${m.error ? `\n${m.error}` : ''}`),
    h('p', { class: 'p-text' }, m.body),
    ['scheduled', 'missed'].includes(m.status) && btn('Cancel this email…', async () => { if (await done(act('cancel_scheduled', { id: m.id }, { say: true }))) close(); }, 'wide'),
  ]);
  function draw(l) { p.set(l.length ? card('', list(l.map((m) => row({ title: m.subject || '(no subject)', sub: `${m.to} · ${m.send_when}`, end: MAIL_STATE[m.status] || m.status, onclick: () => open(m) })))) : none('No emails waiting to be sent. Ask Claude to send one later.')); }
  return p;
}

// ---------------------------------------------------------------- study
function studyPage() {
  const p = page({ title: 'Study', refresh: () => p.load(() => get('study'), draw) });
  let t = null, seen = '';
  p.show = () => { clearInterval(t); t = setInterval(() => !document.hidden && p.refresh(), 30000); };
  p.hide = () => clearInterval(t);
  function draw({ status: s, week: w }) {
    const key = JSON.stringify([s, w]);
    if (key === seen) return; // a module being typed isn't wiped
    seen = key;
    const module = h('input', { class: 'p-field', placeholder: 'What are you studying?', 'aria-label': 'Module', autocapitalize: 'words', value: Object.entries(w.by_module).sort((a, b) => b[1] - a[1])[0]?.[0] || '' });
    let plan = [0, 0, 1]; // no timer unless one is picked
    const plans = h('div', { class: 'p-row-btns' });
    const drawPlans = () => plans.replaceChildren(...[[0, 0, 1], [25, 5, 1], [25, 5, 4], [50, 10, 2], [90, 15, 1]].map((x) => h('button', { type: 'button', class: `p-chip${String(x) === String(plan) ? ' on' : ''}`, onclick: () => { plan = x; drawPlans(); } }, !x[0] ? 'No timer' : x[2] > 1 ? `${x[2]} × ${x[0]} min` : `${x[0]} min`)));
    drawPlans();
    const days = [6, 5, 4, 3, 2, 1, 0].map((n) => addDays(new Date(), -n)), most = Math.max(30, ...days.map((d) => w.by_day[dayKey(d)] || 0));
    p.set(
      s.active && s.timer === false ? card(s.module, h('div', { class: 'p-hero' }, h('b', {}, span(s.focus_minutes_so_far * 60e3)), h('span', { class: 'p-end' }, 'so far', h('br'), `since ${s.started}`)), btn('Stop and log it', () => done(act('stop_study', {}, { say: 'Logged' })), 'wide'))
        : s.active ? card(s.module, h('div', { class: 'p-hero' }, h('b', {}, `${s.minutes_left} min`), h('span', { class: 'p-end' }, 'left', h('br'), `ends ${s.ends}`)), meter(s.focus_minutes_so_far, s.focus_minutes_so_far + s.minutes_left), btn('Stop and log it', () => done(act('stop_study', {}, { say: 'Logged' })), 'wide'))
        : card('Start a session', module, plans, btn('Start', async () => { await done(act('start_study', { module: module.value.trim() || 'General study', ...(plan[0] ? { minutes: plan[0], break_minutes: plan[1], blocks: plan[2] } : {}) }, { say: 'Started' })); }, 'main wide')),
      card(h('span', {}, 'This week'), h('div', { class: 'p-hero' }, h('b', {}, span(w.total_minutes * 60e3)), h('span', { class: 'p-end' }, `${span(s.today_minutes * 60e3)} today`)),
        h('div', { class: 'p-bars' }, days.map((d) => { const m = w.by_day[dayKey(d)] || 0; return h('div', { role: 'img', 'aria-label': `${dayName(d)}: ${m} minutes` }, m ? String(m) : '', h('i', { css: { '--h': `${Math.round((m / most) * 70)}px` } }), 'SMTWTFS'[d.getDay()]); }))),
      Object.keys(w.by_module).length > 0 && card('By module', list(Object.entries(w.by_module).sort((a, b) => b[1] - a[1]).map(([m, n]) => row({ title: m, end: span(n * 60e3) })))),
    );
  }
  return p;
}

// ---------------------------------------------------------------- planner, ventures, people
const KINDS = { goal: 'Goals', topic: 'Topics to revise', idea: 'Ideas', project: 'Projects', trip: 'Trips', grade: 'Grades' };
function plannerPage() {
  const addPlan = () => form('Add to the planner', [
    { key: 'kind', label: 'Kind', options: [['goal', 'Goal'], ['topic', 'Topic to revise'], ['idea', 'Idea'], ['project', 'Project'], ['trip', 'Trip'], ['grade', 'Grade']], value: 'goal' }, { key: 'title', label: 'Title', need: true, caps: 'sentences' }, { key: 'module', label: 'Module (optional)' },
    { key: 'value', label: 'Progress %, confidence 1–5, or mark (optional)', type: 'number', mode: 'decimal', step: 'any' }, { key: 'weight', label: 'A grade’s weight, % (optional)', type: 'number', mode: 'decimal', step: 'any' }, { key: 'date', label: 'Date (optional)', type: 'date' }, { key: 'note', label: 'Note (optional)', type: 'area', rows: 3 },
  ], 'Add', (v) => done(act('add_plan', v, { say: 'Added' })));
  const value = (x) => (x.value == null || x.value === '' ? '' : x.kind === 'topic' ? `${x.value}/5` : `${x.value}%`);
  const edit = (x) => sheet(x.title, (close) => {
    const val = h('input', { class: 'p-field', type: 'number', inputmode: 'decimal', step: 'any', value: x.value ?? '', 'aria-label': 'Value', placeholder: x.kind === 'topic' ? 'Confidence, 1 to 5' : '%' }), note = h('textarea', { class: 'p-field', rows: '4', value: x.note || '', 'aria-label': 'Note', placeholder: 'Note' });
    return [h('p', { class: 'p-small' }, [KINDS[x.kind], x.module, x.date].filter(Boolean).join(' · ')), val, note,
      btn('Save', async () => { if (await done(act('update_plan', { ref: x.id, value: val.value, note: note.value }, { say: 'Saved' }))) close(); }, 'main wide'), btn('Delete…', async () => { if (await done(act('remove_plan', { ref: x.id }, { say: 'Deleted' }))) close(); }, 'wide')];
  });
  return simple('Planner', 'planner', {}, (d, p) => p.set(
    d.grades?.modules?.length > 0 && card(h('span', {}, 'Averages'), d.grades.overall != null && h('div', { class: 'p-hero' }, h('b', {}, `${d.grades.overall}%`), h('span', { class: 'p-end' }, 'overall')), list(d.grades.modules.map((m) => row({ title: m.module, sub: `${m.marked_weight}% marked`, end: m.average == null ? '' : `${m.average}%` })))),
    ...Object.entries(KINDS).map(([k, name]) => { const l = d.items.filter((x) => x.kind === k); return l.length > 0 && card(name, list(l.map((x) => tickRow({ title: x.title, sub: [x.module, x.date, x.note !== x.title && x.note].filter(Boolean).join(' · '), end: value(x), on: x.done, tick: (on) => act('update_plan', { ref: x.id, done: on }), open: () => edit(x) })))); }),
    !d.items.length && none('The planner is empty.', btn('Add something', addPlan, 'main')),
  ), [plus('Add', addPlan)]);
}

const STATUS = ['idea', 'building', 'testing', 'live', 'paused', 'stopped'], STAGES = ['spec', 'build', 'preview', 'test', 'publish'];
function venturesPage() {
  const fresh = () => form('New venture', [{ key: 'name', label: 'Name', need: true, caps: 'words' }, { key: 'summary', label: 'What is it?', type: 'area', rows: 3, caps: 'sentences' }, { key: 'next_action', label: 'Next action', caps: 'sentences' }], 'Add', (v) => done(act('add_venture', v, { say: 'Added' })));
  const edit = (v) => form(v.name, [{ key: 'status', label: 'Status', options: STATUS.map((s) => [s, cap(s)]), value: v.status }, { key: 'stage', label: 'Stage', options: STAGES.map((s) => [s, cap(s)]), value: v.stage }, { key: 'next_action', label: 'Next action', type: 'area', rows: 3, value: v.next_action, caps: 'sentences' }], 'Save', (x) => done(act('update_venture', { ref: v.id, ...x }, { say: 'Saved' })));
  return simple('Ventures', 'ventures', {}, (d, p) => p.set(d.length ? d.map((v) => card(h('span', {}, `${cap(v.status)} · ${cap(v.stage)}`), h('b', {}, v.name), v.summary && h('p', { class: 'p-small' }, v.summary), v.next_action && h('p', {}, `Next: ${v.next_action}`),
    v.metrics && Object.values(v.metrics).some(Boolean) && h('p', { class: 'p-small' }, `${v.metrics.asked} asked, ${v.metrics.tried} tried, ${v.metrics.trial} on trial, ${v.metrics.would_pay} would pay`),
    h('div', { class: 'p-row-btns' }, btn('Update', () => edit(v), 'small'), /^https?:\/\//.test(v.url || '') && h('a', { class: 'p-chip', href: v.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open')))) : none('No ventures yet.', btn('Add one', fresh, 'main'))), [plus('New venture', fresh)]);
}
const peoplePage = () => simple('Follow-ups', 'follow_ups', {}, (d, p) => p.set(d.length ? card('', list(d.map((f) => tickRow({ title: f.text, sub: f.name, end: f.due ? dayName(parse(f.due)) : '', tick: (on) => (on ? act('follow_up_done', { which: f.id }) : Promise.resolve(null)) })))) : none('You owe nobody a reply.')));

// ---------------------------------------------------------------- Board
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, props, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(props)) e.setAttribute(k, v); e.append(...kids); return e; };
function route(line) {
  if (!(line?.length > 1)) return null;
  const k = Math.cos((line[0][0] * Math.PI) / 180), xs = line.map((q) => q[1] * k), ys = line.map((q) => -q[0]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), s = Math.min(296 / (Math.max(...xs) - x0 || 1e-6), 126 / (Math.max(...ys) - y0 || 1e-6));
  const at = xs.map((x, i) => [12 + (x - x0) * s, 12 + (ys[i] - y0) * s].map((n) => n.toFixed(1)));
  return svg('svg', { viewBox: '0 0 320 150', class: 'p-route' }, svg('path', { d: `M${at.map((q) => q.join(',')).join('L')}` }), svg('circle', { cx: at[0][0], cy: at[0][1], r: 4 }), svg('circle', { cx: at.at(-1)[0], cy: at.at(-1)[1], r: 5 }));
}
// what a card's buttons may do from here, and what each calls the thing it is given
const DOES = { habit_done: 'name', follow_up_done: 'which', complete_deadline: 'which', cancel_reminder: 'which', mark_mail_read: 'id', archive_mail: 'id', log_contact: 'name' };
// the triage card's own Delete (not one a card can name for a button of its own)
const OWN = { delete_mail: 'id' };
const press = async (b, op, arg, label) => { if ((await act(op, { [DOES[op] || OWN[op]]: arg })) != null) { const s = h('span', { class: 'p-small' }, label); b.replaceWith(s); } };
function boardCard(c) {
  const kids = [h('div', { class: 'p-hero' }, h('div', {}, c.kicker && h('p', { class: 'p-small' }, c.kicker), h('strong', {}, c.title || ''), c.subtitle && h('p', { class: 'p-small' }, c.subtitle)), h('button', { class: 'p-ib', type: 'button', 'aria-label': 'Remove this card', onclick: () => done(act('remove_card', { id: c.id })) }, '×'))];
  if (c.highlight) kids.push(h('p', { css: { color: 'var(--accent)', 'font-size': '19px' } }, c.highlight));
  if (c.kind === 'route') kids.push(route(c.line));
  if (c.lines?.length) kids.push(h('ol', { class: 'p-lines' }, c.lines.map((l) => h('li', {}, l))));
  if (c.facts?.length) kids.push(h('div', { class: 'p-facts' }, c.facts.map((f) => { const [k, ...v] = String(f).split(':'); return h('div', {}, h('span', {}, v.length ? k : ''), h('b', {}, v.length ? v.join(':').trim() : f)); })));
  if (c.kind === 'list') kids.push(list((c.items || []).map((i) => row({ title: i.title, sub: i.sub, end: [i.meta, i.status].filter(Boolean).join(' · ') }))));
  if (c.kind === 'table') kids.push(h('div', { class: 'p-table' }, h('table', {}, c.columns?.length > 0 && h('tr', {}, c.columns.map((x) => h('th', {}, String(x)))), (c.rows || []).map((r) => h('tr', {}, r.map((x) => h('td', {}, String(x ?? ''))))))));
  if (c.kind === 'triage') kids.push(h('div', { class: 'p-body' }, (c.items || []).map((i) => h('div', {}, h('strong', {}, i.subject || '(no subject)'), h('p', { class: 'p-small' }, `${i.from}${i.why ? `: ${i.why}` : ''}`), h('div', { class: 'p-row-btns', css: { 'margin-top': '6px' } }, btn('Mark read', (b) => press(b, 'mark_mail_read', i.id, 'Read'), 'small'), btn('Archive', (b) => press(b, 'archive_mail', i.id, 'Archived'), 'small'), btn('Delete', (b) => press(b, 'delete_mail', i.id, 'In Trash'), 'small'))))));
  const acts = (c.actions || []).filter((a) => Object.hasOwn(DOES, a.do));
  if (acts.length) kids.push(h('div', { class: 'p-row-btns' }, acts.map((a) => btn(a.label, (b) => press(b, a.do, a.arg, 'Done'), 'small'))));
  if (/^https?:\/\//.test(c.maps || '')) kids.push(h('a', { class: 'p-chip on', href: c.maps, target: '_blank', rel: 'noopener noreferrer', css: { 'justify-self': 'start' } }, 'Open in Maps'));
  if (c.footer) kids.push(h('p', { class: 'p-small' }, c.footer));
  return card('', kids);
}
function boardPage() {
  const p = simple('Board', 'board', {}, (d) => p.set(d.length ? d.map(boardCard) : none('Nothing on the Board. Ask Claude for your day, a route or an inbox triage and it shows up here.')));
  p.on = (type) => { if (type === 'board') p.refresh(); };
  return p;
}

// ---------------------------------------------------------------- Memory
const WHO = { claude: 'Claude', lyra: 'Lyra', atlas: 'Atlas', you: 'You' };
function memoryPage() {
  const fresh = () => form('Add to memory', [{ key: 'section', label: 'Where', options: [['about', 'About you'], ['plans', 'Current plans'], ['decisions', 'Decisions']], value: 'about' }, { key: 'text', label: 'One short sentence', type: 'area', rows: 3, need: true, caps: 'sentences' }], 'Add', (v) => done(act('add_memory', v, { say: true })));
  const edit = (e) => sheet('Memory', (close) => { const t = h('textarea', { class: 'p-field', rows: '5', value: e.text, 'aria-label': 'Text' }); return [t, btn('Save', async () => { if (t.value.trim() && await done(act('edit_memory', { id: e.id, text: t.value.trim() }, { say: true }))) close(); }, 'main wide'), btn('Delete…', async () => { if (await done(act('remove_memory', { id: e.id }, { say: 'Deleted' }))) close(); }, 'wide')]; });
  return simple('Memory', 'memory', {}, (d, p) => p.set(h('p', { class: 'p-small' }, 'What Claude, Lyra and Atlas know about you, shared between them.'), ...Object.values(d.sections).map((s) => card(s.title, s.entries.length ? list([...s.entries].reverse().slice(0, 60).map((e) => row({ title: e.text, sub: `${WHO[e.by] || e.by || ''} · ${ago(e.at)}`, onclick: () => edit(e) }))) : h('p', { class: 'p-small' }, 'Nothing yet.')))), [plus('Add to memory', fresh)]);
}

// ---------------------------------------------------------------- wardrobe
function wardrobePage() {
  let cat = '';
  const p = simple('Wardrobe', 'wardrobe', {}, draw);
  const open = (i) => sheet(i.name, (close) => [i.photo && h('img', { class: 'p-photo', src: `/api/photo/${i.id}`, alt: i.name }), h('p', { class: 'p-small' }, [cap(i.category), i.colour, ...(i.occasions || []), ...(i.seasons || [])].filter(Boolean).join(' · ')), i.notes && h('p', { class: 'p-text' }, i.notes), h('p', { class: 'p-small' }, i.worn ? `Last worn ${dayName(parse(i.worn))}` : 'Not worn yet, as far as Orbit knows'),
    btn('Wearing it today', async () => { if (await done(act('wore', { items: [i.id] }, { say: 'Noted' }))) close(); }, 'main wide'), btn('Delete…', async () => { if (await done(act('delete_clothes', { id: i.id }, { say: true }))) close(); }, 'wide')]);
  function draw(d) {
    const cats = [...new Set(d.items.map((i) => i.category).filter(Boolean))], by = new Map(d.items.map((i) => [i.id, i]));
    if (cat && !cats.includes(cat)) cat = '';
    const chip = (k, name) => h('button', { type: 'button', class: `p-chip${cat === k ? ' on' : ''}`, onclick: () => { cat = k; draw(d); } }, name);
    if (!d.items.length) return p.set(none('Your wardrobe is empty. Add clothes in Lens on your Mac, or send Claude a photo and ask it to add them.'));
    p.set(h('div', { class: 'p-quick' }, chip('', 'All'), cats.map((c) => chip(c, cap(c)))),
      h('div', { class: 'p-clothes' }, d.items.filter((i) => !cat || i.category === cat).map((i) => h('button', { type: 'button', onclick: () => open(i) }, photo(i.id, i.photo, ''), h('span', {}, i.name)))),
      !cat && d.outfits.length > 0 && card('Outfits', d.outfits.map((o) => h('div', { class: 'p-body', css: { gap: '8px' } }, h('div', { class: 'p-hero' }, h('strong', {}, o.name), btn('Wearing it', () => done(act('wore', { outfit: o.id }, { say: 'Noted' })), 'small')), h('div', { class: 'p-looks' }, (o.items || []).map((id) => by.get(id)).filter(Boolean).map((i) => h('div', { class: 'p-look' }, photo(i.id, i.photo, i.name))))))));
  }
  return p;
}

const weatherPage = () => simple('Weather', 'weather', {}, (w, p) => p.set(weatherCard(w), card('More', h('div', { class: 'p-facts' }, [['Humidity', `${w.now.humidity}%`], ['Wind', `${Math.round(w.now.wind_kmh)} km/h`], ['Sunset', w.today.sunset], w.tomorrow && ['Tomorrow', `${w.tomorrow.conditions}, ${Math.round(w.tomorrow.high_c)}° / ${Math.round(w.tomorrow.low_c)}°`], w.tomorrow && ['Rain tomorrow', `${w.tomorrow.rain_chance_max}%`]].filter(Boolean).map(([k, v]) => h('div', {}, h('span', {}, k), h('b', {}, v)))))));

function phonePage() {
  const p = page({ title: 'This phone' });
  p.set(card('Connection', h('p', {}, location.protocol === 'https:' ? 'HTTPS, inside your own Tailscale network.' : 'Plain HTTP inside your own Tailscale network, which encrypts everything between this phone and your Mac.'), h('p', { class: 'p-small' }, location.host)),
    card('What it can do', h('p', { class: 'p-small' }, 'Lyra and Atlas can do here what they do on your Mac: open things, look at its screen, click, type and find files. Anything that sends, deletes or pays, and any command that could change something, asks you first. The rest of the app has no screen, terminal or files.')),
    btn('Remove this phone', async () => {
      if (!(await menu('Remove this phone?', [{ value: 'yes', label: 'Remove it', sub: 'You will need a new code from your Mac to use Orbit here again', icon: 'trash', bad: true }]))) return;
      try { await signOut(); location.reload(); } catch (e) { fail(e); toast('You can also remove it on your Mac: Settings → Phone.', '', 6000); }
    }, 'wide'));
  return p;
}

const TILES = [['calendar', 'Calendar', calendarPage], ['flag', 'Deadlines', deadlinesPage], ['bell', 'Reminders', remindersPage], ['timer', 'Study', studyPage], ['note', 'Notes', notesPage], ['board', 'Board', boardPage], ['chart', 'Planner', plannerPage], ['rocket', 'Ventures', venturesPage],
  ['mail', 'Scheduled mail', scheduledPage], ['memory', 'Memory', memoryPage], ['shirt', 'Wardrobe', wardrobePage], ['check', 'Follow-ups', peoplePage], ['today', 'Weather', weatherPage], ['phone', 'This phone', phonePage]];
export function morePage() {
  const p = page({ title: 'More', big: true, back: false });
  // Freeze (freeze.js on the Mac): one press stops every AI there; a thaw asks nothing either
  const stop = h('div');
  const drawStop = async () => {
    let on;
    try { on = (await get('frozen')).on; } catch { return stop.replaceChildren(); } // an older Orbit on the Mac
    stop.replaceChildren(card(on ? 'Frozen' : 'Freeze', h('p', { class: 'p-small' }, on ? 'Every AI on your Mac is stopped, and Orbit’s cameras and microphones there are off.' : 'Stops every AI on your Mac at once, and turns off Orbit’s cameras and microphones there. Reminders still work.'),
      btn(on ? 'Thaw' : 'Freeze every AI', async () => { try { toast(await get('freeze', { on: !on })); } catch (e) { fail(e); } drawStop(); }, on ? 'main wide' : 'wide')));
  };
  p.refresh = p.show = drawStop;
  drawStop();
  p.set(stop, h('div', { class: 'p-grid' }, TILES.map(([ic, name, make]) => h('button', { class: 'p-tile', type: 'button', onclick: () => nav.push(make()) }, icon(ic), name))));
  return p;
}
