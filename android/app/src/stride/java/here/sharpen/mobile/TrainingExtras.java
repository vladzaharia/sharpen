package here.sharpen.mobile;

import android.content.Context;
import android.text.format.DateFormat;
import here.sharpen.mobile.DeviceMessage.Away;
import here.sharpen.mobile.DeviceMessage.Training;
import here.sharpen.mobile.WidgetSurface.Action;
import here.sharpen.mobile.WidgetSurface.Figure;
import here.sharpen.mobile.WidgetSurface.Page;
import here.sharpen.mobile.WidgetSurface.Row;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Player-only actions are compiled into Stride. */
final class TrainingExtras {
    private TrainingExtras() {}

    static final int WORKOUT_LABEL = R.string.widget_workout;

    static DeviceBridge.WorkoutWriter writer(MainActivity activity) {
        return new WorkoutHealth(activity);
    }

    static Action libraryAction(WidgetSurface surface, Training team) {
        return team != null && team.plus() ? surface.trainingAction(R.string.widget_away, WidgetLink.AWAY)
                : surface.trainingAction(R.string.widget_sessions, WidgetLink.SESSIONS);
    }

    static Page workout(WidgetSurface surface, Context context, WidgetFeed feed) {
        Training team = feed.training();
        if (team == null || !team.plus()) return null;
        boolean workout = feed.mode() == TrainingMode.WORKOUT;
        if (!workout && (feed.mode() != TrainingMode.NEXT || team.away() == null)) return null;
        Action library = surface.trainingAction(R.string.widget_ice, WidgetLink.ON_ICE);
        if (team.away() == null) {
            return new Page(new Figure("", context.getString(R.string.widget_away)),
                    List.of(new Row(R.drawable.widget_sign_team, team.team())), List.of(),
                    surface.trainingAction(R.string.widget_away, WidgetLink.AWAY), library);
        }
        Away away = team.away();
        boolean use24 = DateFormat.is24HourFormat(context);
        String observed = DateTimeFormatter.ofPattern(use24 ? "EEE H:mm" : "EEE h:mm a", Locale.getDefault())
                .withZone(ZoneId.systemDefault()).format(Instant.ofEpochMilli(feed.checked()));
        Figure sets = new Figure(context.getString(R.string.widget_set, away.set(), away.sets()), away.reps(), 0, away.done(), away.total());
        List<Row> rows = new ArrayList<>();
        if (!away.equipment().isEmpty()) rows.add(new Row(context.getString(R.string.widget_equipment), away.equipment(), "", null));
        if (!away.next().isEmpty()) rows.add(new Row(context.getString(R.string.widget_up_next), away.next(), "", null));
        String progress = context.getResources().getQuantityString(R.plurals.widget_progress, away.total(), away.done(), away.total());
        return new Page(sets, WidgetSurface.some(new Row(R.drawable.widget_sign_duty, away.title()),
                new Row(R.drawable.widget_hone_plus, away.move()), new Row(R.drawable.widget_sign_list, progress),
                new Row(R.drawable.widget_sign_clock, context.getString(R.string.roll_as_of, observed)),
                new Row(R.drawable.widget_sign_team, team.team())), rows,
                surface.trainingAction(R.string.widget_continue, WidgetLink.WORKOUT),
                team.ice() == null ? library : surface.trainingAction(R.string.widget_open_plan, WidgetLink.PLAN));
    }
}
