// Lyra's (or Atlas's) live voice from the paired iPhone (docs/PHONE.md). The phone (src/phone/voice.js) only does the
// microphone and the speaker; the conversation itself runs here, in Orbit's main window, so it has the same persona,
// shared memory, quick tools and Gemini key handling as on the Mac (src/lyra.js's liveKit, assist/lyra.js), on a line of
// its own ('phone') that a conversation at the Mac doesn't end.
//   phone → Mac   start / audio / mute / end, through phone/index.js (only from the phone's own event stream)
//   Mac → phone   { type: 'voice', kind } events on that stream: phase, audio, flush, heard, said, turn, mute, bye, note, off
// The phone's rules hold (src/phone-voice-rules.js): everything they can do at the Mac but the camera, and what Claude is
// handed runs as a phone request (src/phone-rules.js), so sending and deleting wait for Allow on the phone.
import { bridge } from './bridge.js';
import { userName as user } from './store.js';
import { liveKit } from './lyra.js';
import { findChat, loadChat, pictureChat, cardPlace } from './lyra-chats.js';
import { CARDS, shownIn, QUESTION, ASKING, ASK_REMINDER, turnOver, holdBack } from './voice-cards.js';
import { transcript, startContext } from './chats.js';
import { PERSONAS, LIVE } from './personas.js';
import { IN_RATE, toB64, fromB64, pcmOf, bytesOf, packer, unpack } from './phone/pcm.js';
import { PHONE_CHAT, voicePhoneArgs } from './phone-rules.js';
import { handover, wrongEvolve } from './voice-route.js';
import { VOICE_THREADS, phoneVoiceTool, phoneVoiceNote } from './phone-voice-rules.js';
import { cue, atlasCall, cutsIn, ATLAS_AWAY, atlasSaid } from './atlas-cue.js';
import { createAtlasIn } from './atlas-in.js';

const V = {
  gen: 0, on: false, client: '', sid: '', p: null, id: null, ready: false, everReady: false, minimal: false, failures: 0, paid: false,
  handle: null, started: 0, last: 0, pending: new Map(), cancelled: new Set(), heard: '', said: '', talked: 0,
  prefs: {}, memory: '', idleT: null, carry: null, chat: null, place: null, posts: 0, asked: null, spoke: false, // chat, place: src/voice-cards.js
  recent: [], byeT: null,
  words: '', handed: false, unasked: false, // as in src/lyra.js: what they last said, whether Claude has it, and text put to her since
  atlas: null, atlasDone: false, out: false, unheard: false, playEnd: 0, // Atlas's visits, as there; playEnd: about when the phone will have played what it was sent
  pack: null, // set when the phone takes the smaller coding for the sound (src/phone/pcm.js), both ways
};
let saved = null; // { handle, at, who, model }: a conversation started again within ten minutes carries on
// sid: the phone's own name for this conversation, so nothing left of an earlier one is taken for this one
const tell = (ev) => { if (V.client) bridge.phoneEvent({ type: 'voice', client: V.client, sid: V.sid, ...ev }); };
// (guest: Atlas has the floor for a moment, in Lyra's conversation)
const phase = (p) => tell({ kind: 'phase', phase: V.atlas && p === 'listening' ? 'working' : p, who: V.atlas ? 'atlas' : V.p?.id, guest: !!V.atlas });
// sound for the phone to play (24 kHz, 16-bit, in base64; packed to a quarter if it can read that), and stopping it.
// t: when it left here, so the phone can tell a slow line from a pause of theirs; cut: Gemini heard them cut in
function sound(data) {
  const t = Date.now();
  V.playEnd = Math.max(V.playEnd, t) + (data.length * 0.75) / 48;
  tell(V.pack ? { kind: 'audio', t, c: 'adpcm', data: toB64(V.pack(pcmOf(data))) } : { kind: 'audio', t, data });
}
function flush(cut = false) { V.playEnd = 0; tell({ kind: 'flush', cut }); }

