import Capacitor
import UIKit
import UserNotifications
import WidgetKit

final class DPFEBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(DPFEWidgetPlugin())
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
