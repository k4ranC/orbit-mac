// Local times as Claude writes them ("YYYY-MM-DDTHH:MM", "YYYY-MM-DD", "HH:MM"), read as this Mac's local time.
const pad = (n) => String(n).padStart(2, '0');

function parse(s, { endOfDay = false } = {}) {
  s = String(s || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const [, y, mo, d, h, mi, se] = m;
    if (h == null) return endOfDay ? new Date(+y, mo - 1, +d, 23, 59) : new Date(+y, mo - 1, +d);
    return new Date(+y, mo - 1, +d, +h, +mi, +(se || 0));
  }
  m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (m) { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), now.getDate(), +m[1], +m[2]); }
  const d = new Date(s); // anything with an explicit offset
  if (isNaN(d)) throw new Error(`"${s}" is not a time: use YYYY-MM-DDTHH:MM`);
  return d;
}
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const day = (d) => fmt(d).slice(0, 10);
const addDays = (n, from = new Date()) => { const d = new Date(from); d.setDate(d.getDate() + n); return day(d); };
const hm = (d) => fmt(d).slice(11);
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
function span(hours) {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} minutes`;
  if (hours < 48) return `${Math.round(hours)} hours`;
  return `${Math.round(hours / 24)} days`;
}
const nice = (d) => d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

module.exports = { parse, fmt, day, addDays, hm, tz, span, nice, pad };
