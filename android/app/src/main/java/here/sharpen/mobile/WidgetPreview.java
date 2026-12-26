package here.sharpen.mobile;

import static android.appwidget.AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN;
import static android.appwidget.AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD;
import static here.sharpen.mobile.DeviceMessage.MINUTE;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Process;
import android.util.SizeF;
import android.widget.RemoteViews;
import androidx.annotation.RequiresApi;
import here.sharpen.mobile.DeviceMessage.Ice;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Roll;
import here.sharpen.mobile.DeviceMessage.TeamTask;
import here.sharpen.mobile.DeviceMessage.Training;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** The launcher can cache an example across sign-outs. Never give it a saved plan or an action. */
final class WidgetPreview {
    private WidgetPreview() {}

    static void offer(Context context) {
        if (Build.VERSION.SDK_INT < 35) return;
        Context app = context.getApplicationContext();
        PlanStore.SERIAL.execute(() -> publish(app));
    }

    @RequiresApi(35)
    private static void publish(Context context) {
        try {
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            if (manager == null) return;
            // Do not spend quota on a preview this version already wrote. An older version's is written over.
            // Retry a declined write on a later launch.
            SharedPreferences written = context.getSharedPreferences("widget_previews", Context.MODE_PRIVATE);
            for (var info : manager.getInstalledProvidersForPackage(context.getPackageName(), Process.myUserHandle())) {
                if (LockWidget.component(context).equals(info.provider)) {
                    int hosts = WIDGET_CATEGORY_HOME_SCREEN | WIDGET_CATEGORY_KEYGUARD;
                    if (current(written, info, hosts)) continue;
                    if (!manager.setWidgetPreview(info.provider, hosts,
                            sizes((w, h) -> LockWidget.preview(context, w, h)))) break;
                    keep(written, info);
                    continue;
                }
                WidgetKind kind = WidgetKind.forProvider(context, info.provider);
                if (kind == null || current(written, info, WIDGET_CATEGORY_HOME_SCREEN)) continue;
                if (!manager.setWidgetPreview(info.provider, WIDGET_CATEGORY_HOME_SCREEN, preview(context, kind))) break;
                keep(written, info);
            }
        } catch (IllegalArgumentException | IllegalStateException | SecurityException unavailable) {
            // The packaged preview also works before first launch and on earlier systems.
        }
    }

    @RequiresApi(35)
    private static boolean current(SharedPreferences written, AppWidgetProviderInfo info, int hosts) {
        return (info.generatedPreviewCategories & hosts) == hosts
                && written.getInt(info.provider.getClassName(), 0) == BuildConfig.VERSION_CODE;
    }

    private static void keep(SharedPreferences written, AppWidgetProviderInfo info) {
        written.edit().putInt(info.provider.getClassName(), BuildConfig.VERSION_CODE).apply();
    }

    @RequiresApi(35)
    static RemoteViews preview(Context context) {
        return preview(context, WidgetKind.NEXT);
    }

    @RequiresApi(35)
    static RemoteViews preview(Context context, WidgetKind kind) {
        return sizes(new WidgetSurface(context, 0, sample(context, kind), true)::fit);
    }

    @RequiresApi(35)
    private static RemoteViews sizes(GameWidget.Renderer sample) {
        Map<SizeF, RemoteViews> sizes = new LinkedHashMap<>();
        for (int[] size : new int[][]{{56, 56}, {110, 78}, {150, 110}, {240, 110}, {260, 160}, {310, 230}, {360, 310}}) {
            sizes.put(new SizeF(size[0], size[1]), sample.fit(size[0], size[1]));
        }
        return new RemoteViews(sizes);
    }

    static WidgetFeed sample(Context context, WidgetKind kind) {
        boolean captain = BuildConfig.PRODUCT.equals("rally");
        ZoneId zone = ZoneId.of("America/Los_Angeles");
        LocalDate date = LocalDate.of(2026, 12, 17);
        long start = date.atTime(21, 30).atZone(zone).toInstant().toEpochMilli();
        // Rally's Next game is the afternoon before roll call opens, so it is not taken for Roll call.
        long checked = start - (!captain ? 120 : kind == WidgetKind.NEXT ? 390 : 40) * MINUTE;
        if (kind == WidgetKind.TRAINING) {
            Ice ice = new Ice(22, 2, false, List.of("Staggered entry", "Low outlet", "Catch in stride"),
                    List.of(8, 8, 6), "");
            Training training = new Training("", "", context.getString(R.string.widget_sample_team), "training",
                    ice, null, null);
            return new WidgetFeed(kind, null, checked, checked, null, List.of(), training, TrainingMode.NEXT);
        }
        Plan first = game(context, captain, start, zone, false);
        List<Plan> schedule = kind != WidgetKind.SCHEDULE ? List.of() : List.of(first,
                game(context, captain, date.plusDays(2).atTime(10, 0).atZone(zone).toInstant().toEpochMilli(), zone, true),
                game(context, captain, date.plusDays(6).atTime(19, 0).atZone(zone).toInstant().toEpochMilli(), zone, false));
        return new WidgetFeed(kind, null, checked, checked, first, schedule, null, TrainingMode.NEXT);
    }

    private static Plan game(Context context, boolean captain, long start, ZoneId zone, boolean practice) {
        String title = context.getString(practice ? R.string.widget_sample_practice : R.string.widget_sample);
        Roll roll = captain ? new Roll(12, 4, 1, 1, true, 0, 0) : null;
        return new Plan("", practice ? "practice" : "game", title, "", start, start + 75 * MINUTE, zone,
                "", true, true, false, captain, false, title, "",
                start - 60 * MINUTE, start - 30 * MINUTE, start - 10 * MINUTE, 0, 0, start - 75 * MINUTE,
                captain ? "" : "dark", "", "", List.of(), List.of(), "",
                List.of(), 0, roll, TeamTask.NONE, "");
    }
}
