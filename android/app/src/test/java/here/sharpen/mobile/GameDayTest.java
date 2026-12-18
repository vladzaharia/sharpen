package here.sharpen.mobile;

import static here.sharpen.mobile.DeviceMessage.MINUTE;
import static here.sharpen.mobile.GameDay.Stage.*;
import static org.junit.Assert.*;

import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Snapshot;
import here.sharpen.mobile.GameDay.Stage;
import here.sharpen.mobile.GameDay.Task;
import java.time.Instant;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

public class GameDayTest {
    private static final long START_TIME = Instant.parse("2027-01-12T03:15:00Z").toEpochMilli();
    private static final String SCOPE = "0123456789abcdef0123456789abcdef";
    private static final String ID = "game-34";
    private static final String KEY = HockeyLink.hash(SCOPE + ":" + ID);
    private final Routes routes = new Routes("stride");
    private final Routes rally = new Routes("rally");

    private static long at(int minutes) {
        return START_TIME + minutes * MINUTE;
    }

    private JSONObject plan() throws JSONException {
        return new JSONObject().put("id", ID).put("kind", "game").put("title", "Owls at Blue")
                .put("place", "West").put("path", routes.root + "/games/34?guild=42")
                .put("zone", "America/Los_Angeles").put("confirmed", true).put("include", true)
                .put("cancelled", false).put("pack", at(-75)).put("leave", at(-60))
                .put("arrive", at(-30)).put("dress", at(-10)).put("start", START_TIME)
                .put("end", at(75)).put("headHome", at(100)).put("back", at(125));
    }

    private Snapshot snapshot(JSONObject plan) throws JSONException {
        return snapshot(routes, plan, at(-420));
    }

    private Snapshot snapshot(Routes product, JSONObject plan, long checked) throws JSONException {
        JSONObject data = new JSONObject().put("scope", SCOPE).put("guild", "42")
                .put("at", checked).put("from", at(-420)).put("to", at(720)).put("expires", at(500))
                .put("plans", new JSONArray().put(plan));
        if (product.product.equals("stride")) {
            data.put("skates", new JSONArray().put(new JSONObject().put("id", "spare-skates")
                        .put("name", "Spare pair").put("count", 2).put("interval", 5)));
        }
        return DeviceMessage.snapshot(data, product);
    }

    private JSONObject captain(boolean rolling) throws JSONException {
        return plan().put("captain", true).put("path", rally.root + "/34?guild=42&team=blue")
                .put("roll", new JSONObject().put("active", rolling).put("expected", 12).put("arrived", 8)
                        .put("goalies", 1).put("missing", 2).put("short", 2));
    }

    private Plan read(JSONObject game) throws JSONException {
        return snapshot(game).plans().get(ID);
    }

    private static void expect(GameDay day, Stage target, Task task, boolean directions, Stage... supporting) {
        assertEquals(target, day.target().stage());
        assertEquals(task, day.task(true));
        assertEquals(directions, day.directions());
        assertArrayEquals(supporting, day.supporting().stream().map(GameDay.Step::stage).toArray(Stage[]::new));
    }

    @Test public void eachBoundaryMovesTheSamePlanThroughTheReturn() throws Exception {
        Snapshot original = snapshot(plan());
        Plan game = DeviceMessage.snapshot(new JSONObject(original.json()), routes).plans().get(ID);
        assertNull(GameDay.at(game, at(-181)));
        expect(GameDay.at(game, at(-180)), PACK, Task.BAG, true, LEAVE, START);
        expect(GameDay.at(game, at(-75)), LEAVE, Task.BAG, true, ARRIVE, DRESS);
        expect(GameDay.at(game, at(-60)), ARRIVE, null, true, DRESS, START);
        expect(GameDay.at(game, at(-30)), DRESS, Task.RINK, false, START);
        expect(GameDay.at(game, at(-10)), START, Task.RINK, false, END, HOME);
        expect(GameDay.at(game, at(0)), END, Task.RINK, false, HEAD_HOME, HOME);
        expect(GameDay.at(game, at(75)), HEAD_HOME, Task.SKATES, false, HOME);
        expect(GameDay.at(game, at(100)), HOME, Task.SKATES, false, END);
        assertNull(GameDay.at(game, at(100)).task(false));
        assertNull(GameDay.at(game, at(125)));
        assertFalse(GameDay.eligible(game, false, at(125)));
        assertFalse(game.active(at(100))); // Ordinary game surfaces still end with ice time.
        assertTrue(GameDay.eligible(game, false, at(100)));
        GameDay day = GameDay.at(game, at(-180));
        assertEquals(6, day.milestones());
        for (int index = 0; index < 8; index++) {
            GameDay step = GameDay.at(game, day.steps().get(index).time() - 1);
            assertEquals(index, step.completed());
            assertEquals(index > 0 && index < 6, step.showProgress());
            assertEquals(day.steps().get(index).time(), step.refreshAt(step.target().time() - 1));
        }
    }

