// Mail: Gmail through Google's API (full Gmail search syntax), and every account set up in Apple Mail on
// this Mac (iCloud, the university account, any other) through Mail itself, so no IMAP passwords are needed.
// Reading and triage happen directly. Deleting only moves to Trash / Deleted Items, and can be undone; sending only happens after the user presses Allow in Orbit (see send()).
const google = require('./google');
const mac = require('./macos');
const data = require('./data');
const T = require('./time');

const GMAIL = /@(gmail|googlemail)\.com/i;

// Apple Mail's accounts: [{ name, emails, enabled }]
const appleAccounts = () => mac.jxa(`
  const Mail = Application('Mail');
  return JSON.stringify(Mail.accounts().map((a) => ({ name: a.name(), emails: a.emailAddresses(), enabled: a.enabled() })));`, [], 30000);

// The same mailbox set up twice (Gmail API and Apple Mail) is shown once, through the API
const canon = (e) => String(e || '').trim().toLowerCase().replace(/@googlemail\.com$/, '@gmail.com');
const sameAs = (address) => (a) => !!address && (a.emails || []).some((e) => canon(e) === canon(address));
// '' when not signed in, or when Google can't be asked: then nothing in Apple Mail is hidden
const apiAddress = async () => ((await google.configured()) ? google.gmailAddress().catch(() => '') : '');

async function accounts() {
  const out = [];
  const address = await apiAddress();
  if (await google.configured()) out.push({ account: 'gmail', emails: address ? [address] : [], via: 'Gmail API (search uses Gmail syntax)' });
  const twice = sameAs(address);
  try {
    const uni = data.prefs().universityAccount;
    for (const a of await appleAccounts()) if (a.enabled && !twice(a)) out.push({ account: a.name, emails: a.emails, via: 'Apple Mail', university: !!uni && a.name.toLowerCase() === uni.toLowerCase() });
  } catch (e) { out.push({ error: 'Apple Mail: ' + e.message }); }
  return out.length ? out : 'No mail accounts: sign in to Google in Settings → Accounts, or add accounts to Apple Mail.';
}

// "gmail", "icloud", "university"/"uni", or part of an Apple Mail account's name or address
async function resolve(ref) {
  const r = String(ref || '').trim().toLowerCase();
  const googleOn = await google.configured();
  const address = await apiAddress();
  // Apple Mail's copy of the API's mailbox, read instead if the API fails
  const gmailVia = (apple) => ({ kind: 'gmail', fallback: apple.find(sameAs(address))?.name });
  if (r === 'gmail' && googleOn) return [gmailVia(await appleAccounts().then((l) => l.filter((a) => a.enabled), () => []))];
  const list = (await appleAccounts()).filter((a) => a.enabled);
  if (!r || r === 'all') {
    // every account; the one the API reads is not read again through Apple Mail
    const twice = sameAs(address);
    return [...(googleOn ? [gmailVia(list)] : []), ...list.filter((a) => !twice(a)).map((a) => ({ kind: 'apple', name: a.name }))];
  }
  const uni = data.prefs().universityAccount;
  let hit;
  if (/^(uni|university|school|work)$/.test(r)) {
    hit = list.find((a) => uni && a.name.toLowerCase() === uni.toLowerCase()) || list.find((a) => a.emails.some((e) => /\.(ac\.uk|edu)$/i.test(e)));
    if (!hit) throw new Error('No university account found: set its Apple Mail account name in Settings → Assistant.');
  } else if (r === 'icloud') hit = list.find((a) => /icloud/i.test(a.name) || a.emails.some((e) => /@(icloud|me|mac)\.com$/i.test(e)));
  else if (r === 'gmail') hit = list.find((a) => a.emails.some((e) => GMAIL.test(e)));
  else hit = list.find((a) => a.name.toLowerCase().includes(r) || a.emails.some((e) => e.toLowerCase().includes(r)));
  if (!hit) throw new Error(`No mail account matching "${ref}". Accounts: ${[googleOn ? 'gmail' : '', ...list.map((a) => a.name)].filter(Boolean).join(', ')}`);
  return [{ kind: 'apple', name: hit.name }];
}

