// Lens: the camera on the left, a chat with Claude on the right, and the wardrobe as a second tab over the camera.
//  - The camera is on only while its preview can be seen: closing or minimising the panel, the wardrobe tab, hiding Orbit,
//    leaving Orbit behind other apps or not touching Lens for a while all turn it off.
//  - A picture is taken by the button, a key, the countdown, hands-free (on-device) or Claude when asked. It stays in this
//    window until it is sent, saved to the wardrobe or passed to a tutor.
//  - Live view is a separate switch, always off to begin with: about a picture a second to the Lyra or Atlas conversation,
//    and so to Google.
import { bridge } from '../bridge.js';
import { settings } from '../store.js';
import { sound } from '../sounds.js';
import { ICONS } from '../icons.js';
import { btn } from '../apps/btn.js';
import { showMenu } from '../menu.js';
import { askAgent, agentChat } from '../claude.js';
import { agentsWithChats } from '../lyra-chats.js';
import { liveEyes } from '../lyra.js';
import { setLensPanel, dropLensPanel } from '../lens-link.js';
import { HandTracker } from '../hand-tracker.js';
import { h } from '../create/dom.js';
import { Camera, cameras, toJpeg, toBytes, base64, TROUBLE } from './camera.js';
import { HandsFree, difference, thumbUp } from './vision.js';
import { straightenDialog } from './page.js';
import { mountChat } from './chat.js';
import { mountWardrobe, addPiece } from './wardrobe.js';

const KEEP = 8, SEND = 3;           // pictures kept under the preview, and sent at once
const IDLE = 10 * 60e3;             // nothing done in Lens for this long: camera off
const BEHIND = 60e3;                // behind another app for this long: camera off
const LIVE_EVERY = 1000, LIVE_SIDE = 768, LIVE_QUIET = 60e3;
const COUNT = 3;

// whether Orbit is the app in front (one listener, however often Lens opens)
const front = { is: true, since: Date.now() };
bridge.onFront?.((f) => { front.is = f; front.since = Date.now(); });

let seq = 0;

