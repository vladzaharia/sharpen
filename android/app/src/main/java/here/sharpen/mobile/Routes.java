package here.sharpen.mobile;

import java.io.UnsupportedEncodingException;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/** Native counterpart of src/hosts.ts. Never accept a destination origin from a link. */
final class Routes {
    static final String AUTH = BuildConfig.AUTH_HOST;
    static final String CALLBACK = "/native/callback";
    static final String EXCHANGE = "/auth/native/exchange";
    private static final Pattern GAME = Pattern.compile(
            "/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}", Pattern.CASE_INSENSITIVE);
    private static final Pattern CONTACT = Pattern.compile("(tel|sms):\\+?[0-9]{3,18}");
    private static final Pattern MAIL = Pattern.compile("mailto:[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+");
    private final Pattern pages;
    final String product;
    final String host;
    final String root;
    final String home;

    Routes(String product) {
        this.product = product;
        switch (product) {
            case "stride" -> {
                host = BuildConfig.STRIDE_HOST;
                root = BuildConfig.STRIDE_ROOT;
            }
            case "rally" -> {
                host = BuildConfig.RALLY_HOST;
                root = BuildConfig.RALLY_ROOT;
            }
            default -> throw new IllegalArgumentException("Unknown app");
        }
        this.pages = Pattern.compile(root + "(?:/[A-Za-z0-9_-]{1,100}){0,3}");
        this.home = publicUrl(host, "/");
    }

    static String publicUrl(String host, String path) {
        return "https://" + host + path;
    }

    String agent(String channel) {
        return "SharpenNative/1 Android "
                + product.substring(0, 1).toUpperCase(Locale.ROOT) + product.substring(1) + " " + channel;
    }

    /** Compare the whole authority as well as the host, excluding credentials, ports and escapes. */
    static URI https(String input) {
        if (input == null || input.length() > 8192) return null;
        try {
            URI url = new URI(input);
            if (!"https".equals(url.getScheme()) || url.getHost() == null
                    || !url.getHost().equals(url.getRawAuthority())) return null;
            return url;
        } catch (URISyntaxException invalid) {
            return null;
        }
    }

    static boolean is(URI url, String host, String path) {
        return url != null && host.equals(url.getHost()) && path.equals(url.getRawPath());
    }

    /** The path of a sign-in start: any auth page but the ones that finish or leave a session. */
    static String signInStart(URI url) {
        if (url == null || !AUTH.equals(url.getHost()) || url.getRawFragment() != null) return null;
        String path = url.getRawPath();
        if (!path.startsWith("/auth/") || path.startsWith("/auth/native/")
                || path.startsWith("/auth/callback/") || path.startsWith("/auth/finish/")) return null;
        switch (path) {
            case "/auth/continue", "/auth/logout", "/auth/finish", "/auth/callback" -> { return null; }
            default -> { }
        }
        Map<String, String> fields = Routes.query(url);
        return fields != null && fields.size() == 1 && fields.containsKey("next") ? path : null;
    }

    /** Malformed or duplicated fields cannot change which callback or destination wins. */
    static Map<String, String> query(URI url) {
        Map<String, String> fields = new HashMap<>();
        String raw = url.getRawQuery();
        if (raw == null || raw.isEmpty()) return fields;
        try {
            for (String pair : raw.split("&", -1)) {
                String[] parts = pair.split("=", 2);
                String name = URLDecoder.decode(parts[0], "UTF-8");
                String value = parts.length == 1 ? "" : URLDecoder.decode(parts[1], "UTF-8");
                if (name.isEmpty() || fields.put(name, value) != null) return null;
            }
            return fields;
        } catch (IllegalArgumentException | UnsupportedEncodingException malformed) {
            return null;
        }
    }

    static String encode(String value) {
        try {
            return URLEncoder.encode(value, "UTF-8");
        } catch (UnsupportedEncodingException impossible) {
            throw new AssertionError(impossible);
        }
    }

    boolean app(URI url) {
        if (url == null || !host.equals(url.getHost())) return false;
        String path = url.getRawPath();
        boolean profile = product.equals("stride") && path.equals("/profile");
        if (!(path.isEmpty() || path.equals("/") || pages.matcher(path).matches() || profile
                || product.equals("rally") && GAME.matcher(path).matches())) return false;
        Map<String, String> fields = query(url);
        return fields != null && !fields.containsKey("frame_id")
                && !(profile && fields.containsKey("id"));
    }

    boolean validNext(String next) {
        if (next == null || next.length() > 300 || !next.startsWith("/")
                || next.contains("#") || next.contains("\\")) return false;
        URI target = https(publicUrl(host, next));
        return app(target) && pages.matcher(target.getRawPath()).matches();
    }

    boolean page(URI url) {
        if (app(url)) return true;
        if (url == null || !AUTH.equals(url.getHost())) return false;
        return switch (url.getRawPath()) {
            case "/", "/signin", "/auth/continue", "/auth/logout", EXCHANGE -> true;
            default -> false;
        };
    }

    boolean resource(URI url) {
        if (url == null) return false;
        String origin = url.getHost();
        return host.equals(origin) || AUTH.equals(origin)
                || origin.equals("cdn.shopify.com") || origin.equals("cdn.discordapp.com");
    }

    boolean external(String input) {
        if (input == null || input.length() > 8192) return false;
        URI url = https(input);
        if (url == null) return CONTACT.matcher(input).matches() || MAIL.matcher(input).matches();
        return !host.equalsIgnoreCase(url.getHost()) && !AUTH.equalsIgnoreCase(url.getHost());
    }
}
