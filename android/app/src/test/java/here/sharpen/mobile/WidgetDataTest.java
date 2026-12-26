package here.sharpen.mobile;

import static here.sharpen.mobile.DeviceMessage.DAY;
import static here.sharpen.mobile.DeviceMessage.MINUTE;
import static org.junit.Assert.*;

import here.sharpen.mobile.DeviceMessage.Snapshot;
import here.sharpen.mobile.DeviceMessage.Training;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

public class WidgetDataTest {
    private static final long NOW = 1_800_000_000_000L;
    private static final String SCOPE = "0123456789abcdef0123456789abcdef";
    private final Routes routes = new Routes(BuildConfig.PRODUCT);
    private final boolean stride = routes.product.equals("stride");

    private static String group(String team) {
        return HockeyLink.hash("[\"42\",\"" + team + "\"]");
    }

    private JSONObject data() throws JSONException {
        return new JSONObject().put("scope", SCOPE).put("guild", "42").put("at", NOW)
                .put("expires", NOW + DAY).put("from", NOW).put("to", NOW + 56 * DAY)
                .put("plans", new JSONArray());
    }

    private static JSONObject team(String id) throws JSONException {
        return new JSONObject().put("teamId", group(id)).put("id", id).put("team", "Owls").put("tier", "training");
    }

    private static JSONObject ice() throws JSONException {
        return new JSONObject().put("minutes", 22).put("people", 2).put("goalie", true).put("pace", "Low shots")
                .put("drills", new JSONArray().put("Staggered entry").put("Low outlet"))
                .put("durations", new JSONArray().put(12).put(10));
    }

    private static JSONObject favorite(int drill) throws JSONException {
        return new JSONObject().put("drill", drill).put("title", "Catch in stride").put("minutes", 8);
    }

    private static JSONObject away() throws JSONException {
        return new JSONObject().put("title", "Warmup").put("move", "Side steps").put("reps", "8 reps")
                .put("set", 2).put("sets", 3).put("done", 4).put("total", 9)
                .put("equipment", "Band").put("next", "Step-ups");
    }

    private Snapshot training(JSONObject... teams) throws JSONException {
        JSONArray values = new JSONArray();
        for (JSONObject team : teams) values.put(team);
        return DeviceMessage.snapshot(data().put("training", values), routes);
    }

    @Test public void onlyAMarkOnTheAppsOwnColourIsDrawnInInk() {
        assertTrue(look(R.color.accent, true).wholeMark());
        assertFalse(look(R.color.widget_quiet, true).wholeMark());
        assertFalse(look(R.color.accent, false).wholeMark());
    }

    private static WidgetSurface.Look look(int paint, boolean mark) {
        return new WidgetSurface.Look(paint, new int[5], null, null, mark, false, null);
    }

    @Test public void trainingIsOptionalValidatedAndMinimized() throws JSONException {
        assertTrue(DeviceMessage.snapshot(data(), routes).training().isEmpty());
        Snapshot sample = training(team("blue").put("tier", "plus").put("film", "redacted")
                .put("ice", ice().put("url", "redacted")).put("favorite", favorite(0).put("notes", "redacted"))
                .put("away", away().put("history", "redacted")));
        assertFalse(sample.json().contains("redacted"));
        Training saved = sample.training().get(0);
        assertEquals(List.of(12, 10), saved.ice().durations());
        assertEquals("Low shots", saved.ice().pace());
        assertEquals(0, saved.favorite().drill());
        if (stride) {
            assertEquals("Band", saved.away().equipment());
            assertEquals("Step-ups", saved.away().next());
        } else {
            assertNull(saved.away());
            assertFalse(sample.json().contains("\"away\""));
            assertFalse(sample.json().contains("Step-ups"));
        }
        assertEquals(saved, DeviceMessage.snapshot(new JSONObject(sample.json()), routes).training().get(0));
        assertThrows(JSONException.class, () -> training(team("blue"), team("blue")));
        assertThrows(JSONException.class, () -> training(team("blue").put("teamId", group("gold"))));
        assertThrows(JSONException.class, () -> training(team("blue&other")));
        assertThrows(JSONException.class, () -> training(team("blue").put("team", "  ")));
        assertThrows(JSONException.class, () -> training(team("blue").put("tier", "other")));
        assertThrows(JSONException.class, () -> training(team("blue").put("ice", ice().put("goalie", false))));
        assertThrows(JSONException.class, () -> training(team("blue").put("ice", ice().put("pace", "High shots"))));
        assertThrows(JSONException.class, () -> training(team("blue").put("ice", ice().put("people", 4))));
        assertThrows(JSONException.class, () -> training(team("blue").put("ice", ice().put("minutes", 4.9))));
        assertThrows(JSONException.class, () -> training(team("blue").put("ice", ice().put("drills", new JSONArray()))));
        assertThrows(JSONException.class, () -> training(team("blue").put("ice", ice().put("durations", new JSONArray().put(22)))));
        assertThrows(JSONException.class, () -> training(team("blue").put("favorite", favorite(1000))));
        assertThrows(JSONException.class, () -> training(team("blue").put("favorite", favorite(4).put("title", "Ice\nplan"))));
        if (stride) {
            assertThrows(JSONException.class, () -> training(team("blue").put("tier", "hone").put("away", away())));
            assertThrows(JSONException.class, () -> training(team("blue").put("tier", "plus").put("away", away().put("done", 9))));
            assertThrows(JSONException.class, () -> training(team("blue").put("tier", "plus").put("away", away().put("set", 4))));
        } else {
            // A legacy personal field cannot hide a valid team plan, even if malformed.
            Snapshot old = training(team("blue").put("tier", "hone").put("away", "old private workout")
                    .put("ice", ice().put("people", 1)));
            assertFalse(old.json().contains("old private workout"));
            assertEquals(1, old.training().get(0).ice().people());
        }
        JSONArray many = new JSONArray();
        for (int i = 0; i < 13; i++) many.put(team("blue-" + i));
        assertThrows(JSONException.class, () -> DeviceMessage.snapshot(data().put("training", many), routes));
    }

