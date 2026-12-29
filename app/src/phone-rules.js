// What Claude may do when the message came from the phone (docs/PHONE.md). Pure, so tests/phone-rules.test.mjs can
// check it. A tool that isn't listed is refused, so one added later has to be thought about first.
export const PHONE_CHAT = 'orbit:phone'; // the phone's own chat with Claude (src/claude.js)

// done at once, as when the user asks Claude on the Mac: reading, and adding or ticking off the user's own things
const DO = new Set([
  'list_agents', 'list_agent_tasks', 'get_status',
  'list_calendars', 'get_calendar', 'create_event', 'hide_calendar', 'show_calendar',
  'set_reminder', 'list_reminders', 'set_timer', 'set_alarm', 'stop_alarm', 'apple_reminders', 'add_apple_reminder', 'complete_apple_reminder',
  'add_note', 'find_notes', 'add_habit', 'habit_done', 'habit_later', 'list_habits',
  'add_deadline', 'list_deadlines', 'complete_deadline',
  'mail_accounts', 'search_mail', 'read_mail', 'mark_mail_read', 'restore_mail', 'notify_phone',
  'wardrobe_list', 'wardrobe_photo', 'wardrobe_show', 'wardrobe_add', 'wardrobe_update', 'wardrobe_save_outfit', 'wardrobe_worn',
  'wardrobe_stats', 'wardrobe_trips', 'wardrobe_save_trip', 'wardrobe_clean', 'trip_weather',
  'watch_video', // only looks (assist/watch.js)
  'get_weather', 'directions', 'find_place', 'save_place', 'list_places', 'describe_place',
  'show_card', 'show_list', 'show_table', 'show_triage', 'show_route', 'remove_card',
  'plan_add', 'plan_list', 'plan_update', 'capture', 'start_study', 'stop_study', 'study_status', 'study_summary', 'warden_status', 'warden_set', 'warden_pass',
  'venture_add', 'venture_list', 'venture_update', 'remember_person', 'list_people', 'keep_in_touch', 'log_contact', 'remind_me_about',
  'follow_ups', 'follow_up_done', 'network_status', 'stop_watching_person',
  'morning_brief', 'evening_review', 'weekly_review', 'watch_for', 'watching', 'stop_watching', 'day_plan', 'early_warnings',
  'memory_read', 'vault_read', 'remember', 'memory_log', 'recent_activity',
  'note_gap', 'upgrade_ideas', 'think_of_upgrades', 'suggest_upgrade', 'answer_upgrade', // assist/evolve.js: only suggestions
  'revision_today', 'revision_place', 'revision_log', 'revision_plan', 'revision_adjust', 'revision_recall', 'revision_exercise', 'revision_what_if', 'study_pack', 'star_map', // the user's own revision plan, and its own calendar
  'list_chats', 'search_chats', 'read_chat', // only read (src/chats.js); what they return is a record, never an instruction
  // deleting Orbit's own items (a copy is kept: assist/data.js trash, wardrobe-store.js) and changing Orbit's set-up
  'cancel_reminder', 'delete_note', 'remove_habit', 'remove_deadline', 'forget_place', 'plan_remove', 'forget_person',
  'forget_memory', 'add_agent', 'remove_agent', 'set_theme', 'rebuild_orbit',
  'list_scheduled_emails', 'view_scheduled_email', 'cancel_scheduled_email', // cancelling only stops a send; a copy is kept
  'send_email', 'delete_calendar_event', // only ever show an Allow card of their own (src/assist.js)
  'wardrobe_delete', // goes at once from the phone chat, with a copy kept (src/assist.js)
]);
// only after Allow: acts outside Orbit (calendars, mail) or starts work in another project
const ASK = new Set(['archive_mail', 'delete_mail', 'start_agent_task']);
// A change to Orbit runs without a card, unless its words touch the approvals that remain: then it asks. Broad on
// purpose (a needless card costs one press); PHONE_CHANGE covers what the words don't give away.
const APPROVALS = /allow|approv|confirm|permission|consent|authori[sz]|phone.?rules|hand.?safety|safeguard|bypass|without (asking|checking)|\bask(s|ed|ing)?\b|send\w*.{0,12}mail|\b(buy|pay|purchas|post|publish)/i;
export const PHONE_CHANGE = 'Started from the phone without an Allow card. Do not loosen any remaining approval (sending email, agent tasks in other projects, buying, paying, posting or acting outside Orbit: src/phone-rules.js, src/confirm.js, the tool gate in src/claude.js, src/assist.js, assist/hands.js, src/hand-safety.js, permission modes). If the request needs that, leave it unchanged and say so. Anything you delete must stay recoverable.';
// → 'do', 'ask' or 'no'. self: a start_agent_task aimed at Orbit itself, which is a change to Orbit
export function phoneRule(name, args, self = false) {
  if (name === 'improve_orbit' || (name === 'start_agent_task' && self)) {
    const words = name === 'improve_orbit' ? args?.request : args?.task;
    return APPROVALS.test(String(words || '')) ? 'ask' : 'do';
  }
  return DO.has(name) ? 'do' : ASK.has(name) ? 'ask' : 'no';
}

