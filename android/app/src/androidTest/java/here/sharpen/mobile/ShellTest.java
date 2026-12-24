package here.sharpen.mobile;

import static org.junit.Assert.*;

import android.Manifest;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.browser.auth.AuthTabIntent;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import here.sharpen.mobile.OfflineRunner.Shell;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class ShellTest {
    private ActivityScenario<MainActivity> scenario;
    private Shell shell;
    private final Routes routes = new Routes(BuildConfig.PRODUCT);

    private void received(String value) throws InterruptedException {
        assertEquals(value, shell.loaded.poll(15, TimeUnit.SECONDS));
    }

    private void link(String location) {
        scenario.onActivity(activity -> activity.onNewIntent(new Intent(Intent.ACTION_VIEW, Uri.parse(location))));
    }

    @Before public void start() throws Exception {
        scenario = ActivityScenario.launch(MainActivity.class);
        AtomicReference<Shell> active = new AtomicReference<>();
        scenario.onActivity(activity -> active.set((Shell) activity));
        shell = active.get();
        received(routes.home);
    }

    @After public void close() {
        if (scenario != null) scenario.close();
    }

    @SuppressWarnings("deprecation") // The flags overload also works on API 26.
    @Test public void onlyDirectDeclaresThePackageInstallerPermission() throws Exception {
        String[] permissions = shell.getPackageManager().getPackageInfo(
                shell.getPackageName(), PackageManager.GET_PERMISSIONS).requestedPermissions;
        assertEquals("direct".equals(BuildConfig.CHANNEL),
                Arrays.asList(permissions).contains(Manifest.permission.REQUEST_INSTALL_PACKAGES));
    }

    @SuppressWarnings("deprecation") // The flags overload also works on API 26.
    @Test public void onlyStrideWritesExerciseAndExplainsBothPermissionFlows() throws Exception {
        PackageManager packages = shell.getPackageManager();
        String name = shell.getPackageName();
        String[] permissions = packages.getPackageInfo(name, PackageManager.GET_PERMISSIONS).requestedPermissions;
        String[] health = Arrays.stream(permissions)
                .filter(p -> p.startsWith("android.permission.health.")).toArray(String[]::new);
        Intent legacy = new Intent("androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE").setPackage(name);
        Intent current = new Intent("android.intent.action.VIEW_PERMISSION_USAGE").setPackage(name)
                .addCategory("android.intent.category.HEALTH_PERMISSIONS");
        if (routes.product.equals("rally")) {
            assertEquals(0, health.length);
            assertNull(packages.resolveActivity(legacy, PackageManager.MATCH_DEFAULT_ONLY));
            assertNull(packages.resolveActivity(current, PackageManager.MATCH_DEFAULT_ONLY));
            assertThrows(ClassNotFoundException.class, () -> Class.forName("here.sharpen.mobile.WorkoutPrivacyActivity"));
            assertThrows(ClassNotFoundException.class, () -> Class.forName("androidx.health.connect.client.HealthConnectClient"));
            return;
        }
        assertArrayEquals(new String[]{"android.permission.health.WRITE_EXERCISE"}, health);
        assertEquals("here.sharpen.mobile.WorkoutPrivacyActivity",
                packages.resolveActivity(legacy, PackageManager.MATCH_DEFAULT_ONLY).activityInfo.name);
        assertEquals("android.permission.START_VIEW_PERMISSION_USAGE",
                packages.resolveActivity(current, PackageManager.MATCH_DEFAULT_ONLY).activityInfo.permission);
    }

    @Test public void isolatedWebViewAndRecoveryKeepTheRequestedProductPage() throws Exception {
        String destination = Routes.publicUrl(routes.host, routes.root + "?guild=123");
        link(destination);
        received(destination);
        link("https://unrelated.example/");
        scenario.onActivity(activity -> {
            WebView web = activity.findViewById(R.id.web);
            assertEquals(destination, web.getUrl());
            WebSettings settings = web.getSettings();
            assertTrue(settings.getUserAgentString().endsWith(" " + routes.agent(BuildConfig.CHANNEL)));
            assertFalse(settings.getAllowFileAccess());
            assertFalse(settings.getAllowContentAccess());
            assertTrue(settings.getSafeBrowsingEnabled());
            assertEquals(WebSettings.MIXED_CONTENT_NEVER_ALLOW, settings.getMixedContentMode());
            activity.rendererGone(web);
            assertTrue(activity.findViewById(R.id.problem).isShown());
            activity.findViewById(R.id.retry).performClick();
        });
        received(destination);
        scenario.onActivity(activity -> {
            assertEquals(View.VISIBLE, activity.findViewById(R.id.web).getVisibility());
            assertFalse(activity.findViewById(R.id.problem).isShown());
        });
    }

    @Test public void windowResizingMeasuresTheNewPaneBeforeLayingOutTheDocument() {
        scenario.onActivity(activity -> {
            SafeFrame frame = new SafeFrame(activity);
            View child = new View(activity);
            frame.addView(child);
            frame.setHinge(new WindowSpace.Hinge(1038, 1038, true));
            int height = View.MeasureSpec.makeMeasureSpec(2152, View.MeasureSpec.EXACTLY);
            int narrow = View.MeasureSpec.makeMeasureSpec(780, View.MeasureSpec.EXACTLY);
            int open = View.MeasureSpec.makeMeasureSpec(2076, View.MeasureSpec.EXACTLY);
            frame.measure(narrow, height);
            assertEquals(780, child.getMeasuredWidth());
            frame.measure(open, height);
            assertEquals(1038, child.getMeasuredWidth());
            frame.measure(narrow, height);
            assertEquals(780, child.getMeasuredWidth());
            frame.setHinge(null);
            frame.measure(open, height);
            assertEquals(2076, child.getMeasuredWidth());
        });
    }

    @Test public void onlyThePageReachesUnderTheSystemBarsAndTheKeyboardStillShortensIt() {
        scenario.onActivity(activity -> {
            SafeFrame frame = new SafeFrame(activity);
            View page = new View(activity);
            page.setId(R.id.web);
            View cover = new View(activity);
            frame.addView(page);
            frame.addView(cover);
            frame.reachesTop = true;
            for (int keyboard : new int[] {0, 700}) {
                ViewCompat.dispatchApplyWindowInsets(frame, new WindowInsetsCompat.Builder()
                        .setInsets(WindowInsetsCompat.Type.systemBars(), Insets.of(0, 120, 0, 60))
                        .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, keyboard))
                        .build());
                frame.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(2400, View.MeasureSpec.EXACTLY));
                frame.layout(0, 0, 1080, 2400);
                assertEquals(0, page.getTop());
                assertEquals(2400 - keyboard, page.getBottom());
                assertEquals(2400 - Math.max(60, keyboard), cover.getBottom());
                assertEquals(120, cover.getTop());
            }
            // Three buttons: the page reaches under the clock and stops above them.
            ViewCompat.dispatchApplyWindowInsets(frame, new WindowInsetsCompat.Builder()
                    .setInsets(WindowInsetsCompat.Type.systemBars(), Insets.of(0, 120, 0, 144))
                    .setInsets(WindowInsetsCompat.Type.tappableElement(), Insets.of(0, 120, 0, 144))
                    .build());
            frame.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(2400, View.MeasureSpec.EXACTLY));
            frame.layout(0, 0, 1080, 2400);
            assertEquals(0, page.getTop());
            assertEquals(2256, page.getBottom());
            // On its side: under the camera, clear of buttons at the other end.
            ViewCompat.dispatchApplyWindowInsets(frame, new WindowInsetsCompat.Builder()
                    .setInsets(WindowInsetsCompat.Type.displayCutout(), Insets.of(100, 0, 0, 0))
                    .setInsets(WindowInsetsCompat.Type.systemBars(), Insets.of(0, 60, 144, 0))
                    .setInsets(WindowInsetsCompat.Type.tappableElement(), Insets.of(0, 60, 144, 0))
                    .build());
            frame.measure(View.MeasureSpec.makeMeasureSpec(2400, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY));
            frame.layout(0, 0, 2400, 1080);
            assertEquals(0, page.getLeft());
            assertEquals(2256, page.getRight());
            assertEquals(100, cover.getLeft());
            ViewCompat.dispatchApplyWindowInsets(frame, new WindowInsetsCompat.Builder()
                    .setInsets(WindowInsetsCompat.Type.systemBars(), Insets.of(0, 120, 0, 144))
                    .setInsets(WindowInsetsCompat.Type.tappableElement(), Insets.of(0, 120, 0, 144))
                    .build());
            frame.reachesTop = false;
            frame.requestLayout();
            frame.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(2400, View.MeasureSpec.EXACTLY));
            frame.layout(0, 0, 1080, 2400);
            assertEquals(120, page.getTop());
            assertEquals(2340, page.getBottom());
        });
    }

    @Test public void tabletopStaysInPlaceAcrossKeyboardInsets() {
        scenario.onActivity(activity -> {
            SafeFrame frame = new SafeFrame(activity);
            View child = new View(activity);
            child.setId(R.id.web);
            frame.addView(child);
            frame.reachesTop = true;
            Insets[] told = {Insets.NONE};
            ViewCompat.setOnApplyWindowInsetsListener(child, (view, insets) -> {
                told[0] = insets.getInsets(WindowInsetsCompat.Type.systemBars());
                return insets;
            });
            float density = activity.getResources().getDisplayMetrics().density;
            int width = Math.round(880 * density);
            int fold = Math.round(425 * density);
            int top = Math.round(56 * density);
            int nav = Math.round(32 * density);
            frame.setHinge(new WindowSpace.Hinge(fold, fold, false));
            for (int keyboard : new int[] {0, Math.round(330 * density), 0}) {
                WindowInsetsCompat window = new WindowInsetsCompat.Builder()
                        .setInsets(WindowInsetsCompat.Type.systemBars(), Insets.of(0, top, 0, nav))
                        .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, keyboard))
                        .build();
                // The second pass carries what the first one measured.
                for (int pass = 0; pass < 2; pass++) {
                    ViewCompat.dispatchApplyWindowInsets(frame, window);
                    frame.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                            View.MeasureSpec.makeMeasureSpec(2 * fold, View.MeasureSpec.EXACTLY));
                    frame.layout(0, 0, width, 2 * fold);
                }
                assertEquals(0, child.getTop());
                assertEquals(fold, child.getBottom());
                assertEquals(Insets.of(0, top, 0, 0), told[0]);
            }
        });
    }

    @Test public void incomingAppLinksOpenTheirSubpagesOnColdAndWarmLaunch() throws Exception {
        boolean player = routes.product.equals("stride");
        String scope = "?guild=100000000000000002&team=owls";
        String first = Routes.publicUrl(routes.host, routes.root + (player ? "/hone" : "/team/hone")
                + scope + "&section=0&detail=2s");
        String game = (player ? "/games/g1" : "/512ac50d-ab20-451e-b6cb-773256cd4ff7")
                + scope + (player ? "&detail=lineup&line=1" : "&tab=lineup&place=player-p1");
        String second = Routes.publicUrl(routes.host, player ? routes.root + game : game);
        assertEquals(routes.root + game, routes.destination(routes.root + game));
        // MainActivity consumes the initial intent before onStart. ActivityScenario
        // would ignore the later lifecycle events because the intent has changed.
        Instrumentation runner = InstrumentationRegistry.getInstrumentation();
        Intent cold = new Intent(shell, MainActivity.class).setAction(Intent.ACTION_VIEW)
                .setData(Uri.parse(first)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        scenario.close();
        scenario = null;
        shell = (Shell) runner.startActivitySync(cold);
        try {
            received(first);
            runner.runOnMainSync(() -> {
                assertNull(shell.getIntent().getData());
                shell.onNewIntent(new Intent(Intent.ACTION_VIEW, Uri.parse(second)));
            });
            received(second);
            runner.runOnMainSync(() -> shell.getOnBackPressedDispatcher().onBackPressed());
            received(first);
        } finally {
            runner.runOnMainSync(shell::finish);
            runner.waitForIdleSync();
        }
    }

    @Test public void backClosesTheTopLayerBeforeNavigating() throws Exception {
        String destination = Routes.publicUrl(routes.host, routes.root);
        link(destination);
        received(destination);
        scenario.onActivity(activity -> {
            WebView web = activity.findViewById(R.id.web);
            web.evaluateJavascript("document.getElementById('overlay').hidden=false", ignored ->
                    activity.getOnBackPressedDispatcher().onBackPressed());
        });
        received("Dismissed");
        scenario.onActivity(activity -> {
            WebView web = activity.findViewById(R.id.web);
            assertEquals(destination, web.getUrl());
            activity.getOnBackPressedDispatcher().onBackPressed();
        });
        received(routes.home);
    }

    @Test public void onlyOneBrowserReturnCanPostAndItNeverEntersTheIntentHistory() throws Exception {
        String path = routes.root + "?guild=100000000000000002";
        scenario.onActivity(activity -> activity.signIn(Routes.https(
                Routes.publicUrl(Routes.AUTH, "/auth/discord") + "?next=" + Routes.encode(path)),
                Routes.https(Routes.publicUrl(Routes.AUTH, "/"))));
        Map<String, String> start = Routes.query(Routes.https(shell.browsers.poll(15, TimeUnit.SECONDS)));
        assertEquals(path, start.get("next"));
        assertEquals(routes.product, start.get("app"));
        assertEquals(43, start.get("code_challenge").length());
        assertFalse(start.containsKey("code_verifier"));
        String callback = Routes.publicUrl(routes.host, Routes.CALLBACK)
                + "?code=abcdefghijklmnopqrstuvwxyz0123456789_-ABCDE&state=" + start.get("state");
        link(callback + "wrong");
        assertNull(shell.exchangeMethod);
        link(callback);
        received(Routes.publicUrl(Routes.AUTH, Routes.EXCHANGE));
        assertEquals("POST", shell.exchangeMethod);
        scenario.onActivity(activity -> {
            assertNull(activity.getIntent().getData());
            assertNull(new SignInStore(activity).read());
        });
        drainLogin();
        assertTrue(shell.sessionWrites.isEmpty());
        link(routes.home);
        received(routes.home);
        link(callback);
        drainLogin();
        assertEquals(Boolean.TRUE, shell.sessionWrites.poll());
        assertTrue(shell.sessionWrites.isEmpty());
        scenario.onActivity(activity -> {
            WebView web = activity.findViewById(R.id.web);
            assertEquals(routes.home, web.getUrl());
            assertFalse(web.canGoBack());
        });
    }

    @Test public void onlyATapCanLinkFromSettingsAfterInPageNavigation() throws Exception {
        String next = routes.root + (routes.product.equals("stride") ? "/settings?guild=100000000000000002"
                : "/team/settings?guild=100000000000000002&team=Team_1-a");
        String via = "/auth/link/google/abcdefghi1234567890_-abcdefghi1234567890_-a";
        String link = Routes.publicUrl(Routes.AUTH, via) + "?next=" + Routes.encode(next);
        CountDownLatch painted = new CountDownLatch(1);
        scenario.onActivity(activity -> {
            shell.authTab = true;
            WebView web = activity.findViewById(R.id.web);
            web.evaluateJavascript("history.pushState(null, '', '" + next + "');"
                    + "const a = document.createElement('a'); a.href = '" + link + "';"
                    + "a.style.cssText = 'position:fixed;inset:0'; a.textContent = 'Link';"
                    + "document.body.append(a); a.click()", ignored ->
                    web.postVisualStateCallback(0, new WebView.VisualStateCallback() {
                        @Override public void onComplete(long requestId) { painted.countDown(); }
                    }));
        });
        assertEquals(Boolean.FALSE, shell.linkGestures.poll(15, TimeUnit.SECONDS));
        drainLogin();
        assertTrue(painted.await(15, TimeUnit.SECONDS));
        scenario.onActivity(activity -> {
            WebView web = activity.findViewById(R.id.web);
            assertEquals(Routes.publicUrl(routes.host, next), web.getUrl());
            assertTrue(shell.browsers.isEmpty());
            long down = SystemClock.uptimeMillis();
            for (int action : new int[] { MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP }) {
                MotionEvent event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action,
                        web.getWidth() / 2f, web.getHeight() / 2f, 0);
                web.dispatchTouchEvent(event);
                event.recycle();
            }
        });
        assertEquals(Boolean.TRUE, shell.linkGestures.poll(15, TimeUnit.SECONDS));
        Intent tab = shell.tabs.poll(15, TimeUnit.SECONDS);
        assertNotNull(tab);
        assertTrue(tab.getBooleanExtra(CustomTabsIntent.EXTRA_ENABLE_EPHEMERAL_BROWSING, false));
        assertEquals(next, tab.getData().getQueryParameter("next"));
        assertEquals(via, tab.getData().getQueryParameter("via"));
        scenario.onActivity(activity -> activity.authResult(AuthTabIntent.RESULT_CANCELED, null));
        drainLogin();
        assertNull(new SignInStore(shell).read());
    }

    private Intent launchTab() throws Exception {
        return launchTab(routes.root);
    }

    private Intent launchTab(String next) throws Exception {
        scenario.onActivity(activity -> {
            shell.authTab = true;
            activity.signIn(Routes.https(
                    Routes.publicUrl(Routes.AUTH, "/auth/discord") + "?next=" + Routes.encode(next)),
                    Routes.https(Routes.publicUrl(Routes.AUTH, "/")));
        });
        Intent tab = shell.tabs.poll(15, TimeUnit.SECONDS);
        assertNotNull(tab);
        assertEquals(next, tab.getData().getQueryParameter("next"));
        assertEquals("test.browser", tab.getPackage());
        assertTrue(tab.getBooleanExtra(AuthTabIntent.EXTRA_LAUNCH_AUTH_TAB, false));
        assertEquals(routes.host, tab.getStringExtra(AuthTabIntent.EXTRA_HTTPS_REDIRECT_HOST));
        assertEquals(Routes.CALLBACK, tab.getStringExtra(AuthTabIntent.EXTRA_HTTPS_REDIRECT_PATH));
        assertNull(tab.getStringExtra(AuthTabIntent.EXTRA_REDIRECT_SCHEME));
        return tab;
    }

    private void drainLogin() throws InterruptedException {
        CountDownLatch drained = new CountDownLatch(1);
        SignInStore.SERIAL.execute(drained::countDown);
        assertTrue(drained.await(15, TimeUnit.SECONDS));
    }

    @Test public void verifiedAuthTabAndAppLinkCanOnlyRedeemOneSealedProof() throws Exception {
        Intent tab = launchTab();
        SignIn.Pending proof = new SignInStore(shell).read();
        assertNotNull(proof);
        String data = shell.getSharedPreferences("browser-return", Context.MODE_PRIVATE).getAll().toString();
        assertFalse(data.contains(proof.verifier()));
        assertFalse(data.contains(proof.state()));
        assertFalse(tab.getDataString().contains(proof.verifier()));
        assertEquals(SignIn.challenge(proof.verifier()), tab.getData().getQueryParameter("code_challenge"));
        Uri returned = Uri.parse(Routes.publicUrl(routes.host, Routes.CALLBACK)
                + "?code=abcdefghijklmnopqrstuvwxyz0123456789_-ABCDE&state=" + proof.state());
        scenario.onActivity(activity -> activity.authResult(AuthTabIntent.RESULT_OK, returned));
        received(Routes.publicUrl(Routes.AUTH, Routes.EXCHANGE));
        assertEquals("POST", shell.exchangeMethod);
        assertNull(new SignInStore(shell).read());
        shell.exchangeMethod = null;
        link(returned.toString());
        drainLogin();
        assertNull(shell.exchangeMethod);
    }

    @Test public void aClosedOrUnverifiedTabNeverFallsBackOrReusesTheProof() throws Exception {
        launchTab();
        scenario.onActivity(activity -> activity.authResult(AuthTabIntent.RESULT_CANCELED, null));
        drainLogin();
        assertNull(new SignInStore(shell).read());
        assertNull(shell.exchangeMethod);
        launchTab();
        scenario.onActivity(activity -> activity.authResult(AuthTabIntent.RESULT_VERIFICATION_FAILED, null));
        drainLogin();
        assertNull(new SignInStore(shell).read());
        assertNull(shell.exchangeMethod);
        scenario.onActivity(activity -> assertTrue(activity.findViewById(R.id.problem).isShown()));
    }

    @Test public void aCorruptedBrowserProofCannotBeRestored() throws Exception {
        launchTab();
        var prefs = shell.getSharedPreferences("browser-return", Context.MODE_PRIVATE);
        String encrypted = prefs.getString("sealed", null);
        assertNotNull(encrypted);
        String corrupt = (encrypted.startsWith("A") ? "B" : "A") + encrypted.substring(1);
        assertTrue(prefs.edit().putString("sealed", corrupt).commit());
        assertNull(new SignInStore(shell).read());
        assertTrue(prefs.getAll().isEmpty());
    }

    @Test public void inAppSignInPersistsOnceAndClearsTheFormFromBackHistory() throws Exception {
        // The confirmation may redirect before WebView finishes loading that page.
        for (boolean showsConfirmation : new boolean[]{true, false}) {
            String form = Routes.publicUrl(Routes.AUTH, "/signin");
            scenario.onActivity(activity -> activity.<WebView>findViewById(R.id.web).loadUrl(form));
            received(form);
            if (showsConfirmation) {
                String onward = Routes.publicUrl(Routes.AUTH, "/auth/continue");
                scenario.onActivity(activity -> activity.<WebView>findViewById(R.id.web).loadUrl(onward));
                received(onward);
            }
            drainLogin();
            assertTrue(shell.sessionWrites.isEmpty());

            scenario.onActivity(activity -> activity.<WebView>findViewById(R.id.web).loadUrl(routes.home));
            received(routes.home);
            drainLogin();
            assertEquals(Boolean.TRUE, shell.sessionWrites.poll());
            scenario.onActivity(activity -> {
                WebView web = activity.findViewById(R.id.web);
                assertFalse(web.canGoBack());
                web.reload();
            });
            received(routes.home);
            drainLogin();
            assertTrue(shell.sessionWrites.isEmpty());
        }
    }

    @Test public void accountFormRequiresTheServerReturnBeforeRetiringBrowserState() throws Exception {
        String form = Routes.publicUrl(Routes.AUTH, "/auth/logout");
        String home = Routes.publicUrl(Routes.AUTH, "/");
        scenario.onActivity(activity -> {
            WebView web = activity.findViewById(R.id.web);
            activity.verifiedSession();
            activity.started(form);
            activity.loaded(web, form);
            assertFalse(activity.switchingAccount());
            activity.started(form);
            activity.loaded(web, home);
            assertTrue(activity.switchingAccount());
        });
        drainLogin();
        assertEquals(Boolean.TRUE, shell.sessionWrites.poll());
        assertTrue(shell.sessionWrites.isEmpty());
        assertNull(new SignInStore(shell).read());
    }

    @Test public void switchingAccountsRequestsAnIsolatedTabUntilTheServerVerifiesAccess() throws Exception {
        scenario.onActivity(MainActivity::signedOut);
        String next = routes.root + "?guild=100000000000000002";
        Intent tab = launchTab(next);
        assertTrue(tab.getBooleanExtra(CustomTabsIntent.EXTRA_ENABLE_EPHEMERAL_BROWSING, false));
        String state = tab.getData().getQueryParameter("state");
        scenario.recreate();
        scenario.onActivity(activity -> shell = (Shell) activity);
        received(Routes.publicUrl(routes.host, next));
        assertTrue(shell.switchingAccount());
        Uri redirect = Uri.parse(Routes.publicUrl(routes.host, Routes.CALLBACK)
                + "?code=abcdefghijklmnopqrstuvwxyz0123456789_-ABCDE&state=" + state);
        scenario.onActivity(activity -> activity.authResult(AuthTabIntent.RESULT_OK, redirect));
        received(Routes.publicUrl(Routes.AUTH, Routes.EXCHANGE));
        assertEquals("POST", shell.exchangeMethod);
        link(routes.home);
        received(routes.home);
        assertTrue(shell.switchingAccount());
        scenario.onActivity(MainActivity::verifiedSession);
        assertFalse(shell.switchingAccount());
        assertNull(new SignInStore(shell).read());
    }
}
