package here.sharpen.mobile;

import static org.junit.Assert.*;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.CookieManager;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import here.sharpen.mobile.OfflineRunner.Shell;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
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
              localStorage.setItem('sharpen-skates:v1:["42","7"]', 'log');
              localStorage.setItem('probe', 'setting');
            };
            const found = async () => ({
              database: (await indexedDB.databases()).some(db => db.name === 'probe'),
              cache: await caches.has('probe'),
              log: localStorage.getItem('sharpen-skates:v1:["42","7"]') === 'log',
              setting: localStorage.getItem('probe') === 'setting',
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
        Shell.owedClear = null;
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

    private static final String CLEAR = """
            const reply = new Promise(done => window.sharpenDevice.onmessage = e => done(JSON.parse(e.data)));
            window.sharpenDevice.postMessage(JSON.stringify(
              {v: 1, id: 'clear-1', action: 'clear', otherPerson: true}));
            const ok = (await reply).ok;
            """;

    @Test public void theReplyComesAfterWhatOfflineModeStoredIsGoneAndTheRestStays() throws Exception {
        String product = Routes.publicUrl(routes.host, "/");
        CookieManager cookies = CookieManager.getInstance();
        cookies.setCookie(product, "__Host-probe=host; Path=/; Secure; HttpOnly");
        SharedPreferences choices = shell.getSharedPreferences("calendar", Context.MODE_PRIVATE);
        String choice = "details:" + "e".repeat(32);
        choices.edit().putBoolean(choice, true).commit();
        // An earlier sign-out leaves this set.
        shell.getSharedPreferences("browser-mode", Context.MODE_PRIVATE).edit().remove("switch").commit();
        AtomicReference<WebView> shown = new AtomicReference<>();
        scenario.onActivity(activity -> shown.set(activity.findViewById(R.id.web)));
        JSONObject before = page("await store();"
                + "await navigator.serviceWorker.register('/sw.js');"
                + "await navigator.serviceWorker.ready; return found();");
        for (String kind : new String[] {"database", "cache", "log", "setting", "worker"}) {
            assertTrue(kind, before.getBoolean(kind));
        }

        JSONObject after = page(CLEAR + """
                const left = await found();
                await store();
                await new Promise(done => setTimeout(done, 1500));
                return {ok, left, kept: await found()};
                """);
        assertTrue(after.getBoolean("ok"));
        for (String kind : new String[] {"database", "cache", "worker"}) {
            assertFalse(kind, after.getJSONObject("left").getBoolean(kind));
        }
        for (String kind : new String[] {"log", "setting"}) {
            assertTrue(kind, after.getJSONObject("left").getBoolean(kind));
        }
        for (String kind : new String[] {"database", "cache", "log"}) {
            assertTrue(kind, after.getJSONObject("kept").getBoolean(kind));
        }
        assertFalse(SiteData.owed(shell));
        assertTrue(cookies.getCookie(product).contains("__Host-probe=host"));
        // Another person's clear is no sign-out: the same page stays, and so do the choices.
        scenario.onActivity(activity -> {
            WebView web = activity.findViewById(R.id.web);
            assertSame(shown.get(), web);
            assertEquals(routes.home, web.getUrl());
        });
        assertFalse(shell.switchingAccount());
        assertTrue(choices.getBoolean(choice, false));
        choices.edit().remove(choice).commit();
    }

    @Test public void aDatabaseThePageWillNotCloseLeavesTheClearOwed() throws Exception {
        page("window.held = await new Promise(done => {"
                + "const open = indexedDB.open('held'); open.onsuccess = () => done(open.result); });"
                + "return {};");
        JSONObject refused = page(CLEAR + "return {ok};");
        assertFalse(refused.getBoolean("ok"));
        assertTrue(SiteData.owed(shell));
        page("window.held.close(); return {};");
        SiteData.clear(shell).get(15, TimeUnit.SECONDS);
        assertFalse(SiteData.owed(shell));
    }

    @Test public void anOwedClearThatNeverReportsStillLetsTheAppStart() throws Exception {
        scenario.close();
        shell.getSharedPreferences("site-data", Context.MODE_PRIVATE).edit().putBoolean("owed", true).commit();
        Shell.owedClear = "new Promise(() => {})";
        scenario = ActivityScenario.launch(MainActivity.class);
        AtomicReference<Shell> next = new AtomicReference<>();
        scenario.onActivity(activity -> next.set((Shell) activity));
        assertEquals(routes.home, next.get().loaded.poll(15, TimeUnit.SECONDS));
        assertTrue(SiteData.owed(next.get()));
        Shell.owedClear = null;
        SiteData.clear(next.get()).get(15, TimeUnit.SECONDS);
    }

    @Test public void anOwedClearEndsWithTheNextVerifiedSession() throws Exception {
        CompletableFuture<Void> failed = SiteData.clear(shell, "not a script (");
        assertThrows(ExecutionException.class, () -> failed.get(15, TimeUnit.SECONDS));
        scenario.onActivity(MainActivity::verifiedSession);
        page("await store(); return {};");
        scenario.close();
        scenario = ActivityScenario.launch(MainActivity.class);
        AtomicReference<Shell> next = new AtomicReference<>();
        scenario.onActivity(activity -> next.set((Shell) activity));
        shell = next.get();
        assertEquals(routes.home, shell.loaded.poll(15, TimeUnit.SECONDS));
        assertTrue(page("return found();").getBoolean("database"));
    }

    /** Rally with Teams off syncs no plan: this is how its owed clear ends. */
    @Test public void anOwedClearEndsWhenThePageSaysWhoIsConfirmed() throws Exception {
        CompletableFuture<Void> failed = SiteData.clear(shell, "not a script (");
        assertThrows(ExecutionException.class, () -> failed.get(15, TimeUnit.SECONDS));
        assertTrue(page("""
                const reply = new Promise(done => window.sharpenDevice.onmessage = e => done(JSON.parse(e.data)));
                window.sharpenDevice.postMessage(JSON.stringify({v: 1, id: 'confirmed-1', action: 'confirmed'}));
                return {ok: (await reply).ok};
                """).getBoolean("ok"));
        assertFalse(SiteData.owed(shell));
    }

    @Test public void aScriptThatDoesNotRunLeavesTheClearOwed() throws Exception {
        CompletableFuture<Void> clear = SiteData.clear(shell, "not a script (");
        assertThrows(ExecutionException.class, () -> clear.get(15, TimeUnit.SECONDS));
        assertTrue(SiteData.owed(shell));
        SiteData.clear(shell).get(15, TimeUnit.SECONDS);
    }
}
