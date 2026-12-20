import Foundation

/// A single clock for a Lock Screen accessory. Keep this projection free of
/// club, venue, equipment and training data, including in VoiceOver.
struct LockDeadline: Equatable {
    let title: String
    let compact: String
    let time: Date
    let detail: String?
    let inline: String

    init?(_ game: GlanceGame, at date: Date, kind: HockeyWidgetKind) {
        let state = game.state
        #if RALLY
            if let day = TeamDay(state, at: date) {
                // The captain can put Next game and Roll call beside each other.
                // Keep a shortage visible on both until its observation expires.
                if kind == .roll {
                    guard date < state.countdown, day.phase == .replies else { return nil }
                } else {
                    guard kind == .next else { return nil }
                    if case .shortage = day.tally { return nil }
                }
                let tip: String?
                if state.rinkChanged == true {
                    tip = "Rink changed"
                } else if day.rollAlert != nil || (day.counts?.goalies == 0 && !state.practice) {
                    tip = "Check goalie"
                } else {
                    tip = nil
                }
                if day.phase == .replies && (kind == .roll || date >= state.countdown) {
                    self.init(
                        state, at: date, time: state.rollCall, title: "Roll call opens", compact: "Roll call",
                        next: tip ?? "\(state.title) \(state.widgetTime(state.start, relativeTo: state.rollCall))")
                } else if date < state.start && day.phase != .after {
                    self.init(
                        state, at: date, time: state.start, title: state.title, compact: state.title,
                        next: tip ?? (day.phase == .roll ? "Check arrivals" : nil))
                } else if day.phase == .bench && date < state.end {
                    self.init(state, at: date, time: state.end, title: "Scheduled end", compact: "End", next: tip)
                } else {
                    return nil
                }
                return
            }
        #endif
        guard kind == .next, case .time(let step) = WidgetBoard(game, at: date, accessory: true).focus else {
            return nil
        }
        let supporting: String?
        if state.rinkChanged == true {
            supporting = "Rink changed"
        } else if date >= state.countdown,
            let following = GameDay.remaining(state, at: date).first(where: { $0.time > step.time })
        {
            let label = following.target.label(practice: state.practice, short: true)
            supporting = "\(label) \(state.widgetTime(following.time, relativeTo: step.time))"
        } else {
            supporting = nil
        }
        self.init(
            state, at: date, time: step.time,
            title: state.sameDay(step.time, date) ? state.widgetTarget(step, at: date) : step.target.label(practice: state.practice),
            compact: step.target == .end ? "End" : step.target.label(practice: state.practice, short: true),
            next: supporting)
    }

    private init(
        _ state: GameActivity.Trip, at date: Date, time: Date, title: String, compact: String, next: String?
    ) {
        self.time = time
        let sameDay = state.sameDay(time, date)
        var day = Date.FormatStyle().month(.abbreviated).day()
        day.timeZone = state.timeZone
        self.compact = sameDay ? compact : time.formatted(day)
        self.title = sameDay || next == nil ? title : "\(title) · \(time.formatted(day))"
        detail = next ?? (sameDay ? nil : state.widgetDate(time))
        inline = sameDay ? "\(title) \(state.time(time))" : "\(compact) \(time.formatted(day)) · \(state.time(time))"
    }
}
