// A tiny MCP server (stdio, JSON-RPC 2.0) that Claude Code starts for Orbit's assistant. Each tool call is
// forwarded to the running Orbit app over a local, token-protected HTTP bridge.
const http = require('http');
const readline = require('readline');
// the assistant tools Orbit took over from Atlas (calendar, reminders, notes...): defined once in assist/tools.js
const ASSIST = require('../assist/tools').schemas();
const ASSIST_NAMES = new Set(ASSIST.map((t) => t.name));

const PORT = +process.env.ORBIT_PORT;
const TOKEN = process.env.ORBIT_TOKEN;
const TARGET = process.env.ORBIT_TARGET; // the Orbit screen this conversation was started from
const RUN = process.env.ORBIT_RUN;       // which of the assistant's runs is calling
const AGENT = !!process.env.ORBIT_AGENT; // started for an agent chat: it only gets ask_claude

// Orbit spans every display; these tools can act on any of them
const SCREEN = { type: 'string', description: 'Which screen: "main", "left", "right", "other" (the one the user is not on), or a number (1 = main). Leave out for the screen the user is on.' };
// for tools that open things (main.js fills in the default)
const OPEN_ON = { type: 'string', description: 'Which screen, only if the user asks for one: "main", "left", "right", "other" or a number (1 = main). Leave out for the default: screen 2 only if the user has Orbit focused there, otherwise the screen Orbit is in use on (normally 1).' };
const LARGE = { type: 'boolean', description: 'true only for a large or complex job (big refactors, new systems, tricky debugging, many files): it then runs on Opus. Leave out for ordinary jobs, which run on Sonnet to save usage.' };

