import UIKit

extension Notification.Name {
    static let jotitShake = Notification.Name("jotitShake")
}

/// Shaking the iPhone anywhere in Jot-It! opens a brain dump. The window sees the shake first,
/// and the web view passes it to the page (window.jotitShake).
extension UIWindow {
    open override func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        if motion == .motionShake { NotificationCenter.default.post(name: .jotitShake, object: nil) }
        super.motionEnded(motion, with: event)
    }
}
