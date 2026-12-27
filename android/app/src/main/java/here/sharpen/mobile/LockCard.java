package here.sharpen.mobile;

import android.app.PendingIntent;
import android.content.Context;
import android.text.format.DateFormat;
import android.widget.RemoteViews;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Roll;
import here.sharpen.mobile.GameDay.Stage;
import here.sharpen.mobile.GameDay.Step;
import here.sharpen.mobile.WidgetSurface.Action;
import here.sharpen.mobile.WidgetSurface.Figure;
import here.sharpen.mobile.WidgetSurface.Page;
import here.sharpen.mobile.WidgetSurface.Row;
import java.util.List;

/** Only public words, clocks and aggregates cross into RemoteViews, including its spoken text. */
record LockCard(Context context, PendingIntent tap, Figure figure, Facts facts, String smallDate,
                int task, boolean training) {
    /** What stands beside the figure: its day, the next clock, and that one's day when it is another. */
    record Facts(String title, String focus, String detail) {}

    private static final boolean STRIDE = BuildConfig.PRODUCT.equals("stride");

    private static LockCard launcher(Context context, PendingIntent tap, int label) {
        String app = context.getString(R.string.app_name);
        String action = label == 0 ? context.getString(R.string.widget_lock) : context.getString(label);
        String title = label == 0 ? context.getString(R.string.open_app, app) : app;
        return new LockCard(context, tap, new Figure("", action), new Facts(title, "", ""),
                "", 0, label == R.string.widget_training);
    }

    static LockCard build(Context context, WidgetFeed feed, PendingIntent tap) {
        if (feed == null) return launcher(context, tap, 0);
        if (STRIDE && feed.kind() == WidgetKind.TEAM) {
            if (feed.game() == null) return launcher(context, tap, R.string.widget_team);
            return launcher(context, tap, LockWidget.kit(feed) == WidgetLink.BAG ? R.string.pack_bag : R.string.rink_details);
        }
        if (feed.game() == null && feed.kind() != WidgetKind.TRAINING) return launcher(context, tap, 0);
        return switch (feed.kind()) {
            case TRAINING -> launcher(context, tap, R.string.widget_training);
            case TEAM -> roll(context, tap, feed);
            case SCHEDULE -> schedule(context, tap, feed);
            case NEXT -> next(context, tap, feed);
        };
    }

    private static LockCard schedule(Context context, PendingIntent tap, WidgetFeed feed) {
        Plan first = feed.game();
        boolean playing = first.start() <= feed.now();
        Plan second = feed.games().size() >= 2 ? feed.games().get(1) : null;
        return clock(context, tap, first, playing ? R.string.widget_end : start(first),
                playing ? first.end() : first.start(), second, second == null ? 0 : start(second),
                second == null ? 0 : second.start());
    }

    private static LockCard next(Context context, PendingIntent tap, WidgetFeed feed) {
        Plan game = feed.game();
        long now = feed.now();
        if (now >= game.start()) {
            return clock(context, tap, game, R.string.widget_end, game.end(), null, 0, 0);
        }
        if (!STRIDE) {
            TeamDay day = TeamDay.at(game, now, feed.checked());
            if (day == null) return launcher(context, tap, 0);
            if (day.shortfall() > 0) return roll(context, tap, feed);
            if (day.phase() == TeamDay.Phase.REPLIES) {
                return clock(context, tap, game, R.string.widget_lock_roll, TeamDay.rollOpens(game),
                        game, start(game), game.start());
            }
        } else if (game.confirmed()) {
            GameDay day = GameDay.at(game, now);
            if (day != null) {
                Step primary = day.target();
                Step secondary = day.steps().get(day.completed() + 1);
                return clock(context, tap, game, stage(game, primary.stage()), primary.time(),
                        game, stage(game, secondary.stage()), secondary.time());
            }
        }
        return clock(context, tap, game, start(game), game.start(), game, R.string.widget_end, game.end());
    }

    private static int start(Plan game) {
        return game.kind().equals("practice") ? R.string.widget_practice : R.string.widget_game;
    }

    private static int stage(Plan game, Stage stage) {
        return switch (stage) {
            case PACK -> R.string.widget_pack;
            case LEAVE -> R.string.widget_leave;
            case ARRIVE -> R.string.widget_arrive;
            case DRESS -> R.string.widget_dressed;
            case START -> start(game);
            default -> R.string.widget_end;
        };
    }

    private static LockCard clock(Context context, PendingIntent tap, Plan game, int label, long at,
                                  Plan other, int next, long then) {
        boolean use24 = DateFormat.is24HourFormat(context);
        String pattern = use24 ? "H:mm" : "h:mm a";
        String date = GameTime.day(game, at);
        CharSequence value = WidgetCard.styledTime(game, at, use24, GameTime.format(game, at, pattern));
        String second = "", day = "";
        if (other != null) {
            String otherDate = GameTime.day(other, then);
            if (!otherDate.equals(date)) day = otherDate;
            second = context.getString(next) + " " + GameTime.format(other, then, pattern);
        }
        return new LockCard(context, tap, new Figure(context.getString(label), value),
                new Facts(date, second, day), GameTime.format(game, at, "EEE d"), 0, false);
    }

    private static LockCard roll(Context context, PendingIntent tap, WidgetFeed feed) {
        Plan game = feed.game();
        TeamDay day = TeamDay.at(game, feed.now(), feed.checked());
        if (day == null) return launcher(context, tap, 0);
        int task = switch (day.phase()) {
            case REPLIES -> R.string.check_replies;
            case ROLL -> R.string.check_arrivals;
            case BENCH -> day.fresh() && !game.bench().isEmpty() ? R.string.review_lineup : R.string.check_team;
            case AFTER -> R.string.review_wrap_up;
        };
        if (!day.fresh() || day.phase() != TeamDay.Phase.REPLIES && day.phase() != TeamDay.Phase.ROLL) {
            return launcher(context, tap, task);
        }
        Roll roll = game.roll();
        boolean arrivals = day.phase() == TeamDay.Phase.ROLL;
        String asOf = context.getString(R.string.roll_as_of,
                GameTime.timeline(game, feed.checked(), DateFormat.is24HourFormat(context)));
        var words = context.getResources();
        String goalies = roll.goalies() > 0 ? arrivals ? TeamCard.coverage(words, roll)
                : words.getQuantityString(R.plurals.roll_goalies, roll.goalies(), roll.goalies())
                : game.kind().equals("game") ? context.getString(R.string.no_goalie_confirmed) : "";
        Figure count;
        String detail = "";
        if (day.shortfall() > 0) {
            count = new Figure(context.getString(R.string.widget_short), String.valueOf(day.shortfall()));
            detail = words.getQuantityString(R.plurals.team_here, roll.arrived(), roll.arrived(), roll.expected());
        } else if (arrivals) {
            count = new Figure(context.getString(R.string.widget_here),
                    WidgetSurface.suffix(roll.arrived(), " of " + roll.expected()), 0, roll.arrived(), roll.expected());
            if (roll.missing() > 0) detail = words.getQuantityString(R.plurals.to_reply, roll.missing(), roll.missing());
        } else if (roll.missing() > 0) {
            count = new Figure(context.getString(R.string.widget_replies), String.valueOf(roll.missing()));
            detail = words.getQuantityString(R.plurals.team_expected, roll.expected(), roll.expected());
        } else {
            count = new Figure(context.getString(R.string.widget_expected), String.valueOf(roll.expected()));
        }
        String title = goalies.isEmpty() ? context.getString(R.string.roll_call) : goalies;
        return new LockCard(context, tap, count, new Facts(asOf, title, detail), "", task, false);
    }

    RemoteViews fit(int width, int height) {
        float scale = Math.max(1, context.getResources().getConfiguration().fontScale);
        boolean wide = width >= 228 || width >= 166 && height < 82;
        float room = height / scale;
        // Never detach a count from its observation time or a shortage from the goalie warning.
        if (task != 0 && (width / scale < (wide ? 236 : 144) || room < (wide ? 82 : 110))) {
            return launcher(context, tap, task).fit(width, height);
        }
        Figure main = figure;
        Facts said = facts;
        if (!smallDate.isEmpty()) {
            // One cell holds the clock alone, so its day goes with its name.
            if (!wide && (room < 100 || width < 100)) {
                main = new Figure(figure.label() + " " + smallDate, figure.value());
            }
            float space = (wide ? width * 0.5f - 24 : width - 52) / scale;
            // Keep each deadline with its own date, especially on overnight trips.
            boolean second = facts.detail().isEmpty() || room >= (wide ? 78 : 146);
            said = new Facts(WidgetBoard.fitted(facts.title(), 12, space, true) >= 10 ? facts.title() : smallDate,
                    second ? facts.focus() : "", second ? facts.detail() : "");
        }
        List<Row> rows = tap == null
                ? WidgetSurface.some(new Row(0, context.getString(R.string.widget_sample)), new Row(0, said.title()), new Row(0, said.focus()))
                : WidgetSurface.some(new Row(0, said.title()), new Row(0, said.focus()), new Row(0, said.detail()));
        // Do not reuse the Home Screen feed. Even the accessibility fallback can only see these facts.
        WidgetFeed blank = WidgetFeed.empty(training ? WidgetKind.TRAINING : WidgetKind.NEXT);
        Page page = new Page(main, rows, List.of(), new Action(0, tap), null);
        return new WidgetLayout(context, blank, tap == null, width, height).fit(page, null, null);
    }
}
