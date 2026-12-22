package here.sharpen.mobile;

import static org.junit.Assert.*;

import java.util.Collections;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

public class DeviceMessageTest {
    private static final String SCOPE = "0123456789abcdef0123456789abcdef";
    private static final long NOW = 1_800_000_000_000L;
    private final Routes stride = new Routes("stride");

    private JSONObject game() throws JSONException {
        return new JSONObject().put("id", "game-34").put("kind", "game").put("title", "Owls")
                .put("place", "West").put("start", NOW + 1000).put("end", NOW + 2000)
                .put("zone", "America/Los_Angeles").put("path", stride.root + "/schedule?guild=42")
                .put("confirmed", true).put("include", true).put("cancelled", false);
    }

    private JSONObject snapshot(JSONObject plan) throws JSONException {
        return new JSONObject().put("scope", SCOPE).put("guild", "42").put("at", NOW)
                .put("expires", NOW + DeviceMessage.DAY).put("from", NOW)
                .put("to", NOW + 56 * DeviceMessage.DAY).put("plans", new JSONArray().put(plan));
    }

    private JSONObject request(JSONObject data) throws JSONException {
        return new JSONObject().put("v", 1).put("id", "sync-42").put("action", "sync").put("snapshot", data);
    }

    private DeviceMessage parse(JSONObject object) throws JSONException {
        return DeviceMessage.parse(DeviceMessage.read(object.toString()), stride);
    }

    private JSONObject log() throws JSONException {
        return new JSONObject().put("kind", "hockey").put("id", "8960cfb1-abcd-48c9-a123-0123456789ab")
                .put("start", NOW).put("end", NOW + 180000).put("pauses",
                        new JSONArray().put(new JSONArray().put(NOW + 60000).put(NOW + 75000)));
    }

    private JSONObject workout(JSONObject data) throws JSONException {
        return new JSONObject().put("v", 1).put("id", "work-1").put("scope", SCOPE)
                .put("action", "workout").put("workout", data);
    }

    @Test public void measuredWorkoutsHaveOnlyTheChosenSportAndIntervals() throws JSONException {
        assertThrows(JSONException.class, () -> DeviceMessage.parse(workout(log()), new Routes("rally")));
        DeviceMessage.Workout record = parse(workout(log())).workout();
        assertEquals(165, record.activeSeconds());
        assertEquals("hockey", record.kind());
        assertEquals(NOW + 60000, record.pauses().get(0).start());
        assertEquals("strength", parse(workout(log().put("kind", "strength"))).workout().kind());
        assertThrows(JSONException.class, () -> parse(workout(log()).put("action", "sync")));
        assertThrows(JSONException.class, () -> parse(workout(log()).put("scope", "foreign")));
        assertThrows(JSONException.class, () -> parse(workout(log()).put("enabled", true)));
        assertThrows(JSONException.class, () -> parse(workout(log().put("note", "personal"))));
        assertThrows(JSONException.class, () -> parse(workout(log().put("id", "name"))));
        assertThrows(JSONException.class, () -> parse(workout(log().put("kind", "walk"))));
        assertThrows(JSONException.class, () -> parse(workout(log().put("end", NOW + DeviceMessage.DAY + 1))));
        for (JSONArray pauses : new JSONArray[] {
                new JSONArray().put(new JSONArray().put(NOW + 1)),
                new JSONArray().put(new JSONArray().put(NOW).put(NOW + 20)),
                new JSONArray().put(new JSONArray().put(NOW + 50).put(NOW + 180000)),
                new JSONArray().put(new JSONArray().put(NOW + 20).put(NOW + 10)),
                new JSONArray().put(new JSONArray().put(NOW + 1).put(NOW + 10))
                        .put(new JSONArray().put(NOW + 5).put(NOW + 11))}) {
            assertThrows(JSONException.class, () -> parse(workout(log().put("pauses", pauses))));
        }
    }

