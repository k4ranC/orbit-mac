// Create, the user's workshop for inventions (src/create). Loaded only when it is opened: nothing of it is in memory until
// then, and a mistake in it can't stop Orbit starting.
export function CreateApp(body, ctx) {
  let panel = null, gone = false, state = null;
  import('../create/panel.js').then((m) => {
    if (gone) return;
    panel = m.mountCreate(body, ctx);
    if (state) panel.setState(state);
    panel.onFocus();
  }).catch((e) => {
    console.warn('[orbit] create:', e);
    if (!gone) body.replaceChildren(Object.assign(document.createElement('div'), { className: 'board-empty', textContent: `Create couldn't open: ${e.message}` }));
  });
  return {
    onFocus: () => panel?.onFocus(),
    onResize: () => panel?.onResize(),
    getState: () => (panel ? panel.getState() : state),
    setState: (s) => { if (panel) panel.setState(s); else state = s; },
    unmount: () => { gone = true; panel?.unmount(); },
  };
}
