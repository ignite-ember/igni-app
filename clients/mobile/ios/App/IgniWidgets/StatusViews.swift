import SwiftUI
import WidgetKit

/// The cat, as drawn in the app, in its mood. On a tinted or clear Home
/// Screen it goes grey like the system's own pictures.
struct CatImage: View {
    let mood: CatMood
    /// Asking the person something: the cat itself, eyes open, says it,
    /// not its "!".
    var speaking = false

    var body: some View {
        let name = speaking ? CatMood.speakingImage : mood.image
        if #available(iOS 18.0, *) {
            Image(name).resizable().interpolation(.high).widgetAccentedRenderingMode(.desaturated).aspectRatio(contentMode: .fit)
        } else {
            Image(name).resizable().interpolation(.high).aspectRatio(contentMode: .fit)
        }
    }
}

/// The cat with its little mark: "zzz" while it naps, sparkles when all is done.
struct CatWithBadge: View {
    let mood: CatMood
    let size: CGFloat
    var speaking = false

    var body: some View {
        CatImage(mood: mood, speaking: speaking)
            .frame(width: size, height: size)
            .overlay(alignment: .topTrailing) {
                if let badge = mood.badge {
                    Image(systemName: badge)
                        .font(.system(size: size * 0.2, weight: .semibold))
                        .foregroundStyle(mood == .failed ? AnyShapeStyle(.red) : AnyShapeStyle(.secondary))
                        .offset(x: size * 0.12, y: -size * 0.02)
                }
            }
    }
}

// MARK: - The cat's bubble, steps and the day

/// A speech bubble, its tail toward the cat: under it, to its left, or above.
struct BubbleShape: Shape {
    enum Tail { case bottomLeading, leading, topLeading }
    var tail: Tail
    var radius: CGFloat = 12
    var size: CGFloat = 7

    func path(in rect: CGRect) -> Path {
        var body = rect
        switch tail {
        case .bottomLeading: body.size.height -= size
        case .leading: body.origin.x += size; body.size.width -= size
        case .topLeading: body.origin.y += size; body.size.height -= size
        }
        var path = Path(roundedRect: body, cornerRadius: radius, style: .continuous)
        var tip = Path()
        switch tail {
        case .bottomLeading:
            let x = body.minX + 20
            tip.move(to: CGPoint(x: x, y: body.maxY - 1))
            tip.addLine(to: CGPoint(x: x - 4, y: body.maxY + size))
            tip.addLine(to: CGPoint(x: x + size + 3, y: body.maxY - 1))
        case .leading:
            let y = body.minY + min(18, body.height / 2)
            tip.move(to: CGPoint(x: body.minX + 1, y: y - size + 1))
            tip.addLine(to: CGPoint(x: body.minX - size, y: y + 2))
            tip.addLine(to: CGPoint(x: body.minX + 1, y: y + size - 1))
        case .topLeading:
            let x = body.minX + 20
            tip.move(to: CGPoint(x: x, y: body.minY + 1))
            tip.addLine(to: CGPoint(x: x - 4, y: body.minY - size))
            tip.addLine(to: CGPoint(x: x + size + 3, y: body.minY + 1))
        }
        tip.closeSubpath()
        path.addPath(tip)
        return path
    }
}

/// What the cat says: the question a chat waiting on the person asks.
struct SpeechBubble: View {
    let text: String
    var tail: BubbleShape.Tail = .bottomLeading
    var lines = 3
    /// Less room above and below the words, where every point counts.
    var tight = false

    var body: some View {
        Text(text)
            .lineLimit(lines)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 10)
            .padding(.vertical, tight ? 5 : 7)
            .padding(.leading, tail == .leading ? 7 : 0)
            .padding(.bottom, tail == .bottomLeading ? 7 : 0)
            .padding(.top, tail == .topLeading ? 7 : 0)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(BubbleShape(tail: tail).fill(Color.primary.opacity(0.08)))
    }
}

/// How far a running chat is through its to-dos, as a small ring.
struct StepsRing: View {
    let steps: IgniStatus.Steps
    var size: CGFloat = 16

