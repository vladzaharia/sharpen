package here.sharpen.mobile;

import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import androidx.lifecycle.Lifecycle;
import java.io.IOException;
import java.lang.ref.WeakReference;
import java.net.URI;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/** The direct channel checks metadata on foreground. No background downloads or silent installs. */
final class Distribution implements Updates {
    private static WeakReference<Distribution> owner = new WeakReference<>(null);
    private final MainActivity activity;
    private final SharedPreferences prefs;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final String name;
    private final View.OnLayoutChangeListener resized =
            (view, l, t, r, b, oldL, oldT, oldR, oldB) -> placeDialog();
    private AlertDialog dialog;
    private Future<?> work;
    private Release permission;
    private int session = -1;
    private int generation;
    private boolean closed;

    private Distribution(MainActivity activity) {
        this.activity = activity;
        this.name = activity.getString(R.string.app_name);
        prefs = activity.getSharedPreferences("updates", Context.MODE_PRIVATE);
        activity.frame.addOnLayoutChangeListener(resized);
    }

    static Updates attach(MainActivity activity) {
        Distribution updates = new Distribution(activity);
        ViewGroup actions = activity.findViewById(R.id.recovery_actions);
        View action = activity.getLayoutInflater().inflate(R.layout.update_action, actions, false);
        action.setOnClickListener(ignored -> updates.check());
        actions.addView(action);
        owner = new WeakReference<>(updates);
        return updates;
    }

