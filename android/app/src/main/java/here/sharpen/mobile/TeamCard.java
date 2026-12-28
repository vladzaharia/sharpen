package here.sharpen.mobile;

import android.content.Context;
import android.content.res.Resources;
import android.text.format.DateFormat;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Roll;
import here.sharpen.mobile.DeviceMessage.TeamTask;

/** Only schedule times, tasks and anonymous observations can appear on an unlocked or locked phone. */
record TeamCard(String title, String detail, String asOf, String schedule, String chip, int action) {
    static TeamCard render(Context context, Plan plan, TeamDay day, long checked, long now) {
        Resources words = context.getResources();
        boolean use24 = DateFormat.is24HourFormat(context);
        boolean game = plan.kind().equals("game");
        boolean playing = !plan.finished() && now >= plan.start() && now < plan.end();
        int label = playing ? R.string.scheduled_end : !game ? R.string.practice_at
                : now < plan.start() ? R.string.puck_drop : R.string.game_at;
        String schedule = context.getString(label, GameTime.timeline(plan, playing ? plan.end() : plan.start(), use24));
        String stamp = day.fresh() ? context.getString(R.string.roll_as_of, GameTime.timeline(plan, checked, use24)) : "";
        String chip = context.getString(R.string.team);
        String title;
        String detail = "";
        int action;
        switch (day.phase()) {
            case REPLIES -> {
                action = R.string.team;
                title = context.getString(R.string.check_replies);
                if (day.fresh()) {
                    Roll roll = plan.roll();
                    String expected = words.getQuantityString(R.plurals.team_expected, roll.expected(), roll.expected());
                    String missing = words.getQuantityString(R.plurals.to_reply, roll.missing(), roll.missing());
                    if (game && roll.goalies() == 0) {
                        title = context.getString(R.string.no_goalie_confirmed);
                        detail = roll.missing() > 0 ? expected + ", " + missing : expected;
                    } else {
                        title = roll.missing() > 0 ? missing : expected;
                        if (roll.missing() > 0) detail = expected;
                        if (roll.goalies() > 0) {
                            String goalies = words.getQuantityString(R.plurals.roll_goalies, roll.goalies(), roll.goalies());
                            detail = detail.isEmpty() ? goalies : detail + ", " + goalies;
                        }
                    }
                }
            }
            case ROLL -> {
                action = R.string.roll_call;
                title = context.getString(R.string.check_arrivals);
                if (day.fresh()) {
                    Roll roll = plan.roll();
                    String here = words.getQuantityString(R.plurals.team_here, roll.arrived(), roll.arrived(), roll.expected());
                    String goalies = roll.goalies() > 0 ? coverage(words, roll)
                            : game ? context.getString(R.string.no_goalie_confirmed) : "";
                    if (day.shortfall() > 0) {
                        title = words.getQuantityString(R.plurals.short_to_start, day.shortfall(), day.shortfall());
                        detail = goalies.isEmpty() ? here : here + ", " + lowerFirst(goalies);
                    } else {
                        title = here;
                        detail = goalies;
                    }
                    String count = roll.arrived() + "/" + roll.expected();
                    if (count.length() <= 6) chip = count;
                }
            }
            case BENCH -> {
                action = R.string.team;
                boolean published = day.fresh() && !plan.bench().isEmpty();
                if (day.fresh() && now < plan.start()) {
                    title = context.getString(R.string.roll_confirmed);
                    if (published) detail = context.getString(R.string.review_lineup);
                } else title = context.getString(published ? R.string.review_lineup : R.string.check_team);
            }
            case AFTER -> {
                action = R.string.wrap_up;
                title = context.getString(!day.fresh() ? R.string.review_wrap_up
                        : plan.teamTask() == TeamTask.MVP ? R.string.choose_mvp : R.string.confirm_attendance);
            }
            default -> throw new IllegalStateException();
        }
        return new TeamCard(title, detail, stamp, schedule, chip, action);
    }

    /** A fact that follows a comma starts small. */
    static String lowerFirst(String fact) {
        return fact.isEmpty() ? fact : Character.toLowerCase(fact.charAt(0)) + fact.substring(1);
    }

    static String coverage(Resources words, Roll roll) {
        if (roll.goaliesHere() < 0) {
            return words.getQuantityString(R.plurals.goalies_expected, roll.goalies(), roll.goalies());
        }
        if (roll.goaliesHere() == 0) {
            return words.getQuantityString(R.plurals.goalies_unmarked, roll.goalies());
        }
        return words.getQuantityString(R.plurals.goalies_here, roll.goaliesHere(), roll.goaliesHere());
    }
}
