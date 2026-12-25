import AppIntents

// Real teams have opaque, scoped keys. Explicit defaults let someone return
// to the combined view without having to remove and re-add the widget.
private let allTeams = "all"

struct TeamOption: AppEntity {
    static let all = TeamOption(id: allTeams, name: "All teams")
    static var typeDisplayRepresentation: TypeDisplayRepresentation { "Team" }
    static var defaultQuery: TeamOptions { TeamOptions() }
    let id: String
    let name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct TeamOptions: EntityQuery {
    func defaultResult() async -> TeamOption? { .all }

    func entities(for identifiers: [String]) async throws -> [TeamOption] {
        // A temporarily missing team must not turn a pinned widget into an
        // automatic one. Preserve its identifier without retaining its name.
        let teams = try await suggestedEntities()
        return identifiers.map { id in
            teams.first { $0.id == id } ?? TeamOption(id: id, name: "Team unavailable")
        }
    }

    func suggestedEntities() async throws -> [TeamOption] {
        var seen = Set<String>()
        return [.all] + (GlanceStore.read()?.games ?? []).compactMap { game in
            guard let id = game.teamID, let team = game.team, seen.insert(id).inserted else { return nil }
            return TeamOption(id: id, name: team)
        }
    }
}

protocol WidgetChoice: WidgetConfigurationIntent {
    var teamKey: String? { get }
    var selection: TrainingBoard.Focus { get }
}

struct ChooseTeam: WidgetChoice {
    static var title: LocalizedStringResource { "Team" }
    @Parameter(title: "Team") var team: TeamOption?
    var teamKey: String? { team?.id == allTeams ? nil : team?.id }
    var selection: TrainingBoard.Focus { .automatic }
}

/// A team with no games can still have a plan. Keep the query separate from
/// team scheduling, including the identifier used to resolve a widget tap.
struct TrainingTeam: AppEntity {
    static let all = TrainingTeam(id: allTeams, name: "All teams")
    var selectedKey: String? { id == allTeams ? nil : id }
    static var typeDisplayRepresentation: TypeDisplayRepresentation { "Team" }
    static var defaultQuery: TrainingTeams { TrainingTeams() }
    let id: String
    let name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct TrainingTeams: EntityQuery {
    func defaultResult() async -> TrainingTeam? { .all }

    func entities(for identifiers: [String]) async throws -> [TrainingTeam] {
        let teams = try await suggestedEntities()
        return identifiers.map { id in
            teams.first { $0.id == id } ?? TrainingTeam(id: id, name: "Team unavailable")
        }
    }

    func suggestedEntities() async throws -> [TrainingTeam] {
        [.all] + (GlanceStore.read()?.training ?? []).map { TrainingTeam(id: $0.key, name: $0.team) }
    }
}

struct TrainingChoice: AppEntity {
    static let next = TrainingChoice(id: TrainingBoard.Focus.automatic.rawValue, name: "Next up")
    static var defaultQuery: TrainingChoices { TrainingChoices() }
    let id: String
    let name: String
    /// What this choice shows today.
    var now: String?
    var displayRepresentation: DisplayRepresentation {
        guard let now else { return DisplayRepresentation(title: "\(name)") }
        return DisplayRepresentation(title: "\(name)", subtitle: "\(now)")
    }
}

struct TrainingChoices: EntityQuery {
    @IntentParameterDependency<ChooseTraining>(\.$team) private var intent

    func defaultResult() async -> TrainingChoice? { .next }

    func entities(for identifiers: [String]) async throws -> [TrainingChoice] {
        let choices = try await suggestedEntities().filter { identifiers.contains($0.id) }
        #if RALLY
            // Keep the saved widget and its team, even if it used to show a workout.
            if identifiers.contains("workout") {
                return choices + [.init(id: "workout", name: TrainingChoice.next.name)]
            }
        #endif
        return choices
    }

    func suggestedEntities() async throws -> [TrainingChoice] {
        let boards = GlanceStore.read()?.training ?? []
        let key = intent?.team.selectedKey
        let choices = [
            TrainingChoice.next,
            TrainingChoice(
                id: TrainingBoard.Focus.ice.rawValue, name: "Ice plan",
                now: TrainingBoard.Focus.ice.select(boards, team: key)?.ice.map { "\($0.minutes) min" }),
            TrainingChoice(
                id: TrainingBoard.Focus.favorite.rawValue, name: "Favorite drill",
                now: TrainingBoard.Focus.favorite.select(boards, team: key)?.favorite?.title),
        ]
        #if STRIDE
            let selected = TrainingBoard.Focus.workout.select(boards, team: key)
            if selected?.tier == .plus {
                return choices + [.init(id: TrainingBoard.Focus.workout.rawValue, name: "Workout", now: selected?.away?.title)]
            }
        #endif
        return choices
    }
}

struct ChooseTraining: WidgetChoice {
    #if STRIDE
        static var title: LocalizedStringResource { "Training" }
    #else
        static var title: LocalizedStringResource { "Practice" }
    #endif
    @Parameter(title: "Team") var team: TrainingTeam?
    @Parameter(title: "Show") var activity: TrainingChoice?
    var teamKey: String? { team?.selectedKey }
    var selection: TrainingBoard.Focus {
        activity.flatMap { .init(rawValue: $0.id) } ?? .automatic
    }
}
