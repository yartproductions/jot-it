import Foundation
import UserNotifications
import WebKit

/// Reminders scheduled by iOS itself, so they fire with the app closed, offline, or the phone locked.
/// The page rebuilds the whole list (up to 60) whenever something changes and sends it here.
/// Each reminder belongs to a group (one plan, routine or jot); its repeats share the group.
/// Done on a notification cancels the rest of its group; Snooze asks again in 10 minutes.
/// What you tapped is kept until the page asks for it ("drain"), so nothing is lost while the app is closed.
final class JotItReminders: NSObject, UNUserNotificationCenterDelegate {
    static let shared = JotItReminders()
    static let category = "JOTIT_REMINDER"
    private let prefix = "jotit."
    private let center = UNUserNotificationCenter.current()
    private let actionsKey = "jotit.pendingActions"
    weak var webView: WKWebView?

    func registerCategories() {
        let done = UNNotificationAction(identifier: "DONE", title: "Done", options: [])
        let snooze = UNNotificationAction(identifier: "SNOOZE", title: "Snooze 10 min", options: [])
        center.setNotificationCategories([UNNotificationCategory(identifier: Self.category, actions: [done, snooze], intentIdentifiers: [], options: [])])
    }

    func requestPermission(_ done: @escaping (Bool) -> Void) {
        center.requestAuthorization(options: [.alert, .sound, .badge]) { ok, _ in DispatchQueue.main.async { done(ok) } }
    }

    /// Replace every pending Jot-It! reminder with this list.
    func schedule(_ items: [[String: Any]]) {
        center.getPendingNotificationRequests { [weak self] pending in
            guard let self else { return }
            let mine = pending.map(\.identifier).filter { $0.hasPrefix(self.prefix) && !$0.hasSuffix(":snooze") }
            self.center.removePendingNotificationRequests(withIdentifiers: mine)
            for item in items.prefix(60) {
                guard let id = item["id"] as? String, let ms = (item["at"] as? NSNumber)?.doubleValue else { continue }
                let date = Date(timeIntervalSince1970: ms / 1000)
                guard date.timeIntervalSinceNow > 1 else { continue }
                let c = UNMutableNotificationContent()
                c.title = item["title"] as? String ?? "Jot-It!"
                c.body = item["body"] as? String ?? ""
                c.sound = .default
                let group = item["group"] as? String ?? id
                c.threadIdentifier = group
                c.userInfo = ["group": group]
                if (item["actions"] as? Bool) == true { c.categoryIdentifier = Self.category }
                // repeats get firmer: time sensitive breaks through Focus (when the system allows it for this app)
                c.interruptionLevel = (item["firm"] as? Bool) == true ? .timeSensitive : ((item["soft"] as? Bool) == true ? .passive : .active)
                c.relevanceScore = (item["firm"] as? Bool) == true ? 1 : 0.5
                let comps = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
                let req = UNNotificationRequest(identifier: self.prefix + id, content: c, trigger: UNCalendarNotificationTrigger(dateMatching: comps, repeats: false))
                self.center.add(req)
            }
        }
    }

    /// The page says this group is handled (e.g. you started the routine in the app): stop its reminders.
    func cancel(group: String) {
        center.getPendingNotificationRequests { [weak self] pending in
            guard let self else { return }
            let ids = pending.filter { ($0.content.userInfo["group"] as? String) == group }.map(\.identifier)
            self.center.removePendingNotificationRequests(withIdentifiers: ids)
            self.center.getDeliveredNotifications { delivered in
                self.center.removeDeliveredNotifications(withIdentifiers: delivered.filter { ($0.request.content.userInfo["group"] as? String) == group }.map(\.request.identifier))
            }
        }
    }

    func test() {
        let c = UNMutableNotificationContent()
        c.title = "Jot-It! test"
        c.body = "Reminders work. Tap Done or Snooze to try them."
        c.sound = .default
        c.categoryIdentifier = Self.category
        c.userInfo = ["group": "test"]
        center.add(UNNotificationRequest(identifier: prefix + "test", content: c, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 5, repeats: false)))
    }

    /// Actions tapped while the app was closed, oldest first; cleared once read.
    func drain() -> [[String: String]] {
        let list = UserDefaults.standard.array(forKey: actionsKey) as? [[String: String]] ?? []
        UserDefaults.standard.removeObject(forKey: actionsKey)
        return list
    }

    private func record(group: String, action: String) {
        var list = UserDefaults.standard.array(forKey: actionsKey) as? [[String: String]] ?? []
        list.append(["group": group, "action": action])
        UserDefaults.standard.set(Array(list.suffix(50)), forKey: actionsKey)
        DispatchQueue.main.async { [weak self] in
            guard let web = self?.webView else { return }
            // the page is open: hand it over now and clear the queue
            let json = (try? JSONSerialization.data(withJSONObject: self?.drain() ?? [])).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
            web.evaluateJavaScript("(\(json)).forEach(a => window.jotitAction && window.jotitAction(a.group, a.action))", completionHandler: nil)
        }
    }

    // MARK: UNUserNotificationCenterDelegate

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound, .list])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let content = response.notification.request.content
        let group = content.userInfo["group"] as? String ?? ""
        switch response.actionIdentifier {
        case "DONE":
            cancel(group: group)
            record(group: group, action: "done")
        case "SNOOZE":
            cancel(group: group)
            let c = content.mutableCopy() as! UNMutableNotificationContent
            c.interruptionLevel = .timeSensitive
            center.add(UNNotificationRequest(identifier: prefix + group + ":snooze", content: c,
                                             trigger: UNTimeIntervalNotificationTrigger(timeInterval: 600, repeats: false)))
            record(group: group, action: "snooze")
        default:
            break   // tapped the notification itself: just opens Jot-It!
        }
        completionHandler()
    }
}
