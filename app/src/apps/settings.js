// Settings: every change applies live.
import { settings, ACCENTS, DEFAULT_AGENTS, DEFAULTS, CHAT_FONTS } from '../store.js';
import { bridge } from '../bridge.js';
import { renderMarkdown } from '../markdown.js';
import { PERSONAS, LIVE, liveId, setLive } from '../personas.js';
import { previewLive } from '../lyra.js';
import { el } from '../el.js';
import { SCENES } from '../scene/build.js';
import { wireComet } from '../comet-link.js';
import { PHONE_SETTINGS, wirePhone } from '../phone-settings.js';
import { geminiLine } from './gemini-spend.js';

// Gemini Live's prebuilt voices (a few of them; any other name Google offers can be typed in)
const GEMINI_VOICES = [['Aoede', 'Breezy · female'], ['Kore', 'Firm · female'], ['Leda', 'Youthful · female'], ['Zephyr', 'Bright · female'], ['Sulafat', 'Warm · female'],
  ['Charon', 'Informative · male'], ['Orus', 'Firm · male'], ['Iapetus', 'Clear · male'], ['Algieba', 'Smooth · male'], ['Sadaltager', 'Knowledgeable · male'], ['Puck', 'Upbeat · male'], ['Fenrir', 'Excitable · male']];

const TABS = [['general', 'General'], ['look', 'Appearance'], ['assistant', 'Assistant'], ['voice', 'Voice'],
  ['hands', 'Hand controls'], ['comet', 'Comet'], ['phone', 'Phone'], ['accounts', 'Accounts'], ['claude', 'Claude &amp; agents']];
// the tab last looked at; and where each `section` that other parts of Orbit open Settings at lives
const TAB_KEY = 'orbit.settingsTab';
const SECTIONS = { live: '.lyra-set', hands: '.hands-set', comet: '.comet-set', phone: '.phone-set' };

