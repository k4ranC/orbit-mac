// The Usage panel's "Gemini paid key" section: whether the paid fallback key is in use now, and what Orbit estimates it
// has cost this month against the limit in Settings (assist/gemini-keys.js counts it). Never the key itself.
import { bridge } from '../bridge.js';
import { make, money } from './figures.js';

const AREAS = { live: 'Live voice and Huddle', speech: 'Spoken announcements', film: 'Demo film' };
const when = (t) => new Date(t).toLocaleString([], { ...(new Date(t).toDateString() === new Date().toDateString() ? {} : { weekday: 'short' }), hour: 'numeric', minute: '2-digit' });

// g: bridge.geminiStatus()'s answer → how the paid key stands, in a sentence or two
export function geminiLine(g) {
  const back = g.until ? ` The free allowance is due back ${when(g.until)}.` : '';
  return {
    using: `In use now: a live conversation is on the paid key.${back}`,
    'standing-in': `In use: standing in for the free key.${back}`,
    stopped: `Not in use. ${g.why}.${back}`,
    ready: 'Not in use: the free key is working.',
  }[g.state] || 'No paid key saved, so everything stays on the free key.';
}

export function mountGemini() {
  const el = document.createElement('section');
  el.className = 'u-sec';
  el.innerHTML = `
    <div class="u-head"><div class="label">Gemini paid key</div><div class="u-note">Estimate, not a bill</div></div>
    <div class="sp-billing"></div>
    <div class="limit"><div class="bar-track"><div class="bar-fill" style="width:0"></div></div></div>
    <div class="u-table"></div>
    <div class="u-note g-note"></div>`;
  const $ = (s) => el.querySelector(s);
  async function load() {
    let g = null;
    try { g = await bridge.geminiStatus?.(); } catch { /* until Orbit restarts */ }
    const table = $('.u-table'), bar = $('.limit'), line = $('.sp-billing');
    table.innerHTML = '';
    bar.style.display = g && (g.saved || g.spent) ? '' : 'none';
    if (!g) { line.textContent = bridge.demo ? 'Works in the Mac app.' : 'Not available until Orbit restarts.'; return; }
    line.className = `sp-billing ${{ using: 'paid', 'standing-in': 'paid', ready: 'free' }[g.state] || ''}`;
    line.textContent = geminiLine(g);
    const used = g.limit ? Math.min(100, ((g.spent || 0) / g.limit) * 100) : 100;
    $('.bar-fill').style.width = `${used}%`;
    bar.classList.toggle('warn', used >= 75 && used < 90);
    bar.classList.toggle('high', used >= 90);
    const row = (k, v) => { const r = make('u-row'); r.append(make('', k), make('', v)); table.append(r); };
    row('Estimated spend this month', g.spent == null ? 'Not available' : `${money(g.spent)} of ${money(g.limit)}`);
    for (const [k, name] of Object.entries(AREAS)) if (g.by[k] > 0) row(name, `≈${money(g.by[k])}`);
    $('.g-note').textContent = `Worked out by Orbit from what it used and Google's published prices (checked ${g.checked}). Google's own figure is in AI Studio. Change the key or the limit in Settings → Voice.`;
  }
  load();
  const t = setInterval(() => { if (!document.hidden) load(); }, 10000);
  return { el, load, unmount: () => clearInterval(t) };
}
