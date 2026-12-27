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
import android.text.format.DateFormat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationCompat.ProgressStyle;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Roll;
import here.sharpen.mobile.DeviceMessage.Snapshot;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;

/** All team actions open the authenticated product. A tap never submits an RSVP. */
class GameNotifications {
    private static final int SLAT = 100;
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

    private static String rink(Plan plan) {
        if (!List.of("game", "practice", "ice").contains(plan.kind())) return "";
        return RinkWords.place(plan.place());
    }

    private static String listed(String... words) {
        return Arrays.stream(words).filter(word -> !word.isEmpty()).collect(Collectors.joining(", "));
    }

    /** Who the game is against, or what an event is called. It follows what the notice is about. */
    private static String named(Plan plan) {
        String opponent = plan.kind().equals("game") ? plan.opponent().trim() : "";
        return opponent.isEmpty() ? plan.title().trim() : opponent;
    }

    private static String whenAndWhere(Plan plan) {
        return listed(GameTime.noticeWhen(plan, plan.start()), rink(plan));
    }

    private static String intervalAndPlace(Plan plan) {
        String from = GameTime.noticeClock(plan, plan.start());
        String to = GameTime.noticeStep(plan, plan.end());
        // "8:15 to 9:15 PM" says the half of the day once.
        for (String half : new String[]{" AM", " PM"}) {
            if (from.endsWith(half) && to.endsWith(half)
                    && GameTime.noticeDay(plan, plan.end()).equals(GameTime.noticeDay(plan, plan.start()))) {
                from = from.substring(0, from.length() - half.length());
            }
        }
        return listed(GameTime.noticeDay(plan, plan.start()) + ", " + from + " to " + to, rink(plan));
    }

    private String revisedTime(int label, Plan plan, long time, long old) {
        String current = context.getString(label, GameTime.noticeStep(plan, time));
        if (time == old || old <= 0) return current;
        return current + "\n" + context.getString(R.string.change_was, GameTime.noticeStep(plan, old));
    }

    /** What holds now, then only what it was, on its own line. */
    private String movedWords(Plan plan, Plan old) {
        boolean ends = plan.start() == old.start() && plan.zone().equals(old.zone()) && plan.end() != old.end();
        String now = ends ? GameTime.noticeDay(plan, plan.start()) + ", "
                + context.getString(R.string.change_end, GameTime.noticeStep(plan, plan.end()))
                : GameTime.noticeWhen(plan, plan.start());
        List<String> was = new ArrayList<>();
        if (ends) was.add(GameTime.noticeStep(old, old.end()));
        else if (plan.start() != old.start() || !plan.zone().equals(old.zone())) {
            was.add(GameTime.noticeDay(old, old.start()).equals(GameTime.noticeDay(plan, plan.start()))
                    ? GameTime.noticeClock(old, old.start()) : GameTime.noticeWhen(old, old.start()));
        }
        String rink = rink(plan);
        if (!rink(old).isEmpty() && !rink(old).equals(rink)) was.add(RinkWords.former(rink, old.place()));
        String words = listed(now, rink);
        return was.isEmpty() ? words : words + "\n" + context.getString(R.string.change_was, String.join(", ", was));
    }

    /** The title names what it is, never who it is against. */
    private String titled(int form, Plan plan) {
        int noun = switch (plan.kind()) {
            case "game" -> R.string.noun_game;
            case "practice" -> R.string.noun_practice;
            case "ice" -> R.string.noun_ice;
            case "event" -> R.string.noun_event;
            default -> 0;
        };
        String words = context.getString(form, noun == 0 ? "" : context.getString(noun)).trim();
        return words.substring(0, 1).toUpperCase(Locale.getDefault()) + words.substring(1);
    }

    private String leaveBy(Plan plan) {
        String time = GameTime.noticeStep(plan, plan.leave());
        return rink(plan).isEmpty() ? context.getString(R.string.leave_by, time)
                : context.getString(R.string.leave_by_for, time, rink(plan));
    }