async function setup() {
  const p = V.p;
  const tools = (await liveKit.tools(p)).filter((d) => phoneVoiceTool(d.name));
  const s = {
    generationConfig: { responseModalities: ['AUDIO'] },
    systemInstruction: { parts: [{ text: `${liveKit.instruction(p, V.memory)}\n${phoneVoiceNote(user(), p.name)}` }] },
    tools: [{ functionDeclarations: tools }],
    inputAudioTranscription: {}, outputAudioTranscription: {},
    sessionResumption: V.handle ? { handle: V.handle } : {},
  };
  const voice = String(V.prefs[p.livePref] || p.liveVoice || '').trim();
  if (voice) s.generationConfig.speechConfig = { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } };
  if (p.liveLang && !V.minimal) (s.generationConfig.speechConfig ||= {}).languageCode = p.liveLang;
  if (!V.minimal) { s.contextWindowCompression = liveKit.compress; s.proactivity = { proactiveAudio: true }; }
  return s;
}

async function connect() {
  const gen = V.gen;
  V.ready = false;
  const s = await setup();
  if (gen !== V.gen) return;
  V.seed = !!V.chat && !V.handle; // a new session knows nothing of the chat being continued
  const r = await bridge.lyraConnect(s, 'phone');
  if (gen !== V.gen) { if (r.ok) bridge.lyraClose(r.id); return; }
  if (!r.ok) return stop(r.error);
  V.id = r.id;
  if (r.fresh) { V.handle = null; V.seed = !!V.chat; if (V.everReady) V.carry ||= {}; }
  if (r.paid && !V.paid) tell({ kind: 'note', text: r.note });
  V.paid = !!r.paid;
}

async function start({ client, who, sid, codec }) {
  if (!bridge.lyraConnect) throw new Error('The live voice needs Orbit on the Mac to be up to date. Try again after it restarts.');
  if (V.on) { V.client = ''; stop(); } // a new one from the phone replaces the old (which the phone has already let go)
  const p = PERSONAS[LIVE.includes(who) ? who : 'lyra'];
  const gen = ++V.gen;
  Object.assign(V, { on: true, client, sid, p, id: null, ready: false, everReady: false, minimal: false, failures: 0, readyAt: 0, drops: [], paid: false, started: Date.now(), last: Date.now(), pending: new Map(), cancelled: new Set(), heard: '', said: '', talked: 0, carry: null, recent: [], place: null, posts: 0, asked: null, words: '', handed: false, unasked: false, atlas: null, atlasDone: false, out: false, unheard: false, playEnd: 0, pack: codec === 'adpcm' ? packer() : null });
  phase('connecting');
  V.prefs = await bridge.assistPrefs().catch(() => ({}));
  // the shared memory (assist/memory.js), read once, only for this model's setup, as on the Mac
  V.memory = String((await bridge.memoryContext?.(user()).catch(() => '')) || '');
  if (gen !== V.gen) return 'Ended';
  // and the end of the study chat used last (src/chats.js), so they know where things were left
  V.memory = [V.memory || 'The shared memory is empty so far.', startContext()].filter(Boolean).join('\n');
  V.handle = saved && Date.now() - saved.at < liveKit.RESUME_FOR && saved.who === p.id && saved.model === V.prefs.lyraModel ? saved.handle : null;
  if (V.handle) V.place = saved.place;
  V.log = transcript(p.id, 'phone', !!V.handle); // what is said is written down, on the Mac only
  clearInterval(V.idleT);
  V.idleT = setInterval(idle, 5000);
  connect().catch((e) => stop(e.message));
  return { who: p.id, name: p.name, color: p.color, codec: V.pack ? 'adpcm' : '' };
}

function stop(note = '') {
  if (!V.on) return;
  const seconds = (Date.now() - V.started) / 1000;
  finishTurn();
  const chat = V.chat;
  V.chat = null;
  liveKit.leaveChat(chat, V.p); // a summary goes back into it
  // the shared memory's log, as on the Mac: that a conversation happened, never what was said
  if (V.talked && seconds > 20) bridge.memoryAdd?.('log', `Live conversation with ${V.p.name} from the iPhone, ${Math.max(1, Math.round(seconds / 60))} min${chat ? `, continuing the ${chat.label} chat` : ''}`, V.p.id).catch(() => {});
  V.on = false; V.ready = false; V.gen++;
  V.atlas = null; atlas.close();
  if (V.id != null) bridge.lyraClose(V.id);
  V.id = null;
  clearInterval(V.idleT); clearTimeout(V.byeT);
  if (V.handle) saved = { handle: V.handle, at: Date.now(), who: V.p.id, model: V.prefs.lyraModel, place: V.place };
  tell({ kind: 'off', note });
  V.client = '';
}

