import ActivityKit
import SwiftUI
import WidgetKit

private typealias State = GameActivity.Trip
private typealias Context = ActivityViewContext<GameActivity>

extension ActivityViewContext where Attributes == GameActivity {
    fileprivate var trip: GameActivity.Trip { attributes.resolve(state) }
}

#if RALLY
    private let accent = Color(red: 1, green: 80 / 255, blue: 100 / 255)
#else
    private let accent = Color(red: 20 / 255, green: 214 / 255, blue: 1)
#endif
private let ink = Color(red: 22 / 255, green: 28 / 255, blue: 31 / 255)

private struct TimeLeft: View {
    let day: GameDay
    var compact = false

    var body: some View {
        // A scheduled finish is not a live game clock.
        if day.next.target != .end {
            if #available(iOS 18.0, *) {
                Text(.currentDate, format: GameDay.minuteTimer(day.counter))
                    .font(compact ? .caption.bold() : .title2.bold())
                    .monospacedDigit().multilineTextAlignment(.trailing)
                    .minimumScaleFactor(0.7)
                    .foregroundStyle(accent)
            } else {
                // iOS 17 adds seconds to relative times. Pair the scheduled
                // minute with progress, omitting the system timer label.
                ProgressView(timerInterval: day.counter, countsDown: true) {
                    EmptyView()
                } currentValueLabel: {
                    EmptyView()
                }
                .progressViewStyle(.linear)
                .tint(accent)
                .frame(width: 94)
            }
        }
    }
}

/// ActivityKit archives this view. A system ProgressView keeps following its
/// interval even while the phone is locked and the app isn't running. Take
/// a high-contrast sample across its centre to reveal one scheduled layer.
/// The track is always black and the fill white, independent of app tint.
private struct ClockGate: View {
    let time: Date
    let before: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ProgressView(
            timerInterval: time.addingTimeInterval(reduceMotion ? -0.001 : -0.1)...time, countsDown: before
        ) {
            EmptyView()
        } currentValueLabel: {
            EmptyView()
        }
        .progressViewStyle(.linear)
        .tint(.white)
        .frame(height: 4)
        .background(.black)
        .compositingGroup()
        .contrast(4)
        .luminanceToAlpha()
        .scaleEffect(x: 1.5, y: 90)
        .accessibilityHidden(true)
    }
}

/// Stable geometry and a single hit target. Each layer contains only dates
/// and symbols. The App Intent independently resolves the action on tap.
private struct TripClock<Content: View>: View {
    let state: State
    var closed: String?
    var closedInset: CGFloat = 0
    @ViewBuilder let content: (GameDay) -> Content

    var body: some View {
        let stages = state.stages
        ZStack(alignment: .leading) {
            ForEach(stages, id: \.next.target) { stage in
                let from = stage.counter.lowerBound
                content(stage)
                    .mask {
                        if from == stages.first?.counter.lowerBound {
                            Color.white
                        } else {
                            ClockGate(time: from, before: false)
                        }
                    }
                    .mask { ClockGate(time: min(stage.next.time, state.visibleUntil), before: true) }
            }
            if let closed {
                Text(closed).padding(.horizontal, closedInset)
                    .mask { ClockGate(time: state.visibleUntil, before: false) }
            }
        }
        .accessibilityHidden(true)
    }
}

extension State {
    // VoiceOver gets one ordered schedule, never overlapping copies of
    // the same label from the different visual presentations.
    fileprivate var spokenSchedule: String {
        if captain == true {
            // Don't expose a hidden, expired observation to VoiceOver.
            let dress = teamDay?.dressedBy.map { "Dressed by \($0). " } ?? ""
            return "Rally. Roll call \(time(rollCall)). \(dress)\(title) \(time(start)). Scheduled end \(time(end))."
        }
        return stages.map {
            "\($0.next.target.label(practice: practice)) \(time($0.next.time))"
        }.joined(separator: ". ")
    }
}

/// Timed layers let the lock screen hide old counts and change tasks while
/// the host sleeps. A shortfall and its expiry can fall in the same phase.
private struct TeamClock<Content: View>: View {
    let state: State
    var alignment: Alignment = .leading
    @ViewBuilder let content: (TeamDay) -> Content

