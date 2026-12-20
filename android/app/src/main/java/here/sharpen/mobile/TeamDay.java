package here.sharpen.mobile;

import static here.sharpen.mobile.DeviceMessage.MINUTE;

import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.TeamTask;
import here.sharpen.mobile.GameDay.Task;

/** Rally follows the team's work. A drive estimate or arrival time never changes the task. */
record TeamDay(Phase phase, boolean fresh, int shortfall, long until) {
    enum Phase { REPLIES, ROLL, BENCH, AFTER }

    static long freshUntil(long checked, long now, long limit) {
        long cutoff = Math.min(limit, checked + 5 * MINUTE);
        return checked <= now && now < cutoff ? cutoff : 0;
    }

    static long rollOpens(Plan plan) { return plan.start() - 90 * MINUTE; }

    static boolean dressedBy(Plan plan, long now) {
        return plan.confirmed() && !plan.finished() && now < plan.dress() && plan.dress() <= plan.start();
    }

    // The Home Screen can show the next game before the opted-in notification opens.
    static TeamDay at(Plan plan, long now, long checked) {
        if (!GameDay.eligible(plan, true, now)) return null;
        Phase phase;
        long until;
        boolean known;
        if (plan.finished() || now >= plan.end()) {
            phase = Phase.AFTER;
            until = GameDay.ends(plan);
            known = plan.teamTask() == TeamTask.ATTENDANCE || plan.teamTask() == TeamTask.MVP;
        } else if (now >= plan.start() || plan.teamTask() == TeamTask.BENCH) {
            // Only the explicit team state closes roll call early. An inactive or missing
            // roll, or having every expected player here, doesn't prove confirmation.
            phase = Phase.BENCH;
            until = now < plan.start() ? plan.start() : plan.end();
            known = now < plan.start() || !plan.bench().isEmpty();
        } else if (now >= rollOpens(plan)) {
            phase = Phase.ROLL;
            until = plan.start();
            known = plan.roll() != null && plan.roll().active();
        } else {
            phase = Phase.REPLIES;
            until = rollOpens(plan);
            known = plan.roll() != null;
        }

        long cutoff = known ? freshUntil(checked, now, until) : 0;
        int shortfall = 0;
        if (cutoff > 0 && phase == Phase.ROLL && plan.kind().equals("game") && plan.roll().shortfall() > 0) {
            long check = plan.start() - 15 * MINUTE;
            if (now < check) cutoff = Math.min(cutoff, check);
            else shortfall = plan.roll().shortfall();
        }
        return new TeamDay(phase, cutoff > 0, shortfall, cutoff > 0 ? cutoff : until);
    }

    boolean promote() {
        return phase == Phase.ROLL && fresh;
    }

    Task task() {
        return switch (phase) {
            case REPLIES, BENCH -> Task.TEAM;
            case ROLL -> Task.ROLL;
            case AFTER -> Task.AFTER;
        };
    }

    String path(Plan plan) {
        String tab = switch (phase) {
            case REPLIES, BENCH -> "lineup";
            case ROLL -> "roll";
            case AFTER -> "after";
        };
        return plan.path() + "&tab=" + tab;
    }
}