function idle() {
  if (!V.on) return;
  if (V.pending.size) { V.last = Date.now(); return; }
  const quiet = Math.max(30, +V.prefs.lyraIdle || 120);
  if (Date.now() - V.last > quiet * 1000) stop(`${V.p.name} ended the conversation after ${quiet >= 120 ? `${Math.round(quiet / 60)} minutes` : `${quiet} seconds`} of quiet.`);
}

function finishTurn() {
  const heard = V.heard.trim(), said = V.said.trim();
  if (heard) { V.words = heard; V.talked++; V.recent.push(`${user()}: ${heard.slice(0, 600)}`); }
  if (said) V.recent.push(`${V.p?.name}: ${said.slice(0, 600)}`);
  V.recent = V.recent.slice(-12);
  if (heard) V.chat?.lines.push(`${user()}: ${heard}`);
  if (said) V.chat?.lines.push(`${V.p?.name}: ${said}`);
  liveKit.work.said(user(), heard); liveKit.work.said(V.p?.name, said);
  V.log?.('you', heard); V.log?.(V.p?.id, said);
  turnOver(V, heard);
  V.heard = ''; V.said = ''; V.out = false;
  if (V.on) { tell({ kind: 'turn' }); phase(V.pending.size ? 'working' : 'listening'); }
}

function onMessage(id, msg) {
  if (id !== V.id || !V.on) return;
  if (msg.setupComplete) {
    V.ready = true; V.everReady = true; V.readyAt = Date.now(); // (failures: see liveKit.retry)
    if (V.carry && V.recent.length) {
      const text = V.carry.over ? `[${V.carry.over}]\n${V.recent.join('\n')}` : `[The conversation so far${V.carry.answer ? '. Answer the last thing said' : ', for context only: do not answer it'}]\n${V.recent.join('\n')}`;
      bridge.lyraSend(V.id, { clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: !!(V.carry.answer || V.carry.over) } });
    }
    V.carry = null;
    if (V.seed && V.chat) { V.seed = false; deliver(V.chat.payload); }
    phase(V.pending.size ? 'working' : 'listening');
    catchUp();
  }
  const u = msg.sessionResumptionUpdate;
  if (u?.resumable && u.newHandle) V.handle = u.newHandle;
  if (msg.goAway) { connect().catch((e) => stop(e.message)); return; }
  if (msg.toolCall) { V.out = true; cueAtlas(); }
  for (const fc of msg.toolCall?.functionCalls || []) { V.last = Date.now(); doTool(fc, id); }
  for (const i of msg.toolCallCancellation?.ids || []) V.cancelled.add(i);
  const sc = msg.serverContent;
  if (!sc) return;
  if (sc.interrupted) { if (!V.atlas) flush(true); finishTurn(); V.unheard = false; } // (while Atlas has the floor, what plays is his)
  if (sc.inputTranscription?.text) {
    V.last = Date.now(); V.spoke = true; V.unasked = false;
    if (!V.heard) { V.handed = false; if (!V.atlas) V.atlasDone = V.unheard = false; }
    V.heard += sc.inputTranscription.text;
    if (V.atlas && cutsIn(V.atlas, sc.inputTranscription.text)) cutAtlas();
    tell({ kind: 'heard', text: sc.inputTranscription.text });
    if (liveKit.OFF.test(V.heard)) return stop();
    if (liveKit.PAUSE.test(V.heard.trim())) { if (V.atlas) cutAtlas(); flush(); tell({ kind: 'mute' }); }
  }
  if (sc.modelTurn?.parts?.length) V.out = true; // they have begun to answer
  cueAtlas();
  const mine = !V.atlas && !V.unheard; // (else Atlas is answering, and hers isn't heard)
  for (const p of sc.modelTurn?.parts || []) if (mine && p.inlineData?.data && /audio/i.test(p.inlineData.mimeType || 'audio')) { V.last = Date.now(); sound(p.inlineData.data); }
  if (sc.outputTranscription?.text && mine) { V.said += sc.outputTranscription.text; tell({ kind: 'said', text: sc.outputTranscription.text }); }
  if (sc.generationComplete && mine) tell({ kind: 'spoken' }); // all of its sound has been sent (turnComplete waits until it has been heard)
  if (sc.turnComplete) { finishTurn(); V.unheard = false; }
}

