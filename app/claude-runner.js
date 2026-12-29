// Runs Claude Code headless (`claude -p --output-format stream-json`) on the user's own Claude plan and
// streams its events to the renderer. Also hosts the local bridge the Orbit MCP server calls back into, so
// Claude can control Orbit itself.
const { spawn } = require('child_process');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const expand = require('./expand-home');
const freeze = require('./freeze');

const runs = new Map();

function shellPath() { return process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : '/bin/zsh'; }

// Start one run. opts: { id, prompt, cwd, command, model, permissionMode, tools, allowedTools, disallowedTools,
// settings, mcpConfig, appendSystemPrompt, resume, hold }
function start(opts, onEvent) { return { cwd: launch(opts, argsOf(opts, false), onEvent).cwd }; }
// stdin: the message comes in on standard input later (a spare, below) rather than as an argument
function argsOf(opts, stdin) {
  const args = stdin ? ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages']
    : ['-p', opts.prompt, '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];
  if (opts.model) args.push('--model', opts.model);
  if (opts.permissionMode) args.push('--permission-mode', opts.permissionMode);
  if (opts.tools !== undefined) args.push('--tools', opts.tools);
  if (opts.allowedTools) args.push('--allowedTools', opts.allowedTools);
  if (opts.disallowedTools) args.push('--disallowedTools', opts.disallowedTools);
  if (opts.settings) args.push('--settings', JSON.stringify(opts.settings)); // extra settings for this run only
  if (opts.mcpConfig) args.push('--mcp-config', JSON.stringify(opts.mcpConfig));
  if (opts.mcpConfig && !opts.keepMcp) args.push('--strict-mcp-config'); // keepMcp: the folder's own servers stay
  if (opts.noChrome) args.push('--no-chrome'); // no Claude in Chrome, even if the user has it on by default
  if (opts.appendSystemPrompt)args.push('--append-system-prompt', opts.appendSystemPrompt);
  if (opts.resume) args.push('--resume', opts.resume);
  return args;
}

// ---- spares: the next message of a chat without Claude Code's start-up (about 2 s)
// When a Claude panel reply ends, a copy of its run is started at once with the same settings and the same
// conversation (--resume), waiting for its message on standard input. If the next message in that chat asks for
// exactly the same run (same model, tools, prompt and folder), it is handed that process: the message goes in and
// the answer starts streaming straight away. Anything else, or after SPARE_AGE, starts afresh as before, and the
// spare is let go. Its tool calls arrive under the spare's id, which is mapped to the run that claimed it.
const SPARE_AGE = 150000, SPARES = 2;
const spares = new Map();   // signature -> { id, rec, at, timer }
const aliases = new Map();  // a spare's run id -> the run that claimed it
// what must match: everything but the message, the id and the clock in the system prompt
const signature = (o) => JSON.stringify({ ...o, id: 0, prompt: 0, hold: 0, appendSystemPrompt: String(o.appendSystemPrompt || '').replace(/Local time: [^\n]*/g, '') }).replace(new RegExp(`"ORBIT_RUN":"${String(o.id).replace(/[^\w-]/g, '')}"`, 'g'), '"ORBIT_RUN":""');
function spare(opts) {
  if (!opts.resume) return;
  const sig = signature(opts);
  dropSpare(sig);
  while (spares.size >= SPARES) dropSpare(spares.keys().next().value);
  const id = `spare-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const env = opts.mcpConfig ? JSON.parse(JSON.stringify(opts.mcpConfig).split(`"ORBIT_RUN":"${opts.id}"`).join(`"ORBIT_RUN":"${id}"`)) : undefined;
  const sp = { id, at: Date.now(), queue: [], handler: null };
  const r = launch({ ...opts, id, mcpConfig: env, hold: false }, argsOf({ ...opts, mcpConfig: env }, true), (m) => {
    if (sp.handler) return sp.handler(m);
    if (m.type === 'exit') { if (spares.get(sig) === sp) spares.delete(sig); return; }
    sp.queue.push(m);
  });
  sp.rec = runs.get(id);
  sp.child = r.child;
  r.child.stdin.on('error', () => {});
  sp.timer = setTimeout(() => dropSpare(sig), SPARE_AGE);
  spares.set(sig, sp);
}
function dropSpare(sig) {
  const sp = spares.get(sig);
  if (!sp) return;
  spares.delete(sig);
  clearTimeout(sp.timer);
  if (!sp.handler) stop(sp.id);
}
// → { cwd } when a waiting spare matches this run (it is now this run), else null
function claim(opts, onEvent) {
  const sig = signature(opts), sp = spares.get(sig);
  if (!sp || freeze.on() || sp.rec.exited || Date.now() - sp.at > SPARE_AGE) { if (sp) dropSpare(sig); return null; }
  spares.delete(sig);
  clearTimeout(sp.timer);
  runs.delete(sp.id);
  sp.rec.id = opts.id;
  sp.rec.hold = !!opts.hold;
  runs.set(opts.id, sp.rec);
  aliases.set(sp.id, opts.id);
  sp.handler = onEvent;
  sp.queue.splice(0).forEach(onEvent);
  try {
    sp.child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: opts.prompt }] }, parent_tool_use_id: null, session_id: '' }) + '\n');
    sp.child.stdin.end(); // one message: it answers, then ends, as a run started afresh does
  } catch { return null; }
  return { cwd: sp.rec.cwd, warm: true };
}
const runOf = (id) => aliases.get(id) || id;

// A session kept open between questions (Comet, comet/session.js): each question goes in as a JSON line, so none of
// them waits for Claude Code to start. It has no tools and no MCP servers, and nothing of it is saved to disk.
// opts: { id, command, model, systemPrompt, cwd, env }. → { write(message) }; stop(id) ends it.
function open(opts, onEvent) {
  const { child } = launch(opts, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--no-session-persistence', '--model', opts.model, '--system-prompt', opts.systemPrompt, '--tools', '', '--permission-mode', 'dontAsk',
    // a warm session with tools (Dive) names its own MCP server and the only tools it may use; the rest have none
    ...(opts.mcpConfig ? ['--mcp-config', JSON.stringify(opts.mcpConfig), '--strict-mcp-config', '--allowedTools', opts.allowedTools || '']
      : ['--mcp-config', JSON.stringify({ mcpServers: {} }), '--strict-mcp-config']), '--no-chrome'], onEvent);
  child.stdin.on('error', () => {}); // it ended while being written to: its exit says so
  return { write: (m) => { try { return child.stdin.write(JSON.stringify(m) + '\n'); } catch { return false; } } };
}

function launch(opts, args, onEvent) {
  freeze.guard(); // every Claude process Orbit starts comes through here
  const cwd = fs.existsSync(expand(opts.cwd || '~')) ? expand(opts.cwd || '~') : os.homedir();
  const cmd = (opts.command || 'claude').trim();
  // through a login shell so the PATH matches Terminal's (Homebrew, npm globals, ~/.local/bin), even when
  // Orbit was opened from Finder. Arguments go through "$@", so nothing is re-parsed by the shell.
  const child = spawn(shellPath(), ['-ilc', `exec ${cmd} "$@"`, 'orbit', ...args], { cwd, env: { ...process.env, ...opts.env, CLAUDE_CODE_ENTRYPOINT: 'orbit', ORBIT_CLAUDE_RUN: '1' } }); // ORBIT_CLAUDE_RUN: scripts/rebuild.sh refuses to restart Orbit from inside a run
  // exited: the process is gone. resultAt: when Claude sent its final result (the interface counts the run as done
  // from then on). A process the login shell left behind (a prompt helper, an agent) can hold the pipes open, so
  // 'close' may never come: active() goes by these instead, and the pipes are let go shortly after the exit.
  const rec = { id: opts.id, cwd, child, exited: false, resultAt: 0, hold: !!opts.hold }; // hold: a restart waits for it (see active); id: changes when a spare is claimed
  runs.set(opts.id, rec);
  let buf = '';
  let errBuf = '';
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('{')) continue; // shell start-up noise
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      if (ev && ev.type === 'result') rec.resultAt = Date.now();
      try { onEvent({ type: 'event', ev }); } catch {}
    }
  });
  child.stderr.on('data', (d) => { errBuf = (errBuf + d).slice(-4000); });
  let ended = false; // 'error' and 'close' can both come: the run ends once
  child.on('error', (e) => { rec.exited = true; if (runs.get(rec.id) === rec) runs.delete(rec.id); if (!ended) { ended = true; onEvent({ type: 'exit', code: -1, error: e.message }); } });
  child.on('exit', () => {
    rec.exited = true;
    setTimeout(() => { if (runs.get(rec.id) === rec) { try { child.stdout.destroy(); child.stderr.destroy(); } catch {} } }, 3000);
  });
  child.on('close', (code) => {
    if (runs.get(rec.id) === rec) runs.delete(rec.id);
    if (ended) return;
    ended = true;
    let error = '';
    if (code !== 0) {
      error = /not found|command not found/i.test(errBuf) ? `Couldn't find "${cmd}". Install Claude Code, or set the command in Settings → Claude.` : errBuf.trim().split('\n').slice(-3).join(' ');
    }
    onEvent({ type: 'exit', code, error });
  });
  return { cwd, child };
}

