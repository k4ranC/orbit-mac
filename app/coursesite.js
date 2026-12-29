// The browser for one university's course site isn't part of this copy of Orbit. This stands in for it, so main.js can
// ask the same questions: no folder is its agent's, and none of its tools exist.
const os = require('os');
const path = require('path');

const no = { ok: false, error: 'This is not part of this copy of Orbit' };
module.exports = {
  init() {}, setup: () => no, tool: async () => ({ error: no.error }), owns: (name) => /^coursesite_/.test(String(name || '')),
  isFolder: () => false, runSettings: () => ({}), desktopAccess() {}, TOOL_NAMES: [], FOLDER: path.join(os.homedir(), '.orbit-no-course-site'),
};
