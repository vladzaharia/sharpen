package here.sharpen.mobile;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.graphics.Rect;
import android.view.View;
import android.widget.FrameLayout;
import androidx.activity.ComponentActivity;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.util.Consumer;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebViewCompat;
import androidx.window.java.layout.WindowInfoTrackerCallbackAdapter;
import androidx.window.layout.DisplayFeature;
import androidx.window.layout.FoldingFeature;
import androidx.window.layout.WindowInfoTracker;
import androidx.window.layout.WindowLayoutInfo;

final class SafeFrame extends FrameLayout {
    private final ComponentActivity activity;
    private final WindowInfoTrackerCallbackAdapter tracker;
    private final Consumer<WindowLayoutInfo> layout = this::layoutChanged;
    private WindowSpace bars = new WindowSpace(0, 0, 0, 0);
    private WindowSpace.Hinge hinge;
    /** Whether this WebView tells its page how much of it lies under the clock. */
    boolean reachesTop;
    private int underClock;

    public SafeFrame(Context context) {
        super(context);
        activity = (ComponentActivity) context;
        setBackgroundResource(R.color.canvas);
        setClipToPadding(false);
        reachesTop = passesInsets(context);
        tracker = new WindowInfoTrackerCallbackAdapter(WindowInfoTracker.getOrCreate(activity));
        ViewCompat.setOnApplyWindowInsetsListener(this, (view, insets) -> {
            Insets area = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            bars = new WindowSpace(area.left, area.top, area.right, area.bottom);
            requestLayout();
            // The page is told of the strip it covers above this rectangle and of nothing
            // else, so no other inset is applied a second time.
            Insets top = Insets.of(0, underClock, 0, 0);
            return underClock == 0 ? WindowInsetsCompat.CONSUMED : new WindowInsetsCompat.Builder()
                    .setInsets(WindowInsetsCompat.Type.statusBars(), top)
                    .build();
        });
    }

    /** From 144 a WebView reports system insets to CSS wherever it sits in the window. */
    private static boolean passesInsets(Context context) {
        PackageInfo engine = WebViewCompat.getCurrentWebViewPackage(context);
        if (engine == null || engine.versionName == null) return false;
        String major = engine.versionName.split("\\.", 2)[0];
        return major.matches("\\d{1,6}") && Integer.parseInt(major) >= 144;
    }

    void start() {
        tracker.addWindowLayoutInfoListener(activity, ContextCompat.getMainExecutor(activity), layout);
        requestApplyInsets();
    }

    void stop() {
        tracker.removeWindowLayoutInfoListener(layout);
    }

    private void layoutChanged(WindowLayoutInfo info) {
        WindowSpace.Hinge next = null;
        for (DisplayFeature feature : info.getDisplayFeatures()) {
            if (feature instanceof FoldingFeature fold && (fold.isSeparating()
                    || fold.getOcclusionType() == FoldingFeature.OcclusionType.FULL)) {
                Rect rect = fold.getBounds();
                next = fold.getOrientation() == FoldingFeature.Orientation.VERTICAL
                        ? new WindowSpace.Hinge(rect.left, rect.right, true)
                        : new WindowSpace.Hinge(rect.top, rect.bottom, false);
                break;
            }
        }
        setHinge(next);
    }

    void setHinge(WindowSpace.Hinge next) {
        hinge = next;
        requestLayout();
    }

    @Override protected void onMeasure(int width, int height) {
        // Choose the pane from the incoming window, before measuring the WebView. Fitting
        // padding in onSizeChanged would clip a child already measured for the old posture.
        WindowSpace space = bars.fit(MeasureSpec.getSize(width), MeasureSpec.getSize(height),
                hinge, getLayoutDirection() == View.LAYOUT_DIRECTION_RTL,
                getResources().getDisplayMetrics().density);
        setPadding(space.left(), space.top(), space.right(), space.bottom());
        // The page alone reaches up under the clock. A pane that starts lower, as below a
        // fold, has no clock over it, and native views stay clear of it.
        View web = findViewById(R.id.web);
        int under = reachesTop && web != null && space.top() == bars.top() ? space.top() : 0;
        if (web != null) ((LayoutParams) web.getLayoutParams()).topMargin = -under;
        if (under != underClock) {
            underClock = under;
            post(this::requestApplyInsets);
        }
        super.onMeasure(width, height);
    }
}
