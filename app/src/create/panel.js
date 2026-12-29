// Create: the user's workshop. The panel round the 3D table: projects and parts on the left, the chosen part's card on the
// right, Marks along the bottom, the vision board behind the other tab, and every way of controlling it (mouse,
// trackpad, keyboard, and Hand controls through claimHands).
//   scene.js     the 3D table                 model.js     what a project is, and changing it
//   shapes.js    the parts library            projects.js  loading, saving, undo
//   board.js     the vision board             starters.js  the first projects (none)
import { settings } from '../store.js';
import { bridge } from '../bridge.js';
import { sound as uiSound } from '../sounds.js';
import { showMenu } from '../menu.js';
import { h, ask, dialog, confirmDelete } from './dom.js';
import { Projects } from './projects.js';
import { createBoard } from './board.js';
import * as M from './model.js';
import { SHAPES, SHAPE_GROUPS, MATERIALS, materialOf, known, sizesOf, shapeBox, partBox, joinBoxes } from './shapes.js';

// how the whole model is drawn, whatever its parts' tags say (LOOKS in scene.js); kept in settings.createView
const VIEWS = [['blueprint', 'Blueprint', 'Every part as lines of light'], ['real', 'Real life', 'Every part in real materials, on a lit table'], ['xray', 'X-ray', 'See through everything; the chosen part is solid']];

