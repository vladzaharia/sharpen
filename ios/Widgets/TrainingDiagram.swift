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

        var people: String { players.replacingOccurrences(of: " + ", with: ", ") }
    }

    static let catalog: [Lesson] = {
        guard let source = Archivo.bundle.url(forResource: "catalog", withExtension: "json", subdirectory: "drills"),
            let data = try? Data(contentsOf: source)
        else { return [] }
        return (try? JSONDecoder().decode([Lesson].self, from: data)) ?? []
    }()

    let lesson: Lesson
    let resource: String

    init?(_ board: TrainingBoard, target: WidgetTarget, date: Date) {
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
            // One drill a day, and the next one tomorrow.
            guard !Self.catalog.isEmpty else { return nil }
            let calendar = Calendar.current
            let days = calendar.dateComponents(
                [.day], from: Date(timeIntervalSinceReferenceDate: 0), to: calendar.startOfDay(for: date)).day ?? 0
            let example = Self.catalog[abs(days) % Self.catalog.count]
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
        // The picture takes the width of its place and hangs from the top, so
        // the ice below it gives the cut its room.
        ground
            .overlay(alignment: .top) {
                if let image = drill.image {
                    picture(image).scaledToFit().frame(maxWidth: .infinity).fixedSize(horizontal: false, vertical: true)
                }
            }
            .clipped()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(drill.lesson.title) setup")
            .accessibilityAddTraits(.isImage)
    }

    /// The sheet of ice keeps its color on a tinted Home Screen, and so do the lines on it.
    @ViewBuilder private var ground: some View {
        let ice = UIColor(red: 231 / 255, green: 241 / 255, blue: 247 / 255, alpha: 1)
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

/// A sheet of ice with the cut at its foot, and in the widest size a leaning edge.
private struct Sheet: Shape {
    let lean: CGFloat

    func path(in rect: CGRect) -> Path {
        let rise = rect.width * FaceStyle.slope
        return Path {
            $0.move(to: rect.origin)
            $0.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
            $0.addLine(to: CGPoint(x: rect.maxX - lean, y: rect.maxY - rise))
            $0.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
            $0.closeSubpath()
        }
    }
}

/// A drill's picture in the place of the paint, and its name under the cut.
struct DrillFace<Low: View>: View {
    let drill: TrainingDiagram
    let glance: Glance
    let layout: FaceLayout
    @ViewBuilder let low: () -> Low

    private var unit: CGFloat { layout.unit }
    private var wide: Bool { layout.form == .wide }
    private var minutes: String { "\(drill.lesson.minutes) min" }

    /// The cut takes no sweater and halves no word: the small size leaves the
    /// picture's lowest words out, the others show them whole.
    private var place: CGSize {
        switch layout.form {
        case .small: CGSize(width: layout.size.width, height: 89 * unit)
        case .medium: CGSize(width: 166 * unit, height: 100 * unit)
        case .wide: CGSize(width: layout.pane, height: 254 * unit)
        case .tall: CGSize(width: layout.size.width, height: 232 * unit)
        default: CGSize(width: layout.size.width, height: 228 * unit)
        }
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            DrillPicture(drill: drill, tinted: layout.mode == .tinted)
                .frame(width: place.width, height: place.height)
                .clipShape(
                    layout.form == .medium
                        ? AnyShape(Pane(lean: 12 * unit)) : AnyShape(Sheet(lean: wide ? layout.lean : 0)))
            switch layout.form {
            case .small:
                // A long name gives up the larger text before it loses a word.
                ViewThatFits(in: .vertical) {
                    caption(layout.scale)
                    if layout.scale.text > unit * 1.12 { caption(FaceScale(unit: unit, type: .xxLarge)) }
                    caption(FaceScale(unit: unit, type: .large))
                }
                .accessibilityElement(children: .combine)
                .frame(maxWidth: layout.size.width - 2 * layout.inset, alignment: .leading)
                .padding(.leading, layout.inset).padding(.top, place.height + 5 * unit)
                .frame(width: layout.size.width, height: layout.size.height - 12 * unit, alignment: .topLeading)
                .sloped()
            case .medium:
                VStack(alignment: .leading, spacing: 6 * unit) {
                    Text(drill.lesson.title).font(layout.scale.body(16, .bold)).lineLimit(2).minimumScaleFactor(0.75)
                        .fixedSize(horizontal: false, vertical: true)
                    FactView(fact: Fact(sign: .people, text: drill.lesson.people), scale: layout.scale)
                    FactView(fact: Fact(sign: .clock, text: minutes), scale: layout.scale)
                }
                .padding(.leading, place.width + 10 * unit).padding(.trailing, 14 * unit)
                .frame(width: layout.size.width, height: place.height, alignment: .leading)
                DoorRow(doors: Array(glance.doors.prefix(2)), layout: layout)
                    .padding(.horizontal, 16 * unit).padding(.bottom, 10 * unit)
                    .frame(width: layout.size.width, height: layout.size.height, alignment: .bottom)
            case .wide:
                VStack(alignment: .leading, spacing: 8 * unit) {
                    title(27)
                    HStack(spacing: 18 * unit) {
                        FactView(fact: Fact(sign: .people, text: drill.lesson.people), scale: layout.scale)
                        FactView(fact: Fact(sign: .clock, text: minutes), scale: layout.scale)
                    }
                }
                .padding(.leading, layout.inset).padding(.top, place.height + 12 * unit)
                .frame(width: layout.pane - layout.lean, alignment: .leading)
                .sloped()
                LowPart(doors: glance.doors, layout: layout, content: low)
                    .padding(.leading, 392 / 715 * layout.size.width).padding(.trailing, 22 * unit)
                    .padding(.top, 22 * unit).padding(.bottom, 20 * unit)
            default:
                HStack(alignment: .firstTextBaseline, spacing: 12 * unit) {
                    title(20)
                    Spacer(minLength: 0)
                    Lettering(minutes, size: 20 * layout.scale.text, weight: 850, width: 76)
                        .foregroundStyle(layout.mode == .tinted ? .white : FaceStyle.accent).widgetAccentable()
                        .layoutPriority(1)
                }
                .padding(.horizontal, 16 * unit).padding(.top, place.height + 12 * unit)
                .frame(width: layout.size.width)
                .sloped()
                LowPart(doors: Array(glance.doors.prefix(2)), layout: layout, content: low)
                    .padding(.horizontal, 16 * unit).padding(.bottom, 14 * unit)
                    .padding(.top, place.height + 36 * unit)
            }
        }
        .foregroundStyle(FaceStyle.words)
        .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
    }

    private func caption(_ scale: FaceScale) -> some View {
        VStack(alignment: .leading, spacing: 2 * unit) {
            Text(drill.lesson.title).font(scale.body(14, .bold)).lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
            Text("\(drill.lesson.people), \(minutes)").font(scale.body(12.5, .medium)).opacity(0.85)
                .minimumScaleFactor(0.7)
        }
    }

    private func title(_ size: CGFloat) -> some View {
        Lettering(drill.lesson.title, size: size * layout.scale.text, weight: 850, width: 76)
    }
}
