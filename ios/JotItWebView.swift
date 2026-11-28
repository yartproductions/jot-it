import SwiftUI
import WebKit
import UIKit
import CoreLocation

/// Loads the hosted Jot-It! page and connects it to the iPhone:
/// - `jotitNotify` (replies): permission, schedule, done, drain, test — native reminders
/// - `jotitHaptics`: trackpad clicks and confirmations on the Taptic Engine
/// Only the top-level page from the trusted origin is listened to.
struct JotItWebView: UIViewRepresentable {
    let hostedURL: URL

    func makeCoordinator() -> Coordinator { Coordinator(trusted: hostedURL) }

    func makeUIView(context: Context) -> WKWebView {
        let controller = WKUserContentController()
        controller.addScriptMessageHandler(context.coordinator, contentWorld: .page, name: "jotitNotify")
        controller.addScriptMessageHandler(context.coordinator, contentWorld: .page, name: "jotitCanvas")
        controller.addScriptMessageHandler(context.coordinator, contentWorld: .page, name: "jotitPlaces")
        controller.addScriptMessageHandler(context.coordinator, contentWorld: .page, name: "jotitBrain")
        controller.add(context.coordinator, name: "jotitHaptics")
        let config = WKWebViewConfiguration()
        config.userContentController = controller
        config.websiteDataStore = .default()   // keeps your saved jots, plans and routines
        let web = WKWebView(frame: .zero, configuration: config)
        let bg = UIColor(red: 0.118, green: 0.118, blue: 0.125, alpha: 1)
        web.isOpaque = false
        web.backgroundColor = bg
        web.scrollView.backgroundColor = bg
        web.scrollView.bounces = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.navigationDelegate = context.coordinator
        #if DEBUG
        if #available(iOS 16.4, *) { web.isInspectable = true }
        #endif
        JotItReminders.shared.webView = web
        context.coordinator.webView = web
        context.coordinator.shake = NotificationCenter.default.addObserver(forName: .jotitShake, object: nil, queue: .main) { [weak web] _ in
            web?.evaluateJavaScript("window.jotitShake && window.jotitShake()", completionHandler: nil)
        }
        web.load(URLRequest(url: hostedURL, cachePolicy: .reloadRevalidatingCacheData))
        return web
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKScriptMessageHandler, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
        let trusted: URL
        weak var webView: WKWebView?
        var shake: NSObjectProtocol?
        private let selection = UISelectionFeedbackGenerator()
        private let impact = UIImpactFeedbackGenerator(style: .light)
        private let notify = UINotificationFeedbackGenerator()

        init(trusted: URL) { self.trusted = trusted; super.init(); selection.prepare(); impact.prepare() }

        private func isTrusted(_ message: WKScriptMessage) -> Bool {
            let o = message.frameInfo.securityOrigin
            return message.frameInfo.isMainFrame && o.protocol == trusted.scheme && o.host == trusted.host
        }

        // haptics
        func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
            guard isTrusted(message), message.name == "jotitHaptics" else { return }
            switch message.body as? String {
            case "success": notify.notificationOccurred(.success)
            case "confirm": impact.impactOccurred(intensity: 0.8)
            default: selection.selectionChanged(); selection.prepare()
            }
        }

