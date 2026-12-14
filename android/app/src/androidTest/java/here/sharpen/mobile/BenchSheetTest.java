package here.sharpen.mobile;

import static org.junit.Assert.*;

import android.content.Context;
import android.graphics.pdf.PdfRenderer;
import android.os.ParcelFileDescriptor;
import android.print.PrintAttributes;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import here.sharpen.mobile.DeviceMessage.Plan;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.file.Files;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class BenchSheetTest {
    private static final String SCOPE = "0123456789abcdef0123456789abcdef";
    private static final long NOW = 1_800_000_000_000L;

    private Plan plan(long revision) throws JSONException {
        JSONArray lines = new JSONArray();
        for (int i = 1; i <= 20; i++) lines.put("Line " + i + " · Avery 6, Riley 9, Jordan 27");
        JSONObject game = new JSONObject().put("id", "game-4").put("kind", "game")
                .put("title", "Owls at Blue").put("place", "North entrance")
                .put("start", NOW + 10000).put("end", NOW + 20000).put("zone", "America/Los_Angeles")
                .put("path", BuildConfig.RALLY_ROOT + "?guild=42").put("confirmed", true)
                .put("include", true).put("cancelled", false).put("published", revision).put("bench", lines);
        return DeviceMessage.snapshot(new JSONObject().put("scope", SCOPE).put("at", NOW).put("from", NOW)
                .put("expires", NOW + DeviceMessage.DAY).put("to", NOW + 56 * DeviceMessage.DAY)
                .put("plans", new JSONArray().put(game)), new Routes("rally")).next(NOW);
    }

    @Test public void aPublishedSheetFitsLetterAndLandscapeAndRejectsLaterRevisions() throws Exception {
        Context context = ApplicationProvider.getApplicationContext();
        BenchSheet sheet = new BenchSheet(context, SCOPE, plan(NOW));
        assertTrue(sheet.current(plan(NOW), NOW));
        assertFalse(sheet.current(plan(NOW + 1), NOW));
        assertFalse(sheet.current(null, NOW));
        for (PrintAttributes.MediaSize size : new PrintAttributes.MediaSize[]{
                PrintAttributes.MediaSize.NA_LETTER, PrintAttributes.MediaSize.ISO_A4.asLandscape()}) {
            File file = File.createTempFile("bench", ".pdf", context.getCacheDir());
            try {
                PrintAttributes paper = new PrintAttributes.Builder().setMediaSize(size)
                        .setResolution(new PrintAttributes.Resolution("pdf", "PDF", 300, 300))
                        .setMinMargins(new PrintAttributes.Margins(250, 250, 250, 250)).build();
                try (FileOutputStream output = new FileOutputStream(file)) {
                    sheet.write(paper, output);
                }
                try (PdfRenderer pdf = new PdfRenderer(ParcelFileDescriptor.open(file,
                        ParcelFileDescriptor.MODE_READ_ONLY))) {
                    assertEquals(1, pdf.getPageCount());
                    try (PdfRenderer.Page first = pdf.openPage(0)) {
                        assertTrue(first.getWidth() > 0);
                    }
                }
            } finally {
                Files.delete(file.toPath());
            }
        }
    }
}
