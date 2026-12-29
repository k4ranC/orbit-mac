// What a hand gesture does over another app: decided by which app is in front, and never more than playing, paging,
// scrolling and volume. No Electron here (tests/hand-remote.test.mjs).
const has = (list) => (id) => list.some((x) => id === x || id.startsWith(`${x}.`));

// on a call you talk with your hands, and the lock screen is nobody's
const OFF = has(['us.zoom.xos', 'com.apple.facetime', 'com.microsoft.teams', 'com.microsoft.teams2', 'com.cisco.webexmeetingsapp', 'cisco-systems.spark', 'com.webex.meetingmanager', 'com.skype.skype',
  'com.apple.loginwindow', 'com.apple.screensaver.engine', 'com.apple.photobooth']);
// a page at a time: the arrow keys
const PAGES = has(['com.apple.iwork.keynote', 'com.apple.keynote', 'com.microsoft.powerpoint', 'com.apple.preview', 'com.apple.ibooksx', 'com.apple.ibooks', 'com.amazon.lassen', 'com.amazon.kindle', 'com.adobe.reader', 'com.adobe.acrobat',
  'net.sourceforge.skim-app.skim', 'com.readdle.pdfexpert-mac', 'com.apple.photos', 'org.libreoffice.script']);
// films and lectures: the arrow keys jump a few seconds (and turn the page of slides open in a browser)
const WATCH = has(['com.apple.safari', 'com.apple.safaritechnologypreview', 'com.google.chrome', 'org.mozilla.firefox', 'company.thebrowser.browser', 'company.thebrowser.dia', 'com.brave.browser', 'com.microsoft.edgemac', 'org.chromium.chromium', 'com.vivaldi.vivaldi', 'com.operasoftware.opera', 'com.kagi.kagimacos',
  'com.apple.quicktimeplayerx', 'org.videolan.vlc', 'com.colliderli.iina', 'com.apple.tv']);
// typing goes to whatever is running there: volume and music only
const TERMINAL = has(['com.apple.terminal', 'com.googlecode.iterm2', 'com.mitchellh.ghostty', 'net.kovidgoyal.kitty', 'org.alacritty', 'dev.warp.warp-stable', 'com.github.wez.wezterm']);

function kindOf(bundle) {
  const id = String(bundle || '').toLowerCase();
  return OFF(id) ? 'off' : PAGES(id) ? 'pages' : WATCH(id) ? 'watch' : TERMINAL(id) ? 'terminal' : 'other';
}

const KEY = { left: 123, right: 124 };             // macOS key codes
const MEDIA = { up: 0, down: 1, mute: 7, play: 16, next: 17, previous: 18 }; // NX_KEYTYPE_…: the keys on the Mac's own keyboard

// g: { do: 'ready' | 'tap' | 'swipe' | 'volume' | 'mute' | 'scroll', dir, dx, dy, glide } → { send?, show? } or null
//   send: for remote/helper.swift · show: { icon, text } for the pill (src/remote/)
// A swipe to the left brings in what is on the right, as on a trackpad or a phone: the next one.
function plan(g, bundle) {
  const kind = kindOf(bundle), on = g.dir === 'left';
  if (kind === 'off') return null;
  switch (g.do) {
    case 'ready': return { show: { icon: 'hand', text: { pages: 'Swipe to turn the page', watch: 'Pinch to play or pause · swipe to skip', terminal: 'Pinch to play or pause', other: 'Pinch to play or pause' }[kind], soft: true } };
    case 'tap': return kind === 'pages' ? { show: { icon: 'hand', text: 'Swipe to turn the page', soft: true } } : { send: { cmd: 'media', key: MEDIA.play }, show: { icon: 'play', text: 'Play or pause' } };
    case 'swipe':
      if (kind === 'pages') return { send: { cmd: 'key', code: on ? KEY.right : KEY.left }, show: { icon: on ? 'next' : 'previous', text: on ? 'Next page' : 'Previous page' } };
      if (kind === 'watch') return { send: { cmd: 'key', code: on ? KEY.right : KEY.left }, show: { icon: on ? 'next' : 'previous', text: on ? 'Forward' : 'Back' } };
      return { send: { cmd: 'media', key: on ? MEDIA.next : MEDIA.previous }, show: { icon: on ? 'next' : 'previous', text: on ? 'Next track' : 'Previous track' } };
    case 'volume': return { send: { cmd: 'media', key: g.dir === 'up' ? MEDIA.up : MEDIA.down }, show: { icon: g.dir === 'up' ? 'up' : 'down', text: g.dir === 'up' ? 'Volume up' : 'Volume down' } };
    case 'mute': return { send: { cmd: 'media', key: MEDIA.mute }, show: { icon: 'mute', text: 'Sound off or on' } };
    case 'scroll': {
      if (kind === 'terminal') return null;
      const px = (v) => Math.max(-400, Math.min(400, Math.round(+v || 0))), dx = px(g.dx), dy = px(g.dy);
      return dx || dy ? { send: { cmd: 'scroll', dx, dy, glide: !!g.glide }, show: { icon: 'scroll', text: 'Scrolling' } } : null;
    }
    default: return null;
  }
}
module.exports = { kindOf, plan, KEY, MEDIA };