        // reminders (reply-able)
        func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage,
                                   replyHandler: @escaping (Any?, String?) -> Void) {
            guard isTrusted(message), let body = message.body as? [String: Any], let op = body["op"] as? String else {
                replyHandler(nil, "not allowed"); return
            }
            if message.name == "jotitCanvas" { canvas(op, body, replyHandler); return }
            if message.name == "jotitPlaces" { places(op, body, replyHandler); return }
            if message.name == "jotitBrain" { brain(op, body, replyHandler); return }
            let r = JotItReminders.shared
            switch op {
            case "permission": r.requestPermission { ok in replyHandler(["granted": ok], nil) }
            case "schedule": r.schedule(body["items"] as? [[String: Any]] ?? []); replyHandler(["ok": true], nil)
            case "done": if let g = body["group"] as? String { r.cancel(group: g) }; replyHandler(["ok": true], nil)
            case "drain": replyHandler(["actions": r.drain()], nil)
            case "test": r.test(); replyHandler(["ok": true], nil)
            case "widget": if let d = body["data"] { JotItShared.save(d) }; replyHandler(["ok": true], nil)
            case "wallpaper": replyHandler(["saved": JotItShared.saveSpots(image: body["image"] as? String ?? "", spots: body["spots"] as? [[String: Any]] ?? [])], nil)
            default: replyHandler(nil, "unknown op")
            }
        }

        // Canvas: connect with a native prompt (token goes to the Keychain), fetch what's due, open an item
        private func canvas(_ op: String, _ body: [String: Any], _ reply: @escaping (Any?, String?) -> Void) {
            let c = JotItCanvas.shared
            switch op {
            case "status": reply(["connected": c.connected, "base": c.baseURL ?? ""], nil)
            case "connect":
                let presenter = webView?.window?.rootViewController.map { vc -> UIViewController in var top = vc; while let p = top.presentedViewController { top = p }; return top }
                c.connect(from: presenter) { ok, err in reply(["connected": ok, "error": err ?? ""], nil) }
            case "fetch": c.fetch { items, err in reply(["items": items ?? [], "error": err ?? ""], nil) }
            case "disconnect": c.disconnect(); reply(["connected": false], nil)
            case "open":
                if let s = body["url"] as? String, let u = URL(string: s), u.scheme == "https" { UIApplication.shared.open(u) }
                reply(["ok": true], nil)
            default: reply(nil, "unknown op")
            }
        }

        // brain dump: sort with Apple's on-device model or Claude (key in the Keychain)
        private func brain(_ op: String, _ body: [String: Any], _ reply: @escaping (Any?, String?) -> Void) {
            let b = JotItBrain.shared
            switch op {
            case "status": reply(b.status(), nil)
            case "connect":
                let presenter = webView?.window?.rootViewController.map { vc -> UIViewController in var top = vc; while let p = top.presentedViewController { top = p }; return top }
                b.connect(from: presenter) { ok, err in reply(["claude": ok, "error": err ?? ""], nil) }
            case "disconnect": b.disconnect(); reply(b.status(), nil)
            case "sort":
                b.sort(text: body["text"] as? String ?? "", context: body["context"] as? String ?? "",
                       rules: body["rules"] as? String ?? "", prefer: body["prefer"] as? String ?? "auto") { reply($0, nil) }
            default: reply(nil, "unknown op")
            }
        }

        // places + live travel time (Apple Maps)
        private func places(_ op: String, _ body: [String: Any], _ reply: @escaping (Any?, String?) -> Void) {
            let p = JotItPlaces.shared
            func coord(_ v: Any?) -> CLLocationCoordinate2D? {
                guard let d = v as? [String: Any], let la = (d["lat"] as? NSNumber)?.doubleValue, let lo = (d["lng"] as? NSNumber)?.doubleValue else { return nil }
                return CLLocationCoordinate2D(latitude: la, longitude: lo)
            }
            switch op {
            case "search": p.search(body["q"] as? String ?? "") { reply(["results": $0], nil) }
            case "here": p.here { place in reply(["place": place.map { $0 as Any } ?? NSNull()], nil) }
            case "eta":
                guard let to = coord(body["to"]) else { reply(["mins": NSNull()], nil); return }
                p.eta(to: to, from: coord(body["from"]), mode: body["mode"] as? String ?? "drive") { m in reply(["mins": m.map { $0 as Any } ?? NSNull()], nil) }
            default: reply(nil, "unknown op")
            }
        }

        // no connection on first launch: a plain retry screen instead of a blank one
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            let html = """
            <html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#1e1e20;color:#eee;font:20px ui-monospace,monospace;text-align:center">
            <div>JOT-IT! NEEDS THE INTERNET<br>THE FIRST TIME.<br><br><a href="\(trusted.absoluteString)" style="color:#ffd23f">TRY AGAIN</a></div></body></html>
            """
            webView.loadHTMLString(html, baseURL: nil)
        }
    }
}
