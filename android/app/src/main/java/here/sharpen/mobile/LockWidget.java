package here.sharpen.mobile;

import android.annotation.SuppressLint;
import android.app.KeyguardManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.widget.RemoteViews;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Snapshot;
import here.sharpen.mobile.DeviceMessage.Training;
import here.sharpen.mobile.GameTarget.Destination;
import here.sharpen.mobile.PlanStore.Sample;

/** This component always renders public content. Host categories are not an authorization check. */
final class LockWidget {
    private static final String PREFIX = "lock:";
    private static final boolean STRIDE = BuildConfig.PRODUCT.equals("stride");

    private LockWidget() {}

    record Display(RemoteViews views, long transition) {}

    static boolean locked(Context context) {
        KeyguardManager keyguard = context.getSystemService(KeyguardManager.class);
        return keyguard == null || keyguard.isDeviceLocked();
    }

    static ComponentName component(Context context) {
        return new ComponentName(context, GameWidget.LockScreen.class);
    }

    static String preference(int id) { return PREFIX + id; }

    static int disclosure(WidgetKind kind) {
        return switch (kind) {
            case NEXT -> STRIDE ? R.string.widget_lock_trip : R.string.widget_lock_team;
            case SCHEDULE -> R.string.widget_lock_schedule;
            case TEAM -> STRIDE ? R.string.widget_lock_action : R.string.widget_lock_counts;
            case TRAINING -> R.string.widget_lock_action;
        };
    }

    static void configure(Context context, int id, String scope, String team, WidgetKind kind) {
        GameWidget.teams(context).edit().putString(preference(id), scope + ":" + team + ":" + kind.name()).apply();
    }

    static void clear(Context context, int id) {
        GameWidget.teams(context).edit().remove(preference(id)).apply();
    }

    @SuppressLint("ApplySharedPref") // Finish revoking consent on the worker before clearing the session.
    static void forget(Context context, String scope) {
        SharedPreferences saved = GameWidget.teams(context);
        SharedPreferences.Editor edit = saved.edit();
        for (var item : saved.getAll().entrySet()) {
            if (item.getKey().startsWith(PREFIX) && (scope == null || item.getValue().toString().startsWith(scope + ":"))) {
                edit.remove(item.getKey());
            }
        }
        edit.commit();
    }

    private static WidgetFeed selection(Context context, int id, Snapshot snapshot, long now) {
        if (snapshot == null) return null;
        String value = GameWidget.teams(context).getString(preference(id), "");
        String[] parts = value.split(":", -1);
        if (parts.length != 3 || !snapshot.scope().equals(parts[0])) return null;
        WidgetKind kind;
        try {
            kind = WidgetKind.valueOf(parts[2]);
        } catch (IllegalArgumentException invalid) {
            return null;
        }
        WidgetFeed result = WidgetFeed.forLock(kind, snapshot, now, parts[1]);
        return result.snapshot() == null ? null : result;
    }

    static Display display(Context context, int id, Sample sample, Bundle options, long now) {
        WidgetFeed feed = selection(context, id, sample == null ? null : sample.snapshot(), now);
        PendingIntent tap = PendingIntent.getActivity(context, id, GameLookupActivity.lock(context, id),
                PendingIntent.FLAG_IMMUTABLE);
        LockCard card = LockCard.build(context, feed, tap);
        RemoteViews views = GameWidget.sized(options, card::fit);
        return new Display(views, feed == null ? Long.MAX_VALUE : feed.transition());
    }

    static RemoteViews view(Context context, int id, Sample sample, Bundle options) {
        return display(context, id, sample, options, sample == null ? 0 : sample.now()).views();
    }

    static RemoteViews preview(Context context, int width, int height) {
        WidgetFeed sample = WidgetPreview.sample(context, STRIDE ? WidgetKind.NEXT : WidgetKind.TEAM);
        return LockCard.build(context, sample, null).fit(width, height);
    }

    /** Resolve only after unlocking. Never put an activity name, a route or a team into a widget tap. */
    static Destination destination(Context context, int id, Snapshot snapshot, long now) {
        return destination(selection(context, id, snapshot, now));
    }

    static WidgetLink kit(WidgetFeed feed) {
        Plan game = feed.game();
        long arrive = game.arrive() > 0 ? game.arrive() : game.dress();
        return feed.now() >= game.start() || arrive > 0 && feed.now() >= arrive ? WidgetLink.RINK : WidgetLink.BAG;
    }

    static Destination destination(WidgetFeed feed) {
        if (feed == null || feed.snapshot() == null) return null;
        Snapshot snapshot = feed.snapshot();
        long now = feed.now();
        Routes routes = new Routes(BuildConfig.PRODUCT);
        if (feed.kind() == WidgetKind.TRAINING) {
            Training team = feed.training();
            WidgetLink next = WidgetLink.ON_ICE;
            if (team != null) {
                if (STRIDE && team.plus() && team.away() != null) next = WidgetLink.WORKOUT;
                else if (team.ice() != null) next = WidgetLink.PLAN;
                else if (team.favorite() != null) next = WidgetLink.FAVORITE;
            }
            return WidgetLink.resolve(routes, snapshot, next.key(snapshot, team), next.name(), now);
        }
        Plan game = feed.game();
        if (game == null) return null;
        String key = HockeyLink.hash(snapshot.scope() + ":" + game.id());
        if (!STRIDE && feed.kind() == WidgetKind.TEAM) return GameTarget.widget(snapshot, key, now);
        WidgetLink next = feed.kind() == WidgetKind.TEAM ? kit(feed) : WidgetLink.GAME;
        return WidgetLink.resolve(routes, snapshot, key, next.name(), now);
    }
}
