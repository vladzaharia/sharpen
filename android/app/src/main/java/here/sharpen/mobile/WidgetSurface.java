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
    record Figure(String label, CharSequence value, int sweater, int progress, int total) {
        Figure(String label, CharSequence value) { this(label, value, 0, 0, 0); }
    }

    /** A fact with its sign, a time with its name, or a row of a list. */
    record Row(String key, String title, String value, PendingIntent tap, int icon) {
        Row(String key, String title, String value, PendingIntent tap) { this(key, title, value, tap, 0); }
        Row(String title, String value) { this("", title, value, null, 0); }
        Row(int icon, String words) { this("", words, "", null, icon); }

        String words() { return (title + " " + value).trim(); }
    }

    /**
     * Slats with their weights. Those between from and to are lit. Progress is a count, and other bars are a length of
     * time. A slat with a sign starts at its own time, and is only drawn where the time can be written under it.
     */
    record Bar(int[] parts, int from, int to, int[] icons, boolean progress, List<Row> times) {
        Bar(int[] parts, int from, int to, boolean progress) { this(parts, from, to, new int[0], progress, List.of()); }
    }

    /**
     * The paint of a face, its bar and what stands below the edge where there is no button. A board shows its drill's
     * diagram in place of the paint.
     */
    record Look(int paint, Bar bar, List<Row> foot, boolean mark, boolean board, PendingIntent open) {
        /** The mark on the app's own colour loses the part drawn in it, so it is drawn whole in ink there. */
        boolean wholeMark() {
            return mark && paint == R.color.accent;
        }
    }

    record Action(int label, PendingIntent tap) {}

    /**
     * What a face knows. The facts stand in the order in which they are given up when there is no room. Small is the
     * figure of a single cell; every other size takes the first one.
     */
    record Page(Figure figure, Figure small, List<Row> facts, List<Row> rows, Action primary, Action secondary) {
        Page(Figure figure, List<Row> facts, List<Row> rows, Action primary, Action secondary) {
            this(figure, figure, facts, rows, primary, secondary);
        }
    }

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
        // The board of a drill takes a lower card than the small pictures do.
        if (!drawing.isEmpty() && width >= 228 && height >= (look != null && look.board() ? 150 : 202)) {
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

    private static Look paint(int color, Bar bar, PendingIntent open, Row... foot) {
        return new Look(color, bar, some(foot), false, false, open);
    }

    /** The facts there are. */
    static List<Row> some(Row... facts) {
        List<Row> known = new ArrayList<>();
        for (Row fact : facts) if (fact != null && !fact.words().isEmpty()) known.add(fact);
        return known;
    }

    private int kindSign(Plan plan) {
        return plan.kind().equals("practice") ? R.drawable.widget_sign_cone : R.drawable.widget_sign_puck;
    }

    private Page openApp() {
        PendingIntent open = home();
        look = new Look(R.color.accent, null, List.of(), true, false, open);
        return new Page(new Figure(word(feed.kind().label), word(R.string.open_app, word(R.string.app_name))),
                List.of(), List.of(), new Action(0, open), null);
    }

    private Page emptySchedule() {
        PendingIntent open = link(WidgetLink.SCHEDULE, null);
        look = new Look(R.color.widget_quiet, null, List.of(), true, false, open);
        return new Page(new Figure("", word(R.string.no_game)), new Figure("", word(R.string.widget_no_game)), List.of(),
                List.of(), new Action(R.string.calendar, open), null);
    }

    private Row name() { return new Row(kindSign(game), game.title()); }

    /** The day of the game, until it is today. */
    private Row date() {
        return GameTime.sameDay(game, game.start(), feed.now()) ? null : new Row(R.drawable.widget_sign_date, when());
    }

    private Row rink() { return new Row(R.drawable.widget_sign_place, RinkWords.place(game.place())); }

    private int startWord() {
        return game.kind().equals("practice") ? R.string.widget_practice : R.string.widget_game;
    }

    private Row timed(int label, long at) {
        return at > feed.now() ? new Row("", word(label), time(at), null, R.drawable.widget_sign_clock) : null;
    }

    /** The game's own time, whatever has to be done before it. */
    private Row start() { return timed(startWord(), game.start()); }

    /** One cell holds the game itself: its day, or what starts, and the time. */
    private Figure small() {
        if (game.start() <= feed.now()) return null;
        return new Figure(date() == null ? word(startWord()) : when(),
                WidgetCard.styledTime(game, game.start(), use24, time(game.start())));
    }

    private Page nextPage() {
        boolean stride = BuildConfig.PRODUCT.equals("stride");
        if (!stride || game.captain()) {
            TeamDay day = game.captain() ? TeamDay.at(game, feed.now(), feed.checked()) : null;
            if (day != null && day.phase() == TeamDay.Phase.AFTER) return team();
            return gamePage(day != null ? day.phase() == TeamDay.Phase.ROLL
                    : game.roll() != null && game.roll().active());
        }
        PendingIntent open = link(WidgetLink.GAME, game), action = open;
        if (card.action() == R.string.rink_details) action = pending(GameLookupActivity.widgetRink(context, key(game)));
        else if (card.action() == R.string.directions) action = pending(GameLookupActivity.directions(context, key(game), game));
        Row start = card.start() ? null : start(), home = game.back() > 0 ? timed(R.string.widget_back, game.back())
                : timed(R.string.widget_end, game.end());
        look = paint(R.color.accent, evening(), open, start, game.confirmed() ? home : null);
        Figure figure = card.phase().isEmpty() ? new Figure("", card.displayValue(true))
                : new Figure(card.phase(), card.value());
        Action bag = card.action() != 0 && game.arrive() > feed.now()
                ? new Action(R.string.pack_bag, link(WidgetLink.BAG, game)) : null;
        Row hint = card.hint().isEmpty() || card.hint().equals(RinkWords.place(game.place())) ? null
                : new Row(R.drawable.widget_sign_clock, card.hint());
        List<Row> facts = some(start, date(), name(), hint, new Row(R.drawable.widget_sign_shirt, sweaterName()),
                new Row(R.drawable.widget_sign_duty, String.join(", ", game.duties())), rink());
        return new Page(figure, card.phase().isEmpty() || small() == null ? figure : small(), facts,
                times(true), new Action(card.action(), action), bag);
    }

    /** Rally's next game: when it starts, against whom and where. Who is coming belongs to Roll call. */
    private Page gamePage(boolean arriving) {
        Action game = new Action(R.string.open_game, link(WidgetLink.GAME, this.game));
        Action lineup = new Action(R.string.widget_lineup, link(WidgetLink.LINEUP, this.game));
        boolean team = this.game.captain(), started = this.game.start() <= feed.now();
        Action roll = new Action(R.string.roll_call, team ? pending(GameLookupActivity.team(context, key(this.game)))
                : link(WidgetLink.ROLL, this.game));
        long opens = team ? TeamDay.rollOpens(this.game) : 0;
        long at = started ? this.game.end() : this.game.start();
        Figure figure = new Figure(word(started ? R.string.widget_end : startWord()),
                WidgetCard.styledTime(this.game, at, use24, time(at)));
        look = paint(R.color.accent, null, game.tap(), timed(R.string.roll_call, opens),
                started ? rink() : timed(R.string.widget_end, this.game.end()), name());
        List<Row> rows = new ArrayList<>();
        deadline(rows, R.string.roll_call, opens);
        if (TeamDay.dressedBy(this.game, feed.now())) deadline(rows, R.string.widget_dressed, this.game.dress());
        deadline(rows, R.string.widget_end, this.game.end());
        return new Page(figure, small() == null ? figure : small(), some(date(), name(), rink(),
                new Row(R.drawable.widget_sign_team, this.game.title().contains(this.game.team()) ? "" : this.game.team())),
                rows, arriving ? roll : team ? lineup : game, !team ? arriving ? game : null : arriving ? lineup : game);
    }

    /** The sweater in words. A custom one goes by its name; the sign beside it already says what it is. */
    private String sweaterName() {
        return WidgetBoard.sweater(context, game) == 0 ? game.jersey().trim() : GameLabels.jersey(context, game.jersey());
    }

    /** The drive, the room, the ice and the way home, each slat at its own time and the next one lit. */
    private Bar evening() {
        boolean home = game.back() > game.end();
        long[] at = {game.leave(), game.arrive(), game.start(), home ? game.back() : game.end()};
        if (!game.confirmed() || at[0] <= 0 || at[1] <= at[0] || at[2] <= at[1] || at[3] <= at[2]) return null;
        int next = 0;
        while (next < 3 && at[next] <= feed.now()) next++;
        int[] words = {R.string.widget_leave, R.string.widget_arrive, startWord(), home ? R.string.widget_back : R.string.widget_end};
        List<Row> times = new ArrayList<>();
        // A time after midnight follows the others and needs no day.
        for (int i = 0; i < 4; ++i) times.add(new Row(word(words[i]), GameTime.format(game, at[i], use24 ? "H:mm" : "h:mm a")));
        return new Bar(new int[]{100, 95, 230, 100}, next, next + 1, new int[]{R.drawable.widget_sign_trip,
                R.drawable.widget_sign_shirt, R.drawable.widget_sign_puck,
                home ? R.drawable.widget_sign_home : R.drawable.widget_sign_clock}, false, times);
    }

    /** One slat each up to twenty, then one proportion. */
    static Bar count(int done, int total) {
        if (total <= 0) return null;
        int lit = Math.max(0, Math.min(done, total));
        if (total > 20) return new Bar(new int[]{lit, total - lit}, 0, 1, true);
        int[] parts = new int[total];
        java.util.Arrays.fill(parts, 1);
        return new Bar(parts, 0, lit, true);
    }

    private String when() { return GameTime.day(game, game.start()); }

    private String time(long at) { return GameTime.timeline(game, at, use24); }

    private void deadline(List<Row> rows, int label, long at) {
        if (at > feed.now()) rows.add(new Row(word(label), time(at)));
    }

    /** Every time still to come. A size leaves out those it shows elsewhere. */
    private List<Row> times(boolean nextGame) {
        if (!game.confirmed()) return List.of();
        List<Row> rows = new ArrayList<>();
        if (!nextGame || feed.now() < GameDay.opens(game) || card.hint().contains(time(game.pack()))) {
            deadline(rows, R.string.widget_pack, game.pack());
        }
        deadline(rows, R.string.widget_leave, game.leave());
        deadline(rows, R.string.widget_arrive, game.arrive());
        if (nextGame) deadline(rows, R.string.widget_dressed, game.dress());
        deadline(rows, startWord(), game.start());
        deadline(rows, R.string.widget_end, game.end());
        if (nextGame && game.back() > 0) deadline(rows, R.string.widget_back, game.back());
        return rows;
    }

    /** "Tonight" from five, then the day. */
    private String dayWord() {
        if (!GameTime.sameDay(game, game.start(), feed.now())) return GameTime.format(game, game.start(), "EEE d");
        return word(Integer.parseInt(GameTime.format(game, game.start(), "H")) >= 17 ? R.string.widget_tonight : R.string.widget_today);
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
        Row team = new Row(R.drawable.widget_sign_team, game.title().contains(game.team()) ? "" : game.team());
        PendingIntent open = link(WidgetLink.GAME, game);
        look = paint(R.color.accent, null, open, name());
        Figure figure = new Figure(GameTime.clock(game, game.start(), use24), dayWord());
        return new Page(figure, some(name(), rink(), team), rows, new Action(R.string.open_game, open),
                new Action(R.string.calendar, link(WidgetLink.SCHEDULE, null)));
    }

    private Page kit() {
        int shirt = WidgetBoard.sweater(context, game);
        String label = shirt == R.drawable.widget_dark_jersey ? word(R.string.widget_dark)
                : shirt == R.drawable.widget_light_jersey ? word(R.string.widget_light) : game.jersey().trim();
        Row duty = new Row(R.drawable.widget_sign_duty, String.join(", ", game.duties()));
        Figure figure = label.isEmpty() ? new Figure("", word(R.string.widget_team))
                : new Figure(word(R.string.widget_jersey), label, shirt, 0, 0);
        Action bag = new Action(R.string.pack_bag, link(WidgetLink.BAG, game));
        Action rink = new Action(R.string.rink_details, link(WidgetLink.RINK, game));
        boolean dressed = game.arrive() > 0 && feed.now() >= game.arrive() || feed.now() >= game.start();
        Row pack = game.confirmed() ? timed(R.string.widget_pack, game.pack()) : null;
        look = paint(R.color.widget_snow, null, (dressed ? rink : bag).tap(), duty, pack, start());
        return new Page(figure, some(duty, date(), name(), pack, start(), rink()), times(false),
                dressed ? rink : bag, dressed ? bag : rink);
    }

    private String goalies(Roll roll, boolean arrivals) {
        if (roll.goalies() == 0) return game.kind().equals("game") ? word(R.string.no_goalie_confirmed) : "";
        return arrivals ? TeamCard.coverage(context.getResources(), roll) : plural(R.plurals.roll_goalies, roll.goalies());
    }

    private List<Row> coverage() {
        if (!game.confirmed()) return List.of();
        List<Row> rows = new ArrayList<>();
        teamTimes(rows);
        return rows;
    }

    private void teamTimes(List<Row> rows) {
        if (TeamDay.dressedBy(game, feed.now())) deadline(rows, R.string.widget_dressed, game.dress());
        deadline(rows, startWord(), game.start());
        deadline(rows, R.string.widget_end, game.end());
    }

    /** Roll call: when it opens, then who is here. */
    private Page team() {
        TeamDay day = TeamDay.at(game, feed.now(), feed.checked());
        if (day == null) return emptySchedule();
        TeamCard status = TeamCard.render(context, game, day, feed.checked(), feed.now());
        Figure figure = new Figure("", status.title());
        List<Row> rows = new ArrayList<>();
        Row stamp = new Row(R.drawable.widget_sign_clock, status.asOf()), first = new Row(R.drawable.widget_sign_people, status.detail());
        Row second = null, foot = name();
        PendingIntent open = pending(GameLookupActivity.team(context, key(game)));
        Action primary = new Action(status.action(), open);
        Bar arrivals = null;
        boolean trouble = false;
        Roll roll = game.roll();
        if (day.phase() == TeamDay.Phase.REPLIES) {
            long opens = TeamDay.rollOpens(game);
            boolean ahead = !GameTime.sameDay(game, opens, feed.now());
            // Before its day, the day of the roll call is the figure and its time stands below.
            figure = ahead ? new Figure(word(R.string.roll_call), GameTime.format(game, opens, "EEE d"))
                    : new Figure(word(R.string.roll_call), WidgetCard.styledTime(game, opens, use24, time(opens)));
            foot = ahead ? new Row("", word(R.string.widget_opens), GameTime.clock(game, opens, use24), null,
                    R.drawable.widget_sign_clock) : timed(startWord(), game.start());
            if (ahead) rows.add(new Row(foot.title(), foot.value()));
            first = new Row(R.drawable.widget_sign_reply, status.title());
            primary = new Action(R.string.open_game, link(WidgetLink.GAME, game));
            if (day.fresh()) {
                trouble = roll.goalies() == 0 && game.kind().equals("game");
                first = new Row(R.drawable.widget_sign_goalie, goalies(roll, false));
                second = replies(roll);
                rows.add(0, new Row(word(R.string.widget_expected), String.valueOf(roll.expected())));
            }
        } else if (day.fresh() && day.phase() == TeamDay.Phase.ROLL) {
            figure = new Figure(word(R.string.widget_here), suffix(roll.arrived(), " of " + roll.expected()),
                    0, roll.arrived(), roll.expected());
            first = new Row(R.drawable.widget_sign_goalie, goalies(roll, true));
            arrivals = count(roll.arrived(), roll.expected());
            trouble = day.shortfall() > 0 || roll.goalies() == 0 && game.kind().equals("game");
            second = replies(roll);
            if (day.shortfall() > 0) {
                // A league minimum is independent of goalie coverage or the number still to reply.
                figure = new Figure(word(R.string.widget_short), String.valueOf(day.shortfall()));
                second = new Row(R.drawable.widget_sign_people, context.getResources().getQuantityString(R.plurals.team_here,
                        roll.arrived(), roll.arrived(), roll.expected()));
                rows.add(new Row(word(R.string.widget_replies), String.valueOf(roll.missing())));
            }
        }
        teamTimes(rows);
        look = paint(trouble ? R.color.widget_ground : R.color.accent, arrivals, open, foot);
        // A warning stands before the name of the game, and a count that is only a count after it.
        return new Page(figure, trouble ? some(first, name(), second, date(), stamp, rink())
                : some(name(), first, second, date(), stamp, rink()), rows, primary, null);
    }

    /** Nobody left to reply is no news. */
    private Row replies(Roll roll) {
        return roll.missing() == 0 ? null : new Row(R.drawable.widget_sign_reply, plural(R.plurals.to_reply, roll.missing()));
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
        return new Bar(parts, 0, count, false);
    }

    private Page training() {
        Training team = feed.training();
        Row name = new Row(R.drawable.widget_sign_team, example ? word(R.string.widget_sample_training) : team == null ? "" : team.team());
        Action library = trainingAction(R.string.widget_ice, WidgetLink.ON_ICE);
        Action plan = trainingAction(R.string.widget_open_plan, WidgetLink.PLAN);
        Action favorite = trainingAction(R.string.widget_favorite, WidgetLink.FAVORITE);
        boolean automatic = feed.mode() == TrainingMode.NEXT;
        Page personal = TrainingExtras.workout(this, context, feed);
        if (personal != null) {
            Figure sets = personal.figure();
            look = paint(R.color.widget_plus, count(sets.progress(), sets.total()), personal.primary().tap(),
                    personal.facts().isEmpty() ? null : personal.facts().get(0));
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
            Row drills = new Row(R.drawable.widget_sign_list, plural(R.plurals.widget_drills, ice.drills().size()));
            look = paint(R.color.accent, plan(ice), plan.tap(), drills);
            Figure figure = new Figure(word(R.string.widget_plan), suffix(ice.minutes(), " " + word(R.string.widget_min)));
            return new Page(figure, some(name, drills, new Row(ice.goalie() ? R.drawable.widget_sign_goalie
                    : R.drawable.widget_sign_people, partners(ice)), new Row(R.drawable.widget_sign_puck, ice.pace())), rows,
                    plan, team.favorite() == null ? library : favorite);
        }
        if (team != null && (automatic || feed.mode() == TrainingMode.FAVORITE) && team.favorite() != null) {
            Favorite drill = team.favorite();
            Figure figure = new Figure(word(R.string.widget_favorite), suffix(drill.minutes(), " " + word(R.string.widget_min)));
            JSONObject match = example ? null : WidgetDrills.favorite(WidgetDrills.catalog(context.getAssets()), drill);
            List<Row> rows = new ArrayList<>();
            if (match != null) {
                drawing = match.optString("image");
                String gear = match.optString("gear");
                if (!gear.isEmpty()) rows.add(new Row(word(R.string.widget_equipment), gear, "", null));
            }
            Row title = new Row(R.drawable.widget_sign_cone, drill.title());
            look = new Look(R.color.widget_ice, null, List.of(title), false, true, favorite.tap());
            return new Page(figure, some(title, name, new Row(R.drawable.widget_sign_puck, match == null ? "" : match.optString("skill")),
                    new Row(R.drawable.widget_sign_people, match == null ? "" : match.optString("players"))), rows,
                    trainingAction(R.string.widget_open_drill, WidgetLink.FAVORITE), library);
        }
        var catalog = WidgetDrills.catalog(context.getAssets());
        int count = catalog.length();
        JSONObject sample = catalog.optJSONObject(0);
        if (sample != null) drawing = sample.optString("image");
        String drills = plural(R.plurals.widget_drills, count);
        Figure size = count == 0 ? new Figure("", word(R.string.widget_ice))
                : new Figure(word(R.string.widget_ice), suffix(count, drills.substring(String.valueOf(count).length())));
        Action browse = trainingAction(R.string.widget_drill_list, WidgetLink.ON_ICE);
        Row first = new Row(R.drawable.widget_sign_cone, sample == null ? word(R.string.widget_library) : sample.optString("title"));
        look = paint(R.color.accent, null, browse.tap(), first);
        return new Page(size, some(first, name, new Row(R.drawable.widget_sign_people, sample == null ? "" : sample.optString("players"))),
                List.of(), browse, TrainingExtras.libraryAction(this, team));
    }
}
