package here.sharpen.mobile;

import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Snapshot;
import java.net.URI;
import java.util.Map;
import java.util.regex.Pattern;

/** A specific game link may never fall through to another team's next game. */
final class GameTarget {
    private static final Pattern WRITER = Pattern.compile("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}",
            Pattern.CASE_INSENSITIVE);

    static String calendar(Routes routes) {
        return routes.root + (routes.product.equals("stride") ? "/schedule" : "/team/calendar");
    }

    static boolean marked(Routes routes, URI uri) {
        if (!Routes.is(uri, routes.host, calendar(routes))) return false;
        Map<String, String> query = Routes.query(uri);
        return query != null && (query.containsKey("hockey") || query.containsKey("writer")
                || query.containsKey("plan"));
    }

    /** Revalidate taps against the current account and plan, including after a rink move. */
    static Plan active(Snapshot snapshot, String key, long now) {
        if (key == null || snapshot.expires() <= now) return null;
        for (Plan plan : snapshot.plans().values()) {
            if (plan.active(now) && HockeyLink.hash(snapshot.scope() + ":" + plan.id()).equals(key)) return plan;
        }
        return null;
    }

    record Destination(String path, String place, long until) {}

    static Destination directions(Snapshot snapshot, String key, long now) {
        Plan plan = active(snapshot, key, now);
        return plan == null ? null : new Destination(plan.path(), plan.place(), plan.end());
    }

    private static Destination team(Plan plan, long now, long checked) {
        TeamDay team = TeamDay.at(plan, now, checked);
        return team == null ? null : new Destination(team.path(plan), "", team.until());
    }

    static Destination widget(Snapshot snapshot, String key, long now) {
        Plan plan = active(snapshot, key, now);
        return plan == null ? null : team(plan, now, snapshot.at());
    }

    static String kit(Routes routes, Snapshot snapshot, Plan plan, GameDay.Task task) {
        return calendar(routes) + "?guild=" + snapshot.guild()
                + "&kit=" + (task == GameDay.Task.BAG ? "bag" : "rink") + "&trip=" + plan.id();
    }

    /** A widget is independent of the game selected for notifications. Recheck its own game. */
    static Destination widgetRink(Routes routes, Snapshot snapshot, String key, long now) {
        Plan plan = active(snapshot, key, now);
        if (!routes.product.equals("stride") || !GameDay.eligible(plan, false, now)) return null;
        GameDay day = GameDay.at(plan, now);
        if (day == null || day.directions() || day.task(false) != GameDay.Task.RINK) return null;
        return new Destination(kit(routes, snapshot, plan, GameDay.Task.RINK), "", plan.end());
    }

    /** Notification intents carry only the scoped hash and task. Resolve fresh data after unlock. */
    static Destination trip(Routes routes, Snapshot snapshot, String following, String key, String task, long now) {
        if (snapshot.expires() <= now
                || !HockeyLink.hash(snapshot.scope() + ":" + following).equals(key)) return null;
        Plan plan = snapshot.plans().get(following);
        if (!GameDay.eligible(plan, routes.product.equals("rally"), now)) return null;
        if (now < GameDay.opens(plan)) return null;
        // Resolve the current leadership task, including when another captain has
        // finished roll call since the phone displayed the original action.
        if (plan.captain()) return team(plan, now, snapshot.at());
        GameDay day = GameDay.at(plan, now);
        if (day == null) return null;
        String path = plan.path();
        String place = "";
        // A button from the previous stage can still open this game, never a different trip.
        GameDay.Task current = day.task(!snapshot.skates().isEmpty());
        if (GameDay.Task.MAP.name().equals(task) && day.directions()) {
            place = plan.place();
        } else if (GameDay.Task.RINK.name().equals(task) && now < plan.start()) {
            // Offered on the way there, and whenever the rink moves.
            path = kit(routes, snapshot, plan, GameDay.Task.RINK);
        } else if (current != null && current.name().equals(task)) {
            path = switch (current) {
                case SKATES -> routes.root + "/sharpening?guild=" + snapshot.guild() + "&skates=log";
                case BAG, RINK -> kit(routes, snapshot, plan, current);
                default -> path;
            };
        }
        return new Destination(path, place, day.target().time());
    }

    static Plan resolve(Routes routes, String requested, Snapshot snapshot, long now) {
        URI uri = Routes.https(requested);
        if (!routes.app(uri) || snapshot.expires() <= now) return null;
        String path = uri.getRawPath();
        Map<String, String> query = Routes.query(uri);
        if (!snapshot.guild().equals(query.getOrDefault("guild", snapshot.guild()))) return null;
        if (marked(routes, uri)) {
            if (query.size() != 3 || uri.getRawFragment() != null
                    || !WRITER.matcher(query.getOrDefault("writer", "")).matches()
                    || !HockeyLink.hash(snapshot.scope() + ":").equals(query.get("hockey"))) return null;
            return active(snapshot, query.get("plan"), now);
        }
        if (query.containsKey("hockey") || query.containsKey("plan") || query.containsKey("writer")) return null;
        boolean stride = routes.product.equals("stride");
        boolean list = path.isEmpty() || path.equals("/") || path.equals(routes.root)
                || path.equals(calendar(routes)) || stride && path.equals(routes.root + "/games");
        // Rally also accepts the short /<uuid> form. Routes.app has already checked the format.
        String target = !stride && !path.startsWith(routes.root) ? routes.root + path : path;
        String prefix = routes.root + (stride ? "/games/" : "/");
        if (!list && !target.startsWith(prefix)) return null;
        String team = query.get("team");
        // A date-specific gathering or public-ice link cannot fall through to a different game.
        if (list && query.containsKey("day")) return null;
        if (list && team == null) return snapshot.next(now);
        return snapshot.nextMatching(now, plan -> {
            if (!list && !plan.id().equals("game-" + target.substring(prefix.length()))) return false;
            URI saved = Routes.https(Routes.publicUrl(routes.host, plan.path()));
            return (list || Routes.is(saved, routes.host, target))
                    && (team == null || team.equals(Routes.query(saved).get("team")));
        });
    }
}
