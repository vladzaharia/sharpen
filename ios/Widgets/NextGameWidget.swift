import AppIntents
import SwiftUI
import WidgetKit

extension WidgetFamily {
    /// Accessory entries never acquire private details, even if iOS adds
    /// another compact presentation in a future release.
    var homeBoard: Bool {
        if #available(iOS 27.0, *), self == .systemExtraLargePortrait { return true }
        return [.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge].contains(self)
    }

    static var hockeyFamilies: [Self] {
        var families: [Self] = [.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge]
        if #available(iOS 27.0, *) { families.append(.systemExtraLargePortrait) }
        return families + [.accessoryRectangular, .accessoryCircular, .accessoryInline]
    }
}

extension NextGameEntry: TimelineEntry {}

private struct GameProvider<Choice: WidgetChoice>: AppIntentTimelineProvider {
    typealias Intent = Choice
    typealias Entry = NextGameEntry

    let kind: HockeyWidgetKind

    func placeholder(in context: Context) -> Entry {
        Entry(at: Date(), accessory: !context.family.homeBoard, preview: context.isPreview, kind: kind, card: nil)
    }

    func snapshot(for configuration: Choice, in context: Context) async -> Entry {
        let now = Date()
        return Entry(
            at: now, team: configuration.teamKey, accessory: !context.family.homeBoard,
            preview: context.isPreview, kind: kind, focus: configuration.selection,
            card: GlanceStore.read(at: now))
    }

    func timeline(for configuration: Choice, in context: Context) async -> Timeline<Entry> {
        if context.isPreview { return Timeline(entries: [placeholder(in: context)], policy: .never) }
        let now = Date()
        let team = configuration.teamKey
        let card = GlanceStore.read(at: now)
        let moments = card?.timeline(team: team, now: now, kind: kind) ?? [now]
        let entries = moments.map {
            Entry(
                at: $0, team: team, accessory: !context.family.homeBoard, kind: kind,
                focus: configuration.selection, card: card)
        }
        return Timeline(entries: entries, policy: card == nil ? .after(now.addingTimeInterval(900)) : .atEnd)
    }
}

private struct GameWidgetView: View {
    let entry: NextGameEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetRenderingMode) private var mode
    @Environment(\.showsWidgetContainerBackground) private var showsBackground
    @Environment(\.widgetContentMargins) private var margins

    var body: some View {
        WidgetFace(entry: entry, family: family, color: mode == .fullColor && showsBackground)
            .padding(family.homeBoard ? EdgeInsets() : margins)
            .privacySensitive()
            .widgetURL(entry.destination)
            .containerBackground(for: .widget) {
                if family.homeBoard { WidgetBackground(entry: entry, family: family) }
            }
    }
}

@MainActor
private func teamWidget(_ kind: HockeyWidgetKind) -> some WidgetConfiguration {
    AppIntentConfiguration(
        kind: kind.rawValue, intent: ChooseTeam.self,
        provider: GameProvider<ChooseTeam>(kind: kind)
    ) {
        GameWidgetView(entry: $0)
    }
    .contentMarginsDisabled()
    .configurationDisplayName(kind.title)
    .supportedFamilies(WidgetFamily.hockeyFamilies)
}

struct NextGameWidget: Widget {
    var body: some WidgetConfiguration { teamWidget(.next) }
}

struct ScheduleWidget: Widget {
    var body: some WidgetConfiguration { teamWidget(.schedule) }
}

#if STRIDE
    struct KitWidget: Widget {
        var body: some WidgetConfiguration { teamWidget(.kit) }
    }
#else
    struct RollWidget: Widget {
        var body: some WidgetConfiguration { teamWidget(.roll) }
    }
#endif

struct TrainingWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(
            kind: HockeyWidgetKind.training.rawValue, intent: ChooseTraining.self,
            provider: GameProvider<ChooseTraining>(kind: .training)
        ) {
            GameWidgetView(entry: $0)
        }
        .contentMarginsDisabled()
        .configurationDisplayName(HockeyWidgetKind.training.title)
        .supportedFamilies(WidgetFamily.hockeyFamilies)
    }
}
