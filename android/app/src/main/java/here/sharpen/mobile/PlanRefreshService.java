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
import here.sharpen.mobile.DeviceMessage.Snapshot;
import here.sharpen.mobile.PlanStore.Sample;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONException;
import org.json.JSONObject;

/** Optional, best-effort refresh. No new session or durable credential is created. */
public final class PlanRefreshService extends JobService {
    private static final int JOB = 719;
    private static final String COOKIE = "__Secure-sharpen_session=";
    private static final Executor REQUESTS = Executors.newSingleThreadExecutor();
    private volatile JobParameters running;

    static boolean enabled(Context context, Snapshot snapshot) {
        return snapshot.scope().equals(context.getSharedPreferences("refresh", MODE_PRIVATE)
                .getString("scope", null)) && !snapshot.refresh().isEmpty() && !snapshot.guild().isEmpty()
                && context.getSystemService(JobScheduler.class).getPendingJob(JOB) != null;
    }

    static boolean schedule(Context context, Snapshot snapshot) {
        if (snapshot.refresh().isEmpty() || snapshot.guild().isEmpty()) return false;
        JobInfo job = new JobInfo.Builder(JOB, new ComponentName(context, PlanRefreshService.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15 * DeviceMessage.MINUTE)
                .setPersisted(true).build();
        if (context.getSystemService(JobScheduler.class).schedule(job) != JobScheduler.RESULT_SUCCESS) return false;
        context.getSharedPreferences("refresh", MODE_PRIVATE).edit().putString("scope", snapshot.scope()).apply();
        return true;
    }

    static void disable(Context context) {
        if (!context.getSharedPreferences("refresh", MODE_PRIVATE).contains("scope")
                && context.getSystemService(JobScheduler.class).getPendingJob(JOB) == null) return;
        context.getSharedPreferences("refresh", MODE_PRIVATE).edit().clear().apply();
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
        if (cookies == null) return null;
        String found = null;
        for (String field : cookies.split(";")) {
            String nameValue = field.trim();
            if (!nameValue.startsWith(COOKIE)) continue;
            String token = nameValue.substring(COOKIE.length());
            if (found != null || token.length() > 4096 || !token.matches("[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]{43}")) {
                return null;
            }
            found = nameValue;
        }
        return found;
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
            String cookie = session(CookieManager.getInstance().getCookie(url));
            if (cookie == null) {
                result(params, requested, null);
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
            if (status == 401 || status == 403) {
                result(params, requested, null);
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
                    result(params, requested, null);
                    return;
                }
                // Skate counts are local. A network response cannot replace them.
                object.put("skates", DeviceMessage.read(requested.json()).optJSONArray("skates"));
                result(params, requested, DeviceMessage.snapshot(object, routes));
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

    private void result(JobParameters params, Snapshot requested, Snapshot response) {
        PlanStore.SERIAL.execute(() -> {
            try {
                if (running != params || !enabled(this, requested)) return;
                HockeyDevice device = new HockeyDevice(this);
                Sample active = device.store.read();
                if (active == null || !same(requested, active.snapshot())) return;
                if (response == null) device.clear();
                else if (response.at() > requested.at()) device.sync(response);
            } finally {
                finish(params);
            }
        });
    }
}