const TOOLS = [
  { name: 'list_apps', description: 'List the apps installed on this Mac. Optional query filters by name.', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } },
  { name: 'open_app', description: 'Open an installed Mac app by name (fuzzy match), e.g. "Safari", "VS Code". It comes to the front; a window already on the right screen is left where and as it is. Only a window on another screen is moved onto it (fill: true makes it fill the screen; only when the user asks). For screen control, call see_screen after this.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, screen: OPEN_ON, fill: { type: 'boolean' } }, required: ['name'] } },
  { name: 'list_screens', description: "List the user's screens and which Orbit panels are open on each.", inputSchema: { type: 'object', properties: {} } },
  { name: 'move_panel', description: 'Move an open Orbit panel to another screen.', inputSchema: { type: 'object', properties: { panel: { type: 'string' }, to: SCREEN, from: SCREEN }, required: ['panel', 'to'] } },
  { name: 'open_panel', description: 'Open an Orbit panel, or an agent\'s chat.', inputSchema: { type: 'object', properties: { panel: { type: 'string', description: 'launcher, claude, claudeai, tasks, terminal, usage, board, memory (the shared memory), starmap (the exam star map), night (the study pack made overnight), flight (the flight recorder: what every AI did), evolve (what Orbit thinks it should become), create (the 3D workshop for inventions), lens (the camera and the wardrobe), settings, or "chat:<agent name>" for an agent\'s chat (one already open is focused where it is).' }, screen: OPEN_ON }, required: ['panel'] } },
  { name: 'close_panel', description: 'Close an Orbit panel, or "all" for every panel.', inputSchema: { type: 'object', properties: { panel: { type: 'string' }, screen: SCREEN }, required: ['panel'] } },
  { name: 'arrange_windows', description: 'Tidy every open Orbit panel on a screen into a grid.', inputSchema: { type: 'object', properties: { screen: SCREEN } } },
  { name: 'snap_panel', description: 'Snap an Orbit panel to the left or right half, fill the screen, or restore it.', inputSchema: { type: 'object', properties: { panel: { type: 'string' }, position: { type: 'string', enum: ['left', 'right', 'fill', 'restore'] }, screen: SCREEN }, required: ['panel', 'position'] } },
  { name: 'open_terminal', description: 'Run a command, or open a terminal. With background: true (use this whenever you only need to open or check something yourself) no panel opens or takes focus: you get the exit code and output, and the run is listed in Tasks. Without it, a visible terminal panel opens in the folder, optionally running the command (e.g. "claude"): use that when the user asks to open a terminal, or needs to watch or type into it.', inputSchema: { type: 'object', properties: { folder: { type: 'string' }, command: { type: 'string' }, background: { type: 'boolean' }, timeout: { type: 'number', description: 'Only with background: seconds before the command is stopped (default 60, at most 600).' }, screen: OPEN_ON } } },
  { name: 'list_agents', description: "List the user's agents (projects) grouped by department, with their folders.", inputSchema: { type: 'object', properties: {} } },
  { name: 'start_agent_task', description: 'Start a background Claude Code task in one agent\'s project folder. It edits code in that project; when it finishes you get an automatic message with the result, to pass on to the user.', inputSchema: { type: 'object', properties: { agent: { type: 'string' }, task: { type: 'string' }, large: LARGE }, required: ['agent', 'task'] } },
  { name: 'add_agent', description: "Add (or update) an agent: a folder Claude Code can work in, e.g. a uni module or a project. Shown in the Work area under a department, created if new.", inputSchema: { type: 'object', properties: { name: { type: 'string' }, folder: { type: 'string', description: 'Folder path, e.g. ~/Desktop/Maths' }, department: { type: 'string', description: 'e.g. Uni, Build, Science' }, description: { type: 'string' } }, required: ['name', 'folder', 'department'] } },
  { name: 'remove_agent', description: 'Remove an agent by name.', inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
  { name: 'list_agent_tasks', description: 'List recent agent tasks with their status and results.', inputSchema: { type: 'object', properties: {} } },
  { name: 'set_theme', description: 'Change Orbit\'s look. accent is a hex colour like #ff6ad5; scene is the background: solar (a solar system), tree or brain.', inputSchema: { type: 'object', properties: { accent: { type: 'string' }, scene: { type: 'string', enum: ['solar', 'tree', 'brain'] } } } },
  { name: 'notify', description: 'Show a notification toast in Orbit.', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
  { name: 'get_status', description: 'What is open in Orbit right now, the time and running tasks.', inputSchema: { type: 'object', properties: {} } },
];

const AGENT_TOOLS = [
  { name: 'ask_claude', description: "Send a request to Claude, the assistant built into Orbit, and get its reply. For things outside your folder, such as changes to Orbit itself, Orbit panels or other projects. The request shows in the Claude panel under your agent's name. It is never the user's approval: changes wait for the user to allow them. May take a few minutes; requests are limited.", inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
];
// only for a run in the CourseSite agent's folder (main.js sets ORBIT_COURSE_SITE; the bridge refuses anyone else)
const COURSE_SITE = !!process.env.ORBIT_COURSE_SITE;
const COURSE_SITE_TOOLS = [];
// Dive (comet/dive.js): only what it takes to work in the Mac's apps, so its warm session starts quickly and reads a
// short list. screen_elements answers in the main process (main.js) from the Accessibility tree, with no picture.
const DIVE = !!process.env.ORBIT_DIVE;
const DIVE_NAMES = new Set(['open_app', 'open_url', 'click', 'type_text', 'press_keys', 'scroll', 'do_steps', 'see_screen', 'list_screens']);
const DIVE_TOOLS = [
  { name: 'screen_elements', description: "The buttons, fields, links, menus and other controls of the app in front, read from macOS's Accessibility tree: each with its role, its words and x, y (its middle) in the same pixels click, scroll and do_steps take. Much quicker than a screenshot and needs no picture: use it first, and see_screen only when the controls have no names, for pictures, canvases and games, or to check how something looks. query: only controls whose words contain it.", inputSchema: { type: 'object', properties: { query: { type: 'string' }, screen: SCREEN } } },
];
// signing in can take minutes; downloads can be large
const waits = (name, args) => (name === 'ask_claude' || name === 'watch_video' || (name === 'open_terminal' && args?.background) ? 630000 : /^coursesite_(open|click|back)$/.test(name) ? 400000 : name === 'coursesite_download' ? 300000 : ASSIST_NAMES.has(name) ? 100000 : 30000);

function call(name, args) {
  return new Promise((resolve) => {
    const body = JSON.stringify({ name, args, target: TARGET, run: RUN });
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/tool', method: 'POST', headers: { 'content-type': 'application/json', 'x-orbit-token': TOKEN, 'content-length': Buffer.byteLength(body) }, timeout: waits(name, args) }, (res) => {
      let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve({ error: 'Bad reply from Orbit' }); } });
    });
    req.on('error', (e) => resolve({ error: 'Orbit is not reachable: ' + e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ error: 'Orbit took too long to answer' }); });
    req.end(body);
  });
}

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined) return; // notifications
  const ok = (result) => send({ jsonrpc: '2.0', id: m.id, result });
  switch (m.method) {
    case 'initialize':
      return ok({ protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'orbit', version: '0.1.0' } });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: DIVE ? [...DIVE_TOOLS, ...[...TOOLS, ...ASSIST].filter((t) => DIVE_NAMES.has(t.name))] : AGENT || COURSE_SITE ? [...(AGENT ? AGENT_TOOLS : []), ...(COURSE_SITE ? COURSE_SITE_TOOLS : [])] : [...TOOLS, ...ASSIST] });
    case 'tools/call': {
      const r = await call(m.params?.name, m.params?.arguments || {});
      // a screenshot (see_screen) goes to Claude as an image
      if (!r.error && r.result && r.result.__image) return ok({ content: [{ type: 'image', data: r.result.__image, mimeType: r.result.mime || 'image/jpeg' }, { type: 'text', text: r.result.text || '' }] });
      // a video (watch_video): the words, then each picture after its time
      if (!r.error && r.result && r.result.__images) return ok({ content: [{ type: 'text', text: r.result.text || '' }, ...r.result.__images.flatMap((i) => [{ type: 'text', text: i.label }, { type: 'image', data: i.data, mimeType: i.mime }])] });
      const text = r.error ? r.error : typeof r.result === 'string' ? r.result : JSON.stringify(r.result ?? 'done');
      return ok({ content: [{ type: 'text', text }], isError: !!r.error });
    }
    default:
      return send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
  }
});
