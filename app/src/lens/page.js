// Straighten: four corners dragged (or moved with the arrow keys) onto a page's corners; it comes out flat and cropped.
import { h, dialog } from '../create/dom.js';
import { goodQuad, quadSize, straighten } from './vision.js';
import { toCanvas, toJpeg } from './camera.js';

const NAMES = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];

function turned(c) { // a quarter turn to the right
  const t = Object.assign(document.createElement('canvas'), { width: c.height, height: c.width }), g = t.getContext('2d');
  g.translate(c.height, 0); g.rotate(Math.PI / 2); g.drawImage(c, 0, 0);
  return t;
}

// → the straightened picture as a data: address, or null
export async function straightenDialog(host, url) {
  let canvas = await toCanvas(url), quad;
  const start = () => { const { width: w, height: k } = canvas, m = 0.05; quad = [{ x: w * m, y: k * m }, { x: w * (1 - m), y: k * m }, { x: w * (1 - m), y: k * (1 - m) }, { x: w * m, y: k * (1 - m) }]; };
  start();
  const NS = 'http://www.w3.org/2000/svg';
  const poly = document.createElementNS(NS, 'polygon'), svg = document.createElementNS(NS, 'svg');
  svg.appendChild(poly); svg.setAttribute('preserveAspectRatio', 'none');
  const stage = h('div', { class: 'ln-page' });
  const note = h('p', { class: 'cr-dlg-text' }, 'Drag the corners onto the page’s corners. For a plain crop, keep them square.');
  const dots = NAMES.map((name, i) => {
    const b = h('button', { type: 'button', class: 'ln-dot', 'aria-label': `${name} corner: arrow keys move it`, title: name });
    b.onpointerdown = (e) => { e.preventDefault(); b.focus(); b.setPointerCapture(e.pointerId); b.classList.add('held'); };
    b.onpointermove = (e) => {
      if (!b.hasPointerCapture(e.pointerId)) return;
      const r = stage.getBoundingClientRect();
      move(i, (e.clientX - r.left) / r.width * canvas.width, (e.clientY - r.top) / r.height * canvas.height);
    };
    b.onpointerup = b.onpointercancel = () => b.classList.remove('held');
    b.onkeydown = (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      const k = canvas.width / 400 * (e.shiftKey ? 6 : 1);
      move(i, quad[i].x + d[0] * k, quad[i].y + d[1] * k);
    };
    return b;
  });
  function move(i, x, y) {
    quad[i] = { x: Math.max(0, Math.min(canvas.width, x)), y: Math.max(0, Math.min(canvas.height, y)) };
    draw();
  }
  function draw() {
    svg.setAttribute('viewBox', `0 0 ${canvas.width} ${canvas.height}`);
    poly.setAttribute('points', quad.map((p) => `${p.x},${p.y}`).join(' '));
    const ok = goodQuad(quad);
    svg.classList.toggle('bad', !ok);
    dots.forEach((b, i) => { b.style.left = `${quad[i].x / canvas.width * 100}%`; b.style.top = `${quad[i].y / canvas.height * 100}%`; });
  }
  function lay() { stage.replaceChildren(canvas, svg, ...dots); stage.style.setProperty('--ar', canvas.width / canvas.height); draw(); }
  lay();
  const tools = h('div', { class: 'ln-page-tools' },
    h('button', { type: 'button', class: 'btn', onclick: () => { canvas = turned(canvas); start(); lay(); } }, 'Turn'),
    h('button', { type: 'button', class: 'btn', onclick: () => { start(); draw(); } }, 'Reset corners'));
  return dialog(host, {
    title: 'Straighten and crop', wide: true,
    body: () => h('div', { class: 'ln-page-body' }, h('div', { class: 'ln-page-fit' }, stage), note, tools),
    buttons: [{ label: 'Cancel', value: () => null }, { label: 'Use this', kind: 'primary', value: () => {
      if (!goodQuad(quad)) { note.textContent = 'The corners cross over each other: put them round the page in order.'; return undefined; }
      const { w, h: k } = quadSize(quad);
      const src = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      const out = Object.assign(document.createElement('canvas'), { width: w, height: k });
      out.getContext('2d').putImageData(new ImageData(straighten(src, quad, w, k), w, k), 0, 0);
      return toJpeg(out, 0.9);
    } }],
  });
}
