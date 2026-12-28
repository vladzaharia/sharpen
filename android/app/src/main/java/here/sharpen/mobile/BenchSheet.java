package here.sharpen.mobile;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.res.XmlResourceParser;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.pdf.PdfDocument;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.text.TextPaint;
import android.text.format.DateFormat;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.PlanStore.Sample;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.xmlpull.v1.XmlPullParser;
import org.xmlpull.v1.XmlPullParserException;

/**
 * Print or save just the published sheet, directly to the system's document pipe.
 * Every measure is in points and is the same on iPhone (ios/Shared/BenchSheet.swift).
 */
final class BenchSheet extends PrintDocumentAdapter {
    private final Context context;
    private final String scope;
    private final Plan plan;
    private PrintAttributes attributes;

    BenchSheet(Context context, String scope, Plan plan) {
        this.context = context.getApplicationContext();
        this.scope = scope;
        this.plan = plan;
    }

    static boolean print(Activity activity, String scope, Plan plan) {
        PrintManager manager = activity.getSystemService(PrintManager.class);
        if (manager == null || plan.published() == 0 || plan.bench().isEmpty()) return false;
        return manager.print(activity.getString(R.string.bench_sheet), new BenchSheet(activity, scope, plan),
                null) != null;
    }

    @Override public void onLayout(PrintAttributes old, PrintAttributes next, CancellationSignal cancelled,
                                   LayoutResultCallback callback, Bundle extras) {
        if (cancelled.isCanceled()) {
            callback.onLayoutCancelled();
            return;
        }
        attributes = next;
        callback.onLayoutFinished(new PrintDocumentInfo.Builder(context.getString(R.string.bench_sheet) + ".pdf")
                .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).setPageCount(1).build(), !next.equals(old));
    }

    @Override public void onWrite(PageRange[] pages, ParcelFileDescriptor destination, CancellationSignal cancelled,
                                  WriteResultCallback callback) {
        PrintAttributes options = attributes;
        PlanStore.SERIAL.execute(() -> {
            boolean written = false;
            try (OutputStream output = new ParcelFileDescriptor.AutoCloseOutputStream(destination)) {
                if (!cancelled.isCanceled()) {
                    Sample sample = new PlanStore(context).shown();
                    if (sample != null && sample.snapshot().scope().equals(scope)
                            && current(sample.snapshot().plans().get(plan.id()), sample.now())) {
                        write(options, output);
                        written = true;
                    }
                }
            } catch (IOException | RuntimeException unavailable) {
                written = false;
            }
            if (cancelled.isCanceled()) callback.onWriteCancelled();
            else if (written) callback.onWriteFinished(new PageRange[]{PageRange.ALL_PAGES});
            else callback.onWriteFailed(context.getString(R.string.bench_unavailable));
        });
    }

    boolean current(Plan candidate, long now) {
        return candidate != null && candidate.active(now) && candidate.published() == plan.published()
                && candidate.bench().equals(plan.bench()) && candidate.title().equals(plan.title())
                && candidate.start() == plan.start() && candidate.zone().equals(plan.zone());
    }

    void write(PrintAttributes options, OutputStream output) throws IOException {
        PrintAttributes.MediaSize media = options.getMediaSize();
        if (media == null) throw new IOException("No paper");
        int paperWidth = Math.round(media.getWidthMils() * 0.072f);
        int paperHeight = Math.round(media.getHeightMils() * 0.072f);
        // Paper that is on its side or smaller than the sheet takes a whole Letter page, scaled down.
        boolean fits = paperHeight >= paperWidth && paperWidth >= 595 && paperHeight >= 792;
        int width = fits ? paperWidth : 612;
        int height = fits ? paperHeight : 792;
        float scale = fits ? 1 : Math.min(paperWidth / 612f, paperHeight / 792f);
        PdfDocument document = new PdfDocument();
        try {
            PdfDocument.Page page = document.startPage(
                    new PdfDocument.PageInfo.Builder(paperWidth, paperHeight, 1).create());
            try {
                Canvas canvas = page.getCanvas();
                canvas.translate((paperWidth - width * scale) / 2, (paperHeight - height * scale) / 2);
                canvas.scale(scale, scale);
                render(canvas, width, height);
            } finally {
                document.finishPage(page);
            }
            document.writeTo(output);
        } finally {
            document.close();
        }
    }

    private static final float MARGIN = 36;
    /** The black band and the line numbers climb this much for each point to the right. */
    private static final float CLIMB = 0.0875f;

    private void render(Canvas canvas, float width, float height) throws IOException {
        StringBuilder venue = new StringBuilder();
        for (String word : RinkWords.place(plan.place()).split("[\\s\\p{Z}]+")) {
            if (word.isEmpty() || venue.length() >= 80) continue;
            if (venue.length() > 0) venue.append(' ');
            venue.append(word, 0, Math.min(word.length(), 80));
        }
        String when = moment(plan.start()) + (venue.length() == 0 ? "" : ", " + venue);
        Heading heading = new Heading(when, plan.title(), width - 2 * MARGIN);
        List<Row> rows = new ArrayList<>();
        for (String line : plan.bench()) rows.add(Row.of(line));
        Body body = null;
        for (Size size : Size.ALL) {
            body = Body.of(rows, size, width, height);
            if (body != null) break;
        }
        // A partial sheet can put the wrong skater on the ice.
        if (body == null) throw new IOException("Sheet does not fit");
        heading.draw(canvas, width);
        body.draw(canvas);
        mark(canvas, height);
        new Ink(context.getString(R.string.game_published, moment(plan.published())), face(10, 600, Cut.STANDARD))
                .draw(canvas, width - MARGIN, height - MARGIN - 2, 1, Color.BLACK);
    }

    /** "Sat Dec 26, 7:15 PM" */
    private String moment(long instant) {
        String time = DateFormat.is24HourFormat(context) ? "H:mm" : "h:mm\u00a0a";
        return GameTime.format(plan, instant, "EEE MMM d") + ", " + GameTime.format(plan, instant, time);
    }

    /**
     * The S, 13.64 high, and the name beside it. A drawable would be printed as dots, so its paths are
     * read and drawn as they are, and the page stays an outline.
     */
    @SuppressLint("ResourceType")
    private void mark(Canvas canvas, float height) throws IOException {
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        canvas.save();
        canvas.translate(MARGIN, height - MARGIN - 13.64f);
        try (XmlResourceParser xml = context.getResources().getXml(R.drawable.sheet_mark)) {
            for (int event = xml.next(); event != XmlPullParser.END_DOCUMENT; event = xml.next()) {
                if (event != XmlPullParser.START_TAG || !"path".equals(xml.getName())) continue;
                Path path = path(xml.getAttributeValue("http://schemas.android.com/apk/res/android", "pathData"));
                path.setFillType(Path.FillType.EVEN_ODD);
                canvas.drawPath(path, paint);
            }
        } catch (XmlPullParserException broken) {
            throw new IOException(broken);
        }
        canvas.restore();
    }

    private static final Pattern STEP = Pattern.compile("([MLCQZ])([^MLCQZ]*)");

    /** The mark's paths hold only these absolute commands. */
    private static Path path(String data) {
        Path path = new Path();
        Matcher step = STEP.matcher(data);
        while (step.find()) {
            String[] parts = step.group(2).trim().split(" ");
            float[] v = new float[step.group(2).trim().isEmpty() ? 0 : parts.length];
            for (int i = 0; i < v.length; i++) v[i] = Float.parseFloat(parts[i]);
            switch (step.group(1)) {
                case "M" -> path.moveTo(v[0], v[1]);
                case "L" -> path.lineTo(v[0], v[1]);
                case "C" -> path.cubicTo(v[0], v[1], v[2], v[3], v[4], v[5]);
                case "Q" -> path.quadTo(v[0], v[1], v[2], v[3]);
                default -> path.close();
            }
        }
        return path;
    }

    // What a row says

    private static final Pattern PLAYER = Pattern.compile("#(\\S{1,4})\\s+(.+)");
    private static final Pattern UNIT = Pattern.compile("(Line|Pair) (\\d+)");

    private record Player(String number, String name) {
        static Player of(String text) {
            Matcher match = PLAYER.matcher(text);
            return match.matches() ? new Player(match.group(1), match.group(2)) : new Player(null, text);
        }
    }

    private enum Kind { GOALIE, UNIT, GROUP, WHOLE }

    /**
     * A line or a pair has its word, its number and who is on it; any other place, such as Spare, its word.
     * A row that does not read as a place and its players is printed as it came.
     */
    private record Row(Kind kind, String word, String number, List<Player> players) {
        static Row of(String text) {
            List<String> parts = new ArrayList<>();
            for (String part : text.split(" · ")) if (!part.isEmpty()) parts.add(part);
            if (parts.size() < 2) return new Row(Kind.WHOLE, text, "", List.of());
            List<Player> players = new ArrayList<>();
            for (String part : parts.subList(1, parts.size())) players.add(Player.of(part));
            if (parts.get(0).equals("Goalie")) return new Row(Kind.GOALIE, parts.get(0), "", players);
            Matcher unit = UNIT.matcher(parts.get(0));
            return unit.matches() ? new Row(Kind.UNIT, unit.group(1), unit.group(2), players)
                    : new Row(Kind.GROUP, parts.get(0), "", players);
        }
    }

    // Type

    /** The system has no expanded cut: its widest black is scaled across. */
    private enum Cut { EXPANDED, STANDARD, CONDENSED }

    private static TextPaint face(float size, int weight, Cut cut) {
        TextPaint paint = new TextPaint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG | Paint.LINEAR_TEXT_FLAG);
        paint.setHinting(Paint.HINTING_OFF);
        String family = cut == Cut.CONDENSED ? "sans-serif-condensed" : "sans-serif";
        if (Build.VERSION.SDK_INT >= 28) {
            paint.setTypeface(Typeface.create(Typeface.create(family, Typeface.NORMAL), weight, false));
        } else {
            paint.setTypeface(Typeface.create(family, weight >= 600 ? Typeface.BOLD : Typeface.NORMAL));
        }
        if (cut == Cut.EXPANDED) paint.setTextScaleX(1.15f);
        paint.setTextSize(size);
        return paint;
    }

    private static RectF bounds(Paint paint, String text) {
        Path path = new Path();
        paint.getTextPath(text, 0, text.length(), 0, 0, path);
        RectF bounds = new RectF();
        path.computeBounds(bounds, true);
        // A colour glyph, such as an emoji, has no outline on some Androids, and would measure as nothing.
        Rect ink = new Rect();
        paint.getTextBounds(text, 0, text.length(), ink);
        if (ink.left < bounds.left - 2 || ink.right > bounds.right + 2) bounds.union(new RectF(ink));
        return bounds;
    }

    private static float capHeight(Paint paint) {
        return -bounds(paint, "H").top;
    }

    /** A run of one font. Its ink, not its side bearing, starts at x. */
    private static final class Ink {
        final String text;
        final TextPaint paint;
        final float bearing;
        final float width;
        final float cap;

        Ink(String text, TextPaint paint) {
            this.text = text;
            this.paint = paint;
            RectF bounds = bounds(paint, text);
            bearing = bounds.left;
            width = bounds.width();
            cap = capHeight(paint);
        }

        float size() {
            return paint.getTextSize();
        }

        void draw(Canvas canvas, float x, float baseline) {
            draw(canvas, x, baseline, 0, Color.BLACK);
        }

        void draw(Canvas canvas, float x, float baseline, float anchor, int color) {
            paint.setColor(color);
            canvas.drawText(text, x - bearing - width * anchor, baseline, paint);
        }

        /** Draw on the climb. The baseline is the one at x. */
        void climb(Canvas canvas, float x, float baseline, int color) {
            canvas.save();
            canvas.translate(x, baseline);
            canvas.skew(0, -CLIMB);
            draw(canvas, 0, 0, 0, color);
            canvas.restore();
        }
    }

    /** The parts of a name that stay whole: it breaks after a space, a hyphen or an underscore. */
    private static List<String> words(String text) {
        List<String> words = new ArrayList<>();
        int start = 0;
        for (int i = 0; i < text.length(); i++) {
            if (" -_".indexOf(text.charAt(i)) >= 0 || i == text.length() - 1) {
                words.add(text.substring(start, i + 1));
                start = i + 1;
            }
        }
        return words;
    }

    /** A word of more letters than this may break inside, so that one of them does not shrink the sheet. */
    private static final int LONGEST = 16;

    private static List<Ink> wrap(String text, TextPaint paint, float width, boolean anywhere) {
        List<String> pieces = new ArrayList<>();
        for (String word : words(text)) {
            if (anywhere || word.codePointCount(0, word.length()) > LONGEST) {
                word.codePoints().forEach(letter -> pieces.add(new String(Character.toChars(letter))));
            } else {
                pieces.add(word);
            }
        }
        List<Ink> lines = new ArrayList<>();
        String line = "";
        for (String piece : pieces) {
            if (new Ink((line + piece).trim(), paint).width <= width) {
                line += piece;
                continue;
            }
            if (line.isEmpty() || new Ink(piece.trim(), paint).width > width) return null;
            lines.add(new Ink(line.trim(), paint));
            line = piece;
        }
        lines.add(new Ink(line.trim(), paint));
        return lines;
    }

    /** One line, its end given up for "…". The last resort, when not even the floor size holds every letter. */
    private static List<Ink> cut(String text, TextPaint paint, float width) {
        Ink line = new Ink(text.trim(), paint);
        for (int end = text.length(); line.width > width && end > 0;) {
            end = text.offsetByCodePoints(end, -1);
            line = new Ink(text.substring(0, end).trim() + "…", paint);
        }
        return line.width <= width ? List.of(line) : null;
    }

    // Top

    private record Step(float size, int weight, Cut cut, int lines) {}

    private static List<Ink> fit(String text, List<Step> steps, float width) {
        for (boolean anywhere : new boolean[]{false, true}) {
            for (Step step : steps) {
                List<Ink> lines = wrap(text, face(step.size(), step.weight(), step.cut()), width, anywhere);
                if (lines != null && lines.size() <= step.lines()) return lines;
            }
        }
        Step last = steps.get(steps.size() - 1);
        return cut(text, face(last.size(), last.weight(), last.cut()), width);
    }

    private static final class Heading {
        private final List<Ink> when;
        private final List<Ink> title;

        Heading(String when, String title, float width) throws IOException {
            List<Step> small = new ArrayList<>();
            small.add(new Step(17, 700, Cut.STANDARD, 1));
            small.add(new Step(17, 700, Cut.CONDENSED, 1));
            for (int size = 14; size >= 8; size--) {
                small.add(new Step(size, 700, Cut.CONDENSED, 1 + (int) (34 / (size * 1.08))));
            }
            List<Step> large = new ArrayList<>();
            for (Cut cut : Cut.values()) large.add(new Step(47, 900, cut, 1));
            for (int size = 46; size >= 8; size--) {
                large.add(new Step(size, 900, Cut.CONDENSED, size > 24 ? 1 : size > 17 ? 2 : 3));
            }
            // The band climbs over the right end of this row, so the row stops before it.
            this.when = fit(when, small, width * 0.8f);
            this.title = title.trim().isEmpty() ? List.of() : fit(title, large, width);
            if (this.when == null || this.title == null) throw new IOException("Sheet does not fit");
        }

        void draw(Canvas canvas, float width) {
            for (int i = 0; i < when.size(); i++) {
                Ink line = when.get(when.size() - 1 - i);
                line.draw(canvas, MARGIN, 58 - i * line.size() * 1.08f);
            }
            Path band = new Path();
            band.moveTo(0, 116);
            band.lineTo(width, 116 - CLIMB * width);
            band.lineTo(width, 176 - CLIMB * width);
            band.lineTo(0, 176);
            band.close();
            canvas.drawPath(band, new Paint(Paint.ANTI_ALIAS_FLAG));
            if (title.isEmpty()) return;
            float lead = title.get(0).size();
            float block = title.get(0).cap + (title.size() - 1) * lead;
            for (int i = 0; i < title.size(); i++) {
                Ink line = title.get(i);
                line.climb(canvas, MARGIN, 146 - CLIMB * MARGIN - block / 2 + line.cap + i * lead, Color.WHITE);
            }
        }
    }

    // Rows

    /** The face of the numbers, and the one whose capitals are this high. */
    private static TextPaint numbers(float size) {
        return face(size, 900, Cut.CONDENSED);
    }

    private static TextPaint numbersOfCap(float cap) {
        return numbers(cap / capHeight(numbers(100)) * 100);
    }

    /**
     * Names and numbers grow and shrink together. {@code grows}: goalies and rows of players with room to
     * spare take larger names than the rest.
     */
    private record Size(float name, int columns, boolean grows, boolean anywhere, boolean cuts) {
        static final List<Size> ALL = all();

        private static List<Size> all() {
            List<Size> sizes = new ArrayList<>();
            for (int name = 38; name >= 16; name--) {
                sizes.add(new Size(name, 1, true, false, false));
                sizes.add(new Size(name, 1, false, false, false));
            }
            for (int name = 38; name >= 16; name--) sizes.add(new Size(name, 2, false, false, false));
            for (int columns = 1; columns <= 2; columns++) sizes.add(new Size(16, columns, false, true, false));
            for (int columns = 1; columns <= 2; columns++) sizes.add(new Size(16, columns, false, false, true));
            return sizes;
        }

        /** 48 beside a name of 28 or more, 22 beside one of 16. */
        float number() {
            return name >= 28 ? 48 : 22 + (name - 16) * 26 / 12;
        }

        /** Air in a row above and below its tallest player. Where names are cut there is none to spare. */
        float air() {
            return cuts ? 0 : 2.5f + (name - 16) * 0.8f;
        }

        /** Spares stand smaller, never under the floor. */
        Size small() {
            return new Size(Math.max(16, name * 0.65f), columns, false, anywhere, cuts);
        }

        /** The sizes to try before this one is taken as it is, largest first, to 0.8 of the number. */
        List<Size> larger() {
            List<Size> sizes = new ArrayList<>();
            if (grows) {
                for (float larger = (float) Math.floor(number() * 0.8f); larger > name; larger--) {
                    sizes.add(new Size(larger, columns, true, anywhere, cuts));
                }
            }
            return sizes;
        }
    }

    private static float indent(Ink number) {
        return number == null ? 0 : number.width + Math.max(4.5f, number.cap * 0.22f);
    }

    /** One player: the number and, beside it, the name on one line or more. */
    private record Cell(Ink number, List<Ink> name) {
        static Cell of(Player player, Size size, Cut cut, float width) {
            Ink number = player.number() == null ? null : new Ink(player.number(), numbers(size.number()));
            float room = width - indent(number);
            // An empty spot is not a name: it stays light.
            TextPaint face = face(size.name(), player.name().equals("Open") ? 400 : 700, cut);
            List<Ink> name = room <= 0 ? null : size.cuts() ? BenchSheet.cut(player.name(), face, room)
                    : wrap(player.name(), face, room, size.anywhere());
            if (name == null && size.cuts() && number != null) {
                // A number that leaves no room for a name is part of the name.
                number = null;
                name = BenchSheet.cut("#" + player.number() + " " + player.name(), face, width);
            }
            return name == null ? null : new Cell(number, name);
        }

        float descent() {
            return name.get(0).size() * 0.21f;
        }

        float width() {
            float widest = 0;
            for (Ink line : name) widest = Math.max(widest, line.width);
            return indent(number) + widest;
        }

        float block() {
            return name.get(0).cap + (name.size() - 1) * name.get(0).size();
        }

        float height() {
            return Math.max(number == null ? 0 : number.cap, block());
        }

        /**
         * The baseline of the numbers, this high, is the one of every name of one line, also without a number.
         * A longer name is centred on it.
         */
        void draw(Canvas canvas, float x, float middle, float cap) {
            if (number != null) number.draw(canvas, x, middle + number.cap / 2);
            float lead = name.get(0).size();
            float first = middle + (name.size() == 1 ? Math.max(cap, block()) : block()) / 2
                    - (name.size() - 1) * lead;
            for (int i = 0; i < name.size(); i++) name.get(i).draw(canvas, x + indent(number), first + i * lead);
        }
    }

    /** A row of the page. It takes a share of the free height between its need and its limit. */
    private record Block(Row row, List<List<Cell>> strips, List<Ink> lines, float share, float need, float limit) {
        float height(float unit) {
            return Math.min(Math.max(unit * share, need), Math.max(limit, need));
        }
    }

    /** The places of the rows with as many players, the size of their names and how wide the letters are cut. */
    private record Places(Size size, Cut cut, float[] widths) {}

    private static float total(List<Block> blocks, float unit) {
        float sum = 0;
        for (Block block : blocks) sum += block.height(unit);
        return sum;
    }

    /** Three across at most. Four stand two and two, five three and two. */
    private static List<List<Player>> abreast(List<Player> players) {
        List<List<Player>> strips = new ArrayList<>();
        int rows = (players.size() + 2) / 3;
        if (rows == 0) return strips;
        int across = (players.size() + rows - 1) / rows;
        for (int i = 0; i < players.size(); i += across) {
            strips.add(players.subList(i, Math.min(i + across, players.size())));
        }
        return strips;
    }

    private static final float GAP = 10;

    private record Try(Size size, Cut cut, boolean broken) {}

    /**
     * The places are the same in every row with as many players, so that they stand in columns: equal if
     * everyone fits, else each as wide as its widest player and a share of what is left.
     * Letters of the usual width come first, then condensed ones, then names on more lines.
     */
    private static Map<Integer, Places> places(List<List<Player>> strips, Size size, float width) {
        Map<Integer, List<List<Player>>> counts = new TreeMap<>();
        for (List<Player> strip : strips) counts.computeIfAbsent(strip.size(), n -> new ArrayList<>()).add(strip);
        Map<Integer, Places> result = new TreeMap<>();
        for (Map.Entry<Integer, List<List<Player>>> entry : counts.entrySet()) {
            int count = entry.getKey();
            float room = width - (count - 1) * GAP;
            List<Try> tries = new ArrayList<>();
            for (Size larger : size.larger()) tries.add(new Try(larger, Cut.STANDARD, false));
            tries.add(new Try(size, Cut.STANDARD, false));
            tries.add(new Try(size, Cut.CONDENSED, false));
            tries.add(new Try(size, Cut.CONDENSED, true));
            for (Try step : tries) {
                float[] widest = new float[count];
                float free = room;
                boolean equal = true;
                for (int i = 0; i < count; i++) {
                    for (List<Player> strip : entry.getValue()) {
                        widest[i] = Math.max(widest[i],
                                narrowest(strip.get(i), step.size(), step.cut(), step.broken()));
                    }
                    free -= widest[i];
                    equal &= widest[i] <= room / count;
                }
                if (!equal && free < 0) continue;
                float[] widths = new float[count];
                for (int i = 0; i < count; i++) widths[i] = equal ? room / count : widest[i] + free / count;
                result.put(count, new Places(step.size(), step.cut(), widths));
                break;
            }
            if (!result.containsKey(count)) {
                if (!size.cuts()) return null;
                float[] widths = new float[count];
                for (int i = 0; i < count; i++) widths[i] = room / count;
                result.put(count, new Places(size, Cut.CONDENSED, widths));
            }
        }
        return result;
    }

    private static float narrowest(Player player, Size size, Cut cut, boolean broken) {
        if (broken && size.anywhere()) return 90;
        // No line of a broken name is narrower than its longest word.
        List<String> parts = new ArrayList<>();
        if (broken) {
            for (String word : words(player.name())) {
                parts.add(word.substring(0, word.offsetByCodePoints(0,
                        Math.min(LONGEST, word.codePointCount(0, word.length())))));
            }
        } else {
            parts.add(player.name());
        }
        float widest = 0;
        for (String part : parts) {
            Ink number = player.number() == null ? null : new Ink(player.number(), numbers(size.number()));
            TextPaint face = face(size.name(), player.name().equals("Open") ? 400 : 700, cut);
            widest = Math.max(widest, indent(number) + new Ink(part.trim(), face).width);
        }
        return widest + 0.01f;
    }

    private static final class Body {
        private final float width;
        private final Size size;
        private float gutter;
        private float column;
        private final List<Block> goalies = new ArrayList<>();
        private final List<List<Block>> parts = new ArrayList<>();
        private Map<Integer, Places> places;
        private Map<Integer, Places> smallPlaces;
        private float unit;
        /** The word stands over the number of the line, in every row or in none. */
        private boolean stacked;

        private Body(float width, Size size) {
            this.width = width;
            this.size = size;
        }

        private static List<List<Cell>> strips(List<Player> players, Map<Integer, Places> places) {
            List<List<Cell>> strips = new ArrayList<>();
            for (List<Player> strip : abreast(players)) {
                Places at = places.get(strip.size());
                List<Cell> cells = new ArrayList<>();
                for (int i = 0; i < strip.size(); i++) {
                    Cell cell = Cell.of(strip.get(i), at.size(), at.cut(), at.widths()[i]);
                    if (cell == null) return null;
                    cells.add(cell);
                }
                strips.add(cells);
            }
            return strips;
        }

        private static float need(List<List<Cell>> strips, Size size) {
            float sum = 0;
            for (List<Cell> strip : strips) {
                float tallest = 0;
                for (Cell cell : strip) tallest = Math.max(tallest, cell.height() + cell.descent());
                sum += tallest + size.air();
            }
            return sum;
        }

        /** The page at this size, or null if it does not fit. */
        static Body of(List<Row> rows, Size size, float pageWidth, float pageHeight) {
            Body body = new Body(pageWidth, size);
            float width = pageWidth - 2 * MARGIN;
            float gutter = size.columns() == 1 ? 76 : 60;
            float column = size.columns() == 1 ? width : (width - 20) / 2;
            float tall = 104 * pageHeight / 792;
            body.gutter = gutter;
            body.column = column;

            List<List<Player>> units = new ArrayList<>();
            List<List<Player>> groups = new ArrayList<>();
            for (Row row : rows) {
                if (row.kind() == Kind.UNIT) units.addAll(abreast(row.players()));
                if (row.kind() == Kind.GROUP) groups.addAll(abreast(row.players()));
            }
            body.places = places(units, size, column - gutter);
            body.smallPlaces = places(groups, size.small(), column - gutter);
            if (body.places == null || body.smallPlaces == null) return null;

            List<Block> blocks = new ArrayList<>();
            for (Row row : rows) {
                switch (row.kind()) {
                    case GOALIE -> {
                        for (Player player : row.players()) {
                            Cell cell = null;
                            List<Size> wider = size.larger();
                            wider.add(size);
                            for (Size larger : wider) {
                                Cell wide = Cell.of(player, larger, Cut.STANDARD, width - 108);
                                // A cut name is one line, but it is not the whole name.
                                if (wide != null && wide.name().size() == 1 && !larger.cuts()) {
                                    cell = wide;
                                    break;
                                }
                            }
                            if (cell == null) cell = Cell.of(player, size, Cut.CONDENSED, width - 108);
                            if (cell == null) return null;
                            body.goalies.add(new Block(row, List.of(List.of(cell)), List.of(), 0.8f,
                                    cell.height() + size.name() / 2 + 8, 62));
                        }
                    }
                    case UNIT -> {
                        List<List<Cell>> strips = strips(row.players(), body.places);
                        if (strips == null) return null;
                        float share = 0.5f + strips.size() * 0.5f;
                        blocks.add(new Block(row, strips, List.of(), share, need(strips, size) + 1, tall * share));
                    }
                    case GROUP -> {
                        List<List<Cell>> strips = strips(row.players(), body.smallPlaces);
                        if (strips == null) return null;
                        float share = 0.62f * strips.size();
                        blocks.add(new Block(row, strips, List.of(), share, need(strips, size.small()) + 1,
                                tall * share));
                    }
                    case WHOLE -> {
                        TextPaint face = face(size.name(), 700, Cut.CONDENSED);
                        List<Ink> lines = size.cuts() ? cut(row.word(), face, column)
                                : wrap(row.word(), face, column, size.anywhere());
                        if (lines == null) return null;
                        float height = capHeight(face) + (lines.size() - 1) * size.name() + size.name() * 0.21f;
                        blocks.add(new Block(row, List.of(), lines, 0.62f, height + size.air() + 1, tall * 0.62f));
                    }
                }
            }
            // Nobody in the net is the thing to see: the box stays, empty.
            if (body.goalies.isEmpty()) {
                body.goalies.add(new Block(new Row(Kind.GOALIE, "Goalie", "", List.of()), List.of(), List.of(), 0.8f,
                        size.name() + 16, 62));
            }

            float available = pageHeight - MARGIN - 26 - 192 - 10 * body.goalies.size();
            if (size.columns() == 1) {
                body.parts.add(blocks);
            } else {
                // The first column ends where the longer of the two is shortest.
                int split = 0;
                float shortest = Float.MAX_VALUE;
                for (int i = 0; i <= blocks.size(); i++) {
                    float longest = Math.max(total(blocks.subList(0, i), 0),
                            total(blocks.subList(i, blocks.size()), 0));
                    if (longest < shortest) {
                        shortest = longest;
                        split = i;
                    }
                }
                body.parts.add(blocks.subList(0, split));
                body.parts.add(blocks.subList(split, blocks.size()));
            }
            if (!body.fits(0, available)) return null;
            float low = 0;
            float high = tall;
            if (body.fits(high, available)) low = high;
            while (high - low > 0.1f) {
                float middle = (low + high) / 2;
                if (body.fits(middle, available)) low = middle;
                else high = middle;
            }
            body.unit = low;
            body.stacked = size.columns() == 1;
            for (Block block : blocks) {
                if (block.row().kind() == Kind.UNIT && block.height(low) < 44) body.stacked = false;
            }
            return body;
        }

        private boolean fits(float unit, float available) {
            for (List<Block> part : parts) {
                if (total(goalies, unit) + total(part, unit) > available) return false;
            }
            return true;
        }

        void draw(Canvas canvas) {
            float y = 192;
            float right = width - MARGIN;
            Paint box = new Paint(Paint.ANTI_ALIAS_FLAG);
            box.setStyle(Paint.Style.STROKE);
            box.setStrokeWidth(3.5f);
            for (Block block : goalies) {
                float height = block.height(unit);
                canvas.drawRect(MARGIN + 1.75f, y + 1.75f, right - 1.75f, y + height - 1.75f, box);
                new Ink("Goalie", face(15, 600, Cut.STANDARD)).draw(canvas, MARGIN + 16, y + height / 2 + 7);
                if (!block.strips().isEmpty()) {
                    block.strips().get(0).get(0).draw(canvas, MARGIN + 92, y + height / 2,
                            capHeight(numbers(size.number())));
                }
                y += height + 10;
            }
            for (int i = 0; i < parts.size(); i++) {
                float x = MARGIN + i * (column + 20);
                float top = y;
                for (Block block : parts.get(i)) {
                    float height = block.height(unit);
                    draw(canvas, block, x, top, height);
                    top += height;
                }
            }
        }

        private void draw(Canvas canvas, Block block, float x, float y, float height) {
            float rule = size.columns() == 1 ? 2 : 1;
            float inner = height - rule;
            canvas.drawRect(x, y + inner, x + column, y + height, new Paint(Paint.ANTI_ALIAS_FLAG));
            // 0 at a row of 56 or less, 1 at the row of the drawing.
            float open = Math.min(1, Math.max(0, (height - 56) / 48));
            boolean small = block.row().kind() == Kind.GROUP;
            float baseline = 0;
            float top = y;
            for (int i = 0; i < block.strips().size(); i++) {
                List<Cell> strip = block.strips().get(i);
                float part = inner / block.strips().size();
                float cap = 0;
                float descent = 0;
                float letters = 0;
                for (Cell cell : strip) {
                    if (cell.number() != null) cap = Math.max(cap, cell.number().cap);
                    descent = Math.max(descent, cell.descent());
                    letters = Math.max(letters, cell.name().get(0).cap);
                }
                float middle = top + (part - descent) / 2 + (small ? 0 : 7 * open);
                if (i == 0) baseline = middle + Math.max(cap, letters) / 2;
                Places at = (small ? smallPlaces : places).get(strip.size());
                float left = x + gutter;
                for (int j = 0; j < strip.size(); j++) {
                    strip.get(j).draw(canvas, left, middle, cap);
                    left += at.widths()[j] + GAP;
                }
                top += part;
            }
            Row row = block.row();
            switch (row.kind()) {
                case GOALIE -> { }
                case UNIT -> {
                    if (stacked) {
                        new Ink(row.word(), face(9 + 3 * open, 600, Cut.STANDARD))
                                .draw(canvas, x, y + 10 + 4 * open);
                        float foot = inner - 2 - 6 * open;
                        float cap = foot - (10 + 4 * open) - (5 + 8.5f * open);
                        numeral(row.number(), cap, gutter - 12).climb(canvas, x, y + foot, Color.BLACK);
                    } else {
                        Ink label = new Ink(row.word(), face(size.columns() == 1 ? 11 : 9, 600, Cut.CONDENSED));
                        float start = label.width + 5;
                        label.draw(canvas, x, baseline);
                        // As high as the players' numbers, and its climbing end stays under the rule above.
                        TextPaint players = numbers(size.number());
                        float room = baseline - y - 3 - CLIMB * new Ink(row.number(), players).width;
                        numeral(row.number(), Math.min(capHeight(players), room), gutter - start - 6)
                                .climb(canvas, x + start, baseline, Color.BLACK);
                    }
                }
                case GROUP -> {
                    Ink label = new Ink(row.word(), face(12, 600, Cut.STANDARD));
                    if (label.width > gutter - 6) {
                        label = new Ink(row.word(), face(12 * (gutter - 6) / label.width, 600, Cut.STANDARD));
                    }
                    label.draw(canvas, x, baseline);
                }
                case WHOLE -> {
                    Ink head = block.lines().get(0);
                    float tall = head.cap + (block.lines().size() - 1) * head.size();
                    float first = y + (inner - tall - head.size() * 0.21f) / 2 + head.cap;
                    for (int i = 0; i < block.lines().size(); i++) {
                        block.lines().get(i).draw(canvas, x, first + i * head.size());
                    }
                }
            }
        }

        private static Ink numeral(String text, float cap, float width) {
            Ink figure = new Ink(text, numbersOfCap(cap));
            return figure.width <= width ? figure : new Ink(text, numbersOfCap(cap * width / figure.width));
        }
    }
}
