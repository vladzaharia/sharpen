package here.sharpen.mobile;

import static org.junit.Assert.*;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.print.PrintAttributes;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import here.sharpen.mobile.DeviceMessage.Plan;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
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

    private static final List<String> LINES = List.of(
            "Line 1 · #7 Dunlop · #24 Hollander · #69 Shoresy", "Line 2 · #10 Braden · #22 Mendoza · #74 Jonesy",
            "Pair 1 · #3 Dolo · #14 Hitch", "Pair 2 · #44 Reed · #96 Conway");
    private static final String GOALIE = "Goalie · #33 Goldberg";

    private static List<String> with(List<String> rows, String... more) {
        List<String> all = new ArrayList<>(rows);
        all.addAll(Arrays.asList(more));
        return all;
    }

    /** Thursday, December 17, 2026 in Los Angeles: 9:30 PM, published at 6:10 PM. */
    private static Plan sheet(String title, String place, List<String> bench) throws JSONException {
        long published = 1_797_559_800_000L;
        long start = 1_797_571_800_000L;
        JSONObject game = new JSONObject().put("id", "game-4").put("kind", "game")
                .put("title", title).put("place", place)
                .put("start", start).put("end", start + 5_400_000).put("zone", "America/Los_Angeles")
                .put("path", BuildConfig.RALLY_ROOT + "?guild=42").put("confirmed", true)
                .put("include", true).put("cancelled", false).put("published", published)
                .put("bench", new JSONArray(bench));
        return DeviceMessage.snapshot(new JSONObject().put("scope", SCOPE).put("at", published)
                .put("from", published).put("expires", published + DeviceMessage.DAY)
                .put("to", published + 56 * DeviceMessage.DAY)
                .put("plans", new JSONArray().put(game)), new Routes("rally")).next(published);
    }

    private static Plan sheet(List<String> bench) throws JSONException {
        return sheet("Fog Hawks", "Rink 2", bench);
    }

    /**
     * Letter and A4, one page each, inside the margins and with every word of the plan on it. The pages stay
     * in the app's files, to be looked at.
     */
    private void check(Plan plan, String name, boolean whole) throws Exception {
        Context context = ApplicationProvider.getApplicationContext();
        File folder = new File(context.getFilesDir(), "bench");
        assertTrue(folder.isDirectory() || folder.mkdirs());
        for (PrintAttributes.MediaSize size : new PrintAttributes.MediaSize[]{
                PrintAttributes.MediaSize.NA_LETTER, PrintAttributes.MediaSize.ISO_A4}) {
            boolean a4 = size == PrintAttributes.MediaSize.ISO_A4;
            File file = new File(folder, name + (a4 ? "-a4" : "-letter") + ".pdf");
            try (FileOutputStream output = new FileOutputStream(file)) {
                new BenchSheet(context, SCOPE, plan).write(
                        new PrintAttributes.Builder().setMediaSize(size).build(), output);
            }
            try (PdfRenderer pdf = new PdfRenderer(ParcelFileDescriptor.open(file,
                    ParcelFileDescriptor.MODE_READ_ONLY))) {
                assertEquals(1, pdf.getPageCount());
                try (PdfRenderer.Page page = pdf.openPage(0)) {
                    int width = page.getWidth();
                    int height = page.getHeight();
                    assertEquals(a4 ? 595 : 612, width);
                    assertEquals(a4 ? 842 : 792, height);
                    Bitmap picture = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
                    picture.eraseColor(Color.WHITE);
                    page.render(picture, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT);
                    assertTrue("the band is not drawn", Color.red(picture.getPixel(5, 150)) < 50);
                    int stray = 0;
                    for (int y = 181; y < height; y++) {
                        for (int x = 0; x < width; x++) {
                            boolean margin = x < 35 || x >= width - 35 || y >= height - 33;
                            if (margin && Color.red(picture.getPixel(x, y)) < 200) stray++;
                        }
                    }
                    assertEquals(name + ": ink in the margins", 0, stray);
                    if (whole && Build.VERSION.SDK_INT >= 35) {
                        StringBuilder text = new StringBuilder();
                        // A loop, not a lambda: a lambda's parameter is in the class's own methods, and an
                        // Android without that type cannot load the class at all.
                        for (var content : page.getTextContents()) text.append(content.getText());
                        String printed = text.toString().replaceAll("[\\s\\p{Z}]", "");
                        for (String row : plan.bench()) {
                            for (String word : row.split("[ \\-_·#]+")) {
                                assertTrue(name + ": " + word + " is not on the page", printed.contains(word));
                            }
                        }
                    }
                }
            }
        }
    }

    @Test public void theDrawnRosterAnEmptyNetAndAnOpenSpot() throws Exception {
        check(sheet(with(LINES, GOALIE)), "drawn", true);
        check(sheet(LINES), "no-goalie", true);
        check(sheet(List.of("Line 1 · #7 Dunlop · #24 Hollander · #69 Shoresy",
                "Line 2 · #10 Braden · #22 Mendoza · #74 Jonesy", "Line 3 · #9 Sanguinet · #18 Michaels · Open",
                "Pair 1 · #3 Dolo · #14 Hitch", "Pair 2 · #44 Reed · #96 Conway", "Pair 3 · Open · #6 Hanson",
                GOALIE, "Spare · #17 Banks · #66 Averman")), "full", true);
    }

    @Test public void fullNamesLongNamesAndTwoGoalies() throws Exception {
        check(sheet(List.of("Line 1 · #7 Reggie Dunlop · #24 Ilya Hollander · #69 Letterkenny Shoresy",
                "Line 2 · #10 Ned Braden · #22 Luis Mendoza · #74 Jonesy",
                "Pair 1 · #3 Dolo · #14 Jean-Christophe Montgomery-Szczepanski",
                "Pair 2 · #44 Fulton Reed · #96 Charlie Conway", "Goalie · #33 Greg Goldberg",
                "Goalie · #1 Julie Gaffney",
                "Spare · #17 Adam Banks · #66 Les Averman · Dave Karp · #5 Guy Germaine")), "names", true);
        List<String> ten = new ArrayList<>();
        for (int i = 1; i <= 4; i++) ten.add("Line " + i + " · #7 Dunlop · #24 Hollander · #69 Shoresy");
        for (int i = 1; i <= 3; i++) ten.add("Pair " + i + " · #3 Dolo · #14 xX_shadow_defence_killer_2004_Xx");
        check(sheet(with(ten, GOALIE, "Goalie · #1 Gaffney", "Spare · #17 Banks · #66 Averman · Karp")),
                "ten-rows", true);
    }

    @Test public void fortyTwoRowsNeverFail() throws Exception {
        List<String> plain = new ArrayList<>();
        List<String> numbered = new ArrayList<>();
        List<String> full = new ArrayList<>();
        for (int i = 1; i <= 42; i++) {
            plain.add("Line " + i + " · Sam, Alex, Riley");
            numbered.add("Line " + i + " · #" + i + " Dunlop · Open");
            full.add("Line " + i + " · #7 Reggie Dunlop · #24 Ilya Hollander · #69 Letterkenny Shoresy");
        }
        check(sheet(plain), "rows-42", true);
        check(sheet(numbered), "numbers-42", true);
        // Not every letter fits at the floor size: names end in "…".
        check(sheet(with(full, "Goalie · #33 Greg Goldberg", "Goalie · #1 Julie Gaffney")), "full-42", false);
    }

    @Test public void aNameWiderThanItsPlaceIsCutShort() throws Exception {
        String one = String.join("\u200D", java.util.Collections.nCopies(10, "\uD83D\uDE00"));
        for (String name : List.of(one, "\u1100".repeat(32), "W".repeat(32))) {
            check(sheet(List.of("Line 1 · #9 Sanguinet · #19 " + name + " · #18 Michaels",
                    "Pair 1 · #4 " + name + " · #5 " + name, "Goalie · #1 " + name, "Spare · " + name,
                    "Spare · #" + one + " Averman", "Spare · #WWWW Averman · #17 Banks · #6 Hanson", name)),
                    "wide", false);
        }
    }

    @Test public void anythingElseIsPrintedAsItCame() throws Exception {
        check(sheet("Fog Hawks at the North Shore Wolverines, first round of the winter tournament",
                "Yerba Buena Ice Skating and Bowling Center, the smaller of the two rinks, upstairs",
                List.of("Line 1 · Open · #24 Hollander · #69 Shoresy · #7 Dunlop · #10 Braden",
                        "Bring both sweaters", "Goalie · Open", "Scratch · #999 Averman",
                        "Spare · " + "Overtime".repeat(9))), "other", false);
    }
}
