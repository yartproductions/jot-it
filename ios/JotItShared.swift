import Foundation
import WidgetKit
import UIKit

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

    // MARK: wallpaper slices, so a widget can look see-through

    static var container: URL? { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) }

    /// Cuts each spot (fractions of the screenshot) out of your Home Screen screenshot and saves it for the widgets.
    @discardableResult
    static func saveSpots(image b64: String, spots: [[String: Any]]) -> Int {
        let raw = b64.components(separatedBy: ",").last ?? b64
        guard let data = Data(base64Encoded: raw), let img = UIImage(data: data)?.cgImage, let dir = container else { return 0 }
        for n in 1...6 { try? FileManager.default.removeItem(at: dir.appendingPathComponent("spot-\(n).jpg")) }
        let W = Double(img.width), H = Double(img.height)
        var saved = 0
        for s in spots {
            guard let n = (s["n"] as? NSNumber)?.intValue, (1...6).contains(n),
                  let x = (s["x"] as? NSNumber)?.doubleValue, let y = (s["y"] as? NSNumber)?.doubleValue,
                  let w = (s["w"] as? NSNumber)?.doubleValue, let h = (s["h"] as? NSNumber)?.doubleValue else { continue }
            let rect = CGRect(x: x * W, y: y * H, width: w * W, height: h * H).integral.intersection(CGRect(x: 0, y: 0, width: W, height: H))
            guard rect.width > 4, rect.height > 4, let crop = img.cropping(to: rect) else { continue }
            let scale = min(1, 720 / Double(crop.width))
            let size = CGSize(width: (Double(crop.width) * scale).rounded(), height: (Double(crop.height) * scale).rounded())
            let fmt = UIGraphicsImageRendererFormat(); fmt.scale = 1
            let out = UIGraphicsImageRenderer(size: size, format: fmt).image { _ in UIImage(cgImage: crop).draw(in: CGRect(origin: .zero, size: size)) }
            if let jpg = out.jpegData(compressionQuality: 0.88) { try? jpg.write(to: dir.appendingPathComponent("spot-\(n).jpg")); saved += 1 }
        }
        WidgetCenter.shared.reloadAllTimelines()
        return saved
    }

    static func spotImage(_ n: Int) -> UIImage? {
        guard n > 0, let dir = container else { return nil }
        return UIImage(contentsOfFile: dir.appendingPathComponent("spot-\(n).jpg").path)
    }

    static func load() -> Snapshot? {
        guard let d = UserDefaults(suiteName: group)?.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(Snapshot.self, from: d)
    }
}
