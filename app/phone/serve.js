// HTTPS through `tailscale serve`, when the tailnet already allows it: Tailscale holds the certificate and passes
// requests from the tailnet to Orbit on this Mac's loopback. Never Funnel (the internet): the port used here is one
// Funnel can't use (it only takes 443, 8443 and 10000), and nothing is changed in the user's Tailscale account.
const fs = require('fs');
const { execFile } = require('child_process');

const HTTPS_PORT = 8444;
const PLACES = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale'];

const command = () => PLACES.find((p) => { try { return fs.existsSync(p); } catch { return false; } }) || '';

// TAILSCALE_BE_CLI: the app's own program acts as the command, instead of opening its window
function run(args, timeout = 12000) {
  const cmd = command();
  if (!cmd) return Promise.resolve({ ok: false, out: '', error: 'no command' });
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, killSignal: 'SIGKILL', maxBuffer: 8e6, env: { ...process.env, TAILSCALE_BE_CLI: '1' } },
      (err, out, errOut) => resolve({ ok: !err, out: String(out || ''), error: err ? String(errOut || err.message).trim().split('\n')[0].slice(0, 200) : '' }));
  });
}
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };

// what `tailscale status --json` says about this Mac
function readStatus(s) {
  const name = String(s?.Self?.DNSName || '').replace(/\.$/, '').toLowerCase();
  const good = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name) ? name : '';
  return {
    running: s?.BackendState === 'Running',
    ips: (s?.Self?.TailscaleIPs || []).map(String),
    name: good,
    names: good ? [good, good.split('.')[0]] : [], // MagicDNS answers to the short name too
    https: !!good && (s?.CertDomains || []).map((d) => String(d).toLowerCase()).includes(good), // certificates are on for this tailnet
  };
}
async function status() {
  const r = await run(['status', '--json', '--peers=false']);
  const s = r.ok && json(r.out);
  return s ? { found: true, ...readStatus(s) } : { found: !!command(), running: false, ips: [], name: '', names: [], https: false };
}

// how a phone reaches this Mac now: 'direct', 'relay lhr' (through Tailscale's own servers: slower) or '' if unknown
function routeOf(s, ip) {
  const p = Object.values(s?.Peer || {}).find((x) => (x?.TailscaleIPs || []).includes(ip));
  return !p ? '' : p.CurAddr ? 'direct' : p.Relay ? `relay ${p.Relay}` : '';
}
async function route(ip) { const r = ip ? await run(['status', '--json']) : null; return r?.ok ? routeOf(json(r.out), ip) : ''; }

// what is on our port in `tailscale serve status --json`: 'free', 'ours' or 'other'
function portState(cfg, name, target) {
  if (!cfg || typeof cfg !== 'object') return 'free';
  const here = `${name}:${HTTPS_PORT}`;
  if (cfg.AllowFunnel?.[here]) return 'other';
  const web = Object.entries(cfg.Web || {}).filter(([k]) => k.endsWith(`:${HTTPS_PORT}`));
  if (!web.length) return cfg.TCP?.[HTTPS_PORT] ? 'other' : 'free';
  const handlers = web.length === 1 && web[0][0].toLowerCase() === here ? web[0][1]?.Handlers || {} : {};
  return Object.keys(handlers).length === 1 && handlers['/']?.Proxy === target ? 'ours' : 'other';
}
async function config() {
  const r = await run(['serve', 'status', '--json']);
  return r.ok ? { ok: true, cfg: json(r.out) } : { ok: false, error: r.error };
}

// → { ok: true, name, port } or { ok: false, why }. st: status()'s answer
async function start(port, st) {
  if (!st.found) return { ok: false, why: 'Tailscale\'s command was not found, so the plain address is used.' };
  if (!st.https) return { ok: false, why: 'HTTPS certificates are off in your tailnet, so the plain address is used.' };
  const target = `http://127.0.0.1:${port}`;
  const now = await config();
  if (!now.ok) return { ok: false, why: `Tailscale didn't say what it is serving (${now.error}), so nothing was changed.` };
  const state = portState(now.cfg, st.name, target);
  if (state === 'other') return { ok: false, why: `Something else already uses port ${HTTPS_PORT} in Tailscale, so it was left alone.` };
  if (state === 'free') {
    const r = await run(['serve', '--bg', `--https=${HTTPS_PORT}`, target], 15000);
    const after = await config();
    if (!after.ok || portState(after.cfg, st.name, target) !== 'ours') return { ok: false, why: `Tailscale didn't turn HTTPS on${r.error ? ` (${r.error})` : ''}, so the plain address is used.` };
  }
  return { ok: true, name: st.name, port: HTTPS_PORT };
}
// takes away only what Orbit itself set up
async function stop(port, st) {
  if (!st?.found || !st.name) return;
  const now = await config();
  if (now.ok && portState(now.cfg, st.name, `http://127.0.0.1:${port}`) === 'ours') await run(['serve', `--https=${HTTPS_PORT}`, 'off']);
}

module.exports = { status, route, start, stop, readStatus, routeOf, portState, HTTPS_PORT };
