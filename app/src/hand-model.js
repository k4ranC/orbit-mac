// MediaPipe's Hand Landmarker, from the copy bundled in src/vendor/mediapipe (scripts/fetch-vendor.js; never a CDN).
// Used by the worker (src/hand-worker.js), or in the page itself if the worker can't start.
import { onePlusOne } from './hand-pair.js';

const VENDOR = new URL('./vendor/mediapipe/', import.meta.url).href;

// want: 'GPU' | 'CPU', tried first; the other is the way out if it can't start
// always2: the model for two hands on every look, as it was before src/hand-pair.js (scripts/hand-speed.js compares them)
export async function makeDetector(want = 'GPU', { always2 = false } = {}) {
  const { HandLandmarker } = await import(`${VENDOR}vision_bundle.mjs`);
  // The wasm loader is imported here rather than left to MediaPipe, which would add a <script> tag or use
  // importScripts: this way is the same in a module worker and in the page. It leaves a factory on the global that
  // MediaPipe picks up and then clears, so it is put back for the second attempt.
  const mod = await import(`${VENDOR}wasm/vision_wasm_module_internal.js`);
  const factory = self.ModuleFactory || mod.default;
  if (!factory) throw new Error('the hand model\'s wasm loader is not usable');
  const files = { wasmLoaderPath: '', wasmBinaryPath: `${VENDOR}wasm/vision_wasm_module_internal.wasm` };
  const make = (delegate, numHands) => {
    self.ModuleFactory = factory;
    return HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: `${VENDOR}hand_landmarker.task`, delegate },
      runningMode: 'VIDEO', numHands,
      minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.5,
    });
  };
  let two, one = null, delegate = want;
  try { two = await make(want, 2); } catch (e) { console.warn(`[orbit] hand model on the ${want}:`, e?.message || e); delegate = want === 'GPU' ? 'CPU' : 'GPU'; two = await make(delegate, 2); }
  if (!always2) try { one = await make(delegate, 1); } catch (e) { console.warn('[orbit] hand model for one hand:', e?.message || e); }
  // → [{ landmarks: [{x, y, z}…21], label: 'Left' | 'Right', score }]
  const looker = (lm) => (image, t) => {
    const r = lm.detectForVideo(image, t);
    const sides = r.handednesses || r.handedness || [];
    return (r.landmarks || []).map((pts, i) => ({
      landmarks: pts.map((p) => ({ x: p.x, y: p.y, z: p.z })),
      label: sides[i]?.[0]?.categoryName || '', score: sides[i]?.[0]?.score ?? 1,
    }));
  };
  return { delegate, detect: one ? onePlusOne(looker(one), looker(two)) : looker(two) };
}
