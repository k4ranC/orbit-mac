// Cards that Lyra or Atlas put up while talking (src/lyra.js, src/phone-voice.js, src/huddle.js), and those Claude puts up
// in a job they handed over (src/claude.js): in the chat being revised from or talked about, not on the Board. The Board
// is for when the user says "board", or when there is no such chat.
// The chat meant is, in order: the one named; the last one opened, studied from or continued in this conversation; the
// subject of the study session that is running; the agent chat in front on screen.
// No imports, so tests/voice-cards.test.mjs can run it whole.

export const CARDS = new Set(['show_card', 'show_list', 'show_table']);
const WHERE = {
  chat: { type: 'string', description: 'The chat it belongs in, when they name one or it is for another subject than the one you are on. Leave out otherwise: it goes to the chat you are revising from or talking about.' },
  board: { type: 'boolean', description: 'true only when they ask for it on the Board.' },
};
export const cardParams = (schema) => ({ ...schema, properties: { ...schema.properties, ...WHERE } });
// (assist/pictures.js tells Claude the same)
export const MATHS_RULE = 'Every piece of maths in what is written on screen (a card, a list, a post) goes inside $...$, or $$...$$ on a line of its own, down to a single symbol: never bare LaTeX such as \\ln or \\frac.';
export const CARD_ABOUT = {
  show_card: `Put a card up in the chat they are revising from or talking about, which opens so they can see it: an equation with its key, a definition, a worked step, a summary. Never for a question you are asking them: that is question_card. Markdown renders. ${MATHS_RULE} Use it whenever they ask for a card. It goes to the Board only when they ask for that, or when there is no such chat; the result says where it went.`,
  show_list: `Put a list up in the chat they are revising from or talking about (on the Board only when they ask for that, or when there is no such chat). ${MATHS_RULE}`,
};
export const cardRules = (name) => `Cards: when ${name} asks for a card, or to have something put up or written down, call show_card once. It appears in the chat ${name} is revising from or talking about by itself, so never ask which chat, and never put it on the Board unless ${name} says "board". The result says where it went: say that if you mention it, and never say it is up before then. ${MATHS_RULE}`;

// ---------------------------------------------------------------- questions: a card with nowhere to put an answer
// Every question asked while revising goes up through question_card. It has no answer field, what gives an answer away
// is stripped from what it is given, and until they have tried or asked, no other card or post goes up.
export const QUESTION = 'question_card';
export const QUESTION_ABOUT = `Put the question you are asking on a card in the chat for its subject. Call it every time you ask them a revision question (teaching, practice, quiz, recall or comeback), as you ask it, without being asked and without mentioning it. Give the question only: never the answer, working, a final value, a hint, or which option is right. ${MATHS_RULE}`;
export const QUESTION_PARAMS = { type: 'object', properties: {
  question: { type: 'string', description: 'The whole question as they need to see it, with its numbers, and nothing else. Markdown.' },
  options: { type: 'array', items: { type: 'string' }, description: 'Multiple choice only: the choices, all written the same way, none marked. Orbit letters them.' },
  chat: WHERE.chat,
}, required: ['question'] };
export const questionRules = (name) => `Questions: every time you ask ${name} a revision question (teaching, a practice one, a quiz, a recall or comeback check), call question_card with it as you ask it, without being asked: that, not show_card or post_to_chat, is how a question is shown. It never holds the answer or anything that gives it away, and nothing else you put up does either until ${name} has tried or asked: no worked solution, final value, marked option, unasked hint, or earlier line worked with the same numbers (use different numbers in an example). A picture for it shows the set-up only. From a study pack, take only the question, never what follows → or the example's working and answer. Show the answer and explanation only after their attempt, or when they ask for it.`;
export const ASK_REMINDER = '\n[Orbit: put each question you ask on a card with question_card as you ask it, question only. No answer, hint or working before they have tried or asked.]';
export const ASKING = new Set(['revision_today', 'study_pack', 'read_chat']); // their results get the reminder (continue_chat's too)

