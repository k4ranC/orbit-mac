// The revision plan: every exam topic on a day, what was covered, and the rest moved so it all still fits before each
// exam. Lyra, Claude and Atlas read and update it (tools revision_*). Kept in revision.json, in Orbit's data folder:
//   topics  { id, module, title, blocks, left, priority (1 = must, 2 = should, 3 = if there is time), not_before,
//             expires, know, practise, source, shaky, done_on }  in the order they are studied
//             exercises: [{ name, what, file, answers, done_on }], optional: worksheet questions, notebooks, mock questions
//   days    'YYYY-MM-DD' → { blocks: { module: n }, note, fixed (never given more), start, zone, was (before it was changed) }
//             recalls: each spoken comeback, { at, how: good | hazy | gone } (star-map.js works out what fades when)
//   log     what was covered, a line each, newest last
//   place   where the last session stopped: { id, topic, module, at_step, next, so_far, weak, at }, kept up while they study
//   plan    'YYYY-MM-DD' → [{ id, blocks }], made again by replan() after every change and on each new day
//   asks    weak points from study chats (study-notes.js), waiting to be asked: { id, topic, point, question, at }
// One block is 45 minutes. Two blocks of one module make a session, with a short break inside it and a longer one after.
// That is only how the work is estimated and put in the calendar: they study a whole topic at a time, with no timer.
const data = require('./data');
const T = require('./time');

const NAME = 'revision', NIGHT = 4; // a study day ends at 4 am, so work after midnight still counts for the day before
const MOST = 10; // blocks a day at the very most, when catching up
const low = (s) => String(s || '').trim().toLowerCase();
const load = () => data.load(NAME, null);
const has = () => !!load()?.topics?.length;
const studyDay = (now = new Date()) => { const d = new Date(now); d.setHours(d.getHours() - NIGHT); return T.day(d); };
const nextDay = (d, n = 1) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const niceDay = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const need = () => { const s = load(); if (!s?.topics?.length) throw new Error('There is no revision plan yet'); return s; };

// ---------------------------------------------------------------- time zones
// Days are the user's own days. Times follow the Mac's zone, except from a date in zones (exams sat somewhere else).
function zoneOf(s, d) { return s.days[d]?.zone || [...(s.zones || [])].reverse().find((z) => d >= z.from)?.zone || T.tz(); }
function offset(zone, ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}
function at(d, hm, zone) {
  const [h, m] = hm.split(':').map(Number), wall = Date.parse(d + 'T00:00:00Z') + (h * 60 + m) * 60e3;
  let t = wall - offset(zone, wall); t = wall - offset(zone, t);
  return t;
}
const clock = (ms, zone) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: zone });

// ---------------------------------------------------------------- making the plan
const covered = (s, day, module) => s.log.filter((e) => e.day === day && e.module === module).reduce((n, e) => n + (e.blocks || 0), 0);
const lastDay = (s, module) => { const e = s.exams.find((x) => x.module === module); return e ? new Date(e.at - 1).toISOString().slice(0, 10) : '9999'; };

