// What floats round the head: everything the AIs are doing or have just done, the ones that need you first. No page here
// (tests/scene.test.mjs).
//  tasks: claude.tasks · chats: agent chats answering now · busy: Claude is replying · replies: finished and not yet read
//  → items: at most `max` of them · on: all that are being worked on this moment, whose areas light up
//  asks: the Allow cards waiting · seen: ids of finished ones that were opened from here
const FRESH = 30 * 60e3; // a finished one stays this long unless it is opened first
const RANK = { needs: 0, working: 1, queued: 2, failed: 3, done: 4 };
export const STATE_WORD = { needs: 'Needs your OK', working: 'Working', queued: 'Queued', failed: 'Hit a problem', done: 'Done' };
export function workList({ tasks = [], chats = [], busy = false, replies = [], asks = [], seen = new Set(), now = Date.now() }, max = 5) {
  const all = [
    ...asks.map((a) => ({ id: `ask:${a.id}`, kind: 'ask', name: a.who, state: 'needs', detail: a.text })),
    ...tasks.filter((t) => t.status === 'running').map((t) => ({ id: `task:${t.id}`, kind: 'task', ref: t.id, name: t.agent, self: t.self, path: t.path, state: t.waiting ? 'queued' : 'working', detail: t.prompt })),
    ...(busy ? [{ id: 'chat:', kind: 'claude', name: 'Claude', state: 'working', detail: 'Replying in the Claude panel' }] : []),
    ...chats.map((name) => ({ id: `chat:${name}`, kind: 'chat', ref: name, name, state: 'working', detail: 'Replying in its chat' })),
    ...tasks.filter((t) => ['done', 'error'].includes(t.status) && now - (t.endedAt || 0) < FRESH && !seen.has(`task:${t.id}`))
      .map((t) => ({ id: `task:${t.id}`, kind: 'task', ref: t.id, name: t.agent, state: t.status === 'done' ? 'done' : 'failed', detail: t.prompt })),
    ...replies.filter((r) => now - r.at < FRESH && !chats.includes(r.name) && !(busy && !r.name))
      .map((r) => ({ id: `chat:${r.name}`, kind: r.name ? 'chat' : 'claude', ref: r.name, name: r.name || 'Claude', state: 'done', detail: r.text })),
  ];
  all.sort((a, b) => RANK[a.state] - RANK[b.state]); // sort keeps the order within a state
  return { items: all.slice(0, max), more: Math.max(0, all.length - max), needs: asks.length, on: all.filter((x) => x.state === 'working'), tasks: all.filter((x) => x.kind === 'task' && x.state === 'working').length, chats: all.filter((x) => x.kind !== 'task' && x.state === 'working').length };
}
