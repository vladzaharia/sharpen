package here.sharpen.mobile;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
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
public final class GameWidget extends AppWidgetProvider {
    private static ComponentName provider(Context context) {
        return new ComponentName(context, GameWidget.class);
    }

    static boolean supported(Context context) {
        try {
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            return manager != null && manager.isRequestPinAppWidgetSupported();
        } catch (IllegalStateException | SecurityException unsupported) {
            return false;
        }
    }

    static boolean pin(Context context) {
        return supported(context) && AppWidgetManager.getInstance(context)
                .requestPinAppWidget(provider(context), null, null);
    }

    static SharedPreferences teams(Context context) {
        return context.getSharedPreferences("widget-teams", Context.MODE_PRIVATE);
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        PendingResult result = goAsync();
        PlanStore.SERIAL.execute(() -> {
            try {
                update(context, new PlanStore(context).read());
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
        for (int id : ids) edit.remove(String.valueOf(id));
        edit.apply();
    }

    @Override public void onDisabled(Context context) {
        schedule(context, 0);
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
        return next;
    }

    static void update(Context context, Sample sample) {
        try {
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            if (manager == null) return;
            long next = Long.MAX_VALUE;
            long now = sample == null ? 0 : sample.now();
            for (int id : manager.getAppWidgetIds(provider(context))) {
                Bundle options = manager.getAppWidgetOptions(id);
                Plan plan = selected(context, id, sample, options, now);
                manager.updateAppWidget(id, render(context, id, sample, options, plan, now));
                if (sample != null) next = Math.min(next, transition(plan, now, sample.snapshot().at()));
            }
            // The shared expiration timer already blanks all surfaces at the end of the snapshot.
            schedule(context, sample != null && next < sample.snapshot().expires()
                    ? SystemClock.elapsedRealtime() + next - now : 0);
        } catch (IllegalStateException | SecurityException unavailable) {
            // A missing launcher must not block reminders or calendar updates.
        }
    }

    static RemoteViews view(Context context, int id, Sample sample, Bundle options) {
        long now = sample == null ? 0 : sample.now();
        return render(context, id, sample, options, selected(context, id, sample, options, now), now);
    }

    private static Plan selected(Context context, int id, Sample sample, Bundle options, long now) {
        int host = options.getInt(AppWidgetManager.OPTION_APPWIDGET_HOST_CATEGORY,
                AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN);
        if ((host & AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD) != 0) sample = null;
        String filter = teams(context).getString(String.valueOf(id), "");
        if (sample != null && sample.valid()) {
            String prefix = sample.snapshot().scope() + ":";
            if (filter.isEmpty()) {
                // An optional-configuration launcher may never open WidgetTeam. Bind even the
                // default all-teams widget to the first signed-in club that populated it.
                teams(context).edit().putString(String.valueOf(id), prefix).apply();
                filter = prefix;
            }
            if (filter.startsWith(prefix)) return sample.snapshot().next(now, filter.substring(prefix.length()));
        }
        return null;
    }

    private static RemoteViews render(Context context, int id, Sample sample, Bundle options, Plan plan, long now) {
        WidgetCard card = WidgetCard.at(context, plan, now, sample == null ? 0 : sample.snapshot().at());
        Routes routes = new Routes(BuildConfig.PRODUCT);
        String key = plan == null ? "" : HockeyLink.hash(sample.snapshot().scope() + ":" + plan.id());
        Intent open = plan != null && plan.captain() ? GameLookupActivity.team(context, key)
                : GameShortcuts.link(context, routes, plan == null ? "/" : plan.path());
        Intent action = null;
        if (plan != null && card.action() != 0) {
            if (plan.captain()) action = open;
            else if (card.action() == R.string.rink_details) action = GameLookupActivity.widgetRink(context, key);
            else if (card.action() == R.string.directions) action = GameLookupActivity.directions(context, key, plan);
            else action = GameShortcuts.link(context, routes, plan.path() + "&tab=roll");
        }
        String title = plan == null ? context.getString(R.string.open_app, context.getString(R.string.app_name))
                : plan.title();
        WidgetBoard board = new WidgetBoard(context, plan, title, card,
                PendingIntent.getActivity(context, id, open, PendingIntent.FLAG_IMMUTABLE),
                action == null ? null : PendingIntent.getActivity(context, id, action, PendingIntent.FLAG_IMMUTABLE));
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
