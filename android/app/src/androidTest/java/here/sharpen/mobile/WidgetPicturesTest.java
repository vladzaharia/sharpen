package here.sharpen.mobile;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Shader;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import here.sharpen.mobile.PlanStore.Sample;
import java.io.File;
import java.io.FileOutputStream;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Draws every Home Screen face in every size to files/widget-pictures, one sheet for each look. */
@RunWith(AndroidJUnit4.class)
public class WidgetPicturesTest {
    private static final int ID = 9753101;
    private static final long NOW = ZonedDateTime.of(2026, 12, 17, 20, 20, 0, 0, ZoneId.of("America/Los_Angeles"))
            .toInstant().toEpochMilli();
    private static final String SCOPE = HockeyLink.hash("sample");
    private static final String TEAM = HockeyLink.hash("[\"42\",\"blue\"]");
    // Left, top, width and height in dp. One block holds one plan in every size.
    private static final int[][] SIZES = {{0, 0, 338, 354}, {354, 0, 338, 158}, {354, 172, 240, 110},
            {610, 172, 110, 78}, {736, 0, 158, 158}, {736, 174, 175, 190}, {927, 0, 56, 56},
            {354, 298, 338, 78}, {927, 72, 74, 190}};
    private static final int WIDTH = 1017, HEIGHT = 392;

    private record Face(WidgetKind kind, TrainingMode mode, Sample sample) {}

    private final Context app = ApplicationProvider.getApplicationContext();
    private final Routes routes = new Routes(BuildConfig.PRODUCT);
    private final boolean stride = BuildConfig.PRODUCT.equals("stride");

    @Before public void start() {
        assumeTrue(Build.PRODUCT.startsWith("sdk_") || Build.MODEL.contains("Emulator"));
        clean();
    }

    @After public void clean() {
        if (!Build.PRODUCT.startsWith("sdk_") && !Build.MODEL.contains("Emulator")) return;
        new GameWidget.Training().onDeleted(app, new int[]{ID});
    }

    private JSONObject data(JSONObject... plans) throws JSONException {
        JSONArray list = new JSONArray();
        for (JSONObject plan : plans) list.put(plan);
        return new JSONObject().put("scope", SCOPE).put("guild", "42").put("at", NOW)
                .put("expires", NOW + DeviceMessage.DAY).put("from", NOW).put("to", NOW + 56 * DeviceMessage.DAY)
                .put("plans", list);
    }

    private JSONObject plan(String id, String kind, String title, String team, int minutes) throws JSONException {
        long start = NOW + minutes * DeviceMessage.MINUTE;
        JSONObject plan = new JSONObject().put("id", "game-" + id).put("kind", kind).put("teamId", TEAM)
                .put("team", team).put("title", title).put("place", "Iceplex Rink 2")
                .put("start", start).put("end", start + 75 * DeviceMessage.MINUTE).put("zone", "America/Los_Angeles")
                .put("path", routes.root + (stride ? "/games/" : "/") + id + "?guild=42&team=blue")
                .put("confirmed", true).put("include", true).put("cancelled", false);
        if (kind.equals("game")) {
            if (stride) plan.put("pack", start - 75 * DeviceMessage.MINUTE).put("jersey", "dark")
                    .put("duties", new JSONArray().put("Pucks"));
            plan.put("leave", start - 60 * DeviceMessage.MINUTE).put("arrive", start - 30 * DeviceMessage.MINUTE)
                    .put("dress", start - 10 * DeviceMessage.MINUTE);
        }
        return plan;
    }

    private JSONObject captain(JSONObject plan, int here, int goalies, int missing, int shortfall, boolean active)
            throws JSONException {
        return stride ? plan : plan.put("captain", true).put("roll", new JSONObject().put("expected", 12)
                .put("arrived", here).put("goalies", goalies).put("goaliesHere", Math.min(here, goalies)).put("missing", missing)
                .put("active", active).put("short", shortfall));
    }

    private Sample sample(JSONObject source, int minutes) throws JSONException {
        return new Sample(DeviceMessage.snapshot(source, routes),
                SystemClock.elapsedRealtime() - minutes * DeviceMessage.MINUTE, 0, 0);
    }

    private Sample practice(String team, String move, boolean plus, boolean plans) throws JSONException {
        JSONObject training = new JSONObject().put("id", "blue").put("teamId", TEAM).put("team", team)
                .put("tier", plus ? "plus" : "training");
        if (plans) training.put("ice", new JSONObject().put("people", 3).put("goalie", true).put("pace", "Slow feeds")
                        .put("minutes", 25).put("drills", new JSONArray().put("Low outlet").put("Staggered entry").put("Two-sided stops"))
                        .put("durations", new JSONArray().put(8).put(8).put(5)))
                .put("favorite", new JSONObject().put("drill", 6).put("title", "Catch and release").put("minutes", 8));
        if (plus) training.put("away", new JSONObject().put("title", "Legs and core").put("move", move)
                .put("reps", "8 reps").put("set", 2).put("sets", 3).put("done", 4).put("total", 9));
        return sample(data().put("training", new JSONArray().put(training)), 0);
    }