export function SettingsApp(body, { win, toast, opts, openApp, rebuildOrbit }) {
  const S = settings.all();
  body.innerHTML = `
    <div class="settings">
      <div class="set-tabs" role="tablist">${TABS.map(([k, name]) => `<button type="button" role="tab" data-tab="${k}">${name}</button>`).join('')}</div>
      <div class="set-body scroll">${TABS.map(([k]) => `<div class="set-pane stagger" role="tabpanel" data-pane="${k}" hidden></div>`).join('')}</div>
      <div class="set-group" data-tab="general"><div class="label">You</div>
        <label class="set-row"><span>Name</span><input class="field" data-k="name"></label></div>
      <div class="set-group" data-tab="general"><div class="label">Mac</div>
        <div class="set-row"><span>Orbit is</span><div class="seg mode"><div class="seg-pill"></div><button data-m="desktop">My desktop</button><button data-m="fullscreen">Full screen</button></div></div>
        <div class="set-row"><span>Every screen</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle screens"></button><small class="screens-note" style="color:var(--faint)">One Orbit across all your monitors</small></div></div>
        <div class="set-row"><span>Keep apps on Orbit's desktop</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-t="keepAppsOnDesktop"></button><small style="color:var(--faint)">Apps you open from Orbit fill the screen instead of going full screen on their own Space</small></div></div>
        <div class="set-row"><span>Start at login</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle login"></button><small class="login-note" style="color:var(--faint)"></small></div></div>
        <div class="set-row"><span>Restart after updates</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle autorestart"></button><small style="color:var(--faint)">New versions download by themselves. With this on, Orbit restarts into them once you have been away from the Mac for five minutes and no task is running; otherwise, the next time it opens</small></div></div>
        <div class="set-row" style="display:none"><span>Rebuild Orbit</span><div style="display:flex;gap:10px;align-items:center"><button class="btn rebuild">Rebuild</button><small style="color:var(--faint)">Installs changes made to Orbit, then closes and reopens it. You can also ask Claude to do it</small></div></div>
        <div class="set-row"><span>Hide Mac Dock &amp; menu bar</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle autohide"></button><small class="ah-note" style="color:var(--faint)">They slide in when you move to the edge</small></div></div>
        <div class="set-row"><span>24-hour clock</span><button class="toggle" data-t="clock24"></button></div></div>
      <div class="set-group" data-tab="look"><div class="label">Look</div>
        <div class="set-row"><span>Accent</span><div class="swatches"></div></div>
        <div class="set-row"><span>Scene</span><div class="scene-pick">${SCENES.map((x) => `<button type="button" data-scene="${x.id}" data-hand="ok"><pre aria-hidden="true">${x.art}</pre><b>${x.name}</b><small>${x.about}</small></button>`).join('')}</div></div>
        <label class="set-row"><span>Glass blur</span><input type="range" min="0" max="60" data-k="glassBlur"></label>
        <label class="set-row"><span>Glass tint</span><input type="range" min="0.1" max="0.85" step="0.01" data-k="glassAlpha"></label></div>
      <div class="set-group" data-tab="look"><div class="label">Panels</div>
        <div class="set-row"><span>Tiling</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-t="tiling"></button><small style="color:var(--faint)">Panels share the screen without overlapping. Drag a title bar onto another panel to swap them, or a gap to resize. ⌃⌥T turns it on and off; ⌘/ lists its keys</small></div></div></div>
      <div class="set-group" data-tab="look"><div class="label">Chat text</div>
        <label class="set-row"><span>Font</span><select class="field" data-k="chatFont">${Object.entries(CHAT_FONTS).map(([k, [name]]) => `<option value="${k}">${name}</option>`).join('')}</select></label>
        <label class="set-row"><span>Text size</span><input type="range" min="11" max="20" step="0.5" data-k="chatSize"></label>
        <div class="set-row"><span>Colours</span><div class="chat-colours">${[['chatText', 'Text'], ['chatAccent', 'Accent'], ['chatBold', 'Bold'], ['chatItalic', 'Italic']].map(([k, name]) => `<label><input type="color" class="swatch-custom" data-c="${k}">${name}</label>`).join('')}<button class="btn chat-reset">Reset</button></div></div>
        <div class="msg bot md chat-preview"></div></div>
      <div class="set-group" data-tab="look"><div class="label">Motion</div>
        <label class="set-row"><span>Animation speed</span><input type="range" min="0.4" max="2" step="0.05" data-k="speed" style="direction:rtl"></label>
        <div class="set-row"><span>Reduce motion</span><button class="toggle" data-t="reduceMotion"></button></div>
        <div class="set-row"><span>UI sounds</span><button class="toggle" data-t="sounds"></button></div>
        <div class="set-row"><span>Battery saver</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-t="batterySaver"></button><small style="color:var(--faint)">A calmer scene and lighter glass on battery</small></div></div></div>
      <div class="set-group hands-set" data-tab="hands"><div class="label">Hand controls</div>
        <small style="color:var(--faint)">For when you are away from the keyboard: leaning back with a video, eating, presenting, or across the room. Turn them on with the hand in the top bar, or with ⌃⌥H from any app. The camera is off until you do, its picture never leaves this Mac and none of it is saved.</small>
        <div class="set-row"><span>Gestures</span><small style="color:var(--muted)">Open hand: point · Pinch: click (hold on a title bar to carry, flick to throw) · Thumb + middle finger, quickly: right click · Both hands pinching: resize · Two fingers up: scroll, or flick sideways for the next panel or area · Close your hand and hold: panels aside, or back · Open hand held still: let go · Thumb and little finger out: call Lyra or Atlas, or hang up</small></div>
        <div class="set-row"><span>Over other apps</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-t="handsAway"></button><small style="color:var(--muted)">Pinch: play or pause · Pinch, hold and move up or down: volume · Wave your open hand left or right: next or back (pages, a few seconds of a video, or tracks) · Two fingers up: scroll · Close your hand: mute. They never click or type, and do nothing during Zoom, Teams or FaceTime calls</small></div></div>
        <label class="set-row"><span>Camera stays on</span><select class="field" data-k="handsAwayMins"><option value="15">15 minutes</option><option value="60">1 hour</option><option value="180">3 hours</option></select></label>
        <small style="color:var(--faint);margin-left:154px;margin-top:-4px">With no hand raised, while another app is in front. In Orbit it is 3 minutes. Locking the Mac turns it off at once.</small>
        <label class="set-row"><span>Sensitivity</span><input type="range" min="0.6" max="1.8" step="0.05" data-k="handsSensitivity" title="Higher: smaller movements reach further"></label>
        <label class="set-row"><span>Dominant hand</span><select class="field" data-k="handsDominant"><option value="right">Right</option><option value="left">Left</option></select></label>
        <div class="set-row"><span>Hand sounds</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-t="handsSounds"></button><small style="color:var(--faint)">Soft cues for a grab, a drop and a throw (UI sounds must be on too)</small></div></div>
        <div class="set-row"><span>Position</span><div class="acct-btns"><button class="btn hands-spot">Set my comfortable position</button><button class="btn hands-spot-reset">Reset to default</button></div></div>
        <small style="color:var(--faint);margin-left:154px;margin-top:-4px">Where your hand rests while you use it. By default: low and to your dominant side, around chest height, so it stays off your face.</small>
        <div class="set-row"><span>Practise</span><div class="acct-btns"><button class="btn hands-practise">Practise the gestures</button></div></div>
        <div class="set-row"><span>Speed</span><small class="hands-speed" style="color:var(--muted)">Turn hand controls on and hold up a hand to see it.</small></div>
        <small style="color:var(--faint);margin-left:154px;margin-top:-4px">Turns the camera on, teaches each gesture and fits the controls to your hand. Gestures never allow, send, buy or delete anything: those need the mouse.</small></div>
      <div class="set-group assist comet-set" data-tab="comet"><div class="label">Comet</div>
        <small style="color:var(--faint)">A small comet beside your pointer, in every app. Hold its key and ask about what's on your screen; let go, and it answers in a text bubble and flies to what it means. A long answer scrolls, and stays while the pointer is on it. Tap the key to type instead, or hold it with ⇧ to dictate into the field you're in. "Walk me through…" goes a step at a time. Press the key again or Esc to stop it or close the answer.</small>
        <div class="set-row"><span>Comet</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-pref-t="comet"></button><small style="color:var(--faint)">It looks at the screen only when you press the key, or during a walkthrough you asked for. Each picture goes to Claude on your plan and is not kept</small></div></div>
        <small class="acct-note comet-note"></small>
        <div class="set-row comet-allow-row" hidden><span>Still to allow</span><div class="acct-btns"><button class="btn primary comet-allow">Allow access</button><span class="acct-btns comet-perms"></span></div></div>
        <div class="set-row"><span>Key to hold</span><div class="acct-btns"><button class="btn comet-key" title="Click, then press the keys you want">⌃⌥Space</button><select class="field comet-alone" style="width:210px"><option value="">Or one key by itself…</option><option value="RightAlt">Right ⌥ (tap twice to type)</option><option value="RightCommand">Right ⌘ (tap twice to type)</option></select></div></div>
        <label class="set-row"><span>Voice</span><select class="field" data-pref="cometVoice"><option value="quick">Quick: the Edge voice (soonest to start)</option><option value="atlas">Atlas's voice (as he speaks reminders)</option><option value="lyra">Lyra's Mac voice</option><option value="mac">Atlas's Mac voice (nothing spoken leaves the Mac)</option></select></label>
        <div class="set-row"><span>Voice replies</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-pref-t="cometVoiceReplies"></button><small style="color:var(--faint)">Say the answer as well as showing it, in the voice above. It stays quiet while Lyra or Atlas is on a call</small></div></div>
        <label class="set-row"><span>Dive (⌃⌥D)</span><select class="field" data-pref="diveSpeed"><option value="fast">Fast: Haiku, fewest looks</option><option value="balanced">Balanced: Haiku, Sonnet for harder jobs</option><option value="careful">Careful: Sonnet, checks each step</option></select></label>
        <small style="color:var(--faint);margin-left:154px;margin-top:-4px">Press ⌃⌥D and say what to do (⌃⌥⇧D to type it): Claude works your Mac while you watch. Stop with Esc twice, the Stop button or by moving the mouse. Anything that sends, buys or deletes still waits for your Allow.</small>
        <label class="set-row"><span>Size</span><select class="field" data-pref-n="cometSize"><option value="0.75">Small</option><option value="1">Normal</option><option value="1.4">Large</option><option value="1.9">Extra large</option></select></label>
        <label class="set-row"><span>Never look at</span><input class="field" data-pref="cometBlock" spellcheck="false" placeholder="App names, with commas between"></label>
        <small style="color:var(--faint);margin-left:154px;margin-top:-4px">These apps are left out of every picture, and Comet won't type in them. Password fields are blacked out, and while you're typing in one it doesn't look at all.</small>
        <div class="set-row"><span>Speed</span><small class="comet-times" style="color:var(--muted)"></small></div></div>${PHONE_SETTINGS}
      <div class="set-group" data-tab="claude"><div class="label">Claude</div>
        <label class="set-row"><span>Claude command</span><input class="field" data-k="claudeCommand"></label>
        <div class="set-row"><span>On-device AI</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-t="localAI"></button><small style="color:var(--faint)">Apple's free model on this Mac: instant answers and agent suggestions in the command bar, and the Claude panel's answers when you're offline. Nothing it sees leaves the Mac. Needs Apple Intelligence on.</small></div></div>
        <label class="set-row"><span>Assistant model</span><select class="field" data-k="claudeModel"><option value="auto">Auto (cheapest that can do it)</option><option value="haiku">Haiku (fastest)</option><option value="sonnet">Sonnet (balanced)</option><option value="opus">Opus (smartest)</option></select></label>
        <label class="set-row"><span>Agent task model</span><select class="field" data-k="agentModel"><option value="auto">Auto (Sonnet, Opus for big jobs)</option><option value="">Claude Code default</option><option value="sonnet">Sonnet</option><option value="opus">Opus</option></select></label>
        <small style="color:var(--faint);margin-left:154px;margin-top:-4px">Auto sends quick actions to Haiku, conversation to Sonnet and coding, debugging or planning to Opus. Say "use Opus" (or Sonnet, Haiku) in a message to pick for that message.</small>
        <div class="set-row"><span>Agent tasks may</span><div class="seg perm"><div class="seg-pill"></div><button data-p="acceptEdits">Edit files</button><button data-p="auto">Run on auto</button><button data-p="bypassPermissions">Do anything</button></div></div>
        <small style="color:var(--faint);margin-left:154px;margin-top:-4px">Runs on your Claude plan through Claude Code, with no API key. "Edit files" lets tasks change code but not run commands that need approval.</small></div>
      <div class="set-group accounts" data-tab="accounts"><div class="label">Accounts</div>
        <small style="color:var(--faint)">Saved in your Mac's keychain, never in a file. Fields stay blank once saved; type to replace.</small>
        <div class="acct-sub">Google (Gmail and Calendar)</div>
        <label class="set-row"><span>OAuth client ID</span><input class="field" data-secret="google.clientId" autocomplete="off" spellcheck="false"></label>
        <label class="set-row"><span>Client secret</span><input class="field" type="password" data-secret="google.clientSecret" autocomplete="off"></label>
        <div class="set-row"><span></span><div class="acct-btns"><button class="btn" data-save="google">Save</button><button class="btn g-import" hidden>Import from file</button><button class="btn primary g-in">Sign in with Google</button><button class="btn g-out">Sign out</button><button class="btn" data-test="google">Test</button></div></div>
        <small class="acct-note" data-note="google"></small>
        <div class="acct-sub">iCloud (Calendar)</div>
        <label class="set-row"><span>Apple ID</span><input class="field" data-secret="icloud.appleId" autocomplete="off" spellcheck="false"></label>
        <label class="set-row"><span>App-specific password</span><input class="field" type="password" data-secret="icloud.appPassword" autocomplete="off"></label>
        <div class="set-row"><span></span><div class="acct-btns"><button class="btn" data-save="icloud">Save</button><button class="btn" data-clear="icloud">Remove</button><button class="btn" data-test="icloud">Test</button></div></div>
        <small class="acct-note" data-note="icloud"></small>
        <div class="acct-sub">Mail on this Mac (iCloud, university and others)</div>
        <label class="set-row"><span>University account</span><input class="field" data-pref="universityAccount" placeholder="Its name in Apple Mail → Settings → Accounts"></label>
        <div class="set-row"><span></span><div class="acct-btns"><button class="btn" data-test="mail">Check accounts</button></div></div>
        <small class="acct-note" data-note="mail">Orbit reads these through Apple Mail, so they need no passwords here. Gmail is read through Google above.</small>
        <div class="acct-sub">Phone notifications (ntfy)</div>
        <label class="set-row"><span>ntfy topic</span><input class="field" type="password" data-secret="ntfy.topic" autocomplete="off"></label>
        <div class="set-row"><span></span><div class="acct-btns"><button class="btn" data-save="phone">Save</button><button class="btn" data-clear="phone">Remove</button><button class="btn" data-test="phone">Send a test</button></div></div>
        <small class="acct-note" data-note="phone"></small></div>
      <div class="set-group assist" data-tab="voice"><div class="label">Speaking out loud</div>
        <div class="set-row"><span>Speak out loud</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-pref-t="speak"></button><small style="color:var(--faint)">Reminders, timers, alarms, nudges and the brief are said on this Mac</small></div></div>
        <div class="set-row say-as-row" hidden><span>Spoken by</span><div class="seg say-as"><div class="seg-pill"></div><button data-s="atlas">Atlas</button><button data-s="lyra">Lyra</button><button data-s="custom">A voice I pick</button></div></div>
        <small class="say-as-note" style="color:var(--faint);margin-left:154px;margin-top:-4px" hidden></small>
        <div class="set-row engine-row" hidden><span>Atlas speaks with</span><div style="display:flex;gap:8px;align-items:center;flex:1"><select class="field tts-engine" style="flex:1"><option value="gemini">His Gemini voice (the same as live)</option><option value="edge">Edge neural voice</option><option value="mac">Mac voice only</option></select><button class="btn tts-preview" title="Hear Atlas through the same path his reminders take (sends the sample sentence to the speech service picked)">Preview</button></div></div>
        <div class="set-row edge-row" hidden><span class="edge-label">Edge voice</span><div style="display:flex;gap:8px;align-items:center;flex:1"><select class="field edge-voice" style="flex:1"></select><button class="btn edge-preview" title="Hear Atlas in this Edge voice (sends the sample sentence to Microsoft's speech service)">Preview</button></div></div>
        <small class="edge-note" style="color:var(--faint);margin-left:154px;margin-top:-4px" hidden></small>
        <div class="set-row say-voice-row" hidden><span class="say-voice-label">Mac voice</span><div style="display:flex;gap:8px;align-items:center;flex:1"><select class="field say-voice" style="flex:1"></select><button class="btn say-preview">Preview</button></div></div>
        <label class="set-row say-voice-old"><span>Voice</span><input class="field" data-pref="voice" placeholder="System voice (or a name, e.g. Daniel)"></label></div>
      <div class="set-group assist" data-tab="assistant"><div class="label">Assistant</div>
        <label class="set-row"><span>Home city</span><input class="field" data-pref="city" placeholder="For the weather and directions"></label>
        <small style="color:var(--faint);margin-left:154px;margin-top:-4px">Used until you save a home place ("save my home as …"). Orbit can't see where you are.</small>
        <div class="set-row"><span>Scheduled checks</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-pref-t="checks"></button><small style="color:var(--faint)">The morning brief and plan, the evening and weekly reviews, early warnings and "watch for" rules. Off by default</small></div></div>
        <label class="set-row"><span>Morning brief at</span><input class="field" data-pref="briefAt" placeholder="08:00"></label>
        <small style="color:var(--faint);margin-left:154px;margin-top:-4px">Atlas adds today's plan and any early warnings to the brief, and keeps the plan for the evening review.</small>
        <label class="set-row"><span>Study a day (min)</span><input class="field" type="number" min="0" max="720" step="15" data-pref="studyTargetMin"></label>
        <label class="set-row"><span>Warden</span><select class="field" data-pref="warden"><option value="off">Off</option><option value="nudge">Nudge: says so when you drift</option><option value="lock">Lock: hides the app</option></select></label>
        <label class="set-row"><span>Warden holds back</span><input class="field" data-pref="wardenList" spellcheck="false" placeholder="Apps and sites, with commas between"></label>
        <div class="set-row"><span></span><small style="color:var(--faint)">Only while a study session you started is running, never in a break. Nothing is closed. Say "give me a pass" to get in for a few minutes</small></div>
        <div class="set-row"><span>Evening review</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-pref-t="evening"></button><input class="field" data-pref="reviewAt" placeholder="21:00" style="width:90px"><small style="color:var(--faint)">Study against the plan, deadlines, habits, what got done</small></div></div>
        <div class="set-row"><span>Weekly review</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-pref-t="weekly"></button><select class="field" data-pref-n="weeklyDay" style="width:120px">${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => `<option value="${i}">${d}</option>`).join('')}</select><input class="field" data-pref="weeklyAt" placeholder="18:00" style="width:90px"></div></div>
        <div class="set-row"><span>Early warnings</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-pref-t="warnings"></button><small style="color:var(--faint)">Overdue work, clashes, bunched deadlines, an exam with no revision, people you haven't contacted</small></div></div>
        <div class="set-row"><span>Shared memory</span><div style="display:flex;gap:10px;align-items:center"><button class="btn open-memory">Open Memory</button><small style="color:var(--faint)">What Claude, Lyra and Atlas remember: see, add, edit or delete it.</small></div></div>
        <div class="set-row"><span>Vault gardener</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-pref-t="gardener" aria-label="Vault gardener"></button><input class="field" type="time" data-pref="gardenerAt" aria-label="Time" style="width:110px"><small style="color:var(--faint)">Once a night Claude files the day's facts, decisions, study progress and corrections in your Obsidian vault (Documents/Orbit Memory). It only adds: your own lines stay as they are</small></div></div>
        <div class="set-row"><span></span><div class="acct-btns"><button class="btn gardener-run">Run now</button><button class="btn gardener-undo" hidden>Undo the last one</button></div></div>
        <small class="acct-note gardener-note"></small></div>
      <div class="set-group assist replies-set" data-tab="assistant"><div class="label">Reply drafts</div>
        <div class="set-row"><span>Study chat notes</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-pref-t="studyNotes"></button><small style="color:var(--faint)">After a live study chat, Claude drafts what you covered and struggled with. It goes into the revision plan only if you press Log it</small></div></div>
        <div class="set-row"><span>Draft replies</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-pref-t="replyDrafts"></button><small style="color:var(--faint)">Each new email to the address below gets a reply drafted by Claude from your notes, on a card here and on the phone. Nothing is sent unless you allow it. Works with Scheduled checks off</small></div></div>
        <label class="set-row"><span>Address</span><input class="field" data-pref="replyAddress" spellcheck="false" placeholder="you@example.com"></label>
        <label class="set-row"><span>Notes folder</span><input class="field" data-pref="replyFolder" spellcheck="false" placeholder="~/Documents/Replies"></label>
        <small style="color:var(--faint);margin-left:154px;margin-top:-4px">The folder needs two files: replies-and-follow-up.md (how to answer) and email-templates.md. Quit and reopen Orbit after changing either.</small>
        <div class="replies-list"></div></div>
      <div class="set-group assist outbox-set" data-tab="assistant"><div class="label">Scheduled emails</div>
        <small style="color:var(--faint)">Emails you allowed to go later. Orbit sends them while it is open and the Mac awake; one missed by more than two hours is not sent, and you are asked. To change one, cancel it and ask Claude to schedule it again.</small>
        <div class="outbox-list"></div></div>
      <div class="set-group assist lyra-set" data-tab="voice"><div class="label">Live voice</div>
        <small style="color:var(--faint)">Each of them has their own mic button in the top bar. ⌃⌥L from any app and the chats' Continue buttons go to whoever you last talked to, or pick here. Both run on Google's Gemini Live free tier with your own key, kept in the keychain, and both hand real work to Claude. The mic is only on while a conversation is. Atlas's Gemini voice is also the one his reminders, alarms and briefs are said in (Speaking out loud → Atlas speaks with, above), so changing it here changes both.</small>
        <div class="persona-pick">${LIVE.map((id) => { const p = PERSONAS[id]; return `<div class="persona-opt" data-live="${id}" style="--who:${p.color}" tabindex="0"><div class="po-head"><i></i><b>${p.name}</b><small>${p.role}</small></div><p>${p.profile}</p><div class="po-voice"><input class="field" data-pref="${p.livePref}" list="geminiVoices" placeholder="${p.liveVoice} (default)" spellcheck="false" title="Their Gemini voice"><button class="btn po-preview" title="Hear a line from Gemini (uses one of today's free connections)">Preview</button></div></div>`; }).join('')}</div>
        <div class="set-row"><span>Atlas joins in</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-t="atlasJoins"></button><small style="color:var(--faint)">While you talk to Lyra, on the Mac or the iPhone, Atlas answers aloud himself when you ask about your schedule, the plan, deadlines or how revision is going. Each visit uses one of the day's free connections, unless it follows soon after another</small></div></div>
        <div class="set-row"><span>Huddle</span><div style="display:flex;gap:10px;align-items:center"><small style="color:var(--faint)">Lyra and Atlas on one call, started from the Huddle panel in Talk. Say a name to talk to one, "both of you" for both; ⌃⌥K cuts in. <a href="#" class="open-huddle">Open the Huddle</a></small></div></div>
        <div class="set-row"><span>Let them chip in</span><div style="display:flex;gap:10px;align-items:center"><button class="toggle" data-t="huddleChipIn"></button><small style="color:var(--faint)">In a Huddle, the one not answering may add one short sentence when something important comes up (an exam, a clash). At most four turns per request either way</small></div></div>
        <datalist id="geminiVoices">${GEMINI_VOICES.map(([v, d]) => `<option value="${v}">${d}</option>`).join('')}</datalist>
        <label class="set-row"><span>Gemini API key</span><input class="field" type="password" data-secret="gemini.apiKey" autocomplete="off" spellcheck="false"></label>
        <div class="set-row"><span></span><div class="acct-btns"><button class="btn" data-save="lyra">Save</button><button class="btn" data-clear="lyra">Remove</button><button class="btn" data-test="lyra">Test</button><button class="btn lyra-get">Get a key</button></div></div>
        <small class="acct-note" data-note="lyra"></small>
        <label class="set-row"><span>Paid fallback key</span><input class="field" type="password" data-secret="gemini.paidKey" autocomplete="off" spellcheck="false"></label>
        <div class="set-row"><span></span><div class="acct-btns"><button class="btn" data-save="paid">Save</button><button class="btn" data-clear="paid">Remove</button><button class="btn" data-test="paid">Test</button></div></div>
        <small class="acct-note" data-note="paid"></small>
        <label class="set-row"><span>Paid limit a month</span><div style="display:flex;gap:10px;align-items:center"><input class="field" type="number" min="0" max="500" step="1" data-pref="geminiPaidLimit" style="width:90px"><small style="color:var(--faint)">US dollars, by Orbit's estimate, so Google's bill can differ a little. At the limit Orbit stops using the paid key until next month</small></div></label>
        <small class="acct-note paid-now"></small>
        <label class="set-row"><span>Model</span><input class="field" data-pref="lyraModel" placeholder="gemini-live-1" spellcheck="false"></label>
        <label class="set-row"><span>End after quiet (s)</span><input class="field" type="number" min="30" max="900" data-pref="lyraIdle"></label>
        <label class="set-row"><span>Cut-in loudness</span><input class="field" type="number" min="0.005" max="0.3" step="0.005" data-pref="lyraBarge"></label>
        <small style="color:var(--faint);margin-left:154px;margin-top:-4px">How loud you must be to talk over them on the Mac's speakers. With headphones, talking is enough.</small>
        <div class="set-row"><span>Free tier today</span><small class="lyra-usage" style="color:var(--muted)">…</small></div></div>
      <div class="set-group" data-tab="claude"><div class="label">Agents</div>
        <label class="set-row"><span>Terminal command</span><input class="field" data-k="terminalCommand"></label>
        <textarea class="field agents-json" spellcheck="false"></textarea>
        <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn reset-agents">Reset</button><button class="btn primary save-agents">Apply agents</button></div></div>
      <div class="set-group" data-tab="general"><div style="display:flex;gap:8px"><button class="btn reset-all">Reset everything</button></div></div>
    </div>`;
  const root = body.querySelector('.settings');
  // each group goes to its tab's pane (in the order written above)
  const tabs = [...root.querySelectorAll('.set-tabs button')], panes = [...root.querySelectorAll('.set-pane')];
  root.querySelectorAll('.set-group').forEach((g) => panes.find((p) => p.dataset.pane === g.dataset.tab).append(g));
  panes.forEach((p) => [...p.children].forEach((c, i) => c.style.setProperty('--i', i)));
  const showTab = (name) => {
    const tab = tabs.find((b) => b.dataset.tab === name && !b.hidden) || tabs[0];
    if (tab.classList.contains('on')) return;
    tabs.forEach((b) => { b.classList.toggle('on', b === tab); b.setAttribute('aria-selected', b === tab); });
    panes.forEach((p) => (p.hidden = p.dataset.pane !== tab.dataset.tab));
    root.querySelector('.set-body').scrollTop = 0;
  };
  tabs.forEach((b) => (b.onclick = () => { showTab(b.dataset.tab); localStorage.setItem(TAB_KEY, b.dataset.tab); }));
  // a segmented control can't be measured while its tab is hidden: place its pill once it can be
  const sizes = new ResizeObserver((list) => list.forEach(({ target }) => {
    const on = target.querySelector('button.on'), pill = target.querySelector('.seg-pill');
    if (on?.offsetWidth) { pill.style.left = on.offsetLeft + 'px'; pill.style.width = on.offsetWidth + 'px'; }
  }));
  root.querySelectorAll('.seg').forEach((seg) => sizes.observe(seg));

  root.querySelectorAll('[data-k]').forEach((inp) => {
    const k = inp.dataset.k;
    inp.value = S[k];
    inp.addEventListener('input', () => settings.set({ [k]: inp.type === 'range' ? +inp.value : inp.value }));
  });
  root.querySelectorAll('[data-t]').forEach((t) => {
    const k = t.dataset.t;
    t.classList.toggle('on', !!S[k]);
    t.onclick = () => { settings.set({ [k]: !settings.get(k) }); t.classList.toggle('on', !!settings.get(k)); };
  });

  // chat appearance: the preview and every chat follow the same CSS variables
  renderMarkdown(root.querySelector('.chat-preview'), '### Preview\nPlain text with **bold**, *italic* and `code`.\n- A list item with [blue]colour[/blue] and ==a highlight==\n- Maths: $e^{i\\pi} + 1 = 0$, while $5 stays a price');
  const colours = root.querySelectorAll('[data-c]');
  const drawColours = () => colours.forEach((c) => (c.value = settings.get(c.dataset.c) || (c.dataset.c === 'chatAccent' ? settings.get('accent') : settings.get('chatText') || '#e9f1ff')));
  colours.forEach((c) => (c.oninput = () => { settings.set({ [c.dataset.c]: c.value }); drawColours(); }));
  root.querySelector('.chat-reset').onclick = () => {
    settings.set(Object.fromEntries(['chatFont', 'chatSize', 'chatText', 'chatAccent', 'chatBold', 'chatItalic'].map((k) => [k, DEFAULTS[k]])));
    root.querySelectorAll('[data-k^="chat"]').forEach((i) => (i.value = settings.get(i.dataset.k)));
    drawColours();
  };
  drawColours();

  const sw = root.querySelector('.swatches');
  const drawSw = () => {
    sw.innerHTML = '';
    ACCENTS.forEach((a) => {
      const b = document.createElement('button');
      b.className = 'swatch' + (settings.get('accent') === a.c ? ' on' : '');
      b.style.setProperty('--c', a.c); b.title = a.name;
      b.onclick = () => { settings.set({ accent: a.c, accent2: a.c2 }); drawSw(); };
      sw.appendChild(b);
    });
    const custom = document.createElement('input');
    custom.type = 'color'; custom.className = 'swatch-custom'; custom.value = settings.get('accent'); custom.title = 'Custom colour';
    custom.oninput = () => settings.set({ accent: custom.value });
    custom.onchange = drawSw;
    sw.appendChild(custom);
  };
  drawSw();

  const picks = root.querySelectorAll('.scene-pick button');
  const drawWp = () => picks.forEach((b) => b.setAttribute('aria-pressed', b.dataset.scene === settings.get('scene')));
  picks.forEach((b) => (b.onclick = () => settings.set({ scene: b.dataset.scene })));
  drawWp();

  // ---- Mac integration (lives in the main process, not localStorage)
  const modeSeg = root.querySelector('.seg.mode'), modePill = modeSeg.querySelector('.seg-pill');
  const loginT = root.querySelector('.toggle.login'), ahT = root.querySelector('.toggle.autohide'), scrT = root.querySelector('.toggle.screens'), rsT = root.querySelector('.toggle.autorestart');
  let cfg = { mode: 'desktop' };
  const drawMode = () => {
    const on = modeSeg.querySelector(`[data-m="${cfg.mode}"]`);
    modeSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === on));
    if (on) { modePill.style.left = on.offsetLeft + 'px'; modePill.style.width = on.offsetWidth + 'px'; }
    loginT.classList.toggle('on', !!cfg.openAtLogin);
    scrT.classList.toggle('on', cfg.screens !== 'main');
    rsT.classList.toggle('on', cfg.autoRestart !== false);
    root.querySelector('.login-note').textContent = cfg.packaged ? '' : 'Works once Orbit.app is in Applications';
  };
  bridge.getConfig().then((c) => { cfg = c; requestAnimationFrame(drawMode); });
  modeSeg.querySelectorAll('button').forEach((b) => (b.onclick = async () => { cfg = await bridge.setConfig({ mode: b.dataset.m }); drawMode(); }));
  scrT.onclick = async () => { cfg = await bridge.setConfig({ screens: cfg.screens === 'main' ? 'all' : 'main' }); drawMode(); };
  bridge.screens?.().then((r) => { const n = r?.list?.length || 1; root.querySelector('.screens-note').textContent = n > 1 ? `One Orbit across your ${n} screens` : 'One Orbit across all your monitors (1 connected now)'; });
  root.querySelector('.btn.rebuild').onclick = () => rebuildOrbit();
  rsT.onclick = async () => { cfg = await bridge.setConfig({ autoRestart: cfg.autoRestart === false }); drawMode(); };
  loginT.onclick = async () => { cfg = await bridge.setConfig({ openAtLogin: !cfg.openAtLogin }); drawMode(); };
  bridge.getAutohide().then((r) => ahT.classList.toggle('on', !!(r.ok && r.dock && r.menu)));
  ahT.onclick = async () => {
    const want = !ahT.classList.contains('on');
    const r = await bridge.setAutohide(want);
    if (r.ok) ahT.classList.toggle('on', want);
    else toast(bridge.demo ? 'This works in the Mac app.' : 'macOS needs permission: allow Orbit to control System Events in System Settings → Privacy & Security → Automation.', 'Settings', 7000);
  };

  const perm = root.querySelector('.seg.perm'), permPill = perm.querySelector('.seg-pill');
  const drawPerm = () => {
    const on = perm.querySelector(`[data-p="${settings.get('agentPermission')}"]`);
    perm.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === on));
    if (on) { permPill.style.left = on.offsetLeft + 'px'; permPill.style.width = on.offsetWidth + 'px'; }
  };
  perm.querySelectorAll('button').forEach((b) => (b.onclick = () => {
    settings.set({ agentPermission: b.dataset.p }); drawPerm();
    if (b.dataset.p === 'bypassPermissions') toast('Agent tasks can now run any command without asking. Use with care.', 'Settings', 6000);
  }));
  requestAnimationFrame(drawPerm);

  // ---- accounts (macOS keychain) and assistant preferences (main process)
  wireAssist(root, toast);
  wireOutbox(root, toast);
  wireReplies(root);
  wireGardener(root, toast);
  const openMem = root.querySelector('.open-memory');
  if (openMem) openMem.onclick = () => openApp?.('memory', { reuse: true });
  wireLive(root, toast, openApp);
  wireSayAs(root, toast);
  wireComet(root, toast);
  wirePhone(root, toast);
  const speedRow = root.querySelector('.hands-speed'), showSpeed = ({ detail: s }) => {
    if (!speedRow.isConnected) return document.removeEventListener('orbit:hands-speed', showSpeed);
    if (s?.looks) speedRow.textContent = `Camera: ${s.camera || '?'} pictures a second · looked at: ${s.looks} · each takes ${s.ms} ms`; // (the last reading stays)
  };
  document.addEventListener('orbit:hands-speed', showSpeed);
  root.querySelector('.hands-practise').onclick = () => document.dispatchEvent(new CustomEvent('orbit:hands-practise'));
  root.querySelector('.hands-spot').onclick = () => document.dispatchEvent(new CustomEvent('orbit:hands-calibrate'));
  root.querySelector('.hands-spot-reset').onclick = () => { settings.set({ handsSpot: null }); toast('Back to the default position.', 'Hand controls'); };
  // a tab with nothing to show (the browser preview has no accounts or Comet) is left out
  panes.forEach((p, i) => (tabs[i].hidden = [...p.children].every((g) => g.hidden)));
  // opened at a section (a top-bar button's right-click menu, Comet settings…): its tab, then straight to it
  const goTo = (o) => {
    const g = root.querySelector(SECTIONS[o?.section] || '.no-section');
    if (!g || g.hidden) return;
    const name = g.dataset.tab;
    showTab(name);
    localStorage.setItem(TAB_KEY, name);
    setTimeout(() => { g.scrollIntoView({ behavior: 'smooth', block: 'start' }); g.animate([{ boxShadow: '0 0 0 1px rgba(var(--accent-rgb), .6)' }, { boxShadow: '0 0 0 1px transparent' }], { duration: 1400 }); }, 250);
  };
  showTab(localStorage.getItem(TAB_KEY));
  goTo(opts);

  const ta = root.querySelector('.agents-json');
  const saveAgents = root.querySelector('.save-agents'), saveLabel = saveAgents.textContent;
  // `shown`: the agents as last put in the box. `stale`: they changed elsewhere while you had unsaved edits here, so
  // Apply asks once before your copy replaces the newer one
  let shown = '', stale = false;
  const showAgents = () => { ta.value = shown = JSON.stringify(settings.get('agents'), null, 2); stale = false; saveAgents.textContent = saveLabel; };
  showAgents();
  saveAgents.onclick = () => {
    try {
      const v = JSON.parse(ta.value);
      if (!Array.isArray(v) || !v.every((d) => d.name && Array.isArray(d.agents))) throw new Error('Each department needs a name and an agents list.');
      if (stale) { stale = false; saveAgents.textContent = 'Replace the newer agents'; toast('The agents were changed elsewhere since you started editing. Apply again to replace them with yours, or Reset… to start over.', 'Agents', 6000); return; }
      shown = ta.value; // so the change this makes isn't taken for one from elsewhere
      settings.set({ agents: v }); toast('Agents updated.', 'Settings');
    } catch (e) { toast(e.message, 'Agents JSON'); ta.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }], { duration: 300 }); }
  };
  root.querySelector('.reset-agents').onclick = () => { ta.value = JSON.stringify(DEFAULT_AGENTS, null, 2); };

  // Reset everything takes two clicks: the first arms it for 4 seconds
  const resetAll = root.querySelector('.reset-all'), resetLabel = resetAll.textContent;
  let armed = 0;
  const disarm = () => { clearTimeout(armed); armed = 0; resetAll.textContent = resetLabel; resetAll.classList.remove('armed'); };
  resetAll.onclick = () => {
    if (armed) { disarm(); settings.reset(); location.reload(); return; }
    resetAll.textContent = 'Click again to reset everything'; resetAll.classList.add('armed');
    armed = setTimeout(disarm, 4000);
  };

  // Settings can change while this is open (another screen, the phone, Claude adding an agent): every control that
  // isn't being used right now follows, so Save never writes an old copy back over newer data
  const busyEl = (el) => el === document.activeElement || el.contains(document.activeElement);
  const offSync = settings.subscribe((p) => {
    if (!root.isConnected) return offSync();
    root.querySelectorAll('[data-k]').forEach((inp) => { const k = inp.dataset.k; if (k in p && !busyEl(inp) && String(inp.value) !== String(p[k] ?? '')) inp.value = p[k] ?? ''; });
    root.querySelectorAll('[data-t]').forEach((t) => { if (t.dataset.t in p) t.classList.toggle('on', !!p[t.dataset.t]); });
    if (['chatText', 'chatAccent', 'chatBold', 'chatItalic', 'accent'].some((k) => k in p) && ![...colours].some(busyEl)) drawColours();
    if ('accent' in p && !busyEl(sw)) drawSw();
    if ('scene' in p) drawWp();
    if ('agentPermission' in p) drawPerm();
    if ('agents' in p && JSON.stringify(p.agents, null, 2) !== ta.value) {
      if (busyEl(ta) || ta.value !== shown) { stale = true; saveAgents.textContent = 'Apply agents (changed elsewhere)'; } else showAgents();
    }
  });
  win.setSub('changes apply live');
  return { onOpenAgain: goTo, unmount() { offSync(); disarm(); sizes.disconnect(); } };
}

