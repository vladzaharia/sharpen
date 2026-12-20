package here.sharpen.mobile;

import static here.sharpen.mobile.WidgetBoard.fitted;
import static here.sharpen.mobile.WidgetBoard.text;

import android.content.Context;
import android.graphics.Bitmap;
import android.view.View;
import android.widget.RemoteViews;
import here.sharpen.mobile.WidgetSurface.Action;
import here.sharpen.mobile.WidgetSurface.Figure;
import here.sharpen.mobile.WidgetSurface.Page;
import here.sharpen.mobile.WidgetSurface.Row;
import here.sharpen.mobile.WidgetSurface.Summary;
import java.util.List;
import java.util.StringJoiner;

/** One native hierarchy per launcher size. All dimensions are dp unless marked sp. */
final class WidgetLayout {
    private final Context context;
    private final WidgetFeed feed;
    private final boolean example, training, wide;
    private final int width, height, accent;
    private final float scale;

    WidgetLayout(Context context, WidgetFeed feed, boolean example, int width, int height) {
        this.context = context;
        this.feed = feed;
        this.example = example;
        this.width = Math.max(48, width);
        this.height = Math.max(48, height);
        scale = Math.max(1, context.getResources().getConfiguration().fontScale);
        training = feed.kind() == WidgetKind.TRAINING;
        wide = width >= 228 || width >= 166 && height < 82;
        accent = context.getColor(training ? R.color.widget_lime : R.color.accent);
    }

    private int px(int dp) { return Math.round(dp * context.getResources().getDisplayMetrics().density); }

    private RemoteViews layout(int id) { return new RemoteViews(context.getPackageName(), id); }

    private static String spoken(CharSequence... lines) {
        StringJoiner words = new StringJoiner(". ");
        for (CharSequence line : lines) if (line.length() > 0) words.add(line);
        return words.toString();
    }

    RemoteViews fit(Page page, WidgetBoard next, Bitmap diagram) {
        boolean standard = next != null && width >= 110 && height >= 78;
        boolean schedule = feed.kind() == WidgetKind.SCHEDULE;
        int room = Math.round(height / scale);
        boolean controls = next == null && page.primary().label() != 0 && width >= 108
                && room >= (wide ? schedule ? 220 : 148 : 194);
        int usable = height - (controls ? 52 : 0);
        int minimum = standard ? width >= 240 ? 150 : 182 : wide ? 94 : training ? 135 : 146;
        int budget = Math.max(0, usable - Math.round(minimum * scale));
        List<Row> rows = page.rows();
        int line = room >= 440 && wide ? 62 : schedule ? 50 : room >= (training ? 332 : 280) && wide ? 44 : 36;
        int strip = 0;
        if (next != null && width >= 270 && budget >= 68 && (room < 390 || width >= 520)) {
            // Allow room between a goalie count and two adjacent deadlines, including
            // the strip's 8dp side padding. Additional facts continue on their own rows.
            int columns = BuildConfig.PRODUCT.equals("stride") ? width / 91 : (width - 16) / 112;
            while (strip < Math.min(columns, rows.size()) && rows.get(strip).key().isEmpty()) strip++;
            if (strip < 2) strip = 0;
        }
        if (strip > 0) budget -= 68;
        int count = width < 106 || standard && room < 218 ? 0 : Math.min(rows.size() - strip, budget / line);
        if (standard && strip + count == 0) return next.fit(width, height);
        int header = usable - count * line - (strip == 0 ? 0 : 68);
        RemoteViews root = layout(R.layout.widget_collection);
        root.removeAllViews(R.id.widget_header);
        root.removeAllViews(R.id.widget_lines);
        if (standard) {
            RemoteViews top = next.fit(width, header);
            if (width >= 240) top.setInt(R.id.widget_score, "setBackgroundResource", R.drawable.widget_header_side);
            root.addView(R.id.widget_header, top);
            root.setContentDescription(R.id.widget_header, null);
            if (!example) root.setOnClickPendingIntent(R.id.widget_header, null);
        } else {
            root.addView(R.id.widget_header, lead(page, header, controls || count > 0, count, diagram));
            String description = spoken(page.figure().label(), page.figure().value(), page.figure().note(),
                    page.summary().title(), page.summary().focus(), page.summary().detail(), page.summary().extra());
            if (training && feed.training() != null && !feed.training().tier().equals("training")) {
                description = spoken(context.getString(feed.training().plus()
                        ? R.string.widget_hone_plus : R.string.widget_hone), description);
            }
            root.setContentDescription(example ? R.id.widget_collection : R.id.widget_header, description);
            if (!example) root.setOnClickPendingIntent(R.id.widget_header, page.primary().tap());
        }
        if (!example) root.setOnClickPendingIntent(R.id.widget_lines, schedule ? null : page.primary().tap());
        if (strip > 0) root.addView(R.id.widget_lines, strip(rows.subList(0, strip)));
        for (int i = 0; i < count; i++) {
            root.addView(R.id.widget_lines, row(rows.get(i + strip), line, i + strip == 0));
        }
        root.setViewVisibility(R.id.widget_controls, controls ? View.VISIBLE : View.GONE);
        // Reapply can reuse a launcher view after logout or a resize. Clear obsolete targets too.
        Action primary = schedule && page.secondary() != null ? page.secondary() : page.primary();
        Action secondary = controls && !schedule && width / scale >= 204 ? page.secondary() : null;
        int buttonWidth = secondary == null ? width - 30 : (width - 40) / 2;
        button(root, R.id.widget_primary, controls ? primary : null, buttonWidth);
        button(root, R.id.widget_secondary, secondary, buttonWidth);
        return root;
    }

