package here.sharpen.mobile;

import android.content.Context;
import android.content.res.Resources;
import android.text.format.DateFormat;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Roll;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * The words of the followed game, as the iPhone's live card says them. They stay off the public
 * version of the notice. {@code text} is empty when the phone holds no fact to add.
 */
record LiveNotice(String title, String text, boolean moved) {
    private static final Pattern NUMBERED = Pattern.compile("Locker room (\\S{1,2})");
    private static final Pattern QUIET = Pattern.compile("^(?:As of|Goalie |Beer |Dark |Light ).*");

    private static boolean moved(Plan plan, String night) {
        return !night.isEmpty() && !night.equals(plan.place());
    }

    /** A number follows its lede. Stride joins two phrases; Rally leads the facts with the second. */
    private static LiveNotice said(boolean stride, String lede, String word, boolean time, List<String> facts, boolean moved) {
        // Only a time or a bare number needs its lede. "4 short" already says what it counts.
        boolean number = time || word.matches("\\d[^a-z]*( of \\d+)?");
        String title = word.isEmpty() ? lede : number ? lede + " " + word : stride ? lede + ", " + word : lede;
        List<String> line = new ArrayList<>();
        if (!stride && !number && !word.isEmpty()) line.add(word);
        for (String fact : facts) {
            line.add(line.isEmpty() || !QUIET.matcher(fact).matches() ? fact
                    : Character.toLowerCase(fact.charAt(0)) + fact.substring(1));
        }
        return new LiveNotice(title, String.join(", ", line), moved);
    }

    static LiveNotice player(Context context, Plan plan, GameDay day, String night, List<DeviceMessage.Skates> skates) {
        boolean use24 = DateFormat.is24HourFormat(context);
        boolean moved = moved(plan, night);
        GameDay.Stage stage = day.target().stage();
        String rink = moved ? RinkWords.moved(plan.place(), night) : null;
        String clock = GameTime.timeline(plan, day.target().time(), use24);
        String lede = context.getString(switch (stage) {
            case PACK -> R.string.live_pack;
            case LEAVE -> R.string.live_leave;
            case ARRIVE -> R.string.live_arrive;
            case DRESS -> R.string.live_dressed;
            case START -> plan.kind().equals("practice") ? R.string.live_practice : R.string.live_puck_drop;
            case END -> R.string.live_ends;
            case HEAD_HOME -> R.string.live_head_home;
            case HOME -> R.string.live_home;
        });
        String room = plan.room().trim().isEmpty() ? "" : GameLabels.room(context, plan.room());
        var numbered = NUMBERED.matcher(room);
        boolean inRoom = !moved && stage == GameDay.Stage.DRESS && numbered.matches();
        String word = clock;
        if (inRoom) {
            lede = lede + " " + clock;
            word = context.getString(R.string.live_room, numbered.group(1));
        } else if (moved) {
            word = rink != null ? rink : lede + " " + clock;
            lede = context.getString(R.string.live_rink_changed);
        }

        boolean game = plan.kind().equals("game");
        String opponent = game ? plan.opponent().trim() : "";
        String place = moved || plan.place().trim().isEmpty() ? "" : RinkWords.shorten(RinkWords.place(plan.place()));
        String jersey = plan.jersey().trim().equalsIgnoreCase("dark") || plan.jersey().trim().equalsIgnoreCase("light")
                ? GameLabels.jersey(context, plan.jersey()) : "";
        String beer = plan.duties().contains("Beer") ? context.getString(R.string.live_beer) : "";
        long drive = plan.headHome() >= plan.end() && plan.headHome() < plan.back()
                ? (plan.back() - plan.headHome()) / DeviceMessage.MINUTE : 0;
        String driving = drive > 0 ? context.getString(R.string.drive_duration, drive) : "";
        long warmup = game && plan.dress() > 0 ? (plan.start() - plan.dress()) / DeviceMessage.MINUTE : 0;
        String warming = warmup > 0 ? context.getString(R.string.warmup_duration, warmup) : "";
        String outings = skates.size() == 1 && skates.get(0).count() > 0 ? context.getResources()
                .getQuantityString(R.plurals.live_skates, skates.get(0).count(), skates.get(0).count()) : "";
        String early = moved ? room : "";
        String[] facts = rink != null
                ? new String[]{context.getString(R.string.live_was, RinkWords.former(rink, night)), room}
                : switch (stage) {
                    case PACK -> new String[]{early, opponent, jersey, beer};
                    case LEAVE -> new String[]{early, opponent, place, driving};
                    case ARRIVE -> new String[]{place, room};
                    case DRESS, START -> new String[]{inRoom ? "" : room, jersey, warming};
                    case END -> new String[]{opponent, place};
                    case HEAD_HOME -> new String[]{driving, beer};
                    case HOME -> new String[]{outings};
                };
        List<String> known = new ArrayList<>();
        for (String fact : facts) if (!fact.isEmpty() && known.size() < 3) known.add(fact);
        return said(true, lede, word, word.equals(clock), known, moved);
    }