    @Test public void trainingChoicesRespectSpecificTeamsAndCurrentAccess() throws JSONException {
        Snapshot sample = training(team("red").put("favorite", favorite(0)), team("blue").put("ice", ice()),
                team("gold").put("tier", "plus").put("away", away()));
        assertEquals(stride ? "gold" : "blue", TrainingMode.NEXT.choose(sample.training(), "").id());
        assertEquals("red", TrainingMode.FAVORITE.choose(sample.training(), "").id());
        assertEquals("blue", TrainingMode.ICE.choose(sample.training(), "").id());
        assertEquals("red", TrainingMode.NEXT.choose(sample.training(), group("red")).id());
        assertEquals("blue", TrainingMode.WORKOUT.choose(sample.training(), group("blue")).id());
        assertEquals(stride, TrainingMode.WORKOUT.offered(sample.training(), ""));
        assertEquals(stride ? TrainingMode.WORKOUT : TrainingMode.NEXT, TrainingMode.read("workout"));
        WidgetFeed migrated = WidgetFeed.select(WidgetKind.TRAINING, sample, NOW, group("blue"), TrainingMode.WORKOUT);
        assertEquals(stride ? TrainingMode.WORKOUT : TrainingMode.NEXT, migrated.mode());
        assertEquals("blue", migrated.training().id());
        assertFalse(TrainingMode.WORKOUT.offered(sample.training(), group("blue")));
        assertEquals(stride, TrainingMode.WORKOUT.offered(sample.training(), group("gold")));
        assertFalse(TrainingMode.WORKOUT.offered(sample.training(), group("removed")));
        assertTrue(TrainingMode.ICE.offered(sample.training(), group("red")));
        assertEquals(TrainingMode.NEXT, TrainingMode.read("unknown"));
        assertNull(WidgetFeed.select(WidgetKind.TRAINING, sample, NOW, group("removed"), TrainingMode.NEXT).snapshot());
        assertNull(WidgetFeed.select(WidgetKind.TRAINING, sample, NOW - 1, "", TrainingMode.NEXT).snapshot());
        assertNull(WidgetFeed.select(WidgetKind.TRAINING, sample, sample.expires(), "", TrainingMode.NEXT).snapshot());
        assertNull(WidgetFeed.select(WidgetKind.TRAINING, null, NOW, "", TrainingMode.NEXT).snapshot());
        assertEquals(Long.MAX_VALUE, WidgetFeed.select(WidgetKind.TRAINING, sample, NOW, "", TrainingMode.ICE).transition());
    }

