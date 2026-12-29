// Settings: one object in localStorage, applied to CSS variables live.
import { colorDepts, groupProjects } from './agent-list.js';
const KEY = 'orbit.settings.v1';

export const ACCENTS = [
  { name: 'Cyan', c: '#6fe7ff', c2: '#a78bfa' },
  { name: 'Violet', c: '#a78bfa', c2: '#6fe7ff' },
  { name: 'Magenta', c: '#ff6ad5', c2: '#7c8cff' },
  { name: 'Amber', c: '#ffb547', c2: '#ff6a88' },
  { name: 'Mint', c: '#4ef0a5', c2: '#5cc8ff' },
  { name: 'Crimson', c: '#ff5f7a', c2: '#ffb547' },
  { name: 'Ice', c: '#cfe3ff', c2: '#8fb8ff' },
];

export const DEFAULT_AGENTS = [];

export const CHAT_FONTS = {
  system: ['System', 'var(--font)'],
  rounded: ['Rounded', 'ui-rounded, "SF Pro Rounded", var(--font)'],
  serif: ['Serif', 'ui-serif, "New York", Georgia, serif'],
  avenir: ['Avenir', '"Avenir Next", Avenir, var(--font)'],
  georgia: ['Georgia', 'Georgia, serif'],
  mono: ['Monospace', 'var(--mono)'],
};

export const DEFAULTS = {
  name: '',
  welcomed: false,              // the welcome (welcome.js) has been finished
  accent: '#6fe7ff',
  accent2: '#a78bfa',
  scene: 'solar',               // solar | tree | brain: the background, which is also how you get about (src/scene)
  favourites: ['claude', 'tasks', 'starmap'], // kept close to the head
  glassAlpha: 0.42,
  glassBlur: 26,
  speed: 1,                     // animation duration multiplier (lower = faster)
  reduceMotion: false,
  terminalCommand: 'claude',
  claudeCommand: 'claude',      // how Orbit starts Claude Code
  claudeModel: 'auto',          // the Orbit assistant's model: auto (picked per message, see models.js) | haiku | sonnet | opus
  agentModel: 'auto',           // agent tasks and Orbit changes: auto (Sonnet, Opus for big jobs) | '' (Claude Code's default) | sonnet | opus
  agentPermission: 'acceptEdits', // acceptEdits | auto | bypassPermissions
  agents: DEFAULT_AGENTS,
  coursesiteSeeded: false,         // the CourseSite agent has been added once (so removing it sticks)
  codexSeeded: false,           // the same for the Codex agent
  projectsGrouped: false,       // Games and Experiments were set up inside Projects once (later changes stay)
  sounds: true,               // soft synthesized UI sounds
  clock24: false,
  batterySaver: true,           // a calmer scene and lighter blur when the Mac runs on battery
  termFontSize: 12.5,
  chatFont: 'system',           // text in every chat: a key of CHAT_FONTS
  chatSize: 13.5,
  chatText: '',                 // chat colours; '' = follow the theme
  chatAccent: '',
  chatBold: '',
  chatItalic: '',
  pinned: [],                   // app paths pinned from the launcher, shown in Apps
  recents: [],                  // most recently opened app paths
  layout: {},                   // appId -> {x,y,w,h}
  tiling: false,                // panels share the screen without overlapping (src/tiling.js); each screen keeps its own tiles
  open: null,                   // appIds open at last quit; null = first run
  // (other screens keep their own layout@<display> and open@<display>)
  liveVoice: 'lyra',            // who answers ⌃⌥L and the chats' Continue buttons: 'lyra' or 'atlas' (src/personas.js)
  localAI: true,                // Apple's on-device model (assist/local-ai.js): command-bar answers and suggestions, offline answers
  atlasJoins: true,             // Atlas comes into a conversation with Lyra to answer what is his (src/atlas-in.js)
  huddleChipIn: true,          // in the Huddle, the one not answering may chip in once when something important comes up
  handsSensitivity: 1,          // hand controls (src/hands.js): how far a small movement carries; whether they are on is never saved
  handsDominant: 'right',       // the hand that points when both are up
  handsSounds: true,
  handsAway: true,              // over other apps they play, page, scroll and change the volume (remote/rules.js)
  handsAwayMins: 60,            // …and there the camera stays on this long with no hand raised
  handsPinch: 0.3,              // this person's pinch, and whether this camera swaps left and right: both from the practice run
  handsSwap: false,
  handsSpot: null,              // the comfortable position for the camera, { x, y, hand }; null = the default
  handsTaught: false,           // the practice run has been shown
  createSounds: true,           // Create's own sounds (its mute button); its projects are files, not settings (create-store.js)
  createLast: '',               // the invention last open in Create
  createView: 'blueprint',      // how Create draws every part: 'blueprint', 'real' or 'xray' (LOOKS in src/create/scene.js)
  lensCamera: '',               // Lens: the camera picked last ('' = the Mac's default) and the mirrored preview; hands-free and
  lensMirror: true,             // live view are never saved, so they are always off when Lens opens
  keepAppsOnDesktop: true,    // apps opened from Orbit come out of macOS full screen and fill the screen instead, so Orbit stays one ⌥Space away
};