// Settings → Live voice: who answers the mic (a card each), their Gemini voice, and a preview from Gemini itself
function wireLive(root, toast, openApp) {
  const cards = root.querySelectorAll('.persona-opt');
  const draw = () => cards.forEach((c) => c.classList.toggle('on', c.dataset.live === liveId()));
  root.querySelector('.open-huddle')?.addEventListener('click', (e) => { e.preventDefault(); openApp?.('huddle', { reuse: true }); });
  cards.forEach((c) => {
    const pick = (e) => { if (e.target.closest('.po-voice')) return; setLive(c.dataset.live); draw(); };
    c.onclick = pick;
    c.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(e); } };
    const b = c.querySelector('.po-preview');
    b.onclick = async () => {
      const id = c.dataset.live, label = b.textContent;
      b.disabled = true; b.textContent = 'Listening…';
      try { await previewLive(id, c.querySelector('input').value.trim()); } catch (e) { toast(String(e.message || e), PERSONAS[id].name, 5000); } finally { b.disabled = false; b.textContent = label; }
    };
  });
  draw();
  const off = settings.subscribe((p) => { if (!root.isConnected) return off(); if ('liveVoice' in p) draw(); });
}

// Settings → Voice → Spoken by: Atlas (his wording, a calm male Mac voice), Lyra, or a Mac voice you pick
// (plain wording). The Mac voices come from macOS itself (assist/secretary.js). Atlas's sentences are said in his
// Gemini voice (Google's free tier, the same voice as live) unless "Atlas speaks with" picks the Edge voice
// (Microsoft's free speech service) or the Mac voice only; the note under it says what is sent where.
async function wireSayAs(root, toast) {
  if (!bridge.assistVoices) return; // the old single voice field stays until Orbit has restarted with this
  const info = await bridge.assistVoices().catch(() => null);
  if (!info) return;
  let p = await bridge.assistPrefs();
  root.querySelector('.say-voice-old').hidden = true;
  ['.say-as-row', '.say-voice-row', '.say-as-note'].forEach((s) => (root.querySelector(s).hidden = false));
  const seg = root.querySelector('.seg.say-as'), pill = seg.querySelector('.seg-pill');
  const sel = root.querySelector('.say-voice'), note = root.querySelector('.say-as-note');
  const KEY = { atlas: 'atlasSayVoice', lyra: 'lyraSayVoice', custom: 'voice' };
  const who = () => (KEY[p.sayAs] ? p.sayAs : 'atlas');
  const english = info.voices.filter((v) => /^en/i.test(v.lang));
  const draw = () => {
    const w = who(), on = seg.querySelector(`[data-s="${w}"]`);
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === on));
    if (on) { pill.style.left = on.offsetLeft + 'px'; pill.style.width = on.offsetWidth + 'px'; }
    const auto = w === 'custom' ? 'The system voice' : `Best on this Mac${info[w] ? ` (${info[w]})` : ''}`;
    sel.innerHTML = `<option value="">${auto}</option>${(english.length ? english : info.voices).map((v) => `<option value="${v.name.replace(/"/g, '&quot;')}">${v.name.replace(/</g, '&lt;')} · ${v.lang}</option>`).join('')}`;
    sel.value = p[KEY[w]] || '';
    if (sel.value !== (p[KEY[w]] || '')) { const o = document.createElement('option'); o.value = o.textContent = p[KEY[w]]; sel.appendChild(o); sel.value = p[KEY[w]]; }
    note.textContent = { atlas: 'Atlas words them like a good secretary and says them in his own voice (below). For a richer Mac fallback voice, download Jamie, Daniel or Oliver (Premium or Enhanced, free) in System Settings → Accessibility → Spoken Content.', lyra: 'Lyra says them in a female Mac voice, worded plainly.', custom: 'Plain wording, in the voice you pick.' }[w];
    seg.closest('.set-row').style.setProperty('--who', w === 'custom' ? 'var(--accent)' : PERSONAS[w].color);
    drawEdge();
  };
  // Atlas's speech engine (assist/secretary.js): his Gemini voice (the same as his live one), the Edge neural voice,
  // or the Mac voice only. Gemini falls back to Edge, then the Mac voice; only for Atlas
  const engRow = root.querySelector('.engine-row'), engSel = root.querySelector('.tts-engine');
  const edgeRow = root.querySelector('.edge-row'), edgeNote = root.querySelector('.edge-note'), edgeSel = root.querySelector('.edge-voice');
  const macLabel = root.querySelector('.say-voice-label'), edgeLabel = root.querySelector('.edge-label');
  const ENG = ['gemini', 'edge', 'mac'];
  const eng = () => (ENG.includes(p.atlasEngine) ? p.atlasEngine : p.edgeTts === false ? 'mac' : 'gemini');
  // the voice set for Atlas under Live voice (its field, as typed), else his default in src/personas.js
  const gemVoice = () => root.querySelector(`[data-pref="${PERSONAS.atlas.livePref}"]`)?.value.trim() || p[PERSONAS.atlas.livePref] || PERSONAS.atlas.liveVoice;
  const drawEdge = () => {
    const show = !!info.edge && who() === 'atlas', e = info.engine ? eng() : 'edge';
    engRow.hidden = !(show && info.engine);
    edgeRow.hidden = !show || e === 'mac';
    edgeNote.hidden = !show;
    if (engSel.options[0]) engSel.options[0].textContent = `His Gemini voice, ${gemVoice()} (the same as live)`;
    engSel.value = e;
    edgeLabel.textContent = e === 'gemini' ? 'Edge voice (fallback)' : 'Edge voice';
    macLabel.textContent = show && e !== 'mac' ? 'Mac voice (fallback)' : 'Mac voice';
    edgeNote.textContent = {
      gemini: `Atlas's reminders, alarms, briefs, countdowns, reviews and sweep results in his own Gemini voice (${gemVoice()}), the same one as his live conversation and the Huddle, in a calm, formal manner: change it under Live voice → Atlas and both change. It uses your Gemini key (Google's free tier, ${info.geminiModel || 'its text-to-speech model'}). The text of each sentence Atlas says, and only that sentence, is sent to Google, as with live voice; anything that looks like a password, code or key is said by the Mac voice instead and never sent. When the free tier's limit is reached your paid key is used, if you have added one below. Without one, or if Google is unavailable, the Edge voice says it (that sentence then goes to Microsoft's speech service), and offline the Mac voice below, so reminders and alarms never go silent.`,
      edge: `Atlas's reminders, alarms, briefs, countdowns, reviews and sweep results in Microsoft Edge's free neural voice, as the old Atlas spoke (Ryan, British). The text of each sentence Atlas says, and only that sentence, is sent to Microsoft's speech service; anything that looks like a password, code or key is said by the Mac voice instead. Offline or on any error the Mac voice below says it, so reminders and alarms never go silent. His live voice (and the Huddle) stays Gemini's: pick his Gemini voice to have one voice everywhere.`,
      mac: `Atlas's reminders and alarms in the Mac voice below only: nothing leaves the Mac. His live voice (and the Huddle) stays Gemini's, so he sounds different there; pick his Gemini voice to have one voice everywhere.`,
    }[e];
  };
  if (info.engine) {
    engSel.value = eng();
    engSel.onchange = async () => { p = await bridge.assistPrefs({ atlasEngine: engSel.value }); drawEdge(); };
    // his Gemini voice changed under Live voice: the engine's label and note follow
    root.querySelector(`[data-pref="${PERSONAS.atlas.livePref}"]`)?.addEventListener('change', () => setTimeout(async () => { p = await bridge.assistPrefs(); drawEdge(); }, 150));
    const tb = root.querySelector('.tts-preview');
    tb.onclick = async () => {
      tb.disabled = true;
      const r = await bridge.assistSaySample('engine', engSel.value).catch((e) => ({ ok: false, error: e.message }));
      tb.disabled = false;
      if (!r?.ok) toast(r?.error || 'Could not play a sample.', 'Settings', 7000);
    };
  }
  if (info.edge) {
    edgeSel.innerHTML = info.edge.map(([v, d]) => `<option value="${v}">${d.replace(/</g, '&lt;')}</option>`).join('');
    const cur = p.edgeVoice || info.edgeDefault;
    if (![...edgeSel.options].some((o) => o.value === cur)) { const o = document.createElement('option'); o.value = o.textContent = cur; edgeSel.appendChild(o); }
    edgeSel.value = cur;
    edgeSel.onchange = async () => { p = await bridge.assistPrefs({ edgeVoice: edgeSel.value === info.edgeDefault ? '' : edgeSel.value }); };
    const eb = root.querySelector('.edge-preview');
    eb.onclick = async () => {
      eb.disabled = true;
      const r = await bridge.assistSaySample('edge', edgeSel.value).catch((e) => ({ ok: false, error: e.message }));
      eb.disabled = false;
      if (!r?.ok) toast(r?.error || 'Could not play a sample.', 'Settings', 6000);
    };
  }
  seg.querySelectorAll('button').forEach((b) => (b.onclick = async () => { p = await bridge.assistPrefs({ sayAs: b.dataset.s }); draw(); }));
  sel.onchange = async () => { p = await bridge.assistPrefs({ [KEY[who()]]: sel.value }); };
  root.querySelector('.say-preview').onclick = async () => {
    const r = await bridge.assistSaySample(who(), sel.value).catch((e) => ({ ok: false, error: e.message }));
    if (!r?.ok) toast(r?.error || 'Could not play a sample.', 'Settings', 4000);
  };
  requestAnimationFrame(draw);
}

