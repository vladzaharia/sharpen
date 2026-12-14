package here.sharpen.mobile;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Roll;
import here.sharpen.mobile.PlanStore.Sample;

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

    static void update(Context context, Sample sample) {
        try {
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            if (manager == null) return;
            for (int id : manager.getAppWidgetIds(provider(context))) {
                manager.updateAppWidget(id, view(context, id, sample, manager.getAppWidgetOptions(id)));
            }
        } catch (IllegalStateException | SecurityException unavailable) {
            // A missing launcher must not block reminders or calendar updates.
        }
    }

    private static void text(RemoteViews widget, int id, String line) {
        widget.setTextViewText(id, line);
        widget.setViewVisibility(id, line.isEmpty() ? View.GONE : View.VISIBLE);
    }

    static RemoteViews view(Context context, int id, Sample sample, Bundle options) {
        int host = options.getInt(AppWidgetManager.OPTION_APPWIDGET_HOST_CATEGORY,
                AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN);
        if ((host & AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD) != 0) sample = null;
        int height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 110);
        String filter = teams(context).getString(String.valueOf(id), "");
        Plan plan = null;
        long now = 0;
        if (sample != null && sample.valid()) {
            String prefix = sample.snapshot().scope() + ":";
            now = sample.now();
            if (filter.isEmpty()) {
                // An optional-configuration launcher may never open WidgetTeam. Bind even the
                // default all-teams widget to the first signed-in club that populated it.
                teams(context).edit().putString(String.valueOf(id), prefix).apply();
                filter = prefix;
            }
            if (filter.startsWith(prefix)) plan = sample.snapshot().next(now, filter.substring(prefix.length()));
        }
        Routes routes = new Routes(BuildConfig.PRODUCT);
        Intent open = GameShortcuts.link(context, routes, plan == null ? "/" : plan.path());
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
            if (plan.roll() != null) {
                Roll roll = plan.roll();
                String count = roll.active() ? context.getString(R.string.roll_arrivals, roll.arrived(), roll.expected())
                        : roll.missing() > 0 ? context.getString(R.string.missing_replies, roll.missing())
                        : context.getString(R.string.expected, roll.expected());
                String updated = context.getString(R.string.updated_at, GameTime.at(plan, sample.snapshot().at()));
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
            } else {
                if (plan.leave() > now) detail = context.getString(R.string.game_leave, GameTime.at(plan, plan.leave()));
                else detail = plan.place();
                extra = plan.jersey();
                if (!plan.duties().isEmpty()) {
                    extra += (extra.isEmpty() ? "" : " · ") + String.join(", ", plan.duties());
                }
                if (plan.start() - now <= 3 * 60 * DeviceMessage.MINUTE) action = GameTime.directions(plan);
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
        } else widget.setViewVisibility(R.id.widget_action, View.GONE);
        return widget;
    }
}
