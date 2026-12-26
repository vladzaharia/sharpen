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

    @Test public void widgetRinkRechecksTheExactPlanWithoutFollowingAnAlert() throws Exception {
        Snapshot current = snapshot(plan());
        String rink = GameTarget.calendar(routes) + "?guild=42&kit=rink&trip=" + ID;
        for (int minute : new int[]{-30, -10, 0, 74}) {
            GameTarget.Destination target = GameTarget.widgetRink(routes, current, KEY, at(minute));
            assertEquals(rink, target.path());
            assertEquals("", target.place());
            assertEquals(at(75), target.until());
        }
        assertNull(GameTarget.widgetRink(routes, current, KEY, at(-31)));
        assertNull(GameTarget.widgetRink(routes, current, KEY, at(75)));
        assertNull(GameTarget.widgetRink(routes, current, HockeyLink.hash("another:" + ID), at(-5)));
        assertNull(GameTarget.widgetRink(rally, current, KEY, at(-5)));
        assertNull(GameTarget.widgetRink(routes, snapshot(plan().put("cancelled", true)), KEY, at(-5)));
        assertNull(GameTarget.widgetRink(routes, snapshot(plan().put("confirmed", false)), KEY, at(-5)));
    }

    @Test public void lockScreenActionsRecheckTheAccountGameStageAndRevisedRink() throws Exception {
        Snapshot current = snapshot(plan());
        String calendar = GameTarget.calendar(routes) + "?guild=42&kit=";
        assertEquals(calendar + "bag&trip=" + ID, trip(current, Task.BAG, -80).path());
        assertEquals(calendar + "rink&trip=" + ID, trip(current, Task.RINK, -14).path());
        assertEquals(routes.root + "/sharpening?guild=42&skates=log", trip(current, Task.SKATES, 100).path());
        assertEquals(calendar + "rink&trip=" + ID, trip(current, Task.RINK, -31).path());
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

    @Test public void captainsFollowRepliesRollAndTheBenchIndependentlyOfTheDrive() throws Exception {
        Snapshot copy = snapshot(rally, captain(true).put("pack", at(-260)).put("back", at(450)), at(-120));
        Snapshot restored = DeviceMessage.snapshot(new JSONObject(copy.json()), rally);
        Plan game = restored.plans().get(ID);
        assertEquals(at(-180), GameDay.opens(game));
        assertEquals(at(135), GameDay.ends(game));
        assertNull(GameDay.at(game, at(-120)));
        assertTrue(GameDay.eligible(game, true, at(134)));
        assertFalse(GameDay.eligible(game, true, at(135)));
        assertEquals(TeamDay.Phase.REPLIES, TeamDay.at(game, at(-120), at(-120)).phase());
        assertEquals(Task.TEAM, TeamDay.at(game, at(-91), at(-120)).task());
        assertEquals(Task.ROLL, TeamDay.at(game, at(-90), at(-120)).task());
        assertEquals(Task.ROLL, TeamDay.at(game, at(-1), at(-120)).task());
        assertEquals(TeamDay.Phase.BENCH, TeamDay.at(game, at(0), at(-120)).phase());
        assertEquals(Task.TEAM, TeamDay.at(game, at(50), at(50)).task());
        assertEquals(Task.AFTER, TeamDay.at(game, at(75), at(75)).task());
        assertNull(TeamDay.at(game, at(135), at(75)));

        String base = game.path() + "&tab=";
        assertNull(GameTarget.trip(rally, restored, ID, KEY, "TEAM", at(-181)));
        assertEquals(base + "lineup", GameTarget.trip(rally, restored, ID, KEY, "TEAM", at(-120)).path());
        assertEquals(base + "roll", GameTarget.trip(rally, restored, ID, KEY, "GAME", at(-25)).path());
        assertEquals("", GameTarget.trip(rally, restored, ID, KEY, "MAP", at(-31)).place());
        assertEquals(base + "roll", GameTarget.trip(rally, restored, ID, KEY, "ROLL", at(-20)).path());
        assertEquals(base + "lineup", GameTarget.trip(rally, restored, ID, KEY, "ROLL", at(50)).path());
        assertEquals(base + "after", GameTarget.trip(rally, restored, ID, KEY, "TEAM", at(115)).path());
        assertNull(GameTarget.trip(rally, restored, ID, KEY, "AFTER", at(135)));
        assertNull(GameTarget.trip(rally, restored, ID, HockeyLink.hash("another:" + ID), "TEAM", at(-80)));
        assertNull(GameTarget.trip(routes, restored, ID, KEY, "ROLL", at(-10)));
        assertEquals(base + "roll", GameTarget.widget(restored, KEY, at(-20)).path());
        assertNull(GameTarget.widget(restored, KEY, at(75)));
        assertNull(GameTarget.widget(restored, HockeyLink.hash("another:" + ID), at(-20)));
        Snapshot legacy = snapshot(rally, captain(true).put("captain", false), at(-80));
        assertNull(GameTarget.trip(rally, legacy, ID, KEY, "ROLL", at(-10)));
        assertNull(GameTarget.widget(legacy, KEY, at(-10)));
        assertThrows(JSONException.class, () -> read(plan().put("captain", true)));
        assertThrows(JSONException.class, () -> snapshot(rally, captain(true).put("id", "game-35"), at(-80)));
        assertThrows(JSONException.class, () -> snapshot(rally, captain(true).put("kind", "event"), at(-80)));
        assertThrows(JSONException.class, () -> snapshot(rally, captain(true)
                .put("path", rally.root + "/34?guild=42"), at(-80)));
    }

    @Test public void theNextTeamGameIsShownDaysAhead() throws Exception {
        int days = -4 * 24 * 60;
        Plan game = snapshot(rally, captain(true), at(-420)).plans().get(ID);
        TeamDay fresh = TeamDay.at(game, at(days), at(days));
        assertEquals(TeamDay.Phase.REPLIES, fresh.phase());
        assertTrue(fresh.fresh());
        TeamDay old = TeamDay.at(game, at(days + 60), at(days));
        assertEquals(TeamDay.Phase.REPLIES, old.phase());
        assertFalse(old.fresh());
        assertFalse(GameTime.sameDay(game, TeamDay.rollOpens(game), at(days + 60)));
        assertTrue(GameTime.sameDay(game, TeamDay.rollOpens(game), at(-90)));
        Plan player = snapshot(rally, captain(true).put("captain", false), at(-420)).plans().get(ID);
        assertNull(TeamDay.at(player, at(days), at(days)));
    }

    @Test public void countAndShortageWindowsExpireEvenWhileTheAppIsClosed() throws Exception {
        Plan game = snapshot(rally, captain(true), at(-120)).plans().get(ID);
        TeamDay early = TeamDay.at(game, at(-120), at(-120));
        assertTrue(early.fresh());
        assertFalse(early.promote());
        assertEquals(at(-115), early.until());
        assertFalse(TeamDay.at(game, at(-115), at(-120)).fresh());
        assertEquals(at(-90), TeamDay.at(game, at(-91), at(-92)).until());
        TeamDay roll = TeamDay.at(game, at(-17), at(-17));
        assertTrue(roll.promote());
        assertEquals(0, roll.shortfall());
        assertEquals(at(-15), roll.until());
        TeamDay urgent = TeamDay.at(game, at(-15), at(-17));
        assertEquals(2, urgent.shortfall());
        assertEquals(at(-12), urgent.until());
        TeamDay stale = TeamDay.at(game, at(-12), at(-17));
        assertFalse(stale.fresh());
        assertFalse(stale.promote());
        assertEquals(0, stale.shortfall());
        assertEquals(Task.ROLL, stale.task());
        assertEquals(at(0), stale.until());
        assertFalse(TeamDay.at(game, at(-6), at(-5)).fresh());
        assertEquals(at(0), TeamDay.at(game, at(-1), at(-2)).until());
        assertFalse(TeamDay.at(game, at(0), at(-2)).fresh());
        assertEquals(at(5), TeamDay.freshUntil(at(0), at(1), game.end()));
        Plan practice = snapshot(rally, captain(true).put("kind", "practice"), at(-10)).plans().get(ID);
        assertEquals(0, TeamDay.at(practice, at(-10), at(-10)).shortfall());
        JSONObject noMinimum = captain(true);
        noMinimum.getJSONObject("roll").remove("short");
        Plan casual = snapshot(rally, noMinimum, at(-10)).plans().get(ID);
        assertEquals(0, TeamDay.at(casual, at(-10), at(-10)).shortfall());
    }

    @Test public void onlyExplicitConfirmationMovesFromRollToTeamBeforePuckDrop() throws Exception {
        JSONObject data = captain(true);
        data.getJSONObject("roll").put("arrived", 12).put("short", 0);
        Plan full = snapshot(rally, data, at(-15)).plans().get(ID);
        assertEquals(Task.ROLL, TeamDay.at(full, at(-15), at(-15)).task());
        data.getJSONObject("roll").put("active", false);
        Plan inactive = snapshot(rally, data, at(-15)).plans().get(ID);
        assertFalse(TeamDay.at(inactive, at(-15), at(-15)).fresh());
        assertEquals(Task.ROLL, TeamDay.at(inactive, at(-15), at(-15)).task());
        data.remove("roll");
        Plan absent = snapshot(rally, data, at(-15)).plans().get(ID);
        assertEquals(Task.ROLL, TeamDay.at(absent, at(-15), at(-15)).task());
        Snapshot checked = snapshot(rally, data.put("teamTask", "bench"), at(-15));
        TeamDay confirmed = TeamDay.at(checked.plans().get(ID), at(-14), at(-15));
        assertEquals(TeamDay.Phase.BENCH, confirmed.phase());
        assertTrue(confirmed.fresh());
        assertEquals(at(-10), confirmed.until());
        assertEquals(full.path() + "&tab=lineup", GameTarget.trip(rally, checked, ID, KEY, "ROLL", at(-14)).path());
        assertEquals(Task.TEAM, TeamDay.at(checked.plans().get(ID), at(-10), at(-15)).task());
        TeamDay noLines = TeamDay.at(checked.plans().get(ID), at(0), at(-1));
        assertEquals(Task.TEAM, noLines.task());
        assertFalse(noLines.fresh());
        assertEquals(at(75), noLines.until());
    }

    @Test public void goalieAttendanceAndTeamTasksAreValidatedAndPersistedForRallyOnly() throws Exception {
        JSONObject data = captain(true);
        assertEquals(-1, snapshot(rally, data, at(-15)).plans().get(ID).roll().goaliesHere());
        data.getJSONObject("roll").put("goaliesHere", 1).put("player", "private");
        Snapshot copy = snapshot(rally, data.put("teamTask", "bench"), at(-15));
        assertFalse(copy.json().contains("private"));
        Plan read = DeviceMessage.snapshot(new JSONObject(copy.json()), rally).plans().get(ID);
        assertEquals(1, read.roll().goaliesHere());
        assertEquals(DeviceMessage.TeamTask.BENCH, read.teamTask());
        for (Object value : new Object[]{-1, 2, "1", 0.5}) {
            data.getJSONObject("roll").put("goaliesHere", value);
            assertThrows(JSONException.class, () -> snapshot(rally, data, at(-15)));
        }
        data.getJSONObject("roll").put("goaliesHere", 1).put("arrived", 0);
        assertThrows(JSONException.class, () -> snapshot(rally, data, at(-15)));
        assertThrows(JSONException.class, () -> read(plan().put("teamTask", "bench")));
        assertThrows(JSONException.class, () -> snapshot(rally, captain(true).put("captain", false)
                .put("teamTask", "bench"), at(-15)));
        assertThrows(JSONException.class, () -> snapshot(rally, captain(true).put("teamTask", "other"), at(-15)));
    }

    @Test public void anEarlyFinalHandsOffToWrapUpWithOrWithoutAReturnTrip() throws Exception {
        JSONObject data = captain(false).put("final", true).put("back", at(75));
        for (String task : new String[] {"attendance", "mvp"}) {
            Snapshot copy = snapshot(rally, data.put("teamTask", task), at(60));
            Plan game = DeviceMessage.snapshot(new JSONObject(copy.json()), rally).plans().get(ID);
            TeamDay after = TeamDay.at(game, at(61), at(60));
            assertEquals(Task.AFTER, after.task());
            assertTrue(after.fresh());
            assertEquals(at(65), after.until());
            assertFalse(after.promote());
            assertFalse(TeamDay.at(game, at(65), at(60)).fresh());
            assertEquals(game.path() + "&tab=after", GameTarget.trip(rally, copy, ID, KEY, "TEAM", at(61)).path());
        }
        Snapshot done = snapshot(rally, data.put("teamTask", "complete"), at(61));
        assertFalse(GameDay.eligible(done.plans().get(ID), true, at(61)));
        assertNull(GameTarget.trip(rally, done, ID, KEY, "AFTER", at(61)));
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
