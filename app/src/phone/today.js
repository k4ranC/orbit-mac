// Today: the plan, calendar, weather, what is due, timers and habits, and the + that adds any of them.
import { h, icon, page, nav, card, btn, act, sheet, form, menu } from './ui.js';
import { get } from './net.js';
import { parse, hm, dayKey, localTime, dayName, dateLine, countdown, span, greeting, urgency } from './format.js';

const again = () => nav.top()?.refresh?.();
const done = async (p) => { const r = await p; if (r != null) again(); return r != null; };

// ---------------------------------------------------------------- adding things
const inAnHour = () => { const d = new Date(Date.now() + 3600e3); d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0); return d; };
export const add = {
  idea: () => form('Quick capture', [
    { key: 'text', label: 'What is it?', type: 'area', need: true, placeholder: 'Type it, or use the keyboard’s microphone', caps: 'sentences' },
    { key: 'kind', label: 'Keep it as', options: [['idea', 'Idea'], ['note', 'Note'], ['goal', 'Goal'], ['topic', 'Topic to revise']], value: 'idea' },
    { key: 'module', label: 'Module (optional)' },
  ], 'Save', (v) => done(act('capture', v, { say: 'Saved' }))),
  note: () => form('New note', [
    { key: 'text', label: 'Note', type: 'area', rows: 6, need: true, caps: 'sentences' }, { key: 'module', label: 'Module or topic', placeholder: 'General' },
  ], 'Save', (v) => done(act('add_note', { ...v, module: v.module || 'General' }, { say: 'Saved' }))),
  reminder: () => form('New reminder', [
    { key: 'text', label: 'Remind me to', need: true, caps: 'sentences' }, { key: 'when', label: 'When', type: 'datetime-local', value: localTime(inAnHour()), need: true },
    { key: 'repeat', label: 'Repeat', options: [['', 'Never'], ['daily', 'Every day'], ['weekdays', 'Weekdays'], ['weekly', 'Every week']], value: '' },
  ], 'Set reminder', (v) => done(act('add_reminder', v, { say: true }))),
  timer: () => sheet('Timer', (close) => {
    const start = async (minutes, label) => { if (await done(act('set_timer', { minutes, label }, { say: true }))) close(); };
    const own = h('input', { class: 'p-field', type: 'number', inputmode: 'decimal', min: '0', step: 'any', placeholder: 'Minutes', 'aria-label': 'Minutes' });
    const label = h('input', { class: 'p-field', placeholder: 'What for? (optional)', 'aria-label': 'What for' });
    return [label, h('div', { class: 'p-row-btns' }, [1, 3, 5, 10, 15, 25, 45, 60].map((m) => h('button', { class: 'p-chip', type: 'button', onclick: () => start(m, label.value.trim()) }, `${m} min`))),
      own, btn('Start', async () => { if (+own.value > 0) await start(+own.value, label.value.trim()); else own.focus(); }, 'main wide'), h('p', { class: 'p-small' }, 'It is announced on your Mac, and here while Orbit is open.')];
  }),
  alarm: () => form('Alarm', [
    { key: 'at_time', label: 'Time', type: 'time', need: true, value: '07:30' }, { key: 'label', label: 'What to say (optional)' },
  ], 'Set alarm (rings on your Mac)', (v) => done(act('set_alarm', v, { say: true }))),
  event: (day) => {
    const s = inAnHour(); if (day) { const d = parse(day); if (d) s.setFullYear(d.getFullYear(), d.getMonth(), d.getDate()); }
    return form('New event', [
      { key: 'title', label: 'Title', need: true, caps: 'sentences' }, { key: 'start', label: 'Starts', type: 'datetime-local', value: localTime(s), need: true },
      { key: 'end', label: 'Ends', type: 'datetime-local', value: localTime(new Date(+s + 3600e3)) }, { key: 'location', label: 'Where (optional)' },
    ], 'Add to calendar', async (v) => {
      // moved the start past the end: an hour from the new start
      if (v.end && v.end <= v.start) v.end = localTime(new Date(+parse(v.start) + 3600e3));
      return done(act('add_event', v,{ say: 'Added to your calendar' }));
    });
  },
  deadline: () => form('New deadline', [
    { key: 'title', label: 'What is due?', need: true, caps: 'sentences' }, { key: 'module', label: 'Module', need: true, caps: 'words' },
    { key: 'due', label: 'Due (leave empty if not known yet)', type: 'datetime-local' },
    { key: 'kind', label: 'Kind', options: ['coursework', 'exam', 'quiz', 'presentation', 'other'].map((k) => [k, k[0].toUpperCase() + k.slice(1)]), value: 'coursework' },
    { key: 'weight', label: 'Share of the module, % (optional)', type: 'number', mode: 'decimal', min: '0', max: '100', step: 'any' },
  ], 'Add deadline', (v) => done(act('add_deadline', v, { say: 'Added' }))),
};
export async function quickAdd() {
  const what = await menu('Add', [
    { value: 'idea', label: 'Quick capture', sub: 'An idea, note, goal or topic', icon: 'bolt' }, { value: 'reminder', label: 'Reminder', icon: 'bell' }, { value: 'timer', label: 'Timer', icon: 'timer' },
    { value: 'alarm', label: 'Alarm', icon: 'bell' }, { value: 'event', label: 'Calendar event', icon: 'calendar' }, { value: 'deadline', label: 'Deadline', icon: 'flag' }, { value: 'note', label: 'Note', icon: 'note' },
  ]);
  if (what) add[what]();
}

