import SwiftUI
import WidgetKit
import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

/// Draws every Home Screen face. Set FACES (TEST_RUNNER_FACES for xcodebuild) to keep the pictures.
@MainActor
final class WidgetFaceTests: XCTestCase {
    private struct Size {
        let name: String
        let family: WidgetFamily
        let size: CGSize
    }

    private let now = PhoneFixture.now
    private let hour: Int64 = 3_600_000
    private let kinds: [HockeyWidgetKind] = [.next, .schedule, .training]
    private var sizes: [Size] {
        var sizes = [
            Size(name: "small", family: .systemSmall, size: CGSize(width: 158, height: 158)),
            Size(name: "medium", family: .systemMedium, size: CGSize(width: 338, height: 158)),
            Size(name: "large", family: .systemLarge, size: CGSize(width: 338, height: 354)),
            Size(name: "wide", family: .systemExtraLarge, size: CGSize(width: 715, height: 338)),
        ]
        if #available(iOS 27, *) {
            sizes.append(
                Size(name: "tall", family: .systemExtraLargePortrait, size: CGSize(width: 338, height: 540)))
        }
        return sizes
    }

    func testEveryKindAndSizeDrawsInEveryMode() throws {
        for kind in kinds {
            let entry = NextGameEntry(at: now.date, kind: kind, card: card())
            for size in sizes {
                let light = try picture(entry, size, scheme: .light, name: "light")
                XCTAssertEqual(light, try picture(entry, size, name: "dark"), "\(kind) \(size.name)")
                try picture(entry, size, mode: .tinted, name: "tinted")
                try picture(entry, size, mode: .bare, name: "standby")
                try picture(entry, size, type: .accessibility3, name: "text")
                try picture(NextGameEntry(at: now.date, preview: true, kind: kind, card: nil), size, name: "sample")
            }
        }
    }

    func testEveryMomentDraws() throws {
        let start = (now + 8 * hour)
        let moments: [(String, Int64)] = [
            ("today", now), ("evening", now - 12 * hour), ("soon", start - 80 * 60_000),
            ("arrived", start - 20 * 60_000), ("playing", start + 20 * 60_000), ("after", start + hour + 20 * 60_000),
        ]
        for (name, at) in moments {
            let entry = NextGameEntry(at: at.date, kind: .next, card: card(at: at))
            for size in sizes { try picture(entry, size, name: name) }
        }
        for kind in kinds {
            var none = PhoneFixture.schedule()
            none.guild = PhoneFixture.guild
            none.plans = []
            none.training = nil
            for size in sizes {
                try picture(NextGameEntry(at: now.date, kind: kind, card: none.glance(at: now)), size, name: "nothing")
                try picture(NextGameEntry(at: now.date, kind: kind, card: nil), size, name: "signed-out")
            }
        }
        var one = schedule()
        one.plans = [one.plans[0]]
        let entry = NextGameEntry(at: now.date, kind: .schedule, card: one.glance(at: now))
        for size in sizes { try picture(entry, size, name: "one") }
    }

    func testPagesOpenWithoutAGame() throws {
        let card = PhoneStore.Card(schedule: schedule(), received: now)
        let entry = NextGameEntry(at: now.date, kind: .schedule, card: self.card())
        let door = try XCTUnwrap(entry.door(.calendar))
        let page = try XCTUnwrap(WidgetLink.destination(for: door, card: card, at: now))
        XCTAssertEqual(page.path, Product.current.publicURL(Product.current.calendar).path)
        XCTAssertEqual(page.query, "guild=\(PhoneFixture.guild)")
        XCTAssertEqual(WidgetLink.destination(for: door, card: nil, at: now), Product.current.home)
        XCTAssertNil(NextGameEntry(at: now.date, kind: .schedule, card: nil).door(.calendar))
    }

    private func schedule() -> PhoneSchedule {
        var schedule = PhoneFixture.schedule()
        schedule.guild = PhoneFixture.guild
        let key = "6de4656a5060451a2fde034b6d39028a"
        var first = PhoneFixture.plan()
        first.teamId = key
        first.team = "North"
        first.opponent = "Bears"
        first.duties = ["Pucks", "Beer"]
        schedule.plans = [first]
        let others: [(PlanKind, String, String?, Int64)] = [
            (.practice, "Practice", nil, 42), (.game, "Owls at Goons", "Goons", 98), (.game, "Owls at Pylons", "Pylons", 146),
            (.game, "Owls at Benders", "Benders", 266),
        ]
        for (index, other) in others.enumerated() {
            let id = "29051ad6-7308-4e54-92af-d4e91e6fe88\(index)"
            var plan = PhoneFixture.plan(
                path: PhoneFixture.path.replacingOccurrences(of: PhoneFixture.game, with: id), kind: other.0, id: id)
            plan.title = other.1
            plan.opponent = other.2
            plan.team = "North"
            plan.teamId = key
            let shift = other.3 * hour - 8 * hour
            plan.start += shift
            plan.end += shift
            plan.dress? += shift
            #if STRIDE
                plan.leave? += shift
                plan.arrive? += shift
                plan.pack? += shift
            #endif
            schedule.plans.append(plan)
        }
        schedule.training = [
            PhoneTraining(
                id: "north-team", teamId: key, team: "North", tier: .plus,
                ice: .init(
                    minutes: 50, people: 3, goalie: true, drills: ["Staggered entry", "Save and recover", "Post to angle"],
                    durations: [18, 16, 16], pace: "Low shots"),
                favorite: .init(drill: 0, title: "Staggered entry", minutes: 8))
        ]
        #if STRIDE
            schedule.training?[0].away = .init(
                title: "Edges and hips", move: "Step-up", reps: "8 reps each side", set: 2, sets: 3,
                done: 4, total: 12, equipment: "Low step", next: "Split squat")
        #endif
        return schedule
    }

    private func card(at time: Int64? = nil) -> GlanceCard? {
        var schedule = schedule()
        if let time {
            schedule.at = time
            schedule.expires = time + 36 * hour
        }
        return schedule.glance(at: time ?? now)
    }

    /// The system recolours a widget on a tinted or clear Home Screen, and takes it away in StandBy. The ground here stands in for it.
    @discardableResult
    private func picture(
        _ entry: NextGameEntry, _ size: Size, mode: FaceMode = .full, scheme: ColorScheme = .dark,
        type: DynamicTypeSize = .large, name: String
    ) throws -> Data {
        let face = WidgetFace(entry: entry, family: size.family, mode: mode)
            .frame(width: size.size.width, height: size.size.height)
            .background {
                switch mode {
                case .full: WidgetBackground(entry: entry, family: size.family)
                case .tinted: Color(red: 0.07, green: 0.16, blue: 0.25)
                case .bare: Color.black
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 24))
            .tint(mode == .tinted ? Color(red: 0.61, green: 0.8, blue: 0.93) : nil)
            .environment(\.colorScheme, scheme)
            .environment(\.dynamicTypeSize, type)
            .environment(\.locale, Locale(identifier: "en_US"))
        let renderer = ImageRenderer(content: face)
        renderer.scale = 2
        let image = try XCTUnwrap(renderer.uiImage, "\(entry.kind) \(size.name) \(name)")
        XCTAssertEqual(image.size, size.size)
        let data = try XCTUnwrap(image.pngData())
        if let folder = ProcessInfo.processInfo.environment["FACES"] {
            let file = "\(Product.current.name)-\(entry.kind.rawValue)-\(size.name)-\(name).png"
            try data.write(to: URL(fileURLWithPath: folder).appendingPathComponent(file))
        }
        return data
    }
}
