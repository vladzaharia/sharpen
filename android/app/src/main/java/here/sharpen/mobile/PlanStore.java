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

    Sample accept(Snapshot snapshot) {
        return accept(snapshot, read());
    }

    String lastScope() {
        return copy.getString("scope", "");
    }

    @SuppressLint("ApplySharedPref") // Complete on the worker before scheduling OS work.
    Sample accept(Snapshot snapshot, Sample previous) {
        long last = copy.getLong("last", -1);
        boolean same = snapshot.scope().equals(lastScope());
        if (snapshot.at() < last || same && snapshot.at() == last && previous == null) return null;
        // Local trip or equipment edits can reuse a server read. Never restart its offline lifetime.
        Sample sample = same && snapshot.at() == last
                ? new Sample(snapshot, previous.elapsed(), previous.wall(), boot)
                : new Sample(snapshot, SystemClock.elapsedRealtime(), System.currentTimeMillis(), boot);
        if (!sample.valid()) return null;
        SharedPreferences.Editor changes = copy.edit();
        if (!same || snapshot.at() != last) changes.remove("paused");
        if (!changes.putLong("last", snapshot.at()).putString("scope", snapshot.scope())
                .putString("copy", snapshot.json())
                .putLong("elapsed", sample.elapsed()).putLong("wall", sample.wall())
                .putInt("boot", boot).commit()) throw new IllegalStateException("Could not save game");
        return sample;
    }

    /** Hides the copy until a newer read of the plan is saved. It still expires. */
    @SuppressLint("ApplySharedPref")
    void pause() {
        copy.edit().putBoolean("paused", true).commit();
    }

    /** The copy for anything that shows it. */
    Sample shown() {
        return copy.getBoolean("paused", false) ? null : read();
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
            if (sample.valid()) {
                if (routes.product.equals("rally") && !json.equals(snapshot.json())) {
                    // Scrub legacy workout and trip fields without refreshing the account or its offline lifetime.
                    copy.edit().putString("copy", snapshot.json()).apply();
                }
                return sample;
            }
        } catch (JSONException invalid) {
            // Never display a damaged or incompatible copy.
        }
        return expire();
    }

    private Sample expire() {
        copy.edit().remove("copy").apply();
        return null;
    }

    void clear() {
        clear(false);
    }

    @SuppressLint("ApplySharedPref")
    void clear(boolean forgetScope) {
        // Android < 11 does not notify preference listeners on clear().
        SharedPreferences.Editor changes = copy.edit().remove("copy").remove("last")
                .remove("elapsed").remove("wall").remove("boot").remove("paused");
        if (forgetScope) changes.remove("scope");
        changes.commit();
    }

    /** Preserve opaque event bindings and the writer key, dropping only the named feature choices. */
    @SuppressLint("ApplySharedPref") // Finish revocation before the next user can open the product.
    static void forget(SharedPreferences preferences, String scope, String... prefixes) {
        SharedPreferences.Editor changes = preferences.edit();
        for (String key : preferences.getAll().keySet()) {
            for (String prefix : prefixes) {
                if (!key.startsWith(prefix)) continue;
                String owner = key.substring(prefix.length());
                if (scope == null ? owner.matches("[0-9a-f]{32}") : scope.equals(owner)) changes.remove(key);
            }
        }
        changes.commit();
    }

    void watch(SharedPreferences.OnSharedPreferenceChangeListener listener, boolean enabled) {
        if (enabled) copy.registerOnSharedPreferenceChangeListener(listener);
        else copy.unregisterOnSharedPreferenceChangeListener(listener);
    }
}
