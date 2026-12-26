import SwiftUI

struct NothingSent: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 14 * Wrist.unit) {
            Image("Mark")
                .resizable()
                .scaledToFit()
                .frame(width: 58 * Wrist.unit, height: 58 * Wrist.unit)
                .accessibilityHidden(true)
            Text("Choose a skill, drill or workout on iPhone.")
                .wrist(17, .medium)
                .foregroundStyle(FaceStyle.words)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 10 * Wrist.unit)
        .padding(.top, 12 * Wrist.unit)
    }
}

/// What stands under the field while a plan waits for its start.
struct PlanScreen: View {
    let plan: WristPlan
    @ObservedObject var coach: Coach
    @State private var opened: Int?

    init(plan: WristPlan, coach: Coach) {
        self.plan = plan
        self.coach = coach
        _opened = State(initialValue: plan.kind == .hockey ? 0 : nil)
    }

    static func face(_ plan: WristPlan) -> WristFace {
        let seconds = plan.intervals.reduce(0) { $0 + $1.seconds }
        if plan.kind == .hockey {
            return WristFace(step: plan.id, paint: .accent, lede: Wrist.count(plan.cards.count, "drill"),
                             word: "\(max(1, seconds / 60)) min")
        }
        return WristFace(step: plan.id, paint: .workout, lede: Wrist.count(plan.cards.count, "exercise"),
                         word: Wrist.count(plan.intervals.count, "set"))
    }

    private var start: String {
        guard plan.kind == .hockey else { return "Start workout" }
        return plan.cards.count == 1 ? "Start drill" : "Start session"
    }

    var body: some View {
        Button(start) { coach.change { try $0.start($1) } }
            .buttonStyle(WristButton())
        if plan.cards.count > 1 {
            VStack(spacing: 5 * Wrist.unit) {
                ForEach(plan.cards.indices, id: \.self) { n in
                    WristRow { opened = opened == n ? nil : n } label: {
                        Lettering("\(n + 1)", size: 21 * Wrist.unit, width: 66)
                            .foregroundStyle(plan.kind == .hockey ? Color.team : FacePaint.workout.color)
                        Text(plan.cards[n].title)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityValue(opened == n ? "Expanded" : "Collapsed")
                    if opened == n { overview(n) }
                }
            }
        } else {
            overview(0)
        }
        AlertsRow(coach: coach)
    }

    private func overview(_ n: Int) -> some View {
        let card = plan.cards[n]
        return VStack(alignment: .leading, spacing: 8 * Wrist.unit) {
            if let map = card.map { DrillCues(map: map) }
            WristParagraph(text: card.cue)
            WristParagraph(text: card.setup, quiet: true)
            if card.map == nil {
                ForEach(plan.intervals.filter { $0.card == n }.indices, id: \.self) { i in
                    WristParagraph(text: plan.intervals.filter { $0.card == n }[i].target)
                }
            }
            Steps(card: card)
        }
        .padding(.vertical, 3 * Wrist.unit)
    }
}

struct Steps: View {
    let card: WatchOffer.Card

    var body: some View {
        ForEach(card.steps.indices, id: \.self) { i in
            Rectangle().fill(Wrist.button).frame(height: 1).padding(.horizontal, 8 * Wrist.unit)
            WristParagraph(text: card.steps[i])
        }
    }
}

struct AlertsRow: View {
    @ObservedObject var coach: Coach

    var body: some View {
        WristRow { Task { await coach.toggleAlerts() } } label: {
            Image(systemName: coach.alerts ? "bell.fill" : "bell.slash")
                .frame(width: 21 * Wrist.unit)
            Text(coach.alerts ? "Mute timer alerts" : "Enable timer alerts")
        }
    }
}
