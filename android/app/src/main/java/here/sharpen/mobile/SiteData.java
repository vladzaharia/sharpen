package here.sharpen.mobile;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeoutException;

/**
 * Clears what offline mode keeps, for a sign-out on purpose or another person: IndexedDB,
 * CacheStorage, service workers and the HTTP cache. Local storage and cookies stay, and so does
 * everything after a session that only expired: unsent changes wait there.
 * A clear is owed until it finishes, and the next start repeats one that is still owed.
 *
 * WebView can delete a site's data only together with its local storage, so an empty page at the
 * app's own origin, in a WebView that nobody sees, deletes the rest itself. The app answers for
 * that page, and its address ends in a file name, which the service worker leaves to the network.
 */
final class SiteData {
    private static final String OWED = "owed";
    private static final String DONE = "cleared";
    /** Inside the ten seconds the page waits for the reply. */
    private static final long LIMIT = 8_000;
    // A database that a page holds open is waited for, until the time limit.
    private static final String REMOVE = """
            (async () => {
              for (const worker of await navigator.serviceWorker.getRegistrations()) await worker.unregister();
              for (const name of await caches.keys()) await caches.delete(name);
              for (const { name } of await indexedDB.databases()) {
                await new Promise((done, failed) => {
                  const request = indexedDB.deleteDatabase(name);
                  request.onsuccess = done;
                  request.onerror = failed;
                });
              }
            })().then(() => document.title = 'cleared', () => document.title = 'failed');
            """;

    private static SharedPreferences notes(Context context) {
        return context.getSharedPreferences("site-data", Context.MODE_PRIVATE);
    }

    static boolean owed(Context context) {
        return notes(context).getBoolean(OWED, false);
    }

    static void settle(Context context) {
        notes(context).edit().remove(OWED).apply();
    }

    static CompletableFuture<Void> clear(Context context) {
        return clear(context, REMOVE);
    }

    @SuppressLint("ApplySharedPref")
    static CompletableFuture<Void> clear(Context context, String script) {
        Context app = context.getApplicationContext();
        // Written before the work starts, so that a killed app still knows about it.
        notes(app).edit().putBoolean(OWED, true).commit();
        CompletableFuture<Void> done = new CompletableFuture<>();
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                remove(app, script, done);
            } catch (RuntimeException failed) {
                done.completeExceptionally(failed);
            }
        });
        return done;
    }

    @SuppressLint("SetJavaScriptEnabled")
    private static void remove(Context context, String script, CompletableFuture<Void> done) {
        Handler main = new Handler(Looper.getMainLooper());
        WebView view = new WebView(context);
        view.getSettings().setJavaScriptEnabled(true);
        view.getSettings().setBlockNetworkLoads(true);
        Runnable late = () -> {
            view.destroy();
            done.completeExceptionally(new TimeoutException("Site data was not cleared"));
        };
        view.setWebChromeClient(new WebChromeClient() {
            @Override public void onReceivedTitle(WebView ignored, String title) {
                if (done.isDone() || !DONE.equals(title) && !"failed".equals(title)) return;
                main.removeCallbacks(late);
                if (DONE.equals(title)) {
                    view.clearCache(true);
                    settle(context);
                    done.complete(null);
                } else {
                    done.completeExceptionally(new IllegalStateException("Site data was not cleared"));
                }
                main.post(view::destroy);
            }
        });
        main.postDelayed(late, LIMIT);
        byte[] page = ("<!doctype html><script>" + script + "</script>").getBytes(StandardCharsets.UTF_8);
        view.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView ignored, WebResourceRequest request) {
                return new WebResourceResponse("text/html", "utf-8", new ByteArrayInputStream(page));
            }

            @Override public boolean onRenderProcessGone(WebView ignored, RenderProcessGoneDetail detail) {
                main.removeCallbacks(late);
                done.completeExceptionally(new IllegalStateException("Site data was not cleared"));
                main.post(view::destroy);
                return true;
            }
        });
        view.loadUrl(Routes.publicUrl(new Routes(BuildConfig.PRODUCT).host, "/phone-clear.html"));
    }
}
