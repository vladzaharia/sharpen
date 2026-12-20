import SwiftUI
import WidgetKit

struct HockeyAccessory: View {
    let entry: NextGameEntry
    let family: WidgetFamily

    private var inline: Bool { family == .accessoryInline }
    private var circle: Bool { family == .accessoryCircular }

    var body: some View {
        Group {
            if let game = entry.game {
                switch entry.kind {
                case .schedule:
                    calendar(game.state)
                #if STRIDE
                    case .kit:
                        let bag = entry.kitTarget == .bag
                        shortcut(bag ? "Pack my bag" : "Rink details", bag ? "bag.fill" : "mappin.and.ellipse")
                #else
                    case .roll:
                        if circle {
                            shortcut("Roll call", entry.kind.symbol)
                        } else {
                            GameAccessory(game: game, date: entry.displayDate, inline: inline)
                        }
                #endif
                case .next:
                    if circle {
                        next(game)
                    } else {
                        GameAccessory(game: game, date: entry.displayDate, inline: inline)
                    }
                case .training:
                    shortcut(entry.kind.title, entry.kind.symbol)
                }
            } else {
                shortcut(entry.kind.title, entry.kind.symbol)
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.65)
    }

    @ViewBuilder
    private func shortcut(_ text: String, _ symbol: String) -> some View {
        if circle {
            ZStack {
                AccessoryWidgetBackground()
                Image(systemName: symbol).font(.title3.bold())
            }.accessibilityLabel(text)
        } else if inline {
            Label(text, systemImage: symbol)
        } else {
            Label(text, systemImage: symbol).font(.headline.weight(.heavy))
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    @ViewBuilder
    private func next(_ game: GlanceGame) -> some View {
        let board = WidgetBoard(game, at: entry.displayDate, accessory: true)
        switch board.focus {
        case .time(let step):
            VStack(spacing: -1) {
                Text(step.target.label(practice: game.state.practice, short: true)).font(.caption2.bold())
                Text(game.state.time(step.time)).font(.headline.weight(.black).width(.condensed))
            }
            .accessibilityElement(children: .combine)
        case .tally, .task:
            // A count in this slot would lose its observation time or goalie warning.
            shortcut("Roll call", "person.3.fill")
        }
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
            VStack(alignment: .leading, spacing: 2) {
                ForEach(Array(entry.schedule.enumerated()), id: \.offset) { index, game in
                    let event = game.state
                    HStack(spacing: 4) {
                        Text(event.localized(.dateTime.month(.abbreviated).day()))
                        Spacer(minLength: 0)
                        Text(event.time(event.start)).monospacedDigit()
                    }
                    .font(index == 0 ? .headline.bold() : .subheadline.weight(.medium))
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }
}
