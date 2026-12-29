// Comet's small native helper: the few things Electron can't do on a Mac. Orbit compiles it once (comet/helper.js) and
// talks to it in JSON lines over stdin and stdout; it has no windows, no network and writes no files.
//  - the hotkey, with key-up as well as key-down (Carbon hot keys need no permission and keep the key from the app)
//  - where the pointer is, only as it moves, and whether it is hidden; and clicks and Esc, only while asked for
//  - speech to text on this Mac (SFSpeechRecognizer), the microphone open only while the key is held
//  - a picture of a screen (ScreenCaptureKit), without Comet's own overlay, blocked apps or password fields
//  - the names and places of controls in the app in front (Accessibility), never what is typed in them
// macOS counts it as part of Orbit, so it uses Orbit's own permissions.
import AppKit
import ApplicationServices
import AVFoundation
import Carbon.HIToolbox
import CoreAudio
import IOKit
import ScreenCaptureKit
import Speech

typealias JSON = [String: Any]

// ---------------------------------------------------------------- talking to Orbit
enum Out {
    static let lock = NSLock()
    static func send(_ o: JSON) {
        guard JSONSerialization.isValidJSONObject(o), var d = try? JSONSerialization.data(withJSONObject: o) else { return }
        d.append(10)
        lock.lock()
        defer { lock.unlock() }
        FileHandle.standardOutput.write(d)
    }
    static func reply(_ id: Int, _ o: JSON) {
        var r = o
        r["id"] = id
        if r["ok"] == nil { r["ok"] = true }
        send(r)
    }
    static func fail(_ id: Int, _ error: String, _ more: JSON = [:]) {
        var r = more
        r["ok"] = false
        r["error"] = error
        reply(id, r)
    }
}
func int(_ v: Any?) -> Int { (v as? NSNumber)?.intValue ?? 0 }
func num(_ v: Any?) -> Double { (v as? NSNumber)?.doubleValue ?? 0 }
func flag(_ v: Any?) -> Bool { (v as? NSNumber)?.boolValue ?? false }

// the pointer, with the origin at the main screen's top left (as Electron and Accessibility count)
func pointer() -> CGPoint { CGEvent(source: nil)?.location ?? .zero }

// ---------------------------------------------------------------- the hotkey
enum Hotkey {
    static var refs: [EventHotKeyRef] = []
    static var escRef: EventHotKeyRef?
    static var installed = false
    static var code = 0
    static var held = false
    static var watch: Timer?
    static var seen = false
    static var up = 0
    // a modifier held by itself
    static var alone = 0
    static var monitors: [Any] = []
    static var pending: DispatchWorkItem?
    static var lastTap = Date.distantPast
    static let signature: OSType = 0x4F434D54 // 'OCMT'

