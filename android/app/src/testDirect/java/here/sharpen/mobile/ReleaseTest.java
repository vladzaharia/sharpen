package here.sharpen.mobile;

import static org.junit.Assert.*;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;
import org.junit.Test;

public class ReleaseTest {
    private static final String PACKAGE = "here.sharpen.stride";
    private static final String URL = "https://vladzaharia.github.io/sharpen/android/stride-100.apk";
    private static final String SHA = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    private static final String FEED = """
            {"packageName":"here.sharpen.stride","versionCode":100,"versionName":"1.0.3",
             "url":"https://vladzaharia.github.io/sharpen/android/stride-100.apk","size":3,
             "sha256":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"}
            """;

    private static Release read(String json) throws Release.Invalid {
        return Release.read(json, "stride", PACKAGE);
    }

    @Test public void directChecksUseAnExactHostFilenameSizeAndVersion() throws Exception {
        Release release = read(FEED);
        assertEquals(new Release(PACKAGE, 100, "1.0.3", false, URL, 3, SHA), release);
        assertTrue(release.newerThan(99));
        assertFalse(release.newerThan(100));
        assertFalse(release.newerThan(101));
        assertEquals(release, read(new JSONObject(FEED).put("channel", "direct").toString()));
        String rally = FEED.replace("stride", "rally");
        assertEquals(100, Release.read(rally, "rally", "here.sharpen.rally").code());
        assertThrows(Release.Invalid.class, () -> read(rally));
        assertThrows(Release.Invalid.class, () -> read("{}"));
        assertThrows(Release.Invalid.class, () -> read("not a feed"));
    }

    private static void invalid(String key, Object... values) throws Exception {
        for (Object value : values) {
            String json = new JSONObject(FEED).put(key, value).toString();
            assertThrows(key, Release.Invalid.class, () -> read(json));
        }
    }

    @Test public void untrustedFieldsCannotRedirectOrChangeProduct() throws Exception {
        invalid("packageName", "here.sharpen.rally", PACKAGE + ".debug", JSONObject.NULL);
        invalid("url", URL.replace("https", "http"), URL.replace("stride-", "rally-"),
                URL.replace("100", "101"), URL + "?ref=elsewhere", URL + "#fragment",
                URL.replace("github.io", "github.io.example"), URL.replace("android/", "android/../"));
        invalid("size", -1, 0, 1.5, "3", Release.MAX_BYTES + 1, 4294967299L);
        invalid("sha256", "0", SHA.substring(1), SHA.toUpperCase(java.util.Locale.ROOT), JSONObject.NULL);
        invalid("versionCode", -1, 0, 1.5, "100", 2100000001, 4294967396L);
        invalid("versionName", 4, "1.2", "1.2.3\nContinue", "1.2.3" + "4".repeat(60));
        invalid("channel", JSONObject.NULL, "fdroid", "PLAY");
    }

    @Test public void playMigrationUsesOnlyTheKnownStoreAndInstalledPackage() throws Exception {
        JSONObject json = new JSONObject(FEED).put("channel", "play").put("url", "https://example.org");
        json.remove("size");
        json.remove("sha256");
        Release play = read(json.toString());
        assertTrue(play.play());
        assertEquals("https://play.google.com/store/apps/details?id=" + PACKAGE, play.url());
        assertThrows(Release.Invalid.class, () -> Feed.download(play, null));
        json.put("packageName", PACKAGE + ".debug");
        assertThrows(Release.Invalid.class, () -> read(json.toString()));
    }

    private static byte[] copy(String input, int limit, String hash) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        Feed.copy(new ByteArrayInputStream(input.getBytes(StandardCharsets.UTF_8)), out, limit, hash);
        return out.toByteArray();
    }

    @Test public void checkDownloadedAndStagedBytesIncludingUnknownContentLength() throws Exception {
        assertArrayEquals(new byte[] { 97, 98, 99 }, copy("abc", 3, SHA));
        assertThrows(Release.Invalid.class, () -> copy("abd", 3, SHA));
        assertThrows(Release.Invalid.class, () -> copy("ab", 3, SHA));
        assertThrows(Release.Invalid.class, () -> copy("abcd", 3, SHA));
        assertThrows(Release.Invalid.class, () -> copy("", 3, SHA));
        assertThrows(Release.Invalid.class, () -> copy("x".repeat(32769), 32768, null));
        Thread.currentThread().interrupt();
        try {
            assertThrows(InterruptedIOException.class, () -> copy("abc", 3, SHA));
        } finally {
            Thread.interrupted();
        }
    }

    @Test public void foregroundChecksRespectDeferralAndRecoverAfterClockChanges() {
        assertTrue(Distribution.due(1000, 0));
        assertFalse(Distribution.due(1000, 1001));
        assertTrue(Distribution.due(1000, 1000));
        assertFalse(Distribution.due(1000, 1000 + 86400000L));
        assertTrue(Distribution.due(999, 1000 + 86400000L));
    }
}
