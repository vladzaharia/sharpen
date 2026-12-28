import SwiftUI

extension WatchOffer.Interval {
    /// The target names a set that is not one of the usual kind.
    var special: String? { ["Warm-up", "Drop"].first { target.contains(" · \($0) · ") } }
    /// The target as it is read: the server writes dots between its facts.
    var shown: String { target.replacingOccurrences(of: " · ", with: ", ") }
}

// One way to write an amount, on the field, in the row and in the plan.
extension WristSet {
    var load: String? {
        grams == 0 ? nil : "\(weight.formatted(.number.precision(.fractionLength(0...2)))) \(unit.rawValue)"
    }
    var amount: String { timed ? "\(value) s" : Wrist.count(value, "rep") }
}

struct SetTarget: View {
    let run: WristRun
    let set: WristSet
    @ObservedObject var coach: Coach
    @State private var editing = false

    private var load: String {
        let weight = set.load ?? "No weight"
        return run.interval.special.map { "\($0), \(set.load ?? "no weight")" } ?? weight
    }

    var body: some View {
        Button { editing = true } label: {
            HStack(spacing: 6 * Wrist.unit) {
                Text(load).wrist(17).lineLimit(1).minimumScaleFactor(0.7)
                Spacer(minLength: 0)
                Image(systemName: "pencil").font(.system(size: 17 * Wrist.unit, weight: .semibold))
            }
            .foregroundStyle(FaceStyle.words)
            .padding(.horizontal, 8 * Wrist.unit)
            .frame(maxWidth: .infinity, minHeight: Wrist.slot, alignment: .leading)
            .contentShape(Rectangle().inset(by: -4 * Wrist.unit))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Edit set, \(run.interval.shown)")
        .sheet(isPresented: $editing) {
            SetEditor(set: set, eachSide: run.card.eachSide == true, last: run.last) { value, grams in
                editing = false
                coach.change { session, now in
                    guard session.run?.plan.id == run.plan.id, session.run?.done == run.done else {
                        throw TrainingProblem.invalid
                    }
                    // A set corrected in a pause is logged at once, and the pause does not count.
                    if session.run?.paused != nil { try session.pause(now) }
                    try session.advance(now, actual: (value, grams))
                }
            }
            .presentationBackground(.black)
        }
    }
}

private struct SetEditor: View {
    let set: WristSet
    let eachSide: Bool
    let last: Bool
    let submit: (Int, Int) -> Void
    @State private var value: Double
    @State private var weight: Double
    @State private var selected = Field.count
    @FocusState private var crown: Bool

    private enum Field { case count, load }

    init(set: WristSet, eachSide: Bool, last: Bool, submit: @escaping (Int, Int) -> Void) {
        self.set = set
        self.eachSide = eachSide
        self.last = last
        self.submit = submit
        _value = State(initialValue: Double(set.value))
        _weight = State(initialValue: set.weight)
    }

    var body: some View {
        ViewThatFits(in: .vertical) {
            fields
            ScrollView { fields }
        }
        // One place takes the crown, and hands it to the number that was touched last.
        .focusable()
        .focused($crown)
        .digitalCrownRotation(turned, from: selected == .count ? 1 : 0, through: selected == .count ? most : heaviest,
                              by: selected == .count ? 1 : notch, sensitivity: .low, isContinuous: false,
                              isHapticFeedbackEnabled: true)
        .digitalCrownAccessory(.hidden)
        .onAppear { crown = true }
    }

    private var most: Double { self.set.timed ? 3600 : 999 }
    private var heaviest: Double { 1_000_000 / self.set.unit.scale }
    private var notch: Double { self.set.unit == .kg ? 0.5 : 1 }
    private var turned: Binding<Double> { selected == .count ? $value : $weight }

    private var fields: some View {
        VStack(spacing: 15 * Wrist.unit) {
            let name = set.timed ? "s" : (value == 1 ? "rep" : "reps")
            counter(.count, name + (eachSide ? "/side" : ""), $value, 1, most, 1)
            counter(.load, set.unit.rawValue, $weight, 0, heaviest, notch)
            Button(last ? "Finish" : "Log set") { submit(Int(value.rounded()), set.load(weight)) }
                .buttonStyle(WristButton())
                .padding(.top, -6 * Wrist.unit)
        }
        .padding(.horizontal, 13 * Wrist.unit)
    }

    private func counter(_ field: Field, _ label: String, _ amount: Binding<Double>,
                         _ low: Double, _ high: Double, _ step: Double) -> some View {
        let current = amount.wrappedValue
        let text = current.formatted(.number.precision(.fractionLength(0...2)))
        let less = { amount.wrappedValue = max(low, current - step) }
        let more = { amount.wrappedValue = min(high, current + step) }
        return HStack(spacing: 8 * Wrist.unit) {
            RoundButton(symbol: "minus", name: "Decrease \(label)") {
                selected = field
                less()
            }
            .disabled(current <= low)
            VStack(spacing: 5 * Wrist.unit) {
                Lettering(text, size: 40 * Wrist.unit, width: 64)
                    .foregroundStyle(selected == field ? FacePaint.workout.color : FaceStyle.words)
                // Large text takes the side to a line of its own.
                ViewThatFits(in: .horizontal) {
                    Text(label).padding(.horizontal, -4 * Wrist.unit)
                    Text(label.replacing("/", with: "\n/"))
                }
                .wrist(13)
                .lineSpacing(-2)
                .multilineTextAlignment(.center)
                .foregroundStyle(Wrist.quiet)
            }
            .frame(maxWidth: .infinity, minHeight: 44 * Wrist.unit)
            .contentShape(Rectangle())
            .onTapGesture { selected = field }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label)
            .accessibilityValue(text)
            .accessibilityAdjustableAction { direction in
                selected = field
                if direction == .increment { more() } else { less() }
            }
            RoundButton(symbol: "plus", name: "Increase \(label)") {
                selected = field
                more()
            }
            .disabled(current >= high)
        }
        // The line stands by the crown, beside the number that it turns.
        .overlay(alignment: .trailing) {
            if selected == field {
                Capsule().fill(FacePaint.workout.color)
                    .frame(width: 4 * Wrist.unit, height: 44 * Wrist.unit)
                    .offset(x: 9 * Wrist.unit)
                    .accessibilityHidden(true)
            }
        }
    }
}