// ---------------------------------------------------------------- Apple Mail
// Mail's own ids change when a message is moved, so one in Trash is named by its Message-ID header: "account|~<id>".
// Folders are found by their usual names; with none found nothing happens (Mail's delete command is never used,
// as some account settings make it permanent).
const BOXES = `const Mail = Application('Mail');
  const NAMES = { inbox: [/^inbox$/i], trash: [/^trash$/i, /^deleted messages$/i, /^deleted items$/i, /^deleted$/i, /^bin$/i], archive: [/^archive$/i, /^archives$/i, /^all mail$/i] };
  const boxOf = (acc, kind) => {
    const all = acc.mailboxes();
    for (const re of NAMES[kind]) { const b = all.find((m) => re.test(m.name())); if (b) return b; }
    throw new Error('No ' + { inbox: 'inbox', trash: 'Trash or Deleted Items folder', archive: 'Archive folder' }[kind] + ' in ' + acc.name());
  };
  const find = (ref) => {
    const cut = ref.lastIndexOf('|'), name = ref.slice(0, cut), key = ref.slice(cut + 1), trashed = key[0] === '~';
    const acc = Mail.accounts.byName(name);
    const m = boxOf(acc, trashed ? 'trash' : 'inbox').messages.whose(trashed ? { messageId: decodeURIComponent(key.slice(1)) } : { id: +key })()[0];
    if (!m) throw new Error('That message is no longer in the ' + (trashed ? 'Trash' : 'inbox'));
    return { acc, name, m, trashed };
  };`;
const trashRef = (account, messageId) => account + '|~' + encodeURIComponent(messageId);
function appleSearch(account, { query = '', to = '', unread_only = false, days = 14, limit = 15, in_trash = false }) {
  return mac.jxa(`${BOXES}
    const [name, q, unread, days, limit, trash, rq] = args;
    const box = boxOf(Mail.accounts.byName(name), trash ? 'trash' : 'inbox');
    const since = new Date(Date.now() - days * 864e5);
    const msgs = unread ? box.messages.whose({ _and: [{ dateReceived: { _greaterThan: since } }, { readStatus: false }] }) : box.messages.whose({ dateReceived: { _greaterThan: since } });
    const subj = msgs.subject(), from = msgs.sender(), when = msgs.dateReceived(), read = msgs.readStatus(), ids = trash ? msgs.messageId() : msgs.id();
    const ql = String(q || '').toLowerCase();
    // Recipients: all at once when filtering by them (if Mail can), else message by message
    const rl = String(rq || '').toLowerCase();
    let each = null, allTo = null, allCc = null;
    if (rl) try {
      const t = msgs.toRecipients.address(), c = msgs.ccRecipients.address();
      if ([t, c].every((x) => x.length === ids.length && x.every(Array.isArray))) { allTo = t; allCc = c; }
    } catch (e) {}
    const rcpt = (i) => {
      if (allTo) return { to: allTo[i].join(', '), cc: allCc[i].join(', ') };
      const m = (each ||= msgs())[i];
      return { to: m.toRecipients().map((r) => r.address()).join(', '), cc: m.ccRecipients().map((r) => r.address()).join(', ') };
    };
    const out = [];
    for (let i = 0; i < ids.length; i++) {
      if (ql && !String(subj[i]).toLowerCase().includes(ql) && !String(from[i]).toLowerCase().includes(ql)) continue;
      let who = null;
      if (rl) { who = rcpt(i); if (!(who.to + ', ' + who.cc).toLowerCase().includes(rl)) continue; }
      out.push({ i, who, account: name, id: name + '|' + (trash ? '~' + encodeURIComponent(ids[i]) : ids[i]), from: from[i], subject: subj[i], date: when[i] ? when[i].toISOString() : '', unread: !read[i] });
    }
    out.sort((a, b) => (a.date < b.date ? 1 : -1));
    return JSON.stringify(out.slice(0, limit).map(({ i, who, ...m }) => {
      if (!who) try { who = rcpt(i); } catch (e) { who = { to: '', cc: '' }; }
      return { ...m, ...who };
    }));`, [account, query, !!unread_only, Math.max(1, +days || 14), Math.min(50, +limit || 15), !!in_trash, to], 90000);
}
const appleRead = (id) => mac.jxa(`${BOXES}
  const { m, name } = find(args[0]);
  return JSON.stringify({ account: name, id: args[0], from: m.sender(), to: m.toRecipients().map((r) => r.address()).join(', '), cc: m.ccRecipients().map((r) => r.address()).join(', '), subject: m.subject(), date: m.dateReceived().toISOString(), body: String(m.content() || '').slice(0, 8000) });`, [id]);
