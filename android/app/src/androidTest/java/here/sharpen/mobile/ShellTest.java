package here.sharpen.mobile;

import static org.junit.Assert.*;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.view.View;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import here.sharpen.mobile.OfflineRunner.Shell;
import java.util.Arrays;
import java.util.Map;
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

    @Test public void tabletopStaysInPlaceAcrossKeyboardInsets() {
        scenario.onActivity(activity -> {
            SafeFrame frame = new SafeFrame(activity);
            View child = new View(activity);
            frame.addView(child);
            float density = activity.getResources().getDisplayMetrics().density;
            int width = Math.round(880 * density);
            int fold = Math.round(425 * density);
            int top = Math.round(56 * density);
            int nav = Math.round(32 * density);
            frame.setHinge(new WindowSpace.Hinge(fold, fold, false));
            for (int keyboard : new int[] {0, Math.round(330 * density), 0}) {
                ViewCompat.dispatchApplyWindowInsets(frame, new WindowInsetsCompat.Builder()
                        .setInsets(WindowInsetsCompat.Type.systemBars(), Insets.of(0, top, 0, nav))
                        .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, keyboard))
                        .build());
                frame.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(2 * fold, View.MeasureSpec.EXACTLY));
                frame.layout(0, 0, width, 2 * fold);
                assertEquals(top, child.getTop());
                assertEquals(fold, child.getBottom());
            }
        });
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
        String path = routes.root + "?guild=123";
        scenario.onActivity(activity -> activity.signIn(Routes.https(
                Routes.publicUrl(Routes.AUTH, "/auth/discord") + "?next=" + Routes.encode(path))));
        Map<String, String> start = Routes.query(Routes.https(shell.browserUrl));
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
        link(routes.home);
        received(routes.home);
        link(callback);
        scenario.onActivity(activity -> {
            WebView web = activity.findViewById(R.id.web);
            assertEquals(routes.home, web.getUrl());
            assertFalse(web.canGoBack());
        });
    }
}
