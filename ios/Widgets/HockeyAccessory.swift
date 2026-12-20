import SwiftUI
import WidgetKit

/// The entry contains only the information allowed on a locked device.
struct HockeyAccessory: View {
    let entry: NextGameEntry
    let family: WidgetFamily

    private var inline: Bool { family == .accessoryInline }
    private var circle: Bool { family == .accessoryCircular }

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
                shortcut(entry.kind.title, entry.kind.symbol)
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.68)
    }

    private var mark: some View {
        Image(.mark).renderingMode(.template).resizable().scaledToFit()
            .frame(width: 19, height: 19).accessibilityHidden(true)
    }

    @ViewBuilder
    private func shortcut(_ text: String, _ symbol: String, detail: String? = nil) -> some View {
        if circle {
            ZStack {
                AccessoryWidgetBackground()
                if entry.kind == .training {
                    VStack(spacing: 0) {
                        mark
                        #if STRIDE
                            Text("Train").font(.caption2.bold())
                        #else
                            Text(text).font(.caption2.bold().width(.condensed))
                        #endif
                    }
                } else {
                    Image(systemName: symbol).font(.title3.bold())
                }
            }.accessibilityLabel(text)
        } else if inline {
            Label(text, systemImage: symbol)
        } else {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 5) {
                    if entry.kind == .training { mark } else { Image(systemName: symbol).accessibilityHidden(true) }
                    Text(text)
                }.font(.headline.weight(.heavy))
                if let detail { Text(detail).font(.caption) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        }
    }

    @ViewBuilder
    private func deadline(_ clock: LockDeadline, state: GameActivity.Trip) -> some View {
        if inline {
            Text(clock.inline)
        } else if circle {
            VStack(spacing: -1) {
                Text(clock.compact).font(.caption2.bold())
                Text(state.time(clock.time)).font(.headline.weight(.black).width(.condensed))
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(clock.inline)
        } else {
            VStack(alignment: .leading, spacing: 0) {
                Text(clock.title).font(.caption.bold())
                ScoreTime(state: state, time: clock.time, size: clock.detail == nil ? 30 : 26)
                if let detail = clock.detail { Text(detail).font(.caption2) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        }
    }

    @ViewBuilder
    private func task(_ game: GlanceGame) -> some View {
        #if STRIDE
            if entry.kind == .kit {
                let bag = entry.kitTarget == .bag
                let state = game.state
                let next = GameDay.remaining(state, at: entry.displayDate).first(where: { $0.target != .pack })
                let detail = next.map {
                    "\($0.target.label(practice: state.practice)) \(state.widgetTime($0.time, relativeTo: entry.displayDate))"
                }
                shortcut(bag ? "Pack my bag" : "Rink details", bag ? "bag.fill" : "mappin.and.ellipse",
                         detail: entry.displayDate < state.countdown ? nil : detail)
            } else {
                shortcut(entry.kind.title, entry.kind.symbol)
            }
        #else
            let board = WidgetBoard(game, at: entry.displayDate, accessory: true)
            switch board.focus {
            case .tally(let count):
                // The smaller slots cannot fit an observation time with a count.
                let replies = entry.displayDate < game.state.rollCall
                if inline || circle || board.stamp == nil {
                    let action = replies ? "Check replies" : "Check arrivals"
                    let symbol = entry.kind == .next ? "flag.fill" : "person.3.fill"
                    shortcut(action, symbol)
                } else {
                    VStack(alignment: .leading, spacing: 0) {
                        HStack(alignment: .firstTextBaseline, spacing: 4) {
                            Text(verbatim: String(count.value)).font(.system(size: 25, weight: .black))
                            Text(count.label).font(.caption.bold())
                        }.accessibilityElement(children: .ignore).accessibilityLabel(count.headline)
                        if let alert = board.caption { Text(alert).font(.caption2.bold()) }
                        if let stamp = board.stamp { Text(stamp).font(.caption2) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .combine)
                }
            case .task(let task):
                let phase = TeamDay(game.state, at: entry.displayDate)?.phase
                let verb = phase == .replies ? "Check replies" : phase == .roll ? "Check arrivals" : "Check team"
                let symbol = phase == .bench ? "list.bullet" : phase == .after ? "checklist" : entry.kind.symbol
                // A one-line prompt must not leave a stale goalie or lineup claim behind.
                let title = (inline || circle) && board.stamp != nil ? verb : task
                shortcut(title, symbol, detail: board.stamp ?? board.schedule)
            case .time:
                shortcut(entry.kind.title, entry.kind.symbol)
            }
        #endif
    }

    @ViewBuilder
    private func calendar(_ state: GameActivity.Trip) -> some View {
        if circle {
            VStack(spacing: -2) {
                Text(state.localized(.dateTime.month(.abbreviated))).font(.caption2.bold())
                Text(state.localized(.dateTime.day())).font(.title2.weight(.black))
            }.accessibilityElement(children: .ignore).accessibilityLabel(state.widgetDate(state.start))
        } else if inline {
            Text("\(state.widgetDate(state.start)) · \(state.time(state.start))")
        } else {
            VStack(alignment: .leading, spacing: 3) {
                ForEach(Array(entry.schedule.enumerated()), id: \.offset) { index, game in
                    let event = game.state
                    HStack(spacing: 4) {
                        Text(event.localized(.dateTime.weekday(.abbreviated).day()))
                        Spacer(minLength: 0)
                        Text(event.time(event.start)).monospacedDigit()
                    }
                    .font(index == 0 ? .headline.weight(.heavy) : .subheadline.weight(.medium))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(event.widgetDate(event.start)), \(event.time(event.start))")
                }
            }
        }
    }
}
