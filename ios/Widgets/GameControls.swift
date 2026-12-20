import AppIntents
import SwiftUI
import WidgetKit

@available(iOS 18.0, *)
struct NextGameControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "OpenNextGame") {
            ControlWidgetButton(action: OpenHockeyTask(.next)) {
                #if STRIDE
                    Label("Next game", systemImage: "figure.hockey")
                #else
                    Label("Next game", systemImage: "flag.fill")
                #endif
            }
        }
        .displayName("Next game")
    }
}

@available(iOS 18.0, *)
struct TrainingControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "OpenTraining") {
            ControlWidgetButton(action: OpenHockeyTask(.training)) {
                Label(HockeyWidgetKind.training.title, systemImage: HockeyWidgetKind.training.symbol)
            }
        }
        .displayName(ChooseTraining.title)
    }
}

#if STRIDE
    @available(iOS 18.0, *)
    private struct SubTime: ControlValueProvider {
        var previewValue: Date? { nil }
        func currentValue() async throws -> Date? {
            let now = Date()
            guard let until = GlanceStore.read(at: now)?.subAvailableUntil, until > now else { return nil }
            return until
        }
    }

    @available(iOS 18.0, *)
    struct SubControl: ControlWidget {
        var body: some ControlWidgetConfiguration {
            StaticControlConfiguration(kind: "SubAvailability", provider: SubTime()) { until in
                ControlWidgetButton(action: OpenHockeyTask(.subs)) {
                    if let until {
                        Label(
                            "Sub until \(until.formatted(date: .abbreviated, time: .shortened))",
                            systemImage: "person.badge.plus")
                    } else {
                        Label("Sub availability", systemImage: "person.badge.plus")
                    }
                }
            }
            .displayName("Sub availability")
        }
    }

    @available(iOS 18.0, *)
    struct BagControl: ControlWidget {
        var body: some ControlWidgetConfiguration {
            StaticControlConfiguration(kind: "PackBag") {
                ControlWidgetButton(action: OpenHockeyTask(.bag)) {
                    Label("Pack my bag", systemImage: "bag")
                }
            }
            .displayName("Pack my bag")
        }
    }

    @available(iOS 18.0, *)
    struct RinkControl: ControlWidget {
        var body: some ControlWidgetConfiguration {
            StaticControlConfiguration(kind: "AtRink") {
                ControlWidgetButton(action: OpenHockeyTask(.rink)) {
                    Label("At the rink", systemImage: "mappin.and.ellipse")
                }
            }
            .displayName("At the rink")
        }
    }
#else
    @available(iOS 18.0, *)
    struct RollCallControl: ControlWidget {
        var body: some ControlWidgetConfiguration {
            StaticControlConfiguration(kind: "OpenRollCall") {
                ControlWidgetButton(action: OpenHockeyTask(.roll)) {
                    Label("Roll call", systemImage: "person.3.fill")
                }
            }
            .displayName("Roll call")
        }
    }
#endif
