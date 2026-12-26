package here.sharpen.mobile;

import static here.sharpen.mobile.DeviceMessage.DAY;
import static here.sharpen.mobile.DeviceMessage.MINUTE;
import static here.sharpen.mobile.GameNotifications.DUTY;
import static here.sharpen.mobile.GameNotifications.FOLLOW;
import static here.sharpen.mobile.GameNotifications.GAME;
import static here.sharpen.mobile.GameNotifications.LEAVE;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.SystemClock;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Snapshot;
import here.sharpen.mobile.PlanStore.Sample;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/** Schedule one inexact local wake-up for the next transition, including on devices without Play. */
final class GameAlerts {
    private final SharedPreferences options;
    private final SharedPreferences state;
    private final GameNotifications notifications;
    private final HockeyCalendars calendars;
    private final AlarmManager alarms;
    private final PendingIntent timer;
    private final boolean stride = BuildConfig.PRODUCT.equals("stride");
    private final Set<String> keep = new HashSet<>();
    private long next;
    private long now;
    private long expires;

    GameAlerts(Context context) {
        this(context, new GameNotifications(context));
    }

    GameAlerts(Context context, GameNotifications notifications) {
        options = context.getSharedPreferences("alert-options", Context.MODE_PRIVATE);
        state = context.getSharedPreferences("alert-state", Context.MODE_PRIVATE);
        this.notifications = notifications;
        calendars = new HockeyCalendars(context);
        alarms = context.getSystemService(AlarmManager.class);
        timer = PendingIntent.getBroadcast(context, 0,
                new Intent(context, ReminderReceiver.class).setAction(ReminderReceiver.TICK),
                PendingIntent.FLAG_IMMUTABLE);
    }

    boolean enabled(String scope) {
        return options.getBoolean(scope, false) && notifications.allowed();
    }

    @android.annotation.SuppressLint("ApplySharedPref") // Do not carry a personal reminder across sign-out.
    void forget(String scope) {
        SharedPreferences.Editor changes = options.edit();
        if (scope == null) changes.clear();
        else {
            changes.remove(scope);
            for (String key : options.getAll().keySet()) {
                if (key.startsWith("due:" + scope + ":")) changes.remove(key);
            }
        }
        changes.commit();
    }

    boolean enable(String scope, boolean enabled) {
        if (enabled && !notifications.allowed()) return false;
        options.edit().putBoolean(scope, enabled).apply();
        if (!enabled) unpin();
        return true;
    }

    String following() {
        return state.getString("following", "");
    }

    private void unpin() {
        state.edit().remove("following").remove("trip").apply();
    }

    String followedTrip() {
        return state.getBoolean("trip", stride) ? following() : "";
    }

    private boolean eligible(Plan plan, boolean trip) {
        if (trip) return GameDay.eligible(plan, !stride, now);
        return plan != null && !plan.finished() && plan.active(now) && plan.roll() != null && plan.roll().active();
    }

    boolean follow(Sample sample, String id, boolean enabled) {
        now = sample.now();
        if (enabled) {
            Plan plan = sample.snapshot().plans().get(id);
            boolean trip = stride || plan != null && plan.captain();
            if (!notifications.canFollow() || !eligible(plan, trip)) return false;
            // A loss of captain access must end a trip even if the snapshot still has legacy counts.
            state.edit().putString("following", id).putBoolean("trip", trip).apply();
        } else if (id.equals(following())) {
            unpin();
        }
        return true;
    }

    void clear() {
        alarms.cancel(timer);
        state.edit().clear().apply();
        notifications.retain(Collections.emptySet());
    }

