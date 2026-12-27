package here.sharpen.mobile;

import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebBackForwardList;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.activity.ComponentActivity;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.SystemBarStyle;
import androidx.activity.result.ActivityResultLauncher;
import androidx.browser.auth.AuthTabIntent;
import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.view.WindowCompat;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.CompletableFuture;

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
    private final ActivityResultLauncher<Intent> authTab = AuthTabIntent.registerActivityResultLauncher(
            this, result -> authResult(result.resultCode, result.resultUri));
    private final FileChooser files = new FileChooser(this);
    private String tabAttempt;
    private String linkPage;
    private int accountVersion;
    private boolean launching;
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
    private SharedPreferences browserMode;
    SafeFrame frame;
    private WebView web;
    private StartPage starting;
    private View recovery;
    private final StartRetry startRetry = new StartRetry();
    private Runnable again;
    /** Another try runs while the words of the last one still stand. */
    private boolean trying;
    private long since;
    private static final long SEEN = 700;
    private final Runnable rested = () -> showTrying(false);
    private OfflineGame offline;
    private DeviceBridge device;
    private Updates updates;
    private String destination = routes.home;
    private String document = routes.home;
    private int navigation;
    private String calendarLink;
    private boolean signingIn;
    /** Whether the page last said the paint under the clock is light. */
    private boolean lightTop;
    private final Runnable timeout = () -> {
        if (web != null) web.stopLoading();
        problem(R.string.cant_open);
    };

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false);
        SystemBarStyle dark = SystemBarStyle.dark(Color.TRANSPARENT);
        EdgeToEdge.enable(this, dark, dark);
        frame = new SafeFrame(this);
        setContentView(frame);
        getWindow().setBackgroundDrawableResource(R.color.ground);
        starting = new StartPage(this);
        recovery = getLayoutInflater().inflate(R.layout.recovery, frame, false);
        recovery.setVisibility(View.GONE);
        recovery.findViewById(R.id.retry).setOnClickListener(v -> tryAgain(calendarLink == null ? destination : calendarLink));
        recovery.findViewById(R.id.home).setOnClickListener(v -> tryAgain(routes.home));
        recovery.setOnScrollChangeListener((view, x, y, oldX, oldY) -> dressClock());
        frame.addView(recovery);
        frame.addView(starting, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        darkClock(true);
        if (state == null) WidgetPreview.offer(this);
        device = new DeviceBridge(this);
        offline = new OfflineGame(this, recovery);
        auth = new SignIn(routes, new SignInStore(this));
        browserMode = getSharedPreferences("browser-mode", MODE_PRIVATE);
        if (state != null) tabAttempt = state.getString("attempt");
        updates = attachUpdates();
        getOnBackPressedDispatcher().addCallback(this, back);
        if (state != null && routes.app(Routes.https(state.getString("destination")))) {
            destination = state.getString("destination");
        }
        checkSession(routes.home);
        if (!SiteData.owed(this)) {
            start();
            return;
        }
        // Nothing loads until the owed clear has had another go. A failed one stays owed.
        clearOwed().whenComplete((done, failed) -> runOnUiThread(() -> {
            if (!isDestroyed() && !isFinishing() && web == null) start();
        }));
    }

    CompletableFuture<Void> clearOwed() {
        return SiteData.clear(this);
    }

    private void start() {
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
        web.setBackgroundColor(getColor(R.color.ground));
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
        textSize(getResources().getConfiguration());
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(client());
        web.setWebChromeClient(files);
        device.bind(web);
        bindTopEdge();
        WebClient.guardServiceWorkers(routes);
        frame.addView(web, 0, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    /** The phone's own text size, as the engine takes it when it starts, at most double. */
    private void textSize(Configuration now) {
        web.getSettings().setTextZoom(Math.min(200, Math.round(now.fontScale * 100)));
    }

    /** Keeps what scrolls under the clock readable, and its signs light or dark to match. */
    private void bindTopEdge() {
        // Without the script nothing keeps the clock readable, so the page stays below it.
        frame.reachesTop &= WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
                && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER);
        if (!frame.reachesTop) return;
        // Only the product's own origins get the script and its way back.
        Set<String> ours = new HashSet<>(Arrays.asList(Routes.publicUrl(routes.host, ""),
                Routes.publicUrl(Routes.AUTH, "")));
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            try (InputStream script = getAssets().open("top-edge.js")) {
                ByteArrayOutputStream text = new ByteArrayOutputStream();
                byte[] part = new byte[4096];
                for (int read = script.read(part); read > 0; read = script.read(part)) text.write(part, 0, read);
                WebViewCompat.addDocumentStartJavaScript(web, text.toString("UTF-8"), ours);
            } catch (IOException missing) {
                throw new IllegalStateException(missing);
            }
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "sharpenTop", ours, (view, message, source, main, reply) -> {
                if (!main || view != web || message.getType() != WebMessageCompat.TYPE_STRING) return;
                // A hidden page is kept for later: a loading one shows its colour when it arrives.
                lightTop = "light".equals(message.getData());
                dressClock();
            });
        }
    }

    private void dressClock() {
        darkClock(starting.getVisibility() == View.VISIBLE
                || (recovery.getVisibility() == View.VISIBLE ? SignalField.of(recovery).underClock(recovery.getScrollY())
                : lightTop && web != null && web.getVisibility() == View.VISIBLE));
    }

    private void darkClock(boolean dark) {
        WindowCompat.getInsetsController(getWindow(), frame).setAppearanceLightStatusBars(dark);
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
            int pending = ++navigation;
            if (GameTarget.marked(routes, uri)) {
                PlanStore.SERIAL.execute(() -> {
                    PlanStore.Sample copy = new PlanStore(this).read();
                    DeviceMessage.Plan target = copy == null ? null
                            : GameTarget.resolve(routes, uri.toString(), copy.snapshot(), copy.now());
                    runOnUiThread(() -> {
                        if (isDestroyed() || isFinishing() || pending != navigation) return;
                        boolean found = target != null && copy.valid() && target.active(copy.now());
                        open(Routes.publicUrl(routes.host, found ? target.path() : GameTarget.calendar(routes)));
                        // Retry and offline recovery must keep the exact scoped marker. Several
                        // bookings can share one authenticated schedule or sharpening page.
                        calendarLink = uri.toString();
                    });
                });
                return true;
            }
            if (Routes.is(uri, routes.host, routes.root) && uri.getRawQuery() != null
                    && uri.getRawQuery().matches("finder=[0-9a-f]{32}")) {
                startActivity(new Intent(this, GameLookupActivity.class).setAction(Intent.ACTION_SEARCH)
                        .putExtra("finder", uri.getRawQuery().substring(7)));
                if (web == null && recovery.getVisibility() != View.VISIBLE) finish();
                return true;
            }
            open(uri.toString());
            return true;
        }
        if (!Routes.is(uri, routes.host, Routes.CALLBACK)) return false;
        int version = accountVersion;
        SignInStore.SERIAL.execute(() -> {
            SignIn.Return result = auth.finish(uri, System.currentTimeMillis());
            runOnUiThread(() -> complete(result, version));
        });
        return true;
    }

    void authResult(int code, Uri redirect) {
        String attempt = tabAttempt;
        if (attempt == null) return;
        tabAttempt = null;
        int version = accountVersion;
        URI uri = code == AuthTabIntent.RESULT_OK && redirect != null ? Routes.https(redirect.toString()) : null;
        SignInStore.SERIAL.execute(() -> {
            SignIn.Return result = auth.tab(attempt, uri, code == AuthTabIntent.RESULT_CANCELED,
                    System.currentTimeMillis());
            runOnUiThread(() -> complete(result, version));
        });
    }

    private void complete(SignIn.Return result, int version) {
        if (version != accountVersion || isFinishing() || isDestroyed()) return;
        String source = linkPage;
        if (result.result() != SignIn.Result.IGNORED) {
            tabAttempt = null;
            linkPage = null;
        }
        switch (result.result()) {
            case ACCEPTED -> {
                if (source != null && web != null && !source.equals(web.getUrl())) return;
                prepare();
                signingIn = true;
                document = Routes.publicUrl(Routes.AUTH, Routes.EXCHANGE);
                web.postUrl(document,
                        result.form().getBytes(StandardCharsets.UTF_8));
            }
            case FAILED -> problem(source == null ? R.string.sign_in_failed : R.string.link_failed);
            case CANCELLED, IGNORED -> {
                if (web == null && recovery.getVisibility() != View.VISIBLE) open(destination);
            }
        }
    }

    /** Only called for a main-frame GET tap. The issuing document stays in memory. */
    void signIn(URI link, URI source) {
        String next = routes.browserDestination(link, source);
        if (next == null || launching || tabAttempt != null) return;
        boolean linking = Routes.linking(Routes.signInStart(link));
        int page = navigation;
        launching = true;
        SignInStore.SERIAL.execute(() -> {
            String start = auth.start(link, source, System.currentTimeMillis());
            runOnUiThread(() -> {
                launching = false;
                if (isFinishing() || isDestroyed() || navigation != page
                        || linking && (web == null || !source.toString().equals(web.getUrl()))) {
                    if (start != null) abandonStart(start);
                    return;
                }
                destination = Routes.publicUrl(routes.host, next);
                linkPage = linking ? source.toString() : null;
                if (start == null) {
                    linkPage = null;
                    problem(linking ? R.string.link_failed : R.string.sign_in_failed);
                } else if (!browse(start)) {
                    tabAttempt = null;
                    linkPage = null;
                    abandonStart(start);
                    if (linking) offerWebAccount();
                    else problem(R.string.browser_needed);
                }
            });
        });
    }

    private void abandonStart(String start) {
        // A recreated activity may already have started a different sign-in.
        String attempt = SignIn.attempt(start);
        SignInStore.SERIAL.execute(() -> auth.abandon(attempt, System.currentTimeMillis()));
    }

    // WebView can buffer a new or deleted cookie beyond the life of the app.
    // Flush only on confirmed account changes, on the sign-in I/O executor.
    void flushWebSession() {
        CookieManager.getInstance().flush();
    }

    void signedOut() {
        SignInStore.SERIAL.execute(this::flushWebSession);
        browserMode.edit().putBoolean("switch", true).apply();
        SignInStore.SERIAL.execute(auth::cancel);
        runOnUiThread(() -> {
            accountVersion++;
            tabAttempt = null;
            linkPage = null;
            signingIn = false;
            navigation++;
            destination = routes.home;
            back.setEnabled(false);
            if (web != null) web.clearHistory();
        });
    }

    // The session's cookie says who is signed in, whichever way the session ended: WebView
    // reports no page start for the posted sign-out form. Only whether it is there is kept.
    private void checkSession(String url) {
        boolean had = browserMode.getBoolean("session", false);
        boolean has = signedIn(url);
        if (has == had) return;
        if (had) {
            signedOut();
            device.signedOut();
        } else {
            // A sign-in goes to disk at once: an app ended next must not read as signed out.
            SignInStore.SERIAL.execute(this::flushWebSession);
        }
        // Written last: an app ended halfway finds the change again at its next start.
        browserMode.edit().putBoolean("session", has).apply();
    }

    boolean signedIn(String url) {
        return Routes.hasSession(CookieManager.getInstance().getCookie(url));
    }

    boolean switchingAccount() {
        return browserMode.getBoolean("switch", false);
    }

    /** A product URL alone is not evidence of a successful account switch. */
    void verifiedSession() {
        if (web == null || !routes.app(Routes.https(web.getUrl()))) return;
        // An owed clear must not take what somebody confirmed since then has queued.
        SiteData.settle(this);
        if (switchingAccount()) browserMode.edit().remove("switch").apply();
    }

    boolean browse(String start) {
        try {
            String browser = CustomTabsClient.getPackageName(this, null);
            boolean switching = switchingAccount();
            SignIn.Browser mode = SignIn.browser(linkPage != null, switching, browser != null
                    && (linkPage != null || switching) && CustomTabsClient.isEphemeralBrowsingSupported(this, browser));
            if (mode == SignIn.Browser.WEB_ACCOUNT) return false;
            boolean isolated = mode == SignIn.Browser.PRIVATE;
            if (browser != null && CustomTabsClient.isAuthTabSupported(this, browser)) {
                launchAuthTab(authTab, browser, start, isolated);
                return true;
            }
            // Unsupported browsers use a normal Custom Tab and the verified HTTPS App Link.
            // Their RESULT_CANCELED on closing must never race consumption of that link.
            CustomTabsIntent tab = new CustomTabsIntent.Builder().setEphemeralBrowsingEnabled(isolated).build();
            if (browser != null) tab.intent.setPackage(browser);
            tab.launchUrl(this, Uri.parse(start));
            return true;
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            return false;
        }
    }

    /** Never fall back to a regular browser with a link ticket in its history. */
    private void offerWebAccount() {
        new AlertDialog.Builder(this)
                .setTitle(R.string.manage_in_browser)
                .setNegativeButton(android.R.string.cancel, null)
                .setPositiveButton(R.string.open_account, (dialog, which) -> {
                    try {
                        Uri account = Uri.parse(Routes.publicUrl(Routes.AUTH, "/"));
                        startActivity(new Intent(Intent.ACTION_VIEW, account).addCategory(Intent.CATEGORY_BROWSABLE));
                    } catch (ActivityNotFoundException | SecurityException unavailable) {
                        Toast.makeText(this, R.string.no_handler, Toast.LENGTH_SHORT).show();
                    }
                })
                .show();
    }

    void launchAuthTab(ActivityResultLauncher<Intent> launcher, String browser, String start, boolean isolated) {
        AuthTabIntent tab = new AuthTabIntent.Builder().setEphemeralBrowsingEnabled(isolated).build();
        tab.intent.setPackage(browser);
        // Save only an attempt fingerprint, never the verifier, code, form or callback URI.
        tabAttempt = SignIn.attempt(start);
        tab.launch(launcher, Uri.parse(start), routes.host, Routes.CALLBACK);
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
        URI uri = Routes.https(page);
        if (!routes.app(uri)) return;
        if (GameTarget.marked(routes, uri)) {
            receive(new Intent(Intent.ACTION_VIEW, Uri.parse(page)));
            return;
        }
        navigation++;
        calendarLink = null;
        document = page;
        destination = page;
        prepare();
        web.loadUrl(page);
    }

    private void tryAgain(String page) {
        trying = true;
        since = SystemClock.uptimeMillis();
        frame.removeCallbacks(rested);
        showTrying(true);
        open(page);
    }

    private void showTrying(boolean on) {
        SignalField.of(recovery).trying(on);
        View retry = recovery.findViewById(R.id.retry);
        retry.setEnabled(!on);
        retry.setAlpha(on ? 0.5f : 1);
        if (Build.VERSION.SDK_INT >= 30) retry.setStateDescription(
                on ? getString(R.string.loading, getString(R.string.app_name)) : null);
    }

    private void prepare() {
        if (web == null) createWebView();
        cancelRetry();
        // Another try leaves what stands there until it has an answer.
        if (!trying) {
            offline.hide();
            recovery.setVisibility(View.GONE);
            starting.arrive();
        }
        web.setVisibility(View.INVISIBLE);
        lightTop = false;
        dressClock();
        frame.removeCallbacks(timeout);
        frame.postDelayed(timeout, 30000);
    }

    void started(String url) {
        navigation++;
        document = url;
        device.started(url);
    }

    void visited(String url) {
        document = url;
        if (routes.app(Routes.https(url))) destination = url;
        back.setEnabled(routes.app(Routes.https(url)) || previousPage() > 0);
    }

    void loaded(WebView current, String url) {
        // The engine's own error page also finishes while a second try is on its way.
        if (web != current || again != null || recovery.getVisibility() == View.VISIBLE && !trying
                || !routes.page(Routes.https(url))) return;
        startRetry.finish();
        URI page = Routes.https(url);
        boolean inApp = routes.app(page);
        checkSession(url);
        // A user who reaches the sign-in screen must not be able to go Back to a former account.
        if (!inApp) {
            web.clearHistory();
            // Email and review forms stay in WebView. They can return to the app
            // before the confirmation page finishes, without a browser callback.
            if (Routes.is(page, Routes.AUTH, "/signin") || Routes.is(page, Routes.AUTH, "/auth/continue")) {
                signingIn = true;
            }
        } else if (signingIn) {
            signingIn = false;
            SignInStore.SERIAL.execute(this::flushWebSession);
            web.clearHistory();
        }
        visited(url);
        calendarLink = null;
        frame.removeCallbacks(timeout);
        web.setVisibility(View.VISIBLE);
        // A finished page is not drawn yet. The start page stays over it until it is.
        web.postVisualStateCallback(navigation, new WebView.VisualStateCallback() {
            @Override public void onComplete(long drawn) {
                if (web != current || recovery.getVisibility() == View.VISIBLE && !trying) return;
                if (trying) {
                    trying = false;
                    offline.hide();
                    recovery.setVisibility(View.GONE);
                    showTrying(false);
                }
                starting.leave(MainActivity.this::dressClock);
            }
        });
    }

    void problem(int message) {
        problem(message, document);
    }

    void unreachable(String url) {
        if (web == null || !routes.app(Routes.https(url)) || !startRetry.take()) {
            problem(R.string.cant_open, url);
            return;
        }
        again = () -> {
            again = null;
            if (web != null) web.loadUrl(url);
        };
        frame.postDelayed(again, 1000);
    }

    private void cancelRetry() {
        if (again != null) frame.removeCallbacks(again);
        again = null;
    }

    void problem(int message, String failed) {
        startRetry.finish();
        cancelRetry();
        // Without a signal a try fails at once. It still has to be seen.
        if (trying) frame.postDelayed(rested, Math.max(0, since + SEEN - SystemClock.uptimeMillis()));
        trying = false;
        boolean app = message == R.string.cant_open && routes.app(Routes.https(failed));
        if (app) destination = failed;
        frame.removeCallbacks(timeout);
        starting.drop();
        if (web != null) web.setVisibility(View.INVISIBLE);
        TextView reason = recovery.findViewById(R.id.problem);
        boolean silent = message == R.string.cant_open && !signal();
        reason.setText(silent ? getString(R.string.no_signal) : getString(message, getString(R.string.app_name)));
        // Looking for an update needs the same signal the page did not get.
        recovery.findViewById(R.id.recovery_more).setVisibility(silent ? View.GONE : View.VISIBLE);
        boolean home = !routes.home.equals(destination);
        recovery.findViewById(R.id.home).setVisibility(home ? View.VISIBLE : View.GONE);
        recovery.setVisibility(View.VISIBLE);
        dressClock();
        // The kept game names people and places. It is shown to a session only.
        if (app && signedIn(failed)) offline.load(calendarLink == null ? failed : calendarLink);
        else offline.hide();
        back.setEnabled(home);
    }

    private boolean signal() {
        ConnectivityManager networks = getSystemService(ConnectivityManager.class);
        NetworkCapabilities now = networks.getNetworkCapabilities(networks.getActiveNetwork());
        return now != null && now.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
    }

    void rendererGone(WebView view) {
        if (web != view) return;
        discardWebView();
        problem(R.string.cant_open);
    }

    private void discardWebView() {
        if (web == null) return;
        device.retire();
        files.abandon();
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
        // The edge-to-edge setup dresses the bars again after this.
        frame.post(this::dressClock);
        if (web != null) {
            textSize(next);
            web.requestLayout();
            web.invalidate();
        }
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        // Browser credentials and POSTs are never serialized.
        state.putString("destination", destination);
        if (tabAttempt != null) state.putString("attempt", tabAttempt);
        super.onSaveInstanceState(state);
    }

    @Override protected void onStart() {
        super.onStart();
        frame.start();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
        if (recovery.isShown() && recovery.findViewById(R.id.offline_game).isShown()) offline.load();
        String attempt = tabAttempt;
        SignInStore.SERIAL.execute(() -> {
            boolean current = auth.matches(attempt, System.currentTimeMillis());
            if (!current && attempt != null) runOnUiThread(() -> {
                if (attempt.equals(tabAttempt)) tabAttempt = null;
            });
        });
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
        cancelRetry();
        frame.removeCallbacks(timeout);
        frame.removeCallbacks(rested);
        if (updates != null) updates.close();
        discardWebView();
        super.onDestroy();
    }
}
