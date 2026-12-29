// Scheduled checks: the morning brief and watch_for rules ("tell me when my professor emails"). They run only while
// Orbit is open and the Mac awake, and only when Settings → Assistant → Scheduled checks is on (off by default, so
// they don't double up with Atlas's own while both are running).
// The brief is put together here from Orbit's own tools (no Claude run, so it costs no usage): it is shown on the
// Board, said out loud and pushed to the phone.
const data = require('./data');
const T = require('./time');
const calendar = require('./calendar');
const personal = require('./personal');
const places = require('./places');
const desk = require('./desk');
const mail = require('./mail');
const atlas = require('./secretary'); // Atlas words and says them (or whoever Settings → Assistant picks)
const planning = require('./planning'); // the day's plan, the evening and weekly reviews, early warnings
const memory = require('./memory');     // the shared memory: what Atlas did goes in its log

let hooks = { notice: () => {}, phone: async () => false };
const on = () => !!data.prefs().checks;

// ---------------------------------------------------------------- the morning brief
async function brief() {
  const now = new Date(), end = new Date(now); end.setHours(23, 59, 59);
  const parts = [], facts = [], lines = [];
  const tryIt = async (f) => { try { return await f(); } catch (e) { return { error: e.message }; } };
  const w = await tryIt(() => places.weather({ hours_ahead: 14 }));
  if (w.summary) { parts.push(w.summary); facts.push(`Weather: ${Math.round(w.now.temp_c)}°C, ${w.now.conditions}${w.umbrella_recommended ? ', umbrella' : ''}`); }
  const cal = await tryIt(() => calendar.upcoming(now, end));
  if (cal.events) {
    const ev = cal.events.filter((e) => !e.all_day || e.start.slice(0, 10) === T.day(now));
    for (const e of ev) lines.push(`${e.all_day ? 'All day' : e.start.slice(11, 16)}  ${e.title}${e.location ? ' · ' + e.location : ''}`);
    parts.push(ev.length ? `You have ${ev.length} thing${ev.length === 1 ? '' : 's'} today${ev[0] && !ev[0].all_day ? `, starting with ${ev[0].title} at ${ev[0].start.slice(11, 16)}` : ''}.` : 'Nothing in the calendar today.');
    if (cal.down?.length) parts.push(`I couldn't read ${cal.down.map((d) => d.source).join(' and ')}, so that may be missing things.`);
  }
  const dl = personal.listDeadlines({ days: 7 });
  if (dl.length) { parts.push(`Deadlines this week: ${dl.slice(0, 3).map((d) => `${d.title} (${d.when})`).join('; ')}.`); dl.slice(0, 5).forEach((d) => facts.push(`${d.module}: ${d.title} — ${d.when}`)); }
  const habits = personal.listHabits().filter((h) => !h.done_today);
  if (habits.length) facts.push(`Habits: ${habits.map((h) => h.name).join(', ')}`);
  const unread = await tryIt(() => mail.search({ unread_only: true, days: 1, limit: 30 }));
  const msgs = Array.isArray(unread) ? unread : unread.messages || [];
  if (msgs.length) { parts.push(`${msgs.length} unread email${msgs.length === 1 ? '' : 's'} from the last day.`); facts.push(`Unread mail (24h): ${msgs.length}`); }
  const ppl = desk.peopleBrief();
  if (ppl.overdue.length) parts.push(`It's been a while since you spoke to ${ppl.overdue.join(', ')}.`);
  if (ppl.follow_ups.length) facts.push(...ppl.follow_ups.slice(0, 4).map((f) => `Ask ${f}`));
  // the day's plan (kept for the evening review) and early warnings (marked as given, so they aren't repeated today)
  const plan = await tryIt(() => planning.dayPlan({ events: cal.events }));
  if (plan && !plan.error) { const said = planning.planWords(plan, atlas.speaker() === 'atlas'); if (said) parts.push(said); facts.push(...planning.planFacts(plan)); }
  const warns = await tryIt(() => planning.warnings(now), []);
  if (Array.isArray(warns) && warns.length) {
    const fresh = warns.filter((x) => x.kind !== 'people'); // people are already said above
    if (fresh.length) parts.push(`Heads-up: ${fresh[0].text}.${fresh.length > 1 ? ` And ${fresh.length - 1} more on the Board.` : ''}`);
    facts.push(...fresh.slice(0, 4).map((x) => `Heads-up: ${x.text}`));
    markWarned(warns);
  }
  return { plan, spoken: `${atlas.briefOpen()} ${parts.join(' ')}${atlas.briefClose()}`.trim(), card: { id: 'brief', kind: 'card', kicker: `morning brief · ${atlas.name()}`, title: now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }), highlight: w.summary || '', lines, facts } };
}
async function deliverBrief() {
  const b = await brief();
  hooks.notice({ kind: 'card', card: b.card, title: 'Morning brief', by: atlas.name(), text: atlas.speaker() === 'atlas' ? 'Your morning brief is on the Board.' : 'Your morning brief is on the Board.' });
  atlas.say(b.spoken).catch(() => {});
  hooks.phone(b.spoken.slice(0, 900), atlas.pushTitle('Morning brief'), false).catch(() => {});
  memory.log(`Gave the morning brief${b.plan?.todo?.length ? `. Plan: ${b.plan.todo.slice(0, 4).join('; ')}` : ''}`, 'atlas');
}

