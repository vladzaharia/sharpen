package here.sharpen.mobile;

import java.io.IOException;
import org.json.JSONException;
import org.json.JSONObject;

/** The feed may announce a version. It cannot choose a package, host, path or store. */
record Release(String packageName, int code, String name, boolean play, String url,
               int size, String sha256) {
    static final int MAX_BYTES = 128 * 1024 * 1024;
    static final String BASE = "https://vladzaharia.github.io/sharpen/android/";

    static final class Invalid extends IOException {
        Invalid() { super("Invalid release"); }
    }

    private static int positive(JSONObject input, String key, int max) throws JSONException, Invalid {
        Object field = input.get(key);
        if (!(field instanceof Integer || field instanceof Long)) throw new Invalid();
        long number = ((Number) field).longValue();
        if (number < 1 || number > max) throw new Invalid();
        return (int) number;
    }

    static Release read(String json, String app, String local) throws Invalid {
        try {
            JSONObject input = new JSONObject(json);
            if (!local.equals(input.get("packageName"))) throw new Invalid();
            int code = positive(input, "versionCode", 2100000000);
            if (!(input.get("versionName") instanceof String name) || name.length() > 64
                    || !name.matches("\\d+\\.\\d+\\.\\d+([.-][a-zA-Z0-9.-]+)?")) throw new Invalid();
            if ("play".equals(input.opt("channel"))) {
                return new Release(local, code, name, true,
                        "https://play.google.com/store/apps/details?id=" + local, 0, "");
            }
            if (input.has("channel") && !"direct".equals(input.get("channel"))) throw new Invalid();
            String url = BASE + app + "-" + code + ".apk";
            if (!url.equals(input.get("url"))) throw new Invalid();
            int bytes = positive(input, "size", MAX_BYTES);
            if (!(input.get("sha256") instanceof String hash) || !hash.matches("[a-f0-9]{64}")) {
                throw new Invalid();
            }
            return new Release(local, code, name, false, url, bytes, hash);
        } catch (JSONException invalid) {
            throw new Invalid();
        }
    }

    boolean newerThan(long installed) {
        return code > installed;
    }
}
