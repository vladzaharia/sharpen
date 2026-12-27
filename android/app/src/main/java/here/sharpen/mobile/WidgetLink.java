package here.sharpen.mobile;

import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Snapshot;
import here.sharpen.mobile.DeviceMessage.Training;
import here.sharpen.mobile.GameTarget.Destination;

/** The launcher keeps a task and an opaque key. Resolve private data after the tap. */
enum WidgetLink {
    GAME, BAG, RINK, ROLL, LINEUP, SCHEDULE, ON_ICE, SESSIONS, PLAN, FAVORITE, WORKOUT, AWAY;

    String key(Snapshot snapshot, Training training) {
        String identity = training == null ? "" : training.teamId();
        // Don't send an old favorite or workout straight into a different one.
        if (this == FAVORITE && training != null && training.favorite() != null) {
            identity += ":" + training.favorite().drill();
        }
        if (this == WORKOUT && training != null && training.away() != null) {
            identity += ":" + training.away().title();
        }
        return HockeyLink.hash(snapshot.scope() + ":" + name() + ":" + identity);
    }

    static Destination resolve(Routes routes, Snapshot snapshot, String key, String task, long now) {
        if (snapshot == null || snapshot.at() > now || snapshot.expires() <= now || key == null || task == null) return null;
        WidgetLink link;
        try {
            link = valueOf(task);
        } catch (IllegalArgumentException unknown) {
            return null;
        }
        // An installed old widget may still hold a personal action after an app upgrade.
        if (!routes.product.equals("stride") && (link == AWAY || link == WORKOUT || link == SESSIONS)) return null;
        if (link == GAME || link == BAG || link == RINK || link == ROLL || link == LINEUP) {
            Plan plan = GameTarget.active(snapshot, key, now);
            if (plan == null || plan.finished() || !(plan.kind().equals("game") || plan.kind().equals("practice"))) {
                return null;
            }
            if (link == GAME) return new Destination(plan.path(), "", plan.end());
            if (link == ROLL) {
                if (!routes.product.equals("rally") || plan.roll() == null || !plan.roll().active()) return null;
                long cutoff = TeamDay.freshUntil(snapshot.at(), now, plan.start());
                return cutoff == 0 ? null : new Destination(plan.path() + "&tab=roll", "", cutoff);
            }
            if (link == LINEUP) {
                if (!routes.product.equals("rally") || !plan.captain()) return null;
                return new Destination(plan.path() + "&tab=lineup", "", plan.end());
            }
            if (!routes.product.equals("stride") || !plan.confirmed()) return null;
            String kit = GameTarget.kit(routes, snapshot, plan, link == BAG ? GameDay.Task.BAG : GameDay.Task.RINK);
            return new Destination(kit, "", plan.end());
        }
        if (snapshot.guild().isEmpty()) return null;
        String guild = "?guild=" + snapshot.guild();
        if (link == SCHEDULE && link.key(snapshot, null).equals(key)) {
            return new Destination(GameTarget.calendar(routes) + guild, "", snapshot.expires());
        }
        String base = routes.root + (routes.product.equals("stride") ? "/hone" : "/team/hone") + guild;
        if ((link == ON_ICE || link == SESSIONS) && key.equals(link.key(snapshot, null))) {
            return new Destination(base + "&section=" + (link == ON_ICE ? "onice" : "sessions"), "", snapshot.expires());
        }
        for (Training team : snapshot.training()) {
            if (!link.key(snapshot, team).equals(key)) continue;
            String section = switch (link) {
                case ON_ICE -> "onice";
                case SESSIONS -> "sessions";
                case PLAN -> team.ice() != null ? "plan" : null;
                case FAVORITE -> team.favorite() != null ? String.valueOf(team.favorite().drill()) : null;
                case WORKOUT -> team.plus() && team.away() != null ? "away&detail=active" : null;
                case AWAY -> team.plus() ? "away" : null;
                default -> null;
            };
            if (section == null) return null;
            String path = base + "&team=" + team.id() + "&section=" + section;
            return routes.validNext(path) ? new Destination(path, "", snapshot.expires()) : null;
        }
        return null;
    }
}
