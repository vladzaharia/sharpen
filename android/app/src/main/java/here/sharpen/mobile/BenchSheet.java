package here.sharpen.mobile;

import android.app.Activity;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.pdf.PdfDocument;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.print.pdf.PrintedPdfDocument;
import android.text.StaticLayout;
import android.text.TextPaint;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.PlanStore.Sample;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/** Print or save just the published sheet, directly to the system's document pipe. */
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
        PrintedPdfDocument document = new PrintedPdfDocument(context, options);
        try {
            PdfDocument.Page page = document.startPage(0);
            try {
                render(page.getCanvas(), document.getPageContentRect());
            } finally {
                document.finishPage(page);
            }
            document.writeTo(output);
        } finally {
            document.close();
        }
    }

    private static StaticLayout text(String value, int width, int size, boolean bold) {
        TextPaint paint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        paint.setTextSize(size);
        paint.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        return StaticLayout.Builder.obtain(value, 0, value.length(), paint, width).setIncludePad(false).build();
    }

    private static void draw(Canvas canvas, StaticLayout text, int x, int y) {
        canvas.save();
        canvas.translate(x, y);
        text.draw(canvas);
        canvas.restore();
    }

    private record Row(StaticLayout layout, int x, int y) {}

    private void render(Canvas canvas, Rect printable) throws IOException {
        Rect page = new Rect(printable);
        page.inset(14, 14);
        if (page.width() <= 0 || page.height() <= 0) throw new IOException("Page too small");
        StaticLayout title = text(plan.title(), page.width(), 24, true);
        draw(canvas, title, page.left, page.top);
        String revision = context.getString(R.string.game_published, GameTime.when(plan, plan.published()));
        StaticLayout date = text(GameTime.when(plan, plan.start()) + "   ·   " + revision,
                page.width(), 11, false);
        int y = page.top + title.getHeight() + 5;
        draw(canvas, date, page.left, y);
        y += date.getHeight() + 10;
        canvas.drawLine(page.left, y, page.right, y, new Paint());
        y += 12;
        // Fit whole rows, including long names. Never clip an extra player off the page.
        for (int size = 23; size >= 9; size--) {
            for (int columns = 1; columns <= 2; columns++) {
                List<Row> rows = fit(page, y, columns, size);
                if (rows == null) continue;
                for (Row row : rows) draw(canvas, row.layout(), row.x(), row.y());
                return;
            }
        }
        throw new IOException("Sheet does not fit");
    }

    private List<Row> fit(Rect page, int top, int columns, int size) {
        int gap = 16;
        int width = (page.width() - gap * (columns - 1)) / columns;
        if (width < 1) return null;
        int column = 0, y = top;
        List<Row> rows = new ArrayList<>();
        for (String line : plan.bench()) {
            StaticLayout label = text(line, width, size, false);
            if (y + label.getHeight() > page.bottom) {
                if (++column >= columns || top + label.getHeight() > page.bottom) return null;
                y = top;
            }
            rows.add(new Row(label, page.left + column * (width + gap), y));
            y += label.getHeight() + size / 2;
        }
        return rows;
    }
}
