import SwiftUI
import WidgetKit

// Pick the configuration up front. Each bundle registers exactly one
// ActivityConfiguration for the current product's GameActivity attributes.
@main
enum HockeyWidgets {
    @MainActor
    static func main() {
        if #available(iOS 18.0, *) {
            AdaptiveWidgets.main()
        } else {
            BaseWidgets.main()
        }
    }
}

private struct BaseWidgets: WidgetBundle {
    var body: some Widget {
        NextGameWidget()
        GameDayActivity()
    }
}

@available(iOS 18.0, *)
private struct AdaptiveWidgets: WidgetBundle {
    var body: some Widget {
        NextGameWidget()
        AdaptiveGameDayActivity()
        #if STRIDE
            SubControl()
            BagControl()
            RinkControl()
        #endif
    }
}
