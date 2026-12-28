package here.sharpen.mobile;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;

import android.Manifest;
import android.app.Notification;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.filters.SdkSuppress;
import androidx.test.platform.app.InstrumentationRegistry;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Snapshot;
import here.sharpen.mobile.PlanStore.Sample;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
@SdkSuppress(minSdkVersion = 31)
public class GameAlertsTest {
    private static final String SCOPE = "1323456789abcdef0123456789abcdef";
    private static final String GAME = "game-22";
    private static final long NOW = 1_800_000_000_000L;
    private static final long START = NOW + 100 * DeviceMessage.MINUTE;
    private final Routes routes = new Routes(BuildConfig.PRODUCT);
    private final boolean stride = routes.product.equals("stride");
    private Context context;
    private PlanStore store;
    private GameAlerts alerts;
    private final Map<String, Notification> issued = new HashMap<>();
    private String preferences = "{\"drive\":25}";
    private final JSONArray skates = new JSONArray();

    @Before public void start() {
        assumeTrue(Build.PRODUCT.startsWith("sdk_") || Build.MODEL.contains("Emulator"));
        context = ApplicationProvider.getApplicationContext();
        if (Build.VERSION.SDK_INT >= 33) {
            InstrumentationRegistry.getInstrumentation().getUiAutomation().grantRuntimePermission(
                    context.getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
        }
        store = new PlanStore(context);
        store.clear();
        alerts = observe(context);
        alerts.clear();
        assertTrue(alerts.enable(SCOPE, true));
    }

    private GameAlerts observe(Context display) {
        // Observe every real system call without racing NotificationManager's asynchronous queue.
        return new GameAlerts(context, new GameNotifications(display) {
            @Override void publish(String key, int kind, Notification notification) {
                super.publish(key, kind, notification);
                issued.put(kind + ":" + key, notification);
            }

            @Override void cancel(String key, int kind) {
                super.cancel(key, kind);
                issued.remove(kind + ":" + key);
            }
        });
    }

    @After public void close() {
        if (alerts != null) {
            alerts.enable(SCOPE, false);
            alerts.clear();
        }
        if (store != null) store.clear();
    }

    private JSONObject game() throws JSONException {
        return new JSONObject().put("id", GAME).put("kind", "game").put("title", "Owls at Blue")
                .put("place", "East").put("start", START).put("end", START + 90 * DeviceMessage.MINUTE)
                .put("zone", "America/Los_Angeles").put("path", routes.root + "?guild=42")
                .put("confirmed", true).put("include", true).put("cancelled", false)
                .put("leave", NOW + 10 * DeviceMessage.MINUTE).put("arrive", NOW + 60 * DeviceMessage.MINUTE);
    }

    private JSONObject counts(int arrived, boolean active) throws JSONException {
        return new JSONObject().put("active", active).put("arrived", arrived).put("expected", 12)
                .put("missing", 1).put("goalies", 1).put("short", 12 - arrived);
    }

    private Sample save(JSONObject game, long at, Set<String> calendar) throws JSONException {
        Snapshot snapshot = DeviceMessage.snapshot(new JSONObject().put("scope", SCOPE).put("at", at)
                .put("refresh", preferences)
                .put("from", NOW).put("to", NOW + 56 * DeviceMessage.DAY)
                .put("expires", NOW + DeviceMessage.DAY).put("skates", skates)
                .put("plans", new JSONArray().put(game)), routes);
        Sample previous = store.read();
        Sample sample = store.accept(snapshot);
        if (sample != null) alerts.refresh(sample, previous == null ? null : previous.snapshot(), calendar);
        return sample;
    }

    private Notification notification(int kind) {
        Notification found = null;
        for (Map.Entry<String, Notification> item : issued.entrySet()) {
            if (!item.getKey().startsWith(kind + ":")) continue;
            assertNull("A replacement must not leave a second notification", found);
            found = item.getValue();
        }
        return found;
    }

    @Test public void aCancellationReplacesOneMoveAndSurvivesAnOlderRead() throws Exception {
        save(game(), NOW, null);
        JSONObject moved = game().put("place", "West").put("start", START - 30 * DeviceMessage.MINUTE);
        save(moved, NOW + 1, null);
        Notification change = notification(GameNotifications.GAME);
        assertNotNull(change);
        String body = change.extras.getCharSequence(Notification.EXTRA_TEXT).toString();
        Plan now = store.read().snapshot().plans().get(GAME);
        assertEquals(GameTime.noticeWhen(now, now.start()) + ", West, Owls at Blue", body);
        String title = change.extras.getCharSequence(Notification.EXTRA_TITLE).toString();
        assertEquals("Game moved", title);
        String expanded = change.extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString();
        assertTrue(expanded.startsWith(body.replace(", Owls", "\nOwls") + "\nWas "));
        assertTrue(expanded.split("\n")[2].endsWith(", East"));
        assertFalse(expanded.contains("·"));
        assertEquals(stride, expanded.contains("\nLeave "));
        assertEquals(Notification.VISIBILITY_PRIVATE, change.visibility);
        save(moved.put("cancelled", true), NOW + 2, null);
        assertNull(save(game(), NOW, null));
        Notification cancellation = notification(GameNotifications.GAME);
        assertNotNull(cancellation);
        assertTrue(cancellation.extras.getCharSequence(Notification.EXTRA_TITLE).toString().equals("Game cancelled"));
        assertTrue(cancellation.actions == null || cancellation.actions.length == 0);
        save(moved.put("cancelled", false), NOW + 3, null);
        Notification restored = notification(GameNotifications.GAME);
        assertTrue(restored.extras.getCharSequence(Notification.EXTRA_TITLE).toString().equals("Game back on"));
        assertFalse(restored.extras.getCharSequence(Notification.EXTRA_TEXT).toString().contains("Was "));
    }

    @Test public void aRevisedEndTimeLeadsTheCollapsedNoticeEvenWithALongTeamName() throws Exception {
        JSONObject game = game().put("title", "The Lake Lanterns visiting the Pineglass Ice Owls");
        save(game, NOW, null);
        Sample update = save(game.put("end", START + 120 * DeviceMessage.MINUTE), NOW + 1, null);
        Plan plan = update.snapshot().plans().get(GAME);
        Notification change = notification(GameNotifications.GAME);
        assertEquals("Game end changed", change.extras.getCharSequence(Notification.EXTRA_TITLE));
        assertTrue(change.extras.getCharSequence(Notification.EXTRA_TEXT).toString()
                .contains("ends " + GameTime.noticeStep(plan, plan.end())));
        assertTrue(change.extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString().contains("\nWas "));
    }

    @Test public void onlyTeamChangesAlertWhenTheTripMovesButPuckDropDoesNot() throws Exception {
        JSONObject game = game().put("dress", START - 10 * DeviceMessage.MINUTE);
        save(game, NOW, null);
        preferences = "{\"drive\":30}";
        save(game.put("leave", NOW + 5 * DeviceMessage.MINUTE), NOW + 1, null);
        assertNull(notification(GameNotifications.GAME));
        if (!stride) preferences = "{}"; // Old Rally settings can change during the first team-only sync.
        game.put("dress", START - 12 * DeviceMessage.MINUTE).put("leave", NOW + 3 * DeviceMessage.MINUTE);
        Sample update = save(game, NOW + 2, null);
        Plan plan = update.snapshot().plans().get(GAME);
        Notification change = notification(GameNotifications.GAME);
        assertEquals(stride ? "Trip changed" : "Dressed-by time changed",
                change.extras.getCharSequence(Notification.EXTRA_TITLE));
        String text = change.extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString();
        assertTrue(text.contains("Dressed by") && text.contains("\nWas " + GameTime.noticeStep(plan, START - 10 * DeviceMessage.MINUTE)));
        assertEquals(stride, text.contains("Leave "));
        save(game, NOW + 3, null);
        assertSame(change, notification(GameNotifications.GAME));
    }

    @Test public void oneTripOrActiveRollCallEndsWithThePlan() throws Exception {
        boolean captain = routes.product.equals("rally");
        JSONObject current = game();
        if (captain) current.put("roll", counts(10, true));
        Sample first = save(current, NOW, null);
        assertTrue(alerts.follow(first, GAME, true));
        alerts.refresh(first, null, null);
        Notification ongoing = notification(GameNotifications.FOLLOW);
        assertNotNull(ongoing);
        assertTrue((ongoing.flags & Notification.FLAG_ONGOING_EVENT) != 0);
        for (Notification.Action action : ongoing.actions) assertTrue(action.isAuthenticationRequired());
        if (captain) {
            assertEquals("", alerts.followedTrip());
            assertTrue(ongoing.extras.getCharSequence(Notification.EXTRA_TITLE).toString().contains("as of "));
            save(current.put("roll", counts(11, true)), NOW + 1, null);
            Notification next = notification(GameNotifications.FOLLOW);
            String text = next.extras.getCharSequence(Notification.EXTRA_TEXT).toString();
            assertTrue(text.contains("11 of 12") && !text.contains("Owls"));
            save(current.put("roll", counts(12, false)), NOW + 2, null);
        } else {
            assertFalse(ongoing.extras.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER));
            assertTrue(ongoing.extras.getCharSequence(Notification.EXTRA_TITLE).toString().startsWith("Leave "));
            save(current.put("cancelled", true), NOW + 1, null);
        }
        assertNull(notification(GameNotifications.FOLLOW));
        assertEquals("", alerts.following());
    }

