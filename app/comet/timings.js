// Comet's and Dive's timings: one JSON line for each answer or step, the newest `keep` of them. Never what was asked,
// seen or answered.
const fs = require('fs');

module.exports = function addTiming(file, entry, keep) {
  let lines = [];
  try { lines = fs.readFileSync(file, 'utf8').trim().split('\n'); } catch {}
  try { fs.writeFileSync(file, [...lines.filter(Boolean).slice(1 - keep), JSON.stringify(entry)].join('\n') + '\n'); } catch {}
};
