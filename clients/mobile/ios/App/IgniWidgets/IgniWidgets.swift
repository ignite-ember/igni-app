import SwiftUI
import WidgetKit

/// igni's widgets: one status widget, from a corner of the Home Screen to
/// the whole of a Lock Screen line, with the cat keeping watch, and the
/// Live Activity of the chat that runs.
@main
struct IgniWidgetBundle: WidgetBundle {
    var body: some Widget {
        IgniStatusWidget()
        RunActivityWidget()
    }
}

struct IgniStatusWidget: Widget {
    static let kind = "igni.status"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: Self.kind, provider: StatusProvider()) { entry in
            StatusWidgetView(entry: entry)
        }
        .configurationDisplayName("igni")
        .description("What needs you, what's running and what's done, with the cat keeping watch.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

struct StatusEntry: TimelineEntry {
    let date: Date
    let status: IgniStatus?
}

/// The app reloads the widgets whenever what it shows changes
/// (`IgniWidgetsPlugin`). Between those, a widget looks again every
/// quarter of an hour, so "Updated" and "Been a while" stay true.
struct StatusProvider: TimelineProvider {
    func placeholder(in context: Context) -> StatusEntry {
        StatusEntry(date: Date(), status: .sample)
    }

    func getSnapshot(in context: Context, completion: @escaping (StatusEntry) -> Void) {
        let stored = StatusStore.load()
        completion(StatusEntry(date: Date(), status: context.isPreview ? (stored ?? .sample) : stored))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<StatusEntry>) -> Void) {
        let now = Date()
        let entry = StatusEntry(date: now, status: StatusStore.load())
        completion(Timeline(entries: [entry], policy: .after(now.addingTimeInterval(15 * 60))))
    }
}

struct StatusWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: StatusEntry

    var body: some View {
        let summary = StatusSummary(entry.status, now: entry.date)
        content(summary)
            .containerBackground(for: .widget) {
                Color("WidgetBackground")
            }
    }

    @ViewBuilder private func content(_ summary: StatusSummary) -> some View {
        switch family {
        case .systemMedium:
            MediumStatusView(summary: summary, status: entry.status)
        case .systemLarge, .systemExtraLarge:
            LargeStatusView(summary: summary, status: entry.status)
        case .accessoryCircular:
            CircularStatusView(summary: summary)
        case .accessoryRectangular:
            RectangularStatusView(summary: summary)
        case .accessoryInline:
            InlineStatusView(summary: summary)
        default:
            SmallStatusView(summary: summary)
        }
    }
}
