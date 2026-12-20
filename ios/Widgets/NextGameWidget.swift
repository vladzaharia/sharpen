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

extension NextGameEntry: TimelineEntry {}

private struct GameProvider: AppIntentTimelineProvider {
    private func accessory(_ context: Context) -> Bool {
        context.family != .systemSmall && context.family != .systemMedium
    }

    func placeholder(in context: Context) -> NextGameEntry {
        NextGameEntry(at: Date(), accessory: accessory(context), preview: context.isPreview, card: nil)
    }

    func snapshot(for configuration: ChooseTeam, in context: Context) async -> NextGameEntry {
        let now = Date()
        return NextGameEntry(
            at: now, team: configuration.team?.id, accessory: accessory(context), preview: context.isPreview,
            card: GlanceStore.read(at: now))
    }

    func timeline(for configuration: ChooseTeam, in context: Context) async -> Timeline<NextGameEntry> {
        if context.isPreview { return Timeline(entries: [placeholder(in: context)], policy: .never) }
        let now = Date()
        let team = configuration.team?.id
        guard let card = GlanceStore.read(at: now) else {
            return Timeline(
                entries: [NextGameEntry(at: now, card: nil)], policy: .after(now.addingTimeInterval(900)))
        }
        let entries = card.timeline(team: team, now: now).map {
            NextGameEntry(at: $0, team: team, accessory: accessory(context), card: card)
        }
        return Timeline(entries: entries, policy: .atEnd)
    }
}

private struct GameWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: NextGameEntry

    @Environment(\.widgetRenderingMode) private var mode
    @Environment(\.showsWidgetContainerBackground) private var showsBackground
    @Environment(\.widgetContentMargins) private var margins

    private var home: Bool { family == .systemMedium || family == .systemSmall }

    var body: some View {
        Group {
            if home {
                GameBoardView(
                    game: entry.game, date: entry.displayDate, wide: family == .systemMedium,
                    color: mode == .fullColor && showsBackground, example: entry.isExample)
            } else if let game = entry.game {
                GameAccessory(game: game, date: entry.displayDate, inline: family == .accessoryInline)
                    .padding(margins)
            } else {
                Label("Next game", systemImage: "figure.hockey").padding(margins)
            }
        }
        .privacySensitive()
        .widgetURL(entry.destination)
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
