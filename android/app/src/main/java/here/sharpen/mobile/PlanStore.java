package here.sharpen.mobile;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;
import android.provider.Settings;
import here.sharpen.mobile.DeviceMessage.Snapshot;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import org.json.JSONException;

/**
 * Keep one private, expiring copy per product. All changes, including alarm delivery and
 * calendar writes, run through the same lane so two app windows can't reorder a cancellation.
 */
final class PlanStore {
    static final Executor SERIAL = Executors.newSingleThreadExecutor();
    private final SharedPreferences copy;
    private final int boot;
    private final Routes routes = new Routes(BuildConfig.PRODUCT);

    PlanStore(Context context) {
        copy = context.getSharedPreferences("hockey", Context.MODE_PRIVATE);
        boot = Settings.Global.getInt(context.getContentResolver(), Settings.Global.BOOT_COUNT, -1);
    }

    record Sample(Snapshot snapshot, long elapsed, long wall, int boot) {
        long now() {
            return snapshot.at() + Math.max(0, SystemClock.elapsedRealtime() - elapsed);
        }

        boolean valid() {
            return now() < snapshot.expires();
        }
    }

    @SuppressLint("ApplySharedPref") // Complete on the worker before scheduling OS work.
    Sample accept(Snapshot snapshot) {
        if (snapshot.at() < copy.getLong("last", 0)) return null;
        Sample sample = new Sample(snapshot, SystemClock.elapsedRealtime(), System.currentTimeMillis(), boot);
        if (!copy.edit().putLong("last", snapshot.at()).putString("copy", snapshot.json())
                .putLong("elapsed", sample.elapsed()).putLong("wall", sample.wall())
                .putInt("boot", boot).commit()) throw new IllegalStateException("Could not save game");
        return sample;
    }

    Sample read() {
        String json = copy.getString("copy", null);
        if (json == null) return null;
        try {
            Snapshot snapshot = DeviceMessage.snapshot(DeviceMessage.read(json), routes);
            long elapsed = copy.getLong("elapsed", 0);
            long wall = copy.getLong("wall", 0);
            if (boot < 0 || boot != copy.getInt("boot", -1)) {
                // A reboot invalidates the monotonic sample. Don't extend a copy after a clock rollback.
                long age = System.currentTimeMillis() - wall;
                if (age < 0 || age >= snapshot.expires() - snapshot.at()) return expire();
                elapsed = SystemClock.elapsedRealtime() - age;
            }
            Sample sample = new Sample(snapshot, elapsed, wall, boot);
            if (sample.valid()) return sample;
        } catch (JSONException invalid) {
            // Never display a damaged or incompatible copy.
        }
        return expire();
    }

    private Sample expire() {
        copy.edit().remove("copy").apply();
        return null;
    }

    @SuppressLint("ApplySharedPref")
    void clear() {
        // Android < 11 does not notify preference listeners on clear().
        copy.edit().remove("copy").remove("last").remove("elapsed").remove("wall").remove("boot").commit();
    }

    void watch(SharedPreferences.OnSharedPreferenceChangeListener listener, boolean enabled) {
        if (enabled) copy.registerOnSharedPreferenceChangeListener(listener);
        else copy.unregisterOnSharedPreferenceChangeListener(listener);
    }
}
