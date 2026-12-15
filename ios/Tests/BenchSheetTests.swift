#if RALLY
    import PDFKit
    import XCTest

    @testable import Rally

    final class BenchSheetTests: XCTestCase {
        @MainActor
        func testPublishedRowsFitOnePageAndNoPrivateFieldsArePrinted() throws {
            var plan = PhoneFixture.plan()
            plan.room = "Private door instructions"
            plan.duties = ["Private assignment"]
            plan.bench = (1...42).map { "Line \($0) · Sam, Alex, Riley" }
            XCTAssertThrowsError(try BenchSheet.pdf(plan))
            plan.published = PhoneFixture.now
            let document = try XCTUnwrap(PDFDocument(data: BenchSheet.pdf(plan)))
            XCTAssertEqual(document.pageCount, 1)
            let text = try XCTUnwrap(document.string)
            XCTAssertTrue(text.contains(plan.title))
            XCTAssertTrue(text.contains("Published"))
            XCTAssertTrue(text.contains("Line 42"))
            XCTAssertFalse(text.contains("Private"))
            plan.cancelled = true
            XCTAssertThrowsError(try BenchSheet.pdf(plan))
        }
    }
#endif
