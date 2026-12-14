package here.sharpen.mobile;

import android.graphics.Bitmap;
import android.webkit.RenderProcessGoneDetail;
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
        if (Routes.is(target, Routes.AUTH, Routes.DISCORD)) {
            if (request.hasGesture() && Routes.AUTH.equals(origin(view))) activity.signIn(target);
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
        URI uri = Routes.https(request.getUrl().toString());
        boolean allowed = request.isForMainFrame() ? routes.page(uri) : routes.resource(uri);
        if (allowed && (!Routes.is(uri, Routes.AUTH, Routes.EXCHANGE) || request.isForMainFrame()
                && "POST".equals(request.getMethod()))) return null;
        return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", Collections.emptyMap(), null);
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
        if (request.isForMainFrame()) activity.problem(R.string.cant_open, request.getUrl().toString());
    }

    @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse error) {
        if (request.isForMainFrame() && error.getStatusCode() >= 500) {
            activity.problem(R.string.cant_open, request.getUrl().toString());
        }
    }

    @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        activity.rendererGone(view);
        return true;
    }
}