    static func install() {
        if installed { return }
        installed = true
        let spec = [
            EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed)),
            EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyReleased)),
        ]
        InstallEventHandler(GetApplicationEventTarget(), { _, event, _ -> OSStatus in
            guard let event = event else { return noErr }
            var id = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &id)
            Hotkey.fired(id.id, down: GetEventKind(event) == UInt32(kEventHotKeyPressed))
            return noErr
        }, spec.count, spec, nil, nil)
    }
    static func register(_ code: Int, _ mods: Int, _ id: UInt32) -> EventHotKeyRef? {
        var ref: EventHotKeyRef?
        let s = RegisterEventHotKey(UInt32(code), UInt32(mods), EventHotKeyID(signature: signature, id: id), GetApplicationEventTarget(), 0, &ref)
        return s == noErr ? ref : nil
    }
    static func clear() {
        refs.forEach { UnregisterEventHotKey($0) }
        refs = []
        monitors.forEach { NSEvent.removeMonitor($0) }
        monitors = []
        pending?.cancel()
        pending = nil
        watch?.invalidate()
        held = false
        alone = 0
    }
    // 1: ask, 2 (with Shift): dictate, 3: Esc
    static func set(code c: Int, mods: Int) -> Bool {
        clear()
        install()
        code = c
        guard let a = register(c, mods, 1) else { return false }
        refs.append(a)
        if let b = register(c, mods | shiftKey, 2) { refs.append(b) }
        return true
    }
    static func fired(_ id: UInt32, down: Bool) {
        if id == 3 { if down { Out.send(["ev": "esc"]) }; return }
        if down { press(dictate: id == 2) } else { release() }
    }
    static func press(dictate: Bool) {
        if held { return }
        held = true
        let p = pointer()
        Out.send(["ev": "down", "dictate": dictate, "x": p.x, "y": p.y])
        if alone != 0 { return }
        // a key-up can get lost (the screen locks, a password box takes the keyboard): also look at the key itself.
        // Believed only once it has been seen down, in case macOS won't say.
        seen = false
        up = 0
        watch?.invalidate()
        watch = Timer.scheduledTimer(withTimeInterval: 0.08, repeats: true) { _ in
            if CGEventSource.keyState(.combinedSessionState, key: CGKeyCode(code)) { seen = true; up = 0; return }
            up += 1
            if seen && up >= 2 { release() }
        }
    }
    static func release() {
        watch?.invalidate()
        if !held { return }
        held = false
        Out.send(["ev": "up"])
    }

    // Right ⌥ or right ⌘ by itself. It only counts once held a moment with nothing else pressed, so ⌥3 still types #.
    // Two quick taps are the "tap". Needs Accessibility.
    static func set(alone key: Int) -> Bool {
        clear()
        guard AXIsProcessTrusted() else { return false }
        alone = key
        let bit: UInt = key == 61 ? 0x40 : 0x10 // the right-hand key's own bit in the event's flags
        let m = NSEvent.addGlobalMonitorForEvents(matching: [.flagsChanged, .keyDown]) { e in
            if e.type == .keyDown {
                pending?.cancel()
                pending = nil
                lastTap = .distantPast
                if held { held = false; Out.send(["ev": "abort"]) }
                return
            }
            guard Int(e.keyCode) == key else { return }
            if e.modifierFlags.rawValue & bit != 0 {
                let dictate = e.modifierFlags.contains(.shift)
                let w = DispatchWorkItem { pending = nil; press(dictate: dictate) }
                pending = w
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.16, execute: w)
            } else if let w = pending {
                w.cancel()
                pending = nil
                if Date().timeIntervalSince(lastTap) < 0.4 { lastTap = .distantPast; Out.send(["ev": "tap"]) } else { lastTap = Date() }
            } else { release() }
        }
        if let m = m { monitors.append(m) }
        return m != nil
    }

    // Esc: only watched when Orbit has Accessibility (the app in front still gets it). Otherwise the key is taken for as
    // long as Orbit asks, which is only while Comet is busy.
    static func esc(_ on: Bool) {
        if let r = escRef { UnregisterEventHotKey(r); escRef = nil }
        if on && !AXIsProcessTrusted() { install(); escRef = register(kVK_Escape, 0, 3) }
    }
}

// ---------------------------------------------------------------- the pointer, clicks and Esc
enum Mouse {
    static var moves: Any?
    static var clicks: Any?
    static var keys: Any?
    static var last = 0.0
    static var trailing = false
    // held while following: keeps macOS from napping this process, which would hold up its timers
    static var awake: NSObjectProtocol?

    static var cursorWatch: Timer?
    static var gone = false
    // CGCursorIsVisible is deprecated, so it is looked up by name: if macOS drops it, this just never reports
    static let visible: (@convention(c) () -> Int32)? = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGCursorIsVisible")
        .map { unsafeBitCast($0, to: (@convention(c) () -> Int32).self) }

