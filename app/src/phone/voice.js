// Talking to Lyra or Atlas out loud from the phone (docs/PHONE.md). The conversation itself runs on the Mac
// (src/phone-voice.js), with the same persona, shared memory and tools as there; this side is only the microphone, the
// speaker and the screen:
//  - the microphone, only while a conversation is on: 16 kHz PCM, sent about four times a second (/api/voice)
//  - their voice back on the event stream, played through a jitter buffer (pcm.js), so a slow moment on the line isn't
//    heard; an echo gate, so neither the speaker nor a noisy room is heard as you, while talking over them still cuts in
//  - both at a quarter of the size when the Mac can read that, and numbers about how the call went (never what was said)
//  - Mute (tap) sends nothing; while muted, holding the orb talks (push to talk). End hangs up.
// iPhone Safari allows the microphone only over HTTPS, so on the http:// address it explains what to switch on instead.
import { h, toast, sheet, btn, fail } from './ui.js';
import { live, onLive } from './net.js';
import { renderRich, renderLine } from './rich.js';
import { down, join, toB64, fromB64, bytesOf, pcmOf, floats, packer, unpack, createPlayer, echoGate, callNotes, IN_RATE } from './pcm.js';

const WHO = { lyra: { name: 'Lyra', color: '#d59bff', pronoun: 'her' }, atlas: { name: 'Atlas', color: '#7fb0ff', pronoun: 'him' } };
const PICK_KEY = 'orbit.phone.voice';
const SEND_EVERY = IN_RATE / 4; // samples: a quarter of a second
const MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/></svg>';
const MUTED = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7M4 4l16 16"/></svg>';
const DOWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 9.5 12 16l6.5-6.5"/></svg>';
const END = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

const S = {
  on: false, ready: false, who: 'lyra', phase: 'off', muted: false, held: false, bye: false, client: '', sid: '',
  ctx: null, media: null, src: null, proc: null, sink: null, wake: null, tick: null,
  player: null, gate: null, notes: null, noted: 0, pack: null, queue: [], queued: 0, sending: false, level: 0,
  you: '', them: '', lines: [], card: null, guest: false,
};
let fab = null, panel = null;
const pick = () => (WHO[localStorage.getItem(PICK_KEY)] ? localStorage.getItem(PICK_KEY) : 'lyra');

