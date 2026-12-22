package here.sharpen.mobile;

import android.os.Handler;
import android.os.Looper;
import android.webkit.WebStorage;

/**
 * Clears what pages keep for use without a network, for a sign-out on purpose or another person.
 * A session that only expired keeps it: unsent changes wait there. Cookies stay.
 * The platform offers this for IndexedDB and file systems only: CacheStorage and service
 * worker registrations have no call that leaves cookies alone.
 */
final class SiteData {
    static void clear() {
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                WebStorage storage = WebStorage.getInstance();
                storage.deleteOrigin(Routes.publicUrl(new Routes(BuildConfig.PRODUCT).host, ""));
                storage.deleteOrigin(Routes.publicUrl(Routes.AUTH, ""));
            } catch (RuntimeException unavailable) {
                // Without a WebView there is no page storage to clear.
            }
        });
    }
}