    var body: some View {
        let stages = state.teamStages
        ZStack(alignment: alignment) {
            ForEach(stages, id: \.from) { stage in
                content(stage)
                    .mask {
                        if stage.from == stages.first?.from {
                            Color.white
                        } else {
                            ClockGate(time: stage.from, before: false)
                        }
                    }
                    .mask { ClockGate(time: stage.until, before: true) }
            }
        }
        .accessibilityHidden(true)
    }
}

/// One clock for both cards: a player's steps or a Captain's stages, then the end of the night.
private struct LiveClock<Content: View>: View {
    let context: Context
    var closedInset: CGFloat = 0
    var closes = true
    @ViewBuilder let content: (LiveMoment) -> Content

    var body: some View {
        let state = context.trip
        if context.isStale {
            content(LiveMoment(state: state, source: .stale(over: Date() >= state.visibleUntil)))
        } else if state.isLegacyRoll, let roll = state.roll {
            content(LiveMoment(state: state, source: .oldRoll(roll)))
        } else if state.captain == true, state.teamDay != nil {
            ZStack(alignment: .leading) {
                TeamClock(state: state) { team in content(LiveMoment(state: state, team: team)) }
                if closes {
                    Text("Open game").padding(.horizontal, closedInset)
                        .mask { ClockGate(time: state.visibleUntil, before: false) }
                }
            }
        } else if state.gameDay != nil {
            TripClock(state: state, closed: closes ? "Open game" : nil, closedInset: closedInset) { day in
                content(LiveMoment(state: state, day: day))
            }
        } else {
            content(LiveMoment(state: state, source: .stale(over: true)))
        }
    }
}

extension ActivityViewContext where Attributes == GameActivity {
    /// What the card shows as it is first drawn, for the words read out.
    fileprivate var moment: LiveMoment {
        let state = trip
        if isStale { return LiveMoment(state: state, source: .stale(over: Date() >= state.visibleUntil)) }
        if state.isLegacyRoll, let roll = state.roll { return LiveMoment(state: state, source: .oldRoll(roll)) }
        if let team = state.teamDay { return LiveMoment(state: state, team: team) }
        if let day = state.gameDay { return LiveMoment(state: state, day: day) }
        return LiveMoment(state: state, source: .stale(over: true))
    }

    fileprivate func spoken(hidden: Bool) -> String {
        let moment = moment.redacted(hidden ? .privacy : [])
        let lead: [String] =
            switch moment.source {
            case .night: [trip.spokenSchedule]
            case .team: [trip.spokenSchedule, moment.heading, moment.headline.spoken]
            case .oldRoll, .stale: [moment.heading, moment.headline.spoken]
            }
        if let rink = moment.newRink, let old = moment.spokenFacts.first, old.hasPrefix("was ") {
            return ([moment.lede, "\(rink), \(old)"] + moment.spokenFacts.dropFirst() + lead).joined(separator: ". ")
        }
        return (lead + moment.spokenFacts).joined(separator: ". ")
    }
}

