// The practice run for Hand controls: one gesture at a time, tried for real on a pretend panel, with nothing of Orbit's
// in reach. Some steps also fit the controls to the person: which hand the camera calls right (step 1), where it is
// comfortable (step 2, which Settings can run alone), and how close thumb and finger come in a pinch (step 4).
import { settings } from './store.js';
import { el } from './el.js';

const near = (e, box, pad = 0) => { const r = box.getBoundingClientRect(); return e.px >= r.left - pad && e.px <= r.right + pad && e.py >= r.top - pad && e.py <= r.bottom + pad; };
const centre = (box) => { const r = box.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };

// a pretend panel in the middle of the stage; move(dx, dy) is from where it was last put down
function pretend(stage, text = 'Practice panel') {
  const box = el('div', 'ht-box glass');
  box.append(el('div', 'ht-box-bar', text), el('div', 'ht-box-body'));
  stage.append(box);
  const p = { box, x: 0, y: 0, s: 1, dx: 0, dy: 0 };
  p.draw = () => { box.style.transform = `translate(${p.x + p.dx}px, ${p.y + p.dy}px) scale(${p.s})`; };
  p.move = (dx, dy) => { p.dx = dx; p.dy = dy; p.draw(); };
  p.put = () => { p.x += p.dx; p.y += p.dy; p.dx = p.dy = 0; box.classList.remove('held'); p.draw(); };
  return p;
}