// ---------------------------------------------------------------- talking to the Mac
async function post(body) {
  const r = await fetch('/api/voice', { method: 'POST', cache: 'no-store', headers: { 'x-orbit': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let d = {};
  try { d = await r.json(); } catch {}
  if (!r.ok || d.error) throw new Error(d.error || `Orbit answered ${r.status}`);
  return d.result;
}
// what the microphone heard, in one request at a time; if the line is slow, the oldest goes first
async function pump() {
  if (S.sending || !S.on || !S.ready || S.queued < SEND_EVERY) return;
  let pcm = join(S.queue);
  S.queue = []; S.queued = 0;
  const notes = S.notes, began = Date.now();
  if (pcm.length > IN_RATE * 2) { pcm = pcm.subarray(pcm.length - IN_RATE); notes.n.micLost++; } // more than two seconds behind: keep the last one
  S.sending = true;
  try {
    await post({ op: 'audio', client: S.client, data: toB64(S.pack ? S.pack(pcm) : bytesOf(pcm)) });
    notes.sent(Date.now() - began);
  } catch { notes.n.micLost++; /* one lost piece of sound: carry on */ } finally { S.sending = false; }
  pump();
}

// ---------------------------------------------------------------- sound
const playing = () => !!S.player?.playing();
// one piece of their voice. c: how it is coded; t: when the Mac sent it
function play({ data, c, t }) {
  if (!S.player || !S.on) return;
  S.player.add(floats(c === 'adpcm' ? unpack(fromB64(data)) : pcmOf(data)), S.notes.arrived(Date.now(), t));
}
// what was going to be played stops now. cut: because Gemini heard you cut in
function flush(cut = false) {
  if (cut && S.player && S.gate) S.notes.cut(Date.now(), { left: S.player.left(), mic: S.level, noise: S.gate.noise(), open: S.gate.open(S.ctx.currentTime) });
  S.player?.stop();
}
function tellStats() { S.noted = Date.now(); post({ op: 'stats', client: S.client, stats: S.notes.all() }).catch(() => {}); }

function onMic(e) {
  if (!S.on || !S.ready) return;
  const { pcm, rms } = down(e.inputBuffer.getChannelData(0), S.ctx.sampleRate);
  S.level = rms;
  if (S.muted && !S.held) return; // muted: nothing leaves the phone
  // speaking, not playing: a gap in their voice must not open the microphone to the room, which would end their turn
  for (const c of S.gate.hear(pcm, rms, S.ctx.currentTime, S.player.speaking(), S.player.loudness())) { S.queue.push(c); S.queued += c.length; }
  pump();
}

// ---------------------------------------------------------------- starting and ending
async function begin(who) {
  if (S.on) return;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) return httpsSheet();
  if (!live.client) return fail('Not connected to your Mac yet. Try again in a moment.');
  localStorage.setItem(PICK_KEY, who);
  Object.assign(S, { on: true, ready: false, who, phase: 'connecting', muted: false, held: false, bye: false, pack: null, queue: [], queued: 0, you: '', them: '', lines: [], level: 0, noted: Date.now() });
  S.gate = echoGate(+localStorage.getItem(`${PICK_KEY}.echo`) || 1);
  const notes = S.notes = callNotes(Date.now());
  draw();
  try {
    // made and resumed in the tap itself: iOS plays nothing from a context started later
    try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch {}
    const Ctx = window.AudioContext || window.webkitAudioContext;
    S.ctx = new Ctx();
    notes.n.rate = S.ctx.sampleRate;
    S.player = createPlayer(S.ctx, { gap: (g) => notes.gap(Date.now(), g) });
    const resumed = S.ctx.resume().catch(() => {});
    S.media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    await resumed;
    if (!S.on) return cleanup();
    S.src = S.ctx.createMediaStreamSource(S.media);
    S.proc = S.ctx.createScriptProcessor(4096, 1, 1);
    S.sink = S.ctx.createGain(); S.sink.gain.value = 0; // the processor only runs when connected to the output
    S.proc.onaudioprocess = onMic;
    S.src.connect(S.proc); S.proc.connect(S.sink); S.sink.connect(S.ctx.destination);
    S.client = live.client;
    S.sid = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const r = await post({ op: 'start', client: S.client, who, sid: S.sid, codec: 'adpcm' });
    if (!S.on) return;
    S.pack = r?.codec === 'adpcm' ? packer() : null;
    S.ready = true;
    navigator.wakeLock?.request('screen').then((l) => { if (S.on) S.wake = l; else l.release(); }, () => {});
    clearInterval(S.tick);
    S.tick = setInterval(tick, 120);
  } catch (e) {
    const told = S.client;
    cleanup();
    if (told) post({ op: 'end', client: told }).catch(() => {});
    if (e?.name === 'NotAllowedError') return micSheet();
    fail(e?.name === 'NotFoundError' ? 'No microphone was found.' : e);
  }
}
function end(note = '') {
  if (!S.on) return;
  const client = S.client, stats = S.notes?.all();
  cleanup();
  if (client) post({ op: 'end', client, stats }).catch(() => {});
  if (note) toast(note, WHO[S.who].name, 4000);
}
function cleanup() {
  if (S.ctx && S.gate) localStorage.setItem(`${PICK_KEY}.echo`, String(S.gate.echo));
  S.on = false; S.ready = false; S.phase = 'off';
  if (S.guest) { S.guest = false; S.who = pick(); } // it ended while Atlas was answering in Lyra's
  clearInterval(S.tick);
  flush();
  try { if (S.proc) S.proc.onaudioprocess = null; S.src?.disconnect(); S.proc?.disconnect(); S.sink?.disconnect(); } catch {}
  S.media?.getTracks().forEach((t) => t.stop()); // the phone's microphone light goes off
  S.ctx?.close().catch(() => {});
  S.wake?.release().catch(() => {});
  try { if (navigator.audioSession) navigator.audioSession.type = 'auto'; } catch {}
  Object.assign(S, { player: null, ctx: null, media: null, src: null, proc: null, sink: null, wake: null, client: '', queue: [], queued: 0 });
  draw();
}
function mute(on) {
  if (!S.on || S.muted === on) return;
  S.muted = on; S.held = false;
  if (S.ready) post({ op: 'mute', client: S.client, on }).catch(() => {});
  draw();
}
// push to talk: while muted, holding the orb lets the microphone through
function hold(on) {
  if (!S.on || !S.ready || !S.muted || S.held === on) return;
  S.held = on;
  post({ op: 'mute', client: S.client, on: !on }).catch(() => {});
  draw();
}

function tick() {
  if (!S.on) return;
  if (S.bye && !playing()) return end(); // their goodbye has been played
  if (Date.now() - S.noted > 10e3) tellStats(); // (now and then, in case the call ends by losing the line)
  draw();
}

// ---------------------------------------------------------------- what the Mac says
onLive((type, d) => {
  if (type === 'online' && d === false && S.on) return end('Lost the connection to your Mac, so the conversation ended.');
  if (type === 'hello' && S.on && S.client && live.client !== S.client) return end('The connection to your Mac started again, so the conversation ended.');
  if (type !== 'voice' || !S.on || d.client !== S.client || d.sid !== S.sid) return;
  switch (d.kind) {
    // who: one can hand over to the other, or Atlas answers for a moment in Lyra's conversation (guest)
    case 'phase': S.phase = d.phase; if (WHO[d.who]) S.who = d.who; S.guest = !!d.guest; break;
    case 'audio': return play(d); // (the screen is redrawn by the tick, not for every piece of sound)
    case 'spoken': S.player?.end(); return;
    case 'flush': flush(d.cut); break;
    case 'heard': S.you += d.text; break;
    case 'said': S.them += d.text; break;
    case 'turn':
      S.player?.end();
      if (S.you.trim()) S.lines.push({ you: true, text: S.you.trim() });
      if (S.them.trim()) S.lines.push({ you: false, who: S.who, text: S.them.trim() });
      S.lines = S.lines.slice(-6); S.you = ''; S.them = '';
      break;
    case 'mute': mute(true); toast('Paused. Tap the microphone to carry on.', WHO[S.who].name, 4000); break;
    case 'bye': S.bye = true; break;
    case 'card': S.card = d.card; break; // something they put on the screen
    case 'note': toast(d.text, WHO[S.who].name, 5000); break;
    case 'off': { const note = d.note; cleanup(); if (note) toast(note, WHO[S.who].name, 6000); return; }
  }
  draw();
});
// the app left the screen (locked, switched away): the microphone stops, and so does the conversation
document.addEventListener('visibilitychange', () => { if (document.hidden && S.on) end(); });

// ---------------------------------------------------------------- the screen
function state() {
  if (!S.on) return 'off';
  if (S.phase === 'connecting' || !S.ready) return 'connecting';
  if (playing()) return 'speaking';
  if (S.held) return 'listening';
  if (S.muted) return 'muted';
  return S.phase === 'working' ? 'working' : 'listening';
}
function words(st) {
  const p = WHO[S.who];
  return { connecting: 'Connecting…', listening: 'Listening', speaking: `${p.name} is speaking`, working: 'Working on it…', muted: 'Muted · hold the orb to talk', off: `Talk to ${p.name}` }[st];
}
const rich = (text) => { const el = h('div', { class: 'md' }); renderRich(el, text, { paths: false }); return el; };
function draw() {
  const st = state(), p = WHO[S.who];
  if (fab) {
    fab.className = `p-voice-fab glass ${S.on ? 'on' : ''} v-${st}`;
    fab.style.setProperty('--who', p.color);
    fab.setAttribute('aria-label', S.on ? `${p.name}: ${words(st)}. Open` : 'Talk to Lyra or Atlas');
  }
  if (!panel) return;
  panel.style.setProperty('--who', p.color);
  panel.className = `p-voice v-${st}${panel.classList.contains('in') ? ' in' : ''}`;
  panel.querySelector('.p-voice-state').textContent = words(st);
  panel.querySelector('.p-voice-name').textContent = p.name;
  panel.querySelectorAll('.p-voice-who button').forEach((b) => { b.classList.toggle('on', b.dataset.who === S.who); b.disabled = S.on; });
  panel.querySelector('.p-voice-who').hidden = S.on;
  panel.querySelector('.p-voice-start').hidden = S.on;
  panel.querySelector('.p-voice-start').textContent = `Talk to ${p.name}`;
  panel.querySelector('.p-voice-acts').hidden = !S.on;
  const m = panel.querySelector('.p-voice-mute');
  m.innerHTML = S.muted ? MUTED : MIC;
  m.setAttribute('aria-label', S.muted ? 'Unmute' : 'Mute');
  m.classList.toggle('on', S.muted);
  panel.querySelector('.p-voice-orb').style.setProperty('--lvl', String(Math.min(1, (st === 'speaking' ? S.player?.loudness() || 0 : S.level) * 6)));
  const shown = panel.querySelector('.p-voice-card'), c = S.on ? S.card : null;
  if (shown.shows !== c) {
    shown.shows = c;
    shown.hidden = !c;
    shown.replaceChildren(...(c ? [h('div', { class: 'p-voice-card-head' }, renderLine(h('b', {}), c.title || p.name), h('button', { class: 'p-ib', type: 'button', 'aria-label': 'Put this away', icon: END, onclick: () => { S.card = null; draw(); } })), ...(c.lines || []).map((l) => renderLine(h('p', {}), l)), c.text && rich(c.text)].filter(Boolean) : []));
  }
  const lines = [...S.lines, S.you.trim() && { you: true, text: S.you.trim() }, S.them.trim() && { you: false, who: S.who, text: S.them.trim() }].filter(Boolean).slice(-3);
  const box = panel.querySelector('.p-voice-lines'), key = JSON.stringify(lines);
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    box.replaceChildren(...(lines.length ? lines.map((l) => h('p', { class: l.you ? 'you' : '', css: l.you ? {} : { '--who': WHO[l.who].color } }, h('b', {}, l.you ? 'You' : WHO[l.who].name), ` ${l.text.length > 240 ? `…${l.text.slice(-240)}` : l.text}`))
      : [h('p', { class: 'hint' }, S.on ? 'Just talk. Talk over them any time.' : `Your voice goes from your Mac to Google's Gemini, as it does on the Mac. ${p.name} has your memory and quick tools; anything that sends or deletes waits for Allow here.`)]));
  }
}
function show() {
  if (!panel?.isConnected) build();
  draw();
  requestAnimationFrame(() => panel.classList.add('in'));
}
function hide() { panel?.classList.remove('in'); }
function build() {
  const orb = h('button', { class: 'p-voice-orb', type: 'button', 'aria-label': 'Hold to talk while muted' }, h('i'), h('i'), h('span', { class: 'p-voice-core' }));
  orb.addEventListener('pointerdown', (e) => { if (S.muted) { e.preventDefault(); hold(true); } });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) orb.addEventListener(ev, () => hold(false));
  orb.addEventListener('contextmenu', (e) => e.preventDefault());
  const start = h('button', { class: 'p-btn main wide p-voice-start', type: 'button', onclick: () => begin(S.who) });
  panel = h('div', { class: 'p-voice', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Live voice' },
    h('div', { class: 'p-voice-head' },
      h('button', { class: 'p-ib', type: 'button', 'aria-label': 'Hide (the conversation carries on)', onclick: hide }, h('span', { class: 'p-i', icon: DOWN })),
      h('div', { class: 'p-voice-title' }, h('h2', { class: 'p-voice-name' }), h('small', { class: 'p-voice-state', role: 'status', 'aria-live': 'polite' }))),
    h('div', { class: 'p-voice-who', role: 'group', 'aria-label': 'Who to talk to' },
      Object.entries(WHO).map(([id, p]) => h('button', { type: 'button', 'data-who': id, css: { '--c': p.color }, onclick: () => { S.who = id; localStorage.setItem(PICK_KEY, id); draw(); } }, p.name))),
    orb,
    h('div', { class: 'p-voice-card', hidden: true, 'aria-live': 'polite' }),
    h('div', { class: 'p-voice-lines', 'aria-live': 'polite' }),
    start,
    h('div', { class: 'p-voice-acts' },
      h('button', { class: 'p-voice-mute', type: 'button', onclick: () => mute(!S.muted) }),
      h('button', { class: 'p-voice-end', type: 'button', 'aria-label': 'End the conversation', icon: END, onclick: () => { end(); hide(); } })));
  document.getElementById('app').append(panel);
  S.who = pick();
}

// ---------------------------------------------------------------- when the microphone can't be used
function httpsSheet() {
  return sheet('Voice needs HTTPS', (close) => [
    h('p', {}, 'iPhone Safari only lets a website use the microphone over a secure https:// address. This one is http://, so Orbit can’t hear you here (the keyboard’s dictation still works in Chat).'),
    h('ol', { class: 'p-steps' },
      h('li', {}, 'On the Mac, open the Tailscale admin console (login.tailscale.com) → DNS, and turn on HTTPS Certificates (MagicDNS must be on too).'),
      h('li', {}, 'In Orbit on the Mac: Settings → Phone. Make sure HTTPS is on, then press Check again. The address becomes https://…ts.net:8444/.'),
      h('li', {}, 'Open that address on this iPhone, pair again with a new code, and add it to the Home Screen. Then tap the microphone and allow it.')),
    btn('OK', () => close(), 'main wide'),
  ]);
}
function micSheet() {
  return sheet('Microphone is off for Orbit', (close) => [
    h('p', {}, 'Allow the microphone, then tap Talk again:'),
    h('ol', { class: 'p-steps' },
      h('li', {}, 'In Safari: tap aA in the address bar → Website Settings → Microphone → Allow.'),
      h('li', {}, 'From the Home Screen app, or if that doesn’t help: iPhone Settings → Apps → Safari → Microphone → Allow (or Ask).')),
    btn('OK', () => close(), 'main wide'),
  ]);
}

// the button over the tab bar
export function voiceButton() {
  fab = h('button', { class: 'p-voice-fab glass', type: 'button', icon: MIC, onclick: show });
  draw();
  return fab;
}
