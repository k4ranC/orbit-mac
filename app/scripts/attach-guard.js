// PreToolUse hook for chats and attachments (see attachments.js). Anything unexpected exits non-zero, which blocks
// the call.
//   attach-guard.js <folder>...                  Claude panel: Read is allowed only inside these folders
//   attach-guard.js --others <store> <folder>... agent chats: Read, Grep and Glob are blocked in the attachment store
//                                                outside these folders; anything else gets no decision from here
const fs = require('fs');
const path = require('path');
const os = require('os');

const argv = process.argv.slice(2);
const store = argv[0] === '--others' ? argv[1] : null;
const folders = store ? argv.slice(2) : argv;

// symlinks, ".." and letter case resolved, also for a path whose end doesn't exist
function real(p) {
  try { return fs.realpathSync.native(p); } catch {}
  const up = path.dirname(p);
  return up === p ? p : path.join(real(up), path.basename(p));
}
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const within = (file, dir) => file.toLowerCase().startsWith((dir.endsWith(path.sep) ? dir : dir + path.sep).toLowerCase());

function decide(permissionDecision, permissionDecisionReason) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason } }));
}

let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  if (!store) {
    let ok = false;
    try {
      const { tool_input: args, cwd } = JSON.parse(input);
      const file = fs.realpathSync(path.resolve(cwd || '/', args.file_path)); // symlinks and ".." resolved
      ok = folders.some((d) => file.startsWith(fs.realpathSync(d) + path.sep));
    } catch {}
    return decide(ok ? 'allow' : 'deny', ok ? 'An attached file' : 'Only the files attached to this chat can be read.');
  }
  // a crash from here on exits non-zero, so the call is blocked
  const { tool_name: tool, tool_input: args, cwd } = JSON.parse(input);
  const at = (base, p) => real(path.resolve(base, String(p).replace(/^~(?=$|\/)/, os.homedir())));
  const base = at(cwd || '/', args.file_path || args.path || '.');
  const targets = [base];
  // a Glob pattern can lead elsewhere by itself: its fixed leading part counts too
  if (tool === 'Glob' && args.pattern) targets.push(at(base, String(args.pattern).split(/[*?[{]/)[0] || '.'));
  const root = real(store), own = folders.map(real);
  for (const t of targets) {
    if (own.some((d) => same(t, d) || within(t, d))) continue;
    if (same(t, root) || within(t, root)) return decide('deny', 'That is another chat’s attachment.');
    // a search from above the store would go through every chat's attachments
    if (tool !== 'Read' && within(root, t)) return decide('deny', 'This search would include other chats’ attachments. Search a more specific folder.');
  }
});
