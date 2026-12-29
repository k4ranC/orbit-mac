// Files attached to a chat (the Claude panel, agent chats, Codex). Each is copied into its own folder,
// <userData>/attachments/<id>/, and made readable: images and PDFs as they are (or converted), Office files as text.
// A conversation's runs may read only the folders of its own attachments (runSettings, agentSettings and
// scripts/attach-guard.js; codex.js puts them in Codex's sandbox). Oldest copies are removed once all of them
// together pass TOTAL_CAP.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const FILE_CAP = 30e6;   // one attachment (the API takes PDFs up to about this)
const TOTAL_CAP = 500e6; // all stored copies together
const ID = /^att-[a-z0-9]+-[a-f0-9]{8}$/;
const PDF_PART = 10;     // Claude reads a PDF of up to this many pages whole
const PDF_MAX = 100;     // pages shown as pages; the text file has all of them

let root = null;

const run = (cmd, args, timeout = 60000) => new Promise((resolve, reject) => {
  execFile(cmd, args, { maxBuffer: 64e6, timeout }, (err, out) => (err ? reject(err) : resolve(out)));
});

// no newlines, brackets or "@" (Claude Code reads "@path" in a prompt as a file to include)
function safeName(name) {
  const clean = path.basename(String(name || 'file')).replace(/[\x00-\x1f\x7f@[\]|<>:",\\/→]/g, '_').replace(/^\.+/, '').trim() || 'file';
  const ext = path.extname(clean).slice(0, 12);
  return clean.slice(0, clean.length - path.extname(clean).length).slice(0, 80) + ext;
}

const entities = (s) => s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
  if (e[0] !== '#') return { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[e.toLowerCase()];
  const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1);
  return n <= 0x10ffff ? String.fromCodePoint(n) : m;
});
const textRuns = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`, 'g'))].map((m) => entities(m[1])).join('');
const byNumber = (a, b) => parseInt(a.match(/(\d+)\.xml$/)[1], 10) - parseInt(b.match(/(\d+)\.xml$/)[1], 10);
const entries = async (file) => (await run('unzip', ['-Z1', file])).split('\n');
const entry = (file, name) => run('unzip', ['-p', file, name]);

async function slidesText(file) {
  const names = (await entries(file)).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort(byNumber);
  const out = [];
  for (const [i, n] of names.entries()) {
    const xml = await entry(file, n);
    const paras = xml.split('</a:p>').map((p) => textRuns(p, 'a:t')).filter(Boolean);
    out.push(`## Slide ${i + 1}\n${paras.join('\n')}`);
  }
  return out.join('\n\n');
}

async function sheetsText(file) {
  const all = await entries(file);
  const shared = all.includes('xl/sharedStrings.xml') ? (await entry(file, 'xl/sharedStrings.xml')).split('</si>').map((s) => textRuns(s, 't')) : [];
  const book = all.includes('xl/workbook.xml') ? await entry(file, 'xl/workbook.xml') : '';
  const titles = [...book.matchAll(/<sheet\s[^>]*?name="([^"]*)"/g)].map((m) => entities(m[1]));
  const out = [];
  for (const [i, n] of all.filter((x) => /^xl\/worksheets\/sheet\d+\.xml$/.test(x)).sort(byNumber).entries()) {
    const xml = await entry(file, n);
    const rows = [];
    for (const row of xml.split('</row>')) {
      const cells = [];
      for (const c of row.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = c[1].match(/r="([A-Z]+\d+)"/)?.[1] || '';
        const type = c[1].match(/t="(\w+)"/)?.[1];
        const body = c[2] || '';
        const raw = body.match(/<v>([^<]*)<\/v>/)?.[1];
        const value = type === 's' ? shared[+raw] : type === 'inlineStr' ? textRuns(body, 't') : raw != null ? entities(raw) : '';
        const formula = body.match(/<f[^>]*>([^<]*)<\/f>/)?.[1];
        if (value || formula) cells.push(`${ref}: ${value || ''}${formula ? ` (=${entities(formula)})` : ''}`);
      }
      if (cells.length) rows.push(cells.join(' | '));
    }
    out.push(`## ${titles[i] || `Sheet ${i + 1}`}\n${rows.join('\n')}`);
  }
  return out.join('\n\n');
}

