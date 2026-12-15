package here.sharpen.mobile;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.CalendarContract;
import java.net.URI;

/** Acknowledge Calendar's result request separately from the long-lived singleTask activity. */
public final class CalendarEventActivity extends Activity {
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        String url = target(new Routes(BuildConfig.PRODUCT), getIntent());
        if (url != null) {
            // Never forward the caller's extras, flags, grants or content URI.
            startActivity(new Intent(this, MainActivity.class).setAction(Intent.ACTION_VIEW).setData(Uri.parse(url)));
            setResult(RESULT_OK);
        }
        finish();
    }

    static String target(Routes routes, Intent request) {
        if (request == null || !CalendarContract.ACTION_HANDLE_CUSTOM_EVENT.equals(request.getAction())) return null;
        String data = request.getDataString();
        if (data == null || !data.matches("content://com\\.android\\.calendar/events/[0-9]{1,19}")) return null;
        URI uri = Routes.https(request.getStringExtra(CalendarContract.EXTRA_CUSTOM_APP_URI));
        if (!routes.app(uri) || !GameTarget.marked(routes, uri)) return null;
        return uri.toString();
    }
}
