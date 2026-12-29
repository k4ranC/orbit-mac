// Soft UI sounds, synthesized with Web Audio (no audio files). Toggle in Settings.
import { settings } from './store.js';

let ctx = null;
let last = 0;
function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone({ from, to = from, dur = 0.08, type = 'sine', vol = 0.05, delay = 0 }) {
  const a = ac(), t = a.currentTime + delay;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t); o.stop(t + dur + 0.02);
}

function whoosh(up, dur = 0.22, vol = 0.035) {
  const a = ac(), t = a.currentTime;
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * dur), a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = a.createBufferSource(); src.buffer = buf;
  const f = a.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
  f.frequency.setValueAtTime(up ? 500 : 2400, t);
  f.frequency.exponentialRampToValueAtTime(up ? 2400 : 450, t + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + dur * 0.35); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(a.destination);
  src.start(t);
}

const SOUNDS = {
  click: () => tone({ from: 1500, to: 900, dur: 0.035, vol: 0.025 }),
  open: () => { whoosh(true); tone({ from: 420, to: 880, dur: 0.16, vol: 0.03, type: 'triangle' }); },
  close: () => { whoosh(false, 0.18); tone({ from: 700, to: 300, dur: 0.14, vol: 0.025, type: 'triangle' }); },
  toast: () => { tone({ from: 880, dur: 0.12, vol: 0.03 }); tone({ from: 1320, dur: 0.18, vol: 0.025, delay: 0.07 }); },
  launch: () => { whoosh(true, 0.3, 0.04); tone({ from: 300, to: 1200, dur: 0.25, vol: 0.03 }); },
  snap: () => tone({ from: 600, to: 1000, dur: 0.06, vol: 0.03, type: 'triangle' }),
  // hand controls: softer still (Settings → Hand controls mutes just these)
  handTick: () => tone({ from: 980, to: 1240, dur: 0.07, vol: 0.016 }),
  handGrab: () => tone({ from: 340, to: 520, dur: 0.12, vol: 0.024, type: 'triangle' }),
  handDrop: () => tone({ from: 520, to: 340, dur: 0.12, vol: 0.02, type: 'triangle' }),
  handThrow: () => { whoosh(true, 0.26, 0.03); tone({ from: 420, to: 1100, dur: 0.2, vol: 0.018 }); },
  handNo: () => tone({ from: 260, to: 210, dur: 0.12, vol: 0.024, type: 'triangle' }),
  // Create's workshop (its own mute button; Settings' sounds switch silences these too)
  crSelect: () => tone({ from: 1180, to: 1480, dur: 0.05, vol: 0.014 }),
  crPull: () => { tone({ from: 300, to: 460, dur: 0.13, vol: 0.022, type: 'triangle' }); tone({ from: 1500, to: 1900, dur: 0.06, vol: 0.008, delay: 0.05 }); },
  crSnap: () => { tone({ from: 520, to: 260, dur: 0.07, vol: 0.03, type: 'triangle' }); tone({ from: 1250, to: 1250, dur: 0.16, vol: 0.014, delay: 0.05 }); },
  crExplode: () => { whoosh(true, 0.5, 0.026); [392, 523, 659, 784].forEach((f, i) => tone({ from: f, to: f * 1.01, dur: 0.22, vol: 0.013, delay: i * 0.06 })); },
  crAssemble: () => { whoosh(false, 0.4, 0.02); [784, 659, 523, 392].forEach((f, i) => tone({ from: f, to: f * 0.995, dur: 0.18, vol: 0.013, delay: i * 0.06 })); },
  crSolid: () => { tone({ from: 180, to: 720, dur: 0.75, vol: 0.016, type: 'triangle' }); tone({ from: 1046, dur: 0.4, vol: 0.016, delay: 0.7 }); tone({ from: 1568, dur: 0.5, vol: 0.011, delay: 0.76 }); },
  // Lens: the shutter, and each second of its countdown
  shutter: () => { tone({ from: 2200, to: 1300, dur: 0.03, vol: 0.035, type: 'triangle' }); tone({ from: 1500, to: 800, dur: 0.05, vol: 0.03, type: 'triangle', delay: 0.06 }); },
  tick: () => tone({ from: 1040, dur: 0.07, vol: 0.03 }),
  error: () => { tone({ from: 300, dur: 0.09, vol: 0.04, type: 'square' }); tone({ from: 220, dur: 0.12, vol: 0.04, type: 'square', delay: 0.1 }); },
};

export function sound(name) {
  if (!settings.get('sounds') || settings.get('reduceMotion')) return;
  const now = performance.now();
  if (name === 'click' && now - last < 40) return;
  last = now;
  try { SOUNDS[name]?.(); } catch {}
}