    private RemoteViews lead(Page page, int height, boolean below, int count, Bitmap diagram) {
        boolean tiny = !wide && (height < 84 * scale || width < 85 || width < 100 && height < 158 * scale);
        RemoteViews panel = layout(tiny ? R.layout.widget_figure : wide ? R.layout.widget_lead : R.layout.widget_stack);
        Figure figure = page.figure();
        Summary summary = page.summary();
        int size = wide ? Math.round((width - 16) * 0.42f) : width;
        int available = Math.round(height / scale);
        if (!wide && feed.kind() == WidgetKind.SCHEDULE && feed.game() != null) {
            figure = new Figure(GameTime.format(feed.game(), feed.game().start(), "EEE, MMM d"), summary.focus(), "");
            summary = new Summary(summary.title(), summary.detail(), summary.extra(), "");
        }
        if (training && page.primary().label() == R.string.widget_drill_list && (!wide || available < 148)) {
            summary = new Summary(summary.title(), "", "", "");
        }
        if (training && count == 0 && !page.rows().isEmpty() && feed.training() != null
                && feed.training().ice() != null && page.primary().label() == R.string.widget_open_plan) {
            String first = context.getString(R.string.widget_first, feed.training().ice().drills().get(0));
            summary = new Summary(summary.title(), summary.focus(),
                    summary.detail().isEmpty() ? first : summary.detail(), summary.detail().isEmpty() ? "" : first);
        }
        if (!wide && !tiny && available < 146) {
            if (feed.kind() == WidgetKind.TEAM && feed.game() != null && feed.game().captain()
                    && figure.total() > 0) {
                String here = context.getResources().getQuantityString(R.plurals.team_here, figure.progress(),
                        figure.progress(), figure.total());
                figure = new Figure("", WidgetSurface.suffix(figure.progress(),
                        here.substring(String.valueOf(figure.progress()).length())), figure.note());
            } else if (figure.sweater() != 0 || training && figure.total() == 0) {
                if (training && !figure.note().isEmpty()) {
                    String group = summary.focus().isEmpty() ? figure.note() : figure.note() + " · " + summary.focus();
                    if (!summary.focus().isEmpty() && fitted(group, 14, (width - 24) / scale, true) < 10) {
                        group = summary.focus();
                    }
                    summary = new Summary(summary.title(), group, summary.detail(), summary.extra());
                }
                figure = new Figure(figure.label(), figure.value(), "", figure.sweater(), 0, 0);
            }
        }
        // On the smallest face use the available height for the complete dose.
        // The full summary and its observation time remain available to TalkBack.
        if (tiny && training && figure.total() > 0) {
            figure = new Figure(figure.label(), figure.value(), "", 0, figure.progress(), figure.total());
        }
        boolean jersey = feed.kind() == WidgetKind.TEAM && feed.game() != null
                && !feed.game().captain() && !figure.label().isEmpty();
        if (jersey && (tiny || available < 60)) {
            figure = new Figure(figure.label(), figure.value(), "", tiny ? 0 : figure.sweater(), 0, 0);
        }
        int shape;
        if (tiny) shape = training ? R.drawable.widget_lime_score_full : R.drawable.widget_score_full;
        else if (!wide) shape = training ? R.drawable.widget_lime_score_top : R.drawable.widget_score_top;
        else if (below) shape = training ? R.drawable.widget_lime_header_side : R.drawable.widget_header_side;
        else shape = training ? R.drawable.widget_lime_score_side : R.drawable.widget_score_side;
        panel.setInt(R.id.widget_figure, "setBackgroundResource", shape);
        if (wide && training) panel.setImageViewResource(R.id.widget_slant, R.drawable.widget_lime_cut);
        int inset = size < 94 ? 5 : size < 145 ? 9 : 14;
        int end = wide ? 3 : inset;
        // Keep text away from the rounded corners without squeezing the main number.
        boolean cell = tiny && size < 94;
        int edge = !wide ? (cell ? 6 : 4) : available >= 150 ? 12 : available >= 100 ? 7 : 4;
        if (wide && available > 210) edge += Math.round((available - 210) * scale / 2);
        int space = size - inset - end;
        panel.setViewPadding(R.id.widget_figure, px(inset), px(edge), px(end), px(edge));
        int label = available < 80 ? 12 : !wide && available < 185 ? 13
                : size >= 210 && available >= 149 ? 21 : size >= 132 ? 17 : 14;
        if (available < 53) label = Math.max(6, Math.min(label, (available - 8) / 3));
        if (cell && height < 70 && !figure.note().isEmpty()) label = Math.min(label, 10);
        boolean sweater = figure.sweater() != 0 && available >= (wide ? 152 : 256);
        int badge = !sweater && !tiny && space > 77 ? figure.sweater() : 0;
        panel.setTextViewCompoundDrawablesRelative(R.id.widget_label, badge, 0, 0, 0);
        text(panel, R.id.widget_label, figure.label(), fitted(figure.label(), label,
                (space - (badge == 0 ? 0 : 20)) / scale, true));
        CharSequence value = figure.value();
        if (jersey && figure.sweater() == 0) {
            String color = jerseyName(value.toString(), space / scale);
            if (color.isEmpty()) {
                value = context.getString(R.string.widget_team);
                panel.setViewVisibility(R.id.widget_label, View.GONE);
            } else value = color;
        }
        if (training && figure.total() > 0 && value.toString().matches("[1-9][0-9]{0,3} .{1,11}")) {
            // Keep the qualifier in the same TextView as its number.
            int split = value.toString().indexOf(' ');
            value = WidgetSurface.suffix(Integer.parseInt(value.toString().substring(0, split)),
                    value.toString().substring(split));
        }
        boolean wrapped = value.toString().contains("\n");
        boolean paragraph = figure.label().isEmpty() && value instanceof String && value.toString().contains(" ");
        if (paragraph && !wrapped) {
            String task = value.toString();
            int split = task.lastIndexOf(' ');
            value = task.substring(0, split) + "\n" + task.substring(split + 1);
        }
        int lines = wrapped || paragraph ? 2 : 1;
        if (training && figure.total() > 0 && value.length() > 12) {
            // Keep both sides of a repetition or hold together whenever a full dose fits.
            lines = available >= 100 ? 3 : 2;
            if (tiny && fitted(value.toString(), 14, space * lines / scale, true) < 7) {
                value = figure.label();
                panel.setViewVisibility(R.id.widget_label, View.GONE);
            }
        }
        panel.setInt(R.id.widget_number, "setMaxLines", lines);
        text(panel, R.id.widget_number, value, 0);
        text(panel, R.id.widget_note, figure.note(), fitted(figure.note(), label - 1, space / scale, false));
        panel.setViewVisibility(R.id.widget_shirt, sweater ? View.VISIBLE : View.GONE);
        panel.setImageViewResource(R.id.widget_shirt, sweater ? figure.sweater() : 0);
        boolean bar = figure.total() > 0 && space >= 74 && available >= (wide ? 104 : 210);
        panel.setViewVisibility(R.id.widget_meter, bar ? View.VISIBLE : View.GONE);
        if (bar) panel.setImageViewBitmap(R.id.widget_meter,
                WidgetBoard.rail(context, figure.progress(), figure.total(), px(space), px(2)));
        else panel.setImageViewResource(R.id.widget_meter, 0);
        if (!tiny) summary(panel, summary, wide ? width - size - 16 : width, available);
        if (wide && diagram != null && available >= (summary.extra().isEmpty() ? summary.detail().isEmpty() ? 121 : 148 : 180)
                && (page.primary().label() != R.string.widget_drill_list || available >= 148)) {
            panel.setViewPadding(R.id.widget_summary, px(5), px(10), px(12), px(6));
            panel.setImageViewBitmap(R.id.widget_diagram, diagram);
            panel.setViewVisibility(R.id.widget_diagram, View.VISIBLE);
        }
        return panel;
    }

