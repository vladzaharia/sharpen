import SwiftUI

struct SetTarget: View {
    let run: WristRun
    let set: WristSet
    @ObservedObject var coach: Coach
    @State private var editing = false

    var body: some View {
        Button { editing = true } label: {
            HStack(spacing: 3) {
                Text(run.interval.target)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                Image(systemName: "pencil")
            }
            .frame(maxWidth: .infinity, minHeight: 29, alignment: .leading)
            .font(.caption.weight(.semibold))
            .foregroundStyle(Color.team)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Edit set, \(run.interval.target)")
        .sheet(isPresented: $editing) {
            SetEditor(set: set, eachSide: run.card.eachSide == true, last: run.last) { value, grams in
                editing = false
                coach.change { session, now in
                    guard session.run?.plan.id == run.plan.id, session.run?.done == run.done else {
                        throw TrainingProblem.invalid
                    }
                    try session.advance(now, actual: (value, grams))
                }
            }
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
    @FocusState private var selected: Field?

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
        .defaultFocus($selected, .count)
    }

    private var fields: some View {
        VStack(spacing: 4) {
            let name = set.timed ? "sec" : (value == 1 ? "rep" : "reps")
            counter(.count, name + (eachSide ? "/side" : ""), $value, 1, set.timed ? 3600 : 999, 1)
            counter(.load, set.unit.rawValue, $weight, 0, 1_000_000 / set.unit.scale, set.unit == .kg ? 0.5 : 1)
            PrimaryAction(label: last ? "Finish" : "Log set") { submit(Int(value.rounded()), set.load(weight)) }
        }
        .padding(.horizontal, 5)
    }

    private func counter(_ field: Field, _ label: String, _ amount: Binding<Double>,
                         _ low: Double, _ high: Double, _ step: Double) -> some View {
        let current = amount.wrappedValue
        let text = current.formatted(.number.precision(.fractionLength(0...2)))
        return HStack(spacing: 2) {
            Button {
                selected = field
                amount.wrappedValue = max(low, current - step)
            } label: {
                Image(systemName: "minus")
            }
            .disabled(current <= low)
            .opacity(current <= low ? 0.45 : 1)
            .accessibilityLabel("Decrease \(label)")
            VStack(spacing: 0) {
                Text(text).font(.body.bold()).monospacedDigit()
                Text(label).font(.caption2)
            }
            .lineLimit(1)
            .minimumScaleFactor(0.65)
            .foregroundStyle(selected == field ? Color.team : Color.primary)
            .frame(maxWidth: .infinity, minHeight: 39)
            .contentShape(Rectangle())
            .onTapGesture { selected = field }
            .focusable()
            .focused($selected, equals: field)
            .digitalCrownRotation(amount, from: low, through: high, by: step,
                                  sensitivity: .low, isContinuous: false, isHapticFeedbackEnabled: true)
            .accessibilityElement(children: .combine)
            Button {
                selected = field
                amount.wrappedValue = min(high, current + step)
            } label: {
                Image(systemName: "plus")
            }
            .disabled(current >= high)
            .opacity(current >= high ? 0.45 : 1)
            .accessibilityLabel("Increase \(label)")
        }
        .buttonStyle(.bordered)
        .buttonBorderShape(.circle)
    }
}
