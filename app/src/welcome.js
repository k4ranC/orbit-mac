// The welcome of a new Orbit (src/welcome.js in the installer build): a name, then the things that need an account of
// the user's own. Everything but the name can be skipped and done later in Settings; "Set up Orbit" in the command bar
// brings it back. Keys go straight to the Mac's keychain, as from Settings → Accounts.
import { settings } from './store.js';
import { bridge } from './bridge.js';

const CSS = `
.welcome { position: fixed; inset: 0; z-index: 120; display: grid; place-items: center; background: rgba(2, 3, 8, .62); animation: wIn calc(var(--speed) * 420ms) ease-out both; }
.welcome.out { opacity: 0; transition: opacity calc(var(--speed) * 260ms) ease-in; }
.welcome .w-card { width: min(600px, 92vw); max-height: 88vh; overflow-y: auto; padding: 26px 28px; border-radius: 22px; display: grid; gap: 14px; font-size: 13px; line-height: 1.5; animation: wCard calc(var(--speed) * 620ms) var(--spring) both; }
.welcome h2 { margin: 0; font-size: 21px; font-weight: 650; }
.welcome .w-row { display: grid; grid-template-columns: 1fr auto; gap: 4px 14px; align-items: center; padding: 11px 0; border-top: 1px solid var(--edge); }
.welcome .w-row p { margin: 0; grid-column: 1; color: var(--muted); font-size: 12px; }
.welcome .w-row .w-do { grid-column: 2; grid-row: 1 / span 2; display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.welcome .w-row .w-wide { grid-column: 1 / -1; display: flex; gap: 6px; }
.welcome .w-state { color: var(--faint); font-size: 12px; font-weight: 400; margin-left: 6px; }
.welcome .w-state.ok { color: #6ff0b0; }
.welcome .w-foot { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.welcome label { display: grid; gap: 5px; color: var(--muted); }
@keyframes wIn { from { opacity: 0; } }
@keyframes wCard { from { opacity: 0; transform: translateY(18px) scale(.97); } }`;

