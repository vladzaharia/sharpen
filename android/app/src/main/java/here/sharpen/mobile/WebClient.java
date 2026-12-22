package here.sharpen.mobile;

import android.graphics.Bitmap;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.net.URI;
import java.util.Collections;

/** A WebView is a renderer for this product and its sign-in page, never a general browser. */
class WebClient extends WebViewClient {
    private final MainActivity activity;
    private final Routes routes;

    WebClient(MainActivity activity) {
        this.activity = activity;
        this.routes = activity.routes;
    }

    @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        String url = request.getUrl().toString();
        URI target = Routes.https(url);
        if (!request.isForMainFrame()) return !routes.page(target);
        if (Routes.signInStart(target) != null) {
            if (request.hasGesture() && !request.isRedirect() && "GET".equals(request.getMethod())) {
                activity.signIn(target, Routes.https(view.getUrl()));
            }
            return true;
        }
        if (request.hasGesture() && routes.host.equals(origin(view)) && activity.requestUpdate(target)) return true;
        if (routes.page(target)) return false;
        if (request.hasGesture()) activity.external(url);
        return true;
    }

    private static String origin(WebView view) {
        URI current = Routes.https(view.getUrl());
        return current == null ? null : current.getHost();
    }

    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        return refused(routes, request, request.isForMainFrame());
    }

    private static WebResourceResponse refused(Routes routes, WebResourceRequest request, boolean main) {
        URI uri = Routes.https(request.getUrl().toString());
        if (routes.embedded(uri, main, request.getMethod())) return null;
        return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", Collections.emptyMap(), null);
    }

    /** A service worker's requests pass the same address check as a page's. */
    static void guardServiceWorkers(Routes routes) {
        ServiceWorkerController controller = ServiceWorkerController.getInstance();
        controller.getServiceWorkerWebSettings().setAllowFileAccess(false);
        controller.getServiceWorkerWebSettings().setAllowContentAccess(false);
        controller.setServiceWorkerClient(new ServiceWorkerClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                return refused(routes, request, false);
            }
        });
    }

    @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
        activity.started(url);
        // shouldOverrideUrlLoading is not called for every redirect, nor for POST requests.
        if (!routes.page(Routes.https(url))) {
            view.stopLoading();
            activity.problem(R.string.cant_open, url);
        }
    }

    @Override public void doUpdateVisitedHistory(WebView view, String url, boolean reload) {
        activity.visited(url);
    }

    @Override public void onPageFinished(WebView view, String url) {
        activity.loaded(view, url);
    }

    @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        if (request.isForMainFrame()) activity.unreachable(request.getUrl().toString());
    }

    @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse error) {
        if (request.isForMainFrame()) {
            String url = request.getUrl().toString();
            if (Routes.is(Routes.https(url), Routes.AUTH, Routes.EXCHANGE)) {
                activity.problem(R.string.sign_in_failed, url);
            } else if (error.getStatusCode() >= 500) activity.problem(R.string.cant_open, url);
        }
    }

    @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        activity.rendererGone(view);
        return true;
    }
}
