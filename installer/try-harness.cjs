// Runs inside a throwaway copy of the built app (try.mjs puts it there): starts the real app.asar with everything that
// could reach the person at this Mac switched off, then looks at what a new user would see.
// Off: windows on screen, menu bar icon, shortcuts, dialogs, other programs (so no AppleScript, keychain or Claude),
// the internet, permission questions, opening links. Orbit's own code is the untouched one from the installer.
const { app } = require('electron');
const Module = require('module'), cp = require('child_process'), net = require('net');
const fs = require('fs'), path = require('path'), { promisify } = require('util');

const OUT = process.env.ORBIT_TRY_OUT, HOME = process.env.HOME;
const result = { home: require('os').homedir(), userData: app.getPath('userData'), blocked: [], errors: [], pages: {} };
const end = (code) => { fs.writeFileSync(OUT, JSON.stringify(result, null, 2)); app.exit(code); };
const nothing = () => {};
const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
// anything but the empty test folder: stop before a line of Orbit runs
const inside = (p) => real(p).startsWith(real(HOME) + path.sep);
if (!OUT || !HOME || !app.commandLine.hasSwitch('user-data-dir') || real(result.home) !== real(HOME) || !inside(result.userData)) { result.errors.push('the test folder was not used, so Orbit was not started'); if (OUT) end(1); else app.exit(1); } else start();

