import UIKit

enum Feel: String, Decodable, CaseIterable { case tick, light, success, time, failure }

@MainActor
final class Haptics {
    private let selection = UISelectionFeedbackGenerator()
    private let light = UIImpactFeedbackGenerator(style: .light)
    private let heavy = UIImpactFeedbackGenerator(style: .heavy)
    private let notice = UINotificationFeedbackGenerator()
    private var last = -TimeInterval.infinity

    // Wakes the Taptic Engine so the next touch is not late. It stays awake only for seconds.
    func prepare() {
        selection.prepare()
        light.prepare()
        heavy.prepare()
        notice.prepare()
    }

    /// At most 20 a second; the rest are dropped.
    func admits(at now: TimeInterval) -> Bool {
        guard now - last >= 0.05 else { return false }
        last = now
        return true
    }

    func play(_ feel: Feel) {
        guard admits(at: ProcessInfo.processInfo.systemUptime) else { return }
        switch feel {
        case .tick: selection.selectionChanged()
        case .light: light.impactOccurred()
        case .success: notice.notificationOccurred(.success)
        case .failure: notice.notificationOccurred(.error)
        case .time:
            heavy.impactOccurred()
            Task { @MainActor [heavy] in
                try? await Task.sleep(for: .milliseconds(200))
                heavy.impactOccurred()
            }
        }
        prepare()
    }
}