    static func follow(_ on: Bool) {
        if let m = moves { NSEvent.removeMonitor(m); moves = nil }
        cursorWatch?.invalidate()
        cursorWatch = nil
        if let a = awake { ProcessInfo.processInfo.endActivity(a); awake = nil }
        guard on else { return }
        awake = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Comet follows the pointer")
        // nothing announces a hidden pointer, so it is looked at a few times a second; only a change is reported
        if let visible = visible {
            let t = Timer.scheduledTimer(withTimeInterval: 0.4, repeats: true) { _ in
                let now = visible() == 0
                if now == gone { return }
                gone = now
                Out.send(["ev": "cursor", "hidden": now])
            }
            t.tolerance = 0.1
            cursorWatch = t
        }
        moves = NSEvent.addGlobalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged]) { _ in moved() }
        send()
    }
    static func send() {
        last = ProcessInfo.processInfo.systemUptime
        let p = pointer()
        Out.send(["ev": "m", "x": p.x, "y": p.y])
    }
    // enough for a 120 Hz screen (the limit is a little above, so reports at 120 or 125 a second pass straight through),
    // and always the last place it stopped
    static func moved() {
        let wait = 1.0 / 144 - (ProcessInfo.processInfo.systemUptime - last)
        if wait <= 0 { send(); return }
        if trailing { return }
        trailing = true
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { trailing = false; if moves != nil { send() } }
    }
    // during a walkthrough: that something was clicked, or Return pressed; not what
    static func watchClicks(_ on: Bool) {
        if let m = clicks { NSEvent.removeMonitor(m); clicks = nil }
        guard on else { return }
        clicks = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseUp, .keyDown]) { e in
            if e.type == .keyDown && Int(e.keyCode) != kVK_Return && Int(e.keyCode) != kVK_ANSI_KeypadEnter { return }
            Out.send(["ev": "click"])
        }
    }
    // set up afresh each time: one made before Accessibility was allowed never hears anything
    static func watchEsc() {
        if let k = keys { NSEvent.removeMonitor(k) }
        keys = NSEvent.addGlobalMonitorForEvents(matching: .keyDown) { e in
            if Int(e.keyCode) == kVK_Escape { Out.send(["ev": "esc"]) }
        }
    }
}

// ---------------------------------------------------------------- the microphone
// One microphone, chosen by name and set up ready to start. It is not an AVAudioEngine: that follows whichever devices
// are the default, and crashed (inside AVAudioIOUnit's own listener) while Bluetooth headphones were flipping between
// music and call mode. Making a new one each time they changed may also have been what kept them flipping. This one
// listens to no changes at all.
final class Mic: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate {
    static let work = DispatchQueue(label: "comet.mic", qos: .userInteractive)     // starting and stopping, which take a moment, in order
    private static let sound = DispatchQueue(label: "comet.sound", qos: .userInteractive)
    let device: AVCaptureDevice
    private let session = AVCaptureSession()
    private var heard: ((CMSampleBuffer) -> Void)? // only on the sound queue

    init(_ device: AVCaptureDevice) throws {
        self.device = device
        super.init()
        let input = try AVCaptureDeviceInput(device: device), output = AVCaptureAudioDataOutput()
        output.audioSettings = [AVFormatIDKey: kAudioFormatLinearPCM, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 32,
                                AVLinearPCMIsFloatKey: true, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false]
        output.setSampleBufferDelegate(self, queue: Mic.sound)
        guard session.canAddInput(input), session.canAddOutput(output) else {
            throw NSError(domain: "comet", code: 1, userInfo: [NSLocalizedDescriptionKey: "\(device.localizedName) can't be used"])
        }
        session.addInput(input)
        session.addOutput(output)
    }
    // done(whether it is on), on the main thread
    func start(_ each: @escaping (CMSampleBuffer) -> Void, _ done: @escaping (Bool) -> Void) {
        Mic.sound.sync { heard = each }
        Mic.work.async { [self] in
            session.startRunning()
            let on = session.isRunning
            DispatchQueue.main.async { done(on) }
        }
    }
    func stop() {
        Mic.sound.sync { heard = nil }
        Mic.work.async { [self] in session.stopRunning() }
    }
    func captureOutput(_ output: AVCaptureOutput, didOutput b: CMSampleBuffer, from connection: AVCaptureConnection) { heard?(b) }

