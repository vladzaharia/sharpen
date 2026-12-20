import AppIntents

struct TeamOption: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation { "Team" }
    static var defaultQuery: TeamOptions { TeamOptions() }
    let id: String
    let name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct TeamOptions: EntityQuery {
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
        return (GlanceStore.read()?.games ?? []).compactMap { game in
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
    var teamKey: String? { team?.id }
    var selection: TrainingBoard.Focus { .automatic }
}

/// A team with no games can still have a plan. Keep the query separate from
/// team scheduling, including the identifier used to resolve a widget tap.
struct TrainingTeam: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation { "Team" }
    static var defaultQuery: TrainingTeams { TrainingTeams() }
    let id: String
    let name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct TrainingTeams: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [TrainingTeam] {
        let teams = try await suggestedEntities()
        return identifiers.map { id in
            teams.first { $0.id == id } ?? TrainingTeam(id: id, name: "Team unavailable")
        }
    }

    func suggestedEntities() async throws -> [TrainingTeam] {
        (GlanceStore.read()?.training ?? []).map { TrainingTeam(id: $0.key, name: $0.team) }
    }
}

struct TrainingChoice: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation { "Training" }
    static var defaultQuery: TrainingChoices { TrainingChoices() }
    let id: String
    let name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct TrainingChoices: EntityQuery {
    @IntentParameterDependency<ChooseTraining>(\.$team) private var intent

    func entities(for identifiers: [String]) async throws -> [TrainingChoice] {
        try await suggestedEntities().filter { identifiers.contains($0.id) }
    }

    func suggestedEntities() async throws -> [TrainingChoice] {
        let key = intent?.team.id
        let selected = TrainingBoard.Focus.workout.select(GlanceStore.read()?.training ?? [], team: key)
        var choices = [
            TrainingChoice(id: TrainingBoard.Focus.automatic.rawValue, name: "Next up"),
            TrainingChoice(id: TrainingBoard.Focus.ice.rawValue, name: "Ice plan"),
            TrainingChoice(id: TrainingBoard.Focus.favorite.rawValue, name: "Favorite drill"),
        ]
        if selected?.tier == .plus {
            choices.append(.init(id: TrainingBoard.Focus.workout.rawValue, name: "Workout"))
        }
        return choices
    }
}

struct ChooseTraining: WidgetChoice {
    static var title: LocalizedStringResource { "Training" }
    @Parameter(title: "Team") var team: TrainingTeam?
    @Parameter(title: "Show") var activity: TrainingChoice?
    var teamKey: String? { team?.id }
    var selection: TrainingBoard.Focus {
        activity.flatMap { .init(rawValue: $0.id) } ?? .automatic
    }
}