/// The button's work is found when it is tapped, so it stays in one place while the card changes under it.
private struct TripCard: View {
    let context: Context
    @Environment(\.redactionReasons) private var redaction

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            LiveClock(context: context, closedInset: LiveCard.inset) { LiveCard(moment: $0) }
                .frame(height: LiveCard.height)
                .accessibilityHidden(false)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(context.spoken(hidden: redaction.contains(.privacy)))
            HStack(spacing: 8) {
                button(place: 1, label: "Open other trip task")
                button(place: 0, label: "Open current trip task")
            }
            .padding(.trailing, 14).padding(.bottom, 11)
        }
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }

    private func button(place: Int, label: String) -> some View {
        Button(intent: OpenTripShortcut(key: context.attributes.key, place: place)) {
            Color.clear
                .frame(width: LiveSign.side, height: LiveSign.side)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// The open Island's words: the card's own action, and the way into the game.
private struct LiveButtons: View {
    let context: Context

    var body: some View {
        let state = context.trip
        HStack(spacing: 8) {
            ZStack {
                LiveClock(context: context) { word($0.action) }
                    .allowsHitTesting(false)
                Button(intent: OpenTripShortcut(key: context.attributes.key)) { target }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Open current trip task")
            }
            ZStack {
                LiveClock(context: context, closes: false) { moment in
                    word("Open game").opacity(moment.action == "Open game" ? 0 : 1)
                }
                .allowsHitTesting(false)
                Link(destination: state.destination) { target }.accessibilityLabel("Open game")
            }
        }
        .font(.subheadline.bold())
        .lineLimit(1).minimumScaleFactor(0.7)
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }

    private var target: some View {
        Color.clear.frame(maxWidth: .infinity).frame(height: 36).contentShape(Capsule())
    }

    private func word(_ text: String) -> some View {
        Text(text).frame(maxWidth: .infinity).frame(height: 36).background(FaceStyle.button, in: Capsule())
    }
}

@available(iOS 18.0, *)
private struct AdaptiveCard: View {
    @Environment(\.activityFamily) private var family
    @Environment(\.redactionReasons) private var redaction
    let context: Context

    var body: some View {
        if family == .small {
            LiveClock(context: context) { LiveSmall(moment: $0) }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(context.spoken(hidden: redaction.contains(.privacy)))
        } else {
            TripCard(context: context)
        }
    }
}

@available(iOS 18.0, *)
struct AdaptiveGameDayActivity: Widget {
    var body: some WidgetConfiguration {
        GameDayActivity().body.supplementalActivityFamilies([.small])
    }
}

/// On a narrow Island two full-width trailing labels collide. Let the OS
/// display the two product marks alone in that presentation.
@available(iOS 27.0, *)
private struct AdaptiveTrailing<Content: View>: View {
    @Environment(\.isDynamicIslandLimitedInWidth) private var limited
    @ViewBuilder let content: () -> Content

    var body: some View {
        if !limited { content() }
    }
}

struct GameDayActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: GameActivity.self) { context in
            Group {
                if #available(iOS 18.0, *) {
                    AdaptiveCard(context: context)
                } else {
                    TripCard(context: context)
                }
            }
            .foregroundStyle(.white)
            .activityBackgroundTint(FaceStyle.ground)
            .activitySystemActionForegroundColor(.white)
            .widgetURL(context.trip.destination)
        } dynamicIsland: { context in
            let state = context.trip
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    LiveClock(context: context) { LiveHead(moment: $0) }
                        .padding(.leading, 6)
                        .accessibilityHidden(false)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(context.spoken(hidden: false))
                }
                DynamicIslandExpandedRegion(.trailing) {
                    LiveClock(context: context, closes: false) { moment in
                        LiveNext(moment: moment).frame(maxWidth: .infinity, alignment: .trailing)
                    }
                    .padding(.trailing, 6)
                    .frame(width: 106)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    LiveButtons(context: context).padding(.horizontal, 5).padding(.bottom, 3)
                }
            } compactLeading: {
                symbol(context)
            } compactTrailing: {
                if #available(iOS 27.0, *) {
                    AdaptiveTrailing { compactDetail(context) }
                } else {
                    compactDetail(context)
                }
            } minimal: {
                symbol(context)
            }
            .keylineTint(accent)
            .widgetURL(state.destination)
        }
    }

    @ViewBuilder
    private func compactDetail(_ context: Context) -> some View {
        let state = context.trip
        if !context.isStale && state.teamDay != nil {
            TeamClock(state: state, alignment: .center) { day in
                Text(day.chip).font(.caption.bold()).monospacedDigit()
            }
            .frame(width: 52).lineLimit(1).minimumScaleFactor(0.7)
        } else if !context.isStale && !state.isLegacyRoll && state.gameDay != nil {
            TripClock(state: state) { day in
                // The way there counts down. The rest of the night names its time.
                if #available(iOS 18.0, *), day.next.target == .leave || day.next.target == .arrive {
                    TimeLeft(day: day, compact: true)
                } else {
                    Text(LiveMoment(state: state, day: day).word.parts.map(\.text).joined())
                        .font(.caption.bold()).monospacedDigit()
                }
            }
            .frame(width: 52)
            .lineLimit(1).minimumScaleFactor(0.7)
        } else if !context.isStale {
            TripClock(state: state) { day in
                if #available(iOS 18.0, *), day.next.target != .end {
                    TimeLeft(day: day, compact: true)
                } else {
                    Text(state.time(day.next.time)).font(.caption.bold())
                }
            }
            .frame(width: 52)
            .lineLimit(1).minimumScaleFactor(0.7)
        }
    }

    private func symbol(_ context: Context) -> some View {
        // When both apps are active the logo may be the only visible content.
        Image(.mark).renderingMode(.original).resizable().scaledToFit()
            .frame(width: 20, height: 20)
            .accessibilityLabel(context.isStale ? "Open game" : context.trip.spokenSchedule)
    }
}