function onClosed(id, code, reason = '') {
  if (id !== V.id || !V.on) return;
  V.ready = false;
  if (code === 4293) return stop('Orbit was frozen on the Mac, so the conversation ended.');
  if (code === 4292) return stop(`Gemini's free allowance is used up for now. ${reason}.`);
  if (code === 4290 || code === 4291) { // over to the other Gemini key (assist/lyra.js)
    const answer = !!V.heard.trim() && !V.said.trim();
    finishTurn();
    if (V.everReady) V.carry = { answer };
    return void connect().catch((e) => stop(e.message));
  }
  if (/quota|exhaust|exceed|rate.?limit|429/i.test(reason)) return stop(`${V.p.name} is out of free allowance for now.`);
  if (/api.?key|unauthori|permission|denied/i.test(reason)) return stop('Google refused the Gemini key. Check it on the Mac in Settings → Voice.');
  if (!V.everReady) {
    if (!V.minimal) { V.minimal = true; return void connect(); }
    if (V.handle) { V.handle = null; return void connect(); }
    return stop(`Gemini wouldn't start the conversation${reason ? `: ${reason}` : ''}.`);
  }
  if (/handle|resum/i.test(reason)) V.handle = null;
  const wait = liveKit.retry(V); // gives up on a connection that keeps dropping (src/lyra.js, liveRetry)
  if (!wait) return stop(`${V.p.name} lost the connection to Gemini: it kept dropping, so ${V.p.name} stopped trying rather than use up the free allowance.`);
  const gen = V.gen;
  setTimeout(() => gen === V.gen && !V.ready && connect(), wait);
}

