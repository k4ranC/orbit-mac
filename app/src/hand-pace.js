// How often the camera is looked at (src/hand-tracker.js, src/hand-worker.js).
// LOW_POWER is a whole camera frame rate: at 24, a camera giving 30 had every other picture skipped, and hands lagged
export const ACTIVE = 60, LOW_POWER = 30, WAITING = 12, WAIT_AFTER = 2000; // looks a second; ms with no hand before it slows
// quiet: ms since a hand was seen · ms: how long one look takes · cap: the most wanted
export function lookRate({ quiet, ms, cap = ACTIVE }) {
  if (quiet > WAIT_AFTER) return WAITING;
  return ms > 10 ? Math.min(cap, Math.max(15, 900 / ms)) : cap; // a look is mostly waiting for the graphics chip: a slow one is not a reason to look less
}
// how many pictures a second the camera itself gives: in a dim room a Mac's camera slows down to take in more light.
// gaps: ms between the frames that arrived; some were skipped, so the short gaps are the true ones
export function cameraRate(gaps) {
  if (gaps.length < 12) return 0;
  const short = gaps.slice().sort((a, b) => a - b)[Math.floor(gaps.length / 5)];
  return short > 0 ? Math.round(1000 / short) : 0;
}
