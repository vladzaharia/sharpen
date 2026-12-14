import ActivityKit
import SwiftUI
import WidgetKit

private typealias State = GameActivity.ContentState

private struct ActivityBody: View {
    let state: State
    let key: String
    let stale: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            if stale {
                Label("Open game", systemImage: "figure.hockey").font(.headline)
            } else {
                #if STRIDE
                    HStack {
                        VStack(alignment: .leading) {
                            Text(state.title).font(.subheadline)
                            Text(timerInterval: state.counter, countsDown: true)
                                .font(.title2.bold()).monospacedDigit()
                        }
                        Spacer()
                        if state.directions {
                            Button(intent: RinkDirections(key: key)) {
                                Label("Directions", systemImage: "arrow.triangle.turn.up.right.diamond")
                                    .font(.subheadline.bold())
                            }.buttonStyle(.bordered)
                        }
                    }
                    HStack(alignment: .top, spacing: 6) {
                        if let pack = state.pack { phase("Pack", at: pack) }
                        if let leave = state.leave { phase("Leave", at: leave) }
                        if let dress = state.arrive { phase("Dress", at: dress) }
                        if let warmup = state.dress { phase("Warm up", at: warmup) }
                    }
                #else
                    if let roll = state.roll {
                        HStack {
                            Text("Roll call").font(.headline)
                            Spacer()
                            Text("As of \(state.time(state.checked))").font(.caption).foregroundStyle(.secondary)
                        }
                        HStack {
                            Text("\(roll.arrived) of \(roll.expected) here").font(.title3.bold())
                            Spacer()
                            Label("Review", systemImage: "chevron.right").font(.subheadline.bold())
                        }
                        HStack {
                            Text(roll.goalies == 1 ? "1 goalie" : "\(roll.goalies) goalies")
                            if let short = roll.short, short > 0 {
                                Spacer()
                                Text("\(short) short").bold()
                            }
                        }.font(.subheadline)
                    }
                #endif
            }
        }.lineLimit(1).minimumScaleFactor(0.75)
    }

    private func phase(_ title: String, at date: Date) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title).font(.caption).foregroundStyle(.secondary)
            Text(state.time(date)).font(.subheadline.bold())
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension GameActivity.ContentState {
    fileprivate var counter: ClosedRange<Date> { min(start, checked)...start }
}

struct HockeyActivities: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: GameActivity.self) { context in
            ActivityBody(state: context.state, key: context.attributes.key, stale: context.isStale)
                .padding().widgetURL(context.state.destination)
        } dynamicIsland: { context in
            let state = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.center) {
                    ActivityBody(state: state, key: context.attributes.key, stale: context.isStale)
                        .padding(.horizontal, 8)
                        .padding(.bottom, 5)
                }
            } compactLeading: {
                Image(systemName: "figure.hockey")
            } compactTrailing: {
                if !context.isStale {
                    #if STRIDE
                        Text(timerInterval: state.counter, countsDown: true)
                            .monospacedDigit().frame(width: 64).minimumScaleFactor(0.7)
                    #else
                        if let roll = state.roll { Text("\(roll.arrived)/\(roll.expected)") }
                    #endif
                }
            } minimal: {
                Image(systemName: "figure.hockey")
            }
            .widgetURL(state.destination)
        }
    }
}

@main
struct HockeyWidgets: WidgetBundle {
    var body: some Widget {
        NextGameWidget()
        HockeyActivities()
        #if STRIDE
            if #available(iOS 18.0, *) {
                SubControl()
                BagControl()
                RinkControl()
            }
        #endif
    }
}
