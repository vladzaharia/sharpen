import SwiftUI
import WidgetKit

/// The measures of a face. They come from the drawing and grow with the
/// widget, which is a little larger on some phones and on iPad.
struct FaceLayout: Sendable {
    enum Form: Sendable { case small, medium, large, tall, wide }

    let size: CGSize
    let form: Form
    let mode: FaceMode
    let scale: FaceScale

    init(size: CGSize, family: WidgetFamily, mode: FaceMode, type: DynamicTypeSize) {
        self.size = size
        self.mode = mode
        let board = BoardLayout(size: size, family: family)
        let unit: CGFloat
        if board.square {
            form = .small
            unit = min(size.width, size.height) / 158
        } else if !board.expanded {
            form = .medium
            unit = min(size.width / 338, size.height / 158)
        } else if board.landscape {
            form = .wide
            unit = min(size.width / 715, size.height / 338)
        } else {
            form = board.portrait ? .tall : .large
            unit = min(size.width / 338, size.height / 354)
        }
        scale = FaceScale(unit: unit, type: type)
    }

    var unit: CGFloat { scale.unit }
    var inset: CGFloat {
        switch form {
        case .small: 14 * unit
        case .medium: 18 * unit
        case .wide: 26 * unit
        default: 18 * unit
        }
    }

    /// The top of the paint in the widest size. Its edge leans in toward the foot.
    var pane: CGFloat { size.width * 376 / 715 }
    var lean: CGFloat { 30 * unit }
}

struct GlanceDoor: Identifiable, Sendable {
    let title: String
    var url: URL?
    #if STRIDE
        /// Directions start from the widget. The app checks the rink again.
        var directions: (key: String, details: Bool)?
    #endif
    var id: String { title }
}

/// One fact in large type, what qualifies it, and where to go from it.
struct Glance: Sendable {
    enum Foot: Sendable {
        case fact(Fact)
        case slats([Slats.Slat])
        case clock(Clock)
    }

    var paint: FacePaint
    var lede: String?
    var word: Phrase
    /// The smallest face has room for one name, and for "9/11" but not "9 of 11".
    var smallLede: String?
    var smallWord: Phrase?
    var facts: [Fact] = []
    /// Stands behind the word, in the place of the facts.
    var sweater: HockeyJersey.Tone?
    var foot: Foot?
    /// Beside a button in the medium size.
    var side: Foot?
    /// Under the cut in the medium size, when there is no button.
    var line: [Clock] = []
    var doors: [GlanceDoor] = []
}

// MARK: - The cut

struct Pane: Shape {
    let lean: CGFloat
    var edge = false

    func path(in rect: CGRect) -> Path {
        Path {
            if edge {
                $0.move(to: CGPoint(x: rect.maxX, y: rect.minY))
                $0.addLine(to: CGPoint(x: rect.maxX - lean, y: rect.maxY))
                return
            }
            $0.move(to: rect.origin)
            $0.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
            $0.addLine(to: CGPoint(x: rect.maxX - lean, y: rect.maxY))
            $0.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
            $0.closeSubpath()
        }
    }
}

/// The paint, or in its absence a line in its place.
struct PaintField<Content: View>: View {
    let paint: FacePaint
    let layout: FaceLayout
    let height: CGFloat
    /// Over the whole width, also in the widest size.
    var across = false
    @ViewBuilder let content: () -> Content

    private var painted: Bool { layout.mode != .bare && paint != .bare }
    /// On a tinted Home Screen the paint takes the tint, and the words are cut out of it.
    private var punched: Bool { layout.mode == .tinted && painted && paint != .steel }
    private var ink: Color { painted && paint != .steel ? .black : FaceStyle.words }
    private var fill: Color {
        guard layout.mode == .tinted else { return paint.color }
        return paint == .steel ? .white.opacity(0.12) : .white
    }

