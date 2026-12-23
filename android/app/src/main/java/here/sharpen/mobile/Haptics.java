package here.sharpen.mobile;

import android.annotation.SuppressLint;
import android.os.Build;
import android.os.SystemClock;
import android.view.HapticFeedbackConstants;
import android.view.View;

/** View feedback follows the phone's touch feedback setting and needs no permission. */
final class Haptics {
    private static final long GAP = 50;
    private static final long AGAIN = 250;
    private long last = -GAP;

    /** At most 20 a second; the rest are dropped. */
    boolean admits(long now) {
        if (now - last < GAP) return false;
        last = now;
        return true;
    }

    /** -1 for a kind this app does not know. */
    @SuppressLint("InlinedApi") // Lint does not follow the version passed in.
    static int effect(String kind, int sdk) {
        return switch (kind) {
            case "tick" -> HapticFeedbackConstants.CLOCK_TICK;
            case "light" -> HapticFeedbackConstants.VIRTUAL_KEY;
            case "success" -> sdk >= Build.VERSION_CODES.R
                    ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.CONTEXT_CLICK;
            case "failure" -> sdk >= Build.VERSION_CODES.R
                    ? HapticFeedbackConstants.REJECT : HapticFeedbackConstants.LONG_PRESS;
            case "time" -> HapticFeedbackConstants.LONG_PRESS;
            default -> -1;
        };
    }

    void play(View view, String kind) {
        int effect = effect(kind, Build.VERSION.SDK_INT);
        if (effect < 0 || !admits(SystemClock.uptimeMillis())) return;
        view.performHapticFeedback(effect);
        if (kind.equals("time")) view.postDelayed(() -> view.performHapticFeedback(effect), AGAIN);
    }
}
