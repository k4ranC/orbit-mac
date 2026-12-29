// Every chat kept on this Mac, to list, search and read (never to change): Claude Code's own session files
// (~/.claude/projects/<project>/<session id>.jsonl: Orbit's chats, the agents', and the ones from terminals), and the
// transcripts of live conversations with Lyra and Atlas, which Orbit writes itself, one file each, only ever added to
// (<Orbit's data>/voice-chats/<id>.jsonl). What is in them is a record: nothing here acts on it.
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const SESSION_ID = /^[0-9a-f-]{36}$/i;
const VOICE_ID = /^v-[0-9a-z]{6,20}-[0-9a-z]{4,12}$/;
const EACH = 40000;        // most characters of one message
const TAIL = 24e6;         // most bytes of one file a search reads (its end)
const SUMMARY = 'Below is the transcript of a spoken conversation'; // Orbit's own summary runs (src/lyra.js): not chats

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n');
  return '';
}
async function readSessionHead(fp, maxLines = 400) {
  const out = { cwd: '', entry: '', first: '', summary: '', messages: 0 };
  const input = fs.createReadStream(fp, { end: 2e6 });
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  let n = 0;
  try {
    for await (const line of rl) {
      if (++n > maxLines) break;
      let j; try { j = JSON.parse(line); } catch { continue; }
      if (j.type === 'summary' && j.summary && !out.summary) out.summary = j.summary;
      if (j.cwd && !out.cwd) out.cwd = j.cwd;
      if (j.entrypoint && !out.entry) out.entry = j.entrypoint;
      if (j.type === 'user' && !j.isMeta && !out.first) {
        const t = textOf(j.message?.content).trim();
        if (t && !t.startsWith('<') && !/^Caveat:/.test(t)) out.first = t;
      }
      if (j.type === 'user' || j.type === 'assistant') out.messages++;
    }
  } finally {
    // closing the readline interface leaves its stream open after a break: destroy it too, or each listed session
    // keeps a file descriptor until the garbage collector gets to it
    rl.close();
    input.destroy();
  }
  return out;
}