    /** A Captain is never told a locker room, and nobody is named. */
    static LiveNotice team(Context context, Plan plan, TeamDay day, TeamCard card, String night, long now) {
        Resources words = context.getResources();
        boolean moved = day.phase() != TeamDay.Phase.AFTER && moved(plan, night);
        boolean game = plan.kind().equals("game");
        Roll roll = day.fresh() && (day.phase() == TeamDay.Phase.REPLIES || day.phase() == TeamDay.Phase.ROLL)
                ? plan.roll() : null;
        String stamp = card.asOf();
        String shortage = "";
        if (roll != null && game && roll.goalies() == 0) {
            shortage = words.getQuantityString(R.plurals.roll_goalies, 1, 1);
        } else if (roll != null && day.shortfall() > 0) {
            shortage = words.getQuantityString(R.plurals.live_short, day.shortfall(), day.shortfall());
        }
        String lede = card.schedule();
        String word = card.title();
        String here = "";
        String expected = "";
        String goalie = "";
        if (roll != null) {
            expected = words.getQuantityString(R.plurals.team_expected, roll.expected(), roll.expected());
            here = words.getQuantityString(R.plurals.team_here, roll.arrived(), roll.arrived(), roll.expected());
            if (game && roll.goalies() > 0) {
                goalie = day.phase() == TeamDay.Phase.REPLIES
                        ? words.getQuantityString(R.plurals.goalies_expected, roll.goalies(), roll.goalies())
                        : TeamCard.coverage(words, roll);
                if (roll.goaliesHere() == 1 && day.phase() == TeamDay.Phase.ROLL) {
                    goalie = context.getString(R.string.live_goalie_here);
                }
            }
        }
        List<String> facts = new ArrayList<>();
        if (!shortage.isEmpty()) {
            lede = context.getString(R.string.live_short_to_start);
            word = shortage;
            facts.add(day.phase() == TeamDay.Phase.ROLL ? here : expected);
        } else if (roll != null && day.phase() == TeamDay.Phase.ROLL) {
            lede = context.getString(R.string.live_here);
            word = context.getString(R.string.live_of, roll.arrived(), roll.expected());
            facts.add(goalie);
        } else if (roll != null) {
            boolean missing = roll.missing() > 0;
            lede = context.getString(missing ? R.string.live_to_reply : R.string.live_expected);
            word = Integer.toString(missing ? roll.missing() : roll.expected());
            if (missing) facts.add(expected);
            facts.add(goalie);
        } else if (day.phase() == TeamDay.Phase.AFTER) {
            lede = context.getString(plan.finished() ? R.string.live_final : R.string.live_game_over);
        } else if (day.phase() == TeamDay.Phase.BENCH && day.fresh() && now < plan.start()) {
            lede = card.title();
            word = context.getString(R.string.check_team);
        } else if (day.phase() == TeamDay.Phase.BENCH && day.fresh() && !plan.bench().isEmpty()) {
            lede = context.getString(R.string.live_lineup_posted);
        }
        String rink = moved ? RinkWords.moved(plan.place(), night) : null;
        if (moved) {
            lede = context.getString(R.string.live_rink_changed);
            if (rink != null) {
                word = rink;
                facts.clear();
                facts.add(context.getString(R.string.live_was, RinkWords.former(rink, night)));
                if (roll != null) {
                    facts.add(day.phase() == TeamDay.Phase.ROLL ? here : expected);
                    facts.add(shortage.isEmpty() ? goalie : shortage);
                }
            } else {
                // A count can't follow "Rink changed", so the card's own sentence says it.
                word = "";
                facts.add(0, card.title());
            }
        }
        if (roll == null && game && !moved) facts.add(plan.opponent().trim());
        facts.add(stamp);
        facts.removeIf(String::isEmpty);
        return said(false, lede, word, false, facts.subList(0, Math.min(3, facts.size())), moved);
    }
}
