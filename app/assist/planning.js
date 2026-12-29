// Atlas's time spine: memory and planning, the past and the future. (Lyra is the present, the live conversation;
// Claude makes things: building, agents, research.) Put together from Orbit's own data, with no Claude run, so it
// costs no usage:
//  - the day's plan, made with the morning brief (or when first asked) and kept, so the evening can compare
//  - the evening review: study minutes against the plan, deadlines, habits and what got done
//  - the weekly review: the week's study by module, exam countdowns and catch-up advice
//  - early warnings: overdue deadlines, calendar clashes, deadlines bunched together, an exam with no revision
//    logged, and people not contacted in a while
// Each review is logged in the shared memory (memory.js), so Claude and Lyra know what Atlas has told the user.
const data = require('./data');
const T = require('./time');
const calendar = require('./calendar');
const personal = require('./personal');
const desk = require('./desk');
const memory = require('./memory');
const revision = require('./revision'); // the exam revision plan: which topics, which day

const DAY = 864e5;
const low = (s) => String(s || '').trim().toLowerCase();
const sameModule = (a, b) => { a = low(a); b = low(b); return !!a && !!b && (a.includes(b) || b.includes(a)); };
const isExam = (x) => /exam|test/i.test(x.kind || '');
const hrs = (m) => (m >= 60 ? `${Math.round((m / 60) * 10) / 10} h` : `${m} min`);
const spoken = (m) => (m >= 60 ? `${Math.round((m / 60) * 2) / 2 === 1 ? 'an hour' : `${Math.round((m / 60) * 2) / 2} hours`}` : `${m} minutes`);
const daysTo = (t) => Math.ceil((t - Date.now()) / DAY);
const tryIt = async (f, fb) => { try { return await f(); } catch { return fb; } };