    // Never suggest a different sweater by showing just part of a custom name.
    private String jerseyName(String name, float room) {
        float best = fitted(name, 16, room, true);
        if (best >= 16) return name;
        String chosen = name;
        for (int i = name.indexOf(' '); i > 0; i = name.indexOf(' ', i + 1)) {
            String first = name.substring(0, i).trim();
            String last = name.substring(i + 1).trim();
            float fit = Math.min(fitted(first, 16, room, true), fitted(last, 16, room, true));
            if (fit > best) {
                best = fit;
                chosen = first + "\n" + last;
            }
        }
        return best >= 5 ? chosen : "";
    }

    private void summary(RemoteViews panel, Summary summary, int side, int height) {
        int edge = wide ? 0 : 5;
        panel.setViewPadding(R.id.widget_summary, px(wide ? 5 : 12), px(edge), px(12), px(edge));
        int space = side - (wide ? 17 : 24);
        float room = space / scale;
        int font = !wide && height < 175 ? 14 : room > 218 && height >= 145 ? 24 : room > 192 ? 19 : room > 135 ? 16 : 14;
        String title = summary.title();
        float nameRoom = (space - 23) / scale;
        if (training && feed.training() != null) {
            var team = feed.training();
            int mark = team.plus() ? R.drawable.widget_hone_plus
                    : team.tier().equals("hone") ? R.drawable.widget_hone : 0;
            float markSpace = (team.plus() ? 31 : 21) / scale;
            if (mark != 0 && height >= 86 && fitted(title, font, nameRoom - markSpace, true) >= 11) {
                nameRoom -= markSpace;
            } else mark = 0;
            panel.setTextViewCompoundDrawablesRelative(R.id.widget_name, R.drawable.widget_mark, 0, mark, 0);
        }
        if (!training && feed.game() != null && !feed.game().team().isEmpty()
                && fitted(title, font, nameRoom, true) < font - 2) title = feed.game().team();
        text(panel, R.id.widget_name, title, Math.max(10, fitted(title, font, nameRoom, true)));
        boolean focus = height >= (wide ? 46 : 109);
        int emphasis = feed.kind() == WidgetKind.SCHEDULE && wide ? 26 : font + 1;
        text(panel, R.id.widget_focus, focus ? summary.focus() : "",
                Math.max(Math.min(8, 12 / scale), fitted(summary.focus(), emphasis, room, true)));
        panel.setTextColor(R.id.widget_focus, accent);
        boolean detail = height >= (wide ? 78 : 146);
        String subline = fitDate(summary.detail(), room);
        text(panel, R.id.widget_subline, detail ? subline : "",
                Math.max(8, fitted(subline, font - 1, room, false)));
        boolean extra = height >= (wide ? 105 : 188);
        String aside = fitDate(summary.extra(), room);
        text(panel, R.id.widget_aside, extra ? aside : "",
                Math.max(8, fitted(aside, font - 1, room, false)));
    }