// first: false for the ones the very first run leaves out (Settings → Practise the gestures has them all)
// each: title, text, and make(stage, { progress, hint }) → { on(event), frame(frame), end() }
const STEPS = [
  {
    title: () => `Raise your ${settings.get('handsDominant')} hand`,
    text: () => `Rest your elbow on the desk and hold your open ${settings.get('handsDominant')} hand at chest height, out to that side and clear of your face, palm to the screen. Only that hand for now. A hand that is low or resting is always ignored.`,
    make(stage, { progress, hint, gestures }) {
      let since = 0; const seen = { left: 0, right: 0 };
      return {
        frame({ t, hands }) {
          const up = hands.filter((h) => h.awake && h.open);
          if (hands.length > 1) hint('One hand only for this step.');
          if (up.length !== 1 || hands.length > 1) { since = 0; return progress(0); }
          since ||= t;
          if (up[0].label) seen[up[0].label]++;
          progress((t - since) / 1200);
        },
        end() {
          const label = seen.left > seen.right ? 'left' : seen.right > seen.left ? 'right' : '';
          if (label && label !== settings.get('handsDominant')) { settings.set({ handsSwap: !settings.get('handsSwap') }); gestures.set({ swap: !!settings.get('handsSwap') }); }
        },
      };
    },
  },
  {
    id: 'spot',
    title: () => 'Set your comfortable position',
    text: () => `Elbow on the desk, hold your open ${settings.get('handsDominant')} hand wherever it is comfortable, below your face, and keep it still. That spot becomes the middle of the screen.`,
    make(stage, { progress, hint, gestures }) {
      let held = null;
      return { frame({ t, hands }) {
        const h = hands.length === 1 && hands[0].raised && hands[0].open ? hands[0] : null;
        if (!h) { held = null; if (hands.length > 1) hint('One hand only for this step.'); return progress(0); }
        const x = 1 - h.cx, y = h.cy;
        if (!held || Math.hypot(x - held.x, y - held.y) > 0.04) held = { t, x, y, sx: 0, sy: 0, n: 0 };
        held.sx += x; held.sy += y; held.n++;
        const v = (t - held.t) / 1500;
        if (v >= 1) {
          const spot = { x: +(held.sx / held.n).toFixed(3), y: +(held.sy / held.n).toFixed(3), hand: settings.get('handsDominant') };
          settings.set({ handsSpot: spot }); gestures.set({ spot });
        }
        progress(v);
      } };
    },
  },
  {
    title: () => 'Point',
    text: () => 'Move your open hand and the glow follows. Touch each of the three lights.',
    make(stage, { progress, cue }) {
      const dots = [[22, 34], [76, 26], [50, 52]].map(([x, y]) => { const d = el('i', 'ht-dot'); d.style.left = `${x}%`; d.style.top = `${y}%`; stage.append(d); return d; });
      return { on(e) {
        if (e.type !== 'move') return;
        for (const d of dots) if (!d.classList.contains('hit') && near(e, d, 26)) { d.classList.add('hit'); cue('handTick'); }
        progress(dots.filter((d) => d.classList.contains('hit')).length / 3);
      } };
    },
  },
  {
    title: () => 'Pinch to click',
    text: () => 'Point at the button, then touch your thumb and first finger together and open them again, quickly. Three times.',
    make(stage, { progress, hint, gestures, cue }) {
      const b = el('div', 'ht-press', 'Pinch here'); stage.append(b);
      let n = 0, low = 9, began = 0, eased = false; const gaps = [];
      return {
        frame({ t, hands }) {
          const h = hands.find((x) => x.primary);
          if (!h) return;
          began ||= t;
          low = Math.min(low, h.gap);
          // eight seconds of trying and nothing closed it: a wider pinch counts from here on
          if (!n && !eased && t - began > 8000 && low < 0.5) { eased = true; gestures.set({ pinchOn: 0.34 }); hint('Bring the fingertips right together, side on to the camera.'); }
        },
        on(e) {
          if (e.type === 'grabend' || e.type === 'throw') { low = 9; return hint('That was a hold. Open your fingers again straight away.'); }
          if (e.type !== 'click') return;
          if (!near(e, b, 30)) { low = 9; return hint('Good pinch. Now with the glow on the button.'); }
          n++; gaps.push(low); low = 9; cue('click');
          b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit');
          progress(n / 3);
        },
        // between their closed gap and an open hand, within what still tells the two apart
        end() { if (!gaps.length) return; const g = [...gaps].sort((x, y) => x - y)[gaps.length >> 1]; settings.set({ handsPinch: +Math.max(0.22, Math.min(0.34, g + 0.14)).toFixed(3) }); },
      };
    },
  },
  {
    first: false,
    title: () => 'Right click',
    text: () => 'Point at the button, keep your first finger up, and quickly touch your thumb to your middle finger and open them again. Then pinch an item in the menu as usual. A pinch anywhere else closes it.',
    make(stage, { progress, hint, cue }) {
      const b = el('div', 'ht-press', 'Right click here'); stage.append(b);
      let menu = null;
      const shut = () => { menu?.remove(); menu = null; progress(0); };
      return { on(e) {
        if (e.type === 'rightclick') {
          if (!near(e, b, 30)) return hint('That was a right click. Now with the glow on the button.');
          shut(); menu = el('div', 'ht-menu glass'); menu.append(el('div', '', 'Practice item'), el('div', '', 'Another item'));
          stage.append(menu); cue('click'); progress(0.5); hint('Now pinch an item with your thumb and first finger.');
        }
        if (e.type === 'click' && menu) {
          if ([...menu.children].some((c) => near(e, c))) { cue('click'); progress(1); } else { shut(); hint('Closed. Right click the button again.'); }
        }
      } };
    },
  },
  {
    title: () => 'Grab and move',
    text: () => 'Pinch the panel by its title bar and hold. Carry it into the outline, then open your fingers to let go.',
    make(stage, { progress, hint, cue }) {
      const goal = el('div', 'ht-goal'); goal.style.left = '74%'; stage.append(goal);
      const p = pretend(stage); let held = false;
      return { on(e) {
        if (e.type === 'pinchstart') held = near(e, p.box, 12);
        if (e.type === 'grabstart' && held) { p.box.classList.add('held'); cue('handGrab'); }
        if (e.type === 'grabmove' && held) p.move(e.pdx, e.pdy);
        if ((e.type === 'grabend' || e.type === 'throw') && held) {
          held = false; p.put(); cue('handDrop');
          const [a, b] = centre(p.box), [c, d] = centre(goal);
          if (Math.hypot(a - c, b - d) < 90) progress(1); else hint('Nearly. Let go when it sits inside the outline.');
        }
      } };
    },
  },
  {
    first: false,
    title: () => 'Resize with both hands',
    text: () => 'Raise both hands, pinch with each, and pull them apart to stretch the panel. Bring them together to shrink it.',
    make(stage, { progress, hint, cue }) {
      const p = pretend(stage); let from = 1;
      return { on(e) {
        if (e.type === 'twostart') { from = p.s; p.box.classList.add('held'); cue('handGrab'); }
        if (e.type === 'twomove') { p.s = Math.max(0.5, Math.min(2.2, from * e.scale)); p.draw(); progress(Math.min(0.95, Math.max(0, (p.s - 1) / 0.4))); }
        if (e.type === 'twoend') { p.put(); cue('handDrop'); if (p.s >= 1.4) progress(1); else hint('Pull a little further before you let go.'); }
      } };
    },
  },
  {
    first: false,
    title: () => 'Throw',
    text: () => 'Grab the panel again and flick it quickly to one side while you hold it. In Orbit it goes to the screen on that side, or snaps to that half of this one.',
    make(stage, { progress, hint, cue }) {
      const p = pretend(stage); let held = false;
      return { on(e) {
        if (e.type === 'pinchstart') held = near(e, p.box, 12);
        if (e.type === 'grabstart' && held) { p.box.classList.add('held'); cue('handGrab'); }
        if (e.type === 'grabmove' && held) p.move(e.pdx, e.pdy);
        if (e.type === 'grabend' && held) { held = false; p.put(); hint('That set it down. Make it a short, sharp flick, like shaking water off your fingers.'); }
        if (e.type === 'throw' && held) {
          held = false; cue('handThrow');
          p.box.classList.add('thrown'); p.move(p.dx + (e.dir === 'left' ? -innerWidth : innerWidth), p.dy);
          progress(1);
        }
      } };
    },
  },
  {
    title: () => 'Scroll with two fingers',
    text: () => 'Hold up your first two fingers with the others folded, then move your hand up and down over the list.',
    make(stage, { progress }) {
      const list = el('div', 'ht-list glass scroll');
      for (let i = 1; i <= 40; i++) list.append(el('div', '', `Line ${i}`));
      stage.append(list); let sum = 0;
      return { on(e) {
        if (e.type !== 'scroll') return;
        const was = list.scrollTop; list.scrollTop -= e.pdy * 1.7;
        sum += Math.abs(list.scrollTop - was); progress(sum / 320);
      } };
    },
  },
  {
    first: false,
    title: () => 'Hold still to let go',
    text: () => 'An open hand held still for a moment releases or cancels: it lets go, closes menus and clears the highlight. Open your hand and hold it still.',
    make(stage, { progress }) { return { on(e) { if (e.type === 'palm') progress(1); } }; },
  },
  {
    title: () => 'Close your hand',
    text: () => 'Open your hand, then close it and hold for half a second. In Orbit that puts your panels aside, and the same again brings them back. Over other apps it mutes the sound.',
    make(stage, { progress, cue }) {
      const p = pretend(stage, 'Out of the way');
      return { frame({ hands }) { const h = hands.find((x) => x.primary)?.hold; if (h?.kind === 'fist') progress(h.k * 0.95); }, on(e) { if (e.type === 'fist') { cue('handThrow'); p.box.classList.add('thrown'); p.move(0, innerHeight); progress(1); } } };
    },
  },
  {
    title: () => 'Over other apps',
    text: () => 'With a video, slides or music in front, the same hand works those. Wave your open hand to the left for the next page or a jump forward, to the right to go back. A pinch plays or pauses; hold the pinch and move up or down for the volume. Try a wave to the left now, then stop.',
    make(stage, { progress, hint, gestures, cue }) {
      const p = pretend(stage, 'Slide 1');
      gestures.set({ swipe: true });
      return {
        on(e) {
          if (e.type !== 'swipe') return;
          cue('handThrow');
          if (e.dir === 'right') return hint('That was a wave to the right: back a page. Now to the left.');
          p.box.firstChild.textContent = 'Slide 2';
          p.box.animate([{ translate: '160px', opacity: 0 }, { translate: '0', opacity: 1 }], { duration: 320, easing: 'cubic-bezier(.16,1,.3,1)' });
          progress(1);
        },
        off() { gestures.set({ swipe: false }); },
      };
    },
  },
  {
    title: () => 'Call Lyra or Atlas',
    text: () => 'Make a telephone: thumb and little finger out, the other three folded, and hold it. That starts talking to whoever you last talked to, from any app, and hangs up when you make it again. (Here nobody is called.)',
    make(stage, { progress }) { return { frame({ hands }) { const h = hands.find((x) => x.primary)?.hold; if (h?.kind === 'call') progress(h.k * 0.95); }, on(e) { if (e.type === 'call') progress(1); } }; },
  },
];

