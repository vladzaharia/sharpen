package here.sharpen.mobile;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/** Quick Settings can be pulled down while locked. Keep the tile stateless,
 * and resolve the current game or practice only in the unlocked activity. */
public abstract class HockeyTile extends TileService {
    public static final class NextGame extends HockeyTile {
        @Override Intent target() { return GameLookupActivity.control(this, WidgetKind.NEXT); }
    }

    public static final class Training extends HockeyTile {
        @Override Intent target() { return GameLookupActivity.control(this, WidgetKind.TRAINING); }
    }

    public static final class RollCall extends HockeyTile {
        @Override Intent target() { return GameLookupActivity.control(this, WidgetKind.TEAM); }
    }

    abstract Intent target();

    static GameTarget.Destination destination(String key, DeviceMessage.Snapshot snapshot, long now) {
        WidgetKind kind = WidgetKind.forAction(key);
        if (kind != WidgetKind.NEXT && kind != WidgetKind.TRAINING
                && !(kind == WidgetKind.TEAM && BuildConfig.PRODUCT.equals("rally"))) return null;
        return LockWidget.destination(WidgetFeed.forLock(kind, snapshot, now, ""));
    }

    @Override public void onStartListening() {
        Tile tile = getQsTile();
        if (tile == null) return;
        // System UI may retain the former Training label on a pinned Rally tile.
        if (this instanceof Training) tile.setLabel(getString(R.string.widget_training));
        tile.setState(Tile.STATE_INACTIVE);
        tile.updateTile();
    }

    @Override public final void onClick() {
        if (isLocked()) unlockAndRun(this::open);
        else open();
    }

    @SuppressLint("StartActivityAndCollapseDeprecated") // The PendingIntent overload starts at API 34.
    @SuppressWarnings("deprecation")
    private void open() {
        Intent intent = target().addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (Build.VERSION.SDK_INT >= 34) {
            startActivityAndCollapse(PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE));
        } else startActivityAndCollapse(intent);
    }
}