    void game(String key, Plan plan, Plan previous, long timeout, boolean ask, boolean trip) {
        String title;
        String body;
        String expanded = null;
        if (previous == null) {
            title = context.getString(R.string.game_answer);
            body = whenAndWhere(plan);
        } else if (plan.cancelled()) {
            title = titled(R.string.cancel_title, previous);
            body = whenAndWhere(previous);
        } else if (previous.cancelled()) {
            title = titled(R.string.restored_title, plan);
            body = intervalAndPlace(plan);
        } else {
            boolean departure = routes.product.equals("stride") && plan.leave() > 0;
            if (trip) {
                title = context.getString(routes.product.equals("stride") ? R.string.trip_changed
                        : R.string.dress_changed);
                expanded = revisedTime(R.string.game_dress, plan, plan.dress(), previous.dress());
                if (departure) {
                    expanded = revisedTime(R.string.game_leave, plan, plan.leave(), previous.leave()) + "\n" + expanded;
                }
                expanded += "\n" + listed(GameTime.noticeDay(plan, plan.start()), rink(plan));
                body = expanded;
            } else {
                boolean moved = plan.start() != previous.start() || !plan.zone().equals(previous.zone());
                title = moved ? titled(R.string.change_start, plan)
                        : !plan.place().equals(previous.place()) ? context.getString(R.string.change_rink)
                        : titled(R.string.change_ends, plan);
                // A collapsed notification can show just one line, so what holds now comes first.
                body = movedWords(plan, previous);
                expanded = body;
                if (departure) {
                    expanded += "\n" + context.getString(R.string.game_leave, GameTime.noticeStep(plan, plan.leave()));
                } else if (!routes.product.equals("stride") && plan.dress() > 0) {
                    expanded += "\n" + context.getString(R.string.game_dress, GameTime.noticeStep(plan, plan.dress()));
                }
            }
        }
        Plan game = plan.cancelled() && previous != null ? previous : plan;
        String[] told = (expanded == null ? body : expanded).split("\n", 2);
        NotificationCompat.BigTextStyle style = new NotificationCompat.BigTextStyle();
        style.bigText(told[0] + "\n" + named(game) + (told.length > 1 ? "\n" + told[1] : ""));
        // A collapsed notification runs lines together, so it gets the first alone: the new time, whole.
        body = listed(body.split("\n", 2)[0], named(game));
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
                .setContentText(listed(leaveBy(plan), named(plan)));
        directions(builder, plan, key);
        post(key, LEAVE, builder);
    }