function start() {
  process.on('uncaughtException', (e) => result.errors.push(`main: ${e.stack || e}`));
  process.on('unhandledRejection', (e) => result.errors.push(`main, a promise: ${e?.stack || e}`));

  // other programs: /usr/bin/false runs instead, so each looks like one that isn't there
  const no = '/usr/bin/false', saw = (c) => { const s = path.basename(String(c).split(' ')[0]); if (!result.blocked.includes(s)) result.blocked.push(s); };
  const { spawn, execFile, exec, spawnSync, execFileSync, execSync } = cp;
  const last = (a) => a.filter((x) => typeof x === 'function').slice(-1);
  const opts = (a) => { const o = a.find((x) => x && typeof x === 'object' && !Array.isArray(x)); return { ...o, shell: false, cwd: undefined }; };
  const calm = (child) => { child.stdin?.on('error', nothing); return child; }; // it ends before reading what it is sent
  cp.spawn = (c, ...a) => { saw(c); return calm(spawn(no, [], opts(a))); };
  cp.fork = (c) => { saw(c); return calm(spawn(no, [], { stdio: ['pipe', 'pipe', 'pipe', 'ipc'] })); };
  cp.execFile = (c, ...a) => { saw(c); return calm(execFile(no, [], opts(a), ...last(a))); };
  cp.exec = (c, ...a) => { saw(c); return calm(execFile(no, [], opts(a), ...last(a))); };
  cp.execFile[promisify.custom] = (c, ...a) => { saw(c); return promisify(execFile)(no, [], opts(a)); };
  cp.exec[promisify.custom] = cp.execFile[promisify.custom];
  cp.spawnSync = (c, ...a) => { saw(c); return spawnSync(no, [], opts(a)); };
  cp.execFileSync = (c, ...a) => { saw(c); return execFileSync(no, [], opts(a)); };
  cp.execSync = (c, ...a) => { saw(c); return execFileSync(no, [], opts(a)); };

  // the internet, and ports the running Orbit may be using (files used as sockets are fine)
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...a) {
    const o = Array.isArray(a[0]) ? a[0][0] : a[0];
    if (o && typeof o === 'object' ? o.path : typeof o === 'string' && !/^\d+$/.test(o)) return connect.apply(this, a);
    process.nextTick(() => this.destroy(new Error('offline in the test')));
    return this;
  };
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (...a) {
    const o = a[0];
    if (typeof o === 'string' || (o && typeof o === 'object' && o.path)) return listen.apply(this, a);
    process.nextTick(() => this.emit('error', new Error('no ports in the test')));
    return this;
  };
  globalThis.fetch = async () => { throw new TypeError('offline in the test'); };

  const E = require('electron');
  const windows = [];
  function HiddenWindow(o = {}) {
    const { simpleFullscreen, fullscreen, kiosk, ...rest } = o;
    const w = new E.BrowserWindow({ ...rest, show: false, webPreferences: { ...rest.webPreferences, backgroundThrottling: false } });
    for (const k of ['show', 'showInactive', 'focus', 'moveTop', 'maximize', 'restore', 'setSimpleFullScreen', 'setFullScreen', 'setKiosk']) w[k] = nothing;
    w.webContents.on('console-message', (e) => { if (e.level === 'error' && !/net::ERR_/.test(e.message)) result.errors.push(`page: ${e.message}`); });
    w.webContents.on('render-process-gone', (_e, d) => result.errors.push(`page stopped: ${d.reason}`));
    w.webContents.on('preload-error', (_e, p, err) => result.errors.push(`preload ${path.basename(p)}: ${err}`));
    windows.push(w);
    return w;
  }
  Object.setPrototypeOf(HiddenWindow, E.BrowserWindow);
  HiddenWindow.prototype = E.BrowserWindow.prototype;
  const quietly = (answers = {}) => new Proxy(function () {}, { get: (_t, k) => (k in answers ? answers[k] : nothing), construct: () => quietly(answers), apply: nothing });
  const off = {
    BrowserWindow: HiddenWindow, Tray: quietly(), Notification: quietly({ isSupported: () => false }),
    globalShortcut: quietly({ register: () => true, isRegistered: () => false }),
    dialog: quietly({ showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }), showMessageBox: async () => ({ response: 0 }), showMessageBoxSync: () => 0 }),
    shell: quietly({ openExternal: async () => {}, openPath: async () => '', trashItem: async () => {} }),
    clipboard: quietly({ readText: () => '', readHTML: () => '', availableFormats: () => [], readImage: () => E.nativeImage.createEmpty() }),
    systemPreferences: quietly({ getMediaAccessStatus: () => 'denied', askForMediaAccess: async () => false, isTrustedAccessibilityClient: () => false, getUserDefault: () => undefined, getAccentColor: () => '0a84ffff' }),
    desktopCapturer: quietly({ getSources: async () => [] }), powerSaveBlocker: quietly({ start: () => 0, isStarted: () => false }),
  };
  for (const k of ['setLoginItemSettings', 'focus', 'relaunch', 'setAsDefaultProtocolClient']) app[k] = nothing;
  const fake = new Proxy({}, { get: (_t, k) => (k in off ? off[k] : E[k]), has: (_t, k) => k in E });
  const load = Module._load;
  Module._load = function (request, parent, isMain) { return request === 'electron' && parent?.filename !== __filename ? fake : load.call(this, request, parent, isMain); };

  const asar = path.join(process.resourcesPath, process.env.ORBIT_TRY_START || 'real/app.asar');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, ms = 25000) => { for (const t = Date.now(); Date.now() - t < ms; await wait(300)) { const v = await Promise.resolve().then(f).catch(() => null); if (v) return v; } return null; };
  const js = (w, code) => w.webContents.executeJavaScript(code, true);
  // what the page holds, read through Orbit's own settings
  const LOOK = `import(new URL('store.js', location.href).href).then(({ settings }) => ({
    name: settings.get('name'), welcomed: settings.get('welcomed'), agents: settings.get('agents'), welcome: !!document.querySelector('.welcome'),
    heading: document.querySelector('.welcome h2')?.textContent || '', nameField: document.querySelector('.w-name')?.value ?? null,
    city: document.querySelector('.w-city')?.value ?? null, text: document.body.innerText, stored: JSON.stringify({ ...localStorage }) }))`;
  const withWelcome = () => until(async () => { for (const w of windows) if (!w.isDestroyed() && await js(w, "!!document.querySelector('.welcome')").catch(() => false)) return w; return null; });

  app.whenReady().then(async () => {
    try {
      const w = await withWelcome();
      if (!w) { result.errors.push('the welcome never appeared'); if (windows[0]) result.pages.first = await js(windows[0], LOOK).catch((e) => String(e)); return end(1); }
      await wait(6000); // time for anything else that starts late
      result.pages.first = await js(w, LOOK);
      await js(w, "(() => { const i = document.querySelector('.w-name'); i.value = 'Sam'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.w-next').click(); })()");
      await wait(4000);
      result.pages.accounts = await js(w, LOOK);
      await js(w, "document.querySelector('.w-done').click()");
      await wait(1500);
      const again = new Promise((r) => w.webContents.once('did-finish-load', r));
      w.webContents.reload();
      await again; await wait(4000);
      result.pages.after = await js(w, LOOK);
      // the terminal's own program, from where the installer keeps it
      result.terminal = await new Promise((r) => {
        let out = '';
        const t = Module.createRequire(path.join(asar, 'main.js'))('node-pty').spawn('/bin/echo', ['terminal-works'], { cols: 80, rows: 24, cwd: HOME, env: { PATH: '/usr/bin:/bin' } });
        t.onData((d) => (out += d)); t.onExit(() => setTimeout(() => r(out.trim()), 200)); setTimeout(() => r(out.trim()), 5000);
      }).catch((e) => String(e));
      end(0);
    } catch (e) { result.errors.push(`the test: ${e.stack || e}`); end(1); }
  });
  try { require(path.join(asar, JSON.parse(fs.readFileSync(path.join(asar, 'package.json'), 'utf8')).main)); } catch (e) { result.errors.push(`main.js: ${e.stack || e}`); end(1); }
}
