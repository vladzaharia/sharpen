package here.sharpen.mobile;

/** Insets in physical pixels. Exclude only a separating hinge, never a flat crease. */
record WindowSpace(int left, int top, int right, int bottom) {
    record Hinge(int start, int end, boolean vertical) {}

    WindowSpace fit(int width, int height, Hinge hinge, boolean rtl) {
        if (hinge == null) return this;
        int start = hinge.vertical ? left : top;
        int end = hinge.vertical ? width - right : height - bottom;
        if (hinge.start <= start || hinge.end >= end || hinge.end < hinge.start) return this;
        int first = hinge.start - start;
        int last = end - hinge.end;
        boolean leading = first > last || (first == last && !(rtl && hinge.vertical));
        if (hinge.vertical) {
            return leading ? new WindowSpace(left, top, width - hinge.start, bottom)
                    : new WindowSpace(hinge.end, top, right, bottom);
        }
        return leading ? new WindowSpace(left, top, right, height - hinge.start)
                : new WindowSpace(left, hinge.end, right, bottom);
    }
}
