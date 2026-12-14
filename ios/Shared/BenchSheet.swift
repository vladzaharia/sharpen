#if RALLY
    import PDFKit
    import UIKit
    import UniformTypeIdentifiers

    /// A single Letter page rendered only from the server's published, printable fields.
    /// Never snapshot the editor, its unsaved changes or private contact details.
    @MainActor
    enum BenchSheet {
        private static let page = CGRect(x: 0, y: 0, width: 612, height: 792)
        private static let margin: CGFloat = 32
        private static let options: NSStringDrawingOptions = [.usesLineFragmentOrigin, .usesFontLeading]

        @MainActor
        private struct Line {
            let text: NSString
            let font: UIFont
            var frame: CGRect

            init(_ text: String, font: UIFont, x: CGFloat, y: CGFloat, width: CGFloat) {
                self.text = text as NSString
                self.font = font
                let bounds = self.text.boundingRect(
                    with: CGSize(width: width, height: CGFloat.greatestFiniteMagnitude),
                    options: BenchSheet.options, attributes: [.font: font], context: nil)
                frame = CGRect(x: x, y: y, width: width, height: ceil(bounds.height) + 1)
            }

            func draw() {
                text.draw(
                    with: frame, options: BenchSheet.options,
                    attributes: [.font: font, .foregroundColor: UIColor.black], context: nil)
            }
        }

        static func pdf(_ plan: PhonePlan) throws -> Data {
            guard plan.canOpen, let revision = plan.published, let rows = plan.bench, !rows.isEmpty else {
                throw DeviceFailure.unavailable
            }
            let width = page.width - 2 * margin
            let title = Line(plan.title, font: .boldSystemFont(ofSize: 23), x: margin, y: margin, width: width)
            let game = Line(
                plan.whenAndWhere, font: .systemFont(ofSize: 14), x: margin, y: title.frame.maxY + 6, width: width)
            let published = Line(
                "Published \(plan.time(revision, day: true))", font: .systemFont(ofSize: 12),
                x: margin, y: game.frame.maxY + 5, width: width)
            let top = published.frame.maxY + 16
            let available = page.height - margin
            for size in stride(from: 20, through: 10, by: -1) {
                let font = UIFont.monospacedDigitSystemFont(ofSize: CGFloat(size), weight: .medium)
                for columns in 1...2 {
                    let column = columns == 1 ? width : (width - 20) / 2
                    var x = margin
                    var y = top
                    var lines: [Line] = []
                    for row in rows {
                        var line = Line(row, font: font, x: x, y: y, width: column)
                        if line.frame.maxY > available {
                            guard columns == 2, x == margin else { break }
                            x += column + 20
                            line.frame.origin = CGPoint(x: x, y: top)
                            guard line.frame.maxY <= available else { break }
                        }
                        lines.append(line)
                        y = line.frame.maxY + max(3, CGFloat(size) / 3)
                    }
                    guard lines.count == rows.count else { continue }
                    return UIGraphicsPDFRenderer(bounds: page).pdfData { context in
                        context.beginPage()
                        for line in [title, game, published] { line.draw() }
                        context.cgContext.setFillColor(UIColor(white: 0.75, alpha: 1).cgColor)
                        for line in lines {
                            context.fill(
                                CGRect(x: line.frame.minX, y: line.frame.minY - 2, width: column, height: 0.5))
                            line.draw()
                        }
                    }
                }
            }
            // A partial sheet can put the wrong skater on the ice.
            throw DeviceFailure.unavailable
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
