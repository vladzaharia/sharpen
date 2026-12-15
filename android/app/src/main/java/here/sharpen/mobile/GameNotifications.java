package here.sharpen.mobile;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Roll;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/** All team actions open the authenticated product. A tap never submits an RSVP. */
class GameNotifications {
    static final int GAME = 21, LEAVE = 22, DUTY = 23, FOLLOW = 24, SKATES = 25;
    private static final String CHANGES = "game-changes", ROUTINE = "reminders", LIVE = "following";
    private static final String TAG = "hockey-";
    private final Context context;
    private final NotificationManager manager;
    private final SharedPreferences posted;
    private final Routes routes = new Routes(BuildConfig.PRODUCT);

    GameNotifications(Context context) {
        this.context = context;
        manager = context.getSystemService(NotificationManager.class);
        posted = context.getSharedPreferences("posted-alerts", Context.MODE_PRIVATE);
    }

    void channels() {
        NotificationChannel live = new NotificationChannel(LIVE, context.getString(R.string.following),
                NotificationManager.IMPORTANCE_DEFAULT);
        live.setSound(null, null);
        manager.createNotificationChannels(Arrays.asList(
                new NotificationChannel(CHANGES, context.getString(R.string.changes),
                        NotificationManager.IMPORTANCE_HIGH),
                new NotificationChannel(ROUTINE, context.getString(R.string.reminders),
                        NotificationManager.IMPORTANCE_DEFAULT), live));
    }

    boolean allowed() {
        return (Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED) && manager.areNotificationsEnabled();
    }

