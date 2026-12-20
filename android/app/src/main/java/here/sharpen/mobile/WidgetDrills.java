package here.sharpen.mobile;

import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import here.sharpen.mobile.DeviceMessage.Favorite;
import here.sharpen.mobile.DeviceMessage.Ice;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Only match diagrams from the packaged public OnIce catalog. A saved plan may outlive a catalog. */
final class WidgetDrills {
    private static JSONArray catalog;

    private WidgetDrills() {}

    static synchronized JSONArray catalog(AssetManager assets) {
        if (catalog != null) return catalog;
        try (InputStreamReader reader = new InputStreamReader(assets.open("drills/catalog.json"), StandardCharsets.UTF_8)) {
            StringBuilder text = new StringBuilder();
            char[] chunk = new char[4096];
            for (int read; (read = reader.read(chunk)) > 0;) text.append(chunk, 0, read);
            catalog = new JSONArray(text.toString());
        } catch (IOException | JSONException unavailable) {
            catalog = new JSONArray();
        }
        return catalog;
    }

    static String first(JSONArray drills, Ice ice) {
        String title = ice.drills().get(0);
        String setup = ice.people() + (ice.goalie() ? "g" : "s");
        JSONObject first = null;
        for (int i = 0; i < drills.length(); i++) {
            JSONObject item = drills.optJSONObject(i);
            if (item != null && title.equals(item.optString("title"))) {
                if (first != null) return "";
                first = item;
            }
        }
        JSONObject diagrams = first == null ? null : first.optJSONObject("setups");
        return diagrams == null ? "" : diagrams.optString(setup, "");
    }

    static JSONObject favorite(JSONArray drills, Favorite saved) {
        JSONObject item = drills.optJSONObject(saved.drill());
        return item != null && saved.title().equals(item.optString("title")) ? item : null;
    }

    static Bitmap diagram(AssetManager assets, String key) {
        if (!key.matches("[a-z][0-9]{1,3}")) return null;
        try (InputStream input = assets.open("drills/" + key + ".webp")) {
            // One shared bitmap for every size, including hosts with a small RemoteViews budget.
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inSampleSize = 2;
            return BitmapFactory.decodeStream(input, null, options);
        } catch (IOException unavailable) {
            return null;
        }
    }
}
