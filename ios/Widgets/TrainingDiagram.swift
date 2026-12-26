import SwiftUI
import WidgetKit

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
        guard let source = Archivo.bundle.url(forResource: "catalog", withExtension: "json", subdirectory: "drills"),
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
        guard let path = Archivo.bundle.path(forResource: resource, ofType: "webp", inDirectory: "drills")
        else { return nil }
        return UIImage(contentsOfFile: path)
    }
}

struct DrillPicture: View {
    let drill: TrainingDiagram
    let tinted: Bool

    var body: some View {
        // The picture fills its place without giving it a size.
        ground
            .overlay {
                if let image = drill.image {
                    picture(image).scaledToFill()
                }
            }
            .clipped()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(drill.lesson.title) setup")
            .accessibilityAddTraits(.isImage)
    }

    /// The sheet of ice keeps its color on a tinted Home Screen, and so do the lines on it.
    @ViewBuilder private var ground: some View {
        let ice = UIColor(red: 233 / 255, green: 240 / 255, blue: 242 / 255, alpha: 1)
        if tinted { KeptColor(ice) } else { Color(uiColor: ice) }
    }

    @ViewBuilder private func picture(_ image: UIImage) -> some View {
        if #available(iOS 18.0, *) {
            Image(uiImage: image).resizable().widgetAccentedRenderingMode(.fullColor)
        } else {
            Image(uiImage: image).resizable()
        }
    }
}

/// The drill's name on a black strap across the foot of its picture.
struct DrillStrap: View {
    let drill: TrainingDiagram
    let layout: FaceLayout
    var size: CGFloat = 16

    var body: some View {
        let scale = layout.scale
        HStack(alignment: .firstTextBaseline, spacing: 9 * scale.unit) {
            Lettering(drill.lesson.title, size: size * scale.text, weight: 850, width: 76)
            Lettering("\(drill.lesson.minutes) min", size: size * scale.text, weight: 850, width: 76)
                .foregroundStyle(layout.mode == .tinted ? .white : FaceStyle.accent)
                .layoutPriority(1)
        }
        .foregroundStyle(FaceStyle.words)
        .padding(.leading, layout.inset * 0.8).padding(.trailing, 13 * scale.unit)
        .padding(.vertical, 9 * scale.unit)
        .background { if layout.mode == .tinted { KeptColor(.black) } else { Color.black } }
        .accessibilityElement(children: .combine)
    }
}

/// A drill's picture in the place of the paint.
struct DrillFace<Low: View>: View {
    let drill: TrainingDiagram
    let glance: Glance
    let layout: FaceLayout
    @ViewBuilder let low: () -> Low

    private var unit: CGFloat { layout.unit }

    private var field: CGFloat {
        switch layout.form {
        case .small: 108 * unit
        case .medium: 98 * unit
        case .wide: layout.size.height
        default: 196 * unit
        }
    }

    var body: some View {
        let wide = layout.form == .wide
        ZStack(alignment: .topLeading) {
            DrillPicture(drill: drill, tinted: layout.mode == .tinted)
                .frame(width: wide ? layout.pane : layout.size.width, height: field)
                .clipShape(wide ? AnyShape(Pane(lean: layout.lean)) : AnyShape(Cut()))
            if layout.form == .small {
                Text(drill.lesson.title).font(layout.scale.body(15, .bold))
                    .frame(maxWidth: layout.size.width - 2 * layout.inset, alignment: .leading)
                    .frame(height: 28 * unit)
                    .padding(.leading, layout.inset).padding(.top, field + 7 * unit)
                    .frame(width: layout.size.width, alignment: .topLeading)
                    .sloped()
            } else {
                DrillStrap(drill: drill, layout: layout, size: wide ? 21 : layout.form == .medium ? 15 : 18)
                    .frame(maxWidth: (wide ? layout.pane : layout.size.width) * 0.86, alignment: .leading)
                    .frame(
                        width: layout.size.width, height: field - (wide ? 14 : 0) * unit, alignment: .bottomLeading)
                    .sloped()
                    .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
            }
            switch layout.form {
            case .small: EmptyView()
            case .medium:
                DoorRow(doors: Array(glance.doors.prefix(2)), layout: layout)
                    .padding(.horizontal, 12 * unit).padding(.bottom, 10 * unit)
                    .frame(width: layout.size.width, height: layout.size.height, alignment: .bottom)
            case .wide:
                LowPart(doors: glance.doors, layout: layout, content: low)
                    .padding(.leading, 392 / 715 * layout.size.width).padding(.trailing, 22 * unit)
                    .padding(.top, 22 * unit).padding(.bottom, 20 * unit)
            default:
                LowPart(doors: Array(glance.doors.prefix(2)), layout: layout, content: low)
                    .padding(.horizontal, 16 * unit).padding(.bottom, 14 * unit).padding(.top, field + 14 * unit)
            }
        }
        .foregroundStyle(FaceStyle.words)
        .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
    }
}
