// Tiling: Orbit's panels share the screen without overlapping. ⌃⌥T, the command bar or Settings → Appearance turns it on.
// Tiler works out the rectangles and knows nothing of the page; initTiles ties it to the panels in app.js.

// Each space is a binary tree: a leaf is a panel, { id }; a branch is { dir: 'row' | 'column', at: 0.1-0.9, a, b }.
const leaf = (id) => ({ id }), isLeaf = (n) => 'id' in n;
const clamp = (x) => Math.max(0.1, Math.min(0.9, x));
const empty = () => ({ tree: null, focus: null, full: false });

export class Tiler {
  constructor({ gap = 12, minWidth = 320, minHeight = 220 } = {}) {
    Object.assign(this, { gap, minWidth, minHeight, spaces: { 1: empty() }, space: 1, area: { x: 0, y: 0, w: 1200, h: 800 } });
  }
  get s() { return this.spaces[this.space]; }
  *#leaves(n) { if (!n) return; if (isLeaf(n)) yield n; else { yield* this.#leaves(n.a); yield* this.#leaves(n.b); } }
  ids(space = this.space) { return [...this.#leaves(this.spaces[space]?.tree)].map((l) => l.id); }
  // the space a panel is in, or null
  where(id) { const k = Object.keys(this.spaces).find((s) => this.ids(s).includes(id)); return k === undefined ? null : +k; }
  #path(id, n = this.s.tree, up = []) {
    if (!n) return null;
    if (isLeaf(n)) return n.id === id ? up : null;
    return this.#path(id, n.a, [...up, [n, 'a']]) || this.#path(id, n.b, [...up, [n, 'b']]);
  }
  #swap(path, node) { if (path.length) { const [p, k] = path.at(-1); p[k] = node; } else this.s.tree = node; }
  // work on another space, then come back to the one on show
  #in(space, f) { const was = this.space; this.space = space; f(); this.space = was; }

  // splits the panel in use along its longer side, or the biggest one when that would leave the halves too small
  add(id, { spread = false } = {}) {
    if (this.where(id) !== null) return;
    const s = this.s, R = this.rects(true);
    if (!R.size) s.tree = leaf(id);
    else {
      const half = (r) => (r.w >= r.h ? (r.w - this.gap) / 2 >= this.minWidth : (r.h - this.gap) / 2 >= this.minHeight);
      const using = R.get(s.focus);
      const at = !spread && using && half(using) ? s.focus : [...R].reduce((m, x) => (x[1].w * x[1].h > m[1].w * m[1].h ? x : m))[0];
      const r = R.get(at);
      this.#swap(this.#path(at), { dir: r.w >= r.h ? 'row' : 'column', at: 0.5, a: leaf(at), b: leaf(id) });
    }
    s.focus = id; s.full = false;
  }
  remove(id) {
    const k = this.where(id);
    if (k === null) return;
    this.#in(k, () => {
      const path = this.#path(id), s = this.s;
      let heir = null;
      if (path.length) {
        const [p, side] = path.at(-1), other = p[side === 'a' ? 'b' : 'a'];
        this.#swap(path.slice(0, -1), other);
        heir = [...this.#leaves(other)][0].id;
      } else s.tree = null;
      if (s.focus === id) { s.focus = heir; s.full = false; }
    });
  }
  // exactly these panels: the others go, and new ones are added to the space on show
  keep(ids, opts) {
    for (const k of Object.keys(this.spaces)) for (const id of this.ids(k)) if (!ids.includes(id)) this.remove(id);
    for (const id of ids) this.add(id, opts);
  }
  focus(id) { const k = this.where(id); if (k === null) return; this.space = k; this.s.focus = id; }
  // the nearest panel that way: left, right, up or down
  toward(dir, from = this.s.focus) {
    const R = this.rects(true), me = R.get(from);
    if (!me) return null;
    const [p, size, q, side] = dir === 'left' || dir === 'right' ? ['x', 'w', 'y', 'h'] : ['y', 'h', 'x', 'w'];
    let best = null, far = Infinity;
    for (const [id, r] of R) {
      const gap = dir === 'left' || dir === 'up' ? me[p] - (r[p] + r[size]) : r[p] - (me[p] + me[size]);
      const lap = Math.min(me[q] + me[side], r[q] + r[side]) - Math.max(me[q], r[q]);
      if (id === from || gap < -1 || lap <= 0) continue;
      if (gap * 1000 - lap < far) { far = gap * 1000 - lap; best = id; }
    }
    return best;
  }
  exchange(a, b) {
    const all = [...this.#leaves(this.s.tree)], p = all.find((l) => l.id === a), q = all.find((l) => l.id === b);
    if (p && q) { p.id = b; q.id = a; }
  }
  // the whole left or right half; the rest share the other
  edge(id, side) {
    if (!this.ids().includes(id)) return;
    this.remove(id);
    const s = this.s, rest = s.tree;
    s.tree = !rest ? leaf(id) : { dir: 'row', at: 0.5, a: side === 'left' ? leaf(id) : rest, b: side === 'left' ? rest : leaf(id) };
    s.focus = id; s.full = false;
  }
  // moves the nearest border that way: by is a share of the split, more is bigger
  resize(axis, by, id = this.s.focus) {
    const hit = this.#path(id)?.findLast(([n]) => n.dir === axis);
    if (hit) hit[0].at = clamp(hit[0].at + (hit[1] === 'a' ? by : -by));
  }
  // side by side becomes one above the other, and back
  turn(id = this.s.focus) { const p = this.#path(id)?.at(-1); if (p) p[0].dir = p[0].dir === 'row' ? 'column' : 'row'; }
  balance() {
    const even = (n) => { if (isLeaf(n)) return 1; const a = even(n.a), b = even(n.b); n.at = clamp(a / (a + b)); return a + b; };
    if (this.s.tree) even(this.s.tree);
    this.s.full = false;
  }
  show(space) { this.spaces[space] ||= empty(); this.space = space; }
  send(space, id = this.s.focus) {
    if (id === null || space === this.space) return;
    this.remove(id);
    this.spaces[space] ||= empty();
    this.#in(space, () => this.add(id));
  }

  // Map of id → { x, y, w, h } for the space on show. While one panel is full, only that one (all: every one anyway)
  rects(all = false) {
    const out = new Map(), { s, gap } = this;
    if (s.full && !all) return out.set(s.focus, { ...this.area });
    const least = (n, k) => {
      if (isLeaf(n)) return k === 'w' ? this.minWidth : this.minHeight;
      const a = least(n.a, k), b = least(n.b, k);
      return n.dir === (k === 'w' ? 'row' : 'column') ? a + b + gap : Math.max(a, b);
    };
    const go = (n, r) => {
      if (isLeaf(n)) return void out.set(n.id, r);
      const [k, p] = n.dir === 'row' ? ['w', 'x'] : ['h', 'y'], room = r[k] - gap, la = least(n.a, k), lb = least(n.b, k);
      // too many to give each its least size: they share what there is
      const first = la + lb <= room ? Math.max(la, Math.min(room - lb, Math.round(room * n.at))) : Math.round((room * la) / (la + lb));
      go(n.a, { ...r, [k]: first });
      go(n.b, { ...r, [p]: r[p] + first + gap, [k]: room - first });
    };
    if (s.tree) go(s.tree, { ...this.area });
    return out;
  }
  // the gaps between panels, for dragging: { x, y, w, h, dir, set(position), even() }
  borders() {
    const out = [], { gap, s } = this;
    if (!s.tree || s.full) return out;
    const R = this.rects(true);
    const box = (n) => {
      const l = [...this.#leaves(n)].map((q) => R.get(q.id)), x = Math.min(...l.map((r) => r.x)), y = Math.min(...l.map((r) => r.y));
      return { x, y, w: Math.max(...l.map((r) => r.x + r.w)) - x, h: Math.max(...l.map((r) => r.y + r.h)) - y };
    };
    const go = (n) => {
      if (isLeaf(n)) return;
      const r = box(n), a = box(n.a), row = n.dir === 'row';
      out.push({
        ...(row ? { x: a.x + a.w, y: r.y, w: gap, h: r.h } : { x: r.x, y: a.y + a.h, w: r.w, h: gap }), dir: n.dir,
        set: (v) => { n.at = clamp(row ? (v - gap / 2 - r.x) / (r.w - gap) : (v - gap / 2 - r.y) / (r.h - gap)); },
        even: () => { n.at = 0.5; },
      });
      go(n.a); go(n.b);
    };
    go(s.tree);
    return out;
  }
  save() { return JSON.stringify({ spaces: this.spaces, space: this.space }); }
  // a saved layout, with the panels there are now
  load(text, ids, opts) {
    try { const d = JSON.parse(text); if (d?.spaces?.[d.space]) { this.spaces = d.spaces; this.space = d.space; } } catch { /* start afresh */ }
    this.keep(ids, opts);
  }
}

const ARROWS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

// wm: what the window manager in app.js provides. A tiled panel has snap 'tile', and maxed holds its own place and
// size, which it gets back when tiling is turned off (as for any snapped panel). One in another space, or behind a
// full one, is `away`: open, but not shown.
export function initTiles(wm) {
  const { wins, settings } = wm;
  const T = new Tiler();
  const desk = document.getElementById('desktop');
  let ready = false; // once the last session's panels are back
  let loaded = false;
  let grips = [];
  const on = () => ready && !!settings.get('tiling');
  const byId = (id) => [...wins].find((w) => w.uid === id);
  const isTile = (w) => w.snap === 'tile';
  const saved = () => settings.get(wm.key());
  const save = () => { const t = T.save(); if (t !== saved()) settings.set({ [wm.key()]: t }); };

  // instant: true, or the one panel that goes straight to its place
  function draw(instant) {
    T.area = wm.area();
    const R = T.rects();
    for (const w of wins) {
      if (w.minimized) continue;
      if (!isTile(w)) { w.maxed ||= wm.rectOf(w.el); w.snap = 'tile'; } // (measured while it still shows)
      const r = R.get(w.uid), was = w.away;
      w.away = !r;
      w.el.style.display = r ? '' : 'none';
      if (!r) { w.el.classList.remove('focused'); continue; }
      if (w.el.classList.contains('dragging')) continue;
      const now = wm.rectOf(w.el);
      if (['x', 'y', 'w', 'h'].every((k) => now[k] === r[k])) continue;
      if (was || instant === true || instant === w) { wm.place(w.el, r); w.instance?.onResize?.(); } else wm.animateRect(w, r);
    }
    if (instant === true) return; // mid-drag: the gaps stay, and it is saved on letting go
    drawGrips();
    save();
  }
  function drawGrips() {
    grips.forEach((g) => g.remove());
    grips = T.borders().map((b) => {
      const g = document.createElement('div');
      g.className = `tile-grip ${b.dir}`;
      g.title = 'Drag to resize, double-click for equal halves';
      wm.place(g, b);
      g.onpointerdown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        g.setPointerCapture(e.pointerId);
        document.body.classList.add('tile-drag');
        let moved = false;
        const o = desk.getBoundingClientRect();
        g.onpointermove = (m) => {
          moved = true;
          b.set(b.dir === 'row' ? m.clientX - o.left : m.clientY - o.top);
          draw(true);
        };
        g.onlostpointercapture = () => { document.body.classList.remove('tile-drag'); g.onpointermove = g.onlostpointercapture = null; if (moved) draw(); };
      };
      g.ondblclick = () => { b.even(); draw(); };
      desk.appendChild(g);
      return g;
    });
  }
  // tiling is off: every panel goes back to its own place and size
  function leave() {
    loaded = false;
    grips.forEach((g) => g.remove()); grips = [];
    for (const w of wins) {
      if (!isTile(w)) continue;
      const to = wm.clampRect(w.maxed || wm.rectOf(w.el)), hidden = w.minimized || w.away;
      w.snap = null; w.maxed = null; w.away = false;
      if (!w.minimized) w.el.style.display = '';
      if (hidden) { wm.place(w.el, to); w.instance?.onResize?.(); } else wm.animateRect(w, to);
    }
  }
  // brings the layout in line with the panels that are open
  function sync(instant) {
    if (!ready) return;
    document.body.classList.toggle('tiling', on());
    if (!on()) return leave();
    const ids = [...wins].filter((w) => !w.minimized).map((w) => (w.uid ||= Math.random().toString(36).slice(2, 10)));
    T.area = wm.area();
    if (loaded) T.keep(ids); else { loaded = true; T.load(saved(), ids, { spread: true }); wm.refocus(); }
    draw(instant);
  }
  // after a change of space or a panel sent away: the one last used here gets the keyboard
  const settle = () => { draw(); wm.refocus(byId(T.s.focus)); };
  function show(n) {
    T.show(n); settle();
    const k = T.ids().length;
    wm.toast(`Space ${n} · ${k ? `${k} panel${k === 1 ? '' : 's'}` : 'empty'}`);
  }
  const at = (x, y, not) => { const hit = [...T.rects()].find(([id, r]) => id !== not?.uid && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h); return hit ? { id: hit[0], rect: hit[1] } : null; };

  settings.subscribe((p) => { if ('tiling' in p) sync(); });
  return {
    on, isTile, sync, at,
    start() { ready = true; sync(); },
    toggle() { settings.set({ tiling: !settings.get('tiling') }); wm.toast(settings.get('tiling') ? 'Tiling on. ⌃⌥ and the arrows move between panels.' : 'Tiling off.'); },
    // a panel came to the front: its space is shown, and a full one gives way to it
    focused(w) {
      if (!on() || T.where(w.uid) === null) return;
      const before = `${T.space} ${T.s.full && T.s.focus}`;
      T.focus(w.uid);
      if (before !== `${T.space} ${T.s.full && T.s.focus}`) draw();
    },
    full(w, want) { T.focus(w.uid); T.s.full = want ?? !T.s.full; draw(); },
    isFull: (w) => T.s.full && T.s.focus === w.uid,
    edge(w, side) { T.focus(w.uid); T.edge(w.uid, side); draw(); },
    balance() { T.balance(); draw(); },
    // let go over another panel: they change places. Anywhere else, it goes back to its own
    drop(w, x, y) { const t = at(x, y, w); if (t) T.exchange(w.uid, t.id); draw(); },
    // ⌃⌥ and a key; true when it was one of these
    key(e) {
      const dir = ARROWS[e.key], n = +(/^Digit([1-3])$/.exec(e.code)?.[1] || 0);
      if (dir) {
        const id = T.toward(dir);
        if (id !== null && e.shiftKey) { T.exchange(T.s.focus, id); draw(); } else if (id !== null) wm.refocus(byId(id));
      } else if (n && e.shiftKey) {
        if (n !== T.space && T.s.focus !== null) { T.send(n); settle(); wm.toast(`Sent to space ${n}`); }
      } else if (n) { if (n !== T.space) show(n); }
      else if (e.key === 'Enter') { if (T.s.focus !== null) { T.s.full = !T.s.full; draw(); } }
      else if (e.code === 'Minus' || e.code === 'Equal') { T.resize(e.shiftKey ? 'column' : 'row', e.code === 'Equal' ? 0.05 : -0.05); draw(); }
      else if (e.code === 'KeyR') { T.turn(); draw(); }
      else return false;
      return true;
    },
  };
}
