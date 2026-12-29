// Freeze (⌃⌥F): while it is on, no AI in Orbit starts or does anything. This file only holds the switch and the
// refusal; main.js setFrozen() stops what is running. Everything that starts an AI, or acts for one, asks here first:
// claude-runner.js, codex.js, comet/index.js, assist/lyra.js, assist/hands.js, assist/local-ai.js, assist/outbox.js,
// assist/replies.js and main.js (their tools and commands). Kept in a file, so a restart doesn't thaw it.
// Only the user's own key, menu, button or command switches it: no AI has a tool for it.
const fs = require('fs');

const WHY = 'Orbit is frozen, so nothing was done. Press ⌃⌥F to thaw it';
let file = null, state = { on: false, at: 0 };

function init(path) {
  file = path;
  if (!fs.existsSync(file)) return;
  // a file that can't be read counts as frozen: better to have to press the key than to run when told not to
  try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); state = { on: s.on !== false, at: +s.at || 0 }; } catch { state = { on: true, at: 0 }; }
}
function set(on) {
  state = { on: !!on, at: Date.now() }; // first, so it holds even if it can't be saved
  if (!file) return;
  fs.writeFileSync(file + '.tmp', JSON.stringify(state));
  fs.renameSync(file + '.tmp', file);
}
const on = () => state.on;
function guard() { if (state.on) throw new Error(WHY); }

module.exports = { init, set, on, guard, state: () => ({ ...state }), WHY };
