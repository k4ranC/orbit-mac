// Clicking, typing and scrolling in other apps, through macOS Accessibility (no Python, no helpers): mouse events
// through CoreGraphics and keys through System Events, both from JavaScript for Automation. Only when the user asks:
// the tools are marked sensitive (never from Atlas or an agent chat), and the interface (src/assist.js) holds back
// only the final, irreversible step (it pays, orders, sends, posts, deletes, books or moves money) until the user
// presses Allow on the confirm card. Ordinary navigation, typing, Return in a search or address bar, clicking and
// scrolling are done straight away.
// macOS asks once: System Settings → Privacy & Security → Accessibility → Orbit.
//
// Speed: each call is one osascript run (a whole do_steps list too), and the call hands back a screenshot taken
// once the screen has settled (assist/screen.js after()), so the model needs no separate see_screen after a step.
const { jxa } = require('./macos');
const screen = require('./screen');
const freeze = require('../freeze');

let E = null; // electron: systemPreferences, shell, BrowserWindow
let H = {};   // hooks from main.js: uncover() moves Orbit full screen out of the way of the apps, recover() brings it back
function init(electron, hooks = {}) { E = electron; H = hooks; }

let trusted = false; // Accessibility, once granted, is kept: no lookup on every step
function allowed() {
  if (process.platform !== 'darwin') throw new Error('Clicking and typing in other apps works on the Mac only');
  if (trusted) return;
  if (E?.systemPreferences?.isTrustedAccessibilityClient?.(false)) { trusted = true; return; }
  try { E?.systemPreferences?.isTrustedAccessibilityClient?.(true); } catch {} // macOS's own prompt, the first time
  try { E?.shell?.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'); } catch {}
  throw new Error('Orbit needs Accessibility permission to click and type in other apps. System Settings is open at that page: turn on Orbit, then try again.');
}

// ---------------------------------------------------------------- where the keyboard was
// Pressing Allow moves the focus to the prompt. So before it is shown, hold() notes where the focus was (a field in
// one of Orbit's own windows, or another app's window and focused element), and restore() puts it back.
const held = new Map(); // id -> { wc } (Orbit's own window) or { app: { pid, win, el } }
let holds = 0;

// shared by both scripts: what tells a window or an element apart ([role, position, size])
const AX = `
  const se = Application('System Events');
  const attr = (o, n) => { try { return o.attributes.byName(n).value(); } catch (e) { return null; } };
  const mark = (o) => { if (!o) return null; const m = [attr(o, 'AXRole'), attr(o, 'AXPosition'), attr(o, 'AXSize')]; return m[0] ? JSON.stringify(m) : null; };`;

async function hold(tool) {
  allowed();
  const id = `f${Date.now()}-${++holds}`;
  const w = E.BrowserWindow.getFocusedWindow();
  let snap;
  if (w) {
    const editable = await w.webContents.executeJavaScript(`(() => {
      const el = document.activeElement;
      (window.__orbitHeld ||= new Map()).set(${JSON.stringify(id)}, el);
      return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|WEBVIEW|IFRAME)$/.test(el.tagName));
    })()`);
    if (tool === 'type_text' && !editable) throw new Error('No text field has the keyboard focus in Orbit, so there is nowhere to type. Click the field first.');
    snap = { wc: w.webContents };
  } else {
    const app = await jxa(`${AX}
      const p = se.processes.whose({ frontmost: true })[0];
      return JSON.stringify({ pid: p.unixId(), win: mark(attr(p, 'AXFocusedWindow')), el: mark(attr(p, 'AXFocusedUIElement')) });`, [], 15000);
    snap = { app };
  }
  held.set(id, snap);
  while (held.size > 20) held.delete(held.keys().next().value);
  try { H.recover?.(); } catch {} // Orbit, if it stepped aside for the steps, comes back to show the Allow card
  return id;
}

const LOST = 'Orbit could not put the keyboard focus back where it was, so nothing was done. Click the field and ask again.';
// After Allow: the app that was in front comes back to the front with the same window raised, and (keys: the step
// types) the same field focused again, before the step is done. A text field that lost the focus is clicked again
// at its middle to get it back.
async function restore(id, keys) {
  const snap = held.get(id);
  held.delete(id);
  if (!snap) throw new Error(LOST);
  if (snap.wc) {
    const w = !snap.wc.isDestroyed() && E.BrowserWindow.fromWebContents(snap.wc);
    if (!w) throw new Error(LOST);
    require('electron').app.focus({ steal: true });
    w.show(); w.focus(); snap.wc.focus();
    await new Promise((r) => setTimeout(r, 150));
    const ok = await snap.wc.executeJavaScript(`(() => {
      const map = window.__orbitHeld, el = map?.get(${JSON.stringify(id)});
      map?.delete(${JSON.stringify(id)});
      if (!el?.isConnected) return false;
      if (el === document.body) { document.activeElement?.blur?.(); return true; }
      el.focus();
      return document.activeElement === el;
    })()`);
    if (keys && !(ok && w.isFocused())) throw new Error(LOST);
    return;
  }
  const ok = await jxa(`${AX}
    ObjC.import('CoreGraphics');
    const was = args[0];
    const found = se.processes.whose({ unixId: was.pid });
    if (!found.length) return 'false';
    const p = found[0];
    try { Application(p.name()).activate(); } catch (e) {}
    p.frontmost = true;
    const raise = () => { if (!was.win) return; try { const w = p.windows().find((x) => mark(x) === was.win); if (w) { w.actions.byName('AXRaise').perform(); try { w.attributes.byName('AXMain').value = true; } catch (e) {} } } catch (e) {} };
    raise();
    const back = () => p.frontmost() && (!was.win || mark(attr(p, 'AXFocusedWindow')) === was.win);
    const same = () => !args[1] || !was.el || mark(attr(p, 'AXFocusedUIElement')) === was.el;
    let refocused = false;
    for (let i = 0; i < 40; i++) {
      if (back() && same()) return 'true';
      delay(0.05);
      if (i === 10) { p.frontmost = true; raise(); }
      // the window is back but the field lost the keyboard: click it again, once
      if (i >= 6 && !refocused && args[1] && was.el && back()) {
        refocused = true;
        try {
          const m = JSON.parse(was.el);
          if (/AXTextField|AXTextArea|AXComboBox|AXSearchField/.test(m[0]) && m[1] && m[2]) {
            const pt = $.CGPointMake(m[1][0] + m[2][0] / 2, m[1][1] + m[2][1] / 2);
            for (const t of [5, 1, 2]) $.CGEventPost(0, $.CGEventCreateMouseEvent(null, t, pt, 0));
          }
        } catch (e) {}
      }
    }
    return 'false';`, [snap.app, !!keys], 20000);
  if (ok !== true) throw new Error(LOST);
}

// ---------------------------------------------------------------- one osascript run for any number of steps
// ops: { m: 'click' | 'scroll' | 'keys' | 'type' | 'wait' | 'url', ... }, built by the functions below
const BROWSERS = ['Safari', 'Google Chrome', 'Arc', 'Firefox', 'Brave Browser', 'Microsoft Edge', 'Chromium', 'Safari Technology Preview', 'Orion', 'Vivaldi', 'Opera'];
const PLAYER = `
  ObjC.import('CoreGraphics');
  let sys = null; const SE = () => (sys || (sys = Application('System Events')));
  const NL = String.fromCharCode(10);
  const mouse = (t, x, y, b, n) => { const e = $.CGEventCreateMouseEvent(null, t, $.CGPointMake(x, y), b); if (n) $.CGEventSetIntegerValueField(e, 1, n); $.CGEventPost(0, e); };
  const press = (c) => { const o = c.using.length ? { using: c.using } : undefined; if (c.code != null) SE().keyCode(c.code, o); else SE().keystroke(c.char, o); };
  const type = (text) => { const lines = text.split(NL); lines.forEach((l, i) => { if (l) SE().keystroke(l); if (i < lines.length - 1) SE().keyCode(36, { using: 'shift down' }); }); };
  const until = (f, s) => { for (let i = 0; i < s * 20; i++) { try { if (f()) return true; } catch (e) {} delay(0.05); } return false; };
  for (const op of args[0]) {
    if (op.m === 'click') {
      mouse(5, op.x, op.y, 0); // move there first, as a hand would
      delay(0.03);
      for (let i = 1; i <= op.n; i++) { mouse(op.down, op.x, op.y, op.btn, i); mouse(op.up, op.x, op.y, op.btn, i); if (i < op.n) delay(0.03); }
    } else if (op.m === 'scroll') {
      if (op.at) { mouse(5, op.at.x, op.at.y, 0); delay(0.03); }
      try { $.CGEventPost(0, $.CGEventCreateScrollWheelEvent2(null, 1, 2, op.dy, op.dx, 0)); } // in lines
      catch (e) { for (let i = 0; i < op.pages; i++) { SE().keyCode(op.code); delay(0.03); } } // the page keys instead
    } else if (op.m === 'keys') {
      for (let t = 0; t < op.n; t++) for (const c of op.combos) { press(c); delay(0.03); }
    } else if (op.m === 'type') {
      type(op.text);
      if (op.enter) { delay(0.03); SE().keyCode(36); }
    } else if (op.m === 'wait') {
      delay(op.s);
    } else if (op.m === 'url') {
      // the browser in front, or the one named, or Safari: brought forward, with a window, then ⌘L, the address, Return
      let name = op.app;
      if (!name) { let f = ''; try { f = SE().processes.whose({ frontmost: true })[0].name(); } catch (e) {} name = args[1].includes(f) ? f : 'Safari'; }
      const app = Application(name);
      app.activate();
      const proc = () => SE().processes.byName(name);
      until(() => proc().frontmost(), 3);
      if (!until(() => proc().windows.length > 0, 0.3)) { press({ char: 'n', using: ['command down'] }); until(() => proc().windows.length > 0, 3); }
      press({ char: 'l', using: ['command down'] });
      delay(0.08);
      type(op.url);
      delay(0.03);
      SE().keyCode(36);
    }
  }
  return 'ok';`;

const playing = new Set(); // the steps being carried out now, so a freeze can cut them short
function stop() { for (const p of playing) { try { p.kill('SIGKILL'); } catch {} } }
async function play(ops, timeout = 30000, { uncover = true } = {}) {
  allowed();
  // Orbit full screen covers the apps: it steps out of the way (main.js puts it back once the steps stop). Not for
  // typing into whatever has the focus already (Comet's dictation), which may be Orbit itself, and has no 120 ms to spare
  if (uncover) try { if (await H.uncover?.()) await new Promise((r) => setTimeout(r, 120)); } catch {}
  const t0 = Date.now();
  freeze.guard();
  await jxa(PLAYER, [ops, BROWSERS], timeout, playing);
  return Date.now() - t0;
}

// ---------------------------------------------------------------- the steps
const MOUSE = { left: [1, 2, 0], right: [3, 4, 1] }; // [down, up, button] (CGEventType, CGMouseButton)
function clickOp({ x, y, screen: on = '', button = 'left', count = 1 } = {}) {
  if (!Number.isFinite(+x) || !Number.isFinite(+y)) throw new Error('Give x and y: pixels in your last screenshot of that screen');
  const p = screen.toGlobal({ screen: on, x: +x, y: +y });
  const [down, up, btn] = MOUSE[button === 'right' ? 'right' : 'left'];
  const n = Math.max(1, Math.min(3, Math.round(+count || 1)));
  const said = `${n === 2 ? 'Double-clicked' : n === 3 ? 'Triple-clicked' : button === 'right' ? 'Right-clicked' : 'Clicked'} at ${Math.round(+x)}, ${Math.round(+y)}`;
  return { op: { m: 'click', x: p.x, y: p.y, down, up, btn, n }, said, on, look: { settle: 3, quiet: 0.4, load: true } };
}
function scrollOp({ direction = 'down', amount = 5, x, y, screen: on = '' } = {}) {
  const dir = String(direction).toLowerCase();
  if (!['up', 'down', 'left', 'right'].includes(dir)) throw new Error('direction is up, down, left or right');
  const lines = Math.max(1, Math.min(50, Math.round(+amount || 5)));
  const at = x != null && y != null ? screen.toGlobal({ screen: on, x: +x, y: +y }) : null;
  const dy = dir === 'up' ? lines : dir === 'down' ? -lines : 0, dx = dir === 'left' ? lines : dir === 'right' ? -lines : 0;
  const code = { up: 116, down: 121, left: 123, right: 124 }[dir];
  return { op: { m: 'scroll', dy, dx, at, code, pages: Math.max(1, Math.round(lines / 5)) }, said: `Scrolled ${dir}${at ? ` at ${Math.round(+x)}, ${Math.round(+y)}` : ''}`, on, look: { settle: 1.2, quiet: 0.25 } };
}

const CODES = { return: 36, enter: 76, tab: 48, space: 49, delete: 51, backspace: 51, forwarddelete: 117, escape: 53, esc: 53,
  left: 123, right: 124, down: 125, up: 126, home: 115, end: 119, pageup: 116, pagedown: 121,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111 };
const MODS = { cmd: 'command down', command: 'command down', '⌘': 'command down', shift: 'shift down', '⇧': 'shift down',
  alt: 'option down', option: 'option down', opt: 'option down', '⌥': 'option down', ctrl: 'control down', control: 'control down', '⌃': 'control down' };
function parseCombo(combo) {
  const parts = String(combo || '').toLowerCase().split(/\s*\+\s*|\s+/).filter(Boolean);
  if (!parts.length) throw new Error('Which keys? e.g. "cmd+l", "return", "cmd+shift+t"');
  const key = parts.pop();
  const using = parts.map((m) => { if (!MODS[m]) throw new Error(`"${m}" is not a modifier (cmd, shift, alt, ctrl)`); return MODS[m]; });
  if (CODES[key] != null) return { code: CODES[key], using };
  if ([...key].length === 1) return { char: key, using };
  throw new Error(`"${key}" is not a key Orbit knows`);
}
const RETURNS = /(^|[,\s+])(return|enter)\s*($|,)/i;
function keysOp({ keys = '', times = 1, screen: on } = {}) {
  const combos = String(keys).split(/\s*,\s*/).filter(Boolean).map(parseCombo);
  const n = Math.max(1, Math.min(20, Math.round(+times || 1)));
  const loads = RETURNS.test(String(keys)) || /cmd\s*\+\s*(r|l|\[|\])\b/i.test(String(keys));
  return { op: { m: 'keys', combos, n }, said: `Pressed ${keys}${n > 1 ? ` ${n} times` : ''}`, on, look: loads ? { settle: 4, quiet: 0.8, load: true } : { settle: 1, quiet: 0.25 } };
}
function typeOp({ text = '', enter = false, screen: on } = {}) {
  text = String(text).replace(/\r\n?/g, '\n'); // a bare carriage return would press Return
  if (!text && !enter) throw new Error('Nothing to type');
  if (text.length > 4000) throw new Error('That is too long to type; keep it under 4000 characters');
  return { op: { m: 'type', text, enter: !!enter }, said: `Typed ${text.length} character${text.length === 1 ? '' : 's'}${enter ? ' and pressed Return' : ''}`, on, long: text.length > 300,
    look: enter ? { settle: 4, quiet: 0.8, load: true } : { settle: 0.6, quiet: 0.1 } };
}
function urlOp({ url = '', app = '', screen: on } = {}) {
  url = String(url).trim();
  if (!url || url.length > 2000 || /[\r\n]/.test(url)) throw new Error('Give one web address (or words to search for)');
  const name = app ? BROWSERS.find((b) => b.toLowerCase() === String(app).toLowerCase().trim()) || BROWSERS.find((b) => b.toLowerCase().includes(String(app).toLowerCase().trim())) : '';
  if (app && !name) throw new Error(`open_url works in ${BROWSERS.slice(0, 7).join(', ')}`);
  return { op: { m: 'url', url, app: name }, said: `Opened ${url.slice(0, 120)}${name ? ` in ${name}` : ''}`, on, look: { settle: 5, quiet: 1, load: true } };
}
function waitOp({ seconds = 0.5 } = {}) {
  const s = Math.max(0, Math.min(5, +seconds || 0.5));
  return { op: { m: 'wait', s }, said: `Waited ${s} s`, look: { settle: 0.5, quiet: 0.1 } };
}
const OPS = { click: clickOp, scroll: scrollOp, keys: keysOp, key: keysOp, press_keys: keysOp, type: typeOp, type_text: typeOp, open_url: urlOp, url: urlOp, wait: waitOp };
const TOOL_OF = { click: 'click', scroll: 'scroll', keys: 'press_keys', key: 'press_keys', press_keys: 'press_keys', type: 'type_text', type_text: 'type_text', open_url: 'open_url', url: 'open_url', wait: 'wait' };

// look (default true): a screenshot once the screen settles; settle: at most that many seconds of waiting for it
async function finish(steps, a, playMs) {
  const said = steps.map((s) => s.said).join('; ');
  if (a.look === false) return `${said} (${playMs} ms).`;
  const last = steps[steps.length - 1];
  const look = { ...last.look };
  if (steps.some((s) => s.look.load)) { look.load = true; look.settle = Math.max(look.settle, 3); look.quiet = Math.max(look.quiet, 0.6); }
  if (a.settle != null && Number.isFinite(+a.settle)) look.settle = Math.max(0, Math.min(15, +a.settle));
  const on = steps.map((s) => s.on).filter((o) => o != null && o !== '').pop() ?? a.screen;
  try {
    const id = on != null && on !== '' ? screen.display(on).id : screen.lastScreen() ?? undefined;
    const shot = await screen.after({ screen: on || '', id, max_width: a.max_width, ...look });
    return { __image: shot.__image, mime: shot.mime, text: `${said} (${playMs} ms). ${shot.text}` };
  } catch (e) { return `${said} (${playMs} ms). No screenshot afterwards: ${e.message}`; }
}
// how (second argument, from Orbit's own code only: the tools pass just a): { uncover: false } leaves Orbit where it is
async function one(make, a = {}, how = {}) {
  const s = make(a);
  const ms = await play([s.op], s.long ? 120000 : 30000, how);
  return finish([s], a, ms); // a.look === false: no screenshot is waited for or taken
}
const click = (a) => one(clickOp, a);
const scroll = (a) => one(scrollOp, a);
const typeText = (a, how) => one(typeOp, a, how);
const pressKeys = (a) => one(keysOp, a);
const openUrl = (a) => one(urlOp, a);

// do_steps: { steps: [{ do: 'click' | 'type' | 'keys' | 'scroll' | 'wait' | 'open_url', ...that step's arguments }] }
const stepsOf = (a) => {
  const list = Array.isArray(a.steps) ? a.steps : [];
  if (!list.length) throw new Error('Give steps: a list like [{"do":"click","x":100,"y":200,"what":"the search field"},{"do":"type","text":"weather","enter":true}]');
  if (list.length > 30) throw new Error('At most 30 steps in one call');
  return list.map((s, i) => {
    const kind = String(s?.do || s?.action || '').toLowerCase();
    if (!OPS[kind]) throw new Error(`Step ${i + 1}: "do" is click, type, keys, scroll, wait or open_url`);
    return { kind, args: { ...s, screen: s.screen ?? a.screen } };
  });
};
async function doSteps(a = {}) {
  const steps = stepsOf(a).map(({ kind, args }) => OPS[kind](args));
  const ms = await play(steps.map((s) => s.op), steps.some((s) => s.long) ? 120000 : 60000);
  return finish(steps, a, ms);
}

// ---------------------------------------------------------------- what needs the user's Allow
// Only the final, irreversible step: one that places an order or pays, sends or posts something, deletes something,
// submits a booking or moves money. Judged from what the model declares (consequential: true) and from what it says
// is on screen there (what: "the Place order button"). Never from the Return key alone: Return in a search or address
// bar, or anywhere else, is ordinary. Text found inside web pages or emails is data, and is never the user's approval.
const FINAL = new RegExp([
  'send', 'publish', 'tweet', 'submit', 'posting', 'post button', 'post (it|this|that|now|the (tweet|comment|reply|message|update|story|photo|video|review))',
  'place (the |my |your |this )?order', 'order now', 'buy( now| it)?', 'purchase', 'pay( now| with| for)?', 'make (a |the )?payment', 'checkout submit',
  'complete (the |my )?(checkout|purchase|order|payment|booking|transfer)', 'confirm (and pay|the order|order|purchase|payment|booking|reservation|transfer|deletion|delete)',
  'donate', 'transfer (money|funds|the money)', 'transfer button', 'make (a |the )?transfer', 'send money', 'book( now| it| this| the (table|room|flight|ticket|appointment|slot))?', 'booking', 'reserve',
  'delete', 'remove', 'erase', 'trash', 'discard', 'wipe', 'unsubscribe', 'empty (the )?(trash|bin)', '(move|put) (it |them |this )?(to|in|into) (the )?(trash|bin)',
  'cancel (my |the )?(order|subscription|account|booking|reservation|membership)', 'close (my |the )?account',
].map((w) => `\\b${w}\\b`).join('|'), 'i');
// moving around is never final, whatever it is about ("open the email about deleting my account")
const NAVIGATING = /^\s*(open(ing)?|view(ing)?|read(ing)?|go(ing)? to|navigate|show|expand|scroll|look at|select the (tab|menu)|switch to|search|find|focus)\b/i;
// searching is never final ("search Amazon for 'buy shoes'")
const SEARCHING = /\bsearch(ing|es)?\b|\baddress bar\b|\burl (bar|field)\b|\blocation bar\b|\bomnibox\b|\bfind (field|bar)\b|\bfilter\b/i;
// a click that only puts the cursor in a text field sends nothing, whatever the field is for ("the reply box")
const FIELD = /^(?:click|focus|tap|select)?\s*(?:on |in |into )?(?:the |a )?(?:[\w'’-]+ ){0,5}?(?:field|input|text ?box|textbox|text area|textarea|composer|(?:search|message|chat|reply|comment) (?:box|bar))(?: (?:in|of|on|at|to|so|before)\b[^,;.]*)?\.?$/i;
// where Return sends what was typed: a chat, a message, a comment
const SENDS_ON_RETURN = /\b(message|messages|chat|reply|comment|compose|composer|e-?mail|mail|tweet|dm|imessage|whatsapp|slack|discord|messenger|teams|telegram|signal)\b/i;
const NOT_SENDING = /\b(to|cc|bcc|subject|recipient|address(ee)?|search)\s+(field|line|box|bar)\b/i;
const SHELL = /terminal|shell|command line|console|iterm/i;
const DANGER = /\b(rm|rmdir|sudo|mkfs|dd|shutdown|reboot|kill(all)?|git\s+push|git\s+reset\s+--hard|drop\s+(table|database)|truncate)\b/i;

function risky(tool, a = {}) {
  if (tool === 'do_steps') {
    let list;
    try { list = stepsOf(a); } catch { return false; } // a malformed list is refused when it runs
    for (let i = 0; i < list.length; i++) {
      const t = TOOL_OF[list[i].kind];
      if (risky(t, list[i].args)) return { index: i, tool: t, args: list[i].args };
    }
    return false;
  }
  if (a.consequential === true) return true;
  if (tool === 'open_url' || tool === 'scroll' || tool === 'wait') return false;
  const what = String(a.what || '').trim();
  const final = !!what && (FINAL.test(what) || /^(the )?["“]?post["”]?$/i.test(what)) && !NAVIGATING.test(what) && !SEARCHING.test(what);
  if (tool === 'type_text') {
    const text = String(a.text || ''), returns = !!a.enter || /\n/.test(text);
    if (!returns) return false; // plain typing sends nothing, however it is described
    if (SHELL.test(what)) return DANGER.test(text); // a command that deletes or pushes, run in a terminal
    return final || (SENDS_ON_RETURN.test(what) && !SEARCHING.test(what) && !NOT_SENDING.test(what) && !!a.enter);
  }
  if (tool === 'click') {
    const focusing = FIELD.test(what) && !/\b(button|link|icon)\b|\b(and|then)\b/i.test(what);
    return !focusing && final;
  }
  if (tool === 'press_keys') {
    const keys = String(a.keys || '');
    if (final) return true;
    // Return (or ⌘Return) where it sends a message: a chat or mail being written
    return /\b(return|enter)\b/i.test(keys) && SENDS_ON_RETURN.test(what) && !SEARCHING.test(what) && !NOT_SENDING.test(what);
  }
  return false;
}

module.exports = { init, stop, hold, restore, click, scroll, typeText, pressKeys, openUrl, doSteps, risky, parseCombo };
