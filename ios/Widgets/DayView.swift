import SwiftUI

struct DayView: View {
    let entry: NextGameEntry
    let game: GlanceGame
    let layout: BoardLayout
    let color: Bool

    private var action: Color { color ? BoardStyle.action : .primary }
    private var state: GameActivity.Trip { game.state }
    private var date: Date { entry.displayDate }
    private var roomForMore: Bool { layout.landscape || layout.portrait }

    var body: some View {
        let grid = layout.landscape ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
        grid {
            VStack(spacing: 0) {
                Group {
                    if entry.kind == .next {
                        GameBoardView(
                            game: game, date: date, wide: !layout.square, color: color, example: entry.isExample)
                    } else {
                        #if STRIDE
                            KitHero(entry: entry, game: game, layout: layout, color: color)
                        #else
                            RollHero(entry: entry, game: game, layout: layout, color: color)
                        #endif
                    }
                }
                .frame(width: layout.heroWidth, height: layout.heroHeight)
                if layout.expanded { detail }
            }
            .frame(width: layout.heroWidth, height: layout.portrait ? layout.size.height * 0.57 : layout.size.height)

            if roomForMore {
                VStack(alignment: .leading, spacing: 5) {
                    if !entry.schedule.isEmpty {
                        Text("Coming up").font(.title3.bold())
                        ScheduleRows(entry: entry, games: entry.schedule, color: color)
                    } else {
                        VStack(spacing: 6) {
                            Text(state.event).font(.headline.bold()).foregroundStyle(action)
                            Text(state.widgetDate(state.start)).font(.title2.bold())
                            ScoreTime(state: state, time: state.start, size: 56)
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                    #if STRIDE
                        if !showGameBesideBag {
                            BoardAction(title: state.practice ? "Open practice" : "Open game", url: entry.url(.game), color: color)
                        }
                    #endif
                }
                .padding(.horizontal, 17).padding(.vertical, 15)
            }
        }
    }

    #if STRIDE
        private var showGameBesideBag: Bool {
            entry.kind == .next && WidgetBoard(game, at: date).action == .rink
        }
    #endif

    private var detail: some View {
        VStack(spacing: 12) {
            #if STRIDE
                TripSteps(state: state, steps: entry.extraSteps, action: action)
                HStack(spacing: 9) {
                    BoardAction(title: GameDay.Shortcut.bag.label, url: entry.url(.bag), color: color)
                    if showGameBesideBag {
                        BoardAction(title: state.practice ? "Open practice" : "Open game", url: entry.url(.game), color: color)
                    } else {
                        BoardAction(title: GameDay.Shortcut.rink.label, url: entry.url(.rink), color: color)
                    }
                }
            #else
                TeamSummary(entry: entry, game: game, color: color)
            #endif
        }
        .frame(maxHeight: .infinity)
        .padding(.horizontal, 16).padding(.vertical, 14)
    }
}

#if STRIDE
    private struct TripSteps: View {
        let state: GameActivity.Trip
        let steps: [GameDay.Step]
        let action: Color

        var body: some View {
            HStack(spacing: 7) {
                ForEach(steps, id: \.target) { step in
                    VStack(spacing: 2) {
                        Text(state.widgetTarget(step, at: state.start)).font(.footnote.weight(.medium))
                        ScoreTime(state: state, time: step.time, size: steps.count == 3 ? 28 : 34)
                            .foregroundStyle(action)
                    }
                    .frame(maxWidth: .infinity)
                    .accessibilityElement(children: .combine)
                }
            }
            .frame(maxHeight: .infinity)
        }
    }

    private struct KitHero: View {
        let entry: NextGameEntry
        let game: GlanceGame
        let layout: BoardLayout
        let color: Bool
        var square: Bool { layout.square }

        private var duty: String? {
            guard game.duties > 0 else { return nil }
            if let names = game.dutyNames, names.count == game.duties {
                return names.joined(separator: " · ")
            }
            return WidgetBoard.Kit(game)?.duty
        }

        var body: some View {
            let jersey = HockeyJersey(game.jersey)
            let state = game.state
            SplitHero(layout: layout, color: color) {
                VStack(spacing: 4) {
                    if color, let tone = jersey?.tone {
                        Sweater(tone: tone).frame(width: 26, height: 26)
                            .scaleEffect(square ? 1.65 : 2.65)
                            .frame(height: square ? 44 : 73)
                            .accessibilityHidden(true)
                    } else {
                        Image(systemName: jersey == nil ? "bag.fill" : "tshirt")
                            .font(.system(size: square ? 30 : 48, weight: .bold)).accessibilityHidden(true)
                    }
                    Text(jersey?.label ?? duty ?? "My kit")
                        .font(.system(size: square ? 22 : 27, weight: .black).width(.condensed))
                        .lineLimit(2).multilineTextAlignment(.center)
                }
            } detail: {
                VStack(alignment: square ? .center : .leading, spacing: square ? 2 : 5) {
                    BoardIdentity(team: game.team ?? state.event, color: color, compact: square)
                    if !square || jersey == nil || duty == nil {
                        Text("\(state.widgetDate(state.start)) · \(state.time(state.start))")
                            .font(square ? .caption : .footnote.weight(.medium))
                    }
                    if jersey != nil, let duty {
                        Text(duty).font(square ? .footnote.bold() : .headline.bold())
                            .foregroundStyle(color ? BoardStyle.action : .primary).lineLimit(square ? 1 : 2)
                    }
                    if !square && !layout.expanded {
                        Spacer(minLength: 0)
                        let action = entry.kitTarget == .bag ? GameDay.Shortcut.bag : .rink
                        BoardAction(title: action.label, url: entry.destination, color: color)
                    }
                }.frame(maxWidth: .infinity, alignment: square ? .center : .leading)
            }
        }
    }
#endif
