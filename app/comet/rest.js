// When Comet fades out of the way: at once when macOS says the pointer is hidden (a video playing), and otherwise after
// a few seconds without the mouse moving, since not every app's hiding is reported. Never while it has something to do
// or show. No Electron, so tests/comet-rest.test.mjs can cover it. Its one timer runs only while a fade is coming.
const STILL = 5000; // ms without movement, while idle
const NUDGE = 2;    // points: less than this is a knock of the desk, not a move

// busy(): there is something on show or under way. set(true): fade out; set(false): come back
function create({ busy, set, still = STILL, now = Date.now, later = setTimeout, clear = clearTimeout }) {
  let hidden = false, gone = false, moved = now(), at = null, was = false, timer = null;
  function show(yes) { if (hidden === !yes) return; hidden = !yes; set(hidden); }
  function stopTimer() { if (timer != null) clear(timer); timer = null; }
  function update() {
    const b = !!busy();
    if (was && !b) moved = now(); // just finished: the few seconds start again
    was = b;
    if (b || gone) { stopTimer(); return show(b); }
    const left = still - (now() - moved);
    if (left <= 0) { stopTimer(); return show(false); }
    show(true);
    // one already on its way looks again when it fires, so a moving mouse doesn't set a new one at every report
    timer ??= later(() => { timer = null; update(); }, left);
  }
  return {
    // the pointer is at p
    move(p) {
      if (at && Math.hypot(p.x - at.x, p.y - at.y) < NUDGE) return;
      const first = !at;
      at = { x: p.x, y: p.y };
      if (first) return; // only where it is, not that it moved
      moved = now(); gone = false;
      update();
    },
    // macOS hid the pointer, or showed it again
    cursor(isHidden) { gone = !!isHidden; if (!gone) moved = now(); update(); },
    // the key was pressed, or Comet has just started: here it is, whatever was said before
    wake() { gone = false; moved = now(); update(); },
    update, // something Comet shows or does has changed
    stop() { stopTimer(); hidden = false; gone = false; was = false; at = null; },
    hidden: () => hidden,
  };
}

module.exports = { create, STILL };
