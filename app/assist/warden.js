// Warden: holds the user to the study session they started. While it runs, timed or not (desk.js; never in a break), it
// looks every few seconds at which app is in front and the title of its window. If that is on their own list it says so
// (nudge), or hides the app as ⌘H does (lock). It never quits or closes anything, so nothing is lost, and there is
// always a way out: a pass for some minutes, ending the session, or the switch in Settings. Off until they turn it on.
// Titles are looked at on this Mac and not kept: the only record is how many times it stepped in that day.
const data = require('./data');
const T = require('./time');
const desk = require('./desk');
const { jxa } = require('./macos');

const EVERY = 6000, GRACE = 9000, AGAIN = 60e3; // between looks; in front this long before it counts; between two nudges
const NEVER = /^(orbit|finder|system settings|terminal|loginwindow)$/i; // never hidden, whatever the list says
const MODES = ['off', 'nudge', 'lock'];
let hooks = { notice: () => {}, say: () => {}, look: null, hide: null }, seen = { what: '', since: 0, told: 0 }, timer = null, looking = false, broken = 0;

const names = () => String(data.prefs().wardenList || '').split(/[,\n]/).map((x) => x.trim()).filter((x) => x.length > 1);
const passUntil = () => data.load('warden', {}).pass || 0;
const count = (key, n = 1) => data.update('warden', {}, (s) => { const d = T.day(new Date()); if (s.day !== d) Object.assign(s, { day: d, stopped: 0, passes: 0 }); s[key] = (s[key] || 0) + n; });

// which of their list this window is, or ''. A site is told by the title's own parts ("Cats - YouTube"), so a search
// about one ("how YouTube works - Google Search") doesn't count
function match(app, title, list = names()) {
  if (NEVER.test(app)) return '';
  const parts = String(title || '').split(/\s+[-–—|•·:/]\s+/).map((p) => p.replace(/^\(\d+\+?\)\s*/, '').trim().toLowerCase());
  return list.find((n) => { const w = n.toLowerCase(); return app.toLowerCase() === w || parts.some((p) => p === w || p.startsWith(`${w} photos`) || p.startsWith(`${w} videos`)); }) || '';
}
const look = () => jxa(`const p = Application('System Events').processes.whose({ frontmost: true })[0];
  let title = ''; try { title = p.attributes.byName('AXFocusedWindow').value().attributes.byName('AXTitle').value() || ''; } catch (e) {}
  return JSON.stringify({ pid: p.unixId(), app: p.name(), title });`, [], 5000);
const hide = (pid) => jxa(`const p = Application('System Events').processes.whose({ unixId: args[0] })[0]; if (p.frontmost()) p.visible = false; return 'true';`, [pid], 5000);

async function check(now = Date.now()) {
  const mode = data.prefs().warden;
  if (looking || !['nudge', 'lock'].includes(mode)) return;
  const block = desk.focus(now);
  if (!block || now < passUntil() || now < broken) { seen = { what: '', since: 0, told: 0 }; return; }
  looking = true;
  try {
    const w = await hooks.look(), what = match(w.app || '', w.title);
    if (!what) { seen.what = ''; return; }
    if (seen.what !== what) { seen = { ...seen, what, since: now }; return; }
    if (now - seen.since < GRACE || (mode === 'nudge' && now - seen.told < AGAIN)) return;
    seen = { what: '', since: 0, told: now };
    if (mode === 'lock') await hooks.hide(w.pid);
    count('stopped');
    const untimed = block.left == null; // no timer: held until they finish the topic or say they are stopping
    const text = untimed ? `${what} can wait until you finish this bit of ${block.module}.` : `${what} can wait. ${block.left} minute${block.left === 1 ? '' : 's'} of ${block.module} left in this block.`;
    hooks.notice({ kind: 'info', by: 'Orbit', title: 'Warden', text: `${text}${mode === 'lock' ? ' Need it for work? Say "give me a pass".' : ''}${untimed ? ' On a break? Say "stop studying".' : ''}` });
    hooks.say(text);
  } catch (e) {
    broken = now + 15 * 60e3; // said once, not every few seconds
    hooks.notice({ kind: 'info', by: 'Orbit', title: 'Warden', text: `Warden can't see which app is in front: ${e.message}` });
  } finally { looking = false; }
}

// ---------------------------------------------------------------- what the user can ask for
function status(now = Date.now()) {
  const s = data.load('warden', {}), today = s.day === T.day(new Date()) ? s : {}, b = desk.focus(now);
  return { mode: MODES.includes(data.prefs().warden) ? data.prefs().warden : 'off', list: names(), ...(b ? { in_a_block: b.module, ...(b.left == null ? {} : { minutes_left: b.left }) } : { in_a_block: false }), ...(now < passUntil() ? { pass_until: T.hm(new Date(passUntil())) } : {}), stepped_in_today: today.stopped || 0, passes_today: today.passes || 0 };
}
function set({ mode, add = [], remove = [] } = {}) {
  if (mode && !MODES.includes(mode)) throw new Error('mode is off, nudge or lock');
  const flat = (v) => [].concat(v || []).map((x) => String(x).replace(/[,\n]/g, ' ').trim()).filter(Boolean), gone = flat(remove).map((x) => x.toLowerCase());
  const list = [...names().filter((n) => !gone.includes(n.toLowerCase())), ...flat(add).filter((n) => !names().some((x) => x.toLowerCase() === n.toLowerCase()))];
  data.setPrefs({ ...(mode ? { warden: mode } : {}), wardenList: list.join(', ') });
  return status();
}
function pass({ minutes = 5 } = {}, now = Date.now()) {
  const n = Math.max(1, Math.min(60, Math.round(+minutes) || 5));
  data.update('warden', {}, (s) => { s.pass = now + n * 60e3; });
  count('passes');
  return `A pass until ${T.hm(new Date(now + n * 60e3))}`;
}
function init(o = {}) {
  hooks = { look, hide, notice: () => {}, say: () => {}, ...o }; seen = { what: '', since: 0, told: 0 }; broken = 0; looking = false;
  clearInterval(timer);
  if (o.start) { timer = setInterval(() => { check(); }, EVERY); timer.unref?.(); }
}

module.exports = { init, check, match, status, set, pass };
