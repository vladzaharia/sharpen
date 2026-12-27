import SwiftUI

/// What stands under the field while a session runs, rests or is paused.
struct RunScreen: View {
    let run: WristRun
    @ObservedObject var coach: Coach
    let end: () -> Void

    private var resting: Bool { run.rest > 0 }
    private var hockey: Bool { run.plan.kind == .hockey }
    private var paused: Bool { run.paused != nil }
    private var next: String {
        if resting { return "End rest" }
        return run.last ? "Finish" : (hockey ? "Next drill" : "Log set")
    }
    /// A longer cue is read below the buttons, where it has room.
    private var brief: Bool { hockey && CueLine.fits(run.card.cue, type) }
    @Environment(\.dynamicTypeSize) private var type

    static func title(_ run: WristRun) -> String { run.rest > 0 ? run.plan.title : run.card.title }

    // MARK: The field

    static func face(_ run: WristRun, at now: Int, minutes: Bool) -> WristFace {
        let hockey = run.plan.kind == .hockey
        let paused = run.paused != nil
        let clock = run.clock(now)
        let time = minutes && !paused ? Wrist.minutes(clock) : Wrist.clock(clock)
        var face = WristFace(
            step: "\(run.plan.id).\(run.done).\(run.rest).\(paused)", paint: hockey ? .accent : .workout,
            lede: run.plan.intervals.count == 1 ? "" : "\(run.done + 1) of \(run.plan.intervals.count)", word: time)
        if run.rest > 0 {
            face.paint = .snow
            face.lede = "Rest"
        } else if let set = run.set {
            let sets = run.plan.intervals.filter { $0.card == run.interval.card }.count
            face.lede = sets == 1 ? "" : "Set \(set.ordinal + 1) of \(sets)"
            let both = run.card.eachSide == true
            if both { face.fact = "Each side" }
            if set.timed {
                // Both sides share one clock. Each is counted down by itself.
                let second = both && clock <= set.value
                if second, run.elapsed(now) > 0 {
                    face.fact = "Other side"
                    face.step += ".other"
                }
                let left = both && !second ? clock - set.value : clock
                face.word = minutes && !paused ? seconds(set.value) : seconds(left)
            } else {
                face.word = Wrist.count(set.value, "rep")
            }
        }
        if paused {
            if run.rest == 0 { face.paint = .steel }
            face.lede = "Paused"
        } else if run.duration > 0, clock == 0 {
            face.spent = true
            face.step += ".spent"
            face.lede = "Time’s up"
            face.fact = nil
        }
        return face
    }

    private static func seconds(_ n: Int) -> String { n < 100 ? "\(n) s" : Wrist.clock(n) }

    // MARK: Under it

    var body: some View {
        if resting {
            CueLine(text: "Next: \(run.card.title)").frame(minHeight: Wrist.slot, alignment: .top)
        } else if let set = run.set {
            SetTarget(run: run, set: set, coach: coach)
        } else if !hockey, run.set == nil {
            WristParagraph(text: run.interval.target)
        } else if brief {
            CueLine(text: run.card.cue)
        }
        HStack(spacing: 6 * Wrist.unit) {
            if paused {
                RoundButton(symbol: "xmark", name: "End early", perform: end)
                Button("Resume") { coach.change { try $0.pause($1) } }.buttonStyle(WristButton())
            } else {
                RoundButton(symbol: "pause.fill", name: "Pause") { coach.change { try $0.pause($1) } }
                Button(next) { coach.change { try $0.advance($1) } }.buttonStyle(WristButton())
            }
        }
        VStack(alignment: .leading, spacing: 8 * Wrist.unit) {
            WholeName(name: Self.title(run), plus: !hockey)
            if !brief { WristParagraph(text: run.card.cue) }
            if let map = run.card.map { DrillCues(map: map) }
            if !resting, run.interval.seconds == 0 { elapsed }
        }
        .padding(.vertical, 3 * Wrist.unit)
        if let queued = coach.state.plan {
            VStack(alignment: .leading, spacing: 1) {
                Text("Up next").wrist(13, .medium).foregroundStyle(Wrist.quiet)
                Text(queued.title).wrist(15).foregroundStyle(FaceStyle.words)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 8 * Wrist.unit)
            .padding(.vertical, 4 * Wrist.unit)
            .accessibilityElement(children: .combine)
        }
        AlertsRow(coach: coach)
        Button("End early", action: end).buttonStyle(WristButton(kind: .second))
        Instructions(card: run.card, kind: run.plan.kind)
    }

    /// A set of reps has no end to count down to, so its time only runs along.
    private var elapsed: some View {
        TimelineView(.periodic(from: Date(timeIntervalSince1970: 0), by: 1)) { context in
            let time = run.clock(context.date.trainingSecond)
            WristParagraph(
                text: "Set time \(context.cadence == .minutes && !paused ? Wrist.minutes(time) : Wrist.clock(time))",
                quiet: true
            )
            .monospacedDigit()
        }
    }
}