// Settings → Assistant → Scheduled emails (assist/outbox.js): view and cancel, redrawn while Settings is open
function wireOutbox(root, toast) {
  const host = root.querySelector('.outbox-list');
  if (!bridge.assistOutbox) { root.querySelector('.outbox-set').hidden = true; return; }
  const STATE = { scheduled: 'Waiting', sending: 'Sending', sent: 'Sent', missed: 'Missed, not sent', failed: 'Failed', unknown: 'May not have sent', cancelled: 'Cancelled' };
  const open = new Set();
  let seen = '';
  const draw = async () => {
    const r = await bridge.assistOutbox().catch((e) => ({ ok: false, error: e.message }));
    const key = JSON.stringify(r);
    if (key === seen) return;
    seen = key;
    if (!r.ok) return host.replaceChildren(el('small', 'acct-note', r.error));
    if (!r.result.length) return host.replaceChildren(el('small', 'acct-note', 'None waiting.'));
    host.replaceChildren(...r.result.map((m) => {
      const item = el('div'), row = el('div', 'set-row'), btns = el('div', 'acct-btns'), view = el('button', 'btn', 'View');
      const full = el('div', 'confirm-text scroll', `From: ${m.from_name ? `${m.from_name} <${m.from}>` : m.from}\nTo: ${m.to}${m.cc ? `\nCc: ${m.cc}` : ''}\nSubject: ${m.subject || '(none)'}${m.error ? `\nProblem: ${m.error}` : ''}\n\n${m.body}`);
      full.hidden = !open.has(m.id);
      view.onclick = () => { full.hidden = !full.hidden; open[full.hidden ? 'delete' : 'add'](m.id); };
      btns.append(view);
      if (['scheduled', 'missed'].includes(m.status)) {
        const cancel = el('button', 'btn', 'Cancel');
        let sure = false;
        cancel.onclick = async () => {
          if (!sure) { sure = true; cancel.textContent = 'Really cancel?'; return; }
          const c = await bridge.assistOutboxCancel(m.id);
          toast(c.ok ? c.result : c.error, 'Mail', 5000);
          draw();
        };
        btns.append(cancel);
      }
      row.append(el('span', '', STATE[m.status] || m.status), el('small', '', `${m.subject || '(no subject)'} · ${m.to} · ${m.send_when}`), btns);
      item.append(row, full);
      return item;
    }));
  };
  const t = setInterval(() => (host.isConnected ? draw() : clearInterval(t)), 5000);
  draw();
}

