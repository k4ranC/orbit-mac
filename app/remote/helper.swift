// The hands of Orbit's hand controls over other apps (remote/index.js): presses the Mac's own play, track, volume and mute keys,
// the left and right arrows, and scrolls. Nothing else: any other request is refused here too. It also says which app is
// in front. One JSON object a line, both ways; it stops when Orbit does. macOS asks for Accessibility in Orbit's name.
import AppKit
import ApplicationServices

func say(_ o: [String: Any]) {
    guard let d = try? JSONSerialization.data(withJSONObject: o) else { return }
    FileHandle.standardOutput.write(d + Data([10]))
}

func front() {
    let a = NSWorkspace.shared.frontmostApplication
    say(["ev": "front", "bundle": a?.bundleIdentifier ?? "", "name": a?.localizedName ?? ""])
}

// a media key is a "system defined" event of subtype 8, pressed (0xA) and let go (0xB)
func media(_ key: Int) {
    for state in [0xA, 0xB] {
        let e = NSEvent.otherEvent(with: .systemDefined, location: .zero, modifierFlags: NSEvent.ModifierFlags(rawValue: UInt(state << 8)),
                                   timestamp: 0, windowNumber: 0, context: nil, subtype: 8, data1: (key << 16) | (state << 8), data2: -1)
        e?.cgEvent?.post(tap: .cghidEventTap)
    }
}
func press(_ code: Int) {
    let source = CGEventSource(stateID: .hidSystemState)
    for down in [true, false] {
        let e = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(code), keyDown: down)
        e?.flags = [.maskNumericPad, .maskSecondaryFn] // as the real arrow keys send, and no ⌘ or ⇧ that happens to be held
        e?.post(tap: .cghidEventTap)
    }
}
// the camera sees a hand 30 times a second: what it scrolled is spread over the frames in between, and a flick runs on
@MainActor enum Scroller {
    static var x = 0.0, y = 0.0, share = 0.3
    static var timer: Timer?
    static func add(_ dx: Int, _ dy: Int, glide: Bool) {
        x += Double(dx); y += Double(dy); share = glide ? 0.06 : 0.3
        if timer == nil { timer = Timer.scheduledTimer(withTimeInterval: 1.0 / 120, repeats: true) { _ in MainActor.assumeIsolated { step() } } }
    }
    static func stop() { x = 0; y = 0; timer?.invalidate(); timer = nil }
    static func step() {
        // whole pixels only; what is left over waits for the next one
        func part(_ v: Double) -> Double { let p = (v * share).rounded(); return p == 0 && abs(v) >= 1 ? (v > 0 ? 1 : -1) : p }
        let dx = part(x), dy = part(y)
        if dx == 0 && dy == 0 { return stop() }
        x -= dx; y -= dy
        CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: Int32(dy), wheel2: Int32(dx), wheel3: 0)?.post(tap: .cghidEventTap)
    }
}

@MainActor func handle(_ r: [String: Any]) {
    func int(_ k: String) -> Int? { (r[k] as? NSNumber)?.intValue }
    switch r["cmd"] as? String {
    case "ask":
        let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        say(["ev": "trust", "ok": AXIsProcessTrustedWithOptions([key: (r["prompt"] as? NSNumber)?.boolValue ?? false] as CFDictionary)])
        return
    case "media", "key", "scroll": break
    default: return
    }
    if r["cmd"] as? String != "scroll" { Scroller.stop() }
    guard AXIsProcessTrusted() else { say(["ev": "trust", "ok": false]); return }
    switch r["cmd"] as? String {
    case "media": if let k = int("key"), [0, 1, 7, 16, 17, 18].contains(k) { media(k) }
    case "key": if let c = int("code"), [123, 124].contains(c) { press(c) }
    case "scroll": if let x = int("dx"), let y = int("dy"), abs(x) <= 400, abs(y) <= 400 { Scroller.add(x, y, glide: (r["glide"] as? NSNumber)?.boolValue ?? false) }
    default: break
    }
}

@main struct Remote {
    @MainActor static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited) // no Dock icon, never in front
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { _ in front() }
        Thread.detachNewThread {
            while let line = readLine(strippingNewline: true) {
                guard let d = line.data(using: .utf8), let r = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { continue }
                DispatchQueue.main.async { handle(r) }
            }
            exit(0) // Orbit has gone, so this goes too
        }
        DispatchQueue.main.async { say(["ev": "trust", "ok": AXIsProcessTrusted()]); front() }
        app.run()
    }
}
