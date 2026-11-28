import SwiftUI
import UIKit
import UserNotifications

@main
struct JotItApp: App {
    /// The published GitHub Pages site. Only this origin may talk to the native side.
    static let hostedURL = URL(string: "https://yartproductions.github.io/jot-it/")!

    init() {
        // Reminder actions (Done / Snooze) and banners while the app is open.
        UNUserNotificationCenter.current().delegate = JotItReminders.shared
        JotItReminders.shared.registerCategories()
    }

    var body: some Scene {
        WindowGroup {
            JotItWebView(hostedURL: Self.hostedURL)
                .ignoresSafeArea()
                .background(Color(red: 0.118, green: 0.118, blue: 0.125))
                .preferredColorScheme(.dark)
                .statusBarHidden(true)
                // Shake opens a brain dump, so turn off iOS's "Undo Typing" pop-up on shake.
                .onAppear { UIApplication.shared.applicationSupportsShakeToEdit = false }
        }
    }
}
