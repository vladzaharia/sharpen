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
import here.sharpen.mobile.DeviceMessage.Favorite;
import here.sharpen.mobile.DeviceMessage.Ice;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Roll;
import here.sharpen.mobile.DeviceMessage.Training;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

/** Build one set of facts and scope-checked destinations for all the launcher's suggested sizes. */
final class WidgetSurface {
    record Figure(String label, CharSequence value, String note, int sweater, int progress, int total) {
        Figure(String label, CharSequence value, String note) { this(label, value, note, 0, 0, 0); }
    }
    record Summary(String title, String focus, String detail, String extra) {}
    record Row(String key, String title, String value, PendingIntent tap, int icon) {
        Row(String key, String title, String value, PendingIntent tap) { this(key, title, value, tap, 0); }
        Row(String title, String value) { this("", title, value, null, 0); }
    }

    /** Slats with their weights. Those between from and to are lit. Progress is a count, and other bars are a length of time. */
    record Bar(int[] parts, int from, int to, int[] icons, boolean progress) {}

    /** The paint and the signs of a face. A board shows its drill's diagram in place of the paint. */
    record Look(int paint, int[] icons, Bar bar, Row foot, boolean mark, boolean board, PendingIntent open) {
        /** The mark on the app's own colour loses the part drawn in it, so it is drawn whole in ink there. */
        boolean wholeMark() {
            return mark && paint == R.color.accent;
        }
    }

    record Action(int label, PendingIntent tap) {}
    record Page(Figure figure, Summary summary, List<Row> rows, Action primary, Action secondary) {}

