// Which addresses and names the phone server may use. Pure functions, so tests/phone-net.test.mjs can check them.
// The server listens on Tailscale's own address and on this Mac's loopback, never on 0.0.0.0 or the Wi-Fi address.

// ::ffff:100.68.1.2 → 100.68.1.2, fe80::1%en0 → fe80::1
function plain(ip) {
  const s = String(ip || '').toLowerCase().split('%')[0];
  return s.startsWith('::ffff:') && s.includes('.') ? s.slice(7) : s;
}
function parts(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(plain(ip));
  const n = m && m.slice(1).map(Number);
  return n && n.every((x) => x <= 255) ? n : null;
}
// Tailscale gives every device an address in 100.64.0.0/10 and one that starts fd7a:115c:a1e0:
const isTailnet4 = (ip) => { const p = parts(ip); return !!p && p[0] === 100 && p[1] >= 64 && p[1] <= 127; };
const isTailnet6 = (ip) => plain(ip).startsWith('fd7a:115c:a1e0:');
const isLoopback = (ip) => { const p = parts(ip); return p ? p[0] === 127 : plain(ip) === '::1'; };

// This Mac's Tailscale IPv4 address, or ''. Other VPNs (and some mobile networks) use 100.64.0.0/10 too, so the same
// tunnel must also have Tailscale's own IPv6 prefix; an address the Tailscale command itself reported is taken as well,
// but only if it is on a tunnel interface.
function tailnetAddress(interfaces, reported = []) {
  for (const [name, list] of Object.entries(interfaces || {})) {
    if (!/^(utun|tailscale)\d*$/.test(name)) continue;
    const v4 = (list || []).find((a) => (a.family === 'IPv4' || a.family === 4) && isTailnet4(a.address));
    if (!v4) continue;
    if ((list || []).some((a) => isTailnet6(a.address)) || reported.includes(v4.address)) return v4.address;
  }
  return '';
}

// kind: which listener took the connection. 'tailnet' is the Tailscale address, 'local' is loopback.
// macOS can deliver a packet from the Wi-Fi to another interface's address, so the sender is checked too.
const remoteAllowed = (kind, ip) => (kind === 'tailnet' ? isTailnet4(ip) || isTailnet6(ip) : kind === 'local' ? isLoopback(ip) : false);

// The exact Host headers each listener answers to, each with the origin a page from it has. Anything else is refused,
// which is what stops DNS rebinding (a website whose name is pointed at this Mac).
// names: this Mac's MagicDNS names; https: { name, port } when `tailscale serve` is on
function hostsFor(kind, { ip, port, names = [], https = null } = {}) {
  const map = new Map();
  const put = (host, origin) => map.set(host.toLowerCase(), origin.toLowerCase());
  if (kind === 'tailnet' && ip) for (const h of [ip, ...names]) put(`${h}:${port}`, `http://${h}:${port}`);
  if (kind === 'local') {
    for (const h of ['localhost', '127.0.0.1']) put(`${h}:${port}`, `http://${h}:${port}`);
    if (https?.name) put(`${https.name}:${https.port}`, `https://${https.name}:${https.port}`);
  }
  return map;
}

// One request's door check, before anything is looked up or read. → null (fine) or { status, error }.
// hosts: hostsFor()'s map. api: the path is under /api/.
function refuse({ kind, remote, method, headers = {}, hosts, api }) {
  if (!remoteAllowed(kind, remote)) return { status: 403, error: 'Not from your tailnet' };
  // set by Tailscale on anything that came in from the internet (Funnel). Orbit never turns Funnel on.
  if (headers['tailscale-funnel-request'] != null) return { status: 403, error: 'Not available from the internet' };
  const origin = hosts.get(String(headers.host || '').toLowerCase());
  if (!origin) return { status: 421, error: 'Unknown address' };
  if (!['GET', 'HEAD', 'POST'].includes(method)) return { status: 405, error: 'Not allowed' };
  if (!api) return method === 'POST' ? { status: 405, error: 'Not allowed' } : null;
  // another website can't use the phone's sign-in: browsers say where a request came from
  const site = headers['sec-fetch-site'];
  if (site != null && site !== 'same-origin') return { status: 403, error: 'Not from Orbit' };
  if (headers.origin != null && String(headers.origin).toLowerCase() !== origin) return { status: 403, error: 'Not from Orbit' };
  if (method === 'POST') {
    if (headers.origin == null) return { status: 403, error: 'Not from Orbit' };
    if (headers['x-orbit'] !== '1') return { status: 403, error: 'Not from Orbit' }; // a header no plain form can send
  }
  return null;
}

module.exports = { plain, isTailnet4, isTailnet6, isLoopback, tailnetAddress, remoteAllowed, hostsFor, refuse };
