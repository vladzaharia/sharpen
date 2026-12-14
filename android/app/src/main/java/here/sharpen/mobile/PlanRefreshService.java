package here.sharpen.mobile;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import androidx.webkit.CookieManagerCompat;
import androidx.webkit.WebViewFeature;
import here.sharpen.mobile.DeviceMessage.Snapshot;
import here.sharpen.mobile.PlanStore.Sample;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONException;
import org.json.JSONObject;

/** Optional, best-effort refresh. No new session or durable credential is created. */
public final class PlanRefreshService extends JobService {
    private static final int JOB = 719;
    private static final String COOKIE = "__Secure-sharpen_session=";
    private static final String SIGNED_COOKIE = "__Secure-sharpen.session_token=";
    private static final Executor REQUESTS = Executors.newSingleThreadExecutor();
    private volatile JobParameters running;

    static boolean enabled(Context context, Snapshot snapshot) {
        return snapshot.scope().equals(context.getSharedPreferences("refresh", MODE_PRIVATE)
                .getString("scope", null)) && !snapshot.refresh().isEmpty() && !snapshot.guild().isEmpty()
                && context.getSystemService(JobScheduler.class).getPendingJob(JOB) != null;
    }

    static void forget(Context context, String scope) {
        PlanStore.forget(context.getSharedPreferences("refresh", MODE_PRIVATE), scope, "");
    }

    static void resume(Context context, Snapshot snapshot) {
        if (enabled(context, snapshot)) return;
        disable(context);
        if (context.getSharedPreferences("refresh", MODE_PRIVATE).getBoolean(snapshot.scope(), false)) {
            schedule(context, snapshot);
        }
    }

