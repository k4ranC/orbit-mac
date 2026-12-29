// Freeze (⌃⌥F, freeze.js in the main process stops the AIs): this side shows it on every screen, and closes this
// window's cameras and microphones. Every one Orbit opens goes through here, so none can be missed or opened while frozen.
import { bridge } from './bridge.js';
import { ICONS } from './icons.js';
import { sound } from './sounds.js';

let frozen = false, say = () => {};
const tracks = new Set(); // the camera and microphone tracks this window has open
export const isFrozen = () => frozen;
export const toggleFreeze = () => bridge.freezeSet?.(!frozen);
export const refuse = () => say('Orbit is frozen. Press ⌃⌥F to thaw it first.', 'Frozen', 4000);

const devices = navigator.mediaDevices, getMedia = devices?.getUserMedia?.bind(devices);
if (getMedia) devices.getUserMedia = async (want) => {
  if (frozen) { refuse(); throw new DOMException('Orbit is frozen', 'AbortError'); }
  const stream = await getMedia(want);
  if (frozen) { stream.getTracks().forEach((t) => t.stop()); refuse(); throw new DOMException('Orbit is frozen', 'AbortError'); } // frozen while it opened
  for (const t of tracks) if (t.readyState === 'ended') tracks.delete(t);
  stream.getTracks().forEach((t) => tracks.add(t));
  return stream;
};
function closeAll() {
  for (const t of tracks) {
    if (t.readyState === 'ended') continue;
    t.stop();
    t.dispatchEvent(new Event('ended')); // stop() doesn't say so itself: whoever opened it tidies up as if it was unplugged
  }
  tracks.clear();
}

function show(s, quiet) {
  const was = frozen;
  frozen = !!s?.on;
  if (frozen) closeAll();
  document.body.classList.toggle('frozen', frozen);
  const chip = document.getElementById('freezeChip');
  if (chip) {
    chip.setAttribute('aria-pressed', frozen);
    chip.querySelector('.chip-label').textContent = frozen ? 'Frozen · thaw' : '';
    chip.title = frozen ? 'Every AI in Orbit is stopped, and its cameras and microphones are off. Click or ⌃⌥F to thaw.' : 'Freeze: stop every AI, camera and microphone in Orbit at once. Click or ⌃⌥F.';
  }
  if (quiet || was === frozen) return;
  sound(frozen ? 'close' : 'open');
  say(frozen ? 'Every AI is stopped, and Orbit’s cameras and microphones are off. Reminders and alarms still work.' : 'Thawed. What was stopped stays stopped until you ask again.', frozen ? 'Frozen' : 'Orbit', 5000);
}
export function initFreeze({ toast }) {
  say = toast;
  const chip = document.getElementById('freezeChip');
  if (chip) { chip.querySelector('[data-icon]').innerHTML = ICONS.freeze; chip.onclick = toggleFreeze; }
  show({ on: false }, true);
  bridge.onFreeze?.((s) => show(s));
  bridge.freezeState?.().then((s) => show(s, true)).catch(() => {});
}
