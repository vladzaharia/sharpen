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

    @Environment(\.widgetRenderingMode) private var mode
    @Environment(\.showsWidgetContainerBackground) private var showsBackground
    @Environment(\.widgetContentMargins) private var margins

    private var home: Bool { family == .systemMedium || family == .systemSmall }

    var body: some View {
        Group {
            if home {
                GameBoardView(
                    game: entry.game, date: entry.date, wide: family == .systemMedium,
                    color: mode == .fullColor && showsBackground)
            } else if let game = entry.game {
                GameAccessory(game: game, date: entry.date, inline: family == .accessoryInline)
                    .padding(margins)
            } else {
                Label("Next game", systemImage: "figure.hockey").padding(margins)
            }
        }
        .privacySensitive()
        .widgetURL(entry.game?.state.game)
        .containerBackground(for: .widget) {
            if home { BoardBackground(wide: family == .systemMedium) }
        }
    }
}

struct NextGameWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "NextGame", intent: ChooseTeam.self, provider: GameProvider()) {
            GameWidgetView(entry: $0)
        }
        .contentMarginsDisabled()
        .configurationDisplayName("Next game")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
    }
}