    boolean channel(String id) {
        NotificationChannel channel = manager.getNotificationChannel(id);
        return channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    boolean canFollow() { return allowed() && channel(LIVE); }

    private PendingIntent open(String path, String key) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(Routes.publicUrl(routes.host, path)),
                context, MainActivity.class);
        return PendingIntent.getActivity(context, key.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE);
    }

    private NotificationCompat.Builder base(String channel, String key, Plan plan, long timeout) {
        return new NotificationCompat.Builder(context, channel).setSmallIcon(R.drawable.app_mark)
                .setAutoCancel(true).setTimeoutAfter(Math.max(1, timeout))
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setContentIntent(open(plan.path(), key));
    }

    private NotificationCompat.Action action(int text, PendingIntent tap) {
        return new NotificationCompat.Action.Builder(0, context.getString(text), tap)
                .setAuthenticationRequired(true).build();
    }

    private void directions(NotificationCompat.Builder builder, Plan plan, String key) {
        Intent intent = GameLookupActivity.directions(context, key, plan);
        if (intent != null) builder.addAction(action(R.string.directions, PendingIntent.getActivity(context,
                key.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE)));
    }

    private void post(String key, int kind, NotificationCompat.Builder builder) {
        // Android can report the previous value from getActiveNotifications immediately after a
        // replacement. Record what we sent so a quick cancellation also reaches queued posts.
        Set<String> issued = issued();
        issued.add(kind + ":" + key);
        posted.edit().putStringSet("issued", issued).apply();
        publish(key, kind, builder.build());
    }

    private Set<String> issued() {
        return new HashSet<>(posted.getStringSet("issued", Collections.emptySet()));
    }

    void publish(String key, int kind, Notification notification) {
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return;
        manager.notify(TAG + key, kind, notification);
    }

    void cancel(String key, int kind) {
        manager.cancel(TAG + key, kind);
    }

    void retain(Set<String> valid) {
        Set<String> issued = issued();
        for (String identity : issued) {
            if (valid.contains(identity)) continue;
            String[] parts = identity.split(":", 2);
            cancel(parts[1], Integer.parseInt(parts[0]));
        }
        if (issued.retainAll(valid)) posted.edit().putStringSet("issued", issued).apply();
    }

    private static String details(Plan plan) {
        return GameTime.when(plan, plan.start()) + " – " + GameTime.timeline(plan, plan.end())
                + (plan.place().isEmpty() ? "" : " · " + plan.place());
    }

    private String revisedTime(int label, Plan plan, long time, long old) {
        String current = context.getString(label, GameTime.timeline(plan, time));
        if (time == old || old <= 0) return current;
        return context.getString(R.string.trip_time_change, current, GameTime.timeline(plan, old));
    }

    void game(String key, Plan plan, Plan previous, long timeout, boolean ask, boolean trip) {
        String title;
        String body;
        String expanded = null;
        if (previous == null) {
            title = context.getString(R.string.game_answer, plan.title());
            body = details(plan);
        } else if (plan.cancelled()) {
            title = context.getString(R.string.cancel_title, previous.title());
            body = details(previous);
        } else if (previous.cancelled()) {
            title = context.getString(R.string.restored_title, plan.title());
            body = details(plan);
        } else {
            // A collapsed notification can show just one line of text. Never put the old rink there.
            body = plan.place().isEmpty() ? plan.title() : plan.place() + " · " + plan.title();
            if (trip) {
                title = plan.leave() > 0 && plan.leave() != previous.leave()
                        ? context.getString(R.string.game_leave, GameTime.timeline(plan, plan.leave()))
                        : context.getString(R.string.game_dress, GameTime.timeline(plan, plan.dress()));
                expanded = revisedTime(R.string.game_dress, plan, plan.dress(), previous.dress());
                if (plan.leave() > 0) {
                    expanded = revisedTime(R.string.game_leave, plan, plan.leave(), previous.leave()) + "\n" + expanded;
                }
                expanded += "\n" + details(plan);
            } else {
                boolean endOnly = plan.end() != previous.end() && plan.start() == previous.start()
                        && plan.place().equals(previous.place()) && plan.zone().equals(previous.zone());
                title = context.getString(endOnly ? R.string.change_end : R.string.change_start,
                        GameTime.changeTime(plan, endOnly ? plan.end() : plan.start()));
                expanded = context.getString(R.string.change_now, details(plan));
                if (plan.leave() > 0) expanded += "\n" + context.getString(R.string.game_leave,
                        GameTime.timeline(plan, plan.leave()));
                expanded += "\n" + context.getString(R.string.change_was, details(previous));
            }
        }
        NotificationCompat.BigTextStyle style = new NotificationCompat.BigTextStyle();
        if (expanded == null) style.bigText(body);
        else style.setBigContentTitle(context.getString(R.string.change_title, plan.title())).bigText(expanded);
        NotificationCompat.Builder builder = base(previous == null ? ROUTINE : CHANGES, key, plan, timeout)
                .setContentTitle(title).setContentText(body).setStyle(style);
        if (ask) {
            String[] choices = {"in", "maybe", "out"};
            int[] labels = {R.string.answer_in, R.string.answer_maybe, R.string.answer_out};
            for (int i = 0; i < choices.length; i++) {
                String path = plan.path() + "&answer=" + choices[i] + "&check=" + plan.reply();
                builder.addAction(action(labels[i], open(path, key)));
            }
        } else if (!plan.cancelled()) directions(builder, plan, key);
        post(key, GAME, builder);
    }

    void departure(String key, Plan plan, long timeout) {
        NotificationCompat.Builder builder = base(ROUTINE, key, plan, timeout)
                .setContentTitle(context.getString(R.string.leave_now))
                .setContentText(plan.title() + (plan.place().isEmpty() ? "" : " · " + plan.place()));
        directions(builder, plan, key);
        post(key, LEAVE, builder);
    }

    void skates(String key, String guild, DeviceMessage.Skates pair, long timeout) {
        String path = routes.root + "/sharpening?guild=" + guild + "&skates=log&pair=" + pair.id();
        String body = context.getResources().getQuantityString(R.plurals.skate_count, pair.count(), pair.count());
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, ROUTINE)
                .setSmallIcon(R.drawable.app_mark).setContentTitle(pair.name()).setContentText(body)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setAutoCancel(true)
                .setTimeoutAfter(Math.max(1, timeout)).setContentIntent(open(path, key))
                .addAction(action(R.string.log_skate, open(path, key)));
        post(key, SKATES, builder);
    }

    void duty(String key, Plan plan, String ticket, long timeout) {
        String body = String.join(", ", plan.duties());
        NotificationCompat.Builder builder = base(ROUTINE, key, plan, timeout)
                .setContentTitle(context.getString(R.string.pack_now)).setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body));
        if (Build.VERSION.SDK_INT >= 31) {
            builder.addAction(action(R.string.reminder_done, ReminderReceiver.tap(context,
                    ReminderReceiver.DONE, key, ticket)));
            if (timeout > 10 * DeviceMessage.MINUTE) {
                builder.addAction(action(R.string.reminder_snooze, ReminderReceiver.tap(context,
                        ReminderReceiver.SNOOZE, key, ticket)));
            }
        }
        post(key, DUTY, builder);
    }

    void follow(String key, Plan plan, long now, long updated, long timeout, long next, int label) {
        NotificationCompat.Builder builder = base(LIVE, key, plan, timeout).setOngoing(true)
                .setOnlyAlertOnce(true).setAutoCancel(false);
        boolean active = plan.roll() != null || plan.leave() > 0 && plan.leave() <= now;
        if (active && NotificationManagerCompat.from(context).canPostPromotedNotifications()) {
            builder.setRequestPromotedOngoing(true);
        }
        if (plan.roll() != null) {
            Roll counts = plan.roll();
            String arrivals = context.getString(R.string.roll_arrivals, counts.arrived(), counts.expected());
            String goalies = context.getResources().getQuantityString(R.plurals.roll_goalies,
                    counts.goalies(), counts.goalies());
            String shortfall = counts.shortfall() > 0
                    ? " · " + context.getString(R.string.roll_short, counts.shortfall()) : "";
            PendingIntent review = open(plan.path() + "&tab=roll", key);
            builder.setContentTitle(context.getString(R.string.roll_title, GameTime.at(plan, updated)))
                    .setContentIntent(review)
                    .setContentText(arrivals + " · " + goalies + shortfall)
                    .setShortCriticalText(counts.arrived() + "/" + counts.expected())
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .addAction(action(R.string.roll_review, review));
        } else {
            String title = context.getString(label, GameTime.at(plan, next));
            builder.setContentTitle(title).setContentText(plan.title())
                    .setShortCriticalText(GameTime.at(plan, next))
                    .setWhen(System.currentTimeMillis() + next - now).setShowWhen(true)
                    .setUsesChronometer(true).setChronometerCountDown(true)
                    .setPublicVersion(new NotificationCompat.Builder(context, LIVE).setSmallIcon(R.drawable.app_mark)
                            .setContentTitle(title).setVisibility(NotificationCompat.VISIBILITY_PUBLIC).build());
            directions(builder, plan, key);
        }
        builder.addAction(action(R.string.end_following, ReminderReceiver.tap(context,
                ReminderReceiver.UNPIN, key, "")));
        post(key, FOLLOW, builder);
    }
}
