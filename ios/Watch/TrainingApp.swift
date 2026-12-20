import SwiftUI

extension Color {
    #if RALLY
        static let team = Color(red: 1, green: 80/255, blue: 100/255)
    #else
        static let team = Color(red: 20/255, green: 214/255, blue: 1)
    #endif
}

@main
struct TrainingApp: App {
    @StateObject private var coach = Coach()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            TrainingScreen(coach: coach)
                .onChange(of: phase, initial: true) { _, current in coach.active(current == .active) }
        }
    }
}

private func timeText(_ seconds: Int) -> String {
    String(format: "%d:%02d", seconds / 60, seconds % 60)
}

struct PrimaryAction: View {
    var label: String
    var perform: () -> Void
    var body: some View {
        Button(action: perform) {
            Text(label).font(.headline).foregroundStyle(.black).lineLimit(1).minimumScaleFactor(0.75)
                .frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .tint(Color.team)
    }
}

struct TrainingScreen: View {
    @ObservedObject var coach: Coach
    @State private var confirm = false
    @State private var preview = 0

    private var page: String {
        if let run = coach.state.run { return "\(run.plan.id).\(run.done).\(run.rest)" }
        return coach.state.plan?.id ?? "none"
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 5) {
                if let run = coach.state.run {
                    playing(run)
                } else if let plan = coach.state.plan, coach.state.canStart {
                    ready(plan)
                } else {
                    inbox
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 7)
        }
        .id(page)
        .onChange(of: coach.state.plan?.id) { _, _ in preview = 0 }
        .confirmationDialog("End session?", isPresented: $confirm) {
            if let done = coach.state.run?.done, done > 0 {
                Button("Log completed") { coach.change { try $0.finish($1) } }
            }
            Button("Discard", role: .destructive) { coach.change { session, _ in session.discard() } }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Training", isPresented: Binding(get: { coach.problem != nil }, set: { if !$0 { coach.problem = nil } })) {
            Button("OK") { coach.problem = nil }
        } message: {
            Text(coach.problem ?? "")
        }
    }

    @ViewBuilder
    private var inbox: some View {
        let count = coach.state.pending.count
        if count > 0 {
            Text(count == 1 ? "Workout complete" : "\(count) workouts complete")
                .font(.headline).foregroundStyle(Color.team)
            Text("Open Hone+ on iPhone to sync.").font(.body)
            Button("Sync again") { coach.publish(force: true) }
        } else {
            Text("Training").font(.title3.bold())
            Text("Choose a skill, drill or workout on iPhone.").foregroundStyle(.secondary)
        }
    }

    @ViewBuilder
    private func ready(_ plan: WristPlan) -> some View {
        let index = min(preview, plan.cards.count - 1)
        let card = plan.cards[index]
        let hockey = plan.kind == .hockey
        let seconds = plan.intervals.reduce(0) { $0 + $1.seconds }
        let sharedSetup = hockey && plan.cards.allSatisfy { $0.setup == card.setup }
        Text(plan.title).font(.headline)
        if hockey {
            Text("\(plan.cards.count) \(plan.cards.count == 1 ? "drill" : "drills") · \(seconds / 60) min")
                .font(.subheadline.bold()).foregroundStyle(Color.team)
            if let first = plan.cards.first {
                Text(sharedSetup ? first.setup : "First · \(first.setup)")
                    .font(.footnote.weight(.semibold))
            }
        } else {
            Text("\(plan.intervals.count) \(plan.intervals.count == 1 ? "set" : "sets")")
                .font(.subheadline.bold()).foregroundStyle(Color.team)
        }
        PrimaryAction(label: hockey ? (plan.cards.count == 1 ? "Start drill" : "Start session") : "Start workout") {
            preview = 0
            coach.change { try $0.start($1) }
        }
        if plan.cards.count > 1 {
            ForEach(plan.cards.indices, id: \.self) { n in
                Button {
                    preview = n
                } label: {
                    Text("\(n + 1). \(plan.cards[n].title)")
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(n == index ? Color.team : Color.white)
                }
                .buttonStyle(.plain)
                .padding(.vertical, 5)
                .accessibilityAddTraits(n == index ? .isSelected : [])
                if index == n {
                    overview(card, intervals: plan.intervals.filter { $0.card == n },
                             showSetup: !hockey || (n > 0 && !sharedSetup))
                }
            }
        } else {
            overview(card, intervals: plan.intervals, showSetup: !hockey)
        }
        alerts
    }

    @ViewBuilder private func overview(_ card: WatchOffer.Card, intervals: [WatchOffer.Interval], showSetup: Bool) -> some View {
        if showSetup { Text(card.setup).font(.footnote.weight(.semibold)).foregroundStyle(Color.team) }
        if let map = card.map {
            DrillCues(map: map, setup: card.setup)
        } else {
            ForEach(intervals.indices, id: \.self) { i in
                Text(intervals[i].target).font(.footnote)
            }
        }
        Text(card.cue).font(.body.weight(.medium))
        instructions(card)
    }

    @ViewBuilder
    private func playing(_ run: WristRun) -> some View {
        let resting = run.rest > 0
        let hockey = run.plan.kind == .hockey
        let target = run.interval.target
        let done = run.last ? "Finish" : (hockey ? "Next drill" : "Log set")
        VStack(alignment: .leading, spacing: 3) {
            if resting {
                Text("Rest").font(.headline)
            } else {
                Text(run.card.title).font(.system(.subheadline, weight: .bold))
            }
            if !resting, run.paused == nil, let set = run.set {
                SetTarget(run: run, set: set, coach: coach)
            } else {
                Text(hockey ? run.card.setup : target)
                    .font(.caption.weight(.medium)).foregroundStyle(Color.team)
            }
        }
        TimelineView(.periodic(from: .now, by: 1)) { context in
            HStack(alignment: .firstTextBaseline) {
                Text(timeText(run.clock(context.date.trainingSecond)))
                    .font(.system(.title, design: .rounded, weight: .bold))
                    .monospacedDigit().minimumScaleFactor(0.7)
                Spacer(minLength: 2)
                Text(run.paused != nil ? "Paused" : "\(run.done + 1) / \(run.plan.intervals.count)")
                    .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            }
            .lineLimit(1)
        }
        if run.paused == nil {
            HStack(spacing: 5) {
                Button {
                    coach.change { try $0.pause($1) }
                } label: {
                    Image(systemName: "pause.fill").font(.body.bold()).frame(width: 22)
                }
                .frame(width: 43)
                .accessibilityLabel("Pause")
                PrimaryAction(label: resting ? "End rest" : done) { coach.change { try $0.advance($1) } }
            }
            .controlSize(.regular)
        } else {
            PrimaryAction(label: "Resume") { coach.change { try $0.pause($1) } }
        }
        if resting { Text("Next · \(run.card.title)").font(.headline) }
        Text(run.card.cue).font(.body.weight(.medium))
        if let map = run.card.map { DrillCues(map: map, setup: run.card.setup) }
        instructions(run.card)
        if let queued = coach.state.plan {
            Text("Up next · \(queued.title)").font(.footnote).foregroundStyle(.secondary)
        }
        alerts
        Button("End early", role: .destructive) { confirm = true }
    }

    private var alerts: some View {
        Button(coach.alerts ? "Mute timer alerts" : "Enable timer alerts") {
            Task { await coach.toggleAlerts() }
        }
        .font(.footnote)
    }

    private func instructions(_ card: WatchOffer.Card) -> some View {
        ForEach(card.steps.indices, id: \.self) { i in
            Divider()
            Text(card.steps[i])
                .font(.footnote)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}
