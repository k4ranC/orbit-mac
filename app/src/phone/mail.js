// Mail: the inboxes on the Mac, for reading and triage. Sending always shows the finished email first, to allow.
import { h, icon, page, nav, card, btn, act, toast, form, none } from './ui.js';
import { get } from './net.js';
import { ago, sender, address } from './format.js';
import { row, list } from './today.js';

const when = (s) => { const d = new Date(s); return Number.isNaN(+d) ? '' : ago(+d); };

function compose({ account = '', to = '', subject = '', body = '', accounts = [] } = {}) {
  return form(to ? 'Reply' : 'New email', [
    ...(accounts.length > 1 ? [{ key: 'account', label: 'From', options: accounts.map((a) => [a.account, a.account === 'gmail' ? 'Gmail' : a.account]), value: account || accounts[0].account }] : []),
    { key: 'to', label: 'To', type: 'email', value: to, need: true, caps: 'off' }, { key: 'cc', label: 'Cc (optional)', caps: 'off' },
    { key: 'subject', label: 'Subject', value: subject, caps: 'sentences' }, { key: 'body', label: 'Message', type: 'area', rows: 8, value: body, need: true, caps: 'sentences' },
  ], 'Review and send…', async (v) => (await act('send_mail', { account: account || accounts[0]?.account || '', ...v }, { say: true })) != null);
}

export function mailPage() {
  let account = '', unread = true, trash = false, query = '', accounts = [], first = true;
  const p = page({
    title: 'Mail', big: true, back: false,
    actions: [h('button', { class: 'p-ib accent', type: 'button', 'aria-label': 'New email', onclick: () => compose({ account, accounts }) }, icon('plus'))],
    refresh: (pulled) => (pulled || Date.now() - at > 90e3 ? load() : null), // reading mail is work for the Mac: not on every step back
  });
  let at = 0;
  const search = h('input', { class: 'p-field', type: 'search', placeholder: 'Search the last 60 days', 'aria-label': 'Search mail', enterkeyhint: 'search', autocapitalize: 'off' });
  const f = h('form', { onsubmit: (e) => { e.preventDefault(); query = search.value.trim(); search.blur(); load(true); } }, search);
  search.addEventListener('input', () => { if (!search.value && query) { query = ''; load(true); } });
  const chips = h('div', { class: 'p-quick' }), box = h('div', { class: 'p-body' });
  const chip = (label, on, go) => h('button', { class: `p-chip${on ? ' on' : ''}`, type: 'button', 'aria-pressed': String(!!on), onclick: go }, label);
  function drawChips() {
    const pick = (a) => () => { account = a; load(true); };
    chips.replaceChildren(chip('Unread', unread && !trash, () => { unread = trash || !unread; trash = false; load(true); }), chip('Trash', trash, () => { trash = !trash; load(true); }),...(accounts.length > 1 ? [chip('All', !account, pick('')), ...accounts.map((a) => chip(a.account === 'gmail' ? 'Gmail' : a.account, account === a.account, pick(a.account)))] : []));
  }
  const waiting = () => box.replaceChildren(h('div', { class: 'p-wait' }, h('i'), h('i'), h('i')));
  let turn = 0;
  async function load(fresh) {
    const mine = ++turn;
    if (fresh || first) { drawChips(); waiting(); }
    first = false;
    try {
      const [acc, d] = await Promise.all([accounts.length ? accounts : get('mail_accounts').catch(() => []), get('mail', { account, query, unread_only: unread && !query && !trash, days: query ? 60 : trash ? 30 : 14, in_trash: trash })]);
      if (mine !== turn) return;
      accounts = acc; at = Date.now(); drawChips();
      const none1 = none(d.warning ? 'Nothing found in the accounts that could be read.' : query ? 'No mail matches that.' : trash ? 'Nothing in the Trash from the last 30 days.' : unread ? 'No unread mail. All clear.' : d.note || 'No mail in the last two weeks.');
      box.replaceChildren(...[d.warning && h('p', { class: 'p-warn' }, d.warning), d.messages.length ? card('', list(d.messages.map(one))) : none1].filter(Boolean));
    } catch (e) { if (mine === turn) box.replaceChildren(none(e.message, btn('Try again', () => load(true)))); }
  }
  const one = (m) => row({ title: m.subject || '(no subject)', sub: `${sender(m.from)}${m.snippet ? `: ${plain(m.snippet)}` : ''}`, end: when(m.date), cls: m.unread ? 'unread' : '', onclick: (e) => openMail(m, e.currentTarget, accounts, trash) });
  p.set(f, chips, box);
  return p;
}
// Gmail's previews come with &#39; and the like
const plain = (s) => new DOMParser().parseFromString(String(s), 'text/html').body.textContent;

function openMail(m, from, accounts, trashed) {
  const p = page({ title: sender(m.from), sub: when(m.date), refresh: null });
  const gone = (say) => { toast(say, '', 2200); from?.remove(); nav.back(); };
  const read = h('div', {});
  p.set(
    h('h2', {}, m.subject || '(no subject)'),
    h('div', { class: 'p-row-btns' },
      btn('Reply', () => compose({ account: m.account, accounts, to: address(m.from), subject: /^re:/i.test(m.subject || '') ? m.subject : `Re: ${m.subject || ''}` }), 'small main'),
      !trashed && btn('Archive', async () => { if (await act('archive_mail', { id: m.id })) gone('Archived'); }, 'small'),
      !trashed && btn('Delete', async () => { if (await act('delete_mail', { id: m.id })) gone('Moved to Trash'); }, 'small'),
      trashed && btn('Restore', async () => { if (await act('restore_mail', { id: m.id })) gone('Restored to the inbox'); }, 'small'),
      m.unread && btn('Mark read', async (b) => { if (await act('mark_mail_read', { id: m.id }, { say: 'Marked as read' })) { m.unread = false; from?.classList.remove('unread'); b.remove(); } }, 'small')),
    read,
  );
  p.load = async () => {
    read.replaceChildren(h('div', { class: 'p-wait' }, h('i')));
    try {
      const d = await get('read_mail', { id: m.id });
      const text = typeof d === 'string' ? d : d.body || d.text || d.content || '(no text)';
      read.replaceChildren(card('', d.to && h('p', { class: 'p-small p-text' }, `From ${d.from || m.from}\nTo ${d.to}`), h('p', { class: 'p-text' }, ...links(text))));
    } catch (e) { read.replaceChildren(none(e.message, btn('Try again', p.load))); }
  };
  nav.push(p);
  p.load();
}
// web addresses in an email as links that show where they go; nothing else in it is ever treated as a page
function links(text) {
  return String(text).split(/(https?:\/\/[^\s<>"')\]]+)/g).map((s, i) => (i % 2 ? h('a', { href: s, target: '_blank', rel: 'noopener noreferrer', css: { color: 'var(--accent)' } }, s.length > 70 ? `${s.slice(0, 69)}…` : s) : s));
}
