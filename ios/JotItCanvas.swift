import Foundation
import Security
import UIKit

/// Canvas (your school's LMS) for Jot-It!: what's due, straight from the Canvas API — the same calls the
/// `uni` assistant makes (/api/v1/courses and /api/v1/planner/items with a Bearer token).
/// The token is typed into a native prompt and kept in the iPhone Keychain; the web page never sees it.
final class JotItCanvas {
    static let shared = JotItCanvas()
    private let service = "com.yartproductions.jotit.canvas"

    // MARK: Keychain

    private func save(_ value: String, account: String) {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
        SecItemDelete(base as CFDictionary)
        var add = base
        add[kSecValueData as String] = Data(value.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }

    private func load(_ account: String) -> String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: account, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }

    var baseURL: String? { load("base") }
    var connected: Bool { load("token") != nil && baseURL != nil }

    func disconnect() {
        for a in ["base", "token"] {
            SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: a] as CFDictionary)
        }
    }

    // MARK: Connect (native prompt)

    func connect(from presenter: UIViewController?, done: @escaping (Bool, String?) -> Void) {
        guard let presenter else { done(false, "No screen to show the prompt on"); return }
        let alert = UIAlertController(title: "Connect Canvas",
                                      message: "Your school's Canvas address, and an access token from Canvas › Account › Settings › New Access Token. The token stays in this iPhone's Keychain.",
                                      preferredStyle: .alert)
        alert.addTextField { f in
            f.placeholder = "https://school.instructure.com"; f.text = self.baseURL ?? "https://"
            f.keyboardType = .URL; f.autocapitalizationType = .none; f.autocorrectionType = .no
        }
        alert.addTextField { f in
            f.placeholder = "Access token"; f.isSecureTextEntry = true
            f.autocapitalizationType = .none; f.autocorrectionType = .no
        }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done(false, nil) })
        alert.addAction(UIAlertAction(title: "Connect", style: .default) { _ in
            var base = (alert.textFields?[0].text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            while base.hasSuffix("/") { base.removeLast() }
            let token = (alert.textFields?[1].text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard let u = URL(string: base), u.scheme == "https", u.host != nil, !token.isEmpty else {
                done(false, "That address or token doesn't look right"); return
            }
            // check it works before saving
            self.request(base: base, token: token, path: "/users/self", params: [:]) { result in
                switch result {
                case .success:
                    self.save(base, account: "base"); self.save(token, account: "token"); done(true, nil)
                case .failure(let e):
                    done(false, e.localizedDescription)
                }
            }
        })
        presenter.present(alert, animated: true)
    }

    // MARK: Fetch what's due

    /// Planner items from a week ago to `days` ahead, simplified for the page.
    func fetch(days: Int = 21, done: @escaping ([[String: Any]]?, String?) -> Void) {
        guard let base = baseURL, let token = load("token") else { done(nil, "not connected"); return }
        let iso = ISO8601DateFormatter()
        let now = Date()
        request(base: base, token: token, path: "/courses", params: [("enrollment_state", "active"), ("per_page", "100")]) { courses in
            var names: [String: String] = [:]
            if case .success(let json) = courses, let rows = json as? [[String: Any]] {
                for r in rows { if let id = r["id"] { names["\(id)"] = (r["course_code"] as? String) ?? (r["name"] as? String) ?? "\(id)" } }
            }
            let params = [("start_date", iso.string(from: now.addingTimeInterval(-7 * 86400))),
                          ("end_date", iso.string(from: now.addingTimeInterval(Double(days) * 86400))), ("per_page", "100")]
            self.request(base: base, token: token, path: "/planner/items", params: params) { result in
                switch result {
                case .failure(let e): done(nil, e.localizedDescription)
                case .success(let json):
                    let rows = json as? [[String: Any]] ?? []
                    let parse = ISO8601DateFormatter()
                    let items: [[String: Any]] = rows.compactMap { row in
                        let p = row["plannable"] as? [String: Any] ?? [:]
                        let due = (p["due_at"] as? String) ?? (p["todo_date"] as? String) ?? (p["start_at"] as? String)
                        guard let dueStr = due, let date = parse.date(from: dueStr) else { return nil }
                        var sub = row["submissions"] as? [String: Any] ?? [:]
                        if let list = row["submissions"] as? [[String: Any]] { sub = list.first ?? [:] }
                        let state = sub["workflow_state"] as? String ?? ""
                        let submitted = (sub["submitted"] as? Bool) == true || (sub["excused"] as? Bool) == true || (sub["graded"] as? Bool) == true || state == "submitted" || state == "graded"
                        let course = "\(p["course_id"] ?? row["course_id"] ?? "")"
                        let id = "\(row["plannable_id"] ?? p["id"] ?? UUID().uuidString)"
                        return ["id": id, "course": names[course] ?? (row["context_name"] as? String) ?? "", "title": (p["title"] as? String) ?? "Untitled",
                                "type": (row["plannable_type"] as? String) ?? "item", "due": date.timeIntervalSince1970 * 1000,
                                "submitted": submitted, "missing": (sub["missing"] as? Bool) == true,
                                "url": (row["html_url"] as? String).map { $0.hasPrefix("http") ? $0 : base + $0 } ?? ""]
                    }
                    done(items, nil)
                }
            }
        }
    }

    private func request(base: String, token: String, path: String, params: [(String, String)], done: @escaping (Result<Any, Error>) -> Void) {
        var c = URLComponents(string: base + "/api/v1" + path)
        if !params.isEmpty { c?.queryItems = params.map { URLQueryItem(name: $0.0, value: $0.1) } }
        guard let url = c?.url else { done(.failure(NSError(domain: "Canvas", code: 0, userInfo: [NSLocalizedDescriptionKey: "Bad address"]))); return }
        var req = URLRequest(url: url, timeoutInterval: 30)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        URLSession.shared.dataTask(with: req) { data, resp, err in
            let finish: (Result<Any, Error>) -> Void = { r in DispatchQueue.main.async { done(r) } }
            if let err { finish(.failure(err)); return }
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            guard (200..<300).contains(code), let data else {
                finish(.failure(NSError(domain: "Canvas", code: code, userInfo: [NSLocalizedDescriptionKey: code == 401 ? "Canvas didn't accept the token" : "Canvas said \(code)"]))); return
            }
            do { finish(.success(try JSONSerialization.jsonObject(with: data))) } catch { finish(.failure(error)) }
        }.resume()
    }
}