    var body: some View {
        ZStack {
            Circle().stroke(Color.primary.opacity(0.15), lineWidth: 2.5)
            Circle()
                .trim(from: 0, to: steps.fraction)
                .stroke(Color.primary, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                .rotationEffect(.degrees(-90))
        }
        .frame(width: size, height: size)
        .widgetAccentable()
    }
}

/// The same, as a bar.
struct StepsBar: View {
    let steps: IgniStatus.Steps

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.primary.opacity(0.12))
                Capsule().fill(Color.primary).frame(width: max(4, geo.size.width * steps.fraction))
            }
        }
        .frame(height: 4)
        .widgetAccentable()
    }
}

/// A dot for every run that finished today, red for a failure: the day
/// at a glance, the latest last.
struct TodayDots: View {
    let today: [Bool]
    var most = 24
    var dot: CGFloat = 6
    var label = true

    var body: some View {
        HStack(spacing: 5) {
            if label {
                Text("Today").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
            }
            HStack(spacing: 3) {
                ForEach(Array(today.suffix(most).enumerated()), id: \.offset) { _, ok in
                    Circle()
                        .fill(ok ? AnyShapeStyle(Color.primary.opacity(0.45)) : AnyShapeStyle(Color.red))
                        .frame(width: dot, height: dot)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Self.spoken(today))
    }

    static func spoken(_ today: [Bool]) -> String {
        let failed = today.filter { !$0 }.count
        let runs = today.count == 1 ? "1 run" : "\(today.count) runs"
        return failed > 0 ? "Today: \(runs) finished, \(failed) failed" : "Today: \(runs) finished"
    }
}

// MARK: - Home Screen

struct SmallStatusView: View {
    let summary: StatusSummary

    var body: some View {
        Group {
            if summary.mood == .needsYou, let ask = summary.ask, let chat = summary.answering {
                answering(ask, chat: chat)
            } else if summary.mood == .needsYou, let ask = summary.ask {
                asking(ask)
            } else {
                telling
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .widgetURL(summary.link)
    }

    /// A call waits on the person's OK: the cat asks beside its bubble,
    /// and the answers go one over the other, as side by side they would
    /// not fit.
    private func answering(_ ask: String, chat: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top, spacing: 2) {
                CatWithBadge(mood: summary.mood, size: 34, speaking: true)
                    .padding(.leading, -4)
                SpeechBubble(text: ask, tail: .leading, lines: 3, tight: true)
                    .font(.caption.weight(.medium))
            }
            Spacer(minLength: 0)
            AnswerButtons(chat: chat, size: .small, stacked: true)
        }
    }

    /// The cat asks the person its question, in a bubble over its head.
    private func asking(_ ask: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            SpeechBubble(text: ask, lines: 4)
                .font(.caption)
            Spacer(minLength: 0)
            HStack(alignment: .bottom, spacing: 6) {
                CatWithBadge(mood: summary.mood, size: 46, speaking: true)
                    .padding(.leading, -4)
                VStack(alignment: .leading, spacing: 0) {
                    Text(summary.headline).font(.subheadline.weight(.semibold)).lineLimit(1)
                    if let detail = summary.detail {
                        Text(detail).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                .padding(.bottom, 4)
            }
        }
    }

    private var telling: some View {
        let stepping = summary.mood == .working ? summary.steps : nil
        let dots = [.done, .quiet, .failed].contains(summary.mood) && !summary.today.isEmpty
        return VStack(alignment: .leading, spacing: 2) {
            CatWithBadge(mood: summary.mood, size: stepping == nil ? 66 : 54)
                .padding(.leading, -6)
                .padding(.top, -6)
            Spacer(minLength: 0)
            Text(summary.headline)
                .font(.headline)
                .lineLimit(1)
            Text(summary.detail ?? summary.quip)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(stepping == nil && !dots ? 2 : 1)
            if let stepping {
                StepsBar(steps: stepping).padding(.top, 3)
                Text(stepping.line)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            } else if dots {
                TodayDots(today: summary.today, most: 12, label: false).padding(.top, 3)
            }
        }
    }
}

/// One line of the medium widget: what needs you, what's running, what's done.
private struct LaneRow: View {
    let symbol: String
    let label: String
    let count: Int
    let first: IgniStatus.Item?
    var failed = 0

    var body: some View {
        let row = HStack(spacing: 10) {
            if let steps = first?.steps {
                StepsRing(steps: steps, size: 17)
                    .frame(width: 20)
            } else {
                Image(systemName: symbol)
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(count > 0 ? AnyShapeStyle(.primary) : AnyShapeStyle(.tertiary))
                    .frame(width: 20)
            }
            VStack(alignment: .leading, spacing: 0) {
                Text(first?.steps.map { "\(label) · \($0.done) OF \($0.total)" } ?? label)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                Text(first?.title ?? "Nothing")
                    .font(.footnote)
                    .foregroundStyle(first == nil ? AnyShapeStyle(.tertiary) : AnyShapeStyle(.primary))
                    .lineLimit(1)
            }
            Spacer(minLength: 4)
            if failed > 0 {
                Label("\(failed)", systemImage: "xmark")
                    .labelStyle(.titleAndIcon)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.red)
            }
            Text("\(count)")
                .font(.title3.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(count > 0 ? AnyShapeStyle(.primary) : AnyShapeStyle(.tertiary))
        }
        if let url = first?.url {
            Link(destination: url) { row }
        } else {
            row
        }
    }
}

struct MediumStatusView: View {
    let summary: StatusSummary
    let status: IgniStatus?

    var body: some View {
        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                CatWithBadge(mood: summary.mood, size: 78, speaking: summary.ask != nil)
                    .padding(.leading, -6)
                Spacer(minLength: 0)
                Text(summary.headline)
                    .font(.headline)
                    .lineLimit(1)
                if summary.today.isEmpty {
                    Text(summary.quip)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                } else {
                    Text(summary.quip)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                    TodayDots(today: summary.today, most: 12, dot: 5, label: false)
                        .padding(.top, 2)
                }
            }
            .frame(width: 112, alignment: .leading)
            VStack(spacing: 8) {
                if let ask = summary.ask, let first = status?.needs.first, let chat = summary.answering {
                    // The question and its answers; what runs under them
                    // where there is room.
                    ViewThatFits(in: .vertical) {
                        VStack(spacing: 8) {
                            asking(ask, first: first)
                            AnswerButtons(chat: chat, size: .small)
                            LaneRow(symbol: "ellipsis.circle", label: "RUNNING", count: status?.counts.running ?? 0, first: status?.running.first)
                        }
                        VStack(spacing: 8) {
                            asking(ask, first: first)
                            AnswerButtons(chat: chat, size: .small)
                            Spacer(minLength: 0)
                        }
                    }
                } else if let ask = summary.ask, let first = status?.needs.first {
                    asking(ask, first: first)
                    running
                    done
                } else {
                    LaneRow(symbol: "hand.raised", label: "NEEDS YOU", count: status?.counts.needs ?? 0, first: status?.needs.first)
                    running
                    done
                }
            }
            .frame(maxHeight: .infinity)
        }
        .widgetURL(summary.link)
    }

    private var running: some View {
        LaneRow(symbol: "ellipsis.circle", label: "RUNNING", count: status?.counts.running ?? 0, first: status?.running.first)
    }

    private var done: some View {
        LaneRow(
            symbol: "checkmark.circle",
            label: "DONE",
            count: max(0, (status?.counts.done ?? 0) - (status?.counts.failed ?? 0)),
            first: status?.done.first,
            failed: status?.counts.failed ?? 0
        )
    }

    /// What needs the person, as the cat's question to them.
    private func asking(_ ask: String, first: IgniStatus.Item) -> some View {
        let bubble = VStack(alignment: .leading, spacing: 1) {
            Text(first.title)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Text(ask)
                .font(.footnote.weight(.medium))
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .padding(.leading, 7)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(BubbleShape(tail: .leading).fill(Color.primary.opacity(0.08)))
        .padding(.leading, -8)
        return Group {
            if let url = first.url {
                Link(destination: url) { bubble }
            } else {
                bubble
            }
        }
    }
}

/// A row of the large widget, with what fits its lane at its end: how long
/// it has been running, when it is due, how it ended.
private struct ItemRow: View {
    enum Trailing { case since, timer, due, outcome }

    let item: IgniStatus.Item
    let trailing: Trailing

    var body: some View {
        let row = HStack(spacing: 8) {
            if trailing == .timer, let steps = item.steps {
                StepsRing(steps: steps, size: 14)
                    .frame(width: 18)
            } else {
                Image(systemName: item.symbol)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(.secondary)
                    .frame(width: 18)
            }
            VStack(alignment: .leading, spacing: 0) {
                Text(item.title)
                    .font(.subheadline)
                    .lineLimit(1)
                if trailing == .timer, let steps = item.steps {
                    Text(steps.line)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 6)
            trailingView
                .font(.caption)
                .monospacedDigit()
                .foregroundStyle(.secondary)
        }
        if let url = item.url {
            Link(destination: url) { row }
        } else {
            row
        }
    }

    @ViewBuilder private var trailingView: some View {
        switch trailing {
        case .timer, .since:
            // How long it has run, or waited: "4:15", ticking, never cut.
            if let since = item.sinceDate {
                Text(since, style: .timer)
                    .multilineTextAlignment(.trailing)
                    .frame(maxWidth: 64, alignment: .trailing)
            }
        case .due:
            if let due = item.dueDate {
                Text(due, style: .time)
            }
        case .outcome:
            Image(systemName: item.ok == false ? "xmark" : "checkmark")
                .font(.caption.weight(.bold))
                .foregroundStyle(item.ok == false ? Color.red : Color.green)
        }
    }
}

private struct LaneSection: View {
    let symbol: String
    let label: String
    let count: Int
    let items: [IgniStatus.Item]
    let trailing: ItemRow.Trailing
    /// What the lane says when it has nothing.
    var empty = "Nothing"
    /// Without its title, when the header above already says it.
    var titled = true

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if titled {
                HStack(spacing: 6) {
                    Image(systemName: symbol)
                    Text(label)
                    Spacer(minLength: 0)
                    if count > items.count {
                        Text("+\(count - items.count) more")
                    }
                }
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.secondary)
            }
            if items.isEmpty {
                Text(empty)
                    .font(.subheadline)
                    .foregroundStyle(.tertiary)
                    .padding(.leading, 26)
            } else {
                ForEach(items) { item in
                    ItemRow(item: item, trailing: trailing)
                }
            }
        }
    }
}