// a long PDF is cut into parts Claude can view, plus its text (macOS's own PDFKit, through JavaScript for Automation)
const PDF_SCRIPT = `ObjC.import('Quartz');
function run(argv) {
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
  if (doc.isNil()) return '0';
  const n = Number(doc.pageCount), per = Number(argv[2]), max = Math.min(n, Number(argv[3]));
  const text = doc.string; // every PDF gets one: Codex can't view PDF pages
  if (!text.isNil()) text.writeToFileAtomicallyEncodingError(argv[1] + '/all-text.txt', true, $.NSUTF8StringEncoding, null);
  if (n > per) {
    for (let s = 0; s < max; s += per) {
      const part = $.PDFDocument.alloc.init;
      for (let i = s; i < Math.min(s + per, max); i++) part.insertPageAtIndex(doc.pageAtIndex(i).copy, i - s);
      part.writeToFile(argv[1] + '/pages-' + String(s + 1).padStart(3, '0') + '-' + String(Math.min(s + per, max)).padStart(3, '0') + '.pdf');
    }
  }
  return String(n);
}`;

function looksLikeText(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(65536);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const head = buf.subarray(0, n);
    const utf16 = n > 1 && ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff));
    return utf16 || !head.includes(0);
  } finally { fs.closeSync(fd); }
}

// what Claude should read for a stored file: { kind, file (shown in the chat), read: [paths], note }
async function prepare(dir, file) {
  const ext = path.extname(file).toLowerCase().slice(1);
  const stem = file.slice(0, file.length - (ext ? ext.length + 1 : 0));
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'tif', 'tiff', 'bmp'].includes(ext)) {
    const convert = ['heic', 'heif', 'tif', 'tiff', 'bmp'].includes(ext);
    // converted, or shrunk if large: Claude sees no more detail than this anyway, and it saves storage
    if (convert || (ext !== 'gif' && fs.statSync(file).size > 3.5e6)) {
      const out = `${stem}-view.jpg`;
      await run('sips', ['-Z', '2400', '-s', 'format', 'jpeg', file, '--out', out]);
      fs.rmSync(file);
      return { kind: 'image', file: out, read: [out] };
    }
    return { kind: 'image', file, read: [file] };
  }
  if (ext === 'pdf') {
    // splitting a long PDF can take a while (it writes every part and the whole text), so it gets 3 minutes
    let pages = 0;
    try { pages = +(await run('osascript', ['-l', 'JavaScript', '-e', PDF_SCRIPT, file, dir, String(PDF_PART), String(PDF_MAX)], 180000)).trim() || 0; } catch {}
    // 0 pages: the split failed, timed out, or PDFKit couldn't open the file. A small PDF still goes as it is;
    // a big one handed over whole is likely to be too long for Claude to read, so say so instead
    if (!pages && fs.statSync(file).size > 5e6) throw new Error("This PDF couldn't be split into parts, and it is too big to send whole. Try a smaller PDF or export the pages you need.");
    if (pages <= PDF_PART) return { kind: 'pdf', file, read: [file] };
    const parts = fs.readdirSync(dir).filter((n) => /^pages-\d+-\d+\.pdf$/.test(n)).sort().map((n) => path.join(dir, n));
    const text = path.join(dir, 'all-text.txt');
    return { kind: 'pdf', file, read: [...parts, ...(fs.existsSync(text) ? [text] : [])], note: `${pages} pages, in parts of ${PDF_PART}${pages > PDF_MAX ? ` (only the first ${PDF_MAX} as pages)` : ''}; all-text.txt has the text` };
  }
  const office = ['doc', 'docx', 'rtf', 'odt'].includes(ext) ? () => run('textutil', ['-convert', 'txt', '-stdout', file])
    : ['xlsx', 'xlsm'].includes(ext) ? () => sheetsText(file)
      : ['pptx', 'ppsx'].includes(ext) ? () => slidesText(file) : null;
  if (office) {
    const out = `${file}.txt`;
    fs.writeFileSync(out, await office());
    return { kind: 'doc', file, read: [out], note: 'converted to text' };
  }
  if (!looksLikeText(file)) throw new Error("Claude can't read this kind of file. Images, PDFs, text, code and Office files work.");
  return { kind: 'text', file, read: [file] };
}

