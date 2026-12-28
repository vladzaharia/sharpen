package here.sharpen.mobile;

import static here.sharpen.mobile.WidgetBoard.SLOPE;
import static here.sharpen.mobile.WidgetBoard.text;

import android.content.Context;
import android.graphics.Bitmap;
import android.os.Build;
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
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.StringJoiner;
import java.util.stream.Collectors;

/** Place one face on the board for one launcher size. All dimensions are dp unless marked sp. */
final class WidgetLayout {
    private static final int BUTTONS = 60;
    private static final int[] SIGNS = {R.id.widget_name, R.id.widget_focus, R.id.widget_subline, R.id.widget_aside,
            R.id.widget_note};
    private static final int[] ICONS = {R.id.widget_name_sign, R.id.widget_focus_sign, R.id.widget_subline_sign,
            R.id.widget_aside_sign, R.id.widget_note_sign};

    private final Context context;
    private final WidgetFeed feed;
    private final boolean example, training, wide, tiny, column, full;
    private final int width, height, inset;
    private final float scale, density;
    /** Large text grows the small words this far, and the big ones not at all. */
    private final float grown;
    /** What this size already says somewhere. */
    private final Set<String> said = new HashSet<>();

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
        grown = Math.min(scale, 1.3f);
        column = width < 100 && height >= 120;
        tiny = !column && (width < 100 || height < 78);
        full = tiny || !column && height < 100;
        inset = tiny || column ? 10 : wide ? 18 : 14;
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
                : new Look(R.color.accent, null, List.of(), false, false, page.primary().tap());
        RemoteViews root = layout(R.layout.widget_collection);
        clear(root);
        boolean dates = feed.kind() == WidgetKind.SCHEDULE && !page.rows().isEmpty();
        // Large text gives up a fact before a button.
        boolean controls = page.primary().label() != 0 && width >= 108 && height >= (wide ? 132 : 184);
        boolean large = !full && !column && height >= (wide ? 215 : 170) * grown && !look.mark();
        Action primary = dates && !wide ? page.secondary() : page.primary();
        Action secondary = controls && width >= 204 * grown ? page.secondary() : null;
        boolean aside = controls && secondary == null && wide && !large && !look.mark();
        board(root, page, look, diagram, dates, controls, large, aside);

        Figure figure = figure(page, look);
        List<CharSequence> words = new ArrayList<>(List.of(figure.label(), figure.value()));
        for (Row fact : page.facts()) words.add(fact.words());
        for (Row row : dates ? List.<Row>of() : page.rows()) {
            if (row.key().isEmpty() && !words.contains(row.words())) words.add(row.words());
        }
        String description = spoken(words.toArray(new CharSequence[0]));
        if (training && feed.training() != null && !feed.training().tier().equals("training")) {
            description = spoken(context.getString(feed.training().plus()
                    ? R.string.widget_hone_plus : R.string.widget_hone), description);
        }
        root.setContentDescription(example ? R.id.widget_collection : R.id.widget_header, description);
        if (!example) root.setOnClickPendingIntent(R.id.widget_header, look.open());