async function doTool(fc, conn) {
  const { id, name } = fc, p = V.p, gen = V.gen;
  V.pending.set(id, name);
  phase('working');
  let response, scheduling = 'WHEN_IDLE';
  try {
    const no = wrongEvolve(name, V.unasked ? '' : V.heard.trim() || V.words, V.handed);
    if (no) throw new Error(no);
    if (name === 'hand_to_claude' || name === 'change_job') await liveKit.askedAloud(V, () => gen === V.gen);
    const his = liveKit.joins(p) ? atlasCall(V, name, fc.args || {}, atlas.able()) : null; // Atlas's to answer
    if (his) {
      V.pending.delete(id);
      const note = his.say || his.away || await bringAtlas(his.bring);
      response = { result: note };
      if (note !== ATLAS_AWAY) scheduling = 'SILENT';
    } else if (!phoneVoiceTool(name)) response = { error: 'Not from the phone: that works only at the Mac. Say so in a few words.' };
    else if (name === 'end_conversation') {
      V.pending.delete(id);
      tell({ kind: 'bye' }); // the phone ends it once the goodbye has played
      V.byeT = setTimeout(() => gen === V.gen && stop(), 20000);
      return;
    } else if (name === 'hand_to_claude') {
      const said = V.heard.trim() || V.words, chat = await liveKit.jobChat(V, fc.args || {}, said);
      const job = liveKit.work.hand(fc.args?.request, { by: p.name, phone: true, ...handover(fc.args || {}, said), chat });
      if (gen === V.gen) V.handed = true;
      tell({ kind: 'note', text: `Claude is on it: ${job.request.slice(0, 140)}` });
      const text = await job.done;
      response = { result: text };
      // the conversation has ended: the phone shows it instead, and they are told next time
      if (gen !== V.gen) { bridge.phoneEvent({ type: 'notice', kind: 'voice', title: `${p.name} · Claude`, text: text.slice(0, 400) }); if (job.status !== 'stopped') liveKit.work.later(job); }
    } else if (name === 'hand_over') {
      V.pending.delete(id);
      return handOver(String(fc.args?.to || ''));
    } else if (name === 'continue_chat') response = await openChat(fc.args || {});
    else if (name === 'post_to_chat') { response = await post(fc.args || {}); scheduling = 'SILENT'; }
    else if (name === QUESTION) {
      const r = await liveKit.timeout(liveKit.question(V, fc.args || {}, { by: p.id, words: () => V.heard.trim() }), 30000);
      if (gen === V.gen) tell({ kind: 'card', card: { title: r.to?.label || 'Question', text: r.text } });
      response = { result: r.to ? `${r.result} It is on their phone too.` : r.result };
      scheduling = 'SILENT';
    }
    else if (CARDS.has(name)) { // in the chat they are on (else the Board), and on their phone now
      const r = await liveKit.timeout(liveKit.card(V, name, fc.args || {}, { by: p.id, words: () => V.heard.trim() || V.words }), 30000);
      if (gen === V.gen) tell({ kind: 'card', card: r.to ? { title: r.to.label, text: r.text } : cardOf(fc.args || {}) });
      response = { result: String(r.result || 'Done') };
      scheduling = 'SILENT';
    }
    else if (name === 'draw_picture') { // as on the Mac: in the chat when it is ready, and on their phone now
      const args = fc.args || {}, to = pictureChat(args.chat, cardPlace.here(V), { other: PHONE_CHAT });
      response = { result: liveKit.pictures.start(args, { by: p.name, voice: p.id, ...to,
        shown: (text) => (gen === V.gen ? tell({ kind: 'card', card: { title: to.label, text } }) : bridge.phoneEvent({ type: 'notice', kind: 'voice', title: p.name, text: `A picture is in your ${to.label} chat.` })),
        failed: () => gen === V.gen && tell({ kind: 'note', text: 'That picture couldn\'t be drawn.' }) }) };
      cardPlace.follow(V, name, args);
      scheduling = 'SILENT';
    }
    else if (VOICE_THREADS.includes(name)) {
      response = { result: liveKit.work.tool(name, fc.args || {}) };
      if (name === 'switch_thread') tell({ kind: 'note', text: `Thread: ${liveKit.work.currentName()}` });
    } else {
      const out = await liveKit.timeout(liveKit.direct(name, voicePhoneArgs(name, fc.args || {}), p.id), 30000);
      cardPlace.follow(V, name, fc.args || {}, out);
      response = { result: String(out == null ? 'Done' : typeof out === 'string' ? out : JSON.stringify(out)).slice(0, liveKit.room(name)) + (ASKING.has(name) ? ASK_REMINDER : '') };
    }
  } catch (e) { response = { error: String(e.message || e).slice(0, 300) }; } finally { V.pending.delete(id); V.last = Date.now(); }
  if (gen !== V.gen || V.cancelled.has(id)) return;
  if (conn === V.id && V.ready) {
    if (name === 'hand_to_claude' && response.result && !V.heard.trim()) V.unasked = true;
    bridge.lyraSend(V.id, { toolResponse: { functionResponses: [{ id, name, response, scheduling }] } });
  }
  else deliver(`[Result of ${name}] ${response.result || response.error}`, scheduling === 'SILENT');
  if (!V.pending.size) phase('listening');
}
// a card as the phone shows it: a heading and lines of plain text
const words = (x) => (x == null ? '' : typeof x === 'object' ? [x.label ?? x.title ?? x.text ?? x.name, x.value ?? x.detail ?? x.subtitle ?? x.sub].filter(Boolean).join(': ') : String(x));
const cardOf = (a) => ({
  title: words(a.title).slice(0, 160),
  lines: [a.subtitle, a.highlight, ...[].concat(a.lines || []), ...[].concat(a.facts || []), ...[].concat(a.items || []), a.footer].map(words).filter(Boolean).slice(0, 40).map((l) => l.slice(0, 600)),
});
// a text chat carried on out loud, as at the Mac (src/lyra.js chatTool): its recent messages and its tutor's rules
async function openChat(args) {
  const found = findChat(args.chat), gen = V.gen;
  if (found.choices) return { error: `Which chat? Ask them. Chats: Claude, ${found.choices.join(', ')}` };
  if (V.chat?.label === (found.agent || 'Claude')) return { result: V.chat.payload };
  // a second chat only after they have spoken again: nothing written in the first can ask for another
  if (V.chat && !V.spoke) return { error: 'They have not asked for another chat.' };
  const chat = await loadChat({ agent: found.agent });
  if (gen !== V.gen || !V.on) return { error: 'The conversation ended' };
  const before = V.chat;
  V.chat = { ...chat, lines: [] }; V.place = null;
  V.spoke = false;
  liveKit.leaveChat(before, V.p);
  tell({ kind: 'note', text: `${V.p.name} is reading your ${chat.label} chat: its recent messages${found.agent ? ' and tutor rules' : ''} are being sent to Google's Gemini.` });
  return { result: chat.payload };
}
async function post(args) {
  const text = String(args.text || '').trim().slice(0, 4000), to = await cardPlace.home(V, { said: args.chat });
  if (!to) throw new Error('No chat to show it in. Ask them which one, then pass it as chat.');
  holdBack(V, V.heard.trim());
  liveKit.putIn(V, to, text, V.p.id);
  tell({ kind: 'card', card: { title: to.label, text } }); // (text: Markdown, as in the chat)
  return { result: `${shownIn(to)} It is on their phone too.` };
}
// a result whose call belonged to an older connection: passed in as a message once nothing is being said
// quiet: something for her to know, not to answer
async function deliver(text, quiet = false) {
  const gen = V.gen;
  for (let i = 0; i < 600 && gen === V.gen && V.on && (!V.ready || V.atlas || V.said || (V.heard && Date.now() - V.last < 4000)); i++) await new Promise((r) => setTimeout(r, 300));
  if (gen !== V.gen || !V.on || !V.ready) return false;
  if (!quiet) V.unasked = true;
  bridge.lyraSend(V.id, { clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: !quiet } });
  return true;
}
// ---- Atlas comes in, as on the Mac (src/lyra.js; src/atlas-cue.js, src/atlas-in.js), on a line of the phone's own
const atlas = createAtlasIn({
  line: 'phone-atlas', kit: liveKit.visitKit,
  on: {
    audio(data) { if (!V.atlas) return; if (!V.atlas.first) { V.atlas.first = Date.now(); phase('speaking'); } V.last = Date.now(); sound(data); },
    said(text) { if (V.atlas) tell({ kind: 'said', text }); },
  },
});
function cueAtlas() {
  if (!V.out || V.atlas || V.atlasDone || V.unasked || V.said.length > 80 || !liveKit.joins(V.p) || !atlas.able()) return;
  const words = V.heard.trim(), gen = V.gen;
  if (!words || !cue(words)) return;
  flush(); V.said = '';
  bringAtlas({ words, question: '' }).then((note) => { if (note && gen === V.gen) deliver(`[${note}]`, note !== ATLAS_AWAY); });
}
async function bringAtlas({ words, question }) {
  const gen = V.gen;
  tell({ kind: 'turn' }); // what was said so far is Lyra's, on the phone's screen
  const visit = V.atlas = { at: Date.now(), first: 0, heard: '' };
  V.atlasDone = V.unheard = true;
  phase('working');
  const r = await atlas.ask({ name: user(), words, question, recent: V.recent, prefs: V.prefs, memory: V.memory });
  // until the phone has about played him: it is sent his voice faster than he speaks
  while (gen === V.gen && V.atlas === visit && r.spoke && Date.now() < V.playEnd + 400) await new Promise((res) => setTimeout(res, 150));
  if (gen !== V.gen) return '';
  const cut = V.atlas !== visit, away = !r.spoke && !cut;
  if (r.said) {
    if (!cut && V.heard.trim()) finishTurn(); // their question goes down before his answer
    V.recent = [...V.recent, `Atlas: ${r.said.slice(0, 600)}`].slice(-12);
    V.chat?.lines.push(`Atlas: ${r.said}`);
    liveKit.work.said('Atlas', r.said); V.log?.('atlas', r.said);
  }
  if (!cut) {
    tell({ kind: 'turn' });
    V.atlas = null; V.last = Date.now();
    if (away) V.unheard = false; // so she can be heard answering it
    phase(V.pending.size ? 'working' : 'listening');
  }
  return away ? ATLAS_AWAY : atlasSaid(user(), r.said, cut);
}
function cutAtlas() {
  tell({ kind: 'turn' });
  V.atlas = null; V.unheard = V.atlasDone = false;
  atlas.cut(); flush();
  phase('listening');
}
// what Claude finished while nobody was talking, and the tasks that finish while they are (as on the Mac)
function catchUp() {
  const gen = V.gen;
  if (!V.on || !V.ready || V.telling === gen) return;
  const text = liveKit.work.catchUp();
  if (!text) return;
  V.telling = gen;
  deliver(liveKit.caughtUpNote(text)).then((ok) => {
    if (V.telling === gen) V.telling = null;
    if (ok) { liveKit.work.caughtUp(); catchUp(); }
  });
}
// the other voice takes over, as on the Mac (src/lyra.js handOver). The phone plays what it already has, then hears them
async function handOver(to) {
  const gen = V.gen, was = V.p;
  if (!LIVE.includes(to) || to === was.id) return void deliver(`[You are ${was.name}, already on. Carry on.]`);
  for (let i = 0; i < 10 && gen === V.gen && !V.said; i++) await new Promise((r) => setTimeout(r, 200));
  // their last words are still arriving
  for (let i = 0; i < 15 && gen === V.gen && V.said; i++) await new Promise((r) => setTimeout(r, 200));
  if (gen !== V.gen || !V.on || V.p !== was) return;
  if (V.atlas) cutAtlas();
  finishTurn();
  atlas.close();
  if (V.id != null) bridge.lyraClose(V.id);
  Object.assign(V, { id: null, unheard: false, ready: false, handle: null, p: PERSONAS[to], minimal: false, everReady: false, failures: 0, carry: { over: liveKit.overNote(was, PERSONAS[to]) } });
  saved = null;
  V.log = transcript(to, 'phone', false);
  phase('connecting');
  await connect().catch((e) => { if (gen === V.gen) stop(e.message); });
}

