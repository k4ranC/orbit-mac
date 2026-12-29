// The Electron bridge (preload.js), or a stand-in so the UI also runs in a plain browser for previews.
function demoUsage(days) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 864e5);
    const wave = Math.max(0, Math.sin(i / 2.3) * 0.5 + Math.sin(i / 5.1 + 1) * 0.6 + 0.4);
    const spike = i % 9 === 3 ? 2.6 : 1;
    const total = Math.round(wave * spike * 2.2e6 + (i % 3) * 1.5e5);
    out.push({ date: d.toISOString().slice(0, 10), total, output: Math.round(total * 0.04), input: Math.round(total * 0.02), cacheRead: Math.round(total * 0.86), cacheWrite: Math.round(total * 0.08), messages: Math.round(total / 9e3) });
  }
  return {
    available: true, demo: true, days: out, sessions: Math.round(days * 2.4),
    projects: [['website', 9.1e7], ['garden', 5.3e7], ['recipes', 3.1e7]].map(([name, t]) => ({ name, total: Math.round(t * days / 30) })),
    models: [{ name: 'claude-opus-5-5', total: 1.4e8 }, { name: 'claude-sonnet-5-5', total: 4e7 }],
  };
}

function demoApps() {
  const names = ['Safari', 'Mail', 'Messages', 'Music', 'Photos', 'Notes', 'Calendar', 'Finder', 'Visual Studio Code', 'Xcode', 'Figma', 'Spotify', 'Discord', 'WhatsApp', 'Notion', 'Blender', 'Steam', 'Terminal', 'Activity Monitor', 'System Settings', 'App Store', 'FaceTime', 'Preview', 'Claude'];
  const hues = [200, 210, 130, 340, 30, 50, 0, 205, 215, 220, 280, 140, 240, 140, 0, 25, 220, 0, 120, 0, 210, 130, 200, 20];
  return names.map((name, i) => {
    const h = hues[i];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${h},80%,62%)"/><stop offset="1" stop-color="hsl(${h + 20},75%,42%)"/></linearGradient></defs><rect x="4" y="4" width="56" height="56" rx="13" fill="url(#g)"/><text x="32" y="42" text-anchor="middle" font-family="-apple-system,Segoe UI,sans-serif" font-size="26" font-weight="700" fill="white">${name[0]}</text></svg>`;
    return { name, path: `/Applications/${name}.app`, icon: 'data:image/svg+xml,' + encodeURIComponent(svg) };
  });
}

async function demoClaude(b, opts) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ev = (e) => b._cl.forEach((f) => f(opts.id, { type: 'event', ev: e }));
  const stopped = () => b._stopped?.has(opts.id);
  const say = async (text) => { ev({ type: 'stream_event', event: { type: 'message_start' } }); for (const w of text.split(/(?<= )/)) { if (stopped()) return; ev({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: w } } }); await sleep(45); } };
  let n = 0;
  const tool = async (name, input, ms = 700) => {
    const id = 'tu' + ++n;
    ev({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
    if (name.startsWith('mcp__orbit__')) {
      b._toolWait = b._toolWait || new Map();
      const out = await new Promise((res) => { b._toolWait.set(id, res); b._tool.forEach((f) => f(id, name.slice(12), input)); });
      void out;
    } else await sleep(ms);
    ev({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id }] } });
  };
  ev({ type: 'system', subtype: 'init', session_id: 'demo-session' });
  await sleep(500);
  if (opts.kind === 'assistant') {
    const p = opts.prompt.toLowerCase();
    if (/focus|work|code/.test(p)) {
      await tool('mcp__orbit__open_panel', { panel: 'terminal' });
      await tool('mcp__orbit__arrange_windows', {});
      await say("Done. I opened a terminal and tidied your windows so you can get straight into it.");
    } else if (/pink|colou?r|theme/.test(p)) {
      await tool('mcp__orbit__set_theme', { accent: '#ff6ad5' });
      await say('Switched Orbit to a magenta accent. Want the tree behind it too?');
    } else await say("I'm Claude, built into Orbit. I can open apps, arrange your windows, change the theme, or start a task for one of your agents. What do you need?");
  } else {
    await say("I'll take a look at the project first.");
    await tool('Glob', { pattern: 'src/**/*.ts' }, 600);
    await tool('Read', { file_path: opts.cwd + '/src/player.ts' }, 800);
    await say('Adding the change now.');
    await tool('Edit', { file_path: opts.cwd + '/src/player.ts' }, 1100);
    await tool('Bash', { command: 'npm test' }, 1500);
    await say('Done: the change is in and all 48 tests pass.');
  }
  b._cl.forEach((f) => f(opts.id, stopped() ? { type: 'exit', code: 130, error: 'stopped' } : { type: 'event', ev: { type: 'result', is_error: false, result: 'done', num_turns: 4, duration_ms: 6000 } }));
  b._cl.forEach((f) => f(opts.id, { type: 'exit', code: stopped() ? 130 : 0 }));
}

