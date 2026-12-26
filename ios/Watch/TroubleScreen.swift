import SwiftUI

/// Workouts that are finished on the watch and not yet on the phone.
struct WaitingScreen: View {
    @ObservedObject var coach: Coach

    static func face(_ count: Int) -> WristFace {
        WristFace(step: "waiting.\(count)", paint: .workout, lede: "Not on your iPhone yet",
                  word: Wrist.count(count, "workout"))
    }

    var body: some View {
        CueLine(text: "Open Hone+ on iPhone")
        Button("Sync again") { coach.publish(force: true) }.buttonStyle(WristButton())
    }
}

enum WristProblem {
    case locked, unsent, unsaved, silent

    var name: String {
        switch self {
        case .locked: "Your watch is locked"
        case .unsent: "Couldn’t sync"
        case .unsaved: "Couldn’t save"
        case .silent: "Notifications are off"
        }
    }

    var remedy: String {
        switch self {
        case .locked: "Unlock it and try again."
        case .unsent: "Open the app on iPhone to sync."
        case .unsaved: "Try again."
        case .silent: "Allow notifications to get timer alerts."
        }
    }
}

struct ProblemScreen: View {
    let problem: WristProblem
    let close: () -> Void

    var body: some View {
        VStack(spacing: 6 * Wrist.unit) {
            Text(problem.name)
                .wrist(17, .bold)
                .foregroundStyle(FaceStyle.words)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 8 * Wrist.unit)
                .accessibilityAddTraits(.isHeader)
            WristParagraph(text: problem.remedy)
            Button("OK", action: close).buttonStyle(WristButton()).padding(.top, 4 * Wrist.unit)
        }
        .padding(.top, 10 * Wrist.unit)
        .onAppear { AccessibilityNotification.ScreenChanged().post() }
    }
}
