// Turns the clean copy into Orbit.app and its .dmg (on a Mac). Used by build.mjs, and published with the clean copy:
// the public repo's own workflow runs it there to make the installer.
//   node pack.mjs <folder of the clean copy> <folder for the .dmg>
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';

const HERE = import.meta.dirname, APP_ID = 'app.orbit.desktop';
const run = (cmd, a) => execFileSync(cmd, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64e6 });

// → the finished Orbit.app, for Apple Silicon and Intel
export async function buildApp({ work, dir, electronVersion, version }) {
  const { packager } = await import('@electron/packager');
  fs.mkdirSync(path.join(work, 'tmp'), { recursive: true });
  const [out] = await packager({
    dir, out: path.join(work, 'out'), tmpdir: path.join(work, 'tmp'), name: 'Orbit', platform: 'darwin', arch: 'universal', quiet: true, prune: false, electronVersion,
    appBundleId: APP_ID, helperBundleId: `${APP_ID}.helper`, appVersion: version, appCategoryType: 'public.app-category.productivity', icon: path.join(dir, 'build/icon.icns'),
    asar: { unpack: '**/{*.node,spawn-helper}' },
    osxUniversal: { x64ArchFiles: '**/node-pty/prebuilds/**' }, // both kinds are in both halves; node-pty picks its own
    usageDescription: {
      Camera: 'Orbit uses the camera only while Hand controls are on or the Lens panel is showing it. Pictures leave this Mac only when you send one, or while you have Live view on in Lens.',
      Microphone: 'Orbit listens while you talk to Lyra or Atlas, and while you hold the Comet key.',
      SpeechRecognition: 'Comet turns what you say while holding its key into text.',
    },
    extendInfo: { NSAppleEventsUsageDescription: 'Orbit works with Calendar, Reminders, Mail and other apps when you ask it to.' },
  });
  const app = path.join(out, 'Orbit.app');
  run('/usr/bin/xattr', ['-cr', app]);
  // ad hoc: no certificate, so nobody's name is on it. It must still be valid, or macOS calls the app damaged
  run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app]);
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  const archs = run('/usr/bin/lipo', ['-archs', path.join(app, 'Contents/MacOS/Orbit')]).trim();
  if (!/arm64/.test(archs) || !/x86_64/.test(archs)) throw new Error(`Orbit.app is only for ${archs}`);
  return app;
}
// check: given the Orbit.app inside the finished, opened .dmg
export function makeDmg({ work, app, guide, version, name = `Orbit-${version}.dmg`, check }) {
  const disk = path.join(work, 'disk'), dmg = path.join(work, name), mount = path.join(work, 'mounted');
  fs.mkdirSync(disk); fs.mkdirSync(mount);
  run('/bin/cp', ['-R', app, disk]);
  fs.symlinkSync('/Applications', path.join(disk, 'Applications'));
  fs.writeFileSync(path.join(disk, 'Read me first.txt'), guide);
  run('/usr/bin/hdiutil', ['create', '-volname', 'Orbit', '-srcfolder', disk, '-fs', 'HFS+', '-format', 'ULFO', '-ov', dmg]);
  // opened again, hidden from Finder, to check what the other person will get
  run('/usr/bin/hdiutil', ['attach', dmg, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount]);
  try {
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', path.join(mount, 'Orbit.app')]);
    check?.(path.join(mount, 'Orbit.app'));
  } finally { run('/usr/bin/hdiutil', ['detach', mount, '-force']); }
  return dmg;
}

if (process.argv[1]?.endsWith('/pack.mjs')) {
  const [dir, to] = process.argv.slice(2).map((p) => path.resolve(p));
  if (!to) { console.error('usage: pack.mjs <clean copy> <output folder>'); process.exit(2); }
  const { tryApp } = await import('./try.mjs');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-pack-'));
  try {
    const { version } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const app = await buildApp({ work, dir, version, electronVersion: createRequire(path.join(HERE, 'x.js'))('./package.json').dependencies.electron });
    const { problems, notes } = await tryApp(app);
    notes.forEach((n) => console.log(n));
    if (problems.length) throw new Error(`it did not start clean\n  ${problems.join('\n  ')}`);
    const dmg = makeDmg({ work, app, version, name: 'Orbit.dmg', guide: fs.readFileSync(path.join(HERE, 'Read me first.txt'), 'utf8') });
    fs.mkdirSync(to, { recursive: true });
    fs.copyFileSync(dmg, path.join(to, 'Orbit.dmg'));
    console.log(`Done: ${path.join(to, 'Orbit.dmg')} (${Math.round(fs.statSync(dmg).size / 1e6)} MB)`);
  } catch (e) { console.error(`Not made: ${e.message}${e.stderr ? `\n${String(e.stderr).slice(-1500)}` : ''}`); process.exitCode = 1; } finally { fs.rmSync(work, { recursive: true, force: true }); }
}