        root.setViewVisibility(R.id.widget_controls, controls ? View.VISIBLE : View.GONE);
        // Reapply can reuse a launcher view after logout or a resize. Clear obsolete targets too.
        int start = aside ? Math.round(width * 0.51f) : 14;
        root.setViewPadding(R.id.widget_controls, px(start), 0, px(14), px(10));
        int button = (width - start - 14 - (secondary == null ? 0 : 8)) / (secondary == null ? 1 : 2);
        button(root, R.id.widget_primary, controls ? primary : null, button);
        button(root, R.id.widget_secondary, secondary, button);
        return root;
    }

    /** A cell takes the short figure, and so does a column for a sentence. */
    private Figure figure(Page page, Look look) {
        return full && !wide || column && look.paint() == R.color.widget_quiet ? page.small() : page.figure();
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
    }

    private void board(RemoteViews root, Page page, Look look, Bitmap diagram, boolean dates, boolean controls, boolean large,
            boolean aside) {
        Figure figure = figure(page, look);
        said.add(figure.label() + " " + figure.value());
        said.add(figure.label());
        int base = controls ? BUTTONS : 0;
        if (look.board() && diagram != null && wide && !full) {
            if (drill(root, page, figure, look, diagram, controls)) return;
            // A card too low for the field shows no small picture in its place.
            if (height < 202) diagram = null;
        }
        // The slats of an evening are drawn where each can carry its time.
        boolean timed = look.bar() != null && !look.bar().times().isEmpty();
        Bar bar = full || column || timed && !(large && wide) ? null : look.bar();

        // What stands below the edge. The board takes all the height that is left.
        int line = Math.round((dates ? 44 : 34) * Math.min(scale, 1.4f)), cells = 0, count = 0, strip = 0, thick = 0;
        int margin = 14 + (controls ? 0 : 10);
        List<Row> rows = List.of();
        if (large) {
            int space = height - base - margin - Math.round((dates ? 108 : wide ? 146 : 104) * Math.min(scale, 1.2f));
            if (bar != null && timed && space >= slats() + 12) {
                thick = slats() + 12;
                space -= thick;
                // The time of day under a slat stands for the same time with its day.
                for (Row time : bar.times()) for (Row row : page.rows()) if (row.title().equals(time.title())) said.add(row.words());
            }
            rows = dates ? page.rows().subList(1, page.rows().size())
                    : page.rows().stream().filter(row -> !said.contains(row.words())).collect(Collectors.toList());
            int columns = Math.min(4, (int) (width / grown / 78));
            while (wide && cells < Math.min(columns, rows.size()) && rows.get(cells).key().isEmpty()
                    && !rows.get(cells).value().isEmpty()) cells++;
            strip = Math.round(18 * grown + 34);
            if (cells < 2 || space < strip) cells = strip = 0;
            space -= strip;
            if (bar != null && !timed && space >= 36) {
                thick = wide ? 36 : 29;
                space -= thick;
            }
            count = Math.min(rows.size() - cells, Math.max(0, space) / line);
            for (Row row : rows.subList(0, cells + count)) said.add(row.words());
            large = cells + count + thick > 0;
        }
        int below = large ? margin + strip + thick + count * line : 0;
        int field = full ? height : large || controls ? height - base - below
                : height - Math.round(column ? 52 * grown : (look.foot().isEmpty() && bar == null ? 24 : wide ? 34 : height >= 150 ? 50 : 36) * Math.min(scale, 1.15f));

        // One line stands where there is neither a list nor a button.
        boolean sloped = !large && !controls && !full;
        int wideBar = aside ? Math.round(width * 0.51f) - inset - 12 : width - 2 * inset;
        List<Row> pieces = List.of();
        if ((sloped || aside) && (bar == null || column)) {
            List<Row> foot = dates && wide && page.rows().size() > 1 ? List.of(coming(page.rows().get(1))) : look.foot();
            foot = foot.stream().filter(row -> !said.contains(row.words())).collect(Collectors.toList());
            if (foot.isEmpty()) foot = page.facts().stream().filter(row -> !said.contains(row.words())).limit(1).collect(Collectors.toList());
            pieces = column ? foot.subList(0, Math.min(1, foot.size())) : WidgetBoard.kept(context, foot, 15 * grown, wideBar);
        }
        for (Row piece : pieces) said.add(piece.words());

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
        words(root, page, figure, look, diagram, field, count * line >= 60, large, ink, Float.MAX_VALUE);

        // The bar, the times and the rows.
        if (bar != null && (large ? thick > 0 : sloped || aside)) {
            int id = bar.progress() ? R.id.widget_meter : R.id.widget_timeline, high = timed ? slats() : wide && !sloped ? 22 : 15;
            float under = large ? base + (controls ? 0 : 10) + strip + count * line + (timed ? 8 : 14)
                    : aside ? 23 : (height - field - high) / 2f + inset * SLOPE;
            root.setViewVisibility(id, View.VISIBLE);
            root.setImageViewBitmap(id, timed
                    ? WidgetBoard.slats(context, bar, wideBar, high, grown, lit) : WidgetBoard.bar(context, bar, wideBar, high, lit, sloped));
            root.setViewPadding(id, px(inset), 0, 0, px(under));
        } else if (!pieces.isEmpty()) {
            float size = (column ? 12 : 15) * grown;
            Lettering foot = column ? WidgetBoard.stacked(context, pieces.get(0), size, lit, color(R.color.widget_snow), wideBar)
                    : WidgetBoard.foot(context, pieces, size, lit, color(R.color.widget_snow), wideBar, sloped);
            float at = column ? 13 : sloped ? (height - field - size * 0.96f) / 2 + inset * SLOPE
                    : 29;
            root.setViewVisibility(R.id.widget_foot, View.VISIBLE);
            root.setImageViewBitmap(R.id.widget_foot, foot.image());
            StringJoiner names = new StringJoiner(". ");
            for (Row piece : pieces) names.add(piece.words());
            root.setContentDescription(R.id.widget_foot, names.toString());
            root.setViewPadding(R.id.widget_foot, px(inset), 0, 0, px(at - foot.below() / density));
        }
        int picture = 0;
        if (diagram != null && large && count * line >= 60) {
            picture = Math.min(Math.round(width * 0.36f), Math.min(110, count * line - 12) * diagram.getWidth() / diagram.getHeight());
            int high = picture * diagram.getHeight() / diagram.getWidth();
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

    /**
     * A drill on the ice: the drawing flush with the upper and right edge, down to the slope at that end, with the minutes
     * on the ice beside it or, on a tall card, below it. The name heads the dark part. False where the field is too low.
     */
    private boolean drill(RemoteViews root, Page page, Figure figure, Look look, Bitmap diagram, boolean controls) {
        int base = controls ? BUTTONS : 0, head = Math.round(24 * grown), second = Math.round(26 * grown);
        float aspect = (float) diagram.getWidth() / diagram.getHeight(), rise = width * SLOPE;
        if (height - base - head - rise < 70) return false;

        // The facts and then the equipment follow the name where the drawing stays large.
        List<Row> facts = new ArrayList<>(page.facts());
        facts.removeIf(fact -> fact.words().equals(look.foot().get(0).words()));
        int line = Math.round(34 * Math.min(scale, 1.4f)), dark = base + head;
        boolean more = !facts.isEmpty() && height - dark - second - rise >= 80;
        if (more) dark += second;
        boolean listed = more && !page.rows().isEmpty() && height - dark - line - width / aspect >= 110;
        if (listed) dark += line;
        int field = height - dark;

        float high = field - rise, across = high * aspect, left = width - across;
        boolean tall = across > width - 84 && field - width / aspect >= 90;
        if (tall) {
            across = width;
            high = width / aspect;
            left = 0;
        }
        // The word over the minutes is the first to go, and the drawing takes the whole field when they do not fit.
        boolean named = tall || left >= 84;
        float edge = named ? inset : 10, room = tall ? width - 2 * inset : left - edge - (named ? 8 : 3);
        float top = tall ? high + 4 : 8, bottom = named ? Math.max(14, Math.min(22, field * 0.11f)) : 12;
        CharSequence value = figure.value();
        float lede = 0, size = 0, space = 8;
        if (room > 0) {
            if (named) lede = Math.min((field > 150 ? 21 : 17) * grown, WidgetBoard.largest(context, figure.label(), room, false));
            float widest = WidgetBoard.largest(context, value, room, true);
            float free = field - top - bottom - edge * SLOPE - (named ? lede * 0.7f + space : 0);
            size = Math.min(Math.min(116, widest), free / (WidgetBoard.CAP + room / widest * SLOPE));
        }
        boolean beside = size >= 20;
        if (!beside) {
            high = field - rise;
            across = Math.min(width, high * aspect);
            high = across / aspect;
            left = (width - across) / 2;
        }

        int ice = color(R.color.widget_rink), ink = color(R.color.widget_ink);
        root.setViewPadding(R.id.widget_figure, 0, 0, 0, px(height - field));
        for (int id : new int[]{R.id.widget_paint, R.id.widget_slope}) {
            root.setViewVisibility(id, View.VISIBLE);
            root.setInt(id, "setColorFilter", ice);
        }
        root.setImageViewResource(R.id.widget_paint, R.drawable.widget_board);
        box(root, R.id.widget_diagram, 0, 0, 0, height - field);
        root.setImageViewBitmap(R.id.widget_diagram, WidgetBoard.diagram(context, diagram, width, field, left, across, high));

        if (beside) {
            float baseline = height - field + edge * SLOPE + bottom;
            Lettering word = WidgetBoard.lettering(context, value, size, true, bottom, true);
            letters(root, R.id.widget_number, value, word, ink);
            root.setViewPadding(R.id.widget_number, px(edge), 0, 0, px(baseline - word.below() / density));
            if (named) {
                Lettering over = WidgetBoard.lettering(context, figure.label(), lede, false, space, true);
                letters(root, R.id.widget_label, figure.label(), over, ink);
                root.setViewPadding(R.id.widget_label, px(edge), 0, 0,
                        px(baseline + size * WidgetBoard.CAP + space - over.below() / density));
            }
        }

        int lit = color(R.color.accent), words = color(R.color.widget_snow), under = base + (listed ? line : 0) + 8;
        float small = 15 * grown, space2 = width - 2 * inset;
        if (more) {
            List<Row> kept = WidgetBoard.kept(context, facts, small, space2);
            line(root, R.id.widget_meter, WidgetBoard.foot(context, kept, small, lit, words, space2, false), under);
            under += second;
        }
        Row drill = new Row(look.foot().get(0).title(), beside ? "" : value.toString());
        line(root, R.id.widget_foot, WidgetBoard.foot(context, List.of(drill), 17 * grown, lit, words, space2, false), under);
        root.setContentDescription(R.id.widget_foot, drill.words());
        if (listed) root.addView(R.id.widget_lines, row(page.rows().get(0), line, width));
        root.setViewPadding(R.id.widget_lines, 0, 0, 0, controls ? 0 : px(10));
        return true;
    }

    /** A drawn line of the dark part with its baseline this far above the bottom. */
    private void line(RemoteViews root, int id, Lettering line, float baseline) {
        root.setViewVisibility(id, View.VISIBLE);
        root.setImageViewBitmap(id, line.image());
        root.setViewPadding(id, px(inset), 0, 0, px(baseline - line.below() / density));
    }

    /** Lay a picture into the bottom right corner of a box measured from the sides. */
    private void box(RemoteViews root, int id, float left, float top, float right, float bottom) {
        root.setViewVisibility(id, View.VISIBLE);
        root.setViewPadding(id, px(left), px(top), px(right), px(bottom));
    }

    /** The plan after the first one, on one line. */
    private Row coming(Row row) {
        String[] date = row.key().split("\n", 2);
        return new Row("", row.title(), date[0] + " " + date[1] + " " + row.value(), null, row.icon());
    }

    /** How tall the slats of an evening stand with their names and times. */
    private int slats() { return 30 + Math.round(34 * grown); }

    /** The big word with its line above, and as many signs as leave it large. */
    private void words(RemoteViews root, Page page, Figure figure, Look look, Bitmap diagram, int field, boolean listed,
            boolean large, int ink, float limit) {
        boolean sentence = look.paint() == R.color.widget_quiet;
        // A sign grows with its words, as far as a launcher lets it.
        float size = 15 * Math.min(1, 1.5f / scale), sign = Build.VERSION.SDK_INT >= 31 ? 17 * Math.min(scale, 1.4f) : 17;
        float top = field < 110 ? 10 : 14, gap = 5, icon = sign + 7;
        float each = Math.max(sign, dp(size) * 1.17f) + gap;

        // A jersey, or the app's mark where there is no plan.
        int shirt = full && !wide || column ? 0 : look.mark() ? height < 100 ? 0 : R.drawable.widget_mark : figure.sweater(), side = 0;
        if (shirt != 0) {
            float slope = full ? 0 : width * SLOPE;
            side = look.mark() ? wide ? 44 : 30 : wide ? Math.min(100, Math.round(field - slope - 18)) : Math.round(width * 0.3f);
            float high = wide && !look.mark() ? (field - slope - side) / 2 + (full ? 0 : 2) : top;
            box(root, R.id.widget_shirt, width - inset - side, high, inset, height - high - side);
            root.setImageViewResource(R.id.widget_shirt, shirt);
            // A reapplied view keeps its filter; clearing it leaves a jersey and a dark field as drawn.
            root.setInt(R.id.widget_shirt, "setColorFilter", look.wholeMark() ? ink : 0);
        }

        // A single cell and a column hold the headline alone.
        List<Row> signs = new ArrayList<>();
        if (!column && !(full && !wide) && (shirt == 0 || wide)) {
            for (Row fact : page.facts()) if (signs.size() < SIGNS.length && !said.contains(fact.words())) signs.add(fact);
        }
        float shirtRoom = shirt != 0 && !look.mark() && wide ? side + 12 : 0, signRoom = wide
                ? Math.max(120, width * 0.5f - shirtRoom / 2) : width - 2 * inset - icon;
        var team = training ? feed.training() : null;
        int mark = team == null ? 0 : team.plus() ? R.drawable.widget_hone_plus
                : team.tier().equals("hone") ? R.drawable.widget_hone : 0;
        // With large text a sign may be set smaller, and a wide card gives a fact the width it needs.
        float least = 11 * Math.min(1, 1.3f / scale);
        for (Row fact : signs) {
            if (wide) signRoom = Math.max(signRoom, Math.min(WidgetBoard.plain(fact.words(), dp(least)) + 2 * scale,
                    width - 2 * inset - shirtRoom - icon));
        }
        signRoom = Math.min(signRoom, limit);
        // A date or a time is whole or left out, and stays in the spoken words. Names may be shortened.
        float floor = Math.min(11, 11 / scale);
        for (int n = signs.size() - 1; n >= 0; --n) {
            if (!named(signs.get(n)) && plain(signs.get(n).words(), size, signRoom) < floor) signs.remove(n);
        }
        // Every fact beside a word has one size.
        float[] wides = new float[signs.size()];
        for (int n = 0; n < wides.length; ++n) {
            size = Math.min(size, Math.max(floor, plain(signs.get(n).words(), size, signRoom - (n == 0 && mark != 0 ? 36 : 0))));
        }
        for (int n = 0; n < wides.length; ++n) {
            float marked = n == 0 && mark != 0 ? 36 : 0;
            wides[n] = Math.min(signRoom, WidgetBoard.plain(signs.get(n).words(), dp(size)) + marked) + icon;
        }

        // A drill's diagram stands under the signs when there is no list for it to stand beside.
        int picture = 0;
        if (diagram != null && !listed && wide) {
            int high = Math.min(120, Math.round(field - width * SLOPE - top - signs.size() * each - 18));
            if (high >= 48) {
                picture = Math.min(Math.round(width * 0.4f), high * diagram.getWidth() / diagram.getHeight());
                high = picture * diagram.getHeight() / diagram.getWidth();
                box(root, R.id.widget_diagram, width - inset - picture, 0, inset, height - field + width * SLOPE + 6);
                root.setImageViewBitmap(R.id.widget_diagram, WidgetBoard.picture(context, diagram, picture, high));
                picture += 10;
            }
        }

        CharSequence value = figure.value();
        float room = width - 2 * inset - picture - shirtRoom;
        float bottom = tiny ? 11 : column ? 10 : !wide ? 14 : Math.max(15, Math.min(22, field * 0.11f));
        // A launcher may declare a card some 10dp taller than it draws it (Pixel does), and the word stands
        // on the bottom edge while the signs hang from the top. Short cards have none to give.
        float drawn = field - (height < 180 ? 0 : 10);
        float space = tiny ? 4 : !wide ? 7 : large ? 11 : 8, lede = 0, head = 0, ledeWide = 0;
        if (!figure.label().isEmpty()) {
            float widest = WidgetBoard.largest(context, figure.label(), room, false), rise = room / widest * SLOPE;
            lede = Math.min((tiny ? 11 : column ? 13 : !wide ? 16 : field > 150 ? 21 : 17) * grown, widest);
            // The line above never outgrows its word on a short card.
            if (!tiny) lede = Math.min(lede, (drawn - bottom - space - inset * SLOPE - 7) / (1.75f + rise));
            ledeWide = lede * room / widest;
            head = lede * 0.7f + space;
        }
        float most = sentence ? 25 * Math.min(scale, 1.2f) : Math.min(116, field * (tiny ? 0.8f : column ? 0.3f : wide ? 0.66f : 0.56f));
        List<CharSequence> ways = new ArrayList<>(List.of(value));
        // A count stays with its unit: "8 reps" is set smaller before it is set on two lines.
        boolean count = value.length() > 0 && Character.isDigit(value.charAt(0));
        if (!count && !(value instanceof Spanned) && value.toString().indexOf('\n') < 0) {
            String all = value.toString();
            for (int i = all.indexOf(' '); i > 0; i = all.indexOf(' ', i + 1)) {
                ways.add(all.substring(0, i) + "\n" + all.substring(i + 1));
            }
        }
        // One column sets the period of a time under it.
        if (column && value.toString().matches("\\S*\\d:\\d\\d \\S+")) ways.set(0, value.toString().replace(' ', '\n'));
        float[] limits = new float[ways.size()], spans = new float[ways.size()];
        float free = 0;
        for (int i = 0; i < limits.length; ++i) {
            float widest = WidgetBoard.largest(context, ways.get(i), room, !sentence);
            spans[i] = room / widest;
            float high = drawn - bottom - head - (tiny ? 10 : 8) - inset * SLOPE; // clear of a cell's round corner
            high = Math.min(high / (cap(ways.get(i)) + spans[i] * SLOPE), (high - ledeWide * SLOPE) / cap(ways.get(i)));
            limits[i] = Math.max(6, Math.min(Math.min(most, widest), high));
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
                each = Math.max(sign, dp(size) * 1.17f) + gap;
                if (top + kept * each - gap / 2 > edge - 3) continue;
            }
            float reach = shirt != 0 && !wide || look.mark() ? side : 0;
            float down = top + (reach > 0 ? side : kept * each);
            for (int i = 0; i < kept; ++i) reach = Math.max(reach, wides[i]);
            float left = reach == 0 ? Float.MAX_VALUE : width - inset - shirtRoom - reach - 8;
            for (int i = 0; i < limits.length; ++i) {
                for (float part = 1; part > 0.3f; part -= 0.04f) {
                    float now = limits[i] * part, end = inset + now * spans[i], cap = now * cap(ways.get(i));
                    boolean clear = end < left || drawn - bottom - cap - end * SLOPE >= down + 2;
                    float ledeEnd = inset + ledeWide;
                    clear &= lede == 0 || ledeEnd < left || drawn - bottom - cap - head - ledeEnd * SLOPE >= down + 5;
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
        if (kept == 0 && wide && !look.mark() && !signs.isEmpty() && limit == Float.MAX_VALUE) {
            // Before every fact goes, the names among them are cut to the room beside the headline.
            float beside = width - 2 * inset - shirtRoom - picture - icon - 10 - Math.max(ledeWide, limits[0] * 0.6f * spans[0]);
            if (beside >= 60) {
                words(root, page, figure, look, diagram, field, listed, large, ink, beside);
                return;
            }
        }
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
        root.setViewPadding(R.id.widget_signs, px(width - inset - shirtRoom - signRoom - icon), px(top),
                px(inset + shirtRoom), 0);
        // The mark stands once: beside the line it signs where that line is shown, or else after the first.
        boolean signed = false;
        for (Row fact : signs.subList(0, kept)) signed |= mark != 0 && fact.icon() == mark;
        for (int n = 0; n < kept; ++n) {
            Row fact = signs.get(n);
            text(root, SIGNS[n], fact.words(), size);
            root.setTextColor(SIGNS[n], ink);
            root.setViewPadding(SIGNS[n], 0, px(gap / 2), 0, px(gap / 2));
            if (fact.icon() != 0) {
                root.setViewVisibility(ICONS[n], View.VISIBLE);
                root.setImageViewResource(ICONS[n], fact.icon());
                root.setInt(ICONS[n], "setColorFilter", ink);
                if (Build.VERSION.SDK_INT >= 31) {
                    root.setViewLayoutWidth(ICONS[n], sign, TypedValue.COMPLEX_UNIT_DIP);
                    root.setViewLayoutHeight(ICONS[n], sign, TypedValue.COMPLEX_UNIT_DIP);
                }
            }
        }
        root.setTextViewCompoundDrawablesRelative(R.id.widget_name, 0, 0, signed || kept == 0 ? 0 : mark, 0);
    }

    /** A name may be cut short; a time, a day or a count may not. */
    private static boolean named(Row fact) {
        return fact.value().isEmpty() && fact.icon() != R.drawable.widget_sign_date && fact.icon() != R.drawable.widget_sign_clock;
    }

    private static float cap(CharSequence value) {
        return WidgetBoard.CAP + (value.toString().indexOf('\n') < 0 ? 0 : 0.82f);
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
            text(fact, R.id.widget_fact_label, row.title(), plain(row.title(), 13 * Math.min(1, 1.3f / scale), cell));
            float size = Math.min(22 * grown, WidgetBoard.largest(context, row.value(), cell, true));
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
            text(item, R.id.widget_when, when, plain(when, 13 * Math.min(1, 1.5f / scale), room));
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
        text(item, R.id.widget_text, title, Math.max(12 / grown, plain(title, 15 * Math.min(1, 1.5f / scale), room)));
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
        return plain(key + title + value, 15 * Math.min(1, 1.5f / scale), room - (key.isEmpty() ? 0 : 10) - (value.isEmpty() ? 0 : 8));
    }

    private void button(RemoteViews root, int id, Action action, int space) {
        String label = action == null ? "" : context.getString(action.label());
        text(root, id, label, plain(label, 15, space - 8));
        if (!example) root.setOnClickPendingIntent(id, action == null ? null : action.tap());
    }
}
