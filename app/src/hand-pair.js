// Looking for two hands costs much more than following one: while the second is missing, the model searches the whole
// picture for it on every look. So one hand is followed by a model that knows only one, and the model for two has a look
// now and then; once it sees both, it takes over until one has gone. Pure logic (tests/hand-remote.test.mjs).
const EVERY = 400; // ms between looks for a second hand
const KEEP = 600;  // ms: a second hand gone for less than this may be back

// one, both: (image, t) → hands, a model for one hand and a model for two
export function onePlusOne(one, both, { every = EVERY, keep = KEEP } = {}) {
  let pair = false, seen = -1e9, asked = -1e9;
  return (image, t) => {
    if (pair) {
      const hands = both(image, t);
      if (hands.length > 1) seen = t; else if (t - seen > keep) pair = false;
      return hands;
    }
    const hands = one(image, t);
    if (!hands.length || t - asked < every) return hands;
    asked = t;
    const all = both(image, t);
    if (all.length < 2) return hands;
    pair = true; seen = t;
    return all;
  };
}
