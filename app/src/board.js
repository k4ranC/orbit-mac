// The Board: cards Claude puts on screen (Atlas's on-screen cards, in Orbit). Kept in storage, so every screen sees the
// same cards; the Board panel (apps/board.js) draws them. Card buttons only ever run the actions listed in DOES.
import { bridge } from './bridge.js';
import { registerTools, isPhoneRun } from './claude.js';

const KEY = 'orbit.board.v1';
const subs = new Set();
export const onBoard = (f) => { subs.add(f); return () => subs.delete(f); };
export const cards = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
function write(list) { localStorage.setItem(KEY, JSON.stringify(list.slice(-30))); subs.forEach((f) => f()); }
addEventListener('storage', (e) => { if (e.key === KEY) subs.forEach((f) => f()); });

export function putCard(card) {
  const id = String(card.id || card.kind || 'card').slice(0, 40);
  write([...cards().filter((c) => c.id !== id), { ...card, id, at: Date.now() }]);
  return id;
}
export function removeCard(id) { write(id === 'all' ? [] : cards().filter((c) => c.id !== id)); }

// what a card's button may do, and the argument each tool takes
export const DOES = { habit_done: 'name', follow_up_done: 'which', complete_deadline: 'which', cancel_reminder: 'which', mark_mail_read: 'id', archive_mail: 'id', log_contact: 'name' };
export async function press(action) {
  const key = DOES[action.do];
  if (!key) throw new Error('That button is not allowed');
  const r = await bridge.assistRun(action.do, { [key]: action.arg });
  if (r.error) throw new Error(r.error);
  return r.result;
}

const S = (v, n = 200) => String(v ?? '').slice(0, n);
const strs = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}: ${x}`) : []).map((x) => S(x, 240)).slice(0, 16);
const rows = (v) => (Array.isArray(v) ? v : []).slice(0, 14).map((it) => (typeof it === 'object' && it ? { title: S(it.title || it.name || it.text, 120), sub: S(it.sub || it.subtitle), meta: S(it.meta, 60), status: S(it.status, 30) } : { title: S(it, 120) })).filter((r) => r.title);
const actions = (v) => (Array.isArray(v) ? v : []).filter((a) => a && DOES[a.do]).slice(0, 4).map((a) => ({ label: S(a.label || a.do.replace(/_/g, ' '), 22), do: a.do, arg: S(a.arg, 80) }));

export function initBoard({ openApp }) {
  // asked for on the phone: the card is on the phone's Board, and no panel opens on the Mac
  const show = (card, runId) => { const id = putCard(card); if (!isPhoneRun(runId)) openApp('board', { reuse: true }); return `Shown on the Board (card ${id})`; };
  registerTools({
    show_card: (a, runId) => show({ id: a.card_id || 'card', kind: 'card', kicker: S(a.kicker, 40), title: S(a.title, 120), subtitle: S(a.subtitle), highlight: S(a.highlight), lines: strs(a.lines), facts: strs(a.facts), footer: S(a.footer), actions: actions(a.actions) }, runId),
    show_list: (a, runId) => show({ id: a.card_id || 'list', kind: 'list', kicker: S(a.kicker, 40), title: S(a.title, 120), items: rows(a.items), footer: S(a.footer) }, runId),
    show_table: (a, runId) => {
      const cols = (Array.isArray(a.columns) ? a.columns : []).map((c) => S(c, 40)).slice(0, 8);
      const body = (Array.isArray(a.rows) ? a.rows : []).slice(0, 20).map((r) => (Array.isArray(r) ? r : r && typeof r === 'object' ? (cols.length ? cols.map((c) => r[c]) : Object.values(r)) : [r]).map((x) => S(x, 80)));
      return show({ id: a.card_id || 'table', kind: 'table', title: S(a.title, 120), columns: cols, rows: body }, runId);
    },
    show_triage: (a, runId) => show({ id: 'triage', kind: 'triage', title: S(a.title || 'Inbox triage', 80), items: (Array.isArray(a.items) ? a.items : []).slice(0, 15).map((it) => ({ id: S(it.id, 200), from: S(it.from, 60), subject: S(it.subject, 90), suggest: S(it.suggest || 'ignore', 10), why: S(it.why, 80) })).filter((x) => x.id) }, runId),
    show_route: async (a, runId) => {
      const r = await bridge.assistRun('directions', { destination: a.destination, origin: a.origin, mode: a.mode, arrive_by: a.arrive_by });
      if (r.error) throw new Error(r.error);
      const d = JSON.parse(r.result);
      if (!d.from || !d.to) return r.result;
      show({ id: 'route', kind: 'route', kicker: 'route', title: S(a.title || `${d.from.label} to ${d.to.label}`, 120), highlight: d.spoken || d.error || '', lines: d.directions || [], facts: [d.leave_by ? `Leave by: ${d.leave_by}` : '', d.timing ? `Timing: ${d.timing}` : ''].filter(Boolean), line: d.line || [], maps: d.maps || '' }, runId);
      const { line, directions, ...rest } = d; // the shape and the turns are on screen
      return JSON.stringify({ ...rest, shown_on_board: true });
    },
    remove_card: ({ card_id }) => { removeCard(String(card_id || '')); return 'Removed'; },
  });
}
