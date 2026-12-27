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
import androidx.core.view.WindowCompat;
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
    /** Whether this WebView tells its page how much of it lies under the system bars. */
    boolean reachesTop;
    private int underClock;
    private int underBar;
    private int underLeft;
    private int underRight;
    private boolean typing;
    private Insets buttons = Insets.NONE;

    public SafeFrame(Context context) {
        super(context);
        activity = (ComponentActivity) context;
        setBackgroundResource(R.color.ground);
        setClipToPadding(false);
        reachesTop = passesInsets(context);
        tracker = new WindowInfoTrackerCallbackAdapter(WindowInfoTracker.getOrCreate(activity));
        ViewCompat.setOnApplyWindowInsetsListener(this, (view, insets) -> {
            Insets area = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            bars = new WindowSpace(area.left, area.top, area.right, area.bottom);
            typing = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom > 0;
            // Only navigation by buttons has something to tap at an edge; gestures have none.
            buttons = insets.getInsets(WindowInsetsCompat.Type.tappableElement());
            requestLayout();
            // The page is told of the strips it covers around this rectangle and of
            // nothing else, so no other inset is applied a second time.
            return underClock == 0 && underBar == 0 && underLeft == 0 && underRight == 0
                    ? WindowInsetsCompat.CONSUMED
                    : new WindowInsetsCompat.Builder()
                            .setInsets(WindowInsetsCompat.Type.displayCutout(),
                                    Insets.of(underLeft, 0, underRight, 0))
                            .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, underClock, 0, 0))
                            .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, underBar))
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
        // A flexible screen shows through its fold, so half open it keeps the whole window.
        for (DisplayFeature feature : info.getDisplayFeatures()) {
            if (feature instanceof FoldingFeature fold
                    && fold.getOcclusionType() == FoldingFeature.OcclusionType.FULL) {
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
        // The page alone reaches under the clock, the gesture bar and the camera at a side.
        // It stays clear of
        // navigation buttons, which nothing keeps readable over a page. A pane that ends
        // short of an edge, as at a fold, has neither over it, and native views stay clear
        // of both. A keyboard shortens the page.
        View web = findViewById(R.id.web);
        boolean reaches = reachesTop && web != null;
        int under = reaches && space.top() == bars.top() ? space.top() : 0;
        int below = reaches && !typing && buttons.bottom == 0 && space.bottom() == bars.bottom()
                ? space.bottom() : 0;
        int left = reaches && buttons.left == 0 && space.left() == bars.left() ? space.left() : 0;
        int right = reaches && buttons.right == 0 && space.right() == bars.right() ? space.right() : 0;
        if (web != null) {
            ((LayoutParams) web.getLayoutParams()).topMargin = -under;
            ((LayoutParams) web.getLayoutParams()).bottomMargin = -below;
            ((LayoutParams) web.getLayoutParams()).leftMargin = -left;
            ((LayoutParams) web.getLayoutParams()).rightMargin = -right;
        }
        // The start page has nothing to read and fills the window, as the system's own does before it.
        View start = findViewById(R.id.start);
        if (start != null) ((LayoutParams) start.getLayoutParams())
                .setMargins(-space.left(), -space.top(), -space.right(), -space.bottom());
        // The words of a page that did not come stand on the same colour, clear of the system's signs.
        View recovery = findViewById(R.id.recovery);
        if (recovery != null) {
            ((LayoutParams) recovery.getLayoutParams()).setMargins(-space.left(), -space.top(), -space.right(), 0);
            pad(findViewById(R.id.problem), space.left(), space.top(), space.right());
            View actions = findViewById(R.id.recovery_actions);
            int side = getResources().getDimensionPixelSize(R.dimen.recovery_side);
            pad(actions, side + space.left(), actions.getPaddingTop(), side + space.right());
        }
        boolean colored = recovery != null && recovery.getVisibility() == VISIBLE;
        // With no page under the clock its signs stand on the dark ground.
        if (under == 0 && underClock > 0 && !colored)
            WindowCompat.getInsetsController(activity.getWindow(), this).setAppearanceLightStatusBars(false);
        if (under != underClock || below != underBar || left != underLeft || right != underRight) {
            underClock = under;
            underBar = below;
            underLeft = left;
            underRight = right;
            post(this::requestApplyInsets);
        }
        super.onMeasure(width, height);
    }

    private static void pad(View view, int left, int top, int right) {
        if (view.getPaddingLeft() != left || view.getPaddingTop() != top || view.getPaddingRight() != right)
            view.setPadding(left, top, right, view.getPaddingBottom());
    }
}
