// Board: the cards Claude shows (lists, tables, routes, inbox triage), newest first. Shared by every screen.
import { cards, onBoard, removeCard, press } from '../board.js';
import { bridge } from '../bridge.js';
import { ICONS } from '../icons.js';
import { el } from '../el.js';
import { btn } from './btn.js';
import { renderLine } from '../rich.js';

// text a model wrote: its maths is drawn
const line = (tag, cls, text) => renderLine(el(tag, cls), text);

// what you have done to each email on a triage card (by mail id), so it survives the Board being redrawn
const triage = new Map();

// the route's shape, scaled into a box (no map tiles: Apple Maps opens for the real map)
function routeSvg(line) {
  if (!line?.length) return null;
  const lat = line.map((p) => p[0]), lon = line.map((p) => p[1]);
  const k = Math.cos(((Math.min(...lat) + Math.max(...lat)) / 2) * Math.PI / 180);
  const x0 = Math.min(...lon) * k, x1 = Math.max(...lon) * k, y0 = Math.min(...lat), y1 = Math.max(...lat);
  const W = 320, H = 150, pad = 12, s = Math.min((W - 2 * pad) / (x1 - x0 || 1e-6), (H - 2 * pad) / (y1 - y0 || 1e-6));
  const pts = line.map(([la, lo]) => [pad + (lo * k - x0) * s + ((W - 2 * pad) - (x1 - x0) * s) / 2, H - pad - (la - y0) * s - ((H - 2 * pad) - (y1 - y0) * s) / 2]);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.classList.add('route-svg');
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
  svg.innerHTML = `<path d="${d}" class="route-line"/><circle cx="${pts[0][0].toFixed(1)}" cy="${pts[0][1].toFixed(1)}" r="4" class="route-a"/><circle cx="${pts[pts.length - 1][0].toFixed(1)}" cy="${pts[pts.length - 1][1].toFixed(1)}" r="5" class="route-b"/>`;
  return svg;
}

function drawCard(c, toast) {
  const art = el('article', `bcard k-${c.kind}`);
  const head = el('div', 'bhead');
  const t = el('div', 'btitles');
  if (c.kicker) t.append(el('small', 'bkicker', c.kicker));
  t.append(line('b', '', c.title || ''));
  if (c.subtitle) t.append(line('span', 'bsub', c.subtitle));
  const x = el('button', 'icon-btn bx'); x.title = 'Remove'; x.innerHTML = '×'; x.onclick = () => removeCard(c.id);
  head.append(t, x); art.append(head);
  if (c.highlight) art.append(line('div', 'bhigh', c.highlight));
  if (c.kind === 'route') { const svg = routeSvg(c.line); if (svg) art.append(svg); }
  if (c.lines?.length) { const ul = el('ol', c.kind === 'route' ? 'blines turns' : 'blines'); c.lines.forEach((l) => ul.append(line('li', '', l))); art.append(ul); }
  if (c.facts?.length) { const f = el('div', 'bfacts'); c.facts.forEach((l) => { const [k, ...v] = String(l).split(':'); const r = el('div', 'bfact'); r.append(line('span', '', v.length ? k : ''), line('b', '', v.length ? v.join(':').trim() : l)); f.append(r); }); art.append(f); }
  if (c.kind === 'list') { const ul = el('div', 'blist'); (c.items || []).forEach((it) => { const r = el('div', 'brow'); const l = el('div'); l.append(line('b', '', it.title)); if (it.sub) l.append(line('small', '', it.sub)); r.append(l); if (it.meta || it.status) r.append(el('span', 'bmeta', [it.meta, it.status].filter(Boolean).join(' · '))); ul.append(r); }); art.append(ul); }
  if (c.kind === 'table') {
    const tb = el('table', 'btable');
    if (c.columns?.length) { const tr = el('tr'); c.columns.forEach((h) => tr.append(line('th', '', h))); tb.append(tr); }
    (c.rows || []).forEach((r) => { const tr = el('tr'); r.forEach((v) => tr.append(line('td', '', v))); tb.append(tr); });
    const wrap = el('div', 'btable-wrap'); wrap.append(tb); art.append(wrap);
  }
  if (c.kind === 'triage') {
    const ul = el('div', 'blist');
    (c.items || []).forEach((it) => {
      const r = el('div', 'brow triage');
      const l = el('div'); l.append(el('b', '', it.subject || '(no subject)'), el('small', '', `${it.from}${it.why ? ' — ' + it.why : ''}`));
      const acts = el('div', 'bacts');
      acts.append(el('span', `bsuggest s-${it.suggest}`, it.suggest));
      const st = triage.get(it.id) || {};
      const keep = (patch) => triage.set(it.id, { ...triage.get(it.id), ...patch });
      if (st.done) r.classList.add('handled');
      const mk = (label, action) => {
        const b = el('button', 'btn', st.done === action ? (label === 'Archive' ? 'Archived' : 'Read') : label);
        b.disabled = st.done === action;
        b.onclick = async () => { b.disabled = true; try { await press({ do: action, arg: it.id }); keep({ done: action }); r.classList.add('handled'); b.textContent = label === 'Archive' ? 'Archived' : 'Read'; } catch (e) { toast(e.message, 'Board', 5000); b.disabled = false; } };
        return b;
      };
      acts.append(mk('Mark read', 'mark_mail_read'));
      acts.append(mk('Archive', 'archive_mail'));
      // Delete moves to Trash, and the same button then puts it back (the ids to restore are kept in `triage`)
      const del = el('button', 'btn');
      const drawDel = () => { const back = triage.get(it.id)?.restore; del.textContent = back ? 'Restore' : 'Delete'; del.disabled = !!back && !back.length; };
      drawDel();
      del.onclick = async () => {
        del.disabled = true;
        const restore = triage.get(it.id)?.restore;
        try {
          const out = await bridge.assistRun(restore ? 'restore_mail' : 'delete_mail', { ids: restore || [it.id] });
          if (out.error) throw new Error(out.error);
          if (restore) { keep({ restore: null }); toast('Restored to the inbox', 'Board', 3000); }
          else keep({ restore: JSON.parse(out.result).restore_ids || [] });
          drawDel();
        } catch (e) { toast(e.message, 'Board', 5000); del.disabled = false; }
      };
      acts.append(del);
      r.append(l, acts); ul.append(r);
    });
    art.append(ul);
  }
  if (c.actions?.length) {
    const row = el('div', 'bbtns');
    c.actions.forEach((a) => { const b = el('button', 'btn', a.label); b.onclick = async () => { b.disabled = true; try { const out = await press(a); toast(String(out).slice(0, 160), 'Board', 3000); b.textContent = 'Done'; } catch (e) { toast(e.message, 'Board', 5000); b.disabled = false; } }; row.append(b); });
    art.append(row);
  }
  if (c.maps) { const b = el('button', 'btn', 'Open in Maps'); b.onclick = () => bridge.openExternal(c.maps); const row = el('div', 'bbtns'); row.append(b); art.append(row); }
  if (c.footer) art.append(line('small', 'bfoot', c.footer));
  return art;
}