// ---------------------------------------------------------------- rows, used by the other screens too
export const row = ({ lead, title, sub, end, endCls = '', onclick, cls = '' }) => h(onclick ? 'button' : 'div', { class: `p-item ${cls}`, type: onclick ? 'button' : null, onclick }, lead, h('span', { class: 'p-item-main' }, h('b', {}, title), sub && h('small', {}, sub)), end && h('span', { class: `p-end ${endCls}` }, end));
export const list = (rows) => h('div', { class: 'p-list' }, rows);
// a row with a circle to tick
export function tickRow({ title, sub, end, endCls, on, label, tick, open }) {
  const t = h('button', { class: `p-tick${on ? ' on' : ''}`, type: 'button', 'aria-label': label || `Done: ${title}`, 'aria-pressed': String(!!on) }, icon('check'));
  t.onclick = async () => { t.disabled = true; t.classList.toggle('on'); if ((await tick(!on)) == null) { t.classList.toggle('on', !!on); t.disabled = false; } else setTimeout(again, 450); };
  const main = h(open ? 'button' : 'span', { class: 'p-item-main', type: open ? 'button' : null, onclick: open }, h('b', {}, title), sub && h('small', {}, sub));
  return h('div', { class: `p-item${on ? ' done' : ''}` }, t, main, end && h('span', { class: `p-end ${endCls || ''}` }, end));
}
export function eventRow(e) {
  const s = parse(e.start), f = parse(e.end);
  const time = e.all_day ? 'All day' : s ? hm(s) : '';
  return row({
    title: e.title, sub: [!e.all_day && f && s ? span(f - s) : '', e.location].filter(Boolean).join(' · '), end: time,
    cls: !e.all_day && f && f < Date.now() ? 'past' : '',
    onclick: () => sheet(e.title, (close) => [
      h('p', { class: 'p-text' }, [s ? dayName(s) : '', e.all_day ? 'All day' : `${time}${f ? ` to ${hm(f)}` : ''}`].filter(Boolean).join(', '), e.location ? `\n${e.location}` : ''),
      e.body && h('p', { class: 'p-text p-small' }, e.body),
      h('p', { class: 'p-small' }, String(e.source || '').replace(/^google:/, 'Google · ').replace(/^icloud:/, 'iCloud · ')),
      h('div', { class: 'p-row-btns' }, /^https:\/\//.test(e.link || '') && h('a', { class: 'p-chip on', href: e.link, target: '_blank', rel: 'noopener noreferrer' }, 'Join the call'),
        btn('Delete…', async () => { if (await done(act('delete_event', { title: e.title, day: String(e.start).slice(0, 10), calendar: String(e.source || '').replace(/^\w+:/, '') }, { say: true }))) close(); }, 'small')),
    ]),
  });
}
export function deadlineRow(x) {
  const d = parse(x.due_iso);
  return tickRow({
    title: x.title, sub: [x.module, x.kind, x.weight ? `${x.weight}%` : ''].filter(Boolean).join(' · '), on: x.done, end: d ? dayName(d) : 'No date', endCls: x.done ? '' : urgency(x.due_iso),
    tick: (on) => act('complete_deadline', { which: x.id, done: on }),
    open: () => sheet(x.title, (close) => [
      h('p', { class: 'p-text' }, `${x.module}\n${x.due}\n${x.when}`),
      btn('Delete…', async () => { if (await done(act('remove_deadline', { which: x.id }, { say: true }))) close(); }, 'wide'),
    ]),
  });
}
const REPEAT = { daily: 'Every day', weekdays: 'Weekdays', weekly: 'Every week' };
export function reminderRow(r) {
  const at = new Date(r.at), timer = r.kind === 'timer';
  const end = h('span', { class: `p-end${timer ? ' accent' : ''}`, 'data-at': timer ? r.at : null }, timer ? countdown(r.at - Date.now()) : `${dayName(at)} ${hm(at)}`);
  return h('div', { class: 'p-item' }, icon(timer ? 'timer' : 'bell'), h('span', { class: 'p-item-main' }, h('b', {}, r.text), h('small', {}, [timer ? `Timer, up at ${hm(at)}` : r.kind === 'alarm' ? 'Alarm' : 'Reminder', REPEAT[r.repeat]].filter(Boolean).join(' · '))), end,
    h('button', { class: 'p-ib', type: 'button', 'aria-label': `Cancel ${r.text}`, onclick: () => done(act('cancel_reminder', { which: r.id }, { say: true })) }, '×'));
}
// keeps the countdowns on a page moving while it is on screen
export function ticking(p) {
  let t = null;
  const tick = () => {
    if (document.hidden) return;
    let over = false;
    p.body.querySelectorAll('[data-at]').forEach((e) => { const left = +e.dataset.at - Date.now(); e.textContent = countdown(left); if (left < -1500) { over = true; delete e.dataset.at; } });
    if (over) p.refresh?.();
  };
  p.show = () => { clearInterval(t); t = setInterval(tick, 1000); };
  p.hide = () => clearInterval(t);
}
export const meter = (part, whole) => h('div', { class: 'p-meter' }, h('i', { css: { '--w': `${Math.min(100, whole ? (part / whole) * 100 : 0)}%` } }));
export function weatherCard(w) {
  return card(h('span', {}, w.place), h('div', { class: 'p-hero' }, h('b', {}, `${Math.round(w.now.temp_c)}°`), h('span', { class: 'p-end' }, w.now.conditions, h('br'), `${Math.round(w.today.high_c)}° / ${Math.round(w.today.low_c)}°`)),
    h('p', { class: 'p-small' }, w.umbrella_recommended ? `Take an umbrella: ${w.next_hours.max_rain_chance}% chance of rain${w.next_hours.likely_rain_at[0] ? ` around ${w.next_hours.likely_rain_at[0]}` : ''}.` : `Feels like ${Math.round(w.now.feels_like_c)}°. ${w.next_hours.max_rain_chance >= 30 ? `${w.next_hours.max_rain_chance}% chance of rain.` : 'No rain expected.'}`));
}

