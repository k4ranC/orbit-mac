// Create's shape library. Every shape is made of plain numbers: shapeOf({ type, …sizes }) gives a list of simple solids
// ("prims") in millimetres, Y up, round the part's own origin. No Three.js here (scene.js turns prims into meshes), so
// the same list can later be written out as STL or SVG, and the tests can measure it.
//
// A prim: { g, p: [x, y, z], q: [turn in degrees about x, y, z], c: colour, glow } plus, by g:
//   box  s: [w, h, d]                          plate  s: [w, h, d], r: corner radius, holes: [[x, z, radius]…]
//   cyl  r, h, r2 (top radius), seg            tube   ro, ri, h, arc (degrees), from
//   sph  r, half, sy (squash)                  tor    r, t (thickness), arc
//   lathe pts: [[radius, y]…] turned about Y   wire   pts: [[x, y, z]…], t
//   face  r or s: [w, d], show: 'eyes' | 'orb' | 'lines': a lit screen, facing up

const RAD = Math.PI / 180;
const C = {
  pcb: '#1c5f4a', pcbBlue: '#1d4c86', pcbDark: '#1b2438', chip: '#10141d', metal: '#a9b5c6', steel: '#7e8a9c', gold: '#d9b45f', copper: '#c98a52',
  shell: '#2b3448', shellLight: '#4a566f', white: '#dfe7f3', dark: '#161b27', rubber: '#1a1e28', red: '#d0555f', yellow: '#d9a83c', black: '#0c0f16', glass: '#0a1322', led: '#fff3d6',
};

const box = (w, h, d, x = 0, y = 0, z = 0, c = C.shell, o) => ({ g: 'box', s: [w, h, d], p: [x, y, z], c, ...o });
const plate = (w, h, d, r, x = 0, y = 0, z = 0, c = C.pcb, o) => ({ g: 'plate', s: [w, h, d], r, p: [x, y, z], c, ...o });
const cyl = (r, h, x = 0, y = 0, z = 0, c = C.metal, o) => ({ g: 'cyl', r, h, p: [x, y, z], c, ...o });
const tube = (ro, ri, h, x = 0, y = 0, z = 0, c = C.shell, o) => ({ g: 'tube', ro, ri, h, p: [x, y, z], c, ...o });
const sph = (r, x = 0, y = 0, z = 0, c = C.white, o) => ({ g: 'sph', r, p: [x, y, z], c, ...o });
const tor = (r, t, x = 0, y = 0, z = 0, c = C.metal, o) => ({ g: 'tor', r, t, p: [x, y, z], c, ...o });
const lathe = (pts, c = C.shell, o) => ({ g: 'lathe', pts, p: [0, 0, 0], c, ...o });
const wire = (pts, t, c = C.red) => ({ g: 'wire', pts, t, p: [0, 0, 0], c });
const face = (o) => ({ g: 'face', p: [0, 0, 0], c: '#ffffff', ...o });

const range = (n, f) => Array.from({ length: Math.max(0, Math.round(n)) }, (_, i) => f(i));
// a strip of header pins along x
const pins = (n, x, y, z, { gap = 2.54, down = false, body = C.black } = {}) => [
  box(n * gap, 2.5, 2.5, x, y + (down ? -1.25 : 1.25), z, body),
  ...range(n, (i) => box(0.64, 8, 0.64, x + (i - (n - 1) / 2) * gap, y + (down ? -4 : 4), z, C.gold)),
];
const pads = (n, x, y, z, gap = 2.54) => range(n, (i) => cyl(0.9, 0.3, x + (i - (n - 1) / 2) * gap, y, z, C.gold, { seg: 10 }));
const usbC = (x, y, z, turn = 0) => [plate(9, 3.2, 7.3, 1.2, x, y, z, C.metal, { q: [0, turn, 0] })];
// a small module: board, a few chips, its pin holes
function board(w, d, { c = C.pcb, chips = [], n = 0, r = 1.5, hole = 0 } = {}) {
  const t = 1.6, k = hole ? [[-w / 2 + hole * 1.9, -d / 2 + hole * 1.9, hole], [w / 2 - hole * 1.9, -d / 2 + hole * 1.9, hole]] : [];
  return [plate(w, t, d, r, 0, 0, 0, c, { holes: k }), ...chips.map(([x, z, cw, cd, ch = 1.2, cc = C.chip]) => box(cw, ch, cd, x, t / 2 + ch / 2, z, cc)), ...(n ? pads(n, 0, t / 2 + 0.1, d / 2 - 1.8) : [])];
}
function openBox(w, h, d, t, c) {
  return [box(w, t, d, 0, -h / 2 + t / 2, 0, c), box(w, h - t, t, 0, t / 2, -d / 2 + t / 2, c), box(w, h - t, t, 0, t / 2, d / 2 - t / 2, c), box(t, h - t, d - 2 * t, -w / 2 + t / 2, t / 2, 0, c), box(t, h - t, d - 2 * t, w / 2 - t / 2, t / 2, 0, c)];
}

