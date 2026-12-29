import Capacitor
import UIKit
import UserNotifications
import WidgetKit

final class DPFEBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        webView?.backgroundColor = UIColor(named: "LaunchPaper")
        webView?.scrollView.backgroundColor = .clear
        webView?.isOpaque = false
        bridge?.registerPluginInstance(DPFEWidgetPlugin())
        bridge?.registerPluginInstance(DPFEInboxPlugin())
    }
}

@objc(DPFEWidgetPlugin)
final class DPFEWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "DPFEWidgetPlugin"
    let jsName = "DPFEWidget"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setBadge", returnType: CAPPluginReturnPromise)
    ]

    @objc func update(_ call: CAPPluginCall) {
        guard FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: StudySummary.group) != nil,
              let defaults = UserDefaults(suiteName: StudySummary.group) else {
            call.reject("Widget App Group unavailable")
            return
        }
        if call.getBool("loggedIn", false) {
            let formatter = StudySummary.dateFormatter()
            let day = call.getString("day", "")
            let exam = call.getString("exam", "")
            let summary = StudySummary(
                day: StudySummary.date(day, using: formatter) == nil ? "" : day,
                done: max(0, call.getInt("done", 0)),
                goal: max(0, call.getInt("goal", 0)),
                wrong: max(0, call.getInt("wrong", 0)),
                due: (call.getArray("due") as? [Int]).map { Array($0.prefix(16)) },
                streak: max(0, call.getInt("streak", 0)),
                exam: StudySummary.date(exam, using: formatter) == nil ? "" : exam
            )
            if summary == StudySummary.read(from: defaults) {
                call.resolve()
                return
            }
            do {
                defaults.set(try PropertyListEncoder().encode(summary), forKey: StudySummary.key)
            } catch {
                call.reject("Unable to encode widget summary")
                return
            }
        } else {
            defaults.removeObject(forKey: StudySummary.key)
        }
        WidgetCenter.shared.reloadTimelines(ofKind: StudySummary.kind)
        call.resolve()
    }

    @objc func setBadge(_ call: CAPPluginCall) {
        let count = max(0, call.getInt("count", 0))
        if #available(iOS 16.0, *) {
            UNUserNotificationCenter.current().setBadgeCount(count) { error in
                if let error = error {
                    call.reject(error.localizedDescription)
                } else {
                    call.resolve()
                }
            }
        } else {
            DispatchQueue.main.async {
                UIApplication.shared.applicationIconBadgeNumber = count
                call.resolve()
            }
        }
    }
}

@objc(DPFEInboxPlugin)
final class DPFEInboxPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "DPFEInboxPlugin"
    let jsName = "DPFEInbox"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "peek", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "discard", returnType: CAPPluginReturnPromise)
    ]

    private var file: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: StudySummary.group)?.appendingPathComponent("share-inbox.plist")
    }

    private func load(_ url: URL) -> [String: Any]? {
        guard let data = try? Data(contentsOf: url), data.count <= 3_100_000 else { return nil }
        return (try? PropertyListSerialization.propertyList(from: data, format: nil)) as? [String: Any]
    }

    @objc func peek(_ call: CAPPluginCall) {
        guard let url = file, let value = load(url), let id = value["id"] as? String, let date = value["time"] as? Date else {
            call.resolve([:])
            return
        }
        if Date().timeIntervalSince(date) > 86400 {
            try? FileManager.default.removeItem(at: url)
            call.resolve([:])
        } else if let text = value["text"] as? String {
            call.resolve(["id": id, "text": text])
        } else if let data = value["image"] as? Data, let type = value["type"] as? String {
            call.resolve(["id": id, "image": data.base64EncodedString(), "type": type])
        } else { call.resolve([:]) }
    }

    @objc func discard(_ call: CAPPluginCall) {
        if let url = file, let id = call.getString("id"), load(url)?["id"] as? String == id {
            try? FileManager.default.removeItem(at: url)
        }
        call.resolve()
    }
}