    private final Context context;
    private final int id;
    private final WidgetFeed feed;
    private final boolean example;
    private final boolean use24;
    private final Plan game;
    private final WidgetCard card;
    private Look look;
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
        card = feed.kind() == WidgetKind.NEXT ? WidgetCard.at(context, game, feed.now(), feed.checked()) : null;
        if (feed.snapshot() == null && !example) page = openApp();
        else if (feed.kind() == WidgetKind.TRAINING) page = training();
        else if (game == null) page = emptySchedule();
        else if (card != null) page = nextPage();
        else if (feed.kind() == WidgetKind.SCHEDULE) page = schedule();
        else page = game.captain() ? team() : kit();
    }

    RemoteViews fit(int width, int height) {
        // Decode at most once per update even when a foldable requests many launcher sizes.
        if (!drawing.isEmpty() && width >= 228 && height >= 202) {
            diagram = WidgetDrills.diagram(context.getAssets(), drawing);
            drawing = "";
        }
        return new WidgetLayout(context, feed, example, width, height).fit(page, look, diagram);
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

    Action trainingAction(int label, WidgetLink target) {
        return new Action(label, link(target, null));
    }

    private static Look paint(int color, Bar bar, Row foot, PendingIntent open, int... icons) {
        return new Look(color, icons, bar, foot, false, false, open);
    }

    private int kindSign(Plan plan) {
        return plan.kind().equals("practice") ? R.drawable.widget_sign_cone : R.drawable.widget_sign_puck;
    }

    private Page openApp() {
        PendingIntent open = home();
        look = new Look(R.color.accent, new int[5], null, null, true, false, open);
        return new Page(new Figure(word(feed.kind().label), word(R.string.open_app, word(R.string.app_name)), ""),
                new Summary("", "", "", ""), List.of(), new Action(0, open), null);
    }

    private Page emptySchedule() {
        PendingIntent open = link(WidgetLink.SCHEDULE, null);
        look = new Look(R.color.widget_quiet, new int[5], null, null, true, false, open);
        return new Page(new Figure("", word(R.string.no_game), ""), new Summary("", "", "", ""), List.of(),
                new Action(R.string.calendar, open), null);
    }

    private Page nextPage() {
        if (game.captain() && TeamDay.at(game, feed.now(), feed.checked()) != null) {
            Page day = team();
            return new Page(day.figure(), day.summary(), coverage(), day.primary(), null);
        }
        PendingIntent open = game.captain() ? pending(GameLookupActivity.team(context, key(game)))
                : link(WidgetLink.GAME, game);
        PendingIntent action = open;
        if (game.captain()) action = open;
        else if (card.action() == R.string.rink_details) action = pending(GameLookupActivity.widgetRink(context, key(game)));
        else if (card.action() == R.string.directions) action = pending(GameLookupActivity.directions(context, key(game), game));
        else if (card.action() == R.string.roll_call) action = link(WidgetLink.ROLL, game);
        boolean stride = BuildConfig.PRODUCT.equals("stride");
        look = paint(R.color.accent, stride ? evening() : null, null, open, kindSign(game),
                stride ? R.drawable.widget_sign_shirt : R.drawable.widget_sign_goalie, R.drawable.widget_sign_duty,
                R.drawable.widget_sign_date,
                card.hint().equals(game.place()) ? R.drawable.widget_sign_place : R.drawable.widget_sign_clock);
        Figure figure = card.phase().isEmpty() ? new Figure("", card.displayValue(true), card.hint())
                : new Figure(card.phase(), card.value(), card.hint());
        Action bag = stride && card.action() != 0 && game.arrive() > feed.now()
                ? new Action(R.string.pack_bag, link(WidgetLink.BAG, game)) : null;
        Summary summary = new Summary(game.title(), stride ? sweaterName() : card.detail(),
                stride ? String.join(", ", game.duties()) : "", when());
        return new Page(figure, summary, stride ? times(true) : coverage(), new Action(card.action(), action), bag);
    }

    /** The sweater in words. A custom one goes by its name; the sign beside it already says what it is. */
    private String sweaterName() {
        return WidgetBoard.sweater(context, game) == 0 ? game.jersey().trim() : GameLabels.jersey(context, game.jersey());
    }

    /** The drive, the room, the ice and the way home, with the part that is next or now lit. */
    private Bar evening() {
        long[] at = {game.leave(), game.arrive(), game.start(), game.end(), game.back()};
        if (!game.confirmed() || at[0] <= 0 || at[1] <= at[0] || at[2] <= at[1] || at[3] <= at[2]) return null;
        int count = at[4] > at[3] ? 4 : 3, now = 0;
        int[] parts = new int[count];
        for (int i = 0; i < count; ++i) {
            parts[i] = (int) Math.max(1, (at[i + 1] - at[i]) / DeviceMessage.MINUTE);
            if (i > 0 && feed.now() >= at[i]) now = i;
        }
        int[] icons = {R.drawable.widget_sign_trip, R.drawable.widget_sign_shirt, R.drawable.widget_sign_puck,
                R.drawable.widget_sign_home};
        return new Bar(parts, now, now + 1, java.util.Arrays.copyOf(icons, count), false);
    }

    /** One slat each up to twenty, then one proportion. */
    static Bar count(int done, int total) {
        if (total <= 0) return null;
        int lit = Math.max(0, Math.min(done, total));
        if (total > 20) return new Bar(new int[]{lit, total - lit}, 0, 1, new int[0], true);
        int[] parts = new int[total];
        java.util.Arrays.fill(parts, 1);
        return new Bar(parts, 0, lit, new int[0], true);
    }

    private String when() { return GameTime.day(game, game.start()); }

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
        if (!game.place().isEmpty() && (!nextGame || !game.place().equals(card.hint()))) {
            rows.add(new Row(word(R.string.widget_rink), game.place(), "", null));
        }
        return rows;
    }

    private Page schedule() {
        List<Row> rows = new ArrayList<>();
        for (int i = 0; i < Math.min(9, feed.games().size()); ++i) {
            Plan item = feed.games().get(i);
            String title = item.title();
            if (!game.group().equals(item.group()) && !item.team().isEmpty() && !title.contains(item.team())) {
                title = item.team() + ", " + title;
            }
            String clock = GameTime.timeline(item, item.start(), use24);
            if (!item.zone().equals(game.zone())) clock += " " + GameTime.format(item, item.start(), "z");
            rows.add(new Row(GameTime.format(item, item.start(), "EEE\nd"), title, clock,
                    link(WidgetLink.GAME, item), kindSign(item)));
        }
        String team = game.title().contains(game.team()) ? "" : game.team();
        String detail = game.kind().equals("practice") && team.isEmpty()
                && !game.title().equalsIgnoreCase(word(R.string.widget_practice)) ? word(R.string.widget_practice) : team;
        PendingIntent open = link(WidgetLink.GAME, game);
        look = paint(R.color.accent, null, null, open, kindSign(game), R.drawable.widget_sign_people,
                R.drawable.widget_sign_place, 0, R.drawable.widget_sign_date);
        Figure figure = new Figure(GameTime.format(game, game.start(), use24 ? "H:mm z" : "h:mm a z"),
                GameTime.format(game, game.start(), "EEE d"), GameTime.format(game, game.start(), "MMMM"));
        return new Page(figure, new Summary(game.title(), detail, game.place(), ""), rows,
                new Action(R.string.open_game, open), new Action(R.string.calendar, link(WidgetLink.SCHEDULE, null)));
    }

    private Page kit() {
        int shirt = WidgetBoard.sweater(context, game);
        String label = shirt == R.drawable.widget_dark_jersey ? word(R.string.widget_dark)
                : shirt == R.drawable.widget_light_jersey ? word(R.string.widget_light) : game.jersey().trim();
        String duty = String.join(", ", game.duties());
        String note = game.pack() > feed.now() ? word(R.string.game_pack, time(game.pack())) : "";
        Figure figure = label.isEmpty() ? new Figure("", word(R.string.widget_team), note)
                : new Figure(word(R.string.widget_jersey), label, note, shirt, 0, 0);
        List<Row> rows = times(false);
        Action bag = new Action(R.string.pack_bag, link(WidgetLink.BAG, game));
        Action rink = new Action(R.string.rink_details, link(WidgetLink.RINK, game));
        boolean dressed = game.arrive() > 0 && feed.now() >= game.arrive() || feed.now() >= game.start();
        look = paint(R.color.widget_snow, null, duty.isEmpty() ? null
                : new Row("", duty, "", null, R.drawable.widget_sign_duty), (dressed ? rink : bag).tap(), kindSign(game),
                R.drawable.widget_sign_duty, R.drawable.widget_sign_date, 0, R.drawable.widget_sign_clock);
        return new Page(figure, new Summary(game.title(), duty, when(), ""), rows,
                dressed ? rink : bag, dressed ? bag : rink);
    }

    private String goalies(Roll roll, boolean arrivals) {
        if (roll.goalies() == 0) return game.kind().equals("game") ? word(R.string.no_goalie_confirmed) : "";
        return arrivals ? TeamCard.coverage(context.getResources(), roll) : plural(R.plurals.roll_goalies, roll.goalies());
    }

    private List<Row> coverage() {
        if (!game.confirmed()) return List.of();
        List<Row> rows = new ArrayList<>();
        TeamDay day = TeamDay.at(game, feed.now(), feed.checked());
        if (day != null && day.fresh() && day.phase() == TeamDay.Phase.ROLL) {
            Roll roll = game.roll();
            rows.add(new Row(word(R.string.widget_replies), String.valueOf(roll.missing())));
            if (roll.goalies() > 0) rows.add(new Row(word(R.string.widget_expected),
                    plural(R.plurals.roll_goalies, roll.goalies())));
        }
        teamTimes(rows);
        return rows;
    }

    private void teamTimes(List<Row> rows) {
        if (TeamDay.dressedBy(game, feed.now())) deadline(rows, R.string.widget_dressed, game.dress());
        deadline(rows, R.string.widget_end, game.end());
        if (!game.place().isEmpty()) rows.add(new Row(word(R.string.widget_rink), game.place(), "", null));
    }

    private Page team() {
        TeamDay day = TeamDay.at(game, feed.now(), feed.checked());
        if (day == null) return emptySchedule();
        TeamCard status = TeamCard.render(context, game, day, feed.checked(), feed.now());
        Figure figure = new Figure("", status.title(), status.asOf());
        List<Row> rows = new ArrayList<>();
        String focus = status.detail(), detail = when();
        Bar arrivals = null;
        boolean trouble = false, dated = false;
        if (day.phase() == TeamDay.Phase.REPLIES) {
            long opens = TeamDay.rollOpens(game);
            boolean ahead = !GameTime.sameDay(game, opens, feed.now());
            // Before its day, the day of the roll call is the figure or stands beside its time.
            dated = ahead && !day.fresh();
            if (dated) {
                figure = new Figure(word(R.string.roll_call), GameTime.format(game, opens, "EEE d"), status.asOf());
                focus = status.title();
            }
            rows.add(new Row(word(R.string.widget_lock_roll), ahead && !dated
                    ? GameTime.format(game, opens, use24 ? "EEE H:mm" : "EEE h:mm a") : time(opens)));
        }
        if (day.fresh() && (day.phase() == TeamDay.Phase.REPLIES || day.phase() == TeamDay.Phase.ROLL)) {
            Roll roll = game.roll();
            boolean here = day.phase() == TeamDay.Phase.ROLL;
            figure = here ? new Figure(word(R.string.widget_here), suffix(roll.arrived(), " / " + roll.expected()),
                    status.asOf(), 0, roll.arrived(), roll.expected())
                    : new Figure(word(R.string.widget_expected), context.getString(R.string.widget_of,
                            roll.expected(), roll.expected() + roll.missing()), status.asOf());
            focus = goalies(roll, here);
            if (here) arrivals = count(roll.arrived(), roll.expected());
            trouble = day.shortfall() > 0 || roll.goalies() == 0 && game.kind().equals("game");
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
        teamTimes(rows);
        PendingIntent open = pending(GameLookupActivity.team(context, key(game)));
        look = paint(trouble ? R.color.widget_ground : R.color.accent, arrivals, null, open, kindSign(game),
                dated ? R.drawable.widget_sign_reply : R.drawable.widget_sign_goalie, detail.equals(when()) ? R.drawable.widget_sign_date
                        : R.drawable.widget_sign_reply, R.drawable.widget_sign_date, R.drawable.widget_sign_clock);
        return new Page(figure, new Summary(game.title(), focus, detail, detail.equals(when()) ? "" : when()), rows,
                new Action(status.action(), open), null);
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

    /** Each drill's share of the ice time, with any time left over unlit. */
    private static Bar plan(Ice ice) {
        if (ice.durations().isEmpty()) return null;
        int count = ice.durations().size(), left = ice.minutes();
        for (int minutes : ice.durations()) left -= minutes;
        int[] parts = new int[count + (left > 0 ? 1 : 0)];
        for (int i = 0; i < count; ++i) parts[i] = ice.durations().get(i);
        if (left > 0) parts[count] = left;
        return new Bar(parts, 0, count, new int[0], false);
    }

    private Page training() {
        Training team = feed.training();
        String name = example ? word(R.string.widget_sample_training) : team == null ? word(R.string.app_name) : team.team();
        Action library = trainingAction(R.string.widget_ice, WidgetLink.ON_ICE);
        Action plan = trainingAction(R.string.widget_open_plan, WidgetLink.PLAN);
        Action favorite = trainingAction(R.string.widget_favorite, WidgetLink.FAVORITE);
        boolean automatic = feed.mode() == TrainingMode.NEXT;
        Page personal = TrainingExtras.workout(this, context, feed);
        if (personal != null) {
            Figure sets = personal.figure();
            look = paint(R.color.widget_plus, count(sets.progress(), sets.total()), null, personal.primary().tap(),
                    R.drawable.widget_sign_duty, R.drawable.widget_hone_plus, R.drawable.widget_sign_blank,
                    R.drawable.widget_sign_people, R.drawable.widget_sign_clock);
            return personal;
        }
        if (team != null && (automatic || feed.mode() == TrainingMode.ICE) && team.ice() != null) {
            Ice ice = team.ice();
            if (!example) drawing = WidgetDrills.first(WidgetDrills.catalog(context.getAssets()), ice);
            List<Row> rows = new ArrayList<>();
            for (int i = 0; i < ice.drills().size(); ++i) {
                rows.add(new Row(String.valueOf(i + 1), ice.drills().get(i),
                        ice.durations().isEmpty() ? "" : word(R.string.widget_minutes, ice.durations().get(i)), null));
            }
            look = paint(R.color.widget_plan, plan(ice), new Row("", word(R.string.widget_first, ice.drills().get(0)),
                    ice.durations().isEmpty() ? "" : word(R.string.widget_minutes, ice.durations().get(0)), null,
                    R.drawable.widget_sign_cone), plan.tap(), R.drawable.widget_sign_people, ice.goalie()
                    ? R.drawable.widget_sign_goalie : R.drawable.widget_sign_people, R.drawable.widget_sign_puck, 0,
                    R.drawable.widget_sign_cone);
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
            String minutes = word(R.string.widget_minutes, drill.minutes());
            look = new Look(R.color.widget_ice, new int[]{R.drawable.widget_sign_people, R.drawable.widget_sign_cone,
                    R.drawable.widget_sign_puck, R.drawable.widget_sign_people, 0}, null,
                    new Row("", drill.title(), minutes, null, R.drawable.widget_sign_cone), false, true, favorite.tap());
            String skill = match == null ? "" : match.optString("skill");
            String players = match == null ? "" : match.optString("players");
            return new Page(figure, new Summary(name, drill.title(), skill, players), rows,
                    trainingAction(R.string.widget_open_drill, WidgetLink.FAVORITE), library);
        }
        var catalog = WidgetDrills.catalog(context.getAssets());
        int count = catalog.length();
        JSONObject sample = catalog.optJSONObject(0);
        if (sample != null) drawing = sample.optString("image");
        String hint = sample == null ? word(R.string.widget_library) : sample.optString("title");
        Figure librarySize = count > 0 ? new Figure("", word(R.string.widget_ice), plural(R.plurals.widget_drills, count))
                : new Figure("", word(R.string.widget_ice), "");
        Action drills = trainingAction(R.string.widget_drill_list, WidgetLink.ON_ICE);
        look = paint(R.color.accent, null, null, drills.tap(), R.drawable.widget_sign_people, R.drawable.widget_sign_cone,
                R.drawable.widget_sign_people, 0, R.drawable.widget_sign_cone);
        return new Page(librarySize, new Summary(name, hint, sample == null ? "" : sample.optString("players"), ""),
                List.of(), drills,
                TrainingExtras.libraryAction(this, team));
    }
}
