import SwiftUI
import WidgetKit

private struct StudyEntry: TimelineEntry {
    let date: Date
    let summary: StudySummary?

    var offset: Int {
        let formatter = StudySummary.dateFormatter()
        guard let summary, let start = StudySummary.date(summary.day, using: formatter) else { return 0 }
        return max(0, Int(date.timeIntervalSince(start) / 86400))
    }

    var due: Int {
        guard let counts = summary?.due, !counts.isEmpty else { return summary?.wrong ?? 0 }
        return counts[min(offset, counts.count - 1)]
    }

    var destination: URL? {
        URL(string: due > 0 ? "dpfe://open/review" : "dpfe://open/home")
    }
}

private struct StudyProvider: TimelineProvider {
    func placeholder(in context: Context) -> StudyEntry {
        StudyEntry(date: Date(), summary: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (StudyEntry) -> Void) {
        let summary = context.isPreview ? nil : StudySummary.read(from: UserDefaults(suiteName: StudySummary.group))
        completion(StudyEntry(date: Date(), summary: summary))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<StudyEntry>) -> Void) {
        let summary = StudySummary.read(from: UserDefaults(suiteName: StudySummary.group))
        let now = Date()
        var entries = [StudyEntry(date: now, summary: summary)]
        guard let summary = summary else {
            completion(Timeline(entries: entries, policy: .never))
            return
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 8 * 3600)!
        let today = calendar.startOfDay(for: now)
        for offset in 1...7 {
            if let date = calendar.date(byAdding: .day, value: offset, to: today) {
                entries.append(StudyEntry(date: calendar.startOfDay(for: date), summary: summary))
            }
        }
        completion(Timeline(entries: entries, policy: .atEnd))
    }
}

private struct StudyView: View {
    let entry: StudyEntry
    @Environment(\.colorScheme) private var colorScheme

    private var teal: Color {
        colorScheme == .dark
            ? Color(red: 42/255, green: 161/255, blue: 152/255)
            : Color(red: 15/255, green: 118/255, blue: 110/255)
    }

    var body: some View {
        if #available(iOS 17.0, *) {
            content.containerBackground(for: .widget) { Color(uiColor: .systemBackground) }
        } else {
            content.padding(14).background(Color(uiColor: .systemBackground))
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("今日刷题").font(.subheadline.weight(.semibold))
            if let summary = entry.summary {
                let formatter = StudySummary.dateFormatter()
                let done = formatter.string(from: entry.date) == summary.day ? summary.done : 0
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Text(String(done)).font(.system(size: 34, weight: .bold))
                    Text("/ \(summary.goal) 题").font(.subheadline).foregroundColor(.secondary)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("已完成 \(done) 题，目标 \(summary.goal) 题")
                Spacer(minLength: 0)
                if let exam = StudySummary.date(summary.exam, using: formatter),
                   let days = formatter.calendar.dateComponents([.day], from: formatter.calendar.startOfDay(for: entry.date), to: exam).day,
                   days >= 0 {
                    Text(days == 0 ? "今天考试" : "距考试 \(days) 天")
                        .font(.caption).foregroundColor(.secondary)
                }
                let streak = entry.offset == 0 || (entry.offset == 1 && summary.done > 0) ? (summary.streak ?? 0) : 0
                Text("到期 \(entry.due) 题 · 连续 \(streak) 天")
                    .font(.subheadline.weight(.semibold))
                    .foregroundColor(entry.due > 0 ? teal : .primary)
            } else {
                Spacer(minLength: 0)
                Text("登录查看进度").font(.headline)
                Text("打开 DPFE").font(.subheadline.weight(.semibold)).foregroundColor(teal)
            }
        }
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.65)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .privacySensitive()
        .widgetURL(entry.destination)
    }
}

@main
struct DPFEWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: StudySummary.kind, provider: StudyProvider()) { entry in
            StudyView(entry: entry)
        }
        .configurationDisplayName("今日刷题")
        .description("查看今日目标、待复习错题和考试倒计时。")
        .supportedFamilies([.systemSmall])
    }
}
