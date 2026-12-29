// Writes JSON so that a crash or a power cut leaves the old file or the new one, never half of it: written beside it,
// flushed to the disk, then renamed over it. For the mail queues (outbox.js, replies.js), which must not lose track of
// what was sent.
const fs = require('fs');
const path = require('path');

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`, fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value, null, 1)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

module.exports = { writeJson };