    void refresh(Sample sample, Snapshot previous, Set<String> calendarAlarms) {
        if (sample == null || !sample.valid()) {
            clear();
            return;
        }
        Snapshot snapshot = sample.snapshot();
        String scope = snapshot.scope();
        if (!scope.equals(state.getString("scope", ""))) {
            clear();
            state.edit().putString("scope", scope).apply();
            previous = null;
        }
        keep.clear();
        now = sample.now();
        expires = snapshot.expires();
        next = expires;
        boolean enabled = enabled(scope);
        if (!stride) calendarAlarms = Collections.emptySet();
        if (calendarAlarms == null && enabled) {
            try {
                calendarAlarms = CalendarEntries.departures(calendars, snapshot, now);
            } catch (RuntimeException unavailable) {
                // Keep the last known alarm handoff during a provider outage.
            }
        }
        if (calendarAlarms != null) state.edit().putStringSet("departures", calendarAlarms).apply();
        Set<String> departures = state.getStringSet("departures", Collections.emptySet());
        Plan followed = snapshot.plans().get(following());
        boolean fullTrip = !followedTrip().isEmpty();
        if (!eligible(followed, fullTrip) || !notifications.canFollow()) {
            unpin();
            followed = null;
        }
        if (enabled || followed != null) notifications.channels();
        if (enabled) {
            for (DeviceMessage.Skates pair : snapshot.skates()) {
                if (pair.due().isEmpty() || snapshot.guild().isEmpty()) continue;
                String key = key(scope, "skates:" + pair.id());
                keep(GameNotifications.SKATES, key);
                String due = "due:" + scope + ":" + key;
                if (!pair.due().equals(options.getString(due, ""))) {
                    notifications.skates(key, snapshot.guild(), pair, expires - now);
                    options.edit().putString(due, pair.due()).apply();
                }
            }
            // An edit to this phone's travel preferences isn't a team update.
            boolean samePreferences = previous != null && !snapshot.refresh().isEmpty()
                    && snapshot.refresh().equals(previous.refresh());
            for (Plan plan : snapshot.plans().values()) {
                if (plan.busy() || plan.finished() || plan.end() <= now) continue;
                String key = key(scope, plan.id());
                Plan old = previous == null ? null : previous.plans().get(plan.id());
                boolean moved = changed(plan, old);
                boolean trip = !moved && old != null && (!stride || samePreferences) && changedTrip(plan, old);
                game(key, plan, moved || trip ? old : null, trip);
                if (!plan.active(now) || !plan.confirmed() || plan.start() <= now) continue;
                if (stride && plan.leave() > 0) departure(key, plan, departures.contains(plan.id()), moved || trip);
                if (stride && plan.pack() > 0 && !plan.duties().isEmpty()) duty(key, plan);
            }
        }
        if (followed != null) follow(key(scope, followed.id()), followed, snapshot, fullTrip);
        notifications.retain(keep);
        // Forget tickets as soon as an alert stops applying. A handoff invalidates even a snooze.
        SharedPreferences.Editor prune = state.edit();
        for (String field : state.getAll().keySet()) {
            if (field.startsWith("alert:") && !keep.contains(field.substring(6))) prune.remove(field);
        }
        prune.apply();
        long elapsed = SystemClock.elapsedRealtime() + Math.max(1, next - now);
        if (next < expires) alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, elapsed, timer);
        else alarms.set(AlarmManager.ELAPSED_REALTIME, elapsed, timer);
    }

    private static String key(String scope, String id) {
        return HockeyLink.hash(scope + ":" + id);
    }

    private String keep(int kind, String key) {
        keep.add(kind + ":" + key);
        return "alert:" + kind + ":" + key;
    }

    private long until(long time) {
        return Math.min(expires, time) - now;
    }

    private static boolean changed(Plan plan, Plan old) {
        return old != null && (plan.cancelled() != old.cancelled() || !plan.cancelled()
                && (plan.start() != old.start() || plan.end() != old.end()
                || !plan.zone().equals(old.zone()) || !plan.place().equals(old.place())));
    }

    private boolean changedTrip(Plan plan, Plan old) {
        if (!old.confirmed() || !plan.confirmed() || plan.cancelled() || plan.start() <= now
                || !(plan.kind().equals("game") || plan.kind().equals("practice"))
                || plan.dress() <= 0 || old.dress() <= 0) return false;
        return plan.dress() != old.dress()
                || stride && plan.leave() > 0 && old.leave() > 0 && plan.leave() != old.leave();
    }

    private void game(String key, Plan plan, Plan previousChange, boolean trip) {
        String field = keep(GAME, key);
        String last = state.getString(field, "");
        boolean ask = stride && !plan.reply().isEmpty() && !plan.cancelled() && now < plan.start();
        String reply = ask ? "reply:" + plan.reply() : "";
        if (previousChange != null) {
            notifications.game(key, plan, previousChange, until(ask || trip ? plan.start() : plan.end()), ask, trip);
            state.edit().putString(field, ask ? reply : "changed").apply();
        } else if (ask && !last.equals(reply)) {
            if (plan.start() - DAY > now) next = Math.min(next, plan.start() - DAY);
            else {
                notifications.game(key, plan, null, until(plan.start()), true, false);
                state.edit().putString(field, reply).apply();
            }
        } else if (!ask && last.startsWith("reply:")) {
            notifications.cancel(key, GAME);
            state.edit().remove(field).apply();
        }
    }

    private void departure(String key, Plan plan, boolean calendar, boolean moved) {
        String field = keep(LEAVE, key);
        String last = state.getString(field, "");
        String when = String.valueOf(plan.leave());
        // A delivered leave alert can outlive a move that keeps the same departure minute.
        // The change alert carries the current directions. Never leave the old ones beside it.
        if (plan.leave() > now) {
            next = Math.min(next, plan.leave());
            if (!last.equals(when)) {
                notifications.cancel(key, LEAVE);
                state.edit().putString(field, when).apply();
            }
        } else if (moved && "sent".equals(last)) {
            notifications.cancel(key, LEAVE);
        } else if (last.equals(when)) {
            // Only deliver a previously scheduled departure. Never create a new alarm in the past.
            // Recheck at delivery so a deleted reminder falls back to the app and a newly
            // added one takes over, without creating a second alert.
            if (!calendar && !moved) notifications.departure(key, plan, until(plan.start()));
            state.edit().putString(field, "sent").apply();
        }
    }

    private void duty(String key, Plan plan) {
        String field = keep(DUTY, key);
        // The same wording can return to the same player after a handoff. Keep the legacy
        // ticket for saved copies made before the server supplied assignment identities.
        String assignments = plan.dutyIds().isEmpty() ? "" : "\n:" + String.join(":", plan.dutyIds());
        String ticket = HockeyLink.hash(plan.pack() + ":" + String.join("\n", plan.duties()) + assignments);
        String last = state.getString(field, "");
        if (ticket.equals(last)) return;
        long at = plan.pack();
        if (last.startsWith(ticket + ":")) at = Long.parseLong(last.substring(ticket.length() + 1));
        if (at > now) {
            next = Math.min(next, at);
            notifications.cancel(key, DUTY);
        } else {
            notifications.duty(key, plan, ticket, until(plan.start()));
            state.edit().putString(field, ticket).apply();
        }
    }

    private void follow(String key, Plan plan, Snapshot snapshot, boolean trip) {
        if (trip && now < GameDay.opens(plan)) {
            next = Math.min(next, GameDay.opens(plan));
            return;
        }
        if (trip && plan.captain()) {
            TeamDay team = TeamDay.at(plan, now, snapshot.at());
            if (team == null) return;
            next = Math.min(next, team.until());
            keep(FOLLOW, key);
            notifications.followTeam(key, plan, now, snapshot.at(), until(team.until()), team, nightRink(key, plan));
            return;
        }
        GameDay day = trip ? GameDay.at(plan, now) : null;
        long end = trip ? GameDay.ends(plan) : plan.end();
        long countsUntil = trip ? 0 : TeamDay.freshUntil(snapshot.at(), now, end);
        if (countsUntil > 0) end = Math.min(end, countsUntil);
        next = Math.min(next, Math.min(end, trip ? day.refreshAt(now) : plan.end()));
        keep(FOLLOW, key);
        notifications.follow(key, plan, now, snapshot, until(end), day, countsUntil,
                day == null ? "" : nightRink(key, plan));
    }

    /** The rink the followed night began at, so a move can be said. Cleared with the account. */
    private String nightRink(String key, Plan plan) {
        if (!key.equals(state.getString("rinkFor", "")) || state.getString("rink", "").isEmpty()) {
            state.edit().putString("rinkFor", key).putString("rink", plan.place()).apply();
        }
        return state.getString("rink", "");
    }

    void receive(Sample sample, Intent intent) {
        if (sample != null && sample.valid()) {
            String key = intent.getStringExtra("key");
            String ticket = intent.getStringExtra("ticket");
            if (key != null && ticket != null) {
                String field = "alert:" + DUTY + ":" + key;
                if (ReminderReceiver.UNPIN.equals(intent.getAction())
                        && key.equals(key(sample.snapshot().scope(), following()))) {
                    // Android also delivers deleteIntent when the system expires a timed card.
                    // An earlier swipe and the explicit Unpin action stop the whole trip.
                    if (ticket.isEmpty() || ticket.matches("[0-9]{1,13}") && sample.now() < Long.parseLong(ticket)) {
                        unpin();
                    }
                } else if (!ticket.isEmpty() && ticket.equals(state.getString(field, ""))) {
                    if (ReminderReceiver.SNOOZE.equals(intent.getAction())) {
                        state.edit().putString(field, ticket + ":" + (sample.now() + 10 * MINUTE)).apply();
                    }
                    notifications.cancel(key, DUTY);
                }
            }
        }
        refresh(sample, null, null);
    }
}
