// Sign-in details (passwords, tokens, the ntfy topic) live in the macOS keychain, never in files or git.
// Items are generic passwords under the service "OrbitDesktop"; the account name says what each one is.
// Values are passed to `security` on its standard input (interactive mode), never on the command line,
// so they don't show up in the process list. They are stored base64-encoded, so `-w` reads them back as text.
const { execFile, spawn } = require('child_process');

const SERVICE = 'OrbitDesktop';
const KEYS = new Set(['google.clientId', 'google.clientSecret', 'google.refreshToken', 'icloud.appleId', 'icloud.appPassword', 'ntfy.topic', 'gemini.apiKey', 'gemini.paidKey']);
const cache = new Map(); // key -> value (or null), so the keychain isn't asked on every tool call

function check(key) { if (!KEYS.has(key)) throw new Error(`Unknown keychain item ${key}`); }

function get(key) {
  check(key);
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  return new Promise((resolve) => {
    execFile('security', ['find-generic-password', '-s', SERVICE, '-a', key, '-w'], { timeout: 15000 }, (err, out) => {
      let v = null;
      if (!err) {
        const s = String(out).trim();
        v = s.startsWith('b64:') ? Buffer.from(s.slice(4), 'base64').toString('utf8') : s;
      }
      cache.set(key, v || null);
      resolve(v || null);
    });
  });
}

function set(key, value) {
  check(key);
  value = String(value ?? '');
  if (!value) return del(key);
  const enc = 'b64:' + Buffer.from(value, 'utf8').toString('base64'); // only [A-Za-z0-9+/=:], safe for security's parser
  return new Promise((resolve, reject) => {
    const p = spawn('security', ['-i']);
    let errOut = '';
    p.stderr.on('data', (d) => (errOut += d));
    p.stdout.on('data', (d) => (errOut += d));
    p.on('error', reject);
    p.on('close', (code) => {
      cache.delete(key);
      if (code === 0 && !/error|could not/i.test(errOut)) resolve(true);
      else reject(new Error(`Couldn't save to the keychain: ${errOut.trim() || 'code ' + code}`));
    });
    p.stdin.end(`add-generic-password -U -s ${SERVICE} -a ${key} -w ${enc}\n`);
  });
}

function del(key) {
  check(key);
  cache.delete(key);
  return new Promise((resolve) => execFile('security', ['delete-generic-password', '-s', SERVICE, '-a', key], () => { cache.set(key, null); resolve(true); }));
}

// which items are set (never their values), for the Settings panel
async function status() {
  const out = {};
  for (const k of KEYS) out[k] = !!(await get(k));
  return out;
}

module.exports = { get, set, del, status, KEYS };
