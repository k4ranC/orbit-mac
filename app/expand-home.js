// "~/Projects" → the whole path
const os = require('os');
const path = require('path');

module.exports = (p) => (p && p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);
