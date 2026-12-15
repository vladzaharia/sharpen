package here.sharpen.mobile;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/** Arrival is an explicit private lookup. Opening this never records attendance. */
public class RinkTile extends TileService {
    final Routes routes = new Routes(BuildConfig.PRODUCT);

    @Override public void onStartListening() {
        Tile tile = getQsTile();
        if (tile == null) return;
        tile.setState(Tile.STATE_INACTIVE);
        tile.updateTile();
    }

    String destination() {
        return routes.root + "/schedule?kit=rink";
    }

    @Override public void onClick() {
        if (isLocked()) unlockAndRun(this::open);
        else open();
    }

    @SuppressLint("StartActivityAndCollapseDeprecated") // The overload is unavailable on API 26–33.
    @SuppressWarnings("deprecation")
    private void open() {
        Uri url = Uri.parse(Routes.publicUrl(routes.host, destination()));
        Intent target = new Intent(Intent.ACTION_VIEW, url, this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (Build.VERSION.SDK_INT >= 34) {
            startActivityAndCollapse(PendingIntent.getActivity(this, 0, target, PendingIntent.FLAG_IMMUTABLE));
        } else startActivityAndCollapse(target);
    }
}
