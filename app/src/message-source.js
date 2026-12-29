// Where each of the user's messages was sent from: the paired phone or this Mac. Orbit sets it from the way the message
// arrived (src/phone-link.js for the phone, the panels for the Mac), never from its words. Pure and without imports, so
// tests/message-source.test.mjs can check it.
export const MAC = 'mac';
export const PHONE = 'phone';
export const UNKNOWN = 'unknown'; // a chat from before this was kept: under the phone's limits until a message says otherwise

// Whose limits a turn runs under.
// typed: the source of the user's own message that starts it; unset for a turn Orbit starts itself (a background
//   result, picking up after a restart)
// last: the source of the user's last real message in that conversation (null: none yet)
// cause: where the work an automatic message reports on was asked for
// An automatic turn gets the Mac's reach only if neither of those is anything but the Mac.
export function turnSource({ typed, last, cause } = {}) {
  if (typed) return typed === MAC ? MAC : PHONE;
  return [last, cause].some((s) => s && s !== MAC) ? PHONE : MAC;
}

// The source to go on with when a saved chat comes back: what was saved with it, else (saved before this was kept)
// unknown, unless it was in the middle of answering a message typed in the Mac's own panel.
export function savedSource(snap) {
  if (snap?.from !== undefined) return snap.from; // null: nothing was sent in it yet
  if (snap?.pending?.kind === 'user') return MAC;
  return snap?.chat?.length ? UNKNOWN : null;
}
