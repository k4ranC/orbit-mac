// The Codex agent's panel: OpenAI's Codex CLI in one folder, on the user's ChatGPT plan. The main process (codex.js)
// runs it and holds the conversation; this only draws it. Nothing is sent unless it is typed here.
import { bridge } from '../bridge.js';
import { ICONS } from '../icons.js';
import { renderMarkdown } from '../markdown.js';
import { btn } from './btn.js';
import { attachTray, fileEl } from '../attach-ui.js';

export function CodexApp(body, { win }) {
  body.innerHTML = `
    <div class="cchat codex">
      <div class="codex-bar" hidden>
        <button class="btn folder"></button><button class="btn write"></button><button class="btn signout">Sign out</button>
        <small class="codex-note"></small>
      </div>
      <div class="cchat-log scroll"></div>
      <div class="cchat-foot" hidden>
        <form class="cchat-input"><div class="cchat-spark"></div><input class="field" spellcheck="false" placeholder="Message Codex…"><button class="btn primary" type="submit">Send</button></form>
      </div>
    </div>`;
  const $ = (s) => body.querySelector(s);
  const log = $('.cchat-log'), input = $('input.field'), sendBtn = $('form button[type="submit"]'), folderBtn = $('.folder'), writeBtn = $('.write'), outBtn = $('.signout');
  let s = null;
  const bar = $('.codex-bar'), form = $('form'), foot = $('.cchat-foot');
  const atts = attachTray($('.cchat'), { input });
  const act = async (name, arg) => {
    try { return await bridge.codexAction?.(name, arg); } catch (e) { fail(e); return false; }
  };
  const newBtn = btn(win.actions, ICONS.plus, 'New chat', () => act('new'));

  // the one card of a state without messages; `spin` marks work in progress
  function card({ title, text, error, button, run, spin, quiet }) {
    const e = document.createElement('div'); e.className = 'cchat-empty stagger';
    const part = (cls, content) => { const d = document.createElement('div'); d.className = cls; if (content) d.textContent = content; e.appendChild(d); };
    part(spin ? 'cchat-spark on' : 'cchat-hero');
    part('cchat-title', title);
    part('empty', text);
    if (error) part('codex-error', error);
    if (button) { const b = document.createElement('button'); b.type = 'button'; b.className = quiet ? 'btn' : 'btn primary'; b.textContent = button; b.onclick = run; e.appendChild(b); }
    [...e.children].forEach((c, i) => c.style.setProperty('--i', i));
    log.appendChild(e);
  }

  // no state to draw, or an action that failed: only the card, with a way to try again
  function alone(spec) {
    bar.hidden = foot.hidden = true;
    newBtn.style.display = 'none';
    log.innerHTML = '';
    shown = '';
    card(spec);
  }
  function fail(e) {
    const why = String(e?.message || e || 'No answer.').replace(/^Error invoking remote method '[^']*': /, '').slice(0, 600);
    win.setSub('error');
    alone({ title: 'Codex isn’t responding', text: 'Your sign-in and chat are kept.', error: why, button: 'Retry', run: load });
  }
  async function load() {
    if (!bridge.codexState) return alone({ title: 'Codex', text: 'This needs the Mac app. If you’re in it, restart Orbit to finish adding Codex.' });
    win.setSub('checking…');
    alone({ title: 'Checking Codex…', text: 'Looking for the Codex CLI and your sign-in.', spin: true });
    let timer;
    try {
      const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('Checking Codex took too long.')), 45000); });
      draw(await Promise.race([bridge.codexState(), late]));
    } catch (e) { fail(e); }
    finally { clearTimeout(timer); }
  }

  function message(m) {
    const wrap = document.createElement('div'); wrap.className = `cmsg ${m.who}`;
    if (m.tools?.length) {
      const t = document.createElement('div'); t.className = 'tools inline';
      m.tools.forEach((x) => { const c = document.createElement('div'); c.className = `tool-chip ${x.status}`; c.innerHTML = '<i></i><span></span>'; c.lastChild.textContent = x.label; t.appendChild(c); });
      wrap.appendChild(t);
    }
    const bubble = document.createElement('div');
    bubble.className = 'msg ' + (m.who === 'you' ? 'you' : 'bot md') + (m.done ? '' : ' streaming');
    // plain Markdown, without the clickable paths of Claude's chats
    if (m.who === 'you') bubble.textContent = m.text; else renderMarkdown(bubble, m.text || '');
    if (m.files?.length) {
      const a = document.createElement('div'); a.className = 'atts'; m.files.forEach((x) => a.appendChild(fileEl(x))); wrap.appendChild(a);
      if (!m.text) return wrap;
    }
    wrap.appendChild(bubble);
    return wrap;
  }

  let shown = '';
  function draw(next) {
    if (!next) return;
    s = next;
    const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    const signedIn = s.installed && s.signedIn;
    const ready = signedIn && !!s.folder;
    const working = !!s.busy;
    bar.hidden = foot.hidden = !signedIn;
    newBtn.style.display = signedIn ? '' : 'none';
    folderBtn.textContent = s.folder ? s.folder.split('/').pop() : 'Choose folder…';
    folderBtn.title = s.folder || 'The only folder Codex can see';
    folderBtn.disabled = working;
    writeBtn.hidden = !s.folder;
    writeBtn.textContent = s.write ? 'Can write' : 'Read-only';
    writeBtn.title = s.write ? 'Click to make the folder read-only again' : 'Click to allow changes to files in this folder';
    writeBtn.classList.toggle('primary', !!s.write);
    writeBtn.disabled = working;
    outBtn.disabled = working;
    const n = $('.codex-note');
    n.textContent = s.note?.text || '';
    n.classList.toggle('bad', !!s.note?.bad);
    $('form .cchat-spark').classList.toggle('on', working);
    input.placeholder = s.folder ? 'Message Codex…' : 'Choose a folder first';
    sendBtn.textContent = working ? 'Stop' : 'Send';
    sendBtn.classList.toggle('primary', !working);
    sendBtn.disabled = !working && !ready;
    win.setSub(s.busy === 'turn' ? 'working…' : s.busy === 'install' ? 'installing…' : s.busy === 'login' ? 'signing in…' : s.checkError ? 'error' : !s.installed ? 'not installed' : !s.signedIn ? 'signed out' : !s.folder ? 'choose a folder' : s.write ? 'can write in its folder' : 'read-only');

    // the log is only rebuilt when what it shows changes
    const key = JSON.stringify([s.installed, s.signedIn, s.folder, s.messages, s.busy, s.checkError, signedIn ? '' : s.note]);
    if (key === shown) return;
    shown = key;
    log.innerHTML = '';
    const bad = s.note?.bad ? s.note.text : '';
    const info = s.note && !s.note.bad ? s.note.text : '';
    if (s.busy === 'install') {
      card({ title: 'Installing Codex…', text: info || 'Downloading OpenAI’s Codex CLI.', spin: true, button: 'Stop', quiet: true, run: () => act('stop') });
    } else if (s.busy === 'login') {
      card({ title: 'Signing in…', text: info || 'Finish signing in with ChatGPT in your browser.', spin: true, button: 'Cancel', quiet: true, run: () => act('stop') });
    } else if (s.checkError) {
      card({ title: 'Couldn’t check Codex', text: 'Your sign-in and chat are kept.', error: s.checkError, button: 'Retry', run: load });
    } else if (!s.installed) {
      card({ title: 'Install Codex', text: `OpenAI’s official installer (${s.installUrl}) downloads ${s.size}, and more once unpacked. It goes into Orbit’s own data folder, and nothing is downloaded until you click.`, error: bad, button: bad ? 'Retry install' : `Install (${s.size})`, run: () => act('install') });
    } else if (!s.signedIn) {
      card({ title: 'Sign in with ChatGPT', text: `${info ? info + ' ' : ''}A free ChatGPT account is enough; no API key. You sign in yourself in your browser.`, error: bad, button: bad ? 'Try signing in again' : 'Sign in with ChatGPT', run: () => act('login') });
    } else if (!s.folder) {
      card({ title: 'Choose a folder', text: 'Codex can see only this folder, read-only until you allow writing.', button: 'Choose folder…', run: () => act('folder') });
    } else if (!s.messages.length) {
      card({ title: 'Codex', text: `OpenAI’s Codex CLI in ${s.folder}, on your ChatGPT plan. It can’t see the rest of your home folder or use Orbit’s tools, and its commands have no network.` });
    }
    if (ready) {
      s.messages.forEach((m) => log.appendChild(message(m)));
      const [asked, reply] = s.messages.slice(-2);
      if (!s.busy && !s.checkError && reply?.error && asked?.who === 'you') {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'btn codex-retry'; b.textContent = 'Retry';
        b.onclick = () => act('send', { text: asked.text, files: (asked.files || []).map((x) => x.id) });
        log.appendChild(b);
      }
    }
    if (atEnd) log.scrollTop = log.scrollHeight;
  }

  folderBtn.onclick = () => act('folder');
  writeBtn.onclick = () => act('write', !s?.write);
  outBtn.onclick = () => act('logout');
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (s?.busy) return act('stop');
    const t = input.value.trim();
    if ((!t && !atts.count()) || atts.busy() || !s?.folder) return;
    input.value = '';
    const files = atts.take();
    // not taken (the folder is gone, say): back where they were
    if ((await act('send', { text: t, files: files.map((x) => x.id) })) === false) { input.value ||= t; atts.set(files); }
  };
  const off = bridge.onCodexChanged?.(draw);
  load();
  setTimeout(() => input.focus(), 300);
  return { onFocus: () => input.focus(), getState: () => ({ draft: input.value, files: atts.ready() }), setState: (st) => { input.value = st.draft || ''; atts.set(st.files); }, unmount() { off?.(); newBtn.remove(); } };
}
