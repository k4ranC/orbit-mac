// Settings → Phone: on or off, the address, pairing a phone with a QR code or a typed one, and the paired phones.
// The work is in phone/index.js; this draws its state and passes on the presses.
import { bridge } from './bridge.js';

export const PHONE_SETTINGS = `
      <div class="set-group phone-set" data-tab="phone"><div class="label">Orbit on your phone</div>
        <small class="phone-dim">Your day, chats with Claude and your agents, tasks, mail and more, in your phone's browser or on its Home Screen. Only devices in your own Tailscale network can reach it, and only a phone you pair here can use it. Anything it sends or deletes asks first.</small>
        <div class="set-row"><span>Phone app</span><div class="phone-line"><button class="toggle" data-phone="on" aria-label="Phone app"></button><small class="phone-dim phone-now"></small></div></div>
        <div class="phone-more">
          <div class="set-row"><span>Address</span><div class="phone-line"><code class="phone-address"></code><button class="btn phone-copy">Copy</button><button class="btn phone-check">Check again</button></div></div>
          <small class="phone-dim phone-why"></small>
          <div class="set-row"><span>Pair</span><div class="phone-line"><button class="btn primary phone-pair">Pair a phone</button><small class="phone-dim">Tailscale must be on, on the phone as well</small></div></div>
          <div class="phone-code" hidden>
            <div class="phone-qr"></div>
            <div><b class="phone-digits"></b><small class="phone-dim phone-left"></small>
              <ol><li>Scan this with the iPhone's camera and open it in Safari.</li><li>Tap Share, then Add to Home Screen.</li><li>Open Orbit there and type the code.</li></ol>
              <button class="btn phone-cancel">Cancel</button></div>
          </div>
          <div class="set-row"><span>Paired phones</span><div class="phone-devices"></div></div>
          <div class="set-row"><span>HTTPS</span><div class="phone-line"><button class="toggle" data-phone="https" aria-label="HTTPS"></button><small class="phone-dim">Used when your Tailscale network has certificates on. Nothing in your account is changed. The two addresses pair separately</small></div></div>
          <div class="set-row"><span>Keep awake</span><div class="phone-line"><button class="toggle" data-phone="awake" aria-label="Keep awake"></button><small class="phone-dim">While plugged in, don't let this Mac sleep by itself. A sleeping Mac can't answer your phone</small></div></div>
        </div></div>`;

const ago = (t) => { const m = Math.floor((Date.now() - t) / 60e3); return m < 6 ? 'a few minutes ago' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };

export function wirePhone(root, toast) {
  const g = root.querySelector('.phone-set');
  if (!bridge.phoneState) { g.hidden = true; return; } // the browser preview, or Orbit not rebuilt yet
  const $ = (s) => g.querySelector(s);
  let state = null, sure = '', clock = null, qr = '';
  const say = (e) => toast(String(e?.message || e), 'Phone', 6000);

  function devices(list) {
    const box = $('.phone-devices');
    if (!list.length) { box.textContent = 'None yet'; box.classList.add('none'); return; }
    box.classList.remove('none');
    box.replaceChildren(...list.map((d) => {
      const row = document.createElement('div'), name = document.createElement('b'), when = document.createElement('small'), b = document.createElement('button');
      row.className = 'phone-device'; when.className = 'phone-dim'; b.className = 'btn';
      name.textContent = d.name;
      when.textContent = `${d.here ? 'Connected now' : `Last used ${ago(d.seenAt)}`}, paired ${new Date(d.addedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
      b.textContent = sure === d.id ? 'Press again to remove' : 'Remove';
      b.onclick = async () => {
        if (sure !== d.id) { sure = d.id; devices(state.devices); setTimeout(() => { if (sure === d.id && g.isConnected) { sure = ''; devices(state.devices); } }, 4000); return; }
        sure = '';
        try { draw(await bridge.phoneRevoke(d.id)); toast(`${d.name} can't use Orbit any more.`, 'Phone'); } catch (e) { say(e); }
      };
      row.append(name, when, b);
      return row;
    }));
  }
  function left() {
    const ms = (state?.code?.until || 0) - Date.now();
    if (!g.isConnected || ms <= 0) { clearInterval(clock); clock = null; if (g.isConnected) refresh(); return; }
    $('.phone-left').textContent = `Works once, for ${Math.floor(ms / 60e3)}:${String(Math.floor((ms % 60e3) / 1000)).padStart(2, '0')} more`;
  }
  function draw(s) {
    if (!s || !g.isConnected) return;
    const fewer = state && s.devices.length > state.devices.length && state.code && !s.code;
    state = s;
    for (const k of ['on', 'https', 'awake']) $(`[data-phone="${k}"]`).classList.toggle('on', !!s[k]);
    $('.phone-more').hidden = !s.on;
    $('.phone-now').textContent = s.trouble || (!s.on ? 'Off: nothing is listening' : s.address ? (s.devices.length ? 'On' : 'On. Nothing can use it until you pair a phone') : s.busy ? 'Starting…' : s.tailscale ? 'Tailscale is on, but Orbit is not listening yet. Press Check again' : 'Waiting for Tailscale: open it on this Mac and connect');
    $('.phone-now').classList.toggle('bad', !!s.trouble);
    $('.phone-address').textContent = s.address || 'No address yet';
    $('.phone-copy').hidden = !s.address;
    $('.phone-check').disabled = s.busy;
    $('.phone-why').textContent = !s.address ? '' : s.secure ? `HTTPS through Tailscale. If it doesn't open, ${s.plain} works too.` : `Plain HTTP, inside Tailscale's own encryption. ${s.why || ''}`;
    $('.phone-pair').disabled = !s.address;
    $('.phone-pair').textContent = s.code ? 'New code' : 'Pair a phone';
    $('.phone-code').hidden = !s.code;
    if (s.code) {
      if (qr !== s.code.qr) { qr = s.code.qr; $('.phone-qr').innerHTML = qr; } // an SVG made by phone/qr.js: squares only
      $('.phone-digits').textContent = `${s.code.code.slice(0, 4)} ${s.code.code.slice(4)}`;
      if (!clock) clock = setInterval(left, 1000);
      left();
    } else { clearInterval(clock); clock = null; qr = ''; $('.phone-qr').replaceChildren(); }
    devices(s.devices);
    if (fewer) toast('Your phone is paired.', 'Phone');
  }
  const refresh = () => bridge.phoneState().then(draw).catch(() => {});
  const off = bridge.onPhoneChanged(() => (g.isConnected ? refresh() : off()));
  refresh();
  g.querySelectorAll('[data-phone]').forEach((t) => (t.onclick = async () => {
    const k = t.dataset.phone;
    t.disabled = true;
    try { draw(await bridge.phoneSet({ [k]: !state?.[k] })); } catch (e) { say(e); }
    t.disabled = false;
  }));
  $('.phone-check').onclick = async () => { $('.phone-check').disabled = true; try { draw(await bridge.phoneCheck()); } catch (e) { say(e); $('.phone-check').disabled = false; } };
  $('.phone-copy').onclick = () => navigator.clipboard.writeText(state?.address || '').then(() => toast('Address copied.', 'Phone')).catch(say);
  $('.phone-pair').onclick = () => bridge.phonePair(true).then(draw).catch(say);
  $('.phone-cancel').onclick = () => bridge.phonePair(false).then(draw).catch(say);
}
