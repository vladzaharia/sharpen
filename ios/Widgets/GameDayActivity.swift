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

/// Keep the target and countdown in the same places as the deadline changes.
/// Absolute times use the rink's time zone, even across midnight.
private struct Deadline: View {
    let state: State
    let day: GameDay
    var compact = false

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: compact ? 4 : 8) {
                Image(.mark)
                    .renderingMode(.original)
                    .resizable()
                    .scaledToFit()
                    .frame(width: compact ? 19 : 30, height: compact ? 19 : 30)
                    .accessibilityHidden(true)
                target
            }
            // Let the Island scale its time next to the logo. On the Lock
            // Screen give very large text priority when space runs out.
            if !compact { target }
        }
        .accessibilityElement(children: .combine)
    }

    private var target: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(day.next.target.label(practice: state.practice))
                .font(compact ? .footnote.bold() : .subheadline.weight(.semibold))
                .foregroundStyle(.white.opacity(0.78))
            Text(state.time(day.next.time))
                .font(compact ? .title3.bold() : .title.bold()).monospacedDigit()
        }
    }
}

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

private struct TeamMark: View {
    let size: CGFloat

    var body: some View {
        Image(.mark)
            .renderingMode(.original)
            .resizable().scaledToFit()
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

private struct TeamHeading: View {
    let state: State
    var compact = false

    var body: some View {
        HStack(spacing: compact ? 6 : 10) {
            TeamMark(size: compact ? 20 : 31)
            TeamClock(state: state) { day in
                VStack(alignment: .leading, spacing: 2) {
                    Text(day.headline)
                        .font(compact ? .headline : .title2.bold())
                    if !day.detail.isEmpty {
                        Text(day.detail)
                            .font(compact ? .caption : .subheadline.weight(.medium))
                            .foregroundStyle(.white.opacity(0.88))
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .lineLimit(1).minimumScaleFactor(0.66)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(state.spokenSchedule)
    }
}

private struct TeamFooter: View {
    let context: Context
    var expanded = false

    var body: some View {
        let state = context.trip
        HStack(spacing: 8) {
            TeamClock(state: state) { day in
                VStack(alignment: .leading, spacing: 2) {
                    Text(day.schedule).font(.subheadline.bold())
                    if !expanded {
                        HStack(spacing: 8) {
                            if let stamp = day.stamp { Text(stamp).layoutPriority(1) }
                            if let time = day.dressedBy { Text("Dressed by \(time)") }
                        }
                        .font(.caption).foregroundStyle(.white.opacity(0.78))
                    }
                }
                .monospacedDigit()
            }
            Spacer(minLength: 0)
            ZStack {
                TeamClock(state: state, alignment: .center) { day in
                    Text(day.phase.shortcut.label)
                }
                .allowsHitTesting(false)
                Button(intent: OpenTripShortcut(key: context.attributes.key)) {
                    Color.clear
                        .frame(width: 82, height: 30)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.bordered).tint(accent)
                .accessibilityLabel("Open current team task")
            }
            .font(.subheadline.bold())
        }
        .lineLimit(1).minimumScaleFactor(0.68)
    }
}

private struct TripFacts: View {
    let state: State
    let day: GameDay

    var body: some View {
        if state.rinkChanged == true {
            Text("Rink changed").font(.subheadline.bold())
        } else if day.next.target == .dress || day.next.target == .start || day.next.target == .end,
            let roll = state.currentRoll(at: day.counter.lowerBound)
        {
            // Lose the old count on the device clock even if the app can't refresh.
            ZStack(alignment: .leading) {
                HStack(spacing: 14) {
                    detail("As of \(state.time(state.checked))", "\(roll.arrived) of \(roll.expected) here")
                    if let short = roll.short, short > 0 {
                        detail(roll.goalies == 1 ? "1 goalie" : "\(roll.goalies) goalies", "\(short) short")
                    } else {
                        detail("Goalies", "\(roll.goalies)")
                    }
                }
                .mask { ClockGate(time: state.rollExpiry, before: true) }
                scheduled.mask { ClockGate(time: state.rollExpiry, before: false) }
            }
        } else {
            scheduled
        }
    }

    private var scheduled: some View {
        HStack(spacing: 14) {
            ForEach(day.related, id: \.target) { step in
                detail(step.target.label(practice: state.practice, short: true), state.time(step.time))
            }
            if day.next.target == .dress || day.next.target == .start, let warmup = state.warmupMinutes {
                detail("Warmup", "\(warmup) min")
            }
            if day.next.target == .home || day.next.target == .headHome, let drive = state.driveMinutes {
                detail("Planned drive", "\(drive) min")
            }
        }
    }

    private func detail(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption.weight(.semibold)).foregroundStyle(.white.opacity(0.78))
            Text(value).font(.subheadline.bold()).monospacedDigit()
        }
    }
}

private struct TripFooter: View {
    let context: Context

    var body: some View {
        let state = context.trip
        HStack(spacing: 8) {
            TripClock(state: state) { day in TripFacts(state: state, day: day) }
            Spacer(minLength: 0)
            // A timer inside an App Intent label can let a tap fall through
            // to the card's URL. Keep the native button above its caption.
            ZStack {
                TripClock(state: state, closed: "Open game") { day in
                    Text(day.shortcut.label).frame(maxWidth: .infinity)
                }
                .frame(maxWidth: 106)
                .allowsHitTesting(false)
                Button(intent: OpenTripShortcut(key: context.attributes.key)) {
                    Color.clear
                        .frame(width: 92, height: 30)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.bordered).tint(accent)
                .accessibilityLabel("Open current trip task")
            }
            .font(.subheadline.bold())
        }
    }
}

extension ActivityViewContext where Attributes == GameActivity {
    /// A player's own night. A Captain's moments, an old roll call and a stale card draw their own way.
    fileprivate var playersNight: Bool {
        !isStale && trip.captain != true && !trip.isLegacyRoll && trip.gameDay != nil
    }
}

/// The button's work is found when it is tapped, so it stays in one place while the card changes under it.
private struct PlayerCard: View {
    let context: Context
    @Environment(\.redactionReasons) private var redaction

    var body: some View {
        let state = context.trip
        ZStack(alignment: .bottomTrailing) {
            TripClock(state: state, closed: "Open game", closedInset: LiveCard.inset) { day in
                LiveCard(moment: LiveMoment(state: state, day: day))
            }
            .frame(height: LiveCard.height)
            .accessibilityHidden(false)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(
                ([state.spokenSchedule]
                    + (redaction.contains(.privacy)
                        ? [] : state.gameDay.map { LiveMoment(state: state, day: $0).facts.map(\.text) } ?? []))
                    .joined(separator: ". "))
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
private struct PlayerButtons: View {
    let context: Context

    var body: some View {
        let state = context.trip
        HStack(spacing: 8) {
            ZStack {
                TripClock(state: state, closed: "Open game") { day in word(day.shortcut.label) }
                    .allowsHitTesting(false)
                Button(intent: OpenTripShortcut(key: context.attributes.key)) { target }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Open current trip task")
            }
            ZStack {
                TripClock(state: state) { day in
                    word("Open game").opacity(day.shortcut == .game ? 0 : 1)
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

private struct TripCard: View {
    let context: Context

    var body: some View {
        if context.playersNight {
            PlayerCard(context: context)
        } else {
            other.padding()
        }
    }

    @ViewBuilder private var other: some View {
        let state = context.trip
        if state.isLegacyRoll, !context.isStale, let roll = state.roll {
            VStack(alignment: .leading, spacing: 4) {
                Text("Roll call").font(.headline)
                Text("\(roll.arrived) of \(roll.expected) here").font(.title3.bold())
                Text("As of \(state.time(state.checked))").font(.caption)
            }
        } else if state.captain == true, !context.isStale, state.teamDay != nil {
            VStack(alignment: .leading, spacing: 8) {
                TeamHeading(state: state)
                TeamFooter(context: context)
            }
            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        } else if !context.isStale && state.gameDay != nil {
            VStack(alignment: .leading, spacing: 10) {
                TripClock(state: state, closed: state.title) { day in
                    HStack(spacing: 8) {
                        Deadline(state: state, day: day).layoutPriority(1)
                        Spacer(minLength: 0)
                        TimeLeft(day: day)
                    }
                }
                .accessibilityHidden(false)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(state.spokenSchedule)
                TripFooter(context: context)
            }
            .lineLimit(1).minimumScaleFactor(0.75).dynamicTypeSize(...DynamicTypeSize.xxLarge)
        } else {
            Label("Open game", systemImage: "figure.hockey").font(.headline)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

@available(iOS 18.0, *)
private struct AdaptiveCard: View {
    @Environment(\.activityFamily) private var family
    let context: Context

    var body: some View {
        if family == .small {
            if !context.isStale && context.trip.teamDay != nil {
                TeamHeading(state: context.trip, compact: true)
            } else if !context.isStale && context.trip.gameDay != nil {
                TripClock(state: context.trip, closed: "Open game") { day in
                    Deadline(state: context.trip, day: day, compact: true)
                }
                .lineLimit(1).minimumScaleFactor(0.7)
                .accessibilityHidden(false)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(context.trip.spokenSchedule)
            } else {
                Label("Open game", systemImage: "figure.hockey").font(.headline)
            }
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
                    if !context.isStale && state.teamDay != nil {
                        TeamMark(size: 25).padding(.leading, 8)
                    } else if context.playersNight {
                        TripClock(state: state, closed: "Open game") { day in
                            LiveHead(moment: LiveMoment(state: state, day: day))
                        }
                        .padding(.leading, 6)
                        .accessibilityHidden(false)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(state.spokenSchedule)
                    } else if !context.isStale && state.gameDay != nil {
                        TripClock(state: state, closed: "Open game") { day in
                            Deadline(state: state, day: day, compact: true)
                        }
                        .padding(.leading, 10)
                        .lineLimit(1).minimumScaleFactor(0.72)
                        .accessibilityHidden(false)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(state.spokenSchedule)
                    } else {
                        Label("Open game", systemImage: "figure.hockey").font(.headline)
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    if !context.isStale && state.teamDay != nil {
                        TeamClock(state: state) { day in
                            Text(day.stamp ?? day.phase.rawValue)
                                .font(.caption.bold()).monospacedDigit()
                                .foregroundStyle(accent)
                        }
                        .lineLimit(1).minimumScaleFactor(0.75)
                        .padding(.trailing, 8)
                    } else if context.playersNight {
                        TripClock(state: state) { day in
                            LiveNext(moment: LiveMoment(state: state, day: day))
                                .frame(maxWidth: .infinity, alignment: .trailing)
                        }
                        .padding(.trailing, 6)
                        .frame(width: 106)
                    } else if !context.isStale {
                        TripClock(state: state) { day in TimeLeft(day: day) }
                            .frame(width: 106).lineLimit(1).minimumScaleFactor(0.65)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    if !context.isStale && state.teamDay != nil {
                        VStack(alignment: .leading, spacing: 4) {
                            TeamClock(state: state) { day in
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(day.headline).font(.headline)
                                    if !day.detail.isEmpty {
                                        Text(day.detail).font(.subheadline).foregroundStyle(.white.opacity(0.88))
                                    }
                                }
                            }
                            .accessibilityHidden(false)
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel(state.spokenSchedule)
                            TeamFooter(context: context, expanded: true)
                        }
                        .lineLimit(1).minimumScaleFactor(0.72)
                        .padding(.horizontal, 7).padding(.bottom, 3)
                    } else if context.playersNight {
                        PlayerButtons(context: context).padding(.horizontal, 5).padding(.bottom, 3)
                    } else if !context.isStale && !context.trip.isLegacyRoll {
                        TripFooter(context: context)
                            .lineLimit(1).minimumScaleFactor(0.75)
                            .padding(.horizontal, 5).padding(.bottom, 3)
                    }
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
        } else if context.playersNight {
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