// with what says whether a person wrote it: the raw headers and the Message-ID (replies.js)
const appleIncoming = (id) => mac.jxa(`${BOXES}
  const { m, name } = find(args[0]);
  return JSON.stringify({ account: name, id: args[0], message_id: String(m.messageId() || ''), headers: String(m.allHeaders() || '').slice(0, 20000), from: m.sender(), subject: m.subject(), date: m.dateReceived().toISOString(), body: String(m.content() || '').slice(0, 8000) });`, [id]);
const appleMarkRead =(id) => mac.jxa(`${BOXES} find(args[0]).m.readStatus = true; return JSON.stringify('marked read');`, [id]);
// to: 'trash', 'archive' or 'inbox' (restore). → one { id, ok, messageId } or { id, error } for each
const appleMove = (ids, to) => mac.jxa(`${BOXES}
  const [ids, to] = args;
  return JSON.stringify(ids.map((id) => {
    try {
      const { acc, m, trashed } = find(id);
      if (to === 'inbox' && !trashed) throw new Error('That message is not in the Trash');
      if (to !== 'inbox' && trashed) throw new Error('That message is already in the Trash');
      const box = boxOf(acc, to), messageId = m.messageId();
      if (to === 'archive') m.readStatus = true;
      Mail.move(m, { to: box });
      return { id, ok: true, messageId };
    } catch (e) { return { id, error: String(e.message || e) }; }
  }));`, [ids, to], 60000 + ids.length * 3000);
// Mail can quietly swap a sender it can't use for the account's own, so it is read back before sending: anything but
// the address (and name) on the Allow card, and nothing is sent.
function appleSend(account, { to, cc, subject, body, from, from_name }) {
  return mac.jxa(`
    const Mail = Application('Mail');
    const [to, cc, subject, body, from, fromName] = args;
    const wanted = fromName ? fromName + ' <' + from + '>' : from;
    const msg = Mail.OutgoingMessage({ subject, content: body, visible: false });
    Mail.outgoingMessages.push(msg);
    const split = (s) => String(s || '').split(/[,;]/).map((x) => x.trim()).filter(Boolean);
    for (const a of split(to)) msg.toRecipients.push(Mail.Recipient({ address: a }));
    for (const a of split(cc)) msg.ccRecipients.push(Mail.CcRecipient({ address: a }));
    msg.sender = wanted;
    delay(1);
    const got = String(msg.sender() || '').trim(), parts = got.match(/^(.*?)<([^<>]*)>$/);
    const address = (parts ? parts[2] : got).trim().toLowerCase();
    const shown = parts ? parts[1].trim().replace(/^"|"$/g, '') : '';
    if (address !== from.toLowerCase() || (fromName && shown !== fromName)) {
      try { Mail.delete(msg); } catch (e) {}
      throw new Error('Mail would not send as ' + wanted + ' (it chose "' + got + '"), so nothing was sent');
    }
    if (msg.send() === false) throw new Error('Mail could not send it');
    return JSON.stringify('Sent "' + subject + '" to ' + to + ' from ' + wanted);`, [to, cc || '', subject || '', body || '', from, from_name || ''], 60000);
}