    @Test public void snapshotsAreBoundedAndSanitizedBeforeStorage() throws JSONException {
        JSONObject data = snapshot(game().put("debug", "private")).put("unknown", "private")
                .put("incomplete", new JSONArray().put("ice"));
        DeviceMessage.Snapshot copy = parse(request(data)).snapshot();
        assertEquals(SCOPE, copy.scope());
        assertEquals("42", copy.guild());
        assertFalse(copy.json().contains("private"));
        assertEquals("game-34", copy.next(NOW).id());
        assertFalse(copy.complete("game", NOW - 1));
        assertFalse(copy.complete("game", copy.to()));
        assertFalse(copy.complete("ice", NOW));
        assertFalse(copy.complete("busy", NOW));
        assertTrue(copy.complete("game", NOW));
        assertThrows(JSONException.class, () -> parse(request(snapshot(game())
                .put("expires", NOW + 2 * DeviceMessage.DAY))));
        assertThrows(JSONException.class, () -> parse(request(snapshot(game()).put("plans",
                new JSONArray().put(game()).put(game())))));
        assertThrows(JSONException.class, () -> parse(request(data).put("v", "1")));
        assertThrows(JSONException.class, () -> parse(request(data).put("id", "x\n")));
        assertThrows(JSONException.class, () -> DeviceMessage.read("[".repeat(4000) + "]".repeat(4000)));
        assertThrows(JSONException.class, () -> DeviceMessage.read("é".repeat(DeviceMessage.MAX_BYTES / 2 + 1)));
    }

    @Test public void onlyStrideKeepsPersonalMilestonesAndTravelBuffers() throws JSONException {
        Routes rally = new Routes("rally");
        for (Routes routes : new Routes[]{stride, rally}) {
            boolean personal = routes == stride;
            JSONObject game = game().put("path", routes.root + "?guild=42")
                    .put("pack", NOW + 100).put("leave", NOW + 200).put("arrive", NOW + 500)
                    .put("dress", NOW + 800).put("headHome", NOW + 2200).put("back", NOW + 2400);
            JSONObject buffer = game().put("path", routes.root + "?guild=42")
                    .put("id", "to-game-34").put("kind", "busy").put("title", "Busy");
            JSONObject data = snapshot(game);
            data.getJSONArray("plans").put(buffer);
            DeviceMessage.Snapshot copy = DeviceMessage.snapshot(data, routes);
            DeviceMessage.Plan plan = copy.plans().get("game-34");
            assertEquals(personal, copy.plans().containsKey("to-game-34"));
            assertEquals(personal, copy.json().contains("to-game-34"));
            assertEquals(NOW + 800, plan.dress());
            assertEquals(personal ? NOW + 100 : 0, plan.pack());
            assertEquals(personal ? NOW + 200 : 0, plan.leave());
            assertEquals(personal ? NOW + 500 : 0, plan.arrive());
            assertEquals(personal ? NOW + 2200 : 0, plan.headHome());
            assertEquals(personal ? NOW + 2400 : 0, plan.back());
            assertEquals(copy.plans(), DeviceMessage.snapshot(DeviceMessage.read(copy.json()), routes).plans());
        }
        JSONObject duplicate = snapshot(game().put("path", rally.root + "?guild=42"));
        duplicate.getJSONArray("plans").put(game().put("path", rally.root + "?guild=42").put("kind", "busy"));
        assertThrows(JSONException.class, () -> DeviceMessage.snapshot(duplicate, rally));
        JSONObject wake = new JSONObject().put("v", 1).put("id", "alarm").put("action", "wake")
                .put("scope", SCOPE).put("plan", "game-34").put("time", NOW + 200);
        assertThrows(JSONException.class, () -> DeviceMessage.parse(wake, rally));
        assertEquals(NOW + 200, parse(wake).time());
    }

    @Test public void routesNeverCrossAccountsOrCarryActions() throws JSONException {
        for (String path : new String[]{"/apps/gameday?guild=42", "//other.example?guild=42",
                "/apps/player/schedule?guild=42&day=2026-02-29", "/apps/player?guild=42&answer=in",
                "/apps/player?guild=42&sig=x", "/apps/player?guild=42&guild=43",
                "/apps/player?guild=43", "/apps/player?guild=42#nickname"}) {
            assertThrows(path, JSONException.class, () -> parse(request(snapshot(game().put("path", path)))));
        }
        assertThrows(JSONException.class, () -> parse(request(snapshot(game().put("confirmed", "true")))));
        assertThrows(JSONException.class, () -> parse(request(snapshot(game().put("title", "Owls\nBlue")))));
        assertThrows(JSONException.class, () -> parse(request(snapshot(game().put("reply", "in&sig=x")))));
        assertThrows(JSONException.class, () -> parse(request(snapshot(game().put("zone", "not/a/zone")))));
        assertThrows(JSONException.class, () -> parse(request(snapshot(game()
                .put("bench", new JSONArray().put("Line one")).put("published", NOW)))));
        assertThrows(JSONException.class, () -> parse(request(snapshot(game().put("end", NOW - 10)))));
    }

