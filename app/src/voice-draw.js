// Pictures while Lyra or Atlas is talking (src/lyra.js, src/phone-voice.js, src/huddle.js). The voice calls draw_picture
// and carries straight on: the call is answered at once and silently, Claude draws in the background on the user's own
// plan (a run with no tools: drawPicture in src/claude.js), and the picture lands in the chat when it is ready. Nothing
// about it is ever put to the voice again, so it can't cut in on what they are saying.
// The drawing and the posting are passed in, so tests/voice-draw.test.mjs can run it whole.
import { drawn } from './drawing.js';

const MAX_AT_ONCE = 2, MAX_AN_HOUR = 20; // a voice that draws at every sentence would eat the plan

export const DRAW_ABOUT = 'Have a simple picture or diagram drawn into the chat while you go on talking: a labelled structure, a graph\'s shape, geometry, forces, a process, a comparison. Use it when seeing it would help with what you are explaining, or when they ask for a picture. It is drawn in the background and appears by itself after a few seconds, so call it just before you start explaining, then go straight on. Drawings only, not photographs.';
export const DRAW_PARAMS = {
  type: 'object',
  properties: {
    what: { type: 'string', description: 'A complete description: what to draw, how it is laid out, and every label, value and symbol. Whoever draws it hears nothing else of the conversation.' },
    detailed: { type: 'boolean', description: 'true only for a complicated picture with many parts: slower and uses more. Leave out for a simple one.' },
    chat: { type: 'string', description: 'The chat it belongs in: the one they name, or the module or agent of the subject they ask for it for or that you are studying. "Claude" for the main chat. Leave out while continuing the chat it is for (it goes there), or when there is no chat or subject.' },
  },
  required: ['what'],
};
export const drawRules = (name) => `Pictures: when a simple drawing or diagram would help ${name} follow what you are explaining, or they ask for one, call draw_picture just before you start, then go straight into the explanation in the same turn. It is drawn silently in the background and appears in the chat by itself. When they ask for it for a subject or name a chat, put that in its chat field. Never pause for it, wait for it, ask whether they can see it or say it is there; if they asked for it, a few words such as "it's on its way" are enough. One picture for an idea, only where it helps. On graded work it may show the set-up, never the answer.`;

// what the voice is told: which chat it is going to, and whether the one they named wasn't found
export const onItsWay = (label, missed) => `Being drawn now; it will appear in ${label ? `the ${label} chat` : 'the chat'} by itself.${missed ? ` No single chat matches "${missed}", so it isn't going there: tell them that in a few words.` : ' Don\'t mention it or wait for it unless they ask where it is.'} Carry straight on with what you are saying.`;
export const ON_ITS_WAY = onItsWay();

// The chat a picture goes in, settled when it is asked for: the one they named (or the subject's), else the one being
// continued, else `other` (null: the main chat; on the phone, the phone's own) → { label, target, missed }
// find(said) → findChat, read(agent, screen) → chatForLyra (src/lyra-chats.js puts them in)
export function createPictureChat({ find, read }) {
  return (said, chat, { other = null, screen = null } = {}) => {
    said = String(said || '').trim().slice(0, 80);
    const named = said ? find(said) : null;
    const missed = named?.choices ? said : undefined;
    if (chat && (!named || missed || (named.agent || 'Claude') === chat.label)) return { label: chat.label, target: chat.target, missed };
    const agent = named?.agent || other;
    const found = read(agent, screen);
    return { label: !agent || agent === other ? 'Claude' : agent, target: { agent, screen: found.screen, mark: markOf(found.chat) }, missed };
  };
}
// how a chat is known again, so nothing is added to it once it has been cleared or swapped for another
export function markOf(messages) {
  const last = [...messages].reverse().find((m) => m.who !== 'claude' && m.text);
  return last ? { who: last.who, text: String(last.text).slice(-200) } : null;
}

// draw(what, { model, by }) → Claude's answer, '' if there was none (drawPicture in src/claude.js)
// post(target, markdown, voice) puts it in a chat (postLyra in src/claude.js)
export function createVoiceDraw({ draw, post, now = Date.now }) {
  const on = new Set();
  let lately = [];
  async function make(what, detailed, by) {
    const first = await draw(what, { model: detailed ? 'sonnet' : 'haiku', by });
    if (!first) return '';
    // an answer that can't be shown (cut short, too long, not a drawing): once more, with the better model
    return drawn(first) || drawn(await draw(what, { model: 'sonnet', by }));
  }
  // Starts one and returns at once with what to tell the voice; throws when it won't be drawn.
  // by, voice: who asked (their name, their id); target: the chat it goes in; shown(markdown), failed(): when it is over
  function start(args = {}, { by, voice, target, label, missed, shown, failed } = {}) {
    const what = String(args.what || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
    if (!what) throw new Error('What should be drawn? Describe it.');
    const key = JSON.stringify([what, target?.agent, target?.screen]); // the same picture for another chat is another one
    if (on.has(key)) return onItsWay(label, missed);
    if (on.size >= MAX_AT_ONCE) throw new Error('Two pictures are already being drawn. Carry on without this one.');
    lately = lately.filter((t) => now() - t < 3600e3);
    if (lately.length >= MAX_AN_HOUR) throw new Error('That is enough pictures for this hour. Carry on in words.');
    lately.push(now()); on.add(key);
    make(what, args.detailed === true, by)
      .then((md) => { if (!md) return failed?.(); post(target, md, voice); shown?.(md); })
      .catch(() => failed?.())
      .finally(() => on.delete(key));
    return onItsWay(label, missed);
  }
  return { start };
}
