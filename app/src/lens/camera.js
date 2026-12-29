// Lens's camera: opened for the preview, closed the moment it isn't shown. Pictures are made only by grab(), and stay in
// this window until something is done with them.
import { bridge } from '../bridge.js';
import { zoomRect, fit } from './vision.js';

export const TROUBLE = {
  denied: 'macOS isn’t letting Orbit use the camera. Turn on Orbit in System Settings → Privacy & Security → Camera, then try again.',
  none: 'No camera was found. To use an iPhone, keep it near this Mac, locked, with Wi-Fi and Bluetooth on.',
  busy: 'The camera couldn’t be opened. Another app may be using it.',
  unplugged: 'The camera was disconnected.',
  blank: 'The camera opened but sent no picture. Try again, or pick another camera.',
  other: 'The camera couldn’t be opened.',
};
const WHY = { NotAllowedError: 'denied', SecurityError: 'denied', NotFoundError: 'none', OverconstrainedError: 'none', NotReadableError: 'busy', AbortError: 'busy' };
const SHOT_SIDE = 2000; // the longest side of a picture that is kept: enough to read handwriting

export class Camera {
  // onLost(why): it stopped by itself. lowPower(): on battery with the battery saver on
  constructor(video, { onLost, lowPower = () => false }) { Object.assign(this, { video, onLost, lowPower }); this.gen = 0; this.stream = null; }
  get on() { return !!this.stream; }

  // true once a picture is showing; false if it was closed meanwhile. Throws an Error with .why
  async start(deviceId = '') {
    this.stop();
    const gen = this.gen;
    const fail = (why) => Object.assign(new Error(TROUBLE[why] || TROUBLE.other), { why });
    if (!navigator.mediaDevices?.getUserMedia) throw fail('other');
    const allowed = await bridge.handsCamera?.(); // macOS asks here, the first time
    if (gen !== this.gen) return false;
    if (allowed && !allowed.ok) throw fail('denied');
    const rate = this.lowPower() ? 15 : 24;
    const want = { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: rate, max: 30 } };
    const open = (video) => navigator.mediaDevices.getUserMedia({ audio: false, video });
    let stream;
    try {
      stream = await open(deviceId ? { ...want, deviceId: { exact: deviceId } } : want)
        .catch((e) => { if (deviceId && /NotFound|Overconstrained/.test(e.name)) return open(want); throw e; }); // the picked one isn't here now
    } catch (e) {
      if (gen !== this.gen) return false;
      console.warn('[orbit] lens camera:', e.name, e.message);
      throw fail(WHY[e.name] || 'other');
    }
    if (gen !== this.gen) { stream.getTracks().forEach((t) => t.stop()); return false; } // hidden or closed while it opened
    this.stream = stream;
    const track = stream.getVideoTracks()[0];
    track.onended = () => { if (gen === this.gen) { this.stop(); this.onLost('unplugged'); } };
    this.video.srcObject = stream;
    this.video.play().catch(() => {});
    for (let i = 0; i < 80 && gen === this.gen && !(this.video.videoWidth && this.video.readyState >= 2); i++) await new Promise((r) => setTimeout(r, 100));
    if (gen !== this.gen) return false;
    if (!this.video.videoWidth) { this.stop(); throw fail('blank'); }
    return true;
  }
  stop() { // the Mac's camera light goes off here
    this.gen++;
    this.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    this.stream = null;
    this.video.srcObject = null;
  }
  // the one in use, as the picker lists it
  get deviceId() { return this.stream?.getVideoTracks()[0]?.getSettings?.().deviceId || ''; }

  // a canvas with what is in the preview now (never mirrored, so writing reads the right way round)
  grab(zoom = 1, side = SHOT_SIDE) {
    const v = this.video;
    if (!this.on || !v.videoWidth) return null;
    const r = zoomRect(v.videoWidth, v.videoHeight, zoom), s = fit(r.w, r.h, side);
    const c = Object.assign(document.createElement('canvas'), { width: s.w, height: s.h });
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(v, r.x, r.y, r.w, r.h, 0, 0, s.w, s.h);
    return c;
  }
}

export async function cameras() {
  const all = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) || [];
  return all.filter((d) => d.kind === 'videoinput').map((d, i) => ({ id: d.deviceId, name: String(d.label || `Camera ${i + 1}`).replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/i, '') }));
}

export const toJpeg = (canvas, quality = 0.88) => canvas.toDataURL('image/jpeg', quality);
export const base64 = (url) => url.slice(url.indexOf(',') + 1);
export function toBytes(url) {
  const s = atob(base64(url)), u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8.buffer;
}
export async function toCanvas(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
  c.getContext('2d').drawImage(img, 0, 0);
  return c;
}
