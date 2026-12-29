// Stands in for src/bridge.js on the phone, for the shared rich text (src/rich.js): links open in the browser, and
// files on the Mac don't open at all.
export const bridge = {
  phone: true,
  openExternal(url) { if (/^(https?|mailto):/i.test(url)) window.open(url, '_blank', 'noopener'); },
  openPath() {},
};
