// Usage, in four sections: plan limits (as Claude Code itself reports them), tokens by period (read from
// ~/.claude/projects, as a line that draws itself and count-up tiles), by model and project, and billing status
// (plan and extra usage, then what Orbit's own runs used and cost, from spend.js).
// Switching the range morphs the line instead of redrawing it.
import { bridge } from '../bridge.js';
import { speed, settings } from '../store.js';
import { ICONS } from '../icons.js';
import { btn } from './btn.js';
import { fmt, make } from './figures.js';
import { mountSpend } from './spend.js';
import { mountGemini } from './gemini-spend.js';

const ease = (t) => 1 - Math.pow(1 - t, 4);
const LIMITS = [['session', '5-hour session'], ['week', 'Weekly · all models'], ['fable', 'Weekly · Fable']];
const PERIODS = [['Today', 1], ['Last 7 days', 7], ['Last 30 days', 30], ['Last 90 days', 90]];
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function when(t) {
  const d = new Date(t);
  return d.toDateString() === new Date().toDateString() ? `today ${clock(t)}` : `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}, ${clock(t)}`;
}
function until(t) {
  const m = Math.ceil((t - Date.now()) / 60000), h = Math.floor(m / 60);
  return h >= 48 ? `in ${Math.floor(h / 24)}d ${h % 24}h` : h ? `in ${h}h ${m % 60}m` : `in ${m}m`;
}

