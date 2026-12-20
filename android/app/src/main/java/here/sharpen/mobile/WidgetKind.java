package here.sharpen.mobile;

import android.content.ComponentName;
import android.content.Context;

/** Separate picker entries keep independent dimensions, team filters and launch actions. */
enum WidgetKind {
    NEXT(GameWidget.class, "widget", R.string.next_game),
    SCHEDULE(GameWidget.Schedule.class, "widgetSchedule", R.string.widget_schedule),
    TRAINING(GameWidget.Training.class, "widgetTraining", R.string.widget_training),
    TEAM(GameWidget.Team.class, BuildConfig.PRODUCT.equals("stride") ? "widgetKit" : "widgetRoll", R.string.widget_team);

    final Class<? extends GameWidget> provider;
    final String action;
    final int label;

    WidgetKind(Class<? extends GameWidget> provider, String action, int label) {
        this.provider = provider;
        this.action = action;
        this.label = label;
    }

    ComponentName component(Context context) {
        return new ComponentName(context, provider);
    }

    static WidgetKind forProvider(Context context, ComponentName provider) {
        for (WidgetKind kind : values()) if (kind.component(context).equals(provider)) return kind;
        return null;
    }

    static WidgetKind forAction(String action) {
        for (WidgetKind kind : values()) if (kind.action.equals(action)) return kind;
        return null;
    }
}