    private List<Face> kinds(boolean extended) throws JSONException {
        String owls = extended ? "Harbor City Recreation League Owls" : "Owls";
        String rivals = extended ? "Northshore Ice Breakers at Harbor City" : "Northshore";
        JSONObject first = captain(plan("1", "game", rivals, owls, 70), 0, 1, 1, 0, false);
        JSONObject roll = captain(plan("1", "game", rivals, owls, 25), 9, 1, 0, 0, true);
        Sample season = sample(data(first, plan("2", "practice", "Practice", owls, 2875),
                plan("3", "game", extended ? "Fog Hawks of the Lower Bay" : "Fog Hawks", owls, 7125),
                plan("4", "practice", "Practice", owls, 12995), plan("5", "game", "Wolves", owls, 17000),
                plan("6", "game", "Northshore", owls, 21000)), 0);
        List<Face> faces = new ArrayList<>();
        faces.add(new Face(WidgetKind.NEXT, TrainingMode.NEXT, season));
        if (!stride) faces.add(new Face(WidgetKind.NEXT, TrainingMode.NEXT, sample(data(roll), 0)));
        faces.add(new Face(WidgetKind.SCHEDULE, TrainingMode.NEXT, season));
        faces.add(new Face(WidgetKind.TEAM, TrainingMode.NEXT, stride ? season : sample(data(roll), 0)));
        Sample training = practice(owls, extended ? "Rear foot raised split squat" : "Split squat", stride, true);
        faces.add(new Face(WidgetKind.TRAINING, TrainingMode.ICE, training));
        faces.add(new Face(WidgetKind.TRAINING, TrainingMode.FAVORITE, training));
        if (stride) faces.add(new Face(WidgetKind.TRAINING, TrainingMode.WORKOUT, training));
        return faces;
    }

    private List<Face> states() throws JSONException {
        List<Face> faces = new ArrayList<>();
        faces.add(new Face(WidgetKind.NEXT, TrainingMode.NEXT, null));
        faces.add(new Face(WidgetKind.NEXT, TrainingMode.NEXT, sample(data(), 0)));
        faces.add(new Face(WidgetKind.TEAM, TrainingMode.NEXT, sample(data(), 0)));
        faces.add(new Face(WidgetKind.TRAINING, TrainingMode.NEXT, practice("Owls", "", false, false)));
        if (stride) {
            JSONObject plain = plan("1", "game", "Northshore", "Owls", 200);
            plain.remove("jersey");
            faces.add(new Face(WidgetKind.TEAM, TrainingMode.NEXT, sample(data(plain), 0)));
            JSONObject custom = plan("1", "game", "Northshore", "Owls", 200).put("jersey", "Winter Classic throwback");
            faces.add(new Face(WidgetKind.TEAM, TrainingMode.NEXT, sample(data(custom), 0)));
            faces.add(new Face(WidgetKind.NEXT, TrainingMode.NEXT, sample(data(custom), 0)));
            JSONObject later = plan("1", "practice", "Practice", "Owls", 2875);
            faces.add(new Face(WidgetKind.NEXT, TrainingMode.NEXT, sample(data(later), 0)));
        } else {
            JSONObject roll = captain(plan("1", "game", "Northshore", "Owls", 25), 8, 0, 1, 1, true);
            faces.add(new Face(WidgetKind.TEAM, TrainingMode.NEXT, sample(data(roll), 0)));
            faces.add(new Face(WidgetKind.TEAM, TrainingMode.NEXT, sample(data(roll), 5)));
            // Days before the game: with the day's counts, and with none that are recent.
            JSONObject ahead = captain(plan("1", "game", "Northshore", "Owls", 7270), 0, 1, 1, 0, false);
            faces.add(new Face(WidgetKind.TEAM, TrainingMode.NEXT, sample(data(ahead), 0)));
            faces.add(new Face(WidgetKind.TEAM, TrainingMode.NEXT, sample(data(ahead), 6)));
        }
        return faces;
    }

    private Context look(boolean dark, float text) {
        Configuration look = new Configuration(app.getResources().getConfiguration());
        look.uiMode = look.uiMode & ~Configuration.UI_MODE_NIGHT_MASK
                | (dark ? Configuration.UI_MODE_NIGHT_YES : Configuration.UI_MODE_NIGHT_NO);
        look.fontScale = text;
        look.densityDpi = 320;
        return app.createConfigurationContext(look);
    }

    private static void inside(View view, String face) {
        if (view.getVisibility() != View.VISIBLE) return;
        assertTrue(face + ": " + view, view.getLeft() >= 0 && view.getTop() >= 0
                && view.getRight() <= ((View) view.getParent()).getWidth());
        if (view instanceof ViewGroup group) {
            for (int i = 0; i < group.getChildCount(); ++i) inside(group.getChildAt(i), face);
        }
    }

