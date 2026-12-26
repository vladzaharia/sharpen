package here.sharpen.mobile;

import static here.sharpen.mobile.WidgetBoard.SLOPE;
import static here.sharpen.mobile.WidgetBoard.text;

import android.content.Context;
import android.graphics.Bitmap;
import android.text.Spanned;
import android.view.Gravity;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import here.sharpen.mobile.WidgetBoard.Lettering;
import here.sharpen.mobile.WidgetSurface.Action;
import here.sharpen.mobile.WidgetSurface.Bar;
import here.sharpen.mobile.WidgetSurface.Figure;
import here.sharpen.mobile.WidgetSurface.Look;
import here.sharpen.mobile.WidgetSurface.Page;
import here.sharpen.mobile.WidgetSurface.Row;
import here.sharpen.mobile.WidgetSurface.Summary;
import java.util.ArrayList;
import java.util.List;
import java.util.StringJoiner;

/** Place one face on the board for one launcher size. All dimensions are dp unless marked sp. */
final class WidgetLayout {
    private static final int BUTTONS = 60;
    private static final int[] SIGNS = {R.id.widget_name, R.id.widget_focus, R.id.widget_subline, R.id.widget_aside,
            R.id.widget_note};
    private static final int[] ICONS = {R.id.widget_name_sign, R.id.widget_focus_sign, R.id.widget_subline_sign,
            R.id.widget_aside_sign, R.id.widget_note_sign};

    private final Context context;
    private final WidgetFeed feed;
    private final boolean example, training, wide, tiny;
    private final int width, height, inset;
    private final float scale, density;

    WidgetLayout(Context context, WidgetFeed feed, boolean example, int width, int height) {
        this.context = context;
        this.feed = feed;
        this.example = example;
        this.width = Math.max(48, width);
        this.height = Math.max(48, height);
        scale = Math.max(1, context.getResources().getConfiguration().fontScale);
        density = WidgetBoard.density(context);
        training = feed.kind() == WidgetKind.TRAINING;
        wide = width >= 228;
        tiny = width < 100 || height < 78;
        inset = tiny ? 8 : wide ? 18 : 14;
    }

    private int px(float dp) { return Math.max(0, Math.round(dp * density)); }

    private int color(int id) { return context.getColor(id); }

    private RemoteViews layout(int id) { return new RemoteViews(context.getPackageName(), id); }

    private static String spoken(CharSequence... lines) {
        StringJoiner words = new StringJoiner(". ");
        for (CharSequence line : lines) {
            if (line.length() > 0) words.add(line.toString().replace('\n', ' '));
        }
        return words.toString();
    }

    /** The size in sp at which plain words fit a width in dp. */
    private float plain(String value, float size, float room) {
        if (value.isEmpty()) return size;
        float fitted = Math.min(size, (room / scale - 2) * size / WidgetBoard.plain(value, size));
        // Large text does not grow evenly, so ask what the size comes to.
        while (fitted > 1 && WidgetBoard.plain(value, dp(fitted)) + 2 > room) fitted -= 0.25f;
        return fitted;
    }