// code and maths are left exactly as they are
const outside = (s, fn) => String(s).split(/(```[\s\S]*?```|`[^`\n]*`|\$\$[\s\S]*?\$\$|\$[^$\n]*\$)/).map((p, i) => (i % 2 ? p : fn(p))).join('');
const unmarked = (s) => outside(s, (t) => t
  .replace(/\{\/?(?:color|colour|bg|highlight|hl)(?::\s*[#\w]+\s*)?\}|\[\/?(?:bg|highlight|hl|red|green|blue|yellow|orange|purple|pink|cyan)(?:=[#\w]+)?\]/gi, '')
  .replace(/(^|[^=\w])==(?=[^\s=])([^\n]*?[^\s=])==(?![=\w])/g, '$1$2'));
const TOLD = String.raw`(?:model |correct |worked |final )?(?:answers?|ans|solutions?|hints?|working|explanation|mark scheme)`;
function withoutAnswer(v) {
  const s = unmarked(String(v ?? ''))
    .replace(/[✓✔✅☑]\uFE0F?/g, '')
    .replace(/[ \t]*[([](?:the )?(?:correct(?: one| answer| option)?[)\]]|(?:correct answer|answer|ans|solution|hint)\s*[:=][^)\]\n]*[)\]])/gi, '')
    .replace(/(\?[*_"'”’]*)\s*(?:→|->|=>|⇒)[\s\S]*$/, '$1'); // "question → answer", as a study pack writes them
  // from the first line, or sentence after the question, that says it is the answer, a hint or the working
  const cut = new RegExp(String.raw`(?:^[ \t>*_#•-]*|(?<=[?.])[ \t]+[*_(]*)(?:${TOLD}[*_ \t]*(?::|[—–]| - |=)|(?:the )?(?:correct )?answer is\b)`, 'im').exec(s);
  return (cut ? s.slice(0, cut.index) : s).trim();
}
export function questionText(a = {}) {
  const q = withoutAnswer(a.question);
  if (!q) return '';
  const options = (Array.isArray(a.options) ? a.options : []).map((o) => outside(withoutAnswer(text(o)), (t) => t.replace(/\*\*|__|<\/?[a-z][^>]*>/gi, ''))
    .replace(/^\s*(?:[-*•]\s+)?(?:\(?[A-Ha-h][).:]\s+)?/, '').replace(/\s*(?:←|<-|<=)\s*(?:correct|answer|this one)?\s*$/i, '').trim()).filter(Boolean).slice(0, 8);
  return ['**Question**', q, options.map((o, i) => `- ${String.fromCharCode(65 + i)}) ${o}`).join('\n')].filter(Boolean).join('\n\n').slice(0, 4000);
}

// s.asked: a question is up and they haven't tried it. { skip }: what they had said when it went up
const NOT_A_TRY = /^(?:(?:u+m+|u+h+|e+r+|m+|h+m+|okay|ok|yeah|right|sure|alright|so|well|go on|hang on|hold on|wait|one (?:sec|second|moment|minute)|give me a (?:sec|second|moment|minute)|let me (?:think|see|have a go|work (?:it|this) out)|i m thinking|thinking|i m not sure|not sure|i don t know|no idea|good question|sorry|pardon|what|what was the question|(?:can you |could you )?(?:say (?:that|it) again|repeat (?:that|it|the question)))(?: |$))*$/;
const plain = (w) => String(w || '').toLowerCase().replace(/[.,!?;:…'’"-]+/g, ' ').replace(/\s+/g, ' ').trim();
export function asked(s, words) { s.asked = { skip: String(words || '').trim() }; }
// words: what they are saying or have just said. An attempt, or asking for something, ends the hold
export function answered(s, words) {
  if (!s.asked) return;
  const w = String(words || '').trim(), { skip } = s.asked, fresh = skip && w.startsWith(skip) ? w.slice(skip.length) : w;
  if (!NOT_A_TRY.test(plain(fresh))) s.asked = null;
}
export function turnOver(s, words) { answered(s, words); if (s.asked) s.asked.skip = ''; }
export function holdBack(s, words) {
  answered(s, words);
  if (s.asked) throw new Error('Not put up: your question is waiting for their attempt, and this could give the answer away. Wait until they have tried or asked for it.');
}

// ---------------------------------------------------------------- a card as a message in a chat
const text = (v) => (v == null ? '' : typeof v === 'object' ? [v.label ?? v.title ?? v.name ?? v.text, v.value ?? v.detail ?? v.subtitle ?? v.sub, v.meta, v.status].filter(Boolean).join(': ') : String(v)).trim();
const list = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}: ${text(x)}`) : v ? [v] : []).map(text).filter(Boolean);
const cell = (v) => text(v).replace(/\s*\n\s*/g, ' ').replace(/(?<!\\)\|/g, '\\|');
// a line that starts a block of its own (a fence, a list, display maths) is left as it is
const bullet = (l) => (/^(```|\$\$|[-*] |\d+[.)] |\|)/.test(l) || l.includes('\n') ? `\n${l}\n` : `- ${l}`);
export function cardText(name, a = {}) {
  const out = [a.title && `**${text(a.title)}**`, text(a.subtitle), text(a.highlight)];
  if (name === 'show_table') {
    const rows = (Array.isArray(a.rows) ? a.rows : []).slice(0, 20).map((r) => (Array.isArray(r) ? r : r && typeof r === 'object' ? Object.values(r) : [r]).map(cell));
    const wide = Math.max(0, ...rows.map((r) => r.length)), cols = list(a.columns).map(cell);
    const row = (r) => `| ${Array.from({ length: Math.max(wide, cols.length) }, (_, i) => r[i] ?? '').join(' | ')} |`;
    if (rows.length) out.push([row(cols), row(Array(Math.max(wide, cols.length)).fill('---')), ...rows.map(row)].join('\n'));
  } else out.push([...list(a.lines), ...list(a.items), ...list(a.facts)].map(bullet).join('\n').trim());
  out.push(text(a.footer));
  return out.filter(Boolean).join('\n\n').slice(0, 4000);
}

