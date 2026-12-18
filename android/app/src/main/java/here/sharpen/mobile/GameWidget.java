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
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Roll;
import here.sharpen.mobile.PlanStore.Sample;

/** One widget may follow one team. A saved filter applies only to its original signed-in club. */
public final class GameWidget extends AppWidgetProvider {
    private static final long DIRECTIONS_WINDOW = 3 * 60 * DeviceMessage.MINUTE;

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
        long next = plan.end();
        if (plan.captain()) {
            TeamDay day = TeamDay.at(plan, now, checked);
            if (day != null) next = Math.min(next, day.until());
        } else if (plan.roll() != null) {
            long cutoff = TeamDay.freshUntil(checked, now, plan.start());
            if (cutoff > 0) next = cutoff;
        } else if (BuildConfig.PRODUCT.equals("stride")) {
            if (GameLabels.hasPack(plan) && plan.pack() > now) next = Math.min(next, plan.pack());
            if (plan.leave() > now) next = Math.min(next, plan.leave());
            long directions = plan.start() - DIRECTIONS_WINDOW;
            if (directions > now) next = Math.min(next, directions);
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

    private static void text(RemoteViews widget, int id, String line) {
        widget.setTextViewText(id, line);
        widget.setViewVisibility(id, line.isEmpty() ? View.GONE : View.VISIBLE);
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
        int height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 110);
        Routes routes = new Routes(BuildConfig.PRODUCT);
        Intent open = plan != null && plan.captain() ? GameLookupActivity.team(context,
                HockeyLink.hash(sample.snapshot().scope() + ":" + plan.id()))
                : GameShortcuts.link(context, routes, plan == null ? "/" : plan.path());
        RemoteViews widget = new RemoteViews(context.getPackageName(), R.layout.game_widget);
        widget.setOnClickPendingIntent(R.id.widget, PendingIntent.getActivity(context, id, open,
                PendingIntent.FLAG_IMMUTABLE));
        int available = Math.round(height / context.getResources().getConfiguration().fontScale);
        String date = "", title = context.getString(R.string.open_app, context.getString(R.string.app_name));
        String detail = "", extra = "";
        Intent action = null;
        int label = R.string.directions;
        if (plan != null) {
            date = GameTime.when(plan, plan.start());
            title = plan.title();
            int width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 150);
            boolean wide = width / context.getResources().getConfiguration().fontScale >= 300;
            long checked = sample.snapshot().at();
            if (plan.captain()) {
                TeamDay day = TeamDay.at(plan, now, checked);
                if (day != null) {
                    TeamCard card = TeamCard.render(context, plan, day, checked, now);
                    if (day.fresh() && available >= 78 && available < 102) {
                        title = card.title();
                        detail = card.asOf();
                    } else {
                        detail = card.title();
                        if (wide && !card.detail().isEmpty()) detail += " · " + card.detail();
                        extra = card.asOf();
                    }
                    label = card.action();
                    action = open;
                }
            } else if (plan.roll() != null && TeamDay.freshUntil(checked, now, plan.start()) > 0) {
                Roll roll = plan.roll();
                String count = roll.active() ? context.getString(R.string.roll_arrivals, roll.arrived(), roll.expected())
                        : roll.missing() > 0 ? context.getString(R.string.missing_replies, roll.missing())
                        : context.getString(R.string.expected, roll.expected());
                String updated = context.getString(R.string.updated_at, GameTime.timeline(plan, sample.snapshot().at()));
                if (available >= 102) {
                    String goalies = context.getResources().getQuantityString(R.plurals.roll_goalies,
                            roll.goalies(), roll.goalies());
                    detail = count + " · " + goalies;
                    extra = updated;
                    if (roll.active()) {
                        label = R.string.roll_call;
                        action = GameShortcuts.link(context, routes, plan.path() + "&tab=roll");
                    }
                } else if (available >= 78) {
                    title = count;
                    detail = updated;
                }
            } else if (routes.product.equals("stride")) {
                if (plan.leave() > now) {
                    detail = context.getString(R.string.game_leave, GameTime.timeline(plan, plan.leave()));
                    if (wide && GameLabels.hasPack(plan) && plan.pack() > now) {
                        detail = context.getString(R.string.game_pack, GameTime.timeline(plan, plan.pack())) + " · " + detail;
                    }
                } else detail = plan.place();
                extra = GameLabels.jersey(context, plan.jersey());
                if (!plan.duties().isEmpty()) {
                    String duties = wide || extra.isEmpty() ? GameLabels.duties(context, plan.duties())
                            : String.join(", ", plan.duties());
                    extra += (extra.isEmpty() ? "" : " · ") + duties;
                }
                if (plan.start() - now <= DIRECTIONS_WINDOW) {
                    String key = HockeyLink.hash(sample.snapshot().scope() + ":" + plan.id());
                    action = GameLookupActivity.directions(context, key, plan);
                }
            }
        }
        text(widget, R.id.widget_date, date);
        text(widget, R.id.widget_title, title);
        text(widget, R.id.widget_detail, available >= 78 ? detail : "");
        text(widget, R.id.widget_extra, available >= 102 ? extra : "");
        if (action != null && available >= 150) {
            text(widget, R.id.widget_action, context.getString(label));
            widget.setOnClickPendingIntent(R.id.widget_action, PendingIntent.getActivity(context, id,
                    action, PendingIntent.FLAG_IMMUTABLE));
        } else {
            text(widget, R.id.widget_action, "");
            widget.setOnClickPendingIntent(R.id.widget_action, null);
        }
        return widget;
    }
}