    var body: some View {
        let wide = layout.form == .wide && !across
        ZStack(alignment: .topLeading) {
            if painted {
                if wide { Pane(lean: layout.lean).fill(fill) } else { Cut().fill(fill) }
            } else if paint != .steel {
                let stroke = StrokeStyle(lineWidth: 5 * layout.unit)
                if wide {
                    Pane(lean: layout.lean, edge: true).stroke(paint.bright, style: stroke).widgetAccentable()
                } else {
                    Cut(edge: true).stroke(paint.bright, style: stroke).widgetAccentable()
                }
            }
            content()
                .foregroundStyle(ink)
                .blendMode(punched ? .destinationOut : .normal)
        }
        .frame(width: wide ? layout.pane : layout.size.width, height: height, alignment: .topLeading)
        .compositingGroup()
        .widgetAccentable(punched)
    }
}

// MARK: - The face

struct GlanceFace<Low: View>: View {
    let glance: Glance
    let layout: FaceLayout
    /// A shorter paint leaves room for rows.
    var tight = false
    /// Without rows the paint takes their room. In units.
    var fill: CGFloat?
    @ViewBuilder let low: () -> Low

    private var unit: CGFloat { layout.unit }
    private var scale: FaceScale { layout.scale }
    private var small: Bool { layout.form == .small }

    private var field: CGFloat {
        switch layout.form {
        case .small: 108 * unit
        case .medium: (glance.doors.isEmpty ? 124 : 98) * unit
        case .wide: layout.size.height
        default: (fill ?? (tight ? 168 : 196)) * unit
        }
    }

    /// High enough for the facts to stand over the word.
    private var high: Bool { layout.form != .wide && field >= 280 * unit }

    private var letter: CGFloat {
        if glance.sweater != nil, layout.form != .medium {
            return (small ? 42 : layout.form == .wide ? 130 : high ? 96 : 82) * unit
        }
        return switch layout.form {
        case .small: 60 * unit
        case .medium: (glance.doors.isEmpty ? 82 : 58) * unit
        case .wide: 154 * unit
        default: (tight ? 96 : 116 * min(1.3, max(1, field / (196 * unit)))) * unit
        }
    }

    private var facts: [Fact] {
        let most =
            switch layout.form {
            case .small: 0
            case .medium: glance.doors.isEmpty ? 3 : 2
            case .wide: 6
            default: tight ? 3 : 4
            }
        return Array(glance.facts.prefix(most))
    }

    /// The sweater hangs from the top right corner, larger than its place.
    private var art: CGRect {
        switch layout.form {
        case .small: CGRect(x: 80 * unit, y: 4 * unit, width: 126 * unit, height: 126 * unit)
        case .medium: CGRect(x: layout.size.width - 134 * unit, y: 0, width: 80 * unit, height: 80 * unit)
        case .wide: CGRect(x: layout.pane - 247 * unit, y: -14 * unit, width: 206 * unit, height: 206 * unit)
        default: CGRect(x: layout.size.width - 198 * unit, y: -4 * unit, width: 196 * unit, height: 196 * unit)
        }
    }