    @Test public void promotionIsLimitedToImminentOrActivePlansAndNeverContinuesAfterIce() throws Exception {
        Plan game = read(plan());
        GameDay early = GameDay.at(game, at(-180));
        assertFalse(early.promote(at(-180)));
        assertEquals(at(-90), early.refreshAt(at(-180)));
        assertTrue(early.promote(at(-90)));
        assertTrue(GameDay.at(game, at(-55)).promote(at(-55)));
        assertTrue(GameDay.at(game, at(70)).promote(at(70)));
        assertFalse(GameDay.at(game, at(75)).promote(at(75)));
        assertFalse(GameDay.at(game, at(120)).promote(at(120)));
        assertEquals(at(-245), GameDay.opens(read(plan().put("pack", at(-230)))));
        assertEquals(at(-420), GameDay.opens(read(plan().put("pack", at(-650)))));
    }

    @Test public void missingOrCoincidentTargetsNeverCreatePhantomEvents() throws Exception {
        JSONObject data = plan().put("kind", "practice").put("pack", at(-60)).put("arrive", at(-10));
        Plan practice = read(data);
        expect(GameDay.at(practice, at(-100)), LEAVE, Task.BAG, true, DRESS, START);
        expect(GameDay.at(practice, at(-60)), DRESS, Task.RINK, true, START);
        for (String key : new String[]{"pack", "leave", "arrive", "dress", "headHome"}) data.remove(key);
        assertEquals(0, read(data).headHome());
        expect(GameDay.at(read(data), at(75)), HOME, Task.SKATES, false, END);
        for (int invalid : new int[]{70, 75, 125, 130}) {
            expect(GameDay.at(read(data.put("headHome", at(invalid))), at(75)), HOME, Task.SKATES, false, END);
        }
        Plan simple = read(data.put("back", at(75)).put("dress", at(0)).put("arrive", at(0)));
        expect(GameDay.at(simple, at(-1)), START, Task.RINK, true, END);
        expect(GameDay.at(simple, at(0)), END, Task.RINK, false, START);
        assertNull(GameDay.at(simple, at(75)));
        assertThrows(JSONException.class, () -> read(plan().put("headHome", "tomorrow")));
    }

    @Test public void lockScreenActionsRecheckTheAccountGameStageAndRevisedRink() throws Exception {
        Snapshot current = snapshot(plan());
        String calendar = GameTarget.calendar(routes) + "?guild=42&kit=";
        assertEquals(calendar + "bag&trip=" + ID, trip(current, Task.BAG, -80).path());
        assertEquals(calendar + "rink&trip=" + ID, trip(current, Task.RINK, -14).path());
        assertEquals(routes.root + "/sharpening?guild=42&skates=log", trip(current, Task.SKATES, 100).path());
        assertEquals("West", trip(current, Task.MAP, -31).place());
        assertEquals("East", trip(snapshot(plan().put("place", "East")), Task.MAP, -31).place());
        assertEquals("", trip(current, Task.MAP, -30).place());
        assertEquals(current.plans().get(ID).path(), trip(current, Task.BAG, 5).path());
        assertNull(trip(snapshot(plan().put("confirmed", false)), Task.GAME, -60));
        assertNull(trip(snapshot(plan().put("cancelled", true)), Task.GAME, -60));
        assertNull(trip(snapshot(plan().put("kind", "event")), Task.GAME, -60));
        assertNull(trip(current, Task.GAME, 125));
        assertNull(trip(snapshot(plan().put("back", at(600))), Task.SKATES, 500));
        assertNull(GameTarget.trip(routes, current, ID, HockeyLink.hash("other:" + ID), "GAME", at(-60)));
        assertNull(GameTarget.trip(routes, current, "game-35", KEY, "GAME", at(-60)));
        assertNull(GameTarget.trip(new Routes("rally"), current, ID, KEY, "GAME", at(-60)));
    }

    private GameTarget.Destination trip(Snapshot snapshot, Task task, int minutes) {
        return GameTarget.trip(routes, snapshot, ID, KEY, task.name(), at(minutes));
    }