    @Test public void onlyBoundedPrivateClashIntervalsAreAccepted() throws JSONException {
        JSONObject interval = new JSONObject().put("id", "game-34").put("start", NOW).put("end", NOW + 1000);
        JSONObject message = new JSONObject().put("v", 1).put("id", "check").put("action", "conflicts")
                .put("scope", SCOPE).put("ranges", new JSONArray().put(interval));
        assertFalse(parse(message).enabled());
        assertFalse(parse(message).ranges().get(0).overlaps(NOW + 1000, NOW + 1100));
        assertThrows(JSONException.class, () -> parse(message.put("ranges",
                new JSONArray(Collections.nCopies(129, interval)))));
        assertThrows(JSONException.class, () -> parse(message.put("ranges",
                new JSONArray().put(interval.put("end", NOW + 3 * DeviceMessage.DAY)))));
    }

    @Test public void disablingCalendarChecksIsAnExplicitEmptyRequest() throws JSONException {
        JSONObject message = new JSONObject().put("v", 1).put("id", "check").put("action", "conflicts")
                .put("scope", SCOPE).put("ranges", new JSONArray());
        assertFalse(parse(message).stopChecks());
        assertFalse(parse(message.put("enabled", true)).stopChecks());
        assertTrue(parse(message.put("enabled", false)).stopChecks());
        message.getJSONArray("ranges").put(new JSONObject().put("id", "game-34")
                .put("start", NOW).put("end", NOW + 1000));
        assertFalse(parse(message).stopChecks());
    }

    @Test public void dutyIdentitiesMatchTheAssignmentLabelsAndSurviveStorage() throws JSONException {
        JSONObject plan = game().put("duties", new JSONArray().put("Bring pucks"));
        assertTrue(parse(request(snapshot(plan))).snapshot().next(NOW).dutyIds().isEmpty());
        plan.put("dutyIds", new JSONArray().put(SCOPE));
        String stored = parse(request(snapshot(plan))).snapshot().json();
        DeviceMessage.Snapshot copy = DeviceMessage.snapshot(DeviceMessage.read(stored), stride);
        assertEquals(Collections.singletonList(SCOPE), copy.next(NOW).dutyIds());
        plan.put("dutyIds", new JSONArray().put("not-an-identity"));
        assertThrows(JSONException.class, () -> parse(request(snapshot(plan))));
        plan.put("dutyIds", new JSONArray().put(SCOPE).put(SCOPE));
        assertThrows(JSONException.class, () -> parse(request(snapshot(plan))));
    }

    @Test public void aCalendarTapSelectsOnlyItsOwnLiveCommitment() throws JSONException {
        HockeyLink link = new HockeyLink(stride, SCOPE, "E877F30D-271F-44CF-B0DD-FEED4534B619");
        String day = stride.root + "/schedule?guild=42&day=2027-01-15";
        for (String kind : new String[]{"sharpening", "ice", "event", "busy"}) {
            String path = kind.equals("sharpening") ? stride.root + "/sharpening?guild=42" : day;
            JSONObject target = game().put("id", "target").put("kind", kind).put("path", path);
            JSONObject data = snapshot(game());
            data.getJSONArray("plans").put(target);
            DeviceMessage.Snapshot copy = parse(request(data)).snapshot();
            String url = link.url(link.key("target"));
            assertNull(GameTarget.resolve(stride, Routes.publicUrl(stride.host, day), copy, NOW));
            if (kind.equals("busy")) assertNull(GameTarget.resolve(stride, url, copy, NOW));
            else assertEquals(path, GameTarget.resolve(stride, url, copy, NOW).path());
            assertNull(GameTarget.resolve(stride, url, copy, NOW + 2000));
            target.put("cancelled", true);
            assertNull(GameTarget.resolve(stride, url, parse(request(data)).snapshot(), NOW));
        }
    }

    @Test public void savedDirectionsFollowTheLatestRinkUntilCancellationOrExpiry() throws JSONException {
        String key = HockeyLink.hash(SCOPE + ":game-34");
        JSONObject event = game();
        JSONObject data = snapshot(event).put("expires", NOW + 1500);
        assertEquals("West", GameTarget.active(parse(request(data)).snapshot(), key, NOW).place());
        event.put("place", "East");
        DeviceMessage.Snapshot moved = parse(request(data)).snapshot();
        assertEquals("East", GameTarget.active(moved, key, NOW).place());
        assertNull(GameTarget.active(moved, key, NOW + 1500));
        assertNull(GameTarget.active(moved, HockeyLink.hash("different:game-34"), NOW));
        event.put("cancelled", true);
        assertNull(GameTarget.active(parse(request(data)).snapshot(), key, NOW));
    }

