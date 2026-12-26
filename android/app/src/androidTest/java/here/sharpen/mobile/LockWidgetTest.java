package here.sharpen.mobile;

import static android.appwidget.AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN;
import static android.appwidget.AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD;
import static here.sharpen.mobile.DeviceMessage.DAY;
import static here.sharpen.mobile.DeviceMessage.MINUTE;
import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Process;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.RemoteViews;
import android.widget.TextView;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import here.sharpen.mobile.PlanStore.Sample;
import java.time.Instant;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class LockWidgetTest {
    private static final int ID = 9753201;
    private static final String SCOPE = HockeyLink.hash("private-account");
    private static final String BLUE = HockeyLink.hash("[\"42\",\"blue\"]");
    private static final String GREEN = HockeyLink.hash("[\"42\",\"green\"]");
    // Friday at 12:30 AM local time. Both packing and driving start on Thursday.
    private static final long START = Instant.parse("2026-12-18T08:30:00Z").toEpochMilli();
    private final Context context = ApplicationProvider.getApplicationContext();
    private final Routes routes = new Routes(BuildConfig.PRODUCT);
    private final boolean stride = routes.product.equals("stride");

    @Before public void before() {
        assumeTrue(Build.PRODUCT.startsWith("sdk_") || Build.MODEL.contains("Emulator"));
        clean();
    }

    @After public void clean() {
        if (Build.PRODUCT.startsWith("sdk_") || Build.MODEL.contains("Emulator")) {
            new GameWidget.LockScreen().onDeleted(context, new int[]{ID, ID + 1});
        }
    }

    private JSONObject game(int index, long start) throws JSONException {
        String team = index == 1 ? "blue" : "green";
        JSONObject game = new JSONObject().put("id", "game-" + index).put("kind", "game")
                .put("teamId", index == 1 ? BLUE : GREEN).put("team", "PRIVATE club")
                .put("title", "PRIVATE opponent").put("place", "PRIVATE rink").put("room", "PRIVATE room")
                .put("start", start).put("end", start + 75 * MINUTE).put("zone", "America/Los_Angeles")
                .put("path", routes.root + (stride ? "/games/" : "/") + index + "?guild=42&team=" + team)
                .put("confirmed", true).put("include", true).put("cancelled", false);
        if (stride) return game.put("jersey", "PRIVATE sweater").put("duties", new JSONArray().put("PRIVATE pucks"))
                .put("pack", start - 75 * MINUTE).put("leave", start - 60 * MINUTE)
                .put("arrive", start - 30 * MINUTE).put("dress", start - 10 * MINUTE);
        return game.put("captain", true).put("published", start - 180 * MINUTE)
                .put("bench", new JSONArray().put("PRIVATE name"))
                .put("roll", new JSONObject().put("expected", 12).put("arrived", 4).put("goalies", 0)
                        .put("goaliesHere", 0).put("missing", 3).put("short", 1).put("active", true));
    }

    private JSONObject data(long at) throws JSONException {
        return new JSONObject().put("scope", SCOPE).put("guild", "42").put("at", at)
                .put("expires", at + DAY).put("from", at).put("to", at + 56 * DAY)
                .put("plans", new JSONArray().put(game(2, START + DAY).put("kind", "practice")).put(game(1, START)));
    }

    private Sample sample(JSONObject source) throws JSONException {
        return new Sample(DeviceMessage.snapshot(source, routes), SystemClock.elapsedRealtime(), 0, 0);
    }

    private Bundle options(int width, int height) {
        Bundle options = new Bundle();
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, width);
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, height);
        return options;
    }

    private View show(RemoteViews views) {
        View view = views.apply(context, new FrameLayout(context));
        safe(view);
        return view;
    }

    private static String text(View card, int id) {
        View part = card.findViewById(id);
        if (part instanceof TextView words) return words.getText().toString().replace('\n', ' ');
        CharSequence words = part.getContentDescription();
        return words == null ? "" : words.toString().replace('\n', ' ');
    }

    private static void inspect(View view, StringBuilder words, boolean inert) {
        if (inert) assertFalse(view.hasOnClickListeners());
        if (view.getContentDescription() != null) words.append(view.getContentDescription()).append(' ');
        if (view instanceof TextView field) words.append(field.getText()).append(' ');
        if (view instanceof ViewGroup group) {
            for (int i = 0; i < group.getChildCount(); i++) inspect(group.getChildAt(i), words, inert);
        }
    }

    private static String safe(View view) {
        StringBuilder buffer = new StringBuilder();
        inspect(view, buffer, false); // Include hidden children and all spoken content.
        String words = buffer.toString().replace('\n', ' ');
        for (String secret : new String[]{"PRIVATE", "?guild=", "/apps/", "team=", SCOPE, GREEN, BLUE, "Hone+"}) {
            assertFalse(words, words.contains(secret));
        }
        return words;
    }

    private LockWidget.Display display(Sample sample, long now) {
        return LockWidget.display(context, ID, sample, options(368, 190), now);
    }

    @Test public void fifthProviderIsExplicitAndItsInertPreviewNeverLoadsAnAccount() {
        var installed = AppWidgetManager.getInstance(context)
                .getInstalledProvidersForPackage(context.getPackageName(), Process.myUserHandle());
        AppWidgetProviderInfo lock = installed.stream().filter(info -> info.provider.equals(LockWidget.component(context)))
                .findFirst().orElseThrow(AssertionError::new);
        assertEquals("Lock Screen", lock.loadLabel(context.getPackageManager()));
        assertEquals(WIDGET_CATEGORY_KEYGUARD | WIDGET_CATEGORY_HOME_SCREEN, lock.widgetCategory);
        assertEquals(WidgetTeam.class.getName(), lock.configure.getClassName());
        assertEquals(R.layout.widget_initial, lock.initialLayout);
        assertEquals(R.layout.widget_initial, lock.initialKeyguardLayout);
        assertEquals(R.drawable.widget_lock_sample, lock.previewImage);
        if (Build.VERSION.SDK_INT >= 31) {
            assertEquals(R.layout.widget_lock_preview, lock.previewLayout);
            assertEquals(AppWidgetProviderInfo.WIDGET_FEATURE_RECONFIGURABLE, lock.widgetFeatures);
        }
        assertEquals(4, WidgetKind.values().length);
        assertNull(WidgetKind.forProvider(context, lock.provider));
        assertNull(WidgetKind.forAction("widgetLock"));
        assertEquals(stride ? R.string.widget_lock_trip : R.string.widget_lock_team, LockWidget.disclosure(WidgetKind.NEXT));
        assertEquals(stride ? R.string.widget_lock_action : R.string.widget_lock_counts, LockWidget.disclosure(WidgetKind.TEAM));
        Intent tap = GameLookupActivity.lock(context, ID);
        assertNull(tap.getData());
        assertEquals(1, tap.getExtras().size());
        assertEquals(ID, tap.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1));
        assertEquals(GameLookupActivity.class.getName(), tap.getComponent().getClassName());
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            View example = show(LockWidget.preview(context, 320, 190));
            inspect(example, new StringBuilder(), true);
            assertTrue(safe(example).contains("Sample game"));
        });
    }

    @Test public void copiesNeedConsentAndNeverTrustTheHostCategoryOrChangeClub() throws Exception {
        long at = START - 40 * MINUTE;
        Sample full = sample(data(at));
        Sample switched = sample(data(at).put("scope", HockeyLink.hash("another")));
        Sample removed = sample(data(at).put("plans", new JSONArray().put(game(2, START))));
        Sample ended = sample(data(at).put("plans", new JSONArray().put(game(1, START).put("final", true))));
        Sample revoked = sample(data(at).put("plans", new JSONArray().put(game(1, START)
                .put(stride ? "cancelled" : "captain", stride))));
        assertNull(LockWidget.destination(context, ID, full.snapshot(), at));
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            String open = context.getString(R.string.open_app, context.getString(R.string.app_name));
            assertTrue(safe(show(display(full, at).views())).contains(open));
            LockWidget.configure(context, ID, SCOPE, BLUE, WidgetKind.SCHEDULE);
            LockWidget.configure(context, ID + 1, SCOPE, GREEN, WidgetKind.SCHEDULE);
            String original = null;
            for (int host : new int[]{-1, WIDGET_CATEGORY_KEYGUARD, WIDGET_CATEGORY_HOME_SCREEN, 0, 3}) {
                Bundle size = options(368, 190);
                if (host >= 0) size.putInt(AppWidgetManager.OPTION_APPWIDGET_HOST_CATEGORY, host);
                View first = show(LockWidget.view(context, ID, full, size));
                assertEquals("Puck drop", text(first, R.id.widget_label));
                assertFalse(safe(first).contains("Practice"));
                assertTrue(first.findViewById(R.id.widget_header).hasOnClickListeners());
                if (original == null) original = safe(first);
                assertEquals(original, safe(first));
                assertEquals("Practice", text(show(LockWidget.view(context, ID + 1, full, size)), R.id.widget_label));
                for (Sample blocked : new Sample[]{switched, removed, ended, revoked, null}) {
                    LockWidget.view(context, ID, blocked, size).reapply(context, first);
                    assertTrue(safe(first).contains(open));
                    assertFalse(safe(first).contains("Puck drop"));
                    LockWidget.view(context, ID, full, size).reapply(context, first);
                }
                display(full, at + DAY).views().reapply(context, first);
                assertTrue(safe(first).contains(open));
            }
        });
        assertNull(LockWidget.destination(context, ID, switched.snapshot(), at));
        assertNull(LockWidget.destination(context, ID, revoked.snapshot(), at));
        assertNull(LockWidget.destination(context, ID, full.snapshot(), at + DAY));
        assertNull(LockWidget.destination(context, ID, full.snapshot(), at - 1));
        new GameWidget.LockScreen().onDeleted(context, new int[]{ID});
        assertNull(LockWidget.destination(context, ID, full.snapshot(), at));
        assertTrue(LockWidget.destination(context, ID + 1, full.snapshot(), at).path().contains("team=green"));
        LockWidget.forget(context, switched.snapshot().scope());
        assertNotNull(LockWidget.destination(context, ID + 1, full.snapshot(), at));
        LockWidget.forget(context, SCOPE);
        assertNull(LockWidget.destination(context, ID + 1, full.snapshot(), at));
    }

    @Test public void nextDeadlineAndSupportingDateAdvanceTogetherAcrossMidnight() throws Exception {
        long at = START - 120 * MINUTE;
        Sample full = sample(data(at));
        LockWidget.configure(context, ID, SCOPE, BLUE, WidgetKind.NEXT);
        assertEquals(full.snapshot().plans().get("game-1").path(),
                LockWidget.destination(context, ID, full.snapshot(), at).path());
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            var first = display(full, at);
            View card = show(first.views());
            assertEquals(stride ? "Pack at" : "Roll call opens", text(card, R.id.widget_label));
            assertTrue(text(card, R.id.widget_focus).startsWith(stride ? "Leave by " : "Puck drop "));
            if (stride) assertEquals(START - 75 * MINUTE, first.transition());
            var across = display(full, START - (stride ? 75 : 100) * MINUTE);
            across.views().reapply(context, card);
            assertTrue(date(card).contains("Thu"));
            assertTrue(text(card, R.id.widget_subline).contains("Fri"));
            assertEquals(START - (stride ? 60 : 90) * MINUTE, across.transition());
            assertTrue(text(card, R.id.widget_focus).startsWith(stride ? "Arrive by " : "Puck drop "));
            display(full, START - 60 * MINUTE).views().reapply(context, card);
            assertEquals(stride ? "Arrive by" : "Puck drop", text(card, R.id.widget_label));
            assertTrue(date(card).contains("Fri"));
            display(full, START).views().reapply(context, card);
            assertEquals("Scheduled end", text(card, R.id.widget_label));
            assertFalse(safe(card).contains("Puck drop"));
            LockWidget.configure(context, ID, SCOPE, "", WidgetKind.SCHEDULE);
            display(full, at).views().reapply(context, card);
            assertTrue(text(card, R.id.widget_focus).startsWith("Practice "));
            assertTrue(text(card, R.id.widget_subline).contains("Sat"));
            LockWidget.view(context, ID, full, options(56, 56)).reapply(context, card);
            assertTrue(text(card, R.id.widget_note).contains("Fri"));
        });
    }

    /** The next deadline's date stands in the drawn foot under its time. */
    private static String date(View card) {
        return String.valueOf(card.findViewById(R.id.widget_foot).getContentDescription());
    }

    @Test public void kitTargetsAndStampedRollCallFollowTheCurrentTeamTask() throws Exception {
        long at = START - 12 * MINUTE;
        Sample full = sample(data(at));
        LockWidget.configure(context, ID, SCOPE, BLUE, WidgetKind.TEAM);
        if (stride) {
            Sample before = sample(data(START - 65 * MINUTE));
            assertTrue(LockWidget.destination(context, ID, before.snapshot(), before.now()).path().contains("kit=bag"));
            assertTrue(LockWidget.destination(context, ID, full.snapshot(), at).path().contains("kit=rink"));
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                View card = show(display(before, before.now()).views());
                assertEquals("Pack my bag", text(card, R.id.widget_number));
                display(full, at).views().reapply(context, card);
                assertEquals("Rink details", text(card, R.id.widget_number));
                assertFalse(safe(card).contains("As of"));
            });
            return;
        }
        Sample replies = sample(data(START - 120 * MINUTE));
        Sample arrivals = sample(data(START - 40 * MINUTE));
        assertTrue(LockWidget.destination(context, ID, full.snapshot(), at).path().endsWith("&tab=roll"));
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            View card = show(display(replies, replies.now()).views());
            assertEquals("To reply", text(card, R.id.widget_label));
            assertEquals("3", text(card, R.id.widget_number));
            display(arrivals, arrivals.now()).views().reapply(context, card);
            assertEquals("4 / 12", text(card, R.id.widget_number));
            assertTrue(text(card, R.id.widget_note).startsWith("As of "));
            for (WidgetKind kind : new WidgetKind[]{WidgetKind.TEAM, WidgetKind.NEXT}) {
                LockWidget.configure(context, ID, SCOPE, BLUE, kind);
                var shortfall = display(full, at);
                assertEquals(at + 5 * MINUTE, shortfall.transition());
                shortfall.views().reapply(context, card);
                assertEquals("Short to start", text(card, R.id.widget_label));
                assertEquals("1", text(card, R.id.widget_number));
                assertTrue(text(card, R.id.widget_note).startsWith("As of "));
                assertTrue(safe(card).contains("No goalie confirmed"));
                assertTrue(safe(card).contains("4 of 12 here"));
                display(full, at + 5 * MINUTE).views().reapply(context, card);
                assertFalse(safe(card).contains("As of"));
                assertFalse(safe(card).contains("No goalie confirmed"));
                assertFalse(safe(card).contains("4 of 12"));
                assertTrue(safe(card).contains(kind == WidgetKind.TEAM ? "Check arrivals" : "Puck drop"));
                LockWidget.view(context, ID, full, options(56, 56)).reapply(context, card);
                assertEquals("Check arrivals", text(card, R.id.widget_number));
                assertFalse(safe(card).contains("Short to start"));
            }
        });
    }

    @Test public void trainingHasOnePublicFaceAsPrivateDestinationsChange() throws Exception {
        long at = START - 40 * MINUTE;
        LockWidget.configure(context, ID, SCOPE, BLUE, WidgetKind.TRAINING);
        JSONObject team = new JSONObject().put("teamId", BLUE).put("id", "blue").put("team", "PRIVATE club")
                .put("tier", "plus").put("away", new JSONObject().put("title", "PRIVATE workout")
                        .put("move", "PRIVATE move").put("reps", "PRIVATE dose").put("set", 2)
                        .put("sets", 3).put("done", 4).put("total", 9))
                .put("ice", new JSONObject().put("minutes", 12).put("people", 2)
                        .put("goalie", false).put("drills", new JSONArray().put("PRIVATE drill")))
                .put("favorite", new JSONObject().put("drill", 6).put("title", "PRIVATE favorite").put("minutes", 8));
        for (String section : new String[]{"away&detail=active", "plan", "6", "onice"}) {
            // Snapshot parsing strips private fields from Rally in place. Each sync has its own payload.
            Sample sample = sample(data(at).put("training", new JSONArray().put(new JSONObject(team.toString()))));
            var target = LockWidget.destination(context, ID, sample.snapshot(), at);
            String expected = !stride && section.startsWith("away") ? "plan" : section;
            assertTrue(target.path().endsWith("?guild=42&team=blue&section=" + expected));
            assertTrue(routes.validNext(target.path()));
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                View view = show(display(sample, at).views());
                assertEquals(stride ? "Training" : "Practice", text(view, R.id.widget_number));
                assertFalse(safe(view).contains("As of "));
            });
            if (team.has("away")) {
                team.remove("away");
                team.put("tier", "training");
            } else if (team.has("ice")) team.remove("ice");
            else team.remove("favorite");
        }
        assertNull(LockWidget.destination(context, ID, sample(data(at)).snapshot(), at));
    }
}