// size fields the card shows: [key, label, usual, least, most] in mm (or a count)
const S = (key, label, def, min, max) => ({ key, label, def, min, max });
// t: { label, group, sizes, make(sizes, colour) → prims, tint: the usual colour if it can be changed, made: what the tinted
// bit is usually made of (a key of MATERIALS; plastic if left out), see: how see-through a glowing one is, and does/cost
// for a part added from the library }
export const SHAPES = {
  // ---- plain shapes
  box: { label: 'Box', group: 'Shapes', tint: C.shellLight, sizes: [S('w', 'Width', 40, 1, 800), S('h', 'Height', 20, 1, 800), S('d', 'Depth', 30, 1, 800), S('r', 'Corners', 3, 0, 100)], make: (s, c) => [s.r > 0 ? plate(s.w, s.h, s.d, s.r, 0, 0, 0, c) : box(s.w, s.h, s.d, 0, 0, 0, c)] },
  cylinder: { label: 'Cylinder', group: 'Shapes', tint: C.shellLight, sizes: [S('dia', 'Diameter', 30, 1, 800), S('h', 'Height', 20, 1, 800)], make: (s, c) => [cyl(s.dia / 2, s.h, 0, 0, 0, c, { seg: 40 })] },
  ring: { label: 'Ring', group: 'Shapes', tint: C.shellLight, sizes: [S('dia', 'Outside', 50, 2, 800), S('inner', 'Inside', 40, 1, 799), S('h', 'Height', 10, 1, 800)], make: (s, c) => [tube(s.dia / 2, Math.min(s.inner, s.dia - 0.5) / 2, s.h, 0, 0, 0, c)] },
  ball: { label: 'Ball', group: 'Shapes', tint: C.shellLight, sizes: [S('dia', 'Diameter', 30, 1, 800)], make: (s, c) => [sph(s.dia / 2, 0, 0, 0, c), tor(s.dia / 2, 0.3, 0, 0, 0, c)] },
  dome: { label: 'Dome', group: 'Shapes', tint: C.shellLight, sizes: [S('dia', 'Diameter', 40, 1, 800)], make: (s, c) => [sph(s.dia / 2, 0, 0, 0, c, { half: true }), cyl(s.dia / 2, 1, 0, -0.5, 0, c, { seg: 40 })] },
  cone: { label: 'Cone', group: 'Shapes', tint: C.shellLight, sizes: [S('dia', 'Bottom', 40, 1, 800), S('top', 'Top', 16, 0, 800), S('h', 'Height', 30, 1, 800)], make: (s, c) => [cyl(s.dia / 2, s.h, 0, 0, 0, c, { r2: s.top / 2, seg: 40 })] },
  panel: { label: 'Flat panel', group: 'Shapes', tint: C.shellLight, sizes: [S('w', 'Width', 80, 1, 800), S('d', 'Depth', 60, 1, 800), S('h', 'Thickness', 3, 0.3, 50), S('r', 'Corners', 4, 0, 100)], make: (s, c) => [plate(s.w, s.h, s.d, s.r, 0, 0, 0, c)] },
  tray: { label: 'Open box', group: 'Shapes', tint: C.shell, sizes: [S('w', 'Width', 90, 8, 800), S('h', 'Height', 30, 4, 800), S('d', 'Depth', 60, 8, 800), S('t', 'Wall', 2.4, 0.8, 20)], make: (s, c) => openBox(s.w, s.h, s.d, s.t, c) },
  cable: { label: 'Cable', group: 'Shapes', tint: C.dark, made: 'rubber', sizes: [S('l', 'Length', 80, 5, 800), S('dia', 'Thickness', 3, 0.5, 30)], make: (s, c) => [wire([[-s.l / 2, 0, 0], [-s.l / 5, s.l / 12, s.l / 14], [s.l / 5, -s.l / 14, -s.l / 14], [s.l / 2, 0, 0]], s.dia / 2, c)] },

  // ---- brains
  'pi-zero': {
    label: 'Raspberry Pi Zero 2 WH', group: 'Brains', cost: 18, does: 'A whole computer the size of a stick of gum. It runs the software, talks to Wi-Fi and Bluetooth, and controls everything plugged into its 40 pins.',
    make: () => [plate(65, 1.4, 30, 3, 0, 0, 0, C.pcb, { holes: [[-29, -11.5, 1.4], [29, -11.5, 1.4], [-29, 11.5, 1.4], [29, 11.5, 1.4]] }),
      box(14, 1.3, 14, -5, 1.35, 1, C.metal), box(9, 1, 9, 12, 1.2, 1, C.chip), box(12, 1.4, 11.5, -26.5, 1.4, 2, C.metal), ...pins(20, 0, 0.7, -11.6), box(1, 0.5, 1, 0, 0.9, -9, C.gold),
      box(11.2, 3.2, 7.6, -20.1, 2.3, 11.6, C.metal), box(7.6, 2.6, 5.6, 8.9, 2, 12.6, C.metal), box(7.6, 2.6, 5.6, 21.5, 2, 12.6, C.metal), box(3.6, 1.4, 17, 31, 1.4, 0, C.dark), cyl(0.9, 0.6, -30, 1, 8, '#5dffa0', { glow: 1, seg: 8 })],
  },
  'pi-board': {
    label: 'Raspberry Pi 5', group: 'Brains', cost: 60, does: 'A small but full computer. It draws the pictures, runs the software and has proper USB and video sockets.',
    make: () => [plate(85, 1.6, 56, 3, 0, 0, 0, C.pcb, { holes: [[-39, -24.5, 1.4], [19, -24.5, 1.4], [-39, 24.5, 1.4], [19, 24.5, 1.4]] }), box(17, 2.4, 17, -12, 2, -2, C.metal), box(12, 1.2, 12, 9, 1.4, -4, C.chip), ...pins(20, -10, 0.8, -24),
      box(17, 15.6, 13.4, 35, 8.6, -18, C.metal), box(17, 15.6, 13.4, 35, 8.6, 0, C.metal), box(21, 13.5, 16, 33, 7.5, 18, C.steel), ...usbC(-31, 2.4, 25.4), box(7, 3.2, 7.6, -16, 2.4, 25, C.metal), box(7, 3.2, 7.6, -2, 2.4, 25, C.metal)],
  },
  esp32: {
    label: 'ESP32 board', group: 'Brains', cost: 7, does: 'A tiny, cheap computer-on-a-chip with Wi-Fi and Bluetooth. It runs one program you write, over and over, from the moment it has power.',
    make: () => [plate(52, 1.6, 28, 2, 0, 0, 0, C.pcbDark), box(18, 3.2, 25.5 * 0.7, 13, 2.4, 0, C.metal), box(6.5, 0.6, 18, 23, 1.1, 0, C.black), box(5, 1, 5, -8, 1.3, 0, C.chip), ...usbC(-24, 2.4, 0, 90), box(4, 2, 3, -17, 1.8, 8, C.white), box(4, 2, 3, -17, 1.8, -8, C.white), ...pins(17, 0, -0.8, -12.4, { down: true }), ...pins(17, 0, -0.8, 12.4, { down: true }), cyl(0.8, 0.6, -14, 1.1, 4, '#ff6a6a', { glow: 1, seg: 8 })],
  },
  xiao: {
    label: 'XIAO tiny board', group: 'Brains', cost: 13, does: 'A thumbnail-sized computer with Bluetooth. Small enough to wear, and it can charge its own battery.',
    make: () => [plate(21, 1.2, 17.5, 1.5, 0, 0, 0, C.pcbDark), box(12, 1.8, 10, 3, 1.5, 0, C.metal), ...usbC(-8.5, 2.2, 0, 90), ...pads(7, 0, 0.7, -7.6), ...pads(7, 0, 0.7, 7.6), cyl(0.6, 0.5, 8.5, 0.9, 6, '#6fe7ff', { glow: 1, seg: 8 })],
  },
  'micro-sd': { label: 'MicroSD card', group: 'Brains', cost: 8, does: 'The computer\'s memory: its operating system and your program live on this card.', make: () => [plate(15, 1, 11, 1, 0, 0, 0, C.dark), box(1.6, 0.4, 8, 6, 0.6, 0, C.gold), box(7, 0.2, 8, -2, 0.6, 0, C.red)] },

  // ---- senses
  'mini-camera': {
    label: 'Mini camera', group: 'Senses', cost: 15, does: 'The eye. It sends pictures to the computer through a flat ribbon cable.',
    make: () => [box(8.6, 4, 8.6, 0, 0, 0, C.dark), cyl(3.4, 2, 0, 3, 0, C.black), cyl(2.1, 0.5, 0, 4.1, 0, '#28456e'), tor(3.1, 0.3, 0, 4, 0, C.metal), box(6, 0.3, 26, 0, -1.6, -16, C.copper), box(11.5, 0.8, 5, 0, -1.6, -31, C.pcbDark)],
  },
  camera: {
    label: 'Camera module', group: 'Senses', cost: 24, does: 'A sharper eye with autofocus, on a small board that\'s easy to screw down.',
    make: () => [plate(25, 1, 24, 2, 0, 0, 0, C.pcb, { holes: [[-10.5, -2, 1.1], [10.5, -2, 1.1], [-10.5, 10.5, 1.1], [10.5, 10.5, 1.1]] }), box(9, 5, 9, 0, 3, 2.4, C.dark), cyl(3.6, 3, 0, 7, 2.4, C.black), cyl(2.2, 0.5, 0, 8.6, 2.4, '#28456e'), box(21, 2.6, 5.4, 0, -1.6, -8.6, C.white)],
  },
  'mic-round': {
    label: 'INMP441 microphone', group: 'Senses', cost: 4, does: 'A digital ear. It turns sound straight into numbers, so there\'s no crackle from the wires.',
    make: () => [cyl(7, 1.6, 0, 0, 0, C.pcbBlue, { seg: 32 }), box(4.7, 1, 3.8, 0, 1.3, 0, C.gold), cyl(0.5, 0.3, 1.2, 1.9, 0, C.black, { seg: 10 }), ...range(6, (i) => cyl(0.8, 0.3, Math.cos((i * 60 + 30) * RAD) * 5.3, 0.9, Math.sin((i * 60 + 30) * RAD) * 5.3, C.gold, { seg: 10 }))],
  },
  pir: { label: 'Motion sensor (PIR)', group: 'Senses', cost: 3, does: 'Notices the heat of a person moving, even in the dark. The white dome gathers heat from all round the room.', make: () => [plate(32, 1.6, 24, 1, 0, 0, 0, C.pcb), box(23, 3, 23, 0, 2.3, 0, C.white), sph(11.5, 0, 3.8, 0, C.white, { half: true }), tor(8.1, 0.3, 0, 12, 0, C.metal), tor(11, 0.3, 0, 7, 0, C.metal), cyl(3, 4, -11, -2.8, 7, C.yellow, { seg: 12 }), cyl(3, 4, -11, -2.8, -7, C.yellow, { seg: 12 })] },
  climate: { label: 'Temperature and humidity sensor', group: 'Senses', cost: 6, does: 'Feels how warm and how damp the air is.', make: () => board(15, 12, { c: C.pcbBlue, chips: [[0, -2, 2.5, 2.5, 1, C.metal], [4, -2, 2, 1.2, 0.8]], n: 4, hole: 1.4 }) },
  light: { label: 'Light sensor', group: 'Senses', cost: 5, does: 'Measures how bright the room is, so lights only come on when they\'re needed.', make: () => board(18, 14, { c: C.pcbBlue, chips: [[0, -2, 3, 2, 1, '#38527c'], [6, -2, 2, 1.2, 0.8]], n: 5, hole: 1.4 }) },
  imu: { label: 'Motion chip (IMU)', group: 'Senses', cost: 9, does: 'Feels tilting, turning and shaking, the way your phone knows which way up it is.', make: () => board(18, 14, { c: C.pcbDark, chips: [[0, -1.5, 3, 3, 1], [6, -3, 1.6, 1, 0.7, C.yellow], [-6, -3, 1.6, 1, 0.7, C.yellow]], n: 6, hole: 1.4 }) },
  muscle: { label: 'Muscle sensor', group: 'Senses', cost: 28, does: 'Picks up the tiny electrical signal your muscles make when a finger moves.', make: () => [...board(28, 16, { c: C.pcbDark, chips: [[-5, 0, 5, 5], [5, 0, 3, 3]], n: 6 }), ...[-9, 0, 9].map((x) => cyl(3.6, 1.6, x, -1.6, 0, C.metal, { seg: 24 }))] },
  distance: {
    label: 'Distance sensor', group: 'Senses', cost: 4, does: 'Measures how far away things are by sending out a sound too high to hear and timing the echo, like a bat.',
    make: () => [plate(45, 1.6, 20, 1, 0, 0, 0, C.pcbBlue), ...[-13, 13].flatMap((x) => [cyl(8, 12, x, 6.8, 0, C.metal, { seg: 32 }), cyl(6.6, 0.6, x, 13, 0, C.dark, { seg: 32 })]), box(9, 3.4, 3.6, 0, 2.5, -6, C.metal), ...pins(4, 0, -0.8, 8.5, { down: true })],
  },

  // ---- sound
  amp: { label: 'MAX98357A amplifier', group: 'Sound', cost: 6, does: 'Makes the computer\'s quiet digital sound strong enough to push a speaker.', make: () => [...board(19, 18, { c: C.pcbDark, chips: [[0, 1, 3, 3, 1], [-5, 1, 1.8, 1, 0.8, C.yellow]], n: 7, r: 1 }), box(7.2, 7, 6.6, 0, 4.3, -5.4, C.pcbBlue), cyl(1.3, 0.4, -1.8, 7.9, -5.4, C.metal, { seg: 12 }), cyl(1.3, 0.4, 1.8, 7.9, -5.4, C.metal, { seg: 12 })] },
  speaker: {
    label: 'Speaker', group: 'Sound', cost: 4, does: 'Turns electricity into sound by shaking a paper cone in and out.',
    sizes: [S('dia', 'Diameter', 40, 12, 300), S('h', 'Depth', 14, 4, 200)],
    make: ({ dia, h }) => { const r = dia / 2; return [cyl(r * 0.5, h * 0.42, 0, h * 0.21, 0, C.steel, { seg: 32 }), lathe([[r * 0.45, h * 0.42], [r * 0.9, h * 0.86], [r, h * 0.86], [r, h], [r * 0.9, h]], C.dark), lathe([[r * 0.24, h * 0.55], [r * 0.8, h * 0.92]], '#3b465c'), tor(r * 0.85, r * 0.07, 0, h * 0.94, 0, C.rubber), sph(r * 0.27, 0, h * 0.56, 0, C.steel, { sy: 0.7, half: true })]; },
  },

  // ---- screens and light
  'round-display': {
    label: 'GC9A01 round display', group: 'Screens and light', cost: 10, does: 'A round full-colour screen, 240 dots across. It shows the animated eyes.',
    make: () => [cyl(18.8, 1.6, 0, 0, 0, C.pcbBlue, { seg: 48 }), box(19, 1.6, 6, 0, 0, 20, C.pcbBlue), cyl(17.6, 1.8, 0, 1.7, 0, C.black, { seg: 48 }), face({ r: 16.2, p: [0, 2.7, 0], show: 'eyes' }), tor(17, 0.4, 0, 2.6, 0, C.metal), ...pads(7, 0, 1, 21.4)],
  },
  screen: {
    label: 'Flat screen', group: 'Screens and light', cost: 65, does: 'An ordinary flat screen, like a small monitor without its case.',
    sizes: [S('w', 'Width', 235, 20, 800), S('d', 'Height', 145, 20, 800), S('h', 'Thickness', 7, 2, 60)],
    make: ({ w, d, h }) => [plate(w, h, d, 3, 0, 0, 0, C.dark), plate(w - 4, 0.6, d - 4, 2, 0, h / 2 + 0.3, 0, C.black), face({ s: [w - 14, d - 14], p: [0, h / 2 + 0.8, 0], show: 'orb' }), box(w * 0.3, 3, d * 0.2, 0, -h / 2 - 1.5, 0, C.pcb)],
  },
  'led-ring': { label: 'LED ring', group: 'Screens and light', cost: 9, does: 'A circle of lights. Each one can be any colour, and the computer sets them one by one.', sizes: [S('dia', 'Diameter', 68, 20, 300), S('n', 'Lights', 16, 4, 60)], make: ({ dia, n }) => { const r = dia / 2 - 4; return [tube(dia / 2, dia / 2 - 8, 1.6, 0, 0, 0, C.black), ...range(n, (i) => box(5, 1.5, 5, Math.cos((i / n) * 2 * Math.PI) * r, 1.5, Math.sin((i / n) * 2 * Math.PI) * r, C.led, { glow: 1, q: [0, (-i / n) * 360, 0] }))]; } },
  'led-strip': { label: 'LED strip', group: 'Screens and light', cost: 14, does: 'A bendy ribbon of lights with a sticky back. Each light can be a different colour.', sizes: [S('l', 'Length', 260, 20, 800), S('n', 'Lights', 16, 2, 80)], make: ({ l, n }) => [box(l, 0.6, 10, 0, 0, 0, C.white), ...range(n, (i) => box(5, 1.5, 5, (i - (n - 1) / 2) * (l / n), 1, 0, C.led, { glow: 1 })), ...[-3, 0, 3].map((z) => cyl(0.8, 0.3, -l / 2 + 2, 0.4, z, C.copper, { seg: 8 }))] },
  acrylic: { label: 'Clear acrylic sheet', group: 'Screens and light', cost: 9, see: 0.24, does: 'Clear plastic that works as a see-through mirror: you see the room through it and the picture floating in it.', sizes: [S('w', 'Width', 235, 10, 800), S('d', 'Height', 205, 10, 800), S('h', 'Thickness', 3, 1, 20)], make: ({ w, d, h }) => [plate(w, h, d, 2, 0, 0, 0, '#a9e6ff')] },
  projection: {
    label: 'Floating picture', group: 'Screens and light', cost: 0, see: 0.6, does: 'The picture itself. It isn\'t an object: it\'s the reflection you see hanging in the acrylic.', sizes: [S('dia', 'Size', 84, 10, 400)],
    make: ({ dia }) => { const r = dia / 2; return [sph(r * 0.3, 0, 0, 0, '#9ff0ff', { glow: 1 }), ...[[0, 0], [90, 0], [60, 40], [120, 70]].map(([x, z], i) => tor(r * (i === 0 ? 1 : 0.72 + i * 0.07), r * 0.012, 0, 0, 0, '#8adfff', { glow: 1, q: [x, 0, z] })), ...range(12, (i) => sph(r * 0.028, Math.cos(i * 30 * RAD) * r, 0, Math.sin(i * 30 * RAD) * r, '#ffffff', { glow: 1 }))]; },
  },

  // ---- power
  battery: {
    label: 'Lithium battery pouch', group: 'Power', cost: 9, does: 'The rechargeable battery, the same kind that is in a phone. Never bend it, pierce it or leave it charging unwatched.', sizes: [S('w', 'Length', 50, 10, 300), S('h', 'Thickness', 8, 2, 60), S('d', 'Width', 34, 8, 200)],
    make: ({ w, h, d }) => [plate(w, h, d, Math.min(3, h / 2), 0, 0, 0, '#8796ad'), box(3, h * 0.6, d * 0.8, w / 2 + 1, 0, 0, C.yellow), box(w * 0.5, 0.3, d * 0.5, -w * 0.08, h / 2 + 0.15, 0, C.pcbBlue), wire([[w / 2 + 2, 0, 3], [w / 2 + 8, 2, 5], [w / 2 + 14, 0, 2]], 0.8, C.red), wire([[w / 2 + 2, 0, -3], [w / 2 + 8, 2, -5], [w / 2 + 14, 0, -2]], 0.8, C.black), box(6, 4.5, 7, w / 2 + 16, 0, 0, C.white)],
  },
  'power-board': { label: 'Charger and 5 V booster', group: 'Power', cost: 14, does: 'Charges the battery safely from USB, and lifts the battery\'s 3.7 volts to the steady 5 volts the computer needs.', make: () => [...board(36, 18, { c: C.pcbBlue, chips: [[4, 3, 4, 4], [-6, -4, 3, 3]], r: 1.5 }), box(7.3, 4, 7.3, 6, 2.8, -4, C.steel), ...usbC(-15.5, 2.4, 0, 90), box(6, 5, 7.5, 14.5, 3.3, 0, C.white), cyl(0.7, 0.5, -8, 1, 6, '#5dffa0', { glow: 1, seg: 8 }), cyl(0.7, 0.5, -5, 1, 6, '#ff8f5d', { glow: 1, seg: 8 })] },
  'battery-pack': { label: 'Two-cell battery pack', group: 'Power', cost: 16, does: 'Two chunky rechargeable cells in a holder. Enough push for motors.', make: () => [...openBox(77, 16, 41, 1.6, C.dark), ...[-9.6, 9.6].flatMap((z) => [cyl(9, 65, 0, 2, z, '#3f79c4', { q: [0, 0, 90], seg: 28 }), cyl(3, 1.6, 33.2, 2, z, C.metal, { q: [0, 0, 90], seg: 14 })])] },
  psu: { label: 'Mains power adapter', group: 'Power', cost: 12, does: 'Turns the dangerous electricity from the wall into a safe low voltage. Buy it ready-made; never build this bit.', make: () => [plate(72, 30, 42, 5, 0, 0, 0, C.dark), box(44, 0.4, 24, 0, 15.2, 0, C.shellLight), wire([[36, 0, 0], [52, -2, 4], [64, -10, -4], [82, -12, 0]], 1.8, C.black), cyl(3, 12, 88, -12, 0, C.metal, { q: [0, 0, 90], seg: 16 })] },
  'converter': { label: 'Voltage converter', group: 'Power', cost: 5, does: 'Steps a higher voltage down to a steady 5 volts, wasting very little as heat.', make: () => [...board(43, 21, { c: C.pcbBlue, chips: [[2, 0, 10, 9, 4]] }), cyl(4, 9, -15, 5.3, 0, C.metal, { seg: 24 }), cyl(4, 9, 16, 5.3, -3, C.metal, { seg: 24 }), tor(5, 2, 6, 5, 4, C.copper), box(4, 9, 9, -6, 5.3, 4, C.pcbDark)] },

  // ---- controls
  button: { label: 'Push button', group: 'Controls', cost: 2, does: 'Joins two wires while you press it, and the computer notices.', sizes: [S('dia', 'Diameter', 12, 4, 100)], tint: C.white, make: ({ dia }, c) => [cyl(dia / 2, 2, 0, 0, 0, C.steel, { seg: 32 }), cyl(dia * 0.38, 3, 0, 2, 0, c, { seg: 32 }), cyl(dia * 0.4, 8, 0, -5, 0, C.dark, { seg: 24 }), box(1, 5, 2.4, -dia * 0.18, -11, 0, C.gold), box(1, 5, 2.4, dia * 0.18, -11, 0, C.gold)] },
  switch: { label: 'Slide switch', group: 'Controls', cost: 1.5, does: 'A little lever that stays where you put it: on or off.', make: () => [box(14, 5, 6, 0, 0, 0, C.metal), box(9, 0.6, 3, 0, 2.6, 0, C.black), box(4, 3.4, 2.6, -2.4, 4, 0, C.red), ...[-4, 0, 4].map((x) => box(1, 4, 0.6, x, -4.5, 0, C.gold))] },
  knob: { label: 'Turning knob', group: 'Controls', cost: 4, does: 'A dial that clicks as it turns. The computer counts the clicks.', sizes: [S('dia', 'Diameter', 22, 6, 120)], tint: C.shellLight, make: ({ dia }, c) => [cyl(dia / 2, 13, 0, 6.5, 0, c, { r2: dia * 0.45, seg: 40 }), box(1.4, 0.5, dia * 0.3, 0, 13.2, -dia * 0.25, C.white), cyl(3.4, 6, 0, -3, 0, C.metal, { seg: 20 }), box(12, 6, 12, 0, -8, 0, C.steel)] },

  // ---- movement
  servo: {
    label: 'Small servo motor', group: 'Movement', cost: 5, does: 'A motor that turns to an exact angle and holds it there, like an elbow.', sizes: [S('size', 'Size', 23, 12, 80)],
    make: ({ size }) => { const k = size / 23; return [box(23 * k, 22.5 * k, 12.2 * k, 0, 0, 0, C.pcbBlue), box(32.2 * k, 2.4 * k, 12 * k, 0, 6 * k, 0, C.pcbBlue), cyl(5.9 * k, 4 * k, -5.4 * k, 13 * k, 0, C.pcbBlue, { seg: 24 }), cyl(2.4 * k, 3.4 * k, -5.4 * k, 16.6 * k, 0, C.white, { seg: 16 }), plate(30 * k, 1.6 * k, 6 * k, 3 * k, -5.4 * k, 18.6 * k, 0, C.white)]; },
  },
  motor: { label: 'Geared motor', group: 'Movement', cost: 3.5, does: 'A small motor with gears that swap speed for strength, so it can push something heavy slowly.', make: () => [plate(37, 19, 22, 4, -8, 0, 0, C.yellow), cyl(10, 26, 23, 0, 0, C.metal, { q: [0, 0, 90], seg: 28 }), box(3, 19, 21, 11, 0, 0, C.white), cyl(2.7, 9, -15, 0, 15, C.white, { q: [90, 0, 0], seg: 16 })] },
  wheel: { label: 'Wheel', group: 'Movement', cost: 3, does: 'A grippy rubber tyre on a plastic hub that pushes onto the motor.', sizes: [S('dia', 'Diameter', 65, 10, 300), S('h', 'Width', 26, 3, 120)], make: ({ dia, h }) => { const r = dia / 2; return [tube(r, r * 0.76, h, 0, 0, 0, C.rubber), tube(r * 0.77, r * 0.66, h * 0.86, 0, 0, 0, C.yellow), cyl(r * 0.2, h * 0.8, 0, 0, 0, C.yellow, { seg: 24 }), ...range(5, (i) => box(r * 0.52, h * 0.3, r * 0.14, Math.cos(i * 72 * RAD) * r * 0.42, 0, Math.sin(i * 72 * RAD) * r * 0.42, C.yellow, { q: [0, -i * 72, 0] })), ...range(18, (i) => box(1.4, h, 3, Math.cos(i * 20 * RAD) * r, 0, Math.sin(i * 20 * RAD) * r, C.rubber, { q: [0, -i * 20, 0] }))]; } },
  'motor-driver': { label: 'Motor driver', group: 'Movement', cost: 5, does: 'The muscle between the computer and the motors. The computer says which way and how fast; this passes on the big current.', make: () => [plate(43, 1.6, 43, 2, 0, 0, 0, '#7e2f3a', { holes: [[-18.5, -18.5, 1.5], [18.5, -18.5, 1.5], [-18.5, 18.5, 1.5], [18.5, 18.5, 1.5]] }), ...range(7, (i) => box(1.4, 24, 14, -9 + i * 3, 13, -12, C.black)), box(22, 4, 14, 0, 3, -12, C.black), box(15, 10, 8, 0, 5.8, 17, C.pcbBlue), box(8, 10, 11, -17, 5.8, 1, C.pcbBlue), box(8, 10, 11, 17, 5.8, 1, C.pcbBlue), cyl(4, 10, 8, 5.8, 4, C.dark, { seg: 24 })] },
  buzz: { label: 'Buzz motor', group: 'Movement', cost: 2, does: 'A coin with an off-centre weight inside. It spins and you feel a buzz, like a phone on silent.', make: () => [cyl(5, 2.8, 0, 0, 0, C.metal, { seg: 32 }), cyl(3.4, 0.3, 0, 1.5, 0, C.steel, { seg: 24 }), wire([[4.5, 0, 0], [9, 0.6, 1.5], [14, 0, 0]], 0.5, C.red), wire([[4.5, 0, -1], [9, 0.6, -1.5], [14, 0, -1]], 0.5, C.pcbBlue)] },

  // ---- bodies and frames
  'round-base': {
    label: 'Round shell, bottom', group: 'Bodies', tint: C.shell, cost: 4, see: 0.94, does: 'The bottom half of the case. It holds the battery and boards and keeps fingers off them.', sizes: [S('dia', 'Diameter', 92, 20, 400), S('h', 'Height', 26, 6, 200)],
    make: ({ dia, h }, c) => { const r = dia / 2, t = 2.4; return [lathe([[0, 0], [r - 6, 0], [r, 5], [r, h], [r - t, h], [r - t, 6], [r - 7, t], [0, t]], c), plate(13, 5, 3, 2, 0, h * 0.45, -r + 0.6, C.black), ...range(9, (i) => cyl(1.1, 0.6, Math.sin((i - 4) * 9 * RAD) * r, h * 0.55, Math.cos((i - 4) * 9 * RAD) * r, C.black, { seg: 10, q: [0, (i - 4) * 9 - 90, 90] })), ...[45, 135, 225, 315].map((a) => cyl(5, 1.6, Math.cos(a * RAD) * r * 0.66, -0.8, Math.sin(a * RAD) * r * 0.66, C.rubber, { seg: 20 }))]; },
  },
  'round-lid': {
    label: 'Round shell, top', group: 'Bodies', tint: C.shellLight, cost: 3, see: 0.94, does: 'The top half of the case, with a round window for the screen.', sizes: [S('dia', 'Diameter', 92, 20, 400), S('h', 'Height', 8, 3, 100), S('hole', 'Window', 35, 0, 380)],
    make: ({ dia, h, hole }, c) => { const r = dia / 2, w = Math.min(hole / 2, r - 8), t = 2; return [lathe([[r, 0], [r, h * 0.45], [r - 5, h], [w, h], [w, h - t], [r - 6, h - t], [r - 2.4, h * 0.4], [r - 2.4, 0], [r, 0]], c), tor(w + 1.4, 0.5, 0, h, 0, '#8adfff', { glow: 1 }), tor(r, 0.35, 0, 0.6, 0, '#8adfff', { glow: 1 })]; },
  },
  shutter: { label: 'Sliding camera cover', group: 'Bodies', tint: C.red, cost: 1, does: 'A little door you slide across the lens. When it\'s shut the camera can\'t see, whatever the software does.', make: (s, c) => [box(24, 1.2, 1.4, 0, 0, -6, C.steel), box(24, 1.2, 1.4, 0, 0, 6, C.steel), plate(12, 1.2, 10.6, 1.5, 4, 0, 0, c), box(1.4, 1.6, 7, 7.6, 1.2, 0, C.white)] },
  frame: { label: 'Open frame', group: 'Bodies', tint: C.shell, made: 'metal', cost: 14, does: 'The skeleton that holds everything at the right height and angle.', sizes: [S('w', 'Width', 256, 20, 800), S('h', 'Height', 165, 20, 800), S('d', 'Depth', 166, 20, 800), S('t', 'Bar', 8, 2, 60)], make: ({ w, h, d, t }, c) => [...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => box(t, h, t, x * (w - t) / 2, 0, z * (d - t) / 2, c)), ...[-1, 1].flatMap((y) => [box(w - 2 * t, t, t, 0, y * (h - t) / 2, -(d - t) / 2, c), ...(y > 0 ? [box(w - 2 * t, t, t, 0, (h - t) / 2, (d - t) / 2, c)] : []), box(t, t, d - 2 * t, -(w - t) / 2, y * (h - t) / 2, 0, c), box(t, t, d - 2 * t, (w - t) / 2, y * (h - t) / 2, 0, c)])] },
  arm: { label: 'Arm', group: 'Bodies', tint: C.shellLight, cost: 6, does: 'A stiff bar that joins two joints.', sizes: [S('l', 'Length', 160, 15, 800), S('w', 'Width', 22, 5, 120), S('gap', 'Gap', 24, 2, 200)], make: ({ l, w, gap }, c) => [...[-1, 1].map((s) => plate(l + w, 3, w, w / 2, 0, s * (gap / 2 + 1.5), 0, c, { holes: [[-l / 2, 0, w * 0.2], [l / 2, 0, w * 0.2], [0, 0, w * 0.22], [-l / 4, 0, w * 0.18], [l / 4, 0, w * 0.18]] })), ...[-l / 3, l / 3].map((x) => cyl(2.4, gap, x, 0, 0, C.metal, { seg: 16 }))] },
  'lamp-base': { label: 'Weighted base', group: 'Bodies', tint: C.shell, cost: 12, does: 'A heavy foot so the lamp doesn\'t tip over when it leans.', sizes: [S('dia', 'Diameter', 150, 30, 500), S('h', 'Height', 24, 6, 200)], make: ({ dia, h }, c) => { const r = dia / 2; return [lathe([[0, 0], [r - 2, 0], [r, 2], [r, h * 0.6], [r * 0.86, h], [r * 0.3, h], [r * 0.3, h - 2], [0, h - 2]], c), tor(r * 0.93, 0.7, 0, h * 0.82, 0, '#8adfff', { glow: 1 }), ...[90, 210, 330].map((a) => cyl(7, 2, Math.cos(a * RAD) * r * 0.75, -1, Math.sin(a * RAD) * r * 0.75, C.rubber, { seg: 20 }))]; } },
  'lamp-head': { label: 'Lamp shade', group: 'Bodies', tint: C.shellLight, cost: 6, does: 'The hood that points the light downwards and keeps it out of your eyes.', sizes: [S('dia', 'Diameter', 92, 20, 400), S('h', 'Height', 52, 10, 300)], make: ({ dia, h }, c) => { const r = dia / 2; return [lathe([[r, -h / 2], [r, -h / 2 + 5], [r * 0.42, h * 0.3], [r * 0.34, h / 2], [0, h / 2], [0, h / 2 - 2.4], [r * 0.3, h / 2 - 2.4], [r * 0.38, h * 0.26], [r - 2.4, -h / 2 + 4], [r - 2.4, -h / 2], [r, -h / 2]], c), ...range(4, (i) => tor(r * 0.42, 0.6, 0, h * 0.28 + i * 2.6, 0, C.steel))]; } },
  strap: { label: 'Wrist strap', group: 'Bodies', tint: C.rubber, made: 'rubber', cost: 6, does: 'A soft band that holds the sensors snugly against your skin.', sizes: [S('dia', 'Wrist', 62, 30, 160), S('h', 'Width', 24, 6, 80)], make: ({ dia, h }, c) => [tube(dia / 2 + 3, dia / 2, h, 0, 0, 0, c, { arc: 320, from: 20 }), tube(dia / 2 + 4.4, dia / 2 + 3, h * 0.86, 0, 0, 0, C.dark, { arc: 70, from: -30 }), box(4, h + 6, 3, 0, 0, dia / 2 + 4.5, C.metal), ...range(6, (i) => { const a = (45 + i * 9) * RAD; return cyl(1.3, 0.6, Math.sin(a) * (dia / 2 + 3), 0, Math.cos(a) * (dia / 2 + 3), C.black, { seg: 10, q: [0, i * 9 - 45, 90] }); })] },
  pod: { label: 'Small case', group: 'Bodies', tint: C.shell, cost: 3, see: 0.9, does: 'A small rounded case that keeps the electronics together and the sweat out.', sizes: [S('w', 'Width', 44, 8, 400), S('h', 'Height', 15, 4, 200), S('d', 'Depth', 32, 8, 400)], make: ({ w, h, d }, c) => { const r = Math.min(w, d) * 0.22; return [plate(w, h * 0.7, d, r, 0, -h * 0.15, 0, c), plate(w - 3, h * 0.3, d - 3, r * 0.85, 0, h * 0.35, 0, c), plate(w * 0.4, 0.5, 2.4, 1.1, 0, h / 2 + 0.2, 0, '#8adfff', { glow: 1 })]; } },
  chassis: { label: 'Chassis plate', group: 'Bodies', tint: C.shellLight, cost: 8, does: 'A floor for something on wheels. The holes let you screw things on wherever they fit.', sizes: [S('w', 'Length', 210, 30, 800), S('d', 'Width', 116, 20, 800), S('h', 'Thickness', 3, 1, 20)], make: ({ w, d, h }, c) => [plate(w, h, d, 14, 0, 0, 0, c, { holes: range(7, (i) => [(i - 3) * (w / 8), 0]).flatMap(([x]) => [[x, -d * 0.36, 2.2], [x, d * 0.36, 2.2]]).concat([[-w * 0.3, 0, 9], [0, 0, 9], [w * 0.3, 0, 9]]) })] },
  posts: { label: 'Four spacer posts', group: 'Bodies', cost: 3, does: 'Little metal pillars that hold one plate above another.', sizes: [S('w', 'Length apart', 180, 5, 800), S('d', 'Width apart', 90, 5, 800), S('h', 'Height', 34, 3, 300)], make: ({ w, d, h }) => [[-1, -1], [1, -1], [-1, 1], [1, 1]].flatMap(([x, z]) => [cyl(3, h, x * w / 2, 0, z * d / 2, C.gold, { seg: 6 }), cyl(2.6, 2, x * w / 2, h / 2 + 1, z * d / 2, C.metal, { seg: 16 })]) },
};
export const SHAPE_GROUPS = [...new Set(Object.values(SHAPES).map((s) => s.group))];

