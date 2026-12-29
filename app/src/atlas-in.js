// Atlas's visits to a conversation with Lyra: he comes in, answers in his own voice, and leaves it to her again. When he
// comes and what he is told is src/atlas-cue.js; src/lyra.js (the Mac) and src/phone-voice.js (the iPhone) give him the
// floor and play him. Each visit is a turn on a Gemini session of his own, beside Lyra's (assist/lyra.js, one line each),
// opened when he is first needed and given what Orbit has just looked up, so he has the answer as soon as he is on.
//  - the session stays for a minute and a half, so a follow-up is quicker and uses no other connection of the free allowance
//  - he hears nothing: their words reach him as text, and the microphone goes on going to Lyra's session
//  - he can only look things up (ATLAS_LOOKS)
//  - if he can't come (no allowance, no connection, no answer in time), Lyra is told to answer instead, and he isn't
//    tried again for two minutes
import { bridge } from './bridge.js';
import { PERSONAS } from './personas.js';
import { ATLAS_LOOKS, lookups, visitRules, visitAsk } from './atlas-cue.js';

const FIRST_WORD = 9000;  // he must have begun to speak by then
const LOOKING = 2500;     // the look-ups made while he connects may take this long; he is told which aren't back
const LONGEST = 60000;    // one visit
const STAYS = 90000;      // the session, after his last word (Gemini drops one that hears nothing for two minutes)
const REST = 120000;      // after he couldn't come

