// Orbit on the phone (docs/PHONE.md). Served by the Mac (phone/server.js) to paired phones on the tailnet.
// This file: starting up, the tab bar, the keyboard, and passing live events to the page on screen.
import { h, icon, nav, toast, sheet, btn, act, fail, allowSheet, none } from './ui.js';
import { session, startLive, stop, onLive, live, get } from './net.js';
import { pairScreen } from './pair.js';
import { todayPage } from './today.js';
import { chatsPage, openChat } from './chat.js';
import { tasksPage } from './tasks.js';
import { mailPage } from './mail.js';
import { morePage } from './more.js';
import { voiceButton } from './voice.js';

const TABS = [['today', 'Today', todayPage], ['chat', 'Chat', chatsPage], ['tasks', 'Tasks', tasksPage], ['mail', 'Mail', mailPage], ['more', 'More', morePage]];
const app = document.getElementById('app');

// over plain HTTP browsers have no clipboard for scripts: the old way still works from a tap (rich.js's Copy buttons)
if (!navigator.clipboard) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => {
    const t = h('textarea', { value: String(text), readonly: true, css: { position: 'fixed', opacity: '0', 'font-size': '16px' } });
    document.body.append(t);
    t.select(); t.setSelectionRange(0, t.value.length);
    const ok = document.execCommand('copy');
    t.remove();
    if (!ok) throw new Error('Not copied');
  } } });
}

// the keyboard covers the page on iOS instead of making it shorter: --kb is how much of it is covered
const vv = window.visualViewport;
if (vv) {
  const fit = () => {
    const kb = vv.scale > 1.05 ? 0 : Math.max(0, Math.round(document.documentElement.clientHeight - vv.height));
    const up = kb > 90;
    document.body.style.setProperty('--kb', `${up ? kb : 0}px`);
    if (document.body.classList.toggle('kb-up', up) && vv.offsetTop > 0) scrollTo(0, 0); // iOS pushes the page up as well
    nav.top()?.fit?.();
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
}

// ---------------------------------------------------------------- the tabs
let bar = null, offline = null, booted = false;
function dot(tab, n) {
  const b = bar?.querySelector(`[data-tab="${tab}"]`);
  if (!b) return;
  b.querySelector('.p-dot')?.remove();
  if (n) b.append(h('span', { class: 'p-dot', 'aria-label': `${n} new` }, String(n)));
}
let unread = 0;
function shell() {
  const pages = h('div', { class: 'p-pages' });
  offline = h('div', { class: 'p-offline', role: 'status' }, 'Can’t reach your Mac. Trying again…');
  bar = h('nav', { class: 'p-bar glass', 'aria-label': 'Orbit' }, h('span', { class: 'p-pill' }),
    TABS.map(([k, name]) => h('button', { type: 'button', 'data-tab': k, onclick: () => nav.go(k) }, icon(k), h('span', {}, name))));
  app.replaceChildren(pages, offline, voiceButton(), bar); // the microphone: Lyra's or Atlas's live voice (voice.js)
  nav.init({
    host: pages, bar, roots: Object.fromEntries(TABS.map(([k, , make]) => [k, { make }])),
    onTab: (name) => {
      bar.style.setProperty('--at', TABS.findIndex(([k]) => k === name));
      bar.querySelectorAll('button').forEach((b) => { const on = b.dataset.tab === name; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
      if (name === 'chat') { unread = 0; dot('chat', 0); }
    },
  });
  nav.go('today');
}

// ---------------------------------------------------------------- Allow cards for what Claude wants to do in a chat from here
const asked = new Set();
let asking = false, more = false; // more: something changed while one was being asked
async function confirms() {
  more = true;
  if (asking) return;
  asking = true;
  try {
    while (more) {
      more = false;
      const next = (await get('confirms')).find((c) => !asked.has(c.id));
      if (!next) continue;
      asked.add(next.id);
      more = true;
      const yes = await allowSheet(next);
      try { toast(await get('confirm', yes?.change ? { id: next.id, yes: false, change: yes.change } : { id: next.id, yes }), '', 2200); } catch (e) { fail(e); if (e.offline) { asked.delete(next.id); break; } } // it didn't reach the Mac: asked again
    }
  } catch { /* offline: asked again when the phone is back */ } finally { asking = false; }
}

// ---------------------------------------------------------------- what happens on the Mac
let ringing = false;
onLive(async (type, d) => {
  if (!booted) return;
  if (type === 'unpaired') { booted = false; stop(); return void location.reload(); }
  if (type === 'online') { if (d) offline.classList.remove('on'); return; }
  if (type === 'hello') { confirms(); if (away) { away = false; nav.top()?.refresh?.(); } return; }
  if (type === 'confirms') return void confirms();
  nav.top()?.on?.(type, d);
  if (type === 'done' && nav.top()?.chat !== d.chat) {
    if (nav.tab !== 'chat') dot('chat', ++unread);
    toast(d.text || 'Finished', d.title, 5000, () => openChat(d.chat, d.title));
  }
  if (type === 'notice') {
    if (d.kind !== 'alarm') return void toast(d.text, d.title, 6000);
    if (ringing) return;
    ringing = true;
    await sheet(d.title || 'Alarm', (close) => [h('p', {}, d.text), btn('Stop the alarm', async () => { if (await act('stop_alarm')) close(); }, 'main wide')]);
    ringing = false;
  }
});
// a moment without the Mac is normal (the phone just woke up); longer than that is said
let missed = 0, away = false;
setInterval(() => {
  if (!booted || document.hidden) { missed = 0; return; }
  missed = live.online ? 0 : missed + 1;
  if (missed > 1) { away = true; offline.classList.add('on'); }
}, 2500);
document.addEventListener('visibilitychange', () => { if (document.hidden) away = true; }); // back on screen: read it again

// ---------------------------------------------------------------- starting
async function boot() {
  let s;
  clearTimeout(boot.t);
  try { s = await session(); } catch (e) {
    if (booted) return;
    app.replaceChildren(h('div', { class: 'p-pair' }, h('div', { class: 'p-orb' }), none(e.message, btn('Try again', boot, 'main'))));
    clearTimeout(boot.t); boot.t = setTimeout(boot, 6000);
    return;
  }
  clearTimeout(boot.t);
  if (booted) return;
  if (!s.paired) return pairScreen(app, boot);
  booted = true;
  shell();
  startLive();
}
if (window.isSecureContext && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
boot();
