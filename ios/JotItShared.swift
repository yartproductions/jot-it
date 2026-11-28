import Foundation
import WidgetKit

/// Shared between the app and the widgets (App Group): a snapshot of what's coming up, written by the page
/// whenever something changes. The widgets work out "free for X / get ready at Y" from it for any minute,
/// so they stay right with the app closed.
enum JotItShared {
    static let group = "group.com.yartproductions.jotit"
    static let key = "jotit.widget"

    struct Start: Codable { var label: String; var name: String; var startBy: Double; var leaveBy: Double; var at: Double; var kind: String }
    struct Item: Codable { var name: String; var type: String; var at: Double; var end: Double }
    struct Due: Codable { var title: String; var course: String; var due: Double }
    struct Snapshot: Codable {
        var made: Double; var accent: String; var ink: String
        var starts: [Start]; var items: [Item]; var due: [Due]
    }

    static func save(_ object: Any) {
        guard let data = try? JSONSerialization.data(withJSONObject: object),
              (try? JSONDecoder().decode(Snapshot.self, from: data)) != nil else { return }
        UserDefaults(suiteName: group)?.set(data, forKey: key)
        WidgetCenter.shared.reloadAllTimelines()
    }

    static func load() -> Snapshot? {
        guard let d = UserDefaults(suiteName: group)?.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(Snapshot.self, from: d)
    }
}