const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
  explode: svg('<rect x="9" y="9" width="6" height="6" rx="1.2"/><path d="M7 7 3.5 3.5M17 7l3.5-3.5M7 17l-3.5 3.5M17 17l3.5 3.5M3.5 7V3.5H7M17 3.5h3.5V7M20.5 17v3.5H17M7 20.5H3.5V17"/>'),
  gather: svg('<rect x="9" y="9" width="6" height="6" rx="1.2"/><path d="M3.5 3.5 7 7M20.5 3.5 17 7M3.5 20.5 7 17M20.5 20.5 17 17M7 4v3H4M17 4v3h3M7 20v-3H4M17 20v-3h3"/>'),
  undo: svg('<path d="M8.5 5 4.5 9l4 4"/><path d="M4.5 9H14a5.5 5.5 0 0 1 0 11h-4"/>'),
  redo: svg('<path d="m15.5 5 4 4-4 4"/><path d="M19.5 9H10a5.5 5.5 0 0 0 0 11h4"/>'),
  view: svg('<circle cx="12" cy="12" r="3"/><path d="M4 8.5V5.5A1.5 1.5 0 0 1 5.5 4h3M15.5 4h3A1.5 1.5 0 0 1 20 5.5v3M20 15.5v3a1.5 1.5 0 0 1-1.5 1.5h-3M8.5 20h-3A1.5 1.5 0 0 1 4 18.5v-3"/>'),
  sound: svg('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>'),
  mute: svg('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>'),
  keys: svg('<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M8 14h8"/>'),
  list: svg('<path d="M4 6h16M4 12h16M4 18h10"/>'),
};
const KEYS = [
  ['Drag the desk', 'Turn the model (or right-drag, or two fingers on a trackpad)'], ['Drag a part', 'Pull it off; let go near its place and it clicks back in'],
  ['Scroll wheel or pinch', 'Zoom'], ['Click', 'Choose a part; click again for the one behind it'],
  ['← → ↑ ↓', 'Turn the model'], ['+  −  0', 'Zoom in, out, and back to the start'], ['[  ]', 'Previous or next part'], ['Enter', 'Take the chosen part off, or put it back'],
  ['⇧ and arrows', 'Move the chosen part'], ['B', 'Next view: blueprint, real life, X-ray'], ['E', 'Explode, or put together again'], ['A', 'Put every part back'], ['S', 'Next status: idea, to buy, owned, built'],
  [',  .', 'Previous or next Mark'], ['N', 'Add a part'], ['Delete', 'Remove the chosen part'], ['V', 'Vision board'], ['⌘Z  ⇧⌘Z', 'Undo, redo'], ['M', 'Sounds on or off'], ['Esc', 'Let go of the part'],
  ['Hands: pinch and hold', 'On a part: pull it off. On the desk: turn the model'], ['Hands: both pinching', 'Spread to explode, close to reassemble, twist to turn'], ['Hands: two fingers up', 'Up and down zooms, side to side turns'],
];
const num = (v) => (v.trim() === '' || !Number.isFinite(+v) ? null : +v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function mountCreate(body, { win, toast }) {
  const sound = (name) => { if (settings.get('createSounds')) uiSound(name); };
  const S = { id: null, part: null, tab: 'desk', list: true, shapeOpen: false, spread: false, shown: '', dead: false, wanted: null };
  let stage = null, release = null;

  // ---------------------------------------------------------------- the panel's bones
  const leads = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); leads.setAttribute('class', 'cr-leads');
  const calls = h('div', { class: 'cr-calls' });
  const stageEl = h('div', { class: 'cr-stage', tabindex: '0', role: 'application', 'aria-label': 'The 3D table. Arrow keys turn it, square brackets choose a part, E spreads the parts out.' }, leads, calls);
  const notice = h('div', { class: 'cr-notice', role: 'status' }, 'Warming up the projector…');
  const left = h('aside', { class: 'cr-left' }), cardEl = h('aside', { class: 'cr-card scroll', 'aria-label': 'The chosen part' }), marksEl = h('div', { class: 'cr-marks' });
  const titleEl = h('div', { class: 'cr-title' }), plateEl = h('div', { class: 'cr-plate' });
  const tool = (icon, label, run) => h('button', { class: 'icon-btn', title: label, 'aria-label': label, 'data-hand': 'ok', html: icon, onclick: run });
  const T = {
    list: tool(I.list, 'Projects and parts list', () => { S.list = !S.list; arrange(); }),
    explode: tool(I.explode, 'Explode (E)', () => explode()),
    undo: tool(I.undo, 'Undo (⌘Z)', () => undo()), redo: tool(I.redo, 'Redo (⇧⌘Z)', () => redo()),
    view: tool(I.view, 'Reset the view (0)', () => { stage?.resetView(); sound('crSelect'); }),
    mute: tool(I.sound, 'Sounds (M)', () => mute()), keys: tool(I.keys, 'Controls', () => showKeys()),
  };
  const tabs = h('div', { class: 'seg cr-tabs' }, [['desk', 'Workbench'], ['board', 'Vision board']].map(([id, label]) => h('button', { 'data-tab': id, 'data-hand': 'ok', onclick: () => setTab(id) }, label)));
  const viewsEl = h('div', { class: 'seg cr-views', role: 'group', 'aria-label': 'How the model looks', onpointerenter: () => stage?.prepare() }, VIEWS.map(([id, label, hint]) => h('button', { 'data-view': id, 'data-hand': 'ok', title: `${hint} (B for the next view)`, onclick: () => setView(id) }, label)));
  const deskEl = h('div', { class: 'cr-desk' }, stageEl, h('div', { class: 'cr-scan' }), h('div', { class: 'cr-corners' }, h('i'), h('i'), h('i'), h('i')), notice, plateEl, viewsEl, left, cardEl, marksEl);
  const boardEl = h('section', { class: 'cr-board', 'aria-label': 'Vision board' });
  const root = h('div', { class: 'create' }, h('header', { class: 'cr-top' }, T.list, titleEl, tabs, h('div', { class: 'cr-tools' }, T.explode, T.undo, T.redo, T.view, T.mute, T.keys)), deskEl, boardEl);
  body.append(root);

  // ---------------------------------------------------------------- what is on show
  const store = new Projects({
    onNote: (text) => toast(text, 'Create', 7000),
    onChange(what, id, by) {
      if (S.dead) return;
      if (what === 'list' && !store.get(S.id)) return open(store.list[0]?.id || null);
      if (id !== S.id) return drawLeft();
      draw(by);
    },
  });
  const project = () => store.get(S.id);
  const version = () => { const p = project(); return p && M.versionOf(p); };
  const chosen = () => { const v = version(); return v && S.part ? M.partOf(v, S.part) : null; };
  const change = (fn, key) => store.change(S.id, fn, key);
  const changePart = (fn, key) => { const id = S.part; return change((p, v) => { const x = M.partOf(v, id); return x ? fn(x, v, p) : false; }, key && `${id}:${key}`); };
  const board = createBoard(boardEl, { store, id: () => S.id, toast, sound });

  function open(id, { quiet = false } = {}) {
    S.id = id; S.part = null; S.spread = false; S.shown = '';
    if (id && settings.get('createLast') !== id) settings.set({ createLast: id });
    stage?.explode(0, false);
    if (!quiet) sound('crAssemble');
    draw('open');
  }
  function select(id, { quiet = false } = {}) {
    if (id === S.part) return;
    S.part = id;
    stage?.select(id);
    if (!quiet && id) sound('crSelect');
    drawLeft(); drawCard(); arrange(); drawCalls();
  }
  // by: 'open' | 'here' (a change made in this panel) | 'undo' | 'elsewhere'
  function draw(by) {
    const p = project(), v = version();
    if (S.part && !(v && M.partOf(v, S.part))) S.part = null;
    drawTop(); drawLeft(); drawCard(by); drawMarks(); drawPlate();
    if (S.tab === 'board') board.draw(by);
    showOnDesk(by);
    arrange();
    win.setSub(p ? p.name : '');
  }
  // the 3D model follows only what it can show: typing a note or changing a tag doesn't rebuild it
  function showOnDesk(by) {
    const p = project(), v = version();
    if (!stage) return;
    if (!v) { stage.setVersion({ id: '', parts: [], links: [], apart: {} }, { fresh: true, versions: [] }); return; }
    const bare = (x) => [x.id, x.apart, x.links.map((l) => [l.from, l.to]), x.parts.map((q) => [q.id, q.shape, q.pos, q.rot, materialOf(q)])];
    const now = JSON.stringify([S.id, bare(v), p.versions.map((x) => (x === v ? x.id : bare(x)))]);
    if (now !== S.shown) {
      const which = `${S.id}/${v.id}`;
      stage.setVersion(v, { fresh: by === 'open' || which !== S.which, versions: p.versions });
      S.shown = now; S.which = which;
    }
    stage.select(S.part);
    makeCalls();
  }

  // ---------------------------------------------------------------- how the model looks: one view for all of it
  const viewNow = () => (VIEWS.some(([id]) => id === settings.get('createView')) ? settings.get('createView') : 'blueprint');
  function drawView() {
    const now = viewNow();
    viewsEl.querySelectorAll('button').forEach((b) => { b.classList.toggle('on', b.dataset.view === now); b.setAttribute('aria-pressed', String(b.dataset.view === now)); });
    root.classList.toggle('real', now === 'real');
    stage?.setAppearance(now);
  }
  function setView(id) { if (id === viewNow()) return; settings.set({ createView: id }); drawView(); sound('crSelect'); }

  // ---------------------------------------------------------------- top bar, plate and lists
  function drawTop() {
    const p = project(), hist = p && store.history(p.id);
    titleEl.replaceChildren(...(p ? [h('b', {}, p.name), h('span', { title: p.about }, p.about)] : [h('b', {}, 'Create')]));
    tabs.querySelectorAll('button').forEach((b) => { b.classList.toggle('on', b.dataset.tab === S.tab); b.setAttribute('aria-pressed', String(b.dataset.tab === S.tab)); });
    T.undo.disabled = !hist?.canUndo; T.redo.disabled = !hist?.canRedo;
    T.explode.innerHTML = S.spread ? I.gather : I.explode;
    T.explode.title = S.spread ? 'Put together again (E)' : 'Explode (E)';
    T.explode.classList.toggle('on', S.spread);
    T.mute.innerHTML = settings.get('createSounds') ? I.sound : I.mute;
    [T.explode, T.view].forEach((b) => { b.hidden = S.tab !== 'desk'; });
  }
  function drawPlate() {
    const p = project(), v = version();
    if (!v || !v.parts.length) return plateEl.replaceChildren();
    const [w, tall, d] = stage?.measure || [0, 0, 0];
    const cell = (k, x) => h('div', {}, h('small', {}, k), h('span', {}, x));
    plateEl.replaceChildren(cell('DRAWING', p.name), cell('ISSUE', `Mark ${M.roman(v.mark)}`), cell('SIZE', stage ? `${w} × ${d} × ${tall} mm` : '—'), cell('GRID', stage ? `${stage.mm} mm` : '—'));
  }
  function bar(s) { return h('div', { class: 'cr-bar', title: `${s.built} built, ${s.owned} owned, ${s.buy} to buy, ${s.idea} ideas` }, ['built', 'owned', 'buy', 'idea'].map((k) => s[k] > 0 && h('i', { class: k, style: `flex-grow: ${s[k]}` }))); }
  function drawLeft() {
    const p = project(), v = version(), had = left.contains(document.activeElement) ? document.activeElement.dataset.f : null, at = left.querySelector('.cr-parts')?.scrollTop || 0;
    const rows = store.list.map((x) => {
      const s = M.stats(M.versionOf(x)), on = x.id === S.id;
      return h('div', { class: `cr-proj${on ? ' on' : ''}` },
        h('button', { class: 'cr-proj-go', 'data-f': `p:${x.id}`, 'data-hand': 'ok', 'aria-current': on ? 'true' : null, onclick: () => { if (!on) open(x.id); } }, h('span', { class: 'cr-ring', style: `--p: ${Math.round(s.progress * 100)}` }), h('span', {}, x.name)),
        h('button', { class: 'cr-x', title: 'Rename, delete…', 'aria-label': `More for ${x.name}`, 'data-f': `m:${x.id}`, onclick: (e) => projectMenu(e.currentTarget, x) }, '⋯'));
    });
    const kids = [h('div', { class: 'cr-head' }, h('span', {}, 'Inventions'), h('button', { class: 'cr-x', title: 'New invention', 'aria-label': 'New invention', 'data-f': 'new', onclick: () => addProject() }, '+')), h('div', { class: 'cr-projs scroll' }, rows)];
    if (store.broken.length) kids.push(h('div', { class: 'cr-hint' }, `Left alone, because Orbit can't read ${store.broken.length === 1 ? 'it' : 'them'}: ${store.broken.map((b) => `${b.file} (${b.error})`).join(', ')}`));
    if (v) {
      const s = M.stats(v), cur = p.currency;
      kids.push(
        h('div', { class: 'cr-sum' }, bar(s),
          h('div', {}, h('b', {}, `${Math.round(s.progress * 100)}%`), h('span', {}, `${s.built} built, ${s.owned} owned, of ${s.parts}`)),
          h('div', {}, h('b', {}, M.money(s.cost, cur)), h('span', {}, `estimated${s.unknown ? `, ${s.unknown} unpriced` : ''}`)),
          h('small', {}, `${M.money(s.spent, cur)} for what you have, ${M.money(s.left, cur)} still to buy`)),
        h('div', { class: 'cr-head' }, h('span', {}, `Parts of Mark ${M.roman(v.mark)}`), h('button', { class: 'cr-x', title: 'Add a part (N)', 'aria-label': 'Add a part', 'data-f': 'add', onclick: () => addPart() }, '+')),
        h('div', { class: 'cr-parts scroll' }, v.parts.map((q) => h('button', { class: `cr-partrow ${q.status}${q.id === S.part ? ' on' : ''}${v.apart[q.id] ? ' off' : ''}`, 'data-f': `q:${q.id}`, 'data-hand': 'ok', 'aria-pressed': String(q.id === S.part), onclick: () => select(q.id === S.part ? null : q.id), onpointerenter: () => stage?.hover(q.id), onpointerleave: () => stage?.hover(null) }, h('i'), h('span', {}, q.name), v.apart[q.id] && h('small', {}, 'off'))),
          !v.parts.length && h('div', { class: 'cr-hint' }, 'No parts yet. Press + to pick one from the library.')));
    }
    left.replaceChildren(...kids);
    const parts = left.querySelector('.cr-parts'); if (parts) parts.scrollTop = at;
    if (had) left.querySelector(`[data-f="${CSS.escape(had)}"]`)?.focus({ preventScroll: true });
  }
  function drawMarks() {
    const p = project();
    if (!p) return marksEl.replaceChildren();
    const had = marksEl.contains(document.activeElement) ? document.activeElement.dataset.f : null;
    marksEl.replaceChildren(...p.versions.map((v) => {
      const s = M.stats(v), on = v.id === p.current;
      return h('div', { class: `cr-mark${on ? ' on' : ''}` },
        h('button', { class: 'cr-mark-go', 'data-f': `k:${v.id}`, 'data-hand': 'ok', 'aria-pressed': String(on), onclick: () => showMark(v.id) }, h('b', {}, `Mark ${M.roman(v.mark)}`), h('small', {}, v.note || `${s.parts} parts, ${M.money(s.cost, p.currency)}`), bar(s)),
        on && h('button', { class: 'cr-x', title: 'Note, delete…', 'aria-label': `More for Mark ${M.roman(v.mark)}`, 'data-f': `km:${v.id}`, onclick: (e) => markMenu(e.currentTarget, v) }, '⋯'));
    }), h('button', { class: 'cr-mark-new', 'data-f': 'knew', title: 'Copies this Mark, so you can change it and keep the old one', onclick: () => newMark() }, '+ Next Mark'));
    if (had) marksEl.querySelector(`[data-f="${CSS.escape(had)}"]`)?.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- the part card
  function drawCard(by) {
    const q = chosen(), v = version(), p = project(), focus = cardEl.contains(document.activeElement) ? document.activeElement : null;
    // what is being typed is already in the box
    if (q && by === 'here' && focus?.matches('input, textarea') && cardEl.dataset.part === q.id) return;
    const at = cardEl.scrollTop, had = focus?.dataset.f, same = cardEl.dataset.part === q?.id;
    cardEl.classList.toggle('on', !!q); cardEl.inert = !q;
    if (!q) { cardEl.dataset.part = ''; return; }
    cardEl.dataset.part = q.id;
    const text = (key, label, long, placeholder) => h('label', { class: 'cr-f' }, h('span', {}, label), h(long ? 'textarea' : 'input', { class: 'field', 'data-f': key, rows: long || null, placeholder, value: q[key], oninput: (e) => changePart((x) => { x[key] = e.target.value; }, key) }));
    const status = h('div', { class: 'cr-status', role: 'group', 'aria-label': 'Status' }, M.STATUSES.map((s) => h('button', { class: `${s.id}${q.status === s.id ? ' on' : ''}`, 'data-f': `s:${s.id}`, title: s.hint, 'aria-pressed': String(q.status === s.id), onclick: () => setStatus(s.id) }, s.label)));
    const wired = M.linksOf(v, q.id).map((l) => {
      const other = M.partOf(v, l.from === q.id ? l.to : l.from);
      return h('div', { class: 'cr-link-row' },
        h('button', { class: 'cr-link-go', 'data-f': `l:${l.id}`, onclick: () => select(other.id) }, h('i', { class: l.kind }), h('b', {}, other.name), h('small', {}, M.LINK_KINDS.find((k) => k.id === l.kind)?.label)),
        h('button', { class: 'cr-x', title: 'Remove this connection', 'aria-label': `Remove the connection to ${other.name}`, onclick: () => change((_p, w) => M.removeLink(w, l.id)) }, '×'),
        l.how && h('p', {}, l.how));
    });
    const shops = q.buy.map((b, i) => h('span', { class: 'cr-shop' }, b.url ? h('button', { title: b.url, onclick: () => bridge.openExternal(b.url) }, `${b.label || 'Link'} ↗`) : h('em', {}, b.label), h('button', { class: 'cr-x', title: 'Remove', 'aria-label': `Remove ${b.label}`, onclick: () => changePart((x) => { x.buy.splice(i, 1); }) }, '×')));
    const off = !!v.apart[q.id];
    const input = (key, value, set, extra = {}) => h('input', { class: 'field', type: 'number', 'data-f': key, value: value ?? '', ...extra, oninput: (e) => { const n = num(e.target.value); if (n !== null || extra.empty) changePart((x) => { set(x, n); }, key); } });
    const sizes = known(q.shape.type) ? (SHAPES[q.shape.type].sizes || []) : [], now = sizesOf(q.shape);
    const lib = h('select', { class: 'field', 'data-f': 'type', onchange: (e) => changePart((x) => { x.shape = { type: e.target.value }; }) },
      !known(q.shape.type) && h('option', { value: q.shape.type }, `${q.shape.type} (unknown here)`),
      SHAPE_GROUPS.map((g) => h('optgroup', { label: g }, Object.entries(SHAPES).filter(([, s]) => s.group === g).map(([id, s]) => h('option', { value: id }, s.label)))));
    lib.value = q.shape.type;
    const shape = h('details', { class: 'cr-shape', open: S.shapeOpen, ontoggle: (e) => { S.shapeOpen = e.target.open; } }, h('summary', { 'data-f': 'shape' }, 'Shape and place'),
      h('label', { class: 'cr-f' }, h('span', {}, 'Looks like'), lib),
      sizes.length > 0 && h('div', { class: 'cr-nums' }, sizes.map((s) => h('label', {}, h('span', {}, s.label), input(`z:${s.key}`, now[s.key], (x, n) => { x.shape[s.key] = clamp(n, s.min, s.max); }, { min: s.min, max: s.max, step: 'any' })))),
      known(q.shape.type) && SHAPES[q.shape.type].tint && h('label', { class: 'cr-f cr-colour' }, h('span', {}, 'Colour'), h('input', { type: 'color', 'data-f': 'color', value: /^#[0-9a-f]{6}$/i.test(q.shape.color || '') ? q.shape.color : SHAPES[q.shape.type].tint, oninput: (e) => changePart((x) => { x.shape.color = e.target.value; }, 'color') })),
      known(q.shape.type) && SHAPES[q.shape.type].tint && madeOf(q),
      h('div', { class: 'cr-nums' }, ['Across', 'Up', 'Forward'].map((l, i) => h('label', {}, h('span', {}, `${l}, mm`), input(`pos${i}`, q.pos[i], (x, n) => { x.pos[i] = clamp(n, -2000, 2000); }, { step: 1 })))),
      h('div', { class: 'cr-nums' }, ['Tilt', 'Turn', 'Roll'].map((l, i) => h('label', {}, h('span', {}, `${l}, °`), input(`rot${i}`, q.rot[i], (x, n) => { x.rot[i] = clamp(n, -360, 360); }, { step: 15 })))));
    cardEl.replaceChildren(
      h('div', { class: 'cr-card-top' }, h('input', { class: 'cr-name', 'data-f': 'name', 'aria-label': 'Name', maxlength: '80', value: q.name, oninput: (e) => changePart((x) => { x.name = e.target.value.trim() || 'Part'; }, 'name') }), h('button', { class: 'cr-x', title: 'Close (Esc)', 'aria-label': 'Close', onclick: () => { select(null); stageEl.focus({ preventScroll: true }); } }, '×')),
      status, text('does', 'What it does', 4, 'In plain words, what is this for?'),
      h('div', { class: 'cr-f' }, h('span', {}, 'How it connects'), wired.length ? wired : h('div', { class: 'cr-hint' }, 'Not connected to anything yet.'), v.parts.length > 1 && h('button', { class: 'btn cr-small', 'data-f': 'connect', onclick: () => connect(q) }, '+ Connection')),
      h('div', { class: 'cr-nums' }, h('label', {}, h('span', {}, `Cost each, ${p.currency} (estimate)`), input('cost', q.cost, (x, n) => { x.cost = n === null ? null : clamp(n, 0, 1e6); }, { min: 0, step: 'any', placeholder: 'Unknown', empty: true })), h('label', {}, h('span', {}, 'How many'), input('qty', q.qty, (x, n) => { x.qty = clamp(Math.round(n), 1, 999); }, { min: 1, step: 1 }))),
      h('div', { class: 'cr-f' }, h('span', {}, 'Where to buy'), h('div', { class: 'cr-shops' }, shops, h('button', { class: 'btn cr-small', 'data-f': 'shop', onclick: () => addShop() }, '+ Shop'))),
      text('notes', 'Notes', 3, 'Anything to remember'),
      shape,
      h('div', { class: 'cr-card-btns' }, h('button', { class: 'btn', 'data-f': 'off', 'data-hand': 'ok', onclick: () => takeOrPut() }, off ? 'Put back' : 'Take off'), h('button', { class: 'btn', 'data-f': 'dup', onclick: () => copyPart() }, 'Duplicate'), h('button', { class: 'btn danger', 'data-f': 'del', onclick: () => deletePart() }, 'Delete')));
    if (same) cardEl.scrollTop = at; else cardEl.scrollTop = 0;
    if (had && same) cardEl.querySelector(`[data-f="${CSS.escape(had)}"]`)?.focus({ preventScroll: true });
  }

  // what the part is made of, for Real life and X-ray; automatic goes by its colour, its name and its shape
  function madeOf(q) {
    const auto = MATERIALS[materialOf(q, true)]?.label;
    const pick = h('select', { class: 'field', 'data-f': 'material', onchange: (e) => changePart((x) => { if (e.target.value) x.shape.material = e.target.value; else delete x.shape.material; }) },
      h('option', { value: '' }, auto ? `Automatic (${auto.toLowerCase()})` : 'Automatic (from its colour)'), Object.entries(MATERIALS).map(([id, m]) => h('option', { value: id }, m.label)));
    pick.value = Object.hasOwn(MATERIALS, q.shape.material || '') ? q.shape.material : '';
    return h('label', { class: 'cr-f' }, h('span', {}, 'Made of (seen in Real life)'), pick);
  }

  // ---------------------------------------------------------------- doing things
  function setStatus(id) {
    const q = chosen();
    if (!q || q.status === id) return;
    const solid = M.isSolid(id) && !M.isSolid(q.status);
    changePart((x) => { x.status = id; });
    sound(solid ? 'crSolid' : 'crSelect');
    const v = version();
    if (id === 'built' && v.parts.length > 1 && v.parts.every((x) => x.status === 'built')) toast(`${project().name} Mark ${M.roman(v.mark)}: every part is built.`, 'Create', 6000);
  }
  function takeOrPut() {
    const q = chosen();
    if (!q) return;
    if (version().apart[q.id]) { change((_p, v) => M.snapPart(v, q.id)); sound('crSnap'); return; }
    const to = stage ? stage.nudge(q.id, 0, stage.spanOf(q.id) * 0.8 + 25) : [0, 50, 0];
    change((_p, v) => M.pullPart(v, q.id, to)); sound('crPull');
  }
  function putAllBack() {
    const v = version();
    if (!v) return;
    const off = Object.keys(v.apart).length;
    if (off) { change((_p, w) => M.snapAll(w)); toast(`${off} part${off === 1 ? '' : 's'} back in place.`, 'Create', 2200); }
    if (S.spread) explode(false); else if (off) sound('crAssemble');
  }
  function explode(on = !S.spread) {
    if (!version()?.parts.length || !stage) return;
    S.spread = on;
    stage.explode(on ? 1 : 0);
    sound(on ? 'crExplode' : 'crAssemble');
    drawTop(); makeCalls();
  }
  function undo() { if (store.undo(S.id)) sound('crPull'); }
  function redo() { if (store.redo(S.id)) sound('crSnap'); }
  function mute() { settings.set({ createSounds: !settings.get('createSounds') }); drawTop(); sound('crSelect'); }
  function setTab(t) {
    if (S.tab === t) return;
    S.tab = t;
    root.classList.toggle('on-board', t === 'board');
    drawTop();
    if (t === 'board') { board.draw(); board.focus(); } else { stage?.resize(); stage?.wake(); stageEl.focus({ preventScroll: true }); }
    sound('crSelect');
  }
  function stepPart(by) {
    const v = version();
    if (!v?.parts.length) return;
    const i = v.parts.findIndex((x) => x.id === S.part);
    select(v.parts[i < 0 ? (by > 0 ? 0 : v.parts.length - 1) : (i + by + v.parts.length) % v.parts.length].id);
    left.querySelector('.cr-partrow.on')?.scrollIntoView({ block: 'nearest' });
  }
  function deletePart() {
    const q = chosen();
    if (!q) return;
    change((_p, v) => M.removePart(v, q.id));
    sound('crPull');
    toast(`Removed ${q.name}. ⌘Z brings it back.`, 'Create', 3500);
    stageEl.focus({ preventScroll: true });
  }
  function copyPart() { let made = null; change((_p, v) => { made = M.duplicatePart(v, S.part); return !!made; }); if (made) select(made.id); }
  async function addPart() {
    if (!version()) return;
    let grid;
    const lib = (close) => {
      const draw1 = (q = '') => {
        const want = q.trim().toLowerCase();
        const groups = SHAPE_GROUPS.map((g) => [g, Object.entries(SHAPES).filter(([, s]) => s.group === g && (!want || `${s.label} ${g} ${s.does || ''}`.toLowerCase().includes(want)))]).filter(([, l]) => l.length);
        grid.replaceChildren(...groups.flatMap(([g, l]) => [h('div', { class: 'cr-head' }, h('span', {}, g)), h('div', { class: 'cr-lib' }, l.map(([id, s]) => h('button', { onclick: () => close(id) }, h('b', {}, s.label), h('small', {}, s.does || 'A plain shape, any size')))) ]), ...(groups.length ? [] : [h('div', { class: 'cr-hint' }, 'Nothing by that name. A plain box or cylinder can stand in for anything.')]));
      };
      grid = h('div', { class: 'cr-lib-list scroll' });
      draw1();
      return h('div', { class: 'cr-fields' }, h('input', { class: 'field', placeholder: 'Search: battery, camera, wheel, box…', 'aria-label': 'Search the library', oninput: (e) => draw1(e.target.value), onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); grid.querySelector('button')?.click(); } } }), grid);
    };
    const type = await dialog(root, { title: 'Add a part', wide: true, body: lib });
    if (!type || !version()) return;
    const s = SHAPES[type], shape = { type }, b = shapeBox(shape), v = version(), all = v.parts.length ? joinBoxes(v.parts.map(partBox)) : { min: [0, 0, 0], max: [0, 0, 0] };
    const pos = v.parts.length ? [all.max[0] + 12 - b.min[0], all.min[1] - b.min[1], 0] : [0, -b.min[1], 0]; // beside the model, standing on the same level
    let made = null;
    change((_p, w) => { made = M.addPart(w, { name: s.label, shape, pos: pos.map((n) => Math.round(n * 10) / 10), does: s.does || '', cost: s.cost ?? null }); });
    S.shapeOpen = true;
    if (made) select(made.id);
  }
  async function addShop() {
    const id = S.part, r = await ask(root, { title: 'Where to buy it', ok: 'Add', fields: [{ key: 'label', label: 'Shop', placeholder: 'The Pi Hut', required: true }, { key: 'url', label: 'Web address (optional)', placeholder: 'https://…' }] });
    if (!r) return;
    const url = M.webUrl(r.url);
    if (r.url && !url) return toast('That doesn\'t look like a web address.', 'Create', 3500);
    change((_p, v) => { const x = M.partOf(v, id); if (!x) return false; x.buy.push({ label: r.label, url }); });
  }
  async function connect(q) {
    const others = version().parts.filter((x) => x.id !== q.id), start = S.id;
    const to = h('select', { class: 'field' }, others.map((x) => h('option', { value: x.id }, x.name))), kind = h('select', { class: 'field' }, M.LINK_KINDS.map((k) => h('option', { value: k.id }, k.label))), how = h('input', { class: 'field', placeholder: 'Two wires, red to +' });
    const ok = await dialog(root, {
      title: `Connect ${q.name}`,
      body: () => h('div', { class: 'cr-fields' }, h('label', {}, h('span', {}, 'To'), to), h('label', {}, h('span', {}, 'What passes between them'), kind), h('label', {}, h('span', {}, 'How'), how)),
      buttons: [{ label: 'Cancel', value: () => null }, { label: 'Connect', kind: 'primary', value: () => true }],
    });
    if (ok && S.id === start) { change((_p, v) => !!M.addLink(v, { from: q.id, to: to.value, kind: kind.value, how: how.value.trim() })); sound('crSnap'); }
  }
  // ---- Marks and projects
  function showMark(id) {
    const p = project();
    if (!p || p.current === id) return;
    S.spread = false; stage?.explode(0, false);
    change((x) => { x.current = id; }, 'mark');
    sound('crAssemble');
  }
  function stepMark(by) { const p = project(), i = p ? p.versions.findIndex((v) => v.id === p.current) + by : -1; if (p?.versions[i]) showMark(p.versions[i].id); }
  function newMark() {
    if (!project()) return;
    let made;
    S.spread = false; stage?.explode(0, false);
    change((p) => { made = M.duplicateVersion(p); });
    sound('crSolid');
    toast(`Mark ${M.roman(made.mark)} is a copy: change it as you like, the old one stays as it was.`, 'Create', 4500);
  }
  function markMenu(at, v) {
    const r = at.getBoundingClientRect(), name = `Mark ${M.roman(v.mark)}`;
    showMenu(r.left, r.top - 110, [
      { label: 'Duplicate as the next Mark', run: newMark },
      { label: 'Write a note…', run: async () => { const a = await ask(root, { title: name, fields: [{ key: 'note', label: 'What is this one about?', value: v.note, placeholder: 'Smaller, with a bigger battery' }] }); if (a) change((p) => { const x = p.versions.find((y) => y.id === v.id); if (!x) return false; x.note = a.note; }); } },
      ...(project().versions.length > 1 ? ['sep', { label: `Delete ${name}…`, run: async () => {
        if (!(await confirmDelete(root, { title: `Delete ${name}?`, text: `Its ${v.parts.length} parts go with it. The other Marks stay. ⌘Z brings it back until Create is closed.` }))) return;
        change((p) => { if (p.versions.length < 2) return false; M.removeVersion(p, v.id); }); sound('crPull');
      } }] : []),
    ]);
  }
  async function addProject() {
    const r = await ask(root, { title: 'New invention', ok: 'Create', fields: [{ key: 'name', label: 'Name', placeholder: 'Pocket weather station', required: true }, { key: 'about', label: 'The idea, in a sentence', long: true }] });
    if (!r) return;
    open(store.add(r).id);
    stageEl.focus({ preventScroll: true });
  }
  function projectMenu(at, p) {
    const r = at.getBoundingClientRect();
    showMenu(r.right + 4, r.top, [
      { label: 'Name and description…', run: async () => { const a = await ask(root, { title: 'Name and description', fields: [{ key: 'name', label: 'Name', value: p.name, required: true }, { key: 'about', label: 'The idea, in a sentence', value: p.about, long: true }] }); if (a) store.change(p.id, (x) => { x.name = a.name.slice(0, 80); x.about = a.about; }); } },
      ...(store.dir ? [{ label: 'Show its file in Finder', run: async () => { await store.save(); bridge.showInFinder(`${store.dir}/projects/${p.id}.json`); } }] : []),
      'sep', { label: 'Delete…', run: async () => {
        const n = p.versions.length;
        if (!(await confirmDelete(root, { title: `Delete ${p.name}?`, text: `${n === 1 ? 'Its Mark' : `All ${n} of its Marks`}, every part and its vision board go for good. This can't be undone.`, ok: 'Delete for good' }))) return;
        try { await store.remove(p.id); toast(`Deleted ${p.name}.`, 'Create', 3000); } catch (e) { toast(`Couldn't delete it: ${e.message}`, 'Create', 5000); }
      } },
    ]);
  }
  function showKeys() { dialog(root, { title: 'Controls', wide: true, body: () => h('div', { class: 'cr-keys scroll' }, KEYS.flatMap(([k, d]) => [h('kbd', {}, k), h('span', {}, d)])), buttons: [{ label: 'Close', kind: 'primary', value: () => null }] }); }

  // ---------------------------------------------------------------- labels over the model, with leader lines
  const NS = 'http://www.w3.org/2000/svg';
  let tags = new Map(), markTags = new Map();
  function makeCalls() {
    const v = version(), p = project();
    calls.replaceChildren(); leads.replaceChildren(); tags = new Map(); markTags = new Map();
    if (!v) return;
    for (const q of v.parts) {
      const el = h('div', { class: `cr-call ${q.status}`, 'data-part': q.id }, h('b', {}, q.name), h('small', {}, `${M.STATUSES.find((s) => s.id === q.status).label}${q.cost ? ` · about ${M.money(q.cost * q.qty, p.currency)}` : ''}`));
      const line = document.createElementNS(NS, 'path'), dot = document.createElementNS(NS, 'circle');
      dot.setAttribute('r', '2.6');
      leads.append(line, dot); calls.append(el);
      tags.set(q.id, { el, line, dot, side: 0 });
    }
    for (const x of p.versions) { const el = h('div', { class: `cr-mktag${x.id === p.current ? ' on' : ''}` }, `MK ${M.roman(x.mark)}`); calls.append(el); markTags.set(x.id, el); }
    drawCalls();
  }
  const inset = { left: 0, right: 0 };
  let hovering = null;
  function drawCalls() {
    if (!stage || S.tab !== 'desk') return;
    const w = stageEl.clientWidth, tall = stageEl.clientHeight, all = stage.exploded > 0.5, shown = [];
    if (!w) return;
    for (const [id, t] of tags) {
      const on = all || id === S.part || id === hovering || id === stage.pulling, at = on ? stage.spot(id) : null;
      t.el.classList.toggle('on', !!at); t.line.classList.toggle('on', !!at); t.dot.classList.toggle('on', !!at);
      t.el.classList.toggle('sel', id === S.part); t.line.classList.toggle('sel', id === S.part);
      if (at) shown.push({ id, t, at });
    }
    const lo = inset.left + 14, hi = w - inset.right - 14, middle = (lo + hi) / 2;
    if (all) {
      for (const s of shown) if (!s.t.side || Math.abs(s.at.x - middle) > 50) s.t.side = s.at.x < middle ? -1 : 1;
      for (const side of [-1, 1]) {
        const col = shown.filter((s) => s.t.side === side).sort((a, b) => a.at.y - b.at.y), top = 14, end = tall - 104, gap = Math.min(40, (end - top) / Math.max(1, col.length));
        let y = top - gap;
        for (const s of col) { y = Math.max(y + gap, Math.min(end, s.at.y - 17)); s.y = y; }
        for (let i = col.length - 1, max = end; i >= 0; i--, max -= gap) col[i].y = Math.min(col[i].y, max);
        for (const s of col) put(s, side < 0 ? lo : hi, s.y, side);
      }
    } else for (const s of shown) { const side = s.at.x > hi - 230 ? 1 : -1; put(s, clamp(s.at.x - side * 64, lo, hi), clamp(s.at.y - 74, 10, tall - 60), side, true); }
    const marks = new Map(stage.markSpots().map((m) => [m.id, m.at]));
    for (const [id, el] of markTags) { const at = marks.get(id); el.classList.toggle('on', !!at && markTags.size > 1); if (at) el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translateX(-50%)`; }
  }
  // side -1: the label's left edge is at x (the line leaves its right, unless it is near its part); 1: its right edge
  function put(s, x, y, side, near = false) {
    const { el, line, dot } = s.t;
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)${side > 0 ? ' translateX(-100%)' : ''}`;
    const width = (s.t.w ||= el.offsetWidth), from = near ? x : x - side * width, my = y + 17, bend = near ? from : from - side * 16;
    line.setAttribute('d', `M${from.toFixed(1)} ${my.toFixed(1)}L${bend.toFixed(1)} ${my.toFixed(1)}L${s.at.x.toFixed(1)} ${s.at.y.toFixed(1)}`);
    dot.setAttribute('cx', s.at.x.toFixed(1)); dot.setAttribute('cy', s.at.y.toFixed(1));
  }
  function setHover(id) { if (id === hovering) return; hovering = id; stage?.hover(id); stageEl.style.cursor = id ? 'grab' : ''; drawCalls(); }

  // how much of the desk the lists cover, so the model sits in the middle of what is left
  function arrange() {
    root.classList.toggle('no-list', !S.list);
    T.list.classList.toggle('on', S.list);
    const small = root.clientWidth < 760;
    inset.left = S.list && !small ? left.offsetWidth + 12 : 0;
    inset.right = chosen() && !small ? cardEl.offsetWidth + 12 : 0;
    root.style.setProperty('--cr-l', `${inset.left}px`); root.style.setProperty('--cr-r', `${inset.right}px`);
    stage?.setInsets(inset.left, inset.right);
  }

  // ---------------------------------------------------------------- mouse and trackpad
  // the parts at a point: a label counts as its part
  const at = (x, y, target) => { const tag = target?.closest?.('.cr-call.on'); return tag ? [tag.dataset.part] : stage ? stage.pick(x, y) : []; };
  const toTake = (ids) => (ids.includes(S.part) ? S.part : ids[0] || null); // the chosen one, even behind others
  function click(x, y, target) {
    if (!stage) return;
    const ids = at(x, y, target);
    if (ids.length) { const i = ids.indexOf(S.part); select(ids[(i + 1) % ids.length]); return; } // again: the one behind
    const mark = stage.pickMark(x, y);
    if (mark) showMark(mark); else select(null);
  }
  function finishPull(cancel = false) {
    const r = stage?.endPull(cancel);
    if (!r) return;
    const was = version()?.apart[r.id];
    if (!r.offset && !was) { sound('crSnap'); return; }
    change((_p, v) => { if (r.offset) M.pullPart(v, r.id, r.offset); else M.snapPart(v, r.id); });
    sound(r.offset ? 'crPull' : 'crSnap');
  }
  let near = true;
  function pullTo(x, y) { stage.movePull(x, y); const n = stage.nearHome(); if (n !== near) { near = n; stageEl.classList.toggle('home', n); if (n) sound('crSelect'); } }
  function beginPull(id, x, y) {
    if (!id || !stage.startPull(id, x, y)) return false;
    near = true; select(id, { quiet: true }); sound('crPull');
    return true;
  }
  stageEl.addEventListener('pointerdown', (e) => {
    if (!stage || (e.button !== 0 && e.button !== 2)) return;
    e.preventDefault(); stageEl.focus({ preventScroll: true });
    const sx = e.clientX, sy = e.clientY, id = e.button === 0 && !e.altKey ? toTake(at(sx, sy, e.target)) : null;
    let mode = null, lx = sx, ly = sy;
    stageEl.setPointerCapture(e.pointerId);
    const move = (ev) => {
      if (!mode) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
        mode = beginPull(id, sx, sy) ? 'pull' : 'turn';
        stageEl.classList.add('dragging');
      }
      if (mode === 'pull') pullTo(ev.clientX, ev.clientY); else stage.orbit((ev.clientX - lx) * 0.008, (ev.clientY - ly) * 0.006);
      lx = ev.clientX; ly = ev.clientY;
    };
    const end = (ev) => {
      stageEl.removeEventListener('pointermove', move); stageEl.removeEventListener('pointerup', end); stageEl.removeEventListener('pointercancel', end);
      stageEl.classList.remove('dragging', 'home');
      if (mode === 'pull') finishPull(ev.type === 'pointercancel'); else if (!mode && ev.type === 'pointerup' && e.button === 0) click(sx, sy, e.target);
    };
    stageEl.addEventListener('pointermove', move); stageEl.addEventListener('pointerup', end); stageEl.addEventListener('pointercancel', end);
  });
  stageEl.addEventListener('contextmenu', (e) => e.preventDefault());
  let hoverAt = 0;
  stageEl.addEventListener('pointermove', (e) => {
    if (!stage || e.buttons) return;
    stage.wake(); stage.lookAt(e.clientX, e.clientY);
    if (e.timeStamp - hoverAt < 45) return;
    hoverAt = e.timeStamp;
    setHover(at(e.clientX, e.clientY, e.target)[0] || null);
  });
  stageEl.addEventListener('pointerleave', () => setHover(null));
  // a pinch on the trackpad arrives as ctrl+wheel. Two fingers turn the model; a mouse's wheel, which moves in
  // notches, zooms. What a burst of events is, is decided by its first one.
  let burst = { at: 0, wheel: false };
  stageEl.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (!stage) return;
    if (e.ctrlKey || e.metaKey) return stage.zoom(Math.exp(e.deltaY * 0.01));
    if (e.timeStamp - burst.at > 260) burst.wheel = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.wheelDeltaY) >= 120 && e.wheelDeltaY % 120 === 0);
    burst.at = e.timeStamp;
    if (burst.wheel) stage.zoom(Math.exp(clamp(e.deltaY, -120, 120) * 0.0016)); else stage.orbit(-e.deltaX * 0.005, -e.deltaY * 0.004);
  }, { passive: false });

  // ---------------------------------------------------------------- keyboard: works anywhere in the panel but a text box
  root.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select, .cr-dialog')) { if (e.key === 'Escape' && !e.target.closest('.cr-dialog')) { e.preventDefault(); e.target.blur(); stageEl.focus({ preventScroll: true }); } return; }
    const k = e.key.toLowerCase(), done = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.metaKey && !e.ctrlKey && !e.altKey) { if (k === 'z') { done(); if (e.shiftKey) redo(); else undo(); } return; }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (k === 'm') { done(); return mute(); }
    if (k === 'v') { done(); return setTab(S.tab === 'desk' ? 'board' : 'desk'); }
    if (S.tab !== 'desk') return;
    const arrow = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, 1], arrowdown: [0, -1] }[k];
    if (arrow) {
      done();
      const q = chosen();
      if (e.shiftKey && q && stage) { const to = stage.nudge(q.id, arrow[0] * 5, arrow[1] * 5); change((_p, v) => M.pullPart(v, q.id, Math.hypot(...to) < 1 ? null : to), `nudge:${q.id}`); } else stage?.orbit(-arrow[0] * 0.16, arrow[1] * 0.1);
      return;
    }
    const act = {
      '+': () => stage?.zoom(0.88), '=': () => stage?.zoom(0.88), '-': () => stage?.zoom(1.14), _: () => stage?.zoom(1.14), 0: () => stage?.resetView(),
      '[': () => stepPart(-1), ']': () => stepPart(1), b: () => setView(VIEWS[(VIEWS.findIndex(([id]) => id === viewNow()) + 1) % VIEWS.length][0]), e: () => explode(), a: putAllBack, n: addPart, ',': () => stepMark(-1), '.': () => stepMark(1),
      s: () => { const q = chosen(); if (q) setStatus(M.STATUSES[(M.STATUSES.findIndex((x) => x.id === q.status) + 1) % M.STATUSES.length].id); },
      delete: deletePart, backspace: deletePart, escape: () => { if (stage?.pulling) finishPull(true); else select(null); },
    }[k];
    if (act) { done(); act(); } else if (k === 'enter' && e.target === stageEl) { done(); takeOrPut(); }
  });
  const onPaste = (e) => { if (S.tab === 'board' && root.closest('.win')?.classList.contains('focused') && !root.querySelector('.cr-veil') && (root.contains(e.target) || e.target === document.body)) board.paste(e); };
  document.addEventListener('paste', onPaste);

  // ---------------------------------------------------------------- Hand controls: gestures made over the 3D table
  const hand = { mode: null, ids: [], lx: 0, ly: 0, from: null };
  function onHand(e) {
    if (!stage) return;
    stage.wake();
    switch (e.type) {
      case 'move': stage.lookAt(e.px, e.py); setHover(at(e.px, e.py, document.elementFromPoint(e.px, e.py))[0] || null); break;
      case 'pinchstart': hand.ids = at(e.px, e.py, document.elementFromPoint(e.px, e.py)); break;
      case 'click': click(e.px, e.py, document.elementFromPoint(e.px, e.py)); break;
      case 'grabstart': hand.mode = beginPull(toTake(hand.ids), e.px, e.py) ? 'pull' : 'turn'; hand.lx = hand.ly = 0; break;
      case 'grabmove':
        if (hand.mode === 'pull') pullTo(e.px, e.py);
        else if (hand.mode === 'turn') { stage.orbit((e.pdx - hand.lx) * 0.007, (e.pdy - hand.ly) * 0.005); hand.lx = e.pdx; hand.ly = e.pdy; }
        break;
      case 'throw': // a flicked part comes right off; a flicked desk spins
        if (hand.mode === 'pull') { stage.movePull(e.px + (e.dir === 'left' ? -120 : 120), e.py); finishPull(); } else stage.orbit(e.dir === 'left' ? -1.6 : 1.6, 0);
        hand.mode = null; break;
      case 'grabend': if (hand.mode === 'pull') finishPull(); hand.mode = null; break;
      case 'twostart': hand.from = { spread: stage.exploded, ...stage.view }; sound('crSelect'); break;
      case 'twomove': // apart: explode; together: reassemble; twisting and moving both hands turn it
        if (!hand.from) break;
        stage.explode(clamp(hand.from.spread + Math.log2(Math.max(0.1, e.scale)) * 1.1, 0, 1), false);
        stage.setView({ yaw: hand.from.yaw - e.rotate * 1.4 + e.pdx * 0.004, pitch: hand.from.pitch + e.pdy * 0.003 });
        break;
      case 'twoend': {
        if (!hand.from) break;
        const on = stage.exploded > 0.4, was = S.spread;
        hand.from = null; S.spread = on;
        stage.explode(on ? 1 : 0, false);
        if (on !== was) sound(on ? 'crExplode' : 'crAssemble');
        drawTop(); break;
      }
      case 'scroll': stage.zoom(Math.exp(e.pdy * 0.004)); stage.orbit(e.pdx * 0.005, 0); break;
      case 'palm': select(null); break;
      default: break;
    }
    return true;
  }
  // loaded apart: Create works without Hand controls
  import('../hands.js').then((m) => { if (!S.dead) release = m.claimHands(stageEl, onHand); }).catch((e) => console.warn('[orbit] create: no hand controls:', e.message));

  // ---------------------------------------------------------------- starting up
  const look = () => ({ accent: settings.get('accent'), accent2: settings.get('accent2'), reduce: !!settings.get('reduceMotion'), saver: document.body.classList.contains('low-power') });
  async function startStage(again = 0) {
    notice.replaceChildren('Warming up the projector…'); notice.hidden = false;
    try {
      const [T3, scene] = await Promise.all([import(`../vendor/three/three.module.min.js${again ? `?${again}` : ''}`), import('./scene.js')]);
      if (S.dead) return;
      stage = scene.createStage(T3, stageEl, { onFrame: drawCalls });
      stage.setLook(look()); drawView();
      stage.resize();
      notice.hidden = true;
      S.shown = '';
      arrange(); showOnDesk('open'); drawPlate();
    } catch (e) {
      if (S.dead) return;
      stage = null;
      console.warn('[orbit] create: 3D:', e);
      const missing = /fetch|import|module/i.test(e.message);
      notice.replaceChildren(h('b', {}, missing ? 'The 3D engine isn\'t here yet' : 'The 3D table couldn\'t start'), h('p', {}, missing ? 'Orbit fetches it once, when it rebuilds. To fetch it now, run "npm run vendor" in the Orbit folder. Your parts, costs and vision board all work without it.' : `${e.message}. Your parts, costs and vision board still work.`), h('button', { class: 'btn', onclick: () => startStage(again + 1) }, 'Try again'));
    }
  }
  const unsubscribe = settings.subscribe((patch) => { if (['accent', 'accent2', 'reduceMotion'].some((k) => k in patch)) stage?.setLook(look()); if ('createSounds' in patch) drawTop(); if ('createView' in patch) drawView(); });
  drawView();
  // battery saver comes and goes
  let saver = document.body.classList.contains('low-power');
  const watchPower = new MutationObserver(() => { const now = document.body.classList.contains('low-power'); if (now !== saver) { saver = now; stage?.setLook(look()); } });
  watchPower.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  const widths = new ResizeObserver(() => { const small = root.clientWidth < 760; if (small !== S.small) { S.small = small; root.classList.toggle('small', small); if (small) S.list = false; } arrange(); });
  widths.observe(root);

  (async () => {
    try { await store.load(); } catch (e) { toast(`Create couldn't read its projects: ${e.message}`, 'Create', 8000); }
    if (S.dead) return;
    if (!store.kept) toast('Changes in Create aren\'t kept yet: Orbit needs to restart once first.', 'Create', 7000);
    const first = [S.wanted?.project, settings.get('createLast')].find((id) => id && store.get(id)) || store.list[0]?.id || null;
    open(first, { quiet: true });
    if (S.wanted?.tab === 'board') setTab('board');
    startStage();
  })();

  return {
    onFocus() { if (!root.contains(document.activeElement)) (S.tab === 'desk' ? stageEl : boardEl.querySelector('.cr-sheet-scroll'))?.focus({ preventScroll: true }); stage?.wake(); },
    onResize() { stage?.resize(); },
    getState: () => ({ project: S.id || S.wanted?.project, tab: S.tab }),
    setState(s) { S.wanted = s; if (store.get(s?.project) && s.project !== S.id) open(s.project, { quiet: true }); },
    unmount() {
      S.dead = true;
      release?.(); unsubscribe(); watchPower.disconnect(); widths.disconnect(); document.removeEventListener('paste', onPaste);
      store.close();
      stage?.dispose(); stage = null;
    },
  };
}
