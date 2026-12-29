// Automatic model switching: each message to the built-in Claude goes to the cheapest model that can handle it,
// decided by quick local heuristics (no extra model call, so routing itself costs nothing).
//   Haiku  - simple UI actions, status checks, short questions
//   Sonnet - normal conversation and simple edits (the default)
//   Opus   - heavy work: planning Orbit changes, debugging, coding, research
// "use Opus" / "use Sonnet" / "use Haiku" in a message picks that model for that message.
// The conversation is one Claude Code session resumed with --model per turn, so history carries across switches.
export const MODEL_IDS = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-6', opus: 'claude-opus-5-6' };

// the model the user asked for in the message itself ("use opus", "with sonnet", "switch to haiku")
export function explicitModel(text) {
  const m = String(text || '').match(/\b(?:use|using|with|switch to|on)\s+(?:claude\s+)?(opus|sonnet|haiku)\b/i);
  return m ? m[1].toLowerCase() : null;
}

const HEAVY = /\b(plan(?:ning)?|architect\w*|design (?:a|the|an)|debug\w*|bug|broken|crash\w*|stack ?trace|error|exception|fix(?:es|ing)?|refactor\w*|implement\w*|code|coding|script|function|regex|sql|algorithm|research\w*|investigat\w*|analy[sz]\w*|compare|deep ?dive|in[- ]depth|thorough\w*|step[- ]by[- ]step|explain (?:why|how)|why (?:does|is|isn't|doesn't|won't|did)|improve(?:_orbit)? orbit|change orbit|orbit's (?:code|source)|add (?:a |an )?(?:feature|panel|setting|shortcut|button|option)|build (?:a|an|me)|write (?:a|an|me)\b.*\b(?:app|program|tool|essay|report|proposal))\b/i;
const SIMPLE = /^(?:please\s+)?(?:open|close|launch|quit|show|hide|snap|move|arrange|tile|maximi[sz]e|minimi[sz]e|start|stop|play|pause|mute|unmute|make orbit|set (?:the )?theme|change (?:the )?theme|switch|turn (?:on|off)|focus|put|send .* to|bring)\b/i;
const STATUS = /\b(?:status|what(?:'s| is| are) (?:running|open|my agents)|how(?:'s| is| are) (?:it|things|the task|my agents)|is .* (?:done|finished|running)|what time|what day|what date|check (?:on|the)|any (?:updates|news))\b/i;
const GREETING = /^(?:hi|hey|hello|yo|thanks|thank you|thx|ok(?:ay)?|cool|nice|great|good (?:morning|night|evening|afternoon)|yes|no|yep|nope|sure)\b[\s!.?]*$/i;

// pick a model alias for one chat message. kind: 'user' | 'notice' (Orbit's own automatic message) | 'resume' | 'atlas' (a request from Atlas)
export function routeChat(text, kind = 'user') {
  const ask = kind === 'atlas' ? null : explicitModel(text); // only the user picks a model by name
  if (ask) return { model: ask, why: 'asked' };
  const t = String(text || '').trim();
  if (kind === 'notice') return { model: 'sonnet', why: 'auto' }; // reading a task's report and summing it up
  if (t.length > 700 || HEAVY.test(t) || /```|\n.*\n.*\n/.test(t)) return { model: 'opus', why: 'auto' };
  const words = t.split(/\s+/).filter(Boolean).length;
  if (GREETING.test(t)) return { model: 'haiku', why: 'auto' };
  if (words <= 14 && (SIMPLE.test(t) || STATUS.test(t))) return { model: 'haiku', why: 'auto' };
  if (words <= 8 && /\?\s*$/.test(t) && !/\b(?:why|how (?:do|does|can|should)|explain)\b/i.test(t)) return { model: 'haiku', why: 'auto' };
  return { model: 'sonnet', why: 'auto' };
}

// agent tasks and changes to Orbit: Sonnet, Opus only for large or complex jobs
const BIG_JOB = /\b(architect\w*|redesign\w*|rewrite|re-?write|overhaul\w*|migrat\w*|refactor\w*|from scratch|entire|whole (?:app|project|codebase)|across (?:the|all)|multi[- ]?step|complex|several (?:features|changes|files)|new (?:system|engine|feature set)|debug\w*|investigat\w*|race condition|memory leak|performance|optimi[sz]\w*|security|concurren\w*|main process|ipc)\b/i;
export function routeTask(prompt, hint) {
  const ask = explicitModel(prompt);
  if (ask) return ask;
  if (hint === true || hint === 'opus') return 'opus';
  if (hint === 'sonnet' || hint === 'haiku') return hint;
  const t = String(prompt || '');
  const numbered = (t.match(/(?:^|\s)\d\)\s|(?:^|\n)\s*(?:[-*]|\d+\.)\s/g) || []).length;
  return t.length > 1200 || numbered >= 4 || BIG_JOB.test(t) ? 'opus' : 'sonnet';
}

// the name of a model id or alias as the label shows it
export function modelName(id) {
  const s = String(id || '').toLowerCase();
  return s.includes('opus') ? 'Opus' : s.includes('sonnet') ? 'Sonnet' : s.includes('haiku') ? 'Haiku' : s.includes('fable') ? 'Fable' : id || '';
}
