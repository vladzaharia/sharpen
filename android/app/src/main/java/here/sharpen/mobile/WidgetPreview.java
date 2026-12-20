package here.sharpen.mobile;

import static android.appwidget.AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN;
import static here.sharpen.mobile.DeviceMessage.MINUTE;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import android.os.Process;
import android.util.SizeF;
import android.widget.RemoteViews;
import androidx.annotation.RequiresApi;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Roll;
import here.sharpen.mobile.DeviceMessage.TeamTask;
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
            ComponentName widget = new ComponentName(context, GameWidget.class);
            // The OS rate-limits preview writes. Leave a registered example alone.
            for (var info : manager.getInstalledProvidersForPackage(context.getPackageName(), Process.myUserHandle())) {
                if (widget.equals(info.provider) && (info.generatedPreviewCategories & WIDGET_CATEGORY_HOME_SCREEN) == 0) {
                    manager.setWidgetPreview(widget, WIDGET_CATEGORY_HOME_SCREEN, preview(context));
                    return;
                }
            }
        } catch (IllegalArgumentException | IllegalStateException | SecurityException unavailable) {
            // The packaged preview also works before first launch and on earlier systems.
        }
    }

    @RequiresApi(35)
    static RemoteViews preview(Context context) {
        WidgetBoard sample = example(context);
        Map<SizeF, RemoteViews> sizes = new LinkedHashMap<>();
        sizes.put(new SizeF(110, 78), sample.fit(110, 78));
        sizes.put(new SizeF(150, 110), sample.fit(150, 110));
        sizes.put(new SizeF(240, 110), sample.fit(240, 110));
        sizes.put(new SizeF(260, 160), sample.fit(260, 160));
        return new RemoteViews(sizes);
    }

    static WidgetBoard example(Context context) {
        boolean captain = BuildConfig.PRODUCT.equals("rally");
        String title = context.getString(R.string.widget_sample);
        ZoneId zone = ZoneId.of("America/Los_Angeles");
        long start = LocalDate.of(2026, 12, 17).atTime(21, 30).atZone(zone).toInstant().toEpochMilli();
        long checked = start - (captain ? 40 : 120) * MINUTE;
        Roll roll = captain ? new Roll(12, 4, 1, 1, true, 0, 0) : null;
        Plan plan = new Plan("", "game", title, "", start, start + 75 * MINUTE, zone,
                "", true, true, false, captain, false, title, "",
                start - 60 * MINUTE, start - 30 * MINUTE, start - 10 * MINUTE, 0, 0, start - 75 * MINUTE,
                captain ? "" : "dark", "", "", List.of(), List.of(), "",
                List.of(), 0, roll, TeamTask.NONE);
        return new WidgetBoard(context, plan, title, WidgetCard.at(context, plan, checked, checked), null, null);
    }
}
