package here.sharpen.mobile;

import android.content.Context;
import android.content.res.Resources;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.format.DateFormat;
import android.text.style.RelativeSizeSpan;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Roll;
import here.sharpen.mobile.GameDay.Stage;
import here.sharpen.mobile.GameDay.Step;

/** One decision about what matters next, shared by all launcher sizes. */
record WidgetCard(String phase, CharSequence value, String caption, String hint, boolean start,
                  String detail, Roll arrivals, int action) {
    static WidgetCard at(Context context, Plan plan, long now, long checked) {
        if (plan == null) return new WidgetCard("", context.getString(R.string.next_game), "", "", false, "", null, 0);
        boolean use24 = DateFormat.is24HourFormat(context);
        if (plan.captain()) {
            TeamDay day = TeamDay.at(plan, now, checked);
            if (day != null) {
                TeamCard card = TeamCard.render(context, plan, day, checked, now);
                Roll arrivals = day.fresh() && day.phase() == TeamDay.Phase.ROLL && day.shortfall() == 0
                        ? plan.roll() : null;
                return team(card.title(), card.asOf(), card.detail(), arrivals, card.action());
            }
        } else if (plan.roll() != null && TeamDay.freshUntil(checked, now, plan.start()) > 0) {
            // A snapshot written before captain tasks were introduced can still contain a roll.
            Roll roll = plan.roll();
            Resources words = context.getResources();
            String headline = roll.active()
                    ? words.getQuantityString(R.plurals.team_here, roll.arrived(), roll.arrived(), roll.expected())
                    : roll.missing() > 0
                        ? words.getQuantityString(R.plurals.to_reply, roll.missing(), roll.missing())
                        : words.getQuantityString(R.plurals.team_expected, roll.expected(), roll.expected());
            String updated = context.getString(R.string.updated_at, GameTime.timeline(plan, checked, use24));
            String goalies = words.getQuantityString(R.plurals.roll_goalies, roll.goalies(), roll.goalies());
            return team(headline, updated, goalies, roll.active() ? roll : null, roll.active() ? R.string.roll_call : 0);
        }
        return trip(context, plan, now, use24);
    }

    CharSequence displayValue(boolean inline) {
        if (phase.isEmpty() && caption.isEmpty() && action != 0) {
            // Some launchers cache a one-line layout at the largest auto-size. Force
            // real wrapping for an instruction such as “No goalie confirmed”.
            String task = value.toString();
            int split = task.lastIndexOf(' ');
            return split > 0 ? task.substring(0, split) + "\n" + task.substring(split + 1) : task;
        }
        if (!inline || caption.isEmpty()) return value;
        SpannableString line = new SpannableString(value + " " + caption);
        line.setSpan(new RelativeSizeSpan(0.56f), value.length(), line.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return line;
    }

    private static WidgetCard team(String headline, String stamp, String detail, Roll arrivals, int action) {
        // Preserve TeamCard's wording. Only lift a leading count out of the sentence.
        int end = 0;
        while (end < headline.length() && Character.isDigit(headline.charAt(end))) end++;
        boolean count = end > 0 && end < headline.length() && Character.isWhitespace(headline.charAt(end));
        return new WidgetCard("", count ? headline.substring(0, end) : headline,
                count ? headline.substring(end + 1) : "", stamp, false, detail, arrivals, action);
    }

    private static WidgetCard trip(Context context, Plan plan, long now, boolean use24) {
        boolean stride = BuildConfig.PRODUCT.equals("stride");
        GameDay day = stride && plan.confirmed() ? GameDay.at(plan, now) : null;
        Step target = day != null ? day.target() : now < plan.start()
                ? new Step(Stage.START, plan.start()) : new Step(Stage.END, plan.end());
        String hint = "";
        if (day != null) {
            // A departure is the hard deadline. Show packing with it until the player leaves.
            if (target.stage() == Stage.PACK && day.steps().get(day.completed() + 1).stage() == Stage.LEAVE) {
                hint = context.getString(R.string.game_pack, GameTime.timeline(plan, target.time(), use24));
                target = day.steps().get(day.completed() + 1);
            } else if (target.stage() == Stage.LEAVE && GameLabels.hasPack(plan) && now >= plan.pack()) {
                hint = context.getString(R.string.pack_now);
            } else if (target.stage() == Stage.ARRIVE || target.stage() == Stage.DRESS) {
                hint = RinkWords.place(plan.place());
            }
        }
        int phase = switch (target.stage()) {
            case PACK -> R.string.widget_pack;
            case LEAVE -> R.string.widget_leave;
            case ARRIVE -> R.string.widget_arrive;
            case DRESS -> R.string.widget_dressed;
            case START -> plan.kind().equals("practice") ? R.string.widget_practice : R.string.widget_game;
            case END -> R.string.widget_end;
            case HEAD_HOME -> R.string.widget_return;
            case HOME -> R.string.widget_back;
        };
        String kit = stride ? GameLabels.jersey(context, plan.jersey()) : "";
        if (stride && !plan.duties().isEmpty()) {
            String duties = GameLabels.duties(context, plan.duties());
            kit += kit.isEmpty() ? duties : ", " + TeamCard.lowerFirst(duties);
        }
        int action = 0;
        if (stride && now >= GameDay.opens(plan) && !plan.finished()) {
            action = day != null && !day.directions() && day.task(false) == GameDay.Task.RINK
                    ? R.string.rink_details : R.string.directions;
        }
        return new WidgetCard(context.getString(phase), clock(plan, target.time(), use24), "", hint,
                target.stage() == Stage.START, kit, null, action);
    }

    /** Keep the rink weekday across midnight and the period on the time's baseline. */
    private static CharSequence clock(Plan plan, long time, boolean use24) {
        return styledTime(plan, time, use24, GameTime.timeline(plan, time, use24));
    }

    static CharSequence styledTime(Plan plan, long time, boolean use24, String line) {
        String clock = GameTime.chip(plan, time, use24);
        int start = line.indexOf(clock);
        if (start < 0) return line;
        SpannableString value = new SpannableString(line);
        if (start > 0) value.setSpan(new RelativeSizeSpan(0.52f), 0, start, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        int end = start + clock.length();
        if (end < line.length()) value.setSpan(new RelativeSizeSpan(0.45f), end, line.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return value;
    }
}
