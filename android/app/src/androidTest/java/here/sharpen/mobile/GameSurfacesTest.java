package here.sharpen.mobile;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;

import android.app.appsearch.AppSearchManager;
import android.app.appsearch.AppSearchSession;
import android.app.appsearch.GenericDocument;
import android.app.appsearch.SearchResult;
import android.app.appsearch.SearchSpec;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.os.Build;
import android.os.Bundle;
import android.text.format.DateFormat;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.ListView;
import android.widget.RemoteViews;
import android.widget.SearchView;
import android.widget.TextView;
import androidx.annotation.RequiresApi;
import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.filters.SdkSuppress;
import androidx.test.platform.app.InstrumentationRegistry;
import here.sharpen.mobile.PlanStore.Sample;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class GameSurfacesTest {
    private static final String SCOPE = "7456789abcdef0123456789abcdef012";
    private static final long NOW = 1_800_000_000_000L;
    private static final int WIDGET = 9876543;
    private final Routes routes = new Routes(BuildConfig.PRODUCT);
    private final boolean stride = routes.product.equals("stride");
    private final Context context = ApplicationProvider.getApplicationContext();
    private final PlanStore store = new PlanStore(context);

    @Before public void start() {
        assumeTrue(Build.PRODUCT.startsWith("sdk_") || Build.MODEL.contains("Emulator"));
        store.clear();
        context.getSharedPreferences("finder", Context.MODE_PRIVATE).edit().remove(SCOPE).apply();
    }

    @After public void close() throws Exception {
        if (!Build.PRODUCT.startsWith("sdk_") && !Build.MODEL.contains("Emulator")) return;
        store.clear();
        search(null);
        GameWidget.teams(context).edit().remove(String.valueOf(WIDGET)).apply();
        context.getSharedPreferences("finder", Context.MODE_PRIVATE).edit().remove(SCOPE).apply();
    }

    private JSONObject game(int team, String title) throws JSONException {
        JSONObject plan = new JSONObject().put("id", "game-" + team).put("kind", "game")
                .put("team", "Owls").put("teamId", HockeyLink.hash("team " + team))
                .put("place", "West arena · North entrance").put("title", title)
                .put("start", NOW + (70 + 20L * team) * DeviceMessage.MINUTE)
                .put("end", NOW + (130 + 20L * team) * DeviceMessage.MINUTE)
                .put("leave", NOW + (5 + 20L * team) * DeviceMessage.MINUTE)
                .put("arrive", NOW + 60 * DeviceMessage.MINUTE).put("dress", NOW + 80 * DeviceMessage.MINUTE)
                .put("zone", "America/Los_Angeles").put("path", routes.root + "?guild=42")
                .put("confirmed", true).put("include", true).put("cancelled", false).put("room", "7");
        if (stride) {
            plan.put("jersey", team == 1 ? "light" : "dark").put("pack", NOW + 10 * DeviceMessage.MINUTE)
                    .put("spot", "Left wing").put("duties", new JSONArray().put("Pucks"));
        } else {
            plan.put("roll", new JSONObject().put("expected", 12).put("arrived", 10).put("goalies", 1)
                    .put("short", 2).put("missing", 1).put("active", true));
            plan.put("published", NOW).put("bench", new JSONArray().put("Line 1 · Hall 6, Jo 9, Reed 27")
                    .put("Pair 1 · Pat 3, Kelly 18").put("Goal · Dana 31"));
        }
        return plan;
    }

    Sample sample(boolean rules) throws JSONException {
        JSONObject data = new JSONObject().put("scope", SCOPE).put("guild", "42")
                .put("from", NOW).put("to", NOW + 56 * DeviceMessage.DAY)
                .put("at", NOW).put("expires", NOW + DeviceMessage.DAY)
                .put("plans", new JSONArray().put(game(1, "Owls at Blue")).put(game(2, "Owls at Green"))
                        .put(game(3, "Team dinner").put("kind", "event").put("place", "Private address")));
        if (rules) {
            String rule = HockeyLink.hash("rule");
            String path = routes.root + (stride ? "/rules?guild=42" : "/team/rules?guild=42&team=2") + "&rule=" + rule;
            data.put("rules", new JSONArray().put(new JSONObject().put("id", rule)
                    .put("title", "Rule 4.2 · Icing").put("path", path)));
        }
        return store.accept(DeviceMessage.snapshot(data, routes));
    }

    void search(Sample copy) throws Exception {
        CompletableFuture.supplyAsync(() -> copy == null ? GameFinder.update(context, null)
                : GameFinder.enable(context, copy, true), PlanStore.SERIAL)
                .thenCompose(done -> done).get(15, TimeUnit.SECONDS);
    }

    private void drain() throws Exception {
        var test = InstrumentationRegistry.getInstrumentation();
        test.waitForIdleSync();
        CompletableFuture.runAsync(() -> {}, PlanStore.SERIAL).get(15, TimeUnit.SECONDS);
        test.waitForIdleSync();
    }

    private View widget(Sample copy, int height, int host) {
        return widget(copy, height, host, 150);
    }

    private View widget(Sample copy, int height, int host, int width) {
        return widgetViews(copy, height, host, width).apply(context, new FrameLayout(context));
    }

    private RemoteViews widgetViews(Sample copy, int height, int host, int width) {
        Bundle options = new Bundle();
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, width);
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, height);
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_HOST_CATEGORY, host);
        return GameWidget.view(context, WIDGET, copy, options);
    }

    private String text(View root, int id) {
        return ((TextView) root.findViewById(id)).getText().toString();
    }

    @Test public void kitLabelsHandleRawAndAlreadyFormattedValues() {
        assertEquals("Dark jersey", GameLabels.jersey(context, "dark"));
        assertEquals("Light jersey", GameLabels.jersey(context, "light"));
        assertEquals("Dark jersey", GameLabels.jersey(context, "Dark jersey"));
        assertEquals("Jersey · Blue", GameLabels.jersey(context, "Blue"));
        assertEquals("Locker room 3", GameLabels.room(context, "3"));
        assertEquals("Locker room 3", GameLabels.room(context, "Locker room 3"));
        assertEquals("Room 3", GameLabels.room(context, "Room 3"));
        assertEquals("Locker room A", GameLabels.room(context, "LR #a"));
        assertEquals("Visitors at north end", GameLabels.room(context, "Visitors at north end"));
        assertEquals("", GameLabels.room(context, ""));
        assertEquals("Duty · Pucks", GameLabels.duties(context, java.util.Collections.singletonList("Pucks")));
        assertEquals("Duties · Pucks, Water", GameLabels.duties(context, java.util.Arrays.asList("Pucks", "Water")));
    }

    @Test public void pickerExampleIsInertAndSeparateFromTheConfiguredWidget() throws Exception {
        var info = AppWidgetManager.getInstance(context)
                .getInstalledProvidersForPackage(context.getPackageName(), android.os.Process.myUserHandle())
                .stream().filter(p -> p.provider.getClassName().equals(GameWidget.class.getName()))
                .findFirst().orElseThrow(AssertionError::new);
        assertEquals(R.drawable.widget_sample, info.previewImage);
        assertEquals(R.layout.game_widget, info.initialLayout);
        if (Build.VERSION.SDK_INT >= 31) assertEquals(R.layout.widget_preview, info.previewLayout);
        Sample saved = sample(true);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            int home = AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN;
            View live = widget(saved, 190, home);
            WidgetBoard example = WidgetPreview.example(context);
            assertNull(example.open());
            assertNull(example.action());
            View preview = example.fit(276, 202).apply(context, new FrameLayout(context));
            assertEquals("Sample game", text(preview, R.id.widget_title));
            assertFalse(preview.hasOnClickListeners());
            assertFalse(preview.findViewById(R.id.widget_action).hasOnClickListeners());
            assertEquals(stride ? "Directions" : "Roll call", text(preview, R.id.widget_action));
            assertEquals(stride ? "Dark jersey" : "Goalie unmarked", text(preview, R.id.widget_detail));
            assertEquals(stride ? "Leave by" : "", text(preview, R.id.widget_phase));
            if (!stride) {
                assertEquals("4", text(preview, R.id.widget_value));
                assertEquals("of 12 here", text(preview, R.id.widget_caption));
                assertEquals(View.VISIBLE, preview.findViewById(R.id.widget_arrivals).getVisibility());
            }
            assertFalse(preview.getContentDescription().toString().contains(text(live, R.id.widget_title)));
            assertFalse(text(widget(null, 190, home), R.id.widget_title).contains("Sample game"));
            if (Build.VERSION.SDK_INT >= 35) {
                View generated = WidgetPreview.preview(context).apply(context, new FrameLayout(context));
                assertTrue(generated.getContentDescription().toString().contains("Sample game"));
                assertFalse(generated.hasOnClickListeners());
            }
        });
    }

    @Test public void resizedWidgetsRespectTeamIdentityAndNeverExposeLineupsOrOtherClubs() throws Exception {
        Sample copy = sample(true);
        int home = AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN;
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            String filter = SCOPE + ":" + HockeyLink.hash("team 2");
            if (stride) {
                View first = widget(copy, 190, home);
                assertTrue(text(first, R.id.widget_detail).startsWith("Light jersey"));
            }
            GameWidget.teams(context).edit().putString(String.valueOf(WIDGET), filter).apply();
            View rich = widget(copy, 190, home);
            assertEquals("Owls at Green", text(rich, R.id.widget_title));
            assertTrue(rich.getContentDescription().toString().contains("Owls at Green"));
            if (stride) {
                assertEquals("Leave by", text(rich, R.id.widget_phase));
                assertEquals("12:45 AM", text(rich, R.id.widget_value));
                assertTrue(text(rich, R.id.widget_detail).contains("Pucks"));
                assertTrue(text(rich, R.id.widget_detail).startsWith("Dark jersey"));
                View wide = widget(copy, 190, home, 600);
                assertEquals("Pack 12:10 AM", text(wide, R.id.widget_hint));
                assertEquals("12:45 AM", text(wide, R.id.widget_value));
                assertEquals("Dark jersey · Duty · Pucks", text(wide, R.id.widget_detail));
                TextView jersey = wide.findViewById(R.id.widget_detail);
                assertNotNull(jersey.getCompoundDrawablesRelative()[0]);
            } else {
                assertEquals("10", text(rich, R.id.widget_value));
                assertEquals("of 12 here", text(rich, R.id.widget_caption));
                assertTrue(text(rich, R.id.widget_hint).startsWith("Updated"));
            }
            assertFalse(text(rich, R.id.widget_detail).contains("Kelly"));
            assertFalse(rich.getContentDescription().toString().contains("Kelly"));
            assertEquals(View.VISIBLE, rich.findViewById(R.id.widget_action).getVisibility());
            assertEquals(stride ? "Directions" : "Roll call", text(rich, R.id.widget_action));
            if (!stride) assertTrue(text(rich, R.id.widget_detail).contains("1 goalie"));
            View compact = widget(copy, 78, home);
            assertEquals(View.GONE, compact.findViewById(R.id.widget_detail).getVisibility());
            View locked = widget(copy, 190, AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD);
            String blank = text(widget(null, 190, home), R.id.widget_title);
            assertEquals(blank, text(locked, R.id.widget_title));
            assertEquals("", text(locked, R.id.widget_hint));
            assertEquals("Next game", text(locked, R.id.widget_value));
            assertFalse(locked.getContentDescription().toString().contains("Owls"));
            assertEquals("", text(locked, R.id.widget_detail));
            GameWidget.teams(context).edit().putString(String.valueOf(WIDGET), "other:" + filter).apply();
            assertEquals(blank, text(widget(copy, 190, home), R.id.widget_title));
        });
    }

    private Intent shortcut(String id) {
        for (ShortcutInfo option : GameShortcuts.choices(context, true)) {
            if (option.getId().equals(id)) return option.getIntent();
        }
        throw new AssertionError(id);
    }

    @Test public void overnightCardAndWidgetDistinguishPackingOnThePreviousRinkDay() throws Exception {
        if (!stride) return;
        // NOW is Friday midnight in Los Angeles. Both steps fall on Friday in UTC.
        long read = NOW - 60 * DeviceMessage.MINUTE;
        JSONObject game = game(1, "Owls at Blue").put("pack", NOW - 15 * DeviceMessage.MINUTE)
                .put("leave", NOW).put("arrive", NOW + 30 * DeviceMessage.MINUTE)
                .put("dress", NOW + 50 * DeviceMessage.MINUTE).put("start", NOW + 60 * DeviceMessage.MINUTE);
        JSONObject data = new JSONObject().put("scope", SCOPE).put("guild", "42").put("at", read)
                .put("from", read).put("to", read + 56 * DeviceMessage.DAY).put("expires", read + DeviceMessage.DAY)
                .put("plans", new JSONArray().put(game));
        Sample copy = store.accept(DeviceMessage.snapshot(data, routes));
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            View wide = widget(copy, 190, AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN, 600);
            assertEquals("Pack Thu 11:45 PM", text(wide, R.id.widget_hint));
            assertEquals("Leave by", text(wide, R.id.widget_phase));
            assertEquals("12:00 AM", text(wide, R.id.widget_value));
        });
        try (ActivityScenario<GameLookupActivity> scenario = ActivityScenario.launch(shortcut("game"))) {
            drain();
            scenario.onActivity(activity -> {
                String details = text(activity.getWindow().getDecorView(), R.id.game_details);
                assertTrue(details, details.startsWith("Pack Thu 11:45 PM\nLeave 12:00 AM\nArrive 12:30 AM\nDressed by 12:50 AM"));
                assertTrue(details.contains("Light jersey"));
            });
        }
    }

    @Test public void widgetTransitionsToDirectionsAndTheNextGameWithoutAlertPermission() throws Exception {
        Sample copy = sample(false);
        DeviceMessage.Plan plan = copy.snapshot().next(NOW);
        assertNotNull(plan);
        if (stride) {
            long window = plan.start() - 180 * DeviceMessage.MINUTE;
            assertEquals(window, GameWidget.transition(plan, window - 1, NOW));
            assertEquals(plan.pack(), GameWidget.transition(plan, window, NOW));
            assertEquals(plan.leave(), GameWidget.transition(plan, plan.pack(), NOW));
            Intent intent = GameLookupActivity.directions(context, HockeyLink.hash(SCOPE + ":" + plan.id()), plan);
            assertNotNull(intent);
            assertEquals(GameLookupActivity.class.getName(), intent.getComponent().getClassName());
            assertFalse(intent.toUri(0).contains("West"));
            assertFalse(intent.toUri(0).contains(SCOPE));
            assertEquals(plan, GameTarget.active(copy.snapshot(), intent.getData().getSchemeSpecificPart(), NOW));
            assertEquals(plan.arrive(), GameWidget.transition(plan, plan.leave(), NOW));
            assertEquals(plan.dress(), GameWidget.transition(plan, plan.arrive(), NOW));
            assertEquals(plan.start(), GameWidget.transition(plan, plan.dress(), NOW));
        } else {
            assertEquals(0, plan.leave());
            assertEquals(0, plan.arrive());
            assertEquals(plan.dress(), GameWidget.transition(plan, NOW + 6 * DeviceMessage.MINUTE, NOW));
            assertEquals(plan.start(), GameWidget.transition(plan, plan.dress(), NOW));
        }
        assertEquals(plan.end(), GameWidget.transition(plan, plan.start(), NOW));
        assertEquals(Long.MAX_VALUE, GameWidget.transition(plan, plan.end(), NOW));
        assertEquals("Owls at Green", copy.snapshot().next(plan.end()).title());
    }

    private void assertDeadline(DeviceMessage.Plan plan, long now, String label, long target) {
        WidgetCard card = WidgetCard.at(context, plan, now, NOW);
        assertEquals(label, card.phase());
        assertEquals(GameTime.timeline(plan, target, DateFormat.is24HourFormat(context)), card.value().toString());
    }

    @Test public void strideLeadsWithPuckDropThenEachDeadlineInOrder() throws Exception {
        if (!stride) return;
        DeviceMessage.Plan plan = sample(false).snapshot().next(NOW);
        long window = GameDay.opens(plan);
        assertDeadline(plan, window - 1, "Puck drop", plan.start());
        assertEquals(0, WidgetCard.at(context, plan, window - 1, NOW).action());
        assertDeadline(plan, window, "Leave by", plan.leave());
        assertTrue(WidgetCard.at(context, plan, window, NOW).hint().startsWith("Pack "));
        assertDeadline(plan, plan.pack(), "Leave by", plan.leave());
        assertEquals("Time to pack", WidgetCard.at(context, plan, plan.pack(), NOW).hint());
        assertDeadline(plan, plan.leave(), "Arrive by", plan.arrive());
        assertEquals(plan.place(), WidgetCard.at(context, plan, plan.leave(), NOW).hint());
        assertEquals(R.string.directions, WidgetCard.at(context, plan, plan.arrive() - 1, NOW).action());
        assertEquals(R.string.rink_details, WidgetCard.at(context, plan, plan.arrive(), NOW).action());
        Intent rink = GameLookupActivity.widgetRink(context, HockeyLink.hash(SCOPE + ":" + plan.id()));
        assertFalse(rink.toUri(0).contains(plan.id()));
        assertFalse(rink.toUri(0).contains("West"));
        assertDeadline(plan, plan.arrive(), "Dressed by", plan.dress());
        assertDeadline(plan, plan.dress(), "Puck drop", plan.start());
        assertDeadline(plan, plan.start(), "Scheduled end", plan.end());
    }

    private void measureWidget(View view, int width, int height) {
        float density = context.getResources().getDisplayMetrics().density;
        view.measure(View.MeasureSpec.makeMeasureSpec(Math.round(width * density), View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(Math.round(height * density), View.MeasureSpec.EXACTLY));
        view.layout(0, 0, view.getMeasuredWidth(), view.getMeasuredHeight());
        for (int id : new int[]{R.id.widget_phase, R.id.widget_value, R.id.widget_caption, R.id.widget_hint, R.id.widget_checked}) {
            TextView label = view.findViewById(id);
            if (label.getVisibility() == View.GONE) continue;
            String message = width + " × " + height + " " + label.getText();
            assertTrue(message, label.getLineCount() > 0);
            assertTrue(message, label.getLayout().getHeight() <= label.getHeight() + 1);
            for (int i = 0; i < label.getLineCount(); i++) {
                assertEquals(message, 0, label.getLayout().getEllipsisCount(i));
                assertTrue(message, label.getLayout().getLineWidth(i) <= label.getWidth() + 1);
            }
        }
    }

    @Test public void keyTimeOrGoalieAlertFitsTheSmallestAndWideLauncherCells() throws Exception {
        JSONObject plan = game(2, "Owls at Green");
        if (!stride) {
            plan.put("captain", true).put("path", routes.root + "/2?guild=42&team=blue");
            plan.getJSONObject("roll").put("goalies", 0).put("active", false);
        }
        JSONObject data = new JSONObject().put("scope", SCOPE).put("guild", "42")
                .put("from", NOW).put("to", NOW + 56 * DeviceMessage.DAY)
                .put("at", NOW).put("expires", NOW + DeviceMessage.DAY)
                .put("plans", new JSONArray().put(plan));
        Sample copy = store.accept(DeviceMessage.snapshot(data, routes));
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            for (int[] size : new int[][]{{110, 78}, {150, 110}, {250, 110}, {368, 164}}) {
                View view = widget(copy, size[1], AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN, size[0]);
                measureWidget(view, size[0], size[1]);
                if (stride) {
                    assertEquals("Leave by", text(view, R.id.widget_phase));
                    assertTrue(view.getContentDescription().toString().contains("Pack "));
                } else {
                    assertEquals("No goalie confirmed", text(view, R.id.widget_value).replace('\n', ' '));
                    assertTrue(view.getContentDescription().toString().contains("As of "));
                    assertEquals(View.GONE, view.findViewById(R.id.widget_arrivals).getVisibility());
                }
            }
        });
    }

    @Test public void rallyWidgetsShareTheCurrentTaskAndDropCountsAtFiveMinutes() throws Exception {
        if (stride) return;
        JSONObject game = game(1, "Owls at Blue").put("captain", true)
                .put("path", routes.root + "/1?guild=42&team=blue");
        game.getJSONObject("roll").put("goaliesHere", 0);
        JSONObject data = new JSONObject().put("scope", SCOPE).put("guild", "42")
                .put("from", NOW).put("to", NOW + 56 * DeviceMessage.DAY)
                .put("at", NOW).put("expires", NOW + DeviceMessage.DAY)
                .put("plans", new JSONArray().put(game));
        Sample fresh = store.accept(DeviceMessage.snapshot(data, routes));
        DeviceMessage.Plan plan = fresh.snapshot().next(NOW);
        long limit = 5 * DeviceMessage.MINUTE;
        long replies = plan.start() - 91 * DeviceMessage.MINUTE;
        WidgetCard before = WidgetCard.at(context, plan, replies, replies);
        assertEquals("1", before.value());
        assertEquals("to reply", before.caption());
        assertNull(before.arrivals());
        assertEquals("Check replies", WidgetCard.at(context, plan, replies, replies - limit).value());
        long danger = plan.start() - 15 * DeviceMessage.MINUTE;
        WidgetCard shortfall = WidgetCard.at(context, plan, danger, danger);
        assertEquals("2", shortfall.value());
        assertEquals("short to start", shortfall.caption());
        assertNull(shortfall.arrivals());
        assertEquals(NOW + limit, GameWidget.transition(plan, NOW, NOW));
        assertEquals(plan.dress(), GameWidget.transition(plan, NOW + limit, NOW));
        assertEquals(plan.start(), GameWidget.transition(plan, plan.dress(), NOW));
        Sample stale = new Sample(fresh.snapshot(), fresh.elapsed() - limit, fresh.wall(), fresh.boot());
        int home = AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN;
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            View wide = widget(fresh, 190, home, 600);
            assertEquals("10", text(wide, R.id.widget_value));
            assertEquals("of 12 here", text(wide, R.id.widget_caption));
            assertEquals("Goalie unmarked", text(wide, R.id.widget_detail));
            assertTrue(text(wide, R.id.widget_checked).startsWith("As of "));
            ImageView bar = wide.findViewById(R.id.widget_arrivals);
            assertEquals(View.VISIBLE, bar.getVisibility());
            assertNotNull(bar.getDrawable());
            assertEquals("Roll call", text(wide, R.id.widget_action));
            View small = widget(fresh, 78, home);
            assertEquals("10 of 12 here", text(small, R.id.widget_value));
            assertTrue(text(small, R.id.widget_hint).startsWith("As of "));
            widgetViews(stale, 190, home, 600).reapply(context, wide);
            assertEquals("Check arrivals", text(wide, R.id.widget_value).replace('\n', ' '));
            assertEquals("", text(wide, R.id.widget_checked));
            assertNull(bar.getDrawable());
            assertEquals("", text(wide, R.id.widget_caption));
            assertEquals("", text(wide, R.id.widget_hint));
            assertEquals(View.GONE, wide.findViewById(R.id.widget_arrivals).getVisibility());
            assertFalse(wide.getContentDescription().toString().contains("10 of 12"));
            assertEquals("Roll call", text(wide, R.id.widget_action));
        });
        try (ActivityScenario<GameLookupActivity> scenario = ActivityScenario.launch(shortcut("game"))) {
            drain();
            scenario.onActivity(activity -> {
                String details = text(activity.getWindow().getDecorView(), R.id.game_details);
                assertTrue(details, details.startsWith("10 of 12 here\nGoalie unmarked\n"));
                assertTrue(details.contains("Line 1"));
                assertFalse(details.contains("Short 2"));
            });
        }
    }

    @Test public void disablingSearchClearsEvenAnAlreadyVisibleResultsList() throws Exception {
        Sample copy = sample(true);
        search(copy);
        try (ActivityScenario<GameLookupActivity> scenario = ActivityScenario.launch(shortcut("search"))) {
            drain();
            scenario.onActivity(activity -> assertEquals(2, ((ListView) activity.findViewById(R.id.results)).getCount()));
            CompletableFuture.supplyAsync(() -> GameFinder.enable(context, copy, false), PlanStore.SERIAL)
                    .thenCompose(done -> done).get(15, TimeUnit.SECONDS);
            drain();
            scenario.onActivity(activity -> assertEquals(0, ((ListView) activity.findViewById(R.id.results)).getCount()));
        }
    }

    @Test public void launcherGlanceClearsWhileVisibleWhenThePrivateCopyIsRemoved() throws Exception {
        sample(false);
        try (ActivityScenario<GameLookupActivity> scenario = ActivityScenario.launch(shortcut("game"))) {
            drain();
            scenario.onActivity(activity -> {
                assertEquals("Owls at Blue", text(activity.getWindow().getDecorView(), R.id.game_title));
                assertTrue(text(activity.getWindow().getDecorView(), R.id.game_details).contains(stride ? "Pucks" : "1 goalie"));
            });
            store.clear();
            drain();
            scenario.onActivity(activity -> {
                assertFalse(activity.findViewById(R.id.offline_game).isShown());
                assertEquals("", text(activity.getWindow().getDecorView(), R.id.game_details));
            });
        }
    }

    @Test public void launcherSearchRechecksRulesAndContainsNoClubOrPlayerDetails() throws Exception {
        Sample copy = sample(true);
        assertTrue(GameFinder.available(context, copy).isEmpty());
        search(copy);
        assertEquals(2, GameFinder.available(context, copy).size());
        for (ShortcutInfo option : GameShortcuts.choices(context, true)) {
            Intent intent = option.getIntent();
            assertNotNull(intent);
            assertNotNull(intent.getComponent());
            assertFalse(intent.toUri(0).contains("guild"));
            assertFalse(intent.toUri(0).contains("Owls"));
        }
        try (ActivityScenario<GameLookupActivity> scenario = ActivityScenario.launch(shortcut("search"))) {
            drain();
            scenario.onActivity(activity -> {
                ListView rows = activity.findViewById(R.id.results);
                assertEquals(2, rows.getCount());
                SearchView query = activity.findViewById(R.id.search);
                query.setQuery("ICING", false);
                assertEquals(1, rows.getCount());
            });
            sample(false);
            drain();
            scenario.onActivity(activity -> assertEquals(0, ((ListView) activity.findViewById(R.id.results)).getCount()));
        }
    }

    @RequiresApi(31)
    private List<SearchResult> documents(AppSearchSession session) throws Exception {
        CompletableFuture<List<SearchResult>> results = new CompletableFuture<>();
        try (var cursor = session.search("", new SearchSpec.Builder().build())) {
            cursor.getNextPage(PlanStore.SERIAL, reply -> results.complete(reply.getResultValue()));
            return results.get(15, TimeUnit.SECONDS);
        }
    }

    @Test @SdkSuppress(minSdkVersion = 31)
    public void platformIndexOnlyPublishesExpiringOpaqueReferencesAndDropsRevokedRules() throws Exception {
        AppSearchManager service = context.getSystemService(AppSearchManager.class);
        assumeTrue(service != null);
        search(sample(true));
        CompletableFuture<AppSearchSession> opened = new CompletableFuture<>();
        service.createSearchSession(new AppSearchManager.SearchContext.Builder("references").build(),
                PlanStore.SERIAL, reply -> opened.complete(reply.getResultValue()));
        try (AppSearchSession session = opened.get(15, TimeUnit.SECONDS)) {
            List<SearchResult> hits = documents(session);
            assertEquals(2, hits.size());
            for (SearchResult hit : hits) {
                GenericDocument row = hit.getGenericDocument();
                assertEquals(2, row.getPropertyNames().size());
                assertTrue(row.getTtlMillis() > 0 && row.getTtlMillis() <= DeviceMessage.DAY);
                String url = row.getPropertyString("url");
                assertEquals(Routes.publicUrl(routes.host, routes.root + "?finder=" + row.getId()), url);
                assertFalse(row.getPropertyString("name").contains("Kelly"));
                assertFalse(url.contains(SCOPE));
            }
            search(sample(false));
            assertEquals(1, documents(session).size());
            search(null);
            assertTrue(documents(session).isEmpty());
        }
    }
}
