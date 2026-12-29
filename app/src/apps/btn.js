// A small icon button in a window's title bar (win.actions), shared by the panels.
export function btn(host, icon, title, onClick) {
  const b = document.createElement('button');
  b.className = 'icon-btn'; b.title = title; b.innerHTML = icon; b.onclick = onClick;
  host.appendChild(b);
  return b;
}
