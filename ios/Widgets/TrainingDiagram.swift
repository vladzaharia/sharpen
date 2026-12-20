import SwiftUI

/// Generated from the same drill variants as the OnIce player. If the phone
/// predates a drill, leave the diagram out instead of guessing the setup.
struct TrainingDiagram {
    struct Lesson: Decodable {
        let title: String
        let minutes: Int
        let skill: String
        let players: String
        let gear: String
        let image: String
        let setups: [String: String]
    }

    static let catalog: [Lesson] = {
        guard let source = Bundle.main.url(forResource: "catalog", withExtension: "json", subdirectory: "drills"),
            let data = try? Data(contentsOf: source)
        else { return [] }
        return (try? JSONDecoder().decode([Lesson].self, from: data)) ?? []
    }()

    /// A plan may still be empty. Count drills by the setups a player can
    /// actually run, including alternate setups for a single drill.
    static let groups: [(name: String, count: Int)] = [
        ("Solo skater", catalog.filter { $0.setups["1s"] != nil }.count),
        ("2 skaters", catalog.filter { $0.setups["2s"] != nil }.count),
        ("With a goalie", catalog.filter { $0.setups.keys.contains { $0.hasSuffix("g") } }.count),
    ].filter { $0.1 > 0 }

    let lesson: Lesson
    let resource: String

    init?(_ board: TrainingBoard, target: WidgetTarget) {
        switch target {
        case .plan:
            guard let ice = board.ice,
                let first = Self.catalog.first(where: { $0.title == ice.drills.first }),
                let key = first.setups[String(ice.people) + (ice.goalie ? "g" : "s")]
            else { return nil }
            lesson = first
            resource = key
        case .favorite:
            guard let drill = board.favorite, Self.catalog.indices.contains(drill.drill) else { return nil }
            let saved = Self.catalog[drill.drill]
            guard saved.title == drill.title else { return nil }
            lesson = saved
            resource = saved.image
        case .onIce:
            guard let example = Self.catalog.first else { return nil }
            lesson = example
            resource = example.image
        default: return nil
        }
    }

    var image: UIImage? {
        guard let path = Bundle.main.path(forResource: resource, ofType: "webp", inDirectory: "drills")
        else { return nil }
        return UIImage(contentsOfFile: path)
    }
}

struct DrillPreview: View {
    let diagram: TrainingDiagram
    let target: WidgetTarget
    let color: Bool
    let compact: Bool

    var body: some View {
        let item = diagram.lesson
        let grid = compact ? AnyLayout(HStackLayout(spacing: 12)) : AnyLayout(VStackLayout(spacing: 9))
        grid {
            if color, let image = diagram.image {
                Image(uiImage: image).resizable().scaledToFit()
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .accessibilityLabel("\(item.title) setup")
            }
            VStack(alignment: .leading, spacing: 3) {
                if target != .favorite {
                    Text(target == .onIce ? "Example · \(item.title)" : item.title)
                        .font(.headline.weight(.heavy)).lineLimit(2)
                }
                Text(item.skill).font(.subheadline.bold()).foregroundStyle(color ? BoardStyle.lime : .primary)
                if target != .plan {
                    Text(item.players).font(.footnote.weight(.medium))
                    Text(item.gear).font(.footnote.weight(.medium)).lineLimit(2)
                }
            }.frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