    void skates(String key, String guild, DeviceMessage.Skates pair, long timeout) {
        String path = routes.root + "/sharpening?guild=" + guild + "&skates=log&pair=" + pair.id();
        String body = context.getResources().getQuantityString(R.plurals.skate_count, pair.count(), pair.count());
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, ROUTINE)
                .setSmallIcon(R.drawable.app_mark).setContentTitle(context.getString(R.string.sharpening_due))
                .setContentText(pair.name() + ", " + body)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setAutoCancel(true)
                .setTimeoutAfter(Math.max(1, timeout)).setContentIntent(open(path, key))
                .addAction(action(R.string.log_skate, open(path, key)));
        post(key, SKATES, builder);
    }

    void duty(String key, Plan plan, String ticket, long timeout) {
        String body = listed(String.join(", ", plan.duties()), named(plan) + " " + GameTime.noticeClock(plan, plan.start()));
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

    private PendingIntent trip(String key, GameDay.Task task) {
        Intent intent = GameLookupActivity.trip(context, key, task);
        return PendingIntent.getActivity(context, key.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE);
    }

    private String time(Plan plan, GameDay.Step step, boolean use24, boolean primary) {
        int label = switch (step.stage()) {
            case PACK -> R.string.pack_at;
            case LEAVE -> primary ? R.string.leave_by : R.string.game_leave;
            case ARRIVE -> primary ? R.string.arrive_by : R.string.game_arrive;
            case DRESS -> R.string.game_dress;
            case START -> plan.kind().equals("practice") ? R.string.practice_at : R.string.puck_drop;
            case END -> primary ? R.string.scheduled_end : R.string.game_end;
            case HEAD_HOME -> R.string.head_home;
            case HOME -> R.string.home_around;
        };
        return context.getString(label, GameTime.timeline(plan, step.time(), use24));
    }

    /** One slat for each step to puck drop: done, next, to come. Never a simulated location or a driven distance. */
    private ProgressStyle milestones(GameDay day) {
        ProgressStyle style = new ProgressStyle().setStyledByProgress(false).setProgress(day.completed() * SLAT)
                .setProgressTrackerIcon(IconCompat.createWithResource(context, R.drawable.live_mark))
                .setProgressEndIcon(IconCompat.createWithResource(context, R.drawable.live_puck));
        for (int i = 0; i < day.milestones(); i++) {
            int color = i < day.completed() ? R.color.live_done : i == day.completed() ? R.color.accent : R.color.live_ahead;
            style.addProgressSegment(new ProgressStyle.Segment(SLAT).setId(i + 1).setColor(context.getColor(color)));
        }
        return style;
    }

    private String supporting(Plan plan, GameDay day, boolean use24) {
        long drive = plan.headHome() >= plan.end() && plan.headHome() < plan.back()
                ? (plan.back() - plan.headHome()) / DeviceMessage.MINUTE : 0;
        if (day.target().stage() == GameDay.Stage.HOME && drive > 0) {
            return context.getString(R.string.planned_drive, drive);
        }
        StringBuilder body = new StringBuilder();
        for (GameDay.Step step : day.supporting()) {
            if (body.length() > 0) body.append(", ");
            body.append(time(plan, step, use24, false));
        }
        if (day.target().stage() == GameDay.Stage.HEAD_HOME && drive > 0) {
            body.append(", ").append(context.getString(R.string.drive_duration, drive));
        }
        if (day.target().stage() == GameDay.Stage.DRESS && plan.kind().equals("game")) {
            long warmup = (plan.start() - plan.dress()) / DeviceMessage.MINUTE;
            if (warmup > 0) body.append(", ").append(context.getString(R.string.warmup_duration, warmup));
        }
        return body.toString();
    }

    private boolean compact() {
        var config = context.getResources().getConfiguration();
        return Math.min(400, config.screenWidthDp) < 360 * config.fontScale;
    }

    private String arrivals(Roll counts) {
        return context.getString(R.string.roll_arrivals, counts.arrived(), counts.expected());
    }

    private String coverage(Roll counts, boolean brief) {
        String goalies = context.getResources().getQuantityString(R.plurals.roll_goalies,
                counts.goalies(), counts.goalies());
        if (counts.shortfall() <= 0) return goalies;
        String shortage = context.getString(R.string.roll_short, counts.shortfall());
        return brief ? shortage : shortage + ", " + goalies;
    }

    private static String lines(String first, String next) {
        return next.isEmpty() || next.equals(first) ? first : first + "\n" + next;
    }

    private void tripCard(NotificationCompat.Builder builder, String key, Plan plan, GameDay day, Snapshot snapshot,
            String night) {
        boolean use24 = DateFormat.is24HourFormat(context);
        String title = time(plan, day.target(), use24, true);
        String body = supporting(plan, day, use24);
        LiveNotice notice = LiveNotice.player(context, plan, day, night, snapshot.skates());
        String text = notice.text().isEmpty() ? body : notice.text();
        boolean bar = Build.VERSION.SDK_INT >= 36 && day.showProgress();
        if (bar && day.target().stage() != GameDay.Stage.START) {
            // The bar ends at puck drop, and a bar has no words of its own.
            String drop = time(plan, day.steps().get(day.milestones() - 1), use24, false);
            text = notice.text().isEmpty() ? drop : lines(text, drop);
        }
        // Inexact alarms can be late in Doze. Keep absolute targets instead of a negative timer.
        builder.setContentTitle(notice.title()).setContentText(text).setShowWhen(false)
                .setContentIntent(trip(key, GameDay.Task.GAME))
                .setShortCriticalText(GameTime.chip(plan, day.target().time(), use24))
                .setColor(context.getColor(R.color.widget_ground))
                // A locked phone keeps the times alone: no opponent, room, jersey or beer.
                .setPublicVersion(new NotificationCompat.Builder(context, LIVE).setSmallIcon(R.drawable.app_mark)
                        .setContentTitle(title).setContentText(body).setShowWhen(false)
                        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC).build());
        if (bar) {
            builder.setStyle(milestones(day));
        } else {
            builder.setStyle(new NotificationCompat.BigTextStyle().bigText(lines(text, body)));
        }
        tripActions(builder, key, plan, day, !snapshot.skates().isEmpty(), notice.moved());
    }

    /** The iPhone card's round buttons, in its order. */
    private void tripActions(NotificationCompat.Builder builder, String key, Plan plan, GameDay day,
            boolean skates, boolean moved) {
        GameDay.Stage stage = day.target().stage();
        boolean map = day.directions() && !plan.place().trim().isEmpty();
        List<GameDay.Task> tasks = new ArrayList<>();
        if (moved && stage != GameDay.Stage.END) {
            tasks.add(GameDay.Task.RINK);
            tasks.add(GameDay.Task.GAME);
        } else {
            switch (stage) {
                case PACK, LEAVE -> tasks.add(GameDay.Task.BAG);
                case ARRIVE, DRESS, START, END -> tasks.add(GameDay.Task.RINK);
                case HEAD_HOME, HOME -> tasks.add(skates ? GameDay.Task.SKATES : GameDay.Task.GAME);
            }
            if (map) tasks.add(GameDay.Task.MAP);
            else if (stage == GameDay.Stage.DRESS || stage == GameDay.Stage.START || stage == GameDay.Stage.END) {
                tasks.add(GameDay.Task.GAME);
            }
        }
        // The standard Android template shares one row between all three actions.
        boolean compact = tasks.size() > 1 && compact();
        for (GameDay.Task task : tasks) {
            int label = switch (task) {
                case BAG -> compact ? R.string.my_bag : R.string.pack_bag;
                case RINK -> compact ? R.string.rink : R.string.rink_details;
                case SKATES -> R.string.skate_log;
                case MAP -> compact ? R.string.map : R.string.directions;
                case GAME -> R.string.open_game;
                default -> throw new IllegalArgumentException("Unknown game task");
            };
            // The body of the notice already opens the game; the button needs its own intent.
            PendingIntent tap = task != GameDay.Task.GAME ? trip(key, task) : PendingIntent.getActivity(context,
                    key.hashCode() + 1, GameLookupActivity.trip(context, key, task), PendingIntent.FLAG_IMMUTABLE);
            builder.addAction(action(label, tap));
        }
    }

    private NotificationCompat.Builder ongoing(String key, long timeout, long cutoff, boolean promote) {
        PendingIntent dismiss = ReminderReceiver.tap(context, ReminderReceiver.UNPIN, key,
                cutoff > 0 ? Long.toString(cutoff) : "");
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, LIVE)
                .setSmallIcon(R.drawable.app_mark).setTimeoutAfter(Math.max(1, timeout))
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setOngoing(true).setOnlyAlertOnce(true).setDeleteIntent(dismiss);
        if (promote && NotificationManagerCompat.from(context).canPostPromotedNotifications()) {
            builder.setRequestPromotedOngoing(true);
        }
        return builder;
    }

    private void postFollow(String key, NotificationCompat.Builder builder) {
        builder.addAction(action(R.string.end_following, ReminderReceiver.tap(context, ReminderReceiver.UNPIN, key, "")));
        post(key, FOLLOW, builder);
    }

    void followTeam(String key, Plan plan, long now, long checked, long timeout, TeamDay day, String night) {
        TeamCard card = TeamCard.render(context, plan, day, checked, now);
        String body = card.schedule();
        String expanded = body;
        if (day.fresh()) {
            // Keep the observation time visible even in a one-line notification. Under
            // large text the full figures and rink deadline get their own lines.
            String detail = card.detail().isEmpty() ? card.schedule() : card.detail().replace(" · ", ", ");
            boolean split = compact() || detail.length() > 19;
            body = split ? card.asOf() : card.asOf() + ", " + detail;
            expanded = split ? card.asOf() + "\n" + detail : body;
            if (!card.detail().isEmpty()) expanded += "\n" + card.schedule();
        }
        LiveNotice notice = LiveNotice.team(context, plan, day, card, night, now);
        String text = notice.text().isEmpty() ? card.schedule() : notice.text();
        NotificationCompat.Builder builder = ongoing(key, timeout, day.until(), day.promote())
                .setContentTitle(notice.title()).setContentText(text).setShowWhen(false)
                .setContentIntent(trip(key, GameDay.Task.GAME))
                .setShortCriticalText(card.chip())
                .setColor(context.getColor(R.color.widget_ground))
                // No bar: under a count it would be read as the count.
                .setStyle(new NotificationCompat.BigTextStyle().bigText(
                        notice.title().equals(card.schedule()) ? text : lines(text, card.schedule())))
                .setPublicVersion(new NotificationCompat.Builder(context, LIVE).setSmallIcon(R.drawable.app_mark)
                        .setContentTitle(card.title()).setContentText(body).setShowWhen(false)
                        .setStyle(new NotificationCompat.BigTextStyle().bigText(expanded))
                        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC).build())
                .addAction(action(card.action(), trip(key, day.task())));
        postFollow(key, builder);
    }

    void follow(String key, Plan plan, long now, Snapshot snapshot, long timeout, GameDay day, long countsUntil,
            String night) {
        boolean fresh = countsUntil > 0;
        NotificationCompat.Builder builder = ongoing(key, timeout, countsUntil, day == null ? fresh : day.promote(now));
        if (day == null) {
            // A Roll call started by an older client stays focused on that task until confirmation.
            Roll counts = plan.roll();
            boolean use24 = DateFormat.is24HourFormat(context);
            PendingIntent review = open(plan.path() + "&tab=roll", key);
            builder.setContentTitle(fresh ? context.getString(R.string.roll_title,
                            GameTime.timeline(plan, snapshot.at(), use24)) : context.getString(R.string.roll_call))
                    .setContentIntent(review)
                    .setContentText(fresh ? arrivals(counts) + ", " + coverage(counts, compact())
                            : context.getString(R.string.scheduled_end,
                            GameTime.timeline(plan, plan.end(), use24)))
                    .setShortCriticalText(fresh ? counts.arrived() + "/" + counts.expected()
                            : GameTime.chip(plan, plan.end(), use24))
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .addAction(action(R.string.roll_review, review));
        } else {
            tripCard(builder, key, plan, day, snapshot, night);
        }
        postFollow(key, builder);
    }
}
