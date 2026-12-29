// Claude.ai panel: the real claude.ai (your chats, projects and history) inside Orbit, in its own signed-in
// browser session. Sign in once; Orbit remembers it.
import { bridge } from '../bridge.js';
import { ICONS } from '../icons.js';
import { btn } from './btn.js';

const HOME = 'https://claude.ai/new';

export function ClaudeWebApp(body, { win, opts = {} }) {
  const start = /^https:\/\/claude\.ai(\/|$)/.test(opts.url || '') ? opts.url : HOME;
  if (bridge.demo) {
    body.innerHTML = `<div class="cweb-demo stagger"><div class="cchat-hero"></div><div class="cchat-title">claude.ai</div><div class="empty">Your chats and projects from claude.ai open here in the Mac app. Sign in once and Orbit remembers it.</div></div>`;
    return {};
  }
  body.innerHTML = `<div class="cweb"><div class="cweb-load"><div class="cchat-hero"></div></div></div>`;
  const wrap = body.querySelector('.cweb');
  const wv = document.createElement('webview');
  wv.setAttribute('partition', 'persist:claudeai');
  wv.setAttribute('allowpopups', '');
  wv.setAttribute('src', start);
  wrap.appendChild(wv);
  const loader = body.querySelector('.cweb-load');
  wv.addEventListener('dom-ready', () => loader.classList.add('gone'));
  // offline, or claude.ai down: say so, with a Retry, instead of a spinner for ever or Chromium's error page
  const fail = document.createElement('div');
  fail.className = 'cweb-fail stagger'; fail.hidden = true;
  fail.innerHTML = `<div class="cchat-hero"></div><div class="cchat-title">Can’t reach claude.ai</div><div class="empty"></div><button class="btn primary" type="button">Retry</button>`;
  [...fail.children].forEach((c, i) => c.style.setProperty('--i', i));
  wrap.appendChild(fail);
  let failedAt = start;
  wv.addEventListener('did-fail-load', (e) => {
    if (!e.isMainFrame || e.errorCode === -3) return; // -3: a load cut short by the next one (a redirect, a click), not a failure
    failedAt = /^https:\/\/claude\.ai(\/|$)/.test(e.validatedURL || '') ? e.validatedURL : here;
    fail.querySelector('.empty').textContent = `Check your internet connection, then try again.${e.errorDescription ? ` (${e.errorDescription})` : ''}`;
    loader.classList.add('gone');
    fail.hidden = false;
    win.setSub('offline');
  });
  // any new load (Retry, Reload, Back) takes the message away; the loader shows again until the page is up
  wv.addEventListener('did-start-loading', () => { if (fail.hidden) return; fail.hidden = true; loader.classList.remove('gone'); });
  fail.querySelector('button').onclick = () => wv.loadURL(failedAt);
  wv.addEventListener('page-title-updated', (e) => win.setSub(String(e.title || '').replace(/\s*[-|·]\s*Claude\s*$/i, '').slice(0, 60)));
  let here = start;
  wv.addEventListener('did-navigate', (e) => (here = e.url));
  wv.addEventListener('did-navigate-in-page', (e) => (here = e.url));

  const bBack = btn(win.actions, ICONS.back, 'Back', () => { if (wv.canGoBack()) wv.goBack(); });
  const bNew = btn(win.actions, ICONS.plus, 'New chat', () => wv.loadURL(HOME));
  const bReload = btn(win.actions, ICONS.refresh, 'Reload', () => wv.reload());
  const bOut = btn(win.actions, ICONS.external || ICONS.spark, 'Open in your browser', () => bridge.openExternal(here));
  return {
    get reopenOpts() { return { url: here }; },
    onOpenAgain(o) { if (o?.url && /^https:\/\/claude\.ai(\/|$)/.test(o.url)) wv.loadURL(o.url); },
    unmount() { [bBack, bNew, bReload, bOut].forEach((b) => b.remove()); },
  };
}
