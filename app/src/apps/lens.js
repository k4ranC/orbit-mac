// Lens: the camera on the left, a chat with Claude on the right, and the wardrobe (src/lens). Loaded only when it is
// opened, so a mistake in it can't stop Orbit starting.
export function LensApp(body, ctx) {
  let panel = null, gone = false, state = null, again = null;
  import('../lens/panel.js').then((m) => {
    if (gone) return;
    panel = m.mountLens(body, ctx);
    if (state) panel.setState(state);
    if (again) panel.onOpenAgain(again);
  }).catch((e) => {
    console.warn('[orbit] lens:', e);
    if (!gone) body.replaceChildren(Object.assign(document.createElement('div'), { className: 'board-empty', textContent: `Lens couldn't open: ${e.message}` }));
  });
  return {
    onFocus: () => panel?.onFocus(),
    getState: () => (panel ? panel.getState() : state),
    setState: (s) => { if (panel) panel.setState(s); else state = s; },
    onOpenAgain: (o) => { if (panel) panel.onOpenAgain(o); else again = o; },
    unmount: () => { gone = true; panel?.unmount(); },
  };
}