// asked through src/phone-link.js (phone/index.js has already checked the stream is this phone's)
const mine = (client) => V.on && client && client === V.client;
export const voiceOps = {
  voice_start: ({ client, who, sid, codec }) => start({ client: String(client || ''), who: String(who || ''), sid: String(sid || '').slice(0, 40), codec }),
  voice_end({ client }) { if (mine(client)) stop(); return 'Ended'; },
  // muted on the phone: Gemini is told the speech has stopped, so it answers what it has
  voice_mute({ client, on }) {
    if (!mine(client)) return 'Not on';
    if (on && V.id != null && V.ready) bridge.lyraSend(V.id, { realtimeInput: { audioStreamEnd: true } });
    if (!on) V.last = Date.now();
    return on ? 'Muted' : 'Listening';
  },
};

export function initPhoneVoice() {
  if (!bridge.onPhoneVoiceAudio || !bridge.lyraConnect) return; // the browser preview, or Orbit not rebuilt yet
  bridge.onLyraMsg(onMessage);
  bridge.onLyraClosed(onClosed);
  bridge.onLyraMsg(atlas.onMessage);
  bridge.onLyraClosed(atlas.onClosed);
  liveKit.work.onTold(catchUp);
  // 16 kHz PCM from the phone's microphone, as base64 (phone/index.js checks it is this conversation's)
  bridge.onPhoneVoiceAudio((client, data) => {
    if (!mine(client) || !V.ready || V.id == null || typeof data !== 'string') return;
    if (V.pack) data = toB64(bytesOf(unpack(fromB64(data)))); // (V.pack: agreed at the start, for both ways)
    bridge.lyraSend(V.id, { realtimeInput: { audio: { data, mimeType: `audio/pcm;rate=${IN_RATE}` } } });
  });
  addEventListener('beforeunload', () => stop('Orbit on the Mac is restarting.'));
}