    static func bluetooth(_ d: AVCaptureDevice) -> Bool {
        let t = UInt32(bitPattern: d.transportType)
        return t == kAudioDeviceTransportTypeBluetooth || t == kAudioDeviceTransportTypeBluetoothLE
    }
    // the one chosen in System Settings; but when that is Bluetooth headphones, the Mac's own, because opening theirs
    // turns what they are playing into a phone call. (With the lid shut the Mac's own hears nothing, so theirs it is.)
    static func pick() -> AVCaptureDevice? {
        guard let chosen = AVCaptureDevice.default(for: .audio) else { return nil }
        guard bluetooth(chosen), !lidShut() else { return chosen }
        let all = AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone], mediaType: .audio, position: .unspecified).devices
        return all.first { UInt32(bitPattern: $0.transportType) == kAudioDeviceTransportTypeBuiltIn } ?? chosen
    }
    private static func lidShut() -> Bool {
        let power = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("IOPMrootDomain"))
        guard power != 0 else { return false }
        defer { IOObjectRelease(power) }
        return IORegistryEntryCreateCFProperty(power, "AppleClamshellState" as CFString, kCFAllocatorDefault, 0)?.takeRetainedValue() as? Bool ?? false
    }
}

// ---------------------------------------------------------------- speech to text, on this Mac
final class Listener {
    static let shared = Listener()
    // set up ahead (while Comet is on, this helper runs), so a key press goes straight to listening: setting one up on
    // the press lost the first 150–300 ms of speech. Not started, so the microphone is off.
    private var mic: Mic?
    private var open = false
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var recogniser: SFSpeechRecognizer?
    private var locale = ""
    private var turn = 0
    private var stopId: Int?
    private var text = ""
    private var levelAt = 0.0

    static func authorise(_ done: @escaping (String?) -> Void) {
        let finish = { (e: String?) in DispatchQueue.main.async { done(e) } }
        SFSpeechRecognizer.requestAuthorization { s in
            guard s == .authorized else { return finish("speech") }
            AVCaptureDevice.requestAccess(for: .audio) { ok in finish(ok ? nil : "microphone") }
        }
    }
    static func make(_ wanted: String) -> SFSpeechRecognizer? {
        let ids = [wanted, Locale.current.identifier, "en-GB", "en-US"].filter { !$0.isEmpty }
        for id in ids { if let r = SFSpeechRecognizer(locale: Locale(identifier: id)) { return r } }
        return nil
    }

    static var allowed: Bool {
        SFSpeechRecognizer.authorizationStatus() == .authorized && AVCaptureDevice.authorizationStatus(for: .audio) == .authorized
    }
    // the microphone to use now: the one set up already, unless another has been chosen or plugged in since. This is
    // looked at on each press, never when macOS reports a change, so a change can't set off another.
    private func ready() throws -> Mic? {
        guard let d = Mic.pick() else { mic = nil; return nil }
        if let m = mic, m.device.uniqueID == d.uniqueID, m.device.isConnected { return m }
        let m = try Mic(d)
        mic = m
        return m
    }
    // only once both are allowed (this never asks), and never Bluetooth headphones: they are left alone until the key is held
    func warm() {
        guard !open, Listener.allowed, let d = Mic.pick(), !Mic.bluetooth(d) else { return }
        _ = try? ready()
    }