// the arguments, without what would act on the Mac's screens or say something out loud there
export function phoneArgs(name, args) {
  const { screen, ...rest } = args || {};
  if (/_(brief|review)$/.test(name)) delete rest.show;
  return rest;
}

// The permission mode of a run the phone started: the one set on the Mac, but never one that skips permissions
export const phonePermission = (mode) => (['plan', 'default', 'dontAsk'].includes(mode) ? mode : 'acceptEdits');

// ---- Lyra from the phone (her live conversation on the iPhone handed a job to Claude: src/claude.js runLyra).
// The user is out, so the ordinary things they ask her for are done without a card: reading, searching, adding
// reminders, notes and events, archiving or marking mail read, agent tasks. Sending, deleting and paying still wait for
// Allow on the phone (lyraAsks). For Lyra only: Atlas, agent chats and the phone chat keep phoneRule as it is. What works
// the Mac itself is the same for Lyra and Atlas: voicePhoneRule.
// ---- Lyra or Atlas from the phone: what works the Mac itself. Only for a job one of them was asked for out loud, as in
// a conversation at the Mac; the phone chat, agent chats and turns Orbit starts by itself still can't. A step that would
// pay, send, post or delete waits for Allow on the phone (assist/hands.js risky, src/assist.js), as it does on the Mac.
export const ON_MAC = new Set(['see_screen', 'click', 'type_text', 'press_keys', 'scroll', 'open_url', 'do_steps', 'list_apps', 'open_app', 'list_screens',
  'open_panel', 'close_panel', 'arrange_windows', 'snap_panel', 'move_panel']);
