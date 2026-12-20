package here.sharpen.mobile;

import android.content.Context;
import here.sharpen.mobile.DeviceMessage.Training;
import here.sharpen.mobile.WidgetSurface.Action;
import here.sharpen.mobile.WidgetSurface.Page;

/** Rally has team practice only. No health provider, personal cards or workout actions. */
final class TrainingExtras {
    private TrainingExtras() {}

    static final int WORKOUT_LABEL = 0;

    static DeviceBridge.WorkoutWriter writer(MainActivity activity) { return null; }

    static Action libraryAction(WidgetSurface surface, Training team) { return null; }

    static Page workout(WidgetSurface surface, Context context, WidgetFeed feed) { return null; }
}
