// A real terminal (xterm.js + node-pty in the main process): the user's login shell in the requested folder.
// It runs a command only when the caller passes one (an agent's "Claude here" passes claude).
import { bridge } from '../bridge.js';
import { settings } from '../store.js';

const ptyListeners = new Map();
bridge.onTermData((id, d) => ptyListeners.get(id)?.data(d));
bridge.onTermExit((id, code) => ptyListeners.get(id)?.exit(code));

function theme() {
  const cs = getComputedStyle(document.documentElement);
  const accent = cs.getPropertyValue('--accent').trim();
  return {
    background: 'rgba(0,0,0,0)', foreground: '#dfe9ff', cursor: accent, cursorAccent: '#05070d',
    selectionBackground: 'rgba(255,255,255,.18)',
    black: '#1b2030', brightBlack: '#5b6478', red: '#ff6b81', brightRed: '#ff8fa0', green: '#4ef0a5', brightGreen: '#7ff7c0',
    yellow: '#ffc857', brightYellow: '#ffd98a', blue: '#7c9cff', brightBlue: '#a5bcff', magenta: '#c79bff', brightMagenta: '#dcbfff',
    cyan: accent, brightCyan: '#b5f4ff', white: '#dfe9ff', brightWhite: '#ffffff',
  };
}

export function TerminalApp(body, { win, opts, toast }) {
  const label = opts.label || (opts.cwd ? opts.cwd.split('/').filter(Boolean).pop() : 'home');
  win.setSub(label + (opts.command ? ` · ${opts.command}` : ''));
  body.innerHTML = '<div class="term"></div>';
  const host = body.querySelector('.term');
  if (!window.Terminal) { host.innerHTML = '<div class="term-note empty">Run <code>npm install</code> in the Orbit folder to enable terminals.</div>'; return {}; }

  const term = new window.Terminal({
    fontFamily: '"SF Mono", Menlo, ui-monospace, monospace', fontSize: settings.get('termFontSize') || 12.5, lineHeight: 1.25,
    cursorBlink: true, cursorStyle: 'bar', allowTransparency: true, theme: theme(), scrollback: 5000, macOptionIsMeta: true,
  });
  const fit = new window.FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(host);
  let id = null;
  let cwd = null, busy = false, asking = null, poll = null;
  // where the shell is now, so the terminal comes back in the same folder
  const look = async () => { const r = id && (await bridge.termCwd?.(id)); if (r) { cwd = r.cwd || cwd; busy = r.busy; } };
  const lookSoon = () => { clearTimeout(asking); asking = setTimeout(look, 800); };
  const doFit = () => { try { fit.fit(); if (id) bridge.termResize(id, term.cols, term.rows); } catch {} };
  const ro = new ResizeObserver(() => doFit());
  ro.observe(host);
  setTimeout(doFit, 60);
  const unsub = settings.subscribe((p) => {
    if ('accent' in p) term.options.theme = theme();
    if ('termFontSize' in p) { term.options.fontSize = p.termFontSize; doFit(); }
  });
  // ⌘= / ⌘- / ⌘0 change the text size of every terminal
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown' || !(e.metaKey || e.ctrlKey)) return true;
    const cur = settings.get('termFontSize') || 12.5;
    if (e.key === '=' || e.key === '+') { settings.set({ termFontSize: Math.min(24, cur + 1) }); return false; }
    if (e.key === '-') { settings.set({ termFontSize: Math.max(9, cur - 1) }); return false; }
    if (e.key === '0') { settings.set({ termFontSize: 12.5 }); return false; }
    return true;
  });
  // drop files or folders from Finder to type their paths
  host.addEventListener('dragover', (e) => { e.preventDefault(); host.classList.add('drop'); });
  host.addEventListener('dragleave', () => host.classList.remove('drop'));
  host.addEventListener('drop', (e) => {
    e.preventDefault(); host.classList.remove('drop');
    const paths = [...e.dataTransfer.files].map((f) => bridge.pathForFile(f)).filter(Boolean).map((p) => (/[^\w@%+=:,./-]/.test(p) ? `'${p.replace(/'/g, `'\\''`)}'` : p));
    if (paths.length) { term.paste(paths.join(' ') + ' '); term.focus(); }
  });

  const failed = (msg) => term.writeln(`\x1b[31mThe terminal couldn't start.\x1b[0m\r\n${msg}`);
  bridge.termCreate({ cwd: opts.cwd, command: opts.command, cols: term.cols, rows: term.rows }).then((r) => {
    if (r.error) return failed(r.error);
    if (r.fallback) { term.writeln('\x1b[2mOpened in Terminal.app (node-pty is not installed).\x1b[0m'); toast('Opened in Terminal.app', 'Terminal'); return; }
    if (r.demo) return demo(term, opts);
    if (!r.id) return failed('No shell was started.');
    id = r.id;
    ptyListeners.set(id, { data: (d) => term.write(d), exit: (c) => term.writeln(`\r\n\x1b[2m[process exited ${c}]\x1b[0m`) });
    term.onData((d) => { bridge.termWrite(id, d); if (d.includes('\r')) lookSoon(); });
    poll = setInterval(look, 5000);
    lookSoon();
    doFit();
    if (!opts.restoring) term.focus();
  }).catch((e) => failed(e.message));

  return {
    get reopenOpts() { const { restoring, ...rest } = opts; return cwd ? { ...rest, cwd } : rest; },
    busy: () => busy,
    onResize: doFit,
    onFocus: () => term.focus(),
    unmount() { clearInterval(poll); clearTimeout(asking); ro.disconnect(); unsub(); if (id) { bridge.termKill(id); ptyListeners.delete(id); } term.dispose(); },
  };
}

// Browser preview only: a typed-out Claude Code session so the panel isn't empty.
function demo(term, opts) {
  const lines = [
    '\x1b[1mClaude Code\x1b[0m  \x1b[2m(preview)\x1b[0m',
    `\x1b[2m${opts.cwd || '~/Projects'}\x1b[0m`,
    '',
    '\x1b[2m> \x1b[0madd a dash ability to the player with a short cooldown',
    '',
    '\x1b[36m●\x1b[0m Reading \x1b[1msrc/player.ts\x1b[0m',
    '\x1b[36m●\x1b[0m Editing \x1b[1msrc/player.ts\x1b[0m  \x1b[32m+42\x1b[0m \x1b[31m-3\x1b[0m',
    '\x1b[36m●\x1b[0m Running \x1b[1mnpm test\x1b[0m … \x1b[32m48 passed\x1b[0m',
    '',
    'Dash is in: Shift dashes 4 tiles with a 1.2 s cooldown and a trail.',
  ];
  let i = 0;
  const next = () => { if (i < lines.length) { term.writeln(lines[i++]); setTimeout(next, 120 + Math.random() * 180); } else term.write('\r\n\x1b[2m> \x1b[0m'); };
  setTimeout(next, 400);
}
