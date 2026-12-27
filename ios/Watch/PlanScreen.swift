import SwiftUI

struct NothingSent: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 14 * Wrist.unit) {
            Image("Mark")
                .resizable()
                .scaledToFit()
                .frame(width: 58 * Wrist.unit, height: 58 * Wrist.unit)
                // The boot begins inside its picture.
                .padding(.leading, -3 * Wrist.unit)
                .accessibilityHidden(true)
            Text("Choose a skill, drill or workout on iPhone.")
                .wrist(15, .medium)
                .foregroundStyle(FaceStyle.words)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 12 * Wrist.unit)
    }
}

/// What stands under the field while a plan waits for its start.
struct PlanScreen: View {
    let plan: WristPlan
    @ObservedObject var coach: Coach
    let reader: ScrollViewProxy
    @State private var opened: Int?
    @Environment(\.accessibilityReduceMotion) private var still

    static func face(_ plan: WristPlan) -> WristFace {
        let seconds = plan.intervals.reduce(0) { $0 + $1.seconds }
        if plan.kind == .hockey {
            return WristFace(step: plan.id, paint: .accent, lede: Wrist.count(plan.cards.count, "drill"),
                             word: "\(max(1, seconds / 60)) min")
        }
        return WristFace(step: plan.id, paint: .workout, lede: Wrist.count(plan.cards.count, "exercise"),
                         word: Wrist.count(plan.intervals.count, "set"))
    }

    var body: some View {
        Button("Start \(plan.name)") { coach.change { try $0.start($1) } }
            .buttonStyle(WristButton())
            // White beneath the title would make it hard to read.
            .visualEffect { view, place in
                view.opacity(min(1, max(0, place.frame(in: .scrollView).maxY / place.size.height)))
            }
        WholeName(name: plan.title, plus: plan.kind == .strength)
        if plan.cards.count > 1 {
            VStack(spacing: 5 * Wrist.unit) {
                ForEach(plan.cards.indices, id: \.self) { n in
                    WristRow(open: opened == n) {
                        withAnimation(still ? nil : .easeInOut(duration: 0.25)) { opened = opened == n ? nil : n }
                    } label: {
                        Lettering("\(n + 1)", size: 21 * Wrist.unit, width: 66)
                            .foregroundStyle(plan.kind == .hockey ? Color.team : FacePaint.workout.color)
                            .frame(width: WristRowSign.width)
                        WristRowName(name: plan.cards[n].title)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityValue(opened == n ? "Expanded" : "Collapsed")
                    .id("row.\(n)")
                    if opened == n { overview(n) }
                }
            }
            // What was opened is read from its name on.
            .onChange(of: opened) { _, n in
                guard let n else { return }
                withAnimation(still ? nil : .easeInOut(duration: 0.3)) { reader.scrollTo("row.\(n)", anchor: .top) }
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
            if card.map == nil {
                VStack(alignment: .leading, spacing: 2 * Wrist.unit) {
                    ForEach(targets(n), id: \.self) { WristParagraph(text: $0) }
                }
            }
            // The three cues hold this one already.
            if card.map?.beats == nil { WristParagraph(text: card.cue) }
            Instructions(card: card, kind: plan.kind)
        }
        .padding(.vertical, 3 * Wrist.unit)
    }

    /// Like sets in one line: "3 × 8 reps each side, 20 lb".
    private func targets(_ n: Int) -> [String] {
        var groups: [(line: String, count: Int)] = []
        for i in plan.intervals.indices where plan.intervals[i].card == n {
            let line = target(i)
            if groups.last?.line == line { groups[groups.count - 1].count += 1 } else { groups.append((line, 1)) }
        }
        return groups.map { $0.count == 1 ? $0.line : "\($0.count) × \($0.line)" }
    }

    private func target(_ i: Int) -> String {
        let interval = plan.intervals[i]
        guard let set = plan.sets?[i] else { return interval.target }
        let side = plan.cards[interval.card].eachSide == true ? " each side" : ""
        return [interval.special, set.amount + side, set.load].compactMap { $0 }.joined(separator: ", ")
    }
}

/// How it is done, under the same heads as on the phone.
struct Instructions: View {
    let card: WatchOffer.Card
    let kind: TrainingRecipe.Kind

    var body: some View {
        let parts = card.parts
        let heads = parts.count == 3 ? ["Setup", "Read", "Finish"] : ["Setup", "Steps"]
        VStack(alignment: .leading, spacing: 7 * Wrist.unit) {
            ForEach(parts.indices, id: \.self) { n in
                if parts.count > 1 { WristHead(name: heads[n], kind: kind) }
                if n == 0 { WristParagraph(text: card.setup, quiet: true) }
                ForEach(parts[n].indices, id: \.self) { WristParagraph(text: parts[n][$0]) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The name in full, where the place beside the time was too small for it.
struct WholeName: View {
    let name: String
    let plus: Bool

    var body: some View {
        if !WristTitle.fits(name, plus: plus) {
            Text(name)
                .wrist(16, .bold)
                .foregroundStyle(FaceStyle.words)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 8 * Wrist.unit)
        }
    }
}

struct AlertsRow: View {
    @ObservedObject var coach: Coach

    var body: some View {
        WristRow { Task { await coach.toggleAlerts() } } label: {
            Image(systemName: coach.alerts ? "bell.fill" : "bell.slash")
                .frame(width: WristRowSign.width)
            Text("Timer alerts").lineLimit(1).minimumScaleFactor(0.8)
            Spacer(minLength: 0)
            Text(coach.alerts ? "On" : "Off").foregroundStyle(Wrist.quiet)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Timer alerts")
        .accessibilityValue(coach.alerts ? "On" : "Off")
        .accessibilityAddTraits([.isButton, .isToggle])
        .accessibilityAction { Task { await coach.toggleAlerts() } }
    }
}
