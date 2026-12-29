// Comet's native helper (helper.swift): compiled once on this Mac with Apple's own compiler, kept in Orbit's data
// folder, and run for as long as Comet is on. JSON lines both ways. If it stops by itself it is started again, after a
// longer wait each time, and three times in ten minutes at most.
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const run = (cmd, args, timeout) => new Promise((resolve) => execFile(cmd, args, { timeout, maxBuffer: 4e6 }, (err, out, errOut) => resolve({ ok: !err, out: String(out), err: String(errOut || err?.message || '') })));

// macOS shows these when it asks for the microphone and speech recognition
const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>app.orbit.desktop.comet</string>
<key>CFBundleName</key><string>Orbit Comet</string>
<key>NSMicrophoneUsageDescription</key><string>Comet listens only while you hold its key.</string>
<key>NSSpeechRecognitionUsageDescription</key><string>Comet turns what you say while holding its key into text.</string>
</dict></plist>
`;

// → the program's path, building it if this version hasn't been built yet
async function build(dir) {
  const source = fs.readFileSync(path.join(__dirname, 'helper.swift'), 'utf8');
  const id = crypto.createHash('sha256').update(`${process.arch}\n${PLIST}\n${source}`).digest('hex').slice(0, 12);
  const bin = path.join(dir, `comet-helper-${id}`);
  if (fs.existsSync(bin)) return bin;
  // (running swiftc without the tools would put Apple's install window on screen)
  if (!(await run('/usr/bin/xcode-select', ['-p'], 10000)).ok) throw new Error('Comet needs Apple\'s free Command Line Tools to build its helper. In Terminal, run: xcode-select --install. Then turn Comet off and on.');
  fs.mkdirSync(dir, { recursive: true });
  const src = path.join(dir, 'helper.swift'), plist = path.join(dir, 'helper.plist'), tmp = `${bin}.new`;
  fs.writeFileSync(src, source); // the app's own copy is inside app.asar, where the compiler can't read it
  fs.writeFileSync(plist, PLIST);
  const r = await run('/usr/bin/xcrun', ['swiftc', '-parse-as-library', '-swift-version', '5', '-O', '-suppress-warnings', src, '-o', tmp,
    '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist], 300000);
  if (!r.ok || !fs.existsSync(tmp)) {
    fs.rmSync(tmp, { force: true });
    const why = r.err.split('\n').filter((l) => /error:/.test(l)).slice(0, 3).map((l) => l.replace(/^.*helper\.swift/, 'helper.swift')).join(' ') || r.err.trim().slice(-300);
    throw new Error(`Comet's helper did not build: ${why}`);
  }
  fs.renameSync(tmp, bin);
  for (const f of fs.readdirSync(dir)) if (/^comet-helper-/.test(f) && path.join(dir, f) !== bin) fs.rmSync(path.join(dir, f), { force: true });
  return bin;
}

// What it writes, a chunk at a time → whole messages. If Orbit was busy and several places of the pointer have piled up,
// only the latest counts: the comet goes straight there instead of replaying them. Everything else is kept, in order.
function reader(onMessage) {
  let buf = '';
  return (d) => {
    buf += d;
    if (!d.includes('\n')) return; // part of a long one (a picture)
    const lines = buf.split('\n');
    buf = lines.pop();
    let at = null;
    for (const line of lines) {
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.ev === 'm') { at = m; continue; }
      if (at) { onMessage(at); at = null; }
      onMessage(m);
    }
    if (at) onMessage(at);
  };
}

// It stopped by itself: how long to wait before starting it again (ms), or null to leave it off. starts: when it was
// started, so far. One that keeps crashing may take the Mac's sound with it, so it isn't kept going for ever.
const WAITS = [800, 5000, 30000], WINDOW = 10 * 60000;
function again(starts, now) { return WAITS[Math.max(0, starts.filter((t) => now - t < WINDOW).length - 1)] ?? null; }

// onEvent(ev): what it reports by itself. onUp(): it is running (again) and needs telling what to do. onDown(error)
function create({ dir, onEvent, onUp, onDown }) {
  let child = null, wanted = false, seq = 0, starts = [], retry = null;
  const waiting = new Map(); // id -> { resolve, timer }

  async function start() {
    wanted = true;
    const bin = await build(dir);
    if (wanted && !child) launch(bin);
  }
  function launch(bin) {
    starts = [...starts.filter((t) => Date.now() - t < WINDOW), Date.now()];
    const c = child = spawn(bin, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', reader((m) => {
      if (m.ev === 'ready') return onUp();
      if (m.ev) return onEvent(m);
      const w = waiting.get(m.id);
      if (w) { waiting.delete(m.id); clearTimeout(w.timer); w.resolve(m); }
    }));
    c.stdin.on('error', () => {});
    let gone = false;
    const end = () => {
      if (gone) return; gone = true;
      if (child === c) child = null;
      for (const [id, w] of waiting) if (w.child === c) { waiting.delete(id); clearTimeout(w.timer); w.resolve({ ok: false, error: 'The helper stopped' }); }
      if (!wanted || child) return;
      onEvent({ ev: 'lost' });
      const wait = again(starts, Date.now());
      if (wait == null) return onDown('Comet\'s helper keeps stopping, so it is off for now. Turn Comet off and on to try again.');
      clearTimeout(retry);
      retry = setTimeout(() => { if (wanted && !child) launch(bin); }, wait);
    };
    c.on('error', end);
    c.on('exit', end);
  }
  // always resolves: { ok: true, ... } or { ok: false, error }
  function ask(cmd, args = {}, timeout = 4000) {
    if (!child) return Promise.resolve({ ok: false, error: 'The helper is not running' });
    const id = ++seq, c = child;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { waiting.delete(id); resolve({ ok: false, error: 'The helper took too long' }); }, timeout);
      waiting.set(id, { resolve, timer, child: c });
      c.stdin.write(JSON.stringify({ ...args, id, cmd }) + '\n');
    });
  }
  function stop() { wanted = false; starts = []; clearTimeout(retry); const c = child; child = null; if (c) { try { c.stdin.end(); c.kill(); } catch {} } }
  return { start, stop, ask, running: () => !!child };
}

module.exports = { create, reader, again };