// ---------------------------------------------------------------- the evening and weekly reviews (planning.js)
const fmtMod = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([m, v]) => `${m} ${planning.hrs(v)}`).join(', ');
async function deliverEvening() {
  const r = await planning.eveningReview();
  const A = atlas.speaker() === 'atlas', spoken = planning.eveningWords(r, A), s = r.study;
  const facts = [
    `Study: ${planning.hrs(s.minutes)}${s.target ? ` of ${planning.hrs(s.target)} planned` : ''}`,
    ...(Object.keys(s.by_module).length ? [`By module: ${fmtMod(s.by_module)}`] : []),
    ...(r.revision?.covered.length ? [`Covered: ${r.revision.covered.join(', ')}`] : []),
    ...(r.revision?.left.length ? [`Moves on by itself: ${r.revision.left.flatMap((x) => x.topics).join(', ')}`] : []),
    ...(s.target && s.missed_focus.length ? [`Not reached: ${s.missed_focus.join(', ')}`] : []),
    ...(r.habits_done.length ? [`Habits done: ${r.habits_done.join(', ')}`] : []),
    ...(r.habits_missed.length ? [`Habits open: ${r.habits_missed.join(', ')}`] : []),
    ...r.due_tomorrow.map((x) => `Due tomorrow: ${x}`),
    ...r.overdue.slice(0, 4).map((x) => `Overdue: ${x}`),
    ...r.warnings.slice(0, 3).map((x) => `Heads-up: ${x}`),
  ];
  const card = { id: 'evening', kind: 'card', kicker: `evening review · ${atlas.name()}`, title: new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }), highlight: s.target ? `${planning.hrs(s.minutes)} / ${planning.hrs(s.target)} studied` : '', lines: [...r.tasks_done.map((t) => `✓ ${t}`), ...r.logged_by_claude_and_lyra.map((t) => `· ${t}`)].slice(0, 12), facts };
  hooks.notice({ kind: 'card', card, title: 'Evening review', by: atlas.name(), text: A ? 'Your evening review is on the Board.' : 'Your evening review is on the Board.' });
  atlas.say(spoken).catch(() => {});
  hooks.phone(spoken.slice(0, 900), atlas.pushTitle('Evening review'), false).catch(() => {});
  memory.log(`Evening review: studied ${planning.hrs(s.minutes)}${s.target ? ` of ${planning.hrs(s.target)} planned` : ''}; ${r.tasks_done.length} done; ${r.due_tomorrow.length} due tomorrow; ${r.overdue.length} overdue`, 'atlas');
  return r;
}
async function deliverWeekly() {
  const r = await planning.weeklyReview();
  const A = atlas.speaker() === 'atlas', spoken = planning.weeklyWords(r, A), s = r.study;
  const card = { id: 'weekly', kind: 'card', kicker: `weekly review · ${atlas.name()}`, title: `Week to ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`, highlight: `${planning.hrs(s.total_minutes)}${s.planned_minutes ? ` / ${planning.hrs(s.planned_minutes)}` : ''} studied`,
    lines: r.catch_up.map((a) => `Catch up · ${a}`),
    facts: [...(Object.keys(s.by_module).length ? [`By module: ${fmtMod(s.by_module)}`] : []), ...r.exam_countdowns.map((e) => `${e.module} ${e.kind}: ${e.days} day${e.days === 1 ? '' : 's'} (${e.date})`), ...r.deadlines_next_14_days.slice(0, 6).map((d) => `Due: ${d}`), ...r.habits.slice(0, 4).map((h) => `Habit · ${h}`), ...r.people.slice(0, 3).map((p) => `People: ${p}`)] };
  hooks.notice({ kind: 'card', card, title: 'Weekly review', by: atlas.name(), text: A ? 'Your weekly review is on the Board.' : 'Your weekly review is on the Board.' });
  atlas.say(spoken).catch(() => {});
  hooks.phone(spoken.slice(0, 900), atlas.pushTitle('Weekly review'), false).catch(() => {});
  memory.log(`Weekly review: studied ${planning.hrs(s.total_minutes)} this week${r.catch_up.length ? `; catch up on ${r.catch_up.map((a) => a.split(':')[0]).slice(0, 3).join(', ')}` : ''}`, 'atlas');
  return r;
}
let reviewBusy = false;
async function maybeReviews(now) {
  if (!on() || reviewBusy) return;
  const p = data.prefs(), st = data.load('checks-state', {}), t = T.day(now);
  const due = (at, fb) => { const d = T.parse(at || fb); return now >= d; }; // missed while asleep: still given until midnight
  const evening = p.evening !== false && st.eveningDay !== t && due(p.reviewAt, '21:00');
  const weekly = p.weekly !== false && st.weeklyDay !== t && now.getDay() === (+p.weeklyDay || 0) % 7 && due(p.weeklyAt, '18:00');
  if (!evening && !weekly) return;
  reviewBusy = true;
  data.update('checks-state', {}, (s) => { if (evening) s.eveningDay = t; if (weekly) s.weeklyDay = t; });
  try { if (weekly) await deliverWeekly(); if (evening) await deliverEvening(); } catch (e) { console.warn('[orbit] review:', e.message); } finally { reviewBusy = false; }
}

