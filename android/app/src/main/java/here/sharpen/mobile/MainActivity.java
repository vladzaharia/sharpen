package here.sharpen.mobile;

import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebBackForwardList;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import androidx.activity.ComponentActivity;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.SystemBarStyle;
import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsIntent;
import java.net.URI;
import java.nio.charset.StandardCharsets;

/** Each product owns one browsing history and its own private cookie and web storage. */
public class MainActivity extends ComponentActivity {
    // Only query the top document about visible overlays. The app handles Escape, including
    // unsaved changes, busy forms and nested layers. No script reads or writes field values.
    private static final String DISMISS_OVERLAY = """
            (() => {
              const layers = document.querySelectorAll(
                'dialog[open],[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[role=tree]'
              );
              if (!Array.from(layers).some(node =>
                    node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden')) return false;
              (document.activeElement || document).dispatchEvent(new KeyboardEvent('keydown',
                { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, composed: true }));
              return true;
            })()
            """;
    final Routes routes = new Routes(BuildConfig.PRODUCT);
    private final OnBackPressedCallback back = new OnBackPressedCallback(false) {
        @Override public void handleOnBackPressed() {
            if (recovery.getVisibility() == View.VISIBLE) {
                open(routes.home);
                return;
            }
            WebView current = web;
            if (current == null || !current.isShown() || !routes.app(Routes.https(current.getUrl()))) {
                navigateBack();
                return;
            }
            String page = current.getUrl();
            current.evaluateJavascript(DISMISS_OVERLAY, dismissed -> {
                if (current != web || !current.isShown() || !page.equals(current.getUrl())) return;
                if (!"true".equals(dismissed)) navigateBack();
            });
        }

        private void navigateBack() {
            int steps = previousPage();
            if (steps > 0) web.goBackOrForward(-steps);
            else {
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        }
    };
    private SignIn auth;
    SafeFrame frame;
    private WebView web;
    private ProgressBar progress;
    private View recovery;
    private OfflineGame offline;
    private DeviceBridge device;
    private Updates updates;
    private String destination = routes.home;
    private boolean signingIn;
    private final Runnable timeout = () -> {
        if (web != null) web.stopLoading();
        problem(R.string.cant_open);
    };

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        SystemBarStyle dark = SystemBarStyle.dark(Color.TRANSPARENT);
        EdgeToEdge.enable(this, dark, dark);
        frame = new SafeFrame(this);
        setContentView(frame);
        progress = new ProgressBar(this);
        progress.setContentDescription(getString(R.string.loading, getString(R.string.app_name)));
        frame.addView(progress, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        recovery = getLayoutInflater().inflate(R.layout.recovery, frame, false);
        recovery.setVisibility(View.GONE);
        recovery.findViewById(R.id.retry).setOnClickListener(v -> open(destination));
        recovery.findViewById(R.id.home).setOnClickListener(v -> open(routes.home));
        frame.addView(recovery);
        device = new DeviceBridge(this);
        offline = new OfflineGame(this, recovery);
        auth = new SignIn(routes, new SignInStore(this));
        updates = attachUpdates();
        getOnBackPressedDispatcher().addCallback(this, back);
        if (state != null && routes.app(Routes.https(state.getString("destination")))) {
            destination = state.getString("destination");
        }
        if (!receive(getIntent())) open(destination);
    }

    Updates attachUpdates() {
        return Distribution.attach(this);
    }

    WebClient client() {
        return new WebClient(this);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void createWebView() {
        web = new WebView(this);
        web.setId(R.id.web);
        web.setBackgroundColor(getColor(R.color.canvas));
        web.setSaveEnabled(false);
        WebSettings settings = web.getSettings();
        // Only the product's main frame can request a validated device action.
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSafeBrowsingEnabled(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setUserAgentString(settings.getUserAgentString() + " " + routes.agent(BuildConfig.CHANNEL));
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(client());
        device.bind(web);
        frame.addView(web, 0, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        receive(intent);
    }

    private boolean receive(Intent intent) {
        // Do not retain the callback or replay an old initial link on recreation.
        if (getIntent().getData() != null) setIntent(new Intent(this, MainActivity.class));
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())
                || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false;
        URI uri = Routes.https(intent.getDataString());
        if (routes.app(uri)) {
            open(uri.toString());
            return true;
        }
        if (!Routes.is(uri, routes.host, Routes.CALLBACK)) return false;
        SignIn.Return result = auth.finish(uri, System.currentTimeMillis());
        switch (result.result()) {
            case ACCEPTED -> {
                prepare();
                signingIn = true;
                web.postUrl(Routes.publicUrl(Routes.AUTH, Routes.EXCHANGE),
                        result.form().getBytes(StandardCharsets.UTF_8));
            }
            case FAILED -> problem(R.string.sign_in_failed);
            case CANCELLED, IGNORED -> { return false; }
        }
        return true;
    }

    /** Called only on the Auth page's sign-in link, never for subframes or network requests. */
    void signIn(URI link) {
        String start = auth.start(link, System.currentTimeMillis());
        if (start == null) {
            problem(R.string.sign_in_failed);
        } else if (!browse(start)) {
            auth.cancel();
            problem(R.string.browser_needed);
        }
    }

    boolean browse(String start) {
        try {
            String browser = CustomTabsClient.getPackageName(this, null);
            CustomTabsIntent tab = new CustomTabsIntent.Builder().build();
            if (browser != null) tab.intent.setPackage(browser);
            tab.launchUrl(this, Uri.parse(start));
            return true;
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            return false;
        }
    }

    void external(String link) {
        if (!routes.external(link)) return;
        Uri uri = Uri.parse(link);
        String action = switch (uri.getScheme()) {
            case "tel" -> Intent.ACTION_DIAL;
            case "sms", "mailto" -> Intent.ACTION_SENDTO;
            default -> Intent.ACTION_VIEW;
        };
        try {
            startActivity(new Intent(action, uri).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            Toast.makeText(this, R.string.no_handler, Toast.LENGTH_SHORT).show();
        }
    }

    boolean requestUpdate(URI link) {
        return updates != null && updates.request(link);
    }

    private void open(String page) {
        if (!routes.app(Routes.https(page))) return;
        destination = page;
        prepare();
        web.loadUrl(page);
    }

    private void prepare() {
        if (web == null) createWebView();
        offline.hide();
        recovery.setVisibility(View.GONE);
        progress.setVisibility(View.VISIBLE);
        web.setVisibility(View.INVISIBLE);
        frame.removeCallbacks(timeout);
        frame.postDelayed(timeout, 30000);
    }

    void started(String url) {
        device.started(url);
    }

    void visited(String url) {
        if (routes.app(Routes.https(url))) destination = url;
        back.setEnabled(routes.app(Routes.https(url)) || previousPage() > 0);
    }

    void loaded(WebView current, String url) {
        if (web != current || recovery.getVisibility() == View.VISIBLE || !routes.page(Routes.https(url))) return;
        boolean inApp = routes.app(Routes.https(url));
        if (signingIn && inApp) {
            signingIn = false;
            web.clearHistory();
        }
        visited(url);
        frame.removeCallbacks(timeout);
        progress.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
    }

    void problem(int message) {
        frame.removeCallbacks(timeout);
        progress.setVisibility(View.GONE);
        if (web != null) web.setVisibility(View.INVISIBLE);
        TextView reason = recovery.findViewById(R.id.problem);
        reason.setText(getString(message, getString(R.string.app_name)));
        boolean home = !routes.home.equals(destination);
        recovery.findViewById(R.id.home).setVisibility(home ? View.VISIBLE : View.GONE);
        recovery.setVisibility(View.VISIBLE);
        if (message == R.string.cant_open) offline.load();
        else offline.hide();
        back.setEnabled(home);
    }

    void rendererGone(WebView view) {
        if (web != view) return;
        discardWebView();
        problem(R.string.cant_open);
    }

    private void discardWebView() {
        if (web == null) return;
        device.retire();
        frame.removeView(web);
        web.destroy();
        web = null;
    }

    /** Skip browser exchange redirects and never navigate Back to a POST. */
    private int previousPage() {
        if (web == null || !web.canGoBack()) return 0;
        WebBackForwardList list = web.copyBackForwardList();
        for (int index = list.getCurrentIndex() - 1; index >= 0; index--) {
            if (routes.app(Routes.https(list.getItemAtIndex(index).getUrl()))) {
                return list.getCurrentIndex() - index;
            }
        }
        return 0;
    }

    @Override public void onConfigurationChanged(Configuration next) {
        super.onConfigurationChanged(next);
        // Keep the actual document, form state, JS history and focus through a fold or resize.
        frame.requestApplyInsets();
        if (web != null) {
            web.requestLayout();
            web.invalidate();
        }
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        // Keep only the last product destination. Browser credentials and POSTs are never serialized.
        state.putString("destination", destination);
    }

    @Override protected void onStart() {
        super.onStart();
        frame.start();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
        if (recovery.isShown() && recovery.findViewById(R.id.offline_game).isShown()) offline.load();
        auth.expire(System.currentTimeMillis());
        if (updates != null) updates.foreground();
    }

    @Override protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override protected void onStop() {
        frame.stop();
        super.onStop();
    }

    @Override protected void onDestroy() {
        offline.hide();
        frame.removeCallbacks(timeout);
        if (updates != null) updates.close();
        discardWebView();
        super.onDestroy();
    }
}
