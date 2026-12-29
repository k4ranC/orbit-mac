// Comet's Claude: one Claude Code session on the user's own plan, started before it is needed and kept open, so a
// question goes straight to the model. It has no tools at all: whatever is written on the screen, all it can do is
// answer. Conversations stay short (TURNS questions or a few quiet minutes, then a new session takes over), and Claude
// Code is told to save nothing, so no screenshot is left behind.
const { MODELS } = require('./logic');

const TURNS = 8, QUIET = 6 * 60e3;
const REPLY_LIMIT = 90000; // nothing new from Claude for this long: give up on the answer

// open(opts, onEvent), stop(id): claude-runner.js. used(): a usage-log tracker. note(info): plan limits.
function create({ open, stop, prompt, cwd, command, used, note, launch = () => ({}), replyLimit = REPLY_LIMIT, fresh = 'haiku', prefix = 'comet' }) {
  let cur = null;     // the session: { id, model, write, turns, at, tracker, busy, waits, switching }
  let seq = 0;
  let recent = [];    // the last few questions and answers, told to a new session that takes over mid-conversation

  function begin(model) {
    const s = { id: `${prefix}-${Date.now()}-${++seq}`, model, turns: 0, at: Date.now(), busy: null, waits: new Map(), tracker: used(), dead: false };
    cur = s;
    const extra = launch(s.id); // Dive: its MCP server and tools
    s.write = open({ id: s.id, command: command(), model: MODELS[model], systemPrompt: prompt(), cwd, ...extra, env: { MAX_THINKING_TOKENS: '0', ...extra.env } }, (m) => {
      if (m.type === 'exit') return ended(s, m.error);
      const ev = m.ev;
      s.busy?.alive?.(ev); // a tool call is also a sign of life
      s.tracker.event(ev);
      if (ev.type === 'rate_limit_event') note(ev.rate_limit_info);
      else if (ev.type === 'control_response') { const id = ev.response?.request_id; s.waits.get(id)?.(ev.response?.subtype === 'success'); s.waits.delete(id); }
      else if (ev.type === 'stream_event') {
        const e = ev.event || {};
        if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') s.busy?.text(e.delta.text);
      } else if (ev.type === 'result') s.busy?.end(ev.is_error || ev.subtype !== 'success' ? String(ev.result || 'Claude could not answer that.') : '');
    }).write;
    s.write({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize' } });
    return s;
  }
  function ended(s, error) {
    s.dead = true;
    s.tracker.end();
    s.waits.forEach((f) => f(false));
    s.busy?.end(error || 'Claude stopped before it answered.');
    if (cur === s) cur = null;
  }
  function drop(s = cur) { if (!s) return; s.dead = true; if (cur === s) cur = null; stop(s.id); }
  function control(s, request, wait = 1500) {
    const id = `c${++seq}`;
    return new Promise((resolve) => {
      const t = setTimeout(() => { s.waits.delete(id); resolve(false); }, wait);
      s.waits.set(id, (ok) => { clearTimeout(t); resolve(ok); });
      s.write({ type: 'control_request', request_id: id, request });
    });
  }

  // one set_model at a time on a session; → whether it is on that model now
  async function setModel(s, model) {
    while (s.switching) await s.switching;
    if (s.dead) return false;
    if (s.model === model) return true;
    return (s.switching = control(s, { subtype: 'set_model', model: MODELS[model] }).then((ok) => { if (ok) s.model = model; s.switching = null; return ok; }));
  }

  // ready for the next question (nothing is sent to the model, so this uses none of the plan)
  let closed = false;
  function warm(model = fresh) { closed = false; if (!cur) begin(model); }
  // the model the question will most likely want, from what has been heard so far, while the key is still down: the
  // switch (up to 1.5 s) is then done before the question is asked, not after. Only when idle (an answer being given
  // keeps its model); ask() still makes sure of the model, waiting for a switch already under way.
  function prepare(model) {
    if (closed || !MODELS[model]) return;
    if (!cur) { begin(model); return; }
    if (!cur.busy && cur.model !== model) setModel(cur, model);
  }

  // content: message blocks (pictures and text). plain: the question alone, for `recent`.
  // onText(piece) as it comes. → { text, error, stopped }
  // wanted(): false once the question has been dropped while this was getting ready, so it is never sent
  async function ask({ content, plain, model, onText, wanted = () => true }) {
    if (cur?.busy) await interrupt();
    if (cur?.turns && Date.now() - cur.at > QUIET) { recent = []; drop(); } // (the Mac was asleep when renew was due)
    if (cur && (cur.model !== model || cur.switching)) { const s = cur; if (!(await setModel(s, model))) drop(s); }
    if (!wanted()) return { text: '', error: '', stopped: true };
    const s = cur || begin(model);
    if (!s.turns && recent.length) {
      content = [{ type: 'text', text: `[Earlier in this conversation, for context:\n${recent.map((r) => `They asked: ${r.q}\nYou answered: ${r.a}`).join('\n')}]` }, ...content];
    }
    s.turns++;
    s.at = Date.now();
    return new Promise((resolve) => {
      let text = '', timer = null;
      const busy = s.busy = {
        stopped: false,
        text: (t) => { arm(); text += t; if (!busy.stopped) onText(t); },
        alive: () => arm(),
        end: (error) => {
          if (s.busy !== busy) return;
          clearTimeout(timer);
          s.busy = null;
          s.at = Date.now();
          if (text && !busy.stopped) recent = [...recent, { q: plain.slice(0, 300), a: text.replace(/<<[\s\S]*?>>/g, '').trim().slice(0, 400) }].slice(-3);
          resolve({ text, error: busy.stopped ? '' : error, stopped: busy.stopped });
          busy.after?.();
          if (!s.dead) renew(s);
        },
      };
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => { drop(s); busy.end('Claude took too long to answer.'); }, replyLimit); };
      arm();
      s.write({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' });
    });
  }

  // stops the answer being given. The session is kept if Claude Code says it has stopped, else a new one is started.
  function interrupt() {
    const s = cur, b = s?.busy;
    if (!b) return Promise.resolve();
    return (b.stopping ||= (async () => { // asked twice (Esc, then a new question): the same stop, waited for by both
      b.stopped = true;
      const over = new Promise((r) => { b.after = () => r(true); });
      s.write({ type: 'control_request', request_id: `c${++seq}`, request: { subtype: 'interrupt' } });
      if (await Promise.race([over, new Promise((r) => setTimeout(() => r(false), 1200))])) return;
      drop(s);
      b.end('');
      if (!cur && !closed) begin(s.model);
    })());
  }
  // a session that is full or has gone quiet is replaced now, not when the next question is waiting for it
  let quiet = null;
  function renew(s) {
    clearTimeout(quiet);
    if (cur !== s) return;
    if (s.turns >= TURNS) { drop(s); begin(fresh); return; }
    quiet = setTimeout(() => { if (cur === s && !s.busy) { recent = []; drop(s); begin(fresh); } }, QUIET);
  }
  function close() { closed = true; clearTimeout(quiet); recent = []; drop(); }
  return { warm, prepare, ask, interrupt, stop: close, busy: () => !!cur?.busy, model: () => cur?.model };
}

module.exports = { create };