let box = null;
export function showWelcome({ openApp, toast, shortcuts }) {
  if (box) return;
  if (!document.getElementById('welcomeCss')) { const s = document.createElement('style'); s.id = 'welcomeCss'; s.textContent = CSS; document.head.append(s); }
  box = document.createElement('div');
  box.className = 'welcome';
  box.innerHTML = '<div class="w-card glass" role="dialog" aria-modal="true" aria-label="Set up Orbit"></div>';
  document.body.append(box);
  const card = box.firstElementChild;
  const $ = (s) => card.querySelector(s);
  // typing here must not reach Orbit's own shortcuts
  card.addEventListener('keydown', (e) => e.stopPropagation());

  const close = () => { const b = box; box = null; b.classList.add('out'); setTimeout(() => b.remove(), 300); };
  const finish = () => {
    settings.set({ welcomed: true });
    close();
    setTimeout(() => toast(`Welcome, ${settings.get('name')}. ⌘K opens Claude from any app. ⌥Space brings Orbit forward. Click to see all shortcuts.`, 'Orbit', 9000, shortcuts), 500);
  };
  const leaveFor = (panel, opts) => { settings.set({ welcomed: true }); close(); openApp(panel, { reuse: true, ...opts }); };
  const settingsTab = (tab) => { localStorage.setItem('orbit.settingsTab', tab); leaveFor('settings', {}); };

  function first() {
    card.innerHTML = `<h2>Welcome to Orbit</h2>
      <div>Orbit becomes your Mac's desktop, with Claude built in. Everything you add stays on this Mac.</div>
      <label>What should Orbit call you?<input class="field w-name" maxlength="40" autocomplete="off" spellcheck="false"></label>
      <label>Your town or city, for the weather (optional)<input class="field w-city" maxlength="80" autocomplete="off" spellcheck="false"></label>
      <div class="w-foot"><span></span><button class="btn primary w-next" disabled>Continue</button></div>`;
    const name = $('.w-name'), city = $('.w-city'), next = $('.w-next');
    name.value = settings.get('name') || '';
    bridge.assistPrefs?.().then((p) => { if (!city.value) city.value = p?.city || ''; }).catch(() => {});
    const check = () => (next.disabled = !name.value.trim());
    name.oninput = check; check();
    const go = () => {
      if (!name.value.trim()) return;
      settings.set({ name: name.value.trim() });
      bridge.assistPrefs?.({ city: city.value.trim() }).catch(() => {});
      accounts();
    };
    next.onclick = go;
    [name, city].forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }));
    name.focus();
  }

  function accounts() {
    card.innerHTML = `<h2></h2>
      <div>Orbit needs accounts of your own. Claude is the one that matters; add the rest whenever you like in Settings.</div>
      <div class="w-row"><b>Claude<span class="w-state" data-s="claude">Checking…</span></b><p>Runs everything you ask, on your own Claude plan, through the free Claude Code program. The first button installs it if it is missing, then signs you in.</p>
        <div class="w-do"><button class="btn primary w-claude">Set up in Terminal</button><button class="btn w-again">Check again</button></div></div>
      <div class="w-row"><b>Voice: Lyra and Atlas<span class="w-state" data-s="gemini"></span></b><p>Needs a free Google Gemini key: get one, paste it here and save.</p>
        <div class="w-do"><button class="btn w-key">Get a key</button></div>
        <div class="w-wide"><input class="field w-gemini" type="password" placeholder="Gemini API key" autocomplete="off" spellcheck="false"><button class="btn w-save">Save</button></div></div>
      <div class="w-row"><b>Google and iCloud<span class="w-state" data-s="google"></span></b><p>For Gmail and calendars. Google needs a small one-time set-up of your own, explained in “Read me first”.</p>
        <div class="w-do"><button class="btn w-accounts">Open Accounts</button></div></div>
      <div class="w-row"><b>macOS permissions</b><p>macOS asks when a feature first needs one. To allow them now, turn on Orbit in these lists (restart Orbit afterwards).</p>
        <div class="w-wide" style="flex-wrap:wrap">${[['Accessibility', 'Accessibility'], ['ScreenCapture', 'Screen Recording'], ['Microphone', 'Microphone'], ['Camera', 'Camera'], ['Automation', 'Automation']].map(([k, n]) => `<button class="btn" data-page="${k}">${n}</button>`).join('')}</div></div>
      <div class="w-foot"><button class="btn w-back">Back</button><button class="btn primary w-done">Start using Orbit</button></div>`;
    $('h2').textContent = `Hello, ${settings.get('name')}`;
    const state = (k, text, ok) => { const s = $(`[data-s="${k}"]`); if (s) { s.textContent = text; s.classList.toggle('ok', !!ok); } };
    const secrets = () => bridge.assistSecrets?.().then((s) => {
      state('gemini', s['gemini.apiKey'] ? 'Key saved' : 'Not set', s['gemini.apiKey']);
      state('google', s['google.refreshToken'] ? 'Signed in' : 'Not set', s['google.refreshToken']);
    }).catch(() => {});
    const claude = async () => {
      state('claude', 'Checking…');
      const cmd = settings.get('claudeCommand') || 'claude';
      const r = await bridge.commandRun(`welcome-${Date.now()}`, { command: `command -v ${cmd} >/dev/null 2>&1 && ${cmd} auth status || echo ORBIT_NOT_INSTALLED`, timeout: 25 }).catch(() => ({}));
      const out = String(r?.output || '');
      if (/"loggedIn"\s*:\s*true/.test(out)) state('claude', 'Signed in', true);
      else if (/"loggedIn"\s*:\s*false/.test(out)) state('claude', 'Installed, not signed in');
      else state('claude', 'Not installed');
    };
    claude(); secrets();
    $('.w-again').onclick = claude;
    // Anthropic's own installer; it puts claude in ~/.local/bin, which a new Mac's shell doesn't look in yet
    $('.w-claude').onclick = () => leaveFor('terminal', { reuse: false, command: 'export PATH="$HOME/.local/bin:$PATH"; command -v claude >/dev/null || { curl -fsSL https://claude.ai/install.sh | bash && echo \'export PATH="$HOME/.local/bin:$PATH"\' >> ~/.zprofile; }; claude' });
    $('.w-key').onclick = () => bridge.openExternal('https://aistudio.google.com/apikey');
    $('.w-save').onclick = async () => {
      const i = $('.w-gemini'), v = i.value.trim();
      if (!v) return;
      const r = await bridge.assistSetSecret('gemini.apiKey', v);
      i.value = '';
      if (r.ok) secrets(); else state('gemini', r.error);
    };
    $('.w-accounts').onclick = () => settingsTab('accounts');
    card.querySelectorAll('[data-page]').forEach((b) => (b.onclick = () => bridge.privacySettings?.(b.dataset.page)));
    $('.w-back').onclick = first;
    $('.w-done').onclick = finish;
  }
  first();
}
