package here.sharpen.mobile;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Looper;
import android.provider.AlarmClock;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContract;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.app.ActivityOptionsCompat;
import androidx.test.runner.AndroidJUnitRunner;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.LinkedBlockingQueue;

/** Use the production Activity, WebView and navigation guards with a local document for every URL. */
public final class OfflineRunner extends AndroidJUnitRunner {
    @Override public Activity newActivity(ClassLoader loader, String name, Intent intent)
            throws InstantiationException, IllegalAccessException, ClassNotFoundException {
        if (MainActivity.class.getName().equals(name)) return new Shell();
        return super.newActivity(loader, name, intent);
    }

    public static final class Shell extends MainActivity {
        /** A script for the owed clear of the next start, in place of the real one. */
        static volatile String owedClear;
        final LinkedBlockingQueue<String> loaded = new LinkedBlockingQueue<>();
        final LinkedBlockingQueue<String> answers = new LinkedBlockingQueue<>();
        volatile String exchangeMethod;
        final LinkedBlockingQueue<Boolean> sessionWrites = new LinkedBlockingQueue<>();
        final LinkedBlockingQueue<String> browsers = new LinkedBlockingQueue<>();
        final LinkedBlockingQueue<Boolean> linkGestures = new LinkedBlockingQueue<>();
        final LinkedBlockingQueue<Intent> tabs = new LinkedBlockingQueue<>();
        final LinkedBlockingQueue<Intent> clocks = new LinkedBlockingQueue<>();
        boolean authTab;
        /** Whether the session's cookie is there, which a test decides. */
        boolean signedIn = true;

        @Override public void startActivity(Intent intent) {
            if (AlarmClock.ACTION_SET_ALARM.equals(intent.getAction())
                    || AlarmClock.ACTION_SHOW_ALARMS.equals(intent.getAction())) clocks.add(intent);
            else super.startActivity(intent);
        }

        @Override CompletableFuture<Void> clearOwed() {
            return owedClear == null ? super.clearOwed() : SiteData.clear(this, owedClear);
        }

        @Override void flushWebSession() {
            super.flushWebSession();
            sessionWrites.add(Looper.myLooper() != Looper.getMainLooper());
        }

        @Override boolean signedIn(String url) {
            return signedIn;
        }

        @Override Updates attachUpdates() {
            return null; // never consult a release server
        }

        @Override boolean browse(String url) {
            browsers.add(url);
            if (authTab) launchAuthTab(new ActivityResultLauncher<>() {
                @Override public void launch(Intent request, ActivityOptionsCompat options) {
                    tabs.add(request);
                }

                @Override public void unregister() {}

                @Override public ActivityResultContract<Intent, ?> getContract() {
                    return new ActivityResultContracts.StartActivityForResult();
                }
            }, "test.browser", url, switchingAccount() || Routes.linking(Routes.query(Routes.https(url)).get("via")));
            return true;
        }

        @Override WebClient client() {
            return new WebClient(this) {
                @Override public boolean shouldOverrideUrlLoading(WebView web, WebResourceRequest request) {
                    boolean handled = super.shouldOverrideUrlLoading(web, request);
                    if (Routes.linking(request.getUrl().getPath())) linkGestures.add(request.hasGesture());
                    return handled;
                }

                @Override public WebResourceResponse shouldInterceptRequest(
                        WebView web, WebResourceRequest request) {
                    WebResourceResponse blocked = super.shouldInterceptRequest(web, request);
                    if (blocked != null) return blocked;
                    if (Routes.EXCHANGE.equals(request.getUrl().getPath())) {
                        exchangeMethod = request.getMethod();
                    }
                    String html = """
                            <!doctype html><meta name="viewport" content="width=device-width">
                            <div role="dialog" id="overlay" hidden>Test sheet</div>
                            <script>
                              document.addEventListener('keydown', e => {
                                if (e.key === 'Escape') {
                                  document.getElementById('overlay').hidden=true;
                                  document.title='Dismissed';
                                }
                              });
                            </script>
                            """;
                    return new WebResourceResponse("text/html", "utf-8",
                            new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8)));
                }

                @Override public void onPageFinished(WebView web, String url) {
                    super.onPageFinished(web, url);
                    // Titles are listened for here; file fields still go to the shell's own client.
                    WebChromeClient own = web.getWebChromeClient();
                    web.setWebChromeClient(new WebChromeClient() {
                        @Override public boolean onShowFileChooser(
                                WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                            return own != null && own.onShowFileChooser(view, callback, params);
                        }

                        @Override public void onReceivedTitle(WebView ignored, String title) {
                            if ("Dismissed".equals(title)) loaded.add(title);
                            if (title != null && title.startsWith("{")) answers.add(title);
                        }
                    });
                    loaded.add(url);
                }
            };
        }
    }
}
