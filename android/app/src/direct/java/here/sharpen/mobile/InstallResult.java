package here.sharpen.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/** Explicit, non-exported receiver. An absent owner cannot authorize an installation. */
public final class InstallResult extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        int id = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1);
        if (id < 0) return;
        if (!Distribution.receive(id, intent)) Installer.abandon(context, id);
    }
}
