// Dive's pill (comet/dive.js shows it): what Claude heard, the step it is on, and Stop. Return sends what is typed.
const $ = (id) => document.getElementById(id);
const pill = $('pill'), state = $('state'), step = $('step'), text = $('text'), form = $('form'), input = $('input');
const SPEEDS = ['Fast', 'Balanced', 'Careful'];
const HEAD = { listening: 'Listening', working: 'Working', typing: 'Type a request', done: 'Dive' };
let phase = 'idle';

window.dive.on((m) => {
  if (m.accent) document.documentElement.style.setProperty('--accent', m.accent);
  if (m.speed) $('speed').textContent = m.speed;
  if (m.t === 'words') { text.textContent = m.text; return; }
  if (m.t !== 'state') return;
  if (m.phase) {
    phase = m.phase;
    pill.className = phase;
    state.textContent = HEAD[phase] || 'Dive';
    form.hidden = phase !== 'typing';
    text.hidden = phase === 'typing';
    $('stop').textContent = phase === 'working' ? 'Stop' : 'Close';
    $('mode').textContent = phase === 'typing' ? '🎙' : '⌨';
    $('mode').title = phase === 'typing' ? 'Talk instead (⌘D)' : 'Type instead (⌃⌥⇧D)';
    if (phase === 'typing') { input.value = ''; setTimeout(() => input.focus(), 30); }
  }
  if (m.text != null) text.textContent = m.text;
  if (m.step != null) { step.textContent = m.step; step.classList.remove('tick'); void step.offsetWidth; step.classList.add('tick'); }
});
form.addEventListener('submit', (e) => { e.preventDefault(); window.dive.typed(input.value); });
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); window.dive.stop(); }
  if (e.key.toLowerCase() === 'd' && e.metaKey) { e.preventDefault(); window.dive.voice(); }
});
$('stop').onclick = () => window.dive.stop();
$('mode').onclick = () => (phase === 'typing' ? window.dive.voice() : window.dive.type());
$('speed').onclick = () => { const next = SPEEDS[(SPEEDS.indexOf($('speed').textContent) + 1) % 3]; window.dive.speed(next.toLowerCase()); };
window.dive.ready();
