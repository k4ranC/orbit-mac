// Plan limits (5-hour session, weekly, weekly Fable) exactly as Claude Code reports them, never estimated.
// Claude Code is asked for its /usage data with a `get_usage` control request: no prompt is sent (so no tokens
// are spent), and it signs in and talks to Anthropic itself. Orbit never reads or handles any credential.
// The rate_limit_event messages from Orbit's own runs fill in when that request can't give a value.
const { spawn } = require('child_process');
const os = require('os');
const fs = require('fs');

const KEYS = ['session', 'week', 'fable'];
const good = {};     // key -> last real reading { used, resetsAt, at, source }
let account = {};    // plan and extra usage, from the last successful report
let overage = null;  // from the last rate_limit_event: { using, status, at }
let last = null;     // { at, command, error }
let inflight = null;

const time = (v) => (typeof v === 'number' ? v * 1000 : typeof v === 'string' ? Date.parse(v) || null : null);
function reading(o, source) {
  const used = o?.utilization ?? o?.percent; // 0 to 100
  if (typeof used !== 'number' || !Number.isFinite(used)) return null;
  return { used, resetsAt: time(o.resets_at), at: Date.now(), source };
}

// rate_limit_event: utilization is a fraction (0 to 1) and only sometimes present
function note(info) {
  if (!info) return;
  if (typeof info.isUsingOverage === 'boolean' || info.overageStatus) overage = { using: info.isUsingOverage, status: info.overageStatus, at: Date.now() };
  const type = String(info.rateLimitType || '');
  const key = type === 'five_hour' ? 'session' : type === 'seven_day' ? 'week' : /fable/i.test(type) ? 'fable' : null;
  if (key && typeof info.utilization === 'number') good[key] = { used: info.utilization * 100, resetsAt: time(info.resetsAt), at: Date.now(), source: 'Claude Code rate limit event' };
}

// ask Claude Code; resolves to its get_usage response, or rejects with a reason fit to show
function ask(command) {
  return new Promise((resolve, reject) => {
    const sh = process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : '/bin/zsh';
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--strict-mcp-config'];
    const child = spawn(sh, ['-ilc', `exec ${command} "$@"`, 'orbit', ...args], { cwd: os.tmpdir(), env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'orbit' } });
    let buf = '', err = '', done = false;
    const finish = (fail, value) => {
      if (done) return;
      done = true; clearTimeout(timer);
      try { child.kill('SIGKILL'); } catch {}
      if (fail) reject(new Error(fail)); else resolve(value);
    };
    const timer = setTimeout(() => finish('Claude Code did not answer within 30 seconds'), 30000);
    const send = (id, request) => child.stdin.write(JSON.stringify({ type: 'control_request', request_id: id, request }) + '\n');
    child.stdin.on('error', () => {});
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        let j; try { j = JSON.parse(line); } catch { continue; }
        if (j.type !== 'control_response' || j.response?.request_id !== 'usage') continue;
        if (j.response.subtype === 'success') finish(null, j.response.response || {});
        else finish('This version of Claude Code could not report usage. Updating Claude Code may help.');
      }
    });
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('error', () => finish("Couldn't start Claude Code"));
    child.on('close', (code) => finish(/command not found|no such file/i.test(err) ? `Couldn't find "${command}" (see Settings, Claude command)` : `Claude Code exited without a usage report (code ${code})`));
    send('init', { subtype: 'initialize' });
    send('usage', { subtype: 'get_usage' });
  });
}

async function refresh(command) {
  try {
    const r = await ask(command);
    const rl = r.rate_limits;
    account = { plan: r.subscription_type || null, extra: rl?.extra_usage || null, at: Date.now() };
    if (!rl) throw new Error(r.rate_limits_available === false ? 'Claude Code reports no plan limits for this sign-in (API key or third-party provider)' : 'Claude Code could not fetch the limits from Anthropic just now');
    const fable = rl.model_scoped?.find((m) => /fable/i.test(m.display_name)) || rl.seven_day_fable || rl.limits?.find((l) => /fable/i.test(l.scope?.model?.display_name));
    const found = { session: rl.five_hour, week: rl.seven_day, fable };
    for (const k of KEYS) { const v = reading(found[k], 'Claude Code /usage'); if (v) good[k] = v; else if (good[k]?.source === 'Claude Code /usage') delete good[k]; }
    last = { at: Date.now(), command, error: '' };
  } catch (e) {
    last = { at: Date.now(), command, error: e.message };
  }
}

// force: the Refresh button. Otherwise a report under a minute old is reused (every screen has its own panel).
async function read(command, force) {
  command = String(command || 'claude').trim() || 'claude';
  if (!inflight && (force || !last || last.command !== command || Date.now() - last.at > 60000)) inflight = refresh(command).finally(() => { inflight = null; });
  await inflight;
  const limits = {};
  for (const k of KEYS) {
    const g = good[k];
    // a reading older than the last check, or whose window has since reset, is marked stale
    if (g) limits[k] = { ...g, stale: (!!last.error && g.at < last.at) || (!!g.resetsAt && g.resetsAt < Date.now()) };
    else limits[k] = { reason: last.error || (k === 'fable' ? 'Claude Code did not report a separate Fable limit' : 'Claude Code did not report this limit') };
  }
  return { at: last.at, error: last.error, limits, account, overage };
}

module.exports = { read, note };
