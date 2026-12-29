// The box for a typed question: Return asks, Esc or clicking elsewhere closes it (comet/overlay.js opens it)
const input = document.querySelector('input');
document.querySelector('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (text) window.comet.ask(text); else window.comet.close();
});
addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); window.comet.close(); } });
window.comet.on((m) => {
  if (m.t !== 'open') return;
  const css = document.documentElement.style;
  css.setProperty('--accent', m.accent); css.setProperty('--accent-2', m.accent2);
  input.value = '';
  input.focus();
});
window.comet.ready();
