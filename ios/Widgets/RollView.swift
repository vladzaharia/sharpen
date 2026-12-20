#if !STRIDE
    import SwiftUI

    struct RollHero: View {
        let entry: NextGameEntry
        let game: GlanceGame
        let layout: BoardLayout
        let color: Bool

        private var square: Bool { layout.square }

        var body: some View {
            let state = game.state
            let day = TeamDay(state, at: entry.displayDate)
            SplitHero(layout: layout, color: color) {
                VStack(spacing: square ? 1 : 4) {
                    if let day, let roll = day.counts, case .arrivals = day.tally {
                        Text("Here").font(square ? .caption.bold() : .headline.bold())
                        HStack(alignment: .firstTextBaseline, spacing: 4) {
                            Text(verbatim: String(roll.arrived))
                                .font(.system(size: square ? 42 : 59, weight: .black).width(.condensed))
                            Text("/ \(roll.expected)").font(square ? .headline.bold() : .title2.weight(.heavy))
                        }
                        .environment(\.layoutDirection, .leftToRight)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(TeamDay.Tally.arrivals(roll.arrived, of: roll.expected).headline)
                        if roll.expected > 0 {
                            Arrivals(here: roll.arrived, total: roll.expected).frame(height: square ? 5 : 8)
                                .accessibilityHidden(true)
                        }
                    } else if let tally = day?.tally {
                        Text(verbatim: String(tally.value))
                            .font(.system(size: square ? 42 : 59, weight: .black).width(.condensed))
                        Text(tally.label).font(square ? .caption.bold() : .headline.bold())
                    } else {
                        Text(day?.headline ?? "Check team")
                            .font(.system(size: square ? 22 : 28, weight: .heavy).width(.condensed))
                            .lineLimit(2).multilineTextAlignment(.center)
                    }
                    if let stamp = day?.stamp { Text(stamp).font(.caption.bold()) }
                }
            } detail: {
                VStack(alignment: square ? .center : .leading, spacing: square ? 2 : 4) {
                    let goalie = day?.phase == .roll ? day?.counts?.coverage(practice: state.practice, atRink: true) : nil
                    let warning = day?.rollAlert ?? (goalie?.isEmpty == false ? goalie : nil)
                    let arrivals = day?.arrivalsWhenShort
                    if !square || warning == nil || arrivals == nil {
                        BoardIdentity(team: game.team ?? state.event, color: color, compact: square)
                    }
                    if let warning {
                        Text(warning).font(.subheadline.bold()).foregroundStyle(color ? BoardStyle.action : .primary)
                    }
                    if let arrivals { Text(arrivals.headline).font(.subheadline.bold()) }
                    if !square || (warning == nil && arrivals == nil) {
                        Text("\(state.widgetDate(state.start)) · \(state.time(state.start))")
                            .font(square ? .caption : .footnote.weight(.medium))
                    }
                    if !square && !layout.expanded {
                        if let info = day?.note, !info.isEmpty && info != warning {
                            Text(info).font(.footnote.bold())
                        }
                        Spacer(minLength: 0)
                        BoardAction(title: day?.phase == .roll ? "Roll call" : "Lineup", url: entry.destination, color: color)
                    }
                }.frame(maxWidth: .infinity, alignment: square ? .center : .leading)
            }
        }
    }

    struct TeamSummary: View {
        let entry: NextGameEntry
        let game: GlanceGame
        let color: Bool

        var body: some View {
            let state = game.state
            let day = TeamDay(state, at: entry.displayDate)
            let roll = day?.phase == .roll
            VStack(spacing: 7) {
                if let counts = day?.counts {
                    if roll {
                        statistic("To reply", "\(counts.missing)")
                        if counts.goalies > 0, counts.goaliesHere != nil {
                            statistic("Goalies expected", "\(counts.goalies)")
                        }
                    } else if entry.kind == .roll {
                        switch day?.tally {
                        case .replies, nil: statistic("Expected", "\(counts.expected)")
                        default: EmptyView()
                        }
                        if counts.goalies > 0 { statistic("Goalies expected", "\(counts.goalies)") }
                    }
                }
                if day?.phase == .replies {
                    statistic("Roll call opens", state.widgetTime(state.rollCall, relativeTo: state.start))
                }
                if entry.displayDate < state.end, entry.displayDate < state.start || entry.kind == .roll {
                    statistic("Scheduled end", state.widgetTime(state.end, relativeTo: state.start))
                }
            }.frame(maxHeight: .infinity)
            HStack(spacing: 8) {
                if roll && entry.kind == .roll {
                    BoardAction(title: "Roll call", url: entry.url(.roll), color: color)
                }
                if roll || entry.kind == .roll {
                    BoardAction(title: "Lineup", url: entry.url(.team), color: color)
                }
                if !roll || entry.kind == .next {
                    BoardAction(title: state.practice ? "Open practice" : "Open game", url: entry.url(.game), color: color)
                }
            }
        }

        private func statistic(_ label: String, _ value: String) -> some View {
            HStack(spacing: 7) {
                Text(label).font(.subheadline.weight(.medium))
                Spacer(minLength: 2)
                Text(value).font(.headline.bold().width(.condensed)).foregroundStyle(color ? BoardStyle.action : .primary)
            }
            .accessibilityElement(children: .combine)
        }
    }
#endif