// ---------------------------------------------------------------- the tools
async function search(a = {}) {
  const out = [], problems = [];
  const to = String(a.to || '').replace(/[\s{}()"']/g, '');
  a = { ...a, to };
  for (const acc of await resolve(a.account)) {
    try {
      if (acc.kind === 'gmail') {
        let q = a.query || '';
        if (!/\b(in|is|newer_than|older_than|after|before):/.test(q)) q = `in:${a.in_trash ? 'trash' : 'inbox'} ${a.unread_only ? 'is:unread ' : ''}newer_than:${Math.max(1, +a.days || (a.in_trash ? 30 : 14))}d ${q}`.trim();
        else if (a.in_trash && !/\bin:trash\b/.test(q)) q = `in:trash ${q}`;
        if (to) q += ` {to:${to} cc:${to} deliveredto:${to}}`;
        try { out.push(...(await google.gmailSearch(q, a.limit))); }
        catch (e) {
          // Apple Mail can't follow Gmail's search syntax, so such a search just reports the failure
          if (!acc.fallback || /\w:\S/.test(a.query || '')) throw e;
          console.warn('[orbit] Gmail API failed, reading Apple Mail instead:', e.message);
          out.push(...(await appleSearch(acc.fallback, a)));
        }
      } else out.push(...(await appleSearch(acc.name, a)));
    } catch (e) { problems.push(`${acc.kind === 'gmail' ? 'Gmail' : acc.name}: ${e.message}`); }
  }
  if (problems.length) return { messages: out, problems, warning: 'Some accounts could not be read. Say so rather than that the inbox is empty.' };
  return out.length ? out : 'No messages matched.';
}
const isGmailId = (id) => !String(id).includes('|');
const read = ({ id }) => (isGmailId(id) ? google.gmailRead(id) : appleRead(id));
const incoming = ({ id }) => (isGmailId(id) ? google.gmailIncoming(id) : appleIncoming(id));
const markRead = ({ id }) => (isGmailId(id) ? google.gmailMarkRead(id) : appleMarkRead(id));
async function archive({ id }) {
  if (isGmailId(id)) return google.gmailArchive(id);
  const [r] = await appleMove([id], 'archive');
  if (r.error) throw new Error(r.error);
  return 'archived';
}

// Many messages at once. One that fails doesn't stop the rest; if none worked, that is an error.
const MOST = 200;
async function each({ ids, id }, gmail, apple) {
  const all = [...new Set([].concat(ids || [], id || []).map(String))];
  if (!all.length) throw new Error('Which emails? Give their ids from search_mail.');
  if (all.length > MOST) throw new Error(`At most ${MOST} emails at a time`);
  const done = [], failed = [];
  const fail = (which, e) => failed.push({ id: which, error: String(e.message || e) });
  const fromGmail = all.filter(isGmailId), fromApple = all.filter((x) => !isGmailId(x));
  for (let i = 0; i < fromGmail.length; i += 5) {
    await Promise.all(fromGmail.slice(i, i + 5).map((x) => gmail(x).then(() => done.push({ id: x }), (e) => fail(x, e))));
  }
  if (fromApple.length) {
    try { for (const r of await apple(fromApple)) r.ok ? done.push(r) : fail(r.id, r.error); }
    catch (e) { fromApple.forEach((x) => fail(x, e)); }
  }
  if (!done.length) throw new Error(failed[0].error);
  return { done, failed };
}
async function remove(a) {
  const { done, failed } = await each(a, google.gmailTrash, (ids) => appleMove(ids, 'trash'));
  const restore_ids = done.map((r) => (isGmailId(r.id) ? r.id : r.messageId ? trashRef(r.id.slice(0, r.id.lastIndexOf('|')), r.messageId) : null)).filter(Boolean);
  return { moved_to_trash: done.length, restore_ids, ...(failed.length ? { failed } : {}) };
}
async function restore(a) {
  const { done, failed } = await each(a, google.gmailUntrash, (ids) => appleMove(ids, 'inbox'));
  return { restored: done.length, ...(failed.length ? { failed } : {}) };
}

const ADDRESS = /^[^\s<>@,;"]+@[^\s<>@,;"]+$/;
const oneLine = (s) => String(s || '').replace(/\s*[\r\n]+\s*/g, ', ').trim();

// The account and address an email goes from. A chosen address must be one of the account's own: never another.
async function sender(account, from) {
  if (!from) {
    if (!account) account = (await google.configured()) ? 'gmail' : '';
    if (!account) throw new Error('Which account should it go from? (gmail, icloud, university, or an Apple Mail account name)');
    const [acc] = await resolve(account);
    if (acc.kind === 'gmail') {
      const address = await apiAddress();
      if (!address) throw new Error('Google could not say which address Gmail sends from. Try again.');
      return { account: 'gmail', from: address };
    }
    const hit = (await appleAccounts()).find((a) => a.name === acc.name);
    if (!hit?.emails?.length) throw new Error(`${acc.name} has no email address in Apple Mail`);
    return { account: acc.name, from: hit.emails[0] };
  }
  if (!ADDRESS.test(from)) throw new Error(`"${from}" is not an email address`);
  const want = account ? (await resolve(account))[0] : null;
  const address = await apiAddress();
  if (address && canon(from) === canon(address) && (!want || want.kind === 'gmail')) return { account: 'gmail', from: address };
  const owners = (await appleAccounts()).filter((a) => a.enabled && sameAs(from)(a));
  const hit = want ? owners.find((a) => a.name === account) || owners.find((a) => a.name === want.name) : owners[0];
  if (!hit) {
    throw new Error(owners.length
      ? `${from} belongs to ${owners.map((a) => a.name).join(', ')}, not to "${account}". Nothing was sent.`
      : `${from} is not an address of any Apple Mail account on this Mac, so nothing was sent. It has to be listed for the account in Mail → Settings → Accounts.`);
  }
  return { account: hit.name, from: hit.emails.find((e) => canon(e) === canon(from)) };
}

// a time to send at, in this Mac's local time → epoch ms (null: now)
function sendTime(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'number' && !/^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}/.test(String(v).trim())) throw new Error('send_at needs a date and a time: "YYYY-MM-DDTHH:MM"');
  const at = typeof v === 'number' ? v : T.parse(v).getTime();
  if (!(at > Date.now())) throw new Error('That send time has already passed');
  if (at > Date.now() + 366 * 86400e3) throw new Error('Emails can be scheduled up to a year ahead');
  return at;
}
const sendWhen = (at) => new Date(at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });

