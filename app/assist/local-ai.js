// Orbit's on-device model: Apple's Foundation Models (Apple Intelligence), free, private and offline. Used for the
// command bar's instant answers and its "which agent is this for?" suggestion, and for the Claude panel when the Mac
// is offline. assist/local-ai.swift is built once into Orbit's data folder (Apple's Command Line Tools, as Comet and
// the wardrobe clean-up need) and kept running; it answers one JSON line at a time. Nothing it is given leaves the Mac.
const { spawn } = require('child_process');
const path = require('path');
const { swiftTool } = require('../swift-tool');
const freeze = require('../freeze');

let dir = '';
let proc = null, ready = null, buf = '', seq = 0;
let state = { available: null, why: '' }; // null: not known yet
const waiting = new Map(); // id -> { onText, resolve, timer }
const IDLE = 10 * 60e3; // the helper is let go after this long unused (it holds Apple's model in memory)
let idleT = null;

function init(dataDir) { dir = dataDir; }

const tool = () => swiftTool({
  name: 'local-ai', source: path.join(__dirname, 'local-ai.swift'), dir, failed: 'The on-device model helper didn\'t build',
  needs: 'The on-device model needs Apple\'s free Command Line Tools: in Terminal, run xcode-select --install',
});

function settle(id, r) {
  const w = waiting.get(id);
  if (!w) return;
  waiting.delete(id);
  clearTimeout(w.timer);
  w.resolve(r);
}
function start() {
  if (ready) return ready;
  ready = (async () => {
    const bin = await tool();
    return new Promise((resolve, reject) => {
      const p = spawn(bin, [], { stdio: ['pipe', 'pipe', 'ignore'] });
      proc = p; buf = '';
      let up = false;
      p.on('error', (e) => { if (!up) reject(e); });
      p.on('exit', () => {
        if (proc === p) { proc = null; ready = null; }
        for (const id of [...waiting.keys()]) settle(id, { ok: false, error: 'The on-device model stopped' });
        if (!up) reject(new Error('The on-device model helper stopped at once'));
      });
      p.stdin.on('error', () => {});
      p.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          let m; try { m = JSON.parse(line); } catch { continue; }
          if (m.ready) { up = true; state = { available: !!m.available, why: m.why || '' }; resolve(p); continue; }
          const w = waiting.get(m.id);
          if (!w) continue;
          if (m.error) settle(m.id, { ok: false, error: String(m.error) });
          else if (m.done) settle(m.id, { ok: true, text: String(m.text || '').trim(), ...(m.subject != null ? { subject: m.subject } : {}) });
          else w.onText?.(String(m.text || ''));
        }
      });
    });
  })().catch((e) => { ready = null; state = { available: false, why: e.message }; throw e; });
  return ready;
}
function touch() { clearTimeout(idleT); idleT = setTimeout(() => { if (proc && !waiting.size) { try { proc.kill(); } catch {} } }, IDLE); }

async function request(msg, { onText, timeout = 30000 } = {}) {
  if (freeze.on()) return { ok: false, error: freeze.WHY };
  let p;
  try { p = await start(); } catch (e) { return { ok: false, error: e.message }; }
  if (!state.available) return { ok: false, error: state.why || 'Apple\'s on-device model isn\'t available on this Mac' };
  touch();
  const id = String(++seq);
  return new Promise((resolve) => {
    waiting.set(id, { onText, resolve, timer: setTimeout(() => settle(id, { ok: false, error: 'The on-device model took too long' }), timeout) });
    try { p.stdin.write(JSON.stringify({ id, ...msg }) + '\n'); } catch (e) { settle(id, { ok: false, error: e.message }); }
  });
}

// → { ok, text } or { ok: false, error }. onText(sofar) as it is written.
const ask = ({ system, prompt, max = 400, temperature = 0.3 }, opts) => request({ op: 'ask', system: String(system || 'Answer briefly.').slice(0, 6000), prompt: String(prompt || '').slice(0, 6000), max, temperature }, opts);
// one of options, exactly → { ok, text, subject }
const pick = ({ system, prompt, options }) => request({ op: 'pick', system: String(system || '').slice(0, 6000), prompt: String(prompt || '').slice(0, 2000), options: (options || []).map(String).slice(0, 40) }, { timeout: 15000 });

// whether it can be used: builds and starts the helper the first time (a few seconds, once)
async function status() {
  try { await start(); } catch (e) { return { available: false, why: e.message }; }
  return state;
}
function stop() { clearTimeout(idleT); if (proc) { try { proc.kill(); } catch {} } }

module.exports = { init, ask, pick, status, stop };
