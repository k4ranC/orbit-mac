// The Usage panel's "Orbit spending" section: what Orbit's own Claude runs used, by model and by part of Orbit, with
// the cost Claude Code reported and whether that is real money (see usage-log.js). Nothing is priced here.
import { bridge } from '../bridge.js';
import { settings } from '../store.js';
import { fmt, make, money } from './figures.js';

const RANGES = [['today', 'Today'], ['week', '7 days'], ['month', 'This month']];
const KINDS = [['claude', 'Built-in Claude'], ['chat', 'Agent chats'], ['task', 'Background tasks'], ['change', 'Orbit changes'], ['comet', 'Comet']];
const LABELS = {
  plan: 'API-equivalent estimate, not charged',
  extra: 'extra usage, charged (estimate)',
  api: 'API key, charged (estimate)',
  cloud: 'billed by cloud provider (estimate)',
  unknown: 'estimate, billing not available',
};
const total = (m) => m.input + m.output + m.cacheRead + m.cacheWrite;

function statement(a) {
  const m = a?.authMethod;
  if (m === 'claude.ai' || m === 'oauth_token') {
    const plan = a.subscriptionType ? ` (${a.subscriptionType[0].toUpperCase() + a.subscriptionType.slice(1)})` : '';
    return ['free', `Signed in with a Claude subscription${plan}: no per-token charge, only plan limits. Runs that go onto extra usage cost real money and are marked.`];
  }
  if (m === 'api_key' || m === 'api_key_helper') return ['paid', 'Signed in with an API key: runs are billed per token, real money.'];
  if (m === 'third_party') return ['paid', 'Signed in through a cloud provider: runs are billed by that provider, real money.'];
  if (m === 'none') return ['', 'Claude Code is not signed in.'];
  return ['', 'Billing: not available. Claude Code did not say how it is signed in.'];
}

function costCell(x) {
  const cell = make('sp-cost');
  for (const [k, label] of Object.entries(LABELS)) {
    if (x.cost[k] === undefined) continue;
    const line = make('sp-money ' + k, (k === 'plan' ? '≈' : '') + money(x.cost[k]));
    line.append(make('sp-label', label));
    cell.append(line);
  }
  if (x.noCost) cell.append(make('sp-label', cell.children.length ? '+ some runs: not available' : 'not available'));
  if (!cell.children.length) cell.textContent = '—';
  return cell;
}

export function mountSpend() {
  const el = document.createElement('section');
  el.className = 'u-sec spend';
  el.innerHTML = `
    <div class="u-head"><div class="label">Orbit spending</div><div class="sp-tabs">${RANGES.map(([k, n]) => `<button type="button" data-r="${k}">${n}</button>`).join('')}</div></div>
    <div class="sp-billing">Checking how Claude Code is signed in…</div>
    <div class="u-table sp-models"></div>
    <div class="u-table sp-kinds"></div>
    <div class="u-note sp-note"></div>`;
  const $ = (s) => el.querySelector(s);
  let range = 'today', data = null;

  function row(cells, cls = '') {
    const r = make('u-row sp-row ' + cls);
    r.append(...cells.map((c) => (c instanceof Node ? c : make('', c))));
    return r;
  }

  function render() {
    el.querySelectorAll('.sp-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.r === range));
    if (!data) return;
    const p = data.periods[range];
    const [cls, text] = statement(data.auth);
    $('.sp-billing').className = 'sp-billing ' + cls;
    $('.sp-billing').textContent = text;

    const models = $('.sp-models'), kinds = $('.sp-kinds');
    models.innerHTML = ''; kinds.innerHTML = '';
    const list = Object.entries(p.models).sort((a, b) => total(b[1]) - total(a[1]));
    if (!list.length) models.append(make('u-note', 'No Orbit runs recorded in this period.'));
    else {
      models.append(row(['Model', 'Tokens', 'Cost'], 'head'));
      for (const [name, m] of list) {
        const n = make('sp-name', name.replace(/^claude-/, ''));
        n.title = name;
        const t = make('sp-tokens', fmt(total(m)));
        t.append(make('sp-label', `in ${fmt(m.input)} · out ${fmt(m.output)} · cache write ${fmt(m.cacheWrite)} · read ${fmt(m.cacheRead)}`));
        models.append(row([n, t, costCell(m)]));
      }
      kinds.append(row(['Used by', 'Tokens', 'Cost'], 'head'));
      const all = { tokens: 0, cost: {}, noCost: 0 };
      for (const [key, label] of KINDS) {
        const k = p.kinds[key] || { tokens: 0, cost: {}, noCost: 0 };
        all.tokens += k.tokens; all.noCost += k.noCost;
        for (const [b, v] of Object.entries(k.cost)) all.cost[b] = (all.cost[b] || 0) + v;
        kinds.append(row([label, fmt(k.tokens), costCell(k)]));
      }
      kinds.append(row(['Total', fmt(all.tokens), costCell(all)], 'sum'));
    }

    const since = new Date(data.since).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
    const notes = [`Tracking started ${since}; earlier runs are not included. Terminals and Atlas are not included. Costs are Claude Code's own figures, not a bill.`];
    if (p.partial) notes.push(`${p.partial} run${p.partial === 1 ? ' was' : 's were'} stopped or had no earlier total to compare with, so some tokens or cost may be missing.`);
    if (p.unconfirmed) notes.push(`${p.unconfirmed} run${p.unconfirmed === 1 ? '' : 's'} did not report whether extra usage applied.`);
    $('.sp-note').textContent = notes.join(' ');
  }

  async function load() {
    let why = bridge.demo ? 'Spending: not available in the preview.' : 'Spending: not available until Orbit restarts.';
    if (bridge.spend) {
      try { data = await bridge.spend(settings.get('claudeCommand')); why = 'Spending: not available.'; }
      catch (e) { if (!/no handler/i.test(e.message)) why = "Spending: not available. Orbit couldn't read its usage log."; }
    }
    if (data) render(); else $('.sp-billing').textContent = why;
  }

  el.querySelectorAll('.sp-tabs button').forEach((b) => (b.onclick = () => { range = b.dataset.r; render(); }));
  render();
  load();
  const off = bridge.onUsageChanged?.(load);
  return { el, load, unmount() { off?.(); } };
}
