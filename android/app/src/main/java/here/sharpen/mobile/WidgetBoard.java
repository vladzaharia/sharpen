package here.sharpen.mobile;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.text.Spanned;
import android.text.TextPaint;
import android.text.TextUtils;
import android.text.style.RelativeSizeSpan;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.WidgetSurface.Bar;
import here.sharpen.mobile.WidgetSurface.Row;
import java.util.ArrayList;
import java.util.List;

/** The lettering and the slanted pieces of a face. A launcher cannot load the font or lean a view, so each is a small picture. */
final class WidgetBoard {
    /** The board's edge rises five degrees to the right. */
    static final float SLOPE = 0.0875f;
    /** The slats of a bar lean nine degrees. */
    private static final float LEAN = 0.158f;
    static final float CAP = 0.686f;
    static final int RADIUS = 22;
    private static Typeface word, lede;

    /** One line or two of words, and how far the picture reaches below the first baseline. */
    record Lettering(Bitmap image, int below) {}

    private WidgetBoard() {}

    static float density(Context context) { return context.getResources().getDisplayMetrics().density; }

    static void text(RemoteViews views, int id, CharSequence line, float size) {
        views.setTextViewText(id, line);
        views.setViewVisibility(id, line.length() == 0 ? View.GONE : View.VISIBLE);
        if (size > 0) views.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_SP, size);
    }

    static int sweater(Context context, Plan plan) {
        if (plan == null || !BuildConfig.PRODUCT.equals("stride")) return 0;
        String jersey = GameLabels.jersey(context, plan.jersey());
        if (jersey.equalsIgnoreCase(context.getString(R.string.dark_jersey))) return R.drawable.widget_dark_jersey;
        if (jersey.equalsIgnoreCase(context.getString(R.string.light_jersey))) return R.drawable.widget_light_jersey;
        return 0;
    }

    // Widths here are in sp. Prefer a shorter whole fact over a clipped time or a partial count.
    static float fitted(String value, int size, float space, boolean bold) {
        if (value.isEmpty()) return size;
        return Math.min(size, (space - 2) * 100 / measured(value, 100, bold));
    }

    private static float measured(String value, float size, boolean bold) {
        return width(value, size, Typeface.create("sans-serif-condensed", bold ? Typeface.BOLD : Typeface.NORMAL));
    }

    /** The width of the plain words on signs, rows and buttons. */
    static float plain(String value, float size) {
        // Measured large: at a few pixels the advances round and the words come out short.
        return width(value, size * 10, Typeface.create("sans-serif-medium", Typeface.NORMAL)) / 10;
    }

    private static float width(String value, float size, Typeface face) {
        Paint paint = new Paint();
        paint.setTypeface(face);
        paint.setTextSize(size);
        return paint.measureText(value);
    }

    private static synchronized Typeface face(Context context, boolean large) {
        if (word == null) {
            word = new Typeface.Builder(context.getAssets(), "archivo.ttf")
                    .setFontVariationSettings("'wght' 900, 'wdth' 62").build();
            lede = new Typeface.Builder(context.getAssets(), "archivo.ttf")
                    .setFontVariationSettings("'wght' 750, 'wdth' 88").build();
        }
        return large ? word : lede;
    }

    private static TextPaint pen(Context context, boolean large, float size) {
        TextPaint pen = new TextPaint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        pen.setTypeface(face(context, large));
        pen.setTextSize(size);
        if (large) pen.setLetterSpacing(-0.014f);
        return pen;
    }

    // Draw one line, with a smaller qualifier where a span asks for it. A null canvas only measures.
    private static float line(Canvas canvas, TextPaint pen, CharSequence value, float x, float y) {
        float size = pen.getTextSize();
        for (int start = 0, end; start < value.length(); start = end) {
            end = value.length();
            float scale = 1;
            if (value instanceof Spanned spanned) {
                end = spanned.nextSpanTransition(start, end, RelativeSizeSpan.class);
                for (var span : spanned.getSpans(start, end, RelativeSizeSpan.class)) scale *= span.getSizeChange();
            }
            pen.setTextSize(size * scale);
            if (canvas != null) canvas.drawText(value, start, end, x, y, pen);
            x += pen.measureText(value, start, end);
        }
        pen.setTextSize(size);
        return x;
    }

    /** The largest size at which these words fit the width, one line or two. */
    static float largest(Context context, CharSequence value, float space, boolean large) {
        float widest = 1;
        for (CharSequence line : lines(value)) widest = Math.max(widest, line(null, pen(context, large, 100), line, 0, 0));
        return space * 100 / widest;
    }

    private static List<CharSequence> lines(CharSequence value) {
        int split = TextUtils.indexOf(value, '\n');
        return split < 0 ? List.of(value)
                : List.of(value.subSequence(0, split), value.subSequence(split + 1, value.length()));
    }

    /** Words that climb with the board's edge. The launcher colours the picture. */
    static Lettering lettering(Context context, CharSequence value, float size, boolean large, float room, boolean slanted) {
        float density = density(context);
        TextPaint pen = pen(context, large, size * density);
        List<CharSequence> lines = lines(value);
        float width = 1;
        for (CharSequence line : lines) width = Math.max(width, line(null, pen, line, 0, 0));
        float step = pen.getTextSize() * 0.82f;
        int above = (int) Math.ceil(pen.getTextSize() * 0.78f + step * (lines.size() - 1));
        int below = (int) Math.ceil(Math.max(0, Math.min(pen.getTextSize() * 0.24f, room * density)));
        int rise = slanted ? (int) Math.ceil(width * SLOPE) : 0;
        Bitmap image = Bitmap.createBitmap((int) Math.ceil(width) + 2, above + below + rise, Bitmap.Config.ALPHA_8);
        image.setDensity(context.getResources().getDisplayMetrics().densityDpi);
        Canvas canvas = new Canvas(image);
        canvas.setDensity(Bitmap.DENSITY_NONE);
        image.setDensity(context.getResources().getDisplayMetrics().densityDpi);
        if (slanted) canvas.skew(0, -SLOPE);
        for (int i = 0; i < lines.size(); ++i) {
            line(canvas, pen, lines.get(i), 1, rise + above - step * (lines.size() - 1 - i));
        }
        return new Lettering(image, below);
    }

    static void letters(RemoteViews views, int id, CharSequence words, Lettering lettering, int color) {
        views.setViewVisibility(id, lettering == null ? View.GONE : View.VISIBLE);
        if (lettering == null) views.setImageViewResource(id, 0);
        else views.setImageViewBitmap(id, lettering.image());
        views.setContentDescription(id, lettering == null ? null : words.toString().replace('\n', ' '));
        views.setInt(id, "setColorFilter", color);
    }

    /** The line below the edge: a sign and a name, or as many times as fit. */
    static Lettering foot(Context context, List<Row> pieces, float size, int paint, int words, float space, boolean slanted) {
        float density = density(context), room = space * density;
        List<Row> kept = kept(context, pieces, size, space);
        TextPaint pen = pen(context, false, size * density), value = pen(context, true, size * 1.4f * density);
        pen.setColor(words);
        value.setColor(paint);
        while (pen.getTextSize() > 9 * density && foot(null, context, kept, pen, value, 0, Float.MAX_VALUE) > room) {
            pen.setTextSize(pen.getTextSize() * 0.95f);
            value.setTextSize(value.getTextSize() * 0.95f);
        }
        float width = Math.min(room, foot(null, context, kept, pen, value, 0, room));
        int above = (int) Math.ceil(Math.max(pen.getTextSize(), value.getTextSize() * 0.75f));
        int below = (int) Math.ceil(pen.getTextSize() * 0.3f), rise = slanted ? (int) Math.ceil(width * SLOPE) : 0;
        Bitmap image = Bitmap.createBitmap((int) Math.ceil(width) + 2, above + below + rise, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(image);
        image.setDensity(context.getResources().getDisplayMetrics().densityDpi);
        if (slanted) canvas.skew(0, -SLOPE);
        foot(canvas, context, kept, pen, value, rise + above, room);
        return new Lettering(image, below);
    }

    /** As many of these as one line holds. */
    static List<Row> kept(Context context, List<Row> pieces, float size, float space) {
        float density = density(context), room = space * density;
        List<Row> kept = new ArrayList<>(pieces);
        TextPaint pen = pen(context, false, size * density), value = pen(context, true, size * 1.4f * density);
        while (kept.size() > 1 && foot(null, context, kept, pen, value, 0, Float.MAX_VALUE) > room) kept.remove(kept.size() - 1);
        return kept;
    }

    /** The same line in one column: the name over its time. */
    static Lettering stacked(Context context, Row piece, float size, int paint, int words, float space) {
        float density = density(context), room = space * density;
        boolean timed = !piece.value().isEmpty();
        TextPaint name = pen(context, false, size * density), value = pen(context, true, size * 1.6f * density);
        name.setTextSize(Math.max(9 * density, Math.min(name.getTextSize(), size * 0.96f * space / largestLine(context, piece.title(), size) * density)));
        if (timed) value.setTextSize(Math.min(value.getTextSize(), value.getTextSize() * room / line(null, value, piece.value(), 0, 0)));
        name.setColor(words);
        value.setColor(paint);
        CharSequence title = TextUtils.ellipsize(piece.title(), name, room, TextUtils.TruncateAt.END);
        float step = timed ? value.getTextSize() * 0.72f + 5 * density : 0;
        int rise = (int) Math.ceil(room * SLOPE), above = (int) Math.ceil(name.getTextSize() * 0.8f + step);
        int below = (int) Math.ceil(name.getTextSize() * 0.3f);
        Bitmap image = Bitmap.createBitmap((int) Math.ceil(room) + 2, above + below + rise, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(image);
        image.setDensity(context.getResources().getDisplayMetrics().densityDpi);
        canvas.skew(0, -SLOPE);
        line(canvas, name, title, 0, rise + above - step);
        if (timed) line(canvas, value, piece.value(), 0, rise + above);
        return new Lettering(image, below);
    }

    private static float largestLine(Context context, String value, float size) {
        return Math.max(1, line(null, pen(context, false, size), value, 0, 0));
    }

    private static float foot(Canvas canvas, Context context, List<Row> pieces, TextPaint pen, TextPaint value, float y, float room) {
        float x = 0, size = pen.getTextSize();
        for (Row piece : pieces) {
            if (x > 0) x += size * 1.1f;
            Drawable sign = piece.icon() == 0 ? null : context.getDrawable(piece.icon());
            if (sign != null) {
                int side = Math.round(size * 1.15f);
                if (canvas != null) {
                    sign.setTint(pen.getColor());
                    sign.setBounds(Math.round(x), Math.round(y - size * 0.36f - side / 2f),
                            Math.round(x) + side, Math.round(y - size * 0.36f + side / 2f));
                    sign.draw(canvas);
                }
                x += side + size * 0.4f;
            }
            CharSequence title = piece.value().isEmpty()
                    ? TextUtils.ellipsize(piece.title(), pen, Math.max(1, room - x), TextUtils.TruncateAt.END) : piece.title();
            x = line(canvas, pen, title, x, y);
            if (!piece.value().isEmpty()) {
                x += size * 0.4f;
                x = line(canvas, value, piece.value(), x, y);
            }
        }
        return x;
    }

    /** One slat per player, drill or set, or a continuous proportion for a long list. The words carry the exact count. */
    static Bitmap bar(Context context, Bar bar, int width, int height, int paint, boolean slanted) {
        float density = density(context), gap = 3 * density, high = height * density, all = width * density;
        int rise = slanted ? (int) Math.ceil(all * SLOPE) : 0;
        Bitmap image = Bitmap.createBitmap(Math.max(1, Math.round(all)), Math.round(high) + rise, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(image);
        image.setDensity(context.getResources().getDisplayMetrics().densityDpi);
        canvas.translate(0, rise);
        if (slanted) canvas.skew(0, -SLOPE);
        int total = 0, off = context.getColor(R.color.widget_off);
        for (int part : bar.parts()) total += part;
        Paint pen = new Paint(Paint.ANTI_ALIAS_FLAG);
        float lean = high * LEAN, room = all - lean - gap * (bar.parts().length - 1), x = 0;
        for (int i = 0; i < bar.parts().length; ++i) {
            float wide = room * bar.parts()[i] / Math.max(1, total);
            boolean lit = i >= bar.from() && i < bar.to();
            pen.setColor(lit ? paint : off);
            Path slat = new Path();
            slat.moveTo(x + lean, 0);
            slat.lineTo(x + lean + wide, 0);
            slat.lineTo(x + wide, high);
            slat.lineTo(x, high);
            slat.close();
            canvas.drawPath(slat, pen);
            if (bar.icons().length > i && wide > high * 0.8f) {
                Drawable sign = context.getDrawable(bar.icons()[i]);
                float side = high * 0.68f, left = x + (lean + wide - side) / 2, top = (high - side) / 2;
                sign.setTint(context.getColor(lit ? R.color.widget_ink : R.color.widget_snow));
                sign.setBounds(Math.round(left), Math.round(top), Math.round(left + side), Math.round(top + side));
                sign.draw(canvas);
            }
            x += wide + gap;
        }
        return image;
    }

    /** An evening: each slat with its sign, and its name and time under the place where it starts. */
    static Bitmap slats(Context context, Bar bar, int width, int height, float grown, int paint) {
        float density = density(context), gap = 3 * density, bars = 22 * density, all = width * density;
        Bitmap image = Bitmap.createBitmap(Math.round(all), Math.round(height * density), Bitmap.Config.ARGB_8888);
        image.setDensity(context.getResources().getDisplayMetrics().densityDpi);
        Canvas canvas = new Canvas(image);
        canvas.setDensity(Bitmap.DENSITY_NONE);
        Bitmap over = bar(context, bar, width, 22, paint, false);
        over.setDensity(Bitmap.DENSITY_NONE);
        canvas.drawBitmap(over, 0, 0, null);
        int total = 0, count = bar.parts().length;
        for (int part : bar.parts()) total += part;
        float room = all - bars * LEAN - gap * (count - 1), x = 0;
        TextPaint name = pen(context, false, 13 * grown * density), time = pen(context, true, 20 * grown * density);
        float[] starts = new float[count], wides = new float[count];
        for (int i = 0; i < count; ++i) {
            starts[i] = x;
            wides[i] = room * bar.parts()[i] / total;
            x += wides[i] + gap;
            Row row = bar.times().get(i);
            float free = wides[i] - (i == count - 1 ? 0 : 3 * density);
            name.setTextSize(Math.min(name.getTextSize(), name.getTextSize() * free / line(null, name, row.title(), 0, 0)));
            time.setTextSize(Math.min(time.getTextSize(), time.getTextSize() * free / line(null, time, row.value(), 0, 0)));
        }
        for (int i = 0; i < count; ++i) {
            Row row = bar.times().get(i);
            boolean lit = i >= bar.from() && i < bar.to();
            float first = bars + 7 * density + name.getTextSize() * 0.75f, second = first + 7 * density + time.getTextSize() * 0.7f;
            name.setColor(context.getColor(R.color.widget_soft));
            time.setColor(lit ? paint : context.getColor(R.color.widget_snow));
            // The last one ends with its slat.
            boolean last = i == count - 1;
            line(canvas, name, row.title(), last ? all - line(null, name, row.title(), 0, 0) - 1 : starts[i], first);
            line(canvas, time, row.value(), last ? all - line(null, time, row.value(), 0, 0) - 1 : starts[i], second);
        }
        return image;
    }

    /** A drill's whole diagram on a board cut round above and on the slope below; {@code room} is what nothing covers. */
    static Bitmap diagram(Context context, Bitmap diagram, int width, int height, int room) {
        float density = Math.min(2, density(context)), wide = width * density, high = height * density, turn = RADIUS * density;
        Bitmap image = Bitmap.createBitmap(Math.round(wide), Math.round(high), Bitmap.Config.ARGB_8888);
        Path board = new Path();
        board.addRoundRect(0, 0, wide, high, new float[]{turn, turn, turn, turn, 0, 0, 0, 0}, Path.Direction.CW);
        Path below = new Path();
        below.moveTo(0, high);
        below.lineTo(wide, high - wide * SLOPE);
        below.lineTo(wide, high + 1);
        below.lineTo(0, high + 1);
        below.close();
        board.op(below, Path.Op.DIFFERENCE);
        Paint pen = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        pen.setColor(context.getColor(R.color.widget_ice));
        Canvas canvas = new Canvas(image);
        canvas.drawPath(board, pen);
        // Clear of the round corners, and all of it above the slope.
        float edge = 8 * density, across = wide - 2 * edge;
        float down = Math.max(1, Math.min(room * density, high - wide * SLOPE) - 2 * edge);
        float scale = Math.min(across / diagram.getWidth(), down / diagram.getHeight());
        Matrix place = new Matrix();
        place.setScale(scale, scale);
        place.postTranslate((wide - diagram.getWidth() * scale) / 2, edge + (down - diagram.getHeight() * scale) / 2);
        canvas.drawBitmap(diagram, place, pen);
        return image;
    }

    /** The same diagram as a small picture beside other words. */
    static Bitmap picture(Context context, Bitmap diagram, int width, int height) {
        float density = Math.min(2, density(context)), wide = width * density, high = height * density;
        Bitmap image = Bitmap.createBitmap(Math.round(wide), Math.round(high), Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(image);
        Paint pen = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        pen.setColor(context.getColor(R.color.widget_ice));
        canvas.drawRoundRect(0, 0, wide, high, 8 * density, 8 * density, pen);
        float scale = Math.min(wide / diagram.getWidth(), high / diagram.getHeight());
        Matrix place = new Matrix();
        place.setScale(scale, scale);
        place.postTranslate((wide - diagram.getWidth() * scale) / 2, (high - diagram.getHeight() * scale) / 2);
        canvas.drawBitmap(diagram, place, pen);
        return image;
    }

    /** The dark strap over a diagram, with the drill's name and minutes. */
    static Lettering strap(Context context, Row drill, float size, float inset, float space) {
        float density = density(context), pad = 10 * density, start = inset * density;
        TextPaint pen = pen(context, false, size * density), value = pen(context, false, size * density);
        pen.setColor(context.getColor(R.color.widget_snow));
        value.setColor(context.getColor(R.color.widget_plan));
        float room = space * density - start - 2 * pad, minutes = line(null, value, drill.value(), 0, 0) + pad;
        CharSequence title = TextUtils.ellipsize(drill.title(), pen, Math.max(1, room - minutes), TextUtils.TruncateAt.END);
        float words = line(null, pen, title, 0, 0), wide = start + words + minutes + pad, high = size * 2 * density;
        int rise = (int) Math.ceil(wide * SLOPE);
        Bitmap image = Bitmap.createBitmap((int) Math.ceil(wide + high * LEAN), (int) Math.ceil(high) + rise, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(image);
        image.setDensity(context.getResources().getDisplayMetrics().densityDpi);
        canvas.translate(0, rise);
        canvas.skew(0, -SLOPE);
        Paint ground = new Paint(Paint.ANTI_ALIAS_FLAG);
        ground.setColor(context.getColor(R.color.widget_ground));
        Path strap = new Path();
        strap.lineTo(wide + high * LEAN, 0);
        strap.lineTo(wide, high);
        strap.lineTo(0, high);
        strap.close();
        canvas.drawPath(strap, ground);
        float y = high / 2 + size * density * 0.35f;
        line(canvas, pen, title, start, y);
        line(canvas, value, drill.value(), start + words + pad, y);
        return new Lettering(image, 0);
    }
}
