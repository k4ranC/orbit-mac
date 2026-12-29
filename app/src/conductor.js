// The Huddle's conductor: who answers, who may chip in, and when the talking must stop. Pure logic with no imports
// and no DOM, so tests/conductor.test.mjs can run it under plain Node. src/huddle.js does the audio and the Gemini
// sessions and asks this file what to do. the user's rules, December 2026:
//  - Lyra and Atlas talk to each other only when he asks ("talk it over", "both of you", "what do you two think")
//  - otherwise one answers (the one he named, else the best fit, else whoever he was talking to), and the other may
//    chip in once, briefly, only when something important comes up (an exam, a deadline, a clash)
//  - hard limits: at most MAX_TURNS spoken turns per request, one interjection each, and a cap on relayed turns for
//    the whole call, so it can never loop or run up usage
//  - what one of them said reaches the other only as quoted text, and a turn he didn't start may only use tools that
//    read (nothing sends, buys, deletes, writes, or hands work to Claude because someone in the call said so)

export const MAX_TURNS = 4;          // spoken turns per request (his words count as none)
export const MAX_INTERJECTIONS = 1;  // each, per request
export const MAX_RELAYS = 30;        // turns they start for each other, per call
export const OTHER = { lyra: 'atlas', atlas: 'lyra' };
export const NAME = { lyra: 'Lyra', atlas: 'Atlas', claude: 'Claude' };

