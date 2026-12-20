package here.sharpen.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.net.Uri;
import android.os.Bundle;
import androidx.browser.customtabs.CustomTabsIntent;

/** Both Health Connect permission help actions open the same local explanation. */
public final class WorkoutPrivacyActivity extends Activity {
    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        new AlertDialog.Builder(this)
                .setTitle(R.string.workout_permission)
                .setMessage(getString(R.string.workout_data, getString(R.string.app_name)))
                .setPositiveButton(android.R.string.ok, null)
                .setNeutralButton(R.string.workout_policy, (dialog, which) -> {
                    try {
                        Uri policy = Uri.parse(Routes.publicUrl(Routes.AUTH, "/privacy"));
                        new CustomTabsIntent.Builder().build().launchUrl(this, policy);
                    } catch (ActivityNotFoundException ignored) {
                        // The full explanation above remains available without a browser.
                    }
                })
                .setOnDismissListener(dialog -> finish())
                .show();
    }
}
