// Huddle: the screen for a call with Lyra and Atlas together (src/huddle.js runs the call, src/conductor.js decides
// who speaks). Three seats (Claude, Lyra, Atlas) showing who is speaking or listening, live captions, what Claude is
// working on (with the full result), and what has gone to Google's Gemini. Works on any screen: the call itself runs
// in the window that started it and shares what this shows through localStorage.
import { huddleView, onHuddleView, huddleControl } from '../huddle.js';
import { PERSONAS } from '../personas.js';
import { renderMarkdown } from '../markdown.js';
import { settings } from '../store.js';
import { el } from '../el.js';

const time = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const SEATS = ['claude', 'lyra', 'atlas'];

export function HuddleApp(body, { win }) {
  body.innerHTML = `<div class="huddle">
    <div class="hd-top"><div class="hd-status"></div><div class="hd-btns">
      <button class="btn hd-cut" title="Stop whoever is speaking and open the mic (⌃⌥K from any app)">Cut in <small>⌃⌥K</small></button>
      <button class="btn hd-pause" hidden></button>
      <button class="btn hd-go"></button></div></div>
    <div class="hd-seats">${SEATS.map((id) => { const p = PERSONAS[id]; return `<div class="hd-seat" data-seat="${id}" style="--who:${p.color}"><div class="hd-avatar"><span>${p.name[0]}</span></div><b>${p.name}</b><small class="hd-state"></small></div>`; }).join('')}</div>
    <div class="hd-mic"><i></i><span></span><em class="hd-turn"></em></div>
    <div class="hd-main">
      <div class="hd-captions scroll"></div>
      <div class="hd-side scroll"><div class="hd-label">Claude's work</div><div class="hd-jobs"></div>
        <div class="hd-label">Sent to Gemini</div><div class="hd-sent"></div>
        <label class="hd-chip"><button class="toggle hd-chipin"></button><span>Let them chip in once when something important comes up</span></label></div>
    </div>
    <small class="hd-note">Your voice goes to Google's Gemini, to the session of whichever of them you are talking to; what each says reaches the other as text. Claude does the real work on this Mac, and sending, deleting or buying still waits for Allow on screen.</small>
  </div>`;
  const $ = (s) => body.querySelector(s);
  const caps = $('.hd-captions'), jobsEl = $('.hd-jobs'), sentEl = $('.hd-sent');
  const drawn = new Map(); // job id → its rendered result, so Markdown isn't redrawn on every update
  let v = huddleView(), stuck = true;

  $('.hd-cut').onclick = () => huddleControl.cut();
  $('.hd-pause').onclick = () => huddleControl.pauseResume();
  $('.hd-go').onclick = () => (v.on ? huddleControl.end() : huddleControl.start());
  $('.hd-chipin').onclick = () => huddleControl.chipIn(!(v.chipIn));
  caps.addEventListener('scroll', () => { stuck = caps.scrollHeight - caps.scrollTop - caps.clientHeight < 40; });

  function draw() {
    const on = !!v.on;
    body.querySelector('.huddle').classList.toggle('on', on);
    $('.hd-status').innerHTML = '';
    const st = el('div', 'hd-title');
    st.append(el('b', '', on ? (v.paused ? 'Paused' : 'On the call') : 'Lyra and Atlas, together'), el('small', '', on
      ? (v.paused ? 'Press Carry on, either mic in the top bar, or ⌃⌥L.' : 'Say a name to talk to one of them, or "both of you". "That\'s all" ends it.')
      : 'Lyra and Atlas together. Press Start to call them both.'));
    $('.hd-status').append(st);
    $('.hd-go').textContent = on ? 'End' : 'Start';
    $('.hd-go').classList.toggle('danger', on);
    $('.hd-cut').disabled = !on;
    const pb = $('.hd-pause'); pb.hidden = !on || !v.paused; pb.textContent = 'Carry on';
    win.setSub?.(on ? (v.paused ? 'paused' : v.phase || '') : '');

    for (const id of SEATS) {
      const s = v.seats?.[id] || { state: 'off', label: '' };
      const seat = body.querySelector(`[data-seat="${id}"]`);
      seat.dataset.state = s.state;
      seat.classList.toggle('floor', on && v.floor === id);
      seat.querySelector('.hd-state').textContent = s.label;
    }
    const mic = $('.hd-mic');
    mic.dataset.mic = v.mic || 'off';
    mic.querySelector('span').textContent = { open: `Mic open: talking to ${PERSONAS[v.floor]?.name || 'them'}`, closed: 'Mic closed while they speak (Cut in to talk)', paused: 'Mic paused', off: 'Mic off' }[v.mic || 'off'];
    mic.querySelector('.hd-turn').textContent = v.turn ? `${v.turn.talk ? 'Talking it over · ' : ''}turn ${Math.min(v.turn.n + 1, v.turn.max)} of ${v.turn.max}` : '';

    // captions
    caps.replaceChildren(...(v.captions || []).map((c) => {
      const p = PERSONAS[c.who];
      const row = el('div', `hd-cap ${c.who}${c.live ? ' live' : ''}`);
      if (p) row.style.setProperty('--who', p.color);
      if (c.who !== 'note') {
        const who = c.who === 'user' ? `You${c.to ? ` → ${PERSONAS[c.to]?.name || ''}` : ''}` : p?.name || '';
        row.append(el('b', '', who));
      }
      row.append(el('span', '', c.text || (c.live ? '…' : '')));
      return row;
    }));
    if (!(v.captions || []).length) caps.append(el('div', 'hd-empty', on ? 'Listening…' : 'Captions appear here during a Huddle.'));
    if (stuck) caps.scrollTop = caps.scrollHeight;

    // Claude's jobs
    const jobs = v.jobs || [];
    jobsEl.replaceChildren(...jobs.map((j) => {
      const box = el('div', `hd-job ${j.status}`);
      const head = el('div', 'hd-job-head');
      head.append(el('i'), el('span', '', `${PERSONAS[j.by]?.name || 'Someone'} asked · ${time(j.at)}`), el('em', '', j.status === 'working' ? 'Working…' : j.status === 'failed' ? 'Couldn\'t' : j.status === 'stopped' ? 'Stopped' : 'Done'));
      box.append(head, el('div', 'hd-job-req', j.request));
      if (j.result) {
        const key = `${j.id}:${j.result.length}`;
        let res = drawn.get(key);
        if (!res) { res = el('div', 'hd-job-res md'); renderMarkdown(res, j.result); drawn.set(key, res); }
        box.append(res);
      }
      return box;
    }));
    if (!jobs.length) jobsEl.append(el('small', 'hd-empty', 'Nothing handed to Claude yet.'));
    sentEl.replaceChildren(...(v.sent || []).slice().reverse().map((s) => { const r = el('div', 'hd-sent-row'); r.append(el('small', '', time(s.at)), el('span', '', s.text)); return r; }));
    if (!(v.sent || []).length) sentEl.append(el('small', 'hd-empty', on ? 'Nothing yet.' : 'Nothing is sent until a Huddle starts.'));
    $('.hd-chipin').classList.toggle('on', v.chipIn !== false);
    if (v.error && !on) caps.append(el('div', 'hd-cap note hd-err', v.error));
  }
  draw();
  const off = onHuddleView((nv) => { v = nv; draw(); });
  const offS = settings.subscribe((p) => { if ('huddleChipIn' in p) { v = huddleView(); draw(); } });
  return { unmount: () => { off(); offS?.(); } };
}
