package here.sharpen.mobile;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.WebStorage;
import android.webkit.WebView;
import androidx.webkit.CookieManagerCompat;
import androidx.webkit.WebStorageCompat;
import androidx.webkit.WebViewFeature;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;

/**
 * Clears what pages keep for use without a network, for a sign-out on purpose or another person.
 * A session that only expired keeps it: unsent changes wait there. Cookies stay.
 * A clear is owed until it finishes, and the next start repeats one that is still owed.
 *
 * WebView with DELETE_BROWSING_DATA: IndexedDB, CacheStorage, service workers, local storage and
 * the HTTP cache. That call takes the site's cookies too, so they are read first and written back.
 * Older WebView: Web SQL and HTML5 web storage, and the HTTP cache. CacheStorage and service
 * workers have no call there, so the page's own wipe removes them.
 */
final class SiteData {
    private static final String OWED = "owed";

    private static SharedPreferences notes(Context context) {
        return context.getSharedPreferences("site-data", Context.MODE_PRIVATE);
    }

    static boolean owed(Context context) {
        return notes(context).getBoolean(OWED, false);
    }

    @SuppressLint("ApplySharedPref")
    static CompletableFuture<Void> clear(Context context) {
        Context app = context.getApplicationContext();
        // Written before the work starts, so that a killed app still knows about it.
        notes(app).edit().putBoolean(OWED, true).commit();
        CompletableFuture<Void> done = new CompletableFuture<>();
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                remove(app, () -> {
                    notes(app).edit().remove(OWED).apply();
                    done.complete(null);
                });
            } catch (RuntimeException failed) {
                done.completeExceptionally(failed);
            }
        });
        return done;
    }

    // Both androidx calls are behind their feature checks, which lint cannot follow into the callback.
    @SuppressLint("RequiresFeature")
    private static void remove(Context context, Runnable done) {
        WebStorage storage = WebStorage.getInstance();
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA)
                || !WebViewFeature.isFeatureSupported(WebViewFeature.GET_COOKIE_INFO)) {
            storage.deleteAllData();
            WebView view = new WebView(context);
            view.clearCache(true);
            view.destroy();
            done.run();
            return;
        }
        String host = new Routes(BuildConfig.PRODUCT).host;
        CookieManager cookies = CookieManager.getInstance();
        List<String[]> kept = new ArrayList<>();
        for (String origin : new String[] {Routes.publicUrl(host, "/"), Routes.publicUrl(Routes.AUTH, "/")}) {
            for (String cookie : CookieManagerCompat.getCookieInfo(cookies, origin)) {
                kept.add(new String[] {origin, restorable(cookie)});
            }
        }
        // The call covers the whole site of this host, which includes the sign-in host.
        WebStorageCompat.deleteBrowsingDataForSite(storage, host, () -> {
            for (String[] cookie : kept) cookies.setCookie(cookie[0], cookie[1]);
            cookies.flush();
            done.run();
        });
    }

    /** A cookie of one host is described with its domain, which would widen it to the subdomains. */
    static String restorable(String cookie) {
        return cookie.replaceAll("(?i);\\s*domain=(?!\\.)[^;]*", "");
    }
}