    @Test public void productsRecognizeTheSamePlanButOnlyTheOriginalInstallationOwnsIt() throws JSONException {
        HockeyLink first = new HockeyLink(stride, SCOPE, "writer-one");
        HockeyLink alternate = new HockeyLink(new Routes("rally"), SCOPE, "writer-two");
        DeviceMessage.Plan plan = parse(request(snapshot(game()))).snapshot().next(NOW);
        String uid = first.uid(plan);
        assertEquals(uid, alternate.uid(plan));
        String uri = first.url(first.key(plan.id()));
        assertFalse(uri.contains(SCOPE));
        assertFalse(uri.contains(plan.id()));
        assertTrue(first.marker(uid, uri, BuildConfig.APPLICATION_ID).owned());
        assertFalse(first.marker(uid, uri, "other.package").owned());
        assertFalse(alternate.marker(uid, uri, BuildConfig.APPLICATION_ID).owned());
        assertFalse(first.marker(null, uri, BuildConfig.APPLICATION_ID).owned());
        assertNull(first.marker(null, "https://other.example", null));
        assertNull(first.marker(null, null, null));
    }

    @Test public void aWaitlistPromptCarriesOnlyTheCurrentOpaqueConfirmation() throws JSONException {
        String check = HockeyLink.hash("current place");
        JSONObject waiting = game().put("confirmed", false).put("kind", "practice").put("reply", check);
        assertEquals(check, parse(request(snapshot(waiting))).snapshot().next(NOW).reply());
        assertThrows(JSONException.class, () -> parse(request(snapshot(waiting.put("kind", "event")))));
        assertThrows(JSONException.class, () -> parse(request(snapshot(game().put("reply", "out")))));
    }

    @Test public void offlineLinksAreBoundToTheProductClubPlanAndOptionalTeam() throws JSONException {
        String raw = "629c0896-0d29-4182-96a6-ab1750c9c131";
        Routes rally = new Routes("rally");
        String path = rally.root + "/" + raw + "?guild=42&team=blue";
        JSONObject practice = game().put("id", "game-" + raw).put("kind", "practice").put("path", path);
        JSONObject data = snapshot(practice);
        var copy = DeviceMessage.snapshot(data, rally);
        var expected = copy.next(NOW);
        assertNotNull(expected);
        String shortLink = Routes.publicUrl(rally.host, "/" + raw);
        String longLink = Routes.publicUrl(rally.host, path);
        assertEquals(expected, GameTarget.resolve(rally, shortLink, copy, NOW));
        assertEquals(expected, GameTarget.resolve(rally, longLink, copy, NOW));
        assertNull(GameTarget.resolve(stride, longLink, copy, NOW));
        assertNull(GameTarget.resolve(rally, shortLink + "?team=red", copy, NOW));
        assertNull(GameTarget.resolve(rally, shortLink + "?guild=7", copy, NOW));
        assertNull(GameTarget.resolve(rally, longLink, copy, expected.end()));
        practice.put("cancelled", true);
        assertNull(GameTarget.resolve(rally, longLink, DeviceMessage.snapshot(data, rally), NOW));
        practice.put("cancelled", false).put("id", "game-other");
        assertNull(GameTarget.resolve(rally, longLink, DeviceMessage.snapshot(data, rally), NOW));
    }

    @Test public void ruleLinksMustBelongToThisClubAndMatchTheRule() throws JSONException {
        String id = HockeyLink.hash("rule");
        String rule = stride.root + "/rules?guild=42&rule=" + id;
        JSONObject row = new JSONObject().put("id", id).put("title", "Rule 4.2").put("path", rule);
        JSONObject data = snapshot(game()).put("rules", new JSONArray().put(row));
        assertEquals(rule, parse(request(data)).snapshot().rules().get(0).path());
        for (String invalid : new String[]{rule.replace("42&", "43&"), rule + "&action=yes",
                rule.replace(id, SCOPE), rule.replace("rules", "schedule")}) {
            row.put("path", invalid);
            assertThrows(JSONException.class, () -> parse(request(data)));
        }
        data.remove("rules");
        assertTrue(parse(request(data)).snapshot().rules().isEmpty());
    }

    @Test public void onlyAClearSaysThatSomeoneElseSignedIn() throws Exception {
        JSONObject clear = new JSONObject().put("v", 1).put("id", "a").put("action", "clear");
        assertFalse(parse(clear).otherPerson());
        assertTrue(parse(clear.put("otherPerson", true)).otherPerson());
        // The page's word of who is confirmed names no plan.
        assertEquals("confirmed", parse(new JSONObject().put("v", 1).put("id", "b").put("action", "confirmed")).action());
    }
}
