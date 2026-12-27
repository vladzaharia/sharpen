package here.sharpen.mobile;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.drawable.Drawable;
import android.view.View;
import android.view.animation.AccelerateDecelerateInterpolator;
import android.view.animation.DecelerateInterpolator;

/** The app's colour with its mark, over the ice's edge, until a page stands. */
final class StartPage extends View {
    /** The edge's right end and the blade under it, as parts of the page. */
    private static final float EDGE = 0.838f, LENGTH = 0.34f, REST = 0.36f, FAR = 0.62f;
    /** The mark's width of the page and of its picture. The system shows it no larger than it is drawn there. */
    private static final float SHARE = 0.55f, INK = 0.49f, TALL = 0.4f;
    private static final long PATIENCE = 900, GLIDE = 1500, LEAVE = 180, GROW = 320;

    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path shape = new Path();
    private final Drawable mark;
    private final float density;
    private final ValueAnimator grow = ValueAnimator.ofFloat(0, 1);
    private final ValueAnimator glide = ValueAnimator.ofFloat(REST, FAR, REST, 0.04f, REST);

    StartPage(Context context) {
        super(context);
        setId(R.id.start);
        setContentDescription(context.getString(R.string.loading, context.getString(R.string.app_name)));
        paint.setColor(context.getColor(R.color.accent));
        mark = context.getDrawable(R.drawable.start_mark);
        density = context.getResources().getDisplayMetrics().density;
        grow.setDuration(GROW);
        grow.setInterpolator(new DecelerateInterpolator(2));
        grow.addUpdateListener(step -> invalidate());
        glide.setDuration(GLIDE * 2);
        glide.setStartDelay(PATIENCE);
        glide.setRepeatCount(ValueAnimator.INFINITE);
        glide.setInterpolator(new AccelerateDecelerateInterpolator());
        glide.addUpdateListener(step -> invalidate());
    }

    void arrive() {
        animate().cancel();
        setAlpha(1);
        setVisibility(VISIBLE);
    }

    void leave(Runnable gone) {
        if (getVisibility() != VISIBLE) {
            gone.run();
            return;
        }
        animate().alpha(0).setDuration(LEAVE).withEndAction(() -> {
            setVisibility(GONE);
            gone.run();
        });
    }

    void drop() {
        animate().cancel();
        setVisibility(GONE);
    }

    /** The system leaves the mark small; here it takes its size. */
    @Override protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        grow.start();
    }

    /** The blade runs along the edge only while somebody waits for it. */
    @Override public void onVisibilityAggregated(boolean visible) {
        super.onVisibilityAggregated(visible);
        if (visible && ValueAnimator.areAnimatorsEnabled()) glide.start();
        else glide.cancel();
    }

    @Override protected void onDraw(Canvas canvas) {
        canvas.drawColor(getContext().getColor(R.color.ground));
        float width = getWidth(), height = getHeight(), rise = width * WidgetBoard.SLOPE;
        // A wide, low window has less of the ground, but always enough for the blade.
        float right = Math.min(height * EDGE, height - rise - 24 * density);
        shape.rewind();
        shape.lineTo(width, 0);
        shape.lineTo(width, right);
        shape.lineTo(0, right + rise);
        shape.close();
        canvas.drawPath(shape, paint);
        float left = width * (glide.isRunning() ? (float) glide.getAnimatedValue() : REST), end = left + width * LENGTH;
        float thick = 9 * density, gap = 7 * density;
        float from = right + rise - left * WidgetBoard.SLOPE + gap, to = right + rise - end * WidgetBoard.SLOPE + gap;
        shape.rewind();
        shape.moveTo(left, from);
        shape.lineTo(end, to);
        shape.lineTo(end, to + thick);
        shape.lineTo(left, from + thick);
        shape.close();
        canvas.drawPath(shape, paint);
        // It begins exactly where and as large as the system's own start page has it.
        float size = getResources().getDimension(R.dimen.start_mark), full = Math.min(width * SHARE, height * TALL) / INK;
        int half = Math.round(size + (Math.max(size, full) - size) * (float) grow.getAnimatedValue()) / 2;
        int x = getWidth() / 2, y = getHeight() / 2;
        mark.setBounds(x - half, y - half, x + half, y + half);
        mark.draw(canvas);
    }
}