export const bridge = window.orbit || {
  demo: true,
  hide() {}, quit() {}, onHideRequest() {}, onShown() {}, onStepBack() {},
  _cfg: { mode: 'desktop', openAtLogin: false, packaged: false },
  async getConfig() { return this._cfg; },
  async setConfig(p) { Object.assign(this._cfg, p); return this._cfg; },
  getAutohide: async () => ({ ok: false }),
  setAutohide: async () => ({ ok: false, error: 'Works in the Mac app.' }),
  listApps: async () => demoApps(),
  launchApp: async () => ({ ok: false }),
  onAppsChanged() {},
  onOpenApp() {}, onAction() {}, onPower() {},
  // --- Claude, simulated for the browser preview
  _cl: [], _tool: [],
  onClaudeEvent(cb) { this._cl.push(cb); },
  onOrbitTool(cb) { this._tool.push(cb); },
  orbitToolResult(reqId, out) { this._toolWait?.get(reqId)?.(out); },
  claudeStop(id) { this._stopped = (this._stopped || new Set()).add(id); },
  async commandRun() { return { error: 'Commands only run on your Mac' }; }, commandStop() {},
  async claudeStart(opts) { demoClaude(this, opts); return {}; },
  booted() {}, reload() { location.reload(); }, rebuild() { location.reload(); }, onUiFallback() {}, onPrepareRestart() {},
  selfInfo: async () => ({ sourceDir: '~/Orbit', packaged: false }),
  async git(op) { return op === 'commit' ? { ok: true, sha: 'demo2', files: ['src/style.css'] } : { ok: true, out: 'demo1' }; },
  showInFinder() {},
  pathForFile: (f) => f.name,
  pickImage: async () => null,
  openExternal: (u) => window.open(u, '_blank'),
  openPath() {},
  termCreate: async () => ({ id: null, demo: true }),
  termWrite() {}, termResize() {}, termKill() {}, onTermData() {}, onTermExit() {},
  usage: async (days) => demoUsage(days),
  // two screens in the preview: this one (main) and a pretend one on the right
  async screens() {
    const list = [{ id: 1, number: 1, name: 'main', where: 'main', primary: true, label: 'Built-in Retina Display', width: 1512, height: 982, orbit: true },
      { id: 2, number: 2, name: 'right', where: 'right', primary: false, label: 'Studio Display', width: 2560, height: 1440, orbit: true }];
    return { self: list[0], home: true, list, mode: 'all' };
  },
  async screenTool(ref, name, args) {
    const r = String(ref ?? '').toLowerCase();
    if (!r || ['main', '1', 'this', 'here', 'primary'].includes(r)) return { local: true };
    if (!['right', '2', 'other', 'next', 'prev', 'external', 'second'].includes(r)) return { error: `There is no screen called "${ref}"` };
    (this._remote = this._remote || []).push({ name, args });
    return { result: name === 'get_status' ? JSON.stringify({ openPanels: this._remote.filter((x) => x.name === 'open_panel').map((x) => x.args.panel) }) : 'Done', screen: { number: 2, name: 'right' } };
  },
  async appToScreen(p, ref) { return { ok: false, opened: false, error: 'Moving apps between screens works in the Mac app.' }; },
  onScreensChanged() {},
  async claudeSessions() {
    const h = 36e5;
    return [{ id: '11111111-1111-1111-1111-111111111111', at: Date.now() - 2 * h, cwd: '~/Projects/website', project: 'website', title: 'Fix the menu', messages: 12 }];
  },
  async claudeSessionMessages() { return [{ who: 'you', text: 'Make Orbit pink' }, { who: 'claude', text: 'Switched Orbit to a magenta accent.' }]; },
};
