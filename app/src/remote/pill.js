// Shows what a hand just did over another app (remote/index.js says what)
const ICONS = {
  hand: 'M8 12V5.5a1.5 1.5 0 0 1 3 0V11m0-6.5a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0v7.5a7 7 0 0 1-7 7c-2.6 0-4-1.200-5.200-3.200L3.200 13.800a1.500 1.500 0 0 1 2.500-1.600L8 14.500',
  play: 'M5 5l8 7-8 7zM17 5v14M21 5v14',
  next: 'M5 5l9 7-9 7zM19 5v14',
  previous: 'M19 5l-9 7 9 7zM5 5v14',
  up: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM18 9v6M15 12h6',
  down: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15 12h6',
  mute: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5',
  scroll: 'M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4',
  voice: 'M12 4a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V7a3 3 0 0 1 3-3zM5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3',
};
const pill = document.getElementById('pill'), icon = document.getElementById('icon'), text = document.getElementById('text'), svg = icon.ownerSVGElement;
window.remote.on((s) => {
  pill.classList.toggle('on', !!s);
  if (!s) return;
  if (/^#[0-9a-f]{6}$/i.test(s.accent || '')) document.documentElement.style.setProperty('--accent', s.accent);
  icon.setAttribute('d', ICONS[s.icon] || ICONS.hand);
  text.textContent = s.text;
  pill.classList.toggle('soft', !!s.soft);
  if (s.icon === 'scroll') return;
  svg.style.setProperty('--from', s.icon === 'next' ? '-8px' : s.icon === 'previous' ? '8px' : '0');
  svg.classList.remove('tick'); void svg.getBoundingClientRect(); svg.classList.add('tick');
});
