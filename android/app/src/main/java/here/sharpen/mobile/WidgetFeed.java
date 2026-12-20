package here.sharpen.mobile;

import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Snapshot;
import here.sharpen.mobile.DeviceMessage.Training;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/** The schedule is chronological. Next game and My kit prefer a confirmed event. */
record WidgetFeed(WidgetKind kind, Snapshot snapshot, long now, long checked, Plan game,
                  List<Plan> games, Training training, TrainingMode mode) {
    static WidgetFeed empty(WidgetKind kind) {
        return new WidgetFeed(kind, null, 0, 0, null, Collections.emptyList(), null, TrainingMode.NEXT);
    }

    static WidgetFeed select(WidgetKind kind, Snapshot snapshot, long now, String team, TrainingMode mode) {
        if (snapshot == null || now >= snapshot.expires() || now < snapshot.at()) return empty(kind);
        if (kind == WidgetKind.TRAINING) {
            Training chosen = mode.choose(snapshot.training(), team);
            // A removed team must not drop through to another team's library.
            if (chosen == null && !team.isEmpty()) return empty(kind);
            return new WidgetFeed(kind, snapshot, now, snapshot.at(), null, Collections.emptyList(), chosen, mode);
        }
        List<Plan> games = new ArrayList<>();
        if (kind == WidgetKind.SCHEDULE) {
            for (Plan game : snapshot.plans().values()) {
                if (game.active(now) && !game.finished() && (team.isEmpty() || game.group().equals(team))
                        && (game.kind().equals("practice") || game.kind().equals("game"))) games.add(game);
            }
            games.sort(Comparator.comparingLong(Plan::start).thenComparing(Plan::id));
        }
        Plan game = switch (kind) {
            case SCHEDULE -> games.isEmpty() ? null : games.get(0);
            case TEAM -> snapshot.nextMatching(now, plan -> (team.isEmpty() || plan.group().equals(team))
                    && (BuildConfig.PRODUCT.equals("stride") ? plan.confirmed() && !plan.finished()
                    : plan.captain() && TeamDay.at(plan, now, snapshot.at()) != null));
            default -> snapshot.next(now, team);
        };
        return new WidgetFeed(kind, snapshot, now, snapshot.at(), game, Collections.unmodifiableList(games), null, mode);
    }

    long transition() {
        if (kind != WidgetKind.SCHEDULE) return GameWidget.transition(game, now, checked);
        long next = Long.MAX_VALUE;
        for (Plan entry : games) {
            next = Math.min(next, entry.start() > now ? entry.start() : entry.end());
        }
        return next;
    }
}
