import Foundation
import Security
import UIKit
#if canImport(FoundationModels)
import FoundationModels
#endif

/// Brain dump sorting for Jot-It!. The page sends the dump, a short summary of your week and the sorting
/// rules; this splits the dump into items with either Apple's on-device model (free, private, offline) or
/// Claude (smarter with long, messy dumps). The page then snaps the items into your week itself.
/// The Claude API key is typed into a native prompt and kept in the iPhone Keychain; the page never sees it.
final class JotItBrain {
    static let shared = JotItBrain()
    private let service = "com.yartproductions.jotit.claude"
    private let model = "claude-haiku-5-5"

    // MARK: Keychain

    private var key: String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: "key", kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }

    private func saveKey(_ value: String) {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "key"]
        SecItemDelete(base as CFDictionary)
        var add = base
        add[kSecValueData as String] = Data(value.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }

    var claudeConnected: Bool { key != nil }

    func disconnect() {
        SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "key"] as CFDictionary)
    }

    // MARK: On-device model

    /// "available", "off" (Apple Intelligence turned off), "loading" (model still downloading) or "unsupported".
    var deviceStatus: String {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            switch SystemLanguageModel.default.availability {
            case .available: return "available"
            case .unavailable(.appleIntelligenceNotEnabled): return "off"
            case .unavailable(.modelNotReady): return "loading"
            default: return "unsupported"
            }
        }
        #endif
        return "unsupported"
    }

    func status() -> [String: Any] { ["device": deviceStatus, "claude": claudeConnected] }

    // MARK: Connect Claude (native prompt)

    func connect(from presenter: UIViewController?, done: @escaping (Bool, String?) -> Void) {
        guard let presenter else { done(false, "No screen to show the prompt on"); return }
        let alert = UIAlertController(title: "Connect Claude",
                                      message: "Paste an API key from console.anthropic.com › API Keys. It stays in this iPhone's Keychain. Each brain dump costs a fraction of a cent.",
                                      preferredStyle: .alert)
        alert.addTextField { f in
            f.placeholder = "sk-ant-…"; f.isSecureTextEntry = true
            f.autocapitalizationType = .none; f.autocorrectionType = .no
        }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done(false, nil) })
        alert.addAction(UIAlertAction(title: "Connect", style: .default) { _ in
            let k = (alert.textFields?[0].text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !k.isEmpty else { done(false, "No key entered"); return }
            // check the key before saving it (listing models is free)
            var req = URLRequest(url: URL(string: "https://api.anthropic.com/v1/models?limit=1")!)
            req.setValue(k, forHTTPHeaderField: "x-api-key")
            req.setValue("2023-06-01", forHTTPHeaderField: "anthropic-version")
            URLSession.shared.dataTask(with: req) { _, resp, err in
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                DispatchQueue.main.async {
                    if code == 200 { self.saveKey(k); done(true, nil) }
                    else if err != nil { done(false, "No internet") }
                    else { done(false, code == 401 ? "That key didn't work" : "Claude said \(code)") }
                }
            }.resume()
        })
        presenter.present(alert, animated: true)
    }

    // MARK: Sort

    /// prefer: "auto" | "device" | "claude". Replies with items, the engine that sorted them, or an error.
    func sort(text: String, context: String, rules: String, prefer: String, done: @escaping ([String: Any]) -> Void) {
        let device = deviceStatus == "available", claude = claudeConnected
        let messy = text.count > 180 || text.split(whereSeparator: { ",;\n".contains($0) }).count >= 4
        var order: [String]
        switch prefer {
        case "device": order = ["device", "claude"]
        case "claude": order = ["claude", "device"]
        default: order = messy ? ["claude", "device"] : ["device", "claude"]
        }
        order = order.filter { ($0 == "device" && device) || ($0 == "claude" && claude) }
        guard !order.isEmpty else { done(["items": [], "error": "no-ai"]); return }

        func attempt(_ i: Int, lastError: String?) {
            guard i < order.count else { done(["items": [], "error": lastError ?? "Couldn't sort that"]); return }
            let finish: ([[String: Any]]?, String?) -> Void = { items, err in
                DispatchQueue.main.async {
                    if let items, !items.isEmpty { done(["items": items, "engine": order[i]]) } else { attempt(i + 1, lastError: err) }
                }
            }
            if order[i] == "claude" { askClaude(text: text, context: context, rules: rules, done: finish) }
            else { askDevice(text: text, context: context, rules: rules, done: finish) }
        }
        attempt(0, lastError: nil)
    }

    private static let itemSchema: [String: Any] = [
        "type": "object",
        "properties": [
            "items": ["type": "array", "items": [
                "type": "object",
                "properties": [
                    "kind": ["type": "string", "enum": ["event", "todo", "routine", "plan", "jot"]],
                    "title": ["type": "string"],
                    "date": ["type": "string", "description": "YYYY-MM-DD or empty"],
                    "time": ["type": "string", "description": "HH:MM 24h or empty"],
                    "minutes": ["type": "integer"],
                    "days": ["type": "array", "items": ["type": "integer"], "description": "0 = Sunday … 6 = Saturday"],
                    "due": ["type": "string", "description": "YYYY-MM-DD or empty"],
                    "place": ["type": "string"],
                    "after": ["type": "string"],
                    "steps": ["type": "array", "items": ["type": "string"]],
                ],
                "required": ["kind", "title"],
            ]],
        ],
        "required": ["items"],
    ]

    private func askClaude(text: String, context: String, rules: String, done: @escaping ([[String: Any]]?, String?) -> Void) {
        guard let k = key else { done(nil, "Claude isn't connected"); return }
        var req = URLRequest(url: URL(string: "https://api.anthropic.com/v1/messages")!)
        req.httpMethod = "POST"
        req.timeoutInterval = 40
        req.setValue(k, forHTTPHeaderField: "x-api-key")
        req.setValue("2023-06-01", forHTTPHeaderField: "anthropic-version")
        req.setValue("application/json", forHTTPHeaderField: "content-type")
        let body: [String: Any] = [
            "model": model, "max_tokens": 2000,
            "system": rules + "\n\n" + context,
            "tools": [["name": "snap_items", "description": "The items found in the brain dump.", "input_schema": Self.itemSchema]],
            "tool_choice": ["type": "tool", "name": "snap_items"],
            "messages": [["role": "user", "content": "Brain dump:\n" + text]],
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: req) { data, resp, err in
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            guard err == nil, code == 200, let data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let content = json["content"] as? [[String: Any]],
                  let use = content.first(where: { $0["type"] as? String == "tool_use" }),
                  let input = use["input"] as? [String: Any], let items = input["items"] as? [[String: Any]]
            else { done(nil, err != nil ? "No internet" : code == 401 ? "Claude key stopped working" : "Claude couldn't sort that"); return }
            done(items, nil)
        }.resume()
    }

    private func askDevice(text: String, context: String, rules: String, done: @escaping ([[String: Any]]?, String?) -> Void) {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            Task {
                do {
                    let session = LanguageModelSession(instructions: rules + "\n\n" + context)
                    let r = try await session.respond(to: "Brain dump:\n" + text, generating: DumpResult.self)
                    done(r.content.items.map { $0.dictionary }, nil)
                } catch {
                    done(nil, "Your iPhone couldn't sort that")
                }
            }
            return
        }
        #endif
        done(nil, "On-device AI isn't available")
    }
}