struct LargeStatusView: View {
    let summary: StatusSummary
    let status: IgniStatus?

    /// How many lines fit under the header, the four lanes' titles and the
    /// day's row, shared out in order of urgency; an empty lane takes one
    /// for its "Nothing", a running chat with steps two.
    private static let rowBudget = 6

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Group {
                if let ask = summary.ask {
                    // The cat says what it asks at the top, its bubble
                    // beside it, and what that is under it.
                    HStack(alignment: .top, spacing: 2) {
                        VStack(spacing: 2) {
                            CatWithBadge(mood: summary.mood, size: 68, speaking: true)
                            Text(summary.headline)
                                .font(.subheadline.weight(.semibold))
                                .lineLimit(1)
                                .fixedSize()
                        }
                        SpeechBubble(text: ask, tail: .leading, lines: 3)
                            .font(.subheadline.weight(.medium))
                            .padding(.top, 4)
                    }
                } else {
                    HStack(spacing: 12) {
                        CatWithBadge(mood: summary.mood, size: 68)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(summary.headline).font(.title3.weight(.semibold)).lineLimit(1)
                            Text(summary.quip).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                }
            }
            .widgetURL(summary.link)

            if let chat = summary.answering {
                AnswerButtons(chat: chat)
            }

            if let status {
                let lanes = shares(status)
                LaneSection(symbol: "hand.raised", label: "NEEDS YOU", count: status.counts.needs, items: lanes.needs, trailing: .since, empty: "Nothing needs you",
                            titled: summary.mood != .needsYou)
                LaneSection(symbol: "ellipsis.circle", label: "RUNNING", count: status.counts.running, items: lanes.running, trailing: .timer, empty: "Nothing running")
                LaneSection(symbol: "clock", label: "UP NEXT", count: status.counts.next, items: lanes.next, trailing: .due, empty: "Nothing scheduled")
                LaneSection(symbol: "checkmark.circle", label: "DONE", count: status.counts.done, items: lanes.done, trailing: .outcome, empty: "Nothing new")
                Spacer(minLength: 0)
                HStack(spacing: 6) {
                    if summary.today.isEmpty {
                        Text("Nothing finished yet today").font(.caption2).foregroundStyle(.tertiary)
                    } else {
                        TodayDots(today: summary.today)
                    }
                    Spacer(minLength: 4)
                    if let updated = summary.updated {
                        Text("Updated \(updated, style: .time)")
                            .font(.caption2)
                            .foregroundStyle(.tertiary)
                    }
                }
            } else {
                Spacer(minLength: 0)
                Text("The cat keeps watch on your chats, jobs and watchers once igni has opened.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                Spacer(minLength: 0)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    /// The rows each lane gets: one each, then more for what needs you,
    /// what's running, what's next (two at most) and what's done, in turn.
    private func shares(_ s: IgniStatus) -> (needs: [IgniStatus.Item], running: [IgniStatus.Item], next: [IgniStatus.Item], done: [IgniStatus.Item]) {
        let lanes = [s.needs, s.running, s.next, s.done]
        // A running chat with steps takes a second line; a bubble in the
        // header takes one from the lanes, and its answers another.
        func cost(_ lane: Int, _ index: Int) -> Int { lane == 1 && lanes[1][index].steps != nil ? 2 : 1 }
        var take = lanes.map { min($0.count, 1) }
        var left = Self.rowBudget - (summary.ask == nil ? 0 : 1) - (summary.answering == nil ? 0 : 1)
        for i in lanes.indices { left -= take[i] == 0 ? 1 : cost(i, 0) }
        var grew = true
        while left > 0 && grew {
            grew = false
            for i in lanes.indices where take[i] < lanes[i].count && (i != 2 || take[i] < 2) {
                let c = cost(i, take[i])
                guard left >= c else { continue }
                take[i] += 1
                left -= c
                grew = true
            }
        }
        return (Array(s.needs.prefix(take[0])), Array(s.running.prefix(take[1])), Array(s.next.prefix(take[2])), Array(s.done.prefix(take[3])))
    }
}

// MARK: - Lock Screen

struct CircularStatusView: View {
    let summary: StatusSummary

    var body: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 1) {
                CatGlyph()
                    .frame(width: 26, height: 24)
                if let count = summary.badgeCount {
                    HStack(spacing: 1) {
                        if summary.counts.needs > 0 {
                            Image(systemName: "hand.raised.fill").font(.system(size: 8, weight: .bold))
                        }
                        Text("\(count)").font(.system(size: 13, weight: .semibold)).monospacedDigit()
                    }
                }
            }
            .widgetAccentable()
        }
        .widgetURL(summary.link)
    }
}