export function mountLens(body, { win, opts = {}, toast }) {
  const calm = () => settings.get('reduceMotion');
  const lowPower = () => document.body.classList.contains('low-power');
  const S = { tab: 'camera', want: false, starting: false, seen: true, frozen: false, zoom: 1, live: false, liveWait: 0, free: null, gone: false, touched: Date.now(), error: '', sent: 0 };
  let shots = []; // { id, url, on: picked, sent }

  // ---------------------------------------------------------------- the page
  const video = h('video', { muted: true, playsinline: true });
  video.muted = true;
  const still = h('div', { class: 'ln-still', hidden: true }), flash = h('div', { class: 'ln-flash' }), count = h('button', { type: 'button', class: 'ln-count', hidden: true, title: 'Cancel' });
  const badge = h('div', { class: 'ln-badge', role: 'status' }, h('i'), h('span')), liveBadge = h('div', { class: 'ln-badge live', hidden: true, role: 'status' }, h('i'), h('span'));
  const veil = h('div', { class: 'ln-off' });
  const frame = h('div', { class: 'ln-frame' }, h('div', { class: 'ln-view' }, video, still), flash, badge, liveBadge, count);
  const tool = (icon, label, title, onclick, extra = {}) => h('button', { type: 'button', class: 'btn ln-tool', title, onclick, ...extra }, label);
  const capture = h('button', { type: 'button', class: 'ln-shutter', title: 'Capture (Space, or ⌃⌥C while typing)', 'aria-label': 'Capture', 'data-hand': 'ok', onclick: () => shoot() }, h('i'));
  const timer = tool('', '3 s', 'Capture after a 3-second countdown (T)', () => countdown(), { 'data-hand': 'ok' });
  const freezeB = tool('', 'Freeze', 'Hold the picture still (F)', () => freeze(!S.frozen));
  const mirrorB = tool('', 'Mirror', 'Mirror the preview (M). Pictures are never mirrored, so writing stays readable.', () => { settings.set({ lensMirror: !settings.get('lensMirror') }); draw(); });
  const freeB = tool('', 'Hands-free ▾', 'Capture when you hold still or give a thumbs-up, worked out on this Mac', (e) => freeMenu(e));
  const zoom = h('input', { type: 'range', class: 'ln-zoom', min: 1, max: 4, step: 0.05, value: 1, title: 'Zoom', 'aria-label': 'Zoom', oninput: () => { S.zoom = +zoom.value; draw(); } });
  const zoomText = h('small', { class: 'ln-zoomtext' });
  const picker = h('select', { class: 'field ln-cam', title: 'Camera', 'aria-label': 'Camera', onchange: () => { settings.set({ lensCamera: picker.value }); on(); } });
  const power = h('button', { type: 'button', class: 'btn', onclick: () => (S.want ? off('') : on()) });
  const liveT = h('button', { type: 'button', class: 'toggle', role: 'switch', 'aria-label': 'Live view', onclick: () => setLive(!S.live) });
  const liveText = h('span');
  const strip = h('div', { class: 'ln-shots scroll' }), actions = h('div', { class: 'ln-row ln-acts' });
  const camPane = h('div', { class: 'ln-pane ln-campane' },
    h('div', { class: 'ln-camtop' }, picker, h('span', { class: 'ln-gap' }), power),
    h('div', { class: 'ln-stage' }, frame, veil),
    h('div', { class: 'ln-controls' }, h('div', { class: 'ln-row' }, freezeB, mirrorB, freeB), capture, h('div', { class: 'ln-row end' }, zoom, zoomText, timer)),
    strip, actions,
    h('div', { class: 'ln-live' }, liveT, liveText));
  const wardPane = h('div', { class: 'ln-pane', hidden: true });
  const pill = h('div', { class: 'seg-pill' });
  const tabB = [['camera', 'Camera'], ['wardrobe', 'Wardrobe']].map(([v, label]) => h('button', { type: 'button', role: 'tab', 'data-v': v, onclick: () => setTab(v) }, label));
  const root = h('div', { class: 'lens', tabindex: '-1' },
    h('div', { class: 'ln-left' }, h('div', { class: 'ln-tabs' }, h('div', { class: 'seg', role: 'tablist' }, pill, tabB)), camPane, wardPane),
    h('div', { class: 'ln-right' }));
  body.appendChild(root);

  const cam = new Camera(video, { lowPower, onLost: (why) => { S.want = false; S.error = TROUBLE[why]; ended(); } });
  const chat = mountChat(root.querySelector('.ln-right'), { onBusy: () => title(), shots: { selected: () => shots.filter((s) => s.on).length, take: takePicked } });
  const wardrobe = mountWardrobe(wardPane, { dialogs: root, toast, askChat: (text) => chat.ask(text, { pictures: false }), toCamera: () => { setTab('camera'); if (!cam.on && !S.starting) on(); toast('Hold it up, capture it, then press Save to wardrobe.', 'Lens', 3500); } });
  const newB = btn(win.actions, ICONS.plus, 'New chat', () => chat.newChat());

  // ---------------------------------------------------------------- the camera, on only while it can be seen
  // seen: the panel is on screen, on the camera tab, and Orbit isn't hidden
  const visible = () => S.seen && S.tab === 'camera' && !document.hidden && !S.gone;
  async function on() {
    if (!visible()) return;
    S.want = true; S.error = ''; S.denied = false; S.starting = true; S.touched = Date.now();
    freeze(false); draw();
    const turn = (S.turn = (S.turn || 0) + 1);
    try {
      const ok = await cam.start(settings.get('lensCamera'));
      if (turn !== S.turn || S.gone) return;
      S.starting = false;
      if (!ok) return draw();
      listCameras();
      look();
      if (S.free) watchHands();
    } catch (e) {
      if (turn !== S.turn || S.gone) return;
      S.starting = false; S.want = false; S.error = e.message; S.denied = e.why === 'denied';
      sound('error');
    }
    draw();
  }
  // everything that used the camera ends with it
  function ended() {
    S.starting = false; S.turn = (S.turn || 0) + 1;
    stopCount(); setLive(false); stopHands(); clearInterval(S.lookT); freeze(false);
    draw();
  }
  function off(note) { S.want = false; S.error = note; S.denied = false; cam.stop(); ended(); }
  // hidden for a moment (minimised, or on the wardrobe): off, and on again when it is back
  function seenChanged() {
    if (visible()) { if (S.want && !cam.on && !S.starting) on(); return; }
    if (cam.on || S.starting) { cam.stop(); ended(); }
  }
  const seer = new IntersectionObserver((es) => { S.seen = es[es.length - 1].isIntersecting; seenChanged(); });
  seer.observe(root);
  const hidden = () => {
    if (document.hidden && (cam.on || S.starting)) off('The camera went off because Orbit was hidden.'); // back only when asked
  };
  document.addEventListener('visibilitychange', hidden);
  const minute = setInterval(() => {
    if (!cam.on) return;
    if (Date.now() - S.touched > IDLE && !S.live) off('The camera went off after ten quiet minutes.');
    else if (!front.is && Date.now() - Math.max(front.since, S.touched) > BEHIND) off('The camera went off because Orbit was behind another app.');
  }, 5000);
  const touch = () => { S.touched = Date.now(); };
  ['pointerdown', 'keydown', 'wheel'].forEach((t) => root.addEventListener(t, touch, { passive: true, capture: true }));

  async function listCameras() {
    const list = await cameras();
    if (S.gone) return;
    const using = cam.deviceId || settings.get('lensCamera');
    picker.replaceChildren(...(list.length ? list : [{ id: '', name: 'Camera' }]).map((c) => h('option', { value: c.id }, c.name)));
    if (list.some((c) => c.id === using)) picker.value = using;
  }
  navigator.mediaDevices?.addEventListener?.('devicechange', listCameras); // an iPhone came near, or went

  // ---------------------------------------------------------------- pictures
  function freeze(f) {
    if (f && !cam.on) return;
    S.frozen = !!f && !!(S.hold = cam.grab(1));
    if (S.frozen) still.replaceChildren(S.hold); else { S.hold = null; still.replaceChildren(); }
    still.hidden = !S.frozen;
    draw();
  }
  function crop() { // what the preview shows now, frozen or not
    if (!S.frozen) return cam.grab(S.zoom);
    const c = S.hold, w = Math.round(c.width / S.zoom), k = Math.round(c.height / S.zoom);
    const out = Object.assign(document.createElement('canvas'), { width: w, height: k });
    out.getContext('2d').drawImage(c, (c.width - w) / 2, (c.height - k) / 2, w, k, 0, 0, w, k);
    return out;
  }
  function blink() {
    sound('shutter');
    flash.getAnimations().forEach((a) => a.cancel());
    flash.animate([{ opacity: calm() ? 0.55 : 0.95 }, { opacity: 0 }], { duration: calm() ? 250 : 480, easing: 'ease-out' });
  }
  // by: 'you' picks the new picture for the next message; 'claude' has been given it already
  function shoot(by = 'you') {
    stopCount();
    const c = cam.on && crop();
    if (!c) { if (by === 'you' && !S.starting) on(); return null; }
    blink();
    const shot = { id: ++seq, url: toJpeg(c), on: by === 'you', sent: by === 'claude' };
    if (by === 'you') { shots.forEach((s) => { if (s.sent) s.on = false; }); if (shots.filter((s) => s.on).length >= SEND) shots.find((s) => s.on).on = false; }
    shots.push(shot);
    while (shots.length > KEEP) shots.splice(Math.max(0, shots.findIndex((s) => !s.on)), 1);
    draw();
    return shot;
  }
  function countdown(then = () => shoot()) {
    if (!cam.on) return on();
    if (S.count) return stopCount();
    let n = COUNT;
    const step = () => {
      if (n === 0) { stopCount(); then(); return; }
      count.hidden = false; count.textContent = String(n--);
      count.getAnimations().forEach((a) => a.cancel());
      if (!calm()) count.animate([{ transform: 'scale(1.35)', opacity: 0 }, { transform: 'none', opacity: 1, offset: 0.25 }, { opacity: 0.7 }], { duration: 950 });
      sound('tick');
    };
    S.count = setInterval(step, 1000); step();
  }
  function stopCount() { clearInterval(S.count); S.count = null; count.hidden = true; }
  count.onclick = stopCount;

  const attach = async (shot, name = 'lens') => {
    const r = await bridge.attachAdd({ name: `${name}-${new Date().toTimeString().slice(0, 8).replace(/:/g, '.')}-${shot.id}.jpg`, data: toBytes(shot.url) });
    if (!r?.ok) throw new Error(r?.error || 'the picture could not be saved');
    return r;
  };
  async function takePicked() {
    // all saved at once, not one after another; if any fails, the ones that were saved are taken away again
    const list = shots.filter((s) => s.on);
    const got = await Promise.allSettled(list.map((s) => attach(s)));
    const out = got.filter((g) => g.status === 'fulfilled').map((g) => g.value), bad = got.find((g) => g.status === 'rejected');
    if (bad) { out.forEach((f) => bridge.attachRemove?.(f.id)); throw bad.reason; }
    list.forEach((s) => { s.on = false; s.sent = true; });
    draw();
    return out;
  }
  // a module agent's chat, with the page: its own rules (CLAUDE.md) decide how it helps
  function tutorMenu(e) {
    const agents = agentsWithChats(), r = e.currentTarget.getBoundingClientRect();
    if (!agents.length) return toast('Add a module as an agent first (Agents, or ask Claude).', 'Lens', 4000);
    showMenu(r.left, r.top - 10, agents.map((a) => ({ label: a.name, hint: a.dept, run: () => toTutor(a.name) })));
  }
  async function toTutor(name) {
    const c = agentChat(name);
    if (c.busy || c.remote) return toast(`${name} is in the middle of a reply. Try again when it has finished.`, 'Lens', 4000);
    const typed = chat.text();
    try {
      const files = await takePicked();
      if (!files.length) return;
      askAgent(name, typed || 'Here is a photo of my handwritten work. Please check it by your usual rules: hints first, and hints only if it is graded coursework.', files);
      if (typed) chat.clearText();
      document.dispatchEvent(new CustomEvent('orbit:agent-chat', { detail: name }));
    } catch (e) { toast(`Not sent: ${e.message}`, 'Lens', 6000); }
  }
  async function flatten(shot) {
    const url = await straightenDialog(root, shot.url).catch((e) => { toast(`That didn’t work: ${e.message}`, 'Lens', 5000); return null; });
    if (!url || !shots.includes(shot)) return;
    shot.url = url; shot.sent = false; draw();
  }
  async function keep(shot) { // into the wardrobe
    try { const it = await addPiece(root, await attach(shot, 'clothes'), { toast }); if (it) { shot.on = false; draw(); } } catch (e) { toast(e.message, 'Wardrobe', 6000); }
  }

  // ---------------------------------------------------------------- hands-free: small pictures compared, and hands found, on this Mac
  const free = new HandsFree();
  const hands = new HandTracker({
    maxRate: 8, lowPower,
    onHands: ({ aspect, hands: list }) => {
      if (!S.free || S.frozen || S.count) return;
      const sure = list.filter((x) => (x.score ?? 1) >= 0.5);
      const hit = free.hand(performance.now(), { seen: sure.length > 0, thumb: S.free.thumb && sure.some((x) => thumbUp(x.landmarks, aspect)) });
      if (hit) handsHit();
    },
    onLost: () => { S.free = null; free.reset(); toast('Hand tracking stopped, so hands-free is off.', 'Lens', 5000); draw(); },
  });
  function handsHit() {
    touch();
    countdown(() => { const s = shoot(); if (s && S.free?.send && !agentWorking()) chat.ask(); }); // mid-reply it waits, picked, for Send
  }
  async function watchHands() {
    free.reset(); draw();
    if (!cam.on || hands.on) return;
    try { await hands.start({ video }); } catch (e) {
      console.warn('[orbit] lens hands-free:', e.message);
      S.free = null;
      toast('The hand model couldn’t load. It is fetched when Orbit rebuilds; to fetch it now, run "npm run vendor" in the Orbit folder.', 'Lens', 9000);
    }
    draw();
  }
  function stopHands() { if (hands.on) hands.stop(); free.reset(); }
  function setFree(f) { S.free = f && (f.still || f.thumb) ? f : null; if (S.free) watchHands(); else stopHands(); draw(); }
  function freeMenu(e) {
    const r = e.currentTarget.getBoundingClientRect(), f = S.free || {}, tick = (v) => (v ? '✓' : '');
    showMenu(r.left, Math.max(8, r.top - 190), [
      { label: 'When I hold still', hint: tick(f.still), run: () => setFree({ ...f, still: !f.still }) },
      { label: 'On a thumbs-up', hint: tick(f.thumb), run: () => setFree({ ...f, thumb: !f.thumb }) },
      'sep',
      { label: 'Also send each one to Claude', hint: tick(f.send), run: () => setFree({ ...(f.still || f.thumb ? f : { thumb: true }), send: !f.send }) },
      'sep',
      { label: 'Off', run: () => setFree(null) },
    ]);
  }
  // how much the preview moves, five times a second, from a 64 × 36 copy
  const tiny = Object.assign(document.createElement('canvas'), { width: 64, height: 36 }), tg = tiny.getContext('2d', { willReadFrequently: true });
  let before = null;
  function look() {
    clearInterval(S.lookT); before = null;
    S.lookT = setInterval(() => {
      if (!S.free?.still || S.frozen || S.count || !cam.on) { before = null; return; }
      tg.drawImage(video, 0, 0, 64, 36);
      const now = tg.getImageData(0, 0, 64, 36).data;
      const hit = before && free.motion(performance.now(), difference(before, now));
      before = now;
      if (hit) handsHit();
    }, 200);
  }

  // ---------------------------------------------------------------- live view: a picture a second to the voice conversation
  function setLive(v, note) {
    if (v === S.live) return;
    if (v && !cam.on) { toast('Turn the camera on first.', 'Lens', 2500); return; }
    if (v) {
      const s = liveEyes.state();
      if (s.why === 'huddle') return toast('Live view works in a one-to-one conversation: end the Huddle first.', 'Lens', 5000);
      if (s.why === 'elsewhere') return toast('The conversation is on your other screen. End it there, or open Lens on that screen.', 'Lens', 5000);
      if (s.why === 'none') liveEyes.start(); // the voice starts here, with its own microphone light
    }
    S.live = v; S.liveWait = Date.now(); S.liveFrom = Date.now(); S.sent = 0;
    clearInterval(S.liveT);
    if (v) { S.liveT = setInterval(sendLive, LIVE_EVERY); touch(); }
    if (note) toast(note, 'Lens', 5000);
    draw();
  }
  function sendLive() {
    const s = liveEyes.state();
    if (!cam.on || !visible()) return setLive(false);
    if (s.here && s.ready) S.liveWait = Date.now();
    if (!s.here && S.sent) return setLive(false, 'The conversation ended, so live view is off.');
    if (Date.now() - S.liveWait > 25000) return setLive(false, 'The voice conversation isn’t connected, so live view is off.');
    if (!s.here || !s.ready || s.paused || S.frozen) return drawLive();
    // idle: nothing said by either of you for a minute
    if (Math.min(s.quiet, Date.now() - S.liveFrom) > LIVE_QUIET) return setLive(false, 'Nobody has spoken for a minute, so live view is off.');
    if (lowPower() && (S.skip = !S.skip)) return; // every other second on battery
    const c = cam.grab(S.zoom, LIVE_SIDE);
    if (c && liveEyes.send(base64(toJpeg(c, 0.6)))) S.sent++;
    drawLive();
  }

  // ---------------------------------------------------------------- Claude's one look, when it was asked (src/lens-link.js)
  const handle = {
    async look() {
      if (!cam.on) throw new Error(S.tab === 'camera' ? 'The camera is off: ask the user to turn it on in Lens' : 'The wardrobe is showing, so the camera is off: ask the user to go to the Camera tab');
      const shot = shoot('claude');
      if (!shot) throw new Error('The camera gave no picture');
      const file = await attach(shot).catch(() => null); // its thumbnail in the chat
      return { data: base64(shot.url), file };
    },
  };
  setLensPanel(handle);

  // ---------------------------------------------------------------- drawing
  function title() { win.setSub([cam.on ? (S.live ? 'camera on, live' : 'camera on') : '', agentWorking() ? 'Claude is working…' : ''].filter(Boolean).join(' · ')); }
  function agentWorking() { return !!root.querySelector('.ln-right .cchat-spark.on'); }
  // every second while live, so only the words change: redrawing a button under the pointer would lose the click
  function drawLive() {
    const l = liveEyes.state();
    liveBadge.hidden = !S.live;
    liveBadge.lastChild.textContent = !l.here || !l.ready ? `LIVE · waiting for ${l.name}` : l.paused || S.frozen ? 'LIVE · paused' : `LIVE to ${l.name} · going to Google`;
    liveT.classList.toggle('on', S.live); liveT.setAttribute('aria-checked', String(S.live));
    liveText.replaceChildren(h('b', {}, S.live ? `${l.name} can see this` : `Live view: let ${l.name} watch while you talk`), h('small', {}, S.live ? `About a picture a second is going to Google’s Gemini (${S.sent} so far).` : 'Sends about a picture a second to Google’s Gemini and uses more of your allowance.'));
  }
  function draw() {
    if (S.gone) return;
    const ready = cam.on && !S.starting;
    if (video.videoWidth) frame.style.setProperty('--ar', video.videoWidth / video.videoHeight);
    frame.classList.toggle('on', ready);
    frame.classList.toggle('mirror', !!settings.get('lensMirror'));
    frame.classList.toggle('live', S.live);
    frame.style.setProperty('--zoom', S.zoom);
    badge.lastChild.textContent = S.frozen ? 'Camera on · frozen' : S.free ? `Camera on · hands-free${S.free.send ? ', sends to Claude' : ''}` : 'Camera on';
    drawLive();
    veil.hidden = ready;
    veil.replaceChildren(...(S.starting ? [h('div', { class: 'cchat-spark on' }), h('span', {}, 'Opening the camera…')] : [
      h('span', { html: ICONS.lens }), h('span', {}, S.error || 'The camera is off.'),
      h('button', { type: 'button', class: 'btn primary', onclick: on }, 'Turn on the camera'),
      S.denied ? h('button', { type: 'button', class: 'btn', onclick: () => bridge.handsCameraSettings?.() }, 'Open System Settings') : '']));
    power.textContent = S.want ? 'Turn off camera' : 'Turn on camera';
    [capture, timer, freezeB, freeB, zoom].forEach((b) => { b.disabled = !ready; });
    const press = (b, v) => { b.classList.toggle('on', !!v); b.setAttribute('aria-pressed', String(!!v)); };
    press(freezeB, S.frozen); press(mirrorB, settings.get('lensMirror')); press(freeB, S.free); press(timer, S.count);
    zoomText.textContent = `${S.zoom.toFixed(1)}×`;
    drawShots(); title(); chat.status();
  }
  function drawShots() {
    strip.hidden = !shots.length;
    const at = strip.scrollLeft;
    strip.replaceChildren(...shots.map((s) => h('div', { class: `ln-shot${s.on ? ' on' : ''}` },
      h('button', { type: 'button', 'aria-pressed': String(s.on), title: s.on ? 'Goes with your next message. Click to leave it out.' : 'Click to send it with your next message', onclick: () => pick(s) }, h('img', { src: s.url, alt: `Picture ${s.id}`, draggable: 'false' })),
      s.sent && !s.on ? h('small', {}, 'sent') : '',
      h('button', { type: 'button', class: 'att-x', title: 'Remove', 'aria-label': 'Remove this picture', onclick: () => { shots = shots.filter((x) => x !== s); draw(); } }, '×'))));
    strip.scrollLeft = at;
    const on = shots.filter((s) => s.on), one = on.length === 1 ? on[0] : null;
    actions.hidden = !shots.length;
    if (!shots.length) return;
    actions.replaceChildren(...(on.length ? [
      h('button', { type: 'button', class: 'btn primary', onclick: () => chat.ask() }, on.length > 1 ? `Compare ${on.length} with Claude` : 'Ask Claude'),
      one && h('button', { type: 'button', class: 'btn', onclick: () => flatten(one) }, 'Straighten'),
      one && h('button', { type: 'button', class: 'btn', onclick: () => keep(one) }, 'Save to wardrobe'),
      h('button', { type: 'button', class: 'btn', title: 'Pass it to a module agent’s chat, which follows its own rules', onclick: tutorMenu }, 'Send to tutor ▾'),
    ].filter(Boolean) : [h('small', {}, 'Click a picture to use it. Pick two or three to compare them.')]));
  }
  function pick(s) {
    if (!s.on && shots.filter((x) => x.on).length >= SEND) return toast(`Up to ${SEND} pictures at once.`, 'Lens', 2200);
    s.on = !s.on; draw();
  }
  function setTab(t) {
    if (S.tab === t) return;
    S.tab = t;
    camPane.hidden = t !== 'camera'; wardPane.hidden = t !== 'wardrobe';
    drawTabs(); seenChanged(); draw();
  }
  function drawTabs() {
    tabB.forEach((b) => { const v = b.dataset.v === S.tab; b.classList.toggle('on', v); b.setAttribute('aria-selected', String(v)); });
    const b = tabB.find((x) => x.dataset.v === S.tab);
    pill.style.left = `${b.offsetLeft}px`; pill.style.width = `${b.offsetWidth}px`;
  }

  // ---------------------------------------------------------------- keys
  function key(e) {
    if (S.gone || !win.el.classList.contains('focused') || !visible() || root.querySelector('.cr-veil:not(.out)')) return;
    if (e.ctrlKey && e.altKey && !e.metaKey && e.code === 'KeyC') { e.preventDefault(); if (!e.repeat) shoot(); return; }
    if (e.key === 'Escape' && S.count) { e.preventDefault(); stopCount(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || !root.contains(e.target) && e.target !== document.body || e.target.closest?.('input, textarea, select') || (e.key === ' ' && e.target.closest?.('button'))) return;
    const f = { ' ': () => shoot(), t: () => countdown(), f: () => freeze(!S.frozen), m: () => mirrorB.click() }[e.key.toLowerCase()];
    if (f) { e.preventDefault(); f(); }
  }
  addEventListener('keydown', key);
  frame.addEventListener('wheel', (e) => { // a pinch on the trackpad arrives as ctrl + wheel
    if (!cam.on || !e.ctrlKey) return;
    e.preventDefault();
    S.zoom = Math.max(1, Math.min(4, S.zoom * Math.exp(-e.deltaY / 120))); zoom.value = S.zoom; draw();
  }, { passive: false });
  camPane.addEventListener('pointerdown', (e) => { if (!e.target.closest('button, input, select')) root.focus({ preventScroll: true }); }); // so Space works after a click here
  addEventListener('beforeunload', stopAll);

  function stopAll() { S.want = false; cam.stop(); hands.stop(); clearInterval(S.liveT); clearInterval(S.lookT); stopCount(); }

  draw();
  requestAnimationFrame(drawTabs);
  listCameras();
  if (opts.tab === 'wardrobe') { setTab('wardrobe'); if (opts.item || opts.ids) wardrobe.show(opts); }
  else if (!opts.restoring) on(); // opened by hand: the camera comes on. Back after a restart: it waits to be asked

  return {
    onFocus: () => { if (S.tab === 'camera') root.focus({ preventScroll: true }); else wardrobe.focus(); },
    onOpenAgain: (o) => { if (o?.tab) setTab(o.tab); if (o?.item || o?.ids) wardrobe.show(o); },
    getState: () => ({ tab: S.tab, chat: chat.getState() }),
    setState: (s) => { if (s?.tab) setTab(s.tab); if (s?.chat) chat.setState(s.chat); },
    unmount() {
      if (S.gone) return;
      S.live = false;
      stopAll();
      S.gone = true;
      dropLensPanel(handle);
      seer.disconnect(); clearInterval(minute);
      document.removeEventListener('visibilitychange', hidden);
      removeEventListener('keydown', key); removeEventListener('beforeunload', stopAll);
      navigator.mediaDevices?.removeEventListener?.('devicechange', listCameras);
      chat.unmount(); wardrobe.unmount(); newB.remove();
      shots = [];
    },
  };
}