    private boolean visible() {
        return !closed && !activity.isFinishing()
                && activity.getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED);
    }

    @Override public void foreground() {
        if (permission != null) {
            Release release = permission;
            permission = null;
            if (activity.getPackageManager().canRequestPackageInstalls()) offer(release);
            return;
        }
        long now = System.currentTimeMillis();
        if (work != null || session >= 0 || dialog != null && dialog.isShowing()) return;
        if (due(now, prefs.getLong("next", 0))) check(false);
    }

    static boolean due(long now, long next) {
        return now >= next || next - now > 86400000L;
    }

    @Override public boolean request(URI link) {
        if (!Routes.is(link, activity.routes.host, "/native/updates")
                || link.getRawQuery() != null || link.getRawFragment() != null) return false;
        check();
        return true;
    }

    private void check() {
        if (session < 0) check(true);
    }

    private void cancel() {
        generation++;
        if (work != null) work.cancel(true);
        work = null;
        if (dialog != null) dialog.dismiss();
        dialog = null;
    }

    private void check(boolean manual) {
        cancel();
        int request = generation;
        if (manual) waiting(activity.getString(R.string.checking));
        // Rate-limit failures too. A manual retry always bypasses this schedule.
        prefs.edit().putLong("next", System.currentTimeMillis() + 1800000L).apply();
        work = worker.submit(() -> {
            try {
                Release release = Feed.latest(BuildConfig.PRODUCT, BuildConfig.APPLICATION_ID);
                activity.runOnUiThread(() -> {
                    if (request != generation) return;
                    cancel();
                    if (!visible()) return;
                    prefs.edit().putLong("next", System.currentTimeMillis() + 86400000L).apply();
                    if (release.newerThan(BuildConfig.VERSION_CODE)) {
                        offer(release);
                    } else if (manual) {
                        message(activity.getString(R.string.up_to_date, name, BuildConfig.VERSION_NAME));
                    }
                });
            } catch (IOException | RuntimeException failure) {
                activity.runOnUiThread(() -> {
                    if (request != generation) return;
                    cancel();
                    if (manual && visible()) retry(R.string.check_failed);
                });
            }
        });
    }

    private void show(AlertDialog.Builder builder) {
        dialog = builder.show();
        placeDialog();
    }

    // A platform dialog otherwise centers across a separating hinge, even when the
    // underlying document is in one pane. Follow the same rectangle on every fold.
    private void placeDialog() {
        if (dialog == null || !dialog.isShowing()) return;
        Window window = dialog.getWindow();
        View frame = activity.frame;
        int width = frame.getWidth() - frame.getPaddingLeft() - frame.getPaddingRight();
        if (window == null || width <= 0) return;
        WindowManager.LayoutParams layout = window.getAttributes();
        layout.gravity = Gravity.CENTER;
        layout.width = Math.min(width, Math.round(440 * frame.getResources().getDisplayMetrics().density));
        layout.x = (frame.getPaddingLeft() - frame.getPaddingRight()) / 2;
        layout.y = (frame.getPaddingTop() - frame.getPaddingBottom()) / 2;
        window.setAttributes(layout);
    }

    private void offer(Release release) {
        show(new AlertDialog.Builder(activity)
                .setTitle(activity.getString(R.string.update_available, name, release.name()))
                .setNegativeButton(R.string.later, null)
                .setPositiveButton(release.play() ? R.string.open_play : R.string.update,
                        (ignored, which) -> approve(release)));
    }

    private void approve(Release release) {
        if (release.play()) {
            activity.external(release.url());
        } else if (!activity.getPackageManager().canRequestPackageInstalls()) {
            show(new AlertDialog.Builder(activity)
                    .setTitle(activity.getString(R.string.install_permission, name))
                    .setNegativeButton(android.R.string.cancel, null)
                    .setPositiveButton(R.string.open_settings, (ignored, which) -> settings(release)));
        } else {
            download(release);
        }
    }

    private void settings(Release release) {
        try {
            permission = release;
            activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.fromParts("package", activity.getPackageName(), null)));
        } catch (ActivityNotFoundException | SecurityException missing) {
            permission = null;
            message(activity.getString(R.string.update_failed));
        }
    }

    private void download(Release release) {
        cancel();
        int request = generation;
        waiting(activity.getString(R.string.downloading, name, release.name()));
        work = worker.submit(() -> {
            try {
                int id = Installer.stage(activity, release);
                activity.runOnUiThread(() -> {
                    if (request != generation || !visible()) {
                        Installer.abandon(activity, id);
                        if (request == generation) cancel();
                        return;
                    }
                    cancel();
                    session = id;
                    try {
                        Installer.commit(activity, id);
                    } catch (IOException | RuntimeException failure) {
                        failedInstall();
                    }
                });
            } catch (IOException | RuntimeException failure) {
                activity.runOnUiThread(() -> {
                    if (request != generation) return;
                    cancel();
                    if (visible()) retry(failure instanceof Release.Invalid
                            ? R.string.unverified : R.string.update_failed);
                });
            }
        });
    }

    private void failedInstall() {
        Installer.abandon(activity, session);
        session = -1;
        if (visible()) retry(R.string.update_failed);
    }

    static boolean receive(int id, Intent result) {
        Distribution updates = owner.get();
        if (updates == null || updates.closed || updates.session != id) return false;
        updates.status(result);
        return true;
    }

    @SuppressWarnings("deprecation")
    private void status(Intent result) {
        int status = result.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent prompt = Build.VERSION.SDK_INT >= 33
                    ? result.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class)
                    : result.getParcelableExtra(Intent.EXTRA_INTENT);
            ResolveInfo system = prompt == null ? null : activity.getPackageManager()
                    .resolveActivity(prompt, PackageManager.MATCH_SYSTEM_ONLY);
            if (!visible() || system == null || system.activityInfo == null) {
                failedInstall();
                return;
            }
            try {
                prompt.setClassName(system.activityInfo.packageName, system.activityInfo.name);
                activity.startActivity(prompt);
            } catch (ActivityNotFoundException | SecurityException unavailable) {
                failedInstall();
            }
        } else {
            session = -1;
            if (status != PackageInstaller.STATUS_SUCCESS && status != PackageInstaller.STATUS_FAILURE_ABORTED
                    && visible()) retry(R.string.update_failed);
        }
    }

    private void waiting(String title) {
        show(new AlertDialog.Builder(activity).setTitle(title)
                .setNegativeButton(android.R.string.cancel, (ignored, which) -> cancel())
                .setOnCancelListener(ignored -> cancel()));
    }

    private void message(String title) {
        show(new AlertDialog.Builder(activity).setTitle(title)
                .setPositiveButton(android.R.string.ok, null));
    }

    private void retry(int title) {
        show(new AlertDialog.Builder(activity).setTitle(title)
                .setNegativeButton(android.R.string.cancel, null)
                .setPositiveButton(R.string.retry, (ignored, which) -> check()));
    }

    @Override public void close() {
        closed = true;
        activity.frame.removeOnLayoutChangeListener(resized);
        if (owner.get() == this) owner.clear();
        cancel();
        worker.shutdownNow();
    }
}