// input: { path } for a file on disk, or { name, data } for one that only exists in memory (a pasted screenshot)
async function add(input = {}) {
  const id = `att-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const dir = path.join(root, id);
  try {
    const name = safeName(input.name || input.path);
    let size;
    if (input.path) {
      const st = fs.statSync(input.path);
      if (!st.isFile()) throw new Error(st.isDirectory() ? 'Folders can\'t be attached: pick the files in it.' : 'Not a file');
      size = st.size;
    } else size = input.data?.byteLength || 0;
    if (size > FILE_CAP) throw new Error(`Too large: the limit is ${FILE_CAP / 1e6} MB.`);
    if (!size) throw new Error('The file is empty.');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name);
    if (input.path) await fs.promises.copyFile(input.path, file);
    else await fs.promises.writeFile(file, Buffer.from(input.data));
    const made = await prepare(dir, file);
    clean(id);
    return { ok: true, id, name, kind: made.kind, path: made.file, read: made.read, note: made.note || '' };
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    return { ok: false, error: String(e.message || e).split('\n')[0].slice(0, 200) };
  }
}

function remove(id) { if (ID.test(String(id))) fs.rmSync(path.join(root, id), { recursive: true, force: true }); }

function sizeOf(dir) {
  let total = 0;
  for (const n of fs.readdirSync(dir)) { try { total += fs.statSync(path.join(dir, n)).size; } catch {} }
  return total;
}
// least recently used first, until everything fits under the cap
function clean(keep) {
  let list = [];
  try {
    list = fs.readdirSync(root).filter((n) => ID.test(n)).map((id) => { const dir = path.join(root, id); return { id, dir, at: fs.statSync(dir).mtimeMs, size: sizeOf(dir) }; });
  } catch { return; }
  let total = list.reduce((n, x) => n + x.size, 0);
  for (const x of list.sort((a, b) => a.at - b.at)) {
    if (total <= TOTAL_CAP) break;
    if (x.id === keep) continue;
    try { fs.rmSync(x.dir, { recursive: true, force: true }); total -= x.size; } catch {}
  }
}

// the folders of these attachments that still exist; using one counts as recent use
function dirs(ids) {
  const now = new Date();
  return (Array.isArray(ids) ? ids : []).filter((id) => ID.test(String(id))).map((id) => path.join(root, id)).filter((d) => {
    try { fs.utimesSync(d, now, now); return true; } catch { return false; }
  });
}

// what is in an attachment's folder, for a reader that is given paths (codex.js)
function files(dir) {
  try { return fs.readdirSync(dir).filter((n) => !n.startsWith('.')).sort().map((n) => path.join(dir, n)); } catch { return []; }
}

const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
// "|| exit 2" blocks the call if the guard itself cannot run
const hook = (matcher, args) => ({ matcher, hooks: [{ type: 'command', command: `ELECTRON_RUN_AS_NODE=1 ${args.map(quote).join(' ')} || exit 2` }] });
const readRules = (folders) => folders.map((d) => `Read(/${d}/**)`); // "//path" is an absolute path in a rule

// Extra settings for a Claude panel run, which can otherwise read nothing: the guard hook decides every Read, allows
// these folders and blocks everything else, whatever the user's own permission settings say.
function runSettings(folders, node, guard) {
  return {
    disableAllHooks: false,
    permissions: { allow: readRules(folders) },
    hooks: { PreToolUse: [hook('Read', [node, guard, ...folders])] },
  };
}

// For an agent chat, added to `base` (the run's other settings): its own attachments become readable, the other
// chats' are blocked, and everything else is left to the agent's usual permissions.
function agentSettings(folders, node, guard, base = {}) {
  return {
    ...base,
    permissions: { ...base.permissions, allow: [...(base.permissions?.allow || []), ...readRules(folders)] },
    hooks: { ...base.hooks, PreToolUse: [...(base.hooks?.PreToolUse || []), hook('Read|Grep|Glob', [node, guard, '--others', root, ...folders])] },
  };
}

function init({ userData, ipcMain }) {
  root = path.join(userData, 'attachments');
  fs.mkdirSync(root, { recursive: true });
  clean();
  ipcMain.handle('attach:add', (_e, input) => add(input));
  ipcMain.on('attach:remove', (_e, id) => remove(id));
}

module.exports = { init, add, remove, dirs, files, runSettings, agentSettings };
