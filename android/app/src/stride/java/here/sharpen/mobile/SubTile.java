package here.sharpen.mobile;

import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.service.quicksettings.Tile;
import here.sharpen.mobile.PlanStore.Sample;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/** The server still checks availability and expires it. A tap opens the team's picker after unlock. */
public final class SubTile extends RinkTile {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private int request;
    private String guild = "";

    @Override public void onStartListening() {
        int current = ++request;
        PlanStore.SERIAL.execute(() -> {
            Sample sample = new PlanStore(this).read();
            handler.post(() -> {
                if (current == request) render(sample);
            });
        });
    }

    @Override public void onStopListening() {
        request++;
        handler.removeCallbacksAndMessages(null);
    }

    private void render(Sample sample) {
        Tile tile = getQsTile();
        if (tile == null) return;
        boolean fresh = !isLocked() && sample != null && sample.valid();
        guild = fresh ? sample.snapshot().guild() : "";
        long end = fresh ? sample.snapshot().subAvailableUntil() : 0;
        boolean active = fresh && end > sample.now();
        tile.setState(active ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        if (Build.VERSION.SDK_INT >= 29) {
            String time = active ? DateTimeFormatter.ofPattern("h:mm a", Locale.getDefault())
                    .withZone(ZoneId.systemDefault()).format(Instant.ofEpochMilli(end)) : "";
            tile.setSubtitle(active ? getString(R.string.sub_until, time) : "");
        }
        tile.updateTile();
        if (active) {
            handler.postDelayed(this::onStartListening, Math.max(1,
                    Math.min(sample.snapshot().expires(), end) - sample.now()));
        }
    }

    @Override String destination() {
        return routes.root + "/settings?" + (guild.isEmpty() ? "" : "guild=" + guild + "&") + "tab=subs";
    }
}
