import SwiftUI

/// The crown can move between snapshots without touching the workout timer.
struct DrillCues: View {
    let map: WatchOffer.Card.Map
    @State private var open = false

    var body: some View {
        DrillMap(map: map)
        if let beats = map.beats, beats.count == RinkMoment.allCases.count {
            Button("View 3 cues") { open = true }
                .buttonStyle(WristButton(kind: .second))
                .sheet(isPresented: $open) { DrillSteps(map: map, beats: beats).presentationBackground(.black) }
        }
    }
}

struct DrillSteps: View {
    let map: WatchOffer.Card.Map
    let beats: [String]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12 * Wrist.unit) {
                ForEach(RinkMoment.allCases, id: \.rawValue) { moment in
                    VStack(alignment: .leading, spacing: 7 * Wrist.unit) {
                        DrillMap(map: map, moment: moment).padding(.bottom, 5 * Wrist.unit)
                        Lettering(moment.label, size: 25 * Wrist.unit, width: 66)
                            .foregroundStyle(Color.team)
                            .padding(.horizontal, 8 * Wrist.unit)
                            .accessibilityAddTraits(.isHeader)
                        Text(beats[moment.rawValue])
                            .wrist(15, .medium)
                            .foregroundStyle(FaceStyle.words)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.horizontal, 8 * Wrist.unit)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 13 * Wrist.unit)
            .padding(.bottom, 20 * Wrist.unit)
        }
    }
}