// ---------------------------------------------------------------- early warnings, said as they come up
function markWarned(list) {
  data.update('checks-state', {}, (s) => {
    s.warned ||= {};
    for (const w of list) s.warned[w.key] = Date.now();
    for (const [k, v] of Object.entries(s.warned)) if (Date.now() - v > 21 * 864e5) delete s.warned[k];
  });
}
let warnBusy = false, lastWarn = 0;
async function runWarnings(now) {
  const p = data.prefs();
  if (!on() || p.warnings === false || warnBusy || now - lastWarn < 30 * 60e3) return;
  if (now.getHours() < 9 || now.getHours() >= 22) return; // daytime only
  if (data.load('checks-state', {}).briefDay !== T.day(now) && now.getHours() < 12) return; // the brief says them first
  warnBusy = true; lastWarn = now.getTime();
  try {
    const seen = data.load('checks-state', {}).warned || {};
    const fresh = (await planning.warnings(now)).filter((w) => !seen[w.key]);
    if (!fresh.length) return;
    markWarned(fresh);
    const A = atlas.speaker() === 'atlas';
    const text = `${A ? 'A heads-up' : 'Heads-up'}: ${fresh[0].text}.${fresh.length > 1 ? ` ${fresh.slice(1, 3).map((w) => `${w.text}.`).join(' ')}` : ''}${fresh.length > 3 ? ` And ${fresh.length - 3} more.` : ''}`;
    hooks.notice({ kind: 'reminder', title: 'Heads-up', by: atlas.name(), text });
    atlas.say(text).catch(() => {});
    if (fresh.some((w) => w.kind === 'clash' || w.kind === 'overdue' || w.kind === 'behind')) hooks.phone(text.slice(0, 900), atlas.pushTitle('Heads-up'), false).catch(() => {});
    memory.log(`Warned: ${fresh.map((w) => w.text).join('; ')}`.slice(0, 280), 'atlas');
  } finally { warnBusy = false; }
}
let briefBusy = false;
async function maybeBrief(now) {
  if (!on() || briefBusy) return;
  const st = data.load('checks-state', {}), t = T.day(now);
  if (st.briefDay === t) return;
  const at = T.parse(data.prefs().briefAt || '08:00');
  if (now < at || now.getHours() >= 12) return; // missed (Mac asleep) until noon: skip the day
  briefBusy = true;
  data.update('checks-state', {}, (s) => { s.briefDay = t; });
  try { await deliverBrief(); } catch (e) { console.warn('[orbit] brief:', e.message); } finally { briefBusy = false; }
}

