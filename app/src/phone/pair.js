// The first screen on a phone that isn't paired. iOS gives an app on the Home Screen its own storage, apart from
// Safari's, so pairing in Safari would not carry over: in Safari this explains adding Orbit to the Home Screen first.
import { h, icon, btn, toast } from './ui.js';
import { pair } from './net.js';

const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const spaced = (c) => `${c.slice(0, 4)} ${c.slice(4)}`;
const thing = () => (/iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? 'iPad' : /iPhone/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android phone' : 'Browser');

// the code from the QR's address (#pair=12345678), taken out of the address at once. The part after # never leaves the phone.
function scanned() {
  const m = /^#pair=(\d{8})$/.exec(location.hash);
  if (location.hash) history.replaceState(null, '', '/');
  return m ? m[1] : '';
}

export function pairScreen(host, onDone) {
  const code = scanned();
  const box = h('div', { class: 'p-pair' });
  host.replaceChildren(box);
  const orb = () => h('div', { class: 'p-orb', 'aria-hidden': 'true' });
  const send = async (c) => {
    try { await pair(c, `${thing()} (${standalone() ? 'Home Screen' : 'browser'})`); } catch (e) { toast(e.message, '', 6000); return false; }
    onDone();
    return true;
  };

  function entry(first = '') {
    const input = h('input', { class: 'p-field p-code', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '9', placeholder: '0000 0000', 'aria-label': 'Pairing code' });
    let busy = false;
    const go = async () => {
      const c = input.value.replace(/\D/g, '');
      if (busy) return;
      if (c.length !== 8) return void toast('The code has eight digits.', '', 2600);
      busy = true;
      if (!(await send(c))) { input.value = ''; input.focus(); }
      busy = false;
    };
    input.oninput = () => { const c = input.value.replace(/\D/g, '').slice(0, 8); input.value = c.length > 4 ? spaced(c) : c; if (c.length === 8) go(); };
    if (first) input.value = spaced(first);
    box.replaceChildren(orb(), h('div', {}, h('h1', {}, 'Pair with your Mac'), h('p', {}, 'On your Mac, open Orbit → Settings → Phone and press “Pair a phone”. Then type the code it shows.')), input, btn('Pair', go, 'main wide'));
  }

  if (standalone()) return entry(code);
  box.replaceChildren(orb(), h('h1', {}, 'Put Orbit on your Home Screen'),
    h('ol', { class: 'p-howto' },
      h('li', {}, 'Tap Share ', icon('share'), ' (on newer iPhones it is in the ••• menu).'),
      h('li', {}, 'Choose “Add to Home Screen”, then Add.'),
      h('li', {}, code ? 'Open Orbit from the Home Screen and type this code:' : 'Open Orbit from the Home Screen and type the code from your Mac.')),
    ...(code ? [h('div', { class: 'p-code-show' }, spaced(code))] : []),
    btn('Use it in this browser instead', () => (code ? send(code) : entry()), 'wide'));
}