    private void draw(String name, Context context, List<Face> faces) throws Exception {
        Bitmap sheet = Bitmap.createBitmap((WIDTH + 32) * 2, (faces.size() * HEIGHT + 16) * 2, Bitmap.Config.ARGB_8888);
        sheet.eraseColor(0xff0d2347);
        Canvas canvas = new Canvas(sheet);
        for (int i = 0; i < faces.size(); ++i) {
            Face face = faces.get(i);
            GameWidget.teams(app).edit().putString(String.valueOf(ID), SCOPE + ":")
                    .putString("training:" + ID, face.mode().key).apply();
            for (int[] size : SIZES) {
                Bundle options = new Bundle();
                options.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, size[2]);
                options.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, size[3]);
                View view = GameWidget.view(context, ID, face.kind(), face.sample(), options)
                        .apply(context, new FrameLayout(context));
                view.measure(View.MeasureSpec.makeMeasureSpec(size[2] * 2, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(size[3] * 2, View.MeasureSpec.EXACTLY));
                view.layout(0, 0, size[2] * 2, size[3] * 2);
                if (view instanceof ViewGroup group) {
                    for (int child = 0; child < group.getChildCount(); ++child) {
                        inside(group.getChildAt(child), name + " " + face.kind() + " " + size[2] + "×" + size[3]);
                    }
                }
                canvas.save();
                canvas.translate((16 + size[0]) * 2, (16 + i * HEIGHT + size[1]) * 2);
                view.draw(canvas);
                canvas.restore();
            }
        }
        File folder = new File(app.getFilesDir(), "widget-pictures");
        assertTrue(folder.isDirectory() || folder.mkdirs());
        try (FileOutputStream file = new FileOutputStream(new File(folder, name + ".png"))) {
            assertTrue(sheet.compress(Bitmap.CompressFormat.PNG, 100, file));
        }
    }

    @Test public void everyFaceInEverySize() throws Exception {
        List<Face> kinds = kinds(false), states = states(), extended = kinds(true);
        Exception[] failed = new Exception[1];
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            try {
                draw("dark", look(true, 1), kinds);
                draw("light", look(false, 1), kinds);
                draw("large-text", look(true, 2), kinds);
                draw("long-names", look(true, 1), extended);
                draw("states", look(true, 1), states);
                draw("states-large-text", look(true, 2), states);
            } catch (Exception problem) {
                failed[0] = problem;
            }
        });
        if (failed[0] != null) throw failed[0];
    }

    /** The pictures in drawable-nodpi, which a launcher shows before the app first starts. */
    private void packaged(String name, int width, int height, GameWidget.Renderer face) throws Exception {
        Configuration look = new Configuration(look(true, 1).getResources().getConfiguration());
        look.densityDpi = 400;
        Context context = app.createConfigurationContext(look);
        View view = face.fit(width, height).apply(context, new FrameLayout(context));
        int wide = width * 5 / 2, high = height * 5 / 2;
        view.measure(View.MeasureSpec.makeMeasureSpec(wide, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(high, View.MeasureSpec.EXACTLY));
        view.layout(0, 0, wide, high);
        Bitmap drawn = Bitmap.createBitmap(wide, high, Bitmap.Config.ARGB_8888);
        view.draw(new Canvas(drawn));
        Bitmap picture = Bitmap.createBitmap(wide, high, Bitmap.Config.ARGB_8888);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setShader(new BitmapShader(drawn, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP));
        new Canvas(picture).drawRoundRect(0, 0, wide, high, 60, 60, paint);
        File folder = new File(app.getFilesDir(), "widget-pictures");
        assertTrue(folder.isDirectory() || folder.mkdirs());
        try (FileOutputStream file = new FileOutputStream(new File(folder, name + ".png"))) {
            assertTrue(picture.compress(Bitmap.CompressFormat.PNG, 100, file));
        }
    }

    @Test public void packagedSamples() throws Exception {
        Configuration look = look(true, 1).getResources().getConfiguration();
        look.densityDpi = 400;
        Context context = app.createConfigurationContext(look);
        Exception[] failed = new Exception[1];
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            try {
                for (WidgetKind kind : WidgetKind.values()) {
                    boolean large = kind == WidgetKind.SCHEDULE || kind == WidgetKind.TRAINING;
                    packaged(kind == WidgetKind.NEXT ? "widget_sample" : "widget_" + kind.name().toLowerCase(Locale.ROOT) + "_sample",
                            large ? 336 : 290, large ? 260 : 212,
                            new WidgetSurface(context, 0, WidgetPreview.sample(context, kind), true)::fit);
                }
                packaged("widget_lock_sample", 336, 200, (w, h) -> LockWidget.preview(context, w, h));
            } catch (Exception problem) {
                failed[0] = problem;
            }
        });
        if (failed[0] != null) throw failed[0];
    }
}
