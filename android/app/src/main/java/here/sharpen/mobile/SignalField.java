package here.sharpen.mobile;

import android.animation.ValueAnimator;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.res.Resources;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.util.AttributeSet;
import android.view.View;
import android.view.animation.AccelerateDecelerateInterpolator;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;

/** The app's colour down to the ice's edge, with its mark and its text as large as it fits. */
@SuppressLint("AppCompatCustomView")
public final class SignalField extends TextView {
    /** Where the blade rests and how far it runs while the app tries again, as on the start page. */
    private static final float REST = 0.36f, FAR = 0.62f, LENGTH = 0.34f;
    /** The mark's part of its picture, and a line's height in parts of its letters. */
    private static final float INK = 0.49f, LINE = 0.86f;
    private static final long GLIDE = 1500;

    private final Paint field = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint words = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path shape = new Path();
    private final Drawable mark;
    private final float density;
    private final ValueAnimator glide = ValueAnimator.ofFloat(REST, FAR, REST, 0.04f, REST);
    private final int side;
    private boolean low;

    public SignalField(Context context, AttributeSet attributes) {
        super(context, attributes);
        density = getResources().getDisplayMetrics().density;
        side = getResources().getDimensionPixelSize(R.dimen.recovery_side);
        field.setColor(context.getColor(R.color.accent));
        words.setColor(context.getColor(R.color.widget_ink));
        words.setTypeface(face(context, 900, 66));
        mark = context.getDrawable(R.drawable.start_mark);
        glide.setDuration(GLIDE);
        glide.setRepeatCount(ValueAnimator.INFINITE);
        glide.setInterpolator(new AccelerateDecelerateInterpolator());
        glide.addUpdateListener(step -> invalidate());
    }

    /** The web pages' heading typeface, so this page reads like the one that follows. */
    static Typeface face(Context context, int weight, int width) {
        return new Typeface.Builder(context.getAssets(), "archivo.ttf")
                .setFontVariationSettings("'wght' " + weight + ", 'wdth' " + width).build();
    }

    /** Lower while a game stands under it. */
    void low(boolean value) {
        if (low == value) return;
        low = value;
        requestLayout();
        invalidate();
    }

    void trying(boolean on) {
        if (on && ValueAnimator.areAnimatorsEnabled()) glide.start();
        else glide.cancel();
        invalidate();
    }

    @Override protected void onDetachedFromWindow() {
        glide.cancel();
        super.onDetachedFromWindow();
    }

    /** The fewest pixels the text needs across, broken into at most this many lines. */
    private List<String> lines(int most) {
        String[] parts = getText().toString().trim().split("\\s+");
        float limit = 0;
        for (String part : parts) limit = Math.max(limit, words.measureText(part));
        while (true) {
            List<String> lines = new ArrayList<>();
            for (String part : parts) {
                String longer = lines.isEmpty() ? part : lines.get(lines.size() - 1) + " " + part;
                if (!lines.isEmpty() && words.measureText(longer) <= limit) lines.set(lines.size() - 1, longer);
                else lines.add(part);
            }
            if (lines.size() <= most) return lines;
            limit *= 1.02f;
        }
    }

    /** Chooses the lines that let the letters stand largest, and sets their size. */
    private List<String> fit(int width) {
        float wide = Math.min(width - getPaddingLeft() - getPaddingRight() - 2 * side, 560 * density);
        float high = Resources.getSystem().getDisplayMetrics().heightPixels * (low ? 0.16f : 0.36f);
        List<String> best = List.of();
        float size = 0;
        for (int most = 1; most <= 4; most++) {
            words.setTextSize(100);
            List<String> lines = lines(most);
            float longest = 1;
            for (String line : lines) longest = Math.max(longest, words.measureText(line));
            float fits = Math.min(100 * wide / longest, high / lines.size());
            if (fits > size) {
                size = fits;
                best = lines;
            }
        }
        words.setTextSize(size);
        return best;
    }

    private float ink() {
        return (low ? 44 : 96) * density;
    }

    @Override protected void onMeasure(int width, int height) {
        int across = MeasureSpec.getSize(width);
        int needed = Math.round(getPaddingTop() + 20 * density + ink() + 20 * density
                + fit(across).size() * words.getTextSize() * LINE + words.getTextSize() * 0.2f + 36 * density);
        setMeasuredDimension(across, MeasureSpec.getMode(height) == MeasureSpec.EXACTLY
                ? Math.max(needed, MeasureSpec.getSize(height)) : needed);
    }

    @Override protected void onDraw(Canvas canvas) {
        float width = getWidth(), slope = WidgetBoard.SLOPE, foot = getHeight() - 24 * density;
        shape.rewind();
        shape.lineTo(width, 0);
        shape.lineTo(width, foot - width * slope);
        shape.lineTo(0, foot);
        shape.close();
        canvas.drawPath(shape, field);
        float left = width * (glide.isRunning() ? (float) glide.getAnimatedValue() : REST), end = left + width * LENGTH;
        float top = foot + 7 * density, thick = 9 * density;
        shape.rewind();
        shape.moveTo(left, top - left * slope);
        shape.lineTo(end, top - end * slope);
        shape.lineTo(end, top - end * slope + thick);
        shape.lineTo(left, top - left * slope + thick);
        shape.close();
        canvas.drawPath(shape, field);

        float start = getPaddingLeft() + side;
        int box = Math.round(ink() / INK), spare = Math.round((box - ink()) / 2);
        int x = Math.round(start) - spare, y = Math.round(getPaddingTop() + 20 * density) - spare;
        mark.setBounds(x, y, x + box, y + box);
        mark.draw(canvas);

        List<String> lines = fit(getWidth());
        canvas.save();
        canvas.translate(0, foot - 12 * density - words.getTextSize() * 0.2f);
        canvas.skew(0, -slope);
        for (int index = 0; index < lines.size(); index++) {
            canvas.drawText(lines.get(index), start, -(lines.size() - 1 - index) * words.getTextSize() * LINE, words);
        }
        canvas.restore();
    }

    /** Whether the colour still lies under the clock once the page is scrolled this far. */
    boolean underClock(int scrolled) {
        return getHeight() == 0 || scrolled + getPaddingTop() < getHeight() - getWidth() * WidgetBoard.SLOPE;
    }

    static SignalField of(View recovery) {
        return recovery.findViewById(R.id.problem);
    }
}