const openDeadlines = () => data.load('deadlines', []).filter((x) => !x.done);
const { studyLog } = desk; // with the session still running, if there is one
const minutes = (log, since, mod = '') => log.filter((e) => e.date >= since && (!mod || sameModule(e.module, mod))).reduce((s, e) => s + e.minutes, 0);
const { addDays } = T;
// (a reminder of Orbit's own in the calendar, orbit-calendar.js, takes no time and clashes with nothing)
const timed = (evs) => (evs || []).filter((e) => !e.all_day && e.start && e.end && !/Plan ref: reminder\//.test(e.body || ''));

// ---------------------------------------------------------------- the day's plan
// target: Settings → Assistant → Study a day; more with an exam within a week, less on a packed day
async function makePlan(now, events) {
  const p = data.prefs(), today = T.day(now);
  events ||= (await tryIt(() => calendar.upcoming(now, new Date(new Date(now).setHours(23, 59, 59))), { events: [] })).events || [];
  const busy = timed(events).filter((e) => e.start.slice(0, 10) === today).reduce((s, e) => s + Math.max(0, (T.parse(e.end) - T.parse(e.start)) / 60e3), 0);
  const open = openDeadlines().filter((x) => x.due);
  const soon = open.filter((x) => x.due > now.getTime() && x.due - now.getTime() < 14 * DAY);
  let target = Math.max(0, Math.round(+p.studyTargetMin || 0));
  if (target && soon.some((x) => isExam(x) && x.due - now.getTime() < 7 * DAY)) target += 60;
  if (target && busy > 6 * 60) target = Math.max(30, target - 60);
  // with a revision plan its own hours and topics are the day's plan, and its study times don't make the day "busy"
  const rev = revision.summary(now);
  if (rev) target = rev.minutes;
  // focus: the modules with the most pressing work (weight over days left, exams counted heavier)
  const score = (x) => ((x.weight || 10) * (isExam(x) ? 1.5 : 1)) / Math.max(0.5, (x.due - now.getTime()) / DAY);
  const focus = [];
  for (const x of [...soon].sort((a, b) => score(b) - score(a))) {
    if (focus.length >= 3 || focus.some((f) => sameModule(f.module, x.module))) continue;
    const weak = data.load('planner', []).filter((t) => t.kind === 'topic' && !t.done && sameModule(t.module, x.module) && (+t.value || 0) > 0 && +t.value <= 2).slice(0, 2).map((t) => t.title);
    focus.push({ module: x.module, why: `${x.title}${isExam(x) ? ` (${x.kind})` : ''}, ${daysTo(x.due) <= 1 ? 'due tomorrow or sooner' : `in ${daysTo(x.due)} days`}`, topics: weak });
  }
  if (rev) focus.splice(0, focus.length, ...rev.left.map((x) => ({ module: x.module, why: 'in the revision plan today', topics: x.topics })));
  const overdue = open.filter((x) => x.due < now.getTime()).map((x) => `${x.module}: ${x.title}`);
  const dueSoon = open.filter((x) => x.due >= now.getTime() && T.day(new Date(x.due)) <= addDays(1, now)).map((x) => `${x.module}: ${x.title} (${T.day(new Date(x.due)) === today ? 'today' : 'tomorrow'} ${T.hm(new Date(x.due))})`);
  const habits = personal.listHabits().map((h) => h.name);
  const followUps = [];
  for (const q of Object.values(data.load('people', {}))) for (const f of q.follow_ups || []) if (!f.done && (!f.due || f.due <= today)) followUps.push(`${q.name}: ${f.text}`);
  const todo = [
    ...overdue.map((x) => `Clear overdue ${x}`),
    ...dueSoon.map((x) => `Finish ${x}`),
    ...(target ? [`Study ${hrs(target)}${focus.length ? `: ${focus.map((f) => f.module).join(', ')}` : ''}`] : []),
    ...followUps.slice(0, 3).map((f) => `Ask ${f}`),
  ];
  return { date: today, made: now.getTime(), study_target_min: target, busy_min: Math.round(busy), events: events.filter((e) => e.all_day || e.start.slice(0, 10) === today).length, focus, overdue, due_soon: dueSoon, habits, todo };
}
// today's plan: made once a day and kept (the evening review compares against it)
async function dayPlan({ events, fresh = false } = {}) {
  const now = new Date(), today = T.day(now);
  const days = data.load('days', {});
  if (!fresh && days[today]?.plan) {
    const rev = revision.summary(now); // topics as they stand now: they change as things are covered
    return rev ? { ...days[today].plan, study_target_min: rev.minutes, focus: rev.left.map((x) => ({ module: x.module, why: 'in the revision plan today', topics: x.topics })), covered: rev.covered } : days[today].plan;
  }
  const plan = await makePlan(now, events);
  data.update('days', {}, (d) => {
    d[today] = { ...(d[today] || {}), plan };
    for (const k of Object.keys(d).sort().slice(0, -60)) delete d[k]; // two months is plenty
  });
  return plan;
}
function planWords(plan, A) {
  const bits = [];
  if (plan.study_target_min) bits.push(`${spoken(plan.study_target_min)} of study${plan.focus[0] ? `, ${plan.focus[0].module} first` : ''}`);
  if (plan.due_soon.length) bits.push(`${plan.due_soon.length} thing${plan.due_soon.length === 1 ? '' : 's'} due by tomorrow`);
  if (plan.overdue.length) bits.push(`${plan.overdue.length} overdue to clear`);
  if (!bits.length) return '';
  return `${A ? "Today's plan" : "Today's plan"}: ${bits.join('; ')}.`;
}
const planFacts = (plan) => [
  ...(plan.study_target_min ? [`Study target: ${hrs(plan.study_target_min)}`] : []),
  ...plan.focus.map((f) => `Focus · ${f.module}: ${f.why}${f.topics.length ? `; revise ${f.topics.join(', ')}` : ''}`),
  ...plan.todo.filter((t) => !t.startsWith('Study ')).slice(0, 5).map((t) => `To do: ${t}`),
];

// ---------------------------------------------------------------- early warnings
// [{ key, text }]: key says when the same warning may be given again
async function warnings(now = new Date(), events) {
  const out = [], today = T.day(now), t = now.getTime();
  const open = openDeadlines().filter((x) => x.due);
  for (const x of open.filter((x) => x.due < t)) out.push({ key: `overdue:${x.id}:${today}`, kind: 'overdue', text: `${x.title} for ${x.module} is overdue (it was due ${T.nice(new Date(x.due))}). Mark it done or move it` });
  // calendar clashes in the next two days
  events ||= (await tryIt(() => calendar.upcoming(now, new Date(t + 2 * DAY)), { events: [] })).events || [];
  const ev = timed(events).map((e) => ({ ...e, s: T.parse(e.start).getTime(), e: T.parse(e.end).getTime() })).filter((e) => e.e > t).sort((a, b) => a.s - b.s);
  for (let i = 0; i < ev.length; i++) for (let j = i + 1; j < ev.length && ev[j].s < ev[i].e; j++) {
    if (ev[j].s >= ev[i].e || ev[i].title === ev[j].title) continue;
    out.push({ key: `clash:${ev[i].title}|${ev[i].start}|${ev[j].title}|${ev[j].start}`, kind: 'clash', text: `${ev[i].title} and ${ev[j].title} overlap on ${T.nice(new Date(ev[j].s))}` });
  }
  // deadlines bunched within a day of each other in the next week
  const week = open.filter((x) => x.due >= t && x.due - t < 7 * DAY).sort((a, b) => a.due - b.due);
  for (let i = 0; i + 1 < week.length; i++) if (week[i + 1].due - week[i].due < DAY) {
    out.push({ key: `bunch:${week[i].id}:${week[i + 1].id}`, kind: 'bunch', text: `${week[i].title} (${week[i].module}) and ${week[i + 1].title} (${week[i + 1].module}) are due within a day of each other, ${T.nice(new Date(week[i].due))}. Start the second early` });
  }
  // an exam within a week with no revision logged for it this week
  const log = studyLog(), since = addDays(-6, now);
  for (const x of week.filter(isExam)) if (minutes(log, since, x.module) < 30) out.push({ key: `norev:${x.id}:${today}`, kind: 'revision', text: `Your ${x.module} ${x.kind} is in ${daysTo(x.due)} day${daysTo(x.due) === 1 ? '' : 's'} and there is almost no revision for it logged this week` });
  // a day of the revision plan slipping by, said twice at most; and topics that no longer fit before the exam
  const rev = revision.summary(now), h = now.getHours();
  if (rev && rev.day === today) {
    const all = rev.blocks + rev.done_blocks, started = rev.done_blocks > 0 || minutes(log, today) >= 30;
    if (all >= 6 && h >= 14 && !started) out.push({ key: `behind:start:${today}`, kind: 'behind', text: `Nothing covered yet and today is a heavy day. Start with one block: ${rev.first}` });
    else if (all >= 6 && h >= 19 && rev.done_blocks < all / 2) out.push({ key: `behind:half:${today}`, kind: 'behind', text: `${rev.done_blocks} of today's ${all} study blocks are covered. Next: ${rev.first}. Tell Lyra what you did if it isn't noted` });
    if (rev.short_of_time.length) out.push({ key: `behind:fit:${today}`, kind: 'behind', text: `The revision plan no longer fits before the exam: ${rev.short_of_time.slice(0, 3).join(', ')}. Add an hour somewhere or drop something` });
  }
  // people not contacted for longer than their keep-in-touch interval (raised again every three days at most)
  for (const q of Object.values(data.load('people', {}))) {
    if (!q.cadence || !q.last) continue;
    const ds = Math.floor((t - new Date(q.last + 'T00:00').getTime()) / DAY);
    if (ds >= q.cadence) out.push({ key: `people:${low(q.name)}:${Math.floor(t / (3 * DAY))}`, kind: 'people', text: `You haven't been in touch with ${q.name} for ${ds} days` });
  }
  return out;
}

// ---------------------------------------------------------------- the evening review
async function eveningReview(now = new Date()) {
  const today = T.day(now), start = new Date(now).setHours(0, 0, 0, 0);
  const plan = await dayPlan();
  const log = studyLog(), done = minutes(log, today);
  const byMod = {};
  for (const e of log.filter((e) => e.date === today)) byMod[e.module] = (byMod[e.module] || 0) + e.minutes;
  const target = plan.study_target_min || 0;
  const missedFocus = plan.focus.filter((f) => !Object.keys(byMod).some((m) => sameModule(m, f.module))).map((f) => f.module);
  const dlDone = data.load('deadlines', []).filter((x) => x.done && x.doneAt >= start).map((x) => `${x.module}: ${x.title}`);
  const tomorrow = openDeadlines().filter((x) => x.due && T.day(new Date(x.due)) === addDays(1, now)).map((x) => `${x.module}: ${x.title} at ${T.hm(new Date(x.due))}`);
  const overdue = openDeadlines().filter((x) => x.due && x.due < now.getTime()).map((x) => `${x.module}: ${x.title}`);
  const habits = personal.listHabits(), hDone = habits.filter((h) => h.done_today).map((h) => h.name), hMissed = habits.filter((h) => !h.done_today).map((h) => h.name);
  const plannerDone = data.load('planner', []).filter((x) => x.done && x.doneAt >= start).map((x) => x.title);
  const fuDone = []; for (const q of Object.values(data.load('people', {}))) for (const f of q.follow_ups || []) if (f.done && f.done_on === today) fuDone.push(`${q.name}: ${f.text}`);
  const others = memory.logSince(start).filter((e) => e.by !== 'atlas').map((e) => `${e.by === 'claude' ? 'Claude' : e.by === 'lyra' ? 'Lyra' : 'You'}: ${e.text}`);
  const tasksDone = [...dlDone, ...plannerDone, ...fuDone];
  return { date: today, plan, revision: revision.summary(now), study: { minutes: done, target, by_module: byMod, missed_focus: missedFocus }, deadlines_done: dlDone, due_tomorrow: tomorrow, overdue, habits_done: hDone, habits_missed: hMissed, tasks_done: tasksDone, logged_by_claude_and_lyra: others.slice(-8), warnings: (await warnings(now)).map((w) => w.text) };
}
function eveningWords(r, A) {
  const s = r.study, parts = [];
  if (s.target) parts.push(`You studied ${spoken(s.minutes)} against a plan of ${spoken(s.target)}${s.minutes >= s.target ? '. Well done' : ''}.`);
  else if (s.minutes) parts.push(`You studied ${spoken(s.minutes)}.`);
  if (r.revision?.covered.length) parts.push(`You covered ${r.revision.covered.slice(0, 4).join(', ')}.`);
  if (r.revision?.left.length) parts.push(`${r.revision.left.reduce((n, x) => n + x.topics.length, 0)} of today's topics are still open; tell Lyra if you did them, and what is left moves to the next days by itself.`);
  else if (s.target && s.missed_focus.length) parts.push(`${s.missed_focus.join(' and ')} didn't get a look in.`);
  if (r.tasks_done.length) parts.push(`${r.tasks_done.length} thing${r.tasks_done.length === 1 ? '' : 's'} ticked off.`);
  if (r.habits_missed.length) parts.push(`Still open: ${r.habits_missed.join(', ')}.`);
  if (r.due_tomorrow.length) parts.push(`Due tomorrow: ${r.due_tomorrow.map((x) => x.split(': ')[1]).join('; ')}.`);
  if (r.overdue.length) parts.push(`${r.overdue.length} overdue.`);
  return `${A ? 'Good evening. How today went:' : 'Good evening. How today went:'} ${parts.join(' ') || 'A quiet day: nothing logged.'}`;
}

// ---------------------------------------------------------------- the weekly review
async function weeklyReview(now = new Date()) {
  const p = data.prefs(), since = addDays(-6, now), log = studyLog();
  const byMod = {};
  for (const e of log.filter((e) => e.date >= since)) byMod[e.module] = (byMod[e.module] || 0) + e.minutes;
  const total = Object.values(byMod).reduce((a, b) => a + b, 0);
  const days = data.load('days', {});
  const planned = Object.entries(days).filter(([d]) => d >= since && d <= T.day(now)).reduce((s, [, v]) => s + (v.plan?.study_target_min || 0), 0) || (+p.studyTargetMin || 0) * 7;
  const open = openDeadlines().filter((x) => x.due && x.due >= now.getTime());
  const exams = open.filter((x) => isExam(x) && x.due - now.getTime() < 56 * DAY).map((x) => ({ module: x.module, title: x.title, kind: x.kind, days: daysTo(x.due), date: T.nice(new Date(x.due)) }));
  const next14 = open.filter((x) => x.due - now.getTime() < 14 * DAY).map((x) => `${x.module}: ${x.title} (${T.nice(new Date(x.due))})`);
  // catch-up advice: modules with something coming that got little time this week
  const advice = [];
  const overdue = openDeadlines().filter((x) => x.due && x.due < now.getTime());
  for (const x of overdue.slice(0, 2)) advice.push(`Clear the overdue ${x.title} (${x.module}) first, or agree a new date`);
  const seen = new Set();
  for (const x of open.filter((x) => x.due - now.getTime() < 28 * DAY).sort((a, b) => a.due - b.due)) {
    if ([...seen].some((m) => sameModule(m, x.module))) continue;
    seen.add(x.module);
    const got = Object.entries(byMod).filter(([m]) => sameModule(m, x.module)).reduce((s, [, v]) => s + v, 0), d = daysTo(x.due);
    const want = isExam(x) ? (d <= 7 ? 90 : d <= 14 ? 60 : 30) : (d <= 7 ? 60 : 30); // a day, roughly
    if (got < want * 3) {
      const weak = data.load('planner', []).filter((t) => t.kind === 'topic' && !t.done && sameModule(t.module, x.module) && +t.value > 0 && +t.value <= 2).map((t) => t.title).slice(0, 3);
      advice.push(`${x.module}: ${got ? hrs(got) : 'nothing'} this week with ${x.title} in ${d} day${d === 1 ? '' : 's'}. Aim for about ${hrs(want)} a day${weak.length ? `, starting with ${weak.join(', ')}` : ''}`);
    }
    if (advice.length >= 5) break;
  }
  const habits = personal.listHabits().map((h) => `${h.name}: ${h.streak}-day streak`);
  const people = (await warnings(now, [])).filter((w) => w.kind === 'people').map((w) => w.text);
  return { from: since, to: T.day(now), study: { total_minutes: total, planned_minutes: planned, by_module: byMod }, exam_countdowns: exams, deadlines_next_14_days: next14, catch_up: advice, habits, people };
}
function weeklyWords(r, A) {
  const s = r.study, parts = [];
  parts.push(`This week you studied ${spoken(s.total_minutes)}${s.planned_minutes ? ` of the ${spoken(s.planned_minutes)} planned` : ''}.`);
  if (r.exam_countdowns.length) parts.push(`Exams: ${r.exam_countdowns.slice(0, 3).map((e) => `${e.module} in ${e.days} day${e.days === 1 ? '' : 's'}`).join(', ')}.`);
  if (r.catch_up.length) parts.push(`To catch up: ${r.catch_up[0]}.`);
  return `${A ? 'Your weekly review.' : 'Your weekly review.'} ${parts.join(' ')}`;
}

module.exports = { dayPlan, planWords, planFacts, warnings, eveningReview, eveningWords, weeklyReview, weeklyWords, hrs };
