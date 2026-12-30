// Star map: each exam is a sun and each topic of the revision plan a star round it. A star lights up once its topic is
// covered and fades as it is forgotten; a spoken comeback brightens it again. Travel along the days to see where the
// plan leads, or try a day off before taking it. All the working out is in assist/star-map.js (tool star_map).
import { bridge } from '../bridge.js';
import { ICONS } from '../icons.js';
import { el } from '../el.js';
import { btn } from './btn.js';
import { talkAbout } from '../lyra.js';
import { live } from '../personas.js';
import { userName } from '../store.js';

const NS = 'http://www.w3.org/2000/svg', COLOURS = ['#6fe7ff', '#a78bfa', '#ff8fb8', '#7dffb2', '#ffd166'];
const FADING = 0.85; // as in assist/star-map.js
let seq = 0;
const svg = (tag, attrs, parent) => { const x = document.createElementNS(NS, tag); for (const k in attrs) x.setAttribute(k, attrs[k]); parent?.append(x); return x; };
const nice = (d, o = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', o);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function StarMapApp(body, { win, toast }) {
  body.innerHTML = `<div class="smap none">
    <div class="smap-sky"><svg role="group" aria-label="Exam topics"></svg><div class="board-empty smap-empty">Drawing the star map…</div></div>
    <div class="smap-side scroll" aria-live="polite">
      <div><small class="smap-exam"></small><div class="smap-pct"></div><small class="smap-togo"></small></div>
      <div class="smap-topic"><b></b><p></p><small></small><div class="smap-acts"><button class="btn primary"></button><button class="btn smap-rookie">Teach the rookie</button></div><div class="smap-ex"></div></div>
      <div class="smap-day"><b></b><ul></ul></div>
    </div>
    <div class="smap-foot"><div class="smap-row"><b></b><button class="btn smap-play">Play to the last exam</button><button class="btn smap-off"></button><button class="btn primary smap-keep">Take it off for real</button></div>
      <div class="smap-days scroll"></div><small class="smap-msg"></small></div></div>`;
  const $ = (s) => body.querySelector(s), sky = $('.smap-sky'), root = $('.smap-sky svg'), id = `smap${++seq}`;
  let M = null, base = null, off = [], day = 0, focus = '', sel = '', systems = [], timer = 0, asked = 0, gone = false, shown = '';
  const topicOf = (tid) => { for (const e of M.exams) { const t = e.topics.find((x) => x.id === tid); if (t) return { e, t }; } return null; };
  // days gone by come before today (day 0) as -1, -2…: what was done is shown, and the stars stay as they are today
  const dayAt = (i) => (i < 0 ? { exam: [], plan: [], ...M.past.at(i) } : M.days[i]);
  const at = (e, t) => t.track[Math.max(0, Math.min(day, e.day))] || 0;
  const today = (e, t) => t.back.includes(day) || dayAt(day).plan.some((p) => p.id === t.id);
  const say = (t) => { $('.smap-msg').textContent = t; };

  async function load({ quiet = false } = {}) {
    if (!bridge.assistRun) return empty('The star map lives in the Mac app.');
    const turn = ++asked;
    try { await redraw(turn, quiet); } catch (e) { console.error('[orbit] star map', e); if (!gone && turn === asked) empty(`The star map couldn't be drawn: ${e.message}`); }
  }
  async function redraw(turn, quiet) {
    const r = await bridge.assistRun('star_map', { days_off: off }).catch((e) => ({ error: e.message }));
    if (gone || turn !== asked) return;
    if (r.error) return empty(/Unknown|No such/i.test(r.error) ? 'Orbit needs to restart once to load the star map.' : /no revision plan/.test(r.error) ? 'There is no revision plan yet. Ask Claude or Lyra to make one, with your exams and topics.' : `The star map couldn't be drawn: ${r.error}`);
    const next = JSON.parse(r.result); // (tools answer in text)
    if (!next.exams.length) return empty('No exams ahead. Enjoy the sky.');
    const json = JSON.stringify({ ...next, now: 0 });
    if (quiet && json === shown) return;
    shown = json;
    const kept = M && dayAt(day)?.day;
    M = { past: [], ...next };
    if (!off.length) base = next;
    const gone_by = M.past.findIndex((d) => d.day === kept);
    day = gone_by >= 0 ? gone_by - M.past.length : Math.max(0, M.days.findIndex((d) => d.day === kept));
    if (!M.exams.some((e) => e.module === focus)) focus = M.exams[0].module;
    const e = M.exams.find((x) => x.module === focus);
    if (!e.topics.some((t) => t.id === sel)) sel = (e.topics.find((t) => today(e, t)) || e.topics[0])?.id || '';
    $('.smap').classList.remove('none'); $('.smap-empty').hidden = true;
    build(); draw(); compare();
  }
  function empty(text) { M = null; shown = ''; stop(); $('.smap').classList.add('none'); $('.smap-empty').hidden = false; $('.smap-empty').textContent = text; }

  function build() {
    root.replaceChildren(); systems = [];
    const defs = svg('defs', {}, root), dust = svg('g', { class: 'smap-dust' }, root);
    let r = 7; const rnd = () => (r = r * 16807 % 2147483647) / 2147483647;
    for (let i = 0; i < 140; i++) svg('circle', { cx: (rnd() * 1800).toFixed(), cy: (rnd() * 1000).toFixed(), r: (rnd() * 1.1 + 0.2).toFixed(2), opacity: (rnd() * 0.4 + 0.05).toFixed(2) }, dust);
    M.exams.forEach((e, n) => {
      const col = COLOURS[n % COLOURS.length], g1 = svg('radialGradient', { id: `${id}g${n}` }, defs);
      svg('stop', { offset: 0, 'stop-color': col, 'stop-opacity': 0.95 }, g1); svg('stop', { offset: 1, 'stop-color': col, 'stop-opacity': 0 }, g1);
      const g = svg('g', { class: 'smap-sys' }, root), rings = Math.min(3, Math.max(1, Math.ceil(e.topics.length / 11)));
      const sys = { e, g, col, rings: Array.from({ length: rings }, () => svg('ellipse', { class: 'smap-ring' }, g)), path: svg('path', { class: 'smap-path', stroke: col }, g), stars: [] };
      svg('circle', { r: 56, fill: `url(#${id}g${n})`, opacity: 0.55 }, g); svg('circle', { r: 18, fill: '#f7fbff' }, g);
      svg('text', { class: 'smap-name', y: 44 }, g).textContent = e.short;
      // topics go round the rings in the order they are studied; an outer ring has room for more
      const room = Array.from({ length: rings }, (_, k) => k + 1), all = room.reduce((a, b) => a + b, 0);
      let ring = 0, inRing = 0, size = Math.round(e.topics.length * room[0] / all) || 1;
      e.topics.forEach((t) => {
        if (inRing >= size && ring < rings - 1) { ring++; inRing = 0; size = ring === rings - 1 ? e.topics.length - sys.stars.length : Math.round(e.topics.length * room[ring] / all); }
        const q = svg('g', { class: 'smap-star', role: 'button' }, g);
        const st = { t, q, ring, a: -Math.PI / 2 + ring * 0.35 + 0.2 + (inRing++ / size) * 2 * Math.PI, halo: svg('circle', { class: 'smap-halo', r: 22, fill: `url(#${id}g${n})` }, q), dot: svg('circle', {}, q) };
        svg('circle', { class: 'smap-hit', r: 20 }, q);
        st.label = svg('text', { y: 28 }, q); st.label.textContent = t.title.length > 26 ? `${t.title.slice(0, 25)}…` : t.title;
        svg('title', {}, q).textContent = t.title;
        const pick = (ev) => { ev.stopPropagation(); if (focus !== e.module) focus = e.module; sel = t.id; draw(); };
        q.onclick = pick;
        q.onkeydown = (k) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); pick(k); } };
        sys.stars.push(st);
      });
      g.addEventListener('click', () => { if (focus !== e.module) { focus = e.module; sel = (e.topics.find((t) => today(e, t)) || e.topics[0])?.id || ''; draw(); } });
      systems.push(sys);
    });
    $('.smap-days').replaceChildren(...[...M.past.map((d, i) => [d, i - M.past.length]), ...M.days.map((d, i) => [d, i])].map(([d, i]) => {
      const b = el('button', '', String(+d.day.slice(8))); b.append(el('small', '', nice(d.day, { weekday: 'narrow' })));
      b.title = [nice(d.day), ...(d.exam || []), d.done?.length ? 'Worked' : '', d.off ? 'Trying it off' : d.free ? 'Free day' : ''].filter(Boolean).join(' · '); b.setAttribute('aria-label', b.title);
      b.onclick = () => { stop(); day = i; draw(); };
      return b;
    }));
  }

  function draw() {
    if (!M) return;
    const W = sky.clientWidth, H = sky.clientHeight;
    if (!W || !H) return;
    const wide = W > 560, far = M.exams.filter((e) => e.module !== focus);
    for (const { e, g, col, rings, path, stars } of systems) {
      const f = e.module === focus, k = far.indexOf(e), n = rings.length, rx = W * 0.41, ry = H * 0.36, size = (i) => (n === 1 ? 1 : 0.5 + 0.5 * i / (n - 1));
      g.setAttribute('class', `smap-sys${f ? '' : ' far'}`);
      g.style.transform = f ? `translate(${W / 2}px, ${H * 0.52}px)` : `translate(${k % 2 ? W - 82 : 82}px, ${46 + (k >> 1) * 92}px) scale(${wide ? 0.16 : 0.13})`;
      rings.forEach((r, i) => { r.setAttribute('rx', rx * size(i)); r.setAttribute('ry', ry * size(i)); });
      const line = [];
      for (const s of stars) {
        const x = Math.cos(s.a) * rx * size(s.ring), y = Math.sin(s.a) * ry * size(s.ring), r = at(e, s.t), on = f && s.t.id === sel, now = today(e, s.t), faded = r > 0 && r < FADING;
        line.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
        s.q.setAttribute('transform', `translate(${x.toFixed(1)}, ${y.toFixed(1)})`);
        s.q.setAttribute('class', `smap-star${now ? ` now${wide ? ' name' : ''}` : ''}${on ? ' sel' : ''}${!now && stars.length <= 14 && wide ? ' name' : ''}`);
        s.q.setAttribute('tabindex', f ? 0 : -1);
        s.q.setAttribute('aria-label', `${s.t.title}, ${r ? `about ${Math.round(r * 100)}% recall` : 'not covered yet'}`);
        s.halo.style.opacity = r ? Math.max(0.1, (r - 0.4) / 0.6) * 0.9 : 0;
        s.dot.setAttribute('r', r ? 4 + 4 * r : 4.5);
        s.dot.setAttribute('fill', r ? (faded ? '#ffc857' : '#f7fbff') : '#0a0e18');
        s.dot.setAttribute('stroke', on ? '#fff' : faded ? '#ffc857' : col); s.dot.setAttribute('stroke-width', on ? 3 : 1.4);
      }
      path.setAttribute('d', line.length ? `M${line.join('L')}` : '');
    }
    const e = M.exams.find((x) => x.module === focus), d = dayAt(day), left = e.day - Math.max(0, day);
    $('.smap-exam').textContent = `${e.title}, on exam day`;
    $('.smap-pct').textContent = `${e.ready}%`;
    $('.smap-togo').textContent = `estimated recall across every topic if you keep to the plan. ${left > 0 ? `${plural(left, 'day')} to go.` : left === 0 ? 'This is the day.' : 'That exam is over.'}`;
    drawTopic(e);
    $('.smap-day b').textContent = d.off ? 'Trying it off' : d.free ? 'Free day' : day < 0 ? 'What you did' : 'This day';
    const rows = [...d.exam.map((x) => [x, 'exam']), ...(d.done || []).map((x) => [x.title, x.how]),
      ...d.plan.map((p) => [p.title || topicOf(p.id)?.t.title, `${p.blocks * M.block_minutes} min`]),
      ...M.exams.flatMap((x) => x.topics.filter((t) => t.back.includes(day)).map((t) => [t.title, '5 min comeback, out loud']))].filter(([t]) => t);
    $('.smap-day ul').replaceChildren(...(rows.length ? rows : [['', 'Nothing planned.']]).map(([t, m]) => { const li = el('li', '', t); li.append(el('small', '', m)); return li; }));
    $('.smap-row b').textContent = `${day ? '' : 'Today, '}${nice(d.day)}`;
    [...$('.smap-days').children].forEach((b, i) => { const n = i - M.past.length, x = dayAt(n); b.className = `${x.off || x.free ? 'off' : ''}${x.exam.length ? ' exam' : ''}${x.done?.length ? ' done' : ''}`; if (n === day) b.setAttribute('aria-current', 'date'); else b.removeAttribute('aria-current'); });
    const strip = $('.smap-days'), cell = strip.children[day + M.past.length];
    strip.scrollLeft = cell.offsetLeft - strip.offsetLeft - strip.clientWidth / 2; // keep the day in sight on a narrow panel
    const o = $('.smap-off');
    o.textContent = d.off ? 'Stop trying it' : d.can_restore ? 'Put this day back' : 'Try this day off';
    o.disabled = !d.off && !d.can_restore && (d.free || !!d.exam.length || !d.plan.length);
    $('.smap-keep').hidden = !d.off;
  }
  function drawTopic(e) {
    const t = e.topics.find((x) => x.id === sel), box = $('.smap-topic');
    box.hidden = !t;
    if (!t) return;
    const r = at(e, t), back = t.back.find((i) => i >= day), next = M.days.findIndex((d, i) => i >= day && d.plan.some((p) => p.id === t.id)), when = (i) => (i === 0 ? 'today' : nice(M.days[i].day));
    box.querySelector('b').textContent = t.title;
    box.querySelector('p').textContent = r && next < 0 ? `About ${Math.round(r * 100)}% recall. ${back != null ? `Comeback due ${when(back)}.` : 'No comeback needed before the exam.'}`
      : next >= 0 ? `${r ? `Part done, about ${Math.round(r * 100)}% recall. ` : 'Not covered yet. '}Next session ${when(next)}.` : 'Not covered, and not in the plan any more.';
    box.querySelector('small').textContent = [t.know && `Know: ${t.know}`, t.do && !t.exercises?.length && `Do: ${t.do}`, t.shaky && `Shaky: ${t.shaky}`].filter(Boolean).join('\n');
    drawExercises(t);
    const covered = t.left <= 0, b = box.querySelector('.primary'), rookie = box.querySelector('.smap-rookie'), about = `"${t.title}" (${e.title})`;
    rookie.title = `${live().name} plays a confused student and you explain it. Good for finding the gaps`;
    rookie.hidden = t.left >= t.blocks; // there is nothing to teach yet
    rookie.onclick = () => talkAbout(`${userName()} pressed "Teach the rookie" on ${about} in the star map. Be the rookie on it now: in one sentence, say you missed that lecture and ask what it is. What a good explanation covers, for you to judge by and not to say: ${t.know || 'the topic'}.`);
    b.textContent = covered ? `Say it back to ${live().name}` : `Learn it with ${live().name}`;
    b.onclick = () => {
      talkAbout(covered
        ? `${userName()} pressed "Say it back" on ${about} in the star map. Do a comeback now, about five minutes: ask them to explain it from memory with no hints, then two or three short questions, one at a time, about: ${t.know || 'the topic'}. Then say in a sentence how it held up and call revision_recall.`
        : `${userName()} pressed "Learn it" on ${about} in the star map. Call revision_today for the rules, then teach this topic in small steps, starting with one sentence on what it is for. What they should know by the end: ${t.know || 'the topic'}. Log it with revision_log when it is done.`);
    };
  }
  // worksheet questions, notebooks and so on: optional, ticked off here or by telling the live voice
  function drawExercises(t) {
    const box = $('.smap-ex'), l = t.exercises || [];
    box.hidden = !l.length;
    box.replaceChildren(...(l.length ? [el('small', '', `Exercises, if you like: ${l.filter((x) => x.done).length} of ${l.length} ticked`)] : []), ...l.map((x) => {
      const row = el('label', ''), tick = el('input', ''), said = el('span', '', x.name);
      tick.type = 'checkbox'; tick.checked = x.done;
      if (x.what) said.append(el('small', '', x.what));
      tick.onchange = async () => {
        const want = tick.checked;
        tick.disabled = true;
        const r = await bridge.assistRun('revision_exercise', want ? { done: [x.name] } : { undo: [x.name] }).catch((e) => ({ error: e.message }));
        tick.disabled = false;
        if (r.error) { tick.checked = !want; toast(/Unknown|No such/i.test(r.error) ? 'Rebuild Orbit once to tick exercises off: Settings → General → Rebuild.' : r.error, 'Star map', 6000); } else x.done = want;
        if (!gone) load({ quiet: true });
      };
      row.append(tick, said);
      return row;
    }));
  }
  // what the tried days off do, against the plan as it is
  function compare() {
    if (!off.length || !base) return say('Brightness is an estimate of what you still remember, from when you covered it and how comebacks went. It isn\'t a test.');
    const ch = M.exams.map((e) => ({ e, was: base.exams.find((x) => x.module === e.module)?.ready ?? e.ready })).filter(({ e, was }) => Math.abs(e.ready - was) >= 2).map(({ e, was }) => `${e.short} ${was}% to ${e.ready}%`);
    const lost = [...M.does_not_fit.filter((x) => !base.does_not_fit.includes(x)), ...M.left_out.filter((x) => !base.left_out.includes(x))];
    say(`Trying ${off.map((d) => nice(d)).join(' and ')} off. ${lost.length ? `No longer fits: ${lost.slice(0, 5).join(', ')}${lost.length > 5 ? ` and ${lost.length - 5} more` : ''}.` : `Everything still fits${M.extra > base.extra ? `, with up to ${plural(M.extra, 'more block')} a subject on heavy days` : ''}.`} ${ch.length ? `Exam-day recall: ${ch.join('; ')}.` : 'Exam-day recall barely changes.'} Nothing is changed yet.`);
  }

  const stop = () => { clearInterval(timer); timer = 0; $('.smap-play').textContent = 'Play to the last exam'; };
  $('.smap-play').onclick = () => {
    if (timer) return stop();
    if (!M) return;
    if (day < 0 || day >= M.days.length - 1) day = 0;
    $('.smap-play').textContent = 'Pause';
    timer = setInterval(() => {
      if (!M || day >= M.days.length - 1) return stop();
      day++;
      const e = M.exams.find((x) => x.module === focus);
      if (day > e.day) { const n = M.exams.find((x) => x.day >= day); if (n) { focus = n.module; sel = n.topics[0]?.id || ''; } }
      draw();
    }, 600);
  };
  async function adjust(args, done) {
    const r = await bridge.assistRun('revision_adjust', args).catch((e) => ({ error: e.message }));
    if (r.error) return toast(r.error, 'Star map', 6000);
    off = []; toast(done, 'Star map', 5000); load();
  }
  $('.smap-off').onclick = () => {
    const d = M?.days[day]; if (!d) return;
    stop();
    if (d.can_restore && !d.off) return adjust({ day: d.day, restore: true }, `${nice(d.day)} is back as it was, and the plan and calendar have moved.`);
    off = d.off ? off.filter((x) => x !== d.day) : [...off, d.day];
    load();
  };
  $('.smap-keep').onclick = () => { const d = M?.days[day]; if (d?.off) adjust({ day: d.day, hours: 0 }, `${nice(d.day)} is off. The plan and calendar have moved around it; "Put this day back" undoes it.`); };

  btn(win.actions, ICONS.refresh, 'Refresh', () => load());
  const seen = new ResizeObserver(() => draw()); seen.observe(sky);
  // what Lyra logs while you talk shows here by itself
  const every = setInterval(() => { if (!document.hidden && !timer) load({ quiet: true }); }, 20000);
  load();
  return { onFocus: () => load({ quiet: true }), onResize: draw, unmount() { gone = true; clearInterval(every); stop(); seen.disconnect(); } };
}
