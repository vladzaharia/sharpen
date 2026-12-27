import SwiftUI
import WidgetKit

/// The Lock Screen's three slots. The system draws them in one color, so each
/// one has to read by its shape. An entry holds only what a locked phone may show.
struct HockeyAccessory: View {
    let entry: NextGameEntry
    let family: WidgetFamily
    @Environment(\.dynamicTypeSize) private var type

    private static let pin = "mappin.and.ellipse"
    private var inline: Bool { family == .accessoryInline }
    private var circle: Bool { family == .accessoryCircular }
    private var scale: FaceScale { FaceScale(unit: 1, type: type) }

    var body: some View {
        Group {
            if let game = entry.game {
                if entry.kind == .schedule {
                    calendar(game.state)
                } else if let clock = LockDeadline(game, at: entry.displayDate, kind: entry.kind) {
                    deadline(clock, state: game.state)
                } else {
                    task(game)
                }
            } else {
                page
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.68)
    }

    /// The page a slot opens when there is nothing to say about a game.
    @ViewBuilder private var page: some View {
        switch entry.kind {
        case .next: shortcut("Next game", short: "Games", entry.kind.symbol)
        case .schedule: shortcut("Schedule", short: "Games", entry.kind.symbol)
        #if STRIDE
            case .training: shortcut("My plan", short: "Plan", entry.kind.symbol)
            case .kit: shortcut("My kit", short: "Kit", entry.kind.symbol)
        #else
            case .training: shortcut("Practice", short: "Practice", entry.kind.symbol)
            case .roll: shortcut("Roll call", short: "Roll call", entry.kind.symbol)
        #endif
        }
    }

    // MARK: The three slots

    private func round<Top: View, Bottom: View>(
        _ spoken: String, @ViewBuilder top: () -> Top, @ViewBuilder bottom: () -> Bottom
    ) -> some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 4) {
                top()
                bottom()
            }
            .padding(.horizontal, 7)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
    }

    private func small(_ text: String) -> some View {
        Text(text).font(.system(size: 12.5 * scale.text, weight: .semibold).width(.condensed))
    }

    /// One heavy line between the two small ones that explain it.
    private func box<Top: View, Word: View>(
        detail: String?, @ViewBuilder top: () -> Top, @ViewBuilder word: () -> Word
    ) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            top()
            word().sloped()
            if let detail { Text(detail).font(scale.body(13)) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func shortcut(_ text: String, short: String, _ symbol: String, detail: String? = nil) -> some View {
        if circle {
            round(text) { sign(symbol, 24) } bottom: { small(short) }
        } else if inline {
            Label(text, systemImage: symbol)
        } else {
            HStack(spacing: 8) {
                sign(symbol, 26)
                box(detail: detail) { EmptyView() } word: { Lettering(text, size: 27) }
            }
        }
    }

    @ViewBuilder
    private func sign(_ symbol: String, _ side: CGFloat) -> some View {
        Group {
            if symbol == HockeyWidgetKind.training.symbol {
                Image(.mark).renderingMode(.template).resizable().scaledToFit()
            } else if symbol == Self.pin {
                SignView(sign: .place, side: side)
            } else {
                Image(systemName: symbol).font(.system(size: side * 0.84, weight: .semibold))
            }
        }
        .frame(width: side * 1.1, height: side)
        .accessibilityHidden(true)
    }

    // MARK: What they say

    @ViewBuilder
    private func deadline(_ clock: LockDeadline, state: GameActivity.Trip) -> some View {
        if inline {
            Text(clock.inline)
        } else if circle {
            round(clock.inline) {
                small(clock.compact)
            } bottom: {
                Lettering(Phrase(state, clock.time, period: false), size: 27)
            }
        } else {
            box(detail: clock.detail) {
                Text(clock.title).font(scale.body(12.5))
            } word: {
                Lettering(Phrase(state, clock.time), size: clock.detail == nil ? 38 : 30)
            }
        }
    }

    @ViewBuilder
    private func task(_ game: GlanceGame) -> some View {
        #if STRIDE
            if entry.kind == .kit {
                kit(game.state)
            } else {
                page
            }
        #else
            let board = WidgetBoard(game, at: entry.displayDate, accessory: true)
            let day = TeamDay(game.state, at: entry.displayDate)
            switch board.focus {
            case .tally(let count):
                if inline || circle || board.stamp == nil {
                    // These have no room for the time of a count, so they ask for a look.
                    check(day?.phase ?? (entry.displayDate < game.state.rollCall ? .replies : .roll))
                } else {
                    let goalies = day?.counts?.coverage(practice: game.state.practice, atRink: day?.phase == .roll) ?? ""
                    box(detail: board.caption ?? (goalies.isEmpty ? board.schedule : goalies)) {
                        Text(board.stamp ?? "").font(scale.body(12.5))
                    } word: {
                        Lettering("\(count.value) \(count.label)", size: 24)
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel(count.headline)
                    }
                }
            case .task(let task):
                // A one-line prompt must not leave a stale goalie or lineup claim behind.
                if inline || circle, board.stamp != nil {
                    check(day?.phase)
                } else if circle, let state = coming(game.state, day?.phase) {
                    round("\(state.event) \(state.widgetDate(state.start)) \(state.time(state.start))") {
                        small(state.localized(.dateTime.weekday(.abbreviated)))
                    } bottom: {
                        Lettering(Phrase(state, state.start, period: false), size: 27)
                    }
                } else {
                    shortcut(task, short: Self.short(day?.phase), symbol(day?.phase), detail: board.stamp ?? board.schedule)
                }
            case .time:
                page
            }
        #endif
    }

    #if STRIDE
        @ViewBuilder private func kit(_ state: GameActivity.Trip) -> some View {
            let bag = entry.kitTarget == .bag
            let title = bag ? "Pack my bag" : "Rink details"
            let steps = entry.displayDate < state.countdown ? [] : GameDay.remaining(state, at: entry.displayDate)
            let detail = steps.first { $0.target != .pack }.map {
                "\($0.target.label(practice: state.practice)) \(state.widgetTime($0.time, relativeTo: entry.displayDate))"
            }
            if !inline, !circle, bag, let pack = steps.first(where: { $0.target == .pack }) {
                box(detail: detail) {
                    Text(title).font(scale.body(12.5))
                } word: {
                    Lettering(Phrase(state, pack.time), size: 30)
                }
            } else {
                shortcut(title, short: bag ? "Bag" : "Rink", bag ? entry.kind.symbol : Self.pin, detail: detail)
            }
        }
    #else
        private static func short(_ phase: TeamDay.Phase?) -> String {
            switch phase {
            case .replies: "Replies"
            case .roll: "Arrivals"
            default: "Team"
            }
        }

        private func symbol(_ phase: TeamDay.Phase?) -> String {
            switch phase {
            case .replies: "bell"
            case .bench: "list.bullet"
            default: "checklist"
            }
        }

        /// The game itself, while it asks for nothing.
        private func coming(_ state: GameActivity.Trip, _ phase: TeamDay.Phase?) -> GameActivity.Trip? {
            switch phase {
            case .replies, .roll, .after: nil
            default: entry.displayDate < state.start ? state : nil
            }
        }

        private func check(_ phase: TeamDay.Phase?) -> some View {
            shortcut("Check \(Self.short(phase).lowercased())", short: Self.short(phase), symbol(phase))
        }
    #endif

    @ViewBuilder
    private func calendar(_ state: GameActivity.Trip) -> some View {
        if circle {
            round(state.widgetDate(state.start)) {
                small(state.localized(.dateTime.month(.abbreviated)))
            } bottom: {
                Lettering(state.localized(.dateTime.day()), size: 34)
            }
        } else if inline {
            Text("\(state.widgetDate(state.start)), \(state.time(state.start))")
        } else {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(entry.schedule.enumerated()), id: \.offset) { index, game in
                    let event = game.state
                    HStack(spacing: 4) {
                        Text(event.localized(.dateTime.weekday(.abbreviated).day()))
                        Spacer(minLength: 0)
                        Text(event.time(event.start)).monospacedDigit()
                    }
                    .font(scale.body(15, index == 0 ? .heavy : .semibold))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(event.widgetDate(event.start)), \(event.time(event.start))")
                }
            }
            .frame(maxHeight: .infinity)
        }
    }
}