// one module's topics put on days in order. extra: more blocks on each ordinary day; drop: the least important
// priority kept. → { plan, over (topics that didn't fit), cut (left out for time) }
function fill(s, module, today, extra, keep) {
  const end = lastDay(s, module), plan = {}, over = [], cut = [];
  const rest = [];
  for (const t of s.topics) {
    if (t.module !== module || t.left <= 0 || (t.expires && today > t.expires)) continue;
    if (t.priority > keep) cut.push(t.id); else rest.push({ id: t.id, left: t.left, nb: t.not_before || '', exp: t.expires || '' });
  }
  for (let d = today; d <= end && rest.length; d = nextDay(d)) {
    const day = s.days[d];
    if (!day) continue;
    let cap = day.blocks[module] || 0;
    if (cap && extra && !day.fixed) {
      const others = Object.entries(day.blocks).reduce((n, [m, b]) => n + (m === module ? 0 : b), 0);
      cap = Math.max(cap, Math.min(cap + extra, MOST - others));
    }
    if (d === today) cap -= covered(s, d, module);
    for (let i = 0; i < rest.length && cap > 0;) {
      const t = rest[i];
      if (t.exp && d > t.exp) { rest.splice(i, 1); continue; } // a light-day recap whose day has gone
      if (t.nb > d) { i++; continue; }
      const n = Math.min(cap, t.left);
      (plan[d] ||= []).push({ id: t.id, blocks: n });
      cap -= n; t.left -= n;
      if (t.left <= 0) rest.splice(i, 1);
    }
  }
  for (const t of rest) if (!t.exp) over.push({ id: t.id, blocks: t.left });
  return { plan, over, cut };
}
// Everything still to do, from today on. When it no longer fits: an extra block on ordinary days, then the
// "if there is time" work goes, then two extra blocks, then the "should" work. What is a must is never dropped: if even
// that doesn't fit it is reported in short_of_time.
function replan(s, now = new Date()) {
  const today = studyDay(now), before = s.plan || {}, plan = {}, notes = { extra: {}, cut: [], short_of_time: [] };
  for (const [d, l] of Object.entries(before)) if (d < today) plan[d] = l; // days gone by are kept as they were
  for (const module of new Set(s.topics.map((t) => t.module))) {
    let r = null, extra = 0;
    for (const [e, keep] of [[0, 3], [1, 3], [1, 2], [2, 2], [2, 1]]) { r = fill(s, module, today, e, keep); extra = e; if (!r.over.length) break; }
    for (const [d, l] of Object.entries(r.plan)) (plan[d] ||= []).push(...l);
    if (extra && Object.keys(r.plan).length) notes.extra[module] = extra;
    notes.cut.push(...r.cut);
    notes.short_of_time.push(...r.over.map((o) => o.id));
  }
  for (const d of Object.keys(plan).filter((x) => x >= today)) { // the lists read in the order the day is studied
    const mod = (x) => s.topics.find((t) => t.id === x.id).module, order = moduleOrder(s, d, [...new Set(plan[d].map(mod))]);
    plan[d].sort((a, b) => order.indexOf(mod(a)) - order.indexOf(mod(b)));
  }
  s.grouped = true;
  s.plan = plan; s.notes = notes; s.planned_on = today; s.zone = T.tz();
  return s;
}
const firstDay = (plan, id, from) => Object.keys(plan).filter((d) => d >= from).sort().find((d) => plan[d].some((x) => x.id === id)) || null;
// what a change moved, in words: { moved, cut, back, longer_days, short_of_time }
function difference(s, old, oldNotes, today) {
  const name = (id) => s.topics.find((t) => t.id === id)?.title || id, later = [], sooner = [];
  for (const t of s.topics) {
    const a = firstDay(old, t.id, today), b = firstDay(s.plan, t.id, today);
    if (a && b && a !== b) (b > a ? later : sooner).push(`${t.title}: ${niceDay(a)} to ${niceDay(b)}`);
  }
  const few = (l) => (l.length > 6 ? [...l.slice(0, 6), `and ${l.length - 6} more`] : l);
  const out = {}, cut = s.notes.cut.filter((id) => !(oldNotes?.cut || []).includes(id));
  if (later.length) out.moved_later = few(later);
  if (sooner.length) out.moved_sooner = few(sooner);
  if (cut.length) out.left_out_for_time = cut.map(name);
  if (Object.keys(s.notes.extra).length) out.longer_days = Object.entries(s.notes.extra).map(([m, n]) => `up to ${n} more block${n === 1 ? '' : 's'} of ${m} on heavy days`);
  if (s.notes.short_of_time.length) out.does_not_fit = s.notes.short_of_time.map(name);
  return Object.keys(out).length ? out : 'Nothing else had to move';
}
let changed = () => {}; // set by revision-calendar.js: put the new times in the calendar
function change(f, now = new Date()) {
  const s = need(), today = studyDay(now), old = structuredClone(s.plan || {}), notes = s.notes;
  const r = f(s, today) || {};
  replan(s, now);
  data.save(NAME, s);
  const { retimed, ...said } = r;
  changed(retimed);
  return { ...said, rest_of_plan: difference(s, old, notes, today) };
}
// a new day (or a new time zone): yesterday's unfinished topics move by themselves. → the change, or null
function rollover(now = new Date()) {
  const s = load();
  if (!s?.topics?.length || (s.grouped && s.planned_on === studyDay(now) && s.zone === T.tz())) return null;
  // a plan from when modules took turns: its days with two modules are timed again, so events dragged there are let go
  const retimed = s.grouped ? [] : Object.keys(s.plan || {}).filter((d) => d >= studyDay(now) && new Set(s.plan[d].map((x) => s.topics.find((t) => t.id === x.id)?.module)).size > 1);
  const r = change(() => ({ retimed }), now);
  if (typeof r.rest_of_plan !== 'string') data.update(NAME, null, (x) => { x.overnight = { day: x.planned_on, ...r.rest_of_plan }; });
  return r;
}

