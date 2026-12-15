package here.sharpen.mobile;

import static org.junit.Assert.*;

import java.net.URI;
import java.util.Map;
import org.junit.Test;

public class SignInTest {
    static class Memory implements SignIn.Store {
        SignIn.Pending value;
        boolean writable = true;
        @Override public SignIn.Pending read() { return value; }
        @Override public boolean save(SignIn.Pending next) { value = next; return writable; }
        @Override public boolean clear() { value = null; return writable; }
    }

    private final Routes app = new Routes("stride");
    private final Memory memory = new Memory();
    private final SignIn auth = new SignIn(app, memory);
    private static final String AUTH = "https://auth.sharpen.here/auth/discord?next=";
    private static final String NEXT = "/apps/player/schedule?guild=123&q=A%20B";
    private static final URI LINK = Routes.https(AUTH + Routes.encode(NEXT));
    private static final String CODE = "abcdefghijklmnopqrstuvwxyz0123456789_-ABCDE";

    private URI callback(String query) {
        return Routes.https(app.home + "native/callback?state=" + memory.value.state() + "&" + query);
    }

    @Test public void verifierRemainsPrivateAndThePostIsSingleUseAcrossRestarts() {
        assertEquals("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
                SignIn.challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"));
        String url = auth.start(LINK, 5);
        Map<String, String> fields = Routes.query(Routes.https(url));
        assertEquals(NEXT, fields.get("next"));
        assertEquals("stride", fields.get("app"));
        SignIn.Pending pending = memory.value;
        assertEquals(43, pending.state().length());
        assertEquals(43, pending.verifier().length());
        assertFalse(url.contains(pending.verifier()));
        assertEquals(SignIn.challenge(pending.verifier()), fields.get("code_challenge"));
        URI result = callback("code=" + CODE);
        SignIn fresh = new SignIn(app, memory);
        SignIn.Return done = fresh.finish(result, 6);
        assertEquals(SignIn.Result.ACCEPTED, done.result());
        assertEquals("app=stride&code=" + CODE + "&state=" + pending.state()
                + "&code_verifier=" + pending.verifier(), done.form());
        assertNull(memory.value);
        assertEquals(SignIn.Result.IGNORED, auth.finish(result, 10).result());
    }

    @Test public void anyTappedAuthStartOpensTheSheet() {
        assertEquals("/auth/discord", Routes.signInStart(URI.create("https://auth.sharpen.here/auth/discord?next=%2Fapps%2Fplayer")));
        assertNull(Routes.signInStart(URI.create("https://auth.sharpen.here/auth/continue?next=%2Fapps%2Fplayer")));
        assertTrue(auth.start(URI.create("https://auth.sharpen.here/auth/elsewhere?next=%2Fapps%2Fplayer"), 1).contains("&via=%2Fauth%2Felsewhere"));
    }

    @Test public void anInvalidNextOnAStartIsRefused() {
        assertNull(auth.start(URI.create("https://auth.sharpen.here/auth/elsewhere?next=//evil.example"), 1));
        assertNull(memory.value);
    }

    @Test public void malformedOrUnrelatedLinksDoNotConsumeAValidReturn() {
        auth.start(LINK, 1);
        URI result = callback("code=" + CODE);
        for (URI invalid : new URI[] {
                callback("code=short"), callback("code=" + CODE + "&state=x"),
                callback("code=" + CODE + "&co%64e=x"), callback("code=" + CODE + "#wrong"),
                callback("error=bad"), callback("error=failed&code=" + CODE),
                Routes.https(result.toString().replace("stride.", "rally.")),
                Routes.https(result.toString().replace(memory.value.state(), "wrong"))
        }) {
            assertEquals(SignIn.Result.IGNORED, auth.finish(invalid, 9).result());
            assertNotNull(memory.value);
        }
        assertEquals(SignIn.Result.ACCEPTED, auth.finish(result, 11).result());
    }

    @Test public void cancellationExpirationAndStorageFailuresAreFailClosed() {
        auth.start(LINK, 1);
        assertEquals(SignIn.Result.CANCELLED, auth.finish(callback("error=cancelled"), 2).result());
        assertNull(memory.value);
        auth.start(LINK, 3);
        URI stale = callback("code=" + CODE);
        auth.start(LINK, 4);
        assertNull(auth.finish(stale, 5).form());
        assertNull(auth.finish(callback("code=" + CODE), 610000).form());
        assertNull(memory.value);
        auth.start(LINK, 5);
        memory.writable = false;
        assertNull(auth.finish(callback("code=" + CODE), 6).form());
        assertNull(auth.start(LINK, 7));
        assertNull(memory.value);
    }

    @Test public void theBrowserNeverReceivesAnUntrustedDestination() {
        for (String target : new String[] { "https://example.org", "//example.org", "/apps/gameday",
                "/apps/player/../admin", "/apps/player/%2e%2e", "/apps/player?frame_id=x", "/api/x" }) {
            assertNull(auth.start(Routes.https(AUTH + Routes.encode(target)), 1));
        }
        assertNull(auth.start(Routes.https(LINK + "&next=/apps/player"), 1));
        assertNull(auth.start(Routes.https(LINK.toString().replace("auth.", "fake.")), 1));
        assertNull(memory.value);
    }

    @Test public void oldResultsCannotCancelANewerTabOrRedeemTwice() {
        auth.start(LINK, 100);
        String old = SignIn.challenge(memory.value.state());
        auth.start(LINK, 101);
        URI callback = callback("code=" + CODE);
        String current = SignIn.challenge(memory.value.state());
        assertEquals(SignIn.Result.IGNORED, auth.tab(old, null, true, 102).result());
        assertEquals(SignIn.Result.IGNORED, auth.tab(old, callback, false, 103).result());
        assertTrue(auth.matches(current, 104));
        assertEquals(SignIn.Result.ACCEPTED, new SignIn(app, memory).tab(current, callback, false, 105).result());
        assertEquals(SignIn.Result.IGNORED, auth.finish(callback, 106).result());
        assertEquals(SignIn.Result.IGNORED, auth.tab(current, callback, false, 106).result());
    }

    @Test public void anInvalidTabResultClearsTheProofButAnExternalLinkCannot() {
        auth.start(LINK, 100);
        String current = SignIn.challenge(memory.value.state());
        URI wrong = Routes.https(callback("code=" + CODE).toString().replace("stride.", "rally."));
        assertEquals(SignIn.Result.IGNORED, auth.finish(wrong, 101).result());
        assertNotNull(memory.value);
        assertEquals(SignIn.Result.FAILED, auth.tab(current, wrong, false, 102).result());
        assertNull(memory.value);
        auth.start(LINK, 200);
        assertFalse(auth.matches(SignIn.challenge(memory.value.state()), 200 + SignIn.LIFETIME));
        assertNull(memory.value);
    }
}
