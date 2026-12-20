import SwiftUI
import WidgetKit

enum BoardStyle {
    static let lime = Color(red: 201 / 255, green: 250 / 255, blue: 61 / 255)
    static let ink = Color(red: 16 / 255, green: 19 / 255, blue: 20 / 255)
    #if STRIDE
        static let accent = Color(red: 20 / 255, green: 214 / 255, blue: 1)
        static let action = accent
        static let open = "Open Stride"
    #else
        static let accent = Color(red: 1, green: 59 / 255, blue: 81 / 255)
        static let action = Color(red: 1, green: 118 / 255, blue: 133 / 255)
        static let open = "Open Rally"
    #endif

    static let split: CGFloat = 0.46
    static let compactSplit: CGFloat = 0.60
}

/// The slant separates the one changing fact from the game it belongs to.
/// Keeping both panels in the removable background lets the system replace
/// them together on a tinted or clear Home Screen.
struct BoardBackground: View {
    let wide: Bool
    var accent: Color = BoardStyle.accent

    var body: some View {
        BoardStyle.ink.overlay {
            Panel(wide: wide).fill(accent).flipsForRightToLeftLayoutDirection(wide)
        }
    }

    private struct Panel: Shape {
        let wide: Bool

        func path(in rect: CGRect) -> Path {
            let width = rect.width
            let height = rect.height
            let cut = min(10, height * 0.06)
            let x = width * BoardStyle.split
            let y = height * BoardStyle.compactSplit
            return Path { path in
                path.move(to: .zero)
                path.addLine(to: CGPoint(x: wide ? x + cut : width, y: 0))
                path.addLine(to: CGPoint(x: wide ? x - cut : width, y: wide ? height : y - cut / 2))
                path.addLine(to: CGPoint(x: 0, y: wide ? height : y + cut / 2))
                path.closeSubpath()
            }
        }
    }
}

struct GameBoardView: View {
    let game: GlanceGame?
    let date: Date
    let wide: Bool
    let color: Bool
    var example = false

    var body: some View {
        GeometryReader { proxy in
            let size = proxy.size
            let layout = wide
                ? AnyLayout(HStackLayout(spacing: 0))
                : AnyLayout(VStackLayout(spacing: 0))
            let board = game.map { WidgetBoard($0, at: date) }
            layout {
                Group {
                    if let board, let game {
                        BoardFocus(board: board, state: game.state, date: date, wide: wide)
                    } else {
                        Image(systemName: "figure.hockey")
                            .font(.system(size: wide ? 58 : 42, weight: .bold))
                            .accessibilityHidden(true)
                    }
                }
                .widgetAccentable()
                .foregroundStyle(color ? BoardStyle.ink : Color.primary)
                .padding(.horizontal, wide ? 12 : 11)
                .padding(.top, wide ? 10 : 8)
                .padding(.bottom, wide ? 10 : 5)
                .frame(
                    width: wide ? size.width * BoardStyle.split : size.width,
                    height: wide ? size.height : size.height * BoardStyle.compactSplit)

                Group {
                    if let board, let game {
                        if wide {
                            context(board, game: game, height: size.height)
                        } else {
                            compactContext(board, game: game)
                        }
                    } else {
                        VStack(spacing: 3) {
                            mark(wide ? 38 : 22)
                            Text(BoardStyle.open).font(.headline)
                        }
                    }
                }
                .foregroundStyle(color ? .white : Color.primary)
                .padding(.leading, wide ? 15 : 11)
                .padding(.trailing, wide ? 14 : 11)
                .padding(.vertical, wide ? 10 : 6)
                .frame(
                    width: wide ? size.width * (1 - BoardStyle.split) : size.width,
                    height: wide ? size.height : size.height * (1 - BoardStyle.compactSplit))
            }
            .dynamicTypeSize(...(size.height < 150 ? DynamicTypeSize.xLarge : .xxLarge))
        }
        .lineLimit(1)
        .minimumScaleFactor(0.65)
    }

    private func mark(_ side: CGFloat) -> some View {
        Image(.mark).renderingMode(color ? .original : .template)
            .resizable().scaledToFit().frame(width: side, height: side)
            .accessibilityHidden(true)
    }

    private func identity(_ game: GlanceGame, small: Bool) -> some View {
        HStack(spacing: 5) {
            mark(small ? 16 : 22)
            Text(game.team ?? game.state.title)
                .font(small ? .subheadline.bold() : .headline.bold())
        }
    }