// ---------------------------------------------------------------- the page
export function todayPage() {
  const p = page({ title: 'Today', big: true, back: false, actions: [h('button', { class: 'p-ib accent', type: 'button', 'aria-label': 'Add', onclick: quickAdd }, icon('plus'))], refresh: () => p.load(() => get('today'), draw) });
  ticking(p);
  const chip = (name, label, f) => h('button', { class: 'p-chip', type: 'button', onclick: f }, icon(name), label);
  const trouble = (x, what) => x.error && h('p', { class: 'p-small' }, `${what}: ${x.error}`);
  function draw(d) {
    const now = new Date(), plan = d.plan.data, study = d.study.data, events = d.calendar.data?.events || [], due = d.deadlines.data || [], habits = d.habits.data || [], rem = d.reminders.data || [], warn = d.warnings.data || [];
    p.title(greeting(now.getHours()), dateLine(now));
    const soon = rem.filter((r) => dayKey(new Date(r.at)) === dayKey(now) || r.at - now < 12 * 3600e3);
    p.body.classList.add('cols');
    p.set(
      h('div', { class: 'p-quick wide' }, chip('bolt', 'Capture', add.idea), chip('timer', 'Timer', add.timer), chip('bell', 'Reminder', add.reminder), chip('calendar', 'Event', () => add.event())),
      warn.length > 0 && card('Worth knowing', warn.slice(0, 5).map((t) => h('p', { class: 'p-warn' }, t))),
      soon.length > 0 && card('Coming up', list(soon.map(reminderRow))),
      card('Plan', trouble(d.plan, 'Plan'),
        plan?.study_target_min > 0 && [h('div', { class: 'p-hero' }, h('span', {}, 'Study'), h('span', { class: 'p-end' }, `${span((study?.today_minutes || 0) * 60e3)} of ${span(plan.study_target_min * 60e3)}`)), meter(study?.today_minutes || 0, plan.study_target_min)],
        plan?.focus?.map((f) => h('div', {}, h('b', {}, f.module), h('p', { class: 'p-small' }, f.why, f.topics?.length ? `. Revise ${f.topics.join(', ')}` : ''))),
        plan?.todo?.filter((t) => !t.startsWith('Study ')).slice(0, 6).map((t) => h('p', {}, t)),
        plan && !plan.todo?.length && !plan.focus?.length && h('p', { class: 'p-small' }, 'Nothing pressing today.')),
      card('Calendar', trouble(d.calendar, 'Calendar'), d.calendar.data?.warning && h('p', { class: 'p-warn' }, d.calendar.data.warning), events.length ? list(events.map(eventRow)) : !d.calendar.error && h('p', { class: 'p-small' }, 'Nothing in the calendar today.')),
      card('Due in two weeks', trouble(d.deadlines, 'Deadlines'), due.length ? list(due.slice(0, 7).map(deadlineRow)) : !d.deadlines.error && h('p', { class: 'p-small' }, 'No deadlines in the next two weeks.')),
      habits.length > 0 && card('Habits', list(habits.map((x) => tickRow({ title: x.name, sub: x.streak ? `${x.streak} day streak` : x.when, on: x.done_today, tick: (on) => (on ? act('habit_done', { name: x.name }) : Promise.resolve(null)) })))),
      d.weather.data ? weatherCard(d.weather.data) : d.weather.error && card('Weather', h('p', { class: 'p-small' }, d.weather.error)),
    );
  }
  return p;
}
