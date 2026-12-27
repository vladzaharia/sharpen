import SwiftUI

/// The question before a session ends early. Its words stand beside the time.
struct EndQuestion: View {
    let run: WristRun
    @ObservedObject var coach: Coach
    let back: () -> Void

    var body: some View {
        if run.done > 0 {
            Text("\(Wrist.count(run.done, run.plan.unitName)) done").wrist(16, .medium)
                .foregroundStyle(FaceStyle.words)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 8 * Wrist.unit)
                .padding(.vertical, 2 * Wrist.unit)
            Button("Log completed") { coach.change { try $0.finish($1) } }
                .buttonStyle(WristButton())
        }
        Button("Discard", role: .destructive) { coach.change { session, _ in session.discard() } }
            .buttonStyle(WristButton(kind: .discard))
        Button("Cancel", role: .cancel, action: back)
            .buttonStyle(WristButton(kind: .second))
    }
}

extension WristPlan {
    var unitName: String { kind == .hockey ? "drill" : "set" }
    /// One word for the whole, in the button that starts it and the question that ends it.
    var name: String { kind == .strength ? "workout" : (cards.count == 1 ? "drill" : "session") }
}

/// A session that was logged while this screen was open.
struct Logged: Equatable {
    let id: String
    let epoch: String
    let title: String
    let kind: TrainingRecipe.Kind
    let tally: WristFace.Tally

    init?(_ run: WristRun?, in session: WristSession) {
        guard let run, let receipt = session.pending.first(where: { $0.id == run.plan.id }) else { return nil }
        id = run.plan.id
        epoch = session.epoch
        title = run.plan.title
        kind = run.plan.kind
        tally = .init(count: receipt.done, one: run.plan.unitName)
    }

    var face: WristFace {
        WristFace(step: "logged.\(id)", paint: .snow, lede: "Logged", word: Wrist.count(tally.count, tally.one),
                  tally: tally)
    }

    func belongs(to session: WristSession) -> Bool { session.epoch == epoch }

    /// The phone has said that it holds this one.
    func arrived(_ session: WristSession) -> Bool {
        belongs(to: session) && !session.pending.contains { $0.id == id }
    }
}

struct LoggedScreen: View {
    let logged: Logged
    @ObservedObject var coach: Coach
    let done: () -> Void
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let arrived = logged.arrived(coach.state)
        Button("Done", action: done).buttonStyle(WristButton(kind: .second))
        Text("On your iPhone too")
            .wrist(14, .medium)
            .foregroundStyle(Wrist.quiet)
            .opacity(arrived ? 1 : 0)
            .animation(still ? nil : .easeOut(duration: 0.3), value: arrived)
            .accessibilityHidden(!arrived)
    }
}