    static boolean schedule(Context context, Snapshot snapshot) {
        if (snapshot.refresh().isEmpty() || snapshot.guild().isEmpty()) return false;
        JobInfo job = new JobInfo.Builder(JOB, new ComponentName(context, PlanRefreshService.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15 * DeviceMessage.MINUTE)
                .setPersisted(true).build();
        if (context.getSystemService(JobScheduler.class).schedule(job) != JobScheduler.RESULT_SUCCESS) return false;
        context.getSharedPreferences("refresh", MODE_PRIVATE).edit().putString("scope", snapshot.scope())
                .putBoolean(snapshot.scope(), true).apply();
        return true;
    }

    static void disable(Context context) {
        if (!context.getSharedPreferences("refresh", MODE_PRIVATE).contains("scope")
                && context.getSystemService(JobScheduler.class).getPendingJob(JOB) == null) return;
        context.getSharedPreferences("refresh", MODE_PRIVATE).edit().remove("scope").apply();
        context.getSystemService(JobScheduler.class).cancel(JOB);
    }

    @Override public boolean onStartJob(JobParameters params) {
        running = params;
        PlanStore.SERIAL.execute(() -> {
            Sample sample = new PlanStore(this).read();
            if (running != params) return;
            if (sample == null || !enabled(this, sample.snapshot())) {
                disable(this);
                finish(params);
                return;
            }
            REQUESTS.execute(() -> fetch(params, sample.snapshot()));
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        if (running == params) running = null;
        return false;
    }

    private void finish(JobParameters params) {
        new Handler(Looper.getMainLooper()).post(() -> {
            if (running == params) {
                running = null;
                jobFinished(params, false);
            }
        });
    }

    static String endpoint(Routes routes) {
        return Routes.publicUrl(routes.host, routes.product.equals("stride")
                ? "/api/player/device" : "/api/gameday/device");
    }

    static String session(String cookies) {
        return session(cookies, false);
    }

    static String session(String cookies, boolean review) {
        if (cookies == null || cookies.indexOf('\r') >= 0 || cookies.indexOf('\n') >= 0) return null;
        String found = null;
        for (String field : cookies.split(";")) {
            String nameValue = field.trim();
            if (nameValue.startsWith(SIGNED_COOKIE)) {
                // Preserve the original wire encoding. Only the server can validate the
                // signature, session type and scope, including short-lived review access.
                String token = nameValue.substring(SIGNED_COOKIE.length());
                // A 32-byte MAC ends with four data bits, two zero bits and one padding byte.
                if (found != null || token.length() > 4096 || !token.matches(
                        "[A-Za-z0-9_-]+\\.(?:[A-Za-z0-9+/]|%2[BbFf]){42}[AEIMQUYcgkosw048](?:=|%3[Dd])")) {
                    return null;
                }
                found = nameValue;
                continue;
            }
            if (!nameValue.startsWith(COOKIE)) continue;
            String token = nameValue.substring(COOKIE.length());
            if (found != null || token.length() > 4096) return null;
            if (review) {
                if (!token.startsWith("review.")) return null;
                token = token.substring("review.".length());
            }
            if (!token.matches("[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]{43}")) return null;
            found = nameValue;
        }
        return found;
    }

    static String checkedCookie(List<String> headers, boolean review) {
        String found = null;
        for (String header : headers) {
            if (header.indexOf('\r') >= 0 || header.indexOf('\n') >= 0) return null;
            String[] fields = header.split(";");
            if (fields.length == 0 || !(fields[0].trim().startsWith(COOKIE)
                    || fields[0].trim().startsWith(SIGNED_COOKIE))) continue;
            boolean secure = false, httpOnly = false, root = false;
            for (int i = 1; i < fields.length; i++) {
                String field = fields[i].trim();
                secure |= field.equalsIgnoreCase("secure");
                httpOnly |= field.equalsIgnoreCase("httponly");
                root |= field.equalsIgnoreCase("path=/");
            }
            if (found != null || !secure || !httpOnly || !root) return null;
            found = session(fields[0], review);
            if (found == null) return null;
        }
        return found;
    }

    static String browserCookie(String url, boolean review) {
        if (!endpoint(new Routes(BuildConfig.PRODUCT)).equals(url)) return null;
        CookieManager cookies = CookieManager.getInstance();
        if (WebViewFeature.isFeatureSupported(WebViewFeature.GET_COOKIE_INFO)) {
            return checkedCookie(CookieManagerCompat.getCookieInfo(cookies, url), review);
        }
        // Older providers expose only the cookies they would send to this exact HTTPS URL.
        return session(cookies.getCookie(url), review);
    }

    static byte[] body(Snapshot snapshot) throws JSONException {
        return new JSONObject().put("scope", snapshot.scope()).put("refresh", snapshot.refresh())
                .toString().getBytes(StandardCharsets.UTF_8);
    }

    private void fetch(JobParameters params, Snapshot requested) {
        if (running != params) return;
        Routes routes = new Routes(BuildConfig.PRODUCT);
        String url = endpoint(routes);
        HttpsURLConnection connection = null;
        try {
            String cookie = browserCookie(url, requested.guild().matches("9[0-9]{19}"));
            if (cookie == null) {
                result(params, requested, null, false);
                return;
            }
            connection = (HttpsURLConnection) new URL(url).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(10000);
            connection.setUseCaches(false);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Cookie", cookie);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("X-Sharpen-Guild", requested.guild());
            connection.setRequestProperty("X-Sharpen-Refresh", "1");
            connection.setDoOutput(true);
            byte[] payload = body(requested);
            connection.setFixedLengthStreamingMode(payload.length);
            if (running != params) return;
            try (OutputStream output = connection.getOutputStream()) {
                output.write(payload);
            }
            int status = connection.getResponseCode();
            if (status == 401 || status == 403 || status == 404) {
                result(params, requested, null, status != 401);
                return;
            }
            if (status != 200) {
                finish(params);
                return;
            }
            try (InputStream input = connection.getInputStream()) {
                JSONObject object = DeviceMessage.read(readBody(input));
                if (!requested.scope().equals(object.getString("scope"))
                        || !requested.guild().equals(object.getString("guild"))) {
                    result(params, requested, null, false);
                    return;
                }
                // Skate counts are local. A network response cannot replace them.
                object.put("skates", DeviceMessage.read(requested.json()).optJSONArray("skates"));
                result(params, requested, DeviceMessage.snapshot(object, routes), false);
            }
        } catch (IOException | JSONException | RuntimeException failed) {
            // No network, malformed data or a temporary provider failure. Retain the last good copy.
            finish(params);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    static String readBody(InputStream input) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        for (int n; (n = input.read(chunk)) != -1;) {
            if (bytes.size() + n > DeviceMessage.MAX_BYTES) throw new IOException("Too much data");
            bytes.write(chunk, 0, n);
        }
        return bytes.toString("UTF-8");
    }

    static boolean same(Snapshot requested, Snapshot active) {
        return requested.scope().equals(active.scope()) && requested.guild().equals(active.guild())
                && requested.at() == active.at() && requested.refresh().equals(active.refresh())
                && requested.skates().equals(active.skates());
    }

    private void result(JobParameters params, Snapshot requested, Snapshot response, boolean revoked) {
        PlanStore.SERIAL.execute(() -> {
            try {
                if (running != params || !enabled(this, requested)) return;
                HockeyDevice device = new HockeyDevice(this);
                Sample active = device.store.read();
                if (active == null || !same(requested, active.snapshot())) return;
                if (response == null) device.clear(false, revoked, requested.scope());
                else if (response.at() > requested.at()) device.sync(response);
            } finally {
                finish(params);
            }
        });
    }
}
