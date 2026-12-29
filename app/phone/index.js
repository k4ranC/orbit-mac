// Orbit on the phone (docs/PHONE.md): a small web server that only your own tailnet can reach, for a phone paired in
// Settings → Phone. How the parts fit:
//   net.js     which addresses, senders and host names are accepted
//   auth.js    the pairing code, and each phone's token (only its hash is kept)
//   server.js  requests and live events;  files.js  the web app's files (src/phone)
//   api.js     everything a phone may ask for, and what needs Allow first
//   serve.js   HTTPS through `tailscale serve`, if the tailnet allows it;  qr.js  the code to scan
// Chats, tasks, Allow cards and the Board belong to the interface, so those are asked of the main window
// (src/phone-link.js). Nothing is sent there or from there while no phone is listening.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tailnetAddress } = require('./net');
const { createAuth } = require('./auth');
const { createFiles } = require('./files');
const { createPhoneServer } = require('./server');
const { createApi } = require('./api');
const callLog = require('./call-log');
const serve = require('./serve');
const qr = require('./qr');

const PORT = 8421;
const LOOK_EVERY = 30e3;    // has Tailscale's address come, gone or changed? (reads the list of interfaces, nothing more)
const ASK_EVERY = 15 * 60e3; // ask Tailscale itself about names and HTTPS