// Settings → Assistant → Reply drafts (assist/replies.js): what happened to each email of the last two weeks
function wireReplies(root) {
  const host = root.querySelector('.replies-list');
  if (!bridge.assistRepliesStatus) { root.querySelector('.replies-set').hidden = true; return; }
  const STATE = { new: 'To draft', redraft: 'Redrafting', waiting: 'Waiting for you', sending: 'Sending', sent: 'Sent', declined: 'Not allowed', skipped: 'No draft', stopped: 'Do not contact', failed: 'Failed', unknown: 'May not have sent' };
  let seen = '';
  const draw = async () => {
    const r = await bridge.assistRepliesStatus().catch((e) => ({ ok: false, error: e.message }));
    const key = JSON.stringify(r);
    if (key === seen) return;
    seen = key;
    if (!r.ok) return host.replaceChildren(el('small', 'acct-note', r.error));
    const s = r.result;
    host.replaceChildren(...(s.trouble ? [el('small', 'acct-note', `The mail could not be read: ${s.trouble}`)] : []),
      ...(s.items.length ? s.items.map((m) => { const row = el('div', 'set-row', ''); row.append(el('span', '', STATE[m.status] || m.status), el('small', '', `${m.from} · ${m.subject || '(no subject)'}${m.why ? ` · ${m.why}` : ''}`)); return row; }) : [el('small', 'acct-note', 'Nothing yet.')]));
  };
  const t = setInterval(() => (host.isConnected ? draw() : clearInterval(t)), 5000);
  draw();
}