struct RectangularStatusView: View {
    let summary: StatusSummary

    var body: some View {
        Group {
            if summary.mood == .needsYou, let ask = summary.ask, let chat = summary.answering {
                answering(ask, chat: chat)
            } else {
                telling
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .widgetURL(summary.link)
    }

    /// A call waits on the person's OK: the question, its answers under it.
    private func answering(_ ask: String, chat: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .top, spacing: 5) {
                CatGlyph().frame(width: 15, height: 14).widgetAccentable()
                Text(ask).font(.caption.weight(.medium)).lineLimit(2)
            }
            AnswerButtons(chat: chat, size: .lock)
        }
    }

    private var telling: some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 5) {
                CatGlyph().frame(width: 15, height: 14)
                Text(summary.headline).font(.headline).lineLimit(1)
            }
            .widgetAccentable()
            if summary.mood == .needsYou, let ask = summary.ask {
                Text(ask).font(.caption).lineLimit(2)
            } else {
                Text(summary.countsLine).font(.caption).lineLimit(1)
                if let line = summary.mood == .working ? summary.steps?.line : nil {
                    Text(line).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                } else if let detail = summary.detail {
                    Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
        }
    }
}

struct InlineStatusView: View {
    let summary: StatusSummary

    var body: some View {
        Label(summary.headline, systemImage: summary.mood.inlineSymbol)
            .widgetURL(summary.link)
    }
}