// only: the id of one step to run by itself
export function startTutorial({ gestures, claimHands, cue, onClose, only = '' }) {
  const steps = only ? STEPS.filter((s) => s.id === only) : settings.get('handsTaught') ? STEPS : STEPS.filter((s) => s.first !== false);
  const root = el('div'); root.id = 'handsTut';
  root.innerHTML = `<div class="ht-stage"></div>
    <div class="ht-card glass"><div class="label"></div><h3></h3><p></p><div class="ht-bar"><i></i></div><small class="ht-hint"></small>
      <div class="ht-btns"><button class="btn ht-close" data-hand="ok">Close</button><button class="btn ht-back" data-hand="ok">Back</button><button class="btn primary ht-next" data-hand="ok">Skip this step</button></div></div>`;
  document.body.append(root);
  const $ = (s) => root.querySelector(s);
  let i = 0, step = null, done = false, timer = 0, closed = false;

  const hint = (t) => { $('.ht-hint').textContent = t || ''; };
  const progress = (v) => {
    if (done) return;
    $('.ht-bar i').style.width = `${Math.max(0, Math.min(1, v)) * 100}%`;
    if (v < 1) return;
    done = true; step.end?.(); hint('');
    root.classList.add('ok'); cue('open');
    timer = setTimeout(() => show(i + 1), 1000);
  };
  function show(n) {
    clearTimeout(timer);
    step?.off?.();
    i = Math.max(0, n); done = false;
    root.classList.remove('ok');
    $('.ht-stage').replaceChildren();
    $('.ht-bar i').style.width = '0'; hint('');
    $('.ht-back').hidden = i === 0;
    if (i >= steps.length) {
      step = null;
      if (only) return close();
      $('.label').textContent = 'Hand controls'; $('h3').textContent = 'You\'re ready';
      $('p').textContent = 'Anything that allows, sends, buys or deletes still needs the mouse. ⌃⌥H or the hand in the top bar turns the camera on and off, and it goes off by itself when no hand has been raised for a while. Right-click that hand to practise again, with four more gestures.';
      $('.ht-next').textContent = 'Done'; $('.ht-close').hidden = true;
      return;
    }
    const s = steps[i];
    $('.label').textContent = only ? 'Hand controls' : `Hand controls · ${i + 1} of ${steps.length}`;
    $('h3').textContent = s.title(); $('p').textContent = s.text();
    $('.ht-next').textContent = only ? 'Cancel' : 'Skip this step'; $('.ht-close').hidden = !!only;
    step = s.make($('.ht-stage'), { progress, hint, gestures, cue });
  }
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer); step?.off?.(); offFrame(); release(); removeEventListener('keydown', key, true);
    // the pinch learnt here, or the saved one if the step was left half done
    gestures.set({ pinchOn: +settings.get('handsPinch') || 0.3 });
    if (!only && !settings.get('handsTaught')) settings.set({ handsTaught: true });
    root.classList.add('out'); setTimeout(() => root.remove(), 260);
    onClose();
  }
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  addEventListener('keydown', key, true);
  $('.ht-close').onclick = close;
  $('.ht-back').onclick = () => show(i - 1);
  $('.ht-next').onclick = () => (only || i >= steps.length ? close() : show(i + 1));

  const offFrame = gestures.on('frame', (f) => { if (!done) step?.frame?.(f); });
  // every gesture made over the tutorial is practice; its own buttons can be pinched too
  const release = claimHands(root, (e) => {
    if (e.type === 'click' && near(e, $('.ht-btns'), 4)) return false;
    if (!done) step?.on?.(e);
    return true;
  });
  show(0);
  return { close };
}
