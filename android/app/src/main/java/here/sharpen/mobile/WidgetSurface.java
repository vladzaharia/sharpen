package here.sharpen.mobile;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.format.DateFormat;
import android.text.style.RelativeSizeSpan;
import android.widget.RemoteViews;
import here.sharpen.mobile.DeviceMessage.Away;
import here.sharpen.mobile.DeviceMessage.Favorite;
import here.sharpen.mobile.DeviceMessage.Ice;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Roll;
import here.sharpen.mobile.DeviceMessage.Training;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONObject;

/** Build one set of facts and scope-checked destinations for all the launcher's suggested sizes. */
final class WidgetSurface {
    record Figure(String label, CharSequence value, String note, int sweater, int progress, int total) {
        Figure(String label, CharSequence value, String note) { this(label, value, note, 0, 0, 0); }
    }
    record Summary(String title, String focus, String detail, String extra) {}
    record Row(String key, String title, String value, PendingIntent tap) {
        Row(String title, String value) { this("", title, value, null); }
    }
    record Action(int label, PendingIntent tap) {}
    record Page(Figure figure, Summary summary, List<Row> rows, Action primary, Action secondary) {}

    private final Context context;
    private final int id;
    private final WidgetFeed feed;
    private final boolean example;
    private final boolean use24;
    private final Plan game;
    private final WidgetBoard next;
    private final Page page;
    private String drawing = "";
    private Bitmap diagram;

    WidgetSurface(Context context, int id, WidgetFeed feed, boolean example) {
        this.context = context;
        this.id = id;
        this.feed = feed;
        this.example = example;
        use24 = DateFormat.is24HourFormat(context);
        game = feed.game();
        next = feed.kind() == WidgetKind.NEXT ? nextGame() : null;
        if (next != null) page = nextPage();
        else if (feed.snapshot() == null && !example) page = openApp();
        else if (feed.kind() == WidgetKind.TRAINING) page = training();
        else if (game == null) page = emptySchedule();
        else if (feed.kind() == WidgetKind.SCHEDULE) page = schedule();
        else page = game.captain() ? team() : kit();
    }

    RemoteViews fit(int width, int height) {
        // Decode at most once per update even when a foldable requests many launcher sizes.
        if (!drawing.isEmpty() && width >= 228 && height >= 202) {
            diagram = WidgetDrills.diagram(context.getAssets(), drawing);
            drawing = "";
        }
        return new WidgetLayout(context, feed, example, width, height).fit(page, next, diagram);
    }

    private String word(int id, Object... args) { return context.getString(id, args); }

    private String plural(int id, int value) {
        return context.getResources().getQuantityString(id, value, value);
    }

