// Keeps Orbit's private GitHub repo up to date: after a committed change to Orbit (or an undo), the current branch
// is pushed in the background. Nothing is pushed unless GitHub says the repo is private, every script in the
// commit passes a syntax check, and the commits being sent don't look like they hold secrets or personal data.
// Never forces; a refused or diverged push is only reported.
const { execFile } = require('child_process');

const PATH = [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean).join(':');

function run(cmd, args, { cwd, input, env, timeout = 60000 } = {}) {
  return new Promise((res) => {
    const child = execFile(cmd, args, { cwd, timeout, maxBuffer: 64e6, env: { ...process.env, PATH, GIT_TERMINAL_PROMPT: '0', ...env } },
      (err, out, errOut) => res({ ok: !err, out: String(out).trim(), err: String(errOut || err?.message || '').trim() }));
    child.stdin.on('error', () => {});
    child.stdin.end(input || '');
  });
}

const BAD_FILES = /(^|\/)(\.env(\..*)?|[^/]*\.(pem|key|p12|pfx|log)|\.netrc|\.npmrc|id_(rsa|ed25519)[^/]*|credentials[^/]*|[^/]*\.credentials\.json|settings\.local\.json|(usage-log|coursesite-downloads|orbit|last-sweep)\.json|[^/]*CourseSite sweep[^/]*\.md)$|(^|\/)(logs|sessions|reports)\//i;
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(sk-ant-[\w-]{20,}|sk-(proj-)?[A-Za-z0-9]{32,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|AKIA[0-9A-Z]{16}|AIza[\w-]{35}|xox[abprs]-[\w-]{10,})/,
  /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/,
  /(password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)["']?\s*[:=]\s*["'][^"'\s]{8,}["']/i,
];
// an email address, or somebody's home folder written out
const PERSONAL = [
  /\b[\w.+-]+@(?!(example\.(com|org)|localhost|anthropic\.com|users\.noreply\.github\.com)\b)[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|net|org|edu|io|me|co|uk|ae)\b/i,
  /\/Users\/(?!(you|name|username|Shared)\/)[\w.-]+\//,
];

// why this push may not happen, or null
async function problem(git, sha, remote) {
  const range = [sha, '--not', `--remotes=${remote}`];
  const names = await git(['log', '--format=', '--name-only', '--diff-filter=d', ...range]);
  const patch = await git(['log', '--format=%B', '-p', '--no-color', '--no-ext-diff', ...range]);
  if (!names.ok || !patch.ok) return 'the new commits could not be checked';
  const badFile = names.out.split('\n').find((f) => BAD_FILES.test(f));
  if (badFile) return `${badFile} looks like a log, session, report or credentials file`;
  let file = 'a commit message';
  for (const line of patch.out.split('\n')) {
    if (line.startsWith('+++ ')) { file = line.slice(6); continue; }
    if (line.startsWith('diff --git ')) { file = 'a commit message'; continue; }
    if (/^[- @]/.test(line)) continue;
    if (SECRETS.some((r) => r.test(line))) return `${file} looks like it contains a secret`;
    if (PERSONAL.some((r) => r.test(line))) return `${file} looks like it contains personal data`;
  }
  const tree = await git(['ls-tree', '-r', '--name-only', sha]);
  if (!tree.ok) return 'the syntax check could not run';
  for (const f of tree.out.split('\n').filter((n) => /\.(c|m)?js$/.test(n))) {
    const source = await git(['show', `${sha}:${f}`]);
    const type = f.startsWith('src/') || f.endsWith('.mjs') ? 'module' : 'commonjs';
    // Electron's own binary as plain Node, so a Node install isn't needed
    const check = await run(process.execPath, [`--input-type=${type}`, '--check'], { input: source.out + '\n', env: { ELECTRON_RUN_AS_NODE: '1' } });
    if (!source.ok || !check.ok) return `the syntax check failed for ${f}`;
  }
  return null;
}

// resolves to a short notice when nothing could be pushed, else null
async function push(dir) {
  const git = (args, opts) => run('git', args, { cwd: dir, ...opts });
  const branch = (await git(['symbolic-ref', '--short', '-q', 'HEAD'])).out;
  if (!branch) return null;
  const remotes = (await git(['remote'])).out.split('\n').filter(Boolean);
  const set = (await git(['config', `branch.${branch}.remote`])).out;
  const remote = remotes.includes(set) ? set : remotes.includes('origin') ? 'origin' : null;
  if (!remote) return null; // no remote: there is nowhere to keep updated
  const sha = (await git(['rev-parse', 'HEAD'])).out;
  const urls = (await git(['remote', 'get-url', '--push', '--all', remote])).out.split('\n').filter(Boolean);
  const repo = urls.length === 1 && urls[0].match(/^(?:https:\/\/(?:[^/@]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/)?.[1];
  if (!repo) return 'Not pushed: the remote is not a single GitHub repo.';
  const view = await run('gh', ['repo', 'view', repo, '--json', 'isPrivate', '--jq', '.isPrivate'], { cwd: dir });
  if (!view.ok || view.out !== 'true') return `Not pushed: could not confirm that ${repo} is private.`;
  const why = await problem(git, sha, remote);
  if (why) return `Not pushed: ${why}.`;
  const r = await git(['push', '--no-follow-tags', remote, `${sha}:refs/heads/${branch}`], { timeout: 120000 });
  if (r.ok) return null;
  if (/non-fast-forward|fetch first|behind/i.test(r.err)) return 'Not pushed: GitHub has changes this Mac doesn\'t (the branches diverged). Left as is.';
  return `Not pushed: ${(r.err.split('\n').find((l) => /rejected|error|fatal/i.test(l)) || 'the push was refused').trim().slice(0, 140)}`;
}

// one push at a time, in the order the changes were made
let queue = Promise.resolve();
module.exports = (dir, notify) => {
  queue = queue.then(() => push(dir)).then(notify).catch((e) => notify(`Not pushed: ${e.message}`));
};
