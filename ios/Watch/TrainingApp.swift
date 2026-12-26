import SwiftUI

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

struct TrainingScreen: View {
    @ObservedObject var coach: Coach
    @State private var asking = false
    @State private var logged: Logged?

    private enum Page: Equatable {
        case none, waiting, plan(String), run(String), ask, logged(String)
    }

    private var plan: WristPlan? { coach.state.canStart ? coach.state.plan : nil }
    private var page: Page {
        if let run = coach.state.run {
            return asking ? .ask : .run("\(run.plan.id).\(run.done).\(run.rest)")
        }
        if let logged { return .logged(logged.id) }
        if let plan { return .plan(plan.id) }
        return coach.state.pending.isEmpty ? .none : .waiting
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { reader in
                ScrollView {
                    VStack(spacing: 6 * Wrist.unit) {
                        // One field for all of them, so that it can move from one to the next.
                        if page != .ask, page != .none, page != .waiting { field }
                        Group { content }.padding(.horizontal, 6 * Wrist.unit)
                    }
                    .padding(.horizontal, 7 * Wrist.unit)
                    .padding(.top, -10 * Wrist.unit)
                    .padding(.bottom, 20 * Wrist.unit)
                    .id(0)
                }
                .onChange(of: page) { _, _ in reader.scrollTo(0, anchor: .top) }
            }
            .toolbar { ToolbarItem(placement: .topBarLeading) { title } }
        }
        .onChange(of: coach.state.run) { old, new in
            guard new?.plan.id != old?.plan.id else { return }
            asking = false
            logged = new == nil ? Logged(old, in: coach.state) : nil
        }
        .alert("Training", isPresented: Binding(get: { coach.problem != nil }, set: { if !$0 { coach.problem = nil } })) {
            Button("OK") { coach.problem = nil }
        } message: {
            Text(coach.problem ?? "")
        }
    }

    private var title: WristTitle {
        switch page {
        case .ask: return WristTitle(name: "")
        case .run:
            guard let run = coach.state.run else { return WristTitle(name: "") }
            return WristTitle(name: run.rest > 0 ? run.plan.title : run.card.title, plus: run.plan.kind == .strength)
        case .logged: return WristTitle(name: logged?.title ?? "", plus: logged?.kind == .strength)
        case .plan: return WristTitle(name: plan?.title ?? "", plus: plan?.kind == .strength)
        case .none, .waiting: return WristTitle(name: "Training")
        }
    }

    private var field: some View {
        let counts = coach.state.run?.paused == nil && (coach.state.run?.duration ?? 0) > 0
        return TimelineView(.periodic(from: Date(timeIntervalSince1970: 0), by: counts ? 1 : 3600)) { context in
            if let face = face(context.date.trainingSecond, minutes: context.cadence == .minutes) {
                ClimbingField(face: face)
            }
        }
    }

    private func face(_ now: Int, minutes: Bool) -> WristFace? {
        if let run = coach.state.run { return RunScreen.face(run, at: now, minutes: minutes) }
        return logged?.face ?? plan.map(PlanScreen.face)
    }

    @ViewBuilder private var content: some View {
        if let run = coach.state.run {
            if asking {
                EndQuestion(run: run, coach: coach) { asking = false }
            } else {
                RunScreen(run: run, coach: coach) { asking = true }
            }
        } else if let logged {
            LoggedScreen(logged: logged, coach: coach) { self.logged = nil }
        } else if let plan {
            PlanScreen(plan: plan, coach: coach).id(plan.id)
        } else if !coach.state.pending.isEmpty {
            let count = coach.state.pending.count
            WristParagraph(text: count == 1 ? "Workout complete" : "\(count) workouts complete")
            WristParagraph(text: "Open Hone+ on iPhone to sync.")
            Button("Sync again") { coach.publish(force: true) }.buttonStyle(WristButton())
        } else {
            NothingSent()
        }
    }
}
