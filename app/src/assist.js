// Orbit's own assistant tools (calendar, reminders, notes, habits, deadlines...), ported from Atlas. They run in the
// main process (assist/); this side passes Claude's calls on, and shows what the scheduler fires as toasts.
import { bridge } from './bridge.js';
import { registerTools, setSensitive, memoryBy, isPhoneRun, isOwnPhoneRun, isVoicePhoneRun, voiceBy } from './claude.js';

const MEMORY_WRITES = new Set(['remember', 'memory_log']); // the shared memory (assist/memory.js)
import { askConfirm, syncReplies, onReplyAnswer, syncStudy, onStudyAnswer } from './confirm.js';
import { phoneNotice } from './phone-link.js';
import { screens, refreshScreens } from './screens.js';
import { putCard } from './board.js';

// what an Allowed confirm card does for an assistant tool (app.js's confirm handler calls this first)
const HANDS = ['click', 'type_text', 'press_keys', 'scroll', 'open_url', 'do_steps'];
export async function confirmed(tool, args, toast, held) {
  if (HANDS.includes(tool)) { // the final step (it pays, sends, posts or deletes), now Allowed: done straight away
    // the main process first puts the app, its window and the focused field back in front (assist/hands.js restore)
    const r = await bridge.assistRun(tool, { ...(args || {}), look: false }, held || ''); // '' = nothing noted: reported, not typed blind
    const said = r.result?.text ?? r.result;
    toast(r.error ? `Not done: ${r.error}` : String(said).split(/\. |; | \(\d+ ms\)/)[0] + '.', 'Orbit', r.error ? 9000 : 3000);
    return true;
  }
  if (tool === 'wardrobe_delete') {
    const found = args?.id ? { ok: true, result: { id: args.id } } : await bridge.wardrobeGet(args?.item); // a live voice's job gives its words only
    const r = found.ok ? await bridge.wardrobeRemove(found.result.id) : found;
    toast(r.ok ? `${r.result.name} was deleted.` : `Not deleted: ${r.error}`, 'Wardrobe', r.ok ? 3000 : 7000);
    return true;
  }
  if (tool === 'delete_calendar_event') {
    const r = await bridge.assistCalendarDelete(args.events);
    const out = r.result;
    toast(!r.ok ? `Not deleted: ${r.error}` : out.problems ? `${out.deleted.length} deleted. ${out.problems.join('. ')}` : `Deleted ${out.deleted.join(', ')}`, 'Calendar', r.ok && !out.problems ? 4000 : 9000);
    return true;
  }
  if (tool !== 'send_email') return false;
  const r = await bridge.assistSendMail(args);
  toast(r.ok ? r.text : `Not ${args?.send_at ? 'scheduled' : 'sent'}: ${r.error}`, 'Mail', r.ok ? 4000 : 9000);
  return true;
}