// ---------------------------------------------------------------- a day's sessions, with times
// A day is one module at a time: all of its blocks, then all of the next one's, never back and forth. A module sat that
// day goes first (its revision has to come before the exam), then any given a later start of its own, and otherwise the
// one already begun today is finished before the other.
function moduleOrder(s, d, modules) {
  const day = s.days[d] || {}, zone = zoneOf(s, d), begins = day.start || s.day_start;
  const exam = (m) => s.exams.find((e) => e.module === m && T.day(new Date(e.at)) === d)?.at || 8.64e15;
  const from = (m) => at(d, day.starts?.[m] || begins, zone);
  return [...modules].sort((a, b) => exam(a) - exam(b) || from(a) - from(b) || (b === day.last) - (a === day.last));
}
// [{ key, module, start, end, zone, blocks: [{ start, end, id }] }]: in sessions of two blocks, module after module
function sessions(s, d) {
  const list = s.plan?.[d] || [], zone = zoneOf(s, d), day = s.days[d] || {};
  if (!list.length) return [];
  const by = new Map();
  for (const x of list) { const m = s.topics.find((t) => t.id === x.id).module; if (!by.has(m)) by.set(m, []); for (let i = 0; i < x.blocks; i++) by.get(m).push(x.id); }
  // a timed paper is done in one go: its blocks stay together, with no break inside
  const solid = (id) => s.topics.find((t) => t.id === id)?.kind === 'timed' && list.find((x) => x.id === id).blocks > 2;
  const chunks = [...by].map(([module, ids]) => {
    const c = [];
    for (let i = 0; i < ids.length;) { const one = solid(ids[i]), n = one ? ids.filter((x) => x === ids[i]).length : ids[i + 1] && !solid(ids[i + 1]) ? 2 : 1; c.push({ module, one, ids: ids.slice(i, i + n) }); i += n; }
    return c;
  });
  const order = moduleOrder(s, d, [...by.keys()]).flatMap((m) => chunks.find((c) => c[0].module === m));
  // once something is covered, what is left of the day follows on from then
  let t = Math.max(at(d, day.start || s.day_start, zone), day.resume || 0), done = 0, eaten = false;
  const night = at(nextDay(d), `0${NIGHT}:00`, zone);
  return order.map((o, i) => {
    if (day.starts?.[o.module]) t = Math.max(t, at(d, day.starts[o.module], zone));
    const blocks = o.ids.map((id, j) => { if (j && !o.one) t += s.short_break * 60e3; const start = t; t += s.block_minutes * 60e3; return { start, end: t, id }; });
    done += o.ids.length;
    const out = { key: `${d}/${day.part || 0}-${i + 1}`, day: d, module: o.module, zone, start: blocks[0].start, end: t, one: !!o.one, blocks };
    // the long break, or a meal once four blocks are done
    if (!eaten && done >= 4) { t += s.meal_break * 60e3; eaten = true; } else t += s.long_break * 60e3;
    return out;
  }).filter((x) => x.start < night); // too late for today: still to do, and it moves with the new day
}
const short = (s, m) => s.short?.[m] || m;
// ---- exercises: optional, ticked off one by one, and never holding a topic back. One noted by name with revision_log's
// also (before revision_exercise was there) counts as well.
const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const nameWords = (x) => low(x).replace(new RegExp(`\\b(${NUMBERS.join('|')})\\b`, 'g'), (w) => NUMBERS.indexOf(w)).replace(/\b(worksheet|notebook|tutorial)s\b/g, '$1').replace(/\b(?:questions?|q)\s*\.?\s*(?=\d)/g, 'q').replace(/[^a-z0-9.]+/g, ' ').replace(/\.(?=\s|$)/g, '').split(' ').filter((w) => w && !['the', 'a', 'of', 'and', 'on', 'from', 'in', 'exercise', 'exercises'].includes(w));
const sameName = (a, b) => nameWords(a).join(' ') === nameWords(b).join(' ');
const inLog = (e, x) => !e.id && sameName(e.title, x.name);
const tried = (s, x) => !!x.done_on || s.log.some((e) => inLog(e, x));
const allExercises = (s) => s.topics.flatMap((t) => (t.exercises || []).map((x) => ({ t, x })));
function findExercise(s, what, today) {
  const q = nameWords(what);
  if (!q.length) throw new Error('Which exercise?');
  const all = allExercises(s), exact = all.filter(({ x }) => sameName(x.name, what));
  if (exact.length) return exact[0];
  let hit = all.filter(({ x }) => { const n = nameWords(x.name); return q.every((w) => n.includes(w)); });
  if (hit.length > 1) { const now = new Set((s.plan[today] || []).map((p) => p.id)), here = hit.filter(({ t }) => now.has(t.id)); if (here.length === 1) hit = here; }
  if (!hit.length) throw new Error(`No exercise in the plan is called "${what}"`);
  if (hit.length > 1) throw new Error(`Which one is "${what}": ${hit.slice(0, 5).map(({ x }) => x.name).join(', or ')}?`);
  return hit[0];
}
// tick some off, take a tick back, or (with neither) list them: a module's, a topic's, or today's
function exercise({ done, undo, module = '', topic = '' } = {}, now = new Date()) {
  const s = need(), today = studyDay(now), list = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(String);
  // all are looked up first, so a name that isn't clear changes nothing
  const on = list(done).map((x) => findExercise(s, x, today).x), off = list(undo).map((x) => findExercise(s, x, today).x);
  if (on.length || off.length) {
    for (const x of on) x.done_on ||= today;
    for (const x of off) { delete x.done_on; s.log = s.log.filter((e) => !inLog(e, x)); }
    data.save(NAME, s); // (nothing moves in the plan, so the calendar stays as it is)
    return { ...(on.length ? { ticked: on.map((x) => x.name) } : {}), ...(off.length ? { not_ticked: off.map((x) => x.name) } : {}), ticked_in_all: exerciseCount(s) };
  }
  const m = low(module), byShort = s.topics.some((x) => low(short(s, x.module)) === m), t = topic ? find(s, topic, today) : null, planned = new Set((s.plan[today] || []).map((p) => p.id));
  const mine = s.topics.filter((x) => x.exercises?.length && (t ? x === t : !m ? planned.has(x.id) : byShort ? low(short(s, x.module)) === m : low(x.module).includes(m)));
  return { ticked: exerciseCount(s), topics: mine.map((x) => ({ topic: x.title, ...exercisesOut(s, x) })) };
}
const exerciseCount = (s) => { const out = {}; for (const { t, x } of allExercises(s)) { const c = (out[short(s, t.module)] ||= [0, 0]); c[1]++; if (tried(s, x)) c[0]++; } return Object.fromEntries(Object.entries(out).map(([k, [n, all]]) => [k, `${n} of ${all}`])); };
function exercisesOut(s, t) {
  const l = t.exercises || [], done = l.filter((x) => tried(s, x)), left = l.filter((x) => !done.includes(x));
  return { ...(left.length ? { to_try: left.map((x) => x.name) } : {}), ...(done.length ? { ticked: done.map((x) => x.name) } : {}) };
}
function topicOut(s, t, blocks) {
  return { topic: t.title, module: short(s, t.module), blocks, ...(blocks < t.left ? { continues: 'more of it on a later day' } : {}), know: t.know, practise: t.practise, ...(t.exercises?.length ? { exercises: exercisesOut(s, t) } : {}), read: t.source, ...(t.shaky ? { shaky: t.shaky } : {}) };
}
const LATER = 3600e3; // a weak point is asked in a later session, not the one it came from
const askable = (s, now) => (s.asks || []).filter((a) => now.getTime() - a.at >= LATER);
// covered by talking only: the first exercise still to try of each covered topic, latest topic first
const missed = (s) => s.topics.filter((t) => t.left <= 0 && t.exercises?.length && !t.exercises.some((x) => tried(s, x))).sort((a, b) => String(b.done_on || '').localeCompare(String(a.done_on || ''))).map((t) => `${t.exercises[0].name} (${t.title})`);
const PACE = 'One whole topic at a time, however long it takes, then offer a short break with no set length and go on when they say they are ready. blocks and times are only estimates. No timer, and nothing said about time being up, unless they ask for a timer. This wins over any timing in rules.';
function dayView({ day } = {}, now = new Date()) {
  const s = need(), today = studyDay(now), d = day ? T.day(T.parse(day)) : today;
  const l = s.plan[d] || [], ss = sessions(s, d), log = s.log.filter((e) => e.day === d);
  const shaky = s.topics.filter((t) => t.shaky);
  const packs = require('./night').names(now).filter((n) => l.some((x) => s.topics.find((t) => t.id === x.id).title === n));
  const heavy = l.reduce((n, x) => n + x.blocks, 0);
  return {
    day: niceDay(d), today: d === today, ...(d === today && leftOff(s, now) ? { left_off: leftOff(s, now) } : {}), note: s.days[d]?.note || (heavy >= 6 ? 'Heavy day' : ''),
    exams_ahead: s.exams.filter((e) => e.at > now).map((e) => `${e.title}: ${Math.ceil((e.at - now) / 864e5)} days`),
    ...(packs.length ? { packs_ready: packs } : {}), // study_pack has them (night.js)
    ...(d === today ? { comebacks: require('./star-map').comebacks(s, now) } : {}),
    ...(d === today && askable(s, now).length ? { ask_again: askable(s, now).slice(0, 5).map((a) => ({ topic: a.topic, struggled_with: a.point, question: a.question })) } : {}),
    covered: log.map((e) => `${e.title}${e.partly ? ' (part)' : ''}${e.note ? `: ${e.note}` : ''}`),
    still_to_do: l.map((x) => topicOut(s, s.topics.find((t) => t.id === x.id), x.blocks)),
    times: ss.map((x) => `${clock(x.start, x.zone)} to ${clock(x.end, x.zone)} ${short(s, x.module)}: ${[...new Set(x.blocks.map((b) => s.topics.find((t) => t.id === b.id).title))].join(', then ')}`),
    ...(d === today && missed(s).length ? { untried_from_covered_topics: missed(s).slice(0, 5) } : {}),
    ...(d === today && s.overnight?.day === today ? { moved_since_yesterday: s.overnight } : {}),
    ...(shaky.length ? { go_over_again: shaky.map((t) => `${t.title}: ${t.shaky}`).slice(0, 8) } : {}),
    rules: s.rules, pace: PACE,
  };
}
// the whole plan, a line a day (or one module's)
function overview({ module = '', from = '', to = '' } = {}, now = new Date()) {
  const s = need(), today = studyDay(now), m = low(module);
  const mine = (t) => !m || low(t.module).includes(m) || low(short(s, t.module)) === m || low(short(s, t.module)).startsWith(m);
  const last = s.exams.reduce((x, e) => Math.max(x, e.at), 0), days = [];
  const start = from ? T.day(T.parse(from)) : today, end = to ? T.day(T.parse(to)) : new Date(last).toISOString().slice(0, 10);
  for (let d = start; d <= end; d = nextDay(d)) {
    const l = (s.plan[d] || []).map((x) => ({ x, t: s.topics.find((t) => t.id === x.id) })).filter(({ t }) => mine(t));
    if (!l.length && !s.days[d]?.note) continue;
    days.push(`${niceDay(d)}: ${l.map(({ x, t }) => `${short(s, t.module)} ${t.title} (${x.blocks})`).join('; ') || s.days[d].note}`);
  }
  const count = (l) => ({ topics: l.length, done: l.filter((t) => t.left <= 0).length, blocks_left: l.reduce((n, t) => n + Math.max(0, t.left), 0) });
  const name = (id) => s.topics.find((t) => t.id === id).title;
  return {
    progress: Object.fromEntries([...new Set(s.topics.map((t) => t.module))].filter((x) => mine({ module: x })).map((x) => [short(s, x), count(s.topics.filter((t) => t.module === x))])),
    ...(allExercises(s).length ? { exercises_ticked: exerciseCount(s) } : {}),
    days, ...(s.notes.cut.length ? { left_out_for_time: s.notes.cut.map(name) } : {}), ...(s.notes.short_of_time.length ? { does_not_fit: s.notes.short_of_time.map(name) } : {}),
  };
}

