// The camera and the hand model: start(), stop(), and onHands({ t, aspect, hands }) in between. Frames go from the
// camera to the model on this Mac and are dropped; none is saved, shown or sent anywhere.
// Speed (src/hand-pace.js): every frame the camera gives while a hand is up (fewer on battery or if the Mac can't keep
// up), 12 a second while waiting for one, none while paused. One frame is in flight at a time, so a slow Mac skips frames
// instead of queueing them.
// The frames go from the camera to the worker without passing through this page where the browser can do that; if not,
// this page takes them one at a time (look).
import { HandFinder } from './hand-finder.js';
import { ACTIVE, LOW_POWER, lookRate } from './hand-pace.js';

const WIDTH = 640; // what a frame is shrunk to when this page takes it

const WHY = {
  NotAllowedError: 'denied', SecurityError: 'denied', NotFoundError: 'none', OverconstrainedError: 'none',
  NotReadableError: 'busy', AbortError: 'busy',
};
export class CameraError extends Error { constructor(why, message) { super(message); this.why = why; } }

export class HandTracker {
  // lowPower(): on battery with the battery saver on. onLost(why): it stopped by itself ('unplugged' or 'model')
  // maxRate: never more looks a second than this
  // delegate: where the model runs, 'GPU' or 'CPU'; always2: see src/hand-model.js
  constructor({ onHands, onLost, lowPower = () => false, maxRate = ACTIVE, delegate, always2 = false }) {
    Object.assign(this, { onHands, onLost, lowPower, maxRate, delegate, always2 });
    this.gen = 0; this.worker = null; this.local = null; this.stream = null; this.video = null;
    this.paused = false; this.lastHand = 0; this.ms = 0; this.bad = 0;
  }
  get on() { return !!this.stream; }

