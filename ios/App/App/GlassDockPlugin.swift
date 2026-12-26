#if compiler(>=6.2)
import Capacitor
import UIKit
import WebKit

@available(iOS 26.0, *)
@objc(GlassDockPlugin)
final class GlassDockPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GlassDockPlugin"
    let jsName = "DPFEGlassDock"
    let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "sync", returnType: CAPPluginReturnPromise)]
    private var dock: UIVisualEffectView?
    private var buttons: [UIButton] = []
    private var loading: NSKeyValueObservation?

    @objc func sync(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [self] in
            guard call.getBool("visible", false), let webView = bridge?.webView,
                  let labels = call.getArray("labels", String.self), labels.count == 5 else {
                dock?.isHidden = true
                call.resolve(["visible": false])
                return
            }
            let bar = dock ?? makeDock(in: webView, labels: labels)
            bar.frame = CGRect(x: call.getDouble("x", 0), y: call.getDouble("y", 0),
                               width: call.getDouble("width", 0), height: call.getDouble("height", 0))
            let dark = call.getBool("dark", false)
            bar.overrideUserInterfaceStyle = dark ? .dark : .light
            let teal = dark ? UIColor(red: 0.29, green: 0.82, blue: 0.77, alpha: 1)
                            : UIColor(red: 0.02, green: 0.39, blue: 0.36, alpha: 1)
            let selected = call.getInt("selected", -1)
            for button in buttons {
                let active = button.tag == selected
                button.accessibilityTraits = active ? [.button, .selected] : .button
                button.configuration?.baseForegroundColor = active ? teal : .label
                button.backgroundColor = active ? teal.withAlphaComponent(0.14) : .clear
            }
            bar.isHidden = false
            call.resolve(["visible": true])
        }
    }

    @MainActor private func makeDock(in webView: WKWebView, labels: [String]) -> UIVisualEffectView {
        let bar = UIVisualEffectView(effect: UIGlassEffect(style: .regular))
        bar.cornerConfiguration = .capsule()
        let stack = UIStackView()
        stack.distribution = .fillEqually
        stack.translatesAutoresizingMaskIntoConstraints = false
        bar.contentView.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: bar.contentView.topAnchor, constant: 5),
            stack.bottomAnchor.constraint(equalTo: bar.contentView.bottomAnchor, constant: -5),
            stack.leadingAnchor.constraint(equalTo: bar.contentView.leadingAnchor, constant: 5),
            stack.trailingAnchor.constraint(equalTo: bar.contentView.trailingAnchor, constant: -5)
        ])
        let symbols = ["house.fill", "books.vertical.fill", "book.fill", "list.clipboard.fill", "person.fill"]
        for (index, symbol) in symbols.enumerated() {
            var config = UIButton.Configuration.plain()
            config.image = UIImage(systemName: symbol)
            config.preferredSymbolConfigurationForImage = .init(pointSize: 19, weight: .medium)
            config.imagePlacement = .top
            config.imagePadding = 3
            config.contentInsets = .zero
            config.title = labels[index]
            config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
                var attributes = incoming
                attributes.font = UIFont.systemFont(ofSize: 12, weight: .semibold)
                return attributes
            }
            let button = UIButton(configuration: config)
            button.tag = index
            button.cornerConfiguration = .capsule()
            button.addTarget(self, action: #selector(tapped(_:)), for: .primaryActionTriggered)
            buttons.append(button)
            stack.addArrangedSubview(button)
        }
        webView.addSubview(bar)
        dock = bar
        // Web content can reload without unmounting the React navigation.
        loading = webView.observe(\.isLoading, options: [.new]) { [weak bar] _, change in
            if change.newValue == true {
                DispatchQueue.main.async { bar?.isHidden = true }
            }
        }
        return bar
    }

    @MainActor @objc private func tapped(_ button: UIButton) {
        if !UIAccessibility.isReduceMotionEnabled {
            button.imageView?.addSymbolEffect(.bounce, options: .speed(1.5))
        }
        bridge?.triggerWindowJSEvent(eventName: "dpfe-dock", data: "{\"index\":\(button.tag)}")
    }
}
#endif
