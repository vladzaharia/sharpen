import SwiftUI
import WidgetKit

extension GameActivity.Trip {
    func localized(_ format: Date.FormatStyle) -> String {
        var style = format
        style.timeZone = timeZone
        return start.formatted(style)
    }

    var event: String { practice ? "Practice" : "Game" }
}

struct ScheduleView: View {
    let entry: NextGameEntry
    let layout: BoardLayout
    let color: Bool

    var body: some View {
        let games = entry.schedule
        if let first = games.first, layout.square || games.count == 1 {
            opener(first)
        } else if layout.landscape && games.count > 4 {
            let split = (games.count + 1) / 2
            HStack(spacing: 18) {
                column(Array(games.prefix(split)))
                column(Array(games.dropFirst(split)))
            }
            .padding(16)
        } else {
            let count = layout.portrait ? 8 : layout.expanded ? 4 : 2
            column(Array(games.prefix(count))).padding(layout.expanded ? 15 : 11)
        }
    }

    @ViewBuilder
    private func opener(_ game: GlanceGame) -> some View {
        let state = game.state
        let square = layout.square
        let layout = square ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
        layout {
            if square {
                HStack {
                    Text(state.localized(.dateTime.weekday(.abbreviated).month(.abbreviated).day()))
                        .font(.headline.bold())
                }
                .frame(maxWidth: .infinity)
                .frame(height: self.layout.size.height * 0.29)
                .foregroundStyle(color ? BoardStyle.ink : Color.primary)
                .background(color ? BoardStyle.accent : .clear)
                .widgetAccentable()
            } else {
                CalendarDate(state: state, color: color, big: self.layout.expanded)
                    .frame(width: self.layout.size.width * 0.34)
            }
            VStack(spacing: square ? 0 : 6) {
                Text(game.opponent.map { "vs \($0)" } ?? state.event).font(.subheadline.bold())
                ScoreTime(state: state, time: state.start, size: square ? 43 : self.layout.expanded ? 76 : 56)
                if let team = game.team { BoardIdentity(team: team, color: color, compact: square) }
            }
            .padding(square ? 9 : 14)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .accessibilityElement(children: .combine)
    }

    private func column(_ games: [GlanceGame]) -> some View {
        ScheduleRows(entry: entry, games: games, color: color)
    }
}

private struct CalendarDate: View {
    let state: GameActivity.Trip
    let color: Bool
    let big: Bool

    var body: some View {
        VStack(spacing: 0) {
            Text(state.localized(.dateTime.weekday(.abbreviated))).font(big ? .title.bold() : .headline.bold())
            Text(state.localized(.dateTime.day()))
                .font(.system(size: big ? 94 : 58, weight: .black).width(.condensed))
            Text(state.localized(.dateTime.month(.abbreviated))).font(big ? .title2.bold() : .headline.bold())
        }
        .padding(10)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .foregroundStyle(color ? BoardStyle.ink : Color.primary)
        .background(color ? BoardStyle.accent : .clear)
        .widgetAccentable()
        .accessibilityElement(children: .ignore).accessibilityLabel(state.widgetDate(state.start))
    }
}

struct ScheduleRows: View {
    let entry: NextGameEntry
    let games: [GlanceGame]
    let color: Bool

    var body: some View {
        GeometryReader { proxy in
            let row = proxy.size.height / CGFloat(max(1, games.count))
            let tall = row > 88
            VStack(spacing: 0) {
                ForEach(Array(games.enumerated()), id: \.offset) { index, game in
                    let state = game.state
                    let sameDate: (GlanceGame) -> Bool = {
                        $0.state.zone == state.zone && state.sameDay($0.state.start, state.start)
                    }
                    let continued = index > 0 && sameDate(games[index - 1])
                    let together = games.dropFirst(index).prefix(while: sameDate).count
                    let first = entry.schedule.first?.state.start == state.start
                    BoardLink(url: entry.url(.game, game: game)) {
                        HStack(spacing: 10) {
                            VStack(spacing: 0) {
                                Text(state.localized(.dateTime.month(.abbreviated)))
                                    .font(tall ? .headline.bold() : .caption.bold())
                                Text(state.localized(.dateTime.day()))
                                    .font(.system(size: tall ? 40 : 29, weight: .black).width(.condensed))
                            }
                            .frame(width: tall ? 59 : 46, height: min(row - 7, tall ? 77 : 59))
                            .foregroundStyle(color && first ? BoardStyle.ink : color ? BoardStyle.action : .primary)
                            .background {
                                if color {
                                    RoundedRectangle(cornerRadius: 11)
                                        .fill(BoardStyle.accent.opacity(first ? 1 : 0.14))
                                }
                            }
                            .widgetAccentable()
                            .allowsHitTesting(false)
                            .opacity(continued ? 0 : 1)
                            .offset(y: CGFloat(together - 1) * row / 2)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(game.opponent.map { "vs \($0)" } ?? state.event)
                                    .font(tall ? .title3.bold() : .headline.bold())
                                let day = state.localized(.dateTime.weekday(.abbreviated))
                                Text([day, game.team].compactMap { $0 }.joined(separator: " · "))
                                    .font(tall ? .subheadline : .footnote).opacity(0.85)
                            }
                            Spacer(minLength: 0)
                            ScoreTime(state: state, time: state.start, size: tall ? 35 : 29)
                                .frame(maxWidth: proxy.size.width * 0.36, alignment: .trailing)
                                .layoutPriority(1)
                        }
                        .frame(height: row)
                        .contentShape(Rectangle())
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel([game.team, game.opponent.map { "vs \($0)" } ?? state.event, state.widgetDate(state.start), state.time(state.start)]
                            .compactMap { $0 }.joined(separator: ", "))
                    }
                }
            }
        }
    }
}
