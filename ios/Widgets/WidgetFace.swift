import SwiftUI
import WidgetKit

/// The hero and the removable background share geometry, including on
/// tinted Home Screens and the tall and wide iPad families.
struct BoardLayout {
    let size: CGSize
    let family: WidgetFamily

    var square: Bool { family == .systemSmall }
    var expanded: Bool { !square && family != .systemMedium }
    var landscape: Bool { expanded && size.width >= 530 && size.width > size.height }
    var portrait: Bool { expanded && size.height >= 490 && size.height >= size.width }
    var heroHeight: CGFloat {
        expanded ? min(210, size.height * (portrait ? 0.31 : 0.48)) : size.height
    }
    var heroWidth: CGFloat { landscape ? size.width * 0.51 : size.width }
    var hero: CGSize { CGSize(width: heroWidth, height: heroHeight) }
}

extension HockeyWidgetKind {
    var title: String {
        switch self {
        case .next: "Next game"
        case .schedule: "Schedule"
        #if STRIDE
            case .training: "Training"
            case .kit: "My kit"
        #else
            case .training: "Practice"
            case .roll: "Roll call"
        #endif
        }
    }

    var symbol: String {
        switch self {
        case .next: "figure.hockey"
        case .schedule: "calendar"
        #if STRIDE
            case .training: "figure.strengthtraining.functional"
            case .kit: "bag.fill"
        #else
            case .training: "figure.hockey"
            case .roll: "person.3.fill"
        #endif
        }
    }

    var emptyTitle: String {
        guard self == .training else { return "No upcoming games" }
        #if STRIDE
            return "Nothing planned"
        #else
            return "No practice plan"
        #endif
    }
}

extension WidgetFamily {
    /// Accessory entries never acquire private details, even if iOS adds
    /// another compact presentation in a future release.
    var homeBoard: Bool {
        if #available(iOS 27.0, *), self == .systemExtraLargePortrait { return true }
        return [.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge].contains(self)
    }
}

extension NextGameEntry {
    /// The kit and the roll call still paint their half of the ground.
    fileprivate var split: Bool { game != nil && ![.next, .schedule, .training].contains(kind) }
}

struct WidgetBackground: View {
    let entry: NextGameEntry
    let family: WidgetFamily

    var body: some View {
        if entry.split {
            GeometryReader { proxy in
                let layout = BoardLayout(size: proxy.size, family: family)
                ZStack(alignment: .topLeading) {
                    BoardStyle.ink
                    BoardBackground(wide: !layout.square)
                        .frame(width: layout.heroWidth, height: layout.heroHeight)
                }
            }
        } else {
            FaceStyle.ground
        }
    }
}

struct WidgetFace: View {
    let entry: NextGameEntry
    let family: WidgetFamily
    let mode: FaceMode
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        if family.homeBoard {
            GeometryReader { proxy in
                let layout = FaceLayout(size: proxy.size, family: family, mode: mode, type: type)
                Group {
                    if let training = entry.training {
                        TrainingView(entry: entry, board: training, layout: layout)
                    } else if let game = entry.game {
                        if entry.kind == .schedule {
                            ScheduleView(entry: entry, layout: layout)
                        } else if entry.kind == .next {
                            NextFace(entry: entry, game: game, layout: layout)
                        } else {
                            let color = mode == .full
                            DayView(
                                entry: entry, game: game, layout: BoardLayout(size: proxy.size, family: family), color: color)
                                .foregroundStyle(color ? .white : Color.primary)
                                .dynamicTypeSize(...(proxy.size.height < 150 ? DynamicTypeSize.xLarge : .xxLarge))
                                .minimumScaleFactor(0.68)
                        }
                    } else {
                        EmptyFace(entry: entry, layout: layout)
                    }
                }
            }
            .lineLimit(1)
        } else {
            HockeyAccessory(entry: entry, family: family)
        }
    }
}

/// Previews have the same geometry as installed widgets, without live links.
struct BoardLink<Content: View>: View {
    let url: URL?
    @ViewBuilder let content: () -> Content

    var body: some View {
        if let url {
            Link(destination: url, label: content).buttonStyle(.plain)
        } else {
            content()
        }
    }
}

struct BoardAction: View {
    let title: String
    let url: URL?
    let color: Bool
    var accent = BoardStyle.action

    var body: some View {
        BoardLink(url: url) {
            Text(title)
                .font(.subheadline.bold())
                .frame(maxWidth: .infinity, minHeight: 36)
                .foregroundStyle(color ? accent : .primary)
                .background((color ? accent : Color.primary).opacity(0.15), in: .capsule)
        }
    }
}

/// Both layouts place the large fact against the vivid part of the board.
struct SplitHero<Focus: View, Detail: View>: View {
    let layout: BoardLayout
    let color: Bool
    @ViewBuilder var focus: () -> Focus
    @ViewBuilder var detail: () -> Detail

    var body: some View {
        let square = layout.square
        let grid = square ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
        let width = layout.heroWidth * (square ? 1 : BoardStyle.split)
        let height = layout.heroHeight * (square ? BoardStyle.compactSplit : 1)
        grid {
            focus()
                .foregroundStyle(color ? BoardStyle.ink : Color.primary)
                .widgetAccentable()
                .padding(.horizontal, square ? 10 : 12)
                .padding(.vertical, square ? 6 : 10)
                .frame(width: width, height: height)
            detail()
                .padding(.horizontal, square ? 11 : 15)
                .padding(.vertical, square ? 6 : 10)
                .frame(
                    width: square ? width : layout.heroWidth - width,
                    height: square ? layout.heroHeight - height : height)
        }
    }
}

struct BoardIdentity: View {
    let team: String
    let color: Bool
    var compact = false

    var body: some View {
        let side: CGFloat = compact ? 16 : 22
        HStack(spacing: 5) {
            Image(.mark).renderingMode(color ? .original : .template)
                .resizable().scaledToFit().frame(width: side, height: side)
                .accessibilityHidden(true)
            Text(team).font(compact ? .subheadline.bold() : .headline.bold())
        }
    }
}