    private String fitDate(String value, float room) {
        if (feed.kind() != WidgetKind.TEAM || feed.game() == null || room >= 116) return value;
        boolean use24 = android.text.format.DateFormat.is24HourFormat(context);
        return value.equals(GameTime.widgetDate(feed.game(), true, false, use24))
                ? GameTime.widgetDate(feed.game(), true, true, use24) : value;
    }

    private RemoteViews strip(List<Row> rows) {
        RemoteViews strip = layout(R.layout.widget_strip);
        strip.removeAllViews(R.id.widget_strip);
        for (Row row : rows) {
            RemoteViews fact = layout(R.layout.widget_fact);
            fact.setTextViewText(R.id.widget_fact_label, row.title());
            fact.setTextViewText(R.id.widget_fact_value, row.value());
            fact.setContentDescription(R.id.widget_fact, spoken(row.title(), row.value()));
            strip.addView(R.id.widget_strip, fact);
        }
        return strip;
    }

    private RemoteViews row(Row row, int height, boolean first) {
        if (feed.kind() == WidgetKind.SCHEDULE && width / scale < 225) {
            RemoteViews appointment = layout(R.layout.widget_appointment);
            String title = row.title();
            if (!feed.game().team().isEmpty() && title.startsWith(feed.game().team() + " ")) {
                title = title.substring(feed.game().team().length() + 1);
            }
            text(appointment, R.id.widget_text, title, Math.min(16, 18 / scale));
            text(appointment, R.id.widget_metric, row.key() + " · " + row.value(), 0);
            appointment.setContentDescription(R.id.widget_row, spoken(row.key(), row.title(), row.value()));
            if (!example) appointment.setOnClickPendingIntent(R.id.widget_row, row.tap());
            return appointment;
        }
        RemoteViews item = layout(R.layout.widget_row);
        int padding = (height - 26) / 2;
        int edge = width < 170 ? 9 : 14;
        item.setViewPadding(R.id.widget_row, px(edge), px(padding), px(edge), px(first ? padding : padding - 1));
        float space = (width - 2 * edge) / scale;
        int max = Math.min(height >= 56 ? 21 : width >= 320 ? 18 : 15, (int) (20 / scale));
        if (training && space < 174) max = Math.min(max, 12);
        float share = (space - 16) / 2;
        // Account for both wrap-content labels and their margins in widget_row.
        // Keep the actual equipment, drill or deadline readable on narrow launchers.
        float keySize = fitted(row.key(), max, share, true);
        float valueSize = fitted(row.value(), max, share, true);
        float keyWidth = row.key().isEmpty() ? 0 : WidgetBoard.measured(row.key(), keySize, true) + 9;
        float valueWidth = row.value().isEmpty() ? 0 : WidgetBoard.measured(row.value(), valueSize, true) + 7;
        boolean duration = training && !row.value().isEmpty();
        int textSize = duration && space < 202 ? Math.min(max, 13) : max;
        float remaining = space - keyWidth - valueWidth;
        boolean tight = fitted(row.title(), textSize, remaining, false) < 11;
        boolean hideValue = tight && duration;
        boolean hideKey = tight && training && row.key().equals(context.getString(R.string.widget_equipment));
        if (hideValue) remaining += valueWidth;
        if (hideKey) remaining += keyWidth;
        text(item, R.id.widget_key, hideKey ? "" : row.key(), keySize);
        item.setTextColor(R.id.widget_key, accent);
        text(item, R.id.widget_metric, hideValue ? "" : row.value(), valueSize);
        float minimum = Math.min(11, 14 / scale);
        text(item, R.id.widget_text, row.title(), Math.max(minimum, fitted(row.title(), textSize, remaining, false)));
        item.setContentDescription(R.id.widget_row, spoken(row.key(), row.title(), row.value()));
        if (!example && row.tap() != null) item.setOnClickPendingIntent(R.id.widget_row, row.tap());
        return item;
    }

    private void button(RemoteViews root, int id, Action action, int space) {
        String label = action == null ? "" : context.getString(action.label());
        text(root, id, label, fitted(label, 16, space / scale, true));
        if (training) {
            root.setInt(id, "setBackgroundResource", R.drawable.widget_lime_action);
            root.setTextColor(id, accent);
        }
        if (!example) root.setOnClickPendingIntent(id, action == null ? null : action.tap());
    }
}
