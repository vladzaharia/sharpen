import EventKit
import EventKitUI
import UIKit

/// Keep all calendar names and accounts in the system chooser.
@MainActor
final class PlanSheets: NSObject, @MainActor EKCalendarChooserDelegate, @MainActor EKEventEditViewDelegate,
    UIAdaptivePresentationControllerDelegate
{
    private enum Choice {
        case selected(Int)
        case calendars([String])
        case saved
    }

    weak var presenter: UIViewController?
    private weak var sheet: UIViewController?
    private var pending: CheckedContinuation<Choice, Error>?

    private func show(_ controller: UIViewController) async throws -> Choice {
        guard let presenter, presenter.viewIfLoaded?.window != nil, presenter.presentedViewController == nil,
            pending == nil
        else { throw DeviceFailure.unavailable }
        return try await withCheckedThrowingContinuation { continuation in
            pending = continuation
            sheet = controller
            // UIAlertController owns its presentation delegate. Its explicit actions resolve
            // the continuation. EventKit sheets can also be swiped away.
            if !(controller is UIAlertController) { controller.presentationController?.delegate = self }
            presenter.present(controller, animated: true)
        }
    }

    private func finish(_ choice: Choice?) {
        guard let pending else { return }
        self.pending = nil
        let resume = {
            if let choice {
                pending.resume(returning: choice)
            } else {
                pending.resume(throwing: DeviceFailure.cancelled)
            }
        }
        if let sheet, sheet.presentingViewController != nil {
            if sheet.isBeingDismissed, let coordinator = sheet.transitionCoordinator {
                coordinator.animate(alongsideTransition: nil) { _ in resume() }
            } else {
                sheet.dismiss(animated: true, completion: resume)
            }
        } else {
            resume()
        }
        sheet = nil
    }

    func cancel() { finish(nil) }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        if presentationController.presentedViewController === sheet { finish(nil) }
    }

    func ask(_ title: String, _ actions: [String], destructive: Int? = nil) async throws -> Int {
        let dialog = UIAlertController(title: title, message: nil, preferredStyle: .alert)
        for (index, label) in actions.enumerated() {
            dialog.addAction(
                UIAlertAction(title: label, style: index == destructive ? .destructive : .default) {
                    [weak self] _ in self?.finish(.selected(index))
                })
        }
        dialog.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in self?.cancel() })
        guard case .selected(let index) = try await show(dialog) else { throw DeviceFailure.cancelled }
        return index
    }

    #if STRIDE
        func saveToHealth(_ facts: [HealthQuestion.Fact]) async throws {
            try await question("Save to Apple Health?", facts: facts, action: "Save workout")
        }

        /// The settings are the only way back once Health's own page was refused.
        func healthIsOff() async throws {
            try await question("Apple Health is off for \(Product.current.name)", action: "Open Settings")
            if let url = URL(string: UIApplication.openSettingsURLString) {
                await UIApplication.shared.open(url)
            }
        }

        private func question(_ heading: String, facts: [HealthQuestion.Fact] = [], action: String) async throws {
            _ = try await show(
                HealthQuestion(heading, facts: facts, action: action) { [weak self] agreed in
                    self?.finish(agreed ? .selected(0) : nil)
                })
        }
    #endif

    func saveOnce(_ plan: PhonePlan) async throws {
        let store = EKEventStore()
        let event = EKEvent(eventStore: store)
        plan.populate(event, detailed: true)
        let editor = EKEventEditViewController()
        editor.eventStore = store
        editor.event = event
        editor.editViewDelegate = self
        _ = try await show(editor)
    }

    func eventEditViewController(
        _ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction
    ) {
        finish(action == .saved ? .saved : nil)
    }

    private func store() async throws -> EKEventStore {
        let store = EKEventStore()
        if EKEventStore.authorizationStatus(for: .event) != .fullAccess {
            guard try await store.requestFullAccessToEvents() else { throw DeviceFailure.denied }
        }
        return store
    }

    func destination(previous: CalendarDestination?, schedule: PhoneSchedule) async throws -> CalendarDestination {
        let store = try await store()
        let source = store.sources.first { $0.sourceType == .local } ?? store.defaultCalendarForNewEvents?.source
        var create = false
        if let source {
            create = try await ask("Hockey calendar", ["Choose calendar", "Create in \(source.title)"]) == 1
        }
        let chosen =
            create
            ? nil
            : try await select(from: store, previous: [previous?.calendarID].compactMap { $0 }, many: false).first
        let detailed =
            try await ask("What will others see on this calendar?", ["Hockey and time", "Title, rink and time"])
            == 1
        let calendarID: String
        if let chosen {
            calendarID = chosen
        } else if let source, create {
            let calendar = EKCalendar(for: .event, eventStore: store)
            calendar.title = "Hockey"
            calendar.source = source
            try store.saveCalendar(calendar, commit: true)
            calendarID = calendar.calendarIdentifier
        } else {
            throw DeviceFailure.cancelled
        }
        return try await HockeyCalendar.shared.select(
            calendarID: calendarID, detailed: detailed, previous: previous, schedule: schedule)
    }

    func conflictCalendars(previous: [String]) async throws -> [String] {
        try await select(from: store(), previous: previous, many: true)
    }

    private func select(from store: EKEventStore, previous: [String], many: Bool) async throws -> [String] {
        let chooser = EKCalendarChooser(
            selectionStyle: many ? .multiple : .single,
            displayStyle: many ? .allCalendars : .writableCalendarsOnly, eventStore: store)
        chooser.title = many ? "Check for conflicts" : "Hockey calendar"
        chooser.showsDoneButton = true
        chooser.showsCancelButton = true
        chooser.delegate = self
        chooser.selectedCalendars = Set(previous.compactMap { store.calendar(withIdentifier: $0) })
        guard case .calendars(let ids) = try await show(UINavigationController(rootViewController: chooser)),
            !ids.isEmpty
        else { throw DeviceFailure.cancelled }
        return ids
    }

    func calendarChooserDidFinish(_ calendarChooser: EKCalendarChooser) {
        finish(.calendars(calendarChooser.selectedCalendars.map(\.calendarIdentifier)))
    }

    func calendarChooserDidCancel(_ calendarChooser: EKCalendarChooser) { cancel() }
}