    func start(_ id: Int, _ wanted: String) {
        turn += 1
        let mine = turn
        teardown()
        text = ""
        if Listener.allowed { // already allowed: no round trip through macOS's permission calls
            do { try begin(id, wanted, mine) } catch { teardown(); Out.fail(id, "The microphone would not start: \(error.localizedDescription)") }
            return
        }
        Listener.authorise { missing in
            if let m = missing { return Out.fail(id, "permission", ["need": m]) }
            guard mine == self.turn else { return Out.fail(id, "stopped") } // let go while macOS was asking
            do { try self.begin(id, wanted, mine) } catch { self.teardown(); Out.fail(id, "The microphone would not start: \(error.localizedDescription)") }
        }
    }
    private func begin(_ id: Int, _ wanted: String, _ mine: Int) throws {
        if recogniser == nil || locale != wanted { recogniser = Listener.make(wanted); locale = wanted }
        guard let rec = recogniser, rec.isAvailable else { return Out.fail(id, "macOS speech recognition is not available. Turn on Dictation in System Settings → Keyboard, so it downloads your language.") }
        guard let m = try ready() else { return Out.fail(id, "No microphone was found.") }
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        req.taskHint = .dictation
        req.addsPunctuation = true
        if rec.supportsOnDeviceRecognition { req.requiresOnDeviceRecognition = true }
        open = true
        request = req
        task = rec.recognitionTask(with: req) { [weak self] result, error in
            DispatchQueue.main.async {
                guard let self = self, mine == self.turn else { return }
                if let r = result {
                    self.text = r.bestTranscription.formattedString
                    Out.send(["ev": "heard", "text": self.text])
                }
                if error != nil || result?.isFinal == true { self.finish(final: result?.isFinal == true) }
            }
        }
        m.start({ [weak self] b in
            req.appendAudioSampleBuffer(b)
            self?.level(b)
        }, { [weak self] on in
            guard let self = self, mine == self.turn else { return Out.fail(id, "stopped") } // let go while it was starting
            if on { return Out.reply(id, ["onDevice": rec.supportsOnDeviceRecognition]) }
            self.teardown()
            self.mic = nil // a new one next time
            Out.fail(id, "The microphone would not start.")
        })
    }
    private func level(_ b: CMSampleBuffer) {
        let now = ProcessInfo.processInfo.systemUptime
        guard now - levelAt > 0.05, let block = CMSampleBufferGetDataBuffer(b) else { return }
        let count = CMBlockBufferGetDataLength(block) / MemoryLayout<Float>.size
        guard count > 0 else { return }
        var ch = [Float](repeating: 0, count: count)
        guard CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: count * MemoryLayout<Float>.size, destination: &ch) == noErr else { return }
        levelAt = now
        var sum: Float = 0
        for v in ch { sum += v * v }
        let rms = Double((sum / Float(count)).squareRoot())
        Out.send(["ev": "level", "v": min(1, rms * 9)])
    }
    // the key came up: the microphone goes off now, and the text follows (or the best there is after 0.9 s)
    func stop(_ id: Int) {
        guard request != nil else { turn += 1; return Out.reply(id, ["text": text, "final": false]) }
        stopId = id
        silence()
        request?.endAudio()
        let mine = turn
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) { if mine == self.turn { self.finish(final: false) } }
    }
    private func finish(final: Bool) {
        guard let id = stopId else { if !final { silence() }; return } // ended by itself: the answer waits for key-up
        stopId = nil
        turn += 1
        Out.reply(id, ["text": text, "final": final])
        teardown()
    }
    func cancel() { turn += 1; if let id = stopId { stopId = nil; Out.fail(id, "stopped") }; teardown() }
    private func silence() {
        guard open else { return }
        open = false
        mic?.stop()
        if let m = mic, Mic.bluetooth(m.device) { mic = nil } // let go of, so the headphones go back to music
    }
    private func teardown() { silence(); task?.cancel(); task = nil; request = nil; stopId = nil }
}

// ---------------------------------------------------------------- the app in front, and the blocklist
struct Front {
    let pid: pid_t, name: String, bundle: String
    static func now() -> Front {
        let a = NSWorkspace.shared.frontmostApplication
        return Front(pid: a?.processIdentifier ?? 0, name: a?.localizedName ?? "", bundle: a?.bundleIdentifier ?? "")
    }
    var json: JSON { ["app": name, "bundle": bundle] }
}
// the same rule as isBlocked in comet/logic.js
func blocked(_ list: [String], _ name: String, _ bundle: String) -> Bool {
    let n = name.lowercased(), b = bundle.lowercased()
    return list.contains { $0 == n || $0 == b || ($0.contains(".") && b.hasPrefix($0 + ".")) }
}

// ---------------------------------------------------------------- Accessibility: names and places of controls
enum Access {
    static let queue = DispatchQueue(label: "comet.access", qos: .userInitiated)
    static let names = [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute,
                        "AXPlaceholderValue", kAXPositionAttribute, kAXSizeAttribute, kAXChildrenAttribute]
    static let controls: Set<String> = ["AXButton", "AXLink", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXMenuButton", "AXMenuItem", "AXMenuBarItem",
                                        "AXTextField", "AXTextArea", "AXComboBox", "AXSlider", "AXIncrementor", "AXDisclosureTriangle", "AXTab", "AXImage",
                                        "AXCell", "AXRow", "AXDockItem", "AXStaticText", "AXHeading", "AXColorWell", "AXSwitch", "AXToggle"]