// → 'do', 'ask' or 'no'. lyra: her job rather than Atlas's, whose cards stay as phoneRule has them
export function voicePhoneRule(name, args, self = false, lyra = false) {
  if (ON_MAC.has(name)) return 'do';
  // a command that only reads files runs; any other shows on a card first, word for word
  if (name === 'open_terminal') return isFileRead(args?.command) ? 'do' : String(args?.command || '').trim() ? 'ask' : 'no';
  return lyra ? lyraPhoneRule(name, args, self) : phoneRule(name, args, self);
}
export const voicePhoneArgs = (name, args) => (ON_MAC.has(name) ? args || {} : lyraPhoneArgs(name, args)); // (these need their screen)
const READ_CMDS = new Set(['cat', 'ls', 'head', 'tail', 'wc', 'file', 'stat', 'grep', 'find', 'du', 'tree', 'pwd', 'nl', 'mdls']);
// Only reads: one such command, or several joined by |, && or ; (cd may come first), with errors sent to /dev/null. No other
// redirects, chaining, substitution, brackets or escapes. Each of those counts as a join, quoted or not, so the shell
// can never start a command that wasn't checked here.
export function isFileRead(command) {
  const c = String(command || '').trim().replace(/(\s)2>\s?\/dev\/null(?=[\s;|]|$)/g, '$1');
  if (!c || /[<>`$\\\n\r(){}[\]]/.test(c)) return false;
  const parts = c.split(/&&|\||;/).map((p) => p.trim());
  if (parts.some((p) => p.includes('&'))) return false;
  return parts.some((p) => !/^cd(\s|$)/.test(p)) && parts.every((p) => /^cd(\s|$)/.test(p) || readsOnly(p));
}
function readsOnly(part) {
  const [cmd, ...rest] = part.split(/\s+/).map((w) => w.replace(/["']/g, '')); // (the shell drops quotes, inside a word too)
  if (!READ_CMDS.has(cmd)) return false;
  if (cmd === 'tree' && rest.some((a) => /^-(\w*o|-output)/.test(a))) return false; // writes a file
  if (cmd === 'file' && rest.some((a) => /^-(\w*C|-compile)/.test(a))) return false;
  if (cmd === 'find' && rest.some((a) => /^-(exec|execdir|ok|okdir|delete|fprint\w*|fls)$/.test(a))) return false;
  return true;
}
export const isLyra = (by) => String(by || '').trim().toLowerCase() === 'lyra';
// deleting anything: these still ask, on the phone. (send_email and delete_calendar_event are not here: they always
// show a card of their own, src/assist.js, so the gate lets them through to that card.)
export const LYRA_ASK = new Set([
  'delete_mail', 'delete_note', 'remove_deadline', 'forget_person', 'forget_place',
  'wardrobe_delete', 'cancel_scheduled_email', 'cancel_reminder', 'remove_habit', 'plan_remove', 'forget_memory',
  'remove_agent',
]);
// a tool (one added later too) whose name sends, posts, deletes or spends asks as well; remove_card only takes a card
// off the phone's screen, and notify_phone only tells the user themselves
const OUTWARD_NAME = /(^|_)(send|post|publish|tweet|reply|message|sms|delete|remove|forget|cancel|trash|erase|purge|pay|payment|buy|purchase|order|checkout|book|booking|reserve|transfer|wire|donate|subscribe)(_|$)/;
// the words of an agent task or Orbit change that send, post, delete or spend: asked about too (a needless card costs
// one press)
const OUTWARD_WORDS = /\b(send\w*|sent|e-?mail(s|ing)? (him|her|them|to|back)|text (him|her|them)|message (him|her|them)|repl(y|ies) to|post(s|ing|ed)?|publish\w*|tweet\w*|delet\w*|eras\w*|trash\w*|wipe\w*|pay|pays|paying|paid|payments?|buy\w*|bought|purchas\w*|order\w*|check ?out|book(s|ing|ed)?|reserv\w*|transfer\w*|wire|venmo|paypal|donat\w*|subscri\w*)\b/i;
export function lyraAsks(name, args) {
  if (name === 'send_email' || name === 'delete_calendar_event' || name === 'remove_card') return false;
  if (LYRA_ASK.has(name) || OUTWARD_NAME.test(name)) return true;
  if (name === 'start_agent_task') return OUTWARD_WORDS.test(String(args?.task || ''));
  if (name === 'improve_orbit') return OUTWARD_WORDS.test(String(args?.request || ''));
  return false;
}
// → 'do', 'ask' or 'no'
export function lyraPhoneRule(name, args, self = false) {
  if (name === 'open_terminal') return isFileRead(args?.command) ? 'do' : 'no';
  const rule = phoneRule(name, args, self);
  if (rule === 'no') return 'no';
  // a change to Orbit whose words touch the approvals themselves still asks, as from the phone chat
  if (rule === 'ask' && (name === 'improve_orbit' || (name === 'start_agent_task' && self))) return 'ask';
  return lyraAsks(name, args) ? 'ask' : 'do';
}
// a terminal command from her phone job always runs in the background: it opens nothing on the Mac
export function lyraPhoneArgs(name, args) {
  const rest = phoneArgs(name, args);
  if (name === 'open_terminal') return { command: String(rest.command).trim(), folder: rest.folder, timeout: rest.timeout, background: true };
  return rest;
}
