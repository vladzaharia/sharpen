package here.sharpen.mobile;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.HashSet;

/** A private cache file and an uncommitted session. Only an explicit tap starts this path. */
final class Installer {
    private Installer() {}

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT < 28) return info.signatures;
        return info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
    }

    @SuppressWarnings("deprecation")
    private static long code(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    @SuppressWarnings("deprecation")
    static void verify(Context context, Release release, File apk) throws Release.Invalid {
        PackageManager pm = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28
                ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo candidate = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        if (candidate == null || release.play() || !context.getPackageName().equals(release.packageName())
                || !release.packageName().equals(candidate.packageName)
                || release.code() != code(candidate) || !release.name().equals(candidate.versionName)
                || candidate.applicationInfo == null || candidate.applicationInfo.minSdkVersion > Build.VERSION.SDK_INT) {
            throw new Release.Invalid();
        }
        try {
            PackageInfo installed = pm.getPackageInfo(context.getPackageName(), flags);
            Signature[] before = signers(installed);
            Signature[] after = signers(candidate);
            // Compare current signers, not an arbitrary certificate from an older signing lineage.
            if (!release.newerThan(code(installed)) || before == null || after == null
                    || before.length == 0 || before.length != after.length
                    || !new HashSet<>(Arrays.asList(before)).equals(new HashSet<>(Arrays.asList(after)))) {
                throw new Release.Invalid();
            }
        } catch (PackageManager.NameNotFoundException missing) {
            throw new Release.Invalid();
        }
    }

    static int stage(Context context, Release release) throws IOException {
        File file = File.createTempFile("release-", ".apk", context.getCacheDir());
        try {
            Feed.download(release, file);
            verify(context, release, file);
            return write(context, release, file);
        } finally {
            file.delete();
        }
    }

    private static int write(Context context, Release release, File file) throws IOException {
        PackageInstaller manager = context.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params =
                new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(release.packageName());
        params.setSize(release.size());
        params.setInstallReason(PackageManager.INSTALL_REASON_USER);
        if (Build.VERSION.SDK_INT >= 31) {
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
        }
        if (Build.VERSION.SDK_INT >= 33) {
            params.setPackageSource(PackageInstaller.PACKAGE_SOURCE_DOWNLOADED_FILE);
        }
        int id = manager.createSession(params);
        try (PackageInstaller.Session session = manager.openSession(id);
             FileInputStream input = new FileInputStream(file);
             OutputStream output = session.openWrite("base.apk", 0, release.size())) {
            Feed.copy(input, output, release.size(), release.sha256());
            session.fsync(output);
            return id;
        } catch (IOException | RuntimeException failure) {
            abandon(context, id);
            throw failure;
        }
    }

    static void abandon(Context context, int id) {
        try {
            context.getPackageManager().getPackageInstaller().abandonSession(id);
        } catch (SecurityException | IllegalStateException ignored) {
            // A completed or expired session no longer belongs to the caller.
        }
    }

    static void commit(Context context, int id) throws IOException {
        PackageInstaller manager = context.getPackageManager().getPackageInstaller();
        Intent result = new Intent(context, InstallResult.class).setPackage(context.getPackageName());
        // Android supplies the status and the system confirmation intent. Bind this mutable
        // token to our private receiver and to exactly one staged session.
        PendingIntent callback = PendingIntent.getBroadcast(context, id, result,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
        try (PackageInstaller.Session session = manager.openSession(id)) {
            session.commit(callback.getIntentSender());
        }
    }
}