    private Notification followed(String title, String body, String... actions) {
        Notification n = notification(GameNotifications.FOLLOW);
        assertNotNull(n);
        assertTrue((n.flags & Notification.FLAG_ONLY_ALERT_ONCE) != 0);
        assertTrue((n.flags & Notification.FLAG_ONGOING_EVENT) != 0);
        assertEquals(Notification.VISIBILITY_PRIVATE, n.visibility);
        assertNotNull(n.publicVersion);
        assertTrue(n.extras.getCharSequence(Notification.EXTRA_TITLE).toString().startsWith(title));
        assertTrue(n.extras.getCharSequence(Notification.EXTRA_TEXT).toString().contains(body));
        for (String field : new String[]{Notification.EXTRA_TITLE, Notification.EXTRA_TEXT}) {
            String text = n.extras.getCharSequence(field).toString();
            assertFalse(text.contains("Owls") || text.contains("Spare pair") || text.contains("Private"));
            quiet(n.publicVersion.extras.getCharSequence(field).toString());
        }
        Set<Object> intents = new HashSet<>();
        intents.add(n.contentIntent);
        assertTrue(n.contentIntent.isImmutable());
        assertEquals(actions.length, n.actions.length);
        for (int i = 0; i < actions.length; i++) {
            assertEquals(actions[i], n.actions[i].title.toString());
            assertTrue(n.actions[i].isAuthenticationRequired());
            assertTrue(n.actions[i].actionIntent.isImmutable());
            assertTrue(intents.add(n.actions[i].actionIntent));
        }
        assertTrue(n.deleteIntent.isImmutable());
        if (routes.product.equals("rally")) {
            assertNotEquals(n.actions[actions.length - 1].actionIntent, n.deleteIntent);
            quiet(n.publicVersion.extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString());
            // A Captain is never told a locker room.
            assertFalse(n.extras.getCharSequence(Notification.EXTRA_TEXT).toString().contains("Room"));
            // No bar: under a count it would be read as the count.
            assertEquals(Notification.BigTextStyle.class.getName(), n.extras.getString(Notification.EXTRA_TEMPLATE));
            assertFalse(n.extras.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER));
        } else assertEquals(n.actions[actions.length - 1].actionIntent, n.deleteIntent);
        assertTrue(NotificationCompat.getShortCriticalText(n).length() < 7);
        return n;
    }

    /** What anyone may read from a locked phone. */
    private void quiet(String text) {
        for (String secret : new String[]{"East", "Owls", "Blue", "Spare pair", "Private", "Room", "jersey", "Beer",
                "Kent Valley"}) {
            assertFalse(text, text.contains(secret));
        }
    }

    @androidx.annotation.RequiresApi(36)
    private void tripPromotion(Notification notification) {
        // An ordinary ongoing update still carries all deadlines and actions when
        // Live Updates are disabled. Eligibility itself requires a promotion request.
        boolean allowed = NotificationManagerCompat.from(context).canPostPromotedNotifications();
        assertEquals(allowed, NotificationCompat.isRequestPromotedOngoing(notification));
        assertEquals(Notification.ProgressStyle.class.getName(),
                notification.extras.getString(Notification.EXTRA_TEMPLATE));
        assertFalse(notification.extras.getBoolean(Notification.EXTRA_COLORIZED));
        assertEquals(0, notification.flags & Notification.FLAG_GROUP_SUMMARY);
        assertNull(notification.contentView);
        assertNull(notification.bigContentView);
        assertNull(notification.headsUpContentView);
        if (allowed) assertTrue(NotificationCompat.hasPromotableCharacteristics(notification));
    }

    // Action names are shorter on a narrow screen, so a test that reads them says how wide it is.
    private void display(int widthDp, float scale) {
        Configuration display = new Configuration();
        display.screenWidthDp = widthDp;
        display.fontScale = scale;
        alerts = observe(context.createConfigurationContext(display));
    }

    // Exercise the three-action template independently of the emulator's screen and text settings.
    private Notification packCard(Sample sample, int widthDp, float scale, String task, String map) {
        display(widthDp, scale);
        alerts.refresh(sample, null, null);
        return followed("Pack ", "Blue, dark jersey, beer is on you", task, map, "Unpin");
    }

    private JSONObject captain() throws JSONException {
        long minute = DeviceMessage.MINUTE;
        return game().put("path", routes.root + "/22?guild=42&team=blue").put("captain", true)
                .put("pack", NOW + 25 * minute).put("leave", NOW + 40 * minute)
                .put("dress", START - 10 * minute).put("headHome", START + 115 * minute)
                .put("back", START + 140 * minute).put("roll", counts(8, true).put("goaliesHere", 1))
                .put("bench", new JSONArray().put("Private player")).put("published", NOW)
                .put("room", "Room 4");
    }

    private String expanded(Notification card) {
        return card.publicVersion.extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString();
    }

    private String line(Notification card) {
        return card.extras.getCharSequence(Notification.EXTRA_TEXT).toString();
    }

    @Test public void rallyFollowsTeamDecisionsEvenWithoutAPublishedLineupOrReturnTrip() throws Exception {
        if (!routes.product.equals("rally")) return;
        long minute = DeviceMessage.MINUTE;
        JSONObject current = captain();
        Sample early = save(current, NOW, null);
        assertTrue(alerts.follow(early, GAME, true));
        alerts.refresh(early, null, null);
        assertEquals(GAME, new GameAlerts(context).followedTrip());
        Notification replies = followed("To reply 1", "as of ", "Team", "Unpin");
        assertTrue(line(replies).startsWith("12 expected, 1 goalie expected, as of "));
        assertFalse(NotificationCompat.isRequestPromotedOngoing(replies));

        save(current, START - 60 * minute, null);
        Notification roll = followed("Here 8 of 12", "Goalie here, as of ", "Roll call", "Unpin");
        assertTrue(line(roll).contains("Goalie here"));
        assertFalse(line(roll).contains("short"));
        assertEquals("8/12", NotificationCompat.getShortCriticalText(roll).toString());
        assertTrue(roll.getTimeoutAfter() <= 5 * minute);
        boolean allowed = NotificationManagerCompat.from(context).canPostPromotedNotifications();
        assertEquals(allowed, NotificationCompat.isRequestPromotedOngoing(roll));
        if (Build.VERSION.SDK_INT >= 36 && allowed) assertTrue(NotificationCompat.hasPromotableCharacteristics(roll));

        current.getJSONObject("roll").put("goaliesHere", 0);
        save(current, START - 10 * minute, null);
        followed("Short to start", "4 short, 8 of 12 here, as of ", "Roll call", "Unpin");
        save(current.put("roll", counts(12, false)).put("teamTask", "bench"), START - 8 * minute, null);
        Notification confirmed = followed("Roll call confirmed", "Check team, as of ", "Team", "Unpin");
        assertFalse(NotificationCompat.isRequestPromotedOngoing(confirmed));
        save(current, START, null);
        Notification bench = followed("Lineup posted", "Review lineup, as of ", "Team", "Unpin");
        assertFalse(line(bench).contains("Roll call confirmed"));
        current.remove("bench");
        current.remove("published");
        save(current, START + minute, null);
        Notification playing = followed("Scheduled end ", "Check team", "Team", "Unpin");
        assertFalse(line(playing).contains("here"));
        assertEquals("Team", NotificationCompat.getShortCriticalText(playing).toString());
        current.remove("roll");
        current.remove("back");
        save(current.put("final", true).put("teamTask", "attendance"), START + 80 * minute, null);
        Notification after = followed("Final", "Confirm attendance, as of ", "Wrap-up", "Unpin");
        assertFalse(NotificationCompat.isRequestPromotedOngoing(after));
        Sample mvp = save(current.put("teamTask", "mvp"), START + 85 * minute, null);
        followed("Final", "Choose MVP, as of ", "Wrap-up", "Unpin");
        alerts.refresh(new Sample(mvp.snapshot(), mvp.elapsed() - 5 * minute, mvp.wall(), mvp.boot()), null, null);
        followed("Final", "Review wrap-up", "Wrap-up", "Unpin");
        save(current.put("teamTask", "complete"), START + 91 * minute, null);
        assertNull(notification(GameNotifications.FOLLOW));
        assertEquals("", alerts.following());
    }

    @Test public void distinguishMissingGoaliesFromUnknownArrivalsAndOptionalPracticeGoalies() throws Exception {
        if (!routes.product.equals("rally")) return;
        JSONObject current = captain();
        JSONObject roll = current.getJSONObject("roll").put("goalies", 0).put("goaliesHere", 0);
        Sample early = save(current, NOW, null);
        assertTrue(alerts.follow(early, GAME, true));
        alerts.refresh(early, null, null);
        followed("Short to start", "1 goalie, 12 expected, as of ", "Team", "Unpin");
        save(current, START - 60 * DeviceMessage.MINUTE, null);
        followed("Short to start", "1 goalie, 8 of 12 here, as of ", "Roll call", "Unpin");
        roll.put("goalies", 1).remove("goaliesHere");
        save(current, START - 30 * DeviceMessage.MINUTE, null);
        followed("Here 8 of 12", "1 goalie expected, as of ", "Roll call", "Unpin");
        roll.put("goalies", 0).put("goaliesHere", 0);
        save(current, START - 15 * DeviceMessage.MINUTE, null);
        followed("Short to start", "1 goalie, 8 of 12 here, as of ", "Roll call", "Unpin");
        save(current.put("kind", "practice"), START - 10 * DeviceMessage.MINUTE, null);
        Notification practice = followed("Here 8 of 12", "As of ", "Roll call", "Unpin");
        assertFalse(line(practice).contains("oalie"));
        current.remove("roll");
        save(current, START - 9 * DeviceMessage.MINUTE, null);
        Notification unknown = followed("Practice ", "Check arrivals", "Roll call", "Unpin");
        assertFalse(NotificationCompat.isRequestPromotedOngoing(unknown));
        current.remove("bench");
        current.remove("published");
        save(current.put("teamTask", "bench"), START - 5 * DeviceMessage.MINUTE, null);
        followed("Roll call confirmed", "Check team, as of ", "Team", "Unpin");
    }

    @Test public void movingRinksReplacesTheOldScheduleAndReopensReplies() throws Exception {
        if (!routes.product.equals("rally")) return;
        long minute = DeviceMessage.MINUTE;
        long at = START - 50 * minute;
        JSONObject current = captain();
        Sample sample = save(current, at, null);
        assertTrue(alerts.follow(sample, GAME, true));
        alerts.refresh(sample, null, null);
        String first = expanded(followed("Here 8 of 12", "as of ", "Roll call", "Unpin"));
        String oldTime = first.substring(first.lastIndexOf("Puck drop "));
        current.put("start", START + 60 * minute).put("end", START + 150 * minute).put("place", "New rink");
        save(current, at + minute, null);
        Notification moved = followed("Rink changed", "1 to reply, 12 expected", "Team", "Unpin");
        assertFalse(NotificationCompat.isRequestPromotedOngoing(moved));
        assertTrue(expanded(moved).contains("Puck drop "));
        assertFalse(expanded(moved).contains(oldTime));
        assertFalse(expanded(moved).contains("New rink"));
        save(current.put("cancelled", true), at + 2 * minute, null);
        assertNull(notification(GameNotifications.FOLLOW));
        assertEquals("", alerts.following());
    }

    @Test public void narrowRollCallShowsWhenTheCountWasTakenAndExpandsForFullCoverage() throws Exception {
        if (!routes.product.equals("rally")) return;
        Sample sample = save(captain(), NOW + 60 * DeviceMessage.MINUTE, null);
        assertTrue(alerts.follow(sample, GAME, true));
        for (int width : new int[] {320, 412}) {
            Configuration display = new Configuration();
            display.screenWidthDp = width;
            display.fontScale = width == 320 ? 1f : 1.3f;
            alerts = observe(context.createConfigurationContext(display));
            alerts.refresh(sample, null, null);
            Notification card = followed("Here 8 of 12", "Goalie here, as of ", "Roll call", "Unpin");
            assertNull(card.extras.getCharSequence(Notification.EXTRA_SUB_TEXT));
            if (Build.VERSION.SDK_INT < 36) {
                assertTrue(card.extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString()
                        .startsWith(line(card) + "\nPuck drop "));
            }
        }
    }

    @Test public void roleLossEndsRallyFollowEvenIfLegacyCountsAreStillAvailable() throws Exception {
        if (!routes.product.equals("rally")) return;
        JSONObject current = captain();
        Sample early = save(current, NOW, null);
        assertTrue(alerts.follow(early, GAME, true));
        alerts.refresh(early, null, null);
        current.remove("captain");
        save(current, NOW + 1, null);
        assertNull(notification(GameNotifications.FOLLOW));
        assertEquals("", alerts.following());
    }

    @Test public void countExpiryRetainsTheScheduleWhileASwipeEndsTheTrip() throws Exception {
        if (!routes.product.equals("rally")) return;
        long minute = DeviceMessage.MINUTE;
        long rink = START - 30 * minute;
        Sample first = save(captain(), rink, null);
        assertTrue(alerts.follow(first, GAME, true));
        alerts.refresh(first, null, null);
        followed("Here 8 of 12", "as of ", "Roll call", "Unpin");
        Intent dismiss = new Intent(ReminderReceiver.UNPIN)
                .putExtra("key", HockeyLink.hash(SCOPE + ":" + GAME))
                .putExtra("ticket", Long.toString(rink + 5 * minute));
        Sample stale = new Sample(first.snapshot(), first.elapsed() - 5 * minute, first.wall(), first.boot());
        alerts.receive(stale, dismiss);
        Notification retained = followed("Puck drop ", "Check arrivals", "Roll call", "Unpin");
        assertFalse(NotificationCompat.isRequestPromotedOngoing(retained));
        assertFalse(retained.extras.getCharSequence(Notification.EXTRA_TEXT).toString().contains("8 of 12"));
        assertEquals(GAME, alerts.followedTrip());
        Sample refreshed = save(captain(), rink + 6 * minute, null);
        followed("Here 8 of 12", "as of ", "Roll call", "Unpin");
        alerts.receive(refreshed, dismiss.putExtra("ticket", Long.toString(rink + 11 * minute)));
        assertEquals("", alerts.following());
        assertNull(notification(GameNotifications.FOLLOW));
    }

    @Test public void onePrivateUpdateFollowsTheDayAndOnlyRequestsPromotionDuringTheTripToIce() throws Exception {
        if (!routes.product.equals("stride")) return;
        long minute = DeviceMessage.MINUTE;
        skates.put(new JSONObject().put("id", "spare-skates").put("name", "Spare pair")
                .put("count", 2).put("interval", 5));
        JSONObject current = game().put("pack", NOW + 25 * minute).put("leave", NOW + 40 * minute)
                .put("dress", START - 10 * minute).put("headHome", START + 115 * minute)
                .put("back", START + 140 * minute).put("opponent", "Blue").put("jersey", "dark")
                .put("duties", new JSONArray().put("Beer")).put("room", "4");
        Sample first = save(current, NOW, null);
        assertTrue(alerts.follow(first, GAME, true));
        packCard(first, 320, 1f, "My bag", "Map");
        packCard(first, 412, 1.3f, "My bag", "Map");
        Notification before = packCard(first, 412, 1f, "Pack my bag", "Directions");
        assertFalse(NotificationCompat.isRequestPromotedOngoing(before));
        save(current, NOW + 25 * minute, null);
        followed("Leave ", "Blue, East, 25 min drive", "Pack my bag", "Directions", "Unpin");
        save(current, NOW + 40 * minute, null);
        Notification travel = followed("Arrive ", "East, Locker room 4", "Rink details", "Directions", "Unpin");
        if (Build.VERSION.SDK_INT >= 36) {
            tripPromotion(travel);
        } else {
            assertEquals(Notification.BigTextStyle.class.getName(), travel.extras.getString(Notification.EXTRA_TEMPLATE));
            assertTrue(travel.extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString()
                    .startsWith(line(travel) + "\nDressed by "));
            assertEquals(0, travel.extras.getInt(Notification.EXTRA_PROGRESS_MAX));
        }
        save(current, NOW + 60 * minute, null);
        assertTrue(followed("Dressed by ", "Dark jersey, 10 min warmup", "Rink details", "Open game", "Unpin")
                .extras.getCharSequence(Notification.EXTRA_TITLE).toString().endsWith(", Room 4"));
        save(current, START - 10 * minute, null);
        followed("Puck drop ", "Locker room 4, dark jersey, 10 min warmup", "Rink details", "Open game", "Unpin");
        save(current, START, null);
        followed("Ends ", "Blue, East", "Rink details", "Open game", "Unpin");
        save(current, START + 90 * minute, null);
        Notification after = followed("Head home ", "25 min drive, beer is on you", "Skate log", "Unpin");
        assertFalse(NotificationCompat.isRequestPromotedOngoing(after));
        save(current, START + 115 * minute, null);
        followed("Home around ", "2 skates", "Skate log", "Unpin");
        save(current, START + 140 * minute, null);
        assertNull(notification(GameNotifications.FOLLOW));
        assertEquals("", alerts.following());
    }

    @Test public void aMovedRinkIsNamedOnlyFromOurListAndStaysOffTheLockScreen() throws Exception {
        if (!routes.product.equals("stride")) return;
        display(412, 1f);
        Sample first = save(game(), NOW + 10 * DeviceMessage.MINUTE, null);
        assertTrue(alerts.follow(first, GAME, true));
        alerts.refresh(first, null, null);
        save(game().put("place", "Kent Valley Ice Centre"), NOW + 11 * DeviceMessage.MINUTE, null);
        followed("Rink changed, Kent Valley", "was East", "Rink details", "Open game", "Unpin");
        save(game().put("place", "Somewhere else"), NOW + 12 * DeviceMessage.MINUTE, null);
        Notification unknown = followed("Rink changed, Arrive ", "Puck drop ", "Rink details", "Open game", "Unpin");
        assertFalse(unknown.extras.getCharSequence(Notification.EXTRA_TITLE).toString().contains("Somewhere"));
        alerts.clear();
        assertNull(notification(GameNotifications.FOLLOW));
        assertFalse(context.getSharedPreferences("alert-state", Context.MODE_PRIVATE).contains("rink"));
    }

    @Test public void unpinSurvivesRestartAndAnOldAccountCannotStopTheNewFollow() throws Exception {
        if (!routes.product.equals("stride")) return;
        display(412, 1f);
        Sample first = save(game().put("kind", "practice"), START, null);
        assertTrue(alerts.follow(first, GAME, true));
        alerts.refresh(first, null, null);
        followed("Ends ", "East", "Rink details", "Open game", "Unpin");
        Intent unpin = new Intent(ReminderReceiver.UNPIN).putExtra("ticket", "");
        alerts.receive(first, unpin.putExtra("key", HockeyLink.hash("other:" + GAME)));
        assertEquals(GAME, alerts.following());
        alerts.receive(first, unpin.putExtra("key", HockeyLink.hash(SCOPE + ":" + GAME)));
        assertEquals("", new GameAlerts(context).following());
        alerts.refresh(store.read(), null, null);
        assertNull(notification(GameNotifications.FOLLOW));
    }

    @Test public void repliesRequireUnlockAndAHandoffClearsTheDuty() throws Exception {
        if (!routes.product.equals("stride")) return;
        JSONObject game = game().put("confirmed", false).put("reply", SCOPE);
        Sample waiting = save(game, NOW, null);
        assertFalse(alerts.follow(waiting, GAME, true));
        Notification reply = notification(GameNotifications.GAME);
        assertNotNull(reply);
        assertEquals(3, reply.actions.length);
        Set<Object> intents = new HashSet<>();
        for (Notification.Action action : reply.actions) {
            assertTrue(action.isAuthenticationRequired());
            assertTrue(action.actionIntent.isImmutable());
            assertTrue(intents.add(action.actionIntent));
        }
        game.remove("reply");
        game.put("confirmed", true).put("duties", new JSONArray().put("Bring the pucks")).put("pack", NOW);
        save(game, NOW + 1, Collections.singleton(GAME));
        assertNull(notification(GameNotifications.GAME));
        Notification task = notification(GameNotifications.DUTY);
        assertNotNull(task);
        assertEquals(2, task.actions.length);
        assertTrue(task.actions[0].isAuthenticationRequired());
        game.remove("duties");
        save(game, NOW + 15 * DeviceMessage.MINUTE, Collections.singleton(GAME));
        assertNull(notification(GameNotifications.DUTY));
        assertNull(notification(GameNotifications.LEAVE));
    }

    @Test public void leaveTimeUsesOneAppAlertOnlyWhenTheCalendarDoesNot() throws Exception {
        save(game(), NOW, Collections.emptySet());
        assertNull(notification(GameNotifications.LEAVE));
        save(game(), NOW + 11 * DeviceMessage.MINUTE, Collections.emptySet());
        assertEquals(stride, notification(GameNotifications.LEAVE) != null);
        save(game().put("cancelled", true), NOW + 12 * DeviceMessage.MINUTE, Collections.emptySet());
        assertNull(notification(GameNotifications.LEAVE));
    }

    @Test public void movingAfterDepartureRetiresTheOldRinkAndDoesNotRepeatLeave() throws Exception {
        save(game(), NOW, Collections.emptySet());
        long late = NOW + 11 * DeviceMessage.MINUTE;
        save(game(), late, Collections.emptySet());
        assertEquals(stride, notification(GameNotifications.LEAVE) != null);
        JSONObject moved = game().put("place", "West");
        save(moved, late + 1, Collections.emptySet());
        assertNull(notification(GameNotifications.LEAVE));
        Notification updated = notification(GameNotifications.GAME);
        assertNotNull(updated);
        assertTrue(updated.extras.getCharSequence(Notification.EXTRA_TEXT).toString().contains("West"));
        assertEquals(1, updated.actions.length);
        save(moved, late + 2, Collections.emptySet());
        assertNull(notification(GameNotifications.LEAVE));
        moved.put("leave", late + DeviceMessage.MINUTE);
        save(moved, late + 3, Collections.emptySet());
        save(moved, late + DeviceMessage.MINUTE, Collections.emptySet());
        Notification later = notification(GameNotifications.LEAVE);
        assertEquals(stride, later != null);
        if (stride) assertTrue(later.extras.getCharSequence(Notification.EXTRA_TEXT).toString().contains("West"));
    }

    @Test public void upgradingRallyRetiresTheOldDepartureWithoutChangingTeamAlerts() throws Exception {
        if (stride) return;
        Sample current = save(game(), NOW, null);
        String key = HockeyLink.hash(SCOPE + ":" + GAME);
        String ticket = GameNotifications.LEAVE + ":" + key;
        var state = context.getSharedPreferences("alert-state", Context.MODE_PRIVATE);
        var posted = context.getSharedPreferences("posted-alerts", Context.MODE_PRIVATE);
        state.edit().putString("alert:" + ticket, "sent").putStringSet("departures", Collections.singleton(GAME)).apply();
        posted.edit().putStringSet("issued", Collections.singleton(ticket)).apply();
        issued.put(ticket, new Notification());
        alerts.receive(current, new Intent(Intent.ACTION_MY_PACKAGE_REPLACED));
        assertNull(notification(GameNotifications.LEAVE));
        assertFalse(state.contains("alert:" + ticket));
        assertTrue(state.getStringSet("departures", Collections.emptySet()).isEmpty());
        assertTrue(alerts.enabled(SCOPE));
        save(game().put("place", "West"), NOW + 11 * DeviceMessage.MINUTE, Collections.emptySet());
        assertNotNull(notification(GameNotifications.GAME));
        assertNull(notification(GameNotifications.LEAVE));
    }

    @Test public void aMoveRequiringAnotherReplyExpiresAtPuckDrop() throws Exception {
        if (!routes.product.equals("stride")) return;
        JSONObject game = game().put("confirmed", false).put("reply", SCOPE);
        save(game, NOW, Collections.emptySet());
        save(game.put("place", "West"), NOW + 1, Collections.emptySet());
        Notification moved = notification(GameNotifications.GAME);
        assertEquals(3, moved.actions.length);
        assertTrue(moved.getTimeoutAfter() <= START - NOW);
        save(game, START, Collections.emptySet());
        assertNull(notification(GameNotifications.GAME));
        save(game.put("place", "North"), START + 1, Collections.emptySet());
        assertEquals(1, notification(GameNotifications.GAME).actions.length);
    }

    @Test public void reassignmentInvalidatesDoneSnoozedAndDelayedOldActions() throws Exception {
        if (!routes.product.equals("stride")) return;
        JSONObject game = game().put("duties", new JSONArray().put("Bring the pucks")).put("pack", NOW);
        String key = HockeyLink.hash(SCOPE + ":" + GAME);
        String field = "alert:" + GameNotifications.DUTY + ":" + key;
        var prefs = context.getSharedPreferences("alert-state", Context.MODE_PRIVATE);
        for (String action : new String[]{ReminderReceiver.DONE, ReminderReceiver.SNOOZE}) {
            game.put("dutyIds", new JSONArray().put(HockeyLink.hash(action + "first")));
            Sample original = save(game, NOW + 1, Collections.emptySet());
            assertNotNull(notification(GameNotifications.DUTY));
            String ticket = prefs.getString(field, "");
            assertFalse(ticket.isEmpty());
            Intent previous = new Intent(action).putExtra("key", key).putExtra("ticket", ticket);
            alerts.receive(original, previous);
            assertNull(notification(GameNotifications.DUTY));
            game.put("dutyIds", new JSONArray().put(HockeyLink.hash(action + "second")));
            Sample assigned = save(game, NOW + 1, Collections.emptySet());
            Notification next = notification(GameNotifications.DUTY);
            assertNotNull(next);
            alerts.receive(assigned, previous);
            assertSame(next, notification(GameNotifications.DUTY));
        }
    }

    @Test public void aPairProducesOnePrivatePromptUntilItsNextInterval() throws Exception {
        if (!routes.product.equals("stride")) return;
        String id = "spare-skates";
        String due = "due:" + SCOPE + ":" + HockeyLink.hash(SCOPE + ":skates:" + id);
        var options = context.getSharedPreferences("alert-options", Context.MODE_PRIVATE);
        options.edit().remove(due).apply();
        JSONObject pair = new JSONObject().put("id", id).put("name", "Spare pair")
                .put("count", 8).put("interval", 8).put("dueKey", SCOPE);
        JSONObject data = new JSONObject().put("scope", SCOPE).put("guild", "42").put("at", NOW)
                .put("from", NOW).put("to", NOW + 56 * DeviceMessage.DAY).put("expires", NOW + DeviceMessage.DAY)
                .put("plans", new JSONArray()).put("skates", new JSONArray().put(pair));
        alerts.refresh(store.accept(DeviceMessage.snapshot(data, routes)), null, null);
        Notification first = notification(GameNotifications.SKATES);
        assertNotNull(first);
        assertEquals(Notification.VISIBILITY_PRIVATE, first.visibility);
        assertTrue(first.actions[0].isAuthenticationRequired());
        alerts.refresh(store.read(), null, null);
        assertSame(first, notification(GameNotifications.SKATES));
        pair.remove("dueKey");
        alerts.refresh(store.accept(DeviceMessage.snapshot(data, routes)), null, null);
        assertNull(notification(GameNotifications.SKATES));
        pair.put("dueKey", HockeyLink.hash("next interval"));
        alerts.refresh(store.accept(DeviceMessage.snapshot(data, routes)), null, null);
        assertNotNull(notification(GameNotifications.SKATES));
        alerts.forget(SCOPE);
        assertFalse(options.contains(due));
    }
}
