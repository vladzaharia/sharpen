package here.sharpen.mobile;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.SizeF;
import android.widget.RemoteViews;
import androidx.core.os.BundleCompat;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.PlanStore.Sample;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** One widget may follow one team. A saved filter applies only to its original signed-in club. */
public class GameWidget extends AppWidgetProvider {
    public static final class Schedule extends GameWidget {}
    public static final class Training extends GameWidget {}
    public static final class Team extends GameWidget {}
    public static final class LockScreen extends GameWidget {}

    static boolean supported(Context context) {
        try {
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            return manager != null && manager.isRequestPinAppWidgetSupported();
        } catch (IllegalStateException | SecurityException unsupported) {
            return false;
        }
    }

    static boolean pin(Context context, WidgetKind kind) {
        return supported(context) && AppWidgetManager.getInstance(context)
                .requestPinAppWidget(kind.component(context), null, null);
    }

    static SharedPreferences teams(Context context) {
        return context.getSharedPreferences("widget-teams", Context.MODE_PRIVATE);
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        PendingResult result = goAsync();
        PlanStore.SERIAL.execute(() -> {
            try {
                update(context, new PlanStore(context).shown());
            } finally {
                if (result != null) result.finish();
            }
        });
    }

    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id,
                                                     Bundle options) {
        onUpdate(context, manager, new int[]{id});
    }

    @Override public void onDeleted(Context context, int[] ids) {
        SharedPreferences.Editor edit = teams(context).edit();
        for (int id : ids) edit.remove(String.valueOf(id)).remove("training:" + id).remove(LockWidget.preference(id));
        edit.apply();
    }

    @Override public void onDisabled(Context context) {
        // Removing the last widget of one kind must not cancel the others’ deadlines.
        onUpdate(context, AppWidgetManager.getInstance(context), new int[0]);
    }

    private static void schedule(Context context, long elapsed) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent timer = PendingIntent.getBroadcast(context, 0,
                new Intent(context, ReminderReceiver.class).setAction(ReminderReceiver.WIDGET),
                PendingIntent.FLAG_IMMUTABLE);
        // Widget changes do not wake the phone or displace the separate departure alarm.
        if (elapsed == 0) alarms.cancel(timer);
        else alarms.set(AlarmManager.ELAPSED_REALTIME, elapsed, timer);
    }

    static long transition(Plan plan, long now, long checked) {
        if (plan == null || !plan.active(now)) return Long.MAX_VALUE;
        long next = now < plan.start() ? plan.start() : plan.end();
        if (plan.captain()) {
            TeamDay day = TeamDay.at(plan, now, checked);
            if (day != null) next = Math.min(next, day.until());
        } else if (plan.roll() != null) {
            long cutoff = TeamDay.freshUntil(checked, now, plan.start());
            if (cutoff > 0) next = cutoff;
        } else if (BuildConfig.PRODUCT.equals("stride")) {
            long start = GameDay.opens(plan);
            if (start > now) return Math.min(next, start);
            GameDay day = GameDay.at(plan, now);
            if (day != null) next = Math.min(next, day.target().time());
        }
        if (BuildConfig.PRODUCT.equals("rally") && TeamDay.dressedBy(plan, now)) next = Math.min(next, plan.dress());
        return next;
    }

    static void update(Context context, Sample sample) {
        try {
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            if (manager == null) return;
            long next = Long.MAX_VALUE;
            long now = sample == null ? 0 : sample.now();
            for (WidgetKind kind : WidgetKind.values()) {
                for (int id : manager.getAppWidgetIds(kind.component(context))) {
                    Bundle options = manager.getAppWidgetOptions(id);
                    WidgetFeed feed = selected(context, id, kind, sample, options, now);
                    manager.updateAppWidget(id, render(context, id, feed, options));
                    next = Math.min(next, feed.transition());
                }
            }
            for (int id : manager.getAppWidgetIds(LockWidget.component(context))) {
                LockWidget.Display display = LockWidget.display(context, id, sample, manager.getAppWidgetOptions(id), now);
                manager.updateAppWidget(id, display.views());
                next = Math.min(next, display.transition());
            }
            // The shared expiration timer already blanks all surfaces at the end of the snapshot.
            schedule(context, sample != null && next < sample.snapshot().expires()
                    ? SystemClock.elapsedRealtime() + next - now : 0);
        } catch (IllegalStateException | SecurityException unavailable) {
            // A missing launcher must not block reminders or calendar updates.
        }
    }

    static RemoteViews view(Context context, int id, Sample sample, Bundle options) {
        return view(context, id, WidgetKind.NEXT, sample, options);
    }

    static RemoteViews view(Context context, int id, WidgetKind kind, Sample sample, Bundle options) {
        long now = sample == null ? 0 : sample.now();
        return render(context, id, selected(context, id, kind, sample, options, now), options);
    }

    private static WidgetFeed selected(Context context, int id, WidgetKind kind, Sample sample, Bundle options, long now) {
        int host = options.getInt(AppWidgetManager.OPTION_APPWIDGET_HOST_CATEGORY,
                AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN);
        if (host != AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN || sample == null || !sample.valid()) {
            return WidgetFeed.empty(kind);
        }
        String filter = teams(context).getString(String.valueOf(id), "");
        String prefix = sample.snapshot().scope() + ":";
        if (filter.isEmpty()) {
            // Optional configuration can be skipped. Bind to the first signed-in club on first use.
            teams(context).edit().putString(String.valueOf(id), prefix).apply();
            filter = prefix;
        }
        if (!filter.startsWith(prefix)) return WidgetFeed.empty(kind);
        TrainingMode mode = TrainingMode.NEXT;
        if (kind == WidgetKind.TRAINING) {
            String key = "training:" + id;
            String choice = teams(context).getString(key, "");
            mode = TrainingMode.read(choice);
            if (TrainingMode.WORKOUT.key.equals(choice) && mode != TrainingMode.WORKOUT) {
                teams(context).edit().remove(key).apply();
            }
        }
        return WidgetFeed.select(kind, sample.snapshot(), now, filter.substring(prefix.length()), mode);
    }

    private static RemoteViews render(Context context, int id, WidgetFeed feed, Bundle options) {
        return sized(options, new WidgetSurface(context, id, feed, false)::fit);
    }

    interface Renderer {
        RemoteViews fit(int width, int height);
    }

    static RemoteViews sized(Bundle options, Renderer board) {
        if (Build.VERSION.SDK_INT >= 31) {
            List<SizeF> sizes = BundleCompat.getParcelableArrayList(options, AppWidgetManager.OPTION_APPWIDGET_SIZES, SizeF.class);
            if (sizes != null && !sizes.isEmpty() && sizes.size() <= 16) {
                // Let the launcher switch between exact portrait, landscape and folded sizes.
                Map<SizeF, RemoteViews> views = new LinkedHashMap<>();
                for (SizeF size : sizes) {
                    views.put(size, board.fit(Math.round(size.getWidth()), Math.round(size.getHeight())));
                }
                return new RemoteViews(views);
            }
        }
        return board.fit(options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 150),
                options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 110));
    }
}
