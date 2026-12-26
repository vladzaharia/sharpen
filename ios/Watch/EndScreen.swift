import SwiftUI

/// The question before a session ends early.
struct EndQuestion: View {
    let run: WristRun
    @ObservedObject var coach: Coach
    let back: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 7 * Wrist.unit) {
            Text("End session?").wrist(17, .bold)
                .accessibilityAddTraits(.isHeader)
                .padding(.horizontal, 8 * Wrist.unit)
            if run.done > 0 {
                Text("\(Wrist.count(run.done, run.plan.unitName)) done").wrist(15, .medium)
                    .padding(.horizontal, 8 * Wrist.unit)
                Button("Log completed") { coach.change { try $0.finish($1) } }
                    .buttonStyle(WristButton())
            }
            Button("Discard", role: .destructive) { coach.change { session, _ in session.discard() } }
                .buttonStyle(WristButton(kind: .discard))
            Button("Cancel", role: .cancel, action: back)
                .buttonStyle(WristButton(kind: .second))
        }
        .foregroundStyle(FaceStyle.words)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 2 * Wrist.unit)
    }
}

extension WristPlan {
    var unitName: String { kind == .hockey ? "drill" : "set" }
}

/// A session that was logged while this screen was open.
struct Logged: Equatable {
    let id: String
    let epoch: String
    let title: String
    let kind: TrainingRecipe.Kind
    let count: String

    init?(_ run: WristRun?, in session: WristSession) {
        guard let run, let receipt = session.pending.first(where: { $0.id == run.plan.id }) else { return nil }
        id = run.plan.id
        epoch = session.epoch
        title = run.plan.title
        kind = run.plan.kind
        count = Wrist.count(receipt.done, run.plan.unitName)
    }

    var face: WristFace { WristFace(step: "logged.\(id)", paint: .snow, lede: "Logged", word: count) }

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

    var body: some View {
        let arrived = logged.arrived(coach.state)
        CueLine(text: "On your iPhone too")
            .opacity(arrived ? 1 : 0)
            .accessibilityHidden(!arrived)
        Button("Done", action: done).buttonStyle(WristButton(kind: .second))
    }
}
