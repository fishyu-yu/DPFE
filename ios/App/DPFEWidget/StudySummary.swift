import Foundation

// Compiled into both targets. Absence of the single value means signed out.
struct StudySummary: Codable, Equatable {
    static let kind = "DPFEWidget"
    static let group = "group.com.f1shyu.dpfe"
    static let key = "widget.summary.v1"

    let day: String
    let done: Int
    let goal: Int
    let wrong: Int
    let exam: String

    static func read(from defaults: UserDefaults?) -> StudySummary? {
        guard let data = defaults?.data(forKey: key) else { return nil }
        return try? PropertyListDecoder().decode(Self.self, from: data)
    }

    // Interpret civil dates in the device's time zone, not as UTC timestamps.
    static func dateFormatter() -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.isLenient = false
        return formatter
    }

    static func date(_ value: String, using formatter: DateFormatter) -> Date? {
        guard value.utf8.count == 10, let date = formatter.date(from: value),
              formatter.string(from: date) == value else { return nil }
        return date
    }
}
