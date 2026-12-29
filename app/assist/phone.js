// Push notifications to the phone through ntfy (free). The topic is a long private name the user subscribes to in
// the ntfy app; it is kept in the keychain, because anyone who knows it can read the pushes.
const keychain = require('./keychain');

async function push(message, title = 'Orbit', urgent = false) {
  const topic = await keychain.get('ntfy.topic');
  if (!topic) return false;
  const r = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
    method: 'POST', body: String(message).slice(0, 3000),
    headers: { Title: String(title).replace(/[^\x20-\x7e]/g, '').slice(0, 100) || 'Orbit', Priority: urgent ? 'urgent' : 'default' },
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`ntfy refused the push (${r.status})`);
  return true;
}

module.exports = { push };
