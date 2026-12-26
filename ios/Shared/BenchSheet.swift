#if RALLY
    import PDFKit
    import UIKit
    import UniformTypeIdentifiers

    /// One page rendered only from the server's published, printable fields.
    /// Never snapshot the editor, its unsaved changes or private contact details.
    /// Every measure is in points and is the same on Android.
    @MainActor
    enum BenchSheet {
        private static let margin: CGFloat = 36
        /// The black band and the line numbers climb this much for each point to the right.
        private static let climb: CGFloat = 0.0875

        static func pdf(_ plan: PhonePlan, metric: Bool = Locale.current.measurementSystem != .us) throws -> Data {
            guard plan.canOpen, let revision = plan.published, let bench = plan.bench, !bench.isEmpty else {
                throw DeviceFailure.unavailable
            }
            let page = CGRect(x: 0, y: 0, width: metric ? 595 : 612, height: metric ? 842 : 792)
            var venue = ""
            for word in plan.place.split(whereSeparator: \.isWhitespace) where venue.count < 80 {
                venue += (venue.isEmpty ? "" : " ") + word.prefix(80)
            }
            let when = plan.moment(plan.start) + (venue.isEmpty ? "" : ", \(venue)")
            guard let heading = Heading(when: when, title: plan.title, width: page.width - 2 * margin),
                let body = body(bench.map(Row.init), page: page)
            else {
                // A partial sheet can put the wrong skater on the ice.
                throw DeviceFailure.unavailable
            }
            let published = Ink("Published \(plan.moment(revision))", .systemFont(ofSize: 10, weight: .semibold))
            // The S, 13.64 high, and the name beside it. An image would be printed as dots, a page stays an outline.
            guard let asset = NSDataAsset(name: "SheetMark"), let provider = CGDataProvider(data: asset.data as CFData),
                let mark = CGPDFDocument(provider)?.page(at: 1)
            else { throw DeviceFailure.unavailable }
            return UIGraphicsPDFRenderer(bounds: page).pdfData { context in
                context.beginPage()
                UIColor.black.set()
                heading.draw(page, in: context.cgContext)
                body(context.cgContext)
                context.cgContext.saveGState()
                context.cgContext.translateBy(x: margin, y: page.height - margin - 13.64 + 16)
                context.cgContext.scaleBy(x: 1, y: -1)
                context.cgContext.drawPDFPage(mark)
                context.cgContext.restoreGState()
                published.draw(x: page.width - margin, baseline: page.height - margin - 2, anchor: 1)
            }
        }

        // MARK: What a row says

        private struct Player {
            var number: String?
            var name: String

            init(number: String?, name: String) {
                self.number = number
                self.name = name
            }

            init(_ text: String) {
                if let match = text.wholeMatch(of: /#(\S{1,4})\s+(.+)/) {
                    self.init(number: String(match.1), name: String(match.2))
                } else {
                    self.init(number: nil, name: text)
                }
            }
        }

        private enum Row {
            case goalie([Player])
            /// A line or a pair: its word, its number and who is on it.
            case unit(String, String, [Player])
            /// Any other place, such as Spare.
            case group(String, [Player])
            /// A row that does not read as a place and its players is printed as it came.
            case whole(String)

            init(_ text: String) {
                let parts = text.components(separatedBy: " · ").filter { !$0.isEmpty }
                guard parts.count > 1 else {
                    self = .whole(text)
                    return
                }
                let players = parts.dropFirst().map(Player.init)
                if parts[0] == "Goalie" {
                    self = .goalie(players)
                } else if let match = parts[0].wholeMatch(of: /(Line|Pair) (\d+)/) {
                    self = .unit(String(match.1), String(match.2), players)
                } else {
                    self = .group(parts[0], players)
                }
            }
        }

        // MARK: Type

        /// A run of one font. Its ink, not its side bearing, starts at x.
        @MainActor
        private struct Ink {
            let text: NSString
            let font: UIFont
            let bearing: CGFloat
            let width: CGFloat

            init(_ text: String, _ font: UIFont) {
                self.text = text as NSString
                self.font = font
                let line = CTLineCreateWithAttributedString(
                    NSAttributedString(string: text, attributes: [.font: font]))
                let bounds = CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
                bearing = bounds.isNull ? 0 : bounds.minX
                width = bounds.isNull ? 0 : bounds.width
            }

            func draw(x: CGFloat, baseline: CGFloat, anchor: CGFloat = 0, color: UIColor = .black) {
                text.draw(
                    at: CGPoint(x: x - bearing - width * anchor, y: baseline - font.ascender),
                    withAttributes: [.font: font, .foregroundColor: color])
            }

            /// Draw on the climb. The baseline is the one at x.
            func climb(x: CGFloat, baseline: CGFloat, color: UIColor = .black, in context: CGContext) {
                context.saveGState()
                context.translateBy(x: x, y: baseline)
                context.concatenate(CGAffineTransform(a: 1, b: -BenchSheet.climb, c: 0, d: 1, tx: 0, ty: 0))
                draw(x: 0, baseline: 0, color: color)
                context.restoreGState()
            }
        }

        private static func font(_ size: CGFloat, _ weight: UIFont.Weight, _ width: UIFont.Width) -> UIFont {
            .systemFont(ofSize: size, weight: weight, width: width)
        }

        /// The size whose capitals are this high.
        private static func number(cap: CGFloat) -> UIFont {
            let one = font(100, .black, .condensed)
            return one.withSize(cap / one.capHeight * 100)
        }

        /// The parts of a name that stay whole: it breaks after a space, a hyphen or an underscore.
        private static func words(_ text: String) -> [String] {
            text.reduce(into: []) { words, character in
                if let last = words.last?.last, !" -_".contains(last) {
                    words[words.count - 1].append(character)
                } else {
                    words.append(String(character))
                }
            }
        }

        /// A word of more letters than this may break inside, so that one of them does not shrink the sheet.
        private static let longest = 16

        private static func wrap(_ text: String, _ font: UIFont, width: CGFloat, anywhere: Bool) -> [Ink]? {
            let pieces = words(text).flatMap { anywhere || $0.count > longest ? $0.map(String.init) : [$0] }
            var lines: [Ink] = []
            var line = ""
            for piece in pieces {
                let next = Ink((line + piece).trimmingCharacters(in: .whitespaces), font)
                if next.width <= width {
                    line += piece
                    continue
                }
                guard !line.isEmpty, Ink(piece.trimmingCharacters(in: .whitespaces), font).width <= width else {
                    return nil
                }
                lines.append(Ink(line.trimmingCharacters(in: .whitespaces), font))
                line = piece
            }
            lines.append(Ink(line.trimmingCharacters(in: .whitespaces), font))
            return lines
        }

        /// One line, its end given up for "…". The last resort, when not even the floor size holds every letter.
        private static func cut(_ text: String, _ font: UIFont, width: CGFloat) -> [Ink]? {
            var letters = text.trimmingCharacters(in: .whitespaces).unicodeScalars
            var line = Ink(String(letters), font)
            while line.width > width, !letters.isEmpty {
                letters.removeLast()
                line = Ink(String(letters).trimmingCharacters(in: .whitespaces) + "…", font)
            }
            return line.width <= width ? [line] : nil
        }

        // MARK: Top

        @MainActor
        private struct Heading {
            private let when: [Ink]
            private let title: [Ink]
            private static let band = CGRect(x: 0, y: 116, width: 0, height: 60)

            init?(when: String, title: String, width: CGFloat) {
                func fit(_ text: String, _ steps: [(UIFont, Int)], _ width: CGFloat) -> [Ink]? {
                    for anywhere in [false, true] {
                        for (font, count) in steps {
                            if let lines = wrap(text, font, width: width, anywhere: anywhere), lines.count <= count {
                                return lines
                            }
                        }
                    }
                    return steps.last.flatMap { cut(text, $0.0, width: width) }
                }
                // The band climbs over the right end of this row, so the row stops before it.
                let small: [(UIFont, Int)] =
                    [(font(17, .bold, .standard), 1), (font(17, .bold, .condensed), 1)]
                    + stride(from: 14, through: 8, by: -1).map {
                        (font($0, .bold, .condensed), 1 + Int(34 / ($0 * 1.08)))
                    }
                let large: [(UIFont, Int)] =
                    [.expanded, .standard, .condensed].map { (font(47, .black, $0), 1) }
                    + stride(from: 46, through: 8, by: -1).map {
                        (font($0, .black, .condensed), $0 > 24 ? 1 : $0 > 17 ? 2 : 3)
                    }
                guard let when = fit(when, small, width * 0.8), let title = fit(title, large, width) else {
                    return nil
                }
                self.when = when
                self.title = title
            }

            func draw(_ page: CGRect, in context: CGContext) {
                for (index, line) in when.reversed().enumerated() {
                    line.draw(x: margin, baseline: 58 - CGFloat(index) * line.font.pointSize * 1.08)
                }
                let band = CGMutablePath()
                band.addLines(between: [
                    CGPoint(x: 0, y: 116), CGPoint(x: page.width, y: 116 - climb * page.width),
                    CGPoint(x: page.width, y: 176 - climb * page.width), CGPoint(x: 0, y: 176),
                ])
                context.addPath(band)
                context.fillPath()
                let lead = title[0].font.pointSize
                let block = title[0].font.capHeight + CGFloat(title.count - 1) * lead
                for (index, line) in title.enumerated() {
                    line.climb(
                        x: margin,
                        baseline: 146 - climb * margin - block / 2 + line.font.capHeight + CGFloat(index) * lead,
                        color: .white, in: context)
                }
            }
        }

        // MARK: Rows

        /// Names and numbers grow and shrink together.
        private struct Size {
            var name: CGFloat
            /// 48 beside a name of 28 or more, 22 beside one of 16.
            let number: CGFloat
            var columns = 1
            /// Goalies and rows of players with room to spare take larger names than the rest.
            var grows = false
            var anywhere = false
            var cuts = false

            init(
                name: CGFloat, columns: Int = 1, grows: Bool = false, anywhere: Bool = false, cuts: Bool = false
            ) {
                self.name = name
                number = name >= 28 ? 48 : 22 + (name - 16) * 26 / 12
                self.columns = columns
                self.grows = grows
                self.anywhere = anywhere
                self.cuts = cuts
            }

            /// Air in a row above and below its tallest player. Where names are cut there is none to spare.
            var air: CGFloat { cuts ? 0 : 2.5 + (name - 16) * 0.8 }
            /// Spares stand smaller, never under the floor.
            var small: Size {
                Size(name: max(16, name * 0.65), columns: columns, anywhere: anywhere, cuts: cuts)
            }

            /// The sizes to try before this one is taken as it is, largest first, to 0.8 of the number.
            var larger: [Size] {
                grows
                    ? stride(from: (number * 0.8).rounded(.down), to: name, by: -1).map { larger in
                        var size = self
                        size.name = larger
                        return size
                    } : []
            }

            static let all: [Size] = {
                let names = stride(from: CGFloat(38), through: 16, by: -1)
                let single = names.flatMap { name in [true, false].map { Size(name: name, grows: $0) } }
                return single + names.map { Size(name: $0, columns: 2) }
                    + [1, 2].map { Size(name: 16, columns: $0, anywhere: true) }
                    + [1, 2].map { Size(name: 16, columns: $0, cuts: true) }
            }()
        }

        /// One player: the number and, beside it, the name on one line or more.
        @MainActor
        private struct Cell {
            let number: Ink?
            let name: [Ink]
            let descent: CGFloat

            var indent: CGFloat { number.map { $0.width + max(4.5, $0.font.capHeight * 0.22) } ?? 0 }
            var width: CGFloat { indent + (name.map(\.width).max() ?? 0) }
            var lead: CGFloat { name[0].font.pointSize }
            var block: CGFloat { name[0].font.capHeight + CGFloat(name.count - 1) * lead }
            var height: CGFloat { max(number?.font.capHeight ?? 0, block) }

            init?(_ player: Player, _ size: Size, _ cut: UIFont.Width, width: CGFloat) {
                let number = player.number.map { Ink($0, font(size.number, .black, .condensed)) }
                descent = size.name * 0.21
                let indent = number.map { $0.width + max(4.5, $0.font.capHeight * 0.22) } ?? 0
                // An empty spot is not a name: it stays light.
                let face = font(size.name, player.name == "Open" ? .regular : .bold, cut)
                if width > indent,
                    let name = size.cuts
                        ? BenchSheet.cut(player.name, face, width: width - indent)
                        : wrap(player.name, face, width: width - indent, anywhere: size.anywhere)
                {
                    self.number = number
                    self.name = name
                } else if size.cuts, let number = player.number,
                    let name = BenchSheet.cut("#\(number) \(player.name)", face, width: width)
                {
                    // A number that leaves no room for a name is part of the name.
                    self.number = nil
                    self.name = name
                } else {
                    return nil
                }
            }

            /// The baseline of the numbers, this high, is the one of every name of one line, also without a number.
            /// A longer name is centred on it.
            func draw(x: CGFloat, middle: CGFloat, cap: CGFloat) {
                if let number { number.draw(x: x, baseline: middle + number.font.capHeight / 2) }
                let first = middle + (name.count == 1 ? max(cap, block) : block) / 2 - CGFloat(name.count - 1) * lead
                for (index, line) in name.enumerated() {
                    line.draw(x: x + indent, baseline: first + CGFloat(index) * lead)
                }
            }
        }

        private static func body(_ rows: [Row], page: CGRect) -> ((CGContext) -> Void)? {
            for size in Size.all {
                if let draw = Body(rows, size, page: page) { return draw.draw }
            }
            return nil
        }

        @MainActor
        private struct Body {
            /// A row of the page. It takes a share of the free height between its need and its limit.
            @MainActor
            private struct Block {
                var row: Row
                var strips: [[Cell]] = []
                var lines: [Ink] = []
                var share: CGFloat = 1
                var need: CGFloat
                var limit: CGFloat

                func height(_ unit: CGFloat) -> CGFloat { min(max(unit * share, need), max(limit, need)) }
            }

            /// The places of the rows with as many players, the size of their names and how wide the letters are cut.
            private struct Places {
                let size: Size
                let cut: UIFont.Width
                let widths: [CGFloat]
            }

            private static let gap: CGFloat = 10
            private let page: CGRect
            private let size: Size
            private let gutter: CGFloat
            private let column: CGFloat
            private var goalies: [Block] = []
            private var parts: [[Block]] = []
            private var places: [Int: Places] = [:]
            private var smallPlaces: [Int: Places] = [:]
            private var unit: CGFloat = 0
            /// The word stands over the number of the line, in every row or in none.
            private var stacked = false

            init?(_ rows: [Row], _ size: Size, page: CGRect) {
                self.page = page
                self.size = size
                let width = page.width - 2 * margin
                gutter = size.columns == 1 ? 76 : 60
                column = size.columns == 1 ? width : (width - 20) / 2
                let tall = 104 * page.height / 792

                var units: [[Player]] = []
                var groups: [[Player]] = []
                for row in rows {
                    switch row {
                    case .unit(_, _, let players): units += Self.abreast(players)
                    case .group(_, let players): groups += Self.abreast(players)
                    case .goalie, .whole: break
                    }
                }
                guard let places = Self.places(units, size, width: column - gutter),
                    let smallPlaces = Self.places(groups, size.small, width: column - gutter)
                else { return nil }
                self.places = places
                self.smallPlaces = smallPlaces

                /// Every player, or none: a sheet never misses somebody.
                func strips(_ players: [Player], _ places: [Int: Places]) -> [[Cell]]? {
                    var strips: [[Cell]] = []
                    for strip in Self.abreast(players) {
                        guard let places = places[strip.count] else { return nil }
                        let cells = zip(strip, places.widths).compactMap {
                            Cell($0, places.size, places.cut, width: $1)
                        }
                        guard cells.count == strip.count else { return nil }
                        strips.append(cells)
                    }
                    return strips
                }
                func need(_ strips: [[Cell]], _ size: Size) -> CGFloat {
                    strips.reduce(0) { $0 + ($1.map { $0.height + $0.descent }.max() ?? 0) + size.air }
                }
                var blocks: [Block] = []
                for row in rows {
                    switch row {
                    case .goalie(let players):
                        for player in players {
                            // A cut name is one line, but it is not the whole name.
                            let wide = (size.cuts ? [] : size.larger + [size]).lazy
                                .compactMap { Cell(player, $0, .standard, width: width - 108) }
                                .first { $0.name.count == 1 }
                            guard let cell = wide ?? Cell(player, size, .condensed, width: width - 108) else {
                                return nil
                            }
                            goalies.append(
                                Block(
                                    row: row, strips: [[cell]], share: 0.8,
                                    need: cell.height + size.name / 2 + 8, limit: 62))
                        }
                    case .unit(_, _, let players):
                        guard let strips = strips(players, places) else { return nil }
                        let share = 0.5 + CGFloat(strips.count) * 0.5
                        blocks.append(
                            Block(
                                row: row, strips: strips, share: share, need: need(strips, size) + 1,
                                limit: tall * share))
                    case .group(_, let players):
                        guard let strips = strips(players, smallPlaces) else { return nil }
                        let share = 0.62 * CGFloat(strips.count)
                        blocks.append(
                            Block(
                                row: row, strips: strips, share: share, need: need(strips, size.small) + 1,
                                limit: tall * share))
                    case .whole(let text):
                        let face = font(size.name, .bold, .condensed)
                        guard
                            let lines = size.cuts
                                ? cut(text, face, width: column)
                                : wrap(text, face, width: column, anywhere: size.anywhere)
                        else { return nil }
                        let height = face.capHeight + CGFloat(lines.count - 1) * size.name + size.name * 0.21
                        blocks.append(
                            Block(
                                row: row, lines: lines, share: 0.62, need: height + size.air + 1, limit: tall * 0.62))
                    }
                }
                // Nobody in the net is the thing to see: the box stays, empty.
                if goalies.isEmpty {
                    goalies = [Block(row: .goalie([]), share: 0.8, need: size.name + 16, limit: 62)]
                }

                let available = page.height - margin - 26 - 192 - 10 * CGFloat(goalies.count)
                func total(_ blocks: [Block], _ unit: CGFloat) -> CGFloat {
                    blocks.reduce(0) { $0 + $1.height(unit) }
                }
                if size.columns == 1 {
                    parts = [blocks]
                } else {
                    // The first column ends where the longer of the two is shortest.
                    let longest = (0...blocks.count).map {
                        max(total(Array(blocks[..<$0]), 0), total(Array(blocks[$0...]), 0))
                    }
                    let split = longest.firstIndex(of: longest.min()!)!
                    parts = [Array(blocks[..<split]), Array(blocks[split...])]
                }
                func fits(_ unit: CGFloat) -> Bool {
                    parts.allSatisfy { total(goalies, unit) + total($0, unit) <= available }
                }
                guard fits(0) else { return nil }
                var low: CGFloat = 0
                var high = tall
                if fits(high) { low = high }
                while high - low > 0.1 {
                    let middle = (low + high) / 2
                    if fits(middle) { low = middle } else { high = middle }
                }
                unit = low
                stacked =
                    size.columns == 1
                    && blocks.allSatisfy { block in
                        if case .unit = block.row { block.height(low) >= 44 } else { true }
                    }
            }

            /// Three across at most. Four stand two and two, five three and two.
            private static func abreast(_ players: [Player]) -> [[Player]] {
                let rows = (players.count + 2) / 3
                let across = (players.count + rows - 1) / rows
                return stride(from: 0, to: players.count, by: across).map {
                    Array(players[$0..<min($0 + across, players.count)])
                }
            }

            /// The places are the same in every row with as many players, so that they stand in columns: equal if
            /// everyone fits, else each as wide as its widest player and a share of what is left.
            /// Letters of the usual width come first, then condensed ones, then names on more lines.
            private static func places(_ strips: [[Player]], _ size: Size, width: CGFloat) -> [Int: Places]? {
                var result: [Int: Places] = [:]
                for (count, strips) in Dictionary(grouping: strips, by: \.count) {
                    let room = width - CGFloat(count - 1) * gap
                    let equal = Array(repeating: room / CGFloat(count), count: count)
                    let steps: [(Size, UIFont.Width, Bool)] =
                        size.larger.map { ($0, .standard, false) }
                        + [(size, .standard, false), (size, .condensed, false), (size, .condensed, true)]
                    for (size, cut, broken) in steps where result[count] == nil {
                        let widest = (0..<count).map { index in
                            strips.map { narrowest($0[index], size, cut, broken: broken) }.max() ?? 0
                        }
                        let free = room - widest.reduce(0, +)
                        if zip(widest, equal).allSatisfy({ $0 <= $1 }) {
                            result[count] = Places(size: size, cut: cut, widths: equal)
                        } else if free >= 0 {
                            result[count] = Places(
                                size: size, cut: cut, widths: widest.map { $0 + free / CGFloat(count) })
                        }
                    }
                    if result[count] == nil {
                        guard size.cuts else { return nil }
                        result[count] = Places(size: size, cut: .condensed, widths: equal)
                    }
                }
                return result
            }

            private static func narrowest(
                _ player: Player, _ size: Size, _ cut: UIFont.Width, broken: Bool
            ) -> CGFloat {
                if broken, size.anywhere { return 90 }
                // No line of a broken name is narrower than its longest word.
                let parts = broken ? words(player.name).map { String($0.prefix(longest)) } : [player.name]
                return parts.map { part in
                    Cell(Player(number: player.number, name: part), size, cut, width: .infinity)?.width ?? 0
                }.reduce(0, max) + 0.01
            }

            func draw(in context: CGContext) {
                var y: CGFloat = 192
                let right = page.width - margin
                for block in goalies {
                    let height = block.height(unit)
                    context.stroke(
                        CGRect(x: margin, y: y, width: right - margin, height: height).insetBy(dx: 1.75, dy: 1.75),
                        width: 3.5)
                    Ink("Goalie", .systemFont(ofSize: 15, weight: .semibold))
                        .draw(x: margin + 16, baseline: y + height / 2 + 7)
                    block.strips.first?.first?.draw(
                        x: margin + 92, middle: y + height / 2,
                        cap: font(size.number, .black, .condensed).capHeight)
                    y += height + 10
                }
                for (index, part) in parts.enumerated() {
                    let x = margin + CGFloat(index) * (column + 20)
                    var y = y
                    for block in part {
                        let height = block.height(unit)
                        draw(block, x: x, y: y, height: height, in: context)
                        y += height
                    }
                }
            }

            private func draw(_ block: Block, x: CGFloat, y: CGFloat, height: CGFloat, in context: CGContext) {
                let rule: CGFloat = size.columns == 1 ? 2 : 1
                let inner = height - rule
                context.fill(CGRect(x: x, y: y + inner, width: column, height: rule))
                // 0 at a row of 56 or less, 1 at the row of the drawing.
                let open = min(1, max(0, (height - 56) / 48))
                var small = false
                var baseline: CGFloat = 0
                var top = y
                for (index, strip) in block.strips.enumerated() {
                    if case .group = block.row { small = true }
                    let part = inner / CGFloat(block.strips.count)
                    let cap = strip.compactMap(\.number?.font.capHeight).max() ?? 0
                    let descent = strip.map(\.descent).max() ?? 0
                    let middle = top + (part - descent) / 2 + (small ? 0 : 7 * open)
                    if index == 0 { baseline = middle + max(cap, strip.map { $0.name[0].font.capHeight }.max() ?? 0) / 2 }
                    let widths = (small ? smallPlaces : places)[strip.count]?.widths ?? []
                    var left = x + gutter
                    for (cell, place) in zip(strip, widths) {
                        cell.draw(x: left, middle: middle, cap: cap)
                        left += place + Self.gap
                    }
                    top += part
                }
                switch block.row {
                case .goalie: break
                case .unit(let word, let number, _):
                    if stacked {
                        let label = Ink(word, .systemFont(ofSize: 9 + 3 * open, weight: .semibold))
                        label.draw(x: x, baseline: y + 10 + 4 * open)
                        let foot = inner - 2 - 6 * open
                        let cap = foot - (10 + 4 * open) - (5 + 8.5 * open)
                        numeral(number, cap: cap, width: gutter - 12)
                            .climb(x: x, baseline: y + foot, in: context)
                    } else {
                        let label = Ink(word, font(size.columns == 1 ? 11 : 9, .semibold, .condensed))
                        let start = label.width + 5
                        label.draw(x: x, baseline: baseline)
                        // As high as the players' numbers, and its climbing end stays under the rule above.
                        let players = font(size.number, .black, .condensed)
                        let room = baseline - y - 3 - BenchSheet.climb * Ink(number, players).width
                        numeral(number, cap: min(players.capHeight, room), width: gutter - start - 6)
                            .climb(x: x + start, baseline: baseline, in: context)
                    }
                case .group(let word, _):
                    var label = Ink(word, .systemFont(ofSize: 12, weight: .semibold))
                    if label.width > gutter - 6 {
                        label = Ink(word, label.font.withSize(12 * (gutter - 6) / label.width))
                    }
                    label.draw(x: x, baseline: baseline)
                case .whole:
                    let font = block.lines[0].font
                    let tall = font.capHeight + CGFloat(block.lines.count - 1) * font.pointSize
                    let first = y + (inner - tall - font.pointSize * 0.21) / 2 + font.capHeight
                    for (index, line) in block.lines.enumerated() {
                        line.draw(x: x, baseline: first + CGFloat(index) * font.pointSize)
                    }
                }
            }

            private func numeral(_ text: String, cap: CGFloat, width: CGFloat) -> Ink {
                let figure = Ink(text, number(cap: cap))
                return figure.width <= width ? figure : Ink(text, number(cap: cap * width / figure.width))
            }
        }
    }

    extension PhonePlan {
        /// "Sat Dec 26, 7:15 PM"
        fileprivate func moment(_ instant: Int64) -> String {
            let style = Date.FormatStyle(timeZone: timeZone)
            let day = [style.weekday(.abbreviated), style.month(.abbreviated).day()]
                .map { instant.date.formatted($0) }.joined(separator: " ")
            // The narrow space of the system is no wider than a hair in print.
            return "\(day), \(time(instant).replacingOccurrences(of: "\u{202F}", with: "\u{A0}"))"
        }
    }

    @MainActor
    final class BenchPreview: UIViewController, @MainActor UIActivityItemSource {
        private let data: Data
        private let scope: String
        private let planID: String
        private let published: Int64?

        init(_ plan: PhonePlan, scope: String) throws {
            data = try BenchSheet.pdf(plan)
            self.scope = scope
            planID = plan.id
            published = plan.published
            super.init(nibName: nil, bundle: nil)
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { fatalError() }

        func refresh(_ schedule: PhoneSchedule?) {
            guard let schedule, schedule.scope == scope, let plan = try? schedule.plan(planID),
                plan.published == published, plan.bench?.isEmpty == false
            else {
                navigationController?.dismiss(animated: false)
                return
            }
        }

        override func loadView() {
            title = "Bench sheet"
            let preview = PDFView()
            preview.document = PDFDocument(data: data)
            preview.displayMode = .singlePage
            preview.autoScales = true
            view = preview
            navigationItem.leftBarButtonItem = UIBarButtonItem(
                barButtonSystemItem: .done, target: self, action: #selector(close))
            navigationItem.rightBarButtonItems = [
                UIBarButtonItem(barButtonSystemItem: .action, target: self, action: #selector(share)),
                UIBarButtonItem(title: "Print", style: .plain, target: self, action: #selector(printSheet)),
            ]
        }

        @objc private func close() { dismiss(animated: true) }

        @objc private func share(_ sender: UIBarButtonItem) {
            let activity = UIActivityViewController(activityItems: [self], applicationActivities: nil)
            activity.popoverPresentationController?.sourceItem = sender
            present(activity, animated: true)
        }

        @objc private func printSheet(_ sender: UIBarButtonItem) {
            let printer = UIPrintInteractionController.shared
            let info = UIPrintInfo(dictionary: nil)
            info.outputType = .general
            info.jobName = "Bench sheet"
            printer.printInfo = info
            printer.printingItem = data
            printer.present(from: sender, animated: true) { controller, _, _ in controller.printingItem = nil }
        }

        func activityViewControllerPlaceholderItem(_ activityViewController: UIActivityViewController) -> Any {
            data
        }
        func activityViewController(
            _ activityViewController: UIActivityViewController,
            itemForActivityType activityType: UIActivity.ActivityType?
        ) -> Any? { data }
        func activityViewController(
            _ activityViewController: UIActivityViewController,
            dataTypeIdentifierForActivityType activityType: UIActivity.ActivityType?
        ) -> String { UTType.pdf.identifier }
        func activityViewController(
            _ activityViewController: UIActivityViewController,
            subjectForActivityType activityType: UIActivity.ActivityType?
        ) -> String { "Bench sheet" }
    }
#endif