    private var room: CGFloat {
        if high { return layout.size.width - 2 * layout.inset }
        if glance.sweater != nil, layout.form != .wide { return art.minX - layout.inset + (small ? 3 : 0) * unit }
        if layout.form == .wide { return layout.pane - layout.lean - layout.inset - 14 * unit }
        let taken = facts.map { $0.width(scale) }.max()
        return layout.size.width - layout.inset - (taken.map { min($0, layout.size.width * 0.5) + 24 * unit } ?? layout.inset)
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            PaintField(paint: glance.paint, layout: layout, height: field) {
                if let tone = glance.sweater {
                    Sweater(tone: tone, mode: layout.mode)
                        .frame(width: art.width, height: art.height)
                        .offset(x: art.minX, y: art.minY)
                        .frame(width: layout.form == .wide ? layout.pane : layout.size.width, height: field, alignment: .topLeading)
                        .clipShape(layout.form == .wide ? AnyShape(Pane(lean: layout.lean)) : AnyShape(Cut()))
                }
                words
                factList
            }
            below.foregroundStyle(FaceStyle.words)
        }
        .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
    }

    private var words: some View {
        let large = layout.form != .small && layout.form != .medium
        return VStack(alignment: .leading, spacing: (large ? 12 : 8) * unit) {
            if let lede = small ? glance.smallLede ?? glance.lede : glance.lede {
                Lettering(
                    lede, size: (layout.form == .wide ? 26 : large ? 21 : small ? 16 : 17) * scale.text,
                    weight: 800, width: 82)
            }
            Lettering(small ? glance.smallWord ?? glance.word : glance.word, size: letter)
        }
        .frame(width: max(1, room), alignment: .leading)
        .padding(.leading, layout.inset)
        .padding(.bottom, (layout.form == .wide || high ? 32 : large ? 22 : 14) * unit)
        .frame(maxHeight: .infinity, alignment: .bottomLeading)
        .sloped()
    }

    @ViewBuilder private var factList: some View {
        if layout.form == .wide {
            Grid(alignment: .leading, horizontalSpacing: 20 * unit, verticalSpacing: 9 * unit) {
                ForEach(Array(stride(from: 0, to: facts.count, by: 2)), id: \.self) { index in
                    GridRow {
                        FactView(fact: facts[index], scale: scale)
                        if facts.indices.contains(index + 1) { FactView(fact: facts[index + 1], scale: scale) }
                    }
                }
            }
            .padding(.leading, layout.inset).padding(.top, 22 * unit)
            .frame(width: layout.pane - 8 * unit, alignment: .leading)
        } else if !facts.isEmpty {
            VStack(alignment: .leading, spacing: (layout.form == .medium ? 6 : 8) * unit) {
                ForEach(Array(facts.enumerated()), id: \.offset) { FactView(fact: $0.element, scale: scale) }
            }
            .frame(maxWidth: layout.size.width * 0.5, alignment: .leading)
            .fixedSize(horizontal: true, vertical: false)
            .padding(.trailing, 16 * unit).padding(.top, (glance.doors.isEmpty ? 14 : 11) * unit)
            .frame(maxWidth: .infinity, alignment: .topTrailing)
        }
    }

    @ViewBuilder private var below: some View {
        switch layout.form {
        case .small:
            Group {
                if let foot = glance.foot { part(foot, room: layout.size.width - 2 * layout.inset) }
            }
            .frame(height: 28 * unit)
            .padding(.leading, layout.inset).padding(.top, field + 7 * unit)
            .frame(width: layout.size.width, alignment: .topLeading)
            .sloped()
        case .medium where glance.doors.isEmpty:
            HStack(alignment: .firstTextBaseline, spacing: 18 * unit) {
                ForEach(glance.line.prefix(2)) { clock($0, size: 21) }
            }
            .padding(.leading, layout.inset).padding(.top, field + 9 * unit)
            .frame(width: layout.size.width, alignment: .topLeading)
            .sloped()
        case .medium:
            HStack(spacing: 8 * unit) {
                if let side = glance.side {
                    part(side, room: 146 * unit)
                        .frame(width: 146 * unit, alignment: .leading).padding(.leading, 2 * unit)
                }
                DoorRow(doors: Array(glance.doors.prefix(glance.side == nil ? 2 : 1)), layout: layout)
            }
            .padding(.horizontal, 16 * unit).padding(.bottom, 10 * unit)
            .frame(width: layout.size.width, height: layout.size.height, alignment: .bottom)
        case .wide:
            LowPart(doors: glance.doors, layout: layout, content: low)
                .padding(.leading, 392 / 715 * layout.size.width).padding(.trailing, 22 * unit)
                .padding(.top, 22 * unit).padding(.bottom, 20 * unit)
        default:
            LowPart(doors: Array(glance.doors.prefix(layout.form == .tall ? 3 : 2)), layout: layout, content: low)
                .padding(.horizontal, 16 * unit).padding(.bottom, 14 * unit)
                .padding(.top, field + 12 * unit)
        }
    }

    private func clock(_ clock: Clock, size: CGFloat) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 7 * unit) {
            Text(clock.label).font(scale.body(15))
            Lettering(clock.value, size: size * scale.text)
                .foregroundStyle(layout.mode == .tinted ? .white : glance.paint.bright).widgetAccentable()
        }
        .fixedSize()
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private func part(_ foot: Glance.Foot, room: CGFloat) -> some View {
        switch foot {
        case .fact(let fact):
            FactView(fact: fact, scale: scale, side: 18).frame(maxWidth: room, alignment: .leading)
        case .slats(let slats):
            Slats(slats: slats, color: glance.paint.bright, mode: layout.mode, unit: unit)
                .frame(width: room, height: 13 * unit)
        case .clock(let next):
            clock(next, size: 24)
        }
    }
}

