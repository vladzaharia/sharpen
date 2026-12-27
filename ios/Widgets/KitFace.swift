#if STRIDE
    import SwiftUI
    import WidgetKit

    /// What goes in the bag: the jersey, the duty, and when to leave.
    struct KitFace: View {
        let entry: NextGameEntry
        let game: GlanceGame
        let layout: FaceLayout

        private var state: GameActivity.Trip { game.state }
        private var unit: CGFloat { layout.unit }
        private var wide: Bool { layout.form == .wide || layout.form == .tall }

        var body: some View {
            GlanceFace(glance: glance, layout: layout, fill: fill) {
                if !facts.isEmpty {
                    // Long duty names give up the larger text, then the names themselves.
                    ViewThatFits(in: .horizontal) {
                        row(facts, layout.scale)
                        row(facts, FaceScale(unit: unit, type: .large))
                        row(
                            facts.map { $0.sign == .duty ? Fact(sign: .duty, text: WidgetBoard.Kit(game)?.duty ?? $0.text) : $0 },
                            FaceScale(unit: unit, type: .large))
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                clocks(entry.extraSteps.filter { $0.target != .start })
                if wide {
                    if entry.schedule.isEmpty {
                        clocks(Array(GameDay.remaining(state, at: entry.displayDate).dropFirst(3).prefix(3)))
                            .padding(.top, 10 * unit)
                    } else {
                        ScheduleList(entry: entry, games: entry.schedule, layout: layout, first: false)
                            .padding(.top, 2 * unit)
                    }
                }
            }
        }

        /// Every later game takes a row of its room.
        private var fill: CGFloat? {
            layout.form == .tall ? min(296, 196 + 50 * CGFloat(max(0, 3 - entry.schedule.count))) : nil
        }

        private func row(_ facts: [Fact], _ scale: FaceScale) -> some View {
            HStack(spacing: 7 * unit) {
                ForEach(Array(facts.enumerated()), id: \.offset) { index, fact in
                    if index > 0 { Spacer(minLength: 0) }
                    FactView(fact: fact, scale: scale)
                }
            }
        }

        private var duty: Fact? {
            guard game.duties > 0 else { return nil }
            let names = game.dutyNames.flatMap { $0.count == game.duties ? $0.joined(separator: ", ") : nil }
            // Large text leaves no room for two names, so the line counts them instead of cutting one.
            let room = layout.form != .small && layout.form != .medium || layout.scale.text < 1.2 * layout.unit
            guard let names, room || game.duties == 1 || game.jersey == nil else { return WidgetBoard.Kit(game)?.duty.map { Fact(sign: .duty, text: $0) } }
            return Fact(sign: .duty, text: "\(game.duties == 1 ? "Duty" : "Duties"): \(names)")
        }

        private var name: Fact {
            game.opponent.map { Fact(sign: .puck, text: $0) } ?? game.team.map { Fact(sign: .people, text: $0) }
                ?? Fact(sign: state.practice ? .cone : .puck, text: state.event)
        }

        private var start: Fact { Fact(sign: .clock, text: state.time(state.start)) }

        private var facts: [Fact] {
            // Without a sweater the field above already names the game and its time.
            let jersey = HockeyJersey(game.jersey)
            if jersey?.tone == nil { return jersey == nil ? [] : [duty].compactMap { $0 } }
            return [duty ?? name, wide && duty != nil ? name : nil, start].compactMap { $0 }
        }

        private var glance: Glance {
            let jersey = HockeyJersey(game.jersey)
            let day = state.widgetDate(state.start)
            let today = state.sameDay(state.start, entry.displayDate)
            var glance = Glance(paint: .snow, lede: "Jersey", word: Phrase("My kit"))
            if let jersey {
                glance.word = Phrase(jersey.tone == .dark ? "Dark" : jersey.tone == .light ? "Light" : jersey.label)
                // The sweater beside the word already says what it is.
                if jersey.tone != nil, !today { glance.lede = day }
            } else if let duty {
                glance.lede = game.duties == 1 ? "Duty" : "Duties"
                glance.word = Phrase(duty.text.split(separator: ": ").last.map(String.init) ?? duty.text)
            } else {
                glance.lede = day
            }
            glance.sweater = jersey?.tone
            if glance.sweater == nil {
                glance.facts = [
                    today || glance.lede == day ? nil : Fact(sign: .calendar, text: day),
                    Fact(sign: .clock, text: state.time(state.start)), name,
                ].compactMap { $0 }
            }
            // A jersey known only by its name takes the whole field on the medium size.
            if jersey != nil, glance.sweater == nil, layout.form == .medium { glance.facts = [] }
            let note = jersey == nil ? nil : duty
            glance.foot = .fact(note ?? name)
            glance.side = note.map(Glance.Foot.fact) ?? entry.extraSteps.first.map { .clock(clock($0)) }
            let bag = GlanceDoor(title: GameDay.Shortcut.bag.label, url: entry.url(.bag))
            let rink = GlanceDoor(title: GameDay.Shortcut.rink.label, url: entry.url(.rink))
            if layout.form == .medium {
                glance.doors = [entry.kitTarget == .bag ? bag : rink]
            } else {
                let event = GlanceDoor(title: state.practice ? "Open practice" : "Open game", url: entry.url(.game))
                glance.doors = [bag, rink] + (wide ? [event] : [])
            }
            return glance
        }

        private func clock(_ step: GameDay.Step) -> Clock {
            Clock(label: state.widgetTarget(step, at: state.start), value: Phrase(state, step.time, period: false))
        }

        private func clocks(_ steps: [GameDay.Step]) -> some View {
            ClockRow(clocks: steps.map(clock), scale: layout.scale)
        }
    }
#endif
