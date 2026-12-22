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
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONException;
import org.json.JSONObject;

/** Optional, best-effort refresh. No new session or durable credential is created. */
public final class PlanRefreshService extends JobService {
    private static final int JOB = 719;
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

    private static boolean retired(String field) {
        return field.startsWith("__Secure-sharpen_session=") || field.startsWith("sharpen_session=");
    }

    static String session(String cookies) {
        if (cookies == null || cookies.indexOf('\r') >= 0 || cookies.indexOf('\n') >= 0) return null;
        String found = null;
        for (String field : cookies.split(";")) {
            String nameValue = field.trim();
            if (retired(nameValue)) return null;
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
            }
        }
        return found;
    }

    static String checkedCookie(List<String> headers) {
        String found = null;
        for (String header : headers) {
            if (header.indexOf('\r') >= 0 || header.indexOf('\n') >= 0) return null;
            String[] fields = header.split(";");
            if (fields.length == 0 || retired(fields[0].trim())) return null;
            if (!fields[0].trim().startsWith(SIGNED_COOKIE)) continue;
            boolean secure = false, httpOnly = false, root = false;
            for (int i = 1; i < fields.length; i++) {
                String field = fields[i].trim();
                secure |= field.equalsIgnoreCase("secure");
                httpOnly |= field.equalsIgnoreCase("httponly");
                root |= field.equalsIgnoreCase("path=/");
            }
            if (found != null || !secure || !httpOnly || !root) return null;
            found = session(fields[0]);
            if (found == null) return null;
        }
        return found;
    }

    static String browserCookie(String url) {
        if (!endpoint(new Routes(BuildConfig.PRODUCT)).equals(url)) return null;
        CookieManager cookies = CookieManager.getInstance();
        if (WebViewFeature.isFeatureSupported(WebViewFeature.GET_COOKIE_INFO)) {
            return checkedCookie(CookieManagerCompat.getCookieInfo(cookies, url));
        }
        // Older providers expose only the cookies they would send to this exact HTTPS URL.
        return session(cookies.getCookie(url));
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
            String cookie = browserCookie(url);
            if (cookie == null) {
                result(params, requested, null, Answer.EXPIRED);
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
            Answer answer = answer(status, connection.getErrorStream());
            if (answer == Answer.EXPIRED || answer == Answer.LOST || answer == Answer.PAUSED) {
                result(params, requested, null, answer);
                return;
            }
            if (answer != Answer.READ) {
                finish(params);
                return;
            }
            try (InputStream input = connection.getInputStream()) {
                JSONObject object = DeviceMessage.read(readBody(input));
                if (!requested.scope().equals(object.getString("scope"))
                        || !requested.guild().equals(object.getString("guild"))) {
                    result(params, requested, null, Answer.EXPIRED);
                    return;
                }
                // Skate counts are local. A network response cannot replace them.
                object.put("skates", DeviceMessage.read(requested.json()).optJSONArray("skates"));
                result(params, requested, DeviceMessage.snapshot(object, routes), Answer.READ);
            }
        } catch (IOException | JSONException | RuntimeException failed) {
            // No network, malformed data or a temporary provider failure. Retain the last good copy.
            finish(params);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /** What a refresh's status says about the plan the phone holds. */
    enum Answer { READ, EXPIRED, LOST, PAUSED, LATER }

    /** The same list as {@code LOST} in web/refusals.ts, minus what a phone never receives. */
    private static final Set<String> CODES_THAT_CLEAR = Set.of("not-member", "rally-seat", "not-yours");

    /** A refusal without our code, such as a proxy's page, says nothing about the plan. */
    static Answer answer(int status, InputStream refusal) {
        if (status == 401) return Answer.EXPIRED;
        if (status == 200) return Answer.READ;
        if ((status != 403 && status != 404) || refusal == null) return Answer.LATER;
        try {
            Object code = new JSONObject(readBody(refusal)).opt("code");
            if (code instanceof String) return CODES_THAT_CLEAR.contains(code) ? Answer.LOST : Answer.PAUSED;
        } catch (IOException | JSONException unreadable) {
            // Not our error shape.
        }
        return Answer.LATER;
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

    private void result(JobParameters params, Snapshot requested, Snapshot response, Answer answer) {
        PlanStore.SERIAL.execute(() -> {
            try {
                if (running != params || !enabled(this, requested)) return;
                HockeyDevice device = new HockeyDevice(this);
                Sample active = device.store.read();
                if (active == null || !same(requested, active.snapshot())) return;
                if (answer == Answer.PAUSED) device.pause();
                else if (response == null) device.clear(false, answer == Answer.LOST, requested.scope());
                else if (response.at() > requested.at()) device.sync(response);
            } finally {
                finish(params);
            }
        });
    }
}
