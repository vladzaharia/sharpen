package here.sharpen.mobile;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;

import android.webkit.CookieManager;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.webkit.WebViewFeature;
import here.sharpen.mobile.OfflineRunner.Shell;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Stores what an offline page stores, sends the clear the page sends, and looks again. */
@RunWith(AndroidJUnit4.class)
public class SiteDataTest {
    private static final String HELPERS = """
            const store = async () => {
              await new Promise((done, failed) => {
                const open = indexedDB.open('probe');
                open.onupgradeneeded = () => open.result.createObjectStore('s');
                open.onsuccess = () => { open.result.close(); done(); };
                open.onerror = failed;
              });
              await (await caches.open('probe')).put('/probe', new Response('x'));
              localStorage.setItem('probe', 'x');
            };
            const found = async () => ({
              database: (await indexedDB.databases()).some(db => db.name === 'probe'),
              cache: await caches.has('probe'),
              local: localStorage.getItem('probe') !== null,
              worker: !!await navigator.serviceWorker.getRegistration('/'),
            });
            """;

    private final Routes routes = new Routes(BuildConfig.PRODUCT);
    private ActivityScenario<MainActivity> scenario;
    private Shell shell;

    @Before public void start() throws Exception {
        scenario = ActivityScenario.launch(MainActivity.class);
        AtomicReference<Shell> active = new AtomicReference<>();
        scenario.onActivity(activity -> active.set((Shell) activity));
        shell = active.get();
        assertEquals(routes.home, shell.loaded.poll(15, TimeUnit.SECONDS));
        scenario.onActivity(activity -> ServiceWorkerController.getInstance().setServiceWorkerClient(
                new ServiceWorkerClient() {
                    @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                        return new WebResourceResponse("text/javascript", "utf-8",
                                new ByteArrayInputStream("self.onfetch = () => {};".getBytes(StandardCharsets.UTF_8)));
                    }
                }));
    }

    @After public void close() {
        if (scenario != null) scenario.close();
    }

    private JSONObject page(String body) throws Exception {
        String script = "(async () => {" + HELPERS + body + "})()"
                + ".then(r => document.title = JSON.stringify(r))"
                + ".catch(e => document.title = JSON.stringify({failed: String(e)}))";
        scenario.onActivity(activity -> {
            WebView web = activity.findViewById(R.id.web);
            web.evaluateJavascript(script, null);
        });
        String json = shell.answers.poll(20, TimeUnit.SECONDS);
        assertNotNull(json);
        JSONObject result = new JSONObject(json);
        assertFalse(json, result.has("failed"));
        return result;
    }

    @Test public void theReplyComesAfterTheSiteDataIsGoneAndCookiesStay() throws Exception {
        assumeTrue(WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA));
        String product = Routes.publicUrl(routes.host, "/");
        String auth = Routes.publicUrl(Routes.AUTH, "/");
        String site = routes.host.substring(routes.host.indexOf('.'));
        CookieManager cookies = CookieManager.getInstance();
        cookies.setCookie(product, "__Host-probe=host; Path=/; Secure; HttpOnly");
        cookies.setCookie(auth, "shared=domain; Domain=" + site + "; Path=/; Secure");
        JSONObject before = page("await store();"
                + "await navigator.serviceWorker.register('/sw.js');"
                + "await navigator.serviceWorker.ready; return found();");
        for (String kind : new String[] {"database", "cache", "local", "worker"}) assertTrue(kind, before.getBoolean(kind));

        JSONObject after = page("""
                const reply = new Promise(done => window.sharpenDevice.onmessage = e => done(JSON.parse(e.data)));
                window.sharpenDevice.postMessage(JSON.stringify(
                  {v: 1, id: 'clear-1', action: 'clear', otherPerson: true}));
                const ok = (await reply).ok;
                const gone = await found();
                await store();
                await new Promise(done => setTimeout(done, 1500));
                return {ok, gone, kept: await found()};
                """);
        assertTrue(after.getBoolean("ok"));
        for (String kind : new String[] {"database", "cache", "local", "worker"}) {
            assertFalse(kind, after.getJSONObject("gone").getBoolean(kind));
        }
        for (String kind : new String[] {"database", "cache", "local"}) {
            assertTrue(kind, after.getJSONObject("kept").getBoolean(kind));
        }
        assertFalse(SiteData.owed(shell));
        assertTrue(cookies.getCookie(product).contains("__Host-probe=host"));
        assertTrue(cookies.getCookie(product).contains("shared=domain"));
        assertTrue(cookies.getCookie(auth).contains("shared=domain"));
        // A cookie of one host is still not sent to another.
        assertFalse(cookies.getCookie(auth).contains("__Host-probe"));
    }
}
