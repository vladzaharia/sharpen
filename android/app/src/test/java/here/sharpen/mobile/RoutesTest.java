package here.sharpen.mobile;

import static org.junit.Assert.*;

import java.net.URI;
import org.junit.Test;

public class RoutesTest {
    private final Routes stride = new Routes("stride");
    private final Routes rally = new Routes("rally");

    @Test public void appLinksStayInTheirProduct() {
        assertTrue(stride.app(Routes.https(stride.home)));
        assertTrue(stride.app(Routes.https(stride.home + "apps/player/profile?guild=123")));
        assertTrue(stride.app(Routes.https(stride.home + "profile?guild=123")));
        assertFalse(stride.app(Routes.https(stride.home + "profile?id=42")));
        for (Routes routes : new Routes[] {stride, rally}) {
            String guides = routes.home + routes.root.substring(1) + "/rink-guides";
            assertTrue(routes.app(Routes.https(guides)));
            assertTrue(routes.app(Routes.https(guides + "/iceplex")));
            for (String path : new String[] {"/", "/iceplex/", "/iceplex/2", "/ice.plex", "/" + "a".repeat(101)})
                assertFalse(path, routes.app(Routes.https(guides + path)));
        }
        assertFalse(rally.app(Routes.https(stride.home)));
        assertFalse(rally.app(Routes.https(rally.home + "apps/player")));
        assertTrue(rally.app(Routes.https(rally.home + "01ab23cd-4567-89ef-abcd-0123456789ab")));
        assertTrue(rally.app(Routes.https(rally.home + "apps/gameday?guild=123&view=calendar")));
        assertFalse(stride.app(Routes.https(stride.home + "api/profile")));
        assertFalse(stride.app(Routes.https(stride.home + "apps/player?f%72ame_id=1")));
        assertEquals("SharpenBuild/" + BuildConfig.VERSION_CODE + " SharpenAuth/2 SharpenNative/1 Android Rally fdroid",
                rally.agent("fdroid"));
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

    @Test public void ownProfileAndLauncherKeepOnlyTheirValidatedClub() {
        String club = "?guild=100000000000000002";
        assertEquals(stride.root + "/profile" + club, stride.destination("/profile" + club));
        assertNull(stride.destination("/profile?id=another"));
        assertNull(stride.destination(stride.root + "/profile?%69d=another"));
        assertNull(rally.destination("/profile" + club));
        for (Routes routes : new Routes[] { stride, rally }) {
            assertEquals(routes.root + club, routes.destination("/go" + club));
            assertEquals(routes.root + club, routes.destination("/apps" + club + "&from=app"));
            for (String invalid : new String[] { "?sig=bad", "?guild=12", club + "&guild=other",
                    club + "&sig=bad", "?frame_id=x", "?legacyInstall=y", "?next=#", "?space= " }) {
                assertNull(routes.destination(routes.root + invalid));
            }
        }
    }

    @Test public void onlyMatchingProductAndClubCanStartALink() {
        String club = "?guild=100000000000000002";
        String ticket = "abcdefghi1234567890_-abcdefghi1234567890_-a";
        String via = "/auth/link/google/" + ticket;
        String auth = Routes.publicUrl(Routes.AUTH, "");
        for (Routes routes : new Routes[] { stride, rally }) {
            String next = routes.root + club;
            URI target = Routes.https(auth + via + "?next=" + Routes.encode(next));
            assertEquals(via, Routes.signInStart(target));
            for (String source : new String[] { auth + "/" + club, routes.home + club,
                    Routes.publicUrl(routes.host, next) }) {
                assertEquals(next, routes.browserDestination(target, Routes.https(source)));
            }
            for (String source : new String[] { auth + "/", auth + "/?guild=100000000000000003",
                    auth + "/" + club + "&next=/", routes.home + club + "&team=t1", routes.home + club + "#x",
                    "https://example.org/" + club, auth + "/signin" + club }) {
                assertNull(routes.browserDestination(target, Routes.https(source)));
            }
            assertNull(routes.browserDestination(target, null));
            URI current = Routes.https(auth + "/" + club);
            for (String invalid : new String[] { next + "&next=/", "/go" + club, routes.root, next + "#x",
                    "/apps" + club, (routes == stride ? rally.root : stride.root) + club }) {
                assertNull(routes.browserDestination(Routes.https(auth + via + "?next=" + Routes.encode(invalid)), current));
            }
        }
        URI profile = Routes.https(stride.home + "profile" + club);
        URI profileLink = Routes.https(auth + via + "?next=" + Routes.encode("/profile" + club));
        assertEquals(stride.root + "/profile" + club, stride.browserDestination(profileLink, profile));
        assertNull(rally.browserDestination(profileLink, profile));
        assertNull(stride.browserDestination(profileLink, Routes.https(profile + "&id=other")));
        assertNull(stride.browserDestination(profileLink, Routes.https(stride.home + club)));
        for (String invalid : new String[] { via + "x", via.substring(0, via.length() - 1), via + "/more",
                via.replace("google", "email"), via.replace("google", "discord"), "/auth/linked",
                "/auth/link", "/auth/link-ticket", "/auth/email", "/auth/email/attach", "/auth/email/add" }) {
            assertNull(Routes.signInStart(Routes.https(auth + invalid + "?next=" + Routes.encode(stride.root))));
        }
        assertFalse(stride.external("https://example.test" + via + "?next=/"));
    }

    private static URI linkTo(String next) {
        String via = "/auth/link/apple/abcdefghi1234567890_-abcdefghi1234567890_-a";
        return Routes.https(Routes.publicUrl(Routes.AUTH, via) + "?next=" + Routes.encode(next));
    }

    @Test public void settingsLinksRequireTheExactProductPageAndQuery() {
        String club = "?guild=100000000000000002";
        String signature = "&sig=abcdefghi1234567890_-a";
        for (Routes product : new Routes[] { stride, rally }) {
            String path = product.root + (product == stride ? "/settings" : "/team/settings");
            String other = product == stride ? rally.host : stride.host;
            for (String query : new String[] { "", club, club + signature }) {
                String next = path + query;
                URI source = Routes.https(Routes.publicUrl(product.host, next));
                URI target = linkTo(next);
                assertEquals(next, product.browserDestination(target, source));
                assertNull(product.browserDestination(Routes.https(target + "&next=" + Routes.encode(next)), source));
                assertNull(product.browserDestination(Routes.https(target.toString().replace("/apple/", "/apple/x")), source));
                assertNull(product.browserDestination(target, Routes.https(Routes.publicUrl(other, next))));
                assertNull(product.browserDestination(target, Routes.https(Routes.publicUrl(Routes.AUTH, next))));
                assertNull(product.browserDestination(target, Routes.https(source + "#tab")));
                assertNull(product.browserDestination(target, Routes.https(product.home + query)));
                for (String changed : new String[] { product.root + query, product.root + "/profile" + query,
                        product.root + "/calendar" + query, "/settings" + query,
                        "/profile" + query, path + "?guild=100000000000000003", next + "#tab" }) {
                    assertNull(changed, product.browserDestination(linkTo(changed), source));
                }
            }
            for (String invalid : new String[] { path + "/", path + "/settings", product.root + path,
                    product.root + (product == stride ? "/team/settings" : "/settings"),
                    path + "?guild=1", path + "?sig=abcdefghi1234567890_-a", path + club + "&sig=bad",
                    path + club + "&%67uild=100000000000000002", path + club + "&id=another",
                    path + club + "&next=/", path + "?team=a", path + club + signature + signature }) {
                assertNull(invalid, product.browserDestination(linkTo(invalid),
                        Routes.https(Routes.publicUrl(product.host, invalid))));
            }
        }
    }

    @Test public void onlyRallySettingsCanKeepOneSelectedTeamInTheSameClub() {
        String settings = rally.root + "/team/settings";
        String club = "guild=100000000000000002";
        String selected = settings + "?" + club + "&team=Team_1-a";
        URI source = Routes.https(Routes.publicUrl(rally.host, selected));
        assertEquals(selected, rally.browserDestination(linkTo(selected), source));
        String signed = selected + "&sig=abcdefghi1234567890_-a";
        assertEquals(signed, rally.browserDestination(linkTo(signed), Routes.https(Routes.publicUrl(rally.host, signed))));
        String longest = settings + "?" + club + "&team=" + "a".repeat(100);
        assertEquals(longest, rally.browserDestination(linkTo(longest), Routes.https(Routes.publicUrl(rally.host, longest))));
        for (String changed : new String[] { settings + "?" + club, settings + "?team=Team_1-a&" + club,
                selected + "b", signed, selected.replace("002", "003"), selected.replace("_", "%5F") }) {
            assertNull(changed, rally.browserDestination(linkTo(changed), source));
        }
        for (String team : new String[] { "", "a.b", "a%2Fb", "a&team=a", "a&%74eam=a", "a".repeat(101) }) {
            String next = settings + "?" + club + "&team=" + team;
            assertNull(next, rally.browserDestination(linkTo(next), Routes.https(Routes.publicUrl(rally.host, next))));
        }
        String wrongApp = stride.root + "/settings?" + club + "&team=1";
        assertNull(stride.browserDestination(linkTo(wrongApp), Routes.https(Routes.publicUrl(stride.host, wrongApp))));
    }

    @Test public void emailAndReviewerFormsStayInTheWebViewButMagicLinksNeverDo() {
        String auth = Routes.publicUrl(Routes.AUTH, "");
        for (Routes product : new Routes[] { stride, rally }) {
            assertTrue(product.page(Routes.https(auth + "/signin")));
            assertTrue(product.embedded(Routes.https(auth + "/signin"), true, "POST"));
            assertTrue(product.embedded(Routes.https(product.home + "api/account/email/verify"), false, "POST"));
            assertTrue(product.page(Routes.https(auth + "/auth/continue")));
            URI discord = Routes.https(auth + "/auth/discord?next=" + Routes.encode(product.root));
            assertEquals(product.root, product.browserDestination(discord, Routes.https(auth + "/signin")));
            assertNull(product.browserDestination(discord, Routes.https(product.home)));
            for (String path : new String[] { "/auth/email", "/auth/email/add", "/auth/email/attach" }) {
                String magic = auth + path + "?token=example";
                assertNull(Routes.signInStart(Routes.https(magic)));
                assertFalse(product.page(Routes.https(magic)));
                assertFalse(product.external(magic));
                assertFalse(product.embedded(Routes.https(magic), false, "GET"));
            }
        }
    }

    @Test public void accountSignOutAndExchangeRequireExactTopLevelPosts() {
        String auth = Routes.publicUrl(Routes.AUTH, "");
        for (Routes product : new Routes[] { stride, rally }) {
            for (String path : new String[] { "/auth/logout", Routes.EXCHANGE }) {
                URI url = Routes.https(auth + path);
                assertTrue(product.embedded(url, true, "POST"));
                assertFalse(product.embedded(url, true, "GET"));
                assertFalse(product.embedded(url, false, "POST"));
                assertFalse(product.embedded(Routes.https(url + "?next=/"), true, "POST"));
                assertFalse(product.embedded(Routes.https(url + "#unexpected"), true, "POST"));
            }
            assertTrue(Routes.logout(Routes.https(auth + "/auth/logout")));
            assertFalse(Routes.logout(Routes.https(product.home + "auth/logout")));
        }
    }

    @Test public void onlyTheNamedSessionCookieIsASession() {
        assertTrue(Routes.hasSession("sharpen_marker=m; __Secure-sharpen.session_token=x"));
        assertFalse(Routes.hasSession(null));
        assertFalse(Routes.hasSession("sharpen_marker=m; __Secure-sharpen.session_data=x"));
        assertFalse(Routes.hasSession("old__Secure-sharpen.session_token=x"));
    }
}
