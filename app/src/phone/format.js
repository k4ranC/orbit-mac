// Dates, times and small wording for the phone. Pure, so tests/phone-format.test.mjs can check them.
const two = (n) => String(n).padStart(2, '0');
export const dayKey = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const localTime = (d) => `${dayKey(d)}T${two(d.getHours())}:${two(d.getMinutes())}`; // what a date-time field and the Mac both use
export const hm = (d) => `${two(d.getHours())}:${two(d.getMinutes())}`;
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// "2026-12-22" and "2026-12-22T09:30" as local time (Date alone reads the first as UTC)
export function parse(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(s || ''));
  if (!m) return null;
  // one with a zone (mail's dates) is left to Date
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(s)) { const d = new Date(s); return Number.isNaN(+d) ? null : d; }
  return new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
}
const daysBetween = (a, b) => Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 864e5);
export function dayName(d, now = new Date()) {
  const n = daysBetween(now, d);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  if (n > 1 && n < 7) return DAYS[d.getDay()];
  return `${DAYS[d.getDay()].slice(0, 3)} ${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ''}`;
}
export const dateLine = (d) => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
// how long ago: "now", "12 min", "3 h", then the day
export function ago(ms, now = Date.now()) {
  if (!ms) return '';
  const m = Math.floor((now - ms) / 60e3);
  if (m < 1) return 'now';
  if (m < 60) return `${m} min`;
  if (m < 24 * 60 && daysBetween(new Date(ms), new Date(now)) === 0) return `${Math.floor(m / 60)} h`;
  return dayName(new Date(ms), new Date(now));
}
// a countdown: "4:05", "1:02:09"
export function countdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${two(m)}` : m}:${two(s % 60)}`;
}
export function span(ms) { const m = Math.max(0, Math.round(ms / 60e3)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; }
export const greeting = (h) => (h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');
// 'late', 'soon' (within two days) or '' for a deadline
export function urgency(iso, now = new Date()) { const d = parse(iso); if (!d) return ''; const h = (d - now) / 3600e3; return h < 0 ? 'late' : h < 48 ? 'soon' : ''; }
// "Ann Lee <ann@x.org>" → "Ann Lee"
export const sender = (from) => (String(from || '').replace(/<[^>]*>/, '').replace(/^["'\s]+|["'\s]+$/g, '') || String(from || '').replace(/[<>]/g, ''));
export const address = (from) => /<([^>]+)>/.exec(String(from || ''))?.[1] || String(from || '').trim();
// a streamed piece added to a message: null when pieces were missed, and the chat has to be read again
export const addDelta = (text, from, more) => (from > text.length ? null : text.slice(0, from) + more);
