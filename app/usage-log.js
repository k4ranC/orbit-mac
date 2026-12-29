// What Orbit's own Claude runs used: tokens and cost as Claude Code reports them, per run and per model, plus how
// Claude Code is signed in (which decides whether that cost is real money). Nothing is priced here, and no keys or
// tokens are read: only the name of the sign-in method.
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');

const FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite'];
const KEEP = 70 * 864e5;
// from this version a resumed run's totals cover the whole session, not just the run
const CUMULATIVE_FROM = [2, 1, 277];

let file = null;
let log = null;
let onChange = () => {};
const live = new Set();

function init(path, changed) {
  file = path; onChange = changed || onChange;
  try { log = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    if (e.code !== 'ENOENT') { try { fs.renameSync(file, file + '.broken'); } catch {} }
  }
  if (!log || !Array.isArray(log.runs)) { log = { since: Date.now(), runs: [], sessions: {} }; save(); }
}
function save() {
  try { fs.writeFileSync(file + '.tmp', JSON.stringify(log)); fs.renameSync(file + '.tmp', file); } catch (e) { console.warn('[orbit] usage log:', e.message); }
}

const tokens = (input, output, cacheRead, cacheWrite) => ({ input: input || 0, output: output || 0, cacheRead: cacheRead || 0, cacheWrite: cacheWrite || 0 });
const fromUsage = (u = {}) => tokens(u.input_tokens, u.output_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens);
const sum = (m) => FIELDS.reduce((n, k) => n + (m[k] || 0), 0);
function older(version) {
  const v = String(version || '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((v[i] || 0) !== CUMULATIVE_FROM[i]) return (v[i] || 0) < CUMULATIVE_FROM[i];
  return false;
}

// ---- how Claude Code is signed in (`claude auth status`): only the method and plan names are kept
let auth = null;
let authAt = 0;
let authJob = null;
function authStatus(command) {
  // a failed or timed-out check is remembered too, for a minute: otherwise every run start while it keeps failing
  // (signed out, `claude` not on the login shell's PATH) spawned another login shell
  if (authAt && Date.now() - authAt < (auth ? 5 * 60e3 : 60e3)) return Promise.resolve(auth);
  if (authJob) return authJob;
  const sh = process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : '/bin/zsh';
  const cmd = String(command || 'claude').trim();
  authJob = new Promise((resolve) => {
    execFile(sh, ['-ilc', `exec ${cmd} auth status`], { cwd: os.homedir(), timeout: 20000 }, (_err, out) => {
      authJob = null;
      try {
        const text = String(out);
        const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
        auth = { authMethod: j.authMethod || null, subscriptionType: j.subscriptionType || null };
      } catch { auth = null; }
      authAt = Date.now();
      resolve(auth);
    });
  });
  return authJob;
}

// ---- one run: fed Claude Code's stream events, written down when it ends
function track({ kind, resume, command }) {
  let init = null, result = null, overage = null, done = false;
  const calls = new Map();  // message id -> tokens seen in the stream, for runs that end without a result
  const current = new Map(); // parent tool id -> message id being streamed
  authStatus(command);
  const run = {
    event(ev) {
      if (ev.type === 'system' && ev.subtype === 'init') init = ev;
      else if (ev.type === 'result') result = ev;
      else if (ev.type === 'rate_limit_event') { const v = ev.rate_limit_info?.isUsingOverage; if (typeof v === 'boolean') overage = overage || v; }
      else if (ev.type === 'stream_event') {
        const e = ev.event || {}, p = ev.parent_tool_use_id || '';
        if (e.type === 'message_start' && e.message?.id) { current.set(p, e.message.id); calls.set(e.message.id, { model: e.message.model, ...fromUsage(e.message.usage) }); }
        else if (e.type === 'message_delta' && e.usage) { const c = calls.get(current.get(p)); if (c && e.usage.output_tokens) c.output = e.usage.output_tokens; }
      }
    },
    end() {
      if (done) return;
      done = true; live.delete(run);
      if (!log || (!init && !result)) return;
      const rec = measure({ init, result, calls, resume });
      if (!rec) return;
      log.runs.push({ t: Date.now(), kind, keySource: init?.apiKeySource || null, authMethod: auth?.authMethod || null, overage, ...rec });
      log.runs = log.runs.filter((r) => Date.now() - r.t < KEEP);
      const ids = Object.keys(log.sessions);
      if (ids.length > 500) ids.sort((a, b) => log.sessions[a].at - log.sessions[b].at).slice(0, ids.length - 500).forEach((id) => delete log.sessions[id]);
      save();
      onChange();
    },
  };
  live.add(run);
  return run;
}

// { models: { name: { input, output, cacheRead, cacheWrite, cost|null } }, provider, partial }
function measure({ init, result, calls, resume }) {
  const sid = result?.session_id || init?.session_id || resume;
  const seen = {};
  for (const c of calls.values()) {
    const m = (seen[c.model || init?.model || 'unknown'] ||= { ...tokens(), cost: null });
    FIELDS.forEach((k) => (m[k] += c[k]));
  }
  const reported = Object.entries(result?.modelUsage || {});
  const total = {};
  let provider = null;
  for (const [name, u] of reported) {
    total[name] = { ...tokens(u.inputTokens, u.outputTokens, u.cacheReadInputTokens, u.cacheCreationInputTokens), cost: typeof u.costUSD === 'number' && u.costBasis !== 'unknown' ? u.costUSD : null };
    if (u.provider) provider = u.provider;
  }
  const base = log.sessions[sid];
  // no usable result (stopped, crashed): keep the tokens that were streamed; there is no cost figure for them
  if (!reported.length || (!Object.values(total).some(sum) && Object.keys(seen).length)) {
    if (!Object.keys(seen).length) return null;
    if (sid && (base || !resume)) {
      const pending = base?.pending || {};
      for (const [name, m] of Object.entries(seen)) { const p = (pending[name] ||= tokens()); FIELDS.forEach((k) => (p[k] += m[k])); }
      log.sessions[sid] = { at: Date.now(), models: base?.models || {}, pending };
    }
    return { models: seen, provider, partial: true };
  }
  const cumulative = !!resume && !older(init?.claude_code_version);
  if (sid) log.sessions[sid] = { at: Date.now(), models: total };
  if (!cumulative) return { models: total, provider };
  if (!base) {
    // an earlier session Orbit has no starting figure for: the totals include old runs, so only this run's own
    // token count is kept, and its cost is unknown
    const u = fromUsage(result.usage);
    return sum(u) ? { models: { [init?.model || Object.keys(total)[0]]: { ...u, cost: null } }, provider, partial: true } : null;
  }
  // this run = the session's totals now minus what they were after the last one
  const restored = Object.entries(base.models).every(([name, b]) => total[name] && FIELDS.every((k) => total[name][k] >= b[k]));
  if (!restored) return { models: total, provider }; // Claude Code started counting afresh
  const out = {};
  for (const [name, now] of Object.entries(total)) {
    const b = base.models[name];
    const m = { ...tokens(...FIELDS.map((k) => now[k] - (b?.[k] || 0))), cost: now.cost == null || (b && b.cost == null) ? null : Math.max(0, now.cost - (b?.cost || 0)) };
    // tokens of a stopped run were already counted; its cost was not
    const p = base.pending?.[name];
    if (p && FIELDS.every((k) => m[k] >= p[k])) FIELDS.forEach((k) => (m[k] -= p[k]));
    if (sum(m) || m.cost) out[name] = m;
  }
  return { models: out, provider };
}

// Orbit is quitting: runs still going won't report back
function flush() { for (const r of [...live]) r.end(); }

// ---- the totals for the Usage panel
function classify(r, now) {
  if (r.provider && !['firstParty', 'gateway'].includes(r.provider)) return 'cloud';
  if (r.keySource && r.keySource !== 'none') return 'api';
  const m = r.authMethod || now?.authMethod;
  if (m === 'third_party') return 'cloud';
  if (m === 'api_key' || m === 'api_key_helper') return 'api';
  if (m === 'claude.ai' || m === 'oauth_token') return r.overage ? 'extra' : 'plan';
  return 'unknown';
}
async function summary(command) {
  const now = await authStatus(command);
  if (!log) return null;
  const d = new Date();
  const starts = {
    today: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(),
    week: new Date(d.getFullYear(), d.getMonth(), d.getDate() - 6).getTime(),
    month: new Date(d.getFullYear(), d.getMonth(), 1).getTime(),
  };
  const periods = {};
  for (const [key, from] of Object.entries(starts)) {
    const p = (periods[key] = { runs: 0, partial: 0, unconfirmed: 0, models: {}, kinds: {} });
    for (const r of log.runs) {
      if (r.t < from) continue;
      const billing = classify(r, now);
      p.runs++;
      if (r.partial) p.partial++;
      if (billing === 'plan' && r.overage == null) p.unconfirmed++;
      for (const [name, u] of Object.entries(r.models)) {
        const m = (p.models[name] ||= { ...tokens(), cost: {}, noCost: 0 });
        FIELDS.forEach((k) => (m[k] += u[k]));
        const k = (p.kinds[r.kind] ||= { tokens: 0, cost: {}, noCost: 0 });
        k.tokens += sum(u);
        for (const x of [m, k]) {
          if (u.cost == null) x.noCost++;
          else x.cost[billing] = (x.cost[billing] || 0) + u.cost;
        }
      }
    }
  }
  return { since: log.since, auth: now, periods };
}

module.exports = { init, track, flush, summary };
