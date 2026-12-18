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
    private static final String NEXT = "/apps/player/schedule?guild=100000000000000002&q=A%20B";
    private static final URI LINK = Routes.https(AUTH + Routes.encode(NEXT));
    private static final String CODE = "abcdefghijklmnopqrstuvwxyz0123456789_-ABCDE";

    private static final URI ACCOUNT = Routes.https(Routes.publicUrl(Routes.AUTH, "/"));

    private String start(URI link, long now) {
        return auth.start(link, ACCOUNT, now);
    }

    private URI callback(String query) {
        return Routes.https(app.home + "native/callback?state=" + memory.value.state() + "&" + query);
    }

    @Test public void verifierRemainsPrivateAndThePostIsSingleUseAcrossRestarts() {
        assertEquals("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
                SignIn.challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"));
        String url = start(LINK, 5);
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
        assertTrue(start(URI.create("https://auth.sharpen.here/auth/elsewhere?next=%2Fapps%2Fplayer"), 1).contains("&via=%2Fauth%2Felsewhere"));
    }

    @Test public void anInvalidNextOnAStartIsRefused() {
        assertNull(start(URI.create("https://auth.sharpen.here/auth/elsewhere?next=//evil.example"), 1));
        assertNull(memory.value);
    }

    @Test public void providersAndProfileLinksUseTheSameOneTimeExchange() {
        String club = "?guild=100000000000000002";
        String ticket = "ab-Def01234_abcdefghijklmnopqrstuvwxyz12345";
        assertEquals(43, ticket.length());
        for (Routes product : new Routes[] { new Routes("stride"), new Routes("rally") }) {
            SignIn login = new SignIn(product, memory);
            String callback = Routes.publicUrl(product.host, Routes.CALLBACK) + "?state=";
            for (String via : new String[] { "/auth/apple", "/auth/google", "/auth/discord",
                    "/auth/link/apple/" + ticket, "/auth/link/google/" + ticket }) {
                String next = product.root + club;
                URI source = Routes.https(ACCOUNT + club);
                URI target = Routes.https(Routes.publicUrl(Routes.AUTH, via) + "?next=" + Routes.encode(next));
                String start = login.start(target, source, 100);
                assertNotNull(start);
                Map<String, String> fields = Routes.query(Routes.https(start));
                assertEquals(via, fields.get("via"));
                assertEquals(next, fields.get("next"));
                assertEquals(product.product, fields.get("app"));
                assertFalse(memory.value.toString().contains(ticket));
                String result = callback + fields.get("state");
                for (String invalid : new String[] { "&linked=1", "&linked=1&code=" + CODE,
                        "&co%64e=" + CODE, "&code=" + CODE + "&linked=1" }) {
                    assertEquals(SignIn.Result.IGNORED, login.finish(Routes.https(result + invalid), 101).result());
                }
                URI success = Routes.https(result + "&code=" + CODE);
                SignIn.Return accepted = new SignIn(product, memory).finish(success, 102);
                assertEquals(SignIn.Result.ACCEPTED, accepted.result());
                assertFalse(accepted.form().contains(ticket));
                assertTrue(accepted.form().startsWith("app=" + product.product + "&code=" + CODE));
                assertEquals(SignIn.Result.IGNORED, login.finish(success, 103).result());
                login.start(target, source, 104);
                URI cancel = Routes.https(callback + memory.value.state() + "&error=cancelled");
                assertEquals(SignIn.Result.CANCELLED, login.finish(cancel, 105).result());
                assertNull(memory.value);
            }
        }
    }

    @Test public void onlyLinksRequireAPrivateTabAndFallbackHasNoTicket() {
        assertEquals(SignIn.Browser.WEB_ACCOUNT, SignIn.browser(true, false, false));
        assertEquals(SignIn.Browser.WEB_ACCOUNT, SignIn.browser(true, true, false));
        assertEquals(SignIn.Browser.PRIVATE, SignIn.browser(true, false, true));
        assertEquals(SignIn.Browser.PRIVATE, SignIn.browser(false, true, true));
        assertEquals(SignIn.Browser.REGULAR, SignIn.browser(false, false, true));
        assertEquals(SignIn.Browser.REGULAR, SignIn.browser(false, true, false));
    }

    @Test public void malformedOrUnrelatedLinksDoNotConsumeAValidReturn() {
        start(LINK, 1);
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
        start(LINK, 1);
        assertEquals(SignIn.Result.CANCELLED, auth.finish(callback("error=cancelled"), 2).result());
        assertNull(memory.value);
        start(LINK, 3);
        URI stale = callback("code=" + CODE);
        start(LINK, 4);
        assertNull(auth.finish(stale, 5).form());
        assertNull(auth.finish(callback("code=" + CODE), 610000).form());
        assertNull(memory.value);
        start(LINK, 5);
        memory.writable = false;
        assertNull(auth.finish(callback("code=" + CODE), 6).form());
        assertNull(start(LINK, 7));
        assertNull(memory.value);
    }

    @Test public void theBrowserNeverReceivesAnUntrustedDestination() {
        for (String target : new String[] { "https://example.org", "//example.org", "/apps/gameday",
                "/apps/player/../admin", "/apps/player/%2e%2e", "/apps/player?frame_id=x", "/api/x" }) {
            assertNull(start(Routes.https(AUTH + Routes.encode(target)), 1));
        }
        assertNull(start(Routes.https(LINK + "&next=/apps/player"), 1));
        assertNull(start(Routes.https(LINK.toString().replace("auth.", "fake.")), 1));
        assertNull(memory.value);
    }

    @Test public void oldResultsCannotCancelANewerTabOrRedeemTwice() {
        String old = SignIn.attempt(start(LINK, 100));
        start(LINK, 101);
        URI callback = callback("code=" + CODE);
        String current = SignIn.challenge(memory.value.state());
        auth.abandon(old, 102);
        assertTrue(auth.matches(current, 102));
        assertEquals(SignIn.Result.IGNORED, auth.tab(old, null, true, 102).result());
        assertEquals(SignIn.Result.IGNORED, auth.tab(old, callback, false, 103).result());
        assertTrue(auth.matches(current, 104));
        assertEquals(SignIn.Result.ACCEPTED, new SignIn(app, memory).tab(current, callback, false, 105).result());
        assertEquals(SignIn.Result.IGNORED, auth.finish(callback, 106).result());
        assertEquals(SignIn.Result.IGNORED, auth.tab(current, callback, false, 106).result());
    }

    @Test public void anInvalidTabResultClearsTheProofButAnExternalLinkCannot() {
        start(LINK, 100);
        String current = SignIn.challenge(memory.value.state());
        URI wrong = Routes.https(callback("code=" + CODE).toString().replace("stride.", "rally."));
        assertEquals(SignIn.Result.IGNORED, auth.finish(wrong, 101).result());
        assertNotNull(memory.value);
        assertEquals(SignIn.Result.FAILED, auth.tab(current, wrong, false, 102).result());
        assertNull(memory.value);
        start(LINK, 200);
        assertFalse(auth.matches(SignIn.challenge(memory.value.state()), 200 + SignIn.LIFETIME));
        assertNull(memory.value);
    }
}
