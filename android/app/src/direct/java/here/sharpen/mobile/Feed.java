package here.sharpen.mobile;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import javax.net.ssl.HttpsURLConnection;

final class Feed {
    private static final int MAX_FEED = 16 * 1024;

    private static HttpsURLConnection connect(String target) throws IOException {
        HttpsURLConnection connection = (HttpsURLConnection) new URL(target).openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(20000);
        connection.setRequestProperty("Accept-Encoding", "identity");
        return connection;
    }

    static Release latest(String app, String local) throws IOException {
        HttpsURLConnection connection = connect(Release.BASE + app + ".json");
        try {
            if (connection.getResponseCode() != 200) throw new IOException();
            try (InputStream stream = connection.getInputStream()) {
                ByteArrayOutputStream json = new ByteArrayOutputStream();
                copy(stream, json, MAX_FEED, null);
                return Release.read(new String(json.toByteArray(), StandardCharsets.UTF_8), app, local);
            }
        } finally {
            connection.disconnect();
        }
    }

    static void download(Release release, File target) throws IOException {
        if (release.play()) throw new Release.Invalid();
        HttpsURLConnection connection = connect(release.url());
        try {
            if (connection.getResponseCode() != 200) throw new IOException();
            long length = connection.getContentLengthLong();
            if (length != -1 && length != release.size()) throw new Release.Invalid();
            try (InputStream stream = connection.getInputStream();
                 OutputStream out = new FileOutputStream(target)) {
                copy(stream, out, release.size(), release.sha256());
            }
        } finally {
            connection.disconnect();
        }
    }

    /** Recheck the exact bytes written to PackageInstaller as well as the private download. */
    static void copy(InputStream in, OutputStream out, int limit, String hash) throws IOException {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
        byte[] buffer = new byte[32768];
        int total = 0;
        for (int count; (count = in.read(buffer)) != -1;) {
            if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
            total += count;
            if (total > limit) throw new Release.Invalid();
            if (hash != null) digest.update(buffer, 0, count);
            out.write(buffer, 0, count);
        }
        if (hash == null) return;
        if (total != limit || !hash.equals(hex(digest.digest()))) throw new Release.Invalid();
    }

    private static String hex(byte[] data) {
        StringBuilder value = new StringBuilder(data.length * 2);
        for (byte b : data) {
            value.append(Character.forDigit((b & 0xff) >>> 4, 16));
            value.append(Character.forDigit(b & 15, 16));
        }
        return value.toString();
    }
}
