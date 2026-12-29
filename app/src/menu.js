// Glass right-click menus.
import { sound } from './sounds.js';

let open = null;
export function closeMenu() {
  if (!open) return;
  const m = open; open = null;
  m.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.96)' }], { duration: 120, fill: 'forwards' }).finished.then(() => m.remove());
}

export const menuOpen = () => !!open;

// items: [{ label, hint?, run, hand? }] or 'sep'. hand: a mid-air pinch may press it (src/hand-safety.js still refuses
// risky words); everything else in a menu needs the mouse.
export function showMenu(x, y, items) {
  closeMenu();
  const m = document.createElement('div');
  m.className = 'ctx-menu glass';
  for (const it of items) {
    if (it === 'sep') { m.appendChild(Object.assign(document.createElement('div'), { className: 'ctx-sep' })); continue; }
    const b = document.createElement('button');
    b.innerHTML = '<span></span><kbd></kbd>';
    b.firstChild.textContent = it.label;
    b.lastChild.textContent = it.hint || '';
    if (it.hand) b.dataset.hand = 'ok';
    b.onclick = () => { closeMenu(); sound('click'); it.run(); };
    m.appendChild(b);
  }
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  m.style.transformOrigin = `${x - parseFloat(m.style.left)}px ${y - parseFloat(m.style.top)}px`;
  open = m;
}

addEventListener('pointerdown', (e) => { if (open && !open.contains(e.target)) closeMenu(); }, true);
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
addEventListener('blur', closeMenu);
