#if RALLY
    import PDFKit
    import XCTest

    @testable import Rally

    final class BenchSheetTests: XCTestCase {
        private static let lines = [
            "Line 1 · #7 Dunlop · #24 Hollander · #69 Shoresy", "Line 2 · #10 Braden · #22 Mendoza · #74 Jonesy",
            "Pair 1 · #3 Dolo · #14 Hitch", "Pair 2 · #44 Reed · #96 Conway",
        ]
        private static let goalie = "Goalie · #33 Goldberg"

        private func plan(_ bench: [String]) -> PhonePlan {
            var plan = PhoneFixture.plan()
            plan.title = "Fog Hawks"
            plan.place = "Rink 2"
            plan.bench = bench
            // Thursday, December 17, 2026 in Los Angeles: 9:30 PM, published at 6:10 PM.
            plan.start = 1_797_571_800_000
            plan.published = 1_797_559_800_000
            return plan
        }

        /// Both papers, one page each, with every word of the plan on it, inside the margins and over no other word.
        @MainActor
        private func check(_ plan: PhonePlan, _ name: String, line: UInt = #line) throws {
            for metric in [false, true] {
                let data = try BenchSheet.pdf(plan, metric: metric)
                let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "com.adobe.pdf")
                attachment.name = "\(name)-\(metric ? "a4" : "letter").pdf"
                attachment.lifetime = .keepAlways
                add(attachment)
                let document = try XCTUnwrap(PDFDocument(data: data))
                XCTAssertEqual(document.pageCount, 1, line: line)
                let page = try XCTUnwrap(document.page(at: 0))
                let paper = CGRect(x: 0, y: 0, width: metric ? 595 : 612, height: metric ? 842 : 792)
                XCTAssertEqual(page.bounds(for: .mediaBox), paper, line: line)
                // A long word may stand on two lines.
                let text = try XCTUnwrap(document.string).filter { !$0.isWhitespace }
                let words = (plan.bench ?? []).flatMap { row in
                    row.split(separator: " ").filter { $0 != "·" }.flatMap { $0.split { "-_".contains($0) } }
                        .map { $0.hasPrefix("#") ? $0.dropFirst() : $0 }
                }
                for word in words {
                    XCTAssertTrue(text.contains(word), "\(name): \(word) is not on the page", line: line)
                }
                XCTAssertEqual(try margins(page, paper), 0, "\(name): ink in the margins", line: line)
            }
        }

        /// The dark pixels beside and under the rows. Only the band above them reaches the edge of the paper.
        @MainActor
        private func margins(_ page: PDFPage, _ paper: CGRect) throws -> Int {
            let width = Int(paper.width)
            let height = Int(paper.height)
            var pixels = [UInt8](repeating: 255, count: width * height)
            try pixels.withUnsafeMutableBytes { bytes in
                let context = try XCTUnwrap(
                    CGContext(
                        data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
                        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue))
                page.draw(with: .mediaBox, to: context)
            }
            XCTAssertLessThan(pixels[150 * width + 5], 50, "the band is not drawn")
            return pixels.indices.count { index in
                let (y, x) = index.quotientAndRemainder(dividingBy: width)
                return y > 180 && pixels[index] < 200 && (x < 35 || x >= width - 35 || y >= height - 33)
            }
        }

        @MainActor
        func testPublishedRowsFitOnePageAndNoPrivateFieldsArePrinted() throws {
            var plan = PhoneFixture.plan()
            plan.room = "Private door instructions"
            plan.duties = ["Private assignment"]
            plan.bench = (1...42).map { "Line \($0) · Sam, Alex, Riley" }
            XCTAssertThrowsError(try BenchSheet.pdf(plan))
            plan.published = PhoneFixture.now
            try check(plan, "rows-42")
            let document = try XCTUnwrap(PDFDocument(data: BenchSheet.pdf(plan)))
            let text = try XCTUnwrap(document.string)
            XCTAssertTrue(text.contains(plan.title))
            XCTAssertTrue(text.contains("Published"))
            XCTAssertFalse(text.contains("Private"))
            plan.cancelled = true
            XCTAssertThrowsError(try BenchSheet.pdf(plan))
        }

        @MainActor
        func testNumbersOnManyRows() throws {
            try check(plan((1...42).map { "Line \($0) · #\($0) Dunlop · Open" }), "numbers-42")
            try check(
                plan(
                    (1...4).map { "Line \($0) · #7 Dunlop · #24 Hollander · #69 Shoresy" }
                        + (1...3).map { "Pair \($0) · #3 Dolo · #14 xX_shadow_defence_killer_2004_Xx" }
                        + ["Goalie · #33 Goldberg", "Goalie · #1 Gaffney", "Spare · #17 Banks · #66 Averman · Karp"]),
                "ten-rows")
        }

        @MainActor
        func testTheDrawnRoster() throws {
            try check(plan(Self.lines + [Self.goalie]), "drawn")
        }

        @MainActor
        func testAnEmptyNetKeepsItsBox() throws {
            let plan = plan(Self.lines)
            try check(plan, "no-goalie")
            let text = try XCTUnwrap(PDFDocument(data: BenchSheet.pdf(plan))?.string)
            XCTAssertTrue(text.contains("Goalie"))
        }

        @MainActor
        func testAFullBench() throws {
            try check(
                plan([
                    "Line 1 · #7 Dunlop · #24 Hollander · #69 Shoresy",
                    "Line 2 · #10 Braden · #22 Mendoza · #74 Jonesy", "Line 3 · #9 Sanguinet · #18 Michaels · Open",
                    "Pair 1 · #3 Dolo · #14 Hitch", "Pair 2 · #44 Reed · #96 Conway", "Pair 3 · Open · #6 Hanson",
                    Self.goalie, "Spare · #17 Banks · #66 Averman",
                ]), "full")
        }

        @MainActor
        func testFullNamesAndLongNames() throws {
            try check(
                plan([
                    "Line 1 · #7 Reggie Dunlop · #24 Ilya Hollander · #69 Letterkenny Shoresy",
                    "Line 2 · #10 Ned Braden · #22 Luis Mendoza · #74 Jonesy",
                    "Pair 1 · #3 Dolo · #14 Jean-Christophe Montgomery-Szczepanski",
                    "Pair 2 · #44 Fulton Reed · #96 Charlie Conway", "Goalie · #33 Greg Goldberg",
                    "Goalie · #1 Julie Gaffney", "Spare · #17 Adam Banks · #66 Les Averman · Dave Karp · #5 Guy Germaine",
                ]), "names")
        }

        /// Its end is given up for "…", wherever it stands. Nobody else leaves the sheet for it.
        @MainActor
        func testANameWiderThanItsPlace() throws {
            let one = Array(repeating: "\u{1F600}", count: 10).joined(separator: "\u{200D}")
            for name in [one, String(repeating: "\u{1100}", count: 32), String(repeating: "W", count: 32)] {
                for row in [
                    "Line 3 · #9 Sanguinet · #19 \(name) · #18 Michaels", "Pair 3 · #4 \(name) · #5 \(name)",
                    "Spare · \(name)", "Goalie · #1 \(name)", "Spare · #\(one) Averman", name,
                ] {
                    let plan = plan(Self.lines + [Self.goalie, row])
                    let document = try XCTUnwrap(PDFDocument(data: BenchSheet.pdf(plan)), row)
                    XCTAssertEqual(document.pageCount, 1, row)
                    let text = try XCTUnwrap(document.string)
                    for other in ["Dunlop", "Hollander", "Mendoza", "Hitch", "Conway", "Goldberg"] {
                        XCTAssertTrue(text.contains(other), "\(other) is not on the page beside \(row)")
                    }
                }
            }
        }

        @MainActor
        func testAnythingElseIsPrintedAsItCame() throws {
            var plan = plan([
                "Line 1 · Open · #24 Hollander · #69 Shoresy · #7 Dunlop · #10 Braden", "Bring both sweaters",
                "Goalie · Open", "Scratch · #\(String(repeating: "9", count: 3)) Averman",
                "Spare · \(String(repeating: "Overtime", count: 9))",
            ])
            plan.title = "Fog Hawks at the North Shore Wolverines, first round of the winter tournament"
            plan.place = "Yerba Buena Ice Skating and Bowling Center, the smaller of the two rinks, upstairs"
            try check(plan, "other")
        }
    }
#endif
