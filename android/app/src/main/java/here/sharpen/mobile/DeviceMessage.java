package here.sharpen.mobile;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Predicate;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The only data the two products can send to the device. No HTML, arbitrary URLs or tokens. */
record DeviceMessage(String id, String action, String scope, Snapshot snapshot, String plan,
                     boolean enabled, long time, List<Range> ranges, boolean signedOut, boolean revoked,
                     boolean otherPerson,
                     boolean stopChecks, String icon, Workout workout) {
    static final long MINUTE = 60_000L;
    static final long DAY = 1440 * MINUTE;
    static final int MAX_BYTES = 1 << 20;
    private static final Pattern REQUEST = Pattern.compile("[A-Za-z0-9_-]{1,64}");
    private static final Pattern PLAN = Pattern.compile("[A-Za-z0-9_-]{1,100}");
    private static final Pattern WORDLESS = Pattern.compile("[A-Za-z0-9_,:.-]{0,100}");
    private static final Pattern DIGEST = Pattern.compile("[0-9a-f]{32}");
    private static final Pattern CONTROL = Pattern.compile("[\\p{Cntrl}\\u202a-\\u202e\\u2066-\\u2069]");

    record Range(String id, long start, long end, List<String> related) {
        Range(String id, long start, long end) {
            this(id, start, end, Collections.emptyList());
        }

        boolean overlaps(long from, long to) {
            return from < end && start < to;
        }
    }

    record Pause(long start, long end) {}

    record Workout(String id, String kind, long start, long end, List<Pause> pauses) {
        long activeSeconds() {
            long active = end - start;
            for (Pause pause : pauses) active -= pause.end() - pause.start();
            return active / 1000;
        }
    }

    record Roll(int expected, int arrived, int goalies, int missing, boolean active, int shortfall, int goaliesHere) {}

    enum TeamTask { NONE, BENCH, ATTENDANCE, MVP, COMPLETE }

    record Rule(String id, String title, String path) {}

    record Skates(String id, String name, int count, int interval, String due) {}

    record Plan(String id, String kind, String title, String place, long start, long end, ZoneId zone,
                String path, boolean confirmed, boolean include, boolean cancelled, boolean captain, boolean finished,
                String team, String teamId,
                long leave, long arrive, long dress, long headHome, long back, long pack,
                String jersey, String spot, String room, List<String> duties, List<String> dutyIds, String reply,
                List<String> bench, long published, Roll roll, TeamTask teamTask, String opponent) {
        boolean busy() { return kind.equals("busy"); }

        boolean active(long now) {
            return !busy() && !cancelled && end > now;
        }

        String group() {
            return teamId.isEmpty() ? HockeyLink.hash(team) : teamId;
        }
    }

    record Ice(int minutes, int people, boolean goalie, List<String> drills, List<Integer> durations, String pace) {}
    record Favorite(int drill, String title, int minutes) {}
    record Away(String title, String move, String reps, int set, int sets, int done, int total,
                String equipment, String next) {}
    record Training(String teamId, String id, String team, String tier, Ice ice, Favorite favorite, Away away) {
        boolean plus() { return tier.equals("plus"); }
    }

    record Snapshot(String scope, String guild, long at, long expires, long from, long to, Map<String, Plan> plans,
                    Set<String> incomplete, long subAvailableUntil, String refresh, List<Rule> rules,
                    List<Skates> skates, List<Training> training, String json) {
        boolean complete(String kind, long start) {
            return start >= from && start < to && !incomplete.contains(kind)
                    && (!kind.equals("busy") || incomplete.isEmpty());
        }

        /** Match the web planner. A sharpening or a travel block cannot replace the game. */
        Plan next(long now) {
            return next(now, "");
        }

        Plan next(long now, String team) {
            return nextMatching(now, plan -> team.isEmpty() || plan.group().equals(team));
        }

        Plan nextMatching(long now, Predicate<Plan> matches) {
            Plan next = null;
            for (Plan plan : plans.values()) {
                if (!plan.active(now) || !(plan.kind().equals("game") || plan.kind().equals("practice"))) continue;
                if (!matches.test(plan)) continue;
                if (next == null || plan.confirmed() && !next.confirmed()
                        || plan.confirmed() == next.confirmed() && next.start() > plan.start()) next = plan;
            }
            return next;
        }
    }

    private static void require(boolean allowed) throws JSONException {
        if (!allowed) throw new JSONException("Invalid device message");
    }

    static JSONObject read(String input) throws JSONException {
        require(input != null && input.length() <= MAX_BYTES
                && input.getBytes(StandardCharsets.UTF_8).length <= MAX_BYTES);
        // Bound recursion before the platform JSON decoder, including on old WebViews.
        int depth = 0;
        boolean quoted = false;
        for (int i = 0; i < input.length(); i++) {
            char c = input.charAt(i);
            if (quoted && c == '\\') i++;
            else if (c == '"') quoted = !quoted;
            else if (!quoted) {
                if (c == '{' || c == '[') require(++depth <= 8);
                if (c == '}' || c == ']') require(--depth >= 0);
                require(c != '\'' && c != '/' && c != '#');
            }
        }
        require(depth == 0 && !quoted);
        return new JSONObject(input);
    }

    /** The kind asked for by a touch message, or null for every other message. */
    static String feel(String input) {
        if (input.length() > 200) return null;
        try {
            JSONObject object = read(input);
            if (number(object, "v") != 1 || !"feel".equals(object.opt("action"))) return null;
            requestId(object);
            return object.getString("kind");
        } catch (JSONException | IllegalArgumentException invalid) {
            return null;
        }
    }

    /** The one address the share sheet may be given: a page of this app, never typed words. */
    static String share(String input, Routes routes) {
        if (input.length() > 1000) return null;
        try {
            JSONObject object = read(input);
            if (number(object, "v") != 1 || !"share".equals(object.opt("action")) || object.length() != 4) return null;
            requestId(object);
            String link = object.getString("url");
            URI page = link.length() > 500 ? null : Routes.https(link);
            if (!routes.app(page) || page.getRawFragment() != null) return null;
            for (Map.Entry<String, String> field : Routes.query(page).entrySet()) {
                if (field.getKey().equals("q") || field.getKey().equals("sig") || !WORDLESS.matcher(field.getKey()).matches()
                        || !WORDLESS.matcher(field.getValue()).matches()) return null;
            }
            return link;
        } catch (JSONException | IllegalArgumentException invalid) {
            return null;
        }
    }

    static String requestId(JSONObject object) throws JSONException {
        return identifier(object, "id", REQUEST);
    }

    static DeviceMessage parse(JSONObject object, Routes routes) throws JSONException {
        String id = requestId(object);
        require(number(object, "v") == 1);
        String action = identifier(object, "action", REQUEST);
        String scope = "", plan = "", icon = "";
        boolean enabled = false;
        long time = 0;
        Snapshot snapshot = null;
        Workout workout = null;
        require(action.equals("workout") == object.has("workout"));
        List<Range> ranges = Collections.emptyList();
        if (action.equals("sync")) {
            snapshot = snapshot(object.getJSONObject("snapshot"), routes);
            scope = snapshot.scope();
        } else if (action.equals("icon")) {
            if (object.has("icon")) icon = identifier(object, "icon", REQUEST);
        } else if (!action.equals("clear") && !action.equals("confirmed")) {
            scope = identifier(object, "scope", DIGEST);
            switch (action) {
                case "workout" -> {
                    require(routes.product.equals("stride") && object.length() == 5);
                    workout = workout(object.getJSONObject("workout"));
                }
                case "calendar", "alerts", "background", "search" -> enabled = flag(object, "enabled");
                case "conflicts" -> {
                    enabled = object.has("enabled") && flag(object, "enabled");
                    ranges = ranges(object.getJSONArray("ranges"));
                }
                case "save", "directions", "print", "follow", "wake" -> {
                    plan = identifier(object, "plan", PLAN);
                    if (action.equals("follow")) enabled = flag(object, "enabled");
                    if (action.equals("wake")) {
                        require(routes.product.equals("stride"));
                        time = number(object, "time");
                    }
                }
            }
        }
        boolean out = action.equals("clear") && object.has("signedOut") && flag(object, "signedOut");
        boolean revoked = action.equals("clear") && object.has("revoked") && flag(object, "revoked");
        boolean other = action.equals("clear") && object.has("otherPerson") && flag(object, "otherPerson");
        if (action.equals("clear") && object.has("scope")) scope = identifier(object, "scope", DIGEST);
        boolean stopChecks = action.equals("conflicts") && object.has("enabled") && !enabled && ranges.isEmpty();
        return new DeviceMessage(id, action, scope, snapshot, plan, enabled, time, ranges, out, revoked, other, stopChecks, icon, workout);
    }

    private static Workout workout(JSONObject object) throws JSONException {
        require(object.length() == 5);
        String id = identifier(object, "id", Pattern.compile("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"));
        String kind = identifier(object, "kind", REQUEST);
        require(kind.equals("hockey") || kind.equals("strength"));
        long start = number(object, "start");
        long end = number(object, "end");
        require(start >= 946_684_800_000L && end > start && end - start <= DAY);
        JSONArray list = object.getJSONArray("pauses");
        require(list.length() <= 200);
        ArrayList<Pause> pauses = new ArrayList<>();
        long last = start;
        for (int i = 0; i < list.length(); i++) {
            JSONArray pair = list.getJSONArray(i);
            require(pair.length() == 2);
            long from = instant(pair.get(0));
            long to = instant(pair.get(1));
            require(last < from && from < to && to < end);
            pauses.add(new Pause(from, to));
            last = to;
        }
        return new Workout(id, kind, start, end, Collections.unmodifiableList(pauses));
    }

    static Snapshot snapshot(JSONObject object, Routes routes) throws JSONException {
        String scope = identifier(object, "scope", DIGEST);
        long at = number(object, "at");
        long expires = number(object, "expires");
        long from = number(object, "from");
        long to = number(object, "to");
        require(expires > at && expires - at <= 36 * 60 * MINUTE && from <= at && to > at
                && to - from <= 58 * DAY && at - from <= 2 * DAY);
        JSONArray list = object.getJSONArray("plans");
        require(list.length() <= 512);
        Map<String, Plan> plans = new LinkedHashMap<>();
        boolean stride = routes.product.equals("stride");
        JSONArray teamPlans = new JSONArray();
        String guild = object.has("guild") ? text(object.get("guild"), 32) : "";
        require(guild.isEmpty() || guild.matches("[0-9]{1,32}"));
        for (int i = 0; i < list.length(); i++) {
            JSONObject source = list.getJSONObject(i);
            Plan plan = plan(source, routes);
            String owner = Routes.query(Routes.https(Routes.publicUrl(routes.host, plan.path()))).get("guild");
            require((guild.isEmpty() || guild.equals(owner)) && plans.put(plan.id(), plan) == null
                    && plan.start() >= from - 2 * DAY && plan.start() <= to + 3 * DAY);
            guild = owner;
            if (!stride && !plan.busy()) teamPlans.put(source);
        }
        if (!stride) {
            // Only personal travel buffers have kind "busy". Validate the whole legacy
            // payload first, including duplicate IDs and the club of each buffer.
            plans.values().removeIf(Plan::busy);
            object.put("plans", teamPlans);
        }
        // A review club is isolated to one short-lived reviewer session.
        if (guild.matches("9[0-9]{19}")) {
            expires = Math.min(expires, at + 12 * 60 * MINUTE);
            object.put("expires", expires);
        }
        Set<String> incomplete = new HashSet<>();
        for (String key : strings(object, "incomplete", 6, 12)) incomplete.add(kind(key));
        long available = optionalTime(object, "subAvailableUntil");
        String refresh = object.has("refresh") ? text(object.get("refresh"), 8192) : "";
        require(refresh.getBytes(StandardCharsets.UTF_8).length <= 8192);
        List<Rule> rules = rules(object, guild, routes);
        List<Skates> skates = skates(object, routes);
        List<Training> training = training(object, guild, stride);
        // Do not retain unknown future protocol fields in the offline copy.
        keep(object, "scope", "guild", "at", "expires", "from", "to", "plans", "incomplete",
                "subAvailableUntil", "refresh", "rules", "skates", "training");
        String json = object.toString();
        require(json.getBytes(StandardCharsets.UTF_8).length <= MAX_BYTES);
        return new Snapshot(scope, guild, at, expires, from, to, Collections.unmodifiableMap(plans),
                Collections.unmodifiableSet(incomplete), available, refresh, rules, skates, training, json);
    }

    private static List<Training> training(JSONObject source, String guild, boolean personal) throws JSONException {
        if (!source.has("training")) return Collections.emptyList();
        JSONArray teams = source.getJSONArray("training");
        require(teams.length() <= 12 && (teams.length() == 0 || !guild.isEmpty()));
        List<Training> result = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < teams.length(); i++) {
            JSONObject item = teams.getJSONObject(i);
            String group = identifier(item, "teamId", DIGEST);
            String id = identifier(item, "id", PLAN);
            // Match the schedule's deviceKey(guild, id). A label is not a team identifier.
            require(seen.add(group) && group.equals(HockeyLink.hash(new JSONArray().put(guild).put(id).toString())));
            String name = text(item.get("team"), 64);
            String tier = text(item.get("tier"), 8);
            require(!name.trim().isEmpty() && (tier.equals("training") || tier.equals("hone") || tier.equals("plus")));
            Ice ice = item.has("ice") ? ice(item.getJSONObject("ice")) : null;
            Favorite favorite = null;
            if (item.has("favorite")) {
                JSONObject field = item.getJSONObject("favorite");
                keep(field, "drill", "title", "minutes");
                favorite = new Favorite(bounded(field, "drill", 0, 999), label(field, "title"),
                        bounded(field, "minutes", 1, 120));
            }
            // Older Rally copies may still include a member's personal set. Discard it before
            // validation and persistence, keeping the team's drill plan intact.
            if (!personal) item.remove("away");
            require(!item.has("away") || tier.equals("plus"));
            Away away = item.has("away") ? away(item.getJSONObject("away")) : null;
            keep(item, "teamId", "id", "team", "tier", "ice", "favorite", "away");
            result.add(new Training(group, id, name, tier, ice, favorite, away));
        }
        return Collections.unmodifiableList(result);
    }

    private static Ice ice(JSONObject ice) throws JSONException {
        List<String> drills = strings(ice, "drills", 24, 80);
        require(!drills.isEmpty());
        for (String drill : drills) require(!drill.trim().isEmpty());
        List<Integer> durations = new ArrayList<>();
        if (ice.has("durations")) {
            JSONArray values = ice.getJSONArray("durations");
            require(values.length() == drills.size());
            for (int i = 0; i < values.length(); i++) {
                Object value = values.get(i);
                require(value instanceof Integer || value instanceof Long);
                long minutes = ((Number) value).longValue();
                require(minutes >= 1 && minutes <= 120);
                durations.add((int) minutes);
            }
        }
        boolean goalie = flag(ice, "goalie");
        String pace = ice.has("pace") ? label(ice, "pace") : "";
        require(pace.isEmpty() || goalie && (pace.equals("No shots") || pace.equals("Low shots") || pace.equals("Slow feeds")));
        keep(ice, "drills", "durations", "minutes", "people", "goalie", "pace");
        return new Ice(bounded(ice, "minutes", 5, 120), bounded(ice, "people", 1, 3), goalie, drills,
                Collections.unmodifiableList(durations), pace);
    }

    private static Away away(JSONObject away) throws JSONException {
        int total = bounded(away, "total", 1, 256);
        int sets = bounded(away, "sets", 1, total);
        int set = bounded(away, "set", 1, sets);
        int done = bounded(away, "done", 0, total - 1);
        keep(away, "title", "move", "reps", "set", "sets", "done", "total", "equipment", "next");
        return new Away(label(away, "title"), label(away, "move"), label(away, "reps"),
                set, sets, done, total, away.has("equipment") ? label(away, "equipment") : "",
                away.has("next") ? label(away, "next") : "");
    }

    private static String label(JSONObject object, String field) throws JSONException {
        String value = text(object.get(field), 80);
        require(!value.trim().isEmpty());
        return value;
    }

    private static int bounded(JSONObject object, String field, int min, int max) throws JSONException {
        int value = count(object, field);
        require(value >= min && value <= max);
        return value;
    }

    private static List<Rule> rules(JSONObject source, String guild, Routes routes) throws JSONException {
        if (!source.has("rules")) return Collections.emptyList();
        JSONArray data = source.getJSONArray("rules");
        require(data.length() <= 320);
        List<Rule> rules = new ArrayList<>();
        boolean stride = routes.product.equals("stride");
        String page = routes.root + (stride ? "/rules" : "/team/rules");
        for (int i = 0; i < data.length(); i++) {
            JSONObject row = data.getJSONObject(i);
            String id = identifier(row, "id", DIGEST);
            String path = text(row.get("path"), 300);
            require(routes.validNext(path) && path.startsWith(page + "?"));
            Map<String, String> query = Routes.query(Routes.https(Routes.publicUrl(routes.host, path)));
            require(query != null && !guild.isEmpty() && guild.equals(query.get("guild"))
                    && id.equals(query.get("rule")) && query.size() == (stride ? 2 : 3)
                    && (stride || PLAN.matcher(query.getOrDefault("team", "")).matches()));
            rules.add(new Rule(id, text(row.get("title"), 200), path));
            keep(row, "id", "title", "path");
        }
        return Collections.unmodifiableList(rules);
    }

    private static List<Skates> skates(JSONObject source, Routes routes) throws JSONException {
        if (!source.has("skates")) return Collections.emptyList();
        JSONArray data = source.getJSONArray("skates");
        require(data.length() <= 12 && (data.length() == 0 || routes.product.equals("stride")));
        List<Skates> skates = new ArrayList<>();
        for (int i = 0; i < data.length(); i++) {
            JSONObject row = data.getJSONObject(i);
            skates.add(new Skates(identifier(row, "id", REQUEST), text(row.get("name"), 120),
                    count(row, "count"), count(row, "interval"),
                    row.has("dueKey") ? identifier(row, "dueKey", DIGEST) : ""));
            keep(row, "id", "name", "count", "interval", "dueKey");
        }
        return Collections.unmodifiableList(skates);
    }

    private static Plan plan(JSONObject object, Routes routes) throws JSONException {
        String key = identifier(object, "id", PLAN);
        String kind = kind(text(object.get("kind"), 12));
        long start = number(object, "start");
        long end = number(object, "end");
        require(start < end && end - start <= 58 * DAY);
        ZoneId zone;
        String path = text(object.get("path"), 300);
        require(routes.validNext(path));
        Map<String, String> params = Routes.query(Routes.https(Routes.publicUrl(routes.host, path)));
        require(params != null && params.containsKey("guild") && params.get("guild").matches("[0-9]{1,32}"));
        try {
            for (Map.Entry<String, String> field : params.entrySet()) {
                switch (field.getKey()) {
                    case "guild" -> { }
                    case "team" -> require(PLAN.matcher(field.getValue()).matches());
                    case "day" -> LocalDate.parse(field.getValue());
                    default -> require(false);
                }
            }
            zone = ZoneId.of(text(object.get("zone"), 80));
        } catch (DateTimeException invalid) {
            throw new JSONException("Invalid schedule");
        }
        boolean stride = routes.product.equals("stride");
        boolean captain = object.has("captain") && flag(object, "captain");
        require(!captain || !stride && (kind.equals("game") || kind.equals("practice"))
                && params.containsKey("team") && key.startsWith("game-")
                && path.startsWith(routes.root + "/" + key.substring(5) + "?"));
        String reply = object.has("reply") ? identifier(object, "reply", DIGEST) : "";
        require(reply.isEmpty() || stride && (kind.equals("game") || kind.equals("practice")));
        TeamTask teamTask = TeamTask.NONE;
        if (object.has("teamTask")) {
            require(captain);
            teamTask = switch (text(object.get("teamTask"), 10)) {
                case "bench" -> TeamTask.BENCH;
                case "attendance" -> TeamTask.ATTENDANCE;
                case "mvp" -> TeamTask.MVP;
                case "complete" -> TeamTask.COMPLETE;
                default -> throw new JSONException("Invalid team task");
            };
        }
        Roll roll = null;
        if (object.has("roll")) {
            JSONObject data = object.getJSONObject("roll");
            require(!stride);
            roll = new Roll(count(data, "expected"), count(data, "arrived"), count(data, "goalies"),
                    count(data, "missing"), flag(data, "active"), data.has("short") ? count(data, "short") : -1,
                    data.has("goaliesHere") ? count(data, "goaliesHere") : -1);
            require(roll.goaliesHere() <= Math.min(roll.arrived(), roll.goalies()));
            keep(data, "expected", "arrived", "goalies", "missing", "active", "short", "goaliesHere");
        }
        List<String> bench = strings(object, "bench", 100, 500);
        long published = optionalTime(object, "published");
        require(bench.isEmpty() || !stride && published > 0);
        List<String> duties = strings(object, "duties", 32, 180);
        List<String> dutyIds = strings(object, "dutyIds", 32, 32);
        if (object.has("dutyIds")) {
            require(stride && dutyIds.size() == duties.size());
            for (String id : dutyIds) require(DIGEST.matcher(id).matches());
        }
        if (!stride) {
            // A previously saved Rally schedule may include an individual's trip.
            // The team's dressed-by deadline remains relevant to captains.
            object.remove("pack");
            object.remove("leave");
            object.remove("arrive");
            object.remove("headHome");
            object.remove("back");
        }
        keep(object, "id", "kind", "title", "place", "start", "end", "zone", "path", "confirmed", "captain", "final",
                "include", "cancelled", "team", "teamId", "leave", "arrive", "dress", "headHome", "back", "pack", "jersey",
                "spot", "room", "duties", "dutyIds", "reply", "bench", "published", "roll", "teamTask", "opponent");
        return new Plan(key, kind, text(object.get("title"), 300), text(object.get("place"), 500),
                start, end, zone, path, flag(object, "confirmed"), flag(object, "include"),
                flag(object, "cancelled"), captain, object.has("final") && flag(object, "final"), optionalText(object, "team"),
                object.has("teamId") ? identifier(object, "teamId", DIGEST) : "", optionalTime(object, "leave"),
                optionalTime(object, "arrive"), optionalTime(object, "dress"),
                optionalTime(object, "headHome"), optionalTime(object, "back"),
                optionalTime(object, "pack"), optionalText(object, "jersey"), optionalText(object, "spot"),
                optionalText(object, "room"), duties, dutyIds, reply, bench, published, roll, teamTask,
                optionalText(object, "opponent"));
    }

    private static List<Range> ranges(JSONArray list) throws JSONException {
        require(list.length() <= 128);
        Set<String> seen = new HashSet<>();
        List<Range> ranges = new ArrayList<>();
        for (int i = 0; i < list.length(); i++) {
            JSONObject range = list.getJSONObject(i);
            String id = identifier(range, "id", PLAN);
            long start = number(range, "start");
            long end = number(range, "end");
            require(seen.add(id) && end > start && end - start <= 2 * DAY);
            List<String> related = strings(range, "related", 16, 100);
            for (String key : related) require(PLAN.matcher(key).matches());
            ranges.add(new Range(id, start, end, related));
        }
        return Collections.unmodifiableList(ranges);
    }

    private static void keep(JSONObject source, String... fields) {
        Set<String> allowed = new HashSet<>();
        Collections.addAll(allowed, fields);
        var keys = source.keys();
        while (keys.hasNext()) if (!allowed.contains(keys.next())) keys.remove();
    }

    static String kind(String value) throws JSONException {
        return switch (value) {
            case "game", "practice", "event", "ice", "sharpening", "busy" -> value;
            default -> throw new JSONException("Invalid plan type");
        };
    }

    private static List<String> strings(JSONObject object, String key, int limit, int length) throws JSONException {
        if (!object.has(key)) return Collections.emptyList();
        JSONArray array = object.getJSONArray(key);
        require(array.length() <= limit);
        List<String> values = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) values.add(text(array.get(i), length));
        return Collections.unmodifiableList(values);
    }

    private static String text(Object value, int limit) throws JSONException {
        require(value instanceof String s && s.length() <= limit && !CONTROL.matcher(s).find());
        return (String) value;
    }

    private static String optionalText(JSONObject object, String key) throws JSONException {
        return object.has(key) ? text(object.get(key), 300) : "";
    }

    private static String identifier(JSONObject object, String key, Pattern format) throws JSONException {
        String value = text(object.get(key), 100);
        require(format.matcher(value).matches());
        return value;
    }

    private static boolean flag(JSONObject object, String key) throws JSONException {
        Object value = object.get(key);
        require(value instanceof Boolean);
        return (boolean) value;
    }

    private static long number(JSONObject object, String key) throws JSONException {
        return instant(object.get(key));
    }

    private static long instant(Object value) throws JSONException {
        require(value instanceof Integer || value instanceof Long);
        long n = ((Number) value).longValue();
        require(n >= 0 && n <= 4_102_444_800_000L);
        return n;
    }

    private static long optionalTime(JSONObject object, String key) throws JSONException {
        return object.has(key) ? number(object, key) : 0;
    }

    private static int count(JSONObject object, String key) throws JSONException {
        long value = number(object, key);
        require(value <= 10_000);
        return (int) value;
    }
}