export function BoardApp(body, { win, toast }) {
  body.innerHTML = '<div class="board scroll"></div>';
  const host = body.firstChild;
  // clearing takes two clicks: the first arms the button for 4 seconds
  const clear = btn(win.actions, ICONS.trash, 'Clear the Board', () => {
    if (armed) { disarm(); removeCard('all'); return; }
    if (!cards().length) return;
    clear.classList.add('armed'); clear.title = 'Click again to clear every card';
    clear.insertAdjacentHTML('beforeend', '<span>Clear all?</span>');
    armed = setTimeout(disarm, 4000);
  });
  let armed = 0;
  const disarm = () => { clearTimeout(armed); armed = 0; clear.classList.remove('armed'); clear.title = 'Clear the Board'; clear.querySelector('span')?.remove(); };
  // only cards that changed are drawn again (by id), so the rest keep their place, scroll and state, and don't
  // animate in again whenever Claude puts up a new one
  const shown = new Map(); // card id -> { key, el }
  let empty = null;
  const draw = () => {
    const list = cards().sort((a, b) => b.at - a.at);
    const els = list.map((c) => {
      const { at, ...rest } = c, key = JSON.stringify(rest);
      let s = shown.get(c.id);
      if (!s || s.key !== key) shown.set(c.id, (s = { key, el: drawCard(c, toast) }));
      return s.el;
    });
    for (const id of shown.keys()) if (!list.some((c) => c.id === id)) shown.delete(id);
    if (!els.length) els.push(empty ||= el('div', 'board-empty', 'Nothing here yet. Ask Claude for your day, a route, your deadlines or an inbox triage and it shows up here.'));
    // move only what is out of place
    let at = host.firstChild;
    for (const e of els) { if (e === at) at = at.nextSibling; else host.insertBefore(e, at); }
    while (at) { const n = at.nextSibling; at.remove(); at = n; }
    win.setSub(list.length ? `${list.length} card${list.length === 1 ? '' : 's'}` : '');
  };
  draw();
  const off = onBoard(draw);
  return { unmount() { off(); disarm(); } };
}