// ---------------------------------------------------------------- watch_for
const matcher = (m) => { const s = String(m || '').trim(); const re = s.match(/^\/(.+)\/([i]*)$/); if (re) { try { const r = new RegExp(re[1], re[2] || 'i'); return (x) => r.test(x); } catch {} } return (x) => String(x).toLowerCase().includes(s.toLowerCase()); };
function watchFor({ kind, match = '', say = '', account = '', to = '' }) {
  kind = String(kind || '').toLowerCase();
  if (!['mail', 'calendar'].includes(kind)) throw new Error('kind is mail or calendar');
  match = String(match || '').trim(); to = String(to || '').trim();
  if (to && kind !== 'mail') throw new Error('Only a mail rule can match the recipient');
  if (!match && !to) throw new Error('What should it look for?');
  const r = { id: data.id(), kind, match, to, say: String(say || '').trim(), account: String(account || '').trim(), created: Date.now(), seen: [], baseline: false };
  data.update('watches', [], (l) => l.push(r));
  return `Watching ${kind} for ${[match && `"${match}"`, to && `mail to ${to}`].filter(Boolean).join(' in ')} (rule ${r.id}). Anything already there won't count.${on() ? '' : ' Note: scheduled checks are off in Settings → Assistant, so it only fires once they are turned on.'}`;
}
const watching = () => {
  const l = data.load('watches', []).map(({ id, kind, match, to, say, account }) => ({ id, kind, match, to, say, account }));
  const replies = data.prefs().replyDrafts && data.prefs().replyAddress ? { reply_drafts: 'On: each new email to the address in Settings → Assistant gets a drafted reply on an Allow card (Settings → Assistant → Reply drafts turns it off)' } : null;
  return l.length || replies ? { checks_on: on(), rules: l, ...replies } : 'Not watching for anything';
};
const stopWatching = (which) => data.update('watches', [], (l) => { const q = String(which || '').toLowerCase().trim(); const i = l.findIndex((r) => r.id === q || r.match.toLowerCase().includes(q) || (r.to || '').toLowerCase().includes(q)); if (!q || i < 0) return 'No matching rule'; data.trash('watches', l[i]); l.splice(i, 1); return 'Stopped'; });

let watchBusy = false, lastWatch = 0;
async function runWatches(now) {
  if (!on() || watchBusy || now - lastWatch < 5 * 60e3) return;
  const rules = data.load('watches', []);
  if (!rules.length) return;
  watchBusy = true; lastWatch = now.getTime();
  try {
    const hits = [];
    let events = null;
    for (const r of rules) {
      const test = matcher(r.match), forMe = matcher(r.to); // an empty one matches everything
      let found = [];
      try {
        if (r.kind === 'mail') {
          const res = await mail.search({ account: r.account, to: /^\/.+\/i*$/.test(r.to || '') ? '' : r.to, days: 2, limit: 30 });
          found = (Array.isArray(res) ? res : res.messages || []).filter((m) => test(`${m.from} ${m.subject}`) && forMe(`${m.to || ''}, ${m.cc || ''}`)).map((m) => ({ key: m.id, text: `${m.from}${r.to ? ` to ${r.to}` : ''}: ${m.subject}` }));
        } else {
          events ||= (await calendar.upcoming(new Date(), new Date(Date.now() + 14 * 864e5))).events;
          found = events.filter((e) => test(e.title)).map((e) => ({ key: `${e.title}|${e.start}`, text: `${e.title} on ${e.start.replace('T', ' ')}` }));
        }
      } catch (e) { console.warn('[orbit] watch', r.id, e.message); continue; }
      const fresh = r.baseline ? found.filter((f) => !r.seen.includes(f.key)) : [];
      hits.push({ id: r.id, keys: found.map((f) => f.key), fresh, rule: r });
    }
    data.update('watches', [], (l) => { for (const h of hits) { const r = l.find((x) => x.id === h.id); if (r) { r.seen = [...new Set([...r.seen, ...h.keys])].slice(-300); r.baseline = true; } } });
    for (const h of hits) for (const f of h.fresh) {
      const text = atlas.watched(h.rule.kind, f.text, h.rule.say);
      const what = h.rule.kind === 'mail' ? 'Mail' : 'Calendar';
      hooks.notice({ kind: 'reminder', title: what, by: atlas.name(), text });
      atlas.say(text).catch(() => {});
      hooks.phone(text, atlas.pushTitle(what), false).catch(() => {});
    }
  } finally { watchBusy = false; }
}

function start(h, scheduler) {
  hooks = { ...hooks, ...h };
  const warn = (e) => console.warn('[orbit] scheduled check:', e.message);
  scheduler.extra.push((now) => { maybeBrief(now).catch(warn); runWatches(now).catch(warn); maybeReviews(now).catch(warn); runWarnings(now).catch(warn); });
}

module.exports = { start, brief, deliverBrief, deliverEvening, deliverWeekly, watchFor, watching, stopWatching };
