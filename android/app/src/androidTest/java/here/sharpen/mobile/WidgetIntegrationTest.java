package here.sharpen.mobile;

import static android.appwidget.AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN;
import static android.appwidget.AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD;
import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Build;
import android.os.Bundle;
import android.os.Process;
import android.os.SystemClock;
import android.graphics.drawable.Drawable;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.RemoteViews;
import android.widget.TextView;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import here.sharpen.mobile.PlanStore.Sample;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class WidgetIntegrationTest {
    private static final int PLAN = 9753001;
    private static final int DRILL = PLAN + 1;
    private static final int WORKOUT = PLAN + 2;
    private static final long NOW = 1_800_000_000_000L;
    private static final String SCOPE = HockeyLink.hash("sample");
    private static final String TEAM = HockeyLink.hash("[\"42\",\"blue\"]");
    private final Context context = ApplicationProvider.getApplicationContext();
    private final Routes routes = new Routes(BuildConfig.PRODUCT);
    private final boolean stride = BuildConfig.PRODUCT.equals("stride");

    @Before public void start() {
        assumeTrue(Build.PRODUCT.startsWith("sdk_") || Build.MODEL.contains("Emulator"));
        clean();
    }

    @After public void clean() {
        if (!Build.PRODUCT.startsWith("sdk_") && !Build.MODEL.contains("Emulator")) return;
        new GameWidget.Training().onDeleted(context, new int[]{PLAN, DRILL, WORKOUT});
    }

    private JSONObject data() throws JSONException {
        return new JSONObject().put("scope", SCOPE).put("guild", "42").put("at", NOW)
                .put("expires", NOW + DeviceMessage.DAY).put("from", NOW).put("to", NOW + 56 * DeviceMessage.DAY)
                .put("plans", new JSONArray());
    }

    private JSONObject practice(boolean plus) throws JSONException {
        JSONObject team = new JSONObject().put("id", "blue").put("teamId", TEAM).put("team", "Owls")
                .put("tier", plus ? "plus" : "training")
                .put("ice", new JSONObject().put("people", 2).put("goalie", true).put("pace", "Slow feeds")
                        .put("minutes", 17).put("drills", new JSONArray().put("Cover a slow feed")
                                .put("Pass from the crease").put("Shuffle and set"))
                        .put("durations", new JSONArray().put(5).put(6).put(6)))
                .put("favorite", new JSONObject().put("drill", 6).put("title", "Catch and release").put("minutes", 8));
        if (plus) team.put("away", new JSONObject().put("title", "My private workout").put("move", "Side steps")
                .put("reps", "5 each side").put("set", 2).put("sets", 3).put("done", 4).put("total", 9));
        return data().put("training", new JSONArray().put(team));
    }

    private Sample sample(JSONObject source) throws JSONException {
        return new Sample(DeviceMessage.snapshot(source, routes), SystemClock.elapsedRealtime(), 0, 0);
    }

    private RemoteViews widget(int id, WidgetKind kind, Sample sample, int width, int height, int host) {
        Bundle options = new Bundle();
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, width);
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, height);
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_HOST_CATEGORY, host);
        return GameWidget.view(context, id, kind, sample, options);
    }

    private View show(RemoteViews views) {
        return views.apply(context, new FrameLayout(context));
    }

    private RemoteViews training(int id, Sample sample) {
        return widget(id, WidgetKind.TRAINING, sample, 368, 388, WIDGET_CATEGORY_HOME_SCREEN);
    }

    private static String text(View view, int id) {
        View part = view.findViewById(id);
        if (part instanceof TextView words) return words.getText().toString();
        CharSequence words = part.getContentDescription();
        return words == null ? "" : words.toString();
    }

    private static String all(View view) {
        StringBuilder words = new StringBuilder();
        if (view.getContentDescription() != null) words.append(view.getContentDescription());
        if (view instanceof TextView label) words.append(label.getText());
        else if (view instanceof ImageView && view.getContentDescription() != null) words.append(view.getContentDescription());
        if (view instanceof ViewGroup group) {
            for (int i = 0; i < group.getChildCount(); ++i) words.append(" ").append(all(group.getChildAt(i)));
        }
        return words.toString();
    }

    private Bitmap drawn(View view, int side) {
        int pixels = Math.round(side * context.getResources().getDisplayMetrics().density);
        int spec = View.MeasureSpec.makeMeasureSpec(pixels, View.MeasureSpec.EXACTLY);
        view.measure(spec, spec);
        view.layout(0, 0, pixels, pixels);
        Bitmap image = Bitmap.createBitmap(pixels, pixels, Bitmap.Config.ARGB_8888);
        view.draw(new Canvas(image));
        return image;
    }

    private static void inert(View view) {
        assertFalse(view.hasOnClickListeners());
        if (view instanceof ViewGroup group) {
            for (int i = 0; i < group.getChildCount(); ++i) inert(group.getChildAt(i));
        }
    }

    @Test public void fourDistinctInertPreviewsWorkWithoutLaunchingAnAccount() {
        var installed = AppWidgetManager.getInstance(context)
                .getInstalledProvidersForPackage(context.getPackageName(), Process.myUserHandle());
        Set<Integer> pictures = new HashSet<>();
        for (WidgetKind kind : WidgetKind.values()) {
            AppWidgetProviderInfo info = installed.stream().filter(i -> i.provider.equals(kind.component(context)))
                    .findFirst().orElseThrow(AssertionError::new);
            assertEquals(WidgetTeam.class.getName(), info.configure.getClassName());
            assertEquals(kind, WidgetKind.forProvider(context, info.provider));
            assertEquals(context.getString(kind.label), info.loadLabel(context.getPackageManager()));
            assertEquals(0, info.widgetCategory & WIDGET_CATEGORY_KEYGUARD);
            assertTrue(pictures.add(info.previewImage));
            assertNotEquals(0, info.previewImage);
            if (Build.VERSION.SDK_INT >= 31) assertNotEquals(0, info.previewLayout);
            assertTrue(info.minResizeWidth < info.minWidth);
            assertTrue(info.minResizeHeight < info.minHeight);
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                View example = show(new WidgetSurface(context, PLAN, WidgetPreview.sample(context, kind), true).fit(360, 310));
                inert(example);
                assertTrue(all(example).contains("Sample"));
                assertFalse(all(example).contains("My private workout"));
                if (Build.VERSION.SDK_INT >= 35) inert(show(WidgetPreview.preview(context, kind)));
            });
        }
        assertEquals(4, pictures.size());
        assertEquals(stride ? "Training" : "Practice", context.getString(WidgetKind.TRAINING.label));
    }

    private void configure(int id, TrainingMode mode) {
        GameWidget.teams(context).edit().putString(String.valueOf(id), SCOPE + ":" + TEAM)
                .putString("training:" + id, mode.key).apply();
    }

    @Test public void independentTrainingChoicesResizeAndClearPrivateRowsWhenReused() throws Exception {
        Sample full = sample(practice(true));
        Sample standard = sample(practice(false));
        JSONObject libraryOnly = practice(true);
        JSONObject team = libraryOnly.getJSONArray("training").getJSONObject(0);
        team.remove("ice");
        team.remove("favorite");
        Sample library = sample(libraryOnly);
        Sample changed = sample(practice(true).put("scope", HockeyLink.hash("other")));
        Sample expired = new Sample(full.snapshot(), full.elapsed() - DeviceMessage.DAY, 0, 0);
        Sample removed = sample(data());
        configure(PLAN, TrainingMode.ICE);
        configure(DRILL, TrainingMode.FAVORITE);
        configure(WORKOUT, TrainingMode.WORKOUT);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            View plan = show(training(PLAN, full));
            assertEquals("17 min", text(plan, R.id.widget_number));
            assertTrue(all(plan).contains("Hone+"));
            assertTrue(all(plan), all(plan).contains("1 goalie + 1 skater"));
            assertTrue(all(plan), all(plan).contains("Slow feeds"));
            assertTrue(all(plan), all(plan).contains("Cover a slow feed"));
            assertTrue(all(plan), all(plan).contains("5 min"));
            assertNotNull(((ImageView) plan.findViewById(R.id.widget_diagram)).getDrawable());
            assertEquals("Favorite drill", text(plan, R.id.widget_secondary));
            assertTrue(plan.findViewById(R.id.widget_primary).hasOnClickListeners());
            assertTrue(plan.findViewById(R.id.widget_secondary).hasOnClickListeners());
            assertFalse(all(plan).contains("My private workout"));

            // A wide card has the minutes on the ice beside the drawing; on this tall one the
            // drawing needs the whole field, and they follow the name instead.
            RemoteViews wide = widget(DRILL, WidgetKind.TRAINING, full, 360, 220, WIDGET_CATEGORY_HOME_SCREEN);
            for (RemoteViews large : new RemoteViews[]{wide, training(DRILL, full)}) {
                View drill = show(large);
                boolean beside = large == wide;
                assertEquals(beside ? "8 min" : "", text(drill, R.id.widget_number));
                assertEquals(beside ? "Favorite drill" : "", text(drill, R.id.widget_label));
                assertEquals(beside ? "Catch and release" : "Catch and release 8 min", text(drill, R.id.widget_foot));
                assertEquals(View.VISIBLE, drill.findViewById(R.id.widget_foot).getVisibility());
                assertNotNull(((ImageView) drill.findViewById(R.id.widget_diagram)).getDrawable());
                assertTrue(drill.findViewById(R.id.widget_primary).hasOnClickListeners());
                assertTrue(drill.findViewById(R.id.widget_secondary).hasOnClickListeners());
                RemoteViews small = widget(DRILL, WidgetKind.TRAINING, full, 56, 56, WIDGET_CATEGORY_HOME_SCREEN);
                small.reapply(context, drill);
                assertEquals("8 min", text(drill, R.id.widget_number));
                assertNull(((ImageView) drill.findViewById(R.id.widget_diagram)).getDrawable());
                assertEquals(View.GONE, drill.findViewById(R.id.widget_foot).getVisibility());
                assertNull(drill.findViewById(R.id.widget_foot).getContentDescription());
                // The card still says the drill's name aloud.
                assertTrue(all(drill), all(drill).contains("Catch and release"));
                assertFalse(drill.findViewById(R.id.widget_primary).hasOnClickListeners());
                assertFalse(drill.findViewById(R.id.widget_secondary).hasOnClickListeners());
                // Nothing of the large face stays: it looks as a new small one does.
                assertTrue(drawn(show(small), 56).sameAs(drawn(drill, 56)));
            }

            View workout = show(training(WORKOUT, full));
            if (stride) {
                assertEquals("5 each side", text(workout, R.id.widget_number));
                assertTrue(all(workout), all(workout).contains("My private workout"));
                assertTrue(all(workout), all(workout).contains("As of "));
                assertNotNull(((ImageView) workout.findViewById(R.id.widget_meter)).getDrawable());
            } else {
                assertEquals("17 min", text(workout, R.id.widget_number));
                assertEquals("Open plan", text(workout, R.id.widget_primary));
                assertEquals("Favorite drill", text(workout, R.id.widget_secondary));
                assertNull(((ImageView) workout.findViewById(R.id.widget_meter)).getDrawable());
                assertFalse(all(workout).contains("My private workout"));
                assertFalse(all(workout).contains("5 each side"));
                assertFalse(all(workout).contains("TrainAway"));
                assertFalse(GameWidget.teams(context).contains("training:" + WORKOUT));
                training(WORKOUT, library).reapply(context, workout);
                assertEquals("On ice", text(workout, R.id.widget_label));
                assertEquals("Browse drills", text(workout, R.id.widget_primary));
                assertFalse(workout.findViewById(R.id.widget_secondary).hasOnClickListeners());
                assertFalse(all(workout).contains("TrainAway"));
            }
            training(WORKOUT, standard).reapply(context, workout);
            assertEquals(stride ? "On ice" : "17 min", text(workout, stride ? R.id.widget_label : R.id.widget_number));
            assertFalse(all(workout).contains("My private workout"));
            assertFalse(all(workout).contains("Hone"));
            assertNull(((TextView) workout.findViewById(R.id.widget_name)).getCompoundDrawablesRelative()[2]);
            assertFalse(all(workout).contains("TrainAway"));
            assertFalse(all(workout).contains("Resume"));
            for (Sample blocked : new Sample[]{changed, removed, expired, null}) {
                training(WORKOUT, full).reapply(context, workout);
                training(WORKOUT, blocked).reapply(context, workout);
                assertFalse(all(workout).contains("My private workout"));
                assertFalse(all(workout).contains("Owls"));
                assertFalse(workout.findViewById(R.id.widget_primary).hasOnClickListeners());
                assertFalse(workout.findViewById(R.id.widget_secondary).hasOnClickListeners());
            }
            training(PLAN, null).reapply(context, plan);
            assertFalse(all(plan).contains("Cover a slow feed"));
            assertNull(((ImageView) plan.findViewById(R.id.widget_diagram)).getDrawable());
            assertFalse(all(show(widget(WORKOUT, WidgetKind.TRAINING, full, 368, 388, WIDGET_CATEGORY_KEYGUARD)))
                    .contains("My private workout"));
        });
        new GameWidget.Training().onDeleted(context, new int[]{PLAN});
        assertFalse(GameWidget.teams(context).contains(String.valueOf(PLAN)));
        assertFalse(GameWidget.teams(context).contains("training:" + PLAN));
        assertEquals("favorite", GameWidget.teams(context).getString("training:" + DRILL, ""));
    }

    @Test public void replacingRallyScrubsPersonalCacheWithoutResettingItsAgeOrLosingPractice() throws Exception {
        var store = new PlanStore(context);
        var prefs = context.getSharedPreferences("hockey", Context.MODE_PRIVATE);
        store.clear(true);
        try {
            // Simulate an installed copy saved by the former two-product writer.
            var old = DeviceMessage.snapshot(practice(true), new Routes("stride"));
            assertNotNull(store.accept(old));
            assertTrue(prefs.getString("copy", "").contains("My private workout"));
            long elapsed = prefs.getLong("elapsed", -1);
            Sample migrated = store.read();
            assertNotNull(migrated);
            assertEquals(elapsed, migrated.elapsed());
            assertEquals(elapsed, prefs.getLong("elapsed", -1));
            assertEquals(old.scope(), migrated.snapshot().scope());
            assertEquals(old.expires(), migrated.snapshot().expires());
            assertEquals(stride, prefs.getString("copy", "").contains("My private workout"));
            assertEquals(stride, migrated.snapshot().training().get(0).away() != null);
            assertEquals(old.training().get(0).ice(), migrated.snapshot().training().get(0).ice());
            assertEquals(old.training().get(0).favorite(), migrated.snapshot().training().get(0).favorite());
            String key = WidgetKind.TRAINING.action;
            assertTrue(HockeyTile.destination(key, old, NOW).path()
                    .endsWith(stride ? "section=away&detail=active" : "section=plan"));
        } finally {
            store.clear(true);
        }
    }

    private JSONObject game(String id, int offset) throws JSONException {
        return new JSONObject().put("id", "game-" + id).put("kind", "game").put("teamId", TEAM)
                .put("team", "Owls").put("title", "Owls at " + id).put("place", "West arena")
                .put("start", NOW + offset * DeviceMessage.MINUTE).put("end", NOW + (offset + 75) * DeviceMessage.MINUTE)
                .put("zone", "America/Los_Angeles").put("path", routes.root + (stride ? "/games/" : "/") + id + "?guild=42&team=blue")
                .put("confirmed", true).put("include", true).put("cancelled", false);
    }

    private JSONObject captained(String id, int offset) throws JSONException {
        return game(id, offset).put("captain", true)
                .put("roll", new JSONObject().put("expected", 12).put("arrived", 0).put("goalies", 0)
                        .put("goaliesHere", 0).put("missing", 1).put("active", false));
    }

    private static TextView labelled(View view, String words) {
        if (view instanceof TextView label && label.getText().toString().equals(words)) return label;
        if (!(view instanceof ViewGroup group)) return null;
        for (int i = 0; i < group.getChildCount(); i++) {
            TextView found = labelled(group.getChildAt(i), words);
            if (found != null) return found;
        }
        return null;
    }

    private void checkNarrowRow(RemoteViews views, String title) {
        View card = show(views);
        float density = context.getResources().getDisplayMetrics().density;
        card.measure(View.MeasureSpec.makeMeasureSpec(Math.round(175 * density), View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(Math.round(190 * density), View.MeasureSpec.EXACTLY));
        card.layout(0, 0, card.getMeasuredWidth(), card.getMeasuredHeight());
        TextView label = labelled(card, title);
        assertNotNull(all(card), label);
        assertEquals(0, label.getLayout().getEllipsisCount(0));
    }

    @Test public void narrowRowsKeepEquipmentAndScheduledEndReadable() throws Exception {
        configure(DRILL, TrainingMode.FAVORITE);
        Sample selected = sample(practice(false));
        // Roll call opens 90 minutes before the game, so one is ahead of it and one is past it.
        Sample ahead = stride ? null : sample(data().put("plans", new JSONArray().put(captained("1", 120))));
        Sample opened = stride ? null : sample(data().put("plans", new JSONArray().put(captained("1", 60))));
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            checkNarrowRow(widget(DRILL, WidgetKind.TRAINING, selected, 175, 190, WIDGET_CATEGORY_HOME_SCREEN),
                    "Catch and release");
            if (stride) return;
            checkNarrowRow(widget(PLAN, WidgetKind.TEAM, ahead, 175, 190, WIDGET_CATEGORY_HOME_SCREEN), "Owls at 1");
            checkNarrowRow(widget(PLAN, WidgetKind.TEAM, opened, 175, 190, WIDGET_CATEGORY_HOME_SCREEN), "Owls at 1");
        });
    }

    @Test public void quickSettingsKeepOnlyTheActionUntilThePhoneIsUnlocked() throws Exception {
        var services = context.getPackageManager().queryIntentServices(
                new Intent("android.service.quicksettings.action.QS_TILE").setPackage(context.getPackageName()), 0);
        Set<String> labels = new HashSet<>();
        for (var item : services) {
            var service = item.serviceInfo;
            assertEquals("android.permission.BIND_QUICK_SETTINGS_TILE", service.permission);
            labels.add(service.loadLabel(context.getPackageManager()).toString());
        }
        assertTrue(labels.contains("Next game"));
        assertEquals(stride, labels.contains("Training"));
        assertEquals(!stride, labels.contains("Practice"));
        assertEquals(!stride, labels.contains("Roll call"));
        assertEquals(stride, labels.contains("At the rink"));

        Intent tap = GameLookupActivity.control(context, WidgetKind.TRAINING);
        assertEquals(GameLookupActivity.class.getName(), tap.getComponent().getClassName());
        assertNull(tap.getExtras());
        assertEquals("hockey:widgetTraining", tap.getDataString());
        String key = tap.getData().getSchemeSpecificPart();
        Sample full = sample(practice(true));
        Sample basic = sample(practice(false));
        assertTrue(HockeyTile.destination(key, full.snapshot(), NOW).path()
                .endsWith(stride ? "section=away&detail=active" : "section=plan"));
        assertTrue(HockeyTile.destination(key, basic.snapshot(), NOW).path().endsWith("section=plan"));
        assertNull(HockeyTile.destination(key, full.snapshot(), full.snapshot().expires()));
        assertNull(HockeyTile.destination(null, full.snapshot(), NOW));
        assertNull(HockeyTile.destination("other", full.snapshot(), NOW));

        JSONObject plan = game("1", 12);
        if (!stride) plan.put("captain", true).put("roll", new JSONObject().put("expected", 12)
                .put("arrived", 4).put("goalies", 1).put("missing", 0).put("active", true));
        Sample fresh = sample(data().put("plans", new JSONArray().put(plan)));
        assertEquals(plan.getString("path"), HockeyTile.destination(WidgetKind.NEXT.action, fresh.snapshot(), NOW).path());
        var roll = HockeyTile.destination(WidgetKind.TEAM.action, fresh.snapshot(), NOW);
        if (stride) assertNull(roll);
        else assertTrue(roll.path().endsWith("&tab=roll"));
    }

    @Test public void oneCellKeepsBothWordsOfTheJerseyOrTheFullRollCount() throws Exception {
        JSONObject first = game("1", 12);
        if (stride) first.put("jersey", "Midnight blue").put("pack", NOW + 2 * DeviceMessage.MINUTE);
        else first.put("captain", true).put("roll", new JSONObject().put("expected", 12).put("arrived", 4)
                .put("goalies", 1).put("goaliesHere", 0).put("missing", 1).put("active", true).put("short", 0));
        Sample fresh = sample(data().put("plans", new JSONArray().put(first)));
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            View card = show(widget(PLAN, WidgetKind.TEAM, fresh, 56, 56, WIDGET_CATEGORY_HOME_SCREEN));
            int side = Math.round(56 * context.getResources().getDisplayMetrics().density);
            int spec = View.MeasureSpec.makeMeasureSpec(side, View.MeasureSpec.EXACTLY);
            card.measure(spec, spec);
            card.layout(0, 0, side, side);
            ImageView main = card.findViewById(R.id.widget_number);
            assertEquals(stride ? "Midnight blue" : "4 of 12", text(card, R.id.widget_number).replace('\n', ' '));
            // The letters are cut to their own size, so the view must hold them whole.
            assertTrue(main.getDrawable().getIntrinsicWidth() + main.getPaddingLeft() <= side);
            assertTrue(main.getDrawable().getIntrinsicHeight() + main.getPaddingBottom() <= side);
            if (!stride) assertTrue(all(card), all(card).contains("As of "));
        });
    }

    @Test public void expandedRallyCardsUseTheTeamDeadlineAndNeverTheOldPersonalTrip() throws Exception {
        if (stride) return;
        long minute = DeviceMessage.MINUTE;
        JSONObject game = game("1", 50).put("captain", true)
                .put("pack", NOW + 5 * minute).put("leave", NOW + 10 * minute)
                .put("arrive", NOW + 25 * minute).put("dress", NOW + 40 * minute)
                .put("roll", new JSONObject().put("expected", 12).put("arrived", 4).put("goalies", 1)
                        .put("goaliesHere", 0).put("missing", 1).put("active", true).put("short", 0));
        Sample before = sample(data().put("plans", new JSONArray().put(game)));
        Sample after = new Sample(before.snapshot(), before.elapsed() - 41 * minute, 0, 0);
        assertEquals(NOW + 40 * minute, GameWidget.transition(before.snapshot().next(NOW), NOW + 6 * minute, NOW));
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            for (WidgetKind kind : new WidgetKind[]{WidgetKind.NEXT, WidgetKind.TEAM}) {
                int id = kind == WidgetKind.NEXT ? PLAN : DRILL;
                View card = show(widget(id, kind, before, 368, 388, WIDGET_CATEGORY_HOME_SCREEN));
                String visible = all(card);
                assertTrue(visible.contains("Dressed"));
                if (kind == WidgetKind.NEXT) {
                    assertTrue(visible, visible.contains("Puck drop"));
                    assertTrue(visible, visible.contains("Ends"));
                }
                assertFalse(visible.contains("Leave"));
                assertFalse(visible.contains("Pack"));
                assertFalse(visible.contains("Arrive"));
                widget(id, kind, after, 368, 388, WIDGET_CATEGORY_HOME_SCREEN).reapply(context, card);
                assertFalse(all(card).contains("Dressed"));
            }
        });
    }

    @Test public void scheduleAndRoleSpecificDetailsSurviveResizeAndDropStaleCounts() throws Exception {
        JSONObject first = game("1", 12);
        if (stride) first.put("jersey", "dark").put("duties", new JSONArray().put("Pucks"));
        else first.put("captain", true).put("roll", new JSONObject().put("expected", 12).put("arrived", 4)
                .put("goalies", 0).put("goaliesHere", 0).put("missing", 1).put("active", true).put("short", 1));
        Sample fresh = sample(data().put("plans", new JSONArray().put(game("2", 120).put("kind", "practice")).put(first)));
        Sample stale = new Sample(fresh.snapshot(), fresh.elapsed() - 5 * DeviceMessage.MINUTE, 0, 0);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            View schedule = show(widget(PLAN, WidgetKind.SCHEDULE, fresh, 368, 310, WIDGET_CATEGORY_HOME_SCREEN));
            assertTrue(all(schedule), all(schedule).contains("Owls at 1"));
            assertTrue(all(schedule).contains("Owls at 2"));
            assertEquals("Open game", text(schedule, R.id.widget_primary));
            assertEquals("Calendar", text(schedule, R.id.widget_secondary));
            assertTrue(GameWidget.teams(context).getString(String.valueOf(PLAN), "").startsWith(SCOPE + ":"));
            View role = show(widget(DRILL, WidgetKind.TEAM, fresh, 368, 310, WIDGET_CATEGORY_HOME_SCREEN));
            if (stride) {
                assertEquals("Dark", text(role, R.id.widget_number));
                assertTrue(all(role), all(role).contains("Pucks"));
                assertEquals("Pack my bag", text(role, R.id.widget_primary));
                assertEquals("Rink details", text(role, R.id.widget_secondary));
            } else {
                assertEquals("1", text(role, R.id.widget_number));
                assertEquals("Short to start", text(role, R.id.widget_label));
                assertTrue(all(role), all(role).contains("No goalie confirmed"));
                assertTrue(all(role), all(role).contains("4 of 12 here"));
                widget(DRILL, WidgetKind.TEAM, stale, 368, 310, WIDGET_CATEGORY_HOME_SCREEN).reapply(context, role);
                assertFalse(all(role).contains("4 of 12"));
                assertFalse(all(role).contains("No goalie confirmed"));
                assertFalse(all(role).contains("Short to start"));
                assertTrue(all(role).replace('\n', ' ').contains("Check arrivals"));
                View tiny = show(widget(WORKOUT, WidgetKind.TEAM, stale, 56, 56, WIDGET_CATEGORY_HOME_SCREEN));
                assertEquals("Check arrivals", text(tiny, R.id.widget_number));
                // Two words on two lines: on one the cut letters would be far wider than tall.
                Drawable task = ((ImageView) tiny.findViewById(R.id.widget_number)).getDrawable();
                assertTrue(task.getIntrinsicWidth() < 2 * task.getIntrinsicHeight());
            }
            for (WidgetKind kind : WidgetKind.values()) {
                View hidden = show(widget(WORKOUT, kind, fresh, 368, 310, WIDGET_CATEGORY_KEYGUARD));
                assertFalse(all(hidden).contains("Owls"));
            }
        });
    }
}
