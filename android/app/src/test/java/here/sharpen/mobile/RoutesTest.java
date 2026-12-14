package here.sharpen.mobile;

import static org.junit.Assert.*;

import org.junit.Test;

public class RoutesTest {
    private final Routes stride = new Routes("stride");
    private final Routes rally = new Routes("rally");

    @Test public void appLinksStayInTheirProduct() {
        assertTrue(stride.app(Routes.https(stride.home)));
        assertTrue(stride.app(Routes.https(stride.home + "apps/player/profile?guild=123")));
        assertTrue(stride.app(Routes.https(stride.home + "profile?guild=123")));
        assertFalse(stride.app(Routes.https(stride.home + "profile?id=42")));
        assertFalse(rally.app(Routes.https(stride.home)));
        assertFalse(rally.app(Routes.https(rally.home + "apps/player")));
        assertTrue(rally.app(Routes.https(rally.home + "01ab23cd-4567-89ef-abcd-0123456789ab")));
        assertTrue(rally.app(Routes.https(rally.home + "apps/gameday?guild=123&view=calendar")));
        assertFalse(stride.app(Routes.https(stride.home + "api/profile")));
        assertFalse(stride.app(Routes.https(stride.home + "apps/player?f%72ame_id=1")));
        assertEquals("SharpenNative/1 Android Rally fdroid", rally.agent("fdroid"));
    }

    @Test public void onlyTheExactOriginOpensAndOnlyKnownPathsAreDocuments() {
        for (String candidate : new String[] {
            "https://stride.sharpen.here@evil.test/", "https://evil.test@stride.sharpen.here/",
            "https://stride.sharpen.here:8443/", "https://stride.sharpen.here./",
            "https://stride.sharpen.here.evil.test/", "https://stride.sharpen.here\\@evil.test",
            "https://stride.sharpen.here%2f.evil.test/", "https://stride.sharpen.here//api",
            "http://stride.sharpen.here/", "intent://stride.sharpen.here", "file:///private",
            "javascript:bad()", "https://auth.sharpen.here/auth/discord",
            "https://auth.sharpen.here/auth/native/start", "https://auth.sharpen.here/native/callback"
        }) assertFalse(candidate, stride.page(Routes.https(candidate)));
        assertTrue(stride.page(Routes.https("https://auth.sharpen.here/?next=%2Fapps%2Fplayer")));
        assertTrue(stride.page(Routes.https("https://auth.sharpen.here/auth/continue")));
        assertTrue(stride.resource(Routes.https("https://cdn.discordapp.com/photo.png")));
        assertFalse(stride.resource(Routes.https("https://example.org/")));
    }

    @Test public void onlyAuthStartsWithOneNextAreSignInStarts() {
        String auth = "https://auth.sharpen.here";
        assertEquals("/auth/elsewhere", Routes.signInStart(Routes.https(auth + "/auth/elsewhere?next=%2Fapps%2Fplayer")));
        for (String link : new String[] { "/auth/discord", "/auth/discord?next=a&next=b", "/auth/discord?next=a&x=1",
                "/auth/discord?x=a", "/auth/discord?next=a#f", "/auth/continue?next=a", "/auth/logout?next=a",
                "/auth/native/start?next=a", "/auth/native/exchange?next=a", "/auth/native/x?next=a",
                "/auth/finish?next=a", "/auth/finish/?next=a", "/auth/callback?next=a", "/auth/discord?next=a#",
                "/auth/callback/discord?next=a", "/signin?next=a", "/authx/discord?next=a" }) {
            assertNull(link, Routes.signInStart(Routes.https(auth + link)));
        }
        assertNull(Routes.signInStart(Routes.https("https://stride.sharpen.here/auth/discord?next=a")));
    }

    @Test public void externalActionsNeverBecomeIntentPrograms() {
        assertTrue(rally.external("tel:+12065550101"));
        assertTrue(rally.external("sms:+12065550101"));
        assertTrue(rally.external("https://example.test/ice"));
        for (String link : new String[] { "sms:123?body=x", "tel:*123", "intent://sms", "file:///x",
                "javascript:alert(1)", "content://authority/item", rally.home + "api/history",
                "https://auth.sharpen.here/auth/native/start", "https://AUTH.sharpen.here/",
                "https://Rally.sharpen.here/native/callback" }) {
            assertFalse(link, rally.external(link));
        }
    }
}
