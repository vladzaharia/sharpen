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
    /// The session whose end is being asked about.
    @State private var ending: String?
    @Environment(\.accessibilityReduceMotion) private var still

    private enum Page: Equatable {
        case none, waiting(Int), problem, plan(String), run(String), ask, logged(String)

        var field: Bool {
            switch self {
            case .none, .problem, .ask: false
            default: true
            }
        }
    }

    private var plan: WristPlan? { coach.state.canStart ? coach.state.plan : nil }
    /// Gone with everything else when the phone changes to another person.
    private var logged: Logged? { coach.logged.flatMap { $0.belongs(to: coach.state) ? $0 : nil } }
    private var asking: Bool { ending != nil && ending == coach.state.run?.plan.id }
    private var page: Page {
        if coach.problem != nil { return .problem }
        if let run = coach.state.run {
            return asking ? .ask : .run("\(run.plan.id).\(run.done).\(run.rest)")
        }
        if let logged { return .logged(logged.id) }
        if let plan { return .plan(plan.id) }
        return coach.state.pending.isEmpty ? .none : .waiting(coach.state.pending.count)
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { reader in
                ScrollView {
                    VStack(spacing: 6 * Wrist.unit) {
                        // One field for all of them, so that it can move from one to the next.
                        if page.field { field }
                        Group { content(reader) }.padding(.horizontal, 6 * Wrist.unit)
                    }
                    .padding(.horizontal, 7 * Wrist.unit)
                    .padding(.top, (page.field ? -20 : -10) * Wrist.unit)
                    .padding(.bottom, (logged == nil ? 20 : 0) * Wrist.unit)
                    .id(0)
                }
                .scrollBounceBehavior(.basedOnSize)
                .onChange(of: page) { _, _ in reader.scrollTo(0, anchor: .top) }
            }
            .toolbar { ToolbarItem(placement: .topBarLeading) { title } }
        }
    }

    private var title: WristTitle {
        switch page {
        case .ask: return WristTitle(name: "End \(coach.state.run?.plan.name ?? "")?")
        case .problem:
            let held = coach.state.run?.plan ?? coach.state.plan
            return WristTitle(name: held?.title ?? "Hone+", plus: held?.kind != .hockey)
        case .run:
            guard let run = coach.state.run else { return WristTitle(name: "") }
            return WristTitle(name: RunScreen.title(run), plus: run.plan.kind == .strength)
        case .logged: return WristTitle(name: logged?.title ?? "", plus: logged?.kind == .strength)
        case .plan: return WristTitle(name: plan?.title ?? "", plus: plan?.kind == .strength)
        case .waiting: return WristTitle(name: "Hone+", plus: true)
        case .none: return WristTitle(name: "Training")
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
        if let face = logged?.face ?? plan.map(PlanScreen.face) { return face }
        return coach.state.pending.isEmpty ? nil : WaitingScreen.face(coach.state)
    }

    private func ask(_ id: String?) {
        withAnimation(still ? nil : .easeOut(duration: 0.25)) { ending = id }
    }

    @ViewBuilder private func content(_ reader: ScrollViewProxy) -> some View {
        if let problem = coach.problem {
            ProblemScreen(problem: problem, coach: coach)
        } else if let run = coach.state.run {
            if asking {
                EndQuestion(run: run, coach: coach) { ask(nil) }
                    .transition(.asymmetric(insertion: .offset(y: 40 * Wrist.unit).combined(with: .opacity), removal: .identity))
            } else {
                RunScreen(run: run, coach: coach) { ask(run.plan.id) }
                    .transition(.identity)
            }
        } else if let logged {
            LoggedScreen(logged: logged, coach: coach) { coach.dismiss() }
        } else if let plan {
            PlanScreen(plan: plan, coach: coach, reader: reader).id(plan.id)
        } else if !coach.state.pending.isEmpty {
            WaitingScreen(coach: coach)
        } else {
            NothingSent()
        }
    }
}
