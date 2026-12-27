import SwiftUI

/// Sessions that are finished on the watch and not yet on the phone.
struct WaitingScreen: View {
    @ObservedObject var coach: Coach
    @Environment(\.accessibilityReduceMotion) private var still

    static func face(_ session: WristSession) -> WristFace {
        let count = session.pending.count
        let kinds = session.waiting
        return WristFace(
            step: "waiting.\(count)", paint: kinds.count > 1 ? .snow : (kinds == [.hockey] ? .accent : .workout),
            lede: "Not on your iPhone yet", word: Wrist.count(count, kinds == [.strength] ? "workout" : "session"))
    }

    var body: some View {
        CueLine(text: "Open Hone+ on iPhone")
        Button { Task { await coach.sync() } } label: {
            HStack(spacing: 7 * Wrist.unit) {
                if coach.syncing {
                    TimelineView(.animation(paused: still)) { context in
                        let turn = context.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.2) / 1.2
                        Image(systemName: "arrow.triangle.2.circlepath").rotationEffect(.degrees(still ? 0 : turn * 360))
                    }
                }
                Text("Sync again")
            }
        }
        .buttonStyle(WristButton())
        .disabled(coach.syncing)
        .accessibilityValue(coach.syncing ? "Busy" : "")
    }
}

enum WristProblem {
    case locked, missing, unsent, unsaved, silent

    var name: String {
        switch self {
        case .locked: "Your watch is locked"
        case .missing: "iPhone not found"
        case .unsent: "Couldn’t sync"
        case .unsaved: "Couldn’t save"
        case .silent: "Notifications are off"
        }
    }

    var remedy: String? {
        switch self {
        case .locked: "Unlock it first."
        case .missing, .unsent: "Open Hone+ on iPhone to sync."
        case .unsaved: nil
        case .silent: "Allow notifications to get timer alerts."
        }
    }
}

struct ProblemScreen: View {
    let problem: WristProblem
    @ObservedObject var coach: Coach

    var body: some View {
        VStack(spacing: 6 * Wrist.unit) {
            VStack(alignment: .leading, spacing: 5 * Wrist.unit) {
                Text(problem.name)
                    .wrist(19, .bold)
                    .accessibilityAddTraits(.isHeader)
                if let remedy = problem.remedy { Text(remedy).wrist(15, .medium) }
            }
            .foregroundStyle(FaceStyle.words)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 8 * Wrist.unit)
            .padding(.bottom, 6 * Wrist.unit)
            if let again = coach.again {
                Button("Try again") {
                    coach.settled()
                    again()
                }
                .buttonStyle(WristButton())
                Button("Cancel", role: .cancel) { coach.settled() }.buttonStyle(WristButton(kind: .second))
            } else {
                Button("OK") { coach.settled() }.buttonStyle(WristButton())
            }
        }
        .padding(.top, 14 * Wrist.unit)
        .onAppear { AccessibilityNotification.ScreenChanged().post() }
    }
}