function stop(id) {
  const c = runs.get(id)?.child;
  if (!c) return false;
  try { c.kill('SIGINT'); setTimeout(() => { try { c.kill('SIGKILL'); } catch {} }, 3000); } catch {}
  return true;
}

// ---- the local bridge for the Orbit MCP server
let bridge = null;
// an agent chat gets its own token, good only for asking Claude as that chat's run (ask); a run in the CourseSite
// agent's folder also gets the coursesite_* tools with it (coursesite). No other token can call those.
const agentTokens = new Map(); // token -> { run, target, ask, coursesite }
const isCourseSiteTool = (name) => /^coursesite_/.test(String(name || ''));
function agentToken(info) { const token = crypto.randomBytes(24).toString('hex'); agentTokens.set(token, info); return token; }
function dropAgentToken(run) { for (const [t, i] of agentTokens) if (i.run === run) agentTokens.delete(t); }
function startBridge(handleTool) {
  if (bridge) return Promise.resolve(bridge);
  const token = crypto.randomBytes(24).toString('hex');
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const agent = agentTokens.get(req.headers['x-orbit-token']);
      if (req.method !== 'POST' || req.url !== '/tool' || (!agent && req.headers['x-orbit-token'] !== token)) { res.writeHead(403); return res.end(); }
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 1e6) req.destroy(); });
      req.on('end', async () => {
        let out;
        try {
          const { name, args, target, run: from } = JSON.parse(body);
          const run = runOf(from);
          if (agent) {
            if (name === 'ask_claude' && agent.ask !== false) out = await handleTool('agent_ask_claude', args || {}, agent.target, agent.run);
            else if (isCourseSiteTool(name) && agent.coursesite) out = await handleTool(name, args || {}, agent.target, agent.run);
            else out = { error: 'Not allowed' };
          }
          else if (/ask_claude$/.test(name) || isCourseSiteTool(name)) out = { error: 'Not allowed' };
          else out = await handleTool(name, args || {}, target, run);
        }
        catch (e) { out = { error: String(e.message || e) }; }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(out));
      });
    });
    server.listen(0, '127.0.0.1', () => { bridge = { port: server.address().port, token }; resolve(bridge); });
  });
}

// every run (before Orbit reloads or quits: the windows have saved them, and pick them up again after)
function stopAll() { for (const id of [...runs.keys()]) stop(id); }

// runs a restart waits for (tasks and other jobs that can't resume; not chat replies) and still working: not exited,
// and not lingering more than 30 s after their final result (the interface already shows those as done;
// auto-restart's quit stops them)
const RESULT_GRACE = 30000;
const active = () => [...runs.values()].filter((r) => r.hold && !r.exited && !(r.resultAt && Date.now() - r.resultAt > RESULT_GRACE)).length;

module.exports = { start, open, stop, stopAll, active, startBridge, agentToken, dropAgentToken, spare, claim };