// kit: { tools(p), direct(name, args, by), timeout(promise, ms) } (src/lyra.js); on: { audio(base64), said(text) }
export function createAtlasIn({ line, kit, on }) {
  const p = PERSONAS.atlas;
  const G = { gen: 0, id: null, ready: false, minimal: false, tries: 0, opening: null, opened: null, q: null, turn: null, idle: null, rest: 0 };

  async function setup({ name, prefs, memory }) {
    const tools = (await kit.tools(p)).filter((d) => ATLAS_LOOKS.has(d.name)).map(({ behavior, ...d }) => d); // he waits for each
    const s = {
      generationConfig: { responseModalities: ['AUDIO'] },
      systemInstruction: { parts: [{ text: `${p.prompt(name)}\n${visitRules(name)}\n${memory || ''}` }] },
      tools: [{ functionDeclarations: tools }],
      outputAudioTranscription: {},
    };
    const voice = String(prefs?.[p.livePref] || p.liveVoice || '').trim();
    if (voice) s.generationConfig.speechConfig = { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } };
    if (p.liveLang && !G.minimal) (s.generationConfig.speechConfig ||= {}).languageCode = p.liveLang;
    return s;
  }
  function opened(ok) { const f = G.opened; G.opening = G.opened = null; f?.(ok); }
  async function connect() {
    const gen = G.gen;
    let r;
    try { r = await bridge.lyraConnect(await setup(G.q), line); } catch { r = { ok: false }; }
    if (gen !== G.gen) { if (r.ok) bridge.lyraClose(r.id); return; }
    if (!r.ok) return opened(false);
    G.id = r.id;
  }
  function ensure(q) {
    clearTimeout(G.idle);
    if (G.ready) return Promise.resolve(true);
    if (!G.opening) {
      Object.assign(G, { q, minimal: false, tries: 0 });
      G.opening = new Promise((res) => { G.opened = res; });
      connect();
    }
    return G.opening;
  }
  function hangUp() {
    G.gen++;
    clearTimeout(G.idle);
    if (G.id != null) bridge.lyraClose(G.id);
    G.id = null; G.ready = false;
    opened(false);
  }

  const words = (x) => (typeof x === 'string' ? x : JSON.stringify(x ?? ''));
  // the facts, all at once, while he connects
  async function gather(text) {
    const got = await Promise.all(lookups(text).map(([tool, args]) => kit.timeout(kit.direct(tool, args, p.id), LOOKING).then((r) => [tool, words(r).slice(0, 3000)],
      (e) => [tool, /too long/.test(e?.message) ? 'not back yet: call it yourself if you need it' : 'could not be read'])));
    return got;
  }

  // One visit. q: { name, words, question, recent, prefs, memory } → { spoke, said, cut } once he has finished (what he
  // said may still be playing)
  function ask(q) {
    if (G.turn) return Promise.resolve({ spoke: false, said: '' });
    const t = G.turn = { said: '', spoke: false, over: false, owed: false, pending: new Set(), looks: 0, timer: null };
    const result = new Promise((res) => {
      t.end = (cut = false) => {
        if (t.over) return;
        t.over = true;
        clearTimeout(t.timer);
        if (G.turn === t) G.turn = null;
        if (cut || !t.spoke) hangUp(); // nothing left of this turn may reach the next one
        else { clearTimeout(G.idle); G.idle = setTimeout(hangUp, STAYS); }
        if (!cut && !t.spoke) G.rest = Date.now() + REST;
        res({ spoke: t.spoke, said: t.said.trim(), cut });
      };
    });
    t.wait = (ms) => { clearTimeout(t.timer); t.timer = setTimeout(() => t.end(), ms); };
    t.wait(FIRST_WORD);
    Promise.all([ensure(q), gather(`${q.words} ${q.question || ''}`)]).then(([ok, facts]) => {
      if (t.over) return;
      if (!ok || !G.ready) return t.end();
      bridge.lyraSend(G.id, { clientContent: { turns: [{ role: 'user', parts: [{ text: visitAsk(q.name, { ...q, facts }) }] }], turnComplete: true } });
    }).catch(() => t.end());
    return result;
  }

  async function look(fc) {
    const { id, name } = fc, t = G.turn, conn = G.id;
    if (!t) return;
    t.pending.add(id); t.owed = true;
    if (!t.spoke) t.wait(FIRST_WORD);
    let response;
    try {
      if (!ATLAS_LOOKS.has(name) || ++t.looks > 6) throw new Error('Not on a visit: answer from what you have.');
      response = { result: words(await kit.timeout(kit.direct(name, fc.args || {}, p.id), 6000)).slice(0, 4000) };
    } catch (e) { response = { error: String(e?.message || e).slice(0, 300) }; }
    t.pending.delete(id);
    if (!t.over && conn === G.id && G.ready) bridge.lyraSend(conn, { toolResponse: { functionResponses: [{ id, name, response }] } });
  }

  function onMessage(id, msg) {
    if (id !== G.id) return;
    if (msg.setupComplete) { G.ready = true; opened(true); }
    const t = G.turn;
    if (msg.goAway && !t) return hangUp();
    if (!t) return;
    for (const fc of msg.toolCall?.functionCalls || []) look(fc);
    const sc = msg.serverContent;
    if (!sc) return;
    for (const part of sc.modelTurn?.parts || []) {
      if (!part.inlineData?.data || !/audio/i.test(part.inlineData.mimeType || 'audio')) continue;
      if (!t.spoke) t.wait(LONGEST);
      t.spoke = true;
      if (!t.pending.size) t.owed = false;
      on.audio(part.inlineData.data);
    }
    if (sc.outputTranscription?.text) { t.said += sc.outputTranscription.text; on.said?.(sc.outputTranscription.text); }
    // a turn that ended to look something up is not his answer yet
    if (sc.turnComplete) { if (t.owed) t.wait(FIRST_WORD); else t.end(); }
  }
  function onClosed(id, code, reason = '') {
    if (id !== G.id) return;
    const was = G.ready;
    G.id = null; G.ready = false;
    // the other Gemini key (assist/lyra.js: 4290, 4291), or a setup refused: once more without the optional part
    const again = code === 4290 || code === 4291 || (code < 4000 && !G.minimal && !/quota|exhaust|exceed|rate.?limit|429|api.?key|unauthori|permission|denied/i.test(reason));
    if (!was && G.opening && again && G.tries++ < 2) { if (code < 4000) G.minimal = true; connect(); return; }
    opened(false);
    G.turn?.end();
  }

  return {
    ask, onMessage, onClosed,
    able: () => !!bridge.lyraConnect && Date.now() > G.rest,
    cut() { G.turn?.end(true); },     // they talked over him
    close() { const t = G.turn; hangUp(); t?.end(true); }, // the conversation is over
  };
}
