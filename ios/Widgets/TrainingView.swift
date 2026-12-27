import SwiftUI
import WidgetKit

/// The plan, the saved drill, the workout or the library, whichever the
/// widget was set to show and the member has.
struct TrainingView: View {
    let entry: NextGameEntry
    let board: TrainingBoard
    let layout: FaceLayout

    #if STRIDE
        private static let plan = "My plan"
    #else
        private static let plan = "Practice"
    #endif

    private var unit: CGFloat { layout.unit }
    private var target: WidgetTarget { board.target(for: entry.focus) }
    private var small: Bool { layout.form == .small }
    /// The tall and wide sizes also name the rest of the member's training.
    private var extra: Bool { layout.form == .tall || layout.form == .wide }
    private var diagram: TrainingDiagram? { TrainingDiagram(board, target: target, date: entry.displayDate) }

    var body: some View {
        let glance = glance
        let shown = picture
        if let shown {
            DrillFace(drill: shown, glance: glance, layout: layout) { low(glance) }
        } else {
            GlanceFace(
                glance: glance, layout: layout, tight: target != resume,
                fill: fill
            ) { low(glance) }
        }
    }

    /// The tall size gives the color the room that no row or picture takes.
    private var fill: CGFloat? {
        guard layout.form == .tall else { return nil }
        if target == resume { return 270 }
        guard target == .plan, diagram?.image == nil || layout.mode == .bare else { return nil }
        return 168 + 38 * CGFloat(max(0, 5 - (board.ice?.drills.count ?? 0)))
    }

    private var resume: WidgetTarget? {
        #if STRIDE
            return .resume
        #else
            return nil
        #endif
    }

    /// A drill is its picture. The widest size also shows where a plan
    /// starts. StandBy is too dark for a sheet of ice.
    private var picture: TrainingDiagram? {
        guard layout.mode != .bare, let diagram, diagram.image != nil else { return nil }
        if target == .favorite || target == .onIce || layout.form == .wide { return diagram }
        return nil
    }

    // MARK: The words

    private var glance: Glance {
        var glance = Glance(paint: .accent, lede: "On the ice", word: Phrase("Drills"))
        switch target {
        #if STRIDE
            case .resume:
                if let workout = board.away {
                    glance = Glance(paint: .workout, lede: workout.progress, word: Phrase(workout.reps))
                    var move = workout.move
                    if let dose = workout.dose {
                        // "8 reps each side" keeps its number, and says the rest beside the move.
                        let words = dose.qualifier.split(separator: " ", maxSplits: 1)
                        glance.word = Phrase("\(dose.value) \(words[0])")
                        glance.word.spoken = workout.reps
                        if words.count == 2 { move += ", \(words[1])" }
                    }
                    glance.facts = [
                        Fact(sign: .plus, text: move), stamp, workout.equipment.map { Fact(sign: .bag, text: $0) },
                        Fact(sign: .duty, text: workout.title),
                    ].compactMap { $0 }
                    glance.foot = .fact(Fact(sign: .plus, text: workout.move))
                }
            case .workouts:
                glance = Glance(paint: .workout, lede: "Hone+", word: Phrase("Workouts"))
                glance.facts = [Fact(sign: .people, text: board.team)]
                glance.foot = .fact(glance.facts[0])
        #endif
        case .plan:
            if let ice = board.ice {
                glance = Glance(paint: .accent, lede: Self.plan, word: Phrase("\(ice.minutes) min"))
                glance.facts = [
                    ice.skaters > 0 ? Fact(sign: .people, text: ice.skaters == 1 ? "1 skater" : "\(ice.skaters) skaters") : nil,
                    ice.goalie ? Fact(sign: .goalie, text: "1 goalie") : nil,
                    ice.pace.map { Fact(sign: .puck, text: $0) },
                    ice.drills.first.map { Fact(sign: .cone, text: $0) },
                    tier,
                ].compactMap { $0 }
                glance.foot = .slats(slats(ice))
                glance.side = glance.foot
            }
        case .favorite:
            if let drill = board.favorite {
                glance.lede = drill.title
                glance.word = Phrase("\(drill.minutes) min")
                glance.foot = .fact(Fact(sign: .cone, text: "Favorite drill"))
                glance.facts = [Fact(sign: .cone, text: "Favorite drill")]
            }
        default:
            if let lesson = diagram?.lesson {
                glance.lede = lesson.title
                glance.word = Phrase("\(lesson.minutes) min")
                glance.facts = [Fact(sign: .people, text: lesson.people), Fact(sign: .cone, text: lesson.skill)]
                glance.foot = .fact(glance.facts[0])
            }
        }
        glance.doors = doors
        return glance
    }

    private var tier: Fact? { board.tier == .plus ? Fact(sign: .plus, text: board.team) : nil }
    #if STRIDE
        private var stamp: Fact {
            Fact(sign: .clock, text: "As of \(board.checked.formatted(.dateTime.hour().minute()))")
        }
    #endif

    /// Each drill by its minutes, and unlit what the drills leave of the plan.
    private func slats(_ ice: TrainingBoard.Ice) -> [Slats.Slat] {
        guard let minutes = ice.durations else {
            return ice.drills.map { _ in Slats.Slat(lit: true) }
        }
        let rest = ice.minutes - minutes.reduce(0, +)
        // The side column starts with the drill in its picture.
        let first = layout.form == .wide && picture != nil
        return minutes.enumerated().map { Slats.Slat(share: CGFloat($0.element), lit: !first || $0.offset == 0) }
            + (rest > 0 ? [Slats.Slat(share: CGFloat(rest))] : [])
    }