// ---------------------------------------------------------------- a part's shape, with its sizes filled in
export function sizesOf(shape) {
  const def = SHAPES[shape?.type] || SHAPES.box, out = {};
  for (const s of def.sizes || []) {
    const v = shape?.[s.key];
    out[s.key] = v !== null && v !== '' && v !== undefined && Number.isFinite(+v) ? Math.max(s.min, Math.min(s.max, +v)) : s.def;
  }
  return out;
}
export const known = (type) => Object.hasOwn(SHAPES, type);
// a type this Orbit doesn't have shows as a box, and stays as it is in the file
export function shapeOf(shape) {
  const def = known(shape?.type) ? SHAPES[shape.type] : SHAPES.box;
  const color = /^#[0-9a-f]{6}$/i.test(shape?.color || '') ? shape.color : def.tint || C.shellLight;
  return def.make(sizesOf(shape), color);
}
export const seeThrough = (shape) => (known(shape?.type) && SHAPES[shape.type].see) || 1;

// ---------------------------------------------------------------- Real life: what things are made of
// c: colour, m: [roughness, metalness, pattern (0 none, 1 wood grain, 2 circuit board tracks)], clear: see-through
const mat = (c, rough, metal = 0, pattern = 0, more) => ({ c, m: [rough, metal, pattern], ...more });
export const MATERIALS = {
  plastic: { label: 'Plastic', ...mat('#e6e3dc', 0.52) },
  metal: { label: 'Aluminium or steel', ...mat('#cdd1d6', 0.36, 1) },
  copper: { label: 'Copper or brass', ...mat('#d99a5e', 0.3, 1) },
  wood: { label: 'Wood', ...mat('#b98a56', 0.72, 0, 1) },
  glass: { label: 'Clear plastic or glass', ...mat('#dff3f8', 0.06, 0, 0, { clear: true }) },
  rubber: { label: 'Rubber or silicone', ...mat('#202124', 0.92) },
  fabric: { label: 'Fabric or card', ...mat('#5b5f68', 1) },
  board: { label: 'Circuit board', ...mat('#0f6b3a', 0.42, 0, 2) },
};
// the library's own colours are made for the blueprint: this is what each one stands for
const REAL = {
  [C.pcb]: MATERIALS.board, [C.pcbBlue]: mat('#12468f', 0.42, 0, 2), [C.pcbDark]: mat('#15181f', 0.42, 0, 2), '#7e2f3a': mat('#a3202a', 0.42, 0, 2),
  [C.chip]: mat('#17181b', 0.5), [C.metal]: mat('#d5d8dc', 0.3, 1), [C.steel]: mat('#9a9fa6', 0.4, 1), [C.gold]: mat('#e8bd62', 0.28, 1), [C.copper]: mat('#d98a5b', 0.3, 1),
  [C.shell]: mat('#3a3e45', 0.55), [C.shellLight]: MATERIALS.plastic, [C.white]: mat('#f1f0ec', 0.45), [C.dark]: mat('#1d1f23', 0.55), [C.rubber]: MATERIALS.rubber,
  [C.red]: mat('#c4262e', 0.35), [C.yellow]: mat('#f0b21c', 0.45), [C.black]: mat('#0d0e10', 0.6), [C.glass]: mat('#0a0d14', 0.06),
  '#28456e': mat('#1a2c52', 0.05), '#38527c': mat('#24344f', 0.1), // lenses
  '#3b465c': mat('#2a2b2e', 0.95), '#8796ad': mat('#c3c8ce', 0.45, 0.9), '#3f79c4': mat('#2f6fc4', 0.3), '#a9e6ff': MATERIALS.glass, // speaker cone, battery foil, cell wrap, acrylic
};
const BOARDS = new Set([C.pcb, C.pcbBlue, C.pcbDark, '#7e2f3a']);
// a plain shape is what its name says it is, if its name says
const GUESS = [
  [/\b(wood|wooden|plywood|mdf|oak|pine|bamboo|timber)\b/i, 'wood'], [/\b(copper|brass|bronze)\b/i, 'copper'],
  [/\b(alumin\w*|steel|metal|iron|brackets?|screws?|bolts?|nuts?|washers?|rods?|shafts?|axles?|springs?|heat ?sinks?)\b/i, 'metal'],
  [/\b(acrylic|perspex|glass|windows?|lens|clear|transparent)\b/i, 'glass'], [/\b(rubber|silicone|gaskets?|seals?|feet|tyres?|grips?)\b/i, 'rubber'],
  [/\b(fabric|cloth|felt|leather|strap|cardboard|card|paper|foam)\b/i, 'fabric'], [/\b(pcb|circuit|driver board|breakout)\b/i, 'board'],
];
const chosenColour = (shape) => (/^#[0-9a-f]{6}$/i.test(shape?.color || '') ? shape.color.toLowerCase() : null);
const defOf = (shape) => (known(shape?.type) ? SHAPES[shape.type] : SHAPES.box);
// What the main body of a part is made of: a key of MATERIALS. '' where the library already says (a Raspberry Pi, or a
// plain shape in one of the library's own colours). leaveOut: ignore the part's own choice, to say what "automatic" is.
export function materialOf({ shape, name }, leaveOut = false) {
  const def = defOf(shape);
  if (!def.tint) return '';
  if (!leaveOut && Object.hasOwn(MATERIALS, shape?.material || '')) return shape.material;
  if (REAL[chosenColour(shape)]) return '';
  return (def.group === 'Shapes' && GUESS.find(([re]) => re.test(name || ''))?.[1]) || def.made || 'plastic';
}
// small things that are only worth drawing in Real life; none of them reaches outside the part by more than a hair
const DETAILS = {
  'pi-zero': () => [box(9.6, 1.7, 0.4, -20.1, 2.3, 15.4, C.black), box(6, 1.3, 0.4, 8.9, 2, 15.4, C.black), box(6, 1.3, 0.4, 21.5, 2, 15.4, C.black)],
  'pi-board': () => [...[-18, 0].flatMap((z) => [box(0.4, 5.2, 11.2, 43.5, 5, z, C.black), box(0.4, 5.2, 11.2, 43.5, 12.2, z, C.black)]), box(0.4, 9.5, 11.6, 43.5, 7, 18, C.black), ...[-16, -2].map((x) => box(5.8, 1.9, 0.4, x, 2.4, 28.8, C.black))],
};
// boards get gold round their holes and a scatter of tiny parts wherever there is room; chips get legs and a dot
function dress(prims, isBoard) {
  const out = [];
  for (const p of prims) {
    if (p.g === 'box' && p.c === C.chip && !p.q && Math.min(p.s[0], p.s[2]) >= 2.4) {
      const [w, h, d] = p.s, [x, y, z] = p.p, n = Math.max(2, Math.min(14, Math.floor(d / 1.1)));
      out.push(cyl(Math.min(0.5, d * 0.08), 0.06, x - w / 2 + w * 0.16, y + h / 2 + 0.02, z - d / 2 + d * 0.16, '#6b6f76', { seg: 10 }));
      for (const s of [-1, 1]) out.push(...range(n, (i) => box(0.6, 0.18, 0.4, x + s * (w / 2 + 0.25), y - h / 2 + 0.12, z + (i - (n - 1) / 2) * (d / n), C.metal)));
    }
    if (p.g !== 'plate' || p.q || !isBoard(p)) continue;
    const [w, h, d] = p.s, top = p.p[1] + h / 2;
    const taken = prims.filter((o) => o !== p).map((o) => growTurned(emptyBox(), primBox(o), o.q, o.p)).filter((b) => b.max[1] > top + 0.02 && b.min[1] < top + 2);
    for (const [hx, hz, hr] of p.holes || []) {
      out.push(tube(hr + 0.9, hr + 0.15, 0.08, p.p[0] + hx, top + 0.03, p.p[2] + hz, C.gold));
      taken.push({ min: [p.p[0] + hx - hr - 1, 0, p.p[2] + hz - hr - 1], max: [p.p[0] + hx + hr + 1, 0, p.p[2] + hz + hr + 1] });
    }
    let seed = 7; // the same board every time
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    let left = Math.min(22, Math.round((w * d) / 70));
    for (let tries = left * 6; tries > 0 && left > 0; tries--) {
      const x = p.p[0] + (Math.round((rnd() - 0.5) * (w - 4)) || 0), z = p.p[2] + (Math.round((rnd() - 0.5) * (d - 4)) || 0), across = rnd() > 0.5, tan = rnd() > 0.5;
      const rx = across ? 0.8 : 0.4, rz = across ? 0.4 : 0.8;
      if (taken.some((b) => x + rx + 0.4 > b.min[0] && x - rx - 0.4 < b.max[0] && z + rz + 0.4 > b.min[2] && z - rz - 0.4 < b.max[2])) continue;
      taken.push({ min: [x - rx, 0, z - rz], max: [x + rx, 0, z + rz] });
      left--;
      out.push(box(across ? 0.9 : 0.8, 0.5, across ? 0.8 : 0.9, x, top + 0.25, z, tan ? '#b08a5a' : C.chip));
      for (const s of [-1, 1]) out.push(box(across ? 0.35 : 0.8, 0.52, across ? 0.8 : 0.35, x + (across ? s * 0.62 : 0), top + 0.26, z + (across ? 0 : s * 0.62), C.metal));
    }
  }
  return out;
}
// The same solids as shapeOf, in real colours, with m (see mat) and clear on each, and the small details added.
// Its status has no say in it, on purpose: a part looks the same whether it is an idea or built.
export function realShapeOf({ shape, name }) {
  const def = defOf(shape), own = chosenColour(shape), body = (own || def.tint || C.shellLight).toLowerCase(), kind = materialOf({ shape, name }), made = MATERIALS[kind];
  const prims = def.make(sizesOf(shape), body).map((p) => ({ ...p, c: p.c.toLowerCase() }));
  const isBody = (p) => !!def.tint && p.c === body;
  const all = [...prims, ...(DETAILS[shape?.type]?.() || []), ...dress(prims, (p) => (made && isBody(p) ? kind === 'board' : BOARDS.has(p.c)))];
  return all.map((p) => {
    if (p.g === 'face' || p.glow) return p;
    const is = made && isBody(p) ? (own ? { ...made, c: own } : (kind === 'plastic' && REAL[p.c]) || made) : REAL[p.c] || { ...MATERIALS.plastic, c: p.c };
    // the library uses board colours for other things too (a servo, a label, a wire): tracks only on what is board-thin
    const thick = p.s ? p.s[1] : p.g === 'cyl' ? p.h : 0, tracks = is.m[2] !== 2 || is === made || (thick >= 0.5 && thick < 2);
    return { ...p, c: is.c, m: tracks ? is.m : [is.m[0], is.m[1], 0], clear: !!is.clear };
  });
}

// ---------------------------------------------------------------- measuring
// turned like Three.js's Euler 'XYZ': about z first, then y, then x
export function turn([x, y, z], q) {
  if (!q || !(q[0] || q[1] || q[2])) return [x, y, z];
  const [a, b, c] = q.map((d) => d * RAD);
  [x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)];
  [x, z] = [x * Math.cos(b) + z * Math.sin(b), -x * Math.sin(b) + z * Math.cos(b)];
  [y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
  return [x, y, z];
}
function primBox(p) {
  const sym = (x, y, z) => [[-x, -y, -z], [x, y, z]];
  switch (p.g) {
    case 'box': case 'plate': return sym(p.s[0] / 2, p.s[1] / 2, p.s[2] / 2);
    case 'cyl': { const r = Math.max(p.r, p.r2 ?? p.r); return sym(r, p.h / 2, r); }
    case 'tube': return sym(p.ro, p.h / 2, p.ro);
    case 'sph': { const h = p.r * (p.sy || 1); return [[-p.r, p.half ? 0 : -h, -p.r], [p.r, h, p.r]]; }
    case 'tor': return sym(p.r + p.t, p.t, p.r + p.t);
    case 'lathe': { const r = Math.max(...p.pts.map((a) => a[0])), ys = p.pts.map((a) => a[1]); return [[-r, Math.min(...ys), -r], [r, Math.max(...ys), r]]; }
    case 'wire': return [0, 1].map((m) => [0, 1, 2].map((i) => (m ? Math.max(...p.pts.map((a) => a[i])) + p.t : Math.min(...p.pts.map((a) => a[i])) - p.t)));
    case 'face': return p.r ? sym(p.r, 0.1, p.r) : sym(p.s[0] / 2, 0.1, p.s[1] / 2);
    default: return sym(1, 1, 1);
  }
}
export const emptyBox = () => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
function grow(b, v) { for (let i = 0; i < 3; i++) { b.min[i] = Math.min(b.min[i], v[i]); b.max[i] = Math.max(b.max[i], v[i]); } return b; }
function growTurned(out, [lo, hi], q, p) {
  for (let i = 0; i < 8; i++) { const v = turn([i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]], q); grow(out, v.map((n, k) => n + p[k])); }
  return out;
}
export function shapeBox(shape) { const b = emptyBox(); for (const p of shapeOf(shape)) growTurned(b, primBox(p), p.q, p.p); return b; }
// where a part is in the model (mm), boxed in along the model's axes
export function partBox(part) { const s = shapeBox(part.shape); return growTurned(emptyBox(), [s.min, s.max], part.rot, part.pos); }
export function joinBoxes(boxes) { const b = emptyBox(); boxes.forEach((x) => { grow(b, x.min); grow(b, x.max); }); return boxes.length ? b : { min: [-30, 0, -30], max: [30, 30, 30] }; }
export const boxMid = (b) => b.min.map((n, i) => (n + b.max[i]) / 2);
export const boxSize = (b) => b.min.map((n, i) => b.max[i] - n);