function init({ ipcMain, userData, uiDir, home, broadcast, freeze, attachments, wardrobe, nativeImage, powerSaveBlocker, powerMonitor }) {
  const auth = createAuth({ file: path.join(userData, 'phone.json') });
  let ts = { found: false, running: false, ips: [], name: '', names: [], https: false };
  let https = null, why = '';           // { name, port } when HTTPS is on, or why it isn't
  let local = null, tailnet = null;     // { server, ip }
  let trouble = '', askedAt = 0, blocker = null, lastWatch = '', stopped = false;

  // ---------------------------------------------------------------- the main window
  const waiting = new Map(); // id → resolve
  let seq = 0;
  const mainPage = () => { const w = home(); return w && !w.isDestroyed() && !w.webContents.isDestroyed() ? w.webContents : null; };
  function page(op, args) {
    const wc = mainPage();
    if (!wc || wc.isLoading()) return Promise.resolve({ error: 'Orbit is just starting on your Mac. Try again in a moment.' });
    return new Promise((resolve) => {
      const id = ++seq;
      const t = setTimeout(() => { waiting.delete(id); resolve({ error: 'Orbit on your Mac did not answer in time' }); }, 20000);
      waiting.set(id, (out) => { clearTimeout(t); waiting.delete(id); resolve(out); });
      wc.send('phone:ask', id, op, args);
    });
  }
  const fromMain = (e) => e.sender === mainPage();
  ipcMain.on('phone:answer', (e, id, out) => { if (fromMain(e)) waiting.get(id)?.(out); });

  const tools = require('../assist/tools'), data = require('../assist/data');
  const api = createApi({
    tool: (name, args) => Promise.resolve(tools.byName.get(name).run(args)),
    calendar: require('../assist/calendar'), load: data.load, memory: require('../assist/memory'), mail: require('../assist/mail'), outbox: require('../assist/outbox').outbox, attachments, page,
    wardrobe: {
      load: () => wardrobe.load(), get: (id) => wardrobe.get(id), photoFile: (id) => wardrobe.photoFile(id),
      remove: (id) => { const r = wardrobe.remove(id); broadcast('wardrobe:changed'); return r; },
    },
    readFile: (f) => fs.promises.readFile(f), freeze,
  });
  const changed = () => broadcast('phone:changed');
  // the app icon has a clear margin round it; the Home Screen wants the picture to reach the edges
  const icons = new Map();
  function icon(size) {
    if (!icons.has(size)) {
      let png = null;
      try { png = nativeImage.createFromPath(path.join(__dirname, '..', 'build', 'icon.png')).crop({ x: 53, y: 53, width: 406, height: 406 }).resize({ width: size, height: size, quality: 'best' }).toPNG(); } catch {}
      icons.set(size, png?.length ? png : null);
    }
    return icons.get(size);
  }
  // ---------------------------------------------------------------- the live voice from the phone
  // The conversation runs in the main window (src/phone-voice.js); its sound comes from here and goes back on the
  // phone's event stream. One at a time; it ends when that stream does (the app was closed or the phone locked).
  let voiceClient = '', call = null; // call: { at, who, route, stats }, for the record of how it went (call-log.js)
  const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
  // The sound passes through the main window, which nobody is looking at during a call from the phone: macOS and Chromium
  // slow a hidden window down, and a Mac left alone goes to sleep. Neither may happen while a call is on
  function callOn(client, who, from) {
    callOff();
    voiceClient = client;
    const now = call = { at: Date.now(), who, route: '', stats: null, wc: mainPage(), awake: null };
    try { now.wc?.setBackgroundThrottling(false); now.awake = powerSaveBlocker.start('prevent-app-suspension'); } catch (e) { console.warn('[orbit] phone call:', e.message); }
    serve.route(from).then((r) => { now.route = r; }, () => {});
  }
  function callOff() {
    voiceClient = '';
    const was = call;
    call = null;
    if (!was) return;
    try { if (was.awake != null) powerSaveBlocker.stop(was.awake); if (was.wc && !was.wc.isDestroyed()) was.wc.setBackgroundThrottling(true); } catch (e) { console.warn('[orbit] phone call:', e.message); }
    if (was.stats) callLog.add(path.join(userData, 'voice-calls.jsonl'), { at: new Date(was.at).toISOString(), seconds: Math.round((Date.now() - was.at) / 1000), who: was.who, route: was.route, ...was.stats }).catch((e) => console.warn('[orbit] phone call log:', e.message));
  }
  async function voice(device, op, a, from) {
    if ((op === 'stats' || op === 'end') && call && a.client === voiceClient) call.stats = callLog.clean(a.stats) || call.stats;
    if (op === 'stats') return { result: 'ok' };
    if (op === 'audio') {
      const data = typeof a.data === 'string' ? a.data : '';
      if (a.client !== voiceClient) return { error: 'No conversation is on' };
      if (!data || data.length > 96000 || !B64.test(data)) return { error: 'Not understood' };
      mainPage()?.send('phone:voice-audio', a.client, data);
      return { result: 'ok' };
    }
    if (op === 'start') {
      const r = await page('voice_start', { client: a.client, who: String(a.who || '').slice(0, 20), sid: String(a.sid || '').slice(0, 40), codec: a.codec === 'adpcm' ? 'adpcm' : '' });
      if (!r.error) { callOn(a.client, a.who === 'atlas' ? 'atlas' : 'lyra', from); voiceGone(); } // (the phone may have left while it started)
      return r;
    }
    if (op === 'mute' || op === 'end') {
      if (a.client !== voiceClient) return { result: 'Not on' };
      if (op === 'end') callOff();
      return page(`voice_${op}`, { client: a.client, on: a.on === true });
    }
    return { error: 'That is not something the phone can do' };
  }
  function voiceGone() {
    if (!voiceClient || server.clients().some((c) => c.id === voiceClient)) return;
    const client = voiceClient;
    callOff();
    page('voice_end', { client }).catch(() => {});
  }

  const server = createPhoneServer({
    auth, api, files: createFiles({ dir: uiDir, icon }), voice,
    info: () => ({ ip: tailnet?.ip || '', port: PORT, names: ts.names, https }),
    watching: () => { voiceGone(); tellWatch(); changed(); }, onPaired: changed,
  });

  // what the phones have open now, so the main window sends that and only that
  function tellWatch(again) {
    const c = server.clients();
    const now = { on: c.length > 0, chats: [...new Set(c.map((x) => x.chat).filter(Boolean))], tasks: [...new Set(c.map((x) => x.task).filter(Boolean))] };
    const s = JSON.stringify(now);
    if (s === lastWatch && !again) return;
    lastWatch = s;
    mainPage()?.send('phone:watch', now);
  }
  ipcMain.on('phone:hello', (e) => { if (fromMain(e)) tellWatch(true); }); // the main window has (re)loaded
  ipcMain.on('phone:event', (e, ev) => {
    if (!fromMain(e) || !ev || typeof ev.type !== 'string') return;
    if (ev.type === 'voice') { if (ev.kind === 'off' && ev.client === voiceClient) callOff(); return server.send(ev, (s) => s.id === ev.client); }
    server.send(ev, ev.type === 'delta' || ev.type === 'chat' ? (s) => s.chat === ev.chat : ev.type === 'task' ? (s) => s.task === ev.id : null);
  });

  // ---------------------------------------------------------------- listening
  function listen(kind, host) {
    return new Promise((resolve, reject) => {
      const s = server.make(kind);
      s.once('error', reject);
      s.listen({ port: PORT, host, exclusive: true }, () => { s.removeListener('error', reject); s.on('error', (e) => console.warn('[orbit] phone:', e.message)); resolve(s); });
    });
  }
  const close = (l) => { if (l) { l.server.close(); l.server.closeAllConnections(); } };
  const inWords = (e) => (e.code === 'EADDRINUSE' ? `Another program is using port ${PORT}` : e.message);
  const address = () => tailnetAddress(os.networkInterfaces(), ts.ips);

  let running = null, again = false;
  // brings everything in line with the settings and the network; one at a time
  function apply(ask = false) {
    if (ask) askedAt = 0;
    if (running) { again = true; return running; }
    running = (async () => { do { again = false; await bring(); } while (again && !stopped); })().catch((e) => { trouble = e.message; }).finally(() => { running = null; changed(); });
    return running;
  }
  async function bring() {
    const { on, https: wantHttps } = auth.get();
    keepAwake();
    if (!on || stopped) {
      close(local); close(tailnet); local = tailnet = null; trouble = '';
      server.drop();
      if (!stopped && https) { await serve.stop(PORT, ts); }
      https = null; why = '';
      return;
    }
    trouble = '';
    if (Date.now() - askedAt > ASK_EVERY || (tailnet && tailnet.ip !== address())) { askedAt = Date.now(); ts = await serve.status(); }
    if (!local) { try { local = { server: await listen('local', '127.0.0.1'), ip: '127.0.0.1' }; } catch (e) { trouble = inWords(e); } }
    const ip = address();
    if (tailnet && tailnet.ip !== ip) { close(tailnet); tailnet = null; }
    if (ip && !tailnet) { try { tailnet = { server: await listen('tailnet', ip), ip }; } catch (e) { trouble = inWords(e); } }
    // HTTPS: Tailscale passes it on to the loopback listener
    if (!wantHttps) { if (https) await serve.stop(PORT, ts); https = null; why = 'Turned off here.'; } else if (local && ip) {
      const r = await serve.start(PORT, ts);
      https = r.ok ? { name: r.name, port: r.port } : null;
      why = r.ok ? '' : r.why;
    } else https = null;
  }
  const timer = setInterval(() => {
    if (!auth.get().on || running) return;
    if ((tailnet?.ip || '') !== address() || !local || Date.now() - askedAt > ASK_EVERY) apply();
  }, LOOK_EVERY);
  timer.unref?.();
  powerMonitor?.on('resume', () => setTimeout(() => apply(), 4000)); // Tailscale needs a moment to be back
  powerMonitor?.on('on-ac', () => keepAwake());
  powerMonitor?.on('on-battery', () => keepAwake());

  // optional, off to start with: while plugged in, don't let the Mac sleep by itself (the screen still may)
  function keepAwake() {
    const { on, awake } = auth.get();
    const want = on && awake && !stopped && !powerMonitor?.isOnBatteryPower();
    if (want && blocker == null) blocker = powerSaveBlocker.start('prevent-app-suspension');
    else if (!want && blocker != null) { powerSaveBlocker.stop(blocker); blocker = null; }
  }

  // ---------------------------------------------------------------- Settings → Phone
  const plainUrl = () => (tailnet ? `http://${tailnet.ip}:${PORT}/` : '');
  const secureUrl = () => (https && local ? `https://${https.name}:${https.port}/` : '');
  function state() {
    const s = auth.get(), url = secureUrl() || plainUrl(), code = auth.pairing(), live = new Set(server.clients().map((c) => c.device));
    return {
      ...s, address: url, plain: plainUrl(), secure: !!secureUrl(), why, trouble: s.trouble || trouble,
      tailscale: !!tailnet || !!address(), busy: !!running,
      code: code && url ? { ...code, qr: qr.svg(`${url}#pair=${code.code}`) } : null,
      devices: auth.devices().map((d) => ({ ...d, here: live.has(d.id) })).sort((a, b) => b.seenAt - a.seenAt),
    };
  }
  ipcMain.handle('phone:state', () => state());
  ipcMain.handle('phone:set', async (_e, patch = {}) => { auth.set(patch); await apply(!!patch.on); return state(); });
  ipcMain.handle('phone:check', async () => { await apply(true); return state(); }); // "Check again"
  ipcMain.handle('phone:pair', (_e, on) => { if (on && auth.get().on) auth.startPairing(); else auth.stopPairing(); return state(); });
  ipcMain.handle('phone:revoke', (_e, id) => { auth.revoke(String(id)); server.drop(String(id)); return state(); });

  apply(true);
  return {
    // a reminder, timer or alarm that went off, for a phone that has Orbit open
    notice: (p) => { if (p && p.text && p.kind !== 'alarm-off') server.send({ type: 'notice', kind: String(p.kind || ''), title: String(p.title || ''), text: String(p.text).slice(0, 400) }); },
    // HTTPS in Tailscale is left as it is: it points at Orbit, which answers again after a restart
    stop: () => { stopped = true; callOff(); clearInterval(timer); close(local); close(tailnet); server.drop(); local = tailnet = null; keepAwake(); },
  };
}

module.exports = { init, PORT };