// what the confirm card shows, checked before the user is asked
async function draft({ account = '', from = '', from_name = '', to, cc = '', subject = '', body, send_at }) {
  if (!String(to || '').trim() || !String(body || '').trim()) throw new Error('An email needs who it goes to and what it says');
  const at = sendTime(send_at);
  const both = String(from).match(/^\s*(.*?)\s*<([^<>]*)>\s*$/); // "Name <address>"
  const s = await sender(String(account).trim(), String(both ? both[2] : from).trim());
  const name = String(from_name || both?.[1] || data.prefs().senderNames?.[s.from.toLowerCase()] || '').replace(/[<>"\r\n]/g, '').trim();
  return { account: s.account, from: s.from, from_name: name, to: oneLine(to), cc: oneLine(cc), subject: oneLine(subject), body: String(body), ...(at ? { send_at: at, send_when: sendWhen(at) } : {}) };
}
// only reached from the Allow button of a confirm card (an IPC call Claude can't make)
async function send(d) {
  if (d.send_at) throw new Error('This email is for later, so it was not sent now');
  const ok = await draft(d);
  // the address on the card, or nothing
  if (d.from && canon(ok.from) !== canon(d.from)) throw new Error(`It would no longer go from ${d.from}, so nothing was sent`);
  return deliver(ok);
}
const deliver = (m) => (m.account === 'gmail' ? google.gmailSend(m) : appleSend(m.account, m));
// for a scheduled email (outbox.js): the stored message is sent as it is, so this only checks it still can be
async function verify(d) {
  const s = await sender(d.account, d.from);
  if (s.account !== d.account || canon(s.from) !== canon(d.from)) throw new Error(`It would no longer go from ${d.from}`);
}

module.exports = { accounts, search, read, incoming, markRead, archive, remove, restore, draft, send, verify, deliver };
