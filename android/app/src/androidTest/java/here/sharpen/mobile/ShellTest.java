package here.sharpen.mobile;

import static org.junit.Assert.*;

import android.Manifest;
import android.app.Activity;
import android.app.Instrumentation;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.view.MotionEvent;
import android.view.View;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.browser.auth.AuthTabIntent;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.test.filters.SdkSuppress;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import here.sharpen.mobile.OfflineRunner.Shell;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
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
        // A phone that is signed in already, so that the launch itself writes nothing.
        InstrumentationRegistry.getInstrumentation().getTargetContext()
                .getSharedPreferences("browser-mode", Context.MODE_PRIVATE).edit().putBoolean("session", true).commit();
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
        CountDownLatch drawn = new CountDownLatch(1);
        scenario.onActivity(activity -> ((WebView) activity.findViewById(R.id.web)).postVisualStateCallback(1,
                new WebView.VisualStateCallback() {
                    @Override public void onComplete(long request) {
                        drawn.countDown();
                    }
                }));
        assertTrue(drawn.await(15, TimeUnit.SECONDS));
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
            assertEquals(2256, page.getBottom());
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

    @Test public void onlyAFinishedPageWithoutTheSessionSignsOut() throws Exception {
        String home = Routes.publicUrl(Routes.AUTH, "/");
        scenario.onActivity(activity -> {
            WebView web = activity.findViewById(R.id.web);
            activity.loaded(web, home);
            assertFalse(activity.switchingAccount());
            shell.signedIn = false;
            activity.loaded(web, home);
            assertTrue(activity.switchingAccount());
            // Signing in again is no sign-out.
            activity.verifiedSession();
            shell.signedIn = true;
            activity.loaded(web, home);
            assertFalse(activity.switchingAccount());
            // A page that failed to load decides nothing.
            shell.signedIn = false;
            activity.problem(R.string.cant_open, routes.home);
            activity.loaded(web, routes.home);
            assertFalse(activity.switchingAccount());
        });
        drainLogin();
        // One write for the sign-out and one for the sign-in after it.
        assertEquals(Boolean.TRUE, shell.sessionWrites.poll());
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

    /** Stands in for the phone's chooser and answers at once with what a test picked. */
    private static final class Chooser extends Instrumentation.ActivityMonitor {
        final List<Intent> asked = new ArrayList<>();
        volatile Intent picked;

        @Override public Instrumentation.ActivityResult onStartActivity(Intent intent) {
            if (!Intent.ACTION_GET_CONTENT.equals(intent.getAction())) return null;
            asked.add(intent);
            return new Instrumentation.ActivityResult(
                    picked == null ? Activity.RESULT_CANCELED : Activity.RESULT_OK, picked);
        }
    }

    private Uri saved(String name, String type, String text) throws IOException {
        ContentResolver resolver = shell.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, type);
        Uri file = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        assertNotNull(file);
        try (OutputStream out = resolver.openOutputStream(file)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
        return file;
    }

    private static Intent picked(Uri... files) {
        if (files.length == 1) return new Intent().setData(files[0]);
        ClipData several = ClipData.newRawUri(null, files[0]);
        for (int i = 1; i < files.length; i++) several.addItem(new ClipData.Item(files[i]));
        Intent result = new Intent();
        result.setClipData(several);
        return result;
    }

    /** A file field over the whole page that reports, as its title, what reached it. */
    private void field(String attributes) throws InterruptedException {
        CountDownLatch painted = new CountDownLatch(1);
        scenario.onActivity(activity -> {
            WebView web = activity.findViewById(R.id.web);
            // A block of its own, so that a second field can declare the same names.
            web.evaluateJavascript("{ document.body.innerHTML = '<input type=file " + attributes
                    + " style=\"position:fixed;inset:0;width:100%;height:100%\">';"
                    + "const f = document.querySelector('input'); let n = 0;"
                    + "const tell = o => document.title = JSON.stringify({n: ++n, ...o});"
                    + "f.addEventListener('cancel', () => tell({cancel: true}));"
                    + "f.addEventListener('change', async () => tell({files:"
                    + " await Promise.all([...f.files].map(async x => x.name + '=' + await x.text()))})) }",
                    ignored -> web.postVisualStateCallback(0, new WebView.VisualStateCallback() {
                        @Override public void onComplete(long requestId) { painted.countDown(); }
                    }));
        });
        assertTrue(painted.await(15, TimeUnit.SECONDS));
    }

    private void press() {
        scenario.onActivity(activity -> {
            WebView web = activity.findViewById(R.id.web);
            long down = SystemClock.uptimeMillis();
            for (int action : new int[] { MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP }) {
                MotionEvent event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action,
                        web.getWidth() / 2f, web.getHeight() / 2f, 0);
                web.dispatchTouchEvent(event);
                event.recycle();
            }
        });
    }

    private String told() throws InterruptedException {
        return shell.answers.poll(15, TimeUnit.SECONDS);
    }

    @SdkSuppress(minSdkVersion = 29)
    @Test public void aFileFieldOpensTheChooserAndGetsOneSeveralOrNothing() throws Exception {
        Instrumentation runner = InstrumentationRegistry.getInstrumentation();
        Chooser chooser = new Chooser();
        runner.addMonitor(chooser);
        Uri list = saved("roster.csv", "text/csv", "a,b");
        Uri film = saved("clip.mp4", "video/mp4", "film");
        try {
            field("accept=\".csv\"");
            press();
            assertEquals("{\"n\":1,\"cancel\":true}", told());
            Intent csv = chooser.asked.get(0);
            assertEquals("*/*", csv.getType());
            assertTrue(Arrays.asList(csv.getStringArrayExtra(Intent.EXTRA_MIME_TYPES)).contains("text/csv"));
            assertFalse(csv.getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, false));

            chooser.picked = picked(list);
            press();
            assertTrue(told().matches("\\{\"n\":2,\"files\":\\[\"roster[^\"]*\\.csv=a,b\"\\]\\}"));

            field("multiple accept=\".mp4,.mov\"");
            chooser.picked = picked(film, list);
            press();
            String both = told();
            assertTrue(both, both.contains("=film\"") && both.contains("=a,b\""));
            Intent films = chooser.asked.get(2);
            assertArrayEquals(new String[]{"video/mp4", "video/quicktime"},
                    films.getStringArrayExtra(Intent.EXTRA_MIME_TYPES));
            assertTrue(films.getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, false));

            // Another app answers the chooser: it may not hand the page one of this app's own files.
            field("accept=\"image/*\"");
            chooser.picked = picked(Uri.parse("file:///data/data/" + shell.getPackageName() + "/x"));
            press();
            assertEquals("{\"n\":1,\"cancel\":true}", told());
            assertEquals("image/*", chooser.asked.get(3).getType());
        } finally {
            runner.removeMonitor(chooser);
            shell.getContentResolver().delete(list, null, null);
            shell.getContentResolver().delete(film, null, null);
        }
    }

    private static final class Fields extends WebChromeClient.FileChooserParams {
        @Override public int getMode() { return MODE_OPEN; }
        @Override public String[] getAcceptTypes() { return new String[0]; }
        @Override public boolean isCaptureEnabled() { return false; }
        @Override public CharSequence getTitle() { return null; }
        @Override public String getFilenameHint() { return null; }
        @Override public Intent createIntent() {
            return new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
        }
    }

    @Test public void oneRefusedAddressRefusesTheWholeChoice() {
        Instrumentation runner = InstrumentationRegistry.getInstrumentation();
        Chooser chooser = new Chooser();
        runner.addMonitor(chooser);
        Uri fine = Uri.parse("content://media/external/downloads/1");
        Uri file = Uri.parse("file:///data/data/" + shell.getPackageName() + "/x");
        Uri own = Uri.parse("content://" + shell.getPackageName() + ".androidx-startup/x");
        try {
            for (Intent choice : new Intent[] {picked(file), picked(own), picked(fine, file), picked(own, fine)}) {
                List<Uri[]> answered = new ArrayList<>();
                chooser.picked = choice;
                scenario.onActivity(activity -> {
                    WebView web = activity.findViewById(R.id.web);
                    assertTrue(web.getWebChromeClient().onShowFileChooser(web, answered::add, new Fields()));
                });
                runner.waitForIdleSync();
                assertEquals(1, answered.size());
                assertNull(answered.get(0));
            }
        } finally {
            runner.removeMonitor(chooser);
        }
    }

    @Test public void aPageThatMovedOnWhileChoosingGetsNothing() {
        Instrumentation runner = InstrumentationRegistry.getInstrumentation();
        Chooser chooser = new Chooser();
        chooser.picked = picked(Uri.parse("content://media/external/downloads/1"));
        runner.addMonitor(chooser);
        List<Uri[]> stayed = new ArrayList<>();
        List<Uri[]> moved = new ArrayList<>();
        AtomicReference<String> url = new AtomicReference<>(routes.home);
        AtomicReference<WebView> view = new AtomicReference<>();
        AtomicReference<WebChromeClient> client = new AtomicReference<>();
        try {
            scenario.onActivity(activity -> {
                view.set(new WebView(activity) {
                    @Override public String getUrl() { return url.get(); }
                });
                client.set(activity.<WebView>findViewById(R.id.web).getWebChromeClient());
                assertTrue(client.get().onShowFileChooser(view.get(), stayed::add, new Fields()));
            });
            runner.waitForIdleSync();
            assertEquals(1, stayed.size());
            assertEquals(1, stayed.get(0).length);
            runner.runOnMainSync(() -> {
                assertTrue(client.get().onShowFileChooser(view.get(), moved::add, new Fields()));
                url.set("https://unrelated.example/");
            });
            runner.waitForIdleSync();
            assertEquals(1, moved.size());
            assertNull(moved.get(0));
        } finally {
            runner.removeMonitor(chooser);
            runner.runOnMainSync(() -> view.get().destroy());
        }
    }

    @Test public void theChooserAnswersOnceAndOnlyTheProductsOwnPages() throws Exception {
        Instrumentation runner = InstrumentationRegistry.getInstrumentation();
        Chooser chooser = new Chooser();
        chooser.picked = picked(Uri.parse("content://media/external/downloads/1"));
        runner.addMonitor(chooser);
        List<Uri[]> first = new ArrayList<>();
        List<Uri[]> second = new ArrayList<>();
        try {
            scenario.onActivity(activity -> {
                WebView web = activity.findViewById(R.id.web);
                WebChromeClient client = web.getWebChromeClient();
                assertTrue(client.onShowFileChooser(web, first::add, new Fields()));
                assertTrue(client.onShowFileChooser(web, second::add, new Fields()));
                assertEquals(1, second.size());
                assertNull(second.get(0));
                assertTrue(first.isEmpty());
                // The view goes while the chooser is open. Its late result answers nobody.
                activity.rendererGone(web);
                assertEquals(1, first.size());
                assertNull(first.get(0));
                activity.findViewById(R.id.retry).performClick();
            });
            received(routes.home);
            runner.waitForIdleSync();
            assertEquals(1, first.size());
            assertEquals(1, chooser.asked.size());

            // A view made again opens the chooser again.
            field("");
            chooser.picked = null;
            press();
            assertEquals("{\"n\":1,\"cancel\":true}", told());
            assertEquals(2, chooser.asked.size());

            String foreign = "https://unrelated.example/";
            scenario.onActivity(activity -> activity.<WebView>findViewById(R.id.web)
                    .loadDataWithBaseURL(foreign, "<!doctype html>", "text/html", "utf-8", foreign));
            received(foreign);
            field("");
            press();
            assertEquals("{\"n\":1,\"cancel\":true}", told());
            assertEquals(2, chooser.asked.size());
        } finally {
            runner.removeMonitor(chooser);
        }
    }
}