    private func context(_ board: WidgetBoard, game: GlanceGame, height: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: height < 150 ? 2 : 3) {
            identity(game, small: false)
            if !board.schedule.isEmpty {
                Text(board.schedule).font(.footnote.weight(.medium)).opacity(0.84)
            }
            if let detail = board.detail {
                Spacer(minLength: 0)
                if let kit = board.kit {
                    kitView(kit, summary: detail)
                } else {
                    Text(detail).font(.footnote.bold())
                }
            }
            if let stamp = board.stamp {
                Text(stamp).font(.caption).opacity(0.84)
            }
            if let action = board.action {
                Spacer(minLength: 0)
                button(action, for: game)
                    .frame(height: height < 150 ? 32 : 36)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private func kitView(_ kit: WidgetBoard.Kit, summary: String) -> some View {
        HStack(spacing: 7) {
            if color, let tone = kit.jersey?.tone {
                Sweater(tone: tone).frame(width: 26, height: 26).accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 0) {
                if let jersey = kit.jersey {
                    Text(jersey.label).font(.subheadline.bold())
                }
                if let duty = kit.duty {
                    Text(duty).font(.footnote.weight(.medium))
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(summary)
    }

    private func compactContext(_ board: WidgetBoard, game: GlanceGame) -> some View {
        VStack(spacing: 2) {
            identity(game, small: true)
            if let kit = board.kit, let jersey = kit.jersey, let duty = kit.duty {
                HStack(spacing: 3) {
                    Text(jersey.label)
                    Text("·")
                    Text(duty).layoutPriority(1)
                }
                .font(.caption.weight(.medium))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(kit.label)
            } else if let note = board.stamp ?? board.detail ?? (board.schedule.isEmpty ? nil : board.schedule) {
                Text(note).font(.caption.weight(.medium))
            }
        }
    }

    @ViewBuilder
    private func button(_ action: GameDay.Shortcut, for game: GlanceGame) -> some View {
        if example {
            buttonLabel(action)
        } else {
            #if STRIDE
                Button(intent: RinkDirections(key: game.key, details: action == .rink)) {
                    buttonLabel(action)
                }.buttonStyle(.plain)
            #else
                Link(destination: game.state.teamDestination(for: action)) { buttonLabel(action) }
            #endif
        }
    }

    private func buttonLabel(_ action: GameDay.Shortcut) -> some View {
        #if STRIDE
            let symbol = action == .rink ? "mappin.and.ellipse" : "arrow.triangle.turn.up.right.diamond.fill"
        #else
            let symbol = "arrow.up.right"
        #endif
        return HStack(spacing: 5) {
            Image(systemName: symbol).accessibilityHidden(true)
            Text(action.label)
        }
        .font(.subheadline.bold())
        .foregroundStyle(color ? BoardStyle.action : Color.primary)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background((color ? BoardStyle.accent : Color.primary).opacity(0.16), in: .capsule)
    }
}

/// Light and dark are assignments. A custom jersey has no inferred color.
struct Sweater: View {
    let tone: HockeyJersey.Tone

    var body: some View {
        let light = tone == .light
        let outline = Path { p in
            p.move(to: CGPoint(x: 1, y: 17))
            for point in [CGPoint(x: 4, y: 5), .init(x: 10, y: 2), .init(x: 13, y: 5),
                .init(x: 16, y: 2), .init(x: 22, y: 5), .init(x: 25, y: 17),
                .init(x: 21, y: 18), .init(x: 19, y: 12), .init(x: 19, y: 24),
                .init(x: 7, y: 24), .init(x: 7, y: 12), .init(x: 5, y: 18)]
            {
                p.addLine(to: point)
            }
            p.closeSubpath()
        }
        ZStack {
            outline.fill(light ? Color.white : BoardStyle.ink)
            outline.stroke(.white, style: StrokeStyle(lineWidth: 1.5, lineJoin: .round))
            Rectangle().fill(light ? BoardStyle.ink : Color.white)
                .frame(width: 12, height: 2).offset(y: 7)
        }
    }
}

struct BoardFocus: View {
    let board: WidgetBoard
    let state: GameActivity.Trip
    let date: Date
    let wide: Bool

    var body: some View {
        switch board.focus {
        case .time(let step):
            VStack(spacing: 0) {
                Text(state.widgetTarget(step, at: date))
                    .font(wide ? .headline.bold() : .subheadline.bold())
                ScoreTime(state: state, time: step.time, size: wide ? 52 : 42)
                if let caption = board.caption {
                    Text(caption).font(wide ? .subheadline.bold() : .caption.bold())
                }
            }.accessibilityElement(children: .combine)
        case .tally(let tally):
            let subline = wide ? board.arrivalsWhenShort : board.caption
            VStack(spacing: 0) {
                Text(verbatim: String(tally.value))
                    .font(.system(size: wide ? 72 : 49, weight: .black).width(.condensed))
                Text(tally.label).font(wide ? .headline.bold() : .subheadline.bold())
                if let subline {
                    Text(subline).font(wide ? .subheadline.bold() : .caption.bold())
                } else if case .arrivals(let here, let total) = tally, total > 0 {
                    Arrivals(here: here, total: total)
                        .frame(height: wide ? 7 : 5).padding(.top, wide ? 7 : 4)
                        .padding(.horizontal, 4)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel([tally.headline, subline].compactMap { $0 }.joined(separator: ". "))
        case .task(let task):
            Text(task)
                .font(.system(size: wide ? 28 : 23, weight: .heavy).width(.condensed))
                .multilineTextAlignment(.center)
                .lineLimit(3)
        }
    }
}

/// Keep the clock in the game's time zone and the reader's 12/24-hour
/// format. Only the day period gets smaller, wherever the locale places it.
struct ScoreTime: View {
    let state: GameActivity.Trip
    let time: Date
    let size: CGFloat

    var body: some View {
        let style = Date.FormatStyle(date: .omitted, time: .shortened, timeZone: state.timeZone)
        var value: AttributedString
        if #available(iOS 18.0, *) {
            value = time.formatted(style.attributedStyle)
        } else {
            value = time.formatted(style.attributed)
        }
        for (field, range) in value.runs[\.dateField] where field == .amPM {
            value[range].font = .system(size: size * 0.40, weight: .heavy).width(.compressed)
        }
        return Text(value)
            .font(.system(size: size, weight: .black).width(.condensed))
            .minimumScaleFactor(0.58)
            .accessibilityLabel(state.time(time))
    }
}

struct Arrivals: View {
    let here: Int
    let total: Int

    var body: some View {
        if total <= 20 {
            HStack(spacing: 2) {
                ForEach(0..<total, id: \.self) { seat in
                    RoundedRectangle(cornerRadius: 1.5).opacity(seat < here ? 1 : 0.22)
                }
            }
        } else {
            GeometryReader { proxy in
                let fraction = min(1, max(0, CGFloat(here) / CGFloat(total)))
                Capsule().opacity(0.22).overlay(alignment: .leading) {
                    Capsule().frame(width: proxy.size.width * fraction)
                }
            }
        }
    }
}

/// The Lock Screen receives only the redacted entry. A single inline line
/// stays readable and the rectangular slot can emphasize a time or count.
struct GameAccessory: View {
    let game: GlanceGame
    let date: Date
    let inline: Bool

    var body: some View {
        let state = game.state
        let board = WidgetBoard(game, at: date, accessory: true)
        Group {
            switch board.focus {
            case .time(let step):
                let label = state.widgetTarget(step, at: date)
                if inline {
                    let time = step.target == .start
                        ? state.widgetTime(step.time, relativeTo: date) : state.time(step.time)
                    Text("\(label) \(time)")
                } else {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(label).font(.caption.bold())
                        ScoreTime(state: state, time: step.time, size: 28)
                        if date < state.countdown { Text(state.widgetDate(step.time)).font(.caption2) }
                    }
                }
            case .tally(let tally):
                if inline {
                    // A one-line count cannot reliably include an observation time.
                    switch tally {
                    case .replies, .expected: Text("Check replies")
                    case .arrivals, .shortage: Text("Check arrivals")
                    }
                } else {
                    VStack(alignment: .leading, spacing: 1) {
                        HStack(alignment: .firstTextBaseline, spacing: 4) {
                            Text(verbatim: String(tally.value)).font(.title.bold())
                            Text(tally.label).font(.caption.bold())
                        }.accessibilityElement(children: .ignore).accessibilityLabel(tally.headline)
                        if let alert = board.caption { Text(alert).font(.caption2.bold()) }
                        if let stamp = board.stamp { Text(stamp).font(.caption2) }
                    }
                }
            case .task(let task):
                if inline {
                    Text(task)
                } else {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(task).font(.headline)
                        Text(board.stamp ?? board.schedule).font(.caption)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .lineLimit(1)
        .minimumScaleFactor(0.7)
    }
}