    @Test public void scopedTrainingLinksRouteOnlyToTheCurrentSelection() throws JSONException {
        String base = (BuildConfig.PRODUCT.equals("stride") ? "/apps/player/hone" : "/apps/gameday/team/hone")
                + "?guild=42&team=blue&section=";
        Snapshot sample = training(team("blue").put("tier", "plus").put("ice", ice())
                .put("favorite", favorite(0)).put("away", away()));
        Snapshot changed = training(team("blue").put("favorite", favorite(1)));
        Snapshot other = DeviceMessage.snapshot(new JSONObject(sample.json()).put("scope", HockeyLink.hash("other")), routes);
        for (WidgetLink link : List.of(WidgetLink.ON_ICE, WidgetLink.SESSIONS, WidgetLink.PLAN, WidgetLink.FAVORITE,
                WidgetLink.WORKOUT, WidgetLink.AWAY)) {
            String section = switch (link) {
                case ON_ICE -> "onice";
                case SESSIONS -> "sessions";
                case PLAN -> "plan";
                case FAVORITE -> "0";
                case WORKOUT -> "away&detail=active";
                default -> "away";
            };
            String key = link.key(sample, sample.training().get(0));
            assertTrue(key.matches("[0-9a-f]{32}"));
            if (!stride && (link == WidgetLink.SESSIONS || link == WidgetLink.WORKOUT || link == WidgetLink.AWAY)) {
                assertNull(WidgetLink.resolve(routes, sample, key, link.name(), NOW));
                assertNull(WidgetLink.resolve(routes, sample, link.key(sample, null), link.name(), NOW));
                if (link != WidgetLink.SESSIONS) assertFalse(routes.validNext(base + section));
                continue;
            }
            assertTrue(routes.validNext(base + section));
            assertEquals(base + section, WidgetLink.resolve(routes, sample, key, link.name(), NOW).path());
            assertNull(WidgetLink.resolve(routes, other, key, link.name(), NOW));
            assertNull(WidgetLink.resolve(routes, sample, key, link.name(), sample.expires()));
            assertNull(WidgetLink.resolve(routes, sample, key, link.name(), NOW - 1));
            assertNull(WidgetLink.resolve(routes, training(), key, link.name(), NOW));
            if (link != WidgetLink.ON_ICE && link != WidgetLink.SESSIONS) {
                assertNull(WidgetLink.resolve(routes, changed, key, link.name(), NOW));
            }
        }
        String key = WidgetLink.WORKOUT.key(sample, sample.training().get(0));
        assertNull(WidgetLink.resolve(routes, sample, key, "UNKNOWN", NOW));
        assertNull(WidgetLink.resolve(routes, sample, key, "FAVORITE", NOW));
        assertNull(WidgetLink.resolve(routes, null, key, "WORKOUT", NOW));
    }

    @Test public void captainPracticeKeepsDrillsButRejectsPersonalLinksAndLegacyTaps() throws JSONException {
        Routes rally = new Routes("rally");
        Routes player = new Routes("stride");
        for (String section : List.of("away", "away&detail=active", "%61way", "log", "onice&detail=log")) {
            assertFalse(rally.validNext(rally.root + "/team/hone?section=" + section));
            assertTrue(player.validNext(player.root + "/hone?section=" + section));
        }
        for (String section : List.of("onice", "plan", "sessions", "0", "coaching", "goalies")) {
            assertTrue(rally.validNext(rally.root + "/team/hone?section=" + section));
        }
        Snapshot old = DeviceMessage.snapshot(data().put("training", new JSONArray().put(
                team("blue").put("tier", "plus").put("away", away()).put("ice", ice()))), player);
        var team = old.training().get(0);
        for (var link : List.of(WidgetLink.WORKOUT, WidgetLink.AWAY)) {
            String key = link.key(old, team);
            assertNotNull(WidgetLink.resolve(player, old, key, link.name(), NOW));
            assertNull(WidgetLink.resolve(rally, old, key, link.name(), NOW));
        }
    }

    private JSONObject event(String kind, String id, String team, int minutes) throws JSONException {
        long start = NOW + minutes * MINUTE;
        return new JSONObject().put("id", id).put("kind", kind).put("teamId", group(team)).put("team", "Owls")
                .put("title", id).put("place", "West").put("start", start).put("end", start + 60 * MINUTE).put("zone", "America/Los_Angeles")
                .put("path", routes.root + "?guild=42").put("confirmed", true).put("include", true).put("cancelled", false);
    }

