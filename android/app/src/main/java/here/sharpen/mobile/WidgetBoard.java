package here.sharpen.mobile;

import android.app.PendingIntent;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.text.format.DateFormat;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.RemoteViews;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Roll;
import java.util.StringJoiner;

/** The same game-day card in a horizontal split or a stack for narrow launcher cells. */
record WidgetBoard(Context context, Plan plan, String title, WidgetCard card, PendingIntent open, PendingIntent action) {
    private int px(int dp) {
        return Math.round(dp * context.getResources().getDisplayMetrics().density);
    }

    static void text(RemoteViews views, int id, CharSequence line, float size) {
        views.setTextViewText(id, line);
        views.setViewVisibility(id, line.length() == 0 ? View.GONE : View.VISIBLE);
        if (size > 0) views.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_SP, size);
    }

    // Only the rail is an image. One segment per expected player, or a continuous
    // proportion for larger rosters. The words above always carry the exact count.
    static Bitmap rail(Context context, int completed, int total, int pixels, int gap) {
        int size = Math.min(pixels, 1200);
        Bitmap image = Bitmap.createBitmap(size, 1, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(image);
        Paint paint = new Paint();
        int ink = context.getColor(R.color.widget_ink);
        if (total > 20) {
            image.eraseColor(0x40000000);
            paint.setColor(ink);
            canvas.drawRect(0, 0, (float) size * completed / total, 1, paint);
        } else {
            for (int i = 0; i < total; ++i) {
                int start = i * (size + gap) / total;
                int end = (i + 1) * (size + gap) / total - gap;
                paint.setColor(i < completed ? ink : 0x40000000);
                canvas.drawRect(start, 0, end, 1, paint);
            }
        }
        return image;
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

    static float measured(String value, float size, boolean bold) {
        Paint paint = new Paint();
        paint.setTypeface(Typeface.create("sans-serif-condensed", bold ? Typeface.BOLD : Typeface.NORMAL));
        paint.setTextSize(size);
        return paint.measureText(value);
    }

    RemoteViews fit(int width, int height) {
        // Match the 18dp cut and 46:54 layout weights in game_widget.xml.
        boolean wide = width >= 240;
        int panel = wide ? Math.round((width - 18) * 0.46f) : width;
        int side = wide ? width - panel - 18 : width;
        float scale = Math.max(1, context.getResources().getConfiguration().fontScale);
        int available = Math.round(height / scale);
        boolean example = open == null;
        boolean button = (example ? card.action() != 0 : action != null) && available >= (wide ? 132 : 190);
        boolean stamp = wide && card.phase().isEmpty() && !card.hint().isEmpty()
                && available >= (button ? 155 : 104);
        RemoteViews views = new RemoteViews(context.getPackageName(),
                wide ? R.layout.game_widget : R.layout.game_widget_compact);
        // Draw only the exposed corners. XML clipToOutline does not reach pre-12 launchers.
        boolean full = !wide && available < 74;
        views.setInt(R.id.widget_score, "setBackgroundResource", full ? R.drawable.widget_score_full
                : wide ? R.drawable.widget_score_side : R.drawable.widget_score_top);
        views.setViewVisibility(R.id.widget_facts, full ? View.GONE : View.VISIBLE);
        score(views, wide, panel, available, scale, stamp);
        facts(views, wide, side, available, scale, stamp, button);
        if (!example) {
            views.setOnClickPendingIntent(R.id.widget, open);
            views.setOnClickPendingIntent(R.id.widget_action, button ? action : null);
        }
        return views;
    }

    private void score(RemoteViews views, boolean wide, int panel, int height, float scale, boolean stamp) {
        views.setTextColor(R.id.widget_value, context.getColor(R.color.widget_ink));
        boolean count = !card.caption().isEmpty();
        boolean clock = !card.phase().isEmpty();
        // Put the qualifier beside the count when the goalie line needs the next row.
        int stacked = wide ? 64 : card.arrivals() == null ? 94 : 150;
        boolean inline = count && height < stacked;
        int inset = panel < 145 ? 9 : 14;
        int edge = !wide ? 5 : height < 105 ? 4 : height < 145 ? 8 : 12;
        if (wide) edge = Math.max(edge, (height - (clock ? 122 : 154)) / 2);
        int end = !wide ? inset : clock || count ? 0 : 6;
        views.setViewPadding(R.id.widget_score, px(inset), px(edge), px(end), px(edge));

        int space = panel - inset - end;
        float room = space / scale;
        int label = wide && height >= 135 ? 18 : height >= 120 ? 15 : 13;
        text(views, R.id.widget_phase, card.phase(), fitted(card.phase(), label, room, true));
        views.setInt(R.id.widget_value, "setMaxLines", clock || count ? 1 : 2);
        views.setInt(R.id.widget_value, "setGravity",
                count && !inline ? Gravity.CENTER_HORIZONTAL | Gravity.BOTTOM : Gravity.CENTER);
        text(views, R.id.widget_value, card.displayValue(inline), 0);
        text(views, R.id.widget_caption, inline ? "" : card.caption(), fitted(card.caption(), label, room, true));

        boolean hint = !stamp && (!clock || height >= (wide ? 82 : 120));
        int note = wide && height >= 135 ? 14 : 12;
        float noteSize = fitted(card.hint(), note, room, false);
        // A free-form rink name may be long. Keep it legible and read the whole thing with TalkBack.
        if (plan != null && card.hint().equals(plan.place())) noteSize = Math.max(11, noteSize);
        text(views, R.id.widget_hint, hint ? card.hint() : "", noteSize);
        Roll arrivals = card.arrivals();
        boolean bar = wide && height >= 106 && arrivals != null && arrivals.expected() > 0;
        views.setViewVisibility(R.id.widget_arrivals, bar ? View.VISIBLE : View.GONE);
        if (bar) {
            views.setViewPadding(R.id.widget_arrivals, 0, 0, px(7), 0);
            views.setImageViewBitmap(R.id.widget_arrivals, rail(context, arrivals.arrived(),
                    arrivals.expected(), px(space - 7), px(2)));
        } else views.setImageViewResource(R.id.widget_arrivals, 0);
    }

    private String detail(boolean multi, int body, float room) {
        String line = card.detail();
        if (plan == null || fitted(line, body, room, true) >= body) return line;
        if (plan.roll() != null) return multi ? line.replace(" · ", "\n") : line.split(" · ", 2)[0];
        if (!plan.jersey().isEmpty() && !plan.duties().isEmpty()) {
            String jersey = GameLabels.jersey(context, plan.jersey());
            return multi ? jersey + "\n" + GameLabels.duties(context, plan.duties()) : jersey;
        }
        return line;
    }

    private void facts(RemoteViews views, boolean wide, int side, int height, float scale,
                       boolean stamp, boolean button) {
        int space = side - (wide ? 18 : 22);
        int edge = wide ? Math.max(0, Math.min(13, (height - (stamp ? 142 : 120)) / 2)) : height < 210 ? 3 : 6;
        views.setViewPadding(R.id.widget_facts, px(wide ? 6 : 10), px(edge), px(12), px(edge));
        float titleSpace = (space - 24) / scale;
        boolean spacious = wide && height >= 208;
        int titleFont = spacious ? titleSpace >= 220 ? 24 : 19 : titleSpace >= 166 ? 17 : titleSpace >= 136 ? 15 : 14;
        String name = plan != null && !plan.team().isEmpty()
                && fitted(title, titleFont, titleSpace, true) < (spacious ? 13 : titleFont) ? plan.team() : title;
        text(views, R.id.widget_title, name, Math.max(10, fitted(name, titleFont, titleSpace, true)));

        float room = space / scale;
        boolean use24 = DateFormat.is24HourFormat(context);
        String when = plan == null ? "" : GameTime.widgetDate(plan, !card.start(), false, use24);
        String date = plan != null && room < 145
                ? GameTime.widgetDate(plan, !card.start() && room >= 100, true, use24) : when;
        text(views, R.id.widget_date, height >= (wide ? 52 : 125) ? date : "", fitted(date, spacious ? 17 : 13, room, false));

        boolean multi = wide && height >= (button ? 148 : 96) + (stamp ? 12 : 0);
        int jersey = wide && room >= 158 ? sweater(context, plan) : 0;
        int body = spacious ? 17 : room >= 165 ? 14 : 12;
        int required = wide ? 76 : card.arrivals() != null ? 110 : 146;
        String detail = height >= required ? detail(multi, body, room - (jersey == 0 ? 0 : 20)) : "";
        views.setInt(R.id.widget_detail, "setMaxLines", multi ? 2 : 1);
        views.setTextViewCompoundDrawablesRelative(R.id.widget_detail, jersey, 0, 0, 0);
        // At large font scales a shortage and a goalie alert can each occupy a
        // full line. Size both against the actual column, preserving both facts.
        float detailSize = body;
        if (!multi || plan != null && plan.roll() != null) {
            for (String line : detail.split("\n")) {
                detailSize = Math.min(detailSize, fitted(line, body, room, true));
            }
        }
        text(views, R.id.widget_detail, detail, Math.max(Math.min(10, 12 / scale), detailSize));
        text(views, R.id.widget_checked, stamp ? card.hint() : "", fitted(card.hint(), spacious ? 16 : 13, room, false));
        views.setViewVisibility(R.id.widget_space, wide && button && !spacious ? View.VISIBLE : View.GONE);
        text(views, R.id.widget_action, button ? context.getString(card.action()) : "", spacious ? 17 : 15);

        // One uninterrupted reading order, even if the launcher only fits the top priority.
        StringJoiner spoken = new StringJoiner(". ");
        spoken.add((card.phase() + " " + card.value() + " " + card.caption()).trim());
        for (String line : new String[]{card.hint(), title, when, card.detail()}) {
            if (!line.isEmpty()) spoken.add(line);
        }
        views.setContentDescription(R.id.widget, spoken.toString());
    }
}
