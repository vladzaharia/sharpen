import XCTest

extension XCTestCase {
    /// Runs the main loop until something holds, for at most 30 seconds. It awaits nothing: on a busy
    /// machine Swift's shared threads can be held up for a minute, and an awaited wait stands still
    /// with them, past its own limit.
    @MainActor
    func until(_ failure: String, _ holds: () throws -> Bool) throws {
        let end = Date(timeIntervalSinceNow: 30)
        while try !holds() {
            guard Date() < end else { throw NeverHeld(failure: failure) }
            RunLoop.main.run(mode: .default, before: Date(timeIntervalSinceNow: 0.02))
        }
    }
}

private struct NeverHeld: Error { let failure: String }
