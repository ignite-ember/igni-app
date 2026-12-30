import ActivityKit
import SwiftUI
import WidgetKit

/// igni's Live Activity: the chat igni is working on, on the Lock Screen and
/// in the Dynamic Island, with the cat at work. The app keeps it current
/// while it is open (`IgniWidgetsPlugin.showRun`); after that its timer
/// keeps ticking and the rest says how old it is.
struct RunActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RunAttributes.self) { context in
            RunLockScreenView(chat: context.attributes.chat, state: context.state, stale: context.isStale)
                .activityBackgroundTint(Color("WidgetBackground"))
                .activitySystemActionForegroundColor(.primary)
                .widgetURL(URL(string: context.attributes.link))
        } dynamicIsland: { context in
            let state = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    CatWithBadge(mood: state.mood, size: state.offersAnswers ? 36 : 50, speaking: state.phase == "waiting")
                        .padding(.leading, 2)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    RunClock(state: state)
                        .font(.title3.weight(.semibold))
                        .padding(.trailing, 4)
                }
                // The expanded island is at most 160 points tall. With its two
                // buttons the question goes up under the cat in place of the
                // title (the Lock Screen card keeps it), and the buttons keep
                // clear of the island's rounded bottom edge.
                DynamicIslandExpandedRegion(.center) {
                    if !state.offersAnswers {
                        Text(state.title)
                            .font(.headline)
                            .lineLimit(1)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    RunDetail(chat: context.attributes.chat, state: state, stale: context.isStale, tail: .topLeading, island: true)
                        .padding(.horizontal, 4)
                        .padding(.bottom, state.offersAnswers ? 8 : 0)
                }
            } compactLeading: {
                CatImage(mood: state.mood, speaking: state.phase == "waiting")
                    .frame(width: 24, height: 24)
            } compactTrailing: {
                RunMark(state: state)
            } minimal: {
                RunMark(state: state, minimal: true)
            }
            .widgetURL(URL(string: context.attributes.link))
            .keylineTint(.white)
        }
    }
}

extension RunAttributes.ContentState {
    var mood: CatMood {
        switch phase {
        case "waiting": return .needsYou
        case "done": return .done
        case "failed": return .failed
        default: return .working
        }
    }

    var progress: IgniStatus.Steps? {
        steps.map { IgniStatus.Steps(done: $0.done, total: $0.total, now: $0.now) }
    }

    /// Waiting on a tool approval the card can answer.
    var offersAnswers: Bool { phase == "waiting" && approve == true }
}

struct RunLockScreenView: View {
    let chat: String
    let state: RunAttributes.ContentState
    let stale: Bool

    var body: some View {
        // With its two buttons the card is tallest, at most 160 points: one
        // line of title then, with the clock under the cat to give it room.
        HStack(alignment: .top, spacing: 12) {
            VStack(spacing: 4) {
                CatWithBadge(mood: state.mood, size: 56, speaking: state.phase == "waiting")
                if state.offersAnswers {
                    RunClock(state: state, centered: true)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(.secondary)
                        .frame(width: 56)
                }
            }
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(state.title)
                        .font(.headline)
                        .lineLimit(state.offersAnswers ? 1 : 2)
                        .fixedSize(horizontal: false, vertical: true)
                    if !state.offersAnswers {
                        Spacer(minLength: 4)
                        RunClock(state: state)
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.secondary)
                    }
                }
                RunDetail(chat: chat, state: state, stale: stale, tail: .leading)
            }
        }
        .padding(state.offersAnswers ? 14 : 16)
    }
}

/// How long the run has gone, ticking, or how long it took.
private struct RunClock: View {
    let state: RunAttributes.ContentState
    var centered = false

    var body: some View {
        if let ended = state.endedDate {
            Text(Self.clock(ended.timeIntervalSince(state.sinceDate)))
                .monospacedDigit()
        } else {
            // A timer takes all the width it is offered: "1:02:33" fits this.
            Text(timerInterval: state.sinceDate...Date.distantFuture, countsDown: false)
                .monospacedDigit()
                .multilineTextAlignment(centered ? .center : .trailing)
                .frame(maxWidth: 64, alignment: centered ? .center : .trailing)
        }
    }

    /// "12:04", or "1:02:33" past an hour.
    static func clock(_ seconds: TimeInterval) -> String {
        let t = max(0, Int(seconds.rounded()))
        let (h, m, s) = (t / 3600, t % 3600 / 60, t % 60)
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }
}