    private float dp(float sp) {
        var metrics = context.getResources().getDisplayMetrics();
        return TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, sp, metrics) / metrics.density;
    }

    RemoteViews fit(Page page, Look asked, Bitmap diagram) {
        Look look = asked != null ? asked
                : new Look(R.color.accent, new int[5], null, null, false, false, page.primary().tap());
        RemoteViews root = layout(R.layout.widget_collection);
        clear(root);
        boolean dates = feed.kind() == WidgetKind.SCHEDULE && !page.rows().isEmpty();
        float room = height / scale;
        boolean controls = page.primary().label() != 0 && width >= 108 && room >= (dates && wide ? 220 : wide ? 132 : feed.kind() == WidgetKind.NEXT ? 184 : 194);
        if (dates && wide) agenda(root, page, controls);
        else board(root, page, look, diagram, dates, controls);

        Figure figure = page.figure();
        Summary summary = page.summary();
        String description = spoken(figure.label(), figure.value(), figure.note(), summary.title(), summary.focus(),
                summary.detail(), summary.extra());
        if (training && feed.training() != null && !feed.training().tier().equals("training")) {
            description = spoken(context.getString(feed.training().plus()
                    ? R.string.widget_hone_plus : R.string.widget_hone), description);
        }
        root.setContentDescription(example ? R.id.widget_collection : R.id.widget_header, description);
        if (!example) root.setOnClickPendingIntent(R.id.widget_header, look.open());

        root.setViewVisibility(R.id.widget_controls, controls ? View.VISIBLE : View.GONE);
        // Reapply can reuse a launcher view after logout or a resize. Clear obsolete targets too.
        Action primary = dates && page.secondary() != null ? page.secondary() : page.primary();
        Action secondary = controls && !dates && width / scale >= 204 ? page.secondary() : null;
        boolean aside = beside(controls, secondary, room, look);
        int start = aside ? Math.round(width * 0.51f) : 14;
        root.setViewPadding(R.id.widget_controls, px(start), 0, px(14), px(10));
        int button = (width - start - 14 - (secondary == null ? 0 : 8)) / (secondary == null ? 1 : 2);
        button(root, R.id.widget_primary, controls ? primary : null, button);
        button(root, R.id.widget_secondary, secondary, button);
        return root;
    }

    /** On a middle size a lone button leaves its left half to the bar or the next times. */
    private boolean beside(boolean controls, Action secondary, float room, Look look) {
        return controls && secondary == null && wide && room < 215 && !look.mark();
    }

    // A launcher keeps the views of the last face, so put every part away first.
    private void clear(RemoteViews root) {
        root.removeAllViews(R.id.widget_lines);
        root.setInt(R.id.widget_lines, "setGravity", Gravity.BOTTOM);
        root.setViewPadding(R.id.widget_lines, 0, 0, 0, 0);
        for (int id : new int[]{R.id.widget_paint, R.id.widget_slope, R.id.widget_edge, R.id.widget_diagram, R.id.widget_shirt,
                R.id.widget_foot, R.id.widget_meter, R.id.widget_timeline}) root.setViewVisibility(id, View.GONE);
        for (int id : new int[]{R.id.widget_diagram, R.id.widget_shirt, R.id.widget_foot, R.id.widget_meter,
                R.id.widget_timeline}) root.setImageViewResource(id, 0);
        root.setContentDescription(R.id.widget_foot, null);
        letters(root, R.id.widget_label, "", null, 0);
        letters(root, R.id.widget_number, "", null, 0);
        for (int i = 0; i < SIGNS.length; ++i) {
            text(root, SIGNS[i], "", 0);
            root.setViewVisibility(ICONS[i], View.GONE);
        }
        root.setTextViewCompoundDrawablesRelative(R.id.widget_name, 0, 0, 0, 0);
        root.setViewVisibility(R.id.widget_rail, View.GONE);
        if (!example) root.setOnClickPendingIntent(R.id.widget_rail, null);
    }

    private void board(RemoteViews root, Page page, Look look, Bitmap diagram, boolean dates, boolean controls) {
        Figure figure = page.figure();
        float room = height / scale;
        boolean full = tiny || height < 100;
        int base = controls ? BUTTONS : 0;
        List<Row> rows = dates ? page.rows().subList(1, page.rows().size()) : page.rows();
        boolean board = look.board() && diagram != null && wide && !full;
        Bar bar = full ? null : look.bar();

        // What stands below the edge. The board takes all the height that is left.
        int line = Math.round((dates ? 44 : 34) * Math.min(scale, 1.4f)), cells = 0, count = 0, strip = 0, thick = 0;
        int margin = 14 + (controls ? 0 : 10), line0 = board ? Math.round(26 * Math.min(scale, 1.3f)) : 0;
        boolean large = room >= (wide ? 215 : 170) && !look.mark();
        if (large) {
            int space = height - base - margin - line0 - Math.round((wide ? 150 : 104) * Math.min(scale, 1.2f));
            int columns = Math.min(3, (int) (width / scale / 100));
            while (wide && cells < Math.min(columns, rows.size()) && rows.get(cells).key().isEmpty()
                    && !rows.get(cells).value().isEmpty()) cells++;
            strip = Math.round(18 * scale + 36);
            if (cells < 2 || space < strip) cells = strip = 0;
            space -= strip;
            if (bar != null && space >= 36) thick = wide ? 36 : 29;
            space -= thick;
            count = Math.min(rows.size() - cells, Math.max(0, space) / line);
            large = cells + count + thick + line0 > 0;
        }
        int below = large ? margin + line0 + strip + thick + count * line : 0;
        int field = full ? height : large || controls ? height - base - below
                : height - (wide ? 34 : height >= 150 ? 50 : 36);

        // The paint, its slope and the drill on the ice.
        boolean trouble = look.paint() == R.color.widget_ground;
        int paint = color(trouble && full ? R.color.widget_trouble : look.paint());
        boolean dark = trouble && !full || look.paint() == R.color.widget_quiet;
        int ink = color(dark ? R.color.widget_snow : R.color.widget_ink), lit = trouble ? color(R.color.widget_trouble) : paint;
        root.setViewPadding(R.id.widget_figure, 0, 0, 0, px(height - field));
        root.setViewVisibility(R.id.widget_paint, View.VISIBLE);
        root.setImageViewResource(R.id.widget_paint, full ? R.drawable.widget_board_full : R.drawable.widget_board);
        root.setInt(R.id.widget_paint, "setColorFilter", paint);
        root.setInt(R.id.widget_slope, "setColorFilter", paint);
        root.setViewVisibility(R.id.widget_slope, full ? View.GONE : View.VISIBLE);
        if (trouble && !full) {
            root.setViewVisibility(R.id.widget_edge, View.VISIBLE);
            root.setViewPadding(R.id.widget_edge, 0, 0, 0, px(height - field - width * 0.021f));
        }
        if (board) {
            box(root, R.id.widget_diagram, 0, 0, 0, height - field);
            root.setImageViewBitmap(R.id.widget_diagram, WidgetBoard.diagram(context, diagram, width, field));
            Lettering strap = WidgetBoard.strap(context, look.foot(), (field > 150 ? 17 : 15) * Math.min(scale, 1.3f), inset,
                    width * 0.9f);
            root.setViewVisibility(R.id.widget_number, View.VISIBLE);
            root.setImageViewBitmap(R.id.widget_number, strap.image());
            root.setContentDescription(R.id.widget_number, look.foot().title() + " " + look.foot().value());
            root.setInt(R.id.widget_number, "setColorFilter", 0);
            root.setViewPadding(R.id.widget_number, 0, 0, 0, px(height - field + 12));
        } else words(root, page, look, diagram, field, count * line >= 60, large, controls, ink);

        // The bar, the times and the rows.
        boolean aside = beside(controls, width / scale >= 204 ? page.secondary() : null, room, look);
        boolean sloped = !large && !controls && !full;
        int wideBar = aside ? Math.round(width * 0.51f) - inset - 12 : width - 2 * inset;
        if (bar != null && (large ? thick > 0 : sloped || aside)) {
            int id = bar.progress() ? R.id.widget_meter : R.id.widget_timeline, high = wide && !sloped ? 22 : 15;
            float under = large ? base + (controls ? 0 : 10) + strip + count * line + 14
                    : aside ? 23 : (height - field - high) / 2f + inset * SLOPE;
            root.setViewVisibility(id, View.VISIBLE);
            root.setImageViewBitmap(id, WidgetBoard.bar(context, bar, wideBar, high, lit, sloped));
            root.setViewPadding(id, px(inset), 0, 0, px(under));
        } else if (sloped || aside || board && large) {
            List<Row> pieces = pieces(page, look, board);
            float size = 15 * Math.min(scale, 1.3f);
            Lettering foot = WidgetBoard.foot(context, pieces, size, lit, color(R.color.widget_snow), wideBar, sloped);
            float at = sloped ? (height - field - size * 0.96f) / 2 + inset * SLOPE
                    : board && large ? base + (controls ? 0 : 10) + strip + count * line + line0 * 0.4f : 29;
            root.setViewVisibility(R.id.widget_foot, View.VISIBLE);
            root.setImageViewBitmap(R.id.widget_foot, foot.image());
            StringJoiner said = new StringJoiner(". ");
            for (Row piece : pieces) said.add((piece.title() + " " + piece.value()).trim());
            root.setContentDescription(R.id.widget_foot, said.toString());
            root.setViewPadding(R.id.widget_foot, px(inset), 0, 0, px(at - foot.below() / density));
        }
        int picture = 0;
        if (diagram != null && !board && large && count * line >= 60) {
            int high = Math.min(110, count * line - 12);
            picture = Math.min(Math.round(width * 0.36f), high * diagram.getWidth() / diagram.getHeight());
            box(root, R.id.widget_diagram, width - inset - picture, height - base - 6 - (controls ? 0 : 10) - high, inset,
                    base + 6 + (controls ? 0 : 10));
            root.setImageViewBitmap(R.id.widget_diagram, WidgetBoard.picture(context, diagram, picture, high));
            picture += 10;
        }
        root.setViewPadding(R.id.widget_lines, 0, 0, px(picture), controls ? 0 : px(10));
        if (cells > 0) root.addView(R.id.widget_lines, strip(rows.subList(0, cells), strip));
        for (int i = cells; i < cells + count; i++) {
            root.addView(R.id.widget_lines, dates ? appointment(rows.get(i), line, width) : row(rows.get(i), line, width - picture));
        }
    }

    /** Lay a picture into the bottom right corner of a box measured from the sides. */
    private void box(RemoteViews root, int id, float left, float top, float right, float bottom) {
        root.setViewVisibility(id, View.VISIBLE);
        root.setViewPadding(id, px(left), px(top), px(right), px(bottom));
    }

    private List<Row> pieces(Page page, Look look, boolean board) {
        List<Row> pieces = new ArrayList<>();
        Summary summary = page.summary();
        if (board) {
            pieces.add(new Row("", summary.title(), "", null, look.icons()[0]));
            if (!summary.detail().isEmpty()) pieces.add(new Row("", summary.detail(), "", null, look.icons()[2]));
            if (!summary.extra().isEmpty()) pieces.add(new Row("", summary.extra(), "", null, look.icons()[3]));
            return pieces;
        }
        if (wide) {
            for (Row row : page.rows()) {
                if (row.key().isEmpty() && !row.value().isEmpty()) pieces.add(new Row(row.title(), row.value()));
            }
        }
        if (pieces.isEmpty()) {
            pieces.add(look.foot() != null ? look.foot() : new Row("", summary.title(), "", null, look.icons()[0]));
        }
        return pieces;
    }

    /** The big word with its line above, and as many signs as leave it large. */
    private void words(RemoteViews root, Page page, Look look, Bitmap diagram, int field, boolean listed, boolean large,
            boolean controls, int ink) {
        Figure figure = page.figure();
        Summary summary = page.summary();
        boolean sentence = look.paint() == R.color.widget_quiet;
        float top = tiny ? 6 : field < 110 ? 10 : 14, size = tiny ? 10 : 15, gap = tiny ? 1 : 5;
        float each = dp(size) * 1.17f + gap;

        // A jersey, or the app's mark where there is no plan.
        int shirt = tiny || height < 100 ? 0 : look.mark() ? R.drawable.widget_mark : figure.sweater(), side = 0;
        if (shirt != 0) {
            side = look.mark() ? wide ? 44 : 30 : wide ? Math.min(100, Math.round(field - width * SLOPE - 18)) : 42;
            float high = wide && !look.mark() ? (field - width * SLOPE - side) / 2 + 2 : top;
            box(root, R.id.widget_shirt, width - inset - side, high, inset, height - high - side);
            root.setImageViewResource(R.id.widget_shirt, shirt);
            // A reapplied view keeps its filter; clearing it leaves a jersey and a dark field as drawn.
            root.setInt(R.id.widget_shirt, "setColorFilter", look.wholeMark() ? ink : 0);
        }

        String[] lines = {summary.title(), summary.focus(), summary.detail(), summary.extra(), figure.note()};
        // The foot names the game itself unless a wide card has rows to put there.
        boolean footed = !large && !controls && !tiny && height >= 100 && look.bar() == null && look.foot() == null
                && !(wide && page.rows().stream().anyMatch(row -> row.key().isEmpty() && !row.value().isEmpty()));
        List<Integer> signs = new ArrayList<>();
        boolean counted = look.bar() != null && look.bar().progress();
        // One cell holds one short fact: an arrival count, or a note still readable at that width.
        boolean noted = counted || !lines[4].isEmpty() && plain(lines[4], size, width - 2 * inset) >= 8;
        for (int i : tiny ? noted ? new int[]{4} : new int[0] : wide ? new int[]{0, 1, 4, 2, 3} : new int[]{4, 0, 1, 2, 3}) {
            if (!lines[i].isEmpty() && !(footed && i == 0)) signs.add(i);
        }
        float shirtRoom = shirt != 0 && !look.mark() && wide ? side + 12 : 0, signRoom = wide
                ? Math.max(120, width * 0.5f - shirtRoom / 2) : width - 2 * inset - (tiny ? 0 : 24);
        if (shirt != 0 && !wide) signs.clear();
        var team = training ? feed.training() : null;
        int mark = team == null || tiny ? 0 : team.plus() ? R.drawable.widget_hone_plus
                : team.tier().equals("hone") ? R.drawable.widget_hone : 0;
        if (!training && feed.game() != null && !feed.game().team().isEmpty()
                && plain(lines[0], size, signRoom) < 11) lines[0] = feed.game().team();
        // With large text a sign may be set smaller, and a wide card gives a fact the width it needs.
        float least = 11 * Math.min(1, 1.3f / scale);
        for (int i : signs) {
            if (wide && !tiny && i > 0) signRoom = Math.max(signRoom,
                    Math.min(WidgetBoard.plain(lines[i], dp(least)) + 2 * scale, width - 2 * inset - shirtRoom - 24));
        }
        // A date or a time is whole or left out, and stays in the spoken words. Names may be shortened.
        float floor = tiny ? 5 : Math.min(11, 11 / scale);
        for (int n = signs.size() - 1; n >= 0; --n) {
            int i = signs.get(n);
            if (i >= 2 && plain(lines[i], size, signRoom) < floor) signs.remove(n);
        }
        float[] sizes = new float[5], wides = new float[5];
        for (int i : signs) {
            float marked = i == 0 && mark != 0 ? 36 : 0;
            sizes[i] = Math.max(floor, plain(lines[i], size, signRoom - marked));
            wides[i] = Math.min(signRoom, WidgetBoard.plain(lines[i], dp(sizes[i])) + marked) + (tiny ? 0 : 24);
        }

        // A drill's diagram stands under the signs when there is no list for it to stand beside.
        int picture = 0;
        if (diagram != null && !listed && wide) {
            int high = Math.min(120, Math.round(field - width * SLOPE - top - signs.size() * each - 18));
            if (high >= 48) {
                picture = Math.min(Math.round(width * 0.4f), high * diagram.getWidth() / diagram.getHeight());
                box(root, R.id.widget_diagram, width - inset - picture, 0, inset, height - field + width * SLOPE + 6);
                root.setImageViewBitmap(R.id.widget_diagram, WidgetBoard.picture(context, diagram, picture, high));
                picture += 10;
            }
        }

        CharSequence value = figure.value();
        float room = width - 2 * inset - picture - shirtRoom;
        float bottom = tiny ? 8 : !wide ? 14 : Math.max(15, Math.min(22, field * 0.11f));
        // A launcher may declare a card some 10dp taller than it draws it (Pixel does), and the word stands
        // on the bottom edge while the signs hang from the top. Short cards have none to give.
        float drawn = field - (height < 180 ? 0 : 10);
        float space = tiny ? 4 : !wide ? 7 : large ? 11 : 8, lede = 0, head = 0, ledeWide = 0;
        if (!figure.label().isEmpty()) {
            float widest = WidgetBoard.largest(context, figure.label(), room, false);
            lede = Math.min((tiny ? 11 : !wide ? 16 : field > 150 ? 21 : 17) * Math.min(scale, 1.3f), widest);
            ledeWide = lede * room / widest;
            head = lede * 0.7f + space;
        }
        float most = sentence ? 25 * Math.min(scale, 1.2f) : Math.min(116, field * (tiny ? 0.8f : wide ? 0.66f : 0.56f));
        List<CharSequence> ways = new ArrayList<>(List.of(value));
        // A count stays with its unit: "8 reps" is set smaller before it is set on two lines.
        boolean count = value.length() > 0 && Character.isDigit(value.charAt(0));
        if (!count && !(value instanceof Spanned) && value.toString().indexOf('\n') < 0) {
            String all = value.toString();
            for (int i = all.indexOf(' '); i > 0; i = all.indexOf(' ', i + 1)) {
                ways.add(all.substring(0, i) + "\n" + all.substring(i + 1));
            }
        }
        float[] limits = new float[ways.size()], spans = new float[ways.size()];
        float free = 0;
        for (int i = 0; i < limits.length; ++i) {
            float widest = WidgetBoard.largest(context, ways.get(i), room, !sentence);
            spans[i] = room / widest;
            float high = drawn - bottom - head - (tiny ? lede > 0 ? 10 : 4 : 8) - inset * SLOPE; // clear of a cell's round corner
            limits[i] = Math.max(6, Math.min(Math.min(most, widest), high / (cap(ways.get(i)) + spans[i] * SLOPE)));
            free = Math.max(free, limits[i]);
        }
        int kept = signs.size(), way = 0;
        float chosen = 0;
        for (; kept >= 0; --kept) {
            // The signs stand on the paint, clear of the slope below them.
            float edge = tiny || height < 100 ? field : field - (width - inset - shirtRoom) * SLOPE;
            // Rows that reach the slope are closed up before a fact is given up.
            if (kept > 0 && !tiny && top + kept * each - gap / 2 > edge - 3) {
                top = Math.min(top, 10);
                gap = Math.min(gap, 2);
                each = dp(size) * 1.17f + gap;
                if (top + kept * each - gap / 2 > edge - 3) continue;
            }
            float reach = shirt != 0 && !wide || look.mark() ? side : 0;
            float down = top + (reach > 0 ? side : kept * each);
            for (int i = 0; i < kept; ++i) reach = Math.max(reach, wides[signs.get(i)]);
            float left = reach == 0 ? Float.MAX_VALUE : width - inset - shirtRoom - reach - 8;
            for (int i = 0; i < limits.length; ++i) {
                for (float part = 1; part > 0.3f; part -= 0.04f) {
                    float now = limits[i] * part, end = inset + now * spans[i], cap = now * cap(ways.get(i));
                    boolean clear = end < left || drawn - bottom - cap - end * SLOPE >= down + 2;
                    float ledeEnd = inset + ledeWide;
                    clear &= lede == 0 || ledeEnd < left || drawn - bottom - cap - head - ledeEnd * SLOPE >= down + 2;
                    if (!clear) continue;
                    if (now > chosen * 1.08f) {
                        chosen = now;
                        way = i;
                    }
                    break;
                }
            }
            if (chosen >= free * (tiny ? 0.3f : 0.55f)) break;
            if (kept > 0) chosen = 0;
        }
        kept = Math.max(0, kept);
        if (chosen == 0) chosen = limits[0] * 0.6f;

        float baseline = height - field + inset * SLOPE + bottom;
        Lettering word = WidgetBoard.lettering(context, ways.get(way), chosen, !sentence, bottom, true);
        letters(root, R.id.widget_number, ways.get(way), word, ink);
        root.setViewPadding(R.id.widget_number, px(inset), 0, 0, px(baseline - word.below() / density));
        if (lede > 0) {
            Lettering over = WidgetBoard.lettering(context, figure.label(), lede, false, space, true);
            letters(root, R.id.widget_label, figure.label(), over, ink);
            root.setViewPadding(R.id.widget_label, px(inset), 0, 0,
                    px(baseline + chosen * cap(ways.get(way)) + space - over.below() / density));
        }
        root.setViewPadding(R.id.widget_signs, px(width - inset - shirtRoom - signRoom - (tiny ? 0 : 24)), px(top),
                px(inset + shirtRoom), 0);
        for (int n = 0; n < kept; ++n) {
            int i = signs.get(n);
            text(root, SIGNS[i], lines[i], sizes[i]);
            root.setTextColor(SIGNS[i], ink);
            root.setViewPadding(SIGNS[i], 0, px(gap / 2), 0, px(gap / 2));
            if (!tiny && look.icons()[i] != 0) {
                root.setViewVisibility(ICONS[i], View.VISIBLE);
                root.setImageViewResource(ICONS[i], look.icons()[i]);
                root.setInt(ICONS[i], "setColorFilter", ink);
            }
            // The mark stands once: beside the line it signs where that line is shown, or else after the title.
            boolean signed = mark != 0 && look.icons()[1] == mark && signs.subList(0, kept).contains(1);
            if (i == 0) root.setTextViewCompoundDrawablesRelative(R.id.widget_name, 0, 0, signed ? 0 : mark, 0);
        }
    }

    private static float cap(CharSequence value) {
        return WidgetBoard.CAP + (value.toString().indexOf('\n') < 0 ? 0 : 0.82f);
    }

    /** The coming plans, one row each, with the calendar at the side or below. */
    private void agenda(RemoteViews root, Page page, boolean controls) {
        int base = controls ? BUTTONS : 0, space = height - base - 8;
        int rail = controls ? 0 : 64;
        int least = Math.round(Math.max(49 * Math.min(scale, 1.35f), stack((width - rail) / scale < 200) + 8));
        int count = Math.max(1, Math.min(page.rows().size(), space / least));
        int line = Math.max(Math.min(least, space), Math.min(Math.round(least * 1.2f), space / count));
        // A launcher may report up to 16 dp more height than it gives, and the last row stands lowest.
        line = Math.min(line, Math.max(Math.round(stack((width - rail) / scale < 200)) + 4, (space - 16) / count));
        root.setInt(R.id.widget_lines, "setGravity", Gravity.TOP);
        root.setViewPadding(R.id.widget_lines, 0, px(4), px(rail), 0);
        for (int i = 0; i < count; ++i) root.addView(R.id.widget_lines, appointment(page.rows().get(i), line, width - rail));
        if (rail == 0) return;
        String label = context.getString(R.string.calendar);
        text(root, R.id.widget_rail, label, plain(label, 13, rail - 4));
        root.setViewPadding(R.id.widget_rail, 0, px(height / 2f - 20), 0, 0);
        if (!example) root.setOnClickPendingIntent(R.id.widget_rail, page.secondary().tap());
    }

    /** How tall an appointment's words stand: two lines when it is narrow. */
    private float stack(boolean narrow) {
        return narrow ? (dp(15) + dp(13)) * 1.17f + 2 : 36 * Math.min(scale, 1.35f);
    }

    private RemoteViews strip(List<Row> rows, int height) {
        RemoteViews strip = layout(R.layout.widget_strip);
        strip.removeAllViews(R.id.widget_strip);
        strip.setViewPadding(R.id.widget_strip, px(inset), 0, px(6), px(8));
        float cell = (width - inset - 6f) / rows.size() - 10;
        for (Row row : rows) {
            RemoteViews fact = layout(R.layout.widget_fact);
            text(fact, R.id.widget_fact_label, row.title(), plain(row.title(), 13, cell));
            float size = Math.min(25, WidgetBoard.largest(context, row.value(), cell, true));
            letters(fact, R.id.widget_fact_value, row.value(),
                    WidgetBoard.lettering(context, row.value(), size, true, 6, false), color(R.color.widget_snow));
            fact.setContentDescription(R.id.widget_fact, spoken(row.title(), row.value()));
            strip.addView(R.id.widget_strip, fact);
        }
        return strip;
    }

    /**
     * A generated preview is kept by the system as a compressed picture, which loses a bitmap that is only alpha: the
     * picker would show a face without its lettering.
     */
    private void letters(RemoteViews views, int id, CharSequence words, Lettering lettering, int color) {
        if (example && lettering != null) {
            lettering = new Lettering(lettering.image().copy(Bitmap.Config.ARGB_8888, false), lettering.below());
        }
        WidgetBoard.letters(views, id, words, lettering, color);
    }

    private RemoteViews appointment(Row row, int height, int width) {
        RemoteViews item = layout(R.layout.widget_appointment);
        boolean narrow = width / scale < 200;
        String[] date = row.key().split("\n", 2);
        String title = row.title();
        String team = feed.game().team();
        if (narrow && !team.isEmpty() && title.startsWith(team + " ")) title = title.substring(team.length() + 1);
        float edge = Math.max(0, (height - stack(narrow)) / 2), size = 20 * Math.min(scale, 1.2f);
        item.setViewPadding(R.id.widget_row, px(inset - 2), px(edge), px(inset - 2), px(edge));
        item.setViewVisibility(R.id.widget_date, narrow ? View.GONE : View.VISIBLE);
        item.setImageViewResource(R.id.widget_row_sign, row.icon());
        item.setInt(R.id.widget_row_sign, "setColorFilter", color(R.color.widget_soft));
        float room = width - 2 * inset - 21;
        if (narrow) {
            letters(item, R.id.widget_metric, "", null, 0);
            String when = date[0] + " " + date[1] + "  " + row.value();
            text(item, R.id.widget_when, when, plain(when, 13, room));
        } else {
            float day = Math.min(size, WidgetBoard.largest(context, date[1], 52, true));
            letters(item, R.id.widget_key, date[1], WidgetBoard.lettering(context, date[1], day, true, 5, false),
                    color(R.color.widget_snow));
            text(item, R.id.widget_day, date[0], plain(date[0], 12, 54));
            text(item, R.id.widget_when, "", 0);
            Lettering time = WidgetBoard.lettering(context, row.value(), size, true, 5, false);
            letters(item, R.id.widget_metric, row.value(), time, color(R.color.widget_snow));
            room -= 58 + 8 + time.image().getWidth() / density;
        }
        text(item, R.id.widget_text, title, Math.max(12, plain(title, 15, room)));
        item.setContentDescription(R.id.widget_row, spoken(row.key(), row.title(), row.value()));
        if (!example) item.setOnClickPendingIntent(R.id.widget_row, row.tap());
        return item;
    }

    private RemoteViews row(Row row, int height, int width) {
        RemoteViews item = layout(R.layout.widget_row);
        float padding = (height - 26) / 2f, room = width - 2 * inset;
        item.setViewPadding(R.id.widget_row, px(inset), px(padding), px(inset), px(padding - 1));
        String key = row.key(), value = row.value();
        float size = share(row.title(), key, value, room);
        // Keep the drill or the equipment readable on a narrow launcher.
        if (size < 11 && training && key.equals(context.getString(R.string.widget_equipment))) key = "";
        size = share(row.title(), key, value, room);
        if (size < 11 && training) value = "";
        size = Math.max(Math.min(9, 11 / scale), share(row.title(), key, value, room));
        text(item, R.id.widget_key, key, size);
        text(item, R.id.widget_metric, value, size);
        text(item, R.id.widget_text, row.title(), size);
        item.setContentDescription(R.id.widget_row, spoken(row.key(), row.title(), row.value()));
        if (!example && row.tap() != null) item.setOnClickPendingIntent(R.id.widget_row, row.tap());
        return item;
    }

    private float share(String title, String key, String value, float room) {
        return plain(key + title + value, 15, room - (key.isEmpty() ? 0 : 10) - (value.isEmpty() ? 0 : 8));
    }

    private void button(RemoteViews root, int id, Action action, int space) {
        String label = action == null ? "" : context.getString(action.label());
        text(root, id, label, plain(label, 15, space - 8));
        if (!example) root.setOnClickPendingIntent(id, action == null ? null : action.tap());
    }
}
