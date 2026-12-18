package here.sharpen.mobile;

import static here.sharpen.mobile.DeviceMessage.MINUTE;

import here.sharpen.mobile.DeviceMessage.Plan;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Stride’s planned milestones. Passing a deadline never implies attendance or a location. */
record GameDay(List<Step> steps, int completed, int start, boolean directions) {
    enum Stage { PACK, LEAVE, ARRIVE, DRESS, START, END, HEAD_HOME, HOME }
    enum Task { GAME, BAG, RINK, SKATES, MAP, TEAM, ROLL, AFTER }

    record Step(Stage stage, long time) {}

    private static final long IMMINENT = 15 * MINUTE;

    static long opens(Plan plan) {
        if (plan.captain()) return plan.start() - 180 * MINUTE;
        long pack = plan.pack() > 0 ? plan.pack() : plan.start();
        return Math.max(plan.start() - 7 * 60 * MINUTE,
                Math.min(plan.start() - 3 * 60 * MINUTE, pack - IMMINENT));
    }

    static long ends(Plan plan) {
        if (plan.captain()) return plan.teamTask() == DeviceMessage.TeamTask.COMPLETE ? 0 : plan.end() + 60 * MINUTE;
        if (plan.finished() && plan.back() <= plan.end()) return 0;
        return Math.max(plan.end(), plan.back());
    }

    static boolean eligible(Plan plan, boolean captain, long now) {
        return plan != null && plan.captain() == captain && !plan.cancelled() && plan.confirmed() && ends(plan) > now
                && (plan.kind().equals("game") || plan.kind().equals("practice"));
    }

    static GameDay at(Plan plan, long now) {
        if (plan.captain() || now < opens(plan) || now >= ends(plan)) return null;
        List<Step> steps = new ArrayList<>();
        steps.add(new Step(Stage.START, plan.start()));
        // Work back from ice time. If two targets coincide, the later task wins.
        before(steps, Stage.DRESS, plan.dress());
        before(steps, Stage.ARRIVE, plan.arrive());
        before(steps, Stage.LEAVE, plan.leave());
        before(steps, Stage.PACK, plan.pack());
        int start = steps.size() - 1;
        steps.add(new Step(Stage.END, plan.end()));
        if (plan.end() < plan.headHome() && plan.headHome() < plan.back()) {
            steps.add(new Step(Stage.HEAD_HOME, plan.headHome()));
        }
        if (plan.back() > plan.end()) steps.add(new Step(Stage.HOME, plan.back()));
        // An actual final preempts the scheduled finish. Keep the planned return times.
        int completed = plan.finished() ? start + 2 : 0;
        while (steps.get(completed).time() <= now) completed++;
        long arrival = plan.arrive() > 0 ? plan.arrive() : plan.dress();
        boolean directions = !plan.finished() && now < plan.start() && (arrival <= 0 || now < arrival);
        return new GameDay(steps, completed, start, directions);
    }

    private static void before(List<Step> steps, Stage stage, long time) {
        if (time > 0 && time < steps.get(0).time()) steps.add(0, new Step(stage, time));
    }

    Step target() {
        return steps.get(completed);
    }

    /** Prefer the next two relevant times, keeping puck drop visible while packing. */
    List<Step> supporting() {
        int next = completed + 1;
        if (target().stage() == Stage.HOME) return steps.subList(start + 1, start + 2);
        if (target().stage() == Stage.START && steps.size() > start + 2) {
            return Arrays.asList(steps.get(next), steps.get(steps.size() - 1));
        }
        if (next == steps.size()) return steps.subList(start, start + 1);
        if (target().stage() == Stage.PACK && next < start) {
            return Arrays.asList(steps.get(next), steps.get(start));
        }
        int limit = completed < start ? start + 1 : steps.size();
        return steps.subList(next, Math.min(limit, next + 2));
    }

    /** The progress rail ends at the scheduled finish. The trip home is an ordinary update. */
    int milestones() {
        return start + 2;
    }

    boolean showProgress() {
        return completed > 0 && completed < milestones();
    }

    boolean promote(long now) {
        return showProgress() || completed == 0 && target().time() - now <= IMMINENT;
    }

    Task task(boolean skates) {
        return switch (target().stage()) {
            case PACK, LEAVE -> Task.BAG;
            case ARRIVE -> null;
            case DRESS, START, END -> Task.RINK;
            case HEAD_HOME, HOME -> skates ? Task.SKATES : null;
        };
    }

    long refreshAt(long now) {
        return completed == 0 && !promote(now) ? target().time() - IMMINENT : target().time();
    }
}