  // video: a <video> already showing a camera (Lens's preview), which is only looked at: whoever opened it closes it
  async start({ video = null } = {}) {
    const gen = ++this.gen;
    let stream;
    if (video) {
      Object.assign(this, { stream: video.srcObject, video, borrowed: true });
      try { await this.model(); } catch (e) {
        if (gen !== this.gen) return false;
        this.stop();
        throw new CameraError('model', String(e?.message || e));
      }
      return this.begin(gen);
    }
    this.borrowed = false;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 960 }, height: { ideal: 720 }, frameRate: { ideal: ACTIVE, max: ACTIVE } } });
    } catch (e) { throw new CameraError(WHY[e.name] || 'other', e.message || e.name); }
    if (gen !== this.gen) { stream.getTracks().forEach((t) => t.stop()); return false; } // switched off meanwhile
    this.stream = stream;
    stream.getVideoTracks()[0].onended = () => { if (gen === this.gen) { this.stop(); this.onLost('unplugged'); } };
    try { await this.model(); } catch (e) {
      if (gen !== this.gen) return false; // stop() has closed the camera already
      this.stop();
      throw new CameraError('model', String(e?.message || e));
    }
    return this.begin(gen);
  }
  // this page's own look at the camera, for when the frames don't go straight to the worker
  async viewer() {
    if (this.video) return;
    const v = this.video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, srcObject: this.stream });
    await v.play().catch(() => {});
  }
  begin(gen) {
    if (gen !== this.gen) return false;
    this.busy = false; this.bad = 0; this.ms = 0; this.sent = 0; this.camera = 0; this.looks = 0; this.lastHand = performance.now(); this.direct = false; this.heard = 0;
    if (!this.straight(gen)) this.viewer().then(() => this.next(gen));
    return true;
  }
  // the camera's own frames into the worker
  straight(gen) {
    const track = this.stream?.getVideoTracks()[0];
    if (!this.worker || !track || typeof MediaStreamTrackProcessor !== 'function') return false;
    try {
      const { readable } = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 });
      this.worker.postMessage({ type: 'track', stream: readable }, [readable]);
    } catch (e) { console.warn('[orbit] hand tracking, frame by frame:', e.message); return false; }
    this.direct = true; this.heard = performance.now(); this.told = '';
    this.watch(gen);
    return true;
  }
  // keeps the worker's pace right, and notices a model that has hung
  watch(gen) {
    if (gen !== this.gen || !this.direct) return;
    const pace = { cap: Math.min(this.maxRate, this.lowPower() ? LOW_POWER : ACTIVE), paused: this.paused }, told = JSON.stringify(pace);
    if (told !== this.told) { this.told = told; this.worker.postMessage({ type: 'pace', pace }); this.heard = performance.now(); }
    if (this.paused || this.stream.getVideoTracks()[0]?.muted) this.heard = performance.now(); // (a muted camera gives no frames)
    if (performance.now() - this.heard > 10000) { this.stop(); this.onLost('model'); return; }
    this.timer = setTimeout(() => this.watch(gen), 500);
  }
  // the camera's light goes off here (unless the camera is someone else's)
  stop() {
    this.gen++;
    clearTimeout(this.timer);
    if (!this.borrowed) {
      this.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
      if (this.video) { this.video.pause(); this.video.srcObject = null; }
    }
    this.worker?.terminate(); // frees the model's memory too
    this.worker = null; this.stream = null; this.video = null; this.paused = false;
  }
  pause(on) { this.paused = on; if (this.direct) { clearTimeout(this.timer); this.watch(this.gen); } }

  // the model in a worker; if that can't start, here in the page (slower for the interface, but it works)
  async model() {
    if (this.local) return;
    const gen = this.gen;
    let w = null;
    try {
      w = new Worker(new URL('./hand-worker.js', import.meta.url), { type: 'module' });
      this.worker = w;
      await new Promise((ok, fail) => {
        const slow = setTimeout(() => fail(new Error('the hand model took too long to load')), 25000);
        const end = (f, v) => { clearTimeout(slow); f(v); };
        w.onerror = (e) => end(fail, new Error(e.message || 'the worker did not start'));
        w.onmessage = ({ data }) => (data.type === 'ready' ? end(ok) : end(fail, new Error(data.error || 'the hand model did not load')));
        w.postMessage({ type: 'init', delegate: this.delegate, always2: this.always2 });
      });
      w.onmessage = ({ data }) => {
        if (this.worker !== w) return;
        if (data.type === 'hands') this.got(data);
        else if (data.type === 'cut' && this.on) { console.warn('[orbit] hand tracking, frame by frame:', data.error); this.direct = false; clearTimeout(this.timer); const g = this.gen; this.viewer().then(() => this.next(g)); }
      };
      w.onerror = () => { if (this.worker === w) { this.stop(); this.onLost('model'); } };
    } catch (e) {
      w?.terminate(); // this one only: by now a later start() may have its own
      if (gen !== this.gen) return;
      this.worker = null;
      console.warn('[orbit] hand tracking worker:', e.message);
      const { makeDetector } = await import('./hand-model.js');
      this.local = new HandFinder((await makeDetector(this.delegate)).detect);
    }
  }

  rate() { return lookRate({ quiet: performance.now() - this.lastHand, ms: this.ms, cap: Math.min(this.maxRate, this.lowPower() ? LOW_POWER : ACTIVE) }); }
  next(gen) {
    if (gen !== this.gen) return;
    const wait = this.paused ? 250 : Math.max(4, 1000 / this.rate() - (performance.now() - this.sent));
    this.timer = setTimeout(() => this.look(gen), wait);
  }
  async look(gen) {
    if (gen !== this.gen) return;
    const now = performance.now(), v = this.video;
    if (!v) return;
    if (this.busy && now - this.sent > 10000) { this.stop(); this.onLost('model'); return; } // the model hangs
    if (!this.paused && !this.busy && v.readyState >= 2 && v.videoWidth) {
      this.sent = now; this.busy = true;
      this.aspect = v.videoWidth / v.videoHeight;
      try {
        const image = await createImageBitmap(v, { resizeWidth: WIDTH, resizeHeight: Math.round(WIDTH / this.aspect), resizeQuality: 'low' });
        if (gen !== this.gen) { image.close(); return; }
        const t = Math.max(Math.round(now), (this.stamp || 0) + 1); // MediaPipe wants ever later whole milliseconds
        this.stamp = t;
        if (this.worker) this.worker.postMessage({ type: 'frame', image, t }, [image]);
        else {
          const t0 = performance.now();
          let hands = [], error = '';
          try { hands = await this.local.look(image, t); } catch (e) { error = String(e?.message || e); } finally { image.close(); }
          this.got({ hands, t, ms: performance.now() - t0, error });
        }
      } catch { this.busy = false; } // no frame to take just now
    }
    this.next(gen);
  }
  // pictures a second from the camera (0: not known), looks a second, and how long a look takes
  get speed() { return { camera: this.camera, looks: this.looks > 0 ? Math.round(1000 / this.looks) : 0, ms: Math.round(this.ms) }; }
  got({ hands, t, ms, aspect, camera = 0, error }) {
    const gap = performance.now() - this.heard;
    this.busy = false; this.heard = performance.now(); this.camera = camera;
    if (hands.length && gap < 500) this.looks += (gap - this.looks) * (this.looks ? 0.05 : 1);
    if (aspect) this.aspect = aspect;
    if (!this.on) return;
    if (error) { if (++this.bad >= 20) { console.warn('[orbit] hand model:', error); this.stop(); this.onLost('model'); } return; }
    this.bad = 0;
    this.ms = this.ms ? this.ms * 0.9 + ms * 0.1 : ms;
    if (hands.length) this.lastHand = performance.now();
    if (!this.paused) this.onHands({ t, aspect: this.aspect, hands });
  }
}
