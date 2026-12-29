// What a mid-air pinch may press. A list of what is allowed, not of what isn't: anything new in Orbit needs the mouse
// until it is added here. No imports and no DOM beyond closest() and textContent (tests/hand-safety.test.mjs).
//
// Two rules sit on top of the list and win over it:
//  - nothing inside a confirm card, toast, chat, web page or terminal is ever pressed
//  - in a menu, only the items marked for it (showMenu's `hand`)
//  - nothing whose words say it sends, buys, deletes, allows, signs in or out, or restarts

const NEVER = [
  '#confirms', '.confirm', '[data-hand="never"]',  // Allow / Don't allow
  '#cmdSuggest', '#toasts', '.toast', '.coursesite-report',
  'webview', 'iframe', '.xterm', '.cchat',          // pages, terminals, chats (their Send buttons)
  '.accounts', '.seg.perm', '.board',              // sign-ins, what agents may do, the Board's action buttons
].join(', ');

const ALLOWED = [
  '.scene-node', '.scene-head', '.crumbs button',  // the scene's buttons: they open panels, apps and cards, and send nothing
  '#topbar [data-open]', '#topbar .hands-chip',
  '#cmdOrb',                                        // puts the panels aside and brings them back
  '.win-light',
  '.launcher .app-tile',
  '.tasks .thead', '.tasks summary',
  '.usage .seg button', '.sp-tabs button',
  '.settings .set-tabs button', '.settings .swatch','.settings .toggle[data-t]',
  '[data-hand="ok"]',                               // the tutorial's buttons, and any panel that marks its own
].join(', ');

// a pinch puts the keyboard in these; it never types or submits anything
const FIELDS = 'input.field, textarea.field, #cmdInput';
const PRESSABLE = 'button, a, summary, select, label, input, textarea, [role="button"], .btn, .icon-btn';

const RISKY = /\b(allow|approve|confirm|send|submit|post|publish|reply|buy|pay|purchase|order|checkout|delete|remove|erase|discard|trash|clear|reset|archive|undo|sign (in|out)|log ?out|quit|install|rebuild|restart|run|start task)\b/i;
// an app or panel is named, not described: "Trash", say, opens a window
const NAMED = '.scene-node, .launcher .app-tile, .tasks .thead';

const words = (el) => [el.textContent, el.title, el.getAttribute?.('aria-label'), el.value].filter((x) => typeof x === 'string').join(' ').slice(0, 200);

// → { act: 'click' | 'focus', el } | { act: 'deny', el } | null (nothing there to press)
export function mayPress(el) {
  if (!el?.closest) return null;
  const never = el.closest(NEVER);
  if (never) return { act: 'deny', el: el.closest(PRESSABLE) || never };
  const ok = el.closest(ALLOWED);
  if (ok) {
    // closing a terminal ends whatever is running in it
    if (ok.closest('.win-light.close') && ok.closest('.win[data-app="terminal"]')) return { act: 'deny', el: ok };
    if (!ok.closest(NAMED) && RISKY.test(words(ok))) return { act: 'deny', el: ok };
    return { act: 'click', el: ok };
  }
  const field = el.closest(FIELDS);
  if (field) return { act: 'focus', el: field };
  const other = el.closest(PRESSABLE);
  return other ? { act: 'deny', el: other } : null;
}

// two fingers scroll panels, never a terminal (there, scrolling can type arrow keys) or a web page
export function mayScroll(el) { return !!el?.closest && !el.closest('.xterm, webview, iframe'); }