// ---------------------------------------------------------------- where it goes
// They asked for the Board themselves. A voice that only says so (board: true) isn't enough: it put cards there after
// being told not to.
export function wantsBoard(args, words) {
  const w = String(words || '');
  return args?.board === true && /\bboard\b/i.test(w) && !/(\bnot\b|n['’]t\b|\bnever\b|\bstop\b|\binstead of\b|\brather than\b)[^.?!\n]{0,50}\bboard\b/i.test(w);
}

const parsed = (out) => { if (out && typeof out === 'object') return out; try { return JSON.parse(out) || {}; } catch { return {}; } };
// find(said) → { agent } or { choices }; pick(said, chat) → { label, target, missed } (both from src/lyra-chats.js);
// studying() → the subject of the study session that is running, or ''
// s, everywhere: that conversation's own state. s.chat: the chat being continued; s.place: the agent whose chat it has
// moved to since, if any
export function createCardPlace({ find, pick, studying = async () => '' }) {
  const agentOf = (said) => { const f = said ? find(said) : null; return f && !f.choices ? f.agent : null; };
  function go(s, agent) { if (agent) s.place = s.chat?.label === agent ? null : agent; }
  // what a tool that has just worked says about which chat they are on
  function follow(s, name, args = {}, out) {
    if (name === 'open_panel') return go(s, String(args.panel || '').startsWith('chat:') ? agentOf(args.panel.slice(5)) : null);
    if (name === 'start_study' || name === 'revision_place') return go(s, agentOf(parsed(out).chat));
    if (name === 'draw_picture' || CARDS.has(name)) return go(s, agentOf(args.chat));
    if (name === 'continue_chat') s.place = null; // the chat itself is s.chat now
  }
  const here = (s) => (s.place ? pick(s.place, null) : s.chat || null);
  // → { label, target, missed }, or null when it is one for the Board. front: the agent chat in front on screen, or ''
  async function home(s, { said = '', front = '' } = {}) {
    said = String(said || '').trim();
    let chat = here(s);
    if (said && !find(said).choices) return pick(said, chat);
    if (!chat) { const a = agentOf(await studying().catch(() => '')) || agentOf(front); if (a) chat = pick(a, null); }
    return chat ? { label: chat.label, target: chat.target, missed: said || undefined } : null;
  }
  return { follow, here, home };
}
export const shownIn = (to) => `Shown in the ${to.label} chat, not on the Board.${to.missed ? ` No single chat matches "${to.missed}", so it went there instead.` : ''}`;