/// What follows the paint in the larger sizes, over the buttons.
struct LowPart<Content: View>: View {
    let doors: [GlanceDoor]
    let layout: FaceLayout
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(spacing: 10 * layout.unit) {
            VStack(spacing: 10 * layout.unit) { content() }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            if !doors.isEmpty { DoorRow(doors: doors, layout: layout) }
        }
    }
}

struct DoorRow: View {
    let doors: [GlanceDoor]
    let layout: FaceLayout

    /// Three buttons in one row keep one letter size, so no name shrinks beside another.
    private var scale: FaceScale {
        doors.count > 2 ? FaceScale(unit: layout.unit, type: .large) : layout.scale
    }

    var body: some View {
        HStack(spacing: 8 * layout.unit) {
            ForEach(doors) { door in
                #if STRIDE
                    if let task = door.directions {
                        Button(intent: RinkDirections(key: task.key, details: task.details)) { label(door) }
                            .buttonStyle(.plain)
                    } else {
                        Door(title: door.title, url: door.url, scale: scale, mode: layout.mode)
                    }
                #else
                    Door(title: door.title, url: door.url, scale: scale, mode: layout.mode)
                #endif
            }
        }
        .foregroundStyle(FaceStyle.words)
    }

    private func label(_ door: GlanceDoor) -> some View {
        DoorLabel(title: door.title, scale: scale, mode: layout.mode)
    }
}

/// A name and its value on one line. Rows share the height they are given.
struct FaceRow: Identifiable, Sendable {
    let title: String
    var value: String?
    var url: URL?
    var door = false
    var id: String { title + (value ?? "") }
}

struct FaceRows: View {
    let rows: [FaceRow]
    let layout: FaceLayout
    var most: CGFloat = 46

