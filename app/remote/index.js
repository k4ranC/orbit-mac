// Hand controls over other apps: play and pause, pages and tracks, scrolling and volume, for when you are away from the
// keyboard. The camera and the gestures stay in Orbit's window (src/hands.js), which sends only the name of a gesture
// here. This side knows which app is in front (remote/rules.js says what a gesture may do there), has the small Swift
// helper that presses the keys (remote/helper.swift), and shows a pill at the bottom of the screen saying what happened.
const { spawn } = require('child_process');
const path = require('path');
const { swiftTool } = require('../swift-tool');
const { plan, kindOf } = require('./rules');

const W = 360, H = 76;

// o: { E, dir, uiDir(), accent(), frozen(), tell(text) }   helper: for tests, takes the place of the Swift program
function create(o) {
  const E = o.E;
  let child = null, starting = null, wanted = false, front = { bundle: '', name: '' }, trusted = null, asked = false, told = false;

  // ---------------------------------------------------------------- the helper: runs only while the camera is on
  function start() {
    wanted = true;
    if (child || starting) return;
    starting = (async () => {
      if (process.platform !== 'darwin' && !o.helper) return;
      const bin = o.helper || await swiftTool({
        name: 'hand-remote', source: path.join(__dirname, 'helper.swift'), dir: o.dir, failed: 'The part that works other apps didn\'t build',
        needs: 'To work in other apps, hand controls need Apple\'s free Command Line Tools: in Terminal, run xcode-select --install',
      });
      if (!wanted) return;
      const c = child = o.helper ? spawn(process.execPath, [bin], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }) : spawn(bin, [], { stdio: ['pipe', 'pipe', 'ignore'] });
      let buf = '';
      c.stdout.setEncoding('utf8');
      c.stdout.on('data', (d) => {
        const lines = (buf += d).split('\n'); buf = lines.pop();
        for (const l of lines) { try { heard(JSON.parse(l)); } catch {} }
      });
      c.stdin.on('error', () => {});
      const gone = () => { if (child === c) child = null; };
      c.on('error', gone); c.on('exit', gone);
    })().catch((e) => { console.warn('[orbit] hands over other apps:', e.message); if (!told) { told = true; o.tell(e.message); } }).finally(() => { starting = null; });
  }
  function stop() { wanted = false; hide(); const c = child; child = null; if (c) { try { c.stdin.end(); c.kill(); } catch {} } }
  function heard(m) {
    if (m.ev === 'front') { front = { bundle: String(m.bundle || ''), name: String(m.name || '') }; if (kindOf(front.bundle) === 'off') hide(); }
    if (m.ev === 'trust') trusted = !!m.ok;
  }

  // ---------------------------------------------------------------- one gesture
  // from: the display Orbit's camera window is on, when the pointer says nothing better
  function act(g) {
    if (!g || o.frozen()) return;
    if (g.do === 'gone') return hide(900);
    if (g.do === 'note') return show({ icon: g.icon === 'voice' ? 'voice' : 'hand', text: String(g.text || '').slice(0, 80) });
    const p = plan(g, front.bundle);
    if (!p) return;
    if (p.send) {
      if (!child) { if (wanted) start(); return show({ icon: 'hand', text: 'Getting ready to work in other apps…' }); }
      if (trusted === false) {
        child.stdin.write(`{"cmd":"ask","prompt":${!asked}}\n`); // macOS shows its own window for this, once; after that, only whether it is on yet
        asked = true;
        return show({ icon: 'hand', text: 'Turn on Orbit in Privacy & Security → Accessibility' }, 5000);
      }
      child.stdin.write(`${JSON.stringify(p.send)}\n`);
    }
    if (p.show) show(p.show);
  }

  // ---------------------------------------------------------------- the pill
  let pill = null, ready = false, last = null, timer = null;
  function make() {
    if (pill && !pill.isDestroyed()) return;
    ready = false;
    pill = new E.BrowserWindow({
      width: W, height: H, title: 'Hand controls', type: 'panel', transparent: true, backgroundColor: '#00000000', frame: false, hasShadow: false, show: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, focusable: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    pill.setAlwaysOnTop(true, 'screen-saver');
    pill.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    pill.setIgnoreMouseEvents(true);
    pill.on('closed', () => { pill = null; ready = false; });
    pill.webContents.on('did-finish-load', () => { ready = true; if (last) pill.webContents.send('remote:show', last); });
    pill.loadFile(path.join(o.uiDir(), 'remote', 'pill.html')).catch((e) => console.warn('[orbit] hands over other apps:', e.message));
  }
  function show(s, ms = s.soft ? 1600 : 1300) {
    make();
    last = { ...s, accent: o.accent() };
    if (!pill.isVisible()) {
      const a = E.screen.getDisplayNearestPoint(E.screen.getCursorScreenPoint()).workArea;
      pill.setBounds({ x: Math.round(a.x + (a.width - W) / 2), y: Math.round(a.y + a.height - H - 28), width: W, height: H });
      pill.showInactive();
    }
    if (ready) pill.webContents.send('remote:show', last);
    hide(ms);
  }
  function hide(ms = 0) {
    clearTimeout(timer);
    if (!pill || pill.isDestroyed()) return;
    if (!ms) { last = null; pill.hide(); return; }
    timer = setTimeout(() => {
      if (ready) pill?.webContents.send('remote:show', null); // fades
      timer = setTimeout(() => { last = null; pill?.hide(); }, 260);
    }, ms);
  }
  return { start, stop, act, front: () => front };
}
module.exports = { create };
