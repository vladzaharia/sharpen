import AppIntents
import SwiftUI
import WidgetKit

struct TeamOption: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation { "Team" }
    static var defaultQuery: TeamOptions { TeamOptions() }
    let id: String
    let name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct TeamOptions: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [TeamOption] {
        try await suggestedEntities().filter { identifiers.contains($0.id) }
    }

    func suggestedEntities() async throws -> [TeamOption] {
        var seen = Set<String>()
        return (GlanceStore.read()?.games ?? []).compactMap { game in
            guard let id = game.teamID, let team = game.team, seen.insert(id).inserted else { return nil }
            return TeamOption(id: id, name: team)
        }
    }
}

struct ChooseTeam: WidgetConfigurationIntent {
    static var title: LocalizedStringResource { "Next game" }
    @Parameter(title: "Team") var team: TeamOption?
}

private struct NextGame: TimelineEntry {
    let date: Date
    let game: GlanceGame?
}

private struct GameProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> NextGame { NextGame(date: Date(), game: nil) }

    private func entry(_ card: GlanceCard?, team: String?, at date: Date, family: WidgetFamily) -> NextGame {
        let home = family == .systemSmall || family == .systemMedium
        let game = card?.next(team: team, at: date, accessory: !home)
        return NextGame(date: date, game: home ? game : game?.lockScreen)
    }

    func snapshot(for configuration: ChooseTeam, in context: Context) async -> NextGame {
        let now = Date()
        return entry(GlanceStore.read(at: now), team: configuration.team?.id, at: now, family: context.family)
    }

    func timeline(for configuration: ChooseTeam, in context: Context) async -> Timeline<NextGame> {
        let now = Date()
        let team = configuration.team?.id
        guard let card = GlanceStore.read(at: now) else {
            return Timeline(
                entries: [NextGame(date: now, game: nil)], policy: .after(now.addingTimeInterval(900)))
        }
        let entries = card.timeline(team: team, now: now).map {
            entry(card, team: team, at: $0, family: context.family)
        }
        return Timeline(entries: entries, policy: .atEnd)
    }
}

private struct GameWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: NextGame

    var body: some View {
        Group {
            if let game = entry.game {
                let state = game.state
                switch family {
                case .accessoryInline, .accessoryRectangular:
                    if entry.date >= state.countdown, let day = TeamDay(state, at: entry.date) {
                        if family == .accessoryInline {
                            Text(day.headline)
                        } else {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(day.headline).font(.headline)
                                Text(day.detail.isEmpty ? day.schedule : day.detail).font(.caption)
                                if let stamp = day.stamp { Text(stamp).font(.caption2) }
                            }
                        }
                    } else if state.roll == nil, entry.date >= state.countdown,
                        let day = GameDay(state, at: entry.date)
                    {
                        let label = day.next.target.label(practice: state.practice)
                        if family == .accessoryInline {
                            Text("\(label) \(state.time(day.next.time))")
                        } else {
                            VStack(alignment: .leading, spacing: 2) {
                                Label(label, systemImage: day.next.target.symbol).font(.caption.bold())
                                Text(state.time(day.next.time)).font(.title3.bold()).monospacedDigit()
                            }
                        }
                    } else {
                        usualSchedule(game)
                    }
                default:
                    VStack(alignment: .leading, spacing: 3) {
                        Text(game.team ?? state.title).font(.headline).widgetAccentable()
                        Text(state.time(state.start, day: true)).font(.subheadline)
                        Spacer(minLength: 3)
                        HStack {
                            VStack(alignment: .leading, spacing: 2) { summary(game) }
                            #if STRIDE
                                if family == .systemMedium && state.directions {
                                    Spacer()
                                    Button(intent: RinkDirections(key: game.key)) {
                                        Label("Directions", systemImage: "arrow.triangle.turn.up.right.diamond")
                                            .font(.caption.bold())
                                    }.buttonStyle(.bordered)
                                }
                            #endif
                        }
                    }.frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                Label("Next game", systemImage: "figure.hockey")
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.75)
        .privacySensitive()
        .widgetURL(entry.game?.state.game)
        .containerBackground(.background, for: .widget)
    }

    @ViewBuilder
    private func usualSchedule(_ game: GlanceGame) -> some View {
        let state = game.state
        if family == .accessoryInline {
            Text("\(state.title) \(state.time(state.start))")
        } else {
            VStack(alignment: .leading, spacing: 2) {
                Text(state.time(state.start, day: true)).font(.headline)
                summary(game)
            }
        }
    }

    @ViewBuilder
    private func summary(_ game: GlanceGame) -> some View {
        let state = game.state
        #if STRIDE
            if entry.date >= state.start {
                Text("On the ice").font(.headline)
            } else if let dress = state.dress, entry.date >= dress {
                Text("Warm up").font(.headline)
            } else if let arrive = state.arrive, entry.date >= arrive {
                if let dress = state.dress {
                    Text("Dress by \(state.time(dress))").font(.headline)
                } else {
                    Text("Get dressed").font(.headline)
                }
            } else if let leave = state.leave, entry.date >= leave {
                Text("Leave now").font(.headline)
                if let arrive = state.arrive { Text("Arrive \(state.time(arrive))").font(.caption) }
            } else {
                if let pack = state.pack, entry.date >= pack {
                    Text("Pack now").font(.headline)
                } else if let jersey = HockeyJersey(game.jersey) {
                    Text(jersey.label).font(.headline)
                }
                if game.duties > 0 {
                    Text(game.duties == 1 ? "1 duty" : "\(game.duties) duties").font(.caption)
                }
                if let leave = state.leave {
                    Text("Leave \(state.time(leave))").font(.subheadline).foregroundStyle(.secondary)
                }
            }
        #else
            if let day = TeamDay(state, at: entry.date) {
                Text(day.headline).font(.headline)
                if !day.detail.isEmpty && family != .accessoryRectangular {
                    Text(day.detail).font(.caption).lineLimit(2)
                }
                if let stamp = day.stamp {
                    Text(stamp).font(.caption).foregroundStyle(.secondary)
                }
            } else if let roll = state.currentRoll(at: entry.date) {
                Text("\(roll.arrived) of \(roll.expected) here").font(.headline)
                Text("As of \(state.time(state.checked))").font(.caption).foregroundStyle(.secondary)
            }
        #endif
    }
}

struct NextGameWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "NextGame", intent: ChooseTeam.self, provider: GameProvider()) {
            GameWidgetView(entry: $0)
        }
        .configurationDisplayName("Next game")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
    }
}
