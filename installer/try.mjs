// Starts a built Orbit.app as a new user would, with an empty home folder, and checks that it is clean:
//   node scripts/share/try.mjs <Orbit.app>
// It works on a throwaway copy, out of sight: no window, Dock icon, menu bar icon, shortcut or permission question, no
// internet, and no other program is run (try-harness.cjs). The Orbit in use, its data and the keychain aren't touched.
// Because of that it can't show: sign-ins, macOS permissions, Gatekeeper, or how it looks. Only this Mac's kind of
// processor is tried.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, spawn } from 'child_process';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Linux has no Orbit.app: the same check runs on Electron for Linux with the clean copy (publish.mjs, on GitHub), without the terminal.
function linuxCopy(work, code) {
  const root = path.join(work, 'Orbit'), res = path.join(root, 'resources');
  execFileSync('cp', ['-R', path.join(HERE, '../../node_modules/electron/dist'), root]);
  fs.renameSync(path.join(root, 'electron'), path.join(root, 'orbit')); // by any other name it counts as installed
  fs.rmSync(path.join(res, 'default_app.asar'), { force: true });
  fs.mkdirSync(path.join(res, 'real'));
  execFileSync('cp', ['-R', code, path.join(res, 'real/app')]);
  return { res, program: path.join(root, 'orbit'), extra: ['--no-sandbox', '--disable-gpu'], start: 'real/app' };
}
function macCopy(work, app) {
  const copy = path.join(work, 'Orbit.app'), res = path.join(copy, 'Contents/Resources');
  execFileSync('/bin/cp', ['-R', app, copy]);
  // the real code moves aside whole, and the harness starts it
  fs.mkdirSync(path.join(res, 'real'));
  for (const f of fs.readdirSync(res).filter((x) => /^app.*\.asar(\.unpacked)?$/.test(x))) fs.renameSync(path.join(res, f), path.join(res, 'real', f));
  return { copy, res, program: path.join(copy, 'Contents/MacOS/Orbit'), extra: [], start: 'real/app.asar' };
}

// app: an Orbit.app, or on Linux the folder of the clean copy. names: what must not turn up ([what, regex], as in scan.mjs)
// → { problems: [], notes: [] }
export async function tryApp(app, names = []) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-try-'));
  const problems = [], notes = [];
  try {
    const mac = process.platform === 'darwin', { copy, res, program, extra, start } = mac ? macCopy(work, app) : linuxCopy(work, app);
    const home = path.join(work, 'home'), data = path.join(home, 'data'), out = path.join(work, 'result.json');
    fs.mkdirSync(path.join(res, 'app'));
    fs.copyFileSync(path.join(HERE, 'try-harness.cjs'), path.join(res, 'app/main.cjs'));
    fs.writeFileSync(path.join(res, 'app/package.json'), JSON.stringify({ name: 'orbit', productName: 'Orbit', version: '0.0.0', main: 'main.cjs' }));
    if (mac) {
      const plist = path.join(copy, 'Contents/Info.plist');
      execFileSync('/usr/bin/plutil', ['-replace', 'LSUIElement', '-bool', 'YES', plist]); // no Dock icon, never in front
      execFileSync('/usr/bin/plutil', ['-replace', 'CFBundleIdentifier', '-string', 'app.orbit.desktop.try', plist]);
      execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', copy], { stdio: 'ignore' });
    }
    fs.mkdirSync(data, { recursive: true });

    const child = spawn(program, [...extra, `--user-data-dir=${data}`, '--use-mock-keychain', '--host-resolver-rules=MAP * ~NOTFOUND', '--mute-audio'], {
      cwd: home, stdio: ['ignore', 'pipe', 'pipe'],
      env: { HOME: home, CFFIXED_USER_HOME: home, TMPDIR: work, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_GB.UTF-8', ORBIT_TRY_OUT: out, ORBIT_TRY_START: start, ...Object.fromEntries(['DISPLAY', 'XAUTHORITY'].filter((k) => process.env[k]).map((k) => [k, process.env[k]])) },
    });
    let log = '';
    child.stdout.on('data', (d) => (log += d)); child.stderr.on('data', (d) => (log += d));
    const code = await new Promise((r) => {
      const t = setTimeout(() => { problems.push('it was still going after 90 seconds, so the test was stopped'); child.kill('SIGKILL'); }, 90000);
      child.on('error', (e) => { clearTimeout(t); r(e.message); });
      child.on('exit', (c, sig) => { clearTimeout(t); r(c ?? sig); });
    });
    if (!fs.existsSync(out)) { problems.push(`it ended (${code}) without a result: ${log.slice(-800)}`); return { problems, notes }; }

    const r = JSON.parse(fs.readFileSync(out, 'utf8')), { first, accounts, after } = r.pages;
    problems.push(...r.errors.filter((e) => !/offline in the test|no ports in the test/.test(e)));
    const must = (ok, what) => { if (!ok) problems.push(what); };
    must(first?.welcome && first.nameField === '' && first.city === '', 'the first page was not the welcome with empty name and city fields');
    // Codex's own tile is part of Orbit, so it is the one agent a new copy has
    const theirs = first?.agents?.flatMap((d) => d.agents || []).filter((a) => a.action !== 'codex');
    must(first?.name === '' && theirs?.length === 0, `it did not start empty (name “${first?.name}”, agents: ${theirs?.map((a) => a.name).join(', ')})`);
    must(accounts?.heading === 'Hello, Sam', 'the second page of the welcome did not open');
    must(after && !after.welcome && after.name === 'Sam', 'the name was not kept, or the welcome came back, after a reload');
    if (mac) must(/terminal-works/.test(r.terminal || ''), `the terminal did not run: ${r.terminal}`);
    // everything shown and everything written
    const seen = [['on screen', JSON.stringify(r.pages)]];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) seen.push([path.relative(home, p), fs.readFileSync(p, 'latin1')]); } };
    walk(home);
    for (const [where, text] of seen) for (const [what, re] of names) if (re.test(text)) problems.push(`${where}: ${what}`);
    notes.push(`${seen.length - 1} files written in the empty home folder, all checked`, `programs it asked for (none were run): ${r.blocked.join(', ') || 'none'}`);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
  return { problems, notes };
}

if (process.argv[1]?.endsWith('/try.mjs')) {
  if (!process.argv[2]) { console.error('usage: try.mjs <Orbit.app>'); process.exit(2); }
  const { ANYWHERE } = await import('./scan.mjs').catch(() => ({ ANYWHERE: [] })); // the public copy of this file has no list
  const { problems, notes } = await tryApp(path.resolve(process.argv[2]), ANYWHERE);
  notes.forEach((n) => console.log(n));
  problems.forEach((p) => console.log('PROBLEM ' + p));
  console.log(problems.length ? 'Not clean' : 'Starts clean: the welcome, no name, no agents but Codex, nothing personal');
  process.exit(problems.length ? 1 : 0);
}
