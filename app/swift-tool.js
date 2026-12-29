// Builds one of Orbit's small Swift programs with Apple's own compiler, once for each version of its source, and keeps it
// in Orbit's data folder (<dir>/bin). Used by the on-device model and the wardrobe's photo clean-up. (Comet's helper has
// its own build, comet/helper.js: macOS ties its permissions to that program, and it carries an Info.plist.)
const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// runs a program; never rejects
const run = (cmd, args, timeout = 60000) => new Promise((resolve) => execFile(cmd, args, { timeout, maxBuffer: 4e6 }, (e, out, err) => resolve({ ok: !e, out: String(out || ''), err: String(err || e?.message || '') })));

const building = new Map(); // program -> the build under way, so two callers share it
// name: what the program is called; needs, failed: the words shown without the Command Line Tools, or when it won't build
// → the program's path
async function swiftTool({ name, source: file, dir, needs, failed }) {
  const source = fs.readFileSync(file, 'utf8');
  const folder = path.join(dir, 'bin');
  const bin = path.join(folder, `${name}-${crypto.createHash('sha256').update(process.arch + source).digest('hex').slice(0, 12)}`);
  if (fs.existsSync(bin)) return bin;
  if (!building.has(bin)) building.set(bin, build().finally(() => building.delete(bin)));
  return building.get(bin);

  async function build() {
    // (running swiftc without the tools would put Apple's install window on screen)
    if (!(await run('/usr/bin/xcode-select', ['-p'], 10000)).ok) throw new Error(needs);
    fs.mkdirSync(folder, { recursive: true });
    const src = path.join(folder, `${name}.swift`), tmp = `${bin}.new`;
    fs.writeFileSync(src, source); // the app's own copy is inside app.asar, where the compiler can't read it
    const r = await run('/usr/bin/xcrun', ['swiftc', '-parse-as-library', '-swift-version', '5', '-O', '-suppress-warnings', src, '-o', tmp], 300000);
    if (!r.ok || !fs.existsSync(tmp)) { fs.rmSync(tmp, { force: true }); throw new Error(`${failed}: ${r.err.split('\n').find((l) => /error:/.test(l)) || r.err.trim().slice(-200)}`); }
    fs.renameSync(tmp, bin);
    for (const f of fs.readdirSync(folder)) if (f.startsWith(`${name}-`) && path.join(folder, f) !== bin) fs.rmSync(path.join(folder, f), { force: true });
    return bin;
  }
}

module.exports = { run, swiftTool };