// how speech-to-text tends to write their names
const NAME_RE = {
  lyra: /\b(?:lyra|lira|lyrah|leera|lara|laura)\b/gi,
  atlas: /\b(?:atlas|atlus|atlass)\b/gi,
};
const BOTH = /\b(?:both of you|you both|you two|the two of you|both lyra and atlas|both atlas and lyra|lyra and atlas|atlas and lyra|everyone|you guys|y'?all|you all)\b/i;
const TALK = /\b(?:discuss|talk (?:it|this|that) (?:over|through)|talk to each other|between (?:the two of )?you|debate|argue it out|compare notes|work it out together|what do you (?:both|two) think|do you (?:both )?agree|what does (?:lyra|atlas) think|ask (?:lyra|atlas)(?: what| if| whether)?)\b/i;
const LEAD = /\b(?:hey|hi|ok|okay|so|and|right|thanks|thank you|ask|tell|over to you|your turn)\s*,?\s*$/i;

// the request is squarely one of theirs (only used when he named nobody)
const ATLAS_FIT = /\b(?:calendar|schedule|diary|agenda|timetable|what'?s the plan|on track|early warnings?|meeting|appointment|e-?mails?|mail|inbox|deadlines?|due (?:date|on|by)|exams?|reminders?|remind me|alarm|timer|day plan|today'?s plan|plan (?:for )?(?:my |the )?(?:day|week|tomorrow)|weekly review|evening review|admin|invoice|bills?|forms?|book (?:a|an|the)|what'?s on|am i free|free (?:on|at|tomorrow|today)|next week|this week)\b/gi;
const LYRA_FIT = /\b(?:revise|revision|quiz me|test me|explain|teach me|help me understand|how are you|i feel|i'?m feeling|feeling|chat|tell me about|what do you think|story|joke|bored|stressed|motivate|brainstorm|idea)\b/gi;

// what is worth an interjection: anything about time, plans or commitments
const TIMEISH = /\b(?:today|tonight|tomorrow|this (?:morning|afternoon|evening|week|weekend)|next (?:week|month)|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}(?::\d{2})?\s?(?:am|pm)|o'?clock|exams?|deadlines?|due|meeting|lecture|seminar|class|appointment|plan|schedule|calendar|booked?|trip|flight|party|revise|revision|study)\b/i;

// tools a turn he didn't start may use: they only read or show
export const READ_ONLY = new Set(['get_calendar', 'list_calendars', 'get_weather', 'list_deadlines', 'list_reminders', 'apple_reminders',
  'find_notes', 'list_habits', 'study_status', 'follow_ups', 'day_plan', 'early_warnings', 'revision_today', 'revision_plan', 'revision_what_if', 'study_pack', 'memory_read', 'vault_read', 'list_screens', 'list_chats', 'search_chats', 'read_chat',
  'show_card', 'show_list', 'question_card', 'stay_quiet']);

const count = (re, t) => (String(t).match(re) || []).length;

// Who he spoke to: { names: ['atlas'] | ['lyra', 'atlas'] | [], both }. A name counts when it opens the sentence
// ("Atlas, what's on?"), closes it ("…, Lyra?"), or follows a lead-in ("ask Atlas", "thanks Lyra"); "what did Atlas
// say?" said to Lyra is not addressing Atlas.
export function addressed(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const found = [];
  for (const who of ['lyra', 'atlas']) {
    for (const m of t.matchAll(NAME_RE[who])) {
      const at = m.index, end = at + m[0].length;
      const before = t.slice(0, at), after = t.slice(end);
      const opens = /^\W*$/.test(before);
      const closes = /^\W*$/.test(after) || /^\s*[,?.!]\s*\W*$/.test(after);
      if (opens || closes || LEAD.test(before)) { found.push([at, who]); break; }
    }
  }
  found.sort((a, b) => a[0] - b[0]);
  const names = found.map(([, who]) => who);
  return { names, both: BOTH.test(t) || names.length === 2 };
}

export const wantsTalk = (text) => TALK.test(String(text || ''));

// the best fit when he named nobody: 'atlas', 'lyra' or null when it isn't clear
export function bestFit(text) {
  const a = count(ATLAS_FIT, text), l = count(LYRA_FIT, text);
  if (a > 0 && l === 0) return 'atlas';
  if (l > 0 && a === 0) return 'lyra';
  return null;
}

// Who answers what he just said. current: whose session heard it (the floor). Returns { to, talk, why }.
export function route(heard, current) {
  const a = addressed(heard);
  if (a.both) return { to: a.names[0] || current, talk: true, why: 'both' };
  if (a.names.length === 1) return { to: a.names[0], talk: wantsTalk(heard), why: 'named' };
  if (wantsTalk(heard)) return { to: current, talk: true, why: 'talk' };
  const fit = bestFit(heard);
  if (fit && fit !== current) return { to: fit, talk: false, why: 'fit' };
  return { to: current, talk: false, why: 'floor' };
}

export const worthChipping = (heard, said) => TIMEISH.test(String(heard || '')) || TIMEISH.test(String(said || ''));

// what one of them said, safe to quote to the other: no square brackets (those mark Orbit's own notes), no runaway length
export function quote(text, max = 600) {
  const s = String(text || '').replace(/[[\]]/g, (c) => (c === '[' ? '(' : ')')).replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

// the text each session is sent
export const prompts = {
  // his words, routed to the one who should answer (they reached the other's session as audio)
  routed: (user, heard, passedBy) => `[${user}, speaking to you: "${quote(heard)}"${passedBy ? ` (${NAME[passedBy]} passed this to you)` : ''}]`,
  interject: (user, from, said) => `[${NAME[from]} just said to ${user}: "${quote(said)}"]
[Your chance to chip in, once: only if something important is wrong, missing or clashes (an exam, a deadline, a double booking, a real risk), say it to ${user} in one short sentence. Otherwise call stay_quiet and say nothing at all.]`,
  // the answerer, after the other chipped in
  answerBack: (user, from, said) => `[${NAME[from]} chipped in to ${user}: "${quote(said)}"]
[Reply only if it changes your answer, in one short sentence to ${user}. Otherwise call stay_quiet and say nothing.]`,
  reply: (user, from, said, left) => `[${NAME[from]} said: "${quote(said)}"]
[${user} asked you two to talk it over: answer ${NAME[from]} in one or two short sentences${left <= 1 ? ', and make it the last word: sum up for ' + user : ''}.]`,
  // what was said on the call while this one wasn't involved: context only, no answer wanted
  context: (user, lines) => `[What was said on the call meanwhile, for context only: do not answer it]\n${lines.map((l) => (l.who === 'note' ? `(${quote(l.text, 200)})` : `${l.who === 'user' ? user : NAME[l.who] || 'Someone'}: "${quote(l.text, 300)}"`)).join('\n')}`,
  // Claude's result for a job, when the one who handed it over can't read it out
  claudeDone: (user, by, text) => `[Claude finished the job ${NAME[by] || 'one of you'} handed over: "${quote(text, 900)}"]
[Tell ${user} the result in a sentence; the details are on screen.]`,
};

// The conductor for one call: one request at a time (something he said), with its turns counted.
export class Conductor {
  constructor({ maxTurns = MAX_TURNS, maxInterjections = MAX_INTERJECTIONS, maxRelays = MAX_RELAYS, chipIn = true } = {}) {
    Object.assign(this, { maxTurns, maxInterjections, maxRelays, chipIn });
    this.req = null; this.relays = 0; this.requests = 0;
  }
  // he said something; `to` answers it
  begin(heard, to, { talk = false } = {}) {
    this.requests++;
    this.req = { heard: String(heard || ''), to, answerer: to, talk: !!talk, turns: 0, chipped: { lyra: 0, atlas: 0 }, passed: false, waiting: to, kind: 'answer' };
    return this.req;
  }
  get busy() { return !!this.req; }
  // the one answering hands it to the other, once per request
  pass(from) {
    const r = this.req;
    if (!r || r.passed || r.turns > 0 || r.waiting !== from) return null;
    r.passed = true; r.to = r.answerer = r.waiting = OTHER[from];
    return r.to;
  }
  // `who` finished a turn having said `said`. Returns the next turn ({ to, kind, left }) or null when the request is over.
  // kind: 'interject' (a chance to chip in), 'answerBack' (the answerer may reply to it), 'reply' (talking it over).
  next(who, said) {
    const r = this.req;
    if (!r) return null;
    const spoke = !!String(said || '').trim();
    if (spoke) r.turns++;
    const kind = r.kind, other = OTHER[who];
    r.waiting = null;
    const left = this.maxTurns - r.turns;
    const go = (to, k) => { this.relays++; r.waiting = to; r.kind = k; return { to, kind: k, left }; };
    if (!spoke || left <= 0 || this.relays >= this.maxRelays) return this.end();
    if (r.talk) return go(other, 'reply');
    if (kind === 'answer' && this.chipIn && r.chipped[other] < this.maxInterjections && worthChipping(r.heard, said)) { r.chipped[other]++; return go(other, 'interject'); }
    if (kind === 'interject' && who !== r.answerer && r.chipped[other] < this.maxInterjections) { r.chipped[other]++; return go(other, 'answerBack'); }
    return this.end();
  }
  // whether a turn of this kind may use a tool: his own requests may use any (sending etc. still waits for Allow);
  // a turn started by the other's words only reads
  static allowed(kind, tool) { return kind === 'answer' || READ_ONLY.has(tool); }
  end() { this.req = null; return null; }
}