// The explode view: how far each part moves (mm) so that nothing is inside or touching anything else. They start out
// spread from the middle, then overlapping ones are pushed apart the shortest way, which opens a stack like a
// drawing in a manual. The lowest part stays at the model's own height, so nothing goes through the desk.
export function explodeLayout(parts, gap = null) {
  if (!parts.length) return { offsets: {}, box: joinBoxes([]) };
  const boxes = parts.map(partBox), whole = joinBoxes(boxes), mid = boxMid(whole);
  const g = gap ?? Math.max(3, Math.max(...boxSize(whole)) * 0.05);
  const items = boxes.map((b) => { const c = boxMid(b); return { from: c, at: c.map((n, i) => mid[i] + (n - mid[i]) * 1.35), half: boxSize(b).map((n) => n / 2) }; });
  for (let round = 0; round < 900; round++) {
    let moved = false;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i], b = items[j];
        const over = [0, 1, 2].map((k) => a.half[k] + b.half[k] + g - Math.abs(b.at[k] - a.at[k]));
        if (over.some((o) => o <= 1e-6)) continue;
        const k = over.indexOf(Math.min(...over));
        // which side: where they are now, else where they sit in the model, else their order
        const d = b.at[k] - a.at[k], home = b.from[k] - a.from[k];
        const way = (Math.abs(d) > 1e-6 ? d : Math.abs(home) > 1e-6 ? home : 1) > 0 ? 1 : -1;
        const push = over[k] / 2 + 0.01;
        a.at[k] -= way * push; b.at[k] += way * push;
        moved = true;
      }
    }
    if (!moved) break;
  }
  const spread = () => joinBoxes(items.map((x) => ({ min: x.at.map((n, i) => n - x.half[i]), max: x.at.map((n, i) => n + x.half[i]) })));
  const lift = whole.min[1] - spread().min[1];
  items.forEach((x) => { x.at[1] += lift; });
  return { offsets: Object.fromEntries(items.map((x, i) => [parts[i].id, x.at.map((n, k) => n - x.from[k])])), box: spread() };
}
