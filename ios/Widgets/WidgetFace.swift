import SwiftUI
import WidgetKit

/// Which of the drawn sizes a family and its measures come to.
struct BoardLayout {
    let size: CGSize
    let family: WidgetFamily

    var square: Bool { family == .systemSmall }
    var expanded: Bool { !square && family != .systemMedium }
    var landscape: Bool { expanded && size.width >= 530 && size.width > size.height }
    var portrait: Bool { expanded && size.height >= 490 && size.height >= size.width }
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
        case .next, .schedule: "calendar"
        #if STRIDE
            case .training: "dumbbell"
            case .kit: "bag"
        #else
            case .training: "cone"
            case .roll: "checklist"
        #endif
        }
    }

    /// Only the Captain's roll call is about the count and nothing else.
    var counts: Bool {
        #if STRIDE
            false
        #else
            self == .roll
        #endif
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
                        } else {
                            #if STRIDE
                                if entry.kind == .kit {
                                    KitFace(entry: entry, game: game, layout: layout)
                                } else {
                                    NextFace(entry: entry, game: game, layout: layout)
                                }
                            #else
                                NextFace(entry: entry, game: game, layout: layout)
                            #endif
                        }
                    } else {
                        EmptyFace(entry: entry, layout: layout)
                    }
                }
                .background { if mode == .tinted { KeptColor.shade } }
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