const subs = new Set();
let state;
try { state = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { state = { ...DEFAULTS }; }
// The old Atlas (the voice assistant on the laptop, reached over its websocket) was retired: its agent tile and its
// settings go, once. Atlas the persona (src/personas.js) is not an agent and is not touched. A department left
// empty by this goes too.
const OLD_ATLAS_KEYS = ['atlasUrl', 'atlasUrlMoved', 'atlasFolder', 'atlasDrivesOrbit', 'atlasShowTools', 'atlasFullHud'];
if (!state.oldAtlasRetired) {
  if (Array.isArray(state.agents)) {
    state.agents = state.agents
      .map((d) => (d.agents || []).some((a) => a.action === 'atlas') ? { ...d, agents: d.agents.filter((a) => a.action !== 'atlas'), emptied: true } : d)
      .filter((d) => !(d.emptied && !d.agents.length))
      .map(({ emptied, ...d }) => d);
  }
  OLD_ATLAS_KEYS.forEach((k) => delete state[k]);
  state.oldAtlasRetired = true;
  try {
    const cur = JSON.parse(localStorage.getItem(KEY) || '{}');
    OLD_ATLAS_KEYS.forEach((k) => delete cur[k]);
    localStorage.setItem(KEY, JSON.stringify({ ...cur, ...(Array.isArray(cur.agents) ? { agents: state.agents } : {}), oldAtlasRetired: true }));
  } catch {}
}
// automatic model switching arrived: move the assistant and agent tasks to Auto once (a model picked later stays)
if (!state.modelsAuto) {
  state.claudeModel = 'auto'; state.agentModel = 'auto'; state.modelsAuto = true;
  try { const cur = JSON.parse(localStorage.getItem(KEY) || '{}'); localStorage.setItem(KEY, JSON.stringify({ ...cur, claudeModel: 'auto', agentModel: 'auto', modelsAuto: true })); } catch {}
}

// sub-groups inside the Projects department arrived: apply them once, when that department exists
if (!state.projectsGrouped && Array.isArray(state.agents) && state.agents.some((d) => String(d.name).toLowerCase() === 'projects')) {
  state.agents = groupProjects(state.agents); state.projectsGrouped = true;
  try { const cur = JSON.parse(localStorage.getItem(KEY) || '{}'); localStorage.setItem(KEY, JSON.stringify({ ...cur, agents: state.agents, projectsGrouped: true })); } catch {}
}

// every department has its own colour (saved, so it stays)
if (Array.isArray(state.agents)) {
  const coloured = colorDepts(state.agents);
  if (coloured !== state.agents) {
    state.agents = coloured;
    try { const cur = JSON.parse(localStorage.getItem(KEY) || '{}'); localStorage.setItem(KEY, JSON.stringify({ ...cur, agents: coloured })); } catch {}
  }
}

// Every screen's window shares these settings. A save writes only the keys this window changed, on top of
// what is stored, and the other screens pick changes up live (the storage event).
let saveTimer;
const dirty = new Set();
function flush() {
  clearTimeout(saveTimer);
  if (!dirty.size) return;
  let cur = {};
  try { cur = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch {}
  for (const k of dirty) cur[k] = state[k];
  dirty.clear();
  localStorage.setItem(KEY, JSON.stringify(cur));
}
addEventListener('beforeunload', flush);
addEventListener('storage', (e) => {
  if (e.key !== KEY) return;
  let next = {};
  try { next = JSON.parse(e.newValue || '{}'); } catch { return; }
  const patch = {};
  for (const [k, v] of Object.entries(next)) if (!dirty.has(k) && JSON.stringify(state[k]) !== JSON.stringify(v)) patch[k] = v;
  if (!Object.keys(patch).length) return;
  Object.assign(state, patch);
  applyTheme();
  subs.forEach((f) => f(patch, true));
});
export const settings = {
  get: (k) => state[k],
  all: () => state,
  set(patch) {
    if (patch.agents) patch = { ...patch, agents: colorDepts(patch.agents) };
    Object.assign(state, patch);
    Object.keys(patch).forEach((k) => dirty.add(k));
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 200);
    applyTheme();
    subs.forEach((f) => f(patch));
  },
  reset() { localStorage.removeItem(KEY); state = { ...DEFAULTS, agents: colorDepts(DEFAULT_AGENTS) }; applyTheme(); subs.forEach((f) => f(state)); },
  subscribe(f) { subs.add(f); return () => subs.delete(f); },
};
// what the user is called in anything Claude, Lyra or Atlas is told
export const userName = () => settings.get('name') || 'the user';

export function hexToRgb(hex) {
  const m = hex.replace('#', '').match(/.{2}/g) || ['6f', 'e7', 'ff'];
  return m.slice(0, 3).map((x) => parseInt(x, 16)).join(', ');
}

export function speed() { return state.reduceMotion ? 0.01 : state.speed; }

export function applyTheme() {
  const r = document.documentElement.style;
  r.setProperty('--accent', state.accent);
  r.setProperty('--accent-rgb', hexToRgb(state.accent));
  r.setProperty('--accent-2', state.accent2);
  r.setProperty('--glass-alpha', state.glassAlpha);
  r.setProperty('--glass-blur', state.glassBlur + 'px');
  r.setProperty('--speed', state.speed);
  r.setProperty('--chat-font', (CHAT_FONTS[state.chatFont] || CHAT_FONTS.system)[1]);
  r.setProperty('--chat-size', state.chatSize + 'px');
  for (const [k, v] of [['--chat-text', state.chatText], ['--chat-accent', state.chatAccent], ['--chat-bold', state.chatBold], ['--chat-italic', state.chatItalic]]) {
    if (v) r.setProperty(k, v); else r.removeProperty(k);
  }
  document.body.classList.toggle('reduce-motion', !!state.reduceMotion);
}
