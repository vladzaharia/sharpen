package here.sharpen.mobile;

import here.sharpen.mobile.DeviceMessage.Plan;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Map;
import java.util.regex.Pattern;

/** A shared, opaque plan marker. A different installation can recognize but never own this link. */
final class HockeyLink {
    private static final Pattern HASH = Pattern.compile("[0-9a-f]{32}");
    private static final String HEX = "0123456789abcdef";
    private final Routes routes;
    private final String scope;
    private final String writer;
    final String group;

    HockeyLink(Routes routes, String scope, String writer) {
        this.routes = routes;
        this.scope = scope;
        this.group = hash(scope + ":");
        this.writer = writer;
    }

    static String hash(String key) {
        try {
            byte[] bytes = MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8));
            StringBuilder value = new StringBuilder(32);
            for (int i = 0; i < 16; i++) {
                value.append(HEX.charAt((bytes[i] & 255) >>> 4)).append(HEX.charAt(bytes[i] & 15));
            }
            return value.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
    }

    String key(String id) {
        return hash(scope + ":" + id);
    }

    String uidPrefix() {
        return "hockey-" + group + "-";
    }

    String uid(Plan plan) {
        return uidPrefix() + plan.kind() + "-" + key(plan.id());
    }

    String url(String key) {
        String calendar = routes.product.equals("stride") ? "/schedule" : "/team/calendar";
        return Routes.publicUrl(routes.host, routes.root + calendar + "?hockey=" + group
                + "&plan=" + key + "&writer=" + writer);
    }

    record Marker(String key, String kind, boolean owned) {}

    Marker marker(String uid, String url, String ownerPackage) {
        if (uid != null && uid.startsWith(uidPrefix())) {
            String[] parts = uid.substring(uidPrefix().length()).split("-", -1);
            if (parts.length == 2 && HASH.matcher(parts[1]).matches()) {
                String key = parts[1];
                return new Marker(key, parts[0], url(key).equals(url)
                        && BuildConfig.APPLICATION_ID.equals(ownerPackage));
            }
        }
        // A cloud calendar may have assigned a different UID. A surviving link is enough to
        // avoid a duplicate, but never enough to overwrite or delete an unrecognized event.
        URI uri = Routes.https(url);
        if (uri == null || !(BuildConfig.STRIDE_HOST.equals(uri.getHost())
                || BuildConfig.RALLY_HOST.equals(uri.getHost()))) return null;
        Map<String, String> params = Routes.query(uri);
        if (params == null || !group.equals(params.get("hockey"))) return null;
        String key = params.get("plan");
        return key != null && HASH.matcher(key).matches() ? new Marker(key, "", false) : null;
    }
}
