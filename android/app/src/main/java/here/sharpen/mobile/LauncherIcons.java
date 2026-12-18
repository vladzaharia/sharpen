package here.sharpen.mobile;

import static android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DEFAULT;
import static android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
import static android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_ENABLED;
import static android.content.pm.PackageManager.DONT_KILL_APP;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.annotation.RequiresApi;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Only the launcher aliases change. MainActivity always handles links, widgets and shortcuts. */
final class LauncherIcons {
    private LauncherIcons() {}

    static ActivityInfo current(Context context) {
        PackageManager manager = context.getPackageManager();
        Intent launch = manager.getLaunchIntentForPackage(context.getPackageName());
        if (launch == null || launch.getComponent() == null) return null;
        try {
            return manager.getActivityInfo(launch.getComponent(), 0);
        } catch (PackageManager.NameNotFoundException missing) {
            return null;
        }
    }

    static boolean select(Context context, String selected) {
        return select(context, selected, System.currentTimeMillis());
    }

    static boolean select(Context context, String selected, long now) {
        String[] names = context.getResources().getStringArray(R.array.launcher_icons);
        int index = Arrays.asList(names).indexOf(selected);
        if (index < 0) return false;
        String[] releases = context.getResources().getStringArray(R.array.launcher_opens);
        if (now < Long.parseLong(releases[index])) return false;
        PackageManager manager = context.getPackageManager();
        List<ComponentName> previous = new ArrayList<>();
        ComponentName next = null;
        for (String name : names) {
            ComponentName alias = new ComponentName(context, "here.sharpen.mobile.Launcher" + name);
            int state = manager.getComponentEnabledSetting(alias);
            boolean enabled = state == COMPONENT_ENABLED_STATE_ENABLED
                    || state == COMPONENT_ENABLED_STATE_DEFAULT && name.equals("AppIcon");
            if (name.equals(selected)) {
                if (!enabled) next = alias;
            } else if (enabled) previous.add(alias);
        }
        if (next == null && previous.isEmpty()) return true;
        if (Build.VERSION.SDK_INT >= 33) {
            replace(manager, next, previous);
        } else {
            // Older launchers lack a batch API. Never leave the user without an icon,
            // even if the process stops between calls. Reapplying also repairs duplicates.
            if (next != null) manager.setComponentEnabledSetting(next, COMPONENT_ENABLED_STATE_ENABLED, DONT_KILL_APP);
            for (ComponentName alias : previous) {
                manager.setComponentEnabledSetting(alias, COMPONENT_ENABLED_STATE_DISABLED, DONT_KILL_APP);
            }
        }
        return true;
    }

    @RequiresApi(33)
    private static void replace(PackageManager manager, ComponentName next, List<ComponentName> previous) {
        List<PackageManager.ComponentEnabledSetting> changes = new ArrayList<>();
        if (next != null) changes.add(new PackageManager.ComponentEnabledSetting(
                next, COMPONENT_ENABLED_STATE_ENABLED, DONT_KILL_APP));
        for (ComponentName alias : previous) {
            changes.add(new PackageManager.ComponentEnabledSetting(alias, COMPONENT_ENABLED_STATE_DISABLED, DONT_KILL_APP));
        }
        manager.setComponentEnabledSettings(changes);
    }
}
