import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
    private let message = UILabel()
    private let done = UIButton(type: .system)
    private var started = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        message.numberOfLines = 0
        message.textAlignment = .center
        message.text = "正在暂存到 DPFE…"
        done.setTitle("完成", for: .normal)
        done.isEnabled = false
        done.addTarget(self, action: #selector(finish), for: .touchUpInside)
        let stack = UIStackView(arrangedSubviews: [message, done])
        stack.axis = .vertical
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -24)
        ])
    }

    @objc private func finish() {
        extensionContext?.completeRequest(returningItems: nil)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !started else { return }
        started = true
        guard let provider = (extensionContext?.inputItems as? [NSExtensionItem])?.compactMap({ $0.attachments?.first }).first else {
            show(false)
            return
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
            provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { [weak self] url, _ in
                var success = false
                if let url = url, let handle = try? FileHandle(forReadingFrom: url) {
                    defer { try? handle.close() }
                    if let data = try? handle.read(upToCount: 3_000_001), data.count <= 3_000_000 {
                        let png = data.starts(with: [137,80,78,71,13,10,26,10])
                        if png || data.starts(with: [255,216,255]) {
                            success = Self.stage(["image": data, "type": png ? "image/png" : "image/jpeg"])
                        }
                    }
                }
                self?.show(success)
            }
        } else if provider.canLoadObject(ofClass: NSString.self) {
            provider.loadObject(ofClass: NSString.self) { [weak self] item, _ in
                self?.saveText(item as? String)
            }
        } else if provider.canLoadObject(ofClass: NSURL.self) {
            provider.loadObject(ofClass: NSURL.self) { [weak self] item, _ in
                self?.saveText((item as? URL)?.absoluteString)
            }
        } else {
            show(false)
        }
    }

    private nonisolated func saveText(_ text: String?) {
        guard let text = text, !text.isEmpty, text.utf16.count <= 200_000 else { show(false); return }
        show(Self.stage(["text": text]))
    }

    private nonisolated static func stage(_ input: [String: Any]) -> Bool {
        guard let base = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.f1shyu.dpfe") else { return false }
        var payload = input
        payload["id"] = UUID().uuidString
        payload["time"] = Date()
        do {
            let bytes = try PropertyListSerialization.data(fromPropertyList: payload, format: .binary, options: 0)
            var file = base.appendingPathComponent("share-inbox.plist")
            try bytes.write(to: file, options: [.atomic, .completeFileProtection])
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try file.setResourceValues(values)
            return true
        } catch { return false }
    }

    private nonisolated func show(_ success: Bool) {
        DispatchQueue.main.async { [weak self] in
            self?.message.text = success ? "已暂存。请在 24 小时内打开 DPFE，确认后导入。" : "无法暂存。请分享一段文字或 3 MB 以内的 JPG、PNG 图片。"
            self?.done.isEnabled = true
        }
    }
}