// Settings → Assistant → Vault gardener (assist/gardener.js): what the last run changed, run it now, undo it
function wireGardener(root, toast) {
  const note = root.querySelector('.gardener-note'), go = root.querySelector('.gardener-run'), back = root.querySelector('.gardener-undo');
  if (!bridge.assistRun) return;
  const ask = async (name) => {
    const r = await bridge.assistRun(name, {});
    if (r.error) throw new Error(/Unknown tool/.test(r.error) ? 'Rebuild Orbit once to start the gardener: General → Rebuild.' : r.error);
    return r.result;
  };
  let acting = false;
  const draw = async () => {
    try {
      const v = JSON.parse(await ask('gardener_view')); // (tools answer in text)
      if (acting) return;
      note.textContent = v.working ? 'Reading the day and filing it…' : [v.last, v.error ? `The last try failed: ${v.error}.` : ''].filter(Boolean).join(' ');
      go.disabled = v.working; back.hidden = !v.can_undo; back.disabled = v.working;
    } catch (e) { note.textContent = e.message; go.disabled = true; back.hidden = true; }
  };
  const act = (name) => async () => {
    acting = true; go.disabled = back.disabled = true;
    if (name === 'gardener_run') note.textContent = 'Reading the day and filing it…';
    try { toast(await ask(name), 'Vault gardener', 7000); } catch (e) { toast(e.message, 'Vault gardener', 9000); }
    acting = false; draw();
  };
  go.onclick = act('gardener_run'); back.onclick = act('gardener_undo');
  const t = setInterval(() => (root.isConnected ? acting || draw() : clearInterval(t)), 5000);
  draw();
}

