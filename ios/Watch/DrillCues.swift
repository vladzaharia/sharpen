import SwiftUI

/// The crown can move between snapshots without touching the workout timer.
struct DrillCues: View {
    let map: WatchOffer.Card.Map
    let setup: String
    @State private var open = false

    var body: some View {
        if let beats = map.beats, beats.count == RinkMoment.allCases.count {
            Button { open = true } label: {
                VStack(spacing: 4) {
                    DrillMap(map: map)
                    HStack {
                        Text("View 3 cues")
                        Spacer()
                        Image(systemName: "chevron.right")
                    }
                    .foregroundStyle(Color.team)
                    .font(.footnote.weight(.semibold))
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("View setup, read and finish")
            .sheet(isPresented: $open) {
                DrillSteps(map: map, setup: setup, beats: beats)
            }
        } else {
            DrillMap(map: map)
        }
    }
}

struct DrillSteps: View {
    let map: WatchOffer.Card.Map
    let setup: String
    let beats: [String]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(RinkMoment.allCases, id: \.rawValue) { moment in
                    if moment != .setup { Divider() }
                    Text(moment.label)
                        .font(.headline)
                        .accessibilityAddTraits(.isHeader)
                    Text(setup).font(.caption.weight(.semibold)).foregroundStyle(Color.team)
                    DrillMap(map: map, moment: moment)
                    Text(beats[moment.rawValue])
                        .font(.footnote)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(.horizontal, 7)
        }
    }
}
