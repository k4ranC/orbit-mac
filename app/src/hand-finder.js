// Looks for hands in a camera picture (src/hand-worker.js, src/hand-tracker.js), near and further away. The model finds
// a hand only when it is big enough in the picture: about an arm's length from the Mac. So while there is none, every
// other look is at one part of the picture, enlarged. A hand found that way is followed in that part until it goes.
const HALF = 0.5;
export const PARTS = [[0.25, 0.25], [0, 0.35], [0.5, 0.35], [0.25, 0.45], [0, 0.1], [0.5, 0.1]].map(([x, y]) => ({ x, y }));
const KEEP = 400;   // ms: a hand gone from its part for less than this may be back
const EDGE = 0.12;  // this near the edge of its part, the part moves along with it

export class HandFinder {
  // detect(image, t) → hands (src/hand-model.js); crop(image, x, y, w, h) → a picture of that part, with close()
  constructor(detect, crop = (image, x, y, w, h) => createImageBitmap(image, x, y, w, h)) { Object.assign(this, { detect, crop, part: null, turn: 0, next: 0, seen: -1e9 }); }

  // → the hands, placed in the whole picture. now: ms, the same clock as t
  async look(image, t) {
    const W = image.displayWidth || image.width, H = image.displayHeight || image.height;
    let part = this.part;
    if (part && t - this.seen > KEEP) part = this.part = null;
    const looking = !part && t - this.seen > KEEP;
    if (looking && this.turn++ % 2) part = PARTS[this.next++ % PARTS.length];
    if (!part) {
      const hands = this.detect(image, t);
      if (hands.length) this.seen = t;
      return hands;
    }
    const small = await this.crop(image, Math.round(part.x * W), Math.round(part.y * H), Math.round(W * HALF), Math.round(H * HALF));
    let hands;
    try { hands = this.detect(small, t); } finally { small.close?.(); }
    if (!hands.length) return hands;
    this.seen = t; this.part = part;
    const out = hands.map((h) => ({ ...h, landmarks: h.landmarks.map((p) => ({ x: part.x + p.x * HALF, y: part.y + p.y * HALF, z: (p.z || 0) * HALF })) }));
    const at = hands[0].landmarks[9];
    if (Math.min(at.x, 1 - at.x, at.y, 1 - at.y) < EDGE) {
      const to = (v) => Math.max(0, Math.min(1 - HALF, v - HALF / 2));
      this.part = { x: to(out[0].landmarks[9].x), y: to(out[0].landmarks[9].y) };
    }
    return out;
  }
}