    var body: some View {
        GeometryReader { proxy in
            let least = 25 * layout.scale.text
            let count = min(rows.count, max(1, Int(proxy.size.height / least)))
            let height = min(most * layout.unit, proxy.size.height / CGFloat(max(1, count)))
            VStack(spacing: 0) {
                ForEach(Array(rows.prefix(count).enumerated()), id: \.offset) { index, row in
                    BoardLink(url: row.url) {
                        HStack(spacing: 8 * layout.unit) {
                            Text(row.title).font(layout.scale.body(15))
                            Spacer(minLength: 0)
                            if let value = row.value {
                                Lettering(value, size: 16 * layout.scale.text, weight: 850, width: 75)
                                    .frame(maxWidth: layout.size.width * 0.4, alignment: .trailing)
                                    .fixedSize(horizontal: true, vertical: false)
                            }
                            if row.door {
                                Image(systemName: "chevron.forward").font(layout.scale.body(12, .bold))
                                    .opacity(0.7).accessibilityHidden(true)
                            }
                        }
                        .frame(height: height)
                        .contentShape(Rectangle())
                    }
                    .overlay(alignment: .top) {
                        if index > 0 { Rectangle().fill(.white.opacity(0.16)).frame(height: 1) }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
        .foregroundStyle(FaceStyle.words)
    }
}

// MARK: - Nothing to show

/// The fact, and the one way on from it. The larger sizes set both in the middle.
struct EmptyFace: View {
    let entry: NextGameEntry
    let layout: FaceLayout

    private var unit: CGFloat { layout.unit }
    private var known: Bool { entry.hasAccount }
    private var small: Bool { layout.form == .small }

    var body: some View {
        ZStack(alignment: .topLeading) {
            switch layout.form {
            case .small, .medium: line
            default: middle
            }
        }
        .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
    }

    // MARK: The larger sizes

    private var middle: some View {
        let tall = layout.form == .tall
        let foot: CGFloat = known ? 74 : 26
        let height = layout.size.height - foot * unit
        // The cut takes a little of the sheet's foot, so its middle lies higher.
        let rise = layout.size.width * FaceStyle.slope
        return ZStack(alignment: .topLeading) {
            PaintField(paint: known ? .steel : .accent, layout: layout, height: height, across: true) {
                VStack(spacing: (tall ? 26 : 18) * unit) {
                    mark((tall ? 132 : layout.form == .wide ? 96 : 92) * unit)
                    title(
                        [name], size: (known ? (tall ? 40 : 36) : tall ? 72 : 62) * unit, spacing: 0)
                        .frame(maxWidth: layout.size.width - 2 * layout.inset)
                }
                .frame(width: layout.size.width, height: height - rise * 0.5)
            }
            if known {
                DoorRow(doors: [way], layout: layout)
                    .frame(maxWidth: 338 * unit)
                    .padding(.horizontal, 16 * unit).padding(.bottom, 14 * unit)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
            }
        }
    }

    // MARK: The smaller sizes

    @ViewBuilder private var line: some View {
        let side = (small ? 24 : known ? 36 : 44) * unit
        let height = (small || !known ? 132 : 98) * unit
        PaintField(paint: known ? .steel : .accent, layout: layout, height: height) {
            title(
                small ? split : [name], size: (small ? (known ? 25 : 42) : known ? 27 : 60) * unit, spacing: 7 * unit)
                .frame(
                    width: small ? layout.size.width - 2 * layout.inset : layout.size.width - layout.inset - side - 28 * unit,
                    alignment: .leading)
                .padding(.leading, layout.inset).padding(.bottom, (small ? 18 : known ? 20 : 26) * unit)
                .frame(maxHeight: .infinity, alignment: .bottomLeading)
                .sloped()
            mark(side)
                .padding(.top, 13 * unit).padding(.trailing, 16 * unit)
                .frame(maxWidth: .infinity, alignment: .topTrailing)
        }
        if !small, known {
            DoorRow(doors: [way], layout: layout)
                .padding(.horizontal, 16 * unit).padding(.bottom, 10 * unit)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
        }
    }

    private func title(_ lines: [String], size: CGFloat, spacing: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: spacing) {
            ForEach(lines, id: \.self) {
                Lettering($0, size: size, weight: known ? 850 : 900, width: known ? 72 : 62)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func mark(_ side: CGFloat) -> some View {
        Image(.mark)
            .renderingMode(known && layout.mode == .full ? .original : .template)
            .resizable().scaledToFit().frame(width: side, height: side)
            .accessibilityHidden(true)
    }

    private var name: String { known ? entry.kind.emptyTitle : BoardStyle.open }

    /// "No upcoming" over "games".
    private var split: [String] {
        guard let space = name.lastIndex(of: " ") else { return [name] }
        return [String(name[..<space]), String(name[name.index(after: space)...])]
    }

    private var way: GlanceDoor {
        entry.kind == .training
            ? GlanceDoor(title: "Drill library", url: entry.door(.onIce))
            : GlanceDoor(title: "Calendar", url: entry.door(.calendar))
    }
}