export async function initAssist({ toast, openApp }) {
  if (!bridge.assistToolInfo) return; // the browser preview
  const info = await bridge.assistToolInfo();
  setSensitive(info.sensitive);
  registerTools(Object.fromEntries(info.names.filter((n) => !info.confirm.includes(n) && !info.renderer.includes(n)).map((name) => [name, async (args, runId) => {
    // the shared memory notes who added an entry: Claude, or the live voice whose job this is (never from the model's own args)
    const { by: _ignored, ...rest } = args || {};
    const r = await bridge.assistRun(name, MEMORY_WRITES.has(name) ? { ...rest, by: memoryBy(runId) } : rest);
    if (r.error) throw new Error(r.error);
    return r.result;
  }])));
  // sending: the draft is checked, then shown with Send / Don't allow; only Send sends it (app.js → assistSendMail)
  registerTools({
    send_email: async (args, runId) => {
      const r = await bridge.assistMailDraft(args || {});
      if (!r.ok) throw new Error(r.error);
      // always waits for Send or Schedule on its card, Lyra's jobs from the phone included (the card shows there too)
      const onPhone = isVoicePhoneRun(runId);
      if (!askConfirm({ agent: null, by: onPhone ? voiceBy(runId) : undefined, tool: 'send_email', args: r.draft, phone: isPhoneRun(runId) })) throw new Error('Too many things are already waiting for the user\'s OK in Orbit');
      const where = onPhone ? 'on their phone' : 'on screen in Orbit';
      if (r.draft.send_at) return `Not scheduled yet: the draft and its send time (${r.draft.send_when}) are ${where} waiting for the user to press Schedule. Say it is waiting for their OK; never say it is scheduled or sent.`;
      return `Not sent: the draft is ${where} waiting for the user to press Send (they can edit it first). Say it is waiting for their OK; never say it was sent.`;
    },
  });
  // deleting calendar events: they are looked up now and shown on a card, and go only when Allow is pressed
  registerTools({
    delete_calendar_event: async (args, runId) => {
      const r = await bridge.assistCalendarFind(args || {});
      if (!r.ok) throw new Error(r.error);
      const { events, problems, text } = r.result;
      if (!events.length) return problems.length ? `Nothing was deleted: ${problems.join('. ')}` : 'Nothing matched that title on that day.';
      const by = { lyra: 'Lyra', atlas: 'Atlas' }[memoryBy(runId)];
      if (!askConfirm({ agent: null, by, tool: 'delete_calendar_event', args: { events, text }, phone: isPhoneRun(runId) })) throw new Error('Too many things are already waiting for the user\'s OK in Orbit');
      return `Not deleted yet: the user is being shown ${events.length === 1 ? 'the event' : `the ${events.length} events`} with Allow / Don't allow ${isPhoneRun(runId) ? 'on their phone' : 'on screen'}, and nothing goes unless they press Allow. Don't call this again; say it is waiting for their OK.${problems.length ? ` Left out: ${problems.join('. ')}` : ''}`;
    },
  });
  // deleting from the wardrobe: the item is found now, and goes only when Allow is pressed (confirmed, above)
  registerTools({
    wardrobe_delete: async (args, runId) => {
      const r = await bridge.wardrobeGet(args?.item);
      if (!r.ok) throw new Error(r.error);
      // from the phone chat it goes at once: the item and photo are kept (wardrobe-store.js)
      if (isOwnPhoneRun(runId)) {
        const gone = await bridge.wardrobeRemove(r.result.id);
        if (!gone.ok) throw new Error(gone.error);
        return `Deleted ${gone.result.name}. A copy is kept on the Mac.`;
      }
      if (!askConfirm({ agent: null, tool: 'wardrobe_delete', args: { id: r.result.id, name: r.result.name }, phone: isPhoneRun(runId) })) throw new Error('Too many things are already waiting for the user\'s OK in Orbit');
      return `Not deleted yet: Orbit is asking the user about ${r.result.name}, and it goes only if they press Allow. Say it is waiting for their OK on screen.`;
    },
  });
  // clicking and typing in other apps: only the final, irreversible step (it pays, orders, sends, posts, deletes,
  // books or moves money) waits for Allow on screen; everything else is done at once
  const waiting = (runId) => `Orbit is showing it to the user with Allow / Don't allow, and it happens only if they press Allow (Orbit then brings the app and the field back to the front first). Don't repeat it; say it is waiting for their OK ${isPhoneRun(runId) ? 'on their phone' : 'on screen'}.`;
  const ask = async (name, args, runId) => {
    const focus = await bridge.assistHold(name); // before the prompt can take the focus
    if (focus.error) throw new Error(focus.error);
    if (!askConfirm({ agent: null, by: isPhoneRun(runId) ? voiceBy(runId) : undefined, tool: name, args, held: focus.id, phone: isPhoneRun(runId) })) throw new Error('Too many things are already waiting for the user\'s OK in Orbit');
  };
  registerTools(Object.fromEntries(HANDS.filter((n) => info.names.includes(n)).map((name) => [name, async (args, runId) => {
    args = args || {};
    const risky = await bridge.assistRisky(name, args);
    if (risky && name === 'do_steps') {
      // the steps before the final one are done now; that one waits for Allow; the ones after it are not done
      const { index, tool, args: step } = risky;
      let before = '';
      if (index > 0) {
        const r = await bridge.assistRun('do_steps', { ...args, steps: args.steps.slice(0, index), look: false });
        if (r.error) throw new Error(`Step ${index} failed: ${r.error}`);
        before = `Did steps 1–${index} (${String(r.result?.text ?? r.result).replace(/\s*\(\d+ ms\)\.?$/, '')}). `;
      }
      const { do: _do, action: _a, ...one } = step;
      await ask(tool, one, runId);
      const rest = args.steps.length - index - 1;
      return `${before}Not done yet: step ${index + 1} (${step.what || tool}) is the final step, so ${waiting(runId)}${rest ? ` The ${rest} step${rest === 1 ? '' : 's'} after it ${rest === 1 ? 'was' : 'were'} not done.` : ''}`;
    }
    if (risky) {
      await ask(name, args, runId);
      return `Not done yet: this is the final step (it would pay, send, post or delete something), so ${waiting(runId)}`;
    }
    const r = await bridge.assistRun(name, args);
    if (r.error) throw new Error(r.error);
    return r.result;
  }])));

  // reminders, timers, nudges and alarms (sent only to the screen Orbit is in use on)
  // Atlas speaks for these (assist/secretary.js), so they carry his name and colour (or whoever Settings picks)
  const alarms = new Map(); // alarm id -> its toast
  // a scheduled email that was missed: ask, on a card like any other email (here and on the phone)
  const askMissed = (m) => { if (askConfirm({ agent: null, tool: 'send_email', args: m, phone: true })) bridge.assistOutboxAsked?.(m.replaces); };
  bridge.assistOutboxUnasked?.().then((r) => r?.ok && r.result.forEach(askMissed), () => {});
  // drafted replies to mail (assist/replies.js): their cards follow what is waiting there. Only a card's button answers one
  const replies = async () => { const r = await bridge.assistReplies?.(); if (r?.ok) syncReplies(r.result); };
  onReplyAnswer(async (card, what, words) => {
    try {
      const r = await bridge.assistReplyAnswer(what, card, words), text = r.ok ? r.text : r.error;
      phoneNotice(text, 'Mail');
      toast(text, 'Mail', r.ok ? 4000 : 9000);
    } finally { replies().catch(() => {}); }
  });
  // notes of study chats (assist/study-notes.js): logged only from their card
  const study = async () => { const r = await bridge.assistStudy?.(); if (r?.ok) syncStudy(r.result); };
  onStudyAnswer(async (id, yes) => {
    try {
      const r = await bridge.assistStudyAnswer(id, yes), text = r.ok ? r.result : `Not logged: ${r.error}`;
      phoneNotice(text, 'Revision');
      toast(text, 'Revision', r.ok ? 4000 : 9000);
    } finally { study().catch(() => {}); }
  });
  refreshScreens().then(() => { if (screens.home) return Promise.all([replies(), study()]); }).catch(() => {}); // those still waiting from before a restart
  bridge.onAssistNotice((p) => {
    if (p.replies) replies().catch(() => {});
    if (p.kind === 'study') study().catch(() => {});
    if (p.kind === 'alarm-off') { alarms.get(p.id)?._dismiss?.(); alarms.delete(p.id); return; }
    const by = p.by === 'Orbit' ? '' : p.by || 'Atlas';
    const title = (t) => (by ? `${by} · ${t}` : t);
    if (p.kind === 'mail') { if (p.missed) askMissed(p.missed); return toast(p.text, title(p.title || 'Mail'), 30000); }
    if (p.kind === 'alarm') {
      const el = toast(`${p.text} — click to stop the alarm.`, `⏰ ${title('Alarm')}`, 15 * 60e3, () => bridge.assistStopAlarm());
      if (el) { el.classList.add('alarm'); el.onmouseleave = null; alarms.set(p.id, el); }
      return;
    }
    if (p.kind === 'card') { // the morning brief
      putCard(p.card);
      // one that was due while Orbit was closed fires right after it starts: that must not add a window
      const starting = performance.now() < 120000;
      if (!starting) openApp?.('board', { reuse: true });
      return toast(p.text, title(p.title || 'Morning brief'), starting ? 20000 : 6000, starting ? () => openApp?.('board', { reuse: true }) : undefined);
    }
    if (p.kind === 'habit') return toast(`${p.text} Click if it's done.`, title(p.title || 'Habit'), 20000, () => bridge.assistHabit(p.habit, true).then((t) => toast(String(t), title('Habit'), 2500)));
    toast(p.text, title(p.title || 'Reminder'), p.kind === 'reminder' ? 30000 : 8000);
  });

  // "the user is around today", for habits asked when you wake
  let last = 0;
  const seen = () => { if (Date.now() - last > 600e3) { last = Date.now(); bridge.assistActive(); } };
  addEventListener('pointerdown', seen, true);
  addEventListener('keydown', seen, true);
}
