// Writes the text of a reply draft (replies.js) with one Claude Code run on the user's own plan. Evolve, Night shift
// and the vault gardener use it too. The run has no tools,
// no MCP servers and nothing saved (claude-runner.js open()): whatever an email says, all it can do is answer in words.

const LIMIT = 3 * 60e3;

// open(opts, onEvent), stop(id): claude-runner.js. used(): a usage-log tracker. note(info): plan limits.
// → write({ system, text, folder, never }): Claude's answer. folder (Night shift only): it may also read files in that
// folder, and nowhere else, except names matching never; it still has nothing to search, write, run or send with
function createDrafter({ open, start, stop, cwd, command, used, note = () => {}, limit = LIMIT, model = 'claude-sonnet-5-6' }) {
  let seq = 0;
  return ({ system, text, folder, never = [] }) => new Promise((resolve, reject) => {
    const id = `reply-${Date.now()}-${++seq}`, tracker = used();
    let over = false;
    const end = (error, out) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      stop(id);
      if (error) reject(new Error(error)); else resolve(out);
    };
    const timer = setTimeout(() => end('Claude took too long to write it'), limit);
    const heard = (m) => {
      if (m.type === 'exit') { tracker.end(); return end(m.error || 'Claude stopped before it had written it'); }
      const ev = m.ev;
      tracker.event(ev);
      if (ev.type === 'rate_limit_event') note(ev.rate_limit_info);
      if (ev.type === 'result') end(ev.is_error || ev.subtype !== 'success' ? String(ev.result || 'Claude could not write it').slice(0, 200) : '', String(ev.result || ''));
    };
    const run = { id, command: command(), model };
    // dontAsk refuses whatever isn't allowed already: reading inside the folder is, reading outside it isn't
    try {
      if (folder) return void start({ ...run, cwd: folder, prompt: text, appendSystemPrompt: system, tools: 'Read', permissionMode: 'dontAsk', settings: { permissions: { deny: never.map((n) => `Read(${n})`) } }, mcpConfig: { mcpServers: {} }, noChrome: true, hold: true }, heard);
      open({ ...run, systemPrompt: system, cwd }, heard).write({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null, session_id: '' });
    } catch (e) { end(e.message); } // (frozen)
  });
}

module.exports = { createDrafter };