const SECRETS = { google: ['google.clientId', 'google.clientSecret'], icloud: ['icloud.appleId', 'icloud.appPassword'], phone: ['ntfy.topic'], lyra: ['gemini.apiKey'], paid: ['gemini.paidKey'] };
// Lyra's free-tier use today (assist/lyra.js counts it), redrawn while Settings is open
function lyraUsage(root) {
  const el = root.querySelector('.lyra-usage');
  if (!el || !bridge.lyraUsage) return;
  const n = (x) => Math.round(x || 0).toLocaleString();
  const tick = async () => {
    if (!el.isConnected) return clearInterval(t);
    bridge.geminiStatus?.().then((g) => { root.querySelector('.paid-now').textContent = g.saved ? `${geminiLine(g)}${g.spent == null ? '' : ` Estimated this month: $${g.spent.toFixed(2)} of $${g.limit.toFixed(2)}.`}` : ''; }, () => {});
    const u = await bridge.lyraUsage().catch(() => null);
    if (!u) return;
    const lim = u.limits || {};
    el.textContent = [
      `${u.today.sessions} conversation${u.today.sessions === 1 ? '' : 's'}, ${u.today.minutes} min`,
      `${n(u.today.connections)}${lim.rpd ? ` of ${lim.rpd}` : ''} connections`,
      `${n(u.today.tokens)} tokens (${n(u.tokensThisMinute)}${lim.tpm ? ` of ${n(lim.tpm)}` : ''} this minute)`,
      `last 7 days: ${u.week.sessions} conversations, ${u.week.minutes} min`,
    ].join(' · ') + (lim.rpd ? '' : ` · no free-tier figures known for ${u.model}`);
  };
  const t = setInterval(tick, 5000);
  tick();
}
function wireAssist(root, toast) {
  if (!bridge.assistSecrets) { root.querySelectorAll('.accounts, .assist').forEach((g) => (g.hidden = true)); return; } // browser preview
  const note = (k, text, bad) => { const n = root.querySelector(`[data-note="${k}"]`); if (n) { n.textContent = text; n.style.color = bad ? '#ff8a9e' : 'var(--faint)'; } };
  const imp = root.querySelector('.g-import');
  const importClient = async () => {
    const r = await bridge.assistGoogleImportClient();
    if (r.ok) toast('Google client imported into the keychain.', 'Settings', 2500);
    return r;
  };
  const draw = async () => {
    let s = await bridge.assistSecrets(), failed = '';
    imp.hidden = !(await bridge.assistGoogleClientFile?.());
    // nothing saved yet and the file is there: take it without being asked (signing in stays with the user)
    if (!imp.hidden && !(s['google.clientId'] && s['google.clientSecret'])) {
      const r = await importClient();
      if (r.ok) s = await bridge.assistSecrets(); else failed = r.error;
    }
    root.querySelectorAll('[data-secret]').forEach((i) => { i.value = ''; i.placeholder = s[i.dataset.secret] ? 'Saved in keychain' : 'Not set'; });
    note('google', s['google.refreshToken'] ? 'Signed in to Google.' : s['google.clientId'] && s['google.clientSecret'] ? 'Client saved. Sign in to connect.' : 'Make an OAuth client (type: Desktop app) in Google Cloud Console, paste its ID and secret, Save, then Sign in. The steps are in “Read me first”, which came with Orbit.');
    if (failed) note('google', failed, true);
    note('icloud', s['icloud.appleId'] && s['icloud.appPassword'] ? 'Saved. Press Test to check the sign-in.' : 'Make an app-specific password at account.apple.com → Sign-In and Security.');
    if (root.querySelector('[data-note="phone"]')) note('phone', s['ntfy.topic'] ? 'Saved.' : 'Subscribe to a long, private topic name in the ntfy phone app, then enter the same name here.');
    note('lyra', s['gemini.apiKey'] ? 'Saved. Press Test to check it (free: it uses none of your allowance).' : 'Make a free key in Google AI Studio (Get a key), paste it here and Save.');
    note('paid', s['gemini.paidKey'] ? 'Saved. Used only while the free key is out of allowance or rate limited; then Orbit goes back to the free one. Test costs nothing.' : 'Optional: a key from a second Google project with billing on, used only while the free key is out of allowance.');
  };
  lyraUsage(root);
  root.querySelector('.lyra-get').onclick = () => bridge.openExternal('https://aistudio.google.com/apikey');
  draw();
  root.querySelectorAll('[data-save]').forEach((b) => (b.onclick = async () => {
    for (const key of SECRETS[b.dataset.save]) {
      const v = root.querySelector(`[data-secret="${key}"]`)?.value.trim();
      if (!v) continue;
      const r = await bridge.assistSetSecret(key, v);
      if (!r.ok) { toast(r.error, 'Keychain', 7000); return; }
    }
    toast('Saved in the keychain.', 'Settings', 2200); draw();
  }));
  root.querySelectorAll('[data-clear]').forEach((b) => (b.onclick = async () => { for (const key of SECRETS[b.dataset.clear]) await bridge.assistSetSecret(key, ''); toast('Removed from the keychain.', 'Settings', 2200); draw(); }));
  root.querySelectorAll('[data-test]').forEach((b) => (b.onclick = async () => { note(b.dataset.test, 'Checking…'); const r = await bridge.assistTest(b.dataset.test); note(b.dataset.test, r.ok ? r.text : r.error, !r.ok); }));
  imp.onclick = async () => { const r = await importClient(); if (r.ok) draw(); else note('google', r.error, true); };
  root.querySelector('.g-in').onclick = async () => {
    note('google', 'Finish signing in in your browser…');
    const r = await bridge.assistGoogleSignIn();
    if (r.ok) { toast('Signed in to Google.', 'Settings', 2500); draw(); } else note('google', r.error, true);
  };
  root.querySelector('.g-out').onclick = async () => { await bridge.assistGoogleSignOut(); draw(); };
  // preferences
  bridge.assistPrefs().then((p) => {
    root.querySelectorAll('[data-pref]').forEach((i) => {
      i.value = p[i.dataset.pref] ?? '';
      i.addEventListener('change', () => bridge.assistPrefs({ [i.dataset.pref]: i.type === 'number' ? +i.value : i.value.trim() }));
    });
    root.querySelectorAll('[data-pref-n]').forEach((i) => { // a numeric choice (the weekly review's day)
      i.value = String(p[i.dataset.prefN] ?? '');
      i.addEventListener('change', () => bridge.assistPrefs({ [i.dataset.prefN]: +i.value }));
    });
    root.querySelectorAll('[data-pref-t]').forEach((t) => {
      const k = t.dataset.prefT;
      t.classList.toggle('on', !!p[k]);
      t.onclick = async () => { const n = await bridge.assistPrefs({ [k]: !t.classList.contains('on') }); t.classList.toggle('on', !!n[k]); };
    });
  });
}