    // MARK: The ways on

    private var doors: [GlanceDoor] {
        let medium = layout.form == .medium
        func open(_ task: WidgetTarget) -> GlanceDoor { GlanceDoor(title: label(task), url: entry.url(task)) }
        switch target {
        case .plan: return medium ? [open(.plan)] : [open(.plan), open(board.favorite != nil ? .favorite : .onIce)]
        case .favorite: return [open(.favorite), open(.onIce)]
        #if STRIDE
            case .resume:
                let other: WidgetTarget = board.ice != nil ? .plan : board.favorite != nil ? .favorite : .onIce
                return medium ? [open(.resume)] : [open(.resume), open(other)]
            case .workouts: return [open(.workouts), open(board.ice != nil ? .plan : .onIce)]
        #endif
        default: return [open(.onIce)]
        }
    }

    private func label(_ task: WidgetTarget) -> String {
        switch task {
        #if STRIDE
            case .resume: "Resume"
            case .workouts: "Choose workout"
        #endif
        case .plan: target == task ? "Open plan" : Self.plan
        case .favorite: target == task ? "Open drill" : "Favorite drill"
        default: "Drill library"
        }
    }

    // MARK: The larger sizes

    @ViewBuilder private func low(_ glance: Glance) -> some View {
        // One drill already has its name under the picture.
        if picture != nil, layout.form == .wide, target != .onIce {
            HStack(alignment: .firstTextBaseline) {
                Lettering(heading, size: 25 * layout.scale.text, weight: 850, width: 72)
                Spacer(minLength: 8)
                if target == .plan {
                    Lettering(glance.word.spoken, size: 25 * layout.scale.text, weight: 850, width: 72).layoutPriority(1)
                }
            }
            .padding(.top, 4 * unit).padding(.bottom, 6 * unit)
        }
        switch target {
        case .plan:
            if let ice = board.ice {
                Slats(slats: slats(ice), color: glance.paint.bright, mode: layout.mode, unit: unit)
                    .frame(height: (layout.form == .wide ? 26 : 13) * unit)
                if layout.form == .tall { preview }
                FaceRows(rows: ice.drills.enumerated().map { index, drill in
                    FaceRow(title: drill, value: ice.durations.map { "\($0[index]) min" })
                } + (extra ? others : []), layout: layout)
            }
        #if STRIDE
            case .resume:
                if let workout = board.away {
                    Slats(slats: Slats.count(workout.done, of: workout.total), color: glance.paint.bright, mode: layout.mode, unit: unit)
                        .frame(height: 22 * unit)
                    ClockRow(clocks: [
                        Clock(label: "Sets done", value: Phrase("\(workout.done) of \(workout.total)")),
                        workout.next.map { Clock(label: "Up next", value: Phrase($0)) },
                    ].compactMap { $0 }, scale: layout.scale)
                    if extra { FaceRows(rows: others, layout: layout) }
                }
        #endif
        default:
            if let item = diagram?.lesson {
                // The widest size says who it takes under the picture.
                FaceRows(rows: [
                    layout.form == .wide ? nil : FaceRow(title: item.people), FaceRow(title: item.skill), FaceRow(title: item.gear),
                ].compactMap { $0 } + (extra ? others : []), layout: layout)
            } else {
                FaceRows(rows: others, layout: layout)
            }
        }
    }

    private var heading: String {
        switch target {
        case .plan: Self.plan
        case .favorite: "Favorite drill"
        default: "Drill library"
        }
    }

    @ViewBuilder private var preview: some View {
        if layout.mode != .bare, let diagram, diagram.image != nil {
            DrillPicture(drill: diagram, tinted: layout.mode == .tinted)
                .frame(height: 180 * unit)
                .clipShape(RoundedRectangle(cornerRadius: 12 * unit, style: .continuous))
        }
    }

    /// What else the member has, each with its own way in. A button above is not listed again.
    private var others: [FaceRow] {
        var rows = [FaceRow]()
        let shown = Set(doors.map(\.title))
        if let plan = board.ice, target != .plan, !shown.contains(label(.plan)) {
            rows.append(FaceRow(title: Self.plan, value: "\(plan.minutes) min", url: entry.url(.plan), door: true))
        }
        if let drill = board.favorite, target != .favorite, !shown.contains(label(.favorite)) {
            rows.append(FaceRow(title: drill.title, value: "\(drill.minutes) min", url: entry.url(.favorite), door: true))
        }
        #if STRIDE
            if target != .resume, target != .workouts, board.tier == .plus {
                if let workout = board.away {
                    rows.append(FaceRow(title: workout.title, value: workout.progress, url: entry.url(.resume), door: true))
                } else {
                    rows.append(FaceRow(title: "Workouts", url: entry.url(.workouts), door: true))
                }
            }
        #endif
        if target != .onIce, !shown.contains(label(.onIce)) {
            rows.append(FaceRow(title: "Drill library", url: entry.url(.onIce), door: true))
        }
        return rows
    }
}