    @Test public void scheduleSortsWithoutPromotingConfirmedGamesOrIncludingPersonalBlocks() throws JSONException {
        Snapshot sample = DeviceMessage.snapshot(data().put("plans", new JSONArray()
                .put(event("game", "later", "blue", 90)).put(event("game", "called", "blue", 45).put("cancelled", true))
                .put(event("event", "dinner", "blue", 20)).put(event("busy", "trip", "blue", 25))
                .put(event("game", "final", "blue", 40).put("final", true))
                .put(event("practice", "practice", "gold", -10).put("confirmed", false))
                .put(event("game", "old", "blue", -61))), routes);
        WidgetFeed all = WidgetFeed.select(WidgetKind.SCHEDULE, sample, NOW, "", TrainingMode.NEXT);
        assertEquals(2, all.games().size());
        assertEquals("practice", all.game().id());
        assertEquals(NOW + 50 * MINUTE, all.transition());
        assertEquals("later", WidgetFeed.select(WidgetKind.SCHEDULE, sample, NOW, group("blue"), TrainingMode.NEXT).game().id());
        assertEquals("later", WidgetFeed.select(WidgetKind.SCHEDULE, sample, all.transition(), "", TrainingMode.NEXT).game().id());
        assertNull(WidgetFeed.select(WidgetKind.SCHEDULE, sample, NOW, group("removed"), TrainingMode.NEXT).game());

        String key = HockeyLink.hash(SCOPE + ":later");
        assertEquals(routes.root + "?guild=42", WidgetLink.resolve(routes, sample, key, "GAME", NOW).path());
        assertNull(WidgetLink.resolve(routes, sample, key, "GAME", NOW + 150 * MINUTE));
        assertNull(WidgetLink.resolve(routes, sample, HockeyLink.hash(SCOPE + ":dinner"), "GAME", NOW));
        assertNull(WidgetLink.resolve(routes, sample, HockeyLink.hash(SCOPE + ":called"), "GAME", NOW));
        assertNull(WidgetLink.resolve(routes, sample, HockeyLink.hash(SCOPE + ":practice"), "BAG", NOW));
        String calendar = WidgetLink.SCHEDULE.key(sample, null);
        assertEquals(GameTarget.calendar(routes) + "?guild=42",
                WidgetLink.resolve(routes, sample, calendar, "SCHEDULE", NOW).path());
        if (BuildConfig.PRODUCT.equals("stride")) {
            assertTrue(WidgetLink.resolve(routes, sample, key, "BAG", NOW).path().endsWith("&kit=bag&trip=later"));
            assertTrue(WidgetLink.resolve(routes, sample, key, "RINK", NOW).path().endsWith("&kit=rink&trip=later"));
        } else {
            assertNull(WidgetLink.resolve(routes, sample, key, "BAG", NOW));
            assertNull(WidgetLink.resolve(routes, sample, key, "RINK", NOW));
            assertNull(WidgetFeed.select(WidgetKind.TEAM, sample, NOW, "", TrainingMode.NEXT).game());
        }
    }

    @Test public void aDrillDiagramRequiresTheExactSavedTitleAndSetup() throws JSONException {
        JSONObject art = new JSONObject().put("title", "Catch in stride").put("image", "d2");
        JSONObject setup = new JSONObject().put("title", "Staggered entry").put("setups", new JSONObject().put("2s", "c0"));
        JSONArray catalog = new JSONArray().put(art).put(setup);
        Training goalie = training(team("blue").put("favorite", favorite(0)).put("ice", ice())).training().get(0);
        assertEquals("", WidgetDrills.first(catalog, goalie.ice()));
        assertEquals(art, WidgetDrills.favorite(catalog, goalie.favorite()));
        Training skaters = training(team("blue").put("favorite", favorite(1))
                .put("ice", ice().put("goalie", false).put("pace", (Object) null))).training().get(0);
        assertEquals("c0", WidgetDrills.first(catalog, skaters.ice()));
        assertNull(WidgetDrills.favorite(catalog, skaters.favorite()));
        assertEquals("", WidgetDrills.first(catalog.put(setup), skaters.ice()));
    }

    @Test public void eachFlavorAdvertisesOnlyItsOwnFourthWidget() {
        assertEquals(WidgetKind.NEXT, WidgetKind.forAction("widget"));
        assertEquals(WidgetKind.SCHEDULE, WidgetKind.forAction("widgetSchedule"));
        assertEquals(WidgetKind.TRAINING, WidgetKind.forAction("widgetTraining"));
        boolean stride = BuildConfig.PRODUCT.equals("stride");
        assertEquals(WidgetKind.TEAM, WidgetKind.forAction(stride ? "widgetKit" : "widgetRoll"));
        assertNull(WidgetKind.forAction(stride ? "widgetRoll" : "widgetKit"));
    }
}