/// Under the title: how far it is, what it asks, or how it went.
private struct RunDetail: View {
    let chat: String
    let state: RunAttributes.ContentState
    let stale: Bool
    let tail: BubbleShape.Tail
    var island = false

    private var small: Bool { island && state.offersAnswers }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            switch state.phase {
            case "waiting":
                SpeechBubble(text: state.ask ?? (state.offersAnswers ? "Waiting for your OK" : "Waiting for you to take a look"), tail: tail, lines: 2, tight: small)
                    .font(.subheadline.weight(.medium))
                    .padding(.leading, tail == .leading ? -8 : 0)
                if state.offersAnswers {
                    AnswerButtons(chat: chat, size: small ? .small : .regular)
                }
            case "done":
                Text(doneLine).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
            case "failed":
                Text("Something tripped. Open igni to see what").font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
            default:
                if let steps = state.progress {
                    Text(steps.line).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                    StepsBar(steps: steps)
                } else {
                    Text("On it").font(.subheadline).foregroundStyle(.secondary)
                }
            }
            if stale && !state.isOver && !small {
                Text("Open igni for the latest").font(.caption).foregroundStyle(.tertiary)
            }
        }
    }

    private var doneLine: String {
        guard let s = state.steps else { return "All wrapped up" }
        return s.done >= s.total ? "All \(s.total) steps done" : "\(s.done) of \(s.total) steps done"
    }
}

/// The Dynamic Island's right side: how far, waiting on you, or how it went.
private struct RunMark: View {
    let state: RunAttributes.ContentState
    var minimal = false

    var body: some View {
        switch state.phase {
        case "waiting":
            Image(systemName: "hand.raised.fill").foregroundStyle(.white)
        case "done":
            Image(systemName: "checkmark").font(.body.weight(.bold)).foregroundStyle(.green)
        case "failed":
            Image(systemName: "xmark").font(.body.weight(.bold)).foregroundStyle(.red)
        default:
            if let steps = state.progress {
                HStack(spacing: 4) {
                    StepsRing(steps: steps, size: minimal ? 16 : 17)
                    if !minimal {
                        Text("\(steps.done)/\(steps.total)").font(.caption.weight(.semibold)).monospacedDigit()
                    }
                }
            } else if minimal {
                CatImage(mood: .working).frame(width: 20, height: 20)
            } else {
                RunClock(state: state)
                    .font(.caption.weight(.semibold))
                    .frame(maxWidth: 50)
            }
        }
    }
}

/// Allow once and Reject, for a chat waiting on a tool approval: they open
/// igni, which answers in the chat (`AnswerRunIntent`).
struct AnswerButtons: View {
    /// `regular` and `small` for the Live Activity and the Home Screen;
    /// `lock` for a Lock Screen widget, drawn in one tint, where a filled
    /// button and red would not read.
    enum Size { case regular, small, lock }

    let chat: String
    var size = Size.regular
    /// One over the other, where side by side would squeeze them.
    var stacked = false

    private var label: Font {
        switch size {
        case .regular: return Font.subheadline.weight(.semibold)
        case .small: return Font.footnote.weight(.semibold)
        case .lock: return Font.caption2.weight(.semibold)
        }
    }

    private var padding: CGFloat {
        switch size {
        case .regular: return 8
        case .small: return 6
        case .lock: return 3
        }
    }

    var body: some View {
        let layout = stacked ? AnyLayout(VStackLayout(spacing: 6)) : AnyLayout(HStackLayout(spacing: size == .lock ? 6 : 8))
        layout {
            Button(intent: AnswerRunIntent(chat: chat, choice: "allow")) {
                face("Allow once", filled: true)
            }
            Button(intent: AnswerRunIntent(chat: chat, choice: "reject")) {
                face("Reject", filled: false)
            }
        }
        .buttonStyle(.plain)
    }

    private func face(_ title: String, filled: Bool) -> some View {
        // A margin inside the capsule that space never takes: where it is
        // short, the longer label gets the wider button.
        Text(title)
            .font(label)
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, size == .lock ? 8 : 12)
            .frame(maxWidth: .infinity)
            .padding(.vertical, padding)
            .foregroundStyle(size == .lock ? AnyShapeStyle(.primary) : filled ? AnyShapeStyle(.background) : AnyShapeStyle(.red))
            .background(Capsule().fill(size == .lock ? Color.primary.opacity(filled ? 0.3 : 0.14) : filled ? Color.primary : Color.primary.opacity(0.12)))
    }
}
