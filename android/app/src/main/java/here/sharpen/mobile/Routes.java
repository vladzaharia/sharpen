package here.sharpen.mobile;

import java.io.UnsupportedEncodingException;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/** Native counterpart of src/hosts.ts. Never accept a destination origin from a link. */
final class Routes {
    static final String AUTH = BuildConfig.AUTH_HOST;
    static final String CALLBACK = "/native/callback";
    static final String EXCHANGE = "/auth/native/exchange";
    /** The session cookie's name, as the server sets it (src/accounts/session.ts). */
    static final String SESSION = "__Secure-sharpen.session_token=";
    private static final Pattern GAME = Pattern.compile(
            "/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}", Pattern.CASE_INSENSITIVE);
    private static final Pattern CONTACT = Pattern.compile("(tel|sms):\\+?[0-9]{3,18}");
    private static final Pattern MAIL = Pattern.compile("mailto:[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+");
    private static final Pattern METHOD = Pattern.compile("/auth/[a-z][a-z0-9-]*");
    private static final Pattern LINK = Pattern.compile("/auth/link/(apple|google)/[A-Za-z0-9_-]{43}");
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
        // A rink guide is the list or one rink, nothing below it.
        this.pages = Pattern.compile(
                root + "(?!/rink-guides/[^/]*/)(?:/[A-Za-z0-9_-]{1,100}){0,3}");
        this.home = publicUrl(host, "/");
    }

    static String publicUrl(String host, String path) {
        return "https://" + host + path;
    }

    /** The server reads the build to ask an app that is too old to update. */
    String agent(String channel) {
        return "SharpenBuild/" + BuildConfig.VERSION_CODE + " SharpenAuth/2 SharpenNative/1 Android "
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

    static boolean linking(String path) {
        return path != null && LINK.matcher(path).matches();
    }

    /** The server chooses the available methods. Keep nested routes, malformed tickets and
     * account actions out of the sign-in sheet. */
    static String signInStart(URI url) {
        if (url == null || !"https".equals(url.getScheme()) || !AUTH.equals(url.getRawAuthority())
                || url.getRawFragment() != null || url.getRawQuery() == null
                || !url.getRawQuery().startsWith("next=")) return null;
        String path = url.getRawPath();
        if (!METHOD.matcher(path).matches() && !linking(path)) return null;
        switch (path) {
            case "/auth/continue", "/auth/logout", "/auth/finish", "/auth/callback", "/auth/native",
                    "/auth/email", "/auth/link", "/auth/linked", "/auth/link-ticket" -> { return null; }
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
        boolean profile = product.equals("stride") && (path.equals("/profile") || path.equals(root + "/profile"));
        if (!(path.isEmpty() || path.equals("/") || pages.matcher(path).matches() || profile
                || product.equals("rally") && GAME.matcher(path).matches())) return false;
        Map<String, String> fields = query(url);
        if (fields == null) return false;
        if (product.equals("rally") && path.equals(root + "/team/hone")) {
            String section = fields.get("section");
            if ("away".equals(section) || "log".equals(section)
                    || "onice".equals(section) && "log".equals(fields.get("detail"))) return false;
        }
        return !fields.containsKey("frame_id") && !fields.containsKey("legacyInstall")
                && !(profile && fields.containsKey("id"));
    }

    private static boolean scoped(Map<String, String> fields) {
        if (fields == null || fields.containsKey("frame_id") || fields.containsKey("legacyInstall")) return false;
        String guild = fields.get("guild"), sig = fields.get("sig");
        return (guild == null || guild.matches("[0-9]{17,20}"))
                && (sig == null || guild != null && sig.matches("[A-Za-z0-9_-]{22}"));
    }

    /** Keep the selected club on launcher and self-profile returns. No other product
     * or untrusted user profile is an authentication destination. */
    String destination(String next) {
        if (next == null || next.length() > 300 || !next.matches("/[!-~]*") || next.startsWith("//")
                || next.contains("#") || next.contains("\\")) return null;
        URI target = https(publicUrl(host, next));
        if (target == null) return null;
        Map<String, String> fields = query(target);
        if (!scoped(fields)) return null;
        String path = target.getRawPath();
        if (path.equals("/go") || path.equals("/apps")) {
            return root + (fields.containsKey("guild") ? "?guild=" + fields.get("guild") : "")
                    + (fields.containsKey("sig") ? "&sig=" + fields.get("sig") : "");
        }
        if (path.equals("/profile") && product.equals("stride")) next = root + next;
        return validNext(next) ? next : null;
    }

    /** A link stays on the issuing club, self-profile or Settings page, including the selected team. */
    String linkDestination(URI source) {
        if (source == null || source.getRawFragment() != null || !"https".equals(source.getScheme())
                || source.getHost() == null || !source.getHost().equals(source.getRawAuthority())) return null;
        Map<String, String> fields = query(source);
        if (!scoped(fields)) return null;
        if ((is(source, AUTH, "/") || is(source, host, "/") || is(source, host, root))
                && fields.keySet().stream().allMatch("guild"::equals)) {
            return root + (fields.isEmpty() ? "" : "?guild=" + fields.get("guild"));
        }
        boolean stride = product.equals("stride");
        boolean profile = stride && (is(source, host, "/profile") || is(source, host, root + "/profile"));
        String settings = root + (stride ? "/settings" : "/team/settings");
        if (!profile && !is(source, host, settings)) return null;
        String team = fields.get("team");
        if (team != null && (stride || !fields.containsKey("guild") || !team.matches("[A-Za-z0-9_-]{1,100}"))) {
            return null;
        }
        if (!fields.keySet().stream().allMatch(k -> k.equals("guild") || k.equals("sig") || k.equals("team"))) {
            return null;
        }
        String path = profile ? root + "/profile" : settings;
        return path + (source.getRawQuery() == null ? "" : "?" + source.getRawQuery());
    }

    String browserDestination(URI target, URI source) {
        String via = signInStart(target);
        if (via == null) return null;
        String raw = query(target).get("next");
        String next = destination(raw);
        if (next == null) return null;
        if (linking(via)) {
            if (!next.equals(linkDestination(source))) return null;
            if (next.equals(raw)) return next;
            boolean alias = product.equals("stride") && (raw.equals("/profile") || raw.startsWith("/profile?"));
            return alias && next.equals(root + raw) ? next : null;
        }
        return source != null && "https".equals(source.getScheme()) && AUTH.equals(source.getRawAuthority())
                && (is(source, AUTH, "/") || is(source, AUTH, "/signin")) ? next : null;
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
            case "/", "/signin", "/auth/continue" -> true;
            case "/auth/logout", EXCHANGE -> url.getRawQuery() == null && url.getRawFragment() == null;
            default -> false;
        };
    }

    /** Whether a cookie header names the server's session. The value is never looked at. */
    static boolean hasSession(String cookies) {
        return cookies != null && Arrays.stream(cookies.split(";")).anyMatch(field -> field.trim().startsWith(SESSION));
    }

    static boolean logout(URI uri) {
        return is(uri, AUTH, "/auth/logout") && uri.getRawQuery() == null && uri.getRawFragment() == null;
    }

    boolean embedded(URI uri, boolean main, String method) {
        if (uri == null || uri.getPath().startsWith("/auth/link/") || uri.getPath().startsWith("/auth/email")) {
            return false;
        }
        if (is(uri, AUTH, EXCHANGE) || is(uri, AUTH, "/auth/logout")) {
            return main && "POST".equals(method) && page(uri);
        }
        return main ? page(uri) : resource(uri);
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
        return !url.getPath().startsWith("/auth/link/") && !url.getPath().startsWith("/auth/email")
                && !host.equalsIgnoreCase(url.getHost()) && !AUTH.equalsIgnoreCase(url.getHost());
    }
}