    @Test public void captainAndAlternatePlansKeepTeamAndGameContextAcrossEveryStage() throws Exception {
        Snapshot copy = snapshot(rally, captain(true), at(-120));
        Snapshot restored = DeviceMessage.snapshot(new JSONObject(copy.json()), rally);
        Plan game = restored.plans().get(ID);
        assertTrue(GameDay.eligible(game, true, at(110)));
        expect(GameDay.at(game, at(-85)), PACK, Task.TEAM, true, LEAVE, START);
        expect(GameDay.at(game, at(-70)), LEAVE, Task.TEAM, true, ARRIVE, DRESS);
        expect(GameDay.at(game, at(-35)), ARRIVE, null, true, DRESS, START);
        expect(GameDay.at(game, at(-30)), DRESS, Task.ROLL, false, START);
        expect(GameDay.at(game, at(-8)), START, Task.ROLL, false, END, HOME);
        expect(GameDay.at(game, at(50)), END, Task.TEAM, false, HEAD_HOME, HOME);
        expect(GameDay.at(game, at(75)), HEAD_HOME, Task.AFTER, false, HOME);
        expect(GameDay.at(game, at(122)), HOME, Task.AFTER, false, END);
        String base = rally.root + "/34?guild=42&team=blue&tab=";
        assertEquals(base + "game", GameTarget.trip(rally, restored, ID, KEY, "GAME", at(-25)).path());
        assertEquals(base + "lineup", GameTarget.trip(rally, restored, ID, KEY, "TEAM", at(-85)).path());
        assertEquals("West", GameTarget.trip(rally, restored, ID, KEY, "MAP", at(-31)).place());
        assertEquals(base + "roll", GameTarget.trip(rally, restored, ID, KEY, "ROLL", at(-20)).path());
        assertEquals(base + "lineup", GameTarget.trip(rally, restored, ID, KEY, "TEAM", at(50)).path());
        assertEquals(base + "after", GameTarget.trip(rally, restored, ID, KEY, "AFTER", at(115)).path());
        assertNull(GameTarget.trip(rally, restored, ID, KEY, "AFTER", at(125)));
        assertNull(GameTarget.trip(rally, restored, ID, HockeyLink.hash("another:" + ID), "TEAM", at(-80)));
        assertNull(GameTarget.trip(routes, restored, ID, KEY, "ROLL", at(-10)));
        Snapshot legacy = snapshot(rally, captain(true).put("captain", false), at(-80));
        assertNull(GameTarget.trip(rally, legacy, ID, KEY, "ROLL", at(-10)));
        assertThrows(JSONException.class, () -> read(plan().put("captain", true)));
        assertThrows(JSONException.class, () -> snapshot(rally, captain(true).put("id", "game-35"), at(-80)));
        assertThrows(JSONException.class, () -> snapshot(rally, captain(true).put("kind", "event"), at(-80)));
        assertThrows(JSONException.class, () -> snapshot(rally, captain(true)
                .put("path", rally.root + "/34?guild=42"), at(-80)));
    }

    @Test public void countsOnlyAppearDuringActiveRollAndExpireWithoutAnUpdatedSnapshot() throws Exception {
        Plan game = snapshot(rally, captain(true), at(-25)).plans().get(ID);
        assertEquals(0, GameDay.countsUntil(game, GameDay.at(game, at(-31)), at(-32), at(-31)));
        GameDay rink = GameDay.at(game, at(-20));
        assertEquals(at(-20), GameDay.countsUntil(game, rink, at(-25), at(-21)));
        assertEquals(0, GameDay.countsUntil(game, rink, at(-25), at(-20)));
        assertEquals(0, GameDay.countsUntil(game, rink, at(-19), at(-20)));
        assertEquals(at(0), GameDay.countsUntil(game, GameDay.at(game, at(-1)), at(-2), at(-1)));
        assertEquals(0, GameDay.countsUntil(game, GameDay.at(game, at(1)), at(0), at(1)));
        assertEquals(at(5), GameDay.countsUntil(game, null, at(0), at(1)));
        JSONObject practice = captain(false).put("kind", "practice");
        Snapshot confirmed = snapshot(rally, practice, at(-20));
        Plan done = confirmed.plans().get(ID);
        assertEquals(Task.TEAM, GameDay.at(done, at(-20), at(-20)).task(false));
        assertEquals(Task.ROLL, GameDay.at(done, at(-20), at(-181)).task(false));
        assertEquals(0, GameDay.countsUntil(done, rink, at(-20), at(-20)));
        assertEquals(done.path() + "&tab=lineup", GameTarget.trip(rally, confirmed, ID, KEY, "ROLL", at(-19)).path());
    }

    @Test public void anEarlyFinalShowsTheReturnNowOrEndsTheTripIfThereIsNone() throws Exception {
        Snapshot copy = snapshot(rally, captain(false).put("final", true), at(60));
        Plan game = DeviceMessage.snapshot(new JSONObject(copy.json()), rally).plans().get(ID);
        expect(GameDay.at(game, at(61)), HEAD_HOME, Task.AFTER, false, HOME);
        assertFalse(GameDay.at(game, at(61)).promote(at(61)));
        assertEquals(game.path() + "&tab=after", GameTarget.trip(rally, copy, ID, KEY, "AFTER", at(61)).path());
        expect(GameDay.at(read(plan().put("final", true)), at(61)), HEAD_HOME, Task.SKATES, false, HOME);
        Plan noReturn = read(plan().put("final", true).put("back", at(75)));
        assertFalse(GameDay.eligible(noReturn, false, at(61)));
        assertNull(GameDay.at(noReturn, at(61)));
    }

    @Test public void shortClockFollowsTheRinkEvenOnTheReturnAcrossMidnight() throws Exception {
        Plan game = read(plan());
        assertEquals("7:15", GameTime.chip(game, START_TIME, false));
        assertEquals("19:15", GameTime.chip(game, START_TIME, true));
        assertEquals("19:15", GameTime.timeline(game, START_TIME, true));
        assertTrue(GameTime.timeline(game, at(300), true).endsWith(" 0:15"));
    }
}