    struct Node { let role: String, sub: String, label: String, frame: CGRect, children: [AXUIElement] }

    static func value(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
        var v: CFTypeRef?
        return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
    }
    static func element(_ e: AXUIElement, _ name: String) -> AXUIElement? {
        guard let v = value(e, name), CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
        return (v as! AXUIElement)
    }
    static func read(_ e: AXUIElement) -> Node? {
        var out: CFArray?
        guard AXUIElementCopyMultipleAttributeValues(e, names as CFArray, AXCopyMultipleAttributeOptions(rawValue: 0), &out) == .success,
              let a = out as? [AnyObject], a.count == names.count, let role = a[0] as? String else { return nil }
        var at = CGPoint.zero, size = CGSize.zero
        if CFGetTypeID(a[6]) == AXValueGetTypeID() { AXValueGetValue(a[6] as! AXValue, .cgPoint, &at) }
        if CFGetTypeID(a[7]) == AXValueGetTypeID() { AXValueGetValue(a[7] as! AXValue, .cgSize, &size) }
        var label = ""
        for i in 2...5 { if let s = a[i] as? String, !s.isEmpty { label = s; break } }
        // the words of a plain piece of text are its value. No other element's value is ever read: that is what was typed
        if label.isEmpty && role == "AXStaticText", let s = value(e, kAXValueAttribute) as? String { label = s }
        return Node(role: role, sub: a[1] as? String ?? "", label: String(label.prefix(80)), frame: CGRect(origin: at, size: size), children: a[8] as? [AXUIElement] ?? [])
    }
    static func secure(_ n: Node) -> Bool { n.sub == (kAXSecureTextFieldSubrole as String) }

    // the front window and the menu bar, broadest first, until the time is up
    static func scan(_ pid: pid_t, ms: Double, most: Int, onlySecure: Bool = false) -> (els: [JSON], secure: [CGRect]) {
        guard pid != 0, AXIsProcessTrusted() else { return ([], []) }
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 0.25)
        AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue) // Electron apps show their controls only when asked
        let until = ProcessInfo.processInfo.systemUptime + ms / 1000
        var queue: [AXUIElement] = [], els: [JSON] = [], hidden: [CGRect] = []
        if let w = element(app, kAXFocusedWindowAttribute) ?? element(app, kAXMainWindowAttribute) { queue.append(w) }
        if !onlySecure, let bar = element(app, kAXMenuBarAttribute), let items = value(bar, kAXChildrenAttribute) as? [AXUIElement] { queue += items }
        var i = 0
        while i < queue.count && els.count < most && ProcessInfo.processInfo.systemUptime < until {
            let e = queue[i]
            i += 1
            guard let n = read(e) else { continue }
            if secure(n) { hidden.append(n.frame) }
            if !onlySecure && controls.contains(n.role) && n.frame.width > 2 && n.frame.height > 2 { els.append(json(n)) }
            // a closed menu's items have no place on screen
            if n.role == "AXMenuBarItem" && !flag(value(e, kAXSelectedAttribute)) { continue }
            if queue.count < 6000 { queue += n.children }
        }
        return (els, hidden)
    }
    static func json(_ n: Node) -> JSON {
        // a control with no name of its own often holds its words in a piece of text inside it
        var label = n.label
        if label.isEmpty { for c in n.children.prefix(4) { if let k = read(c), !k.label.isEmpty { label = k.label; break } } }
        let f = n.frame
        return ["role": n.role, "label": label, "x": f.minX, "y": f.minY, "w": f.width, "h": f.height]
    }
    // what is at a point, whichever app it belongs to (the Dock, the menu bar's icons), and what holds it
    static func at(_ x: Double, _ y: Double) -> [JSON] {
        guard AXIsProcessTrusted() else { return [] }
        let orbit = getppid(), front = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
        func hit(_ root: AXUIElement) -> AXUIElement? {
            AXUIElementSetMessagingTimeout(root, 0.25)
            var e: AXUIElement?
            return AXUIElementCopyElementAtPosition(root, Float(x), Float(y), &e) == .success ? e : nil
        }
        var found = hit(AXUIElementCreateSystemWide())
        // Comet's own see-through overlay belongs to Orbit: look underneath it
        if let f = found, front != orbit, front != 0 {
            var pid: pid_t = 0
            AXUIElementGetPid(f, &pid)
            if pid == orbit { found = hit(AXUIElementCreateApplication(front)) }
        }
        var out: [JSON] = []
        for _ in 0..<5 {
            guard let e = found, let n = read(e) else { break }
            if controls.contains(n.role) && n.frame.width > 2 && n.frame.height > 2 { out.append(json(n)) }
            found = element(e, kAXParentAttribute)
        }
        return out
    }
    // whether the keyboard is in a password field, or in somewhere that takes text
    static func focus() -> JSON {
        var r = Front.now().json
        let held = NSEvent.modifierFlags.intersection([.command, .option, .control, .shift])
        r["mods"] = !held.isEmpty
        r["trusted"] = AXIsProcessTrusted()
        let guarded = IsSecureEventInputEnabled()
        r["secure"] = guarded
        guard AXIsProcessTrusted() else { return r }
        let sys = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(sys, 0.4)
        guard let e = element(sys, kAXFocusedUIElementAttribute), let n = read(e) else { return r }
        // the field itself says; a terminal can hold "secure input" on for other reasons
        r["secure"] = secure(n)
        r["role"] = n.role
        var can = DarwinBoolean(false)
        AXUIElementIsAttributeSettable(e, kAXSelectedTextAttribute as CFString, &can)
        r["editable"] = can.boolValue || ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"].contains(n.role)
        return r
    }
}