// ---------------------------------------------------------------- what was covered
const words = (x) => low(x).replace(/[^a-z0-9.\u0370-\u03ff]+/g, ' ').split(' ').filter((w) => w.length > 1 && !['the', 'and', 'of', 'to', 'in', 'on', 'for', 'with', 'my', 'some', 'nn', 'alg', 'hpc'].includes(w));
// the topic they mean: its id, its title, or most of the words. Today's come first. Several as good: asks which
function find(s, what, today) {
  const q = low(what), exact = s.topics.find((t) => t.id === q || low(t.title) === q);
  if (exact) return exact;
  const ws = words(what);
  if (!ws.length) throw new Error('Which topic?');
  const now = new Set((s.plan[today] || []).map((x) => x.id));
  const scored = s.topics.map((t) => {
    const title = words(t.title), all = words(`${t.title} ${t.know} ${t.source}`);
    const hit = (l, w) => l.some((x) => x === w || (w.length > 3 && (x.startsWith(w) || (x.length > 3 && w.startsWith(x)))));
    const inTitle = ws.filter((w) => hit(title, w)).length, n = ws.filter((w) => hit(all, w)).length;
    return { t, score: n / ws.length < 0.6 ? 0 : (inTitle * 3 + n) / ws.length + (now.has(t.id) ? 1.5 : 0) + (t.left > 0 ? 0.3 : 0) };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  if (!scored.length) throw new Error(`No topic in the plan matches "${what}". Put it in also if it was something else`);
  const close = scored.filter((x) => x.score > scored[0].score - 0.3);
  if (close.length > 1) throw new Error(`Which one is "${what}": ${close.slice(0, 5).map((x) => x.t.title).join(', or ')}?`);
  return scored[0].t;
}
// ---- the place: the exact step a session is on, so another conversation (on the phone too) carries on from there even
// if this one was cut off. so_far is what was covered in the session, for when it ends or wasn't logged
function place({ topic, at_step, next, so_far, weak } = {}, now = new Date()) {
  const s = need(), text = (x, n = 400) => String(x || '').trim().slice(0, n);
  if (!text(at_step)) throw new Error('Which step or question are they on?');
  let t = null;
  try { t = find(s, topic, studyDay(now)); } catch {} // something that isn't in the plan has a place too
  s.place = { id: t?.id || '', topic: t?.title || text(topic, 120), module: t?.module || '', at_step: text(at_step), next: text(next), so_far: text(so_far, 600), weak: text(weak), at: now.getTime() };
  data.save(NAME, s);
  return { kept: s.place.topic, ...(s.place.module ? { chat: s.place.module } : {}) };
}
const LOGGED = 2 * 3600e3; // logged up to this long before the last step was noted: the same session
function leftOff(s, now = new Date()) {
  const last = s.log.at(-1), p = s.place;
  const when = (ms) => { const d = Math.round((Date.parse(studyDay(now)) - Date.parse(studyDay(new Date(ms)))) / 864e5); return `${d < 1 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`} at ${clock(ms, zoneOf(s, studyDay(now)))}`; };
  if (!p || (last && last.id && last.id !== p.id && last.at > p.at)) { // no step was noted since
    const e = [...s.log].reverse().find((x) => x.id), t = e && s.topics.find((x) => x.id === e.id);
    return e ? { when: when(e.at), topic: e.title, finished: !t || t.left === 0, note: e.note || '', ...(t?.shaky ? { weak: t.shaky } : {}) } : null;
  }
  const t = s.topics.find((x) => x.id === p.id), logged = s.log.some((e) => e.at > p.at - LOGGED && (!p.id || e.id === p.id));
  return { when: when(p.at), topic: p.topic, module: short(s, p.module), ...(t ? { finished: t.left === 0 } : {}), stopped_at: p.at_step, next: p.next, covered_then: p.so_far, weak: p.weak || t?.shaky || '',
    ...(logged ? {} : { not_logged: 'That session ended before it was logged. Tell them what was covered, then call revision_log with it.' }) };
}
const items = (v) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => String(x).trim()).filter(Boolean);
// covered: finished; partly: started, blocks_left of it still to do (half if not said); shaky: covered or not, needs
// another look; not_done: ticked off by mistake; also: something that isn't in the plan
function log({ covered: done, partly, shaky, not_done, also, note = '', blocks_left } = {}, now = new Date()) {
  const lists = { done: items(done), partly: items(partly), shaky: items(shaky), undo: items(not_done), also: items(also) };
  if (!Object.values(lists).some((l) => l.length)) throw new Error('What was covered? Give topics in covered, partly, shaky or also');
  return change((s, today) => {
    // all are looked up first, so a name that isn't clear changes nothing
    const got = Object.fromEntries(['done', 'partly', 'shaky', 'undo'].map((k) => [k, lists[k].map((x) => find(s, x, today))]));
    const time = now.getTime(), add = (t, blocks, partlyDone) => s.log.push({ day: today, at: time, id: t.id, module: t.module, title: t.title, blocks, ...(partlyDone ? { partly: true } : {}), ...(note ? { note: String(note).slice(0, 300) } : {}) });
    for (const t of got.done) if (t.left > 0) { add(t, t.left); t.left = 0; t.done_on = today; }
    for (const t of got.partly) {
      const n = Math.max(1, Math.min(t.blocks, Math.round(+blocks_left) || Math.ceil(t.left / 2)));
      add(t, Math.max(0, t.left - n), true); t.left = n; delete t.done_on;
    }
    for (const t of got.undo) { s.log = s.log.filter((e) => e.id !== t.id); t.left = t.blocks; delete t.done_on; delete t.recalls; }
    for (const t of got.done) if (!got.shaky.includes(t)) delete t.shaky;
    for (const t of got.shaky) t.shaky = String(note || 'needs another look').slice(0, 200);
    for (const x of lists.also) s.log.push({ day: today, at: time, id: '', module: '', title: x.slice(0, 200), blocks: 0, ...(note ? { note: String(note).slice(0, 300) } : {}) });
    const names = (l) => l.map((t) => t.title);
    if (got.done.length || got.partly.length) {
      const x = (s.days[today] ||= { blocks: {} });
      x.resume = Math.ceil((now.getTime() + s.short_break * 60e3) / 300e3) * 300e3; x.part = (x.part || 0) + 1; x.last = [...got.done, ...got.partly].at(-1).module;
    }
    replan(s, now);
    const next = (s.plan[today] || []).map((x) => s.topics.find((t) => t.id === x.id).title);
    return { ...(got.done.length ? { covered: names(got.done) } : {}), ...(got.partly.length ? { partly: got.partly.map((t) => `${t.title}, ${t.left} block${t.left === 1 ? '' : 's'} left`) } : {}), ...(got.shaky.length ? { shaky: names(got.shaky) } : {}), ...(got.undo.length ? { back_to_do: names(got.undo) } : {}), ...(lists.also.length ? { also: lists.also } : {}), still_to_do_today: next.length ? next : 'All done for today' };
  }, now);
}

// how a spoken comeback went: a covered topic said again from memory, with no hints
function recalled({ topic, how, note = '' } = {}, now = new Date()) {
  if (!['good', 'hazy', 'gone'].includes(how)) throw new Error('how is good, hazy or gone');
  const s = need();
  // a weak point from a study chat, asked again: it goes once they have it, whether or not its topic is finished
  const asked = (s.asks || []).filter((a) => low(a.topic) === low(topic) || (a.id && a.id === low(topic)));
  if (asked.length) {
    if (how === 'good') s.asks = s.asks.filter((a) => !asked.includes(a));
    const t = exactly(s, asked[0].topic);
    if (!t || t.left > 0) {
      if (t && how === 'good') delete t.shaky;
      data.save(NAME, s);
      return { noted: `${asked[0].topic}: ${how}` };
    }
  }
  const t = find(s, topic, studyDay(now));
  if (t.left > 0) throw new Error(`${t.title} isn't finished yet, so it isn't a comeback: use revision_log for what they cover`);
  t.recalls = [...(t.recalls || []), { at: now.getTime(), how }].slice(-20);
  if (how === 'good') delete t.shaky; else t.shaky = String(note || t.shaky || (how === 'gone' ? 'had gone when asked from memory' : 'hazy from memory')).slice(0, 200);
  data.save(NAME, s);
  const left = require('./star-map').comebacks(s, now);
  return { noted: `${t.title}: ${how}`, comebacks_left_today: left.length ? left.map((x) => x.topic) : 'None' };
}

// ---------------------------------------------------------------- study chats (study-notes.js)
const exactly = (s, what) => s.topics.find((t) => t.id === low(what) || low(t.title) === low(what));
// what of a drafted note isn't in the plan already (revision_log may have been called during the conversation)
function newFromChat({ covered, struggled, from }) {
  const s = need();
  const logged = (c) => { const t = exactly(s, c.topic); return (t && t.left <= 0) || s.log.some((e) => e.at >= from && (t ? e.id === t.id : low(e.title) === low(c.topic))); };
  return { from, covered: covered.filter((c) => !logged(c)), struggled };
}
// the note, once they have pressed Log it
function fromChat(draft, now = new Date()) {
  const { covered, struggled } = newFromChat(draft), s0 = need();
  const lists = { covered: [], partly: [], also: [] };
  for (const c of covered) { const t = exactly(s0, c.topic); if (t) lists[c.status === 'covered' ? 'covered' : 'partly'].push(t.title); else lists.also.push(c.topic); }
  if (Object.values(lists).some((l) => l.length)) log(lists, now);
  if (struggled.length) {
    const s = need();
    for (const w of struggled) {
      const t = exactly(s, w.topic), topic = t?.title || w.topic;
      if (t) t.shaky = w.point.slice(0, 200);
      s.asks = [...(s.asks || []).filter((a) => a.topic !== topic || a.point !== w.point), { id: t?.id || '', topic, point: w.point, question: w.question, at: now.getTime() }].slice(-30);
    }
    data.save(NAME, s);
  }
  const n = covered.length, w = struggled.length;
  return `Logged ${n} topic${n === 1 ? '' : 's'}${w ? `, and ${w} weak point${w === 1 ? '' : 's'} to ask you again` : ''}.`;
}

// ---------------------------------------------------------------- changing a day
// restore: put the day back as the plan first had it. hours: study that day in all (0 = off), shared as planned; start: "HH:MM"; zone: from this day on (they travelled)
function adjust({ day, hours, start, zone, exam_module, exam_time, restore } = {}, now = new Date()) {
  return change((s, today) => {
    const out = {};
    if (exam_time) {
      const e = s.exams.find((x) => exam_module && (low(x.module).includes(low(exam_module)) || low(short(s, x.module)) === low(exam_module)));
      if (!e) throw new Error('Which exam?');
      const m = String(exam_time).match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})$/);
      if (!m) throw new Error('exam_time is YYYY-MM-DDTHH:MM, in this Mac\'s time');
      e.at = at(m[1], m[2], T.tz());
      out.exam = `${e.title}: ${niceDay(m[1])} at ${m[2]}`;
    }
    if (day || hours != null || start || zone || restore) {
      const d = day ? T.day(T.parse(day)) : today;
      if (d < today) throw new Error('That day has gone');
      const x = (s.days[d] ||= { blocks: {} });
      if (restore) {
        if (!x.was) throw new Error('That day hasn\'t been changed');
        const { blocks, fixed, note } = x.was; // what was already covered that day is still counted (covered(), above)
        Object.assign(x, { blocks, fixed, note }); delete x.was;
        out.day = `${niceDay(d)}: back as it was`;
      } else if (hours != null && hours !== '') {
        x.was ||= { blocks: { ...x.blocks }, fixed: x.fixed, note: x.note };
        const want = Math.max(0, Math.min(MOST, Math.round((+hours * 60) / s.block_minutes)));
        const open = s.exams.filter((e) => new Date(e.at).toISOString().slice(0, 10) >= d).sort((a, b) => a.at - b.at).map((e) => e.module);
        let mods = Object.keys(x.blocks).filter((m) => x.blocks[m] > 0);
        if (!mods.length) mods = open.slice(0, 2);
        const doneNow = d === today ? Object.fromEntries(mods.map((m) => [m, covered(s, d, m)])) : {};
        const total = mods.reduce((n, m) => n + (x.blocks[m] || 0), 0), blocks = {};
        let left = want;
        mods.forEach((m, i) => { const n = i === mods.length - 1 ? left : Math.min(left, Math.round(total ? (want * x.blocks[m]) / total : want / mods.length)); blocks[m] = n + (doneNow[m] || 0); left -= n; });
        x.blocks = blocks; x.fixed = true; x.note = want ? `${+hours} hours, as you asked` : 'Day off';
        out.day = `${niceDay(d)}: ${want ? `${want} blocks${d === today ? ' from now' : ''}` : 'off'}`;
      }
      if (start) { if (!/^\d{1,2}:\d{2}$/.test(start)) throw new Error('start is HH:MM'); x.start = start.padStart(5, '0'); delete x.resume; out.retimed = d; out.start = `${niceDay(d)} starts at ${x.start}`; }
      if (zone) {
        try { new Intl.DateTimeFormat('en', { timeZone: zone }); } catch { throw new Error('zone is a name like Europe/London'); }
        s.zones = [...(s.zones || []).filter((z) => z.from < d), { from: d, zone }]; out.zone = `Times from ${niceDay(d)} are in ${zone}`;
      }
    }
    if (!Object.keys(out).length) throw new Error('What should change: hours, start or zone of a day, or an exam time?');
    return out;
  }, now);
}

// ---------------------------------------------------------------- for the day's plan, the review and warnings (planning.js)
function summary(now = new Date()) {
  const s = load();
  if (!s?.topics?.length) return null;
  const d = studyDay(now), l = s.plan[d] || [], done = s.log.filter((e) => e.day === d);
  const blocks = l.reduce((n, x) => n + x.blocks, 0), doneBlocks = done.reduce((n, e) => n + (e.blocks || 0), 0);
  const mods = {};
  for (const x of l) { const t = s.topics.find((y) => y.id === x.id); (mods[t.module] ||= []).push(t.title); }
  return { day: d, minutes: (blocks + doneBlocks) * s.block_minutes, blocks, done_blocks: doneBlocks, covered: done.map((e) => `${e.title}${e.partly ? ' (part)' : ''}`), left: Object.entries(mods).map(([module, topics]) => ({ module, topics })), first: l.length ? s.topics.find((t) => t.id === l[0].id).title : '', short_of_time: s.notes.short_of_time.map((id) => s.topics.find((t) => t.id === id).title) };
}
// the module meant by what a study session was started on: its name, its short name, or a topic of it; '' when none
function moduleOf(said, now = new Date()) {
  const s = load(), m = low(said);
  if (!s?.topics?.length || !m) return '';
  const all = [...new Set(s.topics.map((t) => t.module))];
  const hit = all.find((x) => low(short(s, x)) === m || low(x) === m) || all.find((x) => m.length > 3 && (low(x).includes(m) || m.includes(low(x))));
  if (hit) return hit;
  try { return find(s, said, studyDay(now)).module; } catch { return ''; }
}
// the plan's own rhythm for a module in it, for a timer they asked for without saying how long (desk.js), or null
function rhythm(module) {
  const s = load(), m = low(module);
  if (!s?.topics?.length || !m) return null;
  const mine = [...new Set(s.topics.map((t) => t.module))].some((x) => low(x).includes(m) || m.includes(low(x)) || low(short(s, x)) === m);
  return mine ? { minutes: s.block_minutes, break_minutes: s.short_break, long_break: s.long_break, blocks: 2 } : null;
}
// what the calendar should hold from today on (revision-calendar.js)
function wanted(now = new Date()) {
  const s = load();
  if (!s?.topics?.length) return [];
  const today = studyDay(now), out = [];
  for (const d of Object.keys(s.plan).filter((x) => x >= today).sort()) {
    for (const x of sessions(s, d)) {
      const ids = [...new Set(x.blocks.map((b) => b.id))], ts = ids.map((id) => s.topics.find((t) => t.id === id));
      out.push({
        key: x.key, start: x.start, end: x.end, title: `${short(s, x.module)}: ${ts.map((t) => t.title).join(' + ')}`,
        description: [...ts.map((t) => `${t.title}\nKnow: ${t.know}\nDo: ${t.practise}\nRead: ${t.source}`), `${x.one ? 'In one go, no breaks, like the exam' : 'The time is only a guide: finish a whole topic, take a break, go on when you are ready'}.\nTell Lyra what you covered and the rest of the plan moves by itself.`].join('\n\n'),
      });
    }
  }
  for (const e of s.exams) if (e.at > now) out.push({ key: `exam/${low(short(s, e.module))}`, start: e.at, end: e.at + (e.minutes || 120) * 60e3, title: e.title, description: e.note || 'Check the time and room on the university timetable.' });
  return out;
}

module.exports = { has, load, studyDay, replan, rollover, sessions, dayView, overview, log, place, recalled, exercise, tried, newFromChat, fromChat, adjust, summary, rhythm, moduleOf, wanted, zoneOf, clock, onChange: (f) => { changed = f; } };
