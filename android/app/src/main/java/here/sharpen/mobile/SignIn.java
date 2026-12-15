package here.sharpen.mobile;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Map;
import java.util.regex.Pattern;

/** Only the challenge leaves the process until the matching Auth Tab or App Link return. */
final class SignIn {
    static final long LIFETIME = 10 * 60 * 1000;
    private static final Pattern TOKEN = Pattern.compile("[A-Za-z0-9_-]{43}");
    private static final SecureRandom RANDOM = new SecureRandom();

    interface Store {
        Pending read();
        boolean save(Pending value);
        boolean clear();
    }

    record Pending(String state, String verifier, long created) {}
    enum Result { IGNORED, CANCELLED, FAILED, ACCEPTED }
    record Return(Result result, String form) {}

    private final Routes routes;
    private final Store store;

    SignIn(Routes routes, Store store) {
        this.routes = routes;
        this.store = store;
    }

    private static String token() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    static String challenge(String verifier) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256")
                    .digest(verifier.getBytes(StandardCharsets.US_ASCII));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(hash);
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
    }

    String start(URI link, long now) {
        String via = Routes.signInStart(link);
        if (via == null) return null;
        Map<String, String> fields = Routes.query(link);
        if (fields == null) return null;
        String next = fields.getOrDefault("next", routes.root);
        if (!routes.validNext(next)) return null;
        Pending pending = new Pending(token(), token(), now);
        if (!store.save(pending)) {
            cancel();
            return null;
        }
        return Routes.publicUrl(Routes.AUTH, "/auth/native/start")
                + "?app=" + routes.product + "&next=" + Routes.encode(next)
                + "&state=" + pending.state() + "&code_challenge=" + challenge(pending.verifier())
                + "&via=" + Routes.encode(via);
    }

    void cancel() {
        store.clear();
    }

    private Pending current(long now) {
        Pending pending = store.read();
        if (pending != null && (now < pending.created() || now - pending.created() >= LIFETIME
                || !TOKEN.matcher(pending.state()).matches()
                || !TOKEN.matcher(pending.verifier()).matches())) {
            cancel();
            return null;
        }
        return pending;
    }

    boolean matches(String attempt, long now) {
        Pending pending = current(now);
        return pending != null && challenge(pending.state()).equals(attempt);
    }

    Return tab(String attempt, URI link, boolean cancelled, long now) {
        if (!matches(attempt, now)) return new Return(Result.IGNORED, null);
        if (!cancelled) {
            Return result = finish(link, now);
            if (result.result() != Result.IGNORED) return result;
        }
        // Only a result from our registered browser activity may retire this attempt without
        // a state parameter. A failed domain verification is never retried in a weaker mode.
        cancel();
        return new Return(cancelled ? Result.CANCELLED : Result.FAILED, null);
    }

    Return finish(URI link, long now) {
        Return ignored = new Return(Result.IGNORED, null);
        if (!Routes.is(link, routes.host, Routes.CALLBACK) || link.getRawFragment() != null) return ignored;
        Pending pending = current(now);
        Map<String, String> fields = Routes.query(link);
        if (pending == null || fields == null || fields.size() != 2
                || !pending.state().equals(fields.get("state"))) return ignored;
        String error = fields.get("error");
        String code = fields.get("code");
        if (error != null) {
            if (!error.equals("cancelled") && !error.equals("failed")) return ignored;
            cancel();
            return new Return(error.equals("cancelled") ? Result.CANCELLED : Result.FAILED, null);
        }
        if (code == null || !TOKEN.matcher(code).matches()) return ignored;
        // Persist consumption before issuing the POST, even across a process restart.
        if (!store.clear()) return new Return(Result.FAILED, null);
        return new Return(Result.ACCEPTED, "app=" + routes.product + "&code=" + code
                + "&state=" + pending.state() + "&code_verifier=" + pending.verifier());
    }
}