#if canImport(FoundationModels)
@available(iOS 26.0, *)
@Generable
struct DumpResult {
    @Guide(description: "One item per separate thing in the dump")
    var items: [DumpItem]
}

@available(iOS 26.0, *)
@Generable
struct DumpItem {
    @Guide(description: "One of: event, todo, routine, plan, jot")
    var kind: String
    @Guide(description: "Short title in their words, no dates or times")
    var title: String
    @Guide(description: "YYYY-MM-DD for an event, or empty")
    var date: String
    @Guide(description: "HH:MM in 24-hour time, or empty")
    var time: String
    @Guide(description: "How many minutes it takes, or 0")
    var minutes: Int
    @Guide(description: "Days it repeats on, 0 = Sunday to 6 = Saturday; empty if it doesn't repeat")
    var days: [Int]
    @Guide(description: "YYYY-MM-DD deadline for a todo, or empty")
    var due: String
    @Guide(description: "Where, or empty")
    var place: String
    @Guide(description: "For a plan: the name of the fixed schedule item it comes after, or empty")
    var after: String
    @Guide(description: "Steps for a routine, if they listed any")
    var steps: [String]

    var dictionary: [String: Any] {
        ["kind": kind, "title": title, "date": date, "time": time, "minutes": minutes, "days": days,
         "due": due, "place": place, "after": after, "steps": steps]
    }
}
#endif
