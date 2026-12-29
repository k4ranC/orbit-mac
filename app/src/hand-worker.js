// Finds hands in camera frames, off the page's thread (src/hand-tracker.js starts it). A frame is looked at and
// closed at once: only the landmarks go back, nothing is kept.
//
// The camera's frames come straight here (`track`: a stream of them), so a look never waits for the page's own work and
// goes on when Orbit's window is covered, where a page's timers and drawing all but stop. Without that, the page sends
// pictures one at a time (`frame`).
import { makeDetector } from './hand-model.js';
import { HandFinder } from './hand-finder.js';
import { lookRate, cameraRate } from './hand-pace.js';

let detector = null, finder = null, reading = 0;
const pace = { cap: 60, paused: false };

async function read(stream) {
  const mine = ++reading, reader = stream.getReader();
  let last = 0, lastHand = performance.now(), ms = 0, stamp = 0, seen = 0;
  const gaps = [];
  try {
    for (;;) {
      const { value: frame, done } = await reader.read();
      if (done || mine !== reading) { frame?.close(); break; }
      const now = performance.now(), taken = frame.timestamp / 1000;
      if (seen && taken > seen) { gaps.push(taken - seen); if (gaps.length > 40) gaps.shift(); }
      seen = taken;
      // half a camera frame early is on time: waiting for the next would halve the rate
      if (pace.paused || now - last < 1000 / lookRate({ quiet: now - lastHand, ms, cap: pace.cap }) - 8) { frame.close(); continue; }
      last = now;
      const t = (stamp = Math.max(Math.round(frame.timestamp / 1000), stamp + 1)); // when it was taken, not when it got here
      const aspect = frame.displayWidth / frame.displayHeight;
      let hands = [], error = '';
      try { hands = await finder.look(frame, t); } catch (e) { error = String(e?.message || e); } finally { frame.close(); }
      const took = performance.now() - now;
      ms = ms ? ms * 0.9 + took * 0.1 : took;
      if (hands.length) lastHand = performance.now();
      self.postMessage({ type: 'hands', hands, t, aspect, ms: took, camera: cameraRate(gaps), error });
    }
  } catch (e) { if (mine === reading) self.postMessage({ type: 'cut', error: String(e?.message || e) }); }
}

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try { detector = await makeDetector(data.delegate, data); finder = new HandFinder(detector.detect); self.postMessage({ type: 'ready', delegate: detector.delegate }); }
    catch (e) { self.postMessage({ type: 'failed', error: String(e?.message || e) }); }
    return;
  }
  if (data.type === 'track') return void read(data.stream);
  if (data.type === 'pace') return void Object.assign(pace, data.pace);
  if (data.type !== 'frame') return;
  const t0 = performance.now();
  let hands = [], error = '';
  try { if (finder) hands = await finder.look(data.image, data.t); } catch (e) { error = String(e?.message || e); } finally { data.image.close(); }
  self.postMessage({ type: 'hands', hands, t: data.t, ms: performance.now() - t0, error });
};
