// The phone's web server: who may ask (net.js), whether they are paired (auth.js), and the few addresses that answer.
//   GET  /…                 the web app's own files (files.js)
//   GET  /api/session       is this browser paired?
//   POST /api/pair          a pairing code for a token (kept in a cookie scripts can't read)
//   --- everything below needs a paired phone ---
//   POST /api/do            one of the operations in api.js
//   POST /api/allow         the answer to an Allow card
//   POST /api/upload        a photo or file for a chat
//   GET  /api/events        what changes, as it happens (server-sent events)
//   GET  /api/photo/<id>    a wardrobe photo
//   POST /api/voice         a live conversation with Lyra or Atlas: start, the microphone's sound, mute, end
//                           (only for an event stream of this phone's own, which is where the answers go)
//   POST /api/signout       forget this phone
const http = require('http');
const net = require('./net');
const { limiter } = require('./auth');

const JSON_CAP = 200e3;
const UPLOAD_CAP = 30e6;   // the same as attachments.js
const MAX_STREAMS = 8;
const BEAT = 25e3;
const YEAR = 400 * 86400;  // the longest a browser keeps a cookie

const SAFE = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(self), geolocation=()', // the microphone: the live voice (src/phone/voice.js)
};

function readBody(req, cap) {
  return new Promise((resolve, reject) => {
    if (+req.headers['content-length'] > cap) return reject(Object.assign(new Error('Too large'), { status: 413 }));
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > cap) { reject(Object.assign(new Error('Too large'), { status: 413 })); req.pause(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
    req.on('aborted', () => reject(new Error('Cut off')));
  });
}
const cookieName = (secure) => (secure ? '__Host-orbit_phone' : 'orbit_phone'); // __Host-: only over HTTPS, only this address
function cookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

// info(): { ip, port, names, https } now. files: files.js. api: { run(device, op, args), allow(device, id, yes), upload, photo }
// watching(clients): called when a phone starts or stops listening. voice(device, op, args, from): the live voice
// (phone/index.js); from: the phone's address
function createPhoneServer({ auth, info, files, api, watching = () => {}, onPaired = () => {}, voice = async () => ({ error: 'Not available' }) }) {
  const streams = new Map(); // client id → { id, device, res, chat, task }
  const asks = limiter(120, 60e3), acts = limiter(600, 60e3);
  const sounds = limiter(1500, 60e3); // the live voice sends its sound about four times a second: counted apart
  let seq = 0, uploads = 0;

  const json = (res, status, body, more = {}) => {
    if (res.headersSent) return res.end();
    const text = JSON.stringify(body);
    res.writeHead(status, { ...SAFE, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text), ...more });
    res.end(text);
  };
  const clients = () => [...streams.values()].map(({ id, device, chat, task }) => ({ id, device, chat, task }));

  async function handle(kind, req, res) {
    const url = String(req.url || '/').split('?')[0];
    const isApi = url.startsWith('/api/');
    const hosts = net.hostsFor(kind, info());
    const no = net.refuse({ kind, remote: req.socket.remoteAddress, method: req.method, headers: req.headers, hosts, api: isApi });
    if (no) return json(res, no.status, { error: no.error }, { connection: 'close' });
    if (!isApi) return files.serve(url, req, res, SAFE);

    const secure = hosts.get(String(req.headers.host).toLowerCase()).startsWith('https:');
    // behind `tailscale serve` every request comes from loopback; Tailscale says whose it was (only used for counting)
    const passed = kind === 'local' ? net.plain(String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) : '';
    const who = passed || net.plain(req.socket.remoteAddress);
    const name = cookieName(secure);
    const setCookie = (value, age) => ({ 'set-cookie': `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}` });
    const device = auth.check(cookie(req, name));

    if (!device && !asks(who)) return json(res, 429, { error: 'Too many requests. Wait a minute.' });
    if (url === '/api/session' && req.method === 'GET') return json(res, 200, { paired: !!device, name: device?.name || '', secure });
    if (url === '/api/pair' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}') || {};
      const r = auth.pair(b.code, b.name, who);
      if (!r.ok) return json(res, r.status, { error: r.error });
      onPaired(r.device);
      return json(res, 200, { paired: true, name: r.device.name }, setCookie(r.token, YEAR));
    }
    if (!device) return json(res, 401, { error: 'This phone is not paired', unpaired: true });
    if (!(url === '/api/voice' ? sounds : acts)(device.id)) return json(res, 429, { error: 'Too many requests. Wait a minute.' });

    if (req.method === 'GET') {
      if (url === '/api/events') return stream(device, req, res);
      const photo = /^\/api\/photo\/(w-[a-z0-9]{6,24})$/.exec(url);
      if (photo) {
        const body = await api.photo(photo[1]);
        if (!body) return json(res, 404, { error: 'No photo' });
        res.writeHead(200, { ...SAFE, 'content-type': 'image/jpeg', 'content-length': body.length, 'cache-control': 'private, max-age=3600' });
        return res.end(body);
      }
      return json(res, 404, { error: 'Not found' });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'Not allowed' });

    if (url === '/api/upload') {
      if (uploads >= 2) return json(res, 429, { error: 'One upload at a time' });
      uploads++;
      try {
        const data = await readBody(req, UPLOAD_CAP);
        let file = 'photo.jpg';
        try { file = decodeURIComponent(String(req.headers['x-file-name'] || '')) || file; } catch {}
        const r = await api.upload(device, file.slice(0, 200), data);
        return json(res, r.ok ? 200 : 400, r.ok ? r : { error: r.error });
      } finally { uploads--; }
    }
    const body = JSON.parse((await readBody(req, JSON_CAP)).toString('utf8') || '{}') || {};
    if (url === '/api/do') {
      // which chat or task this phone has open, so only that is sent to it
      if (body.op === 'watch') {
        const s = streams.get(String(body.args?.client || ''));
        if (!s || s.device !== device.id) return json(res, 404, { error: 'Not listening' });
        s.chat = String(body.args.chat || '').slice(0, 120); s.task = String(body.args.task || '').slice(0, 60);
        watching(clients());
        return json(res, 200, { result: 'ok' });
      }
      return json(res, 200, await api.run(device, String(body.op || ''), body.args));
    }
    if (url === '/api/voice') {
      const client = String(body.client || '').slice(0, 60), s = streams.get(client);
      if (!s || s.device !== device.id) return json(res, 404, { error: 'Not connected to your Mac yet. Try again in a moment.' });
      return json(res, 200, await voice(device, String(body.op || ''), { client, who: body.who, sid: body.sid, data: body.data, on: body.on === true, codec: body.codec, stats: body.stats }, who));
    }
    if (url === '/api/allow') return json(res, 200, await api.allow(device, String(body.id || ''), body.yes === true));
    if (url === '/api/signout') {
      auth.revoke(device.id); drop(device.id);
      return json(res, 200, { paired: false }, setCookie('', 0));
    }
    return json(res, 404, { error: 'Not found' });
  }

  // ---------------------------------------------------------------- events
  function write(s, event) {
    // a phone that stopped reading (locked, out of range) is let go; it asks for everything again when it is back
    if (s.res.destroyed || s.res.writableLength > 2e6) return end(s);
    s.res.write(`data: ${JSON.stringify(event)}\n\n`);
  }
  function end(s) { if (streams.delete(s.id)) { clearInterval(s.beat); try { s.res.end(); } catch {} setImmediate(() => s.res.destroy()); watching(clients()); } }
  function stream(device, req, res) {
    if (streams.size >= MAX_STREAMS) end(streams.values().next().value); // the oldest goes
    res.writeHead(200, { ...SAFE, 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    const s = { id: `s${++seq}-${Date.now().toString(36)}`, device: device.id, res, chat: '', task: '' };
    streams.set(s.id, s);
    s.beat = setInterval(() => write(s, { type: 'beat' }), BEAT);
    res.on('close', () => end(s));
    res.on('error', () => end(s));
    write(s, { type: 'hello', client: s.id });
    watching(clients());
  }
  // to every phone listening, or only those that test() picks
  function send(event, test) { for (const s of [...streams.values()]) if (!test || test(s)) write(s, event); }
  function drop(deviceId) { for (const s of [...streams.values()]) if (!deviceId || s.device === deviceId) end(s); }

  // one listener per address; kind says which rules its requests follow
  function make(kind) {
    const server = http.createServer((req, res) => {
      handle(kind, req, res).catch((e) => {
        const bad = e instanceof SyntaxError;
        if (!e.status && !bad) console.warn('[orbit] phone:', e.message);
        try { json(res, e.status || (bad ? 400 : 500), { error: e.status || bad ? (bad ? 'Not understood' : e.message) : 'Something went wrong in Orbit' }, { connection: 'close' }); } catch { res.destroy(); }
      });
    });
    server.maxConnections = 60;
    server.headersTimeout = 15e3;
    server.requestTimeout = 180e3; // a big photo over a slow connection
    server.on('upgrade', (_req, socket) => socket.destroy());
    server.on('connect', (_req, socket) => socket.destroy());
    return server;
  }
  return { make, send, drop, clients };
}

module.exports = { createPhoneServer, cookieName, UPLOAD_CAP };