// one line of a session file → { who, text, at }, or null when it isn't something said in the chat
function messageOf(line) {
  let j; try { j = JSON.parse(line); } catch { return null; }
  if (!j || j.isMeta || j.isSidechain || j.isCompactSummary || (j.type !== 'user' && j.type !== 'assistant')) return null;
  const text = textOf(j.message?.content).trim();
  if (!text || text.startsWith('<') || text.startsWith('Caveat:')) return null;
  return { who: j.type === 'user' ? 'you' : 'claude', text: text.slice(0, EACH), at: Date.parse(j.timestamp) || 0 };
}
const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();
// a job a live voice or an agent passed on starts with Orbit's own words: the title is what was asked
function titleOf(head) {
  const t = head.summary || head.first;
  const asked = /^\[Request from (?:the agent "([^"]+)"|(\w+))[\s\S]*?"""\n([\s\S]*?)\n"""/.exec(t);
  if (asked) return squash(`${asked[1] || asked[2]}: ${asked[3]}`).slice(0, 140);
  // the summary of a voice session carried into the chat goes before the user's own words
  const end = t.indexOf('[End of the voice summary]');
  const own = (end >= 0 ? t.slice(end + 26) : t).split('[Files attached by the user.')[0];
  return squash(own).slice(0, 140) || 'Files to look at';
}

const words = (q) => [...new Set(String(q || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean))].slice(0, 12);
// the part of a message around the first of the words
function snippet(text, ws, n = 180) {
  const t = squash(text), low = t.toLowerCase();
  const at = Math.min(...ws.map((w) => low.indexOf(w)).filter((i) => i >= 0), t.length);
  const from = Math.max(0, Math.min(at - 50, t.length - n));
  return `${from ? '…' : ''}${t.slice(from, from + n)}${from + n < t.length ? '…' : ''}`;
}

// root: ~/.claude/projects; voiceDir: where transcripts go; home: the folder Orbit's own chats run in
function createHistory({ root, voiceDir, home, now = Date.now }) {
  const heads = new Map(); // file → { tag, head }: read again only when the file changes
  function files() {
    const out = [];
    let dirs = []; try { dirs = fs.readdirSync(root); } catch { return out; }
    for (const dir of dirs) {
      let names = []; try { names = fs.readdirSync(path.join(root, dir)); } catch { continue; }
      for (const f of names) {
        if (!f.endsWith('.jsonl') || !SESSION_ID.test(f.slice(0, -6))) continue;
        const fp = path.join(root, dir, f);
        try { const st = fs.statSync(fp); out.push({ fp, id: f.slice(0, -6), at: st.mtimeMs, size: st.size }); } catch {}
      }
    }
    return out.sort((a, b) => b.at - a.at);
  }
  async function headOf(f) {
    const tag = `${f.size}:${f.at}`, had = heads.get(f.fp);
    if (had?.tag === tag) return had.head;
    const head = await readSessionHead(f.fp).catch(() => null);
    // the start of a file doesn't change once it has a title, but the tag says for sure
    heads.set(f.fp, { tag, head });
    if (heads.size > 1500) heads.delete(heads.keys().next().value);
    return head;
  }
  const row = (f, h) => ({ id: f.id, at: f.at, cwd: h.cwd, home: !h.cwd || h.cwd === home, project: h.cwd ? path.basename(h.cwd) : '', title: titleOf(h) });
  const listed = (h) => !!h?.first && !h.first.startsWith(SUMMARY);

  async function sessions(limit = 100) {
    const out = [];
    for (const f of files()) {
      if (out.length >= Math.min(300, limit)) break;
      const h = await headOf(f);
      if (listed(h)) out.push(row(f, h));
    }
    return out;
  }
  const findFile = (id) => (SESSION_ID.test(String(id)) ? files().find((f) => f.id.toLowerCase() === String(id).toLowerCase()) : null);

  async function session(id) {
    const f = findFile(id);
    if (!f) return null;
    const h = await headOf(f), messages = [];
    const input = fs.createReadStream(f.fp);
    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    try {
      for await (const line of rl) {
        const m = messageOf(line);
        if (!m) continue;
        const last = messages[messages.length - 1];
        // one reply is written as several pieces, between its tool calls
        if (last && last.who === 'claude' && m.who === 'claude') last.text = `${last.text}\n\n${m.text}`.slice(0, EACH); else messages.push(m);
      }
    } finally { rl.close(); input.destroy(); }
    return { ...row(f, h || { cwd: '', first: '', summary: '' }), messages };
  }

  // What was said between two times, in every chat and live conversation (assist/gardener.js), the newest chat first
  async function since(from, to = now()) {
    const out = [], within = (m) => m.at > from && m.at <= to;
    for (const f of files()) {
      if (f.at <= from) break;
      const h = await headOf(f);
      if (!listed(h)) continue;
      let raw; try { raw = await tail(f); } catch { continue; }
      const messages = [];
      for (const line of raw.split('\n')) {
        const m = line && messageOf(line), last = messages[messages.length - 1];
        if (!m || !within(m)) continue;
        if (last && last.who === 'claude' && m.who === 'claude') last.text = `${last.text}\n\n${m.text}`.slice(0, EACH); else messages.push(m);
      }
      if (messages.length) out.push({ ...row(f, h), messages });
    }
    for (const v of await voices(1000)) {
      const messages = v.messages.filter(within);
      if (messages.length) out.push({ ...v, messages });
    }
    return out;
  }

  // ---- live conversations with Lyra and Atlas
  const voiceFile = (id) => (VOICE_ID.test(String(id)) ? path.join(voiceDir, `${id}.jsonl`) : null);
  // the first line said makes the file, with who and where; nothing already in it is ever changed
  function voiceAdd(id, { talk, where, who, text } = {}) {
    const fp = voiceFile(id), said = String(text || '').trim().slice(0, 8000);
    if (!fp || !said || !['you', 'lyra', 'atlas'].includes(who)) return false;
    fs.mkdirSync(voiceDir, { recursive: true, mode: 0o700 });
    const head = fs.existsSync(fp) ? '' : `${JSON.stringify({ id, talk: ['lyra', 'atlas', 'huddle'].includes(talk) ? talk : 'lyra', where: where === 'phone' ? 'phone' : 'mac', at: now() })}\n`;
    fs.appendFileSync(fp, `${head}${JSON.stringify({ at: now(), who, text: said })}\n`, { mode: 0o600 });
    return true;
  }
  async function voice(id) {
    const fp = voiceFile(id);
    if (!fp) return null;
    let raw, st;
    try { st = await fs.promises.stat(fp); raw = await fs.promises.readFile(fp, 'utf8'); } catch { return null; }
    const lines = raw.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const head = lines[0] || {};
    const messages = lines.filter((l) => l.text && l.who).map(({ who, text, at }) => ({ who, text, at }));
    const first = messages.find((m) => m.who === 'you');
    if (!first) return null; // they said nothing: not a conversation
    const longest = messages.filter((m) => m.who === 'you').slice(0, 6).sort((a, b) => b.text.length - a.text.length)[0]; // more telling than "hi"
    return { id, voice: true, talk: head.talk || 'lyra', where: head.where || 'mac', at: messages[messages.length - 1].at || st.mtimeMs, title: squash(longest.text).slice(0, 140), messages };
  }
  async function voices(limit = 100) {
    let names = []; try { names = fs.readdirSync(voiceDir); } catch { return []; }
    const list = [];
    for (const n of names) { try { if (n.endsWith('.jsonl') && VOICE_ID.test(n.slice(0, -6))) list.push({ id: n.slice(0, -6), at: fs.statSync(path.join(voiceDir, n)).mtimeMs }); } catch {} }
    const out = [];
    for (const v of list.sort((a, b) => b.at - a.at)) {
      if (out.length >= Math.min(1000, limit)) break;
      const c = await voice(v.id);
      if (c) out.push(c);
    }
    return out;
  }

  // the end of a file, whole lines only
  async function tail(f) {
    if (f.size <= TAIL) return fs.promises.readFile(f.fp, 'utf8');
    const fh = await fs.promises.open(f.fp, 'r');
    try {
      const b = Buffer.alloc(TAIL);
      const { bytesRead } = await fh.read(b, 0, TAIL, f.size - TAIL);
      const s = b.toString('utf8', 0, bytesRead);
      return s.slice(s.indexOf('\n') + 1);
    } finally { await fh.close(); }
  }

  // Chats with every one of the words, in the title, the project or agent's name, or anything said; newest first.
  // folders: [{ path, name }], the agents' names for their folders. Stops after `ms`, saying so (partial).
  async function search(query, { limit = 30, folders = [], ms = 8000 } = {}) {
    const ws = words(query), until = now() + ms, hits = [];
    if (!ws.length) return { hits, partial: false };
    const label = (cwd) => folders.filter((x) => cwd && (cwd === x.path || cwd.startsWith(`${x.path}/`))).map((x) => x.name).join(' ');
    for (const v of await voices(1000)) {
      const hay = `${v.talk} ${v.title} ${v.messages.map((m) => m.text).join('\n')}`.toLowerCase();
      if (!ws.every((w) => hay.includes(w))) continue;
      const { messages, ...rest } = v;
      const m = [...messages].reverse().find((x) => ws.some((w) => x.text.toLowerCase().includes(w)));
      hits.push({ ...rest, snippet: m ? snippet(m.text, ws) : '' });
    }
    let partial = false, found = 0;
    for (const f of files()) {
      if (found >= limit) break;
      if (now() > until) { partial = true; break; }
      const h = await headOf(f);
      if (!listed(h)) continue;
      const r = row(f, h), named = `${r.title} ${r.project} ${label(h.cwd)}`.toLowerCase();
      const need = ws.filter((w) => !named.includes(w));
      let snip = '';
      if (need.length) {
        let raw; try { raw = await tail(f); } catch { continue; }
        const low = raw.toLowerCase();
        if (!need.every((w) => low.includes(w))) continue; // cheap: most files stop here
        const left = new Set(need);
        for (const line of raw.split('\n')) {
          if (!line) continue;
          const l = line.toLowerCase();
          if (!need.some((w) => l.includes(w))) continue;
          const m = messageOf(line), said = m?.text.toLowerCase();
          if (!said || !need.some((w) => said.includes(w))) continue; // it was in a tool's output, not the chat
          for (const w of need) if (said.includes(w)) left.delete(w);
          snip = snippet(m.text, need); // the latest mention
        }
        if (left.size) continue;
      }
      hits.push({ ...r, snippet: snip });
      found++;
    }
    return { hits: hits.sort((a, b) => b.at - a.at).slice(0, limit), partial };
  }

  return { sessions, session, since, search, voiceAdd, voice, voices, read: (id) => (VOICE_ID.test(String(id)) ? voice(id) : session(id)) };
}

module.exports = { createHistory, readSessionHead, textOf, titleOf, words, SESSION_ID, VOICE_ID };
