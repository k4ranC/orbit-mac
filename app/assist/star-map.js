// The star map (src/apps/star-map.js): every exam a sun, every topic of the revision plan a star that lights up once it
// is covered and fades as it is forgotten. Worked out from revision.js: what was logged, when, and how each spoken
// "comeback" (a five-minute recall with no hints) went. It also tries a day off on a copy of the plan, changing nothing.
// Recall is an estimate from a standard forgetting curve, R = 1 / (1 + t / 9s): 90% left after s days, and every good
// comeback makes it last longer. It is not a test of what they know, so say "about".
const R = require('./revision');
const T = require('./time');

const DAY = 864e5, DUE = 0.85, A_DAY = 4; // a comeback is due under this recall, at most this many a day
const FIRST = 2, SHAKY = 1, PART = 1.5, GROW = 2.2; // days to 90% after covering, and what a good comeback does to it
const nextDay = (d, n = 1) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const recall = (m, at) => (m ? m.part / (1 + Math.max(0, (at - m.at) / DAY) / (9 * m.s)) : 0);

// how well a topic is held: { at: last gone over, s: days until 90% is left, part: how much of it was covered }, or null
function memory(s, t) {
  const seen = s.log.filter((e) => e.id === t.id).map((e) => ({ at: e.at, part: !!e.partly }));
  if (!seen.length && t.done_on) seen.push({ at: Date.parse(t.done_on + 'T18:00:00') });
  const share = t.left > 0 ? Math.max(0, 1 - t.left / t.blocks) : 1;
  if (!seen.length || !share) return null;
  const m = { at: seen.at(-1).at, s: t.left > 0 ? PART : t.shaky ? SHAKY : FIRST, part: share };
  for (const r of (t.recalls || []).filter((x) => x.at >= m.at)) {
    const waited = r.at - m.at >= DAY / 2; // twice in one afternoon doesn't make it last longer
    m.s = r.how === 'gone' ? 1 : r.how === 'hazy' ? Math.max(1, waited ? m.s * 1.2 : m.s) : waited ? m.s * GROW : m.s;
    m.at = r.at;
  }
  return m;
}
const ahead = (s, now) => s.exams.filter((e) => e.at > now.getTime()).sort((a, b) => a.at - b.at);
// what is worth saying out loud from memory today, most faded first
function due(s, now = new Date()) {
  const on = new Set(ahead(s, now).map((e) => e.module));
  return s.topics.filter((t) => on.has(t.module) && t.left <= 0)
    .map((t) => ({ t, r: recall(memory(s, t), now.getTime()) })).filter((x) => x.r && x.r < DUE).sort((a, b) => a.r - b.r).slice(0, A_DAY);
}

// Each day until the last exam, if the plan is kept to. off: days taken off, on the copy
function project(s, now, { off = [], comebacks = true } = {}) {
  s = structuredClone(s);
  const today = R.studyDay(now), exams = ahead(s, now);
  for (const d of off) if (d >= today) s.days[d] = { ...s.days[d], blocks: Object.fromEntries(Object.keys(s.days[d]?.blocks || {}).map((m) => [m, 0])), fixed: true };
  R.replan(s, now);
  const examDay = (e) => new Date(e.at).toISOString().slice(0, 10);
  const last = exams.length ? examDay(exams.at(-1)) : today, days = [];
  for (let d = today; d <= last && days.length < 120; d = nextDay(d)) days.push(d);
  const out = exams.map((e) => {
    const end = days.indexOf(examDay(e));
    const topics = s.topics.filter((t) => t.module === e.module && !t.expires).map((t) => ({ t, left: t.left, m: memory(s, t), track: [], back: [] }));
    for (let i = 0; i <= end; i++) {
      const at = now.getTime() + i * DAY;
      if (!i) for (const x of topics) x.track.push(Math.round(recall(x.m, at) * 100) / 100); // today as it is now
      if (comebacks && !off.includes(days[i]) && i < end) {
        const faded = topics.filter((x) => x.left <= 0 && x.m && recall(x.m, at) < DUE).sort((a, b) => recall(a.m, at) - recall(b.m, at));
        for (const x of faded.slice(0, A_DAY)) { x.back.push(i); x.m = { at, s: x.m.s * GROW, part: 1 }; }
      }
      // (what is planned for today isn't done yet: it counts from tomorrow)
      if (i) for (const p of s.plan[days[i - 1]] || []) {
        const x = topics.find((y) => y.t.id === p.id);
        if (!x) continue;
        x.left = Math.max(0, x.left - p.blocks);
        x.m = { at: at - DAY, s: x.left ? PART : FIRST, part: 1 - x.left / x.t.blocks };
      }
      if (i) for (const x of topics) x.track.push(Math.round(recall(x.m, at) * 100) / 100);
    }
    const ready = topics.length ? topics.reduce((n, x) => n + x.track.at(-1), 0) / topics.length : 0;
    return { exam: e, end, topics, ready: Math.round(ready * 100) };
  });
  return { s, today, days, exams: out };
}
const need = () => { const s = R.load(); if (!s?.topics?.length) throw new Error('There is no revision plan yet'); return s; };
const wholeDay = (d) => T.day(T.parse(d));