// ---------------------------------------------------------------- pictures of the screen
enum Camera {
    static func take(_ id: Int, _ req: JSON) {
        guard CGPreflightScreenCaptureAccess() else {
            CGRequestScreenCaptureAccess()
            return Out.fail(id, "permission", ["need": "screen"])
        }
        let front = Front.now()
        let list = (req["blocked"] as? [String] ?? []).map { $0.lowercased() }
        if blocked(list, front.name, front.bundle) { return Out.fail(id, "blocked", front.json) }
        let wanted = req["displays"] as? [JSON] ?? []
        let mine = Set((req["exclude"] as? [Any] ?? []).map { int($0) })
        let started = ProcessInfo.processInfo.systemUptime
        Task.detached(priority: .userInitiated) {
            do {
                // where password fields are, to paint over; and whether the keyboard is in one (then no picture at all)
                async let fields: [CGRect]? = withCheckedContinuation { c in
                    Access.queue.async {
                        let f = Access.focus()
                        c.resume(returning: flag(f["secure"]) ? nil : Access.scan(front.pid, ms: 160, most: 1, onlySecure: true).secure)
                    }
                }
                let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                let hide = content.windows.filter { w in
                    mine.contains(Int(w.windowID)) || blocked(list, w.owningApplication?.applicationName ?? "", w.owningApplication?.bundleIdentifier ?? "")
                }
                var images: [(Int, CGImage, CGRect)] = []
                for d in wanted {
                    guard let disp = content.displays.first(where: { Int($0.displayID) == int(d["id"]) }) else { continue }
                    let cfg = SCStreamConfiguration()
                    cfg.width = max(1, int(d["width"]))
                    cfg.height = max(1, int(d["height"]))
                    cfg.showsCursor = true
                    let img = try await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(display: disp, excludingWindows: hide), configuration: cfg)
                    images.append((int(d["id"]), img, CGDisplayBounds(disp.displayID)))
                }
                guard let secret = await fields else { return Out.fail(id, "password", front.json) }
                var shots: [JSON] = []
                for (display, img, bounds) in images {
                    guard let jpeg = encode(img, bounds, secret) else { continue }
                    shots.append(["id": display, "width": img.width, "height": img.height, "jpeg": jpeg.base64EncodedString()])
                }
                if shots.isEmpty { return Out.fail(id, "That screen could not be captured") }
                var r = front.json
                r["shots"] = shots
                r["ms"] = Int((ProcessInfo.processInfo.systemUptime - started) * 1000)
                Out.reply(id, r)
            } catch { Out.fail(id, "The screen could not be captured: \(error.localizedDescription)") }
        }
    }
    static func encode(_ img: CGImage, _ screen: CGRect, _ secret: [CGRect]) -> Data? {
        var picture = img
        let here = secret.filter { $0.intersects(screen) }
        if !here.isEmpty {
            guard let c = CGContext(data: nil, width: img.width, height: img.height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
            c.draw(img, in: CGRect(x: 0, y: 0, width: img.width, height: img.height))
            c.setFillColor(CGColor(gray: 0, alpha: 1))
            let sx = CGFloat(img.width) / screen.width, sy = CGFloat(img.height) / screen.height
            for r in here { // this drawing counts from the bottom
                c.fill(CGRect(x: (r.minX - screen.minX) * sx - 2, y: CGFloat(img.height) - (r.maxY - screen.minY) * sy - 2, width: r.width * sx + 4, height: r.height * sy + 4))
            }
            guard let made = c.makeImage() else { return nil }
            picture = made
        }
        return NSBitmapImageRep(cgImage: picture).representation(using: .jpeg, properties: [.compressionFactor: 0.78])
    }
}

