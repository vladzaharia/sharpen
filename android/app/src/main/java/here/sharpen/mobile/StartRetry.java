package here.sharpen.mobile;

/**
 * A service worker may still be waking as the app starts, so the first load that cannot
 * connect is tried once more before the app says so.
 */
final class StartRetry {
    private boolean spent;

    boolean take() {
        if (spent) return false;
        spent = true;
        return true;
    }

    void finish() {
        spent = true;
    }
}