    private PendingIntent pending(Intent intent) {
        if (example || intent == null) return null;
        return PendingIntent.getActivity(context, id, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    private PendingIntent home() {
        return pending(GameShortcuts.link(context, new Routes(BuildConfig.PRODUCT), "/"));
    }

    private String key(Plan plan) {
        return example ? "" : HockeyLink.hash(feed.snapshot().scope() + ":" + plan.id());
    }

    private PendingIntent link(WidgetLink action, Plan plan) {
        if (example) return null;
        String hash = plan == null ? action.key(feed.snapshot(), feed.training()) : key(plan);
        return pending(GameLookupActivity.widget(context, hash, action));
    }

    private Action trainingAction(int label, WidgetLink target) {
        return new Action(label, link(target, null));
    }

    private Page openApp() {
        String title = word(feed.kind().label);
        return new Page(new Figure("", title, ""), new Summary(word(R.string.open_app, word(R.string.app_name)),
                "", "", ""), List.of(), new Action(0, home()), null);
    }

    private Page emptySchedule() {
        return new Page(new Figure("", word(feed.kind().label), ""),
                new Summary(word(R.string.no_game), "", "", ""), List.of(),
                new Action(R.string.calendar, link(WidgetLink.SCHEDULE, null)), null);
    }

    private WidgetBoard nextGame() {
        WidgetCard card = WidgetCard.at(context, game, feed.now(), feed.checked());
        if (game == null) {
            return new WidgetBoard(context, null, word(R.string.open_app, word(R.string.app_name)), card, home(), null);
        }
        PendingIntent open = game.captain() ? pending(GameLookupActivity.team(context, key(game)))
                : link(WidgetLink.GAME, game);
        PendingIntent action = null;
        if (game.captain()) action = open;
        else if (card.action() == R.string.rink_details) action = pending(GameLookupActivity.widgetRink(context, key(game)));
        else if (card.action() == R.string.directions) action = pending(GameLookupActivity.directions(context, key(game), game));
        else if (card.action() == R.string.roll_call) action = link(WidgetLink.ROLL, game);
        return new WidgetBoard(context, game, game.title(), card, open, action);
    }

    private Page nextPage() {
        if (game == null) return openApp();
        WidgetCard card = next.card();
        Figure figure = card.phase().isEmpty() ? new Figure("", card.displayValue(true), card.hint())
                : new Figure(card.phase(), card.value(), "");
        List<Row> rows = game.captain() ? coverage() : times(true);
        return new Page(figure, new Summary(game.team(), card.detail(), when(), ""), rows,
                new Action(0, next.open()), null);
    }

    private String when() { return GameTime.widgetDate(game, true, false, use24); }

    private String time(long at) { return GameTime.timeline(game, at, use24); }

    private void deadline(List<Row> rows, int label, long at) {
        if (at > feed.now()) rows.add(new Row(word(label), time(at)));
    }

    private List<Row> times(boolean nextGame) {
        if (!game.confirmed()) return List.of();
        List<Row> rows = new ArrayList<>();
        if (!nextGame || feed.now() < GameDay.opens(game)) {
            if (nextGame) deadline(rows, R.string.widget_pack, game.pack());
            deadline(rows, R.string.widget_leave, game.leave());
        }
        if (!nextGame || feed.now() < game.leave()) deadline(rows, R.string.widget_arrive, game.arrive());
        if (!nextGame || feed.now() < game.arrive()) deadline(rows, R.string.widget_dressed, game.dress());
        if (feed.now() < game.start()) deadline(rows, R.string.widget_end, game.end());
        if (!game.place().isEmpty() && (!nextGame || !game.place().equals(next.card().hint()))) {
            rows.add(new Row(word(R.string.widget_rink), game.place(), "", null));
        }
        return rows;
    }

    private Page schedule() {
        String day = GameTime.format(game, game.start(), "EEE");
        String month = GameTime.format(game, game.start(), "MMM");
        String date = GameTime.format(game, game.start(), "d");
        String clock = GameTime.format(game, game.start(), use24 ? "H:mm z" : "h:mm a z");
        List<Row> rows = new ArrayList<>();
        for (int i = 1; i < Math.min(9, feed.games().size()); ++i) {
            Plan item = feed.games().get(i);
            String title = item.title();
            if (!game.group().equals(item.group()) && !item.team().isEmpty() && !title.contains(item.team())) {
                title = item.team() + " · " + title;
            }
            String clockTime = GameTime.timeline(item, item.start(), use24);
            if (!item.zone().equals(game.zone())) clockTime += " " + GameTime.format(item, item.start(), "z");
            rows.add(new Row(GameTime.format(item, item.start(), "MMM d"), title, clockTime, link(WidgetLink.GAME, item)));
        }
        String team = game.title().contains(game.team()) ? "" : game.team();
        String detail = game.kind().equals("practice") && team.isEmpty()
                && !game.title().equalsIgnoreCase(word(R.string.widget_practice)) ? word(R.string.widget_practice) : team;
        return new Page(new Figure(day, date, month), new Summary(game.title(), clock, detail, game.place()), rows,
                new Action(R.string.open_game, link(WidgetLink.GAME, game)),
                new Action(R.string.calendar, link(WidgetLink.SCHEDULE, null)));
    }

    private Page kit() {
        int shirt = WidgetBoard.sweater(context, game);
        String label = shirt == R.drawable.widget_dark_jersey ? word(R.string.widget_dark)
                : shirt == R.drawable.widget_light_jersey ? word(R.string.widget_light) : game.jersey().trim();
        String duty = GameLabels.duties(context, game.duties());
        String note = game.pack() > feed.now() ? word(R.string.game_pack, time(game.pack())) : "";
        Figure figure = label.isEmpty() ? new Figure("", word(R.string.widget_team), note)
                : new Figure(word(R.string.widget_jersey), label, note, shirt, 0, 0);
        List<Row> rows = times(false);
        Action bag = new Action(R.string.pack_bag, link(WidgetLink.BAG, game));
        Action rink = new Action(R.string.rink_details, link(WidgetLink.RINK, game));
        boolean dressed = game.arrive() > 0 && feed.now() >= game.arrive() || feed.now() >= game.start();
        return new Page(figure, new Summary(game.title(), duty, when(), ""), rows,
                dressed ? rink : bag, dressed ? bag : rink);
    }

    private String goalies(Roll roll, boolean arrivals) {
        if (roll.goalies() == 0) return game.kind().equals("game") ? word(R.string.no_goalie_confirmed) : "";
        return arrivals ? TeamCard.coverage(context.getResources(), roll) : plural(R.plurals.roll_goalies, roll.goalies());
    }

    private List<Row> coverage() {
        List<Row> rows = new ArrayList<>();
        TeamDay day = TeamDay.at(game, feed.now(), feed.checked());
        if (day != null && day.fresh() && day.phase() == TeamDay.Phase.ROLL) {
            Roll roll = game.roll();
            rows.add(new Row(word(R.string.widget_replies), String.valueOf(roll.missing())));
            if (roll.goalies() > 0) rows.add(new Row(word(R.string.widget_expected),
                    plural(R.plurals.roll_goalies, roll.goalies())));
        }
        deadline(rows, R.string.widget_end, game.end());
        if (!game.place().isEmpty()) rows.add(new Row(word(R.string.widget_rink), game.place(), "", null));
        return rows;
    }

    private Page team() {
        TeamDay day = TeamDay.at(game, feed.now(), feed.checked());
        if (day == null) return emptySchedule();
        TeamCard status = TeamCard.render(context, game, day, feed.checked(), feed.now());
        Figure figure = new Figure("", status.title(), status.asOf());
        List<Row> rows = new ArrayList<>();
        String focus = status.detail(), detail = when();
        if (day.fresh() && (day.phase() == TeamDay.Phase.REPLIES || day.phase() == TeamDay.Phase.ROLL)) {
            Roll roll = game.roll();
            boolean here = day.phase() == TeamDay.Phase.ROLL;
            figure = here ? new Figure(word(R.string.widget_here), suffix(roll.arrived(), " / " + roll.expected()),
                    status.asOf(), 0, roll.arrived(), roll.expected())
                    : new Figure(word(R.string.widget_expected), String.valueOf(roll.expected()), status.asOf());
            focus = goalies(roll, here);
            String missing = plural(R.plurals.to_reply, roll.missing());
            detail = missing;
            if (day.shortfall() > 0) {
                // A league minimum is independent of goalie coverage or the number still to reply.
                figure = new Figure(word(R.string.widget_short), String.valueOf(day.shortfall()), status.asOf());
                detail = context.getResources().getQuantityString(R.plurals.team_here,
                        roll.arrived(), roll.arrived(), roll.expected());
                rows.add(new Row(word(R.string.widget_replies), String.valueOf(roll.missing())));
            }
            if (here && roll.goalies() > 0) {
                rows.add(new Row(word(R.string.widget_expected), plural(R.plurals.roll_goalies, roll.goalies())));
            }
        }
        deadline(rows, R.string.widget_end, game.end());
        if (!game.place().isEmpty()) rows.add(new Row(word(R.string.widget_rink), game.place(), "", null));
        return new Page(figure, new Summary(game.title(), focus, detail, detail.equals(when()) ? "" : when()), rows,
                new Action(status.action(), pending(GameLookupActivity.team(context, key(game)))), null);
    }

    static CharSequence suffix(int value, String qualifier) {
        String number = Integer.toString(value);
        SpannableString result = new SpannableString(number + qualifier);
        result.setSpan(new RelativeSizeSpan(0.48f), number.length(), result.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return result;
    }

    private String partners(Ice ice) {
        int skaters = ice.people() - (ice.goalie() ? 1 : 0);
        if (skaters == 0) return word(R.string.widget_goalie);
        String players = plural(R.plurals.widget_skaters, skaters);
        return ice.goalie() ? word(R.string.widget_with_goalie, players) : players;
    }

    private Page training() {
        Training team = feed.training();
        String name = example ? word(R.string.widget_sample_training) : team == null ? word(R.string.app_name) : team.team();
        Action library = trainingAction(R.string.widget_ice, WidgetLink.ON_ICE);
        Action plan = trainingAction(R.string.widget_open_plan, WidgetLink.PLAN);
        Action favorite = trainingAction(R.string.widget_favorite, WidgetLink.FAVORITE);
        boolean automatic = feed.mode() == TrainingMode.NEXT;
        boolean workout = feed.mode() == TrainingMode.WORKOUT;
        if (team != null && team.plus() && (automatic || workout) && team.away() != null) {
            Away away = team.away();
            String observed = DateTimeFormatter.ofPattern(use24 ? "EEE H:mm" : "EEE h:mm a", Locale.getDefault())
                    .withZone(ZoneId.systemDefault()).format(Instant.ofEpochMilli(feed.checked()));
            Figure sets = new Figure(word(R.string.widget_set, away.set(), away.sets()), away.reps(),
                    word(R.string.roll_as_of, observed), 0, away.done(), away.total());
            List<Row> rows = new ArrayList<>();
            if (!away.equipment().isEmpty()) rows.add(new Row(word(R.string.widget_equipment), away.equipment(), "", null));
            if (!away.next().isEmpty()) rows.add(new Row(word(R.string.widget_up_next), away.next(), "", null));
            return new Page(sets, new Summary(away.title(), away.move(), context.getResources()
                    .getQuantityString(R.plurals.widget_progress, away.total(), away.done(), away.total()), name), rows, trainingAction(R.string.widget_continue, WidgetLink.WORKOUT),
                    team.ice() == null ? library : plan);
        }
        if (team != null && team.plus() && workout) {
            return new Page(new Figure("", word(R.string.widget_away), ""), new Summary(name,
                    word(R.string.widget_workout), "", ""), List.of(), trainingAction(R.string.widget_away, WidgetLink.AWAY), library);
        }
        if (team != null && (automatic || feed.mode() == TrainingMode.ICE) && team.ice() != null) {
            Ice ice = team.ice();
            if (!example) drawing = WidgetDrills.first(WidgetDrills.catalog(context.getAssets()), ice);
            List<Row> rows = new ArrayList<>();
            for (int i = 0; i < ice.drills().size(); ++i) {
                rows.add(new Row(String.valueOf(i + 1), ice.drills().get(i),
                        ice.durations().isEmpty() ? "" : word(R.string.widget_minutes, ice.durations().get(i)), null));
            }
            Figure figure = new Figure(word(R.string.widget_plan), suffix(ice.minutes(), " " + word(R.string.widget_min)),
                    plural(R.plurals.widget_drills, ice.drills().size()));
            return new Page(figure, new Summary(name, partners(ice), ice.pace(), ""), rows, plan,
                    team.favorite() == null ? library : favorite);
        }
        if (team != null && (automatic || feed.mode() == TrainingMode.FAVORITE) && team.favorite() != null) {
            Favorite drill = team.favorite();
            Figure figure = new Figure(word(R.string.widget_favorite), suffix(drill.minutes(), " " + word(R.string.widget_min)), "");
            JSONObject match = example ? null : WidgetDrills.favorite(WidgetDrills.catalog(context.getAssets()), drill);
            List<Row> rows = new ArrayList<>();
            if (match != null) {
                drawing = match.optString("image");
                String gear = match.optString("gear");
                if (!gear.isEmpty()) rows.add(new Row(word(R.string.widget_equipment), gear, "", null));
            }
            String skill = match == null ? "" : match.optString("skill");
            String players = match == null ? "" : match.optString("players");
            return new Page(figure, new Summary(name, drill.title(), skill, players), rows,
                    trainingAction(R.string.widget_open_drill, WidgetLink.FAVORITE), library);
        }
        var catalog = WidgetDrills.catalog(context.getAssets());
        int count = catalog.length();
        JSONObject sample = catalog.optJSONObject(0);
        if (sample != null) drawing = sample.optString("image");
        String hint = sample == null ? word(R.string.widget_library) : word(R.string.widget_example, sample.optString("title"));
        Figure librarySize = count > 0 ? new Figure("", word(R.string.widget_ice), plural(R.plurals.widget_drills, count))
                : new Figure("", word(R.string.widget_ice), "");
        return new Page(librarySize, new Summary(name, hint, sample == null ? "" : sample.optString("players"), ""),
                List.of(), trainingAction(R.string.widget_drill_list, WidgetLink.ON_ICE),
                team != null && team.plus() ? trainingAction(R.string.widget_away, WidgetLink.AWAY)
                        : trainingAction(R.string.widget_sessions, WidgetLink.SESSIONS));
    }
}