// ---------------------------------------------------------------- permissions
func permissions() -> JSON {
    let rec = Listener.make("")
    return ["accessibility": AXIsProcessTrusted(), "screen": CGPreflightScreenCaptureAccess(),
            "microphone": AVCaptureDevice.authorizationStatus(for: .audio) == .authorized,
            "speech": SFSpeechRecognizer.authorizationStatus() == .authorized,
            "onDevice": rec?.supportsOnDeviceRecognition ?? false]
}

// ---------------------------------------------------------------- commands
func handle(_ r: JSON) {
    let id = int(r["id"])
    switch r["cmd"] as? String ?? "" {
    case "hotkey":
        let ok = int(r["alone"]) != 0 ? Hotkey.set(alone: int(r["alone"])) : Hotkey.set(code: int(r["code"]), mods: int(r["mods"]))
        if ok { Out.reply(id, [:]) } else { Out.fail(id, int(r["alone"]) != 0 ? "accessibility" : "taken") }
    case "follow":
        Mouse.follow(flag(r["on"]))
        Mouse.watchEsc()
        Out.reply(id, [:])
    case "esc":
        Hotkey.esc(flag(r["on"]))
        Out.reply(id, [:])
    case "clicks":
        Mouse.watchClicks(flag(r["on"]))
        Out.reply(id, [:])
    case "listen": Listener.shared.start(id, r["locale"] as? String ?? "")
    case "stop": Listener.shared.stop(id)
    case "cancel":
        Listener.shared.cancel()
        Out.reply(id, [:])
    case "shoot": Camera.take(id, r)
    case "elements":
        let front = Front.now()
        if blocked((r["blocked"] as? [String] ?? []).map { $0.lowercased() }, front.name, front.bundle) { return Out.reply(id, ["els": [JSON]()]) }
        let ms = num(r["ms"])
        Access.queue.async { Out.reply(id, ["els": Access.scan(front.pid, ms: ms, most: 700).els]) }
    case "at":
        let x = num(r["x"]), y = num(r["y"])
        Access.queue.async { Out.reply(id, ["els": Access.at(x, y)]) }
    case "focus": Access.queue.async { Out.reply(id, Access.focus()) }
    case "permissions":
        if !flag(r["ask"]) { return Out.reply(id, permissions()) }
        Listener.authorise { _ in
            if !CGPreflightScreenCaptureAccess() { CGRequestScreenCaptureAccess() }
            if !AXIsProcessTrusted() { _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary) }
            Out.reply(id, permissions())
        }
    default: Out.fail(id, "Unknown command")
    }
}

@main
enum Helper {
    @MainActor static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited) // no Dock icon, never in front
        Thread.detachNewThread {
            while let line = readLine(strippingNewline: true) {
                guard let d = line.data(using: .utf8), let r = (try? JSONSerialization.jsonObject(with: d)) as? JSON else { continue }
                DispatchQueue.main.async { handle(r) }
            }
            exit(0) // Orbit has gone, so this goes too
        }
        DispatchQueue.main.async { Out.send(["ev": "ready"]); Listener.shared.warm() }
        app.run()
    }
}
