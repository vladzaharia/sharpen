package here.sharpen.mobile;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;

/** Short-lived PKCE state survives the OS reclaiming the app behind the browser. */
final class SignInStore implements SignIn.Store {
    private final SharedPreferences prefs;

    SignInStore(Context context) {
        prefs = context.getSharedPreferences("browser-return", Context.MODE_PRIVATE);
    }

    @Override public SignIn.Pending read() {
        String state = prefs.getString("state", null);
        String verifier = prefs.getString("verifier", null);
        return state == null || verifier == null ? null
                : new SignIn.Pending(state, verifier, prefs.getLong("created", 0));
    }

    @SuppressLint("ApplySharedPref")
    @Override public boolean save(SignIn.Pending value) {
        return prefs.edit().putString("state", value.state()).putString("verifier", value.verifier())
                .putLong("created", value.created()).commit();
    }

    @SuppressLint("ApplySharedPref")
    @Override public boolean clear() {
        return prefs.edit().clear().commit();
    }
}