// what was done on a day, a line a topic: finished, part of it, how a comeback went, or also (not a topic of the plan)
function doneOn(s, d) {
  const by = new Map();
  for (const e of s.log.filter((x) => x.day === d)) { const k = e.id || e.title; if (by.get(k)?.how !== 'done') by.set(k, { title: e.title, how: !e.id ? 'also' : e.partly ? 'part done' : 'done' }); }
  for (const t of s.topics) for (const r of t.recalls || []) if (R.studyDay(new Date(r.at)) === d) by.set(`${t.id} again`, { title: t.title, how: `comeback, ${r.how}` });
  return [...by.values()];
}
const BACK = 14; // days gone by that can still be looked at
// everything the panel draws
function view({ days_off = [], comebacks = true } = {}, now = new Date()) {
  const kept = need(), off = [].concat(days_off).map(wholeDay), { s, today, days, exams } = project(kept, now, { off, comebacks });
  const name = (id) => s.topics.find((t) => t.id === id)?.title || id;
  const doneToday = doneOn(kept, today), past = [];
  for (let n = BACK; n; n--) { const d = nextDay(today, -n), done = doneOn(kept, d); if (done.length) past.push({ day: d, done }); }
  return {
    past, // the days before today with something done, oldest first
    today, block_minutes: s.block_minutes, now: now.getTime(),
    days: days.map((d, i) => ({ day: d, off: off.includes(d), free: !off.includes(d) && !!kept.days[d]?.fixed && !(s.plan[d] || []).length && !(d === today && doneToday.length), done: d === today ? doneToday : [], can_restore: !!kept.days[d]?.was, exam: exams.filter((x) => x.end === i).map((x) => x.exam.title), plan: (s.plan[d] || []).map((p) => ({ id: p.id, title: name(p.id), blocks: p.blocks })) })),
    exams: exams.map((x) => ({
      module: x.exam.module, short: s.short?.[x.exam.module] || x.exam.module, title: x.exam.title, day: x.end, ready: x.ready,
      topics: x.topics.map(({ t, track, back }) => ({ id: t.id, title: t.title, blocks: t.blocks, left: t.left, priority: t.priority, know: t.know || '', shaky: t.shaky || '', do: t.practise || '', exercises: (t.exercises || []).map((x) => ({ name: x.name, what: x.what || '', done: R.tried(kept, x) })), track, back })),
    })),
    does_not_fit: s.notes.short_of_time.map(name), left_out: s.notes.cut.map(name), extra: Math.max(0, ...Object.values(s.notes.extra)),
  };
}
// "what if I take Sunday off?", in words: nothing is changed
function whatIf({ days_off } = {}, now = new Date()) {
  const s = need(), today = R.studyDay(now), off = [...new Set([].concat(days_off || []).filter(Boolean).map(wholeDay))];
  if (!off.length) throw new Error('Which day off?');
  if (off.some((d) => d < today)) throw new Error('That day has gone');
  const a = project(s, now), b = project(s, now, { off }), name = (id) => s.topics.find((t) => t.id === id)?.title || id;
  const more = (k) => b.s.notes[k].filter((id) => !a.s.notes[k].includes(id)).map(name);
  const extra = Math.max(0, ...Object.values(b.s.notes.extra)), was = Math.max(0, ...Object.values(a.s.notes.extra));
  const lost = more('short_of_time'), cut = more('cut');
  return {
    only_a_try: 'Nothing was changed. If they want it, use revision_adjust with hours 0.',
    exam_day_recall: Object.fromEntries(a.exams.map((x, i) => [x.exam.title, `about ${x.ready}% now, about ${b.exams[i].ready}% with ${off.length > 1 ? 'those days' : 'that day'} off`])),
    ...(lost.length ? { no_longer_fits: lost } : {}), ...(cut.length ? { left_out_for_time: cut } : {}), ...(!lost.length && !cut.length ? { fits: 'Everything still fits' } : {}),
    ...(extra > was ? { longer_days: `up to ${extra} more block${extra === 1 ? '' : 's'} a subject on heavy days` } : {}),
  };
}
// for revision_today: what to go over out loud, before new work
const comebacks = (s, now) => due(s, now).map(({ t, r }) => ({ topic: t.title, module: s.short?.[t.module] || t.module, recall: `about ${Math.round(r * 100)}%`, know: t.know, ...(t.shaky ? { shaky: t.shaky } : {}) }));

module.exports = { view, whatIf, comebacks, due, memory, recall };