export function UsageApp(body, { win }) {
  body.innerHTML = `
    <div class="usage">
      <section class="u-sec">
        <div class="u-head"><div class="label">Plan limits</div><div class="u-note limits-at">Reading from Claude Code…</div></div>
        <div class="limits stagger"></div>
      </section>
      <section class="u-sec">
        <div class="u-head"><div class="label">Tokens by period</div>
          <div class="seg"><div class="seg-pill"></div><button data-d="7">7d</button><button data-d="30">30d</button><button data-d="90">90d</button></div></div>
        <div class="tiles"></div>
        <div class="chart"><svg></svg><div class="tip glass"></div></div>
        <div class="u-table periods"></div>
        <div class="u-note">Counted from Claude Code logs on this Mac only.</div>
      </section>
      <section class="u-sec">
        <div class="u-head"><div class="label">By model</div><div class="u-note range-note"></div></div>
        <div class="bars models"></div>
        <div class="u-head"><div class="label">By project</div></div>
        <div class="bars projects"></div>
      </section>
      <section class="u-sec">
        <div class="u-head"><div class="label">Billing status</div></div>
        <div class="u-table billing"></div>
      </section>
    </div>`;
  const $ = (s) => body.querySelector(s);
  const tiles = $('.tiles'), limitsEl = $('.limits'), limitsAt = $('.limits-at');
  const svg = $('svg'), tip = $('.tip'), chartEl = $('.chart');
  const seg = $('.seg'), pill = $('.seg-pill');
  const spend = mountSpend(); // what Orbit's own runs used and cost, under billing status
  $('.billing').after(spend.el);
  const gemini = mountGemini(); // the paid Gemini key: whether it is in use, and its estimated cost
  spend.el.after(gemini.el);
  const refreshBtn = btn(win.actions, ICONS.refresh, 'Refresh', () => { load(range, true); loadLimits(true); spend.load(); gemini.load(); });

  let range = 30, data = null, shown = [], anim = 0, lim = null, loadingLimits = false;

  // ---------------- plan limits
  function renderLimits() {
    limitsEl.innerHTML = '';
    LIMITS.forEach(([key, name], i) => {
      const l = lim.limits[key];
      const card = make('tile limit');
      card.style.setProperty('--i', i);
      card.append(make('limit-name', name));
      if (l.used === undefined) {
        card.classList.add('off');
        card.append(make('limit-num', 'Not available'), make('u-note', l.reason));
      } else {
        const used = Math.round(l.used), num = make('limit-num', `${used}% `), track = make('bar-track'), fill = make('bar-fill');
        const small = document.createElement('small'); small.textContent = 'used'; num.append(small);
        fill.style.width = Math.max(0, Math.min(100, l.used)) + '%';
        if (l.used >= 90) card.classList.add('high'); else if (l.used >= 75) card.classList.add('warn');
        track.append(fill);
        const reset = !l.resetsAt ? 'Reset time not reported' : l.resetsAt < Date.now() ? `Reset ${when(l.resetsAt)}, since this reading` : `Resets ${when(l.resetsAt)} (${until(l.resetsAt)})`;
        card.append(num, track, make('limit-left', `${Math.max(0, 100 - used)}% left`), make('u-note', reset));
        if (l.stale) { card.classList.add('off'); card.append(make('u-note', `Old reading from ${when(l.at)}`)); }
        card.title = `From ${l.source}, ${when(l.at)}`;
      }
      limitsEl.append(card);
    });
    const times = Object.values(lim.limits).filter((l) => l.at).map((l) => l.at);
    limitsAt.textContent = lim.demo ? 'Preview: no live data'
      : times.length ? `Updated ${when(Math.max(...times))}${lim.error ? ` · last check ${clock(lim.at)} failed` : ''}`
      : lim.at ? `Checked ${when(lim.at)}` : 'Not available';
    limitsAt.title = lim.error || '';
  }

  function renderBilling() {
    const a = lim.account || {}, x = a.extra, o = lim.overage;
    const rows = [
      ['Plan', a.plan ? a.plan[0].toUpperCase() + a.plan.slice(1) : 'Not available'],
      ['Extra usage', !x ? 'Not available' : !x.is_enabled ? 'Off' : typeof x.utilization === 'number' ? `On · ${Math.round(x.utilization)}% of monthly limit used` : 'On'],
      ['Running on extra usage', typeof o?.using === 'boolean' ? `${o.using ? 'Yes' : 'No'} (as of ${when(o.at)})` : 'Not available until a Claude run in Orbit reports it'],
    ];
    const el = $('.billing');
    el.innerHTML = '';
    rows.forEach(([k, v]) => { const r = make('u-row'); r.append(make('', k), make('', v)); el.append(r); });
  }

  async function loadLimits(force) {
    if (loadingLimits) return;
    loadingLimits = true;
    if (force) limitsAt.textContent = 'Reading from Claude Code…';
    const none = (reason) => ({ demo: !!bridge.demo, limits: Object.fromEntries(LIMITS.map(([k]) => [k, { reason }])) });
    try {
      lim = bridge.planLimits ? await bridge.planLimits(settings.get('claudeCommand'), !!force)
        : none(bridge.demo ? 'Works in the Mac app.' : 'Restart Orbit to turn on plan limits.');
    } catch (e) {
      lim = none(/no handler/i.test(e.message) ? 'Restart Orbit to turn on plan limits.' : "Orbit couldn't read the limits.");
    }
    loadingLimits = false;
    renderLimits(); renderBilling();
  }

  // ---------------- tokens
  function movePill() {
    const on = seg.querySelector(`[data-d="${range}"]`);
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === on));
    pill.style.left = on.offsetLeft + 'px'; pill.style.width = on.offsetWidth + 'px';
  }
  seg.querySelectorAll('button').forEach((b) => (b.onclick = () => { range = +b.dataset.d; movePill(); load(range); }));

  function countUp(node, to) {
    const from = +node.dataset.v || 0, t0 = performance.now(), dur = 900 * speed();
    node.dataset.v = to;
    const step = (now) => { const t = Math.min(1, (now - t0) / dur); node.textContent = fmt(from + (to - from) * ease(t)); if (t < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }

  const sum = (days, k) => days.reduce((n, d) => n + d[k], 0);

  function renderTiles() {
    const vals = [['Total tokens', sum(data.days, 'total')], ['Output', sum(data.days, 'output')], ['Messages', sum(data.days, 'messages')], ['Sessions', data.sessions]];
    if (!tiles.children.length) tiles.innerHTML = vals.map(([l], i) => `<div class="tile" style="--i:${i}"><div class="label">${l}</div><div class="big-num" data-v="0">0</div></div>`).join('');
    vals.forEach(([, v], i) => countUp(tiles.children[i].querySelector('.big-num'), v));
  }

  function renderPeriods(days) {
    const cols = [['input', 'Input'], ['output', 'Output'], ['cacheWrite', 'Cache write'], ['cacheRead', 'Cache read'], ['total', 'Total']];
    const el = $('.periods');
    el.innerHTML = '';
    const row = (cells, cls = '') => { const r = make('u-row cols ' + cls); r.append(...cells.map((c) => make('', c))); el.append(r); };
    row(['', ...cols.map((c) => c[1])], 'head');
    PERIODS.forEach(([name, n]) => row([name, ...cols.map(([k]) => fmt(sum(days.slice(-n), k)))]));
  }

  function renderBars(el, list) {
    el.innerHTML = '';
    const max = Math.max(1, ...list.map((p) => p.total));
    list.forEach((p, i) => {
      const r = make('bar-row'); r.style.setProperty('--i', i);
      r.innerHTML = `<span></span><div class="bar-track"><div class="bar-fill" style="--i:${i};width:${(p.total / max) * 100}%"></div></div><span>${fmt(p.total)}</span>`;
      r.firstChild.textContent = p.name;
      r.firstChild.title = p.name;
      el.appendChild(r);
    });
    if (!list.length) el.append(make('u-note', 'No Claude Code sessions in this range yet.'));
  }

  // resample a series to n points so two ranges can morph into each other
  function resample(vals, n) {
    if (!vals.length) return new Array(n).fill(0);
    if (vals.length === n) return vals.slice();
    return Array.from({ length: n }, (_, i) => { const x = (i / Math.max(1, n - 1)) * (vals.length - 1), a = Math.floor(x), b = Math.min(vals.length - 1, a + 1); return vals[a] + (vals[b] - vals[a]) * (x - a); });
  }

  function geometry(vals) {
    const W = chartEl.clientWidth, H = chartEl.clientHeight, padB = 18, padT = 10;
    const max = Math.max(1, ...data.days.map((d) => d.total)) * 1.12;
    const pts = vals.map((v, i) => [(i / Math.max(1, vals.length - 1)) * W, padT + (H - padB - padT) * (1 - v / max)]);
    let d = `M${pts[0][0]} ${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) { // smooth curve through the points
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], cx = (x0 + x1) / 2;
      d += ` C${cx} ${y0} ${cx} ${y1} ${x1} ${y1}`;
    }
    return { W, H, padB, pts, line: d, area: `${d} L${W} ${H - padB} L0 ${H - padB} Z`, max };
  }

  function drawFrame(vals, first) {
    const g = geometry(vals);
    const accent = 'var(--accent)';
    if (!svg.querySelector('.line')) {
      svg.innerHTML = `<defs><linearGradient id="uArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".35"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient>
        <filter id="uGlow" x="-10%" y="-50%" width="120%" height="200%"><feGaussianBlur stdDeviation="4"/></filter></defs>
        <g class="grid"></g><path class="area" fill="url(#uArea)"/><path class="glow" fill="none" stroke="${accent}" stroke-width="5" opacity=".45" filter="url(#uGlow)"/><path class="line" fill="none" stroke="${accent}" stroke-width="2"/>
        <g class="xl"></g><line class="cross" y1="0" stroke="rgba(255,255,255,.25)" stroke-dasharray="3 4" opacity="0"/><g class="hdot" opacity="0" style="transition: transform .45s var(--spring), opacity .2s"><circle r="9" fill="var(--accent)" opacity=".25"/><circle r="4" fill="#fff" stroke="var(--accent)" stroke-width="2"/></g>`;
    }
    svg.querySelector('.line').setAttribute('d', g.line);
    svg.querySelector('.glow').setAttribute('d', g.line);
    svg.querySelector('.area').setAttribute('d', g.area);
    svg.querySelector('.cross').setAttribute('y2', g.H - g.padB);
    const grid = svg.querySelector('.grid');
    grid.innerHTML = [0.25, 0.5, 0.75, 1].map((f) => { const y = 10 + (g.H - g.padB - 10) * (1 - f / 1.12); return `<line x1="0" x2="${g.W}" y1="${y}" y2="${y}" stroke="rgba(255,255,255,.05)"/><text x="${g.W}" y="${y - 4}" text-anchor="end" fill="rgba(220,232,255,.3)" font-size="9.5">${fmt((g.max / 1.12) * f)}</text>`; }).join('');
    if (first) {
      const len = svg.querySelector('.line').getTotalLength();
      ['.line', '.glow'].forEach((s) => svg.querySelector(s).animate([{ strokeDasharray: `${len} ${len}`, strokeDashoffset: len }, { strokeDasharray: `${len} ${len}`, strokeDashoffset: 0 }], { duration: 1300 * speed(), easing: 'cubic-bezier(.65,0,.35,1)' }));
      svg.querySelector('.area').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 900 * speed(), delay: 500 * speed(), fill: 'backwards' });
    }
  }

  function drawLabels() {
    const g = geometry(shown);
    const xl = svg.querySelector('.xl');
    const n = data.days.length, every = Math.ceil(n / 6);
    xl.innerHTML = data.days.map((d, i) => (i % every === 0 || i === n - 1) ? `<text x="${g.pts[i][0]}" y="${g.H - 3}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}" fill="rgba(220,232,255,.35)" font-size="9.5">${new Date(d.date + 'T12:00').toLocaleDateString([], { day: 'numeric', month: 'short' })}</text>` : '').join('');
  }

  function morphTo(target, first) {
    cancelAnimationFrame(anim);
    const from = resample(shown.length ? shown : target.map(() => 0), target.length);
    if (first || !shown.length) { shown = target; drawFrame(target, true); drawLabels(); return; }
    const t0 = performance.now(), dur = 750 * speed();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur), k = ease(t);
      shown = target.map((v, i) => from[i] + (v - from[i]) * k);
      drawFrame(shown);
      if (t < 1) anim = requestAnimationFrame(step); else drawLabels();
    };
    anim = requestAnimationFrame(step);
  }

  chartEl.addEventListener('pointermove', (e) => {
    if (!data?.available) return;
    const r = chartEl.getBoundingClientRect();
    const g = geometry(shown);
    const i = Math.max(0, Math.min(g.pts.length - 1, Math.round(((e.clientX - r.left) / r.width) * (g.pts.length - 1))));
    const [x, y] = g.pts[i];
    const dot = svg.querySelector('.hdot'), cross = svg.querySelector('.cross');
    dot.style.transform = `translate(${x}px, ${y}px)`; dot.setAttribute('opacity', 1);
    cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('opacity', 1);
    const d = data.days[i];
    tip.innerHTML = `${new Date(d.date + 'T12:00').toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}<br><b>${fmt(d.total)}</b> tokens · ${d.messages} msgs`;
    tip.style.left = Math.max(70, Math.min(r.width - 70, x)) + 'px';
    tip.style.top = y + 'px';
    tip.classList.add('on');
  });
  chartEl.addEventListener('pointerleave', () => { tip.classList.remove('on'); svg.querySelector('.hdot')?.setAttribute('opacity', 0); svg.querySelector('.cross')?.setAttribute('opacity', 0); });

  let loads = 0;
  async function load(days, spin) {
    if (spin) refreshBtn.animate([{ rotate: '0deg' }, { rotate: '360deg' }], { duration: 700, easing: 'cubic-bezier(.65,0,.35,1)' });
    const n = ++loads;
    const next = await bridge.usage(days);
    const all = days === 90 ? next : await bridge.usage(90); // the period table always covers 90 days
    if (n !== loads) return; // a newer range was picked meanwhile
    data = next;
    if (!data.available) {
      $('.periods').textContent = 'No Claude Code logs found in ~/.claude/projects yet.';
      return;
    }
    win.setSub(data.demo ? 'demo data' : `last ${days} days`);
    $('.range-note').textContent = `Tokens, last ${days} days`;
    renderTiles(); renderPeriods(all.days);
    renderBars($('.models'), data.models.map((m) => ({ ...m, name: m.name.replace(/^claude-/, '') })));
    renderBars($('.projects'), data.projects.slice(0, 5));
    morphTo(data.days.map((d) => d.total), !svg.querySelector('.line'));
  }

  requestAnimationFrame(movePill);
  setTimeout(() => { load(range); loadLimits(); }, 250 * speed());
  const awake = () => !win.minimized && !document.hidden;
  const auto = setInterval(() => { if (awake()) { load(range); loadLimits(); } }, 5 * 60 * 1000); // refresh every 5 minutes
  const tick = setInterval(() => { if (awake() && lim) renderLimits(); }, 30 * 1000); // keeps the countdowns current
  return {
    onResize() { movePill(); if (data?.available) { drawFrame(shown); drawLabels(); } },
    unmount() { cancelAnimationFrame(anim); clearInterval(auto); clearInterval(tick); spend.unmount(); gemini.unmount(); refreshBtn.remove(); },
  };
}
