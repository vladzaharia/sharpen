package here.sharpen.mobile;

/** Insets in physical pixels. Exclude only a hinge that hides a part of the window, never a crease. */
record WindowSpace(int left, int top, int right, int bottom) {
    private static final int COMPACT_HEIGHT_DP = 320;

    record Hinge(int start, int end, boolean vertical) {}

    WindowSpace fit(int width, int height, Hinge hinge, boolean rtl, float density) {
        if (hinge == null) return this;
        int start = hinge.vertical ? left : top;
        int end = hinge.vertical ? width - right : height - bottom;
        if (hinge.end <= start || hinge.start >= end || hinge.end < hinge.start) return this;
        int first = Math.max(0, hinge.start - start);
        int last = Math.max(0, end - hinge.end);
        if (first == 0 && last == 0) return this;
        if (hinge.vertical) {
            boolean leading = first > last || (first == last && !rtl);
            return leading ? new WindowSpace(left, top, width - hinge.start, bottom)
                    : new WindowSpace(hinge.end, top, right, bottom);
        }
        // Keep a usable tabletop editor above the fold before the keyboard takes the lower pane.
        boolean above = first >= last || first >= Math.round(COMPACT_HEIGHT_DP * density);
        return above ? new WindowSpace(left, top, right, height - hinge.start)
                : new WindowSpace(left, hinge.end, right, bottom);
    }
}
