const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('orbit', {
  hide: () => ipcRenderer.send('orbit:hide'),
  quit: () => ipcRenderer.send('orbit:quit'),
  onHideRequest: (cb) => ipcRenderer.on('orbit:hide-request', () => cb()),
  onShown: (cb) => ipcRenderer.on('orbit:shown', () => cb()),
  onStepBack: (cb) => ipcRenderer.on('orbit:step-back', () => cb()),
  getConfig: () => ipcRenderer.invoke('orbit:get-config'),
  setConfig: (patch) => ipcRenderer.invoke('orbit:set-config', patch),
  getAutohide: () => ipcRenderer.invoke('mac:get-autohide'),
  setAutohide: (on) => ipcRenderer.invoke('mac:set-autohide', on),
  listApps: () => ipcRenderer.invoke('apps:list'),
  launchApp: (p, opts) => ipcRenderer.invoke('apps:launch', p, opts),
  onAppsChanged: (cb) => ipcRenderer.on('apps:changed', () => cb()),
  onOpenApp: (cb) => ipcRenderer.on('orbit:open-app', (_e, id) => cb(id)),
  onFocusClaude: (cb) => ipcRenderer.on('orbit:focus-claude', () => cb()),
  onAction: (cb) => ipcRenderer.on('orbit:action', (_e, name) => cb(name)),
  onPower: (cb) => ipcRenderer.on('orbit:power', (_e, onBattery) => cb(onBattery)),
  showInFinder: (p) => ipcRenderer.send('orbit:show-in-finder', p),
  pathForFile: (file) => webUtils.getPathForFile(file),
  pickImage: () => ipcRenderer.invoke('orbit:pick-image'),
  openExternal: (url) => ipcRenderer.send('orbit:open-external', url),
  openPath: (p) => ipcRenderer.send('orbit:open-path', p),
  // files attached to the Claude panel: copied into Orbit's data folder
  attachAdd: (input) => ipcRenderer.invoke('attach:add', input),
  attachRemove: (id) => ipcRenderer.send('attach:remove', id),

  termCreate: (opts) => ipcRenderer.invoke('term:create', opts),
  termWrite: (id, data) => ipcRenderer.send('term:write', id, data),
  termResize: (id, cols, rows) => ipcRenderer.send('term:resize', id, cols, rows),
  termKill: (id) => ipcRenderer.send('term:kill', id),
  onTermData: (cb) => ipcRenderer.on('term:data', (_e, id, d) => cb(id, d)),
  onTermExit: (cb) => ipcRenderer.on('term:exit', (_e, id, code) => cb(id, code)),

  commandRun: (id, opts) => ipcRenderer.invoke('command:run', id, opts), // no panel; resolves with the output
  commandStop: (id) => ipcRenderer.send('command:stop', id),
  termCwd: (id) => ipcRenderer.invoke('term:cwd', id),
  // the session: what is open here, saved as it changes and read back at the next start
  sessionLoad: () => { ipcRenderer.send('term:reset'); return ipcRenderer.invoke('session:load'); },
  sessionSave: (snap) => ipcRenderer.send('session:save', snap),
  sessionRestored: () => ipcRenderer.send('session:restored'),
  onSessionScreen: (cb) => ipcRenderer.on('session:screen', (_e, key, panels) => cb(key, panels)),
  onSessionRelease: (cb) => ipcRenderer.on('session:release', (_e, key, channel) => ipcRenderer.send(channel, cb(key))),

  claudeStart: (opts) => ipcRenderer.invoke('claude:start', opts),
  localStatus: () => ipcRenderer.invoke('local:status'),
  localAsk: (a) => ipcRenderer.invoke('local:ask', a),
  localPick: (a) => ipcRenderer.invoke('local:pick', a),
  booted: () => ipcRenderer.send('orbit:booted'),
  reload: () => ipcRenderer.send('orbit:reload'),
  // the on-disk copy of the task list (session-store.js)
  loadTasks: () => ipcRenderer.sendSync('tasks:load'),
  saveTasks: (tasks, dismissed) => ipcRenderer.send('tasks:save', tasks, dismissed),
  rebuild: (accepted) => ipcRenderer.send('orbit:rebuild', !!accepted), // accepted: the user was warned about running work and went ahead
  requestRebuild: () => ipcRenderer.invoke('orbit:rebuild-request'), // Claude was asked to rebuild: waits for tasks; resolves to what to say
  selfChanged: (rebuild) => ipcRenderer.invoke('orbit:self-changed', rebuild), // resolves to: automatic restart is on
  rebuildFailure: () => ipcRenderer.invoke('orbit:rebuild-failure'),
  rebuildRepair: () => ipcRenderer.invoke('orbit:rebuild-repair'), // a failed rebuild waiting for its automatic fix
  repairStarted: (id, taskId) => ipcRenderer.invoke('orbit:repair-started', id, taskId),
  repairDone: (id, cancelled) => ipcRenderer.invoke('orbit:repair-done', id, cancelled),
  onRebuildNotice: (cb) => ipcRenderer.on('orbit:rebuild-notice', (_e, kind, text) => cb(kind, text)),
  onConfigChanged: (cb) => ipcRenderer.on('orbit:config-changed', () => cb()),
  selfInfo: () => ipcRenderer.invoke('orbit:self-info'),
  git: (op, arg) => ipcRenderer.invoke('orbit:git', op, arg),
  onPushNotice: (cb) => ipcRenderer.on('orbit:push-notice', (_e, text) => cb(text)),
  pushNotice: () => ipcRenderer.invoke('orbit:push-notice'),
  onUiFallback: (cb) => ipcRenderer.on('orbit:ui-fallback', () => cb()),
  // Orbit is about to reload or quit: save unfinished work, then say so
  onPrepareRestart: (cb) => ipcRenderer.on('orbit:prepare-restart', () => { try { cb(); } finally { ipcRenderer.send('orbit:restart-ready'); } }),
  claudeStop: (id) => ipcRenderer.send('claude:stop', id),
  onClaudeEvent: (cb) => ipcRenderer.on('claude:event', (_e, id, msg) => cb(id, msg)),
  onOrbitTool: (cb) => ipcRenderer.on('orbit:tool', (_e, reqId, name, args, runId) => cb(reqId, name, args, runId)),
  orbitToolResult: (reqId, out) => ipcRenderer.send('orbit:tool-result', reqId, out),
  usage: (days) => ipcRenderer.invoke('usage:read', days),
  planLimits: (command, force) => ipcRenderer.invoke('usage:limits', command, force),
  spend: (command) => ipcRenderer.invoke('usage:spend', command),
  onUsageChanged: (cb) => { const f = () => cb(); ipcRenderer.on('usage:changed', f); return () => ipcRenderer.removeListener('usage:changed', f); },
  // CourseSite sweeps: make the agent's folder and CLAUDE.md; read the newest report written since a time
  coursesiteSetup: () => ipcRenderer.invoke('coursesite:setup'),
  coursesiteReport: (since) => ipcRenderer.invoke('coursesite:report', since),
  claudeSessions: (limit) => ipcRenderer.invoke('claude:sessions', limit),
  claudeSessionMessages: (id) => ipcRenderer.invoke('claude:session-messages', id),
  // every chat on the Mac, live voice transcripts included (chat-history.js; used by src/chats.js)
  chatsList: (limit) => ipcRenderer.invoke('chats:list', limit),
  chatsRead: (id) => ipcRenderer.invoke('chats:read', id),
  chatsSearch: (query, folders) => ipcRenderer.invoke('chats:search', query, folders),
  chatsVoiceAdd: (id, line) => ipcRenderer.send('chats:voice-add', id, line), // { talk, where, who, text }

  // Orbit's own assistant tools (ported from Atlas). Credentials go to the keychain; only "is it set" comes back.
  assistToolInfo: () => ipcRenderer.invoke('assist:tool-info'),
  assistRun: (name, args, held) => ipcRenderer.invoke('assist:run', name, args, held),
  assistHold: (name) => ipcRenderer.invoke('assist:hold', name), // notes the keyboard focus before an Allow prompt
  assistPrefs: (patch) => ipcRenderer.invoke('assist:prefs', patch),
  assistSecrets: () => ipcRenderer.invoke('assist:secrets'),
  assistSetSecret: (key, value) => ipcRenderer.invoke('assist:set-secret', key, value),
  assistGoogleClientFile: () => ipcRenderer.invoke('assist:google-client-file'), // only whether it exists
  assistGoogleImportClient: () => ipcRenderer.invoke('assist:google-import-client'),
  assistGoogleSignIn: () => ipcRenderer.invoke('assist:google-sign-in'),
  assistGoogleSignOut: () => ipcRenderer.invoke('assist:google-sign-out'),
  assistTest: (what) => ipcRenderer.invoke('assist:test', what),
  assistStopAlarm: () => ipcRenderer.invoke('assist:stop-alarm'),
  assistMailDraft: (d) => ipcRenderer.invoke('assist:mail-draft', d),
  assistCalendarFind: (args) => ipcRenderer.invoke('assist:calendar-find', args),
  assistCalendarDelete: (events) => ipcRenderer.invoke('assist:calendar-delete', events), // only from a confirm card's Allow button
  assistSendMail: (d) => ipcRenderer.invoke('assist:send-mail', d), // only from a confirm card's Allow button
  // scheduled emails (assist/outbox.js): the list, cancelling one, and missed ones still to be asked about
  assistOutbox: () => ipcRenderer.invoke('assist:outbox'),
  assistOutboxCancel: (id) => ipcRenderer.invoke('assist:outbox-cancel', id),
  assistOutboxUnasked: () => ipcRenderer.invoke('assist:outbox-unasked'),
  assistOutboxAsked: (id) => ipcRenderer.invoke('assist:outbox-asked', id),
  // drafted replies to mail for you@example.com (assist/replies.js): those waiting, a card's answer, and the recent ones for Settings
  assistReplies: () => ipcRenderer.invoke('assist:replies'),
  assistReplyAnswer: (what, card, words) => ipcRenderer.invoke('assist:reply-answer', what, card, words), // only from a card's own buttons
  assistRepliesStatus: () => ipcRenderer.invoke('assist:replies-status'),
  assistStudy: () => ipcRenderer.invoke('assist:study'), // study chat notes waiting to be logged
  assistStudyAnswer: (id, yes) => ipcRenderer.invoke('assist:study-answer', id, yes), // only from a card's own buttons
  assistHabit: (name, done) => ipcRenderer.invoke('assist:habit', name, done),
  assistActive: () => ipcRenderer.send('assist:active'),
  reportWork: (w) => ipcRenderer.send('orbit:work', w), // what is still running here, so Orbit never restarts under it
  assistRisky: (name, args) => ipcRenderer.invoke('assist:risky', name, args), // a click or keypress that sends, buys or deletes
  onAssistNotice: (cb) => ipcRenderer.on('assist:notice', (_e, p) => cb(p)),
  // Atlas's voice (assist/secretary.js): the Mac's voices, a sample for Settings, and an announcement he words and says
  assistVoices: () => ipcRenderer.invoke('assist:voices'),
  assistSaySample: (who, voice) => ipcRenderer.invoke('assist:say-sample', who, voice),
  assistAnnounce: (a) => ipcRenderer.invoke('assist:announce', a),
  // the shared memory Claude, Lyra and Atlas read and add to (assist/memory.js): the Memory view and the live voice
  memoryAll: () => ipcRenderer.invoke('memory:all'),
  memoryContext: (user) => ipcRenderer.invoke('memory:context', user),
  memoryAdd: (section, text, by) => ipcRenderer.invoke('memory:add', section, text, by),
  memoryEdit: (id, text) => ipcRenderer.invoke('memory:edit', id, text),
  memoryRemove: (id) => ipcRenderer.invoke('memory:remove', id),

  // Lyra (live voice, Gemini Live). The API key and the WebSocket stay in the main process (assist/lyra.js):
  // this side only sends the setup (without the key) and the audio, and gets Gemini's messages back.
  // line: 'solo' for a conversation, 'lyra' or 'atlas' for the Huddle's two sessions (open at the same time)
  lyraConnect: (setup, line) => ipcRenderer.invoke('lyra:connect', setup, line),
  lyraCut: () => ipcRenderer.send('lyra:cut'), // the Huddle's cut in, from any screen (⌃⌥K does the same)
  onLyraCut: (cb) => ipcRenderer.on('lyra:cut', () => cb()),
  lyraSend: (id, msg) => ipcRenderer.send('lyra:send', id, msg),
  lyraClose: (id) => ipcRenderer.send('lyra:close', id),
  onLyraMsg: (cb) => ipcRenderer.on('lyra:msg', (_e, id, msg) => cb(id, msg)),
  onLyraClosed: (cb) => ipcRenderer.on('lyra:closed', (_e, id, code, reason) => cb(id, code, reason)),
  lyraState: (s) => ipcRenderer.send('lyra:state', s),
  lyraGetState: () => ipcRenderer.invoke('lyra:get-state'),
  onLyraState: (cb) => ipcRenderer.on('lyra:state', (_e, s) => cb(s)),
  lyraToggle: (mode) => ipcRenderer.send('lyra:toggle', mode), // 'toggle' or 'end'
  onLyraToggle: (cb) => ipcRenderer.on('lyra:toggle', (_e, mode) => cb(mode)),
  lyraTool: (name, args) => ipcRenderer.invoke('lyra:tool', name, args), // open apps, panels and cards, as Claude does
  lyraCancelTimer: (which) => ipcRenderer.invoke('lyra:cancel-timer', which),
  lyraUsage: () =>ipcRenderer.invoke('lyra:usage'),
  geminiStatus: () => ipcRenderer.invoke('gemini:status'), // the paid key: in use or not, estimated spend (never the key)
  lyraMic: () => ipcRenderer.invoke('lyra:mic'),
  lyraInstructions: (folder) => ipcRenderer.invoke('lyra:instructions', folder), // an agent folder's CLAUDE.md

  // hand controls (src/hands.js): macOS's camera permission, who has the camera, ⌃⌥H, and whether Orbit is in front.
  // The picture itself stays in that window.
  handsNow: () => ipcRenderer.invoke('hands:now'),
  handsCamera: () => ipcRenderer.invoke('hands:camera'),
  privacySettings: (page) => ipcRenderer.send('welcome:privacy', page),
  handsCameraSettings: () => ipcRenderer.send('hands:camera-settings'),
  handsState: (on) => ipcRenderer.send('hands:state', !!on),
  // over other apps (remote/index.js): whether they work there, and one gesture by name
  handsAway: (s) => ipcRenderer.send('hands:away', s),
  handsAct: (g) => ipcRenderer.send('hands:act', g),
  onHandsTrouble: (cb) => ipcRenderer.on('hands:trouble', (_e, text) => cb(text)),
  onHandsState: (cb) => ipcRenderer.on('hands:state', (_e, s) => cb(s)),
  handsToggle: (mode) => ipcRenderer.send('hands:toggle', mode),
  // Freeze (freeze.js) and the flight recorder (flight.js)
  freezeState: () => ipcRenderer.invoke('freeze:state'),
  freezeSet: (on) => ipcRenderer.send('freeze:set', !!on),
  onFreeze: (cb) => ipcRenderer.on('freeze:state', (_e, s) => cb(s)),
  flightRead: (day) => ipcRenderer.invoke('flight:read', day),
  flightStep: (s) => ipcRenderer.send('flight:step', s),
  evolveOpened: (panel) => ipcRenderer.send('evolve:opened', panel), // which panels are used (assist/evolve.js)
  onFlight: (cb) => ipcRenderer.on('flight:changed', () => cb()),
  onHandsToggle: (cb) => ipcRenderer.on('hands:toggle', (_e, mode) => cb(mode)),
  onFront: (cb) => ipcRenderer.on('orbit:front', (_e, front) => cb(front)),

  // Comet (comet/index.js): this side tells it the theme and the agents, does the jobs it hands over, and has its settings
  cometHello: (h) => ipcRenderer.send('comet:hello', h),
  onCometHand: (cb) => ipcRenderer.on('comet:hand', (_e, job) => cb(job)),
  cometHanded: (text) => ipcRenderer.send('comet:handed', text),
  cometStatus: (ask) => ipcRenderer.invoke('comet:status', !!ask), // ask: have macOS ask for the permissions
  cometKey: (name) => ipcRenderer.invoke('comet:key', name),
  cometOpenAccess: (which) => ipcRenderer.send('comet:open-access', which),
  onCometChanged: (cb) => { const f = () => cb(); ipcRenderer.on('comet:changed', f); return () => ipcRenderer.removeListener('comet:changed', f); },

  // Orbit on the phone (phone/index.js). First Settings → Phone; then the main window's side (src/phone-link.js):
  // what a paired phone asks about chats, tasks, Allow cards and the Board, and what changes while one is listening
  phoneState: () => ipcRenderer.invoke('phone:state'),
  phoneSet: (patch) => ipcRenderer.invoke('phone:set', patch),
  phoneCheck: () => ipcRenderer.invoke('phone:check'),
  phonePair: (on) => ipcRenderer.invoke('phone:pair', !!on),
  phoneRevoke: (id) => ipcRenderer.invoke('phone:revoke', id),
  onPhoneChanged: (cb) => { const f = () => cb(); ipcRenderer.on('phone:changed', f); return () => ipcRenderer.removeListener('phone:changed', f); },
  onPhoneAsk: (cb) => ipcRenderer.on('phone:ask', (_e, id, op, args) => cb(id, op, args)),
  phoneAnswer: (id, out) => ipcRenderer.send('phone:answer', id, out),
  onPhoneWatch: (cb) => ipcRenderer.on('phone:watch', (_e, w) => cb(w)),
  phoneEvent: (ev) => ipcRenderer.send('phone:event', ev),
  phoneHello: () => ipcRenderer.send('phone:hello'),
  // the phone's microphone during a live conversation from there (src/phone-voice.js): (client, base64 16 kHz PCM)
  onPhoneVoiceAudio: (cb) => ipcRenderer.on('phone:voice-audio', (_e, client, data) => cb(client, data)),

  // Create's projects (create-store.js): one JSON file each, plus the vision boards' pictures
  createLoad: () => ipcRenderer.invoke('create:load'),
  createSeed: (list) => ipcRenderer.invoke('create:seed', list),
  createSave: (project, base) => ipcRenderer.invoke('create:save', project, base),
  createDelete: (id) => ipcRenderer.invoke('create:delete', id),
  createImage: (id, bytes) => ipcRenderer.invoke('create:image', id, bytes),
  onCreateChanged: (cb) => ipcRenderer.on('create:changed', (_e, m) => cb(m)),

  // Lens's wardrobe (wardrobe-store.js). Each answers { ok, result } or { ok: false, error }. photo: an attachment's id.
  wardrobeLoad: () => ipcRenderer.invoke('wardrobe:load'),
  wardrobeFind: (filter) => ipcRenderer.invoke('wardrobe:find', filter), // the ids that match, best first
  wardrobeGet: (ref) => ipcRenderer.invoke('wardrobe:get', ref),
  wardrobeGetOutfit: (ref) => ipcRenderer.invoke('wardrobe:get-outfit', ref),
  wardrobeAdd: (item, photo) => ipcRenderer.invoke('wardrobe:add', item, photo),
  wardrobeUpdate: (id, item) => ipcRenderer.invoke('wardrobe:update', id, item),
  wardrobeRemove: (id) => ipcRenderer.invoke('wardrobe:remove', id), // only from the panel's own question or a confirm card
  wardrobeOutfit: (o) => ipcRenderer.invoke('wardrobe:outfit', o),
  wardrobeRemoveOutfit: (id) => ipcRenderer.invoke('wardrobe:remove-outfit', id),
  wardrobeWorn: (w) => ipcRenderer.invoke('wardrobe:worn', w),
  wardrobeImport: (photo) => ipcRenderer.invoke('wardrobe:import', photo), // a draft item from one photo, cleaned up
  wardrobeAttach: (id) => ipcRenderer.invoke('wardrobe:attach', id), // an item's picture as an attachment, for Claude to look at
  wardrobeClean: (id) => ipcRenderer.invoke('wardrobe:clean', id), // the Mac's subject lift onto the closet's backdrop
  wardrobeStudio: (id) => ipcRenderer.invoke('wardrobe:studio', id), // Gemini's steamed, flat-laid redraw (sends the photo to Google)
  wardrobeShot: (id, shot) => ipcRenderer.invoke('wardrobe:shot', id, shot), // which picture the closet shows
  wardrobeRemoveTrip: (id) => ipcRenderer.invoke('wardrobe:remove-trip', id),
  onWardrobeChanged: (cb) => { const f = () => cb(); ipcRenderer.on('wardrobe:changed', f); return () => ipcRenderer.removeListener('wardrobe:changed', f); },

  // the Codex agent (codex.js): the panel's buttons and messages, and its state as it changes
  codexState: () => ipcRenderer.invoke('codex:state'),
  codexAction: (name, arg) => ipcRenderer.invoke('codex:action', name, arg),
  onCodexChanged: (cb) => { const f = (_e, s) => cb(s); ipcRenderer.on('codex:changed', f); return () => ipcRenderer.removeListener('codex:changed', f); },

  // Orbit spans every screen: one window per display, all talking through the main process
  screens: () => ipcRenderer.invoke('orbit:screens'),
  screenTool: (ref, name, args) => ipcRenderer.invoke('orbit:screen-tool', ref, name, args),
  appToScreen: (appPath, ref, fill) => ipcRenderer.invoke('apps:to-screen', appPath, ref, fill),
  onScreensChanged: (cb) => ipcRenderer.on('orbit:screens-changed', () => cb()),
});
