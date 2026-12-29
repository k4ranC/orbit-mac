// Orbit's on-device model: Apple's Foundation Models (Apple Intelligence), run on this Mac with no network and no cost.
// assist/local-ai.js builds this once and keeps it running. One JSON line in per request, JSON lines out:
//   in:  {"id":"1","op":"status"}
//        {"id":"2","op":"ask","system":"…","prompt":"…","max":300}   → {"id":"2","text":"so far…"}… then {"id":"2","done":true,"text":"all"}
//        {"id":"3","op":"pick","system":"…","prompt":"…","options":["A","B","none"]} → {"id":"3","done":true,"text":"B"}
//   out: {"id":"…","error":"…"} when it can't. Each request gets a fresh session, so nothing carries over between them.
import Foundation
import FoundationModels

let out = FileHandle.standardOutput
let lock = NSLock()
func send(_ o: [String: Any]) {
  guard let d = try? JSONSerialization.data(withJSONObject: o) else { return }
  lock.lock(); out.write(d); out.write("\n".data(using: .utf8)!); lock.unlock()
}
func availability() -> (Bool, String) {
  switch SystemLanguageModel.default.availability {
  case .available: return (true, "")
  case .unavailable(let why):
    switch why {
    case .deviceNotEligible: return (false, "This Mac can't run Apple Intelligence")
    case .appleIntelligenceNotEnabled: return (false, "Apple Intelligence is off: System Settings → Apple Intelligence & Siri")
    case .modelNotReady: return (false, "Apple's model is still downloading")
    @unknown default: return (false, "Apple's model isn't available")
    }
  }
}

@main struct LocalAI {
  static func main() async {
    // the first answer is quicker if the model is loaded before anyone asks
    if availability().0 { LanguageModelSession().prewarm() }
    send(["ready": true, "available": availability().0, "why": availability().1])
    while let line = readLine() {
      guard let d = line.data(using: .utf8), let m = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let id = m["id"] as? String else { continue }
      let op = m["op"] as? String ?? ""
      if op == "status" { let a = availability(); send(["id": id, "done": true, "available": a.0, "why": a.1]); continue }
      guard op == "ask" || op == "pick" else { send(["id": id, "error": "unknown op"]); continue }
      let a = availability()
      guard a.0 else { send(["id": id, "error": a.1]); continue }
      let system = m["system"] as? String ?? "Answer briefly."
      let prompt = m["prompt"] as? String ?? ""
      let max = m["max"] as? Int ?? 400
      if op == "pick" { // one of the given choices, exactly: the model can only produce one of them
        let choices = (m["options"] as? [String] ?? []).filter { !$0.isEmpty }
        Task.detached {
          do {
            guard !choices.isEmpty else { throw NSError(domain: "orbit", code: 1, userInfo: [NSLocalizedDescriptionKey: "no choices"]) }
            // it first says in a few words what the request is about, then picks: a small model picks better that way
            let root = DynamicGenerationSchema(name: "Pick", properties: [
              DynamicGenerationSchema.Property(name: "subject", description: "The subject of the request in 2 to 5 words", schema: DynamicGenerationSchema(type: String.self)),
              DynamicGenerationSchema.Property(name: "choice", description: "The best choice for that subject", schema: DynamicGenerationSchema(name: "Choice", anyOf: choices)),
            ])
            let schema = try GenerationSchema(root: root, dependencies: [])
            let session = LanguageModelSession(instructions: system)
            let r = try await session.respond(to: prompt, schema: schema, options: GenerationOptions(temperature: 0))
            send(["id": id, "done": true, "text": try r.content.value(String.self, forProperty: "choice"), "subject": (try? r.content.value(String.self, forProperty: "subject")) ?? ""])
          } catch { send(["id": id, "error": String(describing: error)]) }
        }
        continue
      }
      Task.detached {
        do {
          let session = LanguageModelSession(instructions: system)
          let opts = GenerationOptions(temperature: m["temperature"] as? Double ?? 0.3, maximumResponseTokens: max)
          var last = ""
          for try await part in session.streamResponse(to: prompt, options: opts) {
            last = part.content
            send(["id": id, "text": last])
          }
          send(["id": id, "done": true, "text": last])
        } catch let e as LanguageModelSession.GenerationError {
          switch e {
          case .guardrailViolation: send(["id": id, "error": "Apple's model wouldn't answer that"])
          case .exceededContextWindowSize: send(["id": id, "error": "That's too long for the on-device model"])
          default: send(["id": id, "error": String(describing: e)])
          }
        } catch { send(["id": id, "error": String(describing: error)]) }
      }
    }
  }
}
